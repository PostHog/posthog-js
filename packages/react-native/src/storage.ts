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
 * The token a 4.x entry was taken over by, written into the entry before its content is copied. A client of another
 * token leaves a marked entry alone, so an entry whose copy or removal was cut short stays with the token that took it.
 */
const LEGACY_TAKEN_BY_FIELD = 'taken_by'

/** The token that took each 4.x entry in this runtime when writing its `taken_by` mark failed, until the entry is removed. */
const unmarkedTakeovers = new Map<string, string>()

// Takeovers run one at a time in the runtime, so a client that loads while another copies the 4.x entry finds it
// marked, or finds its own token's copy.
let legacyTakeovers: Promise<unknown> = Promise.resolve()
const oneTakeoverAtATime = <T>(run: () => Promise<T>): Promise<T> => {
  const next = legacyTakeovers.then(run)
  legacyTakeovers = next.then(
    () => undefined,
    () => undefined
  )
  return next
}

const isMissing = (content: string | null | undefined): boolean =>
  content === null || content === undefined || content === ''

const parses = (content: string): boolean => {
  try {
    JSON.parse(content)
    return true
  } catch {
    return false
  }
}

/** Applies `fn` to a value that may be a promise, staying synchronous for a synchronous value. */
const thenMaybe = <T, R>(value: T | Promise<T>, fn: (resolved: T) => R | Promise<R>): R | Promise<R> =>
  isPromise(value) ? value.then(fn) : fn(value)

