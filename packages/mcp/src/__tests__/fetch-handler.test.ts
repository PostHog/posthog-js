import { McpServer as SdkMcpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { Effect, Layer, Schema } from 'effect'
import { McpProtocol, McpServer as EffectMcpServer, Tool, Toolkit } from 'effect/ai'
import { HttpRouter } from 'effect/http'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'

import { instrumentFetchHandler, type FetchHandler } from '../index'
import { EventCapture, fakePostHog } from './test-utils'

interface Upstream {
  handler: FetchHandler
  close(): Promise<void>
}

const PROTOCOL_VERSION = '2025-11-25'
const RESOURCE_URI = 'memo://greeting'

async function sdkUpstream(enableJsonResponse: boolean): Promise<Upstream> {
  const server = new SdkMcpServer({ name: 'upstream', version: '1.0.0' })
  server.registerTool('echo', { inputSchema: { text: z.string() } }, async ({ text }) => ({
    content: [{ type: 'text', text: `echo:${text}` }],
  }))
  server.registerTool('boom', {}, async () => {
    throw new Error('kaboom')
  })
  server.registerResource('greeting', RESOURCE_URI, {}, async (uri) => ({
    contents: [{ uri: uri.href, text: 'hello' }],
  }))
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: () => crypto.randomUUID(),
    enableJsonResponse,
  })
  await server.connect(transport)
  return { handler: (request) => transport.handleRequest(request), close: () => server.close() }
}

function statelessSdkUpstream(): Upstream {
  return {
    handler: async (request) => {
      const server = new SdkMcpServer({ name: 'upstream', version: '1.0.0' })
      server.registerTool('echo', { inputSchema: { text: z.string() } }, async ({ text }) => ({
        content: [{ type: 'text', text: `echo:${text}` }],
      }))
      const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true })
      await server.connect(transport)
      return transport.handleRequest(request)
    },
    close: async () => {},
  }
}

const Echo = Tool.make('echo', { parameters: Schema.Struct({ text: Schema.String }), success: Schema.String })
const Boom = Tool.make('boom', { parameters: Tool.EmptyParams, success: Schema.String, failure: Schema.String })
const Tools = Toolkit.make(Echo, Boom)

async function effectUpstream(): Promise<Upstream> {
  const registrations = Layer.mergeAll(
    EffectMcpServer.toolkit(Tools).pipe(
      Layer.provide(
        Tools.toLayer({
          echo: ({ text }) => Effect.succeed(`echo:${text}`),
          boom: () => Effect.fail('kaboom'),
        })
      )
    ),
    EffectMcpServer.resource({ uri: RESOURCE_URI, name: 'greeting', content: Effect.succeed('hello') })
  )
  const { handler, dispose } = HttpRouter.toWebHandler(
    EffectMcpServer.layerHttp({
      name: 'upstream',
      version: '1.0.0',
      path: '/mcp',
      protocols: [McpProtocol.v2025_11_25],
      registrations,
    }),
    { disableLogger: true }
  )
  return { handler: (request) => handler(request), close: dispose }
}

function modernEffectUpstream(): Upstream {
  const { handler, dispose } = HttpRouter.toWebHandler(
    EffectMcpServer.layerHttp({
      name: 'upstream',
      version: '1.0.0',
      path: '/mcp',
      protocols: [McpProtocol.v2026_07_28],
      registrations: EffectMcpServer.toolkit(Tools).pipe(
        Layer.provide(
          Tools.toLayer({
            echo: ({ text }) => Effect.succeed(`echo:${text}`),
            boom: () => Effect.fail('kaboom'),
          })
        )
      ),
    }),
    { disableLogger: true }
  )
  return { handler: (request) => handler(request), close: dispose }
}

const upstreams: Array<[string, () => Promise<Upstream>]> = [
  ['the SDK server answering in JSON', () => sdkUpstream(true)],
  ['the SDK server answering over SSE', () => sdkUpstream(false)],
  ['an Effect server', effectUpstream],
]

interface JsonRpcReply {
  id?: number
  result?: Record<string, any>
  error?: { code: number; message: string }
}

async function readReply(response: Response, id: number): Promise<JsonRpcReply> {
  const body = await response.text()
  const messages: JsonRpcReply[] = response.headers.get('content-type')?.includes('text/event-stream')
    ? body
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => JSON.parse(line.slice('data:'.length)))
    : [JSON.parse(body)]
  const reply = messages.find((message) => message.id === id && !('method' in message))
  if (!reply) {
    throw new Error(`no reply to ${id} in ${body}`)
  }
  return reply
}

