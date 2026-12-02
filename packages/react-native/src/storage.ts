import { isPromise, safeSetTimeout } from '@posthog/core'
import { PostHogCustomStorage } from './types'

// Module-local: SDK-internal detail, not part of any public or reachable
// surface. The factory functions below are the only way to obtain a storage
// instance bound to one of these files.
const EVENTS_STORAGE_PREFIX = '.posthog-rn'
const LOGS_STORAGE_PREFIX = '.posthog-rn-logs'
const STORAGE_SUFFIX = '.json'
const POSTHOG_STORAGE_VERSION = 'v1'
/** The entries 4.x shared between tokens. */
const LEGACY_EVENTS_NAME = EVENTS_STORAGE_PREFIX + STORAGE_SUFFIX
const LEGACY_LOGS_NAME = LOGS_STORAGE_PREFIX + STORAGE_SUFFIX

/** A token made only of characters that are safe in a file name and in any storage key. */
const NAME_SAFE_TOKEN = /^[A-Za-z0-9_-]+$/
/** Tokens whose name could be another entry's: `logs` and `logs-…` read as a logs entry, `hex-…` as a spelled-out one. */
const AMBIGUOUS_TOKEN = /^(logs(-|$)|hex-)/

/**
 * The entry name for a project token, such as `.posthog-rn-phc_abc.json`. Any other token is spelled as `hex-` and
 * the hex code of each of its UTF-16 units, so the name is one file name with no separator or dot, and no two tokens
 * or entry kinds share a name.
 */
const storageNameFor = (prefix: string, projectToken: string): string => {
  const tokenPart =
    NAME_SAFE_TOKEN.test(projectToken) && !AMBIGUOUS_TOKEN.test(projectToken)
      ? projectToken
      : 'hex-' +
        Array.from({ length: projectToken.length }, (_, i) =>
          projectToken.charCodeAt(i).toString(16).padStart(4, '0')
        ).join('')
  return `${prefix}-${tokenPart}${STORAGE_SUFFIX}`
}

/**
 * The token that took over the 4.x entries of each storage backend, which every client shared whatever its token, in
 * this JS runtime. One token takes over both the events and the logs entry, and only its clients read them after
 * that, so a second token never loads another token's state even while an entry is still there, such as when its copy
 * failed or is still being written.
 */
const legacyEntryOwners = new WeakMap<object, string>()
// Async takeovers run one at a time in the runtime, each until its `taken_by` mark lands, so two storage objects over
// one store never both read the 4.x entries before either is marked.
let legacyTakeovers: Promise<unknown> = Promise.resolve()
const oneTakeoverAtATime = <T>(run: () => Promise<T>): Promise<T> => {
  const next = legacyTakeovers.then(run)
  legacyTakeovers = next.then(
    () => undefined,
    () => undefined
  )
  return next
}

/** Stands for the SDK's own storage, which builds a new wrapper for each client over the same files. */
export const SDK_STORAGE_BACKEND = {}

/**
 * Kept in a storage's own entry while the 4.x entry it copied is still there, so a later launch removes it even when
 * the removal failed or the app was killed first.
 */
const LEGACY_PENDING_REMOVAL_KEY = '$posthog_rn_legacy_entry'

/**
 * The token a 4.x entry was taken over by, written into the entry before its content is copied. Every client of every
 * token reads the entry, so on a later launch no other token takes an entry whose removal failed or was cut off.
 */
const LEGACY_TAKEN_BY_FIELD = 'taken_by'

const hasPendingRemoval = (content: string): boolean => {
  try {
    return JSON.parse(content)?.content?.[LEGACY_PENDING_REMOVAL_KEY] !== undefined
  } catch {
    return false
  }
}

const takenByOf = (content: string): string | undefined => {
  try {
    const takenBy = JSON.parse(content)?.[LEGACY_TAKEN_BY_FIELD]
    return typeof takenBy === 'string' ? takenBy : undefined
  } catch {
    return undefined
  }
}

/**
 * The 4.x entry a storage takes over when its own entry is missing, the other 4.x entry (events or logs) that goes to
 * the same token, and the backend that holds them.
 */
type LegacyEntry = { name: string; sibling: string; projectToken: string; backend: object }

const isMissing = (content: string | null | undefined): boolean =>
  content === null || content === undefined || content === ''

