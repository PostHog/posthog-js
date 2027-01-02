import type { OtlpLogsPayload, OtlpMetricsPayload, OtlpTracesPayload } from '@posthog/types'
import type { SendMetricsBatchOutcome } from './metrics/types'
import type { SendTracesBatchOutcome } from './traces/types'
import { SimpleEventEmitter } from './eventemitter'
import { EVENT_OPTION_LEGACY_PROPERTIES } from './event-options'
import { getFeatureFlagValue, minimizeFlagCalledEventProperties, normalizeFlagsResponse } from './featureFlagUtils'
import { gzipCompress, isGzipSupported } from './gzip'
import {
  PostHogFlagsResponse,
  PostHogCoreOptions,
  PostHogEventProperties,
  PostHogCaptureOptions,
  JsonType,
  PostHogRemoteConfig,
  FeatureFlagValue,
  PostHogV2FlagsResponse,
  PostHogV1FlagsResponse,
  PostHogFeatureFlagDetails,
  PostHogFeatureFlagsResponse,
  FeatureFlagDetail,
  SurveyResponse,
  PostHogFetchResponse,
  PostHogFetchBodyBytes,
  PostHogFetchOptions,
  PostHogPersistedProperty,
  PostHogQueueItem,
  Logger,
  GetFlagsResult,
  FeatureFlagRequestError,
  PostHogFlagsKnownAbsentPropertyKeys,
} from './types'
import {
  allSettled,
  createNamedError,
  currentISOTime,
  PromiseQueue,
  removeTrailingSlash,
  retriable,
  RetriableOptions,
  raceWithTimeout,
  safeSetTimeout,
  STRING_FORMAT,
  createLogger,
  getEventUuid,
  safeJsonStringify,
} from './utils'
import { parseRetryAfterMs } from './utils/retry-after'
import { uuidv7 } from './vendor/uuidv7'
import {
  ErrorPropertiesBuilder,
  ErrorCoercer,
  ObjectCoercer,
  StringCoercer,
  PrimitiveCoercer,
  createDefaultStackParser,
} from './error-tracking'

class PostHogFetchHttpError extends Error {
  name = 'PostHogFetchHttpError'
  private responseBodyTextPromise?: Promise<string>
  private responseBodyTimer?: ReturnType<typeof safeSetTimeout>
  private _bodyReadTimedOut = false

  constructor(
    public response: PostHogFetchResponse,
    public reqByteLength: number,
    private responseBodyDeadline: number,
    private abortController: AbortController
  ) {
    super('HTTP error while fetching PostHog: status=' + response.status + ', reqByteLength=' + reqByteLength)
  }

  get status(): number {
    return this.response.status
  }

  /**
   * The response's `Retry-After` as milliseconds from now, when it sent a usable
   * one, clamped to `MAX_RETRY_AFTER_MS`.
   */
  get retryAfterMs(): number | undefined {
    try {
      return parseRetryAfterMs(this.response.headers?.get('retry-after'))
    } catch {
      // `headers.get` is injected transport code; a throwing one must not turn a
      // retriable failure into an unhandled rejection.
      return undefined
    }
  }

  get bodyReadTimedOut(): boolean {
    return this._bodyReadTimedOut
  }

  get text(): Promise<string> {
    if (!this.responseBodyTextPromise) {
      if (Date.now() >= this.responseBodyDeadline) {
        this._bodyReadTimedOut = true
        const timeoutError = createNamedError('AbortError', 'Response body read timed out')
        this.cancelResponseBody(timeoutError)
        this.responseBodyTextPromise = Promise.reject(timeoutError)
      } else {
        const responseBodyTimeout = new Promise<never>((_resolve, reject) => {
          this.responseBodyTimer = safeSetTimeout(() => {
            this._bodyReadTimedOut = true
            const timeoutError = createNamedError('AbortError', 'Response body read timed out')
            // Reject first so the timeout remains the diagnostic if abort rejects the body read synchronously.
            reject(timeoutError)
            this.cancelResponseBody(timeoutError)
          }, this.responseBodyDeadline - Date.now())
        })
        let responseBodyText: Promise<string>
        try {
          responseBodyText = Promise.resolve(this.response.text())
        } catch (error) {
          responseBodyText = Promise.reject(error)
        }
        this.responseBodyTextPromise = Promise.race([responseBodyText, responseBodyTimeout]).finally(() =>
          clearTimeout(this.responseBodyTimer)
        )
      }
    }
    return this.responseBodyTextPromise
  }

  get json(): Promise<any> {
    return this.text.then((text) => JSON.parse(text))
  }

  cancelResponseBody(reason?: unknown): void {
    clearTimeout(this.responseBodyTimer)
    if (!this.abortController.signal.aborted) {
      this.abortController.abort(reason)
    }
    void (async () => {
      try {
        await this.response.body?.cancel()
      } catch {}
    })()
  }
}

class PostHogFetchNetworkError extends Error {
  name = 'PostHogFetchNetworkError'

  constructor(public error: unknown) {
    // TRICKY: "cause" is a newer property but is just ignored otherwise. Cast to any to ignore the type issue.
    // @ts-ignore
    super('Network error while fetching PostHog', error instanceof Error ? { cause: error } : {})
  }
}

type RequiredResponseHandling<T> = {
  type: 'required'
  consume: (response: PostHogFetchResponse) => Promise<T>
}

type SuccessfulWriteResponseHandling = {
  type: 'successful-write'
}

/** Properties that set a per-event option, kept on a minimal `$feature_flag_called` event so it keeps the option. */
const FLAG_CALLED_OPTION_PROPERTIES: readonly string[] = Object.values(EVENT_OPTION_LEGACY_PROPERTIES)

export const maybeAdd = (key: string, value: JsonType | undefined): Record<string, JsonType> =>
  value !== undefined ? { [key]: value } : {}

// Caller-supplied `$feature/*` and `$active_feature_flags` win over the SDK's cached flag values.
export const applyCallerFeatureFlagOverrides = (
  target: PostHogEventProperties,
  callerProperties: PostHogEventProperties
): void => {
  for (const key of Object.keys(callerProperties)) {
    if (key.startsWith('$feature/') || key === '$active_feature_flags') {
      target[key] = callerProperties[key]
    }
  }
}

export async function logFlushError(err: any): Promise<void> {
  if (err instanceof PostHogFetchHttpError) {
    let text = ''
    try {
      text = await err.text
    } catch {
      if (err.bodyReadTimedOut) {
        text = '<response body read timed out>'
      }
    }

    console.error(`Error while flushing PostHog: message=${err.message}, response body=${text}`, err)
  } else {
    console.error('Error while flushing PostHog', err)
  }
  return Promise.resolve()
}

function isPostHogFetchError(err: unknown): err is PostHogFetchHttpError | PostHogFetchNetworkError {
  return typeof err === 'object' && (err instanceof PostHogFetchHttpError || isPostHogFetchNetworkError(err))
}

/**
 * True for the network error PostHog throws when a request fails to reach the server
 * (e.g. the device is offline or the request times out). Exposed so SDKs that autocapture
 * errors can skip these expected connectivity failures instead of reporting them as
 * application exceptions.
 *
 * @public
 */
export function isPostHogFetchNetworkError(err: unknown): err is PostHogFetchNetworkError {
  return err instanceof PostHogFetchNetworkError
}

function isRetryableFlagsFetchError(
  err: unknown
): err is PostHogFetchNetworkError | (PostHogFetchHttpError & { status: 502 | 504 }) {
  if (err instanceof PostHogFetchHttpError) {
    return err.status === 502 || err.status === 504
  }

  if (!(err instanceof PostHogFetchNetworkError)) {
    return false
  }

  const cause = err.error as { code?: string; cause?: { code?: string } } | undefined
  const code = cause?.code ?? cause?.cause?.code
  return code !== 'ECONNREFUSED'
}

/**
 * Ceiling on what the SDK will put on the wire: a body over it is reported as
 * too large without a request being made, and a batch of one that still exceeds
 * it is dropped. The ingestion service decompresses a `Content-Encoding: gzip`
 * request before it applies its own `MAX_REQUEST_BODY_SIZE_BYTES`, so the size
 * that has to stay under the limit is the uncompressed one measured here.
 *
 * Set to the largest limit any known deployment configures — 10 MiB, what the
 * ingestion service runs with — rather than the 2 MB the service falls back to
 * when nothing configures it. The ceiling only earns its place by refusing a
 * body that no deployment would have accepted: at 2 MB it would instead refuse
 * bodies the service takes today, dropping records with no `413` to show for
 * them. Deployments configured lower, and proxies in front of them, are covered
 * by the `413` path, which stays the primary mechanism.
 */
const OTLP_MAX_BODY_BYTES = 10 * 1024 * 1024

/**
 * A request body's size on the wire. `Buffer` where it exists, `TextEncoder`
 * elsewhere.
 *
 * Total by construction: it runs on hosts that define only part of the web
 * platform — `Blob` in particular is absent on some server runtimes — and a
 * size that cannot be measured is reported as `0`, leaving the body to be sent
 * rather than turning a missing global into a failed export.
 */
function byteLengthOf(body: string | Blob | Uint8Array): number {
  try {
    if (typeof body !== 'string') {
      return body instanceof Uint8Array ? body.byteLength : body.size
    }
    if (typeof Buffer !== 'undefined') {
      return Buffer.byteLength(body, STRING_FORMAT)
    }
    return new TextEncoder().encode(body).length
  } catch {
    return 0
  }
}

export function isPostHogFetchContentTooLargeError(err: unknown): err is PostHogFetchHttpError & { status: 413 } {
  return typeof err === 'object' && err instanceof PostHogFetchHttpError && err.status === 413
}

function isPostHogFetchRetryableError(err: unknown): err is PostHogFetchHttpError | PostHogFetchNetworkError {
  if (err instanceof PostHogFetchHttpError) {
    return err.status === 408 || err.status === 429 || err.status >= 500
  }
  return isPostHogFetchNetworkError(err)
}

