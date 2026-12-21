export type Handler = (original: (...args: unknown[]) => unknown, target: object, args: unknown[]) => unknown
export type InterceptorTable = Record<string, Handler> // key: dotted path, e.g. 'chat.completions.create'

interface Node {
  handler?: Handler
  children: Map<string, Node>
}

const INSTRUMENTED = Symbol('posthog.instrumented')

function buildTree(table: InterceptorTable): Node {
  const root: Node = { children: new Map() }
  for (const [path, handler] of Object.entries(table)) {
    let node = root
    for (const segment of path.split('.')) {
      let child = node.children.get(segment)
      if (!child) {
        child = { children: new Map() }
        node.children.set(segment, child)
      }
      node = child
    }
    node.handler = handler
  }
  return root
}

export function isInstrumented(value: unknown): boolean {
  return typeof value === 'object' && value !== null && Reflect.get(value, INSTRUMENTED) === true
}

export function instrument<T extends object, Result = T>(
  client: T,
  buildTable: (client: T) => InterceptorTable
): Result {
  const instrumented = isInstrumented(client) ? client : createClientProxy(client, buildTable)
  // The compiler cannot tie the Proxy to the caller's result type.
  return instrumented as unknown as Result
}

export function typedHandler<Params extends unknown[], Result, Args extends unknown[]>(
  handler: (original: (...params: Params) => Result, target: object, args: Args) => unknown
): Handler {
  // The handler table is untyped; this cast restores the signature the caller declared.
  return (original, target, args) => handler(original as (...params: Params) => Result, target, args as Args)
}

function createClientProxy<T extends object>(client: T, buildTable: (client: T) => InterceptorTable): T {
  const root = buildTree(buildTable(client))
  const resourceProxies = new Map<string, object>()

  const resourceProxy = (node: Node, resource: object, path: string): object => {
    const memoised = resourceProxies.get(path)
    if (memoised) {
      return memoised
    }
    const proxy = new Proxy(resource, {
      get(target, prop, receiver) {
        if (prop === '_client') {
          const own = Reflect.get(target, prop, target)
          return own === client ? clientProxy : own
        }
        const child = typeof prop === 'string' ? node.children.get(prop) : undefined
        if (child?.handler) {
          const handler = child.handler
          // Handlers get the raw resource, so a handled method's own `this._client.<resource>.create` reaches
          // the uninstrumented client. That keeps `responses.parse` from capturing twice; the receiver would not.
          return (...args: unknown[]) => handler(Reflect.get(target, prop), target, args)
        }
        const value = Reflect.get(target, prop, target)
        if (child && typeof value === 'object' && value !== null) {
          return resourceProxy(child, value, `${path}.${String(prop)}`)
        }
        // Bound to the proxy rather than the raw resource so that `this.create(...)` re-enters the handler.
        return typeof value === 'function' ? value.bind(receiver) : value
      },
    })
    resourceProxies.set(path, proxy)
    return proxy
  }

  const clientProxy: T = new Proxy(client, {
    get(target, prop) {
      if (prop === INSTRUMENTED) {
        return true
      }
      const value = Reflect.get(target, prop, target)
      if (prop === 'withOptions' && typeof value === 'function') {
        // SDK clones are new raw clients with their own options, so their table is built from the clone itself.
        return (...args: unknown[]): unknown => {
          const clone: T = value.apply(target, args)
          return typeof clone === 'object' && clone !== null ? instrument(clone, buildTable) : clone
        }
      }
      if (typeof prop === 'string' && typeof value === 'object' && value !== null) {
        const child = root.children.get(prop)
        if (child) {
          return resourceProxy(child, value, prop)
        }
      }
      // Bound to the raw client because SDK clients keep private fields that a Proxy receiver cannot reach.
      return typeof value === 'function' && prop !== 'constructor' ? value.bind(target) : value
    },
  })

  return clientProxy
}
