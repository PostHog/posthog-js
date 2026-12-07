import type { PostHogBackendClient } from '@/client'
import { captureRequestException } from './request-exception'

type Handler = (this: unknown, request: Request, ...rest: unknown[]) => unknown
type ServeOptions = Record<string, unknown>
type Server = { reload?: (options: ServeOptions) => unknown }
type Serve = ((this: unknown, options: ServeOptions) => Server) & { [PATCHED]?: true }

const SOURCE = 'bun.serve'
const PATCHED = Symbol.for('posthog.bun_serve')
const clients = new Set<PostHogBackendClient>()

function capture(error: unknown, request: unknown): void {
  if (!(request instanceof Request)) {
    return
  }
  for (const client of clients) {
    void captureRequestException(client, error, request, { source: SOURCE, autocapture: true })
  }
}

function wrapHandler(handler: unknown): unknown {
  if (typeof handler !== 'function') {
    return handler
  }
  return function (this: unknown, request: Request, ...rest: unknown[]): unknown {
    let result: unknown
    try {
      result = (handler as Handler).call(this, request, ...rest)
    } catch (error) {
      capture(error, request)
      throw error
    }
    if (result instanceof Promise) {
      return result.catch((error: unknown) => {
        capture(error, request)
        throw error
      })
    }
    return result
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype
}

// A route is a handler, an object of handlers by HTTP method, or a static value such as a Response or an HTML import.
function wrapRoute(route: unknown): unknown {
  if (typeof route === 'function') {
    return wrapHandler(route)
  }
  if (isPlainObject(route)) {
    return Object.fromEntries(Object.entries(route).map(([method, handler]) => [method, wrapHandler(handler)]))
  }
  return route
}

function wrapOptions(options: ServeOptions): ServeOptions {
  if (!isPlainObject(options)) {
    return options
  }
  const wrapped = { ...options }
  if (typeof options.fetch === 'function') {
    wrapped.fetch = wrapHandler(options.fetch)
  }
  if (isPlainObject(options.routes)) {
    wrapped.routes = Object.fromEntries(Object.entries(options.routes).map(([path, route]) => [path, wrapRoute(route)]))
  }
  return wrapped
}

/**
 * Captures the errors that `Bun.serve` handlers throw. Bun answers them with the app's `error` handler or a 500, so
 * they never reach the process listeners that exception autocapture adds. Each error is thrown on, so Bun answers as
 * it did before, and a `captureException` call for it in the same turn, from the app's `error` handler, is skipped.
 * Returns a function that stops capturing for this client.
 */
export function instrumentBunServe(client: PostHogBackendClient): () => void {
  const bun = (globalThis as { Bun?: { serve?: Serve } }).Bun
  if (typeof bun?.serve !== 'function') {
    return () => undefined
  }
  clients.add(client)
  if (!bun.serve[PATCHED]) {
    const original = bun.serve
    const serve: Serve = function (this: unknown, options: ServeOptions): Server {
      const server = original.call(this, wrapOptions(options))
      const reload = server?.reload
      if (typeof reload === 'function') {
        try {
          server.reload = (next: ServeOptions) => reload.call(server, wrapOptions(next))
        } catch {
          // A server whose reload can't be replaced keeps capturing with the handlers it started with.
        }
      }
      return server
    }
    serve[PATCHED] = true
    bun.serve = serve
  }
  return () => {
    clients.delete(client)
  }
}