/** Applies `fn` to a value that may be a promise, staying synchronous for a synchronous value. */
const thenMaybe = <T, R>(value: T | Promise<T>, fn: (resolved: T) => R | Promise<R>): R | Promise<R> =>
  isPromise(value) ? value.then(fn) : fn(value)

// Window over which storage mutations coalesce into one disk write. The
// single-blob storage shape re-serializes the full cache on every write, so an
// unbatched burst of N captures costs O(n²) bytes; coalescing collapses a
// same-tick burst to a single write. The mutation lands in memoryCache
// synchronously — only the disk write is deferred — and flush / AppState
// background / shutdown each force a synchronous write via waitForPersist, so
// the only data-loss window is a hard crash before the next drain.
//
// 100ms is chosen from the write-rate curve: at high burst rates the disk-write
// count is already floored by the events flushAt (a flush drains every 20
// events), and 100ms is enough to reach that floor while bounding worst-case
// loss to ~one flush batch. Larger windows don't reduce writes further (the
// floor is flushAt, not the window) and only widen the loss window when flushes
// aren't draining.
const PERSIST_DEBOUNCE_MS = 100

type PostHogStorageContents = { [key: string]: any }

export class PostHogRNStorage {
  memoryCache: PostHogStorageContents = {}
  storage: PostHogCustomStorage
  preloadPromise: Promise<void> | undefined
  private _storageKey: string
  // Each pending persist resolves to a boolean: true if the underlying setItem
  // resolved, false if it rejected. waitForPersistSuccess() uses this to surface
  // async failures instead of silently swallowing them.
  private _pendingPromises: Set<Promise<boolean>> = new Set()
  // Single in-flight debounce timer. Its presence doubles as the "a write is
  // scheduled" flag — one source of truth. Armed on the first mutation in a
  // window and deliberately not reset by later mutations, so write latency is
  // bounded to PERSIST_DEBOUNCE_MS rather than starving under a continuous
  // stream of captures.
  private _persistTimer?: ReturnType<typeof setTimeout>

  // The 4.x entry read for this storage, until its content is in memoryCache.
  private _legacyTaken?: string
  // The 4.x entry whose content memoryCache holds, removed once a write of this storage's own entry lands.
  private _legacyToRemove?: string
  private readonly _legacy?: LegacyEntry
  // The write that records this token in the 4.x entry; the entry is removed only after it lands.
  private _legacyClaim?: Promise<void>

  // Prefer the `create*Storage` factories below over calling this directly —
  // they're the only callers that know which file to bind to.
  constructor(storage: PostHogCustomStorage, storageKey: string, legacy?: LegacyEntry) {
    this.storage = storage
    this._storageKey = storageKey

    this._legacy = legacy
    const ownResult = this.storage.getItem(this._storageKey)
    const preloadResult = !legacy
      ? ownResult
      : isPromise(ownResult)
        ? Promise.all([ownResult, this._readLegacy(legacy.name)]).then(([own, legacyContent]) =>
            // Only a launch that still finds a 4.x entry waits for other takeovers.
            isMissing(legacyContent)
              ? this._takeOverLegacy(legacy, own, legacyContent ?? null)
              : oneTakeoverAtATime(async () => {
                  const content = await this._takeOverLegacy(legacy, own)
                  await this._legacyClaim
                  return content
                })
          )
        : thenMaybe(ownResult, (own) => this._takeOverLegacy(legacy, own))

    if (isPromise(preloadResult)) {
      this.preloadPromise = preloadResult.then((res) => {
        this.populateMemoryCache(res)
      })

      // Observe both outcomes without creating the unhandled rejected promise that
      // `void preloadPromise.finally(...)` would leave behind.
      void this.preloadPromise.then(
        () => {
          this.preloadPromise = undefined
        },
        () => {
          this.preloadPromise = undefined
        }
      )
    } else {
      this.populateMemoryCache(preloadResult)
    }
  }

