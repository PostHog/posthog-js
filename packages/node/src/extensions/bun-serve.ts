import type { PostHogBackendClient, RuntimeExceptionCapture } from '@/client'
import { appCapturedProjects, nextTurn, snapshotAsyncContext, type ContextRunner } from './error-tracking/autocapture'
import { captureRequestException } from './request-exception'

type Handler = (this: unknown, request: Request, ...rest: unknown[]) => unknown
type ServeOptions = Record<PropertyKey, unknown>
type Server = { reload?: (options: unknown) => unknown }
type Serve = ((this: unknown, options: unknown) => Server) & { [PATCHED]?: true }

type ServeCapture = {
  // Clients with the same project token and host send to the same project.
  key: string
  getContext: () => unknown
  capture: (error: unknown, request: Request, cookie: string | undefined) => void
  flush: () => Promise<void>
}

type PendingCapture = {
  error: unknown
  request: Request
  // The Cookie header the request arrived with.
  cookie: string | undefined
  runInContext: ContextRunner
  // The projects the app captured this error for. An async error handler can capture it after the end of the turn, when
  // exception autocapture no longer remembers the app's capture, so the entry keeps its own record.
  capturedByApp: Set<string>
  turnPassed?: boolean
}

type Registry = {
  captures: Set<ServeCapture>
  pending: Set<PendingCapture>
  // The captures that wait for the app's async error handler, with the time the wait started. The end of the turn does
  // not capture them.
  held: Map<PendingCapture, number>
  warnedAboutProjects: boolean
}

const SOURCE = 'bun.serve'
const PATCHED = Symbol.for('posthog-node.bun-serve.patched')
// Shared through globalThis, like exception autocapture's state: a bundler can load posthog-node more than once, and
// the copy that patched Bun.serve must capture for the clients of every copy. Bump the version in this key whenever the
// shape of what it holds changes.
const REGISTRY_KEY = Symbol.for('posthog-node.bun-serve.v1')
type GlobalWithRegistry = typeof globalThis & { [REGISTRY_KEY]?: Registry }
const NO_CAPTURE: RuntimeExceptionCapture = { stop: () => undefined, capturePending: () => [] }
// An async error handler that has not settled after this long counts as stalled, and its error is captured, so the
// handler can't keep the request, its Cookie header and its context in memory. A flush checks, and so does a new hold
// once MAX_HELD captures wait.
export const HOLD_LIMIT_MS = 60_000
// No more captures than this wait for error handlers. Another error is captured at the end of its turn, as it is for a
// handler that returns at once.
export const MAX_HELD = 1000

function getRegistry(): Registry {
  const global = globalThis as GlobalWithRegistry
  global[REGISTRY_KEY] ??= { captures: new Set(), pending: new Set(), held: new Map(), warnedAboutProjects: false }
  return global[REGISTRY_KEY]
}

// Clients with the same project token and host send to the same project.
function projectKey(client: PostHogBackendClient): string {
  return `${client.apiKey}@${client.host}`
}

// No request names its project, so when clients of more than one project capture exceptions, none of them captures a
// request's error: it could reach a project that doesn't own the server. Among the clients of one project, the one whose
// request context is active wins, as in process exception autocapture.
function captureTarget(registry: Registry): ServeCapture | undefined {
  let target: ServeCapture | undefined
  for (const capture of registry.captures) {
    if (target && capture.key !== target.key) {
      if (!registry.warnedAboutProjects) {
        registry.warnedAboutProjects = true
        // console.warn, not the client's logger: the logger only prints in debug mode, and errors go uncaptured.
        console.warn(
          '[PostHog] Errors in Bun.serve handlers are not captured automatically, because clients for more than one project have exception autocapture on. Capture them with captureException in the error handler of each server.'
        )
      }
      return undefined
    }
    if (!target || (target.getContext() === undefined && capture.getContext() !== undefined)) {
      target = capture
    }
  }
  return target
}

// Returns the client that captured it.
function capturePendingError(registry: Registry, pending: PendingCapture): ServeCapture | undefined {
  registry.held.delete(pending)
  if (!registry.pending.delete(pending)) {
    return undefined
  }
  return pending.runInContext(() => {
    const target = captureTarget(registry)
    if (target === undefined || pending.capturedByApp.has(target.key)) {
      return undefined
    }
    target.capture(pending.error, pending.request, pending.cookie)
    return target
  })
}

function isStalled(registry: Registry, pending: PendingCapture, now: number): boolean {
  const since = registry.held.get(pending)
  return since !== undefined && now - since >= HOLD_LIMIT_MS
}

