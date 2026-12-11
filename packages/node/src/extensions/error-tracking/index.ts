import {
  capturePendingExceptions,
  claimExplicitCapture,
  claimIntegrationAutocapture,
  releaseIntegrationAutocapture,
  wasAutocaptured,
  startExceptionAutocapture,
} from './autocapture'
import type { AutocaptureClient } from './autocapture'
import { PostHogBackendClient, type RuntimeExceptionCapture } from '@/client'
import type { ContextData } from '../context/types'
import { snapshotEventContext } from '../context/event-context'
import { isObject, safeJsonStringify } from '@posthog/core'
import { EventMessage, PostHogOptions } from '@/types'
import type { Logger } from '@posthog/core'
import { BucketedRateLimiter, resolveExceptionRateLimiterConfig } from '@posthog/core'
import { ErrorTracking as CoreErrorTracking } from '@posthog/core'

const SHUTDOWN_TIMEOUT = 2000
// The rate limiter keeps a bucket for each exception type until shutdown, and a server's exceptions can take their
// names from requests. So it keeps at most this many types, and types longer than this share one bucket.
const MAX_RATE_LIMITED_TYPES = 1000
const MAX_RATE_LIMITED_TYPE_LENGTH = 200
const LONG_TYPE_KEY = '$long_exception_type'
// Request errors also share one bucket, so types that change on every request still admit a burst of 99, then 100
// per refill interval, however many types there are.
const REQUEST_ERRORS_BUCKET_SIZE = 100
const ALL_REQUEST_ERRORS_KEY = '$request_errors'

// Copy custom JSON containers only: null array entries and native values keep their meaning.
function withoutNullObjectProperties(value: any): any {
  const copies = new WeakMap<object, any>()
  const pending: { source: Record<string, any>; target: Record<string, any>; array: boolean }[] = []
  const copyValue = (source: any, inArray = false): any => {
    if (
      !Array.isArray(source) &&
      (source === null ||
        typeof source !== 'object' ||
        (Object.getPrototypeOf(source) !== Object.prototype && Object.getPrototypeOf(source) !== null))
    )
      return source
    if (copies.has(source)) return copies.get(source)
    const toJSON = source.toJSON
    if (typeof toJSON === 'function') {
      // Let serialization choose the key and call the original receiver. Its backing
      // properties may be unreadable; clean only the representation the hook returns.
      return {
        toJSON(key: string) {
          const representation = JSON.parse(safeJsonStringify({ [key]: { toJSON: toJSON.bind(source) } }))[key]
          if (representation === null && !inArray) return undefined
          return withoutNullObjectProperties(representation)
        },
      }
    }
    const array = Array.isArray(source)
    const target: any = array ? new Array(source.length) : {}
    copies.set(source, target)
    pending.push({ source, target, array })
    return target
  }
  const root = copyValue(value)
  while (pending.length) {
    const { source, target, array } = pending.pop()!
    // The allocated array snapshots length before source getters can extend it.
    const keys = array ? Array.prototype.keys.call(target) : Object.keys(source)
    for (const key of keys) {
      if (array && !(key in source)) continue
      const entry = source[key]
      if (entry !== null || array) {
        Object.defineProperty(target, key, {
          value: copyValue(entry, array),
          enumerable: true,
          configurable: true,
          writable: true,
        })
      }
    }
  }
  return root
}

function isReservedExceptionProperty(key: string): boolean {
  return (
    (key.startsWith('$exception_') && key !== '$exception_fingerprint') ||
    key === '$debug_images' ||
    key === '$cymbal_errors'
  )
}

/**
 * The `$exception_level` values a caller may set (sdk-specs `exception-event-metadata`), read
 * case-insensitively with the same aliases as posthog-python. Any other value keeps the default.
 */
const EXCEPTION_LEVELS: ReadonlyMap<string, CoreErrorTracking.SeverityLevel> = new Map([
  ['fatal', 'fatal'],
  ['critical', 'fatal'],
  ['alert', 'fatal'],
  ['emergency', 'fatal'],
  ['error', 'error'],
  ['warning', 'warning'],
  ['warn', 'warning'],
  ['log', 'log'],
  ['notice', 'info'],
  ['info', 'info'],
  ['trace', 'debug'],
  ['debug', 'debug'],
])

export default class ErrorTracking {
  private client: PostHogBackendClient
  private _exceptionAutocaptureEnabled: boolean
  private _rateLimiter: BucketedRateLimiter<string>
  // For errors caught while handling a request. Their names can come from the request, so they get buckets of their
  // own, and request traffic never uses up the buckets that process errors need.
  private _requestRateLimiter: BucketedRateLimiter<string>
  private _allRequestErrorsLimiter: BucketedRateLimiter<string>
  private _logger: Logger
  private _autocaptureClient?: AutocaptureClient
  private _stopAutocapture?: () => void
  private _runtimeCapture?: RuntimeExceptionCapture