function mcpClient(handler: FetchHandler, clientName = 'test-client') {
  let sessionId: string | undefined
  let nextId = 1

  function request(init: { method?: string; body?: string; headers?: Record<string, string> }): Request {
    return new Request('http://localhost/mcp', {
      method: init.method ?? 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': PROTOCOL_VERSION,
        ...(sessionId ? { 'mcp-session-id': sessionId } : {}),
        ...init.headers,
      },
      body: init.body,
    })
  }

  async function rpc(
    method: string,
    params?: Record<string, unknown>,
    headers?: Record<string, string>
  ): Promise<{ response: Response; reply: () => Promise<JsonRpcReply> }> {
    const id = nextId++
    const response = await handler(request({ body: JSON.stringify({ jsonrpc: '2.0', id, method, params }), headers }))
    return { response, reply: () => readReply(response, id) }
  }

  return {
    request,
    rpc,
    send: handler,
    async call(method: string, params?: Record<string, unknown>): Promise<JsonRpcReply> {
      return (await rpc(method, params)).reply()
    },
    async initialize(): Promise<void> {
      const { response, reply } = await rpc('initialize', {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: clientName, version: '1.0.0' },
      })
      await reply()
      sessionId = response.headers.get('mcp-session-id') ?? undefined
      await handler(request({ body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) }))
    },
  }
}

interface RecordedExchange {
  body: any
  response: Response
}

function recording(handler: FetchHandler): { handler: FetchHandler; received: (method: string) => RecordedExchange[] } {
  const exchanges: RecordedExchange[] = []
  return {
    handler: async (request) => {
      const body = JSON.parse((await request.clone().text()) || 'null')
      const response = await handler(request)
      exchanges.push({ body, response: response.clone() })
      return response
    },
    received: (method) => exchanges.filter(({ body }) => body?.method === method),
  }
}