// Bun calls the app's error handler before the next turn, so a captureException call there wins, with the identity,
// properties and redaction the app gives it, and this capture is skipped. An async error handler is waited for: the
// capture is held until it settles, so a captureException call after an await still wins. A capture the app made
// earlier in this turn, before it threw the error on, wins too.
function report(registry: Registry, error: unknown, request: unknown, cookie: string | undefined): void {
  if (!(request instanceof Request)) {
    return
  }
  const pending: PendingCapture = {
    error,
    request,
    cookie,
    runInContext: snapshotAsyncContext(),
    capturedByApp: new Set(appCapturedProjects(error)),
  }
  registry.pending.add(pending)
  nextTurn(() => {
    pending.turnPassed = true
    if (!registry.held.has(pending)) {
      capturePendingError(registry, pending)
    }
  })
}

// Holds the captures of this error while the app's error handler runs. When MAX_HELD captures wait already, the stalled
// ones are captured first, and an error that still finds no room is not held.
function hold(registry: Registry, error: unknown): PendingCapture[] {
  const now = Date.now()
  if (registry.held.size >= MAX_HELD) {
    for (const pending of [...registry.held.keys()]) {
      if (isStalled(registry, pending, now)) {
        capturePendingError(registry, pending)
      }
    }
    if (registry.held.size >= MAX_HELD) {
      return []
    }
  }
  const held = [...registry.pending].filter((pending) => pending.error === error && !registry.held.has(pending))
  for (const pending of held) {
    registry.held.set(pending, now)
  }
  return held
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  )
}

function wrapErrorHandler(registry: Registry, handler: unknown): unknown {
  if (typeof handler !== 'function') {
    return handler
  }
  return function (this: unknown, error: unknown, ...rest: unknown[]): unknown {
    const held = hold(registry, error)
    const release = (always: boolean): void => {
      for (const pending of held) {
        registry.held.delete(pending)
        if (always || pending.turnPassed) {
          capturePendingError(registry, pending)
        }
      }
    }
    let result: unknown
    try {
      result = (handler as (this: unknown, ...args: unknown[]) => unknown).call(this, error, ...rest)
    } catch (thrown) {
      release(false)
      throw thrown
    }
    if (!isThenable(result)) {
      release(false)
      return result
    }
    return result.then(
      (value) => {
        release(true)
        return value
      },
      (reason: unknown) => {
        release(true)
        throw reason
      }
    )
  }
}

// Read before the handler runs: a handler can change the request's headers, such as removing the visitor's cookies
// before it forwards the request, and that must not turn their opt-out into consent.
function receivedCookie(request: unknown): string | undefined {
  try {
    return request instanceof Request ? (request.headers.get('cookie') ?? '') : undefined
  } catch {
    // Reading it must not keep the handler from running.
    return undefined
  }
}

