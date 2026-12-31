import type { EventBuffer, QueueEntry } from '../admission/event-buffer'

export interface LaneDeliveryContext<S = unknown> {
    readonly signal: AbortSignal | undefined
    readonly attempt: number
    readonly state: S | undefined
    canContinue(): boolean
}

export interface LaneDeliveryResult<E, S = unknown> {
    readonly retry?: readonly E[] | undefined
    /** Number of untouched trailing events from `events` deferred to a subsequent batch. */
    readonly deferred?: number | undefined
    readonly delayMs?: number | undefined
    readonly state?: S | undefined
    readonly exhausted?: boolean | undefined
}

export interface LaneDelivery<E, S = unknown> {
    readonly batchSize?: number
    readonly flushAt?: number
    readonly flushInterval?: number
    readonly maxAttempts?: number
    canDeliver?(): boolean
    deliver(events: readonly E[], context: LaneDeliveryContext<S>): Promise<LaneDeliveryResult<E, S> | void>
    teardown?(events: readonly E[], maxBytes: number): void
}

interface RetryBatch<S> {
    readonly startId: number
    readonly endId: number
    readonly count: number
    readonly attempt: number
    nextAt: number
    readonly state: S | undefined
    readonly epoch: number
}

type FlushWaiter = [target: number, epoch: number, resolve: () => void]

const clampInt = (value: number | undefined, fallback: number, min: number): number =>
    Math.max(min, Math.floor(Number.isFinite(value) ? value! : fallback))

/** Delivery scheduling, per-batch retry backoff, and finite flush barriers for an existing event buffer. */
export class Lane<E, S = unknown> {
    private readonly _flushWaiters: FlushWaiter[] = []
    private _delivery: LaneDelivery<E, S> | undefined
    private _drain: Promise<void> | undefined
    private _abort: AbortController | undefined
    private _timer: ReturnType<typeof globalThis.setTimeout> | undefined
    private _retryBatch: RetryBatch<S> | undefined
    private _deferredEndId: number | undefined
    private _retryBlocked = false
    private _settledId = 0
    private _driveEpoch = 0
    private _activeEpoch = 0
    private _forceTarget: number | undefined
    /** The last event an immediate flush covered; it survives one failed drain until those events are attempted. */
    private _immediateTarget: number | undefined

    constructor(
        private readonly _buffer: EventBuffer<E>,
        private readonly _onError: (error: unknown) => void = () => {},
        private readonly _onAvailable: () => void = () => {}
    ) {
        _buffer.onChange = (change) => {
            if (change === 'enqueue') {
                if (
                    !this._syncRetryBatch() &&
                    this._retryBlocked &&
                    _buffer._queue.length >= clampInt(this._delivery?.flushAt, 1, 1)
                ) {
                    this._retryBlocked = false
                }
                this._schedule()
            } else if (change === 'purge') {
                this._retryBatch = undefined
                this._deferredEndId = undefined
                this._retryBlocked = false
                this._forceTarget = undefined
                this._immediateTarget = undefined
                this._clearTimer()
                this._abort?.abort()
            } else {
                const hadRetry = this._retryBatch !== undefined
                this._syncRetryBatch()
                this._updateSettled()
                if (_buffer._queue.length === 0) {
                    this._clearTimer()
                } else if (hadRetry && !this._retryBatch) {
                    this._schedule()
                }
                if (change === 'cleared') {
                    this._resolveFlushWaiters(true)
                }
            }
        }
    }

    attach(delivery: LaneDelivery<E, S>): void {
        if (this._buffer._disposed) {
            throw new Error('The lane is disposed')
        }
        if (this._delivery) {
            throw new Error('A delivery policy is already installed')
        }
        this._delivery = delivery
        this._retryBatch = undefined
        this._deferredEndId = undefined
        this._retryBlocked = false
        this._schedule()
    }

    /**
     * Drives delivery through the events queued now. With `immediate`, one more drain is forced if an earlier batch
     * exhausts its retries before those events are attempted; behind a full batch of older events, they can still wait
     * for the next drain.
     */
    flush(immediate = false): Promise<void> {
        const now = this._buffer._now()
        this._buffer._expireQueue(now)
        const retry = this._syncRetryBatch()
        const attached = this._delivery
        const target = this._buffer._nextId
        // An immediate target outlasts unavailability, so the next drive (such as on reconnect) reaches it.
        if (immediate) {
            this._immediateTarget = target
            this._forceTarget = Math.max(this._forceTarget ?? 0, target)
        }
        if (
            !attached ||
            (!this._buffer._activeEntries && this._buffer._queue.length === 0) ||
            !(attached.canDeliver?.() ?? true)
        ) {
            return Promise.resolve()
        }

        this._forceTarget = Math.max(this._forceTarget ?? 0, target)
        let epoch: number
        if (retry && retry.nextAt > now) {
            if (!this._drain) this._armTimer(attached)
            epoch = retry.epoch
        } else {
            this._retryBlocked = false
            this._clearTimer()
            epoch = this._drain ? this._activeEpoch : this._beginDrive(true)
        }
        if (!epoch) {
            return Promise.resolve()
        }
        return new Promise((resolve) => {
            this._flushWaiters.push([target, epoch, resolve])
            this._resolveFlushWaiters(false)
        })
    }