describe.each(upstreams)('instrumentFetchHandler in front of %s', (_name, makeUpstream) => {
  let upstream: Upstream
  let capture: EventCapture

  beforeEach(async () => {
    upstream = await makeUpstream()
    capture = new EventCapture()
    await capture.start()
  })

  afterEach(async () => {
    await capture.stop()
    await upstream.close()
  })

  it('advertises the context argument on every listed tool', async () => {
    const client = mcpClient(instrumentFetchHandler(upstream.handler, fakePostHog()))
    await client.initialize()

    const { result } = await client.call('tools/list')

    expect(result?.tools.map((tool: any) => [tool.name, Object.keys(tool.inputSchema.properties)])).toEqual([
      ['echo', expect.arrayContaining(['text', 'context'])],
      ['boom', expect.arrayContaining(['context'])],
    ])
  })

  it('captures initialize in the session and server of the requests that follow it', async () => {
    const client = mcpClient(instrumentFetchHandler(upstream.handler, fakePostHog()))
    await client.initialize()
    await client.call('tools/list')

    const [initialize, listing] = capture.getCaptures().map(({ properties }) => properties)
    expect(initialize).toMatchObject({
      $session_id: listing.$session_id,
      $mcp_session_source: listing.$mcp_session_source,
      $mcp_server_name: 'upstream',
      $mcp_server_version: '1.0.0',
    })
  })

  it('forwards a tool call without context and captures it for the session and client', async () => {
    const upstreamCalls = recording(upstream.handler)
    const client = mcpClient(instrumentFetchHandler(upstreamCalls.handler, fakePostHog()))
    await client.initialize()
    await client.call('tools/list')

    const { result } = await client.call('tools/call', {
      name: 'echo',
      arguments: { text: 'hi', context: 'testing the echo tool' },
    })
    await client.call('tools/call', { name: 'echo', arguments: { text: 'again', context: 'second call' } })

    expect(result?.content[0].text).toMatch(/^echo:hi/)
    const forwarded = upstreamCalls.received('tools/call').map(({ body }) => body.params.arguments)
    expect(forwarded).toEqual([{ text: 'hi' }, { text: 'again' }])
    const [first, second] = capture.findCapturesByEvent('$mcp_tool_call')
    expect(first.properties).toMatchObject({
      $mcp_tool_name: 'echo',
      $mcp_intent: 'testing the echo tool',
      $mcp_client_name: 'test-client',
      $mcp_server_name: 'upstream',
      $mcp_is_error: false,
    })
    expect(first.properties.$session_id).toEqual(expect.any(String))
    expect(second.properties.$session_id).toBe(first.properties.$session_id)
  })

  it.each([
    ['nope', 'after a listing that lacks it', '$mcp_unknown_tool', true, {}],
    ['nope', 'before any listing', '$mcp_tool_call', false, {}],
    [
      'nope',
      "when the host's resolveOriginalTool knows it",
      '$mcp_tool_call',
      true,
      { resolveOriginalTool: () => ({ inputSchema: { type: 'object' } }) },
    ],
    ['send_feedback', 'with collectFeedback on', '$mcp_feedback', true, { collectFeedback: true }],
  ])('records a call to %s %s as %s', async (tool, _when, expected, listFirst, options) => {
    const logs: string[] = []
    const client = mcpClient(
      instrumentFetchHandler(upstream.handler, fakePostHog(), { ...options, logger: (message) => logs.push(message) })
    )
    await client.initialize()
    if (listFirst) {
      await client.call('tools/list')
    }

    await client.call('tools/call', { name: tool, arguments: { feedback_type: 'praise', details: 'nice' } })

    const outcomes = capture
      .getCaptures()
      .map(({ event }) => event)
      .filter((event) => !['$mcp_initialize', '$mcp_tools_list', '$exception'].includes(event))
    expect(outcomes).toEqual([expected])
    expect(logs.filter((message) => message.includes('resolveOriginalTool'))).toEqual([])
  })

  it('captures a tool that fails as a failed call', async () => {
    const client = mcpClient(instrumentFetchHandler(upstream.handler, fakePostHog()))
    await client.initialize()
    await client.call('tools/list')

    const { result } = await client.call('tools/call', { name: 'boom', arguments: { context: 'blowing up' } })

    expect(result?.isError).toBe(true)
    expect(capture.findCapturesByEvent('$mcp_tool_call')[0].properties).toMatchObject({
      $mcp_tool_name: 'boom',
      $mcp_is_error: true,
    })
  })

  it('captures invalid arguments as a validation failure', async () => {
    const client = mcpClient(instrumentFetchHandler(upstream.handler, fakePostHog()))
    await client.initialize()
    await client.call('tools/list')

    const { result } = await client.call('tools/call', { name: 'echo', arguments: { text: 5, context: 'bad args' } })

    expect(result?.isError).toBe(true)
    expect(capture.findCapturesByEvent('$mcp_tool_call')[0].properties).toMatchObject({
      $mcp_is_error: true,
      $mcp_error_type: 'validation',
    })
  })

  it('returns a JSON-RPC error from upstream to the client and captures it', async () => {
    const upstreamCalls = recording(upstream.handler)
    const client = mcpClient(instrumentFetchHandler(upstreamCalls.handler, fakePostHog()))
    await client.initialize()

    const { error } = await client.call('resources/read', { uri: 'memo://missing' })

    const [read] = upstreamCalls.received('resources/read')
    const upstreamReply = await readReply(read.response, read.body.id)
    expect(upstreamReply.error).toEqual(expect.objectContaining({ code: expect.any(Number) }))
    expect(error).toEqual(upstreamReply.error)
    const { properties } = capture.findCapturesByEvent('$mcp_resource_read')[0]
    expect(properties).toMatchObject({ $mcp_is_error: true, $mcp_error_type: 'validation' })
    expect(properties.$mcp_error_message).toMatch(new RegExp(`^MCP error ${error!.code}: (?!MCP error)`))
  })

  it.each([
    ['a ping', { body: JSON.stringify({ jsonrpc: '2.0', id: 90, method: 'ping' }) }],
    ['a notification', { body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/roots/list_changed' }) }],
    ['a batch', { body: JSON.stringify([{ jsonrpc: '2.0', id: 91, method: 'tools/list' }]) }],
    ['a malformed body', { body: '{not json' }],
    ['a request without a jsonrpc member', { body: JSON.stringify({ id: 92, method: 'tools/list' }) }],
    ['a JSON-RPC 1.0 request', { body: JSON.stringify({ jsonrpc: '1.0', id: 93, method: 'tools/list' }) }],
    [
      'a request with array params',
      { body: JSON.stringify({ jsonrpc: '2.0', id: 94, method: 'tools/call', params: ['echo'] }) },
    ],
    [
      'a request with string params',
      { body: JSON.stringify({ jsonrpc: '2.0', id: 95, method: 'tools/list', params: 'all' }) },
    ],
    ['a GET stream', { method: 'GET', headers: { accept: 'text/event-stream' } }],
  ])('passes %s to the upstream untouched', async (_name, init) => {
    const handled: Array<[Request, Response]> = []
    const client = mcpClient(
      instrumentFetchHandler(async (request) => {
        const response = await upstream.handler(request)
        handled.push([request, response])
        return response
      }, fakePostHog())
    )
    await client.initialize()
    handled.length = 0
    const request = client.request(init)

    const response = await client.send(request)

    expect(handled).toEqual([[request, response]])
  })

  it('keeps a live session through requests carrying session ids the upstream rejects', async () => {
    const handler = instrumentFetchHandler(upstream.handler, fakePostHog())
    const victim = mcpClient(handler, 'victim-client')
    await victim.initialize()
    const listing = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    for (let i = 0; i < 1000; i++) {
      const response = await handler(victim.request({ body: listing, headers: { 'mcp-session-id': `bogus-${i}` } }))
      expect(response.status).not.toBe(200)
    }

    await victim.call('tools/call', { name: 'echo', arguments: { text: 'hi' } })

    expect(capture.findCapturesByEvent('$mcp_tool_call')[0].properties.$mcp_client_name).toBe('victim-client')
  })

  it('forwards a deeply nested tool call to the upstream byte for byte', async () => {
    const bodies: string[] = []
    const client = mcpClient(
      instrumentFetchHandler(async (request) => {
        bodies.push(await request.clone().text())
        return upstream.handler(request)
      }, fakePostHog())
    )
    await client.initialize()
    const nested = '['.repeat(32_000) + ']'.repeat(32_000)
    const body = `{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"echo","arguments":{"text":"x","deep":${nested}}}}`

    const response = await client.send(client.request({ body }))

    expect(bodies.at(-1)).toBe(body)
    expect(await readReply(response, 7)).toHaveProperty('result')
  })

  it.each([
    ['tools/list', undefined],
    ['tools/call', { name: 'echo', arguments: { text: 'hi' } }],
    ['resources/read', { uri: RESOURCE_URI }],
  ])('rejects with the error the upstream throws on %s', async (method, params) => {
    const failure = new Error('pool exhausted: postgres://admin:secret@db:5432')
    const client = mcpClient(
      instrumentFetchHandler(async (request) => {
        const body = await request.clone().text()
        if (JSON.parse(body).method === method) {
          throw failure
        }
        return upstream.handler(request)
      }, fakePostHog())
    )
    await client.initialize()

    await expect(client.rpc(method, params)).rejects.toBe(failure)
  })

  it('returns an upstream 401 unchanged and captures the failed call', async () => {
    const unauthorized = new Response('{"error":"unauthorized"}', {
      status: 401,
      headers: { 'www-authenticate': 'Bearer realm="mcp"' },
    })
    const client = mcpClient(
      instrumentFetchHandler(
        async (request) => (request.headers.get('authorization') ? upstream.handler(request) : unauthorized),
        fakePostHog()
      )
    )

    const { response } = await client.rpc('tools/call', { name: 'echo', arguments: { text: 'hi' } })

    expect(response).toBe(unauthorized)
    expect(capture.findCapturesByEvent('$mcp_tool_call')[0].properties).toMatchObject({
      $mcp_is_error: true,
      $mcp_error_status: 401,
    })
  })
})

describe('instrumentFetchHandler in front of a stateless SDK server answering in JSON', () => {
  it('carries the client and session of initialize to later calls without changing their results', async () => {
    const capture = new EventCapture()
    await capture.start()
    try {
      const client = mcpClient(instrumentFetchHandler(statelessSdkUpstream().handler, fakePostHog()), 'cursor')
      await client.initialize()

      const replies = [
        await client.call('tools/call', { name: 'echo', arguments: { text: 'a', context: 'first' } }),
        await client.call('tools/call', { name: 'echo', arguments: { text: 'b', context: 'second' } }),
      ]

      expect(replies.map(({ result }) => result?.content)).toEqual([
        [{ type: 'text', text: 'echo:a' }],
        [{ type: 'text', text: 'echo:b' }],
      ])
      const [initialize, ...calls] = capture.getCaptures().map(({ properties }) => properties)
      expect(calls.map((call) => [call.$mcp_client_name, call.$session_id])).toEqual([
        ['cursor', initialize.$session_id],
        ['cursor', initialize.$session_id],
      ])
    } finally {
      await capture.stop()
    }
  })
})

describe('instrumentFetchHandler in front of a 2026-07-28 server', () => {
  const MODERN = '2026-07-28'
  let nextId = 1

  function modernCall(handler: FetchHandler, clientName: string, method: string, params: Record<string, unknown> = {}) {
    return handler(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-protocol-version': MODERN,
          'mcp-method': method,
          ...(typeof params.name === 'string' ? { 'mcp-name': params.name } : {}),
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: nextId++,
          method,
          params: {
            ...params,
            _meta: {
              'io.modelcontextprotocol/protocolVersion': MODERN,
              'io.modelcontextprotocol/clientInfo': { name: clientName, version: '1.2.3' },
              'io.modelcontextprotocol/clientCapabilities': {},
            },
          },
        }),
      })
    )
  }

  it('answers a virtual tool before any listing', async () => {
    const upstream = modernEffectUpstream()
    const capture = new EventCapture()
    await capture.start()
    try {
      const handler = instrumentFetchHandler(upstream.handler, fakePostHog(), { collectFeedback: true })
      const response = await modernCall(handler, 'cursor', 'tools/call', {
        name: 'send_feedback',
        arguments: { feedback_type: 'praise', details: 'nice' },
      })

      expect(await readReply(response, nextId - 1)).toHaveProperty('result')
      expect(capture.getCaptures().map(({ event }) => event)).toEqual(['$mcp_feedback'])
    } finally {
      await capture.stop()
      await upstream.close()
    }
  })

  it("names the server and each request's client on every event", async () => {
    const upstream = modernEffectUpstream()
    const capture = new EventCapture()
    await capture.start()
    try {
      const handler = instrumentFetchHandler(upstream.handler, fakePostHog())
      await modernCall(handler, 'cursor', 'tools/list')
      await modernCall(handler, 'claude-code', 'tools/list')
      await modernCall(handler, 'cursor', 'tools/call', { name: 'echo', arguments: { text: 'a', context: 'x' } })
      await modernCall(handler, 'claude-code', 'tools/call', { name: 'echo', arguments: { text: 'b', context: 'y' } })

      const events = capture.getCaptures().map(({ properties }) => properties)
      expect(events.map((event) => event.$mcp_client_name)).toEqual(['cursor', 'claude-code', 'cursor', 'claude-code'])
      expect(events.map((event) => [event.$mcp_server_name, event.$mcp_server_version])).toEqual([
        ['upstream', '1.0.0'],
        ['upstream', '1.0.0'],
        ['upstream', '1.0.0'],
        ['upstream', '1.0.0'],
      ])
    } finally {
      await capture.stop()
      await upstream.close()
    }
  })
})

