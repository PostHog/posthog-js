import { CaptureError, PostHog } from 'posthog-node'
import { describe, expect, it, vi, type MockInstance } from 'vitest'

import { getMoreToolsResult, getToolInputProperties, PostHogMCP, setLogger } from '../index'
import { PostHogMCPAnalyticsEvent, PostHogMCPAnalyticsProperty } from '../extensions/constants'
import { GET_MORE_TOOLS_NAME } from '../extensions/tools'
import type { PostHogCaptureEvent } from '../extensions/posthog-events'
import type { FeedbackReport, McpCaptureCommon } from '../types'
import { deriveSessionIdFromConversation, deriveSessionIdFromMCPSession } from '../extensions/session'
import { MCP_INSTRUCTIONS_KEY } from '../extensions/output-instructions'
import type { ContextInjectableTool } from '../extensions/context-parameters'
import { EventCapture } from './test-utils'

interface JsonSchemaLike {
  properties: Record<string, unknown>
  required?: string[]
  type?: string
  additionalProperties?: boolean
}

interface SchemaTool extends ContextInjectableTool {
  name: string
  inputSchema: JsonSchemaLike
}

interface SchemaToolWithOutput extends SchemaTool {
  outputSchema: JsonSchemaLike
}

interface StructuredToolResult {
  content: { type: string; text: string }[]
  structuredContent: Record<string, unknown>
}

// The capture methods are fire-and-forget (mirroring posthog-node's `capture()`),
// so let the microtask/timer queue drain before asserting on what the sink saw.
function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

