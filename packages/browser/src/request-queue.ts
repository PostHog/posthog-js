import { QueuedRequestWithOptions, RequestQueueConfig } from './types'
import { each } from '@posthog/browser-common/utils/general-utils'

import { isUndefined, clampToRange } from '@posthog/core'
import { logger } from '@posthog/browser-common/utils/logger'

export const DEFAULT_FLUSH_INTERVAL_MS = 3000

export class RequestQueue {
    // We start in a paused state and only start flushing when enabled by the parent
    private _isPaused: boolean = true
    private _queue: QueuedRequestWithOptions[] = []
    private _flushTimeout?: ReturnType<typeof setTimeout>
    private _flushTimeoutMs: number
    private _sendRequest: (
        req: QueuedRequestWithOptions,
        transportOverride?: QueuedRequestWithOptions['transport']
    ) => void
    private _discardGeneration = 0
    private _canFlushRequestQueue?: () => boolean

    constructor(
        sendRequest: (req: QueuedRequestWithOptions, transportOverride?: QueuedRequestWithOptions['transport']) => void,
        config?: RequestQueueConfig,
        canFlush?: () => boolean
    ) {
        this._flushTimeoutMs = clampToRange(
            config?.flush_interval_ms || DEFAULT_FLUSH_INTERVAL_MS,
            250,
            5000,
            logger.createLogger('flush interval'),
            DEFAULT_FLUSH_INTERVAL_MS
        )
        this._sendRequest = sendRequest
        this._canFlushRequestQueue = canFlush
    }

    enqueue(req: QueuedRequestWithOptions): void {
        this._queue.push(req)

        if (!this._flushTimeout) {
            this._setFlushTimeout()
        }
    }

    /** Clears pending batched requests and stops the flush timer without sending them. */
    discard(): void {
        this._discardGeneration++
        this._clearFlushTimeout()
        this._queue = []
    }

    unload(): void {
        if (this._canFlushRequestQueue && !this._canFlushRequestQueue()) {
            this.discard()
            return
        }
        this._clearFlushTimeout()
        const generation = this._discardGeneration
        for (const req of this._takeEventsFirst()) {
            if (
                generation !== this._discardGeneration ||
                (this._canFlushRequestQueue && !this._canFlushRequestQueue())
            ) {
                break
            }
            // A split beacon's fallback can acknowledge only part of the batch. Keep identifiers pending on unload.
            this._sendRequestSafely({ ...req, callback: undefined }, 'sendBeacon')
        }
    }

    /** Sends the queue now instead of at the next interval, with the same retries and callbacks. */
    flush(): void {
        if (this._isPaused) {
            return
        }
        if (this._canFlushRequestQueue && !this._canFlushRequestQueue()) {
            this.discard()
            return
        }
        this._clearFlushTimeout()
        const generation = this._discardGeneration
        for (const req of this._takeEventsFirst()) {
            if (
                generation !== this._discardGeneration ||
                (this._canFlushRequestQueue && !this._canFlushRequestQueue())
            ) {
                break
            }
            // Async gzip may not finish before a hidden page is frozen. Recordings are too large to gzip synchronously.
            this._sendRequestSafely(
                req.timestampMode === 'capture-body' ? { ...req, preferSyncCompression: true } : req
            )
        }
    }

    enable(): void {
        this._isPaused = false
        this._setFlushTimeout()
    }

    private _setFlushTimeout(): void {
        if (this._isPaused) {
            return
        }
        this._flushTimeout = setTimeout(() => {
            this._clearFlushTimeout()
            this._flush()
        }, this._flushTimeoutMs)
    }

    private _flush(): void {
        if (this._canFlushRequestQueue && !this._canFlushRequestQueue()) {
            this.discard()
            return
        }
        if (this._queue.length > 0) {
            const requests = this._formatQueue()
            const generation = this._discardGeneration
            for (const key in requests) {
                if (
                    generation !== this._discardGeneration ||
                    (this._canFlushRequestQueue && !this._canFlushRequestQueue())
                ) {
                    break
                }
                this._sendRequestSafely(requests[key])
            }
        }
    }

    // Events matter more than recordings, which are larger and less likely to fit the shared
    // beacon and keepalive budget. Check timestampMode rather than the URL, which may be
    // absolute or rewritten.
    private _takeEventsFirst(): QueuedRequestWithOptions[] {
        const requests = Object.values(this._formatQueue())
        return [
            ...requests.filter((r) => r.timestampMode === 'capture-body'),
            ...requests.filter((r) => r.timestampMode !== 'capture-body'),
        ]
    }

    private _sendRequestSafely(
        req: QueuedRequestWithOptions,
        transportOverride?: QueuedRequestWithOptions['transport']
    ): void {
        try {
            this._sendRequest(req, transportOverride)
        } catch (error) {
            logger.error(error)
        }
    }

    private _clearFlushTimeout(): void {
        clearTimeout(this._flushTimeout)
        this._flushTimeout = undefined
    }

    private _formatQueue(): Record<string, QueuedRequestWithOptions> {
        const requests: Record<string, QueuedRequestWithOptions> = {}
        const callbacks: Record<string, NonNullable<QueuedRequestWithOptions['callback']>[]> = {}
        each(this._queue, (request: QueuedRequestWithOptions) => {
            const req = request
            const key = ((req ? req.batchKey : null) || req.url) + (req.batchGroup ? `:${req.batchGroup}` : '')
            if (isUndefined(requests[key])) {
                // TODO: What about this -it seems to batch data into an array - do we always want that?
                // Drop notifications are opt-in per request, not inherited from the first event in a batch.
                requests[key] = { ...req, data: [], callback: undefined, fireCallbackOnDrop: undefined }
                callbacks[key] = []
            }

            requests[key].data?.push(req.data)
            if (req.callback) {
                callbacks[key].push(req.callback)
            }
        })

        for (const key in callbacks) {
            const batchCallbacks = callbacks[key]
            if (batchCallbacks.length) {
                requests[key].callback = (response) => {
                    for (const callback of batchCallbacks) {
                        callback(response)
                    }
                }
            }
        }

        this._queue = []
        return requests
    }
}
