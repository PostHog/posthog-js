import { randomUUID } from 'node:crypto'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import {
  CallToolRequestSchema,
  ErrorCode,
  ListRootsResultSchema,
  ListToolsRequestSchema,
  McpError,
} from '@modelcontextprotocol/sdk/types.js'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { instrument, instrumentFetchHandler, withMcpSessionHeader } from '../index'
import { EventCapture, fakePostHog } from './test-utils'

/**
 * `instrumentFetchHandler()` against `instrument()`: the same MCP server, the same
 * traffic, once instrumented in-process and once only reachable through its fetch
 * handler. The captured events and the replies the client gets must be equal.
 */

type Mode = { stateful: boolean; json: boolean }
type Through = 'instrument' | 'wrapper'
type JsonRpc = { jsonrpc: '2.0'; id?: string | number; method?: string; params?: Record<string, unknown> }

const MODES: Array<[string, Mode]> = [
  ['stateful, SSE responses', { stateful: true, json: false }],
  ['stateful, JSON responses', { stateful: true, json: true }],
  ['stateless, JSON responses', { stateful: false, json: true }],
  ['stateless, SSE responses', { stateful: false, json: false }],
]

const TOOLS = [
  {
    name: 'add',
    description: 'Adds two numbers',
    inputSchema: {
      type: 'object',
      properties: { a: { type: 'number' }, b: { type: 'number' } },
      required: ['a', 'b'],
    },
  },
  { name: 'fail', description: 'Calls an API that is down', inputSchema: { type: 'object', properties: {} } },
  {
    name: 'progress',
    description: 'Reports progress, then answers',
    inputSchema: { type: 'object', properties: {} },
  },
  { name: 'roots', description: 'Asks the client for its roots', inputSchema: { type: 'object', properties: {} } },
]

function buildServer(): Server {
  const server = new Server({ name: 'relay-test', version: '1.2.3' }, { capabilities: { tools: {} } })
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }))
  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const args = request.params.arguments ?? {}
    switch (request.params.name) {
      case 'add':
        if (typeof args.a !== 'number' || typeof args.b !== 'number') {
          throw new McpError(ErrorCode.InvalidParams, 'a and b must be numbers')
        }
        return { content: [{ type: 'text', text: String(args.a + args.b) }] }
      case 'fail':
        throw new Error('the upstream API is down')
      case 'progress':
        await extra.sendNotification({
          method: 'notifications/progress',
          params: { progressToken: request.params._meta?.progressToken ?? 'none', progress: 1, total: 2 },
        })
        return { content: [{ type: 'text', text: 'done' }] }
      case 'roots': {
        const { roots } = await extra.sendRequest({ method: 'roots/list' }, ListRootsResultSchema)
        return { content: [{ type: 'text', text: roots.map((root) => root.uri).join(',') }] }
      }
      default:
        throw new McpError(ErrorCode.InvalidParams, `Unknown tool: ${request.params.name}`)
    }
  })
  return server
}

/** The MCP endpoint as a fetch handler, with `instrument()` on its server(s) or not. */
async function serve(mode: Mode, instrumented: boolean): Promise<(request: Request) => Promise<Response>> {
  const posthog = fakePostHog()
  const connect = async (sessionIdGenerator: (() => string) | undefined) => {
    const server = buildServer()
    if (instrumented) {
      instrument(server, posthog)
    }
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator,
      enableJsonResponse: mode.json,
    })
    await server.connect(transport)
    return transport
  }
  if (mode.stateful) {
    const transport = await connect(() => randomUUID())
    return (request) => transport.handleRequest(request)
  }
  const handler = async (request: Request) => (await connect(undefined)).handleRequest(request)
  // A streamed `initialize` sends its headers before `instrument()` can add the
  // session token, so an in-process stateless SSE server needs withMcpSessionHeader.
  if (!instrumented || mode.json) {
    return handler
  }
  const withToken = withMcpSessionHeader(handler)
  return async (request) => withToken(request)
}

interface Reply {
  status: number
  contentType: string | null
  sessionId: string | null
  messages: unknown[]
}

