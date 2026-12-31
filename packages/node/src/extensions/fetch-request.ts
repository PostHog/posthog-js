import type { PostHogBackendClient } from '../client'
import type { ContextData } from './context/types'
import { getContextLifetimeSignal } from './context/lifetime'
import { notifyContextListeners } from './context/listeners'
import { addProperty, getPostHogCookieReadOptions, readPostHogTracingHeaders } from './tracing-headers'
import { normalizeRequestPath } from './url-utils'

/** Duration histogram, in seconds, using the OpenTelemetry HTTP semantic convention name. */
export const HTTP_SERVER_REQUEST_DURATION_METRIC = 'http.server.request.duration'
/** Counter of requests served. */
export const HTTP_SERVER_REQUEST_COUNT_METRIC = 'http.server.request.count'

// Seconds, the boundaries the OpenTelemetry HTTP semantic conventions recommend for this histogram.
const DURATION_BOUNDS_SECONDS = [0.005, 0.01, 0.025, 0.05, 0.075, 0.1, 0.25, 0.5, 0.75, 1, 2.5, 5, 7.5, 10]

// Any other method token becomes `_OTHER`, as the OpenTelemetry HTTP conventions say, so clients sending
// made-up methods cannot mint span names or metric series.
const KNOWN_HTTP_METHODS = new Set([
  'CONNECT',
  'DELETE',
  'GET',
  'HEAD',
  'OPTIONS',
  'PATCH',
  'POST',
  'PUT',
  'QUERY',
  'TRACE',
])

export interface InstrumentRequestOptions {
  /**
   * The matched route pattern (`/users/:id`), once the handler has run. Used to name the span
   * and as the `http.route` metric attribute. Without it the span is named after the method only,
   * so raw paths never become high-cardinality span names or metric series.
   */
  getRoute?: (request: Request, response: Response | undefined) => string | undefined
  /** Skip instrumentation (health checks, for example). The handler still runs, with no span or metrics. */
  ignore?: (request: Request) => boolean
}

type PostHogForRequests = Pick<
  PostHogBackendClient,
  'withContext' | 'withSpan' | 'getContext' | 'metrics' | 'apiKey' | 'options' | '_flushMetricsWithinInvocation'
>

function headersToRecord(headers: Headers): Record<string, string> {
  const record: Record<string, string> = {}
  headers.forEach((value, key) => {
    record[key.toLowerCase()] = value
  })
  return record
}

function safePathname(request: Request): string | undefined {
  try {
    return new URL(request.url).pathname
  } catch {
    return undefined
  }
}

/**
 * Instruments one request on the fetch API (`Request` in, `Response` out): Hono, Bun, Deno, Next route
 * handlers, Cloudflare Workers, and anything else that works that way.
 *
 * - reads `x-posthog-session-id` / `x-posthog-distinct-id` (or the posthog-js cookie when `readPostHogCookie` is on)
 *   and runs the handler inside `withContext`, so events and spans carry the person and the replay
 * - opens a `server` span continuing an inbound `traceparent`, named `METHOD route` once the route is known
 * - marks 5xx responses and thrown errors as span errors (the error is rethrown)
 * - records `http.server.request.duration` (seconds histogram) and `http.server.request.count`,
 *   by method, route and status code, and hands their flush to the `waitUntil` client option when set
 *
 * The request context (session and distinct ID on events and spans) needs `withContext`, which the edge
 * entrypoint (Cloudflare Workers, Vercel Edge) does not support: there the span and metrics are still recorded,
 * but captures inside the handler do not pick up the request's IDs. Pass them explicitly on that runtime.
 *
 * @experimental Subject to change in a minor release.
 *
 * @example
 * ```ts
 * export default {
 *   fetch: (request: Request) => instrumentRequest(posthog, request, () => app.fetch(request)),
 * }
 * ```
 */
export function instrumentRequest(
  posthog: PostHogForRequests,
  request: Request,
  handler: () => Response | Promise<Response>,
  options: InstrumentRequestOptions = {}
): Promise<Response> {
  return instrument(posthog, request, handler, options)
}

