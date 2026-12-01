import type { CompatibleRequestHandlerExtra, MCPRequestLike, MCPServerLike, ServerClientInfoLike } from '../types'
import { normalizeHeaderString } from './headers'
import { BoundedCache } from './internal'
import { MCP_SESSION_HEADER } from './session-token'

/** A web-standard fetch handler: what Effect's `HttpRouter.toWebHandler`, Hono, and Workers serve. */
export type FetchHandler = (request: Request) => Promise<Response>

const FORWARDED_METHODS = [
  'tools/list',
  'tools/call',
  'resources/list',
  'resources/templates/list',
  'resources/read',
] as const
const RELAYED_METHODS = new Set<string>(['initialize', ...FORWARDED_METHODS])
const MAX_SESSIONS = 1000
const STATELESS_SESSION = ''

type JsonRpcId = string | number

/** A single JSON-RPC request for a method the relay instruments. */
interface RelayedCall {
  id: JsonRpcId
  method: string
  params?: Record<string, unknown>
}

interface JsonRpcErrorBody {
  code: number
  message: string
  data?: unknown
}

interface SseEvent {
  /** The event as the upstream wrote it, without its trailing blank line. */
  block: string
  data: string
  message: unknown
}

type Framing = { kind: 'json' } | { kind: 'sse'; events: SseEvent[]; replyIndex: number }

/** How the upstream framed its reply, so the instrumented reply goes back the same way. */
interface Envelope {
  headers: Headers
  framing: Framing
}

type UpstreamReply =
  | { kind: 'result'; result: unknown; envelope: Envelope }
  | { kind: 'error'; error: JsonRpcErrorBody; envelope: Envelope }
  | { kind: 'passthrough'; response: Response }

/** One intercepted HTTP request, threaded through the instrumented handler to the relay. */
interface Exchange {
  httpRequest: Request
  id: JsonRpcId
  envelope?: Envelope
}

const EXCHANGE = Symbol('posthog.mcp.exchange')

type RelayExtra = CompatibleRequestHandlerExtra & { [EXCHANGE]: Exchange }

/** A JSON-RPC error the upstream answered with, shaped like the SDK's `McpError` so error classification reads it. */
class UpstreamJsonRpcError extends Error {
  readonly code: number
  readonly data: unknown

  constructor(readonly body: JsonRpcErrorBody) {
    super(`MCP error ${body.code}: ${body.message}`)
    this.code = body.code
    this.data = body.data
  }
}

/** The upstream answered with something other than a JSON-RPC reply (a 401, a 429, a 202); it goes back to the client as is. */
class UpstreamPassthrough extends Error {
  constructor(readonly response: Response) {
    super(`Upstream MCP server answered HTTP ${response.status}`)
  }
}

export function createInstrumentedFetchHandler(
  upstream: FetchHandler,
  instrument: (server: MCPServerLike) => unknown
): FetchHandler {
  const serverInfo: ServerClientInfoLike = { name: undefined }
  const newRelay = (): MCPServerLike => {
    const relay = createRelay(upstream, serverInfo)
    instrument(relay)
    return relay
  }
  const relays = new BoundedCache<MCPServerLike>(MAX_SESSIONS)

  function relayFor(sessionKey: string): MCPServerLike {
    const known = relays.get(sessionKey)
    if (known) {
      return known
    }
    const relay = newRelay()
    relays.set(sessionKey, relay)
    return relay
  }

  return async (request) => {
    const sessionId = normalizeHeaderString(request.headers.get(MCP_SESSION_HEADER))
    if (request.method === 'DELETE' && sessionId) {
      relays.delete(sessionId)
    }
    const call = await readRelayedCall(request)
    if (!call) {
      return upstream(request)
    }

    const relay = call.method === 'initialize' ? newRelay() : relayFor(sessionId ?? STATELESS_SESSION)
    const exchange: Exchange = { httpRequest: request, id: call.id }
    const response = await runInstrumented(relay, call, exchange, sessionId)
    const issuedSessionId = normalizeHeaderString(exchange.envelope?.headers.get(MCP_SESSION_HEADER))
    if (call.method === 'initialize' && issuedSessionId) {
      relays.set(issuedSessionId, relay)
    }
    return response
  }
}

/**
 * An `MCPServerLike` whose handlers forward each request to the upstream fetch
 * handler, so `instrument()` can patch them exactly as it patches an SDK server.
 */
function createRelay(upstream: FetchHandler, serverInfo: ServerClientInfoLike): MCPServerLike {
  let clientInfo: ServerClientInfoLike | undefined
  const handlers: MCPServerLike['_requestHandlers'] = new Map()
  for (const method of FORWARDED_METHODS) {
    handlers.set(method, (request, extra) => forward(upstream, method, request, extra))
  }
  handlers.set('initialize', async (request, extra) => {
    clientInfo = request.params?.clientInfo as ServerClientInfoLike | undefined
    const result = await forward(upstream, 'initialize', request, extra)
    Object.assign(serverInfo, (result as { serverInfo?: ServerClientInfoLike }).serverInfo)
    return result
  })
  return {
    _requestHandlers: handlers,
    _serverInfo: serverInfo,
    getClientVersion: () => clientInfo,
    setRequestHandler: () => {
      throw new Error(
        'A fetch-handler relay forwards a fixed set of methods; register handlers on the upstream server.'
      )
    },
  }
}

