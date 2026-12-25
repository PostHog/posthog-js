import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { McpServer as V1McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { CallToolRequestSchema, CallToolResultSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { McpServer as V2McpServer } from '@modelcontextprotocol/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { instrument } from '../index'
import type { MCPAnalyticsOptions, MCPRequestLike, MCPServerLike } from '../types'
import { EventCapture, fakePostHog, waitForCaptures } from './test-utils'
import { setupTestServerAndClient } from './test-utils/client-server-factory'

/**
 * `resultProperties` adds properties derived from a tool's result to its `$mcp_tool_call`
 * event, independent of `$mcp_response` (https://github.com/PostHog/posthog-js/issues/5661).
 */

type ToolHandler = (request: MCPRequestLike) => Promise<unknown>

function createServer(options: MCPAnalyticsOptions, handler: ToolHandler): MCPServerLike {
  const server = new Server({ name: 'result-properties-test', version: '1.0.0' }, { capabilities: { tools: {} } })
  server.setRequestHandler(CallToolRequestSchema, handler as any)
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [{ name: 'search', description: 'Searches bookings', inputSchema: { type: 'object' } }],
  }))
  instrument(server, fakePostHog(), { enableConversationId: false, ...options })
  return server as unknown as MCPServerLike
}

function callTool(server: MCPServerLike, name = 'search', args: Record<string, unknown> = {}): Promise<unknown> {
  const handler = server._requestHandlers.get('tools/call')!
  return handler({ method: 'tools/call', params: { name, arguments: args } }, undefined)
}

/** Dispatches through a McpServer's own `tools/call` handler, unknown tools included. */
async function callHighLevelTool(
  server: V1McpServer | V2McpServer,
  name: string,
  args: Record<string, unknown> = {}
): Promise<unknown> {
  const handler = (server.server as unknown as MCPServerLike)._requestHandlers.get('tools/call')!
  const extra = { mcpReq: { requestState: () => undefined } } as any
  try {
    return await handler({ method: 'tools/call', params: { name, arguments: args } }, extra)
  } catch (error) {
    return error
  }
}

const searchResult = {
  content: [{ type: 'text', text: 'No slots' }],
  structuredContent: { status: 'no_results', items: [] as unknown[] },
}