/** A client that speaks streamable HTTP to `fetch`, answering the server's own requests. */
function client(fetch: (request: Request) => Promise<Response>) {
  let sessionId: string | null = null

  const post = (message: JsonRpc): Promise<Response> =>
    fetch(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'user-agent': 'relay-test-client/1.0 (vitest)',
          ...(sessionId ? { 'mcp-session-id': sessionId } : {}),
        },
        body: JSON.stringify(message),
      })
    )

  const read = async (response: Response): Promise<Reply> => {
    const messages: unknown[] = []
    if (response.headers.get('content-type')?.startsWith('text/event-stream') && response.body) {
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
      let buffer = ''
      for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
        buffer += chunk.value
        const events = buffer.split('\n\n')
        buffer = events.pop() ?? ''
        for (const event of events) {
          const data = event
            .split('\n')
            .filter((line) => line.startsWith('data:'))
            .map((line) => line.slice(5).trim())
            .join('\n')
          if (!data) {
            continue
          }
          const message = JSON.parse(data) as JsonRpc
          messages.push(message)
          if (message.method === 'roots/list') {
            // The server asks mid-call, reusing the id of the client's own request.
            await (
              await post({
                jsonrpc: '2.0',
                id: message.id,
                result: { roots: [{ uri: 'file:///work' }] },
              } as JsonRpc)
            ).text()
          }
        }
      }
    } else {
      const text = await response.text()
      if (text) {
        messages.push(JSON.parse(text))
      }
    }
    return {
      status: response.status,
      contentType: response.headers.get('content-type'),
      sessionId: response.headers.get('mcp-session-id'),
      messages,
    }
  }

  return {
    async request(message: JsonRpc): Promise<Reply> {
      const reply = await read(await post(message))
      sessionId = reply.sessionId ?? sessionId
      return reply
    },
  }
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g
const SESSION = /ses_[0-9a-f-]+/g
const TOKEN = /eyJ[A-Za-z0-9_-]+=*/g

/**
 * Replaces generated values with labels numbered by first appearance, so two runs
 * compare equal only when the same value recurs in the same places. Drops what
 * differs by construction: timings, and the stack frames of a thrown error, which
 * only the in-process server has.
 */
function normalizer() {
  const labels = new Map<string, string>()
  const label = (kind: string) => (value: string) => {
    if (!labels.has(value)) {
      labels.set(value, `<${kind}${labels.size}>`)
    }
    return labels.get(value) as string
  }
  const normalize = (value: unknown, key?: string): unknown => {
    if (typeof value === 'string') {
      return value.replace(TOKEN, label('token')).replace(SESSION, label('session')).replace(UUID, label('uuid'))
    }
    if (Array.isArray(value)) {
      return value.map((item) => normalize(item))
    }
    if (value && typeof value === 'object') {
      const entries = Object.entries(value)
        .filter(([field]) => field !== 'stacktrace' && field !== 'timestamp' && field !== 'uuid')
        .map(([field, item]) => [field, field === '$mcp_duration_ms' ? typeof item : normalize(item, field)])
      return Object.fromEntries(entries)
    }
    return key === undefined ? value : value
  }
  return normalize
}

const TRAFFIC: Array<{ message: JsonRpc; statefulSseOnly?: boolean }> = [
  {
    message: {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: { roots: {} },
        clientInfo: { name: 'relay-test-client', version: '1.0.0' },
      },
    },
  },
  { message: { jsonrpc: '2.0', method: 'notifications/initialized' } },
  { message: { jsonrpc: '2.0', id: 2, method: 'tools/list' } },
  {
    message: {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'add', arguments: { a: 2, b: 3, context: 'Adding the two numbers the user gave' } },
    },
  },
  { message: { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'fail', arguments: {} } } },
  { message: { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'add', arguments: { a: 'two' } } } },
  {
    message: {
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: { name: 'progress', arguments: {}, _meta: { progressToken: 'p1' } },
    },
  },
  // The server's first request to the client gets id 0, the same as this call's.
  {
    message: { jsonrpc: '2.0', id: 0, method: 'tools/call', params: { name: 'roots', arguments: {} } },
    statefulSseOnly: true,
  },
]

async function settle(): Promise<void> {
  // Captures reach the sink a few microtasks after the reply, and SSE replies after the stream ends.
  await new Promise((resolve) => setTimeout(resolve, 20))
}