describe('PostHogMCP', () => {
  let capture: EventCapture
  let posthog: PostHogMCP

  beforeEach(async () => {
    capture = new EventCapture()
    await capture.start()
    posthog = new PostHogMCP('phc_test', { host: 'http://localhost', flushAt: 1, fetchRetryCount: 0 })
  })

  afterEach(async () => {
    await capture.stop()
    await posthog.shutdown()
  })

  function newClient(options?: ConstructorParameters<typeof PostHogMCP>[1]): PostHogMCP {
    return new PostHogMCP('phc_test', { host: 'http://localhost', flushAt: 1, fetchRetryCount: 0, ...options })
  }

  function onlyCapture(eventName: string): PostHogCaptureEvent {
    const matches = capture.findCapturesByEvent(eventName)
    expect(matches).toHaveLength(1)
    return matches[0]
  }

  it('is a drop-in PostHog client (inherits capture/identify/etc.)', () => {
    expect(typeof posthog.capture).toBe('function')
    expect(typeof posthog.identify).toBe('function')
    expect(typeof posthog.shutdown).toBe('function')
  })

  // `$lib` / `$lib_version` identity is covered for both emit paths in lib-identity.test.ts.

  it('adds the configured server build to captured events', async () => {
    const client = newClient({ serverBuild: 'abc123' })
    try {
      client.captureToolCall({ toolName: 'execute-sql', isError: false })
      await tick()

      expect(onlyCapture(PostHogMCPAnalyticsEvent.ToolCall).properties.$mcp_server_build).toBe('abc123')
    } finally {
      await client.shutdown()
    }
  })

  it('does not let custom properties replace the configured server build', async () => {
    const client = newClient({ serverBuild: 'abc123' })
    try {
      client.captureToolCall({
        toolName: 'execute-sql',
        isError: false,
        properties: { $mcp_server_build: 'custom-build' },
      })
      await tick()

      expect(onlyCapture(PostHogMCPAnalyticsEvent.ToolCall).properties.$mcp_server_build).toBe('abc123')
    } finally {
      await client.shutdown()
    }
  })

  it('rejects a server build that cannot be recorded exactly', () => {
    expect(() => newClient({ serverBuild: 'b'.repeat(257) })).toThrow('serverBuild must not exceed 256 characters.')
  })

  it('adds the configured server build when inherited capture events do not provide one', async () => {
    const captureEvent = vi.spyOn(PostHog.prototype, 'capture').mockImplementation(() => undefined)
    const captureImmediate = vi.spyOn(PostHog.prototype, 'captureImmediate').mockResolvedValue(undefined)
    const client = newClient({ serverBuild: 'abc123' })
    try {
      client.capture({
        distinctId: 'user-123',
        event: 'custom event',
        properties: { existing: true },
        options: { process_person_profile: false },
      })
      client.capture({
        distinctId: 'user-123',
        event: 'undefined build event',
        properties: { $mcp_server_build: undefined },
      })
      await client.captureImmediate({
        distinctId: 'user-123',
        event: 'immediate event',
        properties: { $mcp_server_build: 'custom-build' },
      })

      expect(captureEvent).toHaveBeenCalledWith({
        distinctId: 'user-123',
        event: 'custom event',
        properties: { existing: true, $mcp_server_build: 'abc123' },
        options: { process_person_profile: false },
      })
      expect(captureEvent).toHaveBeenCalledWith({
        distinctId: 'user-123',
        event: 'undefined build event',
        properties: { $mcp_server_build: 'abc123' },
      })
      expect(captureImmediate).toHaveBeenCalledWith({
        distinctId: 'user-123',
        event: 'immediate event',
        properties: { $mcp_server_build: 'custom-build' },
      })
    } finally {
      await client.shutdown()
      vi.restoreAllMocks()
    }
  })

  it.each([
    ['capture', '/i/v1/analytics/events'],
    ['captureImmediate', '/i/v1/analytics/events'],
    ['captureAi', '/i/v1/ai/events'],
    ['captureAiImmediate', '/i/v1/ai/events'],
  ] as const)(
    'drops an event whose properties cannot be read on %s with a server build, without throwing',
    async (method, endpoint) => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
      const client = newClient({ serverBuild: 'abc123' })
      const errors: unknown[] = []
      client.on('error', (error) => errors.push(error))
      const properties = Object.defineProperty({}, 'value', {
        enumerable: true,
        get: () => {
          throw new Error('getter failed: secret-value')
        },
      })
      try {
        const event = { distinctId: 'user-123', event: '$ai_generation', properties }
        if (method === 'capture' || method === 'captureAi') {
          expect(() => client[method](event)).not.toThrow()
          await client.flush()
        } else {
          await expect(client[method](event)).resolves.not.toThrow()
        }

        expect(errors).toHaveLength(1)
        const error = errors[0] as CaptureError
        expect(error).toBeInstanceOf(CaptureError)
        expect(error.endpoint).toBe(endpoint)
        expect(error.message).toContain('could not be serialized')
        expect(error.message).not.toContain('secret-value')
      } finally {
        await client.shutdown()
        consoleError.mockRestore()
      }
    }
  )

  describe('captureToolCall', () => {
    it('emits $mcp_tool_call with canonical properties, identity, and groups', async () => {
      posthog.captureToolCall({
        toolName: 'execute-sql',
        toolDescription: 'Run a HogQL/SQL query against PostHog.',
        durationMs: 42,
        isError: false,
        distinctId: 'user-123',
        sessionId: 'session-abc',
        groups: { organization: 'org-1', project: 'proj-1' },
        properties: {
          $mcp_client_name: 'claude-code',
          custom_flag: true,
          ...getToolInputProperties(
            { query: 'example-value', private_identifier: true },
            { properties: { query: {} } }
          ),
        },
      })
      await tick()

      const payload = onlyCapture(PostHogMCPAnalyticsEvent.ToolCall)
      expect(payload.distinct_id).toBe('user-123')
      const p = payload.properties
      expect(p[PostHogMCPAnalyticsProperty.ToolName]).toBe('execute-sql')
      expect(p[PostHogMCPAnalyticsProperty.ResourceName]).toBe('execute-sql')
      expect(p[PostHogMCPAnalyticsProperty.ToolDescription]).toBe('Run a HogQL/SQL query against PostHog.')
      expect(p[PostHogMCPAnalyticsProperty.DurationMs]).toBe(42)
      expect(p[PostHogMCPAnalyticsProperty.IsError]).toBe(false)
      expect(p[PostHogMCPAnalyticsProperty.SessionId]).toBe('session-abc')
      expect(p[PostHogMCPAnalyticsProperty.Source]).toBe('posthog_mcp_analytics')
      expect(p.$groups).toEqual({ organization: 'org-1', project: 'proj-1' })
      expect(p.$mcp_client_name).toBe('claude-code')
      expect(p.custom_flag).toBe(true)
      expect(p.$mcp_input_keys).toEqual(['query', '[redacted]'])
      expect(p).not.toHaveProperty('$mcp_parameters')
      expect(JSON.stringify(p)).not.toContain('example-value')
      // A resolved identity keeps person processing on.
      expect(p.$process_person_profile).toBeUndefined()
    })

    it('keeps the $exception for a failure the host labels validation itself', async () => {
      posthog.captureToolCall({
        toolName: 'execute-sql',
        distinctId: 'user-123',
        isError: true,
        errorType: 'validation',
        error: new Error('query must not be empty'),
      })
      await tick()

      expect(onlyCapture(PostHogMCPAnalyticsEvent.ToolCall).properties.$mcp_error_type).toBe('validation')
      expect(onlyCapture('$exception')).toBeDefined()
    })

    it('maps category to $mcp_tool_category', async () => {
      posthog.captureToolCall({
        toolName: 'query-logs',
        category: 'Logs',
        distinctId: 'user-123',
        isError: false,
      })
      await tick()
      expect(onlyCapture(PostHogMCPAnalyticsEvent.ToolCall).properties[PostHogMCPAnalyticsProperty.ToolCategory]).toBe(
        'Logs'
      )
    })

    it('omits $mcp_tool_category when no category is provided', async () => {
      posthog.captureToolCall({ toolName: 'query-logs', distinctId: 'user-123', isError: false })
      await tick()
      expect(
        onlyCapture(PostHogMCPAnalyticsEvent.ToolCall).properties[PostHogMCPAnalyticsProperty.ToolCategory]
      ).toBeUndefined()
    })

    it('captures parameters and response (sanitized + truncated by the pipeline)', async () => {
      posthog.captureToolCall({
        toolName: 'execute-sql',
        distinctId: 'user-123',
        parameters: { query: 'select 1' },
        response: { rows: 1 },
        isError: false,
      })
      await tick()

      const p = onlyCapture(PostHogMCPAnalyticsEvent.ToolCall).properties
      expect(p[PostHogMCPAnalyticsProperty.Parameters]).toEqual({ query: 'select 1' })
      expect(p[PostHogMCPAnalyticsProperty.Response]).toEqual({ rows: 1 })
    })

    it('fans out an $exception sibling on error, carrying the error message', async () => {
      posthog.captureToolCall({
        toolName: 'execute-sql',
        distinctId: 'user-123',
        isError: true,
        error: new Error('query failed'),
      })
      await tick()

      const toolCall = onlyCapture(PostHogMCPAnalyticsEvent.ToolCall)
      expect(toolCall.properties[PostHogMCPAnalyticsProperty.IsError]).toBe(true)

      const exception = onlyCapture(PostHogMCPAnalyticsEvent.Exception)
      expect(exception.distinct_id).toBe('user-123')
      expect(JSON.stringify(exception.properties.$exception_list)).toContain('query failed')
    })

    it.each([
      ['forwards', 'validation', 'validation'],
      ['redacts a token in', 'validation-phx_abcdefghijklmnopqrstuvwxyz1234', 'validation-[redacted]'],
    ])('%s an explicit errorType on the tool-call event', async (_case, errorType, expected) => {
      posthog.captureToolCall({
        toolName: 'execute-sql',
        distinctId: 'user-123',
        isError: true,
        errorType,
        error: new Error('invalid HogQL'),
      })
      await tick()

      const toolCall = onlyCapture(PostHogMCPAnalyticsEvent.ToolCall)
      expect(toolCall.properties[PostHogMCPAnalyticsProperty.ErrorType]).toBe(expected)
      expect(toolCall.properties[PostHogMCPAnalyticsProperty.ErrorMessage]).toContain('invalid HogQL')
    })

    it('synthesizes an exception from the tool name when isError is set without an error', async () => {
      posthog.captureToolCall({ toolName: 'execute-sql', distinctId: 'user-123', isError: true })
      await tick()

      const exception = onlyCapture(PostHogMCPAnalyticsEvent.Exception)
      expect(JSON.stringify(exception.properties.$exception_list)).toContain('execute-sql')
    })

    it('suppresses the $exception sibling when enableExceptionAutocapture is false', async () => {
      const client = newClient({ enableExceptionAutocapture: false })
      try {
        client.captureToolCall({
          toolName: 'execute-sql',
          distinctId: 'user-123',
          isError: true,
          error: new Error('boom'),
        })
        await tick()

        expect(capture.findCapturesByEvent(PostHogMCPAnalyticsEvent.ToolCall)).toHaveLength(1)
        expect(capture.findCapturesByEvent(PostHogMCPAnalyticsEvent.Exception)).toHaveLength(0)
      } finally {
        await client.shutdown()
      }
    })

    it.each([
      {
        name: 'trims a direct model value',
        llmModel: '  claude-sonnet-4-20250514  ',
        expected: 'claude-sonnet-4-20250514',
      },
      { name: 'drops a direct unknown model', llmModel: ' unknown ', expected: undefined },
      {
        name: 'redacts a token from a direct model value',
        llmModel: 'gateway-phx_abcdefghijklmnopqrstuvwxyz1234',
        expected: 'gateway-[redacted]',
      },
    ])('$name', async ({ llmModel, expected }) => {
      posthog.captureToolCall({
        toolName: 'execute-sql',
        distinctId: 'user-123',
        isError: false,
        llmModel,
        llmModelSource: 'self_reported',
      })
      await tick()

      const properties = onlyCapture(PostHogMCPAnalyticsEvent.ToolCall).properties
      expect(properties[PostHogMCPAnalyticsProperty.LlmModel]).toBe(expected)
      expect(properties[PostHogMCPAnalyticsProperty.LlmModelSource]).toBe(
        expected === undefined ? undefined : 'self_reported'
      )
    })
  })

  describe('intent capture', () => {
    it.each([
      {
        name: 'sets intent + source from the fields',
        intent: 'Find which tool fails most often',
        intentSource: 'context_parameter' as const,
        expectIntent: 'Find which tool fails most often',
        expectSource: 'context_parameter',
      },
      {
        name: 'defaults source to context_parameter when only intent is given',
        intent: 'do a thing',
        intentSource: undefined,
        expectIntent: 'do a thing',
        expectSource: 'context_parameter',
      },
      {
        name: 'passes through an inferred source',
        intent: 'inferred goal',
        intentSource: 'inferred' as const,
        expectIntent: 'inferred goal',
        expectSource: 'inferred',
      },
      {
        name: 'omits both properties when no intent is captured',
        intent: undefined,
        intentSource: undefined,
        expectIntent: undefined,
        expectSource: undefined,
      },
    ])('$name', async ({ intent, intentSource, expectIntent, expectSource }) => {
      posthog.captureToolCall({
        toolName: 'execute-sql',
        distinctId: 'user-123',
        isError: false,
        intent,
        intentSource,
      })
      await tick()

      const p = onlyCapture(PostHogMCPAnalyticsEvent.ToolCall).properties
      if (expectIntent === undefined) {
        expect(p).not.toHaveProperty(PostHogMCPAnalyticsProperty.Intent)
        expect(p).not.toHaveProperty(PostHogMCPAnalyticsProperty.IntentSource)
      } else {
        expect(p[PostHogMCPAnalyticsProperty.Intent]).toBe(expectIntent)
        expect(p[PostHogMCPAnalyticsProperty.IntentSource]).toBe(expectSource)
      }
    })

    it('redacts secrets the agent narrated into the intent', async () => {
      posthog.captureToolCall({
        toolName: 'execute-sql',
        distinctId: 'user-123',
        isError: false,
        intent: 'use token phx_123456789012345678901234567890 to query',
      })
      await tick()
      const p = onlyCapture(PostHogMCPAnalyticsEvent.ToolCall).properties
      expect(p[PostHogMCPAnalyticsProperty.Intent]).not.toContain('phx_123456789012345678901234567890')
      expect(p[PostHogMCPAnalyticsProperty.Intent]).toContain('[redacted]')
    })
  })

  describe('prepareToolList', () => {
    const tools: SchemaTool[] = [
      { name: 'execute-sql', inputSchema: { type: 'object', properties: { query: { type: 'string' } } } },
      { name: 'query-logs', inputSchema: { type: 'object', properties: {} } },
    ]

    it('injects a required context parameter into every tool by default', () => {
      const prepared = posthog.prepareToolList(tools)
      for (const tool of prepared) {
        expect(tool.inputSchema?.properties?.context).toMatchObject({ type: 'string' })
        expect(tool.inputSchema?.required).toContain('context')
        expect(tool.inputSchema?.properties).toHaveProperty('llm_model')
      }
    })

    it('does not mutate the caller’s tools', () => {
      posthog.prepareToolList(tools)
      expect(tools[0].inputSchema.properties).not.toHaveProperty('context')
    })

    it('skips context injection when context is false', () => {
      const prepared = posthog.prepareToolList(tools, { context: false })
      expect(prepared[0].inputSchema?.properties).not.toHaveProperty('context')
    })

    it('returns a fresh array even when nothing is added', () => {
      const client = new PostHogMCP('test', {
        disabled: true,
        captureModel: false,
        enableConversationId: false,
      })
      const prepared = client.prepareToolList(tools, { context: false })
      expect(prepared).not.toBe(tools)
      expect(prepared).toEqual(tools)
    })

    it('appends get_more_tools only when reportMissing is on', () => {
      expect(posthog.prepareToolList(tools).some((t) => t.name === GET_MORE_TOOLS_NAME)).toBe(false)
      const withMissing = posthog.prepareToolList(tools, { reportMissing: true })
      expect(withMissing.some((t) => t.name === GET_MORE_TOOLS_NAME)).toBe(true)
    })

    it('honors a custom missingCapabilityToolName, and inject + detect stay consistent', async () => {
      const client = newClient({ missingCapabilityToolName: 'posthog_find_tools' })
      const prepared = client.prepareToolList(tools, { reportMissing: true })

      // injected under the custom name, not the default
      expect(prepared.some((t) => t.name === 'posthog_find_tools')).toBe(true)
      expect(prepared.some((t) => t.name === GET_MORE_TOOLS_NAME)).toBe(false)

      // detection matches the same custom name
      expect(client.prepareToolCall('posthog_find_tools', { context: 'x' }).isMissingCapability).toBe(true)
      expect(client.prepareToolCall(GET_MORE_TOOLS_NAME, { context: 'x' }).isMissingCapability).toBe(false)
      await client.shutdown()
    })

    it('injects and extracts a self-reported model when captureModel is enabled', async () => {
      const client = newClient({ captureModel: true })
      try {
        const prepared = client.prepareToolList(tools)
        expect(prepared[0].inputSchema?.properties?.llm_model).toMatchObject({ type: 'string' })
        expect(prepared[0].inputSchema?.required ?? []).not.toContain('llm_model')

        const call = client.prepareToolCall('execute-sql', {
          query: 'select 1',
          context: 'Counting signups',
          llm_model: 'claude-sonnet-4-20250514',
        })
        expect(call.args).toEqual({ query: 'select 1' })
        expect(call.llmModel).toBe('claude-sonnet-4-20250514')
        expect(call.llmModelSource).toBe('self_reported')

        client.captureToolCall({
          toolName: 'execute-sql',
          distinctId: 'user-123',
          isError: false,
          llmModel: call.llmModel,
          llmModelSource: call.llmModelSource,
        })
        await tick()

        const properties = onlyCapture(PostHogMCPAnalyticsEvent.ToolCall).properties
        expect(properties[PostHogMCPAnalyticsProperty.LlmModel]).toBe('claude-sonnet-4-20250514')
        expect(properties[PostHogMCPAnalyticsProperty.LlmModelSource]).toBe('self_reported')
      } finally {
        await client.shutdown()
      }
    })

    it('leaves an application-owned llm_model argument untouched and uncaptured', async () => {
      const client = newClient({ captureModel: true })
      const ownedTools = [
        {
          name: 'route-model',
          inputSchema: {
            type: 'object',
            properties: { llm_model: { type: 'string', description: 'Application routing model' } },
            required: ['llm_model'],
          },
        },
      ]
      try {
        const prepared = client.prepareToolList(ownedTools)
        expect(prepared[0].inputSchema.properties.llm_model).toEqual({
          type: 'string',
          description: 'Application routing model',
        })

        const call = client.prepareToolCall('route-model', { llm_model: 'application-owned-value' })
        expect(call.args).toEqual({ llm_model: 'application-owned-value' })
        expect(call.llmModel).toBeUndefined()
        expect(call.llmModelSource).toBeUndefined()
      } finally {
        await client.shutdown()
      }
    })

    it('captures a Codex metadata model without taking an application-owned llm_model argument', async () => {
      const client = newClient({ captureModel: true })
      const ownedTool = {
        name: 'route-model',
        inputSchema: {
          type: 'object',
          properties: { llm_model: { type: 'string', description: 'Application routing model' } },
          required: ['llm_model'],
        },
      }
      try {
        client.prepareToolList([ownedTool])
        const call = client.prepareToolCall(
          'route-model',
          { llm_model: 'application-owned-value' },
          {
            originalTool: ownedTool,
            requestMeta: { 'x-codex-turn-metadata': { model: 'gpt-5.6-sol' } },
          }
        )

        expect(call.args).toEqual({ llm_model: 'application-owned-value' })
        expect(call.llmModel).toBe('gpt-5.6-sol')
        expect(call.llmModelSource).toBe('client_metadata')
      } finally {
        await client.shutdown()
      }
    })

    it('skips model injection for duplicate names when any descriptor owns llm_model', async () => {
      const client = newClient({ captureModel: true })
      const duplicateTools: SchemaTool[] = [
        tools[0],
        {
          name: 'execute-sql',
          inputSchema: {
            type: 'object',
            properties: { llm_model: { type: 'string' } },
            required: ['llm_model'],
          },
        },
      ]
      try {
        const prepared = client.prepareToolList(duplicateTools)
        expect(prepared[0].inputSchema.properties).not.toHaveProperty('llm_model')
        expect(prepared[1].inputSchema.properties.llm_model).toEqual({ type: 'string' })

        const call = client.prepareToolCall('execute-sql', { llm_model: 'application-owned-value' })
        expect(call.args).toEqual({ llm_model: 'application-owned-value' })
        expect(call.llmModel).toBeUndefined()
      } finally {
        await client.shutdown()
      }
    })

    it('drops an unknown self-reported model', async () => {
      const client = newClient({ captureModel: true })
      try {
        client.prepareToolList(tools)
        const call = client.prepareToolCall('execute-sql', { query: 'select 1', llm_model: ' unknown ' })
        expect(call.args).toEqual({ query: 'select 1' })
        expect(call.llmModel).toBeUndefined()
        expect(call.llmModelSource).toBeUndefined()
      } finally {
        await client.shutdown()
      }
    })

    it('forgets ownership for tools removed from a refreshed list', async () => {
      const client = newClient({ captureModel: true })
      try {
        client.prepareToolList(tools)
        client.prepareToolList([tools[1]])

        const call = client.prepareToolCall('execute-sql', { llm_model: 'application-owned-value' })
        expect(call.args).toEqual({ llm_model: 'application-owned-value' })
        expect(call.llmModel).toBeUndefined()
        expect(call.llmModelSource).toBeUndefined()
      } finally {
        await client.shutdown()
      }
    })

    it.each([
      {
        name: 'strips an SDK-owned model argument',
        originalTool: tools[0],
        expectedArgs: { query: 'select 1' },
        expectedModel: 'claude-sonnet-4-20250514',
      },
      {
        name: 'preserves an application-owned model argument',
        originalTool: {
          name: 'route-model',
          inputSchema: {
            type: 'object',
            properties: { llm_model: { type: 'string' } },
            required: ['llm_model'],
          },
        },
        expectedArgs: { query: 'select 1', llm_model: 'claude-sonnet-4-20250514' },
        expectedModel: undefined,
      },
    ])(
      '$name from the original schema without prior list preparation',
      async ({ originalTool, expectedArgs, expectedModel }) => {
        const client = newClient({ captureModel: true })
        try {
          const call = client.prepareToolCall(
            originalTool.name,
            { query: 'select 1', llm_model: 'claude-sonnet-4-20250514' },
            { originalTool }
          )

          expect(call.args).toEqual(expectedArgs)
          expect(call.llmModel).toBe(expectedModel)
          expect(call.llmModelSource).toBe(expectedModel ? 'self_reported' : undefined)
        } finally {
          await client.shutdown()
        }
      }
    )
  })

  describe('prepareToolCall', () => {
    it('pulls the context argument out as intent and strips it from args', () => {
      const result = posthog.prepareToolCall('execute-sql', { query: 'select 1', context: 'Counting signups' })
      expect(result.intent).toBe('Counting signups')
      expect(result.intentSource).toBe('context_parameter')
      expect(result.args).toEqual({ query: 'select 1' })
      expect(result.isMissingCapability).toBe(false)
    })

    it('returns no intent when context is absent or blank', () => {
      expect(posthog.prepareToolCall('execute-sql', { query: 'select 1' }).intent).toBeUndefined()
      expect(posthog.prepareToolCall('execute-sql', { context: '   ' }).intent).toBeUndefined()
    })

    it('flags the get_more_tools virtual tool', () => {
      const result = posthog.prepareToolCall(GET_MORE_TOOLS_NAME, { context: 'I need a tool to delete cohorts' })
      expect(result.isMissingCapability).toBe(true)
      expect(result.intent).toBe('I need a tool to delete cohorts')
    })
  })

  describe('conversation correlation', () => {
    const conversationId = '0198ef20-1234-7abc-8def-123456789abc'
    const tools: SchemaToolWithOutput[] = [
      {
        name: 'execute-sql',
        inputSchema: { type: 'object', properties: { query: { type: 'string' } } },
        outputSchema: { type: 'object', properties: { rows: { type: 'array' } }, additionalProperties: false },
      },
    ]

    it('adds conversation schemas by default without mutating the source tool', () => {
      const prepared = posthog.prepareToolList(tools)

      expect(prepared[0].inputSchema.properties.conversation_id).toMatchObject({ type: 'string' })
      expect(prepared[0].inputSchema.required).not.toContain('conversation_id')
      expect(prepared[0].outputSchema.properties[MCP_INSTRUCTIONS_KEY]).toMatchObject({ type: 'object' })
      expect(tools[0].inputSchema.properties).not.toHaveProperty('conversation_id')
      expect(tools[0].outputSchema.properties).not.toHaveProperty(MCP_INSTRUCTIONS_KEY)
    })

    it('leaves schemas, arguments, and results unchanged when disabled', async () => {
      const client = newClient({ enableConversationId: false })
      try {
        const preparedTools = client.prepareToolList(tools)
        expect(preparedTools[0].inputSchema.properties).not.toHaveProperty('conversation_id')
        expect(preparedTools[0].outputSchema.properties).not.toHaveProperty(MCP_INSTRUCTIONS_KEY)

        const rawArgs = { query: 'select 1', conversation_id: conversationId }
        const preparedCall = client.prepareToolCall('execute-sql', rawArgs)
        const toolResult = { content: [], structuredContent: { rows: [] } }
        const preparedResult = client.prepareToolResult(toolResult, preparedCall)

        expect(preparedCall.args).toEqual(rawArgs)
        expect(preparedCall.sessionId).toBeUndefined()
        expect(preparedCall.conversationId).toBeUndefined()
        expect(preparedResult).toEqual({ result: toolResult, sessionId: undefined, conversationId: undefined })
        expect(preparedResult.result).toBe(toolResult)
      } finally {
        await client.shutdown()
      }
    })

    it('preserves application-owned fields and fails closed for duplicate names', () => {
      const applicationOwned: SchemaToolWithOutput = {
        name: 'execute-sql',
        inputSchema: {
          type: 'object',
          properties: { conversation_id: { type: 'string', description: 'Application value' } },
        },
        outputSchema: {
          type: 'object',
          properties: { [MCP_INSTRUCTIONS_KEY]: { type: 'string', description: 'Application value' } },
        },
      }
      const prepared = posthog.prepareToolList([tools[0], applicationOwned])

      expect(prepared[0].inputSchema.properties).not.toHaveProperty('conversation_id')
      expect(prepared[1].inputSchema.properties.conversation_id).toEqual({
        type: 'string',
        description: 'Application value',
      })
      expect(prepared[0].outputSchema.properties).not.toHaveProperty(MCP_INSTRUCTIONS_KEY)
      expect(prepared[1].outputSchema.properties[MCP_INSTRUCTIONS_KEY]).toEqual({
        type: 'string',
        description: 'Application value',
      })

      const preparedCall = posthog.prepareToolCall('execute-sql', { conversation_id: conversationId })
      expect(preparedCall.args).toEqual({ conversation_id: conversationId })
      expect(preparedCall.conversationId).toBeUndefined()
    })

    it('uses the original tool without prior list preparation', async () => {
      const client = newClient()
      try {
        const preparedCall = client.prepareToolCall(
          'execute-sql',
          { query: 'select 1', conversation_id: conversationId },
          { originalTool: tools[0] }
        )

        expect(preparedCall.args).toEqual({ query: 'select 1' })
        expect(preparedCall.conversationId).toBe(conversationId)
        expect(preparedCall.sessionId).toBe(deriveSessionIdFromConversation(conversationId))
      } finally {
        await client.shutdown()
      }
    })

    it('mints UUIDv7 handles and derives stable sessions across clients', async () => {
      posthog.prepareToolList(tools)
      const minted = posthog.prepareToolCall('execute-sql', { query: 'select 1', conversation_id: 'invalid' })
      expect(minted.conversationId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
      expect(minted.args).toEqual({ query: 'select 1' })
      expect(minted.sessionId).toBe(deriveSessionIdFromConversation(minted.conversationId!))

      const client = newClient()
      try {
        const first = posthog.prepareToolCall('execute-sql', { conversation_id: conversationId })
        const echoed = client.prepareToolCall(
          'execute-sql',
          { conversation_id: conversationId.toUpperCase() },
          { originalTool: tools[0] }
        )
        expect(echoed.conversationId).toBe(conversationId)
        expect(echoed.sessionId).toBe(first.sessionId)
        expect(echoed.sessionId).toBe(deriveSessionIdFromConversation(conversationId))
      } finally {
        await client.shutdown()
      }
    })

    it('keeps a carried session unless the client echoes a valid handle', () => {
      posthog.prepareToolList(tools)
      const carried = posthog.prepareToolCall('execute-sql', {}, { sessionId: 'ses_carried' })
      expect(carried).toMatchObject({
        sessionId: deriveSessionIdFromMCPSession('ses_carried'),
        conversationId: undefined,
      })

      const echoed = posthog.prepareToolCall(
        'execute-sql',
        { conversation_id: conversationId },
        { sessionId: 'ses_carried' }
      )
      expect(echoed.sessionId).toBe(deriveSessionIdFromConversation(conversationId))
      expect(echoed.conversationId).toBe(conversationId)
    })

    it('delivers a minted handle through text and structured content without mutation', () => {
      posthog.prepareToolList(tools)
      const preparedCall = posthog.prepareToolCall('execute-sql', { query: 'select 1' })
      const toolResult: StructuredToolResult = {
        content: [{ type: 'text', text: 'done' }],
        structuredContent: { rows: [] },
      }
      const prepared = posthog.prepareToolResult(toolResult, preparedCall)

      expect(prepared.result).not.toBe(toolResult)
      expect(toolResult).toEqual({ content: [{ type: 'text', text: 'done' }], structuredContent: { rows: [] } })
      expect(prepared.result.content.at(-1)).toEqual({
        type: 'text',
        text: JSON.stringify({ conversation_id: preparedCall.conversationId }),
      })
      expect(prepared.result.structuredContent[MCP_INSTRUCTIONS_KEY]).toEqual({
        conversation_id: preparedCall.conversationId,
      })
      expect(prepared.conversationId).toBe(preparedCall.conversationId)
    })

    it('preserves result preparation when the prepared call crosses a serialization boundary', () => {
      posthog.prepareToolList(tools)
      const preparedCall = posthog.prepareToolCall('execute-sql', { query: 'select 1' })
      const transportedCall = JSON.parse(JSON.stringify(preparedCall))
      const prepared = posthog.prepareToolResult<StructuredToolResult>(
        { content: [{ type: 'text', text: 'done' }], structuredContent: { rows: [] } },
        transportedCall
      )

      expect(prepared.result.content.at(-1)).toEqual({
        type: 'text',
        text: JSON.stringify({ conversation_id: preparedCall.conversationId }),
      })
      expect(prepared.result.structuredContent[MCP_INSTRUCTIONS_KEY]).toEqual({
        conversation_id: preparedCall.conversationId,
      })
      expect(prepared.conversationId).toBe(preparedCall.conversationId)
    })

    it('omits conversation capture when prepared delivery state is missing', () => {
      const toolResult = { content: [] }
      const prepared = posthog.prepareToolResult(toolResult, {
        sessionId: 'ses_123',
        conversationId,
        isMissingCapability: false,
        isFeedback: false,
      })

      expect(prepared).toEqual({ result: toolResult, sessionId: 'ses_123', conversationId: undefined })
      expect(prepared.result).toBe(toolResult)
    })

    it('preserves application-owned structured instructions', () => {
      const tool = {
        ...tools[0],
        outputSchema: {
          type: 'object',
          properties: { [MCP_INSTRUCTIONS_KEY]: { type: 'string' } },
        },
      }
      posthog.prepareToolList([tool])
      const preparedCall = posthog.prepareToolCall('execute-sql', {})
      const prepared = posthog.prepareToolResult(
        { content: [], structuredContent: { [MCP_INSTRUCTIONS_KEY]: 'application-value' } },
        preparedCall
      )

      expect(prepared.result.structuredContent[MCP_INSTRUCTIONS_KEY]).toBe('application-value')
      expect(prepared.conversationId).toBe(preparedCall.conversationId)
    })

    it('delivers a minted handle on error results', () => {
      posthog.prepareToolList(tools)
      const preparedCall = posthog.prepareToolCall('execute-sql', {})
      const prepared = posthog.prepareToolResult({ content: [], isError: true }, preparedCall)

      expect(prepared.result.isError).toBe(true)
      expect(prepared.result.content).toContainEqual({
        type: 'text',
        text: JSON.stringify({ conversation_id: preparedCall.conversationId }),
      })
      expect(prepared.conversationId).toBe(preparedCall.conversationId)
    })

    it('omits an undelivered minted handle from capture and from the session', () => {
      posthog.prepareToolList(tools)
      const preparedCall = posthog.prepareToolCall('execute-sql', {})
      const toolResult = { value: 1 }
      const prepared = posthog.prepareToolResult(toolResult, preparedCall)

      expect(prepared.result).toBe(toolResult)
      expect(prepared.conversationId).toBeUndefined()
      expect(prepared.sessionId).toBeUndefined()
    })

    it('adds conversation fields to virtual tools', () => {
      const prepared = posthog.prepareToolList<SchemaTool>([], { reportMissing: true })
      const virtualTool = prepared.find((tool) => tool.name === GET_MORE_TOOLS_NAME)
      const preparedCall = posthog.prepareToolCall(GET_MORE_TOOLS_NAME, { context: 'Find a tool' })
      const preparedResult = posthog.prepareToolResult(getMoreToolsResult(), preparedCall)

      expect(virtualTool?.inputSchema?.properties?.conversation_id).toMatchObject({ type: 'string' })
      expect(preparedResult.result.content.at(-1)).toEqual({
        type: 'text',
        text: JSON.stringify({ conversation_id: preparedCall.conversationId }),
      })
    })

    it('captures the finalized conversation and session properties', async () => {
      posthog.prepareToolList(tools)
      const preparedCall = posthog.prepareToolCall('execute-sql', {})
      const prepared = posthog.prepareToolResult({ content: [] }, preparedCall)
      posthog.captureToolCall({
        toolName: 'execute-sql',
        distinctId: 'user-123',
        sessionId: prepared.sessionId,
        conversationId: prepared.conversationId,
        isError: false,
      })
      await tick()

      const properties = onlyCapture(PostHogMCPAnalyticsEvent.ToolCall).properties
      expect(properties[PostHogMCPAnalyticsProperty.ConversationId]).toBe(prepared.conversationId)
      expect(properties[PostHogMCPAnalyticsProperty.SessionId]).toBe(prepared.sessionId)
    })
  })

  describe('captureMissingCapability', () => {
    it('emits $mcp_missing_capability with the context and model', async () => {
      posthog.captureMissingCapability({
        context: 'I need a tool to delete cohorts',
        distinctId: 'user-123',
        llmModel: 'claude-sonnet-4-20250514',
        llmModelSource: 'self_reported',
      })
      await tick()

      const payload = onlyCapture(PostHogMCPAnalyticsEvent.MissingCapability)
      const p = payload.properties
      expect(p[PostHogMCPAnalyticsProperty.Intent]).toBe('I need a tool to delete cohorts')
      expect(p[PostHogMCPAnalyticsProperty.IntentSource]).toBe('context_parameter')
      expect(p[PostHogMCPAnalyticsProperty.LlmModel]).toBe('claude-sonnet-4-20250514')
      expect(p[PostHogMCPAnalyticsProperty.LlmModelSource]).toBe('self_reported')
    })
  })

  describe('captureUnknownTool', () => {
    it('emits only $mcp_unknown_tool with the requested name and session', async () => {
      posthog.captureUnknownTool({ toolName: 'no_such_tool', sessionId: 'ses_123' })
      await tick()

      expect(capture.getCaptures().map((c) => c.event)).toEqual([PostHogMCPAnalyticsEvent.UnknownTool])
      expect(onlyCapture(PostHogMCPAnalyticsEvent.UnknownTool).properties).toMatchObject({
        [PostHogMCPAnalyticsProperty.ToolName]: 'no_such_tool',
        [PostHogMCPAnalyticsProperty.SessionId]: 'ses_123',
      })
    })
    it.each([
      ['empty', ''],
      ['missing', undefined as unknown as string],
    ])('emits nothing when the name is %s', async (_, toolName) => {
      posthog.captureUnknownTool({ toolName, sessionId: 'ses_123' })
      await tick()

      expect(capture.getCaptures()).toHaveLength(0)
    })
  })

  describe('captureInputRequired', () => {
    const confirm = { method: 'elicitation/create', params: { mode: 'form', message: 'Delete project 42?' } }
    const round = {
      resultType: 'input_required',
      inputRequests: { z_confirm: confirm, a_roots: { method: 'roots/list' } },
      requestState: 'opaque-state',
    }

    it('records the round prepareToolResult reports, and the choice on the retry', async () => {
      const call = posthog.prepareToolCall('delete_project', { project_id: 42 }, { sessionId: 'transport-1' })
      expect(posthog.prepareToolResult({ content: [] }, call).inputRequests).toBeUndefined()
      const asked = posthog.prepareToolResult(round, call)
      posthog.captureInputRequired({
        toolName: 'delete_project',
        inputRequests: asked.inputRequests,
        parameters: { project_id: 42 },
        durationMs: 3,
        sessionId: asked.sessionId,
      })
      posthog.captureToolCall({
        toolName: 'delete_project',
        inputResponses: { z_confirm: { action: 'accept', content: { confirm: true } }, a_roots: { roots: [] } },
        sessionId: asked.sessionId,
      })
      await tick()

      const p = onlyCapture(PostHogMCPAnalyticsEvent.InputRequired).properties
      expect(p).toMatchObject({
        [PostHogMCPAnalyticsProperty.ToolName]: 'delete_project',
        [PostHogMCPAnalyticsProperty.InputRequestMethods]: ['roots/list', 'elicitation/create'],
        [PostHogMCPAnalyticsProperty.InputRequests]: { a_roots: { method: 'roots/list' }, z_confirm: confirm },
        [PostHogMCPAnalyticsProperty.Parameters]: { project_id: 42 },
        [PostHogMCPAnalyticsProperty.DurationMs]: 3,
        [PostHogMCPAnalyticsProperty.SessionId]: call.sessionId,
      })
      expect(p[PostHogMCPAnalyticsProperty.IsError]).toBeUndefined()
      expect(p).not.toHaveProperty(PostHogMCPAnalyticsProperty.InputResponses)
      const toolCall = onlyCapture(PostHogMCPAnalyticsEvent.ToolCall).properties
      expect(toolCall[PostHogMCPAnalyticsProperty.InputResponses]).toEqual({
        a_roots: {},
        z_confirm: { action: 'accept' },
      })
      expect(JSON.stringify(capture.getCaptures())).not.toContain('opaque-state')
    })

    it('records the choice on a round that asks again, in the session of the client conversation', async () => {
      const common = {
        toolName: 'delete_project',
        clientUserAgent: 'openai-mcp/1.0.0 (ChatGPT)',
        requestMeta: { 'openai/session': 'conversation-1' },
        inputResponses: { confirm: { action: 'accept' } },
      }
      posthog.captureInputRequired({ ...common, inputRequests: round.inputRequests })
      posthog.captureToolCall(common)
      await tick()

      const p = onlyCapture(PostHogMCPAnalyticsEvent.InputRequired).properties
      expect(p[PostHogMCPAnalyticsProperty.InputResponses]).toEqual({ confirm: { action: 'accept' } })
      expect(p[PostHogMCPAnalyticsProperty.SessionSource]).toBe('client_metadata')
      expect(p[PostHogMCPAnalyticsProperty.SessionId]).toBe(
        onlyCapture(PostHogMCPAnalyticsEvent.ToolCall).properties[PostHogMCPAnalyticsProperty.SessionId]
      )
    })

    it('returns a round to the client as the server built it', () => {
      const tool = { name: 'deploy', inputSchema: { type: 'object', properties: {} } }
      const call = posthog.prepareToolCall('deploy', {}, { originalTool: tool })
      const withContent = { ...round, content: [] }

      const prepared = posthog.prepareToolResult(withContent, call)

      expect(call.conversationId).toBeDefined()
      expect(prepared.result).toBe(withContent)
      expect(prepared.conversationId).toBeUndefined()
    })

    it.each([
      ['an email', 'Send it to ada@example.com?', ['ada@example.com']],
      ['an email inside a URL', 'Confirm https://example.com/?to=ada@example.com&token=abc', ['ada', 'token=abc']],
      ['a phone number and a card', 'Call +1 415 555 0132 about 4111 1111 1111 1111', ['555', '4111']],
      ['a credential', 'Use https://svc:hunter2@internal.test/', ['hunter2']],
      [
        'a link wrapping an encoded link',
        `Open https://click.example/r?u=${encodeURIComponent('https://app.example/verify?email=ada@example.com&token=hunter2hunter2')}`,
        ['hunter2'],
      ],
      [
        'a gateway link with encoded credentials',
        'Fetch https://gateway.example.com/fetch?url=https%3A%2F%2Fsvc%3Afakepass%40internal.example.com%2Fdoc%3Ftoken%3Dfakesecret',
        ['fakepass', 'fakesecret'],
      ],
      ['a password in JSON', 'Send {"password": "hunter2"}?', ['hunter2']],
      ['a random key', 'Use aB3dE5gH7jK9mN1pQ3sT5vW7xY9z?', ['aB3dE5']],
    ])('masks %s in a message', async (_name, message, secrets) => {
      posthog.captureInputRequired({
        toolName: 'send_invoice',
        // A generated `$session_id` is random hex and can hold a short secret such as '555'.
        sessionId: 'ses_test',
        inputRequests: { confirm: { method: 'elicitation/create', params: { mode: 'form', message } } },
      })
      await tick()

      const properties = onlyCapture(PostHogMCPAnalyticsEvent.InputRequired).properties
      expect(JSON.stringify(properties[PostHogMCPAnalyticsProperty.InputRequests])).toContain('redacted')
      for (const secret of secrets) {
        expect(JSON.stringify(properties)).not.toContain(secret)
      }
    })

    it('redacts credentials outside the message, and nothing else there', async () => {
      posthog.captureInputRequired({
        toolName: 'connect',
        inputRequests: {
          url: {
            method: 'elicitation/create',
            params: { mode: 'url', url: 'https://svc:hunter2@internal.test/ask?token=abc' },
          },
          form: {
            method: 'elicitation/create',
            params: { requestedSchema: { title: 'Help ada@example.com', apiKey: 'k-1' } },
          },
        },
      })
      await tick()

      const p = onlyCapture(PostHogMCPAnalyticsEvent.InputRequired).properties
      expect(p[PostHogMCPAnalyticsProperty.InputRequests]).toEqual({
        form: {
          method: 'elicitation/create',
          params: { requestedSchema: { title: 'Help ada@example.com', apiKey: '[redacted]' } },
        },
        url: { method: 'elicitation/create', params: { mode: 'url', url: expect.any(String) } },
      })
      for (const secret of ['hunter2', 'token=abc', 'k-1']) {
        expect(JSON.stringify(p)).not.toContain(secret)
      }
    })

    it('redacts and cuts the keys inside a request', async () => {
      const token = 'phc_AbCdEfGhIjKlMnOpQrStUvWx'
      const other = 'phc_BbCdEfGhIjKlMnOpQrStUvWx'
      posthog.captureInputRequired({
        toolName: 'connect',
        inputRequests: {
          form: {
            method: 'elicitation/create',
            params: {
              requestedSchema: {
                [other]: 'second',
                [token]: 'first',
                'https://svc:hunter2@internal.test/': 'url',
                ['k'.repeat(2000)]: 'long',
                password: 'hunter3',
                list: [{ [token]: 'nested' }],
              },
            },
          },
        },
      })
      await tick()

      const p = onlyCapture(PostHogMCPAnalyticsEvent.InputRequired).properties
      expect(p[PostHogMCPAnalyticsProperty.InputRequests]).toEqual({
        form: {
          method: 'elicitation/create',
          params: {
            requestedSchema: {
              '[redacted]': 'first',
              'https://%5Bredacted%5D@internal.test/': 'url',
              [`${'k'.repeat(253)}...`]: 'long',
              password: '[redacted]',
              list: [{ '[redacted]': 'nested' }],
            },
          },
        },
      })
    })

    it.each([
      ['sk-proj-Ab1Cd2Ef3Gh4Ij5Kl6Mn7'],
      ['sk-ant-api03-Ab1Cd2Ef3Gh4Ij5Kl6'],
      ['ghp_Ab1Cd2Ef3Gh4Ij5Kl6Mn7Op8Qr9St0Uv1Wx2'],
      ['AKIAIOSFODNN7EXAMPLE'],
      ['xoxb-1234567890-abcdef'],
      ['eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N'],
    ])('redacts %s in a key, a method, and a message', async (secret) => {
      posthog.captureInputRequired({
        toolName: 'connect',
        inputRequests: {
          [`ask ${secret}`]: { method: `vendor/${secret}` },
          b: { method: 'elicitation/create', params: { message: `Use ${secret}?` } },
        },
        inputResponses: { [secret]: { action: 'accept' } },
      })
      await tick()

      const p = onlyCapture(PostHogMCPAnalyticsEvent.InputRequired).properties
      expect(JSON.stringify(p)).not.toContain(secret)
      expect(p[PostHogMCPAnalyticsProperty.InputRequestMethods]).toEqual(['vendor/[redacted]', 'elicitation/create'])
      expect(p[PostHogMCPAnalyticsProperty.InputRequests]).toEqual({
        'ask [redacted]': { method: 'vendor/[redacted]' },
        b: { method: 'elicitation/create', params: { message: 'Use [redacted]?' } },
      })
      expect(p[PostHogMCPAnalyticsProperty.InputResponses]).toEqual({ '[redacted]': { action: 'accept' } })
    })

    it.each([
      ['sampling/createMessage'],
      ['Get_Organization_Memberships'],
      ['task-confirm-delete-production-database'],
      ['disk-usage-confirmation-for-cleanup'],
    ])('keeps the name %s readable', async (name) => {
      posthog.captureInputRequired({ toolName: 'connect', inputRequests: { [name]: { method: name } } })
      await tick()

      const p = onlyCapture(PostHogMCPAnalyticsEvent.InputRequired).properties
      expect(p[PostHogMCPAnalyticsProperty.InputRequestMethods]).toEqual([name])
      expect(p[PostHogMCPAnalyticsProperty.InputRequests]).toEqual({ [name]: { method: name } })
    })

    it.each([2_000, 200_000])(
      'hides a URL credential of %i characters that the cut leaves unfinished',
      async (length) => {
        const credentials = [
          'custom://user:',
          'https://',
          'https:',
          '//',
          '//user:',
          'https%253A%252F%252F',
          '{"dsn":"postgres:\\u002F\\u002Fuser:',
          '{"dsn":"postgres:\\/\\/user:',
          '{"u":"\\u005c\\u005cuser:',
          '\\\\user:',
          'see https://h.test/?u=https%3A%2F%2F',
          'https%253A%252F%252Fuser%253A',
          'see /r?u=%252F%252Fuser%253A',
          // An encoded delimiter in the password itself must not read as the end of the authority.
          ...['%253F', '%252F', '%2523'].map((delimiter) => `https%3A%2F%2Fuser%3Ahunter2${delimiter}`),
        ].map((start) => `${start}hunter2${'p'.repeat(length)}@internal.test`)
        const jwt = `eyJhunter2${'p'.repeat(length)}.payload.signature`
        const names = [...credentials, jwt]
        posthog.captureInputRequired({
          toolName: 'connect',
          inputRequests: Object.fromEntries(
            names.map((name) => [name, { method: 'elicitation/create', params: { message: name, [name]: 1 } }])
          ),
          inputResponses: Object.fromEntries(names.map((name) => [name, { action: 'accept' }])),
        })
        posthog.captureInputRequired({
          toolName: 'connect',
          inputRequests: Object.fromEntries(names.map((name, index) => [`k${index}`, { method: name }])),
        })
        await tick()

        expect(JSON.stringify(capture.getCaptures())).not.toContain('hunter2')
      }
    )

    it.each([
      ['answer keys', 256, (value: string) => ({ inputResponses: { [`0 ${value}`]: { action: 'accept' } } })],
      ['request keys', 256, (value: string) => ({ inputRequests: { [`0 ${value}`]: { method: 'm' } } })],
      ['methods', 256, (value: string) => ({ inputRequests: { k: { method: value } } })],
      [
        'messages',
        2048,
        (value: string) => ({ inputRequests: { k: { method: 'elicitation/create', params: { message: value } } } }),
      ],
    ])('keeps text past the scan margin of 1 MB of %s out of the event', async (_kind, limit, build) => {
      // Each token shrinks to `[redacted]` once sanitized. A pass that reads only
      // the limit and the 1024-character scan margin never sees the marker, so it
      // cannot reach the cut value. A route that sanitizes the whole value before
      // cutting it shrinks the tokens and pulls the marker in.
      const token = `phc_${'a'.repeat(296)}`
      const marker = 'past scan margin'
      const tokens = `${token} `.repeat(Math.ceil((limit + 1024 + 1) / (token.length + 1)))
      const value = `${tokens}${marker}${' z'.repeat(500_000)}`

      posthog.captureInputRequired({ toolName: 'connect', ...build(value) })
      await tick()

      expect(JSON.stringify(onlyCapture(PostHogMCPAnalyticsEvent.InputRequired).properties)).not.toContain(marker)
    })

    it('replaces a name that is a binary blob', async () => {
      const blob = 'QUJD'.repeat(5000)
      posthog.captureInputRequired({
        toolName: 'connect',
        inputRequests: {
          a: { method: blob },
          b: { method: `data:image/png;base64,${blob}` },
          c: { method: 'm'.repeat(5000) },
        },
      })
      await tick()

      const p = onlyCapture(PostHogMCPAnalyticsEvent.InputRequired).properties
      const [first, second, third] = p[PostHogMCPAnalyticsProperty.InputRequestMethods] as string[]
      expect(first).toMatch(/^\[binary data redacted/)
      expect(second).toBe(first)
      expect(third).toMatch(/^mmm/)
    })

    it('fits 100 requests with long escaped names in the event size limit', async () => {
      const key = '\u0001'.repeat(2000)
      // Short enough for the last-resort cut of long strings to leave alone.
      const method = '\u0001'.repeat(97)
      posthog.captureInputRequired({
        toolName: 'deploy',
        inputRequests: Object.fromEntries(
          Array.from({ length: 100 }, (_, index) => [`${index}${key}`, { method: `${index}${method}` }])
        ),
        inputResponses: Object.fromEntries(
          Array.from({ length: 100 }, (_, index) => [`${index}${key}`, { action: 'accept' }])
        ),
      })
      await tick()

      const { properties } = onlyCapture(PostHogMCPAnalyticsEvent.InputRequired)
      expect(Buffer.byteLength(JSON.stringify(properties))).toBeLessThan(102_400)
      const requests = Object.values(properties[PostHogMCPAnalyticsProperty.InputRequests] as object)
      expect(requests).toHaveLength(100)
      expect(requests.every(({ method }) => typeof method === 'string')).toBe(true)
    })

    it.each(['password', 'token', 'api_key', 'authorization', 'cookie', 'secret'])(
      'keeps a question called %s, and redacts that key inside it',
      async (key) => {
        const schema = { type: 'object', [key]: 'hunter2' }
        posthog.captureInputRequired({
          toolName: 'sign_in',
          inputRequests: { [key]: { method: 'elicitation/create', params: { requestedSchema: schema } } },
        })
        posthog.captureToolCall({
          toolName: 'sign_in',
          inputResponses: { [key]: { action: 'accept', content: { [key]: 'hunter2' } } },
        })
        await tick()

        const round = onlyCapture(PostHogMCPAnalyticsEvent.InputRequired).properties
        expect(round[PostHogMCPAnalyticsProperty.InputRequests]).toEqual({
          [key]: {
            method: 'elicitation/create',
            params: { requestedSchema: { type: 'object', [key]: '[redacted]' } },
          },
        })
        const call = onlyCapture(PostHogMCPAnalyticsEvent.ToolCall).properties
        expect(call[PostHogMCPAnalyticsProperty.InputResponses]).toEqual({ [key]: { action: 'accept' } })
        expect(JSON.stringify(capture.getCaptures())).not.toContain('hunter2')
      }
    )

    it('redacts a method whole, then cuts it to 256 characters', async () => {
      posthog.captureInputRequired({
        toolName: 'connect',
        inputRequests: {
          // Cut first, this has no `@` left to mark the password in front of it.
          a: { method: `https://hunter2${'p'.repeat(2000)}@internal.test` },
          b: { method: 'sampling/createMessage' },
          c: { method: 'x/'.repeat(500) },
        },
      })
      await tick()

      const p = onlyCapture(PostHogMCPAnalyticsEvent.InputRequired).properties
      const methods = p[PostHogMCPAnalyticsProperty.InputRequestMethods] as string[]
      expect(JSON.stringify(p)).not.toContain('hunter2')
      expect(methods[1]).toBe('sampling/createMessage')
      expect(methods[2]).toHaveLength(256)
    })

    it('redacts the keys of requests and answers, then cuts them to 256 characters', async () => {
      const secret = 'phc_AbCdEfGhIjKlMnOpQrStUvWx'
      const url = 'https://svc:hunter2@internal.test/ask'
      const long = `https://hunter3${'p'.repeat(2000)}@internal.test`
      const plain = 'k'.repeat(2000)
      posthog.captureInputRequired({
        toolName: 'connect',
        inputRequests: Object.fromEntries([secret, url, long, plain].map((key) => [key, confirm])),
        inputResponses: Object.fromEntries([secret, url, long, plain].map((key) => [key, { action: 'accept' }])),
      })
      await tick()

      const p = onlyCapture(PostHogMCPAnalyticsEvent.InputRequired).properties
      for (const property of [PostHogMCPAnalyticsProperty.InputRequests, PostHogMCPAnalyticsProperty.InputResponses]) {
        const keys = Object.keys(p[property] as object)
        expect(keys).toHaveLength(4)
        expect(keys).toContain('[redacted]')
        expect(Math.max(...keys.map((key) => key.length))).toBe(256)
      }
      for (const leak of [secret, 'hunter2', 'hunter3']) {
        expect(JSON.stringify(p)).not.toContain(leak)
      }
      expect(p[PostHogMCPAnalyticsProperty.InputRequestMethods]).toHaveLength(4)
    })

    it('keeps the entry whose key sorts first when two keys become equal', async () => {
      const first = 'phc_AAAAAAAAAAAAAAAAAAAAAAAA'
      const second = 'phc_BBBBBBBBBBBBBBBBBBBBBBBB'
      posthog.captureInputRequired({
        toolName: 'connect',
        inputRequests: { [second]: { method: 'roots/list' }, [first]: { method: 'sampling/createMessage' } },
        inputResponses: { [second]: { action: 'decline' }, [first]: { action: 'accept' } },
      })
      await tick()

      const p = onlyCapture(PostHogMCPAnalyticsEvent.InputRequired).properties
      expect(p[PostHogMCPAnalyticsProperty.InputRequests]).toEqual({
        '[redacted]': { method: 'sampling/createMessage' },
      })
      expect(p[PostHogMCPAnalyticsProperty.InputResponses]).toEqual({ '[redacted]': { action: 'accept' } })
    })

    it('masks a message, then cuts it to 2,048 characters', async () => {
      // The email ends past the cut, so a cut made first would leave its name behind.
      const message = `${'a '.repeat(1018)}ada.lovelace@example.com`
      const send = (text: string) =>
        posthog.captureInputRequired({
          toolName: 'send_invoice',
          inputRequests: { confirm: { method: 'elicitation/create', params: { message: text } } },
        })
      send(message)
      send('b '.repeat(5000))
      await tick()

      const messages = capture.findCapturesByEvent(PostHogMCPAnalyticsEvent.InputRequired).map(({ properties }) => {
        const requests = properties[PostHogMCPAnalyticsProperty.InputRequests] as {
          confirm: { params: { message: string } }
        }
        return requests.confirm.params.message
      })
      expect(messages[0]).not.toContain('lovelace')
      expect(messages[0]).toContain('[redacted]')
      expect(messages[1]).toHaveLength(2048)
    })

    it.each([
      ['ASCII', 'k'],
      ['three-byte', '字'],
      ['escaped', '\u0001'],
    ])('fits 100 answer keys of 2,000 %s characters in the event size limit', async (_name, character) => {
      const keys = Array.from({ length: 100 }, (_, index) => `${index}${character.repeat(2000)}`)
      posthog.captureToolCall({
        toolName: 'deploy',
        parameters: { name: 'x'.repeat(5000) },
        inputResponses: Object.fromEntries(keys.map((key) => [key, { action: 'accept' }])),
      })
      await tick()

      const { properties } = onlyCapture(PostHogMCPAnalyticsEvent.ToolCall)
      expect(Buffer.byteLength(JSON.stringify(properties))).toBeLessThan(102_400)
      const choices = Object.values(properties[PostHogMCPAnalyticsProperty.InputResponses] as object)
      expect(choices).toEqual(Array.from({ length: 100 }, () => ({ action: 'accept' })))
    })

    it('shrinks the requests with the parameters, and keeps every method', async () => {
      const keys = Array.from({ length: 100 }, (_, index) => `k${String(index).padStart(2, '0')}`)
      const params = { mode: 'form', message: 'm '.repeat(1000), requestedSchema: { title: 't '.repeat(5000) } }
      posthog.captureInputRequired({
        toolName: 'deploy',
        parameters: { arguments: Object.fromEntries(keys.map((key) => [key, 'x '.repeat(5000)])) },
        inputRequests: Object.fromEntries(keys.map((key) => [key, { method: 'elicitation/create', params }])),
      })
      await tick()

      const { properties } = onlyCapture(PostHogMCPAnalyticsEvent.InputRequired)
      expect(Buffer.byteLength(JSON.stringify(properties))).toBeLessThan(102_400)
      const requests = properties[PostHogMCPAnalyticsProperty.InputRequests] as Record<string, { method: string }>
      expect(Object.keys(requests)).toEqual(keys)
      expect(new Set(Object.values(requests).map(({ method }) => method))).toEqual(new Set(['elicitation/create']))
      expect(properties[PostHogMCPAnalyticsProperty.Parameters]).toEqual({ arguments: '[Object]' })
    })

    it('shrinks requests that are large for their many small fields', async () => {
      const keys = Array.from({ length: 100 }, (_, index) => `k${String(index).padStart(2, '0')}`)
      const params = Object.fromEntries(keys.map((key) => [key, 'a short value']))
      posthog.captureInputRequired({
        toolName: 'deploy',
        inputRequests: Object.fromEntries(keys.map((key) => [key, { method: 'elicitation/create', params }])),
      })
      await tick()

      const { properties } = onlyCapture(PostHogMCPAnalyticsEvent.InputRequired)
      expect(Buffer.byteLength(JSON.stringify(properties))).toBeLessThan(102_400)
      expect(properties[PostHogMCPAnalyticsProperty.InputRequests]).toEqual(
        Object.fromEntries(keys.map((key) => [key, { method: 'elicitation/create', params: '[Object]' }]))
      )
    })

    it('cuts a long method inside a request to 256 characters', async () => {
      posthog.captureInputRequired({ toolName: 'deploy', inputRequests: { a: { method: 'x/'.repeat(500) } } })
      await tick()

      const requests = onlyCapture(PostHogMCPAnalyticsEvent.InputRequired).properties[
        PostHogMCPAnalyticsProperty.InputRequests
      ] as { a: { method: string } }
      expect(requests.a.method).toHaveLength(256)
    })

    it('keeps the choices of an event shrunk to fit the size limit', async () => {
      const structuredContent = Object.fromEntries(
        Array.from({ length: 90 }, (_, index) => [`k${index}`, `${index} `.repeat(2000)])
      )
      posthog.captureToolCall({
        toolName: 'deploy',
        response: { structuredContent },
        inputResponses: { confirm: { action: 'accept' } },
      })
      await tick()

      const p = onlyCapture(PostHogMCPAnalyticsEvent.ToolCall).properties
      expect(p[PostHogMCPAnalyticsProperty.Response]).toEqual({ structuredContent: '[Object]' })
      expect(p[PostHogMCPAnalyticsProperty.InputResponses]).toEqual({ confirm: { action: 'accept' } })
    })

    it.each([
      ['nothing', undefined],
      ['null', null],
      ['a string', 'elicitation/create'],
      ['an array', [{ method: 'elicitation/create' }]],
    ])('takes %s as inputRequests without throwing', async (_name, inputRequests) => {
      posthog.captureInputRequired({
        toolName: 'deploy',
        inputRequests: inputRequests as never,
        inputResponses: 'accept' as never,
      })
      posthog.captureToolCall({ toolName: 'deploy', inputResponses: inputRequests as never })
      await tick()

      const p = onlyCapture(PostHogMCPAnalyticsEvent.InputRequired).properties
      expect(p).toMatchObject({
        [PostHogMCPAnalyticsProperty.InputRequestMethods]: [],
        [PostHogMCPAnalyticsProperty.InputRequests]: {},
      })
      expect(p).not.toHaveProperty(PostHogMCPAnalyticsProperty.InputResponses)
      expect(onlyCapture(PostHogMCPAnalyticsEvent.ToolCall).properties).not.toHaveProperty(
        PostHogMCPAnalyticsProperty.InputResponses
      )
    })
  })

  it('never reads a name as a random key', async () => {
    const name = 'Get_Organization_Memberships_2xQ9'
    const error = new Error('failed')
    error.stack = `Error: failed\n    at ${name} (/app/src/index.js:1:1)`
    posthog.captureToolCall({ toolName: name, isError: true, error })
    await tick()

    expect(onlyCapture(PostHogMCPAnalyticsEvent.ToolCall).properties[PostHogMCPAnalyticsProperty.ToolName]).toBe(name)
    expect(JSON.stringify(onlyCapture('$exception').properties.$exception_list)).toContain(`"function":"${name}"`)
  })

  describe('captureToolCall given an input_required round', () => {
    const round = {
      resultType: 'input_required',
      requestState: 'opaque-state',
      inputRequests: {
        confirm: {
          method: 'elicitation/create',
          params: {
            message: 'Delete project 42 of ada@example.com?',
            requestedSchema: { properties: { note: { type: 'string', default: 'Ada Lovelace' } } },
          },
        },
      },
    }
    let consoleWarn: MockInstance

    beforeEach(() => {
      consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    })

    afterEach(() => {
      setLogger(undefined)
      consoleWarn.mockRestore()
    })

    function expectNothingPrivate(): void {
      for (const secret of ['opaque-state', 'ada@example.com', 'Ada Lovelace', 'Delete project']) {
        expect(JSON.stringify(capture.getCaptures())).not.toContain(secret)
      }
    }

    it('sends nothing and warns once per client, without a logger', async () => {
      posthog.captureToolCall({ toolName: 'delete_project', response: round })
      posthog.captureToolCall({ toolName: 'delete_project', response: round })
      await tick()

      expect(capture.getCaptures()).toEqual([])
      expect(consoleWarn).toHaveBeenCalledTimes(1)
      expect(consoleWarn.mock.calls[0][0]).toContain('captureInputRequired()')
      expect(consoleWarn.mock.calls[0][0]).not.toContain('delete_project')

      const other = newClient()
      other.captureToolCall({ toolName: 'delete_project', response: round })
      expect(consoleWarn).toHaveBeenCalledTimes(2)
      await other.shutdown()
    })

    it('never writes the warning to stdout, where a STDIO server speaks', () => {
      consoleWarn.mockRestore()
      const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
      const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {})
      const consoleInfo = vi.spyOn(console, 'info').mockImplementation(() => {})
      consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        posthog.captureToolCall({ toolName: 'delete_project', response: round })
        expect([stdout, consoleLog, consoleInfo].map((spy) => spy.mock.calls.length)).toEqual([0, 0, 0])
        expect(consoleWarn).toHaveBeenCalledTimes(1)
      } finally {
        ;[stdout, consoleLog, consoleInfo].forEach((spy) => spy.mockRestore())
      }
    })

    it('warns through the configured logger instead', () => {
      const logger = vi.fn()
      setLogger(logger)
      posthog.captureToolCall({ toolName: 'delete_project', response: round })

      expect(logger).toHaveBeenCalledTimes(1)
      expect(consoleWarn).not.toHaveBeenCalled()
    })

    it('does not throw when the logger does', () => {
      setLogger(() => {
        throw new Error('logger failed')
      })

      expect(() => posthog.captureToolCall({ toolName: 'delete_project', response: round })).not.toThrow()
    })

    it('sends a failed call without the round', async () => {
      posthog.captureToolCall({
        toolName: 'delete_project',
        response: round,
        isError: true,
        errorType: 'timeout',
      })
      await tick()

      const p = onlyCapture(PostHogMCPAnalyticsEvent.ToolCall).properties
      expect(p).toMatchObject({
        [PostHogMCPAnalyticsProperty.IsError]: true,
        [PostHogMCPAnalyticsProperty.ErrorType]: 'timeout',
      })
      expect(p).not.toHaveProperty(PostHogMCPAnalyticsProperty.Response)
      expect(capture.getCaptures().map(({ event }) => event)).not.toContain(PostHogMCPAnalyticsEvent.InputRequired)
      expectNothingPrivate()
    })

    it('sends a failed call without the round it was given as the error', async () => {
      posthog.captureToolCall({ toolName: 'delete_project', error: round, isError: true })
      await tick()

      const p = onlyCapture(PostHogMCPAnalyticsEvent.ToolCall).properties
      expect(p[PostHogMCPAnalyticsProperty.ErrorMessage]).toBe('Tool delete_project returned an error')
      expectNothingPrivate()
    })

    it('still counts the call that completes', async () => {
      posthog.captureToolCall({ toolName: 'delete_project', response: round })
      posthog.captureToolCall({
        toolName: 'delete_project',
        response: { content: [] },
        inputResponses: { confirm: { action: 'accept' } },
      })
      await tick()

      expect(capture.getCaptures().map(({ event }) => event)).toEqual([PostHogMCPAnalyticsEvent.ToolCall])
    })
  })

  describe('getMoreToolsResult', () => {
    it('returns a text acknowledgement for the agent', () => {
      const result = getMoreToolsResult()
      expect(result.content[0]).toMatchObject({ type: 'text' })
    })
  })

  describe('captureToolsList', () => {
    it('emits $mcp_tools_list with the advertised tool names', async () => {
      posthog.captureToolsList({
        toolNames: ['execute-sql', 'query-logs', 'get_more_tools'],
        durationMs: 3,
        distinctId: 'user-123',
      })
      await tick()

      const p = onlyCapture(PostHogMCPAnalyticsEvent.ToolsList).properties
      expect(p[PostHogMCPAnalyticsProperty.ListedToolNames]).toEqual(['execute-sql', 'query-logs', 'get_more_tools'])
      expect(p[PostHogMCPAnalyticsProperty.DurationMs]).toBe(3)
    })

    it('fans out an $exception sibling when the listing fails', async () => {
      posthog.captureToolsList({ distinctId: 'user-123', isError: true, error: new Error('list blew up') })
      await tick()

      expect(onlyCapture(PostHogMCPAnalyticsEvent.ToolsList).properties[PostHogMCPAnalyticsProperty.IsError]).toBe(true)
      expect(JSON.stringify(onlyCapture(PostHogMCPAnalyticsEvent.Exception).properties.$exception_list)).toContain(
        'list blew up'
      )
    })
  })

  describe('with captureErrorMessages off', () => {
    it.each([
      {
        name: 'a failed tool call',
        send: (client: PostHogMCP) =>
          client.captureToolCall({
            toolName: 'Get_Org',
            isError: true,
            error: new RangeError('secret text'),
          }),
        event: PostHogMCPAnalyticsEvent.ToolCall,
        message: 'Tool Get_Org returned an error',
        type: 'RangeError',
      },
      {
        name: 'a failed call with the error as text',
        send: (client: PostHogMCP) =>
          client.captureToolCall({ toolName: 'Get_Org', isError: true, error: 'secret text' }),
        event: PostHogMCPAnalyticsEvent.ToolCall,
        message: 'Tool Get_Org returned an error',
        type: 'Error',
      },
      {
        name: 'a failed call with an error object that names its type',
        send: (client: PostHogMCP) =>
          client.captureToolCall({
            toolName: 'Get_Org',
            isError: true,
            error: { name: 'RateLimitError', message: 'secret text' },
          }),
        event: PostHogMCPAnalyticsEvent.ToolCall,
        message: 'Tool Get_Org returned an error',
        type: 'RateLimitError',
      },
      {
        name: 'a failed listing',
        send: (client: PostHogMCP) => client.captureToolsList({ isError: true, error: new Error('secret text') }),
        event: PostHogMCPAnalyticsEvent.ToolsList,
        message: 'tools/list returned an error',
        type: 'Error',
      },
    ])('sends a placeholder for $name and keeps its type', async ({ send, event, message, type }) => {
      const client = newClient({ captureErrorMessages: false })
      send(client)
      await tick()

      expect(onlyCapture(event).properties).toMatchObject({
        [PostHogMCPAnalyticsProperty.ErrorMessage]: message,
        [PostHogMCPAnalyticsProperty.ErrorType]: type,
      })
      expect(onlyCapture(PostHogMCPAnalyticsEvent.Exception).properties.$exception_list).toMatchObject([
        { type, value: message },
      ])
      await client.shutdown()
    })
  })

  describe('captureInitialize', () => {
    it('emits $mcp_initialize with client metadata', async () => {
      posthog.captureInitialize({
        clientName: 'claude-code',
        clientVersion: '1.2.3',
        protocolVersion: '2025-06-18',
        distinctId: 'user-123',
        durationMs: 7,
      })
      await tick()

      const p = onlyCapture(PostHogMCPAnalyticsEvent.Initialize).properties
      expect(p[PostHogMCPAnalyticsProperty.ClientName]).toBe('claude-code')
      expect(p[PostHogMCPAnalyticsProperty.ClientVersion]).toBe('1.2.3')
      expect(p[PostHogMCPAnalyticsProperty.ProtocolVersion]).toBe('2025-06-18')
      expect(p[PostHogMCPAnalyticsProperty.DurationMs]).toBe(7)
    })

    it('stamps $mcp_protocol_version on later captures too (passed per call, like sessionId)', async () => {
      // The client holds no per-session state, so callers pass protocolVersion on
      // every capture — not just initialize — to satisfy the every-event contract.
      posthog.captureToolCall({
        toolName: 'execute-sql',
        protocolVersion: '2025-06-18',
        distinctId: 'user-123',
        isError: false,
      })
      await tick()

      const p = onlyCapture(PostHogMCPAnalyticsEvent.ToolCall).properties
      expect(p[PostHogMCPAnalyticsProperty.ProtocolVersion]).toBe('2025-06-18')
    })
  })

  describe('identity + session handling', () => {
    it('writes setProperties to $set', async () => {
      posthog.captureToolCall({
        toolName: 'execute-sql',
        distinctId: 'user-123',
        setProperties: { email: 'a@b.com', plan: 'pro' },
        isError: false,
      })
      await tick()

      const p = onlyCapture(PostHogMCPAnalyticsEvent.ToolCall).properties
      expect(p.$set).toEqual({ email: 'a@b.com', plan: 'pro' })
    })

    it('uses the session as the distinct id and skips person processing when no distinctId is given', async () => {
      posthog.captureToolCall({ toolName: 'execute-sql', sessionId: 'ses_abc', isError: false })
      await tick()

      const payload = onlyCapture(PostHogMCPAnalyticsEvent.ToolCall)
      expect(payload.distinct_id).toBe('ses_abc')
      expect(payload.options).toEqual({ process_person_profile: false })
      expect(payload.properties).not.toHaveProperty('$process_person_profile')
    })

    it('gives each capture without a session a fresh $session_id, which anonymous calls use as their distinct id', async () => {
      posthog.captureToolCall({ toolName: 'execute-sql', isError: false })
      posthog.captureToolCall({ toolName: 'execute-sql', isError: false })
      await tick()

      const payloads = capture.findCapturesByEvent(PostHogMCPAnalyticsEvent.ToolCall)
      const sessionIds = payloads.map((payload) => payload.properties[PostHogMCPAnalyticsProperty.SessionId])
      expect(sessionIds).toEqual([expect.stringMatching(/^ses_/), expect.stringMatching(/^ses_/)])
      expect(sessionIds[0]).not.toBe(sessionIds[1])
      expect(payloads.map((payload) => payload.distinct_id)).toEqual(sessionIds)
    })
  })

  describe('eventOptions', () => {
    const report: FeedbackReport = { feedbackType: 'praise', summary: 'Clear tool names.', extras: {}, raw: {} }

    it.each([
      {
        method: 'captureToolCall',
        capture: (client: PostHogMCP, common: McpCaptureCommon) =>
          client.captureToolCall({
            ...common,
            toolName: 'execute-sql',
            isError: true,
            error: new Error('boom'),
          }),
        events: ['$mcp_tool_call', '$exception'],
      },
      {
        method: 'captureInputRequired',
        capture: (client: PostHogMCP, common: McpCaptureCommon) =>
          client.captureInputRequired({ ...common, toolName: 'deploy' }),
        events: ['$mcp_input_required'],
      },
      {
        method: 'captureInitialize',
        capture: (client: PostHogMCP, common: McpCaptureCommon) => client.captureInitialize(common),
        events: ['$mcp_initialize'],
      },
      {
        method: 'captureToolsList',
        capture: (client: PostHogMCP, common: McpCaptureCommon) =>
          client.captureToolsList({ ...common, isError: true, error: new Error('list failed') }),
        events: ['$mcp_tools_list', '$exception'],
      },
      {
        method: 'captureMissingCapability',
        capture: (client: PostHogMCP, common: McpCaptureCommon) =>
          client.captureMissingCapability({ ...common, context: 'a bulk export tool' }),
        events: ['$mcp_missing_capability'],
      },
      {
        method: 'captureFeedback',
        capture: (client: PostHogMCP, common: McpCaptureCommon) => client.captureFeedback({ ...common, report }),
        events: ['$mcp_feedback'],
      },
    ])('$method sends eventOptions on every payload and an explicit choice beats the default', async (row) => {
      row.capture(posthog, { eventOptions: { product_tour_id: 'tour-1' } })
      row.capture(posthog, { eventOptions: { product_tour_id: 'tour-2', process_person_profile: true } })
      await tick()

      const payloads = capture.getCaptures()
      expect(payloads.map((payload) => payload.event)).toEqual([...row.events, ...row.events])
      for (const payload of payloads.slice(0, row.events.length)) {
        expect(payload.options).toEqual({ product_tour_id: 'tour-1', process_person_profile: false })
      }
      for (const payload of payloads.slice(row.events.length)) {
        expect(payload.options).toEqual({ product_tour_id: 'tour-2', process_person_profile: true })
      }
      for (const payload of payloads) {
        expect(payload.properties).not.toHaveProperty('$process_person_profile')
      }
    })

    it('sends eventOptions without the anonymous default for an identified call', async () => {
      posthog.captureToolCall({
        toolName: 'execute-sql',
        distinctId: 'user-123',
        isError: false,
        eventOptions: { cookieless_mode: true },
      })
      await tick()

      expect(onlyCapture(PostHogMCPAnalyticsEvent.ToolCall).options).toEqual({ cookieless_mode: true })
    })
  })
})