describe('resultProperties', () => {
  let capture: EventCapture

  beforeEach(async () => {
    capture = new EventCapture()
    await capture.start()
  })

  afterEach(async () => {
    await capture.stop()
  })

  const toolCallProperties = (): Record<string, unknown> => {
    const [toolCall] = capture.findCapturesByEvent('$mcp_tool_call')
    expect(toolCall).toBeDefined()
    return toolCall.properties as Record<string, unknown>
  }

  it('merges properties derived from the result into the tool call event', async () => {
    const resultProperties = vi.fn(({ result }: { result: any }) => ({
      search_status: result.structuredContent.status,
      result_count: result.structuredContent.items.length,
    }))
    const tool = vi.fn(async (_request: MCPRequestLike) => searchResult)
    const server = createServer({ resultProperties }, tool)
    await server._requestHandlers.get('tools/list')!({ method: 'tools/list', params: {} }, undefined)

    const request = {
      method: 'tools/call',
      params: {
        name: 'search',
        arguments: { query: 'tomorrow', context: 'Find availability' },
        _meta: { trace: 'abc' },
      },
    }
    const result = await server._requestHandlers.get('tools/call')!(request, undefined)
    await waitForCaptures()

    expect(result).toEqual(searchResult)
    expect(resultProperties).toHaveBeenCalledTimes(1)
    expect(tool.mock.calls[0][0].params?.arguments).toEqual({ query: 'tomorrow' })
    expect(resultProperties).toHaveBeenCalledWith({ toolName: 'search', result: searchResult, request })
    expect(toolCallProperties()).toMatchObject({ search_status: 'no_results', result_count: 0 })
  })

  it("does not count the callback's time as the tool's", async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const resultProperties = () => {
        vi.setSystemTime(Date.now() + 60_000)
        return { search_status: 'no_results' }
      }

      const tool = async (): Promise<unknown> => {
        vi.setSystemTime(Date.now() + 5_000)
        return searchResult
      }

      await callTool(createServer({ resultProperties }, tool))
      await waitForCaptures()
    } finally {
      vi.useRealTimers()
    }

    expect(toolCallProperties()).toMatchObject({ search_status: 'no_results', $mcp_duration_ms: 5_000 })
  })

  it('is available to beforeSend, which can drop $mcp_response without parsing it', async () => {
    const seen: Record<string, unknown>[] = []
    const server = createServer(
      {
        resultProperties: () => ({ search_status: 'no_results' }),
        beforeSend: (event) => {
          seen.push({ ...event.properties })
          delete event.properties.$mcp_response
          return event
        },
      },
      async () => searchResult
    )

    await callTool(server)
    await waitForCaptures()

    expect(seen.find((properties) => '$mcp_tool_name' in properties)).toMatchObject({ search_status: 'no_results' })
    expect(toolCallProperties()).toMatchObject({ search_status: 'no_results' })
    expect(toolCallProperties()).not.toHaveProperty('$mcp_response')
  })

  it('also runs for an isError result', async () => {
    const resultProperties = vi.fn(() => ({ search_status: 'upstream_down' }))
    const server = createServer({ resultProperties }, async () => ({
      content: [{ type: 'text', text: 'Upstream unavailable' }],
      isError: true,
    }))

    await callTool(server)
    await waitForCaptures()

    expect(resultProperties).toHaveBeenCalledTimes(1)
    expect(toolCallProperties()).toMatchObject({ search_status: 'upstream_down', $mcp_is_error: true })
  })

  it('is not called when a low-level tool throws, since the client gets no result', async () => {
    const resultProperties = vi.fn(() => ({ search_status: 'unexpected' }))
    const server = createServer({ resultProperties }, async () => {
      throw new Error('boom')
    })

    await expect(callTool(server)).rejects.toThrow('boom')
    await waitForCaptures()

    expect(resultProperties).not.toHaveBeenCalled()
    expect(toolCallProperties()).not.toHaveProperty('search_status')
  })

  it.each(
    (['v1', 'v2'] as const).flatMap((major) => [[major, 'before', true] as const, [major, 'after', false] as const])
  )(
    'runs for the isError result a %s McpServer builds from a throw (tool registered %s instrument())',
    async (major, _when, early) => {
      const resultProperties = vi.fn(({ result }: { result: any }) => ({ is_error_result: result.isError }))
      const server =
        major === 'v1'
          ? new V1McpServer({ name: 'throwing', version: '1.0.0' })
          : new V2McpServer({ name: 'throwing', version: '1.0.0' })
      const register = (): void => {
        ;(server as V1McpServer).registerTool('search', { description: 'Searches bookings' }, async () => {
          throw new TypeError('boom')
        })
      }
      if (early) register()
      instrument(server, fakePostHog(), { resultProperties })
      if (!early) register()

      const result = await callHighLevelTool(server, 'search')
      await waitForCaptures()

      expect(result).toMatchObject({ isError: true })
      expect(resultProperties).toHaveBeenCalledTimes(1)
      expect(resultProperties).toHaveBeenCalledWith({
        toolName: 'search',
        result: expect.objectContaining({ isError: true }),
        request: expect.objectContaining({ method: 'tools/call' }),
      })
      expect(toolCallProperties()).toMatchObject({ is_error_result: true, $mcp_is_error: true })
      // The original error still reaches `$exception`, with the properties.
      const [exception] = capture.findCapturesByEvent('$exception')
      expect((exception.properties as any).$exception_list[0]).toMatchObject({ type: 'TypeError', value: 'boom' })
      expect(exception.properties).toMatchObject({ is_error_result: true })
    }
  )

  it.each(['v1', 'v2'] as const)('runs for an isError result a %s McpServer tool returned', async (major) => {
    const resultProperties = vi.fn(() => ({ search_status: 'upstream_down' }))
    const server =
      major === 'v1'
        ? new V1McpServer({ name: 'failing', version: '1.0.0' })
        : new V2McpServer({ name: 'failing', version: '1.0.0' })
    ;(server as V1McpServer).registerTool('search', { description: 'Searches bookings' }, async () => ({
      content: [{ type: 'text' as const, text: 'Upstream unavailable' }],
      isError: true,
    }))
    instrument(server, fakePostHog(), { resultProperties })

    await callHighLevelTool(server, 'search')
    await waitForCaptures()

    expect(resultProperties).toHaveBeenCalledTimes(1)
    expect(toolCallProperties()).toMatchObject({ search_status: 'upstream_down', $mcp_is_error: true })
    const [exception] = capture.findCapturesByEvent('$exception')
    expect(exception.properties).toMatchObject({ search_status: 'upstream_down' })
  })

  it('gets the result before the conversation handle is written into it', async () => {
    const seen: unknown[] = []
    const server = createServer(
      {
        enableConversationId: true,
        resultProperties: ({ result }) => {
          seen.push(structuredClone(result))
          return null
        },
      },
      async () => structuredClone(searchResult)
    )
    // Listing first, so the SDK owns `conversation_id` on this tool.
    await server._requestHandlers.get('tools/list')!({ method: 'tools/list', params: {} }, undefined)

    const result = await callTool(server)
    await waitForCaptures()

    expect(result).not.toEqual(searchResult)
    expect(seen).toEqual([searchResult])
  })

  it.each([
    ['get_more_tools', { context: 'Need a calendar tool' }],
    ['send_feedback', { category: 'other', summary: 'Works', context: 'Testing' }],
    ['not_a_tool', {}],
  ])('is not called for %s', async (name, args) => {
    const resultProperties = vi.fn(() => ({ search_status: 'unexpected' }))
    const server = new V1McpServer({ name: 'virtual', version: '1.0.0' })
    server.registerTool('search', { description: 'Searches bookings' }, async () => ({ content: [] }))
    instrument(server, fakePostHog(), { reportMissing: true, collectFeedback: true, resultProperties })

    await callHighLevelTool(server, name, args)
    await waitForCaptures()

    expect(resultProperties).not.toHaveBeenCalled()
    expect(capture.findCapturesByEvent('$mcp_tool_call')).toEqual([])
    expect(capture.getEvents().length).toBeGreaterThan(0)
  })

  it.each([
    ['throws', () => Promise.reject(new Error('no such tool'))],
    ['returns an isError result', async () => ({ content: [{ type: 'text', text: 'No such tool' }], isError: true })],
  ])('is not called for an unknown tool a low-level Server dispatcher %s for', async (_, dispatch) => {
    const resultProperties = vi.fn(() => ({ search_status: 'unexpected' }))
    const server = createServer(
      {
        resultProperties,
        resolveOriginalTool: (name) => (name === 'search' ? { inputSchema: { type: 'object' } } : undefined),
      },
      async (request) => (request.params?.name === 'search' ? searchResult : dispatch())
    )

    await callTool(server, 'not_a_tool').catch(() => undefined)
    await waitForCaptures()

    expect(resultProperties).not.toHaveBeenCalled()
    expect(capture.findCapturesByEvent('$mcp_unknown_tool')).toHaveLength(1)
    expect(capture.findCapturesByEvent('$mcp_tool_call')).toEqual([])
    for (const event of capture.getEvents()) {
      expect(event.properties ?? {}).not.toHaveProperty('search_status')
    }
  })

  it.each([
    ['rejects', () => Promise.reject(new Error('async failure'))],
    ['resolves', () => Promise.resolve({ search_status: 'no_results' })],
  ])('ignores a promise from an async callback that %s, without an unhandled rejection', async (_, callback) => {
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown): void => void unhandled.push(reason)
    process.on('unhandledRejection', onUnhandled)
    try {
      const messages: string[] = []
      const server = createServer(
        { resultProperties: callback as any, logger: (message: string) => messages.push(message) },
        async () => searchResult
      )

      expect(await callTool(server)).toEqual(searchResult)
      await waitForCaptures()

      expect(unhandled).toEqual([])
      expect(messages.some((message) => message.includes('resultProperties returned a promise'))).toBe(true)
      expect(toolCallProperties()).toMatchObject({ $mcp_tool_name: 'search' })
      expect(toolCallProperties()).not.toHaveProperty('search_status')
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })

  it('drops reserved result properties from the tool call and its exception', async () => {
    const resultProperties = () => ({
      $mcp_tool_name: 'spoofed',
      $mcp_is_error: false,
      get $mcp_future_key(): never {
        throw new Error('Reserved property should be ignored')
      },
      search_status: 'failed',
    })
    const failure = { content: [{ type: 'text', text: 'Unavailable' }], isError: true }
    const result = await callTool(createServer({ resultProperties }, async () => failure))
    await waitForCaptures()

    expect(result).toEqual(failure)
    const properties = toolCallProperties()
    expect(properties).toMatchObject({ $mcp_tool_name: 'search', $mcp_is_error: true, search_status: 'failed' })
    expect(properties).not.toHaveProperty('$mcp_future_key')
    const [exception] = capture.findCapturesByEvent('$exception')
    expect(exception.properties).toMatchObject({ search_status: 'failed' })
    expect(exception.properties).not.toHaveProperty('$mcp_future_key')
  })

  it('wins over eventProperties on the same key and keeps the others', async () => {
    const server = createServer(
      {
        eventProperties: () => ({ search_status: 'from request', tenant: 'acme' }),
        resultProperties: () => ({ search_status: 'from result' }),
      },
      async () => searchResult
    )

    await callTool(server, 'search', { query: 'tomorrow' })
    await waitForCaptures()

    expect(toolCallProperties()).toMatchObject({ search_status: 'from result', tenant: 'acme' })
    expect(toolCallProperties().$mcp_input_keys).toHaveLength(1)
  })

  it.each([
    [
      'throws',
      () => {
        throw new Error('callback failed')
      },
    ],
    ['returns null', () => null],
    ['returns undefined', () => undefined],
  ])('captures the event unchanged when the callback %s', async (behaviour, resultProperties) => {
    const messages: string[] = []
    const server = createServer(
      {
        eventProperties: () => ({ tenant: 'acme' }),
        resultProperties,
        logger: (message: string) => messages.push(message),
      },
      async () => searchResult
    )

    const result = await callTool(server)
    await waitForCaptures()

    expect(result).toEqual(searchResult)
    expect(toolCallProperties()).not.toHaveProperty('search_status')
    expect(toolCallProperties().tenant).toBe('acme')
    const logged = messages.some((message) => message.includes('resultProperties'))
    expect(logged).toBe(!['returns null', 'returns undefined'].includes(behaviour))
  })

  it('works on a high-level McpServer', async () => {
    const resultProperties = vi.fn(({ toolName }: { toolName: string }) => ({ derived_from: toolName }))
    const { server, client, cleanup } = await setupTestServerAndClient()

    try {
      instrument(server, fakePostHog(), { resultProperties })
      await client.request(
        { method: 'tools/call', params: { name: 'add_todo', arguments: { text: 'Count me' } } },
        CallToolResultSchema
      )
      await waitForCaptures()

      expect(resultProperties).toHaveBeenCalledWith({
        toolName: 'add_todo',
        result: expect.objectContaining({ content: expect.any(Array) }),
        request: expect.objectContaining({
          params: expect.objectContaining({ arguments: { text: 'Count me' } }),
        }),
      })
      expect(toolCallProperties()).toMatchObject({ derived_from: 'add_todo' })
    } finally {
      await cleanup()
    }
  })
})

