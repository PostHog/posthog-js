// `classifyError` and `$mcp_error_expected` (sdk-specs mcp-analytics "Failure capture").
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { McpServer as V1McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { McpServer as V2McpServer } from '@modelcontextprotocol/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { instrument, PostHogMCP, type ToolErrorClassification, type ToolErrorContext } from '../index'
import type { MCPAnalyticsOptions, MCPServerLike } from '../types'
import { encodeSessionId } from '../extensions/session-token'
import { EventCapture, fakePostHog, Gates, waitForCaptures } from './test-utils'

type ClassifyError = NonNullable<MCPAnalyticsOptions['classifyError']>

const classifier = (classify: ClassifyError) => vi.fn<Parameters<ClassifyError>, ReturnType<ClassifyError>>(classify)

class RecordNotFoundError extends Error {
  override name = 'RecordNotFoundError'
}

const notFoundResult = { content: [{ type: 'text', text: 'record not found' }], isError: true }
const expectedNotFound: ToolErrorClassification = { errorType: 'not_found', expected: true }

function createServer(options: MCPAnalyticsOptions, tool: () => Promise<unknown>): MCPServerLike {
  const server = new Server({ name: 'classify-error-test', version: '1.0.0' }, { capabilities: { tools: {} } })
  server.setRequestHandler(CallToolRequestSchema, tool as any)
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [{ name: 'get_record', inputSchema: { type: 'object' } }],
  }))
  instrument(server, fakePostHog(), { enableConversationId: false, ...options })
  return server as unknown as MCPServerLike
}

function callTool(server: MCPServerLike, name = 'get_record', args: Record<string, unknown> = {}): Promise<unknown> {
  const extra = { mcpReq: { requestState: () => undefined } } as any
  return server._requestHandlers.get('tools/call')!({ method: 'tools/call', params: { name, arguments: args } }, extra)
}

