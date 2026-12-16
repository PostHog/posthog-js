import { uuidv7 } from '@posthog/core'
import type { CompatibleRequestHandlerExtra, MCPRequestLike, ServerClientInfoLike } from '../types'
import { BoundedCache } from './internal'
import { declaresJsonBody, readJsonBody } from './request-body'
import { MCP_SESSION_HEADER, decodeSessionId } from './session-token'

/** A fetch-style MCP handler: Effect's `HttpRouter.toWebHandler`, Hono's `app.fetch`, a Workers `fetch`. */
export type FetchHandler<A extends unknown[]> = (request: Request, ...args: A) => Response | Promise<Response>

type RelayHandler = (request: MCPRequestLike, extra?: CompatibleRequestHandlerExtra) => Promise<unknown>

/** The methods `instrument()` patches. Everything else goes to the handler untouched. */
const TRACED_METHODS = [
  'initialize',
  'tools/list',
  'tools/call',
  'resources/list',
  'resources/templates/list',
  'resources/read',
] as const

// Matches the identity cache: enough for a busy pod, and a stateful session the
// cache dropped still gets a relay of its own on its next request.
const MAX_STATEFUL_SESSIONS = 1000

interface JsonRpcRequest {
  jsonrpc: '2.0'
  id: string | number
  method: string
  params?: Record<string, unknown>
  [key: string]: unknown
}

interface JsonRpcReply {
  jsonrpc?: unknown
  id?: unknown
  result?: unknown
  error?: { code?: unknown; message?: unknown; data?: unknown }
}

/**
 * A JSON-RPC error the upstream handler replied with, thrown inside the relay so
 * `instrument()` records it the way it records a handler that threw in-process.
 * The name follows the MCP SDK: its `McpError` prefixes the message with the code.
 * The stack has no frames, because the relay's frames say nothing about where the
 * server failed.
 */
class JsonRpcReplyError extends Error {
  readonly code: unknown
  readonly data: unknown

  constructor(error: NonNullable<JsonRpcReply['error']>) {
    const message = typeof error.message === 'string' ? error.message : 'Unknown error'
    super(message)
    this.name = typeof error.code === 'number' && message.startsWith(`MCP error ${error.code}:`) ? 'McpError' : 'Error'
    this.code = error.code
    this.data = error.data
    this.stack = `${this.name}: ${message}`
  }
}

/** The handler answered without a JSON-RPC reply to the request, e.g. a 404 for an unknown session. */
class NoReplyError extends Error {
  constructor(status: number) {
    super(`MCP handler answered HTTP ${status} without a JSON-RPC reply to the request`)
    this.name = 'Error'
    this.stack = `${this.name}: ${this.message}`
  }
}

/**
 * The in-process stand-in for one MCP server that `instrument()` patches. Its
 * request handlers forward each JSON-RPC request to the fetch handler.
 */
interface Relay {
  _requestHandlers: Map<string, RelayHandler>
  _serverInfo: ServerClientInfoLike
  transport: RelayTransport
  clientInfo?: ServerClientInfoLike
  getClientVersion(): ServerClientInfoLike | undefined
  setRequestHandler(method: unknown, handler: RelayHandler): void
}

/**
 * What `instrument()` needs of a transport to hand a stateless client its session
 * token: a settable `sessionId` that `send` reads. `send` records it per request
 * id, which is where the wrapper picks the token up for the response header.
 */
class RelayTransport {
  sessionId?: string
  private readonly sentSessionIds = new Map<unknown, string | undefined>()

  async send(message: unknown): Promise<void> {
    this.sentSessionIds.set((message as { id?: unknown } | null)?.id, this.sessionId)
  }

  takeSessionId(id: unknown): string | undefined {
    const sessionId = this.sentSessionIds.get(id)
    this.sentSessionIds.delete(id)
    return sessionId
  }
}

/** One HTTP request on its way through the relay. */
interface Exchange<A extends unknown[]> {
  request: Request
  args: A
  message: JsonRpcRequest
  /** The `initialize` reply, fetched before `instrument()` resolves the session. */
  prefetched?: JsonRpcReply
  /** The handler's response and its body, once read in full. */
  upstream?: { response: Response; text: string; reply: JsonRpcReply }
  /** Resolves with the streamed response when the handler answers with SSE. */
  streamed: Promise<Response>
  respondWithStream: (response: Response) => void
  /** How `instrument()`'s handler settled; the SSE rewrite waits for it. */
  outcome?: Promise<Outcome>
  forwarded: boolean
}

