import { version } from './version'

import { PostHogCore, PostHogPersistedProperty, currentISOTime, getFetch, safeJsonStringify } from '@posthog/core'
import type { PostHogEventProperties, PostHogFetchOptions, PostHogFetchResponse, PostHogQueueItem } from '@posthog/core'

import { getContext } from './context'
import { PostHogStorage, getStorage } from './storage'
import { PostHogOptions } from './types'
import { patch } from './patch'

/** 80% of the 64 KiB a browser allows across a document's pending `keepalive` requests. */
const UNLOAD_BUDGET_BYTES = Math.floor(64 * 1024 * 0.8)

export class PostHog extends PostHogCore {
  private _storage: PostHogStorage
  private _storageCache: any
  private _storageKey: string
  private _lastPathname: string = ''
  private _disableCaptureUrlHashes: boolean
  private _maxQueueSize: number
  private _unloading = false
  private _lifecycleListeners: [string, () => void][] = []

  constructor(apiKey: string, options?: PostHogOptions) {
    super(apiKey, options)

    // posthog-js stores options in one object on
    this._storageKey = options?.persistence_name ? `ph_${options.persistence_name}` : `ph_${apiKey}_posthog`

    this._disableCaptureUrlHashes = options?.disable_capture_url_hashes ?? false
    this._maxQueueSize = Math.max(this.flushAt, options?.maxQueueSize ?? 1000)

    this._storage = getStorage(options?.persistence || 'localStorage', this.getWindow())
    this.setupBootstrap(options)

    if (options?.preloadFeatureFlags !== false) {
      this.reloadFeatureFlags()
    }

    // A flush started on the way out awaits compression and any flush in flight, so the page unloads
    // before it reaches the network. A hidden page can be frozen and then discarded without `pagehide`
    // (mobile app switches), so the queue is handed over when the page goes hidden too.
    const browserWindow = this.getWindow()
    if (typeof browserWindow?.addEventListener === 'function') {
      this._lifecycleListeners = [
        [
          'pagehide',
          () => {
            this._unloading = true
            this.sendQueueOnUnload()
          },
        ],
        ['pageshow', () => (this._unloading = false)],
        [
          'visibilitychange',
          () => {
            if (this.isPageHidden()) {
              this.sendQueueOnUnload()
            }
          },
        ],
      ]
      for (const [type, listener] of this._lifecycleListeners) {
        browserWindow.addEventListener(type, listener)
      }
    }

    if (options?.captureHistoryEvents && typeof window !== 'undefined') {
      this._lastPathname = window?.location?.pathname || ''
      this.setupHistoryEventTracking()
    }
  }

  private getWindow(): Window | undefined {
    return typeof window !== 'undefined' ? window : undefined
  }

  private isPageHidden(): boolean {
    return this.getWindow()?.document?.visibilityState === 'hidden'
  }

  getPersistedProperty<T>(key: PostHogPersistedProperty): T | undefined {
    if (!this._storageCache) {
      this._storageCache = JSON.parse(this._storage.getItem(this._storageKey) || '{}') || {}
    }

    return this._storageCache[key]
  }

  setPersistedProperty<T>(key: PostHogPersistedProperty, value: T | null): void {
    if (!this._storageCache) {
      this._storageCache = JSON.parse(this._storage.getItem(this._storageKey) || '{}') || {}
    }

    if (value === null) {
      delete this._storageCache[key]
    } else {
      this._storageCache[key] = value
    }

    this._storage.setItem(this._storageKey, JSON.stringify(this._storageCache))
  }

  fetch(url: string, options: PostHogFetchOptions): Promise<PostHogFetchResponse> {
    const fetchFn = getFetch()

    if (!fetchFn) {
      // error will be handled by the caller (fetchWithRetry)
      return Promise.reject(new Error('Fetch API is not available in this environment.'))
    }

    return fetchFn(url, options)
  }

  /**
   * Between `pagehide` and `pageshow`, and while the page is hidden, flushing hands the queue to the
   * browser the same way, so events an app captures and flushes in its own `pagehide` or
   * `visibilitychange` listener still go out.
   *
   * Pass `{ unload: true }` before app-initiated navigation to use that path while the page is
   * visible. It attempts the keepalive request before returning, even with a regular flush in
   * flight. The promise does not wait for delivery. Events that exceed the request's byte budget
   * stay queued, and events from a regular flush still in flight may be sent again.
   *
   * @example
   * ```ts
   * posthog.capture('reload_requested')
   * void posthog.flush({ unload: true })
   * window.location.reload()
   * ```
   */
  flush(options?: { unload?: boolean }): Promise<void> {
    if (options?.unload === true || this._unloading || this.isPageHidden()) {
      this.sendQueueOnUnload()
      return Promise.resolve()
    }
    return super.flush()
  }

  async _shutdown(shutdownTimeoutMs?: number): Promise<void> {
    for (const [type, listener] of this._lifecycleListeners.splice(0)) {
      this.getWindow()?.removeEventListener(type, listener)
    }
    return super._shutdown(shutdownTimeoutMs)
  }

