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

    constructor(
        sendRequest: (req: QueuedRequestWithOptions, transportOverride?: QueuedRequestWithOptions['transport']) => void,
        config?: RequestQueueConfig
    ) {
        this._flushTimeoutMs = clampToRange(
            config?.flush_interval_ms || DEFAULT_FLUSH_INTERVAL_MS,
            250,
            5000,
            logger.createLogger('flush interval'),
            DEFAULT_FLUSH_INTERVAL_MS
        )
        this._sendRequest = sendRequest
    }

    enqueue(req: QueuedRequestWithOptions): void {
        this._queue.push(req)

        if (!this._flushTimeout) {
            this._setFlushTimeout()
        }
    }

    unload(): void {
        this._clearFlushTimeout()
        const requests = this._queue.length > 0 ? this._formatQueue() : {}
        const requestValues = Object.values(requests)

        // Always force events to be sent before recordings, as events are more important, and recordings are bigger and thus less likely to arrive
        const sortedRequests = [
            ...requestValues.filter((r) => r.url.indexOf('/e') === 0),
            ...requestValues.filter((r) => r.url.indexOf('/e') !== 0),
        ]
        sortedRequests.map((req) => {
            // A split beacon's fallback can acknowledge only part of the batch. Keep identifiers pending on unload.
            this._sendRequestSafely({ ...req, callback: undefined }, 'sendBeacon')
        })
    }

    /**
     * Sends everything queued right now, without waiting for the flush interval, and
     * resolves once each batch's send attempt is over. An empty queue resolves without
     * sending anything. Unlike `unload()` the queue keeps running afterwards: the flush
     * timer is re-armed by the next `enqueue()`.
     */
    flush(): Promise<void> {
        this._clearFlushTimeout()

        if (this._queue.length === 0) {
            return Promise.resolve()
        }

        const requests = this._formatQueue()
        const sends = Object.keys(requests).map((key) => {
            // The public flush() is promise-based, like the other lifecycle methods.
            // oxlint-disable-next-line compat/compat
            return new Promise<void>((resolve) => {
                let settled = false
                // A retried request settles once per attempt; the flush only waits for the first.
                const onSettled = () => {
                    if (!settled) {
                        settled = true
                        resolve()
                    }
                }
                try {
                    this._sendRequest({ ...requests[key], onSettled })
                } catch (error) {
                    // A transport that throws before it settles must not leave the flush pending.
                    logger.error(error)
                    onSettled()
                }
            })
        })

        // oxlint-disable-next-line compat/compat
        return Promise.all(sends).then(() => undefined)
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
        if (this._queue.length > 0) {
            const requests = this._formatQueue()
            for (const key in requests) {
                this._sendRequestSafely(requests[key])
            }
        }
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