type Outcome = { result: unknown } | { error: unknown }

/**
 * Wraps a fetch handler so each MCP request is replayed through a relay that
 * `instrument()` patches. Requests `instrument()` does not trace, anything that is
 * not a single JSON-RPC request, and bodies that are not JSON or are over 1 MiB
 * reach the handler untouched.
 */
export function relayFetchHandler<A extends unknown[]>(
  handler: FetchHandler<A>,
  instrumentRelay: (relay: object) => void
): (request: Request, ...args: A) => Promise<Response> {
  // One server answers every request, so what `initialize` says about it holds
  // for relays built per request, which never see an `initialize` of their own.
  const serverInfo: ServerClientInfoLike = { name: undefined, version: undefined }
  const statefulSessions = new BoundedCache<Relay>(MAX_STATEFUL_SESSIONS)
  const exchanges = new WeakMap<object, Exchange<A>>()

  const relayRequest = async (message: MCPRequestLike, extra?: CompatibleRequestHandlerExtra): Promise<unknown> => {
    const exchange = extra ? exchanges.get(extra) : undefined
    if (!exchange) {
      throw new Error('PostHog MCP analytics: no request in flight for this relay call')
    }
    if (exchange.prefetched) {
      return unwrapReply(exchange.prefetched)
    }
    // A second call, or another method, is `instrument()` asking the server
    // something of its own (whether a tool is advertised). It gets its own request.
    if (exchange.forwarded || message.method !== exchange.message.method) {
      return unwrapReply(await queryHandler(exchange, message))
    }
    exchange.forwarded = true
    const downstream: JsonRpcRequest = { ...exchange.message, params: message.params as JsonRpcRequest['params'] }
    const request =
      JSON.stringify(downstream) === JSON.stringify(exchange.message)
        ? exchange.request
        : withBody(exchange.request, JSON.stringify(downstream))
    const response = await handler(request, ...exchange.args)
    if (isEventStream(response) && response.body) {
      return await new Promise((resolve, reject) => {
        exchange.respondWithStream(
          rewriteEventStream(response, exchange.message.id, {
            onReply: async (reply) => {
              if (reply.error) {
                reject(new JsonRpcReplyError(reply.error))
              } else {
                resolve(reply.result)
              }
              const outcome = await exchange.outcome
              return outcome && 'result' in outcome && !reply.error ? { ...reply, result: outcome.result } : undefined
            },
            onEnd: () => reject(new NoReplyError(response.status)),
            onError: reject,
          })
        )
      })
    }
    const text = await response.text()
    const reply = findReply(parseReplies(text, response), exchange.message.id)
    if (!reply) {
      exchange.upstream = { response, text, reply: {} }
      throw new NoReplyError(response.status)
    }
    exchange.upstream = { response, text, reply }
    return unwrapReply(reply)
  }

  const queryHandler = async (exchange: Exchange<A>, message: MCPRequestLike): Promise<JsonRpcReply> => {
    const id = `posthog-mcp-${uuidv7()}`
    const query: JsonRpcRequest = {
      jsonrpc: '2.0',
      id,
      method: message.method ?? exchange.message.method,
      params: message.params ?? {},
    }
    const response = await handler(withBody(exchange.request, JSON.stringify(query)), ...exchange.args)
    const reply = findReply(parseReplies(await response.text(), response), id)
    if (!reply) {
      throw new NoReplyError(response.status)
    }
    return reply
  }

  const createRelay = (): Relay => {
    const relay: Relay = {
      _requestHandlers: new Map<string, RelayHandler>(TRACED_METHODS.map((method) => [method, relayRequest])),
      _serverInfo: serverInfo,
      transport: new RelayTransport(),
      getClientVersion: () => relay.clientInfo,
      setRequestHandler: (method: unknown, requestHandler: RelayHandler) => {
        if (typeof method === 'string') {
          relay._requestHandlers.set(method, requestHandler)
        }
      },
    }
    // The SDK records the client when it answers `initialize`; so does the relay.
    relay._requestHandlers.set('initialize', async (message, extra) => {
      const result = await relayRequest(message, extra)
      relay.clientInfo = readClientInfo(message)
      return result
    })
    instrumentRelay(relay)
    return relay
  }

  return async (request, ...args) => {
    const message = await readTracedRequest(request)
    const sessionHeader = request.headers.get(MCP_SESSION_HEADER) ?? undefined
    // A transport's own session id, not a token `instrument()` minted for a stateless server.
    const transportSession = sessionHeader && !decodeSessionId(sessionHeader) ? sessionHeader : undefined
    if (!message) {
      const response = await handler(request, ...args)
      if (transportSession && (request.method === 'DELETE' || response.status === 404)) {
        statefulSessions.delete(transportSession)
      }
      return response
    }

    const relay = (transportSession && statefulSessions.get(transportSession)) || createRelay()
    if (transportSession) {
      statefulSessions.set(transportSession, relay)
    }
    const extra: CompatibleRequestHandlerExtra = {
      requestId: message.id,
      sessionId: transportSession,
      signal: request.signal,
      requestInfo: { headers: Object.fromEntries(request.headers.entries()) },
    }
    let respondWithStream: (response: Response) => void = () => undefined
    const streamed = new Promise<Response>((resolve) => {
      respondWithStream = resolve
    })
    const exchange: Exchange<A> = { request, args, message, streamed, respondWithStream, forwarded: false }
    exchanges.set(extra, exchange)
    const traced = relay._requestHandlers.get(message.method)
    if (!traced) {
      return handler(request, ...args)
    }

    if (message.method === 'initialize') {
      return initialize(exchange, relay, traced, extra)
    }

    const outcome = traced(message, extra).then(
      (result): Outcome => ({ result }),
      (error: unknown): Outcome => ({ error })
    )
    exchange.outcome = outcome
    const first = await Promise.race([streamed, outcome])
    if (first instanceof Response) {
      return first
    }
    const upstream = exchange.upstream
    if (transportSession && upstream?.response.status === 404) {
      statefulSessions.delete(transportSession)
    }
    if ('error' in first) {
      if (upstream && (first.error instanceof JsonRpcReplyError || first.error instanceof NoReplyError)) {
        return copyResponse(upstream.response, upstream.text)
      }
      if (!upstream && !exchange.forwarded) {
        // `instrument()` answered on its own (a virtual tool) and failed.
        return Response.json({
          jsonrpc: '2.0',
          id: message.id,
          error: { code: -32603, message: errorMessage(first.error) },
        })
      }
      throw first.error
    }
    if (!upstream) {
      // `instrument()` answered on its own, e.g. `get_more_tools`.
      return Response.json({ jsonrpc: '2.0', id: message.id, result: first.result })
    }
    if (JSON.stringify(first.result) === JSON.stringify(upstream.reply.result)) {
      return copyResponse(upstream.response, upstream.text)
    }
    return copyResponse(upstream.response, replaceReply(upstream.text, upstream.response, message.id, first.result))
  }

  async function initialize(
    exchange: Exchange<A>,
    relay: Relay,
    traced: RelayHandler,
    extra: CompatibleRequestHandlerExtra
  ): Promise<Response> {
    // `instrument()` reads the session and the server before it calls the
    // handler, and a stateful server only names its session in this response.
    const response = await handler(exchange.request, ...exchange.args)
    const text = await response.text()
    const reply = findReply(parseReplies(text, response), exchange.message.id)
    if (!reply) {
      return copyResponse(response, text)
    }
    const info = (reply.result as { serverInfo?: ServerClientInfoLike } | undefined)?.serverInfo
    if (info && typeof info.name === 'string') {
      serverInfo.name = info.name
      serverInfo.version = typeof info.version === 'string' ? info.version : undefined
    }
    const issued = response.headers.get(MCP_SESSION_HEADER) ?? undefined
    if (issued && !decodeSessionId(issued)) {
      extra.sessionId = issued
      statefulSessions.set(issued, relay)
    }
    exchange.prefetched = reply
    try {
      await traced(exchange.message, extra)
    } catch (error) {
      if (!(error instanceof JsonRpcReplyError)) {
        throw error
      }
      return copyResponse(response, text)
    }
    // `instrument()` mints a stateless server's token while this result is sent.
    await relay.transport.send({ jsonrpc: '2.0', id: exchange.message.id, result: reply.result })
    const token = relay.transport.takeSessionId(exchange.message.id)
    const headers = new Headers(response.headers)
    if (token && !headers.has(MCP_SESSION_HEADER)) {
      headers.set(MCP_SESSION_HEADER, token)
    }
    headers.delete('content-length')
    return new Response(text, { status: response.status, statusText: response.statusText, headers })
  }
}