    /** Pauses scheduled work while preserving active, retrying, and queued accounting. */
    pause(): void {
        this._clearTimer()
        if (!this._drain && this._delivery && !(this._delivery.canDeliver?.() ?? true)) {
            this._resolveFlushWaiters(true)
        }
    }

    /** Redrives retained work after a connectivity transition. */
    retryNow(): void {
        this._buffer._expireQueue(this._buffer._now())
        const retry = this._syncRetryBatch()
        if (this._buffer._disposed || this._buffer._queue.length === 0) {
            this._clearTimer()
            return
        }
        this._retryBlocked = false
        if (retry) retry.nextAt = 0
        this._clearTimer()
        if (!this._drain) {
            this._beginDrive(true)
        }
    }

    /** Synchronously initiates best-effort teardown delivery without mutating retained work. */
    teardown(maxBytes: number): void {
        this._buffer._expireQueue(this._buffer._now())
        this._syncRetryBatch()
        const attached = this._delivery
        if (this._buffer._disposed || !attached?.teardown || !(attached.canDeliver?.() ?? true)) {
            return
        }
        const entries = [...(this._buffer._activeEntries ?? []), ...this._buffer._queue]
        if (entries.length === 0) {
            return
        }
        try {
            attached.teardown(
                entries.map((entry) => entry[1]),
                clampInt(maxBytes, 0, 0)
            )
        } catch (error) {
            this._onError(error)
        }
    }

    async dispose(): Promise<void> {
        if (this._buffer._disposed) {
            return
        }
        this._delivery = undefined
        this._buffer.dispose()
        await this._drain
    }

    private _syncRetryBatch(): RetryBatch<S> | undefined {
        const retry = this._retryBatch
        if (!retry) return undefined
        const head = this._buffer._queue[0]
        if (!head || head[0] !== retry.startId || this._buffer._queue[retry.count - 1]?.[0] !== retry.endId) {
            this._retryBatch = undefined
            this._clearTimer()
            return undefined
        }
        return retry
    }

    private _clearTimer(): void {
        if (this._timer !== undefined) {
            globalThis.clearTimeout(this._timer)
            this._timer = undefined
        }
    }

    private _trimQueue(): void {
        let remove = 0
        let bytes = this._buffer._queuedBytes
        while (
            remove < this._buffer._queue.length &&
            (this._buffer._queue.length - remove > this._buffer._capacity || bytes > this._buffer._maxBytes)
        ) {
            bytes -= this._buffer._queue[remove]![2]
            remove++
        }
        if (remove > 0) {
            const entries = this._buffer._queue.splice(0, remove)
            this._buffer._queuedBytes = bytes
            this._buffer._drop(entries, 'overflow')
        }
    }

    private _updateSettled(): void {
        const activeId = this._buffer._activeEntries?.[0]?.[0]
        const queuedId = this._buffer._queue[0]?.[0]
        const firstPending =
            activeId === undefined ? queuedId : queuedId === undefined ? activeId : Math.min(activeId, queuedId)
        this._settledId = firstPending === undefined ? this._buffer._nextId : firstPending - 1
        if (this._forceTarget !== undefined && this._settledId >= this._forceTarget) {
            this._forceTarget = undefined
        }
        if (this._immediateTarget !== undefined && this._settledId >= this._immediateTarget) {
            this._immediateTarget = undefined
        }
        if (this._deferredEndId !== undefined && this._settledId >= this._deferredEndId) {
            this._deferredEndId = undefined
        }
        if (!this._drain) {
            this._resolveFlushWaiters(false)
        }
    }

    private _resolveFlushWaiters(force: boolean): void {
        for (let index = this._flushWaiters.length - 1; index >= 0; index--) {
            const [target, epoch, resolve] = this._flushWaiters[index]!
            let complete = force
            if (!complete) {
                const active = this._buffer._activeEntries?.[0]
                if (active && active[0] <= target) {
                    complete = false
                } else {
                    const queued = this._buffer._queue[0]
                    complete = !queued || queued[0] > target || queued[4] >= epoch
                }
            }
            if (complete) {
                this._flushWaiters.splice(index, 1)
                resolve()
            }
        }
    }

