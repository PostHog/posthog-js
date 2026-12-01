import { uuidv7 } from '@posthog/core'

import type {
  CompatibleRequestHandlerExtra,
  CompatibleTransportLike,
  MCPRequestLike,
  MCPServerLike,
  ServerClientInfoLike,
} from '../types'
import { normalizeHeaderString } from './headers'
import { BoundedCache, getServerTrackingData } from './internal'
import { copyRequest } from './request-copy'
import { decodeSessionId, MCP_SESSION_HEADER } from './session-token'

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
const SERVER_INFO_META_KEY = 'io.modelcontextprotocol/serverInfo'
const MCP_METHOD_HEADER = 'mcp-method'
const MCP_NAME_HEADER = 'mcp-name'

type JsonRpcId = string | number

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
  rawBlock: string
  data: string
  message: unknown
}

type Framing = { kind: 'json' } | { kind: 'sse'; events: SseEvent[]; replyIndex: number }

interface Envelope {
  headers: Headers
  framing: Framing
}

type UpstreamReply =
  | { kind: 'result'; result: unknown; envelope: Envelope }
  | { kind: 'error'; error: JsonRpcErrorBody; envelope: Envelope }
  | { kind: 'passthrough'; response: Response }

interface Exchange {
  httpRequest: Request
  call: RelayedCall
  reply?: UpstreamReply
}

type SendUpstream = (request: Request, id: JsonRpcId) => Promise<UpstreamReply>

interface ListedTool {
  name: string
  inputSchema?: unknown
}

interface Relay extends MCPServerLike {
  /** Hands a reply to the relay's transport and returns the session id instrumentation sent with it. */
  sessionIdSentWith(message: Record<string, unknown>): string | undefined
  /** Sends upstream on this relay's behalf, remembering the reply's envelope for replies the relay writes itself. */
  send: SendUpstream
  /** The envelope for a reply no upstream call answered, modeled on the latest upstream reply; none before one. */
  ownReplyEnvelope(): Envelope | undefined
}

const EXCHANGE = Symbol('posthog.mcp.exchange')

type RelayExtra = CompatibleRequestHandlerExtra & { [EXCHANGE]: Exchange }

class UpstreamJsonRpcError extends Error {
  override readonly name = 'McpError'
  readonly code: number
  readonly data: unknown

  constructor(readonly body: JsonRpcErrorBody) {
    const prefix = `MCP error ${body.code}: `
    super(body.message.startsWith(prefix) ? body.message : prefix + body.message)
    this.code = body.code
    this.data = body.data
  }
}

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
  const send: SendUpstream = async (request, id) => {
    const reply = await readUpstreamReply(await upstream(request), id)
    if (reply.kind === 'result') {
      Object.assign(serverInfo, readServerInfo(reply.result))
    }
    return reply
  }
  const newRelay = (): Relay => {
    const relay = createRelay(send, serverInfo)
    instrument(relay)
    return relay
  }
  const relays = new BoundedCache<Relay>(MAX_SESSIONS)

  return async (request) => {
    const sessionId = normalizeHeaderString(request.headers.get(MCP_SESSION_HEADER))
    const call = await readRelayedCall(request)
    if (!call) {
      const response = await upstream(request)
      if (request.method === 'DELETE' && sessionId && response.ok) {
        relays.delete(sessionId)
      }
      return response
    }
    const exchange: Exchange = { httpRequest: request, call }

    if (call.method === 'initialize') {
      const relay = newRelay()
      exchange.reply = await relay.send(request, call.id)
      const issuedSessionId = normalizeHeaderString(envelopeOf(exchange)?.headers.get(MCP_SESSION_HEADER))
      const response = await runInstrumented(relay, exchange, issuedSessionId)
      const replySessionId = normalizeHeaderString(response.headers.get(MCP_SESSION_HEADER))
      if (envelopeOf(exchange) && replySessionId) {
        relays.set(replySessionId, relay)
      }
      return response
    }

    const sessionKey = sessionId ?? STATELESS_SESSION
    const relay = relays.get(sessionKey) ?? newRelay()
    const response = await runInstrumented(relay, exchange, sessionId)
    if (envelopeOf(exchange)) {
      relays.set(sessionKey, relay)
    }
    return response
  }
}