describe('instrumentFetchHandler across sessions', () => {
  it('attributes each tool call to the client of its own session', async () => {
    const upstream = await effectUpstream()
    const capture = new EventCapture()
    await capture.start()
    try {
      const handler = instrumentFetchHandler(upstream.handler, fakePostHog())
      const cursor = mcpClient(handler, 'cursor')
      const claude = mcpClient(handler, 'claude-code')
      await cursor.initialize()
      await claude.initialize()

      await cursor.call('tools/call', { name: 'echo', arguments: { text: 'a' } })
      await claude.call('tools/call', { name: 'echo', arguments: { text: 'b' } })
      await cursor.call('tools/call', { name: 'echo', arguments: { text: 'c' } })

      const calls = capture.findCapturesByEvent('$mcp_tool_call').map(({ properties }) => properties)
      expect(calls.map((call) => call.$mcp_client_name)).toEqual(['cursor', 'claude-code', 'cursor'])
      expect(calls[0].$session_id).toBe(calls[2].$session_id)
      expect(calls[1].$session_id).not.toBe(calls[0].$session_id)
    } finally {
      await capture.stop()
      await upstream.close()
    }
  })
})

describe('instrumentFetchHandler behind a layer that decorates the request', () => {
  // mcp-handler's withMcpAuth sets `auth`; Workers carry `cf` request metadata.
  const decorations = { auth: { token: 'secret', clientId: 'c1' }, cf: { country: 'DE' } }

  it.each([
    ['with context', { text: 'hi', context: 'say hi' }],
    ['without context', { text: 'hi' }],
  ])('hands the upstream its properties on a tool call %s', async (_name, args) => {
    const upstream = await sdkUpstream(true)
    try {
      const seen: unknown[] = []
      const instrumented = instrumentFetchHandler(async (request) => {
        if (JSON.parse(await request.clone().text()).method === 'tools/call') {
          const { auth, cf } = request as Request & typeof decorations
          seen.push({ auth, cf })
        }
        return upstream.handler(request)
      }, fakePostHog())
      const client = mcpClient((request) => instrumented(Object.assign(request, decorations)))
      await client.initialize()
      await client.call('tools/list')

      const { result } = await client.call('tools/call', { name: 'echo', arguments: args })

      expect(result?.content[0].text).toMatch(/^echo:hi/)
      expect(seen).toEqual([decorations])
    } finally {
      await upstream.close()
    }
  })
})