  /**
   * Hands the queue to the browser in one uncompressed `keepalive` request, within the keepalive byte
   * budget. Events past the budget stay queued for the next flush or visit. Handed-off events leave the
   * queue, since the page may be gone before the response arrives and a flush meanwhile would send them
   * twice; a page that survives (hidden, back/forward cache) puts them back if the request fails.
   */
  private sendQueueOnUnload(): void {
    // Cleared as a regular flush clears it, so a flush the interval timer runs while the page is hidden
    // does not leave a spent timer that stops the next capture from scheduling one.
    clearTimeout(this._flushTimer)
    this._flushTimer = undefined
    if (this.disabled || !getFetch() || this.getWindow()?.navigator?.onLine === false) {
      return
    }
    try {
      // Another tab may have changed the shared state since this tab cached it, and the write below
      // saves the whole state. The cached queue can hold events storage dropped (cookie size, quota).
      const cachedQueue: PostHogQueueItem[] = this._storageCache?.[PostHogPersistedProperty.Queue] || []
      this._storageCache = undefined
      const storedQueue = this.getPersistedProperty<PostHogQueueItem[]>(PostHogPersistedProperty.Queue) || []
      const storedUuids = new Set(storedQueue.map((item) => item?.message?.uuid))
      const stored = [...storedQueue, ...cachedQueue.filter((item) => !storedUuids.has(item?.message?.uuid))]
      const queue = stored.filter(
        (item) => typeof item?.message === 'object' && item.message !== null && !Array.isArray(item.message)
      )
      // `batch` goes last, so the body is the envelope with the serialized events appended.
      const envelope: Record<string, unknown> = { api_key: this.projectToken, sent_at: currentISOTime() }
      if (this.historicalMigration) {
        envelope.historical_migration = true
      }
      const head = `${safeJsonStringify(envelope).slice(0, -1)},"batch":[`
      const encoder = new TextEncoder()
      let bytes = encoder.encode(`${head}]}`).length
      const parts: string[] = []
      for (const item of queue) {
        const part = safeJsonStringify(this.normalizeMessage(item.message as PostHogEventProperties))
        const partBytes = encoder.encode(part).length + (parts.length > 0 ? 1 : 0)
        if (bytes + partBytes > UNLOAD_BUDGET_BYTES) {
          break
        }
        parts.push(part)
        bytes += partBytes
      }
      if (parts.length === 0) {
        return
      }
      const sent = new Set(queue.slice(0, parts.length))
      const init: PostHogFetchOptions & { keepalive: boolean } = {
        method: 'POST',
        headers: { ...this.getCustomHeaders(), 'Content-Type': 'application/json' },
        body: `${head}${parts.join(',')}]}`,
        keepalive: true,
      }
      this.fetch(`${this.host}${this.getBatchEndpointPath('default')}`, init)
        .then(
          (res) => {
            void Promise.resolve(res.body?.cancel()).catch(() => {})
            if (res.status === 408 || res.status === 429 || res.status >= 500) {
              this.restoreToQueue([...sent])
            } else if (res.status >= 200 && res.status < 300) {
              this._events.emit(
                'flush',
                [...sent].map((item) => item.message)
              )
            } else {
              this._logger.error(`Queued events sent on unload were rejected with HTTP ${res.status}`)
            }
          },
          () => this.restoreToQueue([...sent])
        )
        .catch((err) => this._logger.error('Error after sending queued events on unload', err))
      // Saved after the request starts, so a storage write that throws cannot stop the send.
      this.setPersistedProperty<PostHogQueueItem[]>(
        PostHogPersistedProperty.Queue,
        stored.filter((item) => !sent.has(item))
      )
    } catch (err) {
      this._logger.error('Error sending queued events on unload', err)
    }
  }

  private restoreToQueue(items: PostHogQueueItem[]): void {
    const queue = this.getPersistedProperty<PostHogQueueItem[]>(PostHogPersistedProperty.Queue) || []
    const queuedUuids = new Set(queue.map((item) => item?.message?.uuid))
    const restored = items.filter((item) => !queuedUuids.has(item.message?.uuid))
    this.setPersistedProperty<PostHogQueueItem[]>(
      PostHogPersistedProperty.Queue,
      [...restored, ...queue].slice(-this._maxQueueSize)
    )
  }

  getLibraryId(): string {
    return 'posthog-js-lite'
  }

  getLibraryVersion(): string {
    return version
  }

  getCustomUserAgent(): void {
    return
  }

  getCommonEventProperties(): PostHogEventProperties {
    return {
      ...super.getCommonEventProperties(),
      ...getContext(this.getWindow(), this._disableCaptureUrlHashes),
    }
  }

  private setupHistoryEventTracking(): void {
    const window = this.getWindow()
    if (!window) {
      return
    }

    // Old fashioned, we could also use arrow functions but I think the closure for a patch is more reliable
    const self = this

    patch(window.history, 'pushState', (originalPushState) => {
      return function patchedPushState(this: History, state: any, title: string, url?: string | URL | null): void {
        ;(originalPushState as History['pushState']).call(this, state, title, url)
        self.captureNavigationEvent('pushState')
      }
    })

    patch(window.history, 'replaceState', (originalReplaceState) => {
      return function patchedReplaceState(this: History, state: any, title: string, url?: string | URL | null): void {
        ;(originalReplaceState as History['replaceState']).call(this, state, title, url)
        self.captureNavigationEvent('replaceState')
      }
    })

    // For popstate we need to listen to the event instead of overriding a method
    window.addEventListener('popstate', () => {
      this.captureNavigationEvent('popstate')
    })
  }

  private captureNavigationEvent(navigationType: 'pushState' | 'replaceState' | 'popstate'): void {
    const window = this.getWindow()
    if (!window) {
      return
    }

    const currentPathname = window.location.pathname

    // Only capture pageview if the pathname has changed
    if (currentPathname !== this._lastPathname) {
      this.capture('$pageview', { navigation_type: navigationType })
      this._lastPathname = currentPathname
    }
  }
}
