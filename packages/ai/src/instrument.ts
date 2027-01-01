import type { PostHog } from 'posthog-node'

export type Handler = (original: (...args: unknown[]) => unknown, target: object, args: unknown[]) => unknown
export type InterceptorTable = Record<string, Handler> // key: dotted path, e.g. 'chat.completions.create'

interface Node {
  handler?: Handler
  children: Map<string, Node>
  proxies: WeakMap<object, object>
}

interface Instrumentation {
  key: unknown
  variant: string | undefined
  raw: object
}

// Registered symbols, because the CJS and ESM builds each load their own copy of this module and an app can load both:
// a client one build instrumented must be recognised by the other. Every `@posthog/ai` copy in the process reads them,
// other versions included, so changing the marker's `{ key, variant, raw }` shape or meaning means renaming the symbol.
const INSTRUMENTED = Symbol.for('@posthog/ai.instrumented')
// Exists for src/{openai,anthropic,gemini}/legacy.ts; remove with them.
const RAW_RESOURCE = Symbol.for('@posthog/ai.rawResource')

function buildTree(table: InterceptorTable): Node {
  const root: Node = { children: new Map(), proxies: new WeakMap() }
  for (const [path, handler] of Object.entries(table)) {
    let node = root
    for (const segment of path.split('.')) {
      let child = node.children.get(segment)
      if (!child) {
        child = { children: new Map(), proxies: new WeakMap() }
        node.children.set(segment, child)
      }
      node = child
    }
    node.handler = handler
  }
  return root
}

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null
}

function instrumentation(value: unknown): Instrumentation | undefined {
  const marker: unknown = isObject(value) ? Reflect.get(value, INSTRUMENTED) : undefined
  if (!isObject(marker) || !('key' in marker) || !('raw' in marker) || !isObject(marker.raw)) {
    return undefined
  }
  const variant = 'variant' in marker && typeof marker.variant === 'string' ? marker.variant : undefined
  return { key: marker.key, variant, raw: marker.raw }
}

// Exists for src/{openai,anthropic,gemini}/legacy.ts; remove with them.
function rawResource(value: object): object {
  const raw: unknown = Reflect.get(value, RAW_RESOURCE)
  return isObject(raw) ? raw : value
}

export function isInstrumented(value: unknown): boolean {
  return instrumentation(value) !== undefined
}

// Exists for src/{openai,anthropic,gemini}/legacy.ts; remove it and its `raw` and `variant` arguments with them.
/**
 * Marks an object that instruments itself, so wrapping it again with the same key and variant returns it unchanged.
 * Any other instruments `raw`, which defaults to the object itself.
 */
export function markInstrumented(target: object, key: unknown, raw: object = target, variant?: string): void {
  const marker: Instrumentation = { key, variant, raw }
  Object.defineProperty(target, INSTRUMENTED, { value: marker, configurable: true })
}

// Exists for src/{openai,anthropic}/legacy.ts; remove with them.
const isPostHogClient = (value: unknown): value is PostHog =>
  typeof value === 'object' && value !== null && 'capture' in value && typeof value.capture === 'function'

/** Reads the `posthog` client a caller passed through `withOptions`, which the SDK's option types do not declare. */
export function posthogFromOptions(options: object | undefined): PostHog | undefined {
  return options !== undefined && 'posthog' in options && isPostHogClient(options.posthog) ? options.posthog : undefined
}

// Exists for src/{openai,anthropic,gemini}/legacy.ts; remove with them.
/**
 * Keeps the instrumented resource each deprecated `Wrapped*` instance forwards to. A WeakMap rather than a `#private`
 * field, so their declarations stay structural and the instrumented resources a wrapped client exposes still fit them.
 */
export interface Forwarder<Shim extends object, Resource extends object> {
  register(shim: Shim, resource: Resource): void
  target(shim: Shim): Resource
}

export function createForwarder<Shim extends object, Resource extends object>(): Forwarder<Shim, Resource> {
  const targets = new WeakMap<Shim, Resource>()
  return {
    register(shim, resource) {
      targets.set(shim, resource)
      // Clients without the resource still build, as before. Instrumenting a client that holds the shim wraps the raw
      // resource, so the shim's handlers never run as well.
      Object.defineProperty(shim, RAW_RESOURCE, { value: isObject(resource) ? rawResource(resource) : resource })
    },
    target(shim) {
      const resource = targets.get(shim)
      if (resource === undefined) {
        throw new TypeError('No instrumented resource for this instance')
      }
      return resource
    },
  }
}