  /**
   * Reads the 4.x entry for this storage's token. Its content is written under this storage's own name as soon as it
   * is in memoryCache, and the 4.x entry is removed only after a write holding that content lands. Another token's
   * client gets nothing, as on iOS, where the first token set up takes over the shared files.
   */
  private _takeOverLegacy(
    legacy: LegacyEntry,
    own: string | null,
    // The 4.x entry's content when the caller already read it.
    legacyContent?: string | null
  ): string | null | Promise<string | null> {
    const hasOwn = !isMissing(own)
    // An earlier launch copied the 4.x entry into this one and its removal is pending; populateMemoryCache finishes it.
    if (hasOwn && hasPendingRemoval(own as string)) {
      return own
    }
    const fallback = hasOwn ? own : null
    return thenMaybe(legacyContent !== undefined ? legacyContent : this._readLegacy(legacy.name), (content) => {
      const owner = legacyEntryOwners.get(legacy.backend)
      if (owner !== undefined && owner !== legacy.projectToken) {
        return fallback
      }
      if (isMissing(content)) {
        // A same-token client removes the 4.x entry only after its copy lands, so this storage's own entry holds it.
        return hasOwn || owner === undefined ? fallback : this.storage.getItem(this._storageKey)
      }
      const present = content as string
      const takenBy = takenByOf(present)
      if (takenBy !== undefined && takenBy !== legacy.projectToken) {
        legacyEntryOwners.set(legacy.backend, takenBy)
        return fallback
      }
      // Marked for this token but not copied, as a completed copy keeps the pending-removal mark until the entry is
      // gone: the other 4.x entry's takeover marked it, or the launch that marked it was cut short. Marked again so the
      // other 4.x entry is marked too.
      if (takenBy !== undefined) {
        return this._takeLegacy(legacy, present)
      }
      // Each entry is marked on its own, so a launch cut short can leave one marked; that mark counts for both.
      return thenMaybe(this._readLegacy(legacy.sibling), (sibling) => {
        const claimant =
          legacyEntryOwners.get(legacy.backend) ?? (isMissing(sibling) ? undefined : takenByOf(sibling as string))
        if (claimant !== undefined && claimant !== legacy.projectToken) {
          legacyEntryOwners.set(legacy.backend, claimant)
          return fallback
        }
        return this._takeLegacy(legacy, present)
      })
    })
  }

  /**
   * Reads a 4.x entry, which a failed read leaves missing: only a failed read of this storage's own entry fails the
   * preload, so a store whose read of a missing key rejects, or a 4.x entry too big to read, keeps the token's state.
   */
  private _readLegacy(name: string): string | null | Promise<string | null> {
    const failed = (err: unknown): null => {
      console.warn('PostHog failed to read the storage entry 4.x shared between tokens:', err)
      return null
    }
    try {
      const result = this.storage.getItem(name)
      return isPromise(result) ? result.then(undefined, failed) : result
    } catch (err) {
      return failed(err)
    }
  }

  private _takeLegacy(legacy: LegacyEntry, content: string): string {
    legacyEntryOwners.set(legacy.backend, legacy.projectToken)
    this._legacyClaim = this._claimLegacy(legacy, content)
    this._legacyTaken = legacy.name
    return content
  }

  private _claimLegacy(legacy: LegacyEntry, content: string): Promise<void> {
    const failed = (err: unknown): void => {
      console.warn('PostHog failed to mark the storage entry it moved from 4.x:', err)
    }
    const mark = (text: string): string =>
      JSON.stringify({ ...JSON.parse(text), [LEGACY_TAKEN_BY_FIELD]: legacy.projectToken })
    try {
      const marked = this.storage.setItem(legacy.name, mark(content))
      // The other 4.x entry is marked too, so it stays this token's once this one is removed.
      const siblingMarked = thenMaybe(marked, () =>
        thenMaybe(this.storage.getItem(legacy.sibling), (sibling) =>
          isMissing(sibling) || takenByOf(sibling as string) !== undefined
            ? undefined
            : this.storage.setItem(legacy.sibling, mark(sibling as string))
        )
      )
      return Promise.resolve(siblingMarked).then(undefined, failed)
    } catch (err) {
      // A 4.x entry that isn't JSON is reset on load, so there is nothing to keep from another token.
      failed(err)
      return Promise.resolve()
    }
  }