    private _armTimer(attached: LaneDelivery<E, S>): void {
        if (
            this._timer !== undefined ||
            this._buffer._disposed ||
            this._buffer._queue.length === 0 ||
            !(attached.canDeliver?.() ?? true)
        ) {
            return
        }
        const retry = this._syncRetryBatch()
        const interval = clampInt(attached.flushInterval, 0, 0)
        const head = this._buffer._queue[0]!
        const dueAt = retry ? retry.nextAt : interval > 0 ? head[5] || head[3] + interval : -1
        if (dueAt < 0) return
        const generation = this._buffer._generation
        this._timer = globalThis.setTimeout(
            () => {
                this._timer = undefined
                if (this._buffer._disposed || this._delivery !== attached || this._buffer._generation !== generation) {
                    return
                }
                if (attached.canDeliver?.() ?? true) {
                    this._retryBlocked = false
                    this._beginDrive(true)
                } else {
                    this._resolveFlushWaiters(true)
                }
            },
            Math.max(0, dueAt - this._buffer._now())
        )
    }

    private _schedule(): void {
        const now = this._buffer._now()
        this._buffer._expireQueue(now)
        const retry = this._syncRetryBatch()
        const attached = this._delivery
        if (this._buffer._disposed || this._drain || !attached || this._buffer._queue.length === 0) {
            if (this._buffer._queue.length === 0) this._clearTimer()
            return
        }
        if (!(attached.canDeliver?.() ?? true)) {
            this._clearTimer()
            this._resolveFlushWaiters(true)
            return
        }
        const head = this._buffer._queue[0]!
        const ready = retry
            ? retry.nextAt <= now
            : (this._forceTarget !== undefined &&
                  head[0] <= this._forceTarget &&
                  !(this._retryBlocked && head[5] > now)) ||
              (!this._retryBlocked &&
                  ((this._deferredEndId !== undefined && head[0] <= this._deferredEndId) ||
                      this._buffer._queue.length >= clampInt(attached.flushAt, 1, 1)))
        if (ready) {
            this._clearTimer()
            this._beginDrive(Boolean(retry))
        } else {
            this._armTimer(attached)
        }
    }

