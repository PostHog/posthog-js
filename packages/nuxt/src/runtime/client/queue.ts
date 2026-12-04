import type { PostHog } from 'posthog-js'

// Only methods whose result callers don't need: a queued call can't return what the SDK would have returned.
const QUEUED_METHODS = [
  'capture',
  'captureException',
  'identify',
  'alias',
  'register',
  'register_once',
  'unregister',
  'group',
  'resetGroups',
  'setPersonProperties',
  'setPersonPropertiesForFlags',
  'resetPersonPropertiesForFlags',
  'setGroupPropertiesForFlags',
  'resetGroupPropertiesForFlags',
  'createPersonProfile',
  'reset',
  'opt_in_capturing',
  'opt_out_capturing',
  'reloadFeatureFlags',
  'updateEarlyAccessFeatureEnrollment',
  'startSessionRecording',
  'stopSessionRecording',
] as const

type QueuedMethod = (typeof QUEUED_METHODS)[number]

// Consent, identity, and recording choices bypass the cap: dropping one would track the wrong person or ignore an
// explicit choice.
const UNCAPPED_METHODS: readonly QueuedMethod[] = [
  'opt_in_capturing',
  'opt_out_capturing',
  'identify',
  'alias',
  'reset',
  'group',
  'resetGroups',
  'startSessionRecording',
  'stopSessionRecording',
]

export type QueuedPostHog = {
  [K in QueuedMethod]: (...args: Parameters<PostHog[K]>) => void
}

export const MAX_QUEUED_CALLS = 100

function createStub(onCall: (method: QueuedMethod, args: unknown[]) => void): QueuedPostHog {
  const stub: Record<string, (...args: unknown[]) => void> = {}
  for (const method of QUEUED_METHODS) {
    stub[method] = (...args) => {
      onCall(method, args)
    }
  }
  return stub as unknown as QueuedPostHog
}

function isPlainObject(value: object): boolean {
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

// Copies plain objects, arrays, and Dates so later changes to them don't alter the queued call. Vue reactive objects
// are read through their proxy, so the copy holds the values the SDK would see (refs unwrapped). Anything else, such
// as class instances and Errors, is passed through as is.
function snapshot<T>(value: T, seen = new Map<object, unknown>()): T {
  if (!value || typeof value !== 'object') return value
  if (value instanceof Date) return new Date(value) as T
  // Read through the value itself, not Vue's toRaw: toRaw also follows a plain object's own `__v_raw` key.
  const raw = value as Record<PropertyKey, unknown>
  if (seen.has(raw)) return seen.get(raw) as T
  if (Array.isArray(raw)) {
    const copy: unknown[] = []
    copy.length = raw.length
    seen.set(raw, copy)
    for (const key of Object.keys(raw)) {
      const index = Number(key)
      if (String(index) === key && index >= 0 && index < raw.length) copy[index] = snapshot(raw[index], seen)
    }
    return copy as T
  }
  if (!isPlainObject(raw)) return value
  const copy: Record<string, unknown> = {}
  seen.set(raw, copy)
  for (const key of Object.keys(raw)) {
    // defineProperty keeps an own `__proto__` key as data instead of changing the copy's prototype.
    Object.defineProperty(copy, key, {
      value: snapshot(raw[key], seen),
      enumerable: true,
      writable: true,
      configurable: true,
    })
  }
  return copy as T
}

// Keeps the time of a capture call, even if its other arguments can't be copied. $current_url is left to the SDK so
// its URL masking still applies.
function stampCapture(method: QueuedMethod, args: unknown[]): unknown[] {
  if (method !== 'capture') return args
  const [event, properties, options] = args
  const captureOptions = (options ?? {}) as { timestamp?: Date }
  const timestamp = captureOptions.timestamp instanceof Date ? new Date(captureOptions.timestamp) : new Date()
  return [event, properties, { ...captureOptions, timestamp }]
}

function call(posthog: PostHog, method: QueuedMethod, args: unknown[]) {
  ;(posthog[method] as (...args: unknown[]) => unknown).apply(posthog, args)
}

export const noopPostHog: QueuedPostHog = createStub(() => {})

export function createPostHogQueue() {
  const calls: [QueuedMethod, unknown[]][] = []
  let target: PostHog | undefined
  let closed = false
  let warned = false

  // The same handle forwards to the client after flush, so references kept from before it loaded keep working.
  const queue = createStub((method, args) => {
    if (target) {
      call(target, method, args)
    } else if (closed) {
      return
    } else if (calls.length < MAX_QUEUED_CALLS || UNCAPPED_METHODS.includes(method)) {
      // Take the slot before reading the arguments: their getters can run code that queues more calls.
      const entry: [QueuedMethod, unknown[]] = [method, args]
      calls.push(entry)
      try {
        entry[1] = stampCapture(method, args)
        entry[1] = entry[1].map((arg) => snapshot(arg))
      } catch (error) {
        // Keep the call with its original arguments so order, and identity changes in particular, are preserved.
        console.warn(`[PostHog] Could not copy the arguments of a queued ${method} call`, error)
      }
    } else if (!warned) {
      warned = true
      console.warn(`[PostHog] More than ${MAX_QUEUED_CALLS} calls before posthog-js loaded; dropping the rest.`)
    }
  })

  function flush(posthog: PostHog) {
    // Shift one at a time so calls queued by a replayed call (for example from an SDK callback) run too, in order.
    let next: [QueuedMethod, unknown[]] | undefined
    while ((next = calls.shift())) {
      const [method, args] = next
      try {
        call(posthog, method, args)
      } catch (error) {
        console.error(`[PostHog] Queued ${method} call failed`, error)
      }
    }
    target = posthog
  }

  // Drops queued calls and ignores later ones, for when posthog-js can't load.
  function close() {
    closed = true
    calls.length = 0
  }

  return { queue, flush, close }
}