  // Removes the 4.x entry. Storages without removeItem, such as a customStorage, get an empty value, which reads as
  // missing. A failed removal is tried again after the next write lands.
  private _removeLegacy(): void {
    const name = this._legacyToRemove
    if (name === undefined) {
      return
    }
    this._legacyToRemove = undefined
    const retry = (err: unknown): void => {
      console.warn('PostHog failed to remove the storage entry it moved from 4.x:', err)
      this._legacyToRemove ??= name
    }
    const removed = (): void => {
      if (this.memoryCache[LEGACY_PENDING_REMOVAL_KEY] !== undefined) {
        this.removeItem(LEGACY_PENDING_REMOVAL_KEY)
      }
    }
    const remove = (): void => {
      try {
        const storage = this.storage
        const result = typeof storage.removeItem === 'function' ? storage.removeItem(name) : storage.setItem(name, '')
        if (isPromise(result)) {
          void result.then(removed, retry)
        } else {
          removed()
        }
      } catch (err) {
        retry(err)
      }
    }
    // The entry is marked as taken first, so removing it can't race that write.
    if (this._legacyClaim) {
      void this._legacyClaim.then(remove)
    } else {
      remove()
    }
  }

  /**
   * Force any scheduled write to be initiated now and await in-flight async
   * writes. Used by durability-sensitive paths (events flush, AppState
   * background, shutdown, login/logout/opt-in/opt-out, fatal exceptions) so the
   * latest state is on its way to the backend before they continue.
   *
   * Best-effort under crash: backend writes are async, so an immediate
   * termination can interrupt them. Never throws — backend errors are logged
   * inside persist() / _drainScheduledPersist().
   */
  async waitForPersist(): Promise<void> {
    this._drainScheduledPersist()
    if (this._pendingPromises.size > 0) {
      await Promise.all(this._pendingPromises)
    }
  }

  /**
   * Same as {@link waitForPersist}, but resolves to `true` only when every
   * in-flight (and any freshly-drained scheduled) write landed successfully.
   * Returns `false` if any tracked write rejected — the caller is responsible
   * for treating that as "data not durable" and not e.g. removing a recovery
   * entry from a backup store.
   */
  async waitForPersistSuccess(): Promise<boolean> {
    this._drainScheduledPersist()
    if (this._pendingPromises.size === 0) {
      return true
    }
    const results = await Promise.all(this._pendingPromises)
    return results.every((r) => r === true)
  }

  persist(): void {
    // Only a write serialized after the 4.x content reached memoryCache holds it.
    const copiesLegacy = this._legacyToRemove !== undefined
    const payload = {
      version: POSTHOG_STORAGE_VERSION,
      content: this.memoryCache,
    }

    // Wrap the setItem call in a try/catch so a synchronous throw (customStorage
    // rejecting inline) is still surfaced via waitForPersistSuccess() — without
    // this, a sync-throwing storage pretends to succeed and callers that gate on
    // durability act as though the data landed.
    let result: void | Promise<void>
    try {
      result = this.storage.setItem(this._storageKey, JSON.stringify(payload))
    } catch (err) {
      console.warn('PostHog storage persist failed:', err)
      const promise: Promise<boolean> = Promise.resolve(false)
      this._pendingPromises.add(promise)
      void promise.finally(() => {
        this._pendingPromises.delete(promise)
      })
      return
    }

    // Track async persist operations so we can wait for them if needed. The
    // resolved boolean is the source of truth for waitForPersistSuccess().
    if (isPromise(result)) {
      const promise: Promise<boolean> = result
        .then(() => {
          if (copiesLegacy) {
            this._removeLegacy()
          }
          return true
        })
        .catch((err) => {
          console.warn('PostHog storage persist failed:', err)
          return false
        })
        .finally(() => {
          this._pendingPromises.delete(promise)
        })
      this._pendingPromises.add(promise)
    } else if (copiesLegacy) {
      this._removeLegacy()
    }
  }

  // Arm a single debounced persist on the first un-persisted mutation. Repeated
  // calls within the window are no-ops — the mutation is already in memoryCache
  // and the scheduled fire reads the final state.
  private schedulePersist(): void {
    if (this._persistTimer !== undefined) {
      return
    }
    this._persistTimer = safeSetTimeout(() => {
      this._persistTimer = undefined
      try {
        this.persist()
      } catch (err) {
        console.warn('PostHog storage scheduled persist threw:', err)
      }
    }, PERSIST_DEBOUNCE_MS)
  }

