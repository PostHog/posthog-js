export type Handler = (original: (...args: unknown[]) => unknown, target: object, args: unknown[]) => unknown
export type InterceptorTable = Record<string, Handler> // key: dotted path, e.g. 'chat.completions.create'

interface Node {
  handler?: Handler
  children: Map<string, Node>
  proxies: WeakMap<object, object>
}

interface Instrumentation {
  key: unknown
  raw: object
}

const INSTRUMENTED = Symbol('posthog.instrumented')
// Exists for src/{openai,anthropic,gemini}/legacy.ts; remove with them.
const RAW_RESOURCE = Symbol('posthog.rawResource')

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

function instrumentation(value: unknown): Instrumentation | undefined {
  return typeof value === 'object' && value !== null ? Reflect.get(value, INSTRUMENTED) : undefined
}

export function isInstrumented(value: unknown): boolean {
  return instrumentation(value) !== undefined
}

// Exists for src/{openai,anthropic,gemini}/legacy.ts; remove it and its `raw` argument with them.
/**
 * Marks an object that instruments itself, so wrapping it again with the same key returns it unchanged. Another key
 * instruments `raw`, which defaults to the object itself.
 */
export function markInstrumented(target: object, key: unknown, raw: object = target): void {
  const marker: Instrumentation = { key, raw }
  Object.defineProperty(target, INSTRUMENTED, { value: marker, configurable: true })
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
      const raw: unknown =
        typeof resource === 'object' && resource !== null ? Reflect.get(resource, RAW_RESOURCE) : undefined
      Object.defineProperty(shim, RAW_RESOURCE, { value: raw ?? resource })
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

/**
 * Wrapping an instrumented client again with the same `key` returns it unchanged. Another key instruments the raw
 * client afresh, so the earlier handlers never run.
 */
export function instrument<T extends object, Result = T>(
  client: T,
  buildTable: (client: T) => InterceptorTable,
  key: unknown
): Result {
  const existing = instrumentation(client)
  const instrumented =
    existing !== undefined && existing.key === key ? client : createClientProxy(rawClient(client), buildTable, key)
  // The compiler cannot tie the Proxy to the caller's result type.
  return instrumented as unknown as Result
}

function rawClient<T extends object>(client: T): T {
  const target: object = client
  // The marker is untyped. Its raw object is the one `client` proxies, `client` itself, or the SDK client a deprecated
  // class instruments; the tables only read the members the wrapper's `*Like` type names, which all of them have.
  const marker: { raw: T } | undefined = Reflect.get(target, INSTRUMENTED)
  return marker?.raw ?? client
}

export function typedHandler<Params extends unknown[], Result, Args extends unknown[]>(
  handler: (original: (...params: Params) => Result, target: object, args: Args) => unknown
): Handler {
  // The handler table is untyped; this cast restores the signature the caller declared.
  return (original, target, args) => handler(original as (...params: Params) => Result, target, args as Args)
}

function createClientProxy<T extends object>(client: T, buildTable: (client: T) => InterceptorTable, key: unknown): T {
  const root = buildTree(buildTable(client))
  const marker: Instrumentation = { key, raw: client }

  const resourceProxy = (node: Node, value: object): object => {
    // A resource that is already one of our proxies, or a deprecated `Wrapped*` instance forwarding to one, is wrapped
    // by its raw object, so a second instrumentation never runs the first one's handlers.
    // The RAW_RESOURCE unwrap exists for src/{openai,anthropic,gemini}/legacy.ts; remove with them.
    const resource: object = Reflect.get(value, RAW_RESOURCE) ?? value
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
          return typeof clone === 'object' && clone !== null ? instrument(clone, buildTable, key) : clone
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