  constructor(client: PostHogBackendClient, options: PostHogOptions, _logger: Logger) {
    this.client = client
    this._exceptionAutocaptureEnabled = options.enableExceptionAutocapture || false
    this._logger = _logger

    // Burst protection is scoped PER EXCEPTION TYPE: the rate limiter is keyed by exception type
    // (see `consumeRateLimit` below), so each distinct type gets its own fresh token bucket, up to
    // MAX_RATE_LIMITED_TYPES of them. Types past those, and very long types, share one bucket.
    // Request errors also share a bucket across all their types; otherwise there is no aggregate cap
    // across types — a burst of process errors made up of many distinct types is not throttled in
    // total, only per individual type.
    //
    // By default each exception type captures ten exceptions before being rate limited, then
    // refills at a rate of one token / 10 second period (e.g. captures 1 rate-limited exception of
    // that type every 10 seconds until the burst ends). The bucket size and refill rate can be
    // tuned via the `exceptionRateLimiterBucketSize` and `exceptionRateLimiterRefillRate`
    // options. Errors caught for a request have the same limits in buckets of their own.
    const createRateLimiter = (): BucketedRateLimiter<string> =>
      new BucketedRateLimiter({
        ...resolveExceptionRateLimiterConfig(options),
        refillInterval: 10000, // ten seconds in milliseconds
        maxBuckets: MAX_RATE_LIMITED_TYPES,
        _logger: this._logger,
      })
    this._rateLimiter = createRateLimiter()
    this._requestRateLimiter = createRateLimiter()
    this._allRequestErrorsLimiter = new BucketedRateLimiter({
      bucketSize: REQUEST_ERRORS_BUCKET_SIZE,
      refillRate: REQUEST_ERRORS_BUCKET_SIZE,
      refillInterval: 10000,
      _logger: this._logger,
    })

    this.startAutocaptureIfEnabled()
  }

  static isPreviouslyCapturedError(x: unknown): boolean {
    return isObject(x) && '__posthog_previously_captured_error' in x && x.__posthog_previously_captured_error === true
  }

  static prepareEventProperties(
    properties: NonNullable<EventMessage['properties']>
  ): NonNullable<EventMessage['properties']> {
    const entries = Object.entries(properties)
    return {
      ...Object.fromEntries(entries.filter(([key]) => isReservedExceptionProperty(key))),
      ...withoutNullObjectProperties(Object.fromEntries(entries.filter(([key]) => !isReservedExceptionProperty(key)))),
    }
  }

  static async buildEventMessage(
    builder: CoreErrorTracking.ErrorPropertiesBuilder,
    error: unknown,
    hint: CoreErrorTracking.EventHint,
    distinctId?: string,
    additionalProperties?: Record<string | number, any>,
    level?: CoreErrorTracking.SeverityLevel,
    context?: ContextData
  ): Promise<EventMessage> {
    const applyContextSnapshot = snapshotEventContext(context)
    return ErrorTracking.completeEventMessage(
      builder,
      builder.buildFromUnknown(error, hint),
      applyContextSnapshot,
      distinctId,
      additionalProperties,
      level
    )
  }

  /**
   * Builds the event as `buildEventMessage` does, but once the error is parsed, `admit` decides from the exception
   * properties whether to build it at all, before the frames are enriched. Resolves to undefined when `admit` says no.
   */
  static async buildAdmittedEventMessage(
    admit: (exception: CoreErrorTracking.ErrorProperties) => boolean,
    builder: CoreErrorTracking.ErrorPropertiesBuilder,
    error: unknown,
    hint: CoreErrorTracking.EventHint,
    distinctId?: string,
    additionalProperties?: Record<string | number, any>,
    context?: ContextData
  ): Promise<EventMessage | undefined> {
    const applyContextSnapshot = snapshotEventContext(context)
    const exceptionProperties = builder.buildFromUnknown(error, hint)
    if (!admit(exceptionProperties)) {
      return undefined
    }
    return ErrorTracking.completeEventMessage(
      builder,
      exceptionProperties,
      applyContextSnapshot,
      distinctId,
      additionalProperties
    )
  }

  private static async completeEventMessage(
    builder: CoreErrorTracking.ErrorPropertiesBuilder,
    exceptionProperties: CoreErrorTracking.ErrorProperties,
    applyContextSnapshot: (event: EventMessage) => EventMessage,
    distinctId?: string,
    additionalProperties?: Record<string | number, any>,
    level?: CoreErrorTracking.SeverityLevel
  ): Promise<EventMessage> {
    const properties: NonNullable<EventMessage['properties']> = Object.fromEntries(
      Object.keys(additionalProperties ?? {})
        .filter((key) => !isReservedExceptionProperty(key))
        .map((key) => [key, additionalProperties![key]])
    )

    exceptionProperties.$exception_list = await builder.modifyFrames(exceptionProperties.$exception_list)
    const exceptionLevel = typeof level === 'string' ? EXCEPTION_LEVELS.get(level.toLowerCase()) : undefined
    if (exceptionLevel !== undefined) {
      exceptionProperties.$exception_level = exceptionLevel
    }

    return applyContextSnapshot({
      event: '$exception',
      // The client resolves a missing id: the context id, else a personless id.
      distinctId: distinctId,
      properties: {
        ...exceptionProperties,
        ...properties,
      },
      _originatedFromCaptureException: true,
    })
  }