function wrapHandler(registry: Registry, handler: unknown): unknown {
  if (typeof handler !== 'function') {
    return handler
  }
  return function (this: unknown, request: Request, ...rest: unknown[]): unknown {
    const cookie = receivedCookie(request)
    let result: unknown
    try {
      result = (handler as Handler).call(this, request, ...rest)
    } catch (error) {
      report(registry, error, request, cookie)
      throw error
    }
    if (result instanceof Promise) {
      return result.catch((error: unknown) => {
        report(registry, error, request, cookie)
        throw error
      })
    }
    return result
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype
}

// Bun reads a method handler that is not enumerable, and an `Object.entries` copy would drop it, so the copy keeps every
// own property with its descriptor and wraps only the values. A proxy would not do here: Bun reads a method map behind
// a proxy without its `get` trap, and so calls the handlers unwrapped.
function copyWrapping(source: object, wrap: (value: unknown) => unknown): object {
  const copy = Object.create(Object.getPrototypeOf(source))
  for (const key of Reflect.ownKeys(source)) {
    const descriptor = Object.getOwnPropertyDescriptor(source, key)
    if (descriptor === undefined) {
      continue
    }
    if ('value' in descriptor) {
      descriptor.value = wrap(descriptor.value)
    }
    // An accessor runs against the original object, as Bun would have run it: its `this` can be the key to a WeakMap
    // or a private field.
    const { get, set } = descriptor
    if (get !== undefined) {
      descriptor.get = () => wrap(Reflect.apply(get, source, []))
    }
    if (set !== undefined) {
      descriptor.set = (value: unknown) => Reflect.apply(set, source, [value])
    }
    Object.defineProperty(copy, key, descriptor)
  }
  return copy
}

// A route is a handler, an object of handlers by HTTP method, or a static value such as a Response or an HTML import.
function wrapRoute(registry: Registry, route: unknown): unknown {
  if (typeof route === 'function') {
    return wrapHandler(registry, route)
  }
  if (isPlainObject(route)) {
    return copyWrapping(route, (handler) => wrapHandler(registry, handler))
  }
  return route
}

function wrapOptions(registry: Registry, options: unknown): unknown {
  if (typeof options !== 'object' || options === null) {
    return options
  }
  const source = options as ServeOptions
  const fetch = typeof source.fetch === 'function' ? wrapHandler(registry, source.fetch) : undefined
  const errorHandler = typeof source.error === 'function' ? wrapErrorHandler(registry, source.error) : undefined
  const routes = isPlainObject(source.routes)
    ? copyWrapping(source.routes, (route) => wrapRoute(registry, route))
    : undefined
  if (fetch === undefined && routes === undefined && errorHandler === undefined) {
    return options
  }
  // A proxy instead of a copy: a spread would drop the options Bun reads that are not own enumerable properties, such
  // as a non-enumerable `hostname` or a getter on a class. Every other option is read from the original object, so a
  // getter's `this` stays the object it belongs to.
  return new Proxy(source, {
    get(target, key) {
      if (key === 'fetch' && fetch !== undefined) {
        return fetch
      }
      if (key === 'error' && errorHandler !== undefined) {
        return errorHandler
      }
      if (key === 'routes' && routes !== undefined) {
        return routes
      }
      return Reflect.get(target, key)
    },
  })
}

function patchServe(bun: { serve: Serve }, registry: Registry): void {
  const original = bun.serve
  const serve: Serve = function (this: unknown, options: unknown): Server {
    const server = original.call(this, wrapOptions(registry, options))
    const reload = server?.reload
    if (typeof reload === 'function') {
      try {
        // Bun reloads the server the method is called on, so the wrapper passes its own `this` on.
        server.reload = function (this: unknown, next: unknown): unknown {
          return reload.call(this, wrapOptions(registry, next))
        }
      } catch {
        // A server whose reload can't be replaced keeps capturing with the handlers it started with.
      }
    }
    return server
  }
  serve[PATCHED] = true
  bun.serve = serve
}

/**
 * Captures the errors that `Bun.serve` handlers throw. Bun answers them with the app's `error` handler or a 500, so they
 * never reach the process listeners that exception autocapture adds. Each error is thrown on, so Bun answers as it did
 * before, and it is captured at the end of the turn, or once the app's async error handler settles, unless the app
 * captured it itself.
 */
export function instrumentBunServe(client: PostHogBackendClient): RuntimeExceptionCapture {
  const bun = (globalThis as { Bun?: { serve?: Serve } }).Bun
  if (typeof bun?.serve !== 'function') {
    return NO_CAPTURE
  }
  const registry = getRegistry()
  const own: ServeCapture = {
    key: projectKey(client),
    getContext: () => client.getContext(),
    capture: (error, request, cookie) => {
      void captureRequestException(client, error, request, {
        source: SOURCE,
        autocapture: true,
        receivedCookie: cookie,
      })
    },
    flush: () => client.flush(),
  }
  registry.captures.add(own)
  if (!bun.serve[PATCHED]) {
    patchServe(bun as { serve: Serve }, registry)
  }
  return {
    stop: () => {
      registry.captures.delete(own)
    },
    // A flush leaves a held capture to its error handler, so the app's captureException after an await still wins.
    capturePending: (force = false) => {
      const now = Date.now()
      const owners = new Set<ServeCapture>()
      for (const pending of [...registry.pending]) {
        if (!force && registry.held.has(pending) && !isStalled(registry, pending, now)) {
          continue
        }
        const owner = capturePendingError(registry, pending)
        if (owner && owner !== own) {
          owners.add(owner)
        }
      }
      return [...owners].map((owner) => owner.flush)
    },
  }
}

/**
 * Records that the app captured this error for the client's project, so a capture of it that waits here skips that
 * project, however long the app's async error handler takes to settle.
 */
export function noteAppCapture(client: PostHogBackendClient, error: unknown): void {
  const registry = (globalThis as GlobalWithRegistry)[REGISTRY_KEY]
  if (registry === undefined) {
    return
  }
  const key = projectKey(client)
  for (const pending of registry.pending) {
    if (pending.error === error) {
      pending.capturedByApp.add(key)
    }
  }
}