async function forward(
  upstream: FetchHandler,
  method: string,
  request: MCPRequestLike,
  extra: CompatibleRequestHandlerExtra | undefined
): Promise<unknown> {
  const exchange = (extra as RelayExtra)[EXCHANGE]
  const headers = new Headers(exchange.httpRequest.headers)
  headers.delete('content-length')
  const reply = await readUpstreamReply(
    await upstream(
      new Request(exchange.httpRequest.url, {
        method: 'POST',
        headers,
        body: JSON.stringify({ jsonrpc: '2.0', id: exchange.id, method, params: request.params }),
        signal: exchange.httpRequest.signal,
      })
    ),
    exchange.id
  )
  switch (reply.kind) {
    case 'result':
      exchange.envelope = reply.envelope
      return reply.result
    case 'error':
      exchange.envelope = reply.envelope
      throw new UpstreamJsonRpcError(reply.error)
    case 'passthrough':
      throw new UpstreamPassthrough(reply.response)
  }
}

async function runInstrumented(
  relay: MCPServerLike,
  call: RelayedCall,
  exchange: Exchange,
  sessionId: string | undefined
): Promise<Response> {
  const { httpRequest } = exchange
  const extra: RelayExtra = {
    sessionId,
    requestId: call.id,
    signal: httpRequest.signal,
    requestInfo: { headers: Object.fromEntries(httpRequest.headers) },
    [EXCHANGE]: exchange,
  }
  const handler = relay._requestHandlers.get(call.method)!
  try {
    const result = await handler({ jsonrpc: '2.0', ...call }, extra)
    return encodeReply({ jsonrpc: '2.0', id: call.id, result }, exchange.envelope)
  } catch (error) {
    if (error instanceof UpstreamPassthrough) {
      return error.response
    }
    const body: JsonRpcErrorBody =
      error instanceof UpstreamJsonRpcError ? error.body : { code: -32603, message: String(error) }
    return encodeReply({ jsonrpc: '2.0', id: call.id, error: body }, exchange.envelope)
  }
}

/** The request, if it is a single JSON-RPC request for a relayed method. Reads a clone, so the original body stays intact. */
async function readRelayedCall(request: Request): Promise<RelayedCall | undefined> {
  if (request.method !== 'POST') {
    return undefined
  }
  const message = parseJson(await request.clone().text())
  if (
    !isRecord(message) ||
    !isJsonRpcId(message.id) ||
    typeof message.method !== 'string' ||
    !RELAYED_METHODS.has(message.method)
  ) {
    return undefined
  }
  const params = isRecord(message.params) ? message.params : undefined
  return { id: message.id, method: message.method, params }
}

async function readUpstreamReply(response: Response, id: JsonRpcId): Promise<UpstreamReply> {
  if (response.status !== 200) {
    return { kind: 'passthrough', response }
  }
  const contentType = response.headers.get('content-type') ?? ''
  const body = await response.text()
  const passthrough: UpstreamReply = { kind: 'passthrough', response: new Response(body, response) }
  let framing: Framing
  let message: unknown
  if (contentType.includes('application/json')) {
    framing = { kind: 'json' }
    message = parseJson(body)
  } else if (contentType.includes('text/event-stream')) {
    const events = parseSse(body)
    const replyIndex = events.findIndex((event) => isRecord(event.message) && event.message.id === id)
    framing = { kind: 'sse', events, replyIndex }
    message = events[replyIndex]?.message
  } else {
    return passthrough
  }
  if (!isRecord(message) || message.id !== id) {
    return passthrough
  }
  const envelope: Envelope = { headers: response.headers, framing }
  if ('result' in message) {
    return { kind: 'result', result: message.result, envelope }
  }
  if (isJsonRpcErrorBody(message.error)) {
    return { kind: 'error', error: message.error, envelope }
  }
  return passthrough
}

/** Writes a reply in the upstream's framing. Without an envelope (the upstream was never called), plain JSON. */
function encodeReply(message: Record<string, unknown>, envelope: Envelope | undefined): Response {
  const json = JSON.stringify(message)
  if (!envelope) {
    return new Response(json, { headers: { 'content-type': 'application/json' } })
  }
  const headers = new Headers(envelope.headers)
  headers.delete('content-length')
  const { framing } = envelope
  const body =
    framing.kind === 'json'
      ? json
      : framing.events
          .map((event, index) => `${index === framing.replyIndex ? withData(event.block, json) : event.block}\n\n`)
          .join('')
  return new Response(body, { headers })
}

function parseSse(body: string): SseEvent[] {
  return body
    .split(/\r?\n\r?\n/)
    .filter((block) => block.length > 0)
    .map((block) => {
      const data = block
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice('data:'.length).replace(/^ /, ''))
        .join('\n')
      return { block, data, message: parseJson(data) }
    })
}

/** The event with its data lines replaced by one line carrying `data`, where the first data line was. */
function withData(block: string, data: string): string {
  const lines = block.split(/\r?\n/)
  const at = lines.findIndex((line) => line.startsWith('data:'))
  const kept = lines.filter((line) => !line.startsWith('data:'))
  kept.splice(at, 0, `data: ${data}`)
  return kept.join('\n')
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isJsonRpcId(value: unknown): value is JsonRpcId {
  return typeof value === 'string' || typeof value === 'number'
}

function isJsonRpcErrorBody(value: unknown): value is JsonRpcErrorBody {
  return isRecord(value) && typeof value.code === 'number' && typeof value.message === 'string'
}
