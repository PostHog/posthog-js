import type { ExceptionRateLimiterConfig } from '@posthog/types'
import { Logger } from '../types'
import { clampToRange } from './number-utils'

type Bucket = { tokens: number; lastAccess: number }
const ONE_DAY_IN_MS = 86400000

export const DEFAULT_EXCEPTION_RATE_LIMITER_REFILL_RATE = 1
export const DEFAULT_EXCEPTION_RATE_LIMITER_BUCKET_SIZE = 10

/**
 * Resolves the error tracking rate limiter's `refillRate` and `bucketSize` from SDK config,
 * applying the shared defaults. The deprecated double-underscore options are honoured as a
 * fallback so existing browser SDK configs keep working after the rename.
 */
export function resolveExceptionRateLimiterConfig(
  config: ExceptionRateLimiterConfig & {
    /** @deprecated use exceptionRateLimiterRefillRate */
    __exceptionRateLimiterRefillRate?: number
    /** @deprecated use exceptionRateLimiterBucketSize */
    __exceptionRateLimiterBucketSize?: number
  } = {}
): { refillRate: number; bucketSize: number } {
  return {
    refillRate:
      config.exceptionRateLimiterRefillRate ??
      config.__exceptionRateLimiterRefillRate ??
      DEFAULT_EXCEPTION_RATE_LIMITER_REFILL_RATE,
    bucketSize:
      config.exceptionRateLimiterBucketSize ??
      config.__exceptionRateLimiterBucketSize ??
      DEFAULT_EXCEPTION_RATE_LIMITER_BUCKET_SIZE,
  }
}

export class BucketedRateLimiter<T extends string | number> {
  private _bucketSize: number
  private _refillRate: number
  private _refillInterval: number
  private _maxBuckets: number
  private _onBucketRateLimited?: (key: T) => void
  // A Map, because a key can come from an exception's name, and a key such as `__proto__` on a plain object would
  // reach Object.prototype.
  private _buckets = new Map<string, Bucket>()
  // The bucket the keys past `maxBuckets` share.
  private _overflow: Bucket | undefined
  private _lastRemoval = -Infinity

  constructor(options: {
    bucketSize: number
    refillRate: number
    refillInterval: number
    /**
     * The most keys with a bucket of their own, for keys that callers can choose, such as the names of the exceptions
     * a server throws. Keys past it share one bucket. No limit by default.
     */
    maxBuckets?: number
    _logger: Logger
    _onBucketRateLimited?: (key: T) => void
  }) {
    this._onBucketRateLimited = options._onBucketRateLimited
    this._bucketSize = clampToRange(options.bucketSize, 0, 100, options._logger)
    this._refillRate = clampToRange(options.refillRate, 0, this._bucketSize, options._logger)
    this._refillInterval = clampToRange(options.refillInterval, 0, ONE_DAY_IN_MS, options._logger)
    this._maxBuckets = options.maxBuckets ?? Infinity
  }

  private _applyRefill(bucket: Bucket, now: number): void {
    // The clock moved back. Without this, the bucket wouldn't refill until the clock passes `lastAccess` again.
    if (now < bucket.lastAccess) {
      bucket.lastAccess = now
    }

    const elapsedMs = now - bucket.lastAccess
    const refillIntervals = Math.floor(elapsedMs / this._refillInterval)

    if (refillIntervals > 0) {
      const tokensToAdd = refillIntervals * this._refillRate
      bucket.tokens = Math.min(bucket.tokens + tokensToAdd, this._bucketSize)
      bucket.lastAccess = bucket.lastAccess + refillIntervals * this._refillInterval
    }
  }

  // A bucket that has refilled completely limits like a new one, so removing it loses nothing. The pass looks at every
  // bucket, so it runs at most once per refill interval.
  private _removeRefilledBuckets(now: number): void {
    if (now >= this._lastRemoval && now - this._lastRemoval < this._refillInterval) {
      return
    }
    this._lastRemoval = now
    for (const [key, bucket] of this._buckets) {
      this._applyRefill(bucket, now)
      if (bucket.tokens === this._bucketSize) {
        this._buckets.delete(key)
      }
    }
  }

  private _getBucket(key: string, now: number): Bucket {
    let bucket = this._buckets.get(key)
    if (!bucket) {
      if (this._buckets.size >= this._maxBuckets) {
        this._removeRefilledBuckets(now)
      }
      if (this._buckets.size >= this._maxBuckets) {
        this._overflow ??= { tokens: this._bucketSize, lastAccess: now }
        bucket = this._overflow
      } else {
        bucket = { tokens: this._bucketSize, lastAccess: now }
        this._buckets.set(key, bucket)
      }
    }
    this._applyRefill(bucket, now)
    return bucket
  }

  public consumeRateLimit(key: T): boolean {
    const bucket = this._getBucket(String(key), Date.now())

    if (bucket.tokens === 0) {
      return true
    }

    bucket.tokens--

    if (bucket.tokens === 0) {
      this._onBucketRateLimited?.(key)
    }

    return bucket.tokens === 0
  }

  public stop(): void {
    this._buckets.clear()
    this._overflow = undefined
    this._lastRemoval = -Infinity
  }
}