  // Clients with the same project token and host send to the same project.
  private get destinationKey(): string {
    return `${this.client.apiKey}@${this.client.host}`
  }

  private startAutocaptureIfEnabled(): void {
    if (this.isEnabled()) {
      this._autocaptureClient = {
        key: this.destinationKey,
        capture: (exception, hint) => this.onException(exception, hint),
        getContext: () => this.client.getContext(),
        flush: () => this.client.flush(),
        shutdown: () => this.client.shutdown(SHUTDOWN_TIMEOUT),
      }
      this._stopAutocapture = startExceptionAutocapture(this._autocaptureClient)
      this._runtimeCapture = this.client._startRuntimeExceptionCapture()
    }
  }

  /**
   * Whether captureException should capture this error. False when exception autocapture already sent the same error
   * object to this project in this turn of the event loop, for example when a framework passes an error from its own
   * process listener to an error hook that calls captureException.
   */
  claimExplicitCapture(error: unknown): boolean {
    if (!claimExplicitCapture(error, this.destinationKey)) {
      return false
    }
    this.client._noteExplicitCapture(error)
    return true
  }

  /**
   * Whether an integration's automatic capture should send this error: false when this project already captured it in
   * this turn of the event loop. A later captureException call for it in the same turn is then skipped.
   */
  claimAutocapture(error: unknown): boolean {
    return claimIntegrationAutocapture(error, this.destinationKey)
  }

  /**
   * Undoes claimAutocapture for an error the integration did not send, so that a later captureException call for it is
   * not skipped. Keeps the record when autocapture had already captured the error for this project.
   */
  releaseAutocapture(error: unknown): void {
    releaseIntegrationAutocapture(error, this.destinationKey)
  }

  isAutocaptured(error: unknown): boolean {
    return wasAutocaptured(error, this.destinationKey)
  }

  /**
   * Captures at once the exceptions autocapture holds until the end of the turn, so that this client's flush or
   * shutdown sends them: an app's crash handler often flushes or shuts the client down and exits before the turn ends.
   * The capture can land in another client of the project, the one whose request context is active, so this client
   * waits for that client's flush too. An error that the app's async error handler still handles waits for it, unless
   * `force` is set, as at shutdown.
   */
  capturePendingExceptions(force = false): void {
    for (const owner of capturePendingExceptions()) {
      if (owner !== this._autocaptureClient) {
        void this.client.addPendingPromise(owner.flush().catch(() => undefined))
      }
    }
    for (const flush of this._runtimeCapture?.capturePending(force) ?? []) {
      void this.client.addPendingPromise(flush().catch(() => undefined))
    }
  }

  /**
   * Whether the exception rate limiter drops this exception event. It is keyed by exception type, and it counts the
   * event when it lets it through. An error caught for a request goes through a limiter of its own.
   */
  isRateLimited(eventMessage: Pick<EventMessage, 'properties'>, forRequest = false): boolean {
    const exceptionType = eventMessage.properties?.$exception_list?.[0]?.type ?? 'Exception'
    const rateLimiter = forRequest ? this._requestRateLimiter : this._rateLimiter
    const isRateLimited =
      rateLimiter.consumeRateLimit(
        exceptionType.length > MAX_RATE_LIMITED_TYPE_LENGTH ? LONG_TYPE_KEY : exceptionType
      ) ||
      // Only after its type lets it through, so a type that is already limited never uses up the shared bucket.
      (forRequest && this._allRequestErrorsLimiter.consumeRateLimit(ALL_REQUEST_ERRORS_KEY))
    if (isRateLimited) {
      this._logger.info('Skipping exception capture because of client rate limiting.', {
        // This log skips `beforeSend`, and a request error's type can come from the request.
        exception: forRequest ? 'request exception' : exceptionType,
      })
    }
    return isRateLimited
  }

  private onException(exception: unknown, hint: CoreErrorTracking.EventHint): void {
    this.client.addPendingPromise(
      (async () => {
        if (!ErrorTracking.isPreviouslyCapturedError(exception)) {
          const eventMessage = await ErrorTracking.buildEventMessage(
            this.client.getErrorPropertiesBuilder(),
            exception,
            hint,
            undefined,
            undefined,
            undefined,
            this.client.getContext()
          )
          if (this.isRateLimited(eventMessage)) {
            return
          }
          return this.client._capturePreparedEvent(eventMessage, false)
        }
      })().catch((error) => {
        // shutdown() waits for every pending promise and stops before it flushes if one rejects, so an error that
        // cannot be turned into an event would take the others down with it.
        this._logger.error('Failed to capture an exception:', error)
      })
    )
  }

  isEnabled(): boolean {
    return !this.client.isDisabled && this._exceptionAutocaptureEnabled
  }

  shutdown(): void {
    this._rateLimiter.stop()
    this._requestRateLimiter.stop()
    this._allRequestErrorsLimiter.stop()
    this.capturePendingExceptions(true)
    this._stopAutocapture?.()
    this._stopAutocapture = undefined
    this._runtimeCapture?.stop()
    this._runtimeCapture = undefined
  }
}