async function instrument(
  posthog: PostHogForRequests,
  request: Request,
  handler: () => Response | Promise<Response>,
  options: InstrumentRequestOptions,
  // An error the framework caught and turned into a response, so it never reaches us as a rejection.
  getHandledError?: () => unknown
): Promise<Response> {
  if (options.ignore?.(request)) {
    return handler()
  }

  const headers = readPostHogTracingHeaders(
    posthog.options,
    headersToRecord(request.headers),
    getPostHogCookieReadOptions(posthog)
  )
  const existing = posthog.getContext()
  const disableCaptureUrlHashes = posthog.options.disableCaptureUrlHashes === true
  const pathname = safePathname(request)
  const properties: Record<string, any> = {}
  addProperty(properties, '$request_method', request.method)
  addProperty(
    properties,
    '$request_path',
    pathname ? normalizeRequestPath(pathname, disableCaptureUrlHashes) : undefined
  )
  addProperty(properties, '$user_agent', request.headers.get('user-agent') ?? undefined)

  const sessionId = existing?.sessionId ?? headers.sessionId
  const distinctId = existing?.distinctId ?? headers.distinctId
  const contextData: Partial<ContextData> = {
    ...(sessionId !== undefined ? { sessionId } : {}),
    ...(distinctId !== undefined ? { distinctId } : {}),
    properties,
  }

  const requestedMethod = request.method.toUpperCase()
  const method = KNOWN_HTTP_METHODS.has(requestedMethod) ? requestedMethod : '_OTHER'
  const spanMethod = method === '_OTHER' ? 'HTTP' : method
  const startedAt = performance.now()
  // Ends the request context once the response settles, so detached work started by the handler
  // does not keep attributing later events and spans to this request.
  const lifetime = new AbortController()
  // Streaming bodies keep the context and the metrics open until they settle, so work the
  // framework does while streaming stays attributed to this request.
  let streaming = false

  try {
    return await posthog.withContext(
      contextData,
      () => {
        notifyContextListeners(posthog as unknown as PostHogBackendClient, true)
        return posthog.withSpan(
          spanMethod,
          {
            kind: 'server',
            parent: request.headers.get('traceparent') ?? undefined,
            tracestate: request.headers.get('tracestate') ?? undefined,
            attributes: {
              'http.request.method': method,
              ...(method === '_OTHER' ? { 'http.request.method_original': request.method } : {}),
              ...(pathname ? { 'url.path': pathname } : {}),
            },
          },
          async (span) => {
            let response: Response | undefined
            let thrown: unknown
            let failed = false
            try {
              response = await handler()
            } catch (error) {
              failed = true
              thrown = error
            }

            let route: string | undefined
            try {
              route = options.getRoute?.(request, response)
            } catch {
              // A broken route resolver must not break the request.
            }
            const statusCode = failed ? 500 : (response?.status ?? 500)
            if (route) {
              span.updateName(`${spanMethod} ${route}`)
              span.setAttribute('http.route', route)
            }
            span.setAttribute('http.response.status_code', statusCode)
            // A thrown error is recorded by `withSpan` when it is rethrown below.
            if (!failed && statusCode >= 500) {
              let handledError: unknown
              try {
                handledError = getHandledError?.()
              } catch {
                // Reading the framework's error must not break the request.
              }
              if (handledError !== undefined && handledError !== null) {
                span.recordException(handledError)
              } else {
                span.setStatus('error')
              }
            }

            const attributes: Record<string, string | number> = {
              'http.request.method': method,
              'http.response.status_code': statusCode,
              ...(route ? { 'http.route': route } : {}),
            }
            posthog.metrics.histogram(HTTP_SERVER_REQUEST_DURATION_METRIC, (performance.now() - startedAt) / 1000, {
              unit: 's',
              attributes,
              bounds: DURATION_BOUNDS_SECONDS,
            })
            posthog.metrics.count(HTTP_SERVER_REQUEST_COUNT_METRIC, 1, {
              attributes,
            })
            // Serverless hosts can end the invocation before the metrics flush timer fires.
            posthog._flushMetricsWithinInvocation()

            if (failed) {
              throw thrown
            }
            // The duration covers the time to the response, not the body. The context stays open
            // until the body ends, so work done while streaming stays attributed to this request.
            // A HEAD response sends no content (frameworks such as Hono drop the GET route's body
            // without reading it), so it is complete once returned.
            if (response?.body && method !== 'HEAD') {
              streaming = true
              // Identity copied from an enclosing context ends with it, as in NestJS, because body reads run outside it.
              const copiesIdentity =
                existing !== undefined && (existing.sessionId !== undefined || existing.distinctId !== undefined)
              const enclosingSignal = copiesIdentity ? getContextLifetimeSignal(existing) : undefined
              const signal = enclosingSignal ? AbortSignal.any([lifetime.signal, enclosingSignal]) : lifetime.signal
              return holdUntilBodySettles(
                response,
                // The server reads the body outside this scope, so each read re-enters the request
                // context: the handler's stream producer runs with the request's IDs.
                (fn) => posthog.withContext(contextData, fn, { signal }),
                () => lifetime.abort()
              )
            }
            return response as Response
          }
        )
      },
      { signal: lifetime.signal }
    )
  } finally {
    if (!streaming) {
      lifetime.abort()
    }
  }
}