function isPostHogEventProperties(value: JsonType | undefined): value is PostHogEventProperties {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

// A stored queue entry `_flushRoute` can send: an object whose `message` is an object.
function isWellFormedQueueItem(item: unknown): item is PostHogQueueItem {
  if (typeof item !== 'object' || item === null || Array.isArray(item)) {
    return false
  }
  return isPostHogEventProperties((item as PostHogQueueItem).message)
}

/**
 * What a `sendBatch()` override can resolve with when the transport keeps some events for a later
 * flush. The flush removes the rest of the batch from the queue, keeps the events at `keepIndices`
 * (positions in the batch passed to `sendBatch()`), and stops draining that route until the next
 * flush. `tooLarge` halves the batch size and resends the kept events instead. `timedOut` keeps the
 * events the same way and halves the batch size for the next flush.
 */
export type SendBatchOutcome = { keepIndices: readonly number[]; tooLarge?: boolean; timedOut?: boolean }

/**
 * Outcome of a logs batch send. Keeps HTTP error classification inside core so
 * PostHogLogs doesn't need to know about specific error types.
 *
 *   - ok            → records are accepted; drop them from the queue
 *   - too-large     → 413; caller should halve batch size and retry same records
 *   - retry-later   → retryable network or HTTP error; caller keeps records and retries next cycle
 *   - fatal         → anything else (auth, malformed, etc.); caller drops the
 *                     batch and surfaces the error
 */
export type SendLogsBatchOutcome =
  | { kind: 'ok' }
  | {
      kind: 'too-large'
      /**
       * True when the SDK measured the body itself rather than the endpoint
       * refusing it, so the caller can split this drain without lowering the
       * batch size it keeps between them.
       */
      measuredLocally?: boolean
    }
  | {
      kind: 'retry-later'
      error: unknown
      retryAfterMs?: number
      /** The send was cancelled locally, as at a process-exit deadline, so the endpoint did not refuse it. */
      cancelled?: true
    }
  | { kind: 'fatal'; error: unknown }

/**
 * Each signal keeps its own exported outcome type because each belongs to a
 * separate host contract. The wrappers return this value directly, so any of
 * the three drifting out of shape fails to compile.
 */
type SendOtlpBatchOutcome =
  | { kind: 'ok' }
  | {
      kind: 'too-large'
      /**
       * True when the SDK measured the body itself rather than the endpoint
       * refusing it, so the caller can split this drain without lowering the
       * batch size it keeps between them.
       */
      measuredLocally?: boolean
    }
  | {
      kind: 'retry-later'
      error: unknown
      retryAfterMs?: number
      /** The send was cancelled locally, as at a process-exit deadline, so the endpoint did not refuse it. */
      cancelled?: true
    }
  | { kind: 'fatal'; error: unknown }

export enum QuotaLimitedFeature {
  FeatureFlags = 'feature_flags',
  Recordings = 'recordings',
}

/**
 * The single queue route every SDK uses unless it overrides {@link PostHogCoreStateless.getQueueRouteKey}.
 * With one route the enqueue/flush/shutdown paths behave exactly as they did before route
 * partitioning existed, so browser/RN stay byte-identical.
 */
const DEFAULT_QUEUE_ROUTE = 'default'

export abstract class PostHogCoreStateless {
  // options
  readonly projectToken: string
  readonly host: string
  readonly flushAt: number
  readonly preloadFeatureFlags: boolean
  readonly disableSurveys: boolean
  private maxBatchSize: number
  // The batch size before a timeout lowered it; each delivered batch doubles `maxBatchSize` back towards it.
  private batchSizeBeforeTimeout: number | undefined
  private maxQueueSize: number
  private flushInterval: number
  private flushPromise: Promise<any> | null = null
  private pendingFlushPromise: Promise<void> | null = null
  private flushPromises: Set<Promise<any>> = new Set()
  private _dequeuedMessagesCount: number = 0
  private shutdownPromise: Promise<void> | null = null
  private _otlpSendsController = new AbortController()
  /** Logs, metrics and traces batches the endpoint accepted, so a host can tell whether a flush delivered anything. */
  protected otlpBatchesSent = 0
  protected requestTimeout: number
  private featureFlagsRequestTimeoutMs: number
  private featureFlagsRequestMaxRetries: number
  private remoteConfigRequestTimeoutMs: number
  private removeDebugCallback?: () => void
  private disableGeoip: boolean
  protected historicalMigration: boolean
  private evaluationContexts?: readonly string[]
  protected disabled
  protected disableCompression: boolean

  private defaultOptIn: boolean
  private promiseQueue: PromiseQueue = new PromiseQueue()

  // internal
  protected _events = new SimpleEventEmitter()
  protected _flushTimer?: any
  protected _retryOptions: RetriableOptions
  protected _initPromise: Promise<void>
  protected _isInitialized: boolean = false
  protected _remoteConfigResponsePromise?: Promise<PostHogRemoteConfig | undefined>
  protected _logger: Logger
  private _errorPropertiesBuilder?: ErrorPropertiesBuilder

  /**
   * Returns the builder used by `captureException` to coerce arbitrary inputs into a
   * structured `$exception_list` (with parsed stack frames).
   *
   * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
   */
  getErrorPropertiesBuilder(): ErrorPropertiesBuilder {
    if (!this._errorPropertiesBuilder) {
      this._errorPropertiesBuilder = this.createErrorPropertiesBuilder()
    }
    return this._errorPropertiesBuilder
  }

  /**
   * Override in subclasses to plug in platform-specific stack parsers (e.g. node, hermes),
   * additional coercers (DOMException, ErrorEvent, PromiseRejectionEvent), or async frame
   * modifiers (source maps, context lines).
   *
   * The default is intentionally JS-runtime-agnostic — no DOM-typed coercers — so any SDK
   * that just extends core gets parsed stack frames out of the box.
   */
  protected createErrorPropertiesBuilder(): ErrorPropertiesBuilder {
    return new ErrorPropertiesBuilder(
      [new ErrorCoercer(), new ObjectCoercer(), new StringCoercer(), new PrimitiveCoercer()],
      createDefaultStackParser()
    )
  }

  // Abstract methods to be overridden by implementations
  abstract fetch(url: string, options: PostHogFetchOptions): Promise<PostHogFetchResponse>
  abstract getLibraryId(): string
  abstract getLibraryVersion(): string
  abstract getCustomUserAgent(): string | void

  /**
   * The runtime this client evaluates flags in, sent as `evaluation_runtime` on `/flags`
   * requests so the server filters by a declared runtime instead of inferring one from
   * request headers. Undefined leaves the server's inference in place.
   */
  protected getEvaluationRuntime(): 'all' | 'client' | 'server' | undefined {
    return undefined
  }

  /**
   * The `/flags` response this client requests and how it reads it. `version` is sent as the `v`
   * query parameter, and `read` reads the response body that version selects. The two are one
   * seam, so a client cannot request one version and read another. The default requests `v=2`
   * and reads the v1 and v2 responses. This is an SDK seam, not a user option.
   */
  protected getFlagsResponseFormat(): {
    version: 2 | 4
    read: (body: unknown) => PostHogFeatureFlagsResponse
  } {
    return {
      version: 2,
      read: (body) => normalizeFlagsResponse(body as PostHogV1FlagsResponse | PostHogV2FlagsResponse),
    }
  }

  // This is our abstracted storage. Each implementation should handle its own
  abstract getPersistedProperty<T>(key: PostHogPersistedProperty): T | undefined
  abstract setPersistedProperty<T>(key: PostHogPersistedProperty, value: T | null): void

  /** The project token the client was created with. Same value as `projectToken`. */
  get apiKey(): string {
    return this.projectToken
  }

  constructor(projectToken: string, options: PostHogCoreOptions = {}) {
    const normalizedProjectToken = typeof projectToken === 'string' ? projectToken.trim() : ''
    const normalizedHost = typeof options.host === 'string' ? options.host.trim() : ''
    const missingProjectToken = !normalizedProjectToken

    this._logger = createLogger('[PostHog]', this.logMsgIfDebug.bind(this))
    if (missingProjectToken) {
      this._logger.error('You must pass your PostHog project token. The client will be disabled.')
    }

    this.projectToken = normalizedProjectToken
    this.host = removeTrailingSlash(normalizedHost || 'https://us.i.posthog.com')
    this.flushAt = options.flushAt ? Math.max(options.flushAt, 1) : 20
    this.maxBatchSize = Math.max(this.flushAt, options.maxBatchSize ?? 100)
    this.maxQueueSize = Math.max(this.flushAt, options.maxQueueSize ?? 1000)
    this.flushInterval = options.flushInterval ?? 10000
    this.preloadFeatureFlags = options.preloadFeatureFlags ?? true
    // If enable is explicitly set to false we override the optout
    this.defaultOptIn = options.defaultOptIn ?? true
    this.disableSurveys = options.disableSurveys ?? false

    this._retryOptions = {
      retryCount: options.fetchRetryCount ?? 3,
      retryDelay: options.fetchRetryDelay ?? 3000, // 3 seconds
      retryCheck: isPostHogFetchRetryableError,
    }
    this.requestTimeout = options.requestTimeout ?? 10000 // 10 seconds
    this.featureFlagsRequestTimeoutMs = options.featureFlagsRequestTimeoutMs ?? 3000 // 3 seconds
    this.featureFlagsRequestMaxRetries = options.featureFlagsRequestMaxRetries ?? 1
    this.remoteConfigRequestTimeoutMs = options.remoteConfigRequestTimeoutMs ?? 3000 // 3 seconds
    this.disableGeoip = options.disableGeoip ?? true
    this.disabled = (options.disabled ?? false) || missingProjectToken
    this.historicalMigration = options?.historicalMigration ?? false
    // Init promise allows the derived class to block calls until it is ready
    this._initPromise = Promise.resolve()
    this._isInitialized = true
    // Support both evaluationContexts (new) and evaluationEnvironments (deprecated)
    this.evaluationContexts = options?.evaluationContexts ?? options?.evaluationEnvironments
    if (options?.evaluationEnvironments && !options?.evaluationContexts) {
      this._logger.warn(
        'evaluationEnvironments is deprecated. Use evaluationContexts instead. This property will be removed in a future version.'
      )
    }
    this.disableCompression = !this.isCompressionAvailable() || (options?.disableCompression ?? false)
  }

  protected logMsgIfDebug(fn: () => void): void {
    if (this.isDebug) {
      fn()
    }
  }

  protected wrap(fn: () => void): void {
    if (this.disabled) {
      this._logger.warn('The client is disabled')
      return
    }

    if (this._isInitialized) {
      // NOTE: We could also check for the "opt in" status here...
      return fn()
    }

    this._initPromise.then(() => fn())
  }

  protected getCommonEventProperties(): PostHogEventProperties {
    return {
      $lib: this.getLibraryId(),
      $lib_version: this.getLibraryVersion(),
    }
  }

  public get optedOut(): boolean {
    return this.getPersistedProperty(PostHogPersistedProperty.OptedOut) ?? !this.defaultOptIn
  }

  async optIn(): Promise<void> {
    this.wrap(() => {
      this.setPersistedProperty(PostHogPersistedProperty.OptedOut, false)
    })
  }

  async optOut(): Promise<void> {
    this.wrap(() => {
      this.setPersistedProperty(PostHogPersistedProperty.OptedOut, true)
    })
  }

  /**
   * Listens for an SDK event and returns a function that removes the listener.
   * The SDK does not throw for failures in background work, so listen for them on the `'error'` event.
   *
   * @example
   * ```js
   * posthog.on('error', (err) => {
   *   console.error('PostHog had an error', err)
   * })
   * ```
   */
  on(event: string, cb: (...args: any[]) => void): () => void {
    return this._events.on(event, cb)
  }

  /**
   * Enables or disables debug mode for detailed logging.
   *
   * @remarks
   * Debug mode logs all PostHog calls to the console for troubleshooting.
   * This is useful during development to understand what data is being sent.
   *
   * {@label Initialization}
   *
   * @example
   * ```js
   * // enable debug mode
   * posthog.debug(true)
   * ```
   *
   * @example
   * ```js
   * // disable debug mode
   * posthog.debug(false)
   * ```
   *
   * @public
   *
   * @param {boolean} [debug] If true, will enable debug mode.
   */
  debug(enabled: boolean = true): void {
    this.removeDebugCallback?.()

    if (enabled) {
      const removeDebugCallback = this.on('*', (event, payload) =>
        this._logger.info(event, this.describeDebugPayload(payload))
      )
      this.removeDebugCallback = () => {
        removeDebugCallback()
        this.removeDebugCallback = undefined
      }
    }
  }

  get isDebug(): boolean {
    return !!this.removeDebugCallback
  }

  /** What debug mode logs for an emitted event's payload. SDKs whose events can carry sensitive data log a summary instead. */
  protected describeDebugPayload(payload: any): any {
    return payload
  }

  get isDisabled(): boolean {
    return this.disabled
  }

  private buildPayload(payload: {
    distinct_id: string
    event: string
    properties?: PostHogEventProperties
  }): PostHogEventProperties {
    const userProperties = payload.properties || {}
    let properties = this.mergeCommonEventProperties(userProperties)
    applyCallerFeatureFlagOverrides(properties, userProperties)
    // Customer hooks (before_send) run after this filter and may deliberately re-add stripped
    // properties; the SDK itself must not enrich beyond allowlisted keys past this point.
    if (
      payload.event === '$feature_flag_called' &&
      properties.$feature_flag_has_experiment === false &&
      this.isMinimalFlagCalledEventsEnabled()
    ) {
      properties = minimizeFlagCalledEventProperties(
        properties,
        FLAG_CALLED_OPTION_PROPERTIES.concat(this.getMinimalFlagCalledEventsKeep())
      )
    }
    return {
      distinct_id: payload.distinct_id,
      event: payload.event,
      properties,
    }
  }

  /**
   * Merges the common PostHog properties into an event's properties. Stateless clients stamp them
   * last, so callers can't override them.
   */
  protected mergeCommonEventProperties(properties: PostHogEventProperties): PostHogEventProperties {
    return {
      ...properties,
      ...this.getCommonEventProperties(),
    }
  }

  /**
   * Whether the server has gated this project into minimal `$feature_flag_called` events.
   * Overridden by clients that persist the gate from the v2 `/flags` response
   * (`minimalFlagCalledEvents` or `minimalFlagCalledEventsKeep`). The base implementation fails safe to full events.
   */
  protected isMinimalFlagCalledEventsEnabled(): boolean {
    return false
  }

  /** The event property keys a minimal `$feature_flag_called` event keeps beyond the shared allowlist. */
  protected getMinimalFlagCalledEventsKeep(): readonly string[] {
    return []
  }

  /**
   * @internal
   */
  public addPendingPromise<T>(promise: Promise<T>): Promise<T> {
    return this.promiseQueue.add(promise)
  }

  /***
   *** TRACKING
   ***/
  protected identifyStateless(
    distinctId: string,
    properties?: PostHogEventProperties,
    options?: PostHogCaptureOptions
  ): void {
    this.wrap(() => {
      // The properties passed to identifyStateless are event properties.
      // To add person properties, pass in all person properties to the `$set` and `$set_once` keys.

      const payload = {
        ...this.buildPayload({
          distinct_id: distinctId,
          event: '$identify',
          properties,
        }),
      }

      this.enqueue('identify', payload, options)
    })
  }

  protected async identifyStatelessImmediate(
    distinctId: string,
    properties?: PostHogEventProperties,
    options?: PostHogCaptureOptions
  ): Promise<void> {
    const payload = {
      ...this.buildPayload({
        distinct_id: distinctId,
        event: '$identify',
        properties,
      }),
    }

    await this.sendImmediate('identify', payload, options)
  }

  protected captureStateless(
    distinctId: string,
    event: string,
    properties?: PostHogEventProperties,
    options?: PostHogCaptureOptions
  ): void {
    this.wrap(() => {
      const payload = this.buildPayload({ distinct_id: distinctId, event, properties })
      this.enqueue('capture', payload, options)
    })
  }

  protected async captureStatelessImmediate(
    distinctId: string,
    event: string,
    properties?: PostHogEventProperties,
    options?: PostHogCaptureOptions
  ): Promise<void> {
    const payload = this.buildPayload({ distinct_id: distinctId, event, properties })
    await this.sendImmediate('capture', payload, options)
  }

  protected aliasStateless(
    alias: string,
    distinctId: string,
    properties?: PostHogEventProperties,
    options?: PostHogCaptureOptions
  ): void {
    this.wrap(() => {
      const payload = this.buildPayload({
        event: '$create_alias',
        distinct_id: distinctId,
        properties: {
          ...(properties || {}),
          distinct_id: distinctId,
          alias,
        },
      })

      this.enqueue('alias', payload, options)
    })
  }

  protected async aliasStatelessImmediate(
    alias: string,
    distinctId: string,
    properties?: PostHogEventProperties,
    options?: PostHogCaptureOptions
  ): Promise<void> {
    const payload = this.buildPayload({
      event: '$create_alias',
      distinct_id: distinctId,
      properties: {
        ...(properties || {}),
        distinct_id: distinctId,
        alias,
      },
    })

    await this.sendImmediate('alias', payload, options)
  }

  /***
   *** GROUPS
   ***/
  protected groupIdentifyStateless(
    groupType: string,
    groupKey: string | number,
    groupProperties?: PostHogEventProperties,
    options?: PostHogCaptureOptions,
    distinctId?: string,
    eventProperties?: PostHogEventProperties
  ): void {
    this.wrap(() => {
      const payload = this.buildPayload({
        distinct_id: distinctId || `$${groupType}_${groupKey}`,
        event: '$groupidentify',
        properties: {
          $group_type: groupType,
          $group_key: groupKey,
          $group_set: groupProperties || {},
          ...(eventProperties || {}),
        },
      })

      this.enqueue('capture', payload, options)
    })
  }

  protected async groupIdentifyStatelessImmediate(
    groupType: string,
    groupKey: string | number,
    groupProperties?: PostHogEventProperties,
    options?: PostHogCaptureOptions,
    distinctId?: string,
    eventProperties?: PostHogEventProperties
  ): Promise<void> {
    const payload = this.buildPayload({
      distinct_id: distinctId || `$${groupType}_${groupKey}`,
      event: '$groupidentify',
      properties: {
        $group_type: groupType,
        $group_key: groupKey,
        $group_set: groupProperties || {},
        ...(eventProperties || {}),
      },
    })

    await this.sendImmediate('capture', payload, options)
  }

  protected async getRemoteConfig(): Promise<PostHogRemoteConfig | undefined> {
    await this._initPromise

    let host = this.host

    if (host === 'https://us.i.posthog.com') {
      host = 'https://us-assets.i.posthog.com'
    } else if (host === 'https://eu.i.posthog.com') {
      host = 'https://eu-assets.i.posthog.com'
    }

    const url = `${host}/array/${this.projectToken}/config`
    const fetchOptions: PostHogFetchOptions = {
      method: 'GET',
      headers: { ...this.getCustomHeaders(), 'Content-Type': 'application/json' },
    }
    // Don't retry remote config API calls
    return this.fetchWithRetry(
      url,
      fetchOptions,
      { type: 'required', consume: (response) => response.json() as Promise<PostHogRemoteConfig> },
      { retryCount: 0 },
      this.remoteConfigRequestTimeoutMs
    ).catch((error) => {
      this._logger.error('Remote config could not be loaded', error)
      this._events.emit('error', error)
      return undefined
    })
  }

  /***
   *** FEATURE FLAGS
   ***/

  protected async getFlags(
    distinctId: string,
    groups: Record<string, string | number> = {},
    personProperties: Record<string, string> = {},
    groupProperties: Record<string, Record<string, string>> = {},
    extraPayload: Record<string, any> = {},
    fetchConfig: boolean = false
  ): Promise<GetFlagsResult> {
    await this._initPromise

    const responseFormat = this.getFlagsResponseFormat()
    const configParam = fetchConfig ? '&config=true' : ''
    const url = `${this.host}/flags/?v=${responseFormat.version}${configParam}`
    const requestData: Record<string, any> = {
      token: this.projectToken,
      distinct_id: distinctId,
      groups,
      person_properties: personProperties,
      group_properties: groupProperties,
      ...extraPayload,
    }

    // Extract $device_id from personProperties and send it as a top-level field so the
    // feature flags service can use it for device-based bucketing during remote evaluation.
    if (personProperties.$device_id) {
      requestData.$device_id = personProperties.$device_id
    }

    // Add evaluation contexts if configured
    if (this.evaluationContexts && this.evaluationContexts.length > 0) {
      requestData.evaluation_contexts = this.evaluationContexts
    }

    // State the runtime explicitly so the server doesn't have to infer it from the request.
    // Without it, `/flags` reads the User-Agent first and falls back to browser headers such as
    // `sec-fetch-mode`, which Node's fetch always sends. An unrecognized User-Agent therefore
    // resolves to the client runtime rather than to "unknown", and `server` flags are dropped.
    // Flags marked `all`, and flags with no runtime, are returned either way.
    const evaluationRuntime = this.getEvaluationRuntime()
    if (evaluationRuntime) {
      requestData.evaluation_runtime = evaluationRuntime
    }

    const fetchOptions: PostHogFetchOptions = {
      method: 'POST',
      headers: { ...this.getCustomHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify(requestData),
    }

    this._logger.info('Flags URL', url)

    // Retry only network/transport/timeout failures and selected gateway HTTP errors for /flags.
    return this.fetchWithRetry(
      url,
      fetchOptions,
      {
        type: 'required',
        consume: (response) => response.json() as Promise<PostHogV1FlagsResponse | PostHogV2FlagsResponse>,
      },
      { retryCount: this.featureFlagsRequestMaxRetries, retryCheck: isRetryableFlagsFetchError },
      this.featureFlagsRequestTimeoutMs
    )
      .then((response) => ({ success: true as const, response: responseFormat.read(response) }))
      .catch((error): GetFlagsResult => {
        this._events.emit('error', error)
        return { success: false, error: this.categorizeRequestError(error) }
      })
  }

  private categorizeRequestError(error: unknown): FeatureFlagRequestError {
    if (error instanceof PostHogFetchHttpError) {
      return { type: 'api_error', statusCode: error.status }
    }

    if (error instanceof PostHogFetchNetworkError) {
      const cause = error.error
      // AbortError/TimeoutError is thrown when the request times out via AbortSignal.timeout()
      if (cause instanceof Error && (cause.name === 'AbortError' || cause.name === 'TimeoutError')) {
        return { type: 'timeout' }
      }
      return { type: 'connection_error' }
    }

    return { type: 'unknown_error' }
  }

  protected async getFeatureFlagStateless(
    key: string,
    distinctId: string,
    groups: Record<string, string> = {},
    personProperties: Record<string, string> = {},
    groupProperties: Record<string, Record<string, string>> = {},
    disableGeoip?: boolean
  ): Promise<{
    response: FeatureFlagValue | undefined
    requestId: string | undefined
  }> {
    await this._initPromise

    const flagDetailResponse = await this.getFeatureFlagDetailStateless(
      key,
      distinctId,
      groups,
      personProperties,
      groupProperties,
      disableGeoip
    )

    if (flagDetailResponse === undefined) {
      // If we haven't loaded flags yet, or errored out, we respond with undefined
      return {
        response: undefined,
        requestId: undefined,
      }
    }

    let response = getFeatureFlagValue(flagDetailResponse.response)

    if (response === undefined) {
      // For cases where the flag is unknown, return false
      response = false
    }

    // If we have flags we either return the value (true or string) or false
    return {
      response,
      requestId: flagDetailResponse.requestId,
    }
  }

  protected async getFeatureFlagDetailStateless(
    key: string,
    distinctId: string,
    groups: Record<string, string> = {},
    personProperties: Record<string, string> = {},
    groupProperties: Record<string, Record<string, string>> = {},
    disableGeoip?: boolean
  ): Promise<
    | {
        response: FeatureFlagDetail | undefined
        requestId: string | undefined
        evaluatedAt: number | undefined
      }
    | undefined
  > {
    await this._initPromise

    const flagsResponse = await this.getFeatureFlagDetailsStateless(
      distinctId,
      groups,
      personProperties,
      groupProperties,
      disableGeoip,
      [key]
    )

    if (flagsResponse === undefined) {
      return undefined
    }

    const featureFlags = flagsResponse.flags

    const flagDetail = featureFlags[key]

    return {
      response: flagDetail,
      requestId: flagsResponse.requestId,
      evaluatedAt: flagsResponse.evaluatedAt,
    }
  }

  protected async getFeatureFlagPayloadStateless(
    key: string,
    distinctId: string,
    groups: Record<string, string> = {},
    personProperties: Record<string, string> = {},
    groupProperties: Record<string, Record<string, string>> = {},
    disableGeoip?: boolean
  ): Promise<JsonType | undefined> {
    await this._initPromise

    const payloads = await this.getFeatureFlagPayloadsStateless(
      distinctId,
      groups,
      personProperties,
      groupProperties,
      disableGeoip,
      [key]
    )

    if (!payloads) {
      return undefined
    }

    const response = payloads[key]

    // Undefined means a loading or missing data issue. Null means evaluation happened and there was no match
    if (response === undefined) {
      return null
    }

    return response
  }

  protected async getFeatureFlagPayloadsStateless(
    distinctId: string,
    groups: Record<string, string> = {},
    personProperties: Record<string, string> = {},
    groupProperties: Record<string, Record<string, string>> = {},
    disableGeoip?: boolean,
    flagKeysToEvaluate?: string[]
  ): Promise<PostHogFlagsResponse['featureFlagPayloads'] | undefined> {
    await this._initPromise

    const payloads = (
      await this.getFeatureFlagsAndPayloadsStateless(
        distinctId,
        groups,
        personProperties,
        groupProperties,
        disableGeoip,
        flagKeysToEvaluate
      )
    ).payloads

    return payloads
  }

  protected async getFeatureFlagsStateless(
    distinctId: string,
    groups: Record<string, string | number> = {},
    personProperties: Record<string, string> = {},
    groupProperties: Record<string, Record<string, string>> = {},
    disableGeoip?: boolean,
    flagKeysToEvaluate?: string[],
    knownAbsentPropertyKeys?: PostHogFlagsKnownAbsentPropertyKeys
  ): Promise<{
    flags: PostHogFlagsResponse['featureFlags'] | undefined
    payloads: PostHogFlagsResponse['featureFlagPayloads'] | undefined
    requestId: PostHogFlagsResponse['requestId'] | undefined
  }> {
    await this._initPromise

    return await this.getFeatureFlagsAndPayloadsStateless(
      distinctId,
      groups,
      personProperties,
      groupProperties,
      disableGeoip,
      flagKeysToEvaluate,
      knownAbsentPropertyKeys
    )
  }

  protected async getFeatureFlagsAndPayloadsStateless(
    distinctId: string,
    groups: Record<string, string | number> = {},
    personProperties: Record<string, string> = {},
    groupProperties: Record<string, Record<string, string>> = {},
    disableGeoip?: boolean,
    flagKeysToEvaluate?: string[],
    knownAbsentPropertyKeys?: PostHogFlagsKnownAbsentPropertyKeys
  ): Promise<{
    flags: PostHogFlagsResponse['featureFlags'] | undefined
    payloads: PostHogFlagsResponse['featureFlagPayloads'] | undefined
    requestId: PostHogFlagsResponse['requestId'] | undefined
  }> {
    await this._initPromise

    const featureFlagDetails = await this.getFeatureFlagDetailsStateless(
      distinctId,
      groups,
      personProperties,
      groupProperties,
      disableGeoip,
      flagKeysToEvaluate,
      knownAbsentPropertyKeys
    )

    if (!featureFlagDetails) {
      return {
        flags: undefined,
        payloads: undefined,
        requestId: undefined,
      }
    }

    return {
      flags: featureFlagDetails.featureFlags,
      payloads: featureFlagDetails.featureFlagPayloads,
      requestId: featureFlagDetails.requestId,
    }
  }

  protected async getFeatureFlagDetailsStateless(
    distinctId: string,
    groups: Record<string, string | number> = {},
    personProperties: Record<string, string> = {},
    groupProperties: Record<string, Record<string, string>> = {},
    disableGeoip?: boolean,
    flagKeysToEvaluate?: string[],
    knownAbsentPropertyKeys?: PostHogFlagsKnownAbsentPropertyKeys
  ): Promise<PostHogFeatureFlagDetails | undefined> {
    await this._initPromise

    const extraPayload: Record<string, any> = {
      geoip_disable: disableGeoip ?? this.disableGeoip,
    }
    if (flagKeysToEvaluate) {
      extraPayload['flag_keys_to_evaluate'] = flagKeysToEvaluate
    }
    const personKeysKnownAbsent = knownAbsentPropertyKeys?.personPropertyKeysKnownAbsent
    if (personKeysKnownAbsent && personKeysKnownAbsent.length > 0) {
      extraPayload['person_property_keys_known_absent'] = [...personKeysKnownAbsent]
    }
    // fromEntries keeps a group type such as `__proto__` as a normal key.
    const groupKeysKnownAbsent: Record<string, string[]> = Object.fromEntries(
      Object.entries(knownAbsentPropertyKeys?.groupPropertyKeysKnownAbsent ?? {})
        .filter(([, keys]) => keys && keys.length > 0)
        .map(([groupType, keys]) => [groupType, [...keys]])
    )
    if (Object.keys(groupKeysKnownAbsent).length > 0) {
      extraPayload['group_property_keys_known_absent'] = groupKeysKnownAbsent
    }
    const result = await this.getFlags(distinctId, groups, personProperties, groupProperties, extraPayload)

    if (!result.success) {
      // Request failed, return undefined
      return undefined
    }

    const flagsResponse = result.response

    // if there's an error on the flagsResponse, log a console error, but don't throw an error
    if (flagsResponse.errorsWhileComputingFlags) {
      console.error(
        '[FEATURE FLAGS] Error while computing feature flags, some flags may be missing or incorrect. Learn more at https://posthog.com/docs/feature-flags/best-practices'
      )
    }

    // Add check for quota limitation on feature flags
    if (flagsResponse.quotaLimited?.includes(QuotaLimitedFeature.FeatureFlags)) {
      console.warn(
        '[FEATURE FLAGS] Feature flags quota limit exceeded - feature flags unavailable. Learn more about billing limits at https://posthog.com/docs/billing/limits-alerts'
      )
      return {
        flags: {},
        featureFlags: {},
        featureFlagPayloads: {},
        requestId: flagsResponse?.requestId,
        quotaLimited: flagsResponse.quotaLimited,
      }
    }

    return flagsResponse
  }

  /***
   *** SURVEYS
   ***/

  public async getSurveysStateless(): Promise<SurveyResponse['surveys']> {
    await this._initPromise

    if (this.disabled) {
      return []
    }

    if (this.disableSurveys === true) {
      this._logger.info('Loading surveys is disabled.')
      return []
    }

    const url = `${this.host}/api/surveys/?token=${this.projectToken}`
    const fetchOptions: PostHogFetchOptions = {
      method: 'GET',
      headers: { ...this.getCustomHeaders(), 'Content-Type': 'application/json' },
    }

    const response = await this.fetchWithRetry(url, fetchOptions, {
      type: 'required',
      consume: (response) => {
        if (response.status !== 200 || !response.json) {
          const msg = `Surveys API could not be loaded: ${response.status}`
          const error = new Error(msg)
          this._logger.error(error)

          this._events.emit('error', new Error(msg))
          return Promise.resolve(undefined)
        }

        return response.json() as Promise<SurveyResponse>
      },
    }).catch((error) => {
      this._logger.error('Surveys API could not be loaded', error)

      this._events.emit('error', error)
      return undefined
    })

    const newSurveys = response?.surveys

    if (newSurveys) {
      this._logger.info('Surveys fetched from API: ', JSON.stringify(newSurveys))
    }

    return newSurveys ?? []
  }

  /***
   *** SUPER PROPERTIES
   ***/
  private _props: PostHogEventProperties | undefined

  protected get props(): PostHogEventProperties {
    if (!this._props) {
      this._props = this.getPersistedProperty<PostHogEventProperties>(PostHogPersistedProperty.Props)
    }
    return this._props || {}
  }

  protected set props(val: PostHogEventProperties | undefined) {
    this._props = val
  }

  async register(properties: PostHogEventProperties): Promise<void> {
    this.wrap(() => {
      this.props = {
        ...this.props,
        ...properties,
      }
      this.setPersistedProperty<PostHogEventProperties>(PostHogPersistedProperty.Props, this.props)
    })
  }

  async unregister(property: string): Promise<void> {
    this.wrap(() => {
      delete this.props[property]
      this.setPersistedProperty<PostHogEventProperties>(PostHogPersistedProperty.Props, this.props)
    })
  }

  /***
   *** QUEUEING AND FLUSHING
   ***/

  /**
   * Hook that allows subclasses to transform or filter a message before it's queued.
   * Return null to drop the message.
   * @param message The prepared message
   * @returns The transformed message, or null to drop it
   */
  protected processBeforeEnqueue(message: PostHogEventProperties): PostHogEventProperties | null {
    return message
  }

  /**
   * Hook that allows subclasses to wait for storage operations to complete.
   * This is called after queue changes are persisted during flush to ensure
   * data is safely written to storage before considering events as sent.
   *
   * Override this in implementations with async storage (e.g., React Native)
   * to prevent duplicate events on app crash/restart scenarios.
   */
  protected async flushStorage(): Promise<void> {
    // Default: no-op for sync storage implementations
  }

  /**
   * Route a message to a named queue. Events sharing a route are batched, flushed, retried,
   * and persisted together, independently of other routes. The default keeps every event on a
   * single route (byte-identical to the pre-partitioning behavior); override to segregate a
   * subset of events onto their own queue and transport (see posthog-node's `$ai_*` routing).
   */
  protected getQueueRouteKey(_message: PostHogEventProperties): string {
    return DEFAULT_QUEUE_ROUTE
  }

  /**
   * Maps a route key to the persisted-storage key its queue lives under. The default route uses
   * the historical {@link PostHogPersistedProperty.Queue}; override to point other routes at their
   * own storage keys (e.g. {@link PostHogPersistedProperty.AiQueue}).
   */
  protected persistedQueueKeyForRoute(_route: string): PostHogPersistedProperty {
    return PostHogPersistedProperty.Queue
  }

  /**
   * The set of routes that {@link _flush} and shutdown drain, in order. Must include every route
   * {@link getQueueRouteKey} can return. Defaults to the single default route.
   */
  protected getActiveQueueRoutes(): string[] {
    return [DEFAULT_QUEUE_ROUTE]
  }

  private getRouteQueue(route: string): PostHogQueueItem[] {
    return this.getPersistedProperty<PostHogQueueItem[]>(this.persistedQueueKeyForRoute(route)) || []
  }

  protected enqueue(type: string, _message: any, options?: PostHogCaptureOptions, explicitRoute?: string): void {
    this.wrap(() => {
      if (this.optedOut) {
        this._events.emit(type, `Library is disabled. Not sending event. To re-enable, call posthog.optIn()`)
        return
      }

      let message: PostHogEventProperties | null = this.prepareMessage(_message, options)

      // Allow subclasses to transform or filter the message
      message = this.processBeforeEnqueue(message)
      if (message === null) {
        return
      }
      message = this.normalizeMessage(message)

      const queueKey = this.persistedQueueKeyForRoute(explicitRoute ?? this.getQueueRouteKey(message))
      const queue = this.getPersistedProperty<PostHogQueueItem[]>(queueKey) || []

      if (queue.length >= this.maxQueueSize) {
        queue.shift()
        this._logger.warn('Queue is full, the oldest event is dropped.')
      }

      queue.push({ message })
      this.setPersistedProperty<PostHogQueueItem[]>(queueKey, queue)

      this._events.emit(type, message)

      // Flush queued events if we meet the flushAt length
      if (queue.length >= this.flushAt) {
        this.flushBackground()
      }

      if (this.flushInterval && !this._flushTimer) {
        this._flushTimer = safeSetTimeout(() => this.flushBackground(), this.flushInterval)
      }
    })
  }

  protected async sendImmediate(
    type: string,
    _message: any,
    options?: PostHogCaptureOptions,
    explicitRoute?: string
  ): Promise<void> {
    if (this.disabled) {
      this._logger.warn('The client is disabled')
      return
    }

    if (!this._isInitialized) {
      await this._initPromise
    }

    if (this.optedOut) {
      this._events.emit(type, `Library is disabled. Not sending event. To re-enable, call posthog.optIn()`)
      return
    }

    let message: PostHogEventProperties | null = this.prepareMessage(_message, options)

    // Allow subclasses to transform or filter the message (e.g., before_send hook)
    message = this.processBeforeEnqueue(message)
    if (message === null) {
      return
    }
    message = this.normalizeMessage(message)

    try {
      await this.sendBatch([message], undefined, explicitRoute ?? this.getQueueRouteKey(message))
    } catch (err) {
      this._events.emit('error', err)
    }
  }

  /** The most event bytes one batch may carry, or undefined to batch by count only. */
  protected batchByteTarget(): number | undefined {
    return undefined
  }

  /** The bytes an event adds to a batch, used when `batchByteTarget()` is set. */
  protected batchEventBytes(_message: PostHogEventProperties): number {
    return 0
  }

  /**
   * When the leading `messages` are a resend that has to go out on its own, how many of them;
   * otherwise undefined.
   */
  protected resendBatchSize(_messages: (PostHogEventProperties | undefined)[]): number | undefined {
    return undefined
  }

  /** How many leading messages fit the byte target; the first always does, so an oversize event goes alone. */
  private countWithinBatchByteTarget(messages: (PostHogEventProperties | undefined)[]): number {
    const target = this.batchByteTarget()
    if (target === undefined) {
      return messages.length
    }
    let total = 0
    for (let index = 0; index < messages.length; index++) {
      const message = messages[index]
      const bytes = message === undefined ? 0 : this.batchEventBytes(message)
      if (index > 0 && total + bytes > target) {
        return index
      }
      total += bytes
    }
    return messages.length
  }

  protected normalizeMessage(message: PostHogEventProperties): PostHogEventProperties {
    // Top-level `type` is deprecated and a no-op for batch ingestion.
    // Top-level `library` and `library_version` are deprecated; `$lib` and
    // `$lib_version` in properties are the canonical SDK metadata fields.
    // Keep these as fallbacks for legacy persisted queue entries.
    const { type: _type, library, library_version, ...sanitizedMessage } = message
    let properties = isPostHogEventProperties(sanitizedMessage.properties) ? sanitizedMessage.properties : undefined

    if (library !== undefined && properties?.$lib === undefined) {
      properties = { ...(properties || {}), $lib: library }
    }

    if (library_version !== undefined && properties?.$lib_version === undefined) {
      properties = { ...(properties || {}), $lib_version: library_version }
    }

    if (properties) {
      sanitizedMessage.properties = properties
    }

    sanitizedMessage.uuid = getEventUuid(sanitizedMessage.uuid, () => this.generateEventUuid())

    return sanitizedMessage
  }

  private normalizeTimestampForWire(timestamp: unknown): unknown {
    const parsedTimestamp =
      timestamp instanceof Date ? timestamp : typeof timestamp === 'string' ? new Date(timestamp) : null
    if (!parsedTimestamp || Number.isNaN(parsedTimestamp.getTime())) {
      return timestamp
    }

    const normalized = parsedTimestamp.toISOString()
    const fractionalSeconds =
      typeof timestamp === 'string' ? timestamp.match(/\.(\d+)(?:Z|[+-]\d{2}:?\d{2})?$/i)?.[1] : undefined
    return fractionalSeconds && fractionalSeconds.length > 3
      ? normalized.replace(/\.\d{3}Z$/, `.${fractionalSeconds}Z`)
      : normalized
  }

  /** A new event uuid. */
  protected generateEventUuid(): string {
    return uuidv7()
  }

  protected prepareMessage(_message: any, options?: PostHogCaptureOptions): PostHogEventProperties {
    const message = {
      ..._message,
      timestamp: options?.timestamp ? options?.timestamp : currentISOTime(),
      uuid: getEventUuid(options?.uuid, () => this.generateEventUuid()),
    }

    const addGeoipDisableProperty = options?.disableGeoip ?? this.disableGeoip
    if (addGeoipDisableProperty) {
      if (!isPostHogEventProperties(message.properties)) {
        message.properties = {}
      }
      message.properties['$geoip_disable'] = true
    }

    if (message.distinctId) {
      message.distinct_id = message.distinctId
      delete message.distinctId
    }

    return message
  }

  private clearFlushTimer(): void {
    if (this._flushTimer) {
      clearTimeout(this._flushTimer)
      this._flushTimer = undefined
    }
  }

  /**
   * Helper for flushing the queue in the background
   * Avoids unnecessary promise errors
   */
  private flushBackground(): void {
    if (this.pendingFlushPromise) {
      return
    }
    void this.flushAutomatic().catch(async (err) => {
      await logFlushError(err)
    })
  }

  /**
   * The flush the SDK runs on its own, from the interval timer or the `flushAt`
   * threshold. Hosts override it when an automatic flush covers less than
   * `flush()` does.
   */
  protected flushAutomatic(): Promise<void> {
    return this.flush()
  }

  /**
   * How long flushes wait before sending, in milliseconds, or 0 when they can send. Checked right
   * before a flush sends, so a flush queued behind one that got told to wait also waits. A held
   * flush resolves without sending; `shutdown()` waits the hold out when it fits in its timeout.
   */
  protected flushHoldMs(): number {
    return 0
  }

  private async waitForPendingPromises(
    maxPromiseId: number,
    ignoredPromises: (Promise<any> | null | undefined)[] = []
  ): Promise<void> {
    const ignoredPendingPromises = ignoredPromises.filter((promise): promise is Promise<any> => !!promise)
    let iteration = 0

    while (true) {
      const promises = this.promiseQueue.getPromises([...ignoredPendingPromises, ...this.flushPromises], maxPromiseId)
      if (promises.length === 0) {
        return
      }

      if (iteration > 0) {
        this._logger.debug(`flush() re-checking ${promises.length} pending promise(s) before flushing`)
      }

      await Promise.all(promises.map((promise) => promise.catch(() => {})))
      iteration++
    }
  }

  /**
   * Flushes the queue of pending events.
   *
   * This function will return a promise that will resolve when the flush is complete,
   * or reject if there was an error (for example if the server or network is down).
   *
   * If there is already a flush in progress, this function will wait for that flush to complete.
   *
   * It's recommended to do error handling in the callback of the promise.
   *
   * {@label Initialization}
   *
   * @example
   * ```js
   * // flush with error handling
   * posthog.flush().then(() => {
   *   console.log('Flush complete')
   * }).catch((err) => {
   *   console.error('Flush failed', err)
   * })
   * ```
   *
   * @public
   *
   * @throws PostHogFetchHttpError
   * @throws PostHogFetchNetworkError
   * @throws Error
   */
  protected flushWithPendingPromises(): Promise<void> {
    return this.flushInternal(true)
  }

  flush(): Promise<void> {
    return this.flushInternal(false)
  }

  private flushInternal(waitForPendingPromises: boolean): Promise<void> {
    if (this.disabled) {
      return Promise.resolve()
    }

    if (!waitForPendingPromises && this.pendingFlushPromise) {
      return this.pendingFlushPromise
    }

    const previousFlushPromise = this.flushPromise
    const maxPromiseId = this.promiseQueue.maxId

    // Register this flush in the promise queue synchronously so shutdown() can't miss it,
    // but exclude it from the pending-work wait to avoid self-waiting.
    const nextFlushPromise: Promise<void> = Promise.resolve()
      .then(() => {
        if (waitForPendingPromises) {
          return this.waitForPendingPromises(maxPromiseId, [previousFlushPromise, nextFlushPromise])
        }
      })
      // Wait for the current flush operation to finish (regardless of success or failure), then try to flush again.
      // Use allSettled instead of finally to be defensive around flush throwing errors immediately rather than rejecting.
      // Use a custom allSettled implementation to avoid issues with patching Promise on RN
      .then(() => allSettled([previousFlushPromise]))
      .then(() => {
        if (this.pendingFlushPromise === nextFlushPromise) {
          this.pendingFlushPromise = null
        }
        if (this.flushHoldMs() > 0) {
          return
        }
        return this._flush()
      })

    this.pendingFlushPromise = nextFlushPromise
    this.flushPromise = nextFlushPromise
    this.flushPromises.add(nextFlushPromise)
    void this.addPendingPromise(nextFlushPromise)

    allSettled([nextFlushPromise]).then(() => {
      this.flushPromises.delete(nextFlushPromise)
      if (this.pendingFlushPromise === nextFlushPromise) {
        this.pendingFlushPromise = null
      }
      // If there are no others waiting to flush, clear the promise.
      // We don't strictly need to do this, but it could make debugging easier
      if (this.flushPromise === nextFlushPromise) {
        this.flushPromise = null
      }
    })

    return nextFlushPromise
  }

  protected getCustomHeaders(): { [key: string]: string } {
    // Don't set the user agent if we're not on a browser. The latest spec allows
    // the User-Agent header (see https://fetch.spec.whatwg.org/#terminology-headers
    // and https://developer.mozilla.org/en-US/docs/Web/API/XMLHttpRequest/setRequestHeader),
    // but browsers such as Chrome and Safari have not caught up.
    const customUserAgent = this.getCustomUserAgent()
    const headers: { [key: string]: string } = {}
    if (customUserAgent && customUserAgent !== '') {
      headers['User-Agent'] = customUserAgent
    }
    return headers
  }

  /**
   * Whether `compressPayload` can gzip in this runtime. Called from the constructor, so overrides must not read
   * instance fields. Clients that override `compressPayload` with another compressor override this too.
   */
  protected isCompressionAvailable(): boolean {
    return isGzipSupported()
  }

  /**
   * Compresses an outgoing payload. Runtime-specific clients can override this
   * to avoid using the Web Streams compression implementation.
   */
  protected compressPayload(payload: string): Promise<Blob | PostHogFetchBodyBytes | null> {
    return gzipCompress(payload, this.isDebug)
  }

  protected getBatchEndpointPath(_route: string): string {
    return '/batch/'
  }

  /**
   * Builds and sends one `/batch/` request for the given already-normalized
   * messages, throwing on transport/HTTP error. Batch-size (413) shrinking,
   * queue persistence, and error recovery stay with the callers (`_flush` and
   * `sendImmediate`). This is the overridable seam that lets a subclass swap the
   * capture submission transport (e.g. Capture V1) for both the batched and the
   * immediate send paths at once.
   *
   * `route` identifies which queue route the batch came from (see
   * {@link getQueueRouteKey}); a subclass can dispatch to a different transport per
   * route. The default `/batch/` transport ignores it — every event is homogeneous.
   */
  protected async sendBatch(
    batchMessages: (PostHogEventProperties | undefined)[],
    retryOptions?: Partial<RetriableOptions>,
    route: string = DEFAULT_QUEUE_ROUTE
  ): Promise<void | SendBatchOutcome> {
    const data: Record<string, any> = {
      api_key: this.projectToken,
      batch: batchMessages.map((message) => {
        if (!message) {
          return message
        }

        const timestamp = this.normalizeTimestampForWire(message.timestamp)
        return timestamp === message.timestamp ? message : { ...message, timestamp }
      }),
      sent_at: currentISOTime(),
    }

    if (this.historicalMigration) {
      data.historical_migration = true
    }

    const payload = safeJsonStringify(data)

    const url = `${this.host}${this.getBatchEndpointPath(route)}`

    const gzippedPayload = !this.disableCompression ? await this.compressPayload(payload) : null
    const fetchOptions: PostHogFetchOptions = {
      method: 'POST',
      headers: {
        ...this.getCustomHeaders(),
        'Content-Type': 'application/json',
        ...(gzippedPayload !== null && { 'Content-Encoding': 'gzip' }),
      },
      body: gzippedPayload || payload,
    }

    await this.fetchWithRetry(url, fetchOptions, { type: 'successful-write' }, retryOptions)
    // The response handler above cancels the body to prevent cross-request promise warnings
    // in runtimes like Cloudflare Workers that enforce body consumption.
    // See: https://github.com/PostHog/posthog-js/issues/3173
  }

  private async _flush(): Promise<void> {
    this.clearFlushTimer()
    await this._initPromise

    const routes = this.getActiveQueueRoutes()

    // Nothing queued on any route: return without emitting 'flush' (matches the original
    // single-queue early return, so empty flushes stay silent).
    if (!routes.some((route) => this.getRouteQueue(route).length > 0)) {
      return
    }

    const sentMessages: any[] = []
    // Drain each route independently so a failure on one route can't roll back or re-send a
    // batch already accepted on another. We attempt every route, then surface the first error
    // (if any). With a single route this is identical to the previous single-queue flush.
    let firstError: unknown = undefined
    for (const route of routes) {
      try {
        await this._flushRoute(route, sentMessages)
      } catch (err) {
        if (firstError === undefined) {
          firstError = err
        }
      }
    }

    // Preserve the original contract: on error, propagate without emitting 'flush'.
    if (firstError !== undefined) {
      throw firstError
    }

    if (sentMessages.length > 0) {
      this._events.emit('flush', sentMessages)
    }
  }

  protected shouldRetainBatchOnError(error: unknown): boolean {
    return error instanceof PostHogFetchNetworkError
  }

  private async _flushRoute(route: string, sentMessages: any[]): Promise<void> {
    const queueKey = this.persistedQueueKeyForRoute(route)
    let queue = this.getPersistedProperty<PostHogQueueItem[]>(queueKey) || []

    // Storage can hand back entries that aren't queue items, e.g. after a failed write or a custom storage bug.
    // Every flush would throw on them, so they are dropped from the stored queue first.
    const wellFormedQueue = queue.filter(isWellFormedQueueItem)
    if (wellFormedQueue.length < queue.length) {
      const dropped = queue.length - wellFormedQueue.length
      this._logger.warn(`Dropped ${dropped} malformed event(s) from the stored queue.`)
      this.setPersistedProperty<PostHogQueueItem[]>(queueKey, wellFormedQueue)
      this._dequeuedMessagesCount += dropped
      queue = wellFormedQueue
      if (!queue.length) {
        await this.flushStorage()
        return
      }
    }

    if (!queue.length) {
      return
    }

    const originalQueueLength = queue.length
    let sentFromRoute = 0

    while (queue.length > 0 && sentFromRoute < originalQueueLength) {
      const countItems = queue.slice(0, this.maxBatchSize)
      const countMessages = countItems.map((item) =>
        item.message === undefined ? item.message : this.normalizeMessage(item.message)
      )
      const batchSize = Math.min(
        this.countWithinBatchByteTarget(countMessages),
        this.resendBatchSize(countMessages) ?? countMessages.length
      )
      const batchItems = countItems.slice(0, batchSize)
      const batchMessages = countMessages.slice(0, batchSize)

      const persistQueueChange = async (keepIndices?: ReadonlySet<number>): Promise<void> => {
        const removedBatchItems = keepIndices ? batchItems.filter((_, index) => !keepIndices.has(index)) : batchItems
        if (removedBatchItems.length === 0) {
          await this.flushStorage()
          return
        }
        const refreshedQueue = this.getPersistedProperty<PostHogQueueItem[]>(queueKey) || []
        // The live queue may have overflowed while this batch was in flight. Remove only
        // snapshotted items, by reference first so events sharing a UUID keep their own copy,
        // then by UUID, which survives persistence.
        const removedQueueIndices = new Set<number>()
        const findQueueIndex = (matches: (item: PostHogQueueItem) => boolean): number =>
          refreshedQueue.findIndex((item, index) => !removedQueueIndices.has(index) && matches(item))
        for (const batchItem of removedBatchItems) {
          let queueIndex = findQueueIndex((item) => item === batchItem)
          const uuid = batchItem.message?.uuid
          if (queueIndex === -1 && typeof uuid === 'string' && uuid.length > 0) {
            queueIndex = findQueueIndex((item) => item.message?.uuid === uuid)
          }
          if (queueIndex !== -1) {
            removedQueueIndices.add(queueIndex)
          }
        }
        const newQueue = refreshedQueue.filter((_, index) => !removedQueueIndices.has(index))
        this.setPersistedProperty<PostHogQueueItem[]>(queueKey, newQueue)
        queue = newQueue
        this._dequeuedMessagesCount += removedBatchItems.length
        // Wait for storage to complete to prevent duplicate events on app crash
        await this.flushStorage()
      }

      const retryOptions: Partial<RetriableOptions> = {
        retryCheck: (err) => {
          // don't automatically retry on 413 errors, we want to reduce the batch size first
          if (isPostHogFetchContentTooLargeError(err)) {
            return false
          }
          // otherwise, retry on transient HTTP and network errors
          return isPostHogFetchRetryableError(err)
        },
      }

      let outcome: void | SendBatchOutcome
      try {
        outcome = await this.sendBatch(batchMessages, retryOptions, route)
      } catch (err) {
        if (isPostHogFetchContentTooLargeError(err) && batchMessages.length > 1) {
          // if we get a 413 error, we want to reduce the batch size and try again
          this.maxBatchSize = Math.max(1, Math.floor(batchMessages.length / 2))
          this.batchSizeBeforeTimeout = undefined
          this._logger.warn(
            `Received 413 when sending batch of size ${batchMessages.length}, reducing batch size to ${this.maxBatchSize}`
          )
          // do not persist the queue change, we want to retry the same batch
          continue
        }

        // depending on the error type, eg a malformed JSON or broken queue, it'll always return an error
        // and this will be an endless loop, in this case, if the error isn't a network issue, we always remove the items from the queue
        if (!this.shouldRetainBatchOnError(err)) {
          await persistQueueChange()
        }
        this._events.emit('error', err)

        throw err
      }

      const keepIndices = outcome ? new Set(outcome.keepIndices) : undefined

      if (outcome?.tooLarge && keepIndices && keepIndices.size > 1) {
        if (keepIndices.size < batchMessages.length) {
          // Remove events the transport already dropped so the smaller batches don't report them again.
          await persistQueueChange(keepIndices)
        }
        this.maxBatchSize = Math.max(1, Math.floor(keepIndices.size / 2))
        this.batchSizeBeforeTimeout = undefined
        this._logger.warn(
          `Received 413 when sending batch of size ${keepIndices.size}, reducing batch size to ${this.maxBatchSize}`
        )
        continue
      }

      if (keepIndices && keepIndices.size > 0) {
        if (outcome?.timedOut && keepIndices.size > 1) {
          this.batchSizeBeforeTimeout ??= this.maxBatchSize
          this.maxBatchSize = Math.max(1, Math.floor(keepIndices.size / 2))
          this._logger.warn(
            `Request timed out when sending batch of size ${keepIndices.size}, reducing batch size to ${this.maxBatchSize}`
          )
        }
        await persistQueueChange(keepIndices)
        sentMessages.push(...batchMessages.filter((_, index) => !keepIndices.has(index)))
        // The transport asked to wait before sending the kept events again.
        return
      }

      await persistQueueChange()

      sentMessages.push(...batchMessages)
      sentFromRoute += batchMessages.length
      if (this.batchSizeBeforeTimeout !== undefined) {
        this.maxBatchSize = Math.min(this.batchSizeBeforeTimeout, this.maxBatchSize * 2)
        if (this.maxBatchSize >= this.batchSizeBeforeTimeout) {
          this.batchSizeBeforeTimeout = undefined
        }
      }
    }
  }

  /**
   * Shared implementation behind the three OTLP senders, which differ only in
   * path and auth style. Returns a tagged outcome instead of throwing so the
   * queue owners don't have to know the core's error class hierarchy.
   *
   * Exhausted 408/429/5xx stay `retry-later`, unlike the events `_flush()`
   * which drops anything that isn't a network error: every OTLP queue is
   * bounded and retried with backoff, so holding a batch through an outage can
   * neither grow without limit nor spin.
   */
  private async _sendOtlpBatch({
    path,
    auth,
    payload,
  }: {
    path: 'logs' | 'metrics' | 'traces'
    auth: 'query-token' | 'bearer'
    payload: OtlpLogsPayload | OtlpMetricsPayload | OtlpTracesPayload
  }): Promise<SendOtlpBatchOutcome> {
    if (this.disabled) {
      return { kind: 'fatal', error: new Error('The client is disabled') }
    }
    // Read before compression awaits, so a cancel during it still applies once sends have resumed.
    const signal = this._otlpSendsController.signal

    // Serialised behind a guard: a payload too big to hold as one string throws
    // `RangeError` here, which escapes the tagged-outcome contract and leaves the
    // caller retrying a batch it can never send. Reported as too-large so it takes
    // the same halve-and-isolate path as a batch that serialises but is oversized.
    let serialized: string
    try {
      serialized = JSON.stringify(payload)
    } catch (error) {
      this.logMsgIfDebug(() =>
        console.warn(`[PostHog] Could not serialize a ${path} batch; reporting it as too large`, error)
      )
      return { kind: 'too-large', measuredLocally: true }
    }

    // Measured on the uncompressed payload: the endpoint decompresses the body
    // and applies its limit to what comes out, so one that gzips small is still
    // refused on its decompressed size. A batch the endpoint cannot accept is
    // reported without being sent — and before it is compressed — so the caller
    // halves it, and ultimately isolates and drops the one oversized record,
    // without spending a request or a gzip pass on each attempt.
    const payloadBytes = byteLengthOf(serialized)
    if (payloadBytes > OTLP_MAX_BODY_BYTES) {
      this.logMsgIfDebug(() =>
        console.warn(
          `[PostHog] Not sending a ${path} batch of ${payloadBytes} bytes: the endpoint accepts at most ${OTLP_MAX_BODY_BYTES}`
        )
      )
      return { kind: 'too-large', measuredLocally: true }
    }

    const url =
      auth === 'bearer'
        ? `${this.host}/i/v1/${path}`
        : `${this.host}/i/v1/${path}?token=${encodeURIComponent(this.projectToken)}`

    const gzippedPayload = !this.disableCompression ? await this.compressPayload(serialized) : null
    const body = gzippedPayload || serialized

    const fetchOptions: PostHogFetchOptions = {
      method: 'POST',
      headers: {
        ...this.getCustomHeaders(),
        'Content-Type': 'application/json',
        ...(auth === 'bearer' && { Authorization: `Bearer ${this.projectToken}` }),
        ...(gzippedPayload !== null && { 'Content-Encoding': 'gzip' }),
      },
      body,
    }

    try {
      await this.fetchWithRetry(
        url,
        fetchOptions,
        { type: 'successful-write' },
        {
          signal,
          retryCheck: (err) => {
            if (isPostHogFetchContentTooLargeError(err)) {
              return false
            }
            if (err instanceof PostHogFetchHttpError && err.retryAfterMs !== undefined) {
              // The endpoint named a wait. This loop retries on a fixed short
              // delay, so retrying here would spend every attempt inside the
              // window; hand it to the queue's backoff instead.
              return false
            }
            return isPostHogFetchRetryableError(err)
          },
        }
      )
      this.otlpBatchesSent++
      return { kind: 'ok' }
    } catch (err) {
      if (isPostHogFetchContentTooLargeError(err)) {
        return { kind: 'too-large' }
      }
      if (isPostHogFetchRetryableError(err)) {
        const retryAfterMs = err instanceof PostHogFetchHttpError ? err.retryAfterMs : undefined
        return {
          kind: 'retry-later',
          error: err,
          ...(retryAfterMs !== undefined && { retryAfterMs }),
          ...(signal.aborted && { cancelled: true as const }),
        }
      }
      return { kind: 'fatal', error: err }
    }
  }

  /**
   * Cancels the logs, metrics and traces sends in flight, and every one that starts until `resumeOtlpSends()`. They
   * report `retry-later` and keep their records. Lets a host stop at a deadline without retries keeping the process alive.
   */
  protected cancelOtlpSends(reason: Error): void {
    this._otlpSendsController.abort(reason)
  }

  /** Lets logs, metrics and traces sends run again after `cancelOtlpSends()`. */
  protected resumeOtlpSends(): void {
    if (this._otlpSendsController.signal.aborted) {
      this._otlpSendsController = new AbortController()
    }
  }

  async _sendLogsBatch(payload: OtlpLogsPayload): Promise<SendLogsBatchOutcome> {
    return this._sendOtlpBatch({ path: 'logs', auth: 'query-token', payload })
  }

  async _sendMetricsBatch(payload: OtlpMetricsPayload): Promise<SendMetricsBatchOutcome> {
    return this._sendOtlpBatch({ path: 'metrics', auth: 'query-token', payload })
  }

  /**
   * The `TracesHost._sendTracesBatch` implementation, so `PostHogTraces` can
   * use any core-based SDK as its host.
   *
   * Authenticates with `Authorization: Bearer` rather than the `?token=` query
   * parameter the logs and metrics senders use: it's the service's primary auth
   * path, and server runtimes have no CORS preflight to avoid.
   */
  async _sendTracesBatch(payload: OtlpTracesPayload): Promise<SendTracesBatchOutcome> {
    return this._sendOtlpBatch({ path: 'traces', auth: 'bearer', payload })
  }

  private fetchWithRetry<T>(
    url: string,
    options: PostHogFetchOptions,
    responseHandling: RequiredResponseHandling<T>,
    retryOptions?: Partial<RetriableOptions>,
    requestTimeout?: number
  ): Promise<T>
  private fetchWithRetry(
    url: string,
    options: PostHogFetchOptions,
    responseHandling: SuccessfulWriteResponseHandling,
    retryOptions?: Partial<RetriableOptions>,
    requestTimeout?: number
  ): Promise<void>
  private async fetchWithRetry<T>(
    url: string,
    options: PostHogFetchOptions,
    responseHandling: RequiredResponseHandling<T> | SuccessfulWriteResponseHandling,
    retryOptions?: Partial<RetriableOptions>,
    requestTimeout?: number
  ): Promise<T | void> {
    const body = options.body ? options.body : ''
    const reqByteLength = byteLengthOf(body)

    const retriableOptions = { ...this._retryOptions, ...retryOptions }
    let attempt = 0

    const { signal } = retriableOptions
    return await retriable(
      async () => {
        attempt++
        if (signal?.aborted) {
          throw new PostHogFetchNetworkError(signal.reason)
        }
        const ctrl = new AbortController()
        const timeoutMs = requestTimeout ?? this.requestTimeout
        const requestDeadline = Date.now() + timeoutMs
        let timer: ReturnType<typeof safeSetTimeout>
        let onCancel: (() => void) | undefined
        // `fetch` is SDK-injectable, so it may ignore abort while resolving headers or
        // consuming the body. Race both phases against one request deadline rather than
        // relying only on standards-compliant AbortSignal behavior.
        const deadline = new Promise<never>((_resolve, reject) => {
          timer = safeSetTimeout(() => {
            const timeoutError = createNamedError('AbortError', `Request timed out after ${timeoutMs}ms`)
            // Reject first so this error wins if an abort-aware injected fetch rejects synchronously.
            reject(timeoutError)
            ctrl.abort(timeoutError)
          }, timeoutMs)
          // Cancelled from outside, as at a process-exit deadline: end this attempt the same way as a timeout.
          onCancel = (): void => {
            reject(signal?.reason)
            ctrl.abort(signal?.reason)
          }
          signal?.addEventListener('abort', onCancel, { once: true })
        })

        let res: PostHogFetchResponse | undefined
        let responseAccepted = false
        let cancellation: Promise<void> | undefined
        const cancelBody = (): Promise<void> =>
          (cancellation ??= (async () => {
            try {
              await res?.body?.cancel()
            } catch {}
          })())

        try {
          let fetchPromise: Promise<PostHogFetchResponse>
          try {
            fetchPromise = this.fetch(url, {
              signal: ctrl.signal,
              ...options,
            })
          } catch (e) {
            throw new PostHogFetchNetworkError(e)
          }
          void fetchPromise
            .then((lateResponse) => {
              if (ctrl.signal.aborted && !responseAccepted) {
                // Release a late response from an injected fetch that ignored the header deadline.
                void Promise.resolve(lateResponse.body?.cancel()).catch(() => {})
              }
            })
            .catch(() => {})

          try {
            res = await Promise.race([fetchPromise, deadline])
            responseAccepted = true
          } catch (e) {
            // Fetch only throws on network errors or timeouts. The explicit deadline also
            // reaches injected fetch implementations that ignore the abort signal.
            throw new PostHogFetchNetworkError(e)
          }

          // If we're in no-cors mode, we can't access the response status.
          // We only throw on HTTP errors if we're not in no-cors mode.
          // https://developer.mozilla.org/en-US/docs/Web/API/Request/mode#no-cors
          const isNoCors = options.mode === 'no-cors'
          const maxSuccessStatus = responseHandling.type === 'successful-write' ? 300 : 400
          if (!isNoCors && (res.status < 200 || res.status >= maxSuccessStatus)) {
            // Read error bodies lazily so retryable statuses are retried immediately. The
            // getter still uses this attempt's deadline when diagnostics request the body.
            throw new PostHogFetchHttpError(res, reqByteLength, requestDeadline, ctrl)
          }

          if (responseHandling.type === 'successful-write') {
            try {
              await Promise.race([cancelBody(), deadline])
            } catch {
              // Once a write endpoint has returned success, a stalled body cancellation
              // must not retry the accepted payload. Cancellation was attempted for the
              // full remaining deadline and continues best-effort in `finally`.
            }
            return
          }

          try {
            return await Promise.race([responseHandling.consume(res), deadline])
          } catch (e) {
            if (ctrl.signal.aborted) {
              throw new PostHogFetchNetworkError(e)
            }
            throw e
          }
        } finally {
          clearTimeout(timer)
          if (onCancel) {
            signal?.removeEventListener('abort', onCancel)
          }
          if (ctrl.signal.aborted && res) {
            // Do not await after the deadline: injected body cancellation may itself never settle.
            void cancelBody()
          }
        }
      },
      {
        ...retriableOptions,
        retryCheck: (error) => {
          const shouldRetry = !signal?.aborted && retriableOptions.retryCheck(error)
          if (shouldRetry && attempt <= retriableOptions.retryCount && error instanceof PostHogFetchHttpError) {
            // This response will not be surfaced, so release its body without delaying the retry.
            error.cancelResponseBody()
          }
          return shouldRetry
        },
      }
    )
  }

  async _shutdown(shutdownTimeoutMs: number = 30000): Promise<void> {
    // A little tricky - we want to have a max shutdown time and enforce it, even if that means we have some
    // dangling promises. We'll keep track of the timeout and resolve/reject based on that.

    await this._initPromise
    let hasTimedOut = false
    const deadline = Date.now() + shutdownTimeoutMs
    this.clearFlushTimer()

    if (this.disabled) {
      return
    }

    const doShutdown = async (): Promise<void> => {
      try {
        await this.promiseQueue.join()

        while (true) {
          const hasQueuedEvents = this.getActiveQueueRoutes().some((route) => this.getRouteQueue(route).length > 0)

          if (!hasQueuedEvents) {
            break
          }

          const holdMs = this.flushHoldMs()
          if (holdMs > 0) {
            if (Date.now() + holdMs >= deadline) {
              this._logger.warn('Shutdown stopped draining: the endpoint asked to wait past the shutdown timeout.')
              break
            }
            await new Promise<void>((resolve) => safeSetTimeout(resolve, holdMs))
            if (hasTimedOut) {
              break
            }
            continue
          }

          const dequeuedBeforeFlush = this._dequeuedMessagesCount

          // flush again to make sure we send all events, some of which might've been added
          // while we were waiting for the pending promises to resolve
          // For example, see sendFeatureFlags in posthog-node/src/posthog-node.ts::capture
          await this.flush()

          if (hasTimedOut) {
            break
          }

          if (this._dequeuedMessagesCount === dequeuedBeforeFlush) {
            this._logger.warn(
              'Shutdown flush completed but did not send any queued events. Stopping drain to avoid a loop.'
            )
            break
          }
        }
      } catch (e) {
        if (!isPostHogFetchError(e)) {
          throw e
        }

        await logFlushError(e)
      }
    }

    return raceWithTimeout(doShutdown(), shutdownTimeoutMs, () => {
      this._logger.critical('Timeout while shutting down PostHog. Some events may not have been sent.', {
        shutdownTimeoutMs,
      })
      hasTimedOut = true
    })
  }

  /**
   * Shuts down the PostHog instance and ensures all events are sent.
   *
   * Call shutdown() once before the process exits to ensure that all events have been sent and all promises
   * have resolved. Do not use this function if you intend to keep using this PostHog instance after calling it.
   * Use flush() for per-request cleanup instead.
   *
   * {@label Initialization}
   *
   * @example
   * ```js
   * // shutdown before process exit
   * process.on('SIGINT', async () => {
   *   await posthog.shutdown()
   *   process.exit(0)
   * })
   * ```
   *
   * @public
   *
   * @param {number} [shutdownTimeoutMs=30000] Maximum time to wait for shutdown in milliseconds
   * @returns {Promise<void>} A promise that resolves when shutdown is complete
   */
  async shutdown(shutdownTimeoutMs: number = 30000): Promise<void> {
    if (this.shutdownPromise) {
      this._logger.warn(
        'shutdown() called while already shutting down. shutdown() is meant to be called once before process exit - use flush() for per-request cleanup'
      )
    } else {
      this.shutdownPromise = this._shutdown(shutdownTimeoutMs).finally(() => {
        this.shutdownPromise = null
      })
    }
    return this.shutdownPromise
  }
}
