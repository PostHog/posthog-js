// Shared through globalThis, so every client and every copy of this module in the process use one listener.
// Bump the version in this key whenever the shape of what it holds changes.
const STATE_KEY = Symbol.for('posthog-node.flush-on-exit.v1')

type ExitFlushState = {
  // Weak, so a client per request that is never shut down can still be collected. A client with queued events
  // stays reachable through its flush timer.
  clients: Set<WeakRef<object>>
  entries: WeakMap<object, { ref: WeakRef<object>; onExit: () => void }>
  collected: FinalizationRegistry<WeakRef<object>>
  listener?: () => void
}

type ExitFlushGlobal = typeof globalThis & { [STATE_KEY]?: ExitFlushState }

function getState(): ExitFlushState {
  const posthogGlobal = globalThis as ExitFlushGlobal
  let state = posthogGlobal[STATE_KEY]
  if (!state) {
    const created: ExitFlushState = {
      clients: new Set(),
      entries: new WeakMap(),
      collected: new FinalizationRegistry((ref) => forget(created, ref)),
    }
    state = posthogGlobal[STATE_KEY] = created
  }
  return state
}

function forget(state: ExitFlushState, ref: WeakRef<object>): void {
  state.clients.delete(ref)
  state.collected.unregister(ref)
  if (state.clients.size === 0 && state.listener) {
    process.off('beforeExit', state.listener)
    state.listener = undefined
  }
}

function onBeforeExit(state: ExitFlushState): void {
  for (const ref of [...state.clients]) {
    const client = ref.deref()
    const onExit = client && state.entries.get(client)?.onExit
    // The client leaves before its shutdown starts, so the `beforeExit` that follows the shutdown's own async work
    // finds nothing left to do and the process exits.
    forget(state, ref)
    if (client) {
      state.entries.delete(client)
    }
    onExit?.()
  }
}

/**
 * Calls `onExit` once on `beforeExit`, which Node emits when nothing else keeps the process alive, so a script that
 * ends without calling `shutdown()` still sends what it queued. Node does not emit it on `process.exit()` or a signal.
 */
export function registerExitFlush(client: object, onExit: () => void): void {
  const state = getState()
  if (state.entries.has(client)) {
    return
  }
  const ref = new WeakRef(client)
  state.entries.set(client, { ref, onExit })
  state.clients.add(ref)
  state.collected.register(client, ref, ref)
  if (!state.listener) {
    state.listener = () => onBeforeExit(state)
    process.on('beforeExit', state.listener)
  }
}

/** Drops the client's `beforeExit` hook, for a client the app shuts down itself. */
export function unregisterExitFlush(client: object): void {
  const state = getState()
  const entry = state.entries.get(client)
  if (entry) {
    state.entries.delete(client)
    forget(state, entry.ref)
  }
}