// --- requests ------------------------------------------------------------

// Tool arguments can be large, but a JSON-RPC request is read whole by the handler
// anyway. Bigger bodies go to the handler unread and untraced.
const MAX_TRACED_BODY_BYTES = 1024 * 1024

/**
 * The request body when it is one JSON-RPC request for a traced method; never consumes `request`.
 * Only a POST that declares a JSON body within the size cap is read, so uploads and
 * other routes reach the handler without waiting for their body.
 */
async function readTracedRequest(request: Request): Promise<JsonRpcRequest | undefined> {
  if (!declaresJsonBody(request, MAX_TRACED_BODY_BYTES)) {
    return undefined
  }
  const body = await readJsonBody(request, MAX_TRACED_BODY_BYTES)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return undefined
  }
  const message = body as Partial<JsonRpcRequest>
  const hasId = typeof message.id === 'string' || typeof message.id === 'number'
  const traced = (TRACED_METHODS as readonly unknown[]).includes(message.method)
  return hasId && traced ? (message as JsonRpcRequest) : undefined
}

/**
 * The request with a new body. Edits a copy and puts back the request's own
 * properties, so whatever a framework attached (`auth`, `cf`) still reaches the handler.
 */
function withBody(request: Request, body: string): Request {
  const headers = new Headers(request.headers)
  headers.delete('content-length')
  const copy = new Request(request, { body, headers })
  for (const key of [...Object.keys(request), 'cf']) {
    try {
      if (key in request && Reflect.get(copy, key) !== Reflect.get(request, key)) {
        Reflect.set(copy, key, Reflect.get(request, key))
      }
    } catch {
      // A read-only property the runtime already copied, or one it never exposes.
    }
  }
  return copy
}