// `variant` exists for src/{openai,gemini}/legacy.ts; remove it with them.
/**
 * Wrapping an instrumented client again with the same `key` and `variant` returns it unchanged. Any other instruments
 * the raw client afresh, so the earlier handlers never run. `variant` tells apart instrumentations of one key that
 * capture differently.
 */
export function instrument<T extends object, Result = T>(
  client: T,
  buildTable: (client: T) => InterceptorTable,
  key: unknown,
  variant?: string
): Result {
  const existing = instrumentation(client)
  const instrumented =
    existing !== undefined && existing.key === key && existing.variant === variant
      ? client
      : createClientProxy(rawClient(client), buildTable, key, variant)
  // The compiler cannot tie the Proxy to the caller's result type.
  return instrumented as unknown as Result
}

function rawClient<T extends object>(client: T): T {
  const marker = instrumentation(client)
  if (marker === undefined) {
    return client
  }
  // The marker is untyped. Its raw object is the one `client` proxies, `client` itself, or the SDK client a deprecated
  // class instruments; the tables only read the members the wrapper's `*Like` type names, which all of them have.
  const untyped: object = marker
  const raw: T = Reflect.get(untyped, 'raw')
  return raw
}

export function typedHandler<Params extends unknown[], Result, Args extends unknown[]>(
  handler: (original: (...params: Params) => Result, target: object, args: Args) => unknown
): Handler {
  // The handler table is untyped; this cast restores the signature the caller declared.
  return (original, target, args) => handler(original as (...params: Params) => Result, target, args as Args)
}

function createClientProxy<T extends object>(
  client: T,
  buildTable: (client: T) => InterceptorTable,
  key: unknown,
  variant: string | undefined
): T {
  const root = buildTree(buildTable(client))
  const marker: Instrumentation = { key, variant, raw: client }

  const resourceProxy = (node: Node, value: object): object => {
    // A resource that is already one of our proxies, or a deprecated `Wrapped*` instance forwarding to one, is wrapped
    // by its raw object, so a second instrumentation never runs the first one's handlers.
    // The RAW_RESOURCE unwrap exists for src/{openai,anthropic,gemini}/legacy.ts; remove with them.
    const resource = rawResource(value)
    const memoised = node.proxies.get(resource)
    if (memoised) {
      return memoised
    }
    const proxy = new Proxy(resource, {
      get(target, prop, receiver) {
        if (prop === RAW_RESOURCE) {
          return target
        }
        if (prop === '_client') {
          const own = Reflect.get(target, prop, target)
          return own === client ? clientProxy : own
        }
        const child = typeof prop === 'string' ? node.children.get(prop) : undefined
        const value = Reflect.get(target, prop, target)
        if (child?.handler && typeof value === 'function') {
          const handler = child.handler
          // Handlers run the original on the raw resource, as the SDK method itself would.
          return (...args: unknown[]) => handler(Reflect.get(target, prop, target), target, args)
        }
        if (child && typeof value === 'object' && value !== null) {
          return resourceProxy(child, value)
        }
        // Bound to the proxy rather than the raw resource so that `this.create(...)` re-enters the handler.
        return typeof value === 'function' && prop !== 'constructor' ? value.bind(receiver) : value
      },
    })
    node.proxies.set(resource, proxy)
    return proxy
  }

  const clientProxy: T = new Proxy(client, {
    get(target, prop) {
      if (prop === INSTRUMENTED) {
        return marker
      }
      const value = Reflect.get(target, prop, target)
      if (prop === 'withOptions' && typeof value === 'function') {
        // SDK clones are new raw clients with their own options, so their table is built from the clone itself.
        return (...args: unknown[]): unknown => {
          const clone: T = value.apply(target, args)
          return typeof clone === 'object' && clone !== null ? instrument(clone, buildTable, key, variant) : clone
        }
      }
      if (typeof prop === 'string' && typeof value === 'object' && value !== null) {
        const child = root.children.get(prop)
        if (child) {
          return resourceProxy(child, value)
        }
      }
      // Bound to the raw client because SDK clients keep private fields that a Proxy receiver cannot reach.
      return typeof value === 'function' && prop !== 'constructor' ? value.bind(target) : value
    },
  })

  return clientProxy
}