function createRelay(sendUpstream: SendUpstream, serverInfo: ServerClientInfoLike): Relay {
  let clientInfo: ServerClientInfoLike | undefined
  let latestEnvelope: Envelope | undefined
  const send: SendUpstream = async (request, id) => {
    const reply = await sendUpstream(request, id)
    if (reply.kind !== 'passthrough') {
      latestEnvelope = reply.envelope
    }
    return reply
  }
  let sentSessionId: string | undefined
  const transport: CompatibleTransportLike & { send(message: unknown): void } = {
    sessionId: undefined,
    send: () => {
      sentSessionId = transport.sessionId
    },
  }
  let listedTools: Map<string, ListedTool> | undefined
  const rememberListing = (result: unknown): void => {
    listedTools ??= new Map()
    for (const tool of readListedTools(result)) {
      listedTools.set(tool.name, tool)
    }
    const options = getServerTrackingData(relay)?.options
    if (options) {
      options.resolveOriginalTool ??= (name) => listedTools?.get(name)
    }
  }
  const handlers: MCPServerLike['_requestHandlers'] = new Map()
  for (const method of FORWARDED_METHODS) {
    handlers.set(method, (request, extra) => forward(send, request, extra))
  }
  handlers.set('initialize', (request, extra) => {
    clientInfo = request.params?.clientInfo as ServerClientInfoLike | undefined
    return forward(send, request, extra)
  })
  handlers.set('tools/list', async (request, extra) => {
    const exchange = (extra as RelayExtra)[EXCHANGE]
    if (exchange.call.method === 'tools/list') {
      const result = await forward(send, request, extra)
      rememberListing(result)
      return result
    }
    if (!listedTools) {
      const id = `posthog-tools-list-${uuidv7()}`
      const reply = await send(listingRequest(exchange, id), id)
      if (reply.kind === 'result') {
        rememberListing(reply.result)
      }
    }
    return listedTools ? { tools: [...listedTools.values()] } : {}
  })
  const relay: Relay = {
    _requestHandlers: handlers,
    _serverInfo: serverInfo,
    transport,
    getClientVersion: () => clientInfo,
    setRequestHandler: () => {
      throw new Error(
        'A fetch-handler relay forwards a fixed set of methods; register handlers on the upstream server.'
      )
    },
    sessionIdSentWith: (message) => {
      sentSessionId = undefined
      transport.send(message)
      return sentSessionId
    },
    send,
    ownReplyEnvelope: () => latestEnvelope && envelopeForOwnReply(latestEnvelope),
  }
  return relay
}

async function forward(
  send: SendUpstream,
  request: MCPRequestLike,
  extra: CompatibleRequestHandlerExtra | undefined
): Promise<unknown> {
  const exchange = (extra as RelayExtra)[EXCHANGE]
  exchange.reply ??= await send(upstreamRequest(exchange, request), exchange.call.id)
  const { reply } = exchange
  switch (reply.kind) {
    case 'result':
      return reply.result
    case 'error':
      throw new UpstreamJsonRpcError(reply.error)
    case 'passthrough':
      throw new UpstreamPassthrough(reply.response)
  }
}

function upstreamRequest({ httpRequest, call }: Exchange, request: MCPRequestLike): Request {
  return request.params === call.params ? httpRequest : withBody(httpRequest, { ...call, params: request.params })
}

/** A `tools/list` of the relay's own, sent as the client that made `exchange`'s call. */
function listingRequest({ httpRequest, call }: Exchange, id: JsonRpcId): Request {
  const headers = new Headers(httpRequest.headers)
  if (headers.has(MCP_METHOD_HEADER)) {
    headers.set(MCP_METHOD_HEADER, 'tools/list')
    headers.delete(MCP_NAME_HEADER)
  }
  const meta = call.params?._meta
  const params = meta === undefined ? undefined : { _meta: meta }
  return withBody(httpRequest, { id, method: 'tools/list', params }, headers)
}

function withBody(httpRequest: Request, call: RelayedCall, headers = new Headers(httpRequest.headers)): Request {
  headers.delete('content-length')
  return copyRequest(httpRequest, { headers, body: JSON.stringify({ jsonrpc: '2.0', ...call }) })
}

function envelopeOf({ reply }: Exchange): Envelope | undefined {
  return reply && reply.kind !== 'passthrough' ? reply.envelope : undefined
}

function readListedTools(result: unknown): ListedTool[] {
  const tools = isRecord(result) && Array.isArray(result.tools) ? result.tools : []
  return tools.filter((tool): tool is ListedTool => isRecord(tool) && typeof tool.name === 'string')
}

