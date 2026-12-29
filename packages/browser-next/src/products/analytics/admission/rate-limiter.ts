export interface ClientRateLimitResult {
    allowed: boolean
    reportDropped?: number
}

/** Compact in-memory token bucket that prevents runaway capture loops. */
export class ClientRateLimiter {
    private _tokens: number
    private _last = 0
    private _initialized = false
    private _limited = false
    private _unreportedDropped = 0

    constructor(
        private readonly _eventsPerSecond = 10,
        private readonly _burst = 100,
        // The system clock can move backward, which would pause refill until it catches up.
        private readonly _clock: () => number = () => globalThis.performance?.now?.() ?? Date.now()
    ) {
        this._tokens = Math.max(1, _burst)
    }

    consume(): ClientRateLimitResult {
        const now = this._now()
        this._tokens = this._tokensAt(now)
        this._last = this._initialized ? Math.max(this._last, now) : now
        this._initialized = true

        if (this._tokens >= 1) {
            this._tokens = Math.max(0, this._tokens - 1)
            this._limited = false
            return { allowed: true }
        }

        this._unreportedDropped++
        const reportDropped = this._limited ? undefined : this._unreportedDropped
        this._limited = true
        return { allowed: false, ...(reportDropped === undefined ? {} : { reportDropped }) }
    }

    /** Whether `consume()` refuses a token now. It changes no state. */
    get wouldLimit(): boolean {
        return this._tokensAt(this._now()) < 1
    }

    /** Whether the last consumed token was refused. */
    get limited(): boolean {
        return this._limited
    }

    reported(): void {
        this._unreportedDropped = 0
    }

    private _tokensAt(now: number): number {
        if (!this._initialized) {
            return this._tokens
        }
        const elapsed = Math.max(0, now - this._last)
        return Math.min(this._burst, this._tokens + (elapsed / 1_000) * this._eventsPerSecond)
    }

    private _now(): number {
        try {
            const value = this._clock()
            return Number.isFinite(value) ? Math.max(0, value) : this._last
        } catch {
            return this._last
        }
    }
}
