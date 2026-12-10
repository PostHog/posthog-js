// How long the clients' exit flushes can hold up a process that ends on its own. Matches posthog-dotnet.
export const EXIT_FLUSH_TIMEOUT_MS = 5000

// Shared through globalThis, so every client and every copy of this module in the process use one listener.
// Bump the version in this key whenever the shape of what it holds changes.
const STATE_KEY = Symbol.for('posthog-node.flush-on-exit.v1')

type OnExit = (deadlineMs: number) => void

type ExitFlushState = {
  // Weak, so a client per request that is never shut down can still be collected. A client with queued events
  // stays reachable through its flush timer.
  clients: Set<WeakRef<object>>
  // Held strongly while they hold queued events that no flush timer keeps alive.
  pinned: Set<object>
  entries: WeakMap<object, { ref: WeakRef<object>; onExit: OnExit }>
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
      pinned: new Set(),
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
  // One deadline for every client, so many clients can't each add the full timeout.
  const deadlineMs = Date.now() + EXIT_FLUSH_TIMEOUT_MS
  for (const ref of [...state.clients]) {
    const client = ref.deref()
    if (client) {
      state.entries.get(client)?.onExit(deadlineMs)
    }
  }
}

/**
 * Calls `onExit` on each `beforeExit`, which Node emits when nothing else keeps the process alive, so a script that
 * ends without calling `shutdown()` still sends what it queued. `onExit` must not throw, and must start no work when
 * there is nothing new to send, or the process would never exit. Node does not emit `beforeExit` on `process.exit()`
 * or a signal.
 */
export function registerExitFlush(client: object, onExit: OnExit): void {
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

/** Holds a registered client strongly while `holding`, so it survives until `beforeExit` with nothing else keeping it. */
export function holdForExitFlush(client: object, holding: boolean): void {
  const state = getState()
  if (holding && state.entries.has(client)) {
    state.pinned.add(client)
  } else {
    state.pinned.delete(client)
  }
}

/** Drops the client's `beforeExit` flush, for a client the app shuts down itself. */
export function unregisterExitFlush(client: object): void {
  const state = getState()
  const entry = state.entries.get(client)
  state.pinned.delete(client)
  if (entry) {
    state.entries.delete(client)
    forget(state, entry.ref)
  }
}
