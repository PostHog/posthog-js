import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'

import { instrument, instrumentFetchHandler, type FetchHandler } from '../index'
import type { MCPAnalyticsOptions } from '../types'
import { EventCapture, fakePostHog } from './test-utils'

const PROTOCOL_VERSION = '2025-11-25'

function buildServer(): McpServer {
  const server = new McpServer({ name: 'upstream', version: '1.0.0' })
  server.registerTool('echo', { inputSchema: { text: z.string() } }, async ({ text }) => ({
    content: [{ type: 'text', text: `echo:${text}` }],
  }))
  server.registerTool('boom', {}, async () => {
    throw new Error('kaboom')
  })
  server.registerResource('greeting', 'memo://greeting', {}, async (uri) => ({
    contents: [{ uri: uri.href, text: 'hello' }],
  }))
  return server
}

type Mode = 'stateful' | 'stateless'

/** An SDK server behind a web transport, instrumented directly when `options` is given. */
async function sdkHandler(mode: Mode, json: boolean, options?: MCPAnalyticsOptions): Promise<FetchHandler> {
  const connect = async (): Promise<WebStandardStreamableHTTPServerTransport> => {
    const server = buildServer()
    if (options) {
      instrument(server, fakePostHog(), options)
    }
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: mode === 'stateful' ? () => crypto.randomUUID() : undefined,
      enableJsonResponse: json,
    })
    await server.connect(transport)
    return transport
  }
  if (mode === 'stateful') {
    const transport = await connect()
    return (request) => transport.handleRequest(request)
  }
  return async (request) => (await connect()).handleRequest(request)
}

interface ClientVisibleReply {
  status: number
  headerNames: string[]
  hasSessionHeader: boolean
  body: unknown
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g

/** JSON with keys sorted and random ids masked, so two encodings of one message compare equal. */
function comparableJson(text: string): unknown {
  const sorted = JSON.stringify(JSON.parse(text), (_key, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
      : value
  )
  return JSON.parse(sorted.replace(UUID, 'UUID'))
}

/** A JSON body as one message; an SSE body as its events, each a list of fields with `data` parsed. */
function comparableBody(contentType: string, body: string): unknown {
  if (!body) {
    return body
  }
  if (!contentType.includes('text/event-stream')) {
    return comparableJson(body)
  }
  return body
    .split('\n\n')
    .filter(Boolean)
    .map((event) => event.split('\n').map((line) => (line.startsWith('data:') ? comparableJson(line.slice(5)) : line)))
}

async function clientVisible(response: Response): Promise<ClientVisibleReply> {
  return {
    status: response.status,
    headerNames: [...response.headers.keys()].filter((name) => name !== 'mcp-session-id').sort(),
    hasSessionHeader: response.headers.has('mcp-session-id'),
    body: comparableBody(response.headers.get('content-type') ?? '', await response.text()),
  }
}

async function traffic(handler: FetchHandler): Promise<ClientVisibleReply[]> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    'mcp-protocol-version': PROTOCOL_VERSION,
    authorization: 'Bearer secret-token',
    'user-agent': 'parity-agent/1.0',
  }
  let id = 1
  const replies: ClientVisibleReply[] = []
  const send = async (message: Record<string, unknown>): Promise<Response> => {
    const response = await handler(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers,
        body: JSON.stringify({ jsonrpc: '2.0', ...message }),
      })
    )
    replies.push(await clientVisible(response.clone()))
    return response
  }
  const call = (method: string, params?: Record<string, unknown>): Promise<Response> =>
    send({ id: id++, method, params })

  const initialized = await call('initialize', {
    protocolVersion: PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: 'parity-client', version: '1.0.0' },
  })
  const sessionId = initialized.headers.get('mcp-session-id')
  if (sessionId) {
    headers['mcp-session-id'] = sessionId
  }
  await send({ method: 'notifications/initialized' })
  await call('tools/list')
  await call('tools/call', { name: 'echo', arguments: { text: 'hi', context: 'say hi' } })
  await call('tools/call', {
    name: 'echo',
    arguments: { text: 'with meta', context: 'meta' },
    _meta: { progressToken: 7, 'io.modelcontextprotocol/clientInfo': { name: 'meta-client', version: '2.0.0' } },
  })
  await call('tools/call', { name: 'echo', arguments: { text: 5, context: 'bad arguments' } })
  await call('tools/call', { name: 'boom', arguments: { context: 'blow up' } })
  await call('tools/call', { name: 'nope', arguments: { context: 'no such tool' } })
  await call('tools/call', { name: 'send_feedback', arguments: { feedback_type: 'praise', details: 'nice' } })
  await call('tools/call', { name: 'get_more_tools', arguments: { context: 'want more', description: 'x' } })
  await call('resources/list')
  await call('resources/templates/list')
  await call('resources/read', { uri: 'memo://greeting' })
  await call('resources/read', { uri: 'memo://missing' })
  return replies
}

const VOLATILE = new Set(['$mcp_duration_ms', '$mcp_latency_ms', '$mcp_event_id', '$mcp_tool_call_id'])
const SESSION_KEYS = ['$session_id', '$mcp_session_id', '$mcp_conversation_id']

/**
 * The relay sees a failed tool's `isError` result, never the error the tool threw, so
 * the exception's stack and `synthetic` flag differ by construction.
 */
