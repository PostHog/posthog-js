import { isUndefined } from '@posthog/core'

/**
 * Spaces out retries of something that keeps failing, such as a request to a server that is down.
 *
 * The wait doubles with each failure in a row until it reaches the maximum. Starting at 5 seconds
 * with a maximum of 5 minutes, it goes 5s, 10s, 20s, 40s, 80s, 160s, then 5 minutes every time.
 *
 * Check `isWaiting()` before each try, then call `fail()` if it failed or `reset()` if it worked.
 * Nothing is retried for you: this is for code that already runs again and again, like a poll.
 *
 * @example
 * const backoff = new FailureBackoff<string>(5000, 300000)
 *
 * async function poll() {
 *     if (backoff.isWaiting()) {
 *         return showError(backoff.lastFailure)
 *     }
 *     const response = await load()
 *     if (response.ok) {
 *         backoff.reset()
 *     } else {
 *         backoff.fail(`Could not load, status: ${response.status}`)
 *     }
 * }
 */
export class FailureBackoff<T> {
    /**
     * Whatever the latest `fail()` was given, for example an error message. While `isWaiting()` is
     * true, give this to callers so they know why there is no result.
     *
     * It stays set once the wait is over and is only cleared by `reset()`, so don't use it to decide
     * whether to retry.
     */
    lastFailure: T | undefined
    private _failedAt: number | undefined
    private _failures = 0

    /**
     * @param _baseMs How long to wait after the first failure.
     * @param _maxMs The longest the wait can grow to.
     */
    constructor(
        private readonly _baseMs: number,
        private readonly _maxMs: number
    ) {}

    /** Call after a failed try. Each failure in a row makes the next wait twice as long, up to the maximum. */
    fail(failure: T): void {
        this.lastFailure = failure
        this._failedAt = Date.now()
        this._failures++
    }

    /** Call after a successful try. Ends any wait, and the next failure starts from the shortest one. */
    reset(): void {
        this.lastFailure = undefined
        this._failedAt = undefined
        this._failures = 0
    }

    /**
     * Whether it's still too soon to try again.
     *
     * @param waitMs Wait this long after the latest failure, instead of the doubling wait.
     */
    isWaiting(waitMs = Math.min(this._baseMs * 2 ** (this._failures - 1), this._maxMs)): boolean {
        if (isUndefined(this._failedAt)) {
            return false
        }
        const sinceFailure = Date.now() - this._failedAt
        // This is negative if the computer's clock was set back. Allow a retry then, or we'd wait until
        // the clock caught up, which could take hours.
        return sinceFailure >= 0 && sinceFailure < waitMs
    }
}