/**
 * Returns a copy of `response` whose body is passed through unchanged, and calls `settle` once the
 * body ends, errors or is cancelled by the consumer. Reads and cancellation run through `inContext`.
 */
function holdUntilBodySettles(response: Response, inContext: <T>(fn: () => T) => T, settle: () => void): Response {
  const reader = (response.body as ReadableStream<Uint8Array>).getReader()
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await inContext(() => reader.read())
        if (done) {
          controller.close()
          settle()
        } else {
          controller.enqueue(value)
        }
      } catch (error) {
        settle()
        controller.error(error)
      }
    },
    async cancel(reason) {
      try {
        await inContext(() => reader.cancel(reason))
      } finally {
        settle()
      }
    },
  })
  // The original response as the initializer keeps runtime-specific state, such as Workers'
  // `encodeBody: 'manual'` for precompressed bodies, that a status/headers copy drops.
  return new Response(body, response)
}

/** The slice of a Hono `Context` the middleware uses, so `hono` is not a dependency. */
export interface HonoContextLike {
  req: { raw: Request; routePath?: string }
  res: Response
  /** Set by Hono when a handler threw and its error handler produced the response. */
  error?: unknown
}

export interface HonoMiddlewareOptions<TContext extends HonoContextLike = HonoContextLike> extends Omit<
  InstrumentRequestOptions,
  'getRoute'
> {
  /**
   * Resolves the matched route pattern after `next()` runs. Defaults to `c.req.routePath` (Hono 4).
   * On Hono 5 (which removed `c.req.routePath`), pass `getRoute: (c) => routePath(c, -1)` from `hono/route`.
   */
  getRoute?: (c: TContext) => string | undefined
}

/**
 * Hono middleware that instruments every request. See {@link instrumentRequest}. The span is named after
 * the matched route (`GET /api/users/:id`), and a thrown error is recorded as a 500.
 *
 * @experimental Subject to change in a minor release.
 *
 * @example
 * ```ts
 * app.use('*', posthogHonoMiddleware(posthog))
 * ```
 *
 * @example Hono 5
 * ```ts
 * import { routePath } from 'hono/route'
 * app.use('*', posthogHonoMiddleware(posthog, { getRoute: (c) => routePath(c, -1) }))
 * ```
 */
export function posthogHonoMiddleware<TContext extends HonoContextLike = HonoContextLike>(
  posthog: PostHogForRequests,
  options: HonoMiddlewareOptions<TContext> = {}
): (c: TContext, next: () => Promise<void>) => Promise<void> {
  const { getRoute: resolveRoute, ...requestOptions } = options

  return async (c, next) => {
    // Hono's `next()` resolves with the response on `c.res` (error handlers set it too), so wrap that.
    // A streamed body is wrapped, so the wrapper has to replace `c.res` for Hono to send the live stream.
    c.res = await instrument(
      posthog,
      c.req.raw,
      async () => {
        await next()
        return c.res
      },
      {
        ...requestOptions,
        // Default to Hono 4's c.req.routePath; on Hono 5 callers supply getRoute via hono/route.
        // The catch-all `/*` means nothing matched.
        getRoute: () => {
          const route = resolveRoute ? resolveRoute(c) : c.req.routePath
          return route && route !== '/*' ? route : undefined
        },
      },
      () => c.error
    )
  }
}