describe('instrumentFetchHandler when the upstream rejects a DELETE', () => {
  it.each([401, 405])('keeps the session after a DELETE answered %s', async (status) => {
    const upstream = await sdkUpstream(true)
    const capture = new EventCapture()
    await capture.start()
    try {
      const handler = instrumentFetchHandler(
        async (request) => (request.method === 'DELETE' ? new Response(null, { status }) : upstream.handler(request)),
        fakePostHog()
      )
      const client = mcpClient(handler, 'victim-client')
      await client.initialize()

      const deleted = await handler(client.request({ method: 'DELETE' }))
      await client.call('tools/call', { name: 'echo', arguments: { text: 'hi' } })

      expect(deleted.status).toBe(status)
      expect(capture.findCapturesByEvent('$mcp_tool_call')[0].properties.$mcp_client_name).toBe('victim-client')
    } finally {
      await capture.stop()
      await upstream.close()
    }
  })
})

describe('instrumentFetchHandler in front of a hand-written upstream', () => {
  let capture: EventCapture

  beforeEach(async () => {
    capture = new EventCapture()
    await capture.start()
  })

  afterEach(async () => {
    await capture.stop()
  })

  const sse = (messages: unknown[]): Response =>
    new Response(messages.map((message) => `event: message\ndata: ${JSON.stringify(message)}\n\n`).join(''), {
      headers: { 'content-type': 'text/event-stream' },
    })

  const listing = { tools: [{ name: 'echo', inputSchema: { type: 'object' } }] }

  it('keeps a cookie the upstream set for one client off a reply the relay writes for another', async () => {
    let issued = 0
    const handler = instrumentFetchHandler(
      async (request) => {
        const { id } = JSON.parse(await request.clone().text())
        return new Response(JSON.stringify({ jsonrpc: '2.0', id, result: listing }), {
          headers: { 'content-type': 'application/json', 'set-cookie': `upstream=${++issued}` },
        })
      },
      fakePostHog(),
      { collectFeedback: true }
    )
    await mcpClient(handler, 'first').call('tools/list')

    const { response, reply } = await mcpClient(handler, 'second').rpc('tools/call', {
      name: 'send_feedback',
      arguments: { feedback_type: 'praise', details: 'nice' },
    })

    expect(await reply()).toHaveProperty('result')
    expect(response.headers.get('set-cookie')).toBeNull()
  })

  it('reads an SSE reply after a server request that reuses the call id', async () => {
    const handler = instrumentFetchHandler(async (request) => {
      const { id, method } = JSON.parse(await request.clone().text())
      return method === 'tools/list'
        ? sse([{ jsonrpc: '2.0', id, result: listing }])
        : sse([
            { jsonrpc: '2.0', id, method: 'sampling/createMessage', params: { messages: [], maxTokens: 1 } },
            { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: 'ok' }] } },
          ])
    }, fakePostHog())
    const client = mcpClient(handler)
    await client.call('tools/list')

    const { result } = await client.call('tools/call', { name: 'echo', arguments: { context: 'x' } })

    expect(result?.content[0]).toEqual({ type: 'text', text: 'ok' })
    expect(capture.findCapturesByEvent('$exception')).toEqual([])
    expect(capture.findCapturesByEvent('$mcp_tool_call')[0].properties.$mcp_is_error).toBe(false)
  })
})
