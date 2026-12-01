/** `request` with `init` applied, keeping what a runtime or an outer layer attached to it, such as Workers' `cf` or an auth wrapper's `auth`. */
export function copyRequest(request: Request, init: RequestInit): Request {
  const copy = new Request(request, init)
  // Own string keys only: a runtime's request internals can be enumerable symbols.
  for (const key of Object.keys(request)) {
    Reflect.set(copy, key, Reflect.get(request, key))
  }
  return copy
}
