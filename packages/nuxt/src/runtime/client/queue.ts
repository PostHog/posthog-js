import { toRaw } from 'vue'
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

// Copies property bags so later changes to the same object don't alter the queued call. Vue proxies, at any depth,
// are unwrapped because structuredClone rejects them.
function snapshot<T>(value: T, seen = new Map<object, unknown>()): T {
  if (!value || typeof value !== 'object' || value instanceof Error) return value
  const raw = toRaw(value) as object
  if (seen.has(raw)) return seen.get(raw) as T
  if (Array.isArray(raw)) {
    const copy: unknown[] = []
    seen.set(raw, copy)
    raw.forEach((item) => copy.push(snapshot(item, seen)))
    return copy as T
  }
  if (Object.getPrototypeOf(raw) === Object.prototype || Object.getPrototypeOf(raw) === null) {
    const copy: Record<string, unknown> = {}
    seen.set(raw, copy)
    for (const [key, item] of Object.entries(raw)) {
      copy[key] = snapshot(item, seen)
    }
    return copy as T
  }
  try {
    return structuredClone(raw) as T
  } catch {
    return value
  }
}

function snapshotArgs(method: QueuedMethod, args: unknown[]): unknown[] {
  const snapshotted = args.map((arg) => snapshot(arg))
  if (method !== 'capture') return snapshotted
  // Keeps the time of the call; $current_url is left to the SDK so its URL masking still applies.
  const [event, properties, options] = snapshotted
  const captureOptions = (options ?? {}) as { timestamp?: Date }
  return [event, properties, { ...captureOptions, timestamp: captureOptions.timestamp ?? new Date() }]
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
      calls.push([method, snapshotArgs(method, args)])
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