    private _beginDrive(allowOne: boolean): number {
        const attached = this._delivery
        if (
            this._buffer._disposed ||
            this._drain ||
            !attached ||
            this._buffer._queue.length === 0 ||
            !(attached.canDeliver?.() ?? true)
        ) {
            return 0
        }
        const epoch = ++this._driveEpoch
        const generation = this._buffer._generation
        const controller = typeof globalThis.AbortController === 'function' ? new AbortController() : undefined
        this._abort = controller
        this._activeEpoch = epoch
        const canContinue = (): boolean =>
            !this._buffer._disposed &&
            this._delivery === attached &&
            this._buffer._generation === generation &&
            !(controller?.signal.aborted ?? false)

        this._drain = Promise.resolve()
            .then(async () => {
                let first = true
                while (canContinue() && (attached.canDeliver?.() ?? true)) {
                    const now = this._buffer._now()
                    this._buffer._expireQueue(now)
                    const retry = this._syncRetryBatch()

                    let count: number
                    let attempt = 1
                    let state: S | undefined
                    let retryOriginEpoch = epoch
                    if (retry) {
                        if (retry.nextAt > now) break
                        count = retry.count
                        this._retryBatch = undefined
                        attempt = retry.attempt + 1
                        state = retry.state
                        retryOriginEpoch = retry.epoch
                    } else {
                        const head = this._buffer._queue[0]
                        if (!head || head[4] >= epoch) break
                        const forced = this._forceTarget !== undefined && head[0] <= this._forceTarget
                        const deferred =
                            !this._retryBlocked && this._deferredEndId !== undefined && head[0] <= this._deferredEndId
                        const threshold =
                            !this._retryBlocked && this._buffer._queue.length >= clampInt(attached.flushAt, 1, 1)
                        if (!forced && !deferred && !threshold && !(first && allowOne)) break

                        count =
                            attached.batchSize === undefined
                                ? this._buffer._queue.length
                                : clampInt(attached.batchSize, 1, 1)
                        if (forced && this._forceTarget !== undefined) {
                            let throughTarget = 0
                            while (
                                throughTarget < this._buffer._queue.length &&
                                this._buffer._queue[throughTarget]![0] <= this._forceTarget
                            ) {
                                throughTarget++
                            }
                            count = Math.min(count, Math.max(throughTarget, 1))
                        }
                    }
                    first = false

                    const entries = this._buffer._takeQueue(count)
                    if (entries.length === 0) break
                    this._buffer._activeEntries = entries
                    this._buffer._activeBytes = entries.reduce((total, entry) => total + entry[2], 0)
                    let result: LaneDeliveryResult<E, S> | undefined
                    let deliveryFailed = false
                    try {
                        result =
                            (await attached.deliver(
                                entries.map((entry) => entry[1]),
                                { signal: controller?.signal, attempt, state, canContinue }
                            )) || undefined
                    } catch (error) {
                        deliveryFailed = true
                        result = { retry: entries.map((entry) => entry[1]) }
                        this._onError(error)
                    }

                    const deferredCount = Math.min(Math.max(0, entries.length - 1), clampInt(result?.deferred, 0, 0))
                    const attempted = deferredCount > 0 ? entries.slice(0, entries.length - deferredCount) : entries
                    const deferredEntries = deferredCount > 0 ? entries.slice(attempted.length) : []
                    let retryEntries: QueueEntry<E>[] = []
                    if (Array.isArray(result?.retry)) {
                        const selected: QueueEntry<E>[] = []
                        const length = Math.min(result.retry.length, attempted.length)
                        for (let index = 0; index < length; index++) {
                            const retryEvent = result.retry[index]
                            const entry = attempted.find(
                                (candidate) => candidate[1] === retryEvent && !selected.includes(candidate)
                            )
                            if (entry) selected.push(entry)
                        }
                        retryEntries = attempted.filter((entry) => selected.includes(entry))
                    } else if (deliveryFailed) {
                        retryEntries = attempted
                    }

                    this._buffer._activeEntries = undefined
                    this._buffer._activeBytes = 0
                    let retainedRetryCount = 0
                    if ((retryEntries.length > 0 || deferredEntries.length > 0) && canContinue()) {
                        const doneAt = this._buffer._now()
                        const retainedRetry: QueueEntry<E>[] = []
                        const retainedDeferred: QueueEntry<E>[] = []
                        let expired = 0
                        for (const entry of retryEntries) {
                            if (this._buffer._isExpired(entry, doneAt)) expired++
                            else retainedRetry.push(entry)
                        }
                        for (const entry of deferredEntries) {
                            if (this._buffer._isExpired(entry, doneAt)) expired++
                            else retainedDeferred.push(entry)
                        }
                        const completionGeneration = this._buffer._generation
                        const restored = [...retainedRetry, ...retainedDeferred]
                        if (restored.length > 0) {
                            this._buffer._queue.unshift(...restored)
                            this._buffer._queuedBytes += restored.reduce((total, entry) => total + entry[2], 0)
                        }
                        if (expired > 0) {
                            this._buffer._reportDrop(expired, 'expired')
                        }
                        if (completionGeneration === this._buffer._generation) {
                            if (retainedDeferred.length > 0) {
                                this._deferredEndId = Math.max(
                                    this._deferredEndId ?? 0,
                                    retainedDeferred[retainedDeferred.length - 1]![0]
                                )
                            }
                            retainedRetryCount = retainedRetry.length
                            if (retainedRetryCount > 0) {
                                const interval = clampInt(attached.flushInterval, 0, 0)
                                if (
                                    retainedRetryCount === retryEntries.length &&
                                    attempt < clampInt(attached.maxAttempts, 1, 1) &&
                                    !result?.exhausted
                                ) {
                                    this._retryBatch = {
                                        startId: retainedRetry[0]![0],
                                        endId: retainedRetry[retainedRetryCount - 1]![0],
                                        count: retainedRetryCount,
                                        attempt,
                                        nextAt: doneAt + clampInt(result?.delayMs, interval, 0),
                                        state: result?.state,
                                        epoch: retryOriginEpoch,
                                    }
                                    this._trimQueue()
                                    this._syncRetryBatch()
                                } else {
                                    const retryAfter =
                                        doneAt +
                                        (interval > 0 ? Math.max(interval, clampInt(result?.delayMs, 0, 0)) : 0)
                                    for (const entry of retainedRetry) {
                                        entry[4] = epoch
                                        entry[5] = retryAfter
                                    }
                                    this._trimQueue()
                                    this._retryBlocked = true
                                    const immediateTarget = this._immediateTarget
                                    this._immediateTarget = undefined
                                    this._forceTarget =
                                        immediateTarget !== undefined &&
                                        this._buffer._queue.some((e) => e[0] <= immediateTarget && e[4] === 0)
                                            ? immediateTarget
                                            : undefined
                                }
                            } else if (retainedDeferred.length > 0) {
                                this._trimQueue()
                            }
                            this._updateSettled()
                        }
                    } else {
                        this._updateSettled()
                    }
                    this._onAvailable()
                    if (retainedRetryCount > 0) break
                    this._resolveFlushWaiters(false)
                }
            })
            .finally(() => {
                if (this._abort === controller) this._abort = undefined
                this._activeEpoch = 0
                this._drain = undefined
                this._resolveFlushWaiters(false)
                if (!this._delivery) {
                    this._forceTarget = undefined
                    this._resolveFlushWaiters(true)
                }
                this._schedule()
            })
        return epoch
    }
}