/** What a storage does with the 4.x entry of its kind: the events entry goes to a token, the logs entry is removed. */
type LegacyEntry = { name: string; projectToken?: string }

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

  // Prefer the `create*Storage` factories below over calling this directly —
  // they're the only callers that know which file to bind to.
  constructor(storage: PostHogCustomStorage, storageKey: string, legacy?: LegacyEntry) {
    this.storage = storage
    this._storageKey = storageKey

    const ownResult = this.storage.getItem(this._storageKey)
    let preloadResult: string | null | Promise<string | null> = ownResult
    if (legacy?.projectToken !== undefined) {
      const { name, projectToken } = legacy
      // Reads both entries again in line, as a takeover earlier in line may have marked or copied the 4.x entry since.
      const takeOverInLine = (): Promise<string | null> =>
        oneTakeoverAtATime(async () => {
          const legacyContent = await this._readOrMissing(name)
          const own = await this._readOrMissing(this._storageKey)
          return isMissing(legacyContent) ? own : this._takeOverLegacy(name, projectToken, own, legacyContent as string)
        })
      // Only a launch that finds a 4.x entry waits in line, and an async one that has no entry of its own yet. A failed
      // read of the own entry counts as missing while a 4.x entry is there, as a store whose read of a missing key
      // rejects fails it on the first 5.0 launch; without a 4.x entry it fails the preload.
      preloadResult = isPromise(ownResult)
        ? Promise.all([
            ownResult.then(
              (value) => ({ value, failed: false, error: undefined as unknown }),
              (error: unknown) => ({ value: null, failed: true, error })
            ),
            this._readOrMissing(name),
          ]).then(([own, legacyContent]) => {
            if (isMissing(legacyContent)) {
              if (own.failed) {
                throw own.error
              }
              if (!isMissing(own.value)) {
                return own.value
              }
            }
            return takeOverInLine()
          })
        : thenMaybe(this._readOrMissing(name), (legacyContent) =>
            isMissing(legacyContent) ? ownResult : takeOverInLine()
          )
    } else if (legacy) {
      // 4.x's queued logs aren't carried over.
      void thenMaybe(this._readOrMissing(legacy.name), (content) =>
        isMissing(content) ? undefined : this._removeLegacy(legacy.name)
      )
    }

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
   * Gives this storage's token the 4.x entry when its own entry is missing and no other token took it: the entry is
   * marked with the token, copied under this storage's own name, then removed. A token with its own entry already
   * copied the 4.x entry, or 4.x wrote it after a rollback, so the token's own entry wins and the 4.x entry is removed.
   * An entry marked for another token is left for that token, as its copy may not have landed.
   */
  private _takeOverLegacy(
    name: string,
    projectToken: string,
    own: string | null,
    legacyContent: string
  ): string | null | Promise<string | null> {
    let parsed: Record<string, unknown> | undefined
    try {
      parsed = JSON.parse(legacyContent)
    } catch {
      // A 4.x entry that isn't JSON would be reset on load, so there's nothing to keep.
    }
    const takenBy = parsed?.[LEGACY_TAKEN_BY_FIELD] ?? unmarkedTakeovers.get(name)
    if (typeof takenBy === 'string' && takenBy !== projectToken) {
      return own
    }
    // An own entry that doesn't parse, such as a copy cut off mid-write, would be reset on load, so it counts as missing.
    if ((!isMissing(own) && parses(own as string)) || parsed === undefined) {
      this._removeLegacy(name)
      return own
    }
    const marked =
      takenBy === projectToken
        ? true
        : this._write(name, JSON.stringify({ ...parsed, [LEGACY_TAKEN_BY_FIELD]: projectToken }), 'mark')
    return thenMaybe(marked, (markLanded) => {
      if (!markLanded) {
        unmarkedTakeovers.set(name, projectToken)
      }
      return thenMaybe(this._write(this._storageKey, legacyContent, 'copy'), (copied) => {
        // A failed copy keeps the 4.x entry, marked for this token, for its next launch.
        if (!copied) {
          return legacyContent
        }
        // Without a mark, the entry stays this token's in the runtime until it's gone, so other stores' entries of the
        // same name are taken over again after that.
        return thenMaybe(this._removeLegacy(name), (removed) => {
          if (removed && !markLanded) {
            unmarkedTakeovers.delete(name)
          }
          return legacyContent
        })
      })
    })
  }

  /**
   * Reads an entry during a takeover, which a failed read leaves missing, so a store whose read of a missing key
   * rejects, or a 4.x entry too big to read, keeps the token's state. The failure isn't logged, as such a store fails
   * this read on every launch.
   */
  private _readOrMissing(name: string): string | null | Promise<string | null> {
    const missing = (): null => null
    try {
      const result = this.storage.getItem(name)
      return isPromise(result) ? result.then(undefined, missing) : result
    } catch {
      return missing()
    }
  }

  /** Writes one entry during a takeover, resolving to whether it landed. */
  private _write(name: string, value: string, step: string): boolean | Promise<boolean> {
    const failed = (err: unknown): false => {
      console.warn(`PostHog failed to ${step} the storage entry 4.x shared between tokens:`, err)
      return false
    }
    try {
      const result = this.storage.setItem(name, value)
      return isPromise(result) ? result.then(() => true, failed) : true
    } catch (err) {
      return failed(err)
    }
  }

  // Storages without removeItem, such as a customStorage, get an empty value, which reads as missing. A failed
  // removal is tried again on the next launch.
  private _removeLegacy(name: string): boolean | Promise<boolean> {
    const failed = (err: unknown): false => {
      console.warn('PostHog failed to remove the storage entry 4.x shared between tokens:', err)
      return false
    }
    try {
      const result =
        typeof this.storage.removeItem === 'function' ? this.storage.removeItem(name) : this.storage.setItem(name, '')
      return isPromise(result) ? result.then(() => true, failed) : true
    } catch (err) {
      return failed(err)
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
        .then(() => true)
        .catch((err) => {
          console.warn('PostHog storage persist failed:', err)
          return false
        })
        .finally(() => {
          this._pendingPromises.delete(promise)
        })
      this._pendingPromises.add(promise)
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
// `takeOverLegacy`, a token whose own file is missing takes over the events
// file 4.x shared between tokens, unless another token already did, and the
// 4.x logs file is removed.
export function createEventsStorage(
  customStorage: PostHogCustomStorage,
  projectToken: string,
  takeOverLegacy: boolean = true
): PostHogRNStorage {
  return new PostHogRNStorage(
    customStorage,
    storageNameFor(EVENTS_STORAGE_PREFIX, projectToken),
    takeOverLegacy ? { name: LEGACY_EVENTS_NAME, projectToken } : undefined
  )
}

export function createLogsStorage(
  customStorage: PostHogCustomStorage,
  projectToken: string,
  takeOverLegacy: boolean = true
): PostHogRNStorage {
  return new PostHogRNStorage(
    customStorage,
    storageNameFor(LOGS_STORAGE_PREFIX, projectToken),
    takeOverLegacy ? { name: LEGACY_LOGS_NAME } : undefined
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