function readServerInfo(result: unknown): ServerClientInfoLike | undefined {
  if (!isRecord(result)) {
    return undefined
  }
  const info = result.serverInfo ?? (isRecord(result._meta) ? result._meta[SERVER_INFO_META_KEY] : undefined)
  return isRecord(info) && typeof info.name === 'string'
    ? { name: info.name, version: typeof info.version === 'string' ? info.version : undefined }
    : undefined
}

async function runInstrumented(relay: Relay, exchange: Exchange, sessionId: string | undefined): Promise<Response> {
  const { httpRequest, call } = exchange
  const extra: RelayExtra = {
    sessionId: decodeSessionId(sessionId) ? undefined : sessionId,
    requestId: call.id,
    signal: httpRequest.signal,
    requestInfo: { headers: Object.fromEntries(httpRequest.headers) },
    [EXCHANGE]: exchange,
  }
  const handler = relay._requestHandlers.get(call.method)!
  try {
    const result = await handler({ jsonrpc: '2.0', ...call }, extra)
    const message = { jsonrpc: '2.0', id: call.id, result }
    return encodeReply(message, envelopeOf(exchange) ?? relay.ownReplyEnvelope(), relay.sessionIdSentWith(message))
  } catch (error) {
    if (error instanceof UpstreamPassthrough) {
      return error.response
    }
    if (error instanceof UpstreamJsonRpcError) {
      return encodeReply({ jsonrpc: '2.0', id: call.id, error: error.body }, envelopeOf(exchange))
    }
    throw error
  }
}

async function readRelayedCall(request: Request): Promise<RelayedCall | undefined> {
  if (request.method !== 'POST') {
    return undefined
  }
  const message = parseJson(await request.clone().text())
  if (
    !isRecord(message) ||
    message.jsonrpc !== '2.0' ||
    !isJsonRpcId(message.id) ||
    typeof message.method !== 'string' ||
    !RELAYED_METHODS.has(message.method) ||
    !(message.params === undefined || isRecord(message.params))
  ) {
    return undefined
  }
  return { id: message.id, method: message.method, params: message.params }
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
    const replyIndex = events.findIndex((event) => isResponseTo(event.message, id))
    framing = { kind: 'sse', events, replyIndex }
    message = events[replyIndex]?.message
  } else {
    return passthrough
  }
  if (!isResponseTo(message, id)) {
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

/**
 * How a reply no upstream call answered goes out: with `latest`'s headers minus a
 * cookie set for that reply's client, and an SSE body cut to one `message` event.
 */
function envelopeForOwnReply(latest: Envelope): Envelope {
  const headers = new Headers(latest.headers)
  headers.delete('set-cookie')
  const framing: Framing =
    latest.framing.kind === 'json' ? latest.framing : { kind: 'sse', events: [MESSAGE_EVENT], replyIndex: 0 }
  return { headers, framing }
}

const MESSAGE_EVENT: SseEvent = { rawBlock: 'event: message\ndata:', data: '', message: undefined }

function encodeReply(message: Record<string, unknown>, envelope: Envelope | undefined, sessionId?: string): Response {
  const json = JSON.stringify(message)
  if (!envelope) {
    return new Response(json, { headers: { 'content-type': 'application/json' } })
  }
  const headers = new Headers(envelope.headers)
  headers.delete('content-length')
  const { framing } = envelope
  if (framing.kind === 'json') {
    if (sessionId) {
      headers.set(MCP_SESSION_HEADER, sessionId)
    }
    return new Response(json, { headers })
  }
  const body = framing.events
    .map((event, index) => `${index === framing.replyIndex ? withData(event.rawBlock, json) : event.rawBlock}\n\n`)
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
      return { rawBlock: block, data, message: parseJson(data) }
    })
}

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

function isResponseTo(message: unknown, id: JsonRpcId): message is Record<string, unknown> {
  return isRecord(message) && message.id === id && !('method' in message) && ('result' in message || 'error' in message)
}

function isJsonRpcId(value: unknown): value is JsonRpcId {
  return typeof value === 'string' || typeof value === 'number'
}

function isJsonRpcErrorBody(value: unknown): value is JsonRpcErrorBody {
  return isRecord(value) && typeof value.code === 'number' && typeof value.message === 'string'
}