describe('classifyError', () => {
  let capture: EventCapture

  beforeEach(async () => {
    capture = new EventCapture()
    await capture.start()
  })

  afterEach(async () => {
    await capture.stop()
  })

  async function sent(event: '$mcp_tool_call' | '$exception'): Promise<Record<string, any>> {
    await waitForCaptures()
    const captures = capture.findCapturesByEvent(event)
    expect(captures).toHaveLength(1)
    return captures[0].properties as Record<string, any>
  }

  it('marks an isError result as expected without changing it or its $exception', async () => {
    const classifyError = classifier(() => expectedNotFound)

    const result = await callTool(createServer({ classifyError }, async () => notFoundResult))

    expect(result).toEqual(notFoundResult)
    expect(classifyError.mock.calls).toEqual([
      [{ toolName: 'get_record', errorType: 'Error', errorMessage: 'record not found', error: notFoundResult }],
    ])
    expect(await sent('$mcp_tool_call')).toMatchObject({
      $mcp_is_error: true,
      $mcp_error_expected: true,
      $mcp_error_type: 'not_found',
      $mcp_error_message: 'record not found',
    })
    const exception = await sent('$exception')
    expect(exception.$exception_list).toMatchObject([{ type: 'Error', value: 'record not found' }])
    expect(exception).not.toHaveProperty('$mcp_error_expected')
  })

  it('gets the error a low-level tool threw, which still reaches the client', async () => {
    const thrown = new RecordNotFoundError('record not found')
    const classifyError = classifier(() => expectedNotFound)

    await expect(callTool(createServer({ classifyError }, () => Promise.reject(thrown)))).rejects.toBe(thrown)

    expect(classifyError).toHaveBeenCalledTimes(1)
    expect(classifyError.mock.calls[0][0]).toMatchObject({ errorType: 'RecordNotFoundError' })
    expect(classifyError.mock.calls[0][0].error).toBe(thrown)
    expect(await sent('$mcp_tool_call')).toMatchObject({ $mcp_error_expected: true, $mcp_error_type: 'not_found' })
    expect((await sent('$exception')).$exception_list[0].type).toBe('RecordNotFoundError')
  })

  it.each(['v1', 'v2'] as const)(
    'gets the error behind the result a %s McpServer built from a throw',
    async (major) => {
      const thrown = new RecordNotFoundError('record not found')
      const classifyError = classifier(() => expectedNotFound)
      const info = { name: 'throwing', version: '1.0.0' }
      const server = (major === 'v1' ? new V1McpServer(info) : new V2McpServer(info)) as V1McpServer
      server.registerTool('get_record', { description: 'Gets a record' }, () => Promise.reject(thrown))
      instrument(server, fakePostHog(), { classifyError })

      const result = await callTool(server.server as unknown as MCPServerLike)

      expect(result).toMatchObject({ isError: true })
      expect(classifyError).toHaveBeenCalledTimes(1)
      expect(classifyError.mock.calls[0][0].error).toBe(thrown)
      expect(await sent('$mcp_tool_call')).toMatchObject({ $mcp_is_error: true, $mcp_error_expected: true })
    }
  )

  it('gets the type the SDK assigned to rejected arguments, which a blank type leaves alone', async () => {
    const server = new V1McpServer({ name: 'strict', version: '1.0.0' })
    server.registerTool('get_record', { inputSchema: { id: z.number() } }, async () => ({ content: [] }))
    const classifyError = classifier(({ errorType }) => ({ errorType: ' ', expected: errorType === 'validation' }))
    instrument(server, fakePostHog(), { classifyError })

    await callTool(server.server as unknown as MCPServerLike, 'get_record', { id: 'abc' })

    expect(classifyError).toHaveBeenCalledTimes(1)
    expect(await sent('$mcp_tool_call')).toMatchObject({ $mcp_error_type: 'validation', $mcp_error_expected: true })
  })

  it.each<[string, ReturnType<ClassifyError>, string, boolean | undefined]>([
    ['only a type', { errorType: 'not_found' }, 'not_found', undefined],
    ['only the flag', { expected: true }, 'RecordNotFoundError', true],
    ['that it is not expected', { expected: false }, 'RecordNotFoundError', false],
    ['a blank type', { errorType: '  ', expected: true }, 'RecordNotFoundError', true],
    ['a flag that is not a boolean', { expected: 'yes' as any }, 'RecordNotFoundError', undefined],
    ['nothing', undefined, 'RecordNotFoundError', undefined],
    ['null', null, 'RecordNotFoundError', undefined],
    ['a type with personal data', { errorType: 'not_found jane@example.com' }, 'not_found [redacted]', undefined],
    ['a type name shaped like a key', { errorType: 'OAuth2TokenExpiredError' }, 'OAuth2TokenExpiredError', undefined],
    [
      'a sentence with a random key',
      { errorType: 'rejected key q7Zt_X2vLm9-RbK4wPc8Hs1N' },
      'rejected key [redacted]',
      undefined,
    ],
    ['a very long type', { errorType: 'not found '.repeat(100) }, expect.stringMatching(/^.{200,256}$/), undefined],
  ])('applies a classification that says %s', async (_case, classification, type, expected) => {
    const server = createServer({ classifyError: () => classification }, () =>
      Promise.reject(new RecordNotFoundError('record not found'))
    )

    await expect(callTool(server)).rejects.toThrow('record not found')

    const properties = await sent('$mcp_tool_call')
    expect(properties.$mcp_error_type).toEqual(type)
    expect(properties.$mcp_error_expected).toBe(expected)
    expect('$mcp_error_expected' in properties).toBe(expected !== undefined)
  })

  it.each<[string, () => unknown]>([
    [
      'throws',
      () => {
        throw new Error('classifier bug')
      },
    ],
    [
      'throws a value that has no text',
      () => {
        throw Symbol('classifier bug')
      },
    ],
    [
      'returns a value that throws when read',
      () => ({
        errorType: 'not_found',
        get expected(): boolean {
          throw new Error('classifier bug')
        },
      }),
    ],
    ['returns a promise', () => Promise.resolve(expectedNotFound)],
    ['returns a promise that rejects', () => Promise.reject(new Error('classifier bug'))],
  ])('sends the call as without a classifier when it %s', async (_case, classifyError) => {
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown): void => void unhandled.push(reason)
    process.on('unhandledRejection', onUnhandled)
    try {
      const messages: string[] = []
      const options = { classifyError: classifyError as ClassifyError, logger: (m: string) => messages.push(m) }

      expect(await callTool(createServer(options, async () => notFoundResult))).toEqual(notFoundResult)

      const properties = await sent('$mcp_tool_call')
      expect(properties).toMatchObject({ $mcp_is_error: true, $mcp_error_type: 'Error' })
      expect(properties).not.toHaveProperty('$mcp_error_expected')
      expect(messages.filter((message) => message.includes('classifyError'))).toHaveLength(1)
      expect(messages.join()).not.toContain('classifier bug')
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })

  it('reports a classifier that fails when no logger is set', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const classifyError = (): never => {
        throw new Error('classifier bug')
      }

      await callTool(createServer({ classifyError }, async () => notFoundResult))

      const reports = warn.mock.calls.map(([message]) => String(message)).filter((m) => m.includes('classifyError'))
      expect(reports).toEqual(['[PostHog] classifyError threw, so its value is ignored'])
    } finally {
      warn.mockRestore()
    }
  })

  it.each<[string, () => Promise<unknown>]>([
    ['throws', () => Promise.reject(new RecordNotFoundError('record not found'))],
    ['returns an error', async () => notFoundResult],
  ])('captures custom events for its own caller when calls overlap and the tool %s', async (_case, fail) => {
    const gates = new Gates()
    const server = new Server({ name: 'classify-error-test', version: '1.0.0' }, { capabilities: { tools: {} } })
    server.setRequestHandler(CallToolRequestSchema, (async (request: any) => {
      await gates.park(request.params.arguments.caller)
      return fail()
    }) as any)
    const analytics = instrument(server, fakePostHog(), {
      enableConversationId: false,
      identify: async (request) => ({ distinctId: String(request.params?.arguments?.caller) }),
      classifyError: () => {
        void analytics.capture({ event: 'tool_failed' })
      },
    })
    const send = (caller: string): Promise<unknown> => {
      const token = encodeSessionId({ sessionId: `ses_${caller}`, clientName: `${caller}-client` })
      const extra = { requestInfo: { headers: { 'mcp-session-id': token } } } as any
      const request = { method: 'tools/call', params: { name: 'get_record', arguments: { caller } } }
      return (server as unknown as MCPServerLike)._requestHandlers.get('tools/call')!(request, extra)
    }

    const calls: Promise<unknown>[] = []
    for (const caller of ['alice', 'bob']) {
      calls.push(send(caller).catch(() => undefined))
      await gates.reached(caller)
    }
    gates.release('alice')
    await calls[0]
    gates.release('bob')
    await calls[1]
    await waitForCaptures()

    const sentFor = capture.findCapturesByEvent('tool_failed').map((e) => [e.distinct_id, e.properties.$session_id])
    expect(sentFor).toEqual([
      ['alice', 'ses_alice'],
      ['bob', 'ses_bob'],
    ])
  })

  it("does not count as the tool's time", async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const classifyError = classifier(() => void vi.setSystemTime(Date.now() + 60_000))
      const server = createServer({ classifyError }, () => Promise.reject(new RecordNotFoundError('record not found')))

      await expect(callTool(server)).rejects.toThrow('record not found')
    } finally {
      vi.useRealTimers()
    }

    expect(await sent('$mcp_tool_call')).toMatchObject({ $mcp_duration_ms: 0 })
  })

  it('gets the message as it is sent, and the result without the conversation handle', async () => {
    const seen: ToolErrorContext[] = []
    const failed = { content: [{ type: 'text', text: 'bad key phx_abcdefghijklmnopqrstuvwxyz1234' }], isError: true }
    const classifyError: ClassifyError = (failure) => void seen.push(structuredClone(failure))
    const server = createServer({ classifyError, enableConversationId: true }, async () => structuredClone(failed))
    // Listing first, so the SDK owns `conversation_id` on this tool.
    await server._requestHandlers.get('tools/list')!({ method: 'tools/list', params: {} }, undefined)

    expect(await callTool(server)).not.toEqual(failed)

    const { $mcp_error_message } = await sent('$mcp_tool_call')
    expect($mcp_error_message).toBe('bad key [redacted]')
    expect(seen).toEqual([
      { toolName: 'get_record', errorType: 'Error', errorMessage: $mcp_error_message, error: failed },
    ])
  })

  it('gets the placeholder message when captureErrorMessages is off', async () => {
    const classifyError = classifier(() => expectedNotFound)

    await callTool(createServer({ classifyError, captureErrorMessages: false }, async () => notFoundResult))

    const placeholder = 'Tool get_record returned an error'
    expect(classifyError.mock.calls[0][0].errorMessage).toBe(placeholder)
    expect(await sent('$mcp_tool_call')).toMatchObject({
      $mcp_error_message: placeholder,
      $mcp_error_type: 'not_found',
      $mcp_error_expected: true,
    })
  })

  it('is not called for a call that succeeds', async () => {
    const classifyError = classifier(() => expectedNotFound)

    await callTool(createServer({ classifyError }, async () => ({ content: [] })))

    expect(await sent('$mcp_tool_call')).not.toHaveProperty('$mcp_error_expected')
    expect(classifyError).not.toHaveBeenCalled()
  })

  it.each([
    ['sends', { isError: true, errorExpected: true }, { $mcp_error_type: 'rate_limited', $mcp_error_expected: true }],
    ['sends', { isError: true, errorExpected: false }, { $mcp_error_type: 'rate_limited', $mcp_error_expected: false }],
    ['leaves out an unset', { isError: true }, { $mcp_error_type: 'rate_limited' }],
    ['leaves out, on a success,', { isError: false, errorExpected: true }, {}],
  ])('%s the errorExpected of a manual capture', async (_case, outcome, expected) => {
    const posthog = new PostHogMCP('phc_test', { host: 'http://localhost', flushAt: 1, fetchRetryCount: 0 })
    try {
      posthog.captureToolCall({ toolName: 'get_record', errorType: 'rate_limited', ...outcome })

      const { $mcp_error_type, $mcp_error_expected } = await sent('$mcp_tool_call')
      expect(JSON.parse(JSON.stringify({ $mcp_error_type, $mcp_error_expected }))).toEqual(expected)
    } finally {
      await posthog.shutdown()
    }
  })

  it('falls back to the thrown type when a manual capture passes a blank errorType', async () => {
    const posthog = new PostHogMCP('phc_test', { host: 'http://localhost', flushAt: 1, fetchRetryCount: 0 })
    try {
      const error = new RecordNotFoundError('record not found')
      posthog.captureToolCall({ toolName: 'get_record', isError: true, errorType: ' ', error })

      expect((await sent('$mcp_tool_call')).$mcp_error_type).toBe('RecordNotFoundError')
    } finally {
      await posthog.shutdown()
    }
  })
})