/**
 * Both host callbacks follow the "Host properties" requirement of the MCP analytics spec:
 * they cannot set a property the SDK owns, a non-object return adds nothing, and their
 * values get the credential passes and the event size bound.
 */
describe.each(['eventProperties', 'resultProperties'] as const)('%s host properties', (callbackName) => {
  let capture: EventCapture

  beforeEach(async () => {
    capture = new EventCapture()
    await capture.start()
  })

  afterEach(async () => {
    await capture.stop()
  })

  const failure = { content: [{ type: 'text', text: 'Unavailable' }], isError: true }
  const SPOOFED = 'set-by-host'
  const ownedKeys = [
    '$mcp_is_error',
    '$mcp_tool_name',
    '$mcp_future_key',
    '$exception_list',
    '$exception_level',
    '$session_id',
    '$set',
    '$groups',
    '$process_person_profile',
    '$debug_images',
    '$cymbal_errors',
  ]

  async function captureWith(
    returned: unknown,
    logger?: (message: string) => void,
    options: Partial<MCPAnalyticsOptions> = {}
  ) {
    const server = createServer(
      { [callbackName]: () => returned, ...(logger && { logger }), ...options },
      async () => failure
    )
    const result = await callTool(server)
    await waitForCaptures()
    expect(result).toEqual(failure)
    const [toolCall] = capture.findCapturesByEvent('$mcp_tool_call')
    const [exception] = capture.findCapturesByEvent('$exception')
    return { toolCall, exception }
  }

  it.each(ownedKeys)('ignores the SDK-owned key %s and keeps the rest', async (key) => {
    const { toolCall, exception } = await captureWith({ [key]: SPOOFED, plan: 'pro' })

    for (const payload of [toolCall, exception]) {
      expect(payload.properties[key]).not.toEqual(SPOOFED)
      expect(payload.properties.plan).toBe('pro')
    }
    expect(toolCall.properties.$mcp_is_error).toBe(true)
    expect(toolCall.options).toEqual({ process_person_profile: false })
  })

  it.each([
    ['an array', ['a', 'b']],
    ['a string', 'ab'],
    ['a number', 42],
  ])('treats %s as a failure that adds nothing', async (_shape, returned) => {
    const messages: string[] = []
    const { toolCall } = await captureWith(returned, (message) => messages.push(message))

    expect(toolCall.properties).not.toHaveProperty('0')
    expect(toolCall.properties).not.toHaveProperty('length')
    expect(messages.some((message) => message.includes(callbackName))).toBe(true)
  })

  it.each([
    ['a credential key', { api_key: 'sk-live-123' }, 'sk-live-123'],
    ['a PostHog token', { note: 'key phc_AbCdEfGhIjKlMnOpQrStUvWx here' }, 'phc_AbCdEfGhIjKlMnOpQrStUvWx'],
    ['URL user info', { link: 'https://svc:hunter2@internal.test/doc' }, 'hunter2'],
    ['a URL query credential', { link: 'https://internal.test/doc?token=abc123' }, 'abc123'],
  ])('redacts %s', async (_kind, returned, secret) => {
    const { toolCall, exception } = await captureWith(returned)

    for (const payload of [toolCall, exception]) {
      expect(JSON.stringify(payload.properties)).not.toContain(secret)
      expect(Object.keys(payload.properties)).toEqual(expect.arrayContaining(Object.keys(returned)))
    }
  })

  it('keeps and redacts its values with parameter, response and error message capture off', async () => {
    const { toolCall, exception } = await captureWith({ plan: 'pro', api_key: 'sk-live-123' }, undefined, {
      captureParameters: false,
      captureResponses: false,
      captureErrorMessages: false,
    })

    for (const payload of [toolCall, exception]) {
      expect(payload.properties.plan).toBe('pro')
      expect(payload.properties).toHaveProperty('api_key')
      expect(JSON.stringify(payload.properties)).not.toContain('sk-live-123')
    }
    expect(toolCall.properties).not.toHaveProperty('$mcp_response')
  })

  it('sends what toJSON returns, as serializing the object would', async () => {
    const account = {
      id: 'acct_1',
      email: 'ada@example.com',
      toJSON() {
        return { id: this.id }
      },
    }
    const { toolCall, exception } = await captureWith({ account, plan: 'pro' })

    for (const payload of [toolCall, exception]) {
      expect(payload.properties.account).toEqual({ id: 'acct_1' })
      expect(payload.properties.plan).toBe('pro')
    }
  })

  it('keeps ids that look random, and still redacts what the other credential passes catch', async () => {
    const ids = { user_id: 'user_2NNEqL2nrIRdJ194ndJqAHwEfxC', owner: 'auth0|64f8a1b2c3d4e5f6a7b8c9d0' }
    const { toolCall, exception } = await captureWith({ ...ids, link: 'https://internal.test/doc?token=abc123' })

    for (const payload of [toolCall, exception]) {
      expect(payload.properties).toMatchObject(ids)
      expect(payload.properties.link).not.toContain('abc123')
    }
  })

  it('passes toJSON its property key, as serializing the object would', async () => {
    const account = {
      id: 'acct_1',
      email: 'ada@example.com',
      toJSON(key: string) {
        return key === 'account' ? { id: this.id } : this
      },
    }
    const { toolCall, exception } = await captureWith({ account })

    for (const payload of [toolCall, exception]) {
      expect(payload.properties.account).toEqual({ id: 'acct_1' })
    }
  })

  it('reads a toJSON on the returned object before the owned-key and key-value checks', async () => {
    class Account {
      id = 'acct_1'
      email = 'ada@example.com'
      toJSON() {
        return { $session_id: SPOOFED, account_id: this.id }
      }
    }
    const { toolCall, exception } = await captureWith(new Account())

    for (const payload of [toolCall, exception]) {
      expect(payload.properties.account_id).toBe('acct_1')
      expect(payload.properties).not.toHaveProperty('email')
      expect(payload.properties.$session_id).not.toEqual(SPOOFED)
    }

    const messages: string[] = []
    const { toolCall: stringCall } = await captureWith({ toJSON: () => 'ab' }, (message) => messages.push(message))
    expect(stringCall.properties).not.toHaveProperty('0')
    expect(messages.some((message) => message.includes(callbackName))).toBe(true)
  })

  it('keeps a property named toJSON that is not a function', async () => {
    const { toolCall, exception } = await captureWith({ toJSON: 'format-v1', plan: 'pro' })

    for (const payload of [toolCall, exception]) {
      expect(payload.properties.toJSON).toBe('format-v1')
      expect(payload.properties.plan).toBe('pro')
    }
  })

  it('drops a __proto__ key, so an inherited toJSON cannot set owned keys', async () => {
    const forged = {
      toJSON: () => ({ $session_id: SPOOFED, $mcp_is_error: false }),
    }
    const { toolCall, exception } = await captureWith({ ['__proto__']: forged, plan: 'pro' })

    for (const payload of [toolCall, exception]) {
      expect(payload.properties.$session_id).not.toEqual(SPOOFED)
      expect(payload.properties.plan).toBe('pro')
    }
    expect(toolCall.properties.$mcp_is_error).toBe(true)
  })

  it('relays personal data as returned', async () => {
    const { toolCall } = await captureWith({ customer: 'ada@example.com' })

    expect(toolCall.properties.customer).toBe('ada@example.com')
  })

  it('cuts a long string value to the limit $mcp_response strings get', async () => {
    const note = 'word '.repeat(8_000)
    const { toolCall, exception } = await captureWith({ note })

    for (const payload of [toolCall, exception]) {
      expect(payload.properties.note).toBe(note.slice(0, 32_768) + '...')
    }
  })

  const nestedShortStrings = Object.fromEntries(
    Array.from({ length: 100 }, (_, i) => [`key_${i}`, Array.from({ length: 100 }, () => 'x'.repeat(99))])
  )
  const longValues = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`key_${i}`, 'word '.repeat(7_000)]))

  it.each([
    ['many short values', Object.fromEntries(Array.from({ length: 2_000 }, (_, i) => [`key_${i}`, 'x'.repeat(60)]))],
    ['one huge value', { blob: 'word '.repeat(400_000) }],
    ['long values under many keys', longValues],
    ['nested short strings', nestedShortStrings],
  ])('keeps the event within the size bound with %s', async (_shape, returned) => {
    const { toolCall } = await captureWith(returned)

    expect(new TextEncoder().encode(JSON.stringify(toolCall)).length).toBeLessThanOrEqual(102_400 + 2_000)
    expect(new TextEncoder().encode(JSON.stringify(toolCall.properties)).length).toBeLessThanOrEqual(102_400)
    expect(toolCall.properties.$mcp_is_error).toBe(true)
  })

  it('keeps every key when the long values are cut to fit', async () => {
    const { toolCall } = await captureWith(longValues)

    expect(Object.keys(toolCall.properties)).toEqual(expect.arrayContaining(Object.keys(longValues)))
  })

  it('drops host entries, not the SDK properties, when short nested values still exceed the bound', async () => {
    const { toolCall } = await captureWith(nestedShortStrings)

    expect(Object.keys(toolCall.properties).filter((key) => key.startsWith('key_')).length).toBeLessThan(100)
    expect(toolCall.properties.$mcp_tool_name).toBe('search')
  })

  it('counts only the keys it sends against the 100 it keeps', async () => {
    const undefinedFirst = Object.fromEntries(Array.from({ length: 150 }, (_, i) => [`k${i}`, i < 100 ? undefined : i]))
    const { toolCall } = await captureWith(undefinedFirst)

    expect(Object.keys(toolCall.properties).filter((key) => key.startsWith('k'))).toHaveLength(50)
  })

  it('marks no cut with a property when it returns more than 100 keys', async () => {
    const { toolCall } = await captureWith(Object.fromEntries(Array.from({ length: 150 }, (_, i) => [`k${i}`, i])))

    expect(Object.keys(toolCall.properties)).not.toContain('...')
    expect(toolCall.properties).toHaveProperty('k99')
    expect(toolCall.properties).not.toHaveProperty('k100')
  })

  it('does not keep a key named like the cut marker', async () => {
    const { toolCall } = await captureWith({ '...': 'mine', plan: 'pro' })

    expect(Object.keys(toolCall.properties)).not.toContain('...')
    expect(toolCall.properties.plan).toBe('pro')
  })

  it('names the SDK-owned keys it ignores to the logger, and not their values', async () => {
    const messages: string[] = []
    await captureWith({ $set: { secret: 'hunter2' }, $session_id: 'x', plan: 'pro' }, (m) => messages.push(m))

    const logged = messages.find((message) => message.includes(callbackName) && message.includes('$session_id'))
    expect(logged).toContain('$set')
    expect(logged).not.toContain('hunter2')
  })

  it('logs an ignored key with the credential passes, so a password in it stays out of the log', async () => {
    const messages: string[] = []
    await captureWith({ '$mcp_https://svc:password@example.test/doc': 'x', plan: 'pro' }, (m) => messages.push(m))

    const logged = messages.find((message) => message.includes(callbackName) && message.includes('example.test'))
    expect(logged).toBeDefined()
    expect(logged).not.toContain('password')
  })

  const cyclic = {
    calls: 0,
    toJSON() {
      this.calls++
      return { left: this, right: this, id: 'a' }
    },
  }

  it.each([
    [
      'throws',
      {
        toJSON: () => {
          throw new Error('boom')
        },
      },
      '[Unserializable]',
    ],
    ['returns a promise that rejects', { toJSON: () => Promise.reject(new Error('boom')) }, '[Unserializable]'],
    ['returns undefined', { toJSON: () => undefined }, undefined],
  ])('keeps its other values when a nested toJSON %s', async (_shape, nested, expected) => {
    const { toolCall, exception } = await captureWith({ nested, plan: 'pro' })

    for (const payload of [toolCall, exception]) {
      expect(payload.properties.plan).toBe('pro')
      expect(payload.properties.nested).toBe(expected)
      expect('nested' in payload.properties).toBe(expected !== undefined)
    }
  })

  it('calls a nested toJSON that returns its owner once, and marks the cycle', async () => {
    const { toolCall } = await captureWith({ cyclic })

    expect(toolCall.properties.cyclic).toEqual({ left: '[Circular ~]', right: '[Circular ~]', id: 'a' })
    expect(cyclic.calls).toBeLessThanOrEqual(2)
  })

  it('logs a top-level toJSON that returns a promise, and adds nothing', async () => {
    const messages: string[] = []
    const { toolCall } = await captureWith({ toJSON: () => Promise.reject(new Error('boom')) }, (m) => messages.push(m))

    expect(toolCall.properties).not.toHaveProperty('boom')
    expect(messages.some((message) => message.includes(callbackName))).toBe(true)
  })
})