  // Force any scheduled persist to fire now (cancels the timer, persists immediately).
  private _drainScheduledPersist(): void {
    if (this._persistTimer === undefined) {
      return
    }
    clearTimeout(this._persistTimer)
    this._persistTimer = undefined
    try {
      this.persist()
    } catch (err) {
      console.warn('PostHog storage drain persist threw:', err)
    }
  }

  getItem(key: string): any | null | undefined {
    return this.memoryCache[key]
  }
  setItem(key: string, value: any): void {
    this.memoryCache[key] = value
    this.schedulePersist()
  }
  removeItem(key: string): void {
    delete this.memoryCache[key]
    this.schedulePersist()
  }
  clear(): void {
    for (const key in this.memoryCache) {
      delete this.memoryCache[key]
    }
    this.schedulePersist()
  }
  getAllKeys(): readonly string[] {
    return Object.keys(this.memoryCache)
  }

  populateMemoryCache(res: string | null): void {
    try {
      const data = res ? JSON.parse(res).content : {}

      for (const key in data) {
        this.memoryCache[key] = data[key]
      }
    } catch (e) {
      console.warn(
        "PostHog failed to load persisted data from storage. This is likely because the storage format is. We'll reset the storage.",
        e
      )
    }
    // The 4.x content is written under this storage's own name right away.
    if (this._legacyTaken !== undefined) {
      this.memoryCache[LEGACY_PENDING_REMOVAL_KEY] = this._legacyTaken
      this._legacyToRemove = this._legacyTaken
      this._legacyTaken = undefined
      this.persist()
    } else if (this._legacy && this.memoryCache[LEGACY_PENDING_REMOVAL_KEY] === this._legacy.name) {
      // An earlier launch copied the 4.x entry into this one but didn't remove it.
      if (!legacyEntryOwners.has(this._legacy.backend)) {
        legacyEntryOwners.set(this._legacy.backend, this._legacy.projectToken)
      }
      this._legacyToRemove = this._legacy.name
      this._removeLegacy()
    }
  }
}

export class PostHogRNSyncMemoryStorage extends PostHogRNStorage {
  constructor(storageKey: string) {
    const cache: { [key: string]: any | undefined } = {}
    const storage = {
      getItem: (key: string) => cache[key],
      setItem: (key: string, value: string) => {
        cache[key] = value
      },
    }

    super(storage, storageKey)
  }

  // The memory cache is the only copy, so serializing it would only hold a second one in memory.
  persist(): void {}
}

// Factory functions that bind the storage instance to the project token's
// SDK-internal file. The file names never leave this module — callers
// (including tests) reach storages only through these helpers. With
// `takeOverLegacy`, a token whose own file is missing takes over the file 4.x
// shared between tokens, unless another token already did in this runtime.
export function createEventsStorage(
  customStorage: PostHogCustomStorage,
  projectToken: string,
  takeOverLegacy: boolean = true,
  backend: object = SDK_STORAGE_BACKEND
): PostHogRNStorage {
  return new PostHogRNStorage(
    customStorage,
    storageNameFor(EVENTS_STORAGE_PREFIX, projectToken),
    takeOverLegacy ? { name: LEGACY_EVENTS_NAME, sibling: LEGACY_LOGS_NAME, projectToken, backend } : undefined
  )
}

export function createLogsStorage(
  customStorage: PostHogCustomStorage,
  projectToken: string,
  takeOverLegacy: boolean = true,
  backend: object = SDK_STORAGE_BACKEND
): PostHogRNStorage {
  return new PostHogRNStorage(
    customStorage,
    storageNameFor(LOGS_STORAGE_PREFIX, projectToken),
    takeOverLegacy ? { name: LEGACY_LOGS_NAME, sibling: LEGACY_EVENTS_NAME, projectToken, backend } : undefined
  )
}

/** Ends the name of each file holding one queued AI event's JSON, as in the native Android SDK. */
export const AI_EVENT_FILE_SUFFIX = '.event'

export function createEventsMemoryStorage(): PostHogRNStorage {
  return new PostHogRNSyncMemoryStorage(EVENTS_STORAGE_PREFIX + STORAGE_SUFFIX)
}

export function createLogsMemoryStorage(): PostHogRNStorage {
  return new PostHogRNSyncMemoryStorage(LOGS_STORAGE_PREFIX + STORAGE_SUFFIX)
}