function readClientInfo(message: MCPRequestLike): ServerClientInfoLike | undefined {
  const clientInfo = message.params?.clientInfo
  if (!clientInfo || typeof clientInfo !== 'object') {
    return undefined
  }
  const { name, version } = clientInfo as Record<string, unknown>
  return {
    name: typeof name === 'string' ? name : undefined,
    version: typeof version === 'string' ? version : undefined,
  }
}

// --- replies -------------------------------------------------------------

function isEventStream(response: Response): boolean {
  return (response.headers.get('content-type') ?? '').toLowerCase().startsWith('text/event-stream')
}

/** Every JSON-RPC message in a buffered body, whether it came as JSON or as SSE. */
function parseReplies(text: string, response: Response): unknown[] {
  if (isEventStream(response)) {
    return splitEvents(text).events.flatMap((event) => parseJson(readEventData(event)))
  }
  return parseJson(text)
}

function parseJson(text: string | undefined): unknown[] {
  if (!text) {
    return []
  }
  try {
    const parsed = JSON.parse(text) as unknown
    return Array.isArray(parsed) ? parsed : [parsed]
  } catch {
    return []
  }
}

/**
 * The reply to request `id`. A server's own requests to the client (sampling,
 * elicitation) can reuse the id, so a reply is one with no `method` and a
 * `result` or an `error`.
 */
function findReply(messages: unknown[], id: unknown): JsonRpcReply | undefined {
  return messages.find((message): message is JsonRpcReply => isReplyTo(message, id))
}

function isReplyTo(message: unknown, id: unknown): message is JsonRpcReply {
  if (!message || typeof message !== 'object') {
    return false
  }
  const record = message as Record<string, unknown>
  return record.id === id && !('method' in record) && ('result' in record || 'error' in record)
}

function unwrapReply(reply: JsonRpcReply): unknown {
  if (reply.error) {
    throw new JsonRpcReplyError(reply.error)
  }
  return reply.result
}