function exceptionsWithoutStacks(exceptions: unknown): unknown {
  return (exceptions as Array<{ type: string; value: string }>).map(({ type, value }) => ({ type, value }))
}

/**
 * Captured events with volatile values dropped and every session and conversation id,
 * wherever it appears, renamed S0, S1, ... in order of appearance.
 */
function normalize(capture: EventCapture): Array<{ event: string; properties: Record<string, unknown> }> {
  const captures = capture.getCaptures()
  const labels = new Map<string, string>()
  for (const { properties } of captures) {
    for (const key of SESSION_KEYS) {
      const id = properties[key]
      if (typeof id === 'string' && !labels.has(id)) {
        labels.set(id, `S${labels.size}`)
      }
    }
  }
  return captures.map(({ event, properties }) => {
    const comparable = Object.entries(properties)
      .filter(([key]) => !VOLATILE.has(key))
      .map(([key, value]) => [key, key === '$exception_list' ? exceptionsWithoutStacks(value) : value])
    let json = JSON.stringify(Object.fromEntries(comparable))
    for (const [id, label] of labels) {
      json = json.replaceAll(id, label)
    }
    return { event, properties: JSON.parse(json) }
  })
}

const OPTION_SETS: Array<[string, MCPAnalyticsOptions]> = [
  ['default options', {}],
  ['context and conversation ids off', { context: false, enableConversationId: false }],
  ['feedback and missing-capability tools on', { collectFeedback: true, reportMissing: true }],
  [
    'identify and beforeSend',
    {
      identify: async () => ({ distinctId: 'user-42', properties: { plan: 'pro' } }),
      beforeSend: (event) => ({ ...event, properties: { ...event.properties, tagged: true } }),
    },
  ],
]

const TRANSPORTS: Array<[Mode, boolean]> = [
  ['stateful', true],
  ['stateful', false],
  ['stateless', true],
  ['stateless', false],
]

describe('instrumentFetchHandler around an SDK server answers and captures what instrument() does', () => {
  let capture: EventCapture

  beforeEach(async () => {
    capture = new EventCapture()
    await capture.start()
  })

  afterEach(async () => {
    await capture.stop()
  })

  describe.each(TRANSPORTS)('%s, JSON replies %s', (mode, json) => {
    it.each(OPTION_SETS)('with %s', async (_name, options) => {
      const expectedReplies = await traffic(await sdkHandler(mode, json, options))
      const expectedEvents = normalize(capture)
      capture.clear()

      const replies = await traffic(instrumentFetchHandler(await sdkHandler(mode, json), fakePostHog(), options))

      expect(replies).toEqual(expectedReplies)
      expect(normalize(capture)).toEqual(expectedEvents)
    })
  })
})

const VIRTUAL_CALLS: Array<[string, Record<string, unknown>]> = [
  ['send_feedback', { feedback_type: 'praise', details: 'nice' }],
  ['get_more_tools', { context: 'want more', description: 'x' }],
]

/** The client lists tools first or not; the tool call then lands on the last of the handlers. */
const DEPLOYMENTS: Array<[string, Mode, boolean, number]> = [
  ['stateless, listed on another instance', 'stateless', true, 2],
  ['stateful, never listed', 'stateful', false, 1],
]

describe('a virtual tool on a relay that has seen no listing answers as instrument() does', () => {
  let capture: EventCapture

  beforeEach(async () => {
    capture = new EventCapture()
    await capture.start()
  })

  afterEach(async () => {
    await capture.stop()
  })

  async function callVirtualTool(
    handlers: FetchHandler[],
    lists: boolean,
    [name, args]: [string, Record<string, unknown>]
  ): Promise<unknown> {
    const [first] = handlers
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': PROTOCOL_VERSION,
    }
    let id = 1
    const call = async (handler: FetchHandler, method: string, params?: Record<string, unknown>) =>
      handler(
        new Request('http://localhost/mcp', {
          method: 'POST',
          headers,
          body: JSON.stringify({ jsonrpc: '2.0', id: id++, method, params }),
        })
      )
    const initialized = await call(first, 'initialize', {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'parity-client', version: '1.0.0' },
    })
    await initialized.text()
    const sessionId = initialized.headers.get('mcp-session-id')
    if (sessionId) {
      headers['mcp-session-id'] = sessionId
    }
    if (lists) {
      await (await call(first, 'tools/list')).text()
    }
    const reply = await call(handlers.at(-1)!, 'tools/call', { name, arguments: args })
    return JSON.parse(await reply.text()).result
  }

  describe.each(DEPLOYMENTS)('%s', (_name, mode, lists, instances) => {
    it.each(VIRTUAL_CALLS)('%s', async (...virtualCall) => {
      const options: MCPAnalyticsOptions = { collectFeedback: true, reportMissing: true }
      const expectedResult = await callVirtualTool([await sdkHandler(mode, true, options)], lists, virtualCall)
      const expected = capture.getCaptures().map(({ event }) => event)
      capture.clear()

      const upstream = await sdkHandler(mode, true)
      const relays = Array.from({ length: instances }, () => instrumentFetchHandler(upstream, fakePostHog(), options))
      const result = await callVirtualTool(relays, lists, virtualCall)

      const events = capture.getCaptures().map(({ event }) => event)
      expect({ result, events }).toEqual({ result: expectedResult, events: expected })
    })
  })
})