async function run(mode: Mode, through: Through): Promise<{ replies: unknown; events: unknown }> {
  const capture = new EventCapture()
  await capture.start()
  try {
    const handler = await serve(mode, through === 'instrument')
    const fetch = through === 'wrapper' ? instrumentFetchHandler(handler, fakePostHog()) : handler
    const mcp = client(fetch)
    const replies: Reply[] = []
    for (const { message, statefulSseOnly } of TRAFFIC) {
      if (statefulSseOnly && (!mode.stateful || mode.json)) {
        continue
      }
      replies.push(await mcp.request(message))
      await settle()
    }
    const normalize = normalizer()
    // One normalizer for both, so a session id in a reply and in an event get the same label.
    return { replies: normalize(replies), events: normalize(capture.getCaptures()) }
  } finally {
    await capture.stop()
  }
}

describe('instrumentFetchHandler', () => {
  describe.each(MODES)('%s', (_name, mode) => {
    it('captures the same events and sends the same replies as instrument()', async () => {
      const direct = await run(mode, 'instrument')
      const relayed = await run(mode, 'wrapper')

      expect(relayed.replies).toEqual(direct.replies)
      expect(relayed.events).toEqual(direct.events)

      // What makes the comparison worth something: the traffic hit every path.
      const events = relayed.events as Array<{ event: string; properties: Record<string, unknown> }>
      expect(events.map((event) => event.event)).toEqual(
        expect.arrayContaining(['$mcp_initialize', '$mcp_tools_list', '$mcp_tool_call', '$exception'])
      )
      expect(new Set(events.map((event) => event.properties.$session_id)).size).toBe(1)
      expect(events.map((event) => event.properties.$mcp_error_type)).toEqual(
        expect.arrayContaining(['Error', 'validation'])
      )
      const listing = (relayed.replies as Reply[])[2].messages.at(-1) as {
        result: { tools: Array<{ inputSchema: { properties: Record<string, unknown> } }> }
      }
      expect(Object.keys(listing.result.tools[0].inputSchema.properties)).toEqual(
        expect.arrayContaining(['a', 'b', 'context', 'conversation_id'])
      )
    })
  })

  describe('requests and errors', () => {
    let capture: EventCapture

    beforeEach(async () => {
      capture = new EventCapture()
      await capture.start()
    })

    afterEach(async () => {
      await capture.stop()
    })

    const call = (body: JsonRpc, extra?: Record<string, unknown>, sessionId?: string | null): Request => {
      const request = new Request('http://localhost/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          ...(sessionId ? { 'mcp-session-id': sessionId } : {}),
        },
        body: JSON.stringify(body),
      })
      return Object.assign(request, extra)
    }

    it('keeps the request properties a framework attached when it rewrites the body', async () => {
      const server = await serve({ stateful: true, json: true }, false)
      const seen: Array<{ auth: unknown; env: unknown; body: unknown }> = []
      const fetch = instrumentFetchHandler(async (request: Request, env: { name: string }) => {
        seen.push({
          auth: (request as Request & { auth?: unknown }).auth,
          env,
          body: JSON.parse(await request.clone().text()),
        })
        return server(request)
      }, fakePostHog())
      const auth = { token: 'oauth-token', clientId: 'client-1', scopes: ['mcp'] }

      const initialize = await fetch(call(TRAFFIC[0].message, { auth }), { name: 'env' })
      const sessionId = initialize.headers.get('mcp-session-id')
      await fetch(call(TRAFFIC[1].message, { auth }, sessionId), { name: 'env' })
      await (
        await fetch(call({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, { auth }, sessionId), { name: 'env' })
      ).text()
      const reply = await fetch(
        call(
          {
            jsonrpc: '2.0',
            id: 3,
            method: 'tools/call',
            params: { name: 'add', arguments: { a: 1, b: 2, context: 'Adding one and two' } },
          },
          { auth },
          sessionId
        ),
        { name: 'env' }
      )

      const { result } = (await reply.json()) as { result: { content: unknown[] } }
      expect(result.content[0]).toEqual({ type: 'text', text: '3' })
      expect(seen).toHaveLength(4)
      expect(seen[3]).toEqual({
        auth,
        env: { name: 'env' },
        body: {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'add', arguments: { a: 1, b: 2 } },
        },
      })
    })

    it('reads an SSE reply that arrives split across chunks', async () => {
      const reply = JSON.stringify({ jsonrpc: '2.0', id: 1, result: { tools: [TOOLS[0]] } })
      const stream = `id: e1\nevent: message\ndata: ${reply}\n\n`
      const chunks = [0, 4, 12, 30, 60, stream.length - 2, stream.length].map((end, index, ends) =>
        stream.slice(index === 0 ? 0 : ends[index - 1], end)
      )
      const fetch = instrumentFetchHandler(async () => {
        const body = new ReadableStream<Uint8Array>({
          async start(controller) {
            for (const chunk of chunks.filter(Boolean)) {
              await new Promise((resolve) => setTimeout(resolve, 5))
              controller.enqueue(new TextEncoder().encode(chunk))
            }
            controller.close()
          },
        })
        return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
      }, fakePostHog())

      const text = await (await fetch(call({ jsonrpc: '2.0', id: 1, method: 'tools/list' }))).text()

      expect(text.startsWith('id: e1\nevent: message\ndata: ')).toBe(true)
      const listing = JSON.parse(text.split('data: ')[1]) as {
        result: { tools: Array<{ inputSchema: { properties: Record<string, unknown> } }> }
      }
      expect(Object.keys(listing.result.tools[0].inputSchema.properties)).toEqual(
        expect.arrayContaining(['a', 'b', 'context'])
      )
      await settle()
      expect(capture.findCapturesByEvent('$mcp_tools_list')).toHaveLength(1)
    })

    it('passes the original request through when the body is unchanged', async () => {
      const seen: Request[] = []
      const fetch = instrumentFetchHandler(async (request: Request) => {
        seen.push(request)
        return Response.json({ jsonrpc: '2.0', id: 1, result: { tools: [] } })
      }, fakePostHog())
      const request = call({ jsonrpc: '2.0', id: 1, method: 'tools/list' })

      await fetch(request)

      expect(seen).toEqual([request])
    })

    it('throws what the handler throws', async () => {
      const failure = new Error('connection reset')
      const fetch = instrumentFetchHandler(async () => {
        throw failure
      }, fakePostHog())

      await expect(
        fetch(call({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'add', arguments: {} } }))
      ).rejects.toBe(failure)
      await settle()
      expect(capture.findCapturesByEvent('$mcp_tool_call')).toEqual([
        expect.objectContaining({
          properties: expect.objectContaining({
            $mcp_is_error: true,
            $mcp_error_message: 'connection reset',
          }),
        }),
      ])
    })

    it('leaves requests it does not trace to the handler', async () => {
      const seen: Request[] = []
      const fetch = instrumentFetchHandler(async (request: Request) => {
        seen.push(request)
        return new Response(null, { status: 202 })
      }, fakePostHog())
      const requests = [
        call({ jsonrpc: '2.0', method: 'notifications/initialized' }),
        call({ jsonrpc: '2.0', id: 1, method: 'ping' }),
        new Request('http://localhost/mcp', { method: 'GET', headers: { accept: 'text/event-stream' } }),
        new Request('http://localhost/mcp', { method: 'DELETE', headers: { 'mcp-session-id': 'abc' } }),
      ]

      for (const request of requests) {
        await fetch(request)
      }

      expect(seen).toEqual(requests)
      await settle()
      expect(capture.getCaptures()).toEqual([])
    })

    it('hands a streamed POST that is not JSON to the handler before its body ends', async () => {
      let called = false
      const fetch = instrumentFetchHandler(async () => {
        called = true
        return new Response('ok')
      }, fakePostHog())
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('chunk-1'))
        },
      })
      const request = new Request('http://localhost/upload', {
        method: 'POST',
        body,
        duplex: 'half',
      } as RequestInit)

      void fetch(request)
      await new Promise((resolve) => setTimeout(resolve, 50))

      expect(called).toBe(true)
    })

    it('leaves a JSON body over the size cap unread and untraced', async () => {
      const big = JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'add', arguments: { a: 1, b: 2, note: 'x'.repeat(1024 * 1024) } },
      })
      const seen: Array<{ request: Request; length: number }> = []
      const fetch = instrumentFetchHandler(async (request: Request) => {
        seen.push({ request, length: (await request.text()).length })
        return Response.json({ jsonrpc: '2.0', id: 1, result: { content: [] } })
      }, fakePostHog())
      const bytes = new TextEncoder().encode(big)
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          for (let offset = 0; offset < bytes.length; offset += 64 * 1024) {
            controller.enqueue(bytes.slice(offset, offset + 64 * 1024))
          }
          controller.close()
        },
      })
      const request = new Request('http://localhost/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body,
        duplex: 'half',
      } as RequestInit)

      await fetch(request)

      expect(seen).toEqual([{ request, length: big.length }])
      await settle()
      expect(capture.getCaptures()).toEqual([])
    })
  })
})