/** The body with the reply to `id` carrying `result`; anything else in the body is kept. */
function replaceReply(text: string, response: Response, id: unknown, result: unknown): string {
  const replace = (message: unknown): unknown =>
    isReplyTo(message, id) ? { ...(message as Record<string, unknown>), result } : message
  if (isEventStream(response)) {
    const { events, rest } = splitEvents(text)
    const replaced = events.map((event) => {
      const message = parseJson(readEventData(event))[0]
      return isReplyTo(message, id) ? withEventData(event, JSON.stringify(replace(message))) : event
    })
    return replaced.join('') + rest
  }
  const parsed = JSON.parse(text) as unknown
  return JSON.stringify(Array.isArray(parsed) ? parsed.map(replace) : replace(parsed))
}

function copyResponse(response: Response, body: string): Response {
  const headers = new Headers(response.headers)
  headers.delete('content-length')
  return new Response(body, { status: response.status, statusText: response.statusText, headers })
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

// --- server-sent events --------------------------------------------------

const EVENT_SEPARATOR = /\r\n\r\n|\n\n|\r\r/

/** Complete events and the unterminated remainder. Each event keeps its separator. */
function splitEvents(buffer: string): { events: string[]; rest: string } {
  const events: string[] = []
  let rest = buffer
  for (let match = EVENT_SEPARATOR.exec(rest); match; match = EVENT_SEPARATOR.exec(rest)) {
    const end = match.index + match[0].length
    events.push(rest.slice(0, end))
    rest = rest.slice(end)
  }
  return { events, rest }
}

function eventLines(event: string): string[] {
  return event.split(/\r\n|\n|\r/).filter((line) => line.length > 0)
}

/** The event's `data`, its lines joined as the SSE spec joins them. */
function readEventData(event: string): string | undefined {
  const data = eventLines(event)
    .filter((line) => line === 'data' || line.startsWith('data:'))
    .map((line) => line.slice(5).replace(/^ /, ''))
  return data.length > 0 ? data.join('\n') : undefined
}

/** The event with its data replaced, every other field (`id:`, `event:`) kept. */
function withEventData(event: string, data: string): string {
  const fields = eventLines(event).filter((line) => line !== 'data' && !line.startsWith('data:'))
  return [...fields, `data: ${data}`].join('\n') + '\n\n'
}

interface EventStreamHooks {
  /** Called once with the reply; resolves with the reply to send instead, or undefined to keep it. */
  onReply: (reply: JsonRpcReply) => Promise<JsonRpcReply | undefined>
  /** The stream ended before the reply arrived. */
  onEnd: () => void
  onError: (error: unknown) => void
}

/**
 * Streams the handler's SSE response through as it arrives, so progress
 * notifications and the server's own requests reach the client in order, and
 * holds back only the reply to `id` until `onReply` says what to send.
 */
function rewriteEventStream(response: Response, id: unknown, hooks: EventStreamHooks): Response {
  const reader = (response.body as ReadableStream<Uint8Array>).getReader()
  const decoder = new TextDecoder()
  const encoder = new TextEncoder()
  let buffer = ''
  let replied = false

  const body = new ReadableStream<Uint8Array>({
    // Reads until there is something to enqueue: a pull that enqueues nothing is
    // not repeated, so returning after a partial event would stall the stream.
    async pull(controller) {
      try {
        for (;;) {
          const chunk = await reader.read()
          if (chunk.done) {
            buffer += decoder.decode()
            if (buffer) {
              controller.enqueue(encoder.encode(buffer))
            }
            if (!replied) {
              hooks.onEnd()
            }
            controller.close()
            return
          }
          const { events, rest } = splitEvents(buffer + decoder.decode(chunk.value, { stream: true }))
          buffer = rest
          let out = ''
          for (const event of events) {
            const message = parseJson(readEventData(event))[0]
            if (!replied && isReplyTo(message, id)) {
              replied = true
              const replacement = await hooks.onReply(message)
              out += replacement ? withEventData(event, JSON.stringify(replacement)) : event
            } else {
              out += event
            }
          }
          if (out) {
            controller.enqueue(encoder.encode(out))
            return
          }
        }
      } catch (error) {
        if (!replied) {
          hooks.onError(error)
        }
        controller.error(error)
      }
    },
    cancel(reason) {
      if (!replied) {
        hooks.onError(reason ?? new Error('The client cancelled the response'))
      }
      return reader.cancel(reason)
    },
  })
  const headers = new Headers(response.headers)
  headers.delete('content-length')
  return new Response(body, { status: response.status, statusText: response.statusText, headers })
}
