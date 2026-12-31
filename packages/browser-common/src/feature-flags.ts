import { addEventListener, eachArray, entries, extend } from './utils/general-utils'
import type { ApiResponse, Client, SendRequestInit } from './client'
import type { Disposable } from './disposable'
import type { Extension } from './extension'
import type { FlagsResponse } from './types/feature-flags'
import type {
    FeatureFlagsCallback,
    EarlyAccessFeatureCallback,
    EarlyAccessFeatureResponse,
    Properties,
    JsonType,
    EarlyAccessFeature,
    RemoteConfigFeatureFlagCallback,
    EarlyAccessFeatureStage,
    FeatureFlagDetail,
    FeatureFlagResult,
    FeatureFlagOptions,
    IsFeatureEnabledOptions,
    OverrideFeatureFlagsOptions,
    FeatureFlagOverrideOptions,
} from '@posthog/types'
import type { FeatureFlagsConfigSource } from './feature-flags-config'

import {
    PERSISTENCE_EARLY_ACCESS_FEATURES,
    PERSISTENCE_ACTIVE_FEATURE_FLAGS,
    PERSISTENCE_FEATURE_FLAG_DETAILS,
    PERSISTENCE_FEATURE_FLAG_ERRORS,
    PERSISTENCE_FEATURE_FLAG_EVALUATED_AT,
    PERSISTENCE_FEATURE_FLAG_REQUEST_ID,
    PERSISTENCE_MINIMAL_FLAG_CALLED_EVENTS,
    ENABLED_FEATURE_FLAGS,
    STORED_GROUP_PROPERTIES_KEY,
    STORED_PERSON_PROPERTIES_KEY,
    FLAG_CALL_REPORTED,
    FLAG_CALL_REPORTED_SESSION_ID,
    PERSISTENCE_FEATURE_FLAG_PAYLOADS,
    PERSISTENCE_OVERRIDE_FEATURE_FLAGS,
    PERSISTENCE_OVERRIDE_FEATURE_FLAG_PAYLOADS,
    DOM_EVENT_VISIBILITYCHANGE,
} from './constants'

import {
    hasOwnProperty,
    isUndefined,
    isArray,
    isObject,
    getEnabledFromValue,
    getVariantFromValue,
    minimalFlagCalledEventsKeepOf,
    parsePayload,
    type Logger,
} from '@posthog/core'
import { createLogger } from './utils/logger'
import { getTimezone } from './utils/timezone'
import { continueWith } from './utils/promise-utils'
import { isStatusZeroFailureCircuitBreakerTripped, updateStatusZeroFailureCount } from './utils/request-reachability'

const logger = /* @__PURE__ */ createLogger('[FeatureFlags]')
const forceDebugLogger = /* @__PURE__ */ createLogger('[FeatureFlags]', { debugEnabled: true })
const FLAG_TIMEOUT_MSG = '" failed. Feature flags didn\'t load in time.'
// Mirrors the event retry queue's status-0 budget: repeated requests that die
// before any HTTP response while the browser reports itself online are usually
// deterministically blocked (ad blocker, CORS, extension). Stop periodic /flags
// refreshes after this many consecutive failures until connectivity changes.
const MAX_CONSECUTIVE_FLAGS_STATUS_ZERO_FAILURES = 3

// Gateway statuses worth a second attempt. `@posthog/core` also retries every
// transport-level failure, but the browser cannot copy that wholesale: a status-0
// response here is usually an ad blocker, an extension or CORS, which is precisely why
// MAX_CONSECUTIVE_FLAGS_STATUS_ZERO_FAILURES exists. Retrying those would just add a
// second doomed request for the users who are already worst served.
//
// The exception is a timeout, which the browser can tell apart by its AbortError and
// which is genuinely transient, so that one case is retried alongside 502/504.
const RETRYABLE_FLAGS_HTTP_STATUSES = [502, 504]
// Shorter than core's 3s `fetchRetryDelay`: `/flags` gates what the page renders, so the
// budget here is a user waiting on UI rather than a server batching a flush. With the
// default single retry the worst case stays bounded at timeout + this + timeout.
const FLAGS_RETRY_DELAY_MS = 500

const isFlagsTimeout = (response: ApiResponse): boolean =>
    response.statusCode === 0 && response.error instanceof Error && response.error.name === 'AbortError'

const isRetryableFlagsResponse = (response: ApiResponse): boolean =>
    RETRYABLE_FLAGS_HTTP_STATUSES.includes(response.statusCode) || isFlagsTimeout(response)

/** Longest interval the automatic refresh backs off to while the page has no user interaction. */
const MAX_IDLE_REFRESH_INTERVAL_MS = 60 * 60 * 1000
// Input-origin events only: a `scroll` event also fires for scrollTo/scrollTop/scrollIntoView,
// so an auto-scrolling carousel on a signage page would keep cancelling the idle backoff.
const USER_INTERACTION_EVENTS = ['click', 'keydown', 'wheel', 'touchstart', 'pointerdown']

type FeatureFlagsState = {
    [PERSISTENCE_ACTIVE_FEATURE_FLAGS]?: string[]
    [ENABLED_FEATURE_FLAGS]?: Record<string, string | boolean>
    [PERSISTENCE_FEATURE_FLAG_DETAILS]?: Record<string, FeatureFlagDetail>
    [PERSISTENCE_FEATURE_FLAG_PAYLOADS]?: Record<string, JsonType>
    [PERSISTENCE_FEATURE_FLAG_REQUEST_ID]?: string
    [PERSISTENCE_FEATURE_FLAG_EVALUATED_AT]?: number
    // The keep list when the server sent one, otherwise the boolean gate.
    [PERSISTENCE_MINIMAL_FLAG_CALLED_EVENTS]?: boolean | string[]
    [PERSISTENCE_FEATURE_FLAG_ERRORS]?: string[]
    [PERSISTENCE_OVERRIDE_FEATURE_FLAGS]?: Record<string, string | boolean>
    [PERSISTENCE_OVERRIDE_FEATURE_FLAG_PAYLOADS]?: Record<string, JsonType>
    [FLAG_CALL_REPORTED]?: Record<string, string[]>
    [FLAG_CALL_REPORTED_SESSION_ID]?: string
    [STORED_PERSON_PROPERTIES_KEY]?: Properties
    [STORED_GROUP_PROPERTIES_KEY]?: Record<string, Properties>
    [PERSISTENCE_EARLY_ACCESS_FEATURES]?: EarlyAccessFeature[]
}

/**
 * Error type constants for the $feature_flag_error property.
 *
 * These values are sent in analytics events to track flag evaluation failures.
 * They should not be changed without considering impact on existing dashboards
 * and queries that filter on these values.
 */
export const FeatureFlagError = {
    ERRORS_WHILE_COMPUTING: 'errors_while_computing_flags',
    FLAG_MISSING: 'flag_missing',
    EVALUATION_FAILED: 'evaluation_failed',
    QUOTA_LIMITED: 'quota_limited',
    TIMEOUT: 'timeout',
    CONNECTION_ERROR: 'connection_error',
    UNKNOWN_ERROR: 'unknown_error',
    apiError: (status: number | string) => `api_error_${status}`,
} as const

const filterFailedFlagValues = <T>(
    values: Record<string, T> | undefined,
    details: Record<string, FeatureFlagDetail> | undefined
): Record<string, T> => {
    const failedKeys = Object.keys(details || {}).filter((key) => details?.[key]?.failed)
    if (!failedKeys.length) {
        return values || {}
    }
    const filtered = { ...values }
    failedKeys.forEach((key) => delete filtered[key])
    return filtered
}

const withoutFailedDetails = (
    details: Record<string, FeatureFlagDetail>,
    evaluatedKeys: string[]
): Record<string, FeatureFlagDetail> => {
    const remainingDetails = { ...details }
    evaluatedKeys.forEach((key) => {
        if (remainingDetails[key]?.failed) {
            delete remainingDetails[key]
        }
    })
    return remainingDetails
}

const mergesIntoCurrentState = (response: Partial<FlagsResponse>, options?: { partialResponse?: boolean }): boolean =>
    !!options?.partialResponse || !!response.errorsWhileComputingFlags

/** Converts an array of flag names to a Record where each flag is set to true. */
const arrayToFlagsRecord = (flags: string[]): Record<string, true> => {
    const flagsObj: Record<string, true> = {}
    for (let i = 0; i < flags.length; i++) {
        flagsObj[flags[i]!] = true
    }
    return flagsObj
}

export const filterActiveFeatureFlags = (featureFlags?: Record<string, string | boolean>) => {
    const activeFeatureFlags: Record<string, string | boolean> = {}
    for (const [key, value] of entries(featureFlags || {})) {
        if (value) {
            activeFeatureFlags[key] = value
        }
    }
    return activeFeatureFlags
}

export const parseFlagsResponse = (
    response: Partial<FlagsResponse>,
    currentFlags: Record<string, string | boolean> = {},
    currentFlagPayloads: Record<string, JsonType> = {},
    currentFlagDetails: Record<string, FeatureFlagDetail> = {},
    options?: { partialResponse?: boolean },
    responseLogger: Logger = logger
): FeatureFlagsState | undefined => {
    const normalizedResponse = normalizeFlagsResponse(response, responseLogger)
    const flagDetails = normalizedResponse.flags
    const featureFlags = normalizedResponse.featureFlags
    const flagPayloads = normalizedResponse.featureFlagPayloads

    if (!featureFlags) {
        return // <-- This early return means we don't update anything, which is good.
    }

    const requestId = response['requestId']
    const evaluatedAt = response['evaluatedAt']

    // using the v1 api
    if (isArray(featureFlags)) {
        responseLogger.warn('v1 of the feature flags endpoint is deprecated. Please use the latest version.')
        const $enabled_feature_flags: Record<string, boolean> = {}
        if (featureFlags) {
            for (let i = 0; i < featureFlags.length; i++) {
                $enabled_feature_flags[featureFlags[i]] = true
            }
        }
        return {
            [PERSISTENCE_ACTIVE_FEATURE_FLAGS]: featureFlags,
            [ENABLED_FEATURE_FLAGS]: $enabled_feature_flags,
            [PERSISTENCE_FEATURE_FLAG_DETAILS]: withoutFailedDetails(currentFlagDetails, featureFlags),
            // A recovered key must not inherit a failed placeholder's payload.
            [PERSISTENCE_FEATURE_FLAG_PAYLOADS]: filterFailedFlagValues(currentFlagPayloads, currentFlagDetails),
            // Legacy responses never carry the gate — fail safe to full events.
            [PERSISTENCE_MINIMAL_FLAG_CALLED_EVENTS]: false,
        }
    }

    // using the v2+ api
    const keep = minimalFlagCalledEventsKeepOf(response.minimalFlagCalledEventsKeep)
    let newFeatureFlags = featureFlags
    let newFeatureFlagPayloads = flagPayloads
    let newFeatureFlagDetails = flagDetails
    if (mergesIntoCurrentState(response, options)) {
        const hasOwnCachedValue = (key: string): boolean =>
            Object.prototype.hasOwnProperty.call(currentFlags, key) && !isUndefined(currentFlags[key])
        // Only partial or response-wide errored refreshes retain prior successful values.
        // Normalization has already removed failed values and payloads from the incoming maps.
        const evaluatedFlagKeys = Object.keys(newFeatureFlags)
        const evaluatedPayloads = newFeatureFlagPayloads || {}
        newFeatureFlags = { ...currentFlags, ...newFeatureFlags }
        newFeatureFlagPayloads = { ...currentFlagPayloads, ...evaluatedPayloads }
        if (options?.partialResponse || flagDetails) {
            evaluatedFlagKeys.forEach((key) => {
                if (!(key in evaluatedPayloads)) {
                    delete newFeatureFlagPayloads?.[key]
                }
            })
        }
        newFeatureFlagDetails = flagDetails
            ? {
                  ...currentFlagDetails,
                  ...Object.fromEntries(
                      Object.entries(flagDetails).filter(([key, detail]) => !detail.failed || !hasOwnCachedValue(key))
                  ),
              }
            : withoutFailedDetails(currentFlagDetails, evaluatedFlagKeys)
    }

    return {
        [PERSISTENCE_ACTIVE_FEATURE_FLAGS]: Object.keys(filterActiveFeatureFlags(newFeatureFlags)),
        [ENABLED_FEATURE_FLAGS]: newFeatureFlags || {},
        [PERSISTENCE_FEATURE_FLAG_PAYLOADS]: newFeatureFlagPayloads || {},
        [PERSISTENCE_FEATURE_FLAG_DETAILS]: newFeatureFlagDetails || {},
        // Overwritten on every flags response: an absent field flips the gate off, so
        // bootstrap/locally injected flags always fail safe to full events.
        // The list shares the gate's key because an older SDK that knows the key overwrites it, never sends it
        // as an event property, and reads anything but `true` as full events.
        [PERSISTENCE_MINIMAL_FLAG_CALLED_EVENTS]: keep.length ? keep : response.minimalFlagCalledEvents === true,
        ...(requestId ? { [PERSISTENCE_FEATURE_FLAG_REQUEST_ID]: requestId } : {}),
        ...(evaluatedAt ? { [PERSISTENCE_FEATURE_FLAG_EVALUATED_AT]: evaluatedAt } : {}),
    }
}

const normalizeFlagsResponse = (response: Partial<FlagsResponse>, responseLogger: Logger): Partial<FlagsResponse> => {
    const flagDetails = response['flags']

    if (flagDetails) {
        // This is a /flags?v=2 response, or the v2 rendering of a later version's response.

        // Map of flag keys to flag values: Record<string, string | boolean>
        const featureFlags = Object.fromEntries(
            Object.keys(flagDetails)
                .filter((flag) => !flagDetails[flag]!.failed)
                .map((flag) => [flag, flagDetails[flag]!.variant ?? flagDetails[flag]!.enabled])
        )
        // Map of flag keys to flag payloads: Record<string, JsonType>
        const featureFlagPayloads = Object.fromEntries(
            Object.keys(flagDetails)
                .filter((flag) => !flagDetails[flag]!.failed && flagDetails[flag]!.enabled)
                .filter((flag) => !isUndefined(flagDetails[flag]!.metadata?.payload))
                .map((flag) => [flag, flagDetails[flag]!.metadata?.payload])
        )
        return { ...response, featureFlags, featureFlagPayloads }
    } else if (response['featureFlags']) {
        // The response has no `flags` key but does carry top-level `featureFlags`, which is the
        // shape returned by older servers that don't understand `?v=2`. A valid v2 response with no
        // flags (e.g. a project without any feature flags) legitimately omits `flags`, so we must
        // not warn in that case.
        responseLogger.warn(
            'Using an older version of the feature flags endpoint. Please upgrade your PostHog server to the latest version'
        )
    }
    return response
}

export const QuotaLimitedResource = {
    FeatureFlags: 'feature_flags',
    Recordings: 'recordings',
} as const
export type QuotaLimitedResource = (typeof QuotaLimitedResource)[keyof typeof QuotaLimitedResource]

export interface FeatureFlagsReloadResult {
    /** loaded: evaluation completed; error: request/evaluation failed; skipped: evaluation unavailable; cancelled: reset/disposal. */
    status: 'loaded' | 'error' | 'skipped' | 'cancelled'
}

type ReloadCompletion = (result: FeatureFlagsReloadResult) => void

/**
 * The `/flags` response a client requests and how it reads it. `version` is sent as the `v` query
 * parameter, and `read` reads the response body that version selects into the v2 shape that the
 * rest of this module reads. The two are one seam, so a client cannot request one version and read
 * another.
 *
 * @internal
 */
export interface FlagsResponseFormat {
    readonly version: 2 | 4
    /** `withoutTypedValues` says that the body has a record a server that does not serve `version` sends. */
    readonly read?: (body: Partial<FlagsResponse>) => { body: Partial<FlagsResponse>; withoutTypedValues: boolean }
    /**
     * A stored flag record as the public getters return it: without the members that `read` stores
     * with a record and no public type declares. A format without it stores no such members.
     */
    readonly publicDetail?: (detail: FeatureFlagDetail) => FeatureFlagDetail
    /**
     * Builds the config version 2 flag events of a read from the stored record of the flag, or
     * returns `undefined` when that record is not a config version 2 record or did not supply
     * `response`. A format without it sends `$feature_flag_called` as before.
     */
    readonly flagEvents?: (params: {
        key: string
        response: string | boolean | undefined
        groups: Readonly<Record<string, string>>
        record: FeatureFlagDetail | undefined
    }) => ConfigVersion2FlagEvents | undefined
}

/**
 * How the client captures a config version 2 flag event, after its own and the super properties
 * are merged: it drops the `omit` names, so a super property cannot add a field the event never
 * carries, and a minimal `$feature_flag_called` keeps the `keep` names on top of the shared
 * allowlist.
 *
 * @internal
 */
export type FlagEventCapture = {
    readonly omit: readonly string[]
    readonly keep: readonly string[]
    /** The client calls it when application code that runs during capture throws and the event is dropped. */
    readonly failed?: () => void
    /**
     * The client calls it with the event's properties once they hold the distinct ID, groups,
     * session and person-processing setting of the capture, before application code runs, and
     * drops the event when it returns `false`.
     */
    readonly resolved?: (properties: Record<string, unknown>) => boolean
}

/**
 * One flag event of a read.
 *
 * @internal
 */
export type FlagEvent = {
    readonly event: string
    readonly properties: Record<string, unknown>
    readonly capture: FlagEventCapture
}

/**
 * The config version 2 flag events of a read: `$feature_flag_called` and, for a complete
 * experiment split, `$experiment_exposure`. Each is sent once per dedupe key. `build` makes both
 * events from the properties the read's `$feature_flag_called` carries, and is called only when
 * one of them is sent.
 *
 * @internal
 */
export type ConfigVersion2FlagEvents = {
    readonly calledKey: string
    /** Present only for a complete experiment split. */
    readonly exposureKey: string | undefined
    readonly build: (flagCalledProperties: Record<string, unknown>) => {
        called: FlagEvent
        exposure: FlagEvent | undefined
    }
}

const FLAGS_RESPONSE_V2: FlagsResponseFormat = { version: 2 }

// The most reported calls a flag keeps once it stores config version 2 keys. Those keys include
// the groups, so each group context adds keys. A new key evicts the oldest ones, so the stored
// reported calls stay bounded and are never cleared because they are full.
const MAX_REPORTED_CALLS_PER_FLAG = 10

/** Who read a flag, and where. An exposure is reported only in the context of its read. */
type FlagCallContext = {
    distinctId: string | undefined
    groups: Readonly<Record<string, string>>
    sessionId: string | undefined
}

/** A flag read that is not reported yet. */
type PendingFlagCall = {
    value: string
    payload: JsonType
    /** The dedupe key of the read's config version 2 `$feature_flag_called`, when it has one. */
    calledKey: string | undefined
    context: FlagCallContext
}

/** Whether two JSON values are equal. The members of an object can come in any order. */
const isSameJson = (a: any, b: any): boolean => {
    if (a !== Object(a) || b !== Object(b) || isArray(a) !== isArray(b)) {
        return a === b
    }
    const keys = Object.keys(a)
    return keys.length === Object.keys(b).length && keys.every((key) => isSameJson(a[key], b[key]))
}

const isSamePayload = (a: JsonType, b: JsonType): boolean =>
    isSameJson(parsePayload(a) ?? null, parsePayload(b) ?? null)

const isSameFlagCallContext = (a: FlagCallContext, b: FlagCallContext): boolean =>
    a.distinctId === b.distinctId && a.sessionId === b.sessionId && isSameJson(a.groups, b.groups)

export class PostHogFeatureFlags implements Extension {
    readonly name: string = 'featureFlags'
    _override_warning: boolean = false
    featureFlagEventHandlers: FeatureFlagsCallback[] = []
    $anon_distinct_id: string | undefined
    private _window: Window | undefined
    private _document: Document | undefined
    private _client: Client | undefined
    private _initializingClient: Client | undefined
    private _logger: Client['logger'] = logger
    private _dynamicProperties: Disposable | undefined
    private _crossTabPersistenceUnsubscribe: (() => void) | undefined
    private _baseEventProperties: Record<string, unknown> = {}
    private _eventPropertiesWithFlagValues: Record<string, unknown> = {}
    // Bootstrap values are a transient view over the last durable flag snapshot.
    private _bootstrapState: FeatureFlagsState | undefined
    private _reloadingHandlers: Array<() => void> = []
    private _pendingReloads = new Set<ReloadCompletion>()
    private _activeReloads = new Set<ReloadCompletion>()
    private _hasLoadedFlags: boolean = false
    private _requestInFlight: boolean = false
    private _requestGeneration: number = 0
    private _reloadingDisabled: boolean = false
    private _additionalReloadRequested: boolean = false
    private _reloadDebouncer: ReturnType<typeof setTimeout> | undefined
    private _firingFeatureFlagsCallbacks: boolean = false
    // Flags read while capture was off or the client rate limit was on
    private _flagCallsPendingCapture = new Map<string, PendingFlagCall>()
    private _sendingFlagCallsPendingCapture: boolean = false
    // Flags read with a bootstrapped value, until a response brings their record
    private _flagCallsPendingRecord = new Map<string, PendingFlagCall>()
    private _flagsLoadedFromRemote: boolean = false
    private _staleCacheRefreshTriggered: boolean = false
    private _consecutiveStatusZeroFailures: number = 0
    private _refreshInterval: ReturnType<typeof setInterval> | undefined
    private _refreshIntervalMs: number | undefined
    private _dueRefreshIntervalMs: number | undefined
    private _hadUserInteraction: boolean = false
    private _lastRefreshAt: number | undefined
    private readonly _configSource: FeatureFlagsConfigSource
    // Whether this client has logged that /flags sent records without typed values.
    private _loggedResponseWithoutTypedValues: boolean = false
    // How the client captures each config version 2 flag event that is on its way through capture,
    // by the properties object the event was captured with.
    private _flagEventCaptures = new WeakMap<object, FlagEventCapture>()
    // How often the capture of each config version 2 flag event threw since the page loaded or the
    // identity changed, by flag key and dedupe key.
    private _flagEventCaptureThrows = new Map<string, number>()

    constructor(configSource: FeatureFlagsConfigSource) {
        this._configSource = configSource
    }

    /**
     * The `/flags` response this client requests and how it reads it. The default requests `v=2`
     * and reads the body as sent. A client opts in to another version by overriding this, so no
     * client changes the version it requests without its own change. This is an SDK seam, not a
     * user option.
     */
    protected get _responseFormat(): FlagsResponseFormat {
        return FLAGS_RESPONSE_V2
    }

    /** Host persistence may merge flag snapshots across tabs independently of KV writes. */
    protected get _crossTabPersistence():
        | {
              onCrossTabFeatureFlagChange(handler: () => void): () => void
              markCrossTabFeatureFlagChanges(changes: Record<string, readonly string[] | true>): void
              reconcileFeatureFlagsBeforeMerge?(): boolean
          }
        | undefined {
        return undefined
    }

    protected _onConfigUpdated(): void {
        this._rearmStaleRefreshIfFresh()
        if (this._client) {
            this._syncAutomaticRefresh()
        }
    }

    setup(client: Client): void | Promise<void> {
        try {
            this._window = typeof window === 'undefined' ? undefined : window
            this._document = typeof document === 'undefined' ? undefined : document
        } catch {
            this._window = undefined
            this._document = undefined
        }
        this._initializingClient = client
        this._logger = client.logger.createLogger('[FeatureFlags]')
        return continueWith(client.kv.initialize(), () => {
            if (this._initializingClient !== client) {
                return
            }
            this._initializingClient = undefined
            this._client = client
            this._finishSetup(client)
        })
    }

    private _finishSetup(client: Client): void {
        if (this._client !== client) {
            return
        }
        if (this._window) {
            addEventListener(this._window, 'online', this._onOnline)
        }
        this._syncAutomaticRefresh()
        this._dynamicProperties = client.registerDynamicEventProperties(() =>
            this._isCacheStale() ? this._baseEventProperties : this._eventPropertiesWithFlagValues
        )
        this._crossTabPersistenceUnsubscribe = this._crossTabPersistence?.onCrossTabFeatureFlagChange(() => {
            this._clearBootstrapState()
            this._rearmStaleRefreshIfFresh()
            this._rebuildEventProperties()
            this._fireFeatureFlagsCallbacks()
        })
        this._rebuildEventProperties()
        return this.initialize()
    }

    private _onOnline = (): void => {
        const wasTripped = this._hasStatusZeroCircuitBreakerTripped()
        this._consecutiveStatusZeroFailures = 0
        if (wasTripped) {
            this.reloadFeatureFlags()
        }
    }

    private _refreshIfDue = (): void => {
        const refreshIntervalMs = this._refreshIntervalMs
        const dueIntervalMs = this._dueRefreshIntervalMs ?? refreshIntervalMs
        if (
            isUndefined(refreshIntervalMs) ||
            isUndefined(dueIntervalMs) ||
            this._config.remoteRequestsDisabled ||
            !this._document ||
            this._document.visibilityState === 'hidden' ||
            Date.now() - (this._lastRefreshAt ?? 0) < dueIntervalMs
        ) {
            return
        }

        // An idle page (a kiosk or a signage screen) would otherwise poll forever, so back off
        // while nobody interacts with it and return to the configured interval when somebody does.
        this._dueRefreshIntervalMs =
            this._hadUserInteraction || !this._config.idleRefreshBackoff
                ? refreshIntervalMs
                : Math.min(dueIntervalMs * 2, MAX_IDLE_REFRESH_INTERVAL_MS)
        this._hadUserInteraction = false
        this.reloadFeatureFlags()
        this._scheduleNextRefresh()
    }

    private _onUserInteraction = (): void => {
        if (this._hadUserInteraction && this._dueRefreshIntervalMs === this._refreshIntervalMs) {
            return
        }
        this._resumeConfiguredInterval()
    }

    private _onVisibilityChange = (): void => {
        if (this._document?.visibilityState === 'visible') {
            // Deliberately not through _onUserInteraction: refreshes fall due while the page is
            // hidden, and an interaction from before it was hidden would skip the due check here.
            this._resumeConfiguredInterval()
        }
    }

    private _resumeConfiguredInterval(): void {
        this._hadUserInteraction = true
        this._dueRefreshIntervalMs = this._refreshIntervalMs
        this._refreshIfDue()
    }

    private _syncAutomaticRefresh(): void {
        const configuredIntervalMs = this._config.refreshIntervalMs
        const refreshIntervalMs =
            !this._config.remoteRequestsDisabled &&
            this._document &&
            !isUndefined(configuredIntervalMs) &&
            configuredIntervalMs > 0
                ? configuredIntervalMs
                : undefined
        if (!this._config.idleRefreshBackoff) {
            this._dueRefreshIntervalMs = refreshIntervalMs
        }
        if (refreshIntervalMs === this._refreshIntervalMs) {
            return
        }

        this._stopAutomaticRefresh()
        if (isUndefined(refreshIntervalMs)) {
            return
        }

        this._refreshIntervalMs = refreshIntervalMs
        this._dueRefreshIntervalMs = refreshIntervalMs
        this._scheduleNextRefresh()
        if (this._document?.addEventListener) {
            addEventListener(this._document, DOM_EVENT_VISIBILITYCHANGE, this._onVisibilityChange)
            eachArray(USER_INTERACTION_EVENTS, (eventName) => {
                addEventListener(this._document, eventName, this._onUserInteraction, { capture: true })
            })
        }
    }

    private _scheduleNextRefresh(): void {
        if (isUndefined(this._refreshIntervalMs)) {
            return
        }
        if (!isUndefined(this._refreshInterval)) {
            clearInterval(this._refreshInterval)
        }
        this._lastRefreshAt = Date.now()
        this._refreshInterval = setInterval(this._refreshIfDue, this._refreshIntervalMs)
    }

    private _stopAutomaticRefresh(): void {
        if (!isUndefined(this._refreshInterval)) {
            clearInterval(this._refreshInterval)
            this._refreshInterval = undefined
            this._document?.removeEventListener?.(DOM_EVENT_VISIBILITYCHANGE, this._onVisibilityChange)
            eachArray(USER_INTERACTION_EVENTS, (eventName) => {
                this._document?.removeEventListener?.(eventName, this._onUserInteraction, { capture: true })
            })
        }
        this._refreshIntervalMs = undefined
        this._dueRefreshIntervalMs = undefined
        this._hadUserInteraction = false
        this._lastRefreshAt = undefined
    }

    destroy(): void {
        this._dispose()
    }

    dispose(): void {
        this._dispose()
    }

    private _dispose(): void {
        this._stopAutomaticRefresh()
        this._requestGeneration++
        this._additionalReloadRequested = false
        this._initializingClient = undefined
        this._settleReloads(this._pendingReloads, 'cancelled')
        this._settleReloads(this._activeReloads, 'cancelled')
        if (!this._client) {
            return
        }
        this._clearDebouncer()
        this._dynamicProperties?.dispose()
        this._dynamicProperties = undefined
        this._crossTabPersistenceUnsubscribe?.()
        this._crossTabPersistenceUnsubscribe = undefined
        this._reloadingHandlers = []
        this._window?.removeEventListener('online', this._onOnline)
        this._client = undefined
    }

    private get _config() {
        return this._configSource.get()
    }

    private _prop<Key extends keyof FeatureFlagsState>(key: Key): FeatureFlagsState[Key] | undefined {
        if (this._bootstrapState && key in this._bootstrapState) {
            return this._bootstrapState[key]
        }
        return this._client?.kv.get<FeatureFlagsState[Key]>(key)
    }

    private _clearBootstrapState(): boolean {
        if (!this._bootstrapState) {
            return false
        }
        this._bootstrapState = undefined
        return true
    }

    private _fallBackToPersistedFlags(): boolean {
        if (isUndefined(this._client?.kv.get(ENABLED_FEATURE_FLAGS))) {
            return false
        }
        return this._clearBootstrapState()
    }

    private _set(properties: FeatureFlagsState): void {
        this._persist(() => this._client?.kv.set(properties))
    }

    private _markCrossTabFeatureFlagSnapshot(
        statePatch: FeatureFlagsState,
        response: Partial<FlagsResponse>,
        partialResponse: boolean
    ): void {
        if (!this._crossTabPersistence || !statePatch[ENABLED_FEATURE_FLAGS]) {
            return
        }

        const previousFlags = this._prop(ENABLED_FEATURE_FLAGS) || {}
        const nextFlags = statePatch[ENABLED_FEATURE_FLAGS] || {}
        const responseFlags = response.flags || response.featureFlags
        const successfulResponseFlagKeys = response.flags
            ? Object.entries(response.flags)
                  .filter(([, detail]) => !detail?.failed)
                  .map(([key]) => key)
            : []
        const isIncompleteResponse = !!response.errorsWhileComputingFlags && !!response.flags
        const ownedFlagKeys =
            isIncompleteResponse || (partialResponse && !!response.flags)
                ? successfulResponseFlagKeys
                : partialResponse && !isArray(responseFlags)
                  ? Object.keys(responseFlags || {})
                  : Array.from(new Set([...Object.keys(previousFlags), ...Object.keys(nextFlags)]))
        const previousPayloads = this._prop(PERSISTENCE_FEATURE_FLAG_PAYLOADS) || {}
        const nextPayloads = statePatch[PERSISTENCE_FEATURE_FLAG_PAYLOADS] || {}
        const ownedPayloadKeys =
            isIncompleteResponse || partialResponse
                ? ownedFlagKeys
                : Array.from(new Set([...Object.keys(previousPayloads), ...Object.keys(nextPayloads)]))
        const ownsCompleteSnapshot = !isIncompleteResponse && !partialResponse
        const flagOwnership = ownsCompleteSnapshot ? true : ownedFlagKeys
        const payloadOwnership = ownsCompleteSnapshot ? true : ownedPayloadKeys
        const changes: Record<string, readonly string[] | true> = {
            [PERSISTENCE_ACTIVE_FEATURE_FLAGS]: flagOwnership,
            [ENABLED_FEATURE_FLAGS]: flagOwnership,
            [PERSISTENCE_FEATURE_FLAG_PAYLOADS]: payloadOwnership,
        }
        if (statePatch[PERSISTENCE_FEATURE_FLAG_DETAILS]) {
            changes[PERSISTENCE_FEATURE_FLAG_DETAILS] = flagOwnership
        }
        for (const key of [
            PERSISTENCE_FEATURE_FLAG_REQUEST_ID,
            PERSISTENCE_FEATURE_FLAG_EVALUATED_AT,
            PERSISTENCE_MINIMAL_FLAG_CALLED_EVENTS,
        ] as const) {
            if (!isUndefined(statePatch[key])) {
                changes[key] = true
            }
        }

        this._crossTabPersistence.markCrossTabFeatureFlagChanges(changes)
    }

    private _remove(keys: keyof FeatureFlagsState | readonly (keyof FeatureFlagsState)[]): void {
        this._persist(() => this._client?.kv.remove(keys))
    }

    private _persist(operation: () => void): void {
        try {
            operation()
        } catch (error) {
            this._logger.error('Failed to update feature flag persistence', error)
        }
    }

    private _rebuildEventProperties(): void {
        const common: Record<string, unknown> = {}
        const flagDetails = this._prop(PERSISTENCE_FEATURE_FLAG_DETAILS)
        for (const key of [PERSISTENCE_FEATURE_FLAG_REQUEST_ID, PERSISTENCE_OVERRIDE_FEATURE_FLAGS] as const) {
            const value = this._prop(key)
            if (!isUndefined(value)) {
                common[key] = value
            }
        }
        const activeFlags = this._prop(PERSISTENCE_ACTIVE_FEATURE_FLAGS)
        if (activeFlags) {
            common[PERSISTENCE_ACTIVE_FEATURE_FLAGS] = activeFlags.filter((key) => !flagDetails?.[key]?.failed)
        }
        const payloads = this._prop(PERSISTENCE_FEATURE_FLAG_PAYLOADS)
        if (payloads) {
            common[PERSISTENCE_FEATURE_FLAG_PAYLOADS] = filterFailedFlagValues(payloads, flagDetails)
        }
        this._baseEventProperties = common
        const withFlagValues = { ...common }
        const flags = filterFailedFlagValues(this._prop(ENABLED_FEATURE_FLAGS), flagDetails)
        if (flags) {
            for (const [key, value] of Object.entries(flags)) {
                withFlagValues[`$feature/${key}`] = value
            }
        }
        this._eventPropertiesWithFlagValues = withFlagValues
    }

    /**
     * Check if the feature flag cache is stale based on the configured TTL.
     */
    private _isCacheStale(): boolean {
        const ttl = this._config.cacheTtlMs
        if (!ttl || ttl <= 0) {
            return false
        }
        const evaluatedAt = this._prop(PERSISTENCE_FEATURE_FLAG_EVALUATED_AT)
        return typeof evaluatedAt !== 'number' || Date.now() - evaluatedAt > ttl
    }

    private _rearmStaleRefreshIfFresh(): void {
        if (!this._isCacheStale()) {
            this._staleCacheRefreshTriggered = false
        }
    }

    /**
     * Triggers a debounced reload when cache staleness is first detected.
     * Returns true if cache is stale, false otherwise.
     */
    private _checkAndTriggerStaleRefresh(): boolean {
        if (!this._isCacheStale()) {
            this._staleCacheRefreshTriggered = false
            return false
        }
        // Once per stale period, and never from a read inside a flags callback, which would reload in a loop.
        if (!this._staleCacheRefreshTriggered && !this._requestInFlight && !this._firingFeatureFlagsCallbacks) {
            this._staleCacheRefreshTriggered = true
            this._logger.warn('Feature flag cache is stale, triggering refresh...')
            this.reloadFeatureFlags()
        }
        return true
    }

    private _getValidEvaluationEnvironments(): string[] {
        const envs = this._config.evaluationContexts

        if (!envs?.length) {
            return []
        }

        return envs.filter((env: string) => {
            const isValid = env && typeof env === 'string' && env.trim().length > 0
            if (!isValid) {
                this._logger.error('Invalid evaluation context found:', env, 'Expected non-empty string')
            }
            return isValid
        })
    }

    private _getValidFlagKeys(): string[] | undefined {
        const flagKeys = this._config.flagKeys

        if (isUndefined(flagKeys)) {
            return undefined
        }

        return flagKeys.filter((flagKey: string) => {
            const isValid = flagKey && typeof flagKey === 'string' && flagKey.trim().length > 0
            if (!isValid) {
                this._logger.error('Invalid flag key found:', flagKey, 'Expected non-empty string')
            }
            return isValid
        })
    }

    initialize(): void {
        const config = this._config
        const bootstrapFlags = config.bootstrap?.featureFlags ?? {}
        const hasBootstrappedFlags = Object.keys(bootstrapFlags).length
        if (hasBootstrappedFlags) {
            const bootstrapPayloads = config.bootstrap?.featureFlagPayloads ?? {}
            const featureFlags = Object.keys(bootstrapFlags)
                .filter((flag) => !isUndefined(bootstrapFlags[flag]))
                .reduce((res: Record<string, string | boolean>, key) => {
                    res[key] = bootstrapFlags[key]!
                    return res
                }, {})
            const featureFlagPayloads = Object.keys(bootstrapPayloads)
                .filter((key) => featureFlags[key])
                .reduce((res: Record<string, JsonType>, key) => {
                    res[key] = config.encodeBootstrapPayloads
                        ? JSON.stringify(bootstrapPayloads[key])
                        : bootstrapPayloads[key]
                    return res
                }, {})

            return this._receivedFeatureFlags({ featureFlags, featureFlagPayloads }, undefined, {
                persist: false,
            })
        }
        return undefined
    }

    updateFlags(
        flags: Record<string, boolean | string>,
        payloads?: Record<string, JsonType>,
        options?: { merge?: boolean }
    ): void {
        // Merge against the raw stored flags/payloads, not the override-applied getters.
        const existingFlags: Record<string, boolean | string> = options?.merge
            ? filterFailedFlagValues(this._prop(ENABLED_FEATURE_FLAGS), this._prop(PERSISTENCE_FEATURE_FLAG_DETAILS))
            : {}
        const existingPayloads: Record<string, JsonType> = options?.merge
            ? filterFailedFlagValues(
                  this._prop(PERSISTENCE_FEATURE_FLAG_PAYLOADS),
                  this._prop(PERSISTENCE_FEATURE_FLAG_DETAILS)
              )
            : {}
        const finalFlags: Record<string, boolean | string> = { ...existingFlags, ...flags }
        const finalPayloads: Record<string, JsonType> = { ...existingPayloads, ...payloads }

        // Convert simple flags to v4 format to avoid deprecation warning
        const flagDetails: Record<string, FeatureFlagDetail> = {}
        for (const [key, value] of Object.entries(finalFlags)) {
            flagDetails[key] = {
                key,
                enabled: getEnabledFromValue(value),
                variant: getVariantFromValue(value),
                reason: undefined,
                // id: 0 indicates manually injected flags (not from server evaluation)
                metadata: !isUndefined(finalPayloads?.[key])
                    ? { id: 0, version: undefined, description: undefined, payload: finalPayloads[key] }
                    : undefined,
            }
        }

        void this._receivedFeatureFlags({
            flags: flagDetails,
        })
    }

    get hasLoadedFlags(): boolean {
        return this._hasLoadedFlags
    }

    getFlags(): string[] {
        return Object.keys(this.getFlagVariants())
    }

    getFlagsWithDetails(): Record<string, FeatureFlagDetail> {
        const details = this._flagsWithDetails()
        const publicDetail = this._responseFormat.publicDetail
        if (!publicDetail) {
            return details
        }
        // `Object.fromEntries` defines every key as an own property, whatever the flag is named.
        return Object.fromEntries(Object.entries(details).map(([key, detail]) => [key, publicDetail(detail)]))
    }

    /**
     * The stored flag records with the overrides applied, as stored. A record can have members that
     * no public type declares, so the code of this module reads it and no public getter returns it.
     */
    private _flagsWithDetails(): Record<string, FeatureFlagDetail> {
        const flagDetails = this._prop(PERSISTENCE_FEATURE_FLAG_DETAILS)

        const overridenFlags = this._prop(PERSISTENCE_OVERRIDE_FEATURE_FLAGS)
        const overriddenPayloads = this._prop(PERSISTENCE_OVERRIDE_FEATURE_FLAG_PAYLOADS)

        if (!overriddenPayloads && !overridenFlags) {
            return flagDetails || {}
        }

        const finalDetails = extend({}, flagDetails || {})
        const overriddenKeys = [
            ...new Set([...Object.keys(overriddenPayloads || {}), ...Object.keys(overridenFlags || {})]),
        ]
        for (const key of overriddenKeys) {
            const originalDetail = finalDetails[key]
            const overrideFlagValue = overridenFlags?.[key]

            const finalEnabled = isUndefined(overrideFlagValue)
                ? (originalDetail?.enabled ?? false)
                : !!overrideFlagValue

            const overrideVariant = isUndefined(overrideFlagValue)
                ? originalDetail?.variant
                : typeof overrideFlagValue === 'string'
                  ? overrideFlagValue
                  : undefined

            const overridePayload = overriddenPayloads?.[key]

            const overridenDetail = {
                ...originalDetail,
                enabled: finalEnabled,
                // If the flag is not enabled, the variant should be undefined, even if the original has a variant value.
                variant: finalEnabled ? (overrideVariant ?? originalDetail?.variant) : undefined,
            }

            // Keep track of the original enabled and variant values so we can send them in the $feature_flag_called event.
            // This will be helpful for debugging and for understanding the impact of overrides.
            if (finalEnabled !== originalDetail?.enabled) {
                overridenDetail.original_enabled = originalDetail?.enabled
            }

            if (overrideVariant !== originalDetail?.variant) {
                overridenDetail.original_variant = originalDetail?.variant
            }

            if (overridePayload) {
                overridenDetail.metadata = {
                    ...originalDetail?.metadata,
                    payload: overridePayload,
                    original_payload: originalDetail?.metadata?.payload,
                }
            }

            finalDetails[key] = overridenDetail
        }

        if (!this._override_warning) {
            this._logger.warn(' Overriding feature flag details!', {
                flagDetails,
                overriddenPayloads,
                finalDetails,
            })
            this._override_warning = true
        }
        return finalDetails
    }

    getAllFeatureFlags(): FeatureFlagResult[] {
        const flagVariants = this.getFlagVariants()
        const payloads = this.getFlagPayloads()
        return Object.keys(flagVariants).map((key) => {
            const flagValue = flagVariants[key]!
            return {
                key,
                enabled: getEnabledFromValue(flagValue),
                variant: getVariantFromValue(flagValue),
                payload: parsePayload(payloads[key]),
            }
        })
    }

    getFlagVariants(): Record<string, string | boolean> {
        const enabledFlags = filterFailedFlagValues(
            this._prop(ENABLED_FEATURE_FLAGS),
            this._prop(PERSISTENCE_FEATURE_FLAG_DETAILS)
        )
        const overriddenFlags = this._prop(PERSISTENCE_OVERRIDE_FEATURE_FLAGS)
        if (!overriddenFlags) {
            return enabledFlags || {}
        }

        const finalFlags = extend({}, enabledFlags || {})
        const overriddenKeys = Object.keys(overriddenFlags)
        for (let i = 0; i < overriddenKeys.length; i++) {
            finalFlags[overriddenKeys[i]!] = overriddenFlags[overriddenKeys[i]!]
        }
        if (!this._override_warning) {
            this._logger.warn(' Overriding feature flags!', {
                enabledFlags,
                overriddenFlags,
                finalFlags,
            })
            this._override_warning = true
        }
        return finalFlags
    }

    getFlagPayloads(): Record<string, JsonType> {
        const flagPayloads = filterFailedFlagValues(
            this._prop(PERSISTENCE_FEATURE_FLAG_PAYLOADS),
            this._prop(PERSISTENCE_FEATURE_FLAG_DETAILS)
        )
        const overriddenPayloads = this._prop(PERSISTENCE_OVERRIDE_FEATURE_FLAG_PAYLOADS)

        if (!overriddenPayloads) {
            return flagPayloads || {}
        }

        const finalPayloads = extend({}, flagPayloads || {})
        const overriddenKeys = Object.keys(overriddenPayloads)
        for (let i = 0; i < overriddenKeys.length; i++) {
            finalPayloads[overriddenKeys[i]!] = overriddenPayloads[overriddenKeys[i]!]
        }

        if (!this._override_warning) {
            this._logger.warn(' Overriding feature flag payloads!', {
                flagPayloads,
                overriddenPayloads,
                finalPayloads,
            })
            this._override_warning = true
        }
        return finalPayloads
    }

    /**
     * Reloads feature flags asynchronously.
     *
     * Constraints:
     *
     * 1. Avoid parallel requests
     * 2. Delay a few milliseconds after each reloadFeatureFlags call to batch subsequent changes together
     */
    reloadFeatureFlags(): void {
        if (this._reloadingDisabled || this._config.featureFlagsDisabled) {
            // If reloading has been explicitly disabled then we don't want to do anything
            // Or if feature flags are disabled
            return
        }

        if (this._hasStatusZeroCircuitBreakerTripped()) {
            return
        }

        if (this._firingFeatureFlagsCallbacks) {
            this._logger.warn(
                'reloadFeatureFlags() was called inside an onFeatureFlags callback. ' +
                    'This callback also runs when flags change in other tabs, so this can cause a request loop.'
            )
        }

        if (this._requestInFlight) {
            // Record the queued reload before the debounce fires so the in-flight response
            // cannot clear identity state needed by the next request.
            this._additionalReloadRequested = true
        }

        if (this._reloadDebouncer) {
            // If we're already in a debounce then we don't want to do anything
            return
        }

        // Debounce multiple calls on the same tick
        this._reloadDebouncer = setTimeout(() => {
            this._callFlagsEndpoint()
        }, 5)

        // Notify listeners before the debounced request starts. The debounce is already installed,
        // so a reload requested from a listener joins this request instead of notifying again.
        this._reloadingHandlers.slice().forEach((handler) => {
            try {
                handler()
            } catch (error) {
                this._logger.error('Error while running feature flags reloading callback', error)
            }
        })
    }

    /** Await the next requested evaluation, rather than cached or locally injected flag changes. */
    reloadFeatureFlagsAsync(): Promise<FeatureFlagsReloadResult> {
        if (
            !this._client ||
            this._reloadingDisabled ||
            this._config.featureFlagsDisabled ||
            this._config.remoteRequestsDisabled ||
            this._hasStatusZeroCircuitBreakerTripped()
        ) {
            return Promise.resolve({ status: 'skipped' })
        }
        // Like the Client transport, the awaitable API requires Promise support.
        // oxlint-disable-next-line compat/compat
        return new Promise((resolve) => {
            this._pendingReloads.add(resolve)
            this.reloadFeatureFlags()
        })
    }

    private _settleReloads(completions: Set<ReloadCompletion>, status: FeatureFlagsReloadResult['status']): void {
        completions.forEach((complete) => complete({ status }))
        completions.clear()
    }

    private _clearDebouncer(): void {
        clearTimeout(this._reloadDebouncer)
        this._reloadDebouncer = undefined
    }

    onReloading(handler: () => void): () => void {
        this._reloadingHandlers.push(handler)
        return () => {
            this._reloadingHandlers = this._reloadingHandlers.filter((entry) => entry !== handler)
        }
    }

    ensureFlagsLoaded(): void {
        if (this._hasLoadedFlags || this._requestInFlight || this._reloadDebouncer) {
            // If we are or have already loaded the flags then we don't want to do anything
            return
        }

        this.reloadFeatureFlags()
    }

    setAnonymousDistinctId(anon_distinct_id: string | undefined): void {
        this.$anon_distinct_id = anon_distinct_id
    }

    setReloadingPaused(isPaused: boolean): void {
        this._reloadingDisabled = isPaused
    }

    resetFlagCallReported(): void {
        this._remove(FLAG_CALL_REPORTED)
        this._flagCallsPendingCapture = new Map()
        this._flagEventCaptureThrows = new Map()
    }

    /** Sends `$feature_flag_called` for the flags read while capture was off, once the client can capture. */
    sendFlagCallsPendingCapture(): void {
        // Each replay calls capture(), which calls this method again.
        // Wait for a spare rate limit token. A retry without one is dropped again and makes the client send a rate
        // limit warning.
        if (
            this._flagCallsPendingCapture.size === 0 ||
            this._sendingFlagCallsPendingCapture ||
            !this._client?.canCapture ||
            this._client.isRateLimited
        ) {
            return
        }
        this._sendingFlagCallsPendingCapture = true
        try {
            const flagVariants = this.getFlagVariants()
            // A read that the rate limit drops goes back into the map. Iterate over a copy, so that read waits for the
            // next capture instead of looping here.
            for (const key of Array.from(this._flagCallsPendingCapture.keys())) {
                const pending = this._flagCallsPendingCapture.get(key)
                if (!pending) {
                    continue
                }
                // An exposure must not be reported outside the context of its read, or with a value the user did not
                // see. Check the context for each read, because a capture listener can call identify() during this loop.
                const calledKey = this._configVersion2FlagEvents(key, flagVariants[key])?.calledKey
                if (
                    pending.value !== String(flagVariants[key]) ||
                    // The value is the same, and the config version 2 assignment behind it is not, or there is
                    // none. A read held without one is still sent when a record supplies the value by then.
                    (pending.calledKey && pending.calledKey !== calledKey) ||
                    // Every number and object value reads as `true`. The payload tells them apart.
                    (calledKey && !isSamePayload(pending.payload, this.getFlagPayloads()[key])) ||
                    !isSameFlagCallContext(pending.context, this._flagCallContext())
                ) {
                    this._flagCallsPendingCapture.delete(key)
                    continue
                }
                this.getFeatureFlagResult(key)
                // A read stays pending when the rate limit applies or the flag cache is expired. Both conditions also
                // apply to the reads after it, so they wait for the next capture.
                if (this._flagCallsPendingCapture.has(key)) {
                    break
                }
            }
        } finally {
            this._sendingFlagCallsPendingCapture = false
        }
    }

    /**
     * Sends the config version 2 flag events of the reads that returned a bootstrapped value, when the response has a
     * record that supplies the same value. The application may not read the flag again.
     */
    private _sendFlagCallsPendingRecord(): void {
        this._flagCallsPendingRecord.forEach((read, key) => {
            const value = this.getFlagVariants()[key]
            // A response that is merged into the loaded flags can leave the bootstrapped value in place.
            if (!this._prop(PERSISTENCE_FEATURE_FLAG_DETAILS)?.[key] && String(value) === read.value) {
                return
            }
            this._flagCallsPendingRecord.delete(key)
            // A read that is already held for the next capture is this one or a later one.
            if (this._configVersion2FlagEvents(key, value) && !this._flagCallsPendingCapture.has(key)) {
                this._flagCallsPendingCapture.set(key, read)
                this.sendFlagCallsPendingCapture()
            }
        })
    }

    _callFlagsEndpoint(options?: { disableFlags?: boolean }): void {
        this._clearDebouncer()
        const client = this._client
        if (!client || this._config.remoteRequestsDisabled || this._hasStatusZeroCircuitBreakerTripped()) {
            this._settleReloads(this._pendingReloads, 'skipped')
            return
        }
        if (this._requestInFlight) {
            this._additionalReloadRequested = true
            return
        }

        const data: Record<string, any> = {
            token: client.projectToken,
            distinct_id: client.distinctId,
            groups: client.groups,
            $anon_distinct_id: this.$anon_distinct_id,
            person_properties: {
                ...client.initialPersonProperties,
                ...(this._prop(STORED_PERSON_PROPERTIES_KEY) || {}),
                $lib: client.library.name,
                $lib_version: client.library.version,
            },
            group_properties: this._prop(STORED_GROUP_PROPERTIES_KEY),
            timezone: getTimezone(),
        }
        if (!isUndefined(client.deviceId)) {
            data.$device_id = client.deviceId
        }
        if (options?.disableFlags || this._config.featureFlagsDisabled) {
            data.disable_flags = true
        }
        const evaluationContexts = this._getValidEvaluationEnvironments()
        if (evaluationContexts.length) {
            data.evaluation_contexts = evaluationContexts
        }
        const flagKeys = this._getValidFlagKeys()
        if (!isUndefined(flagKeys)) {
            data.flag_keys = flagKeys
        }

        const isPartialFlagsResponse = this._config.onlyEvaluateSurveyFeatureFlags
        const path = `/flags/?v=${this._responseFormat.version}${isPartialFlagsResponse ? '&only_evaluate_survey_feature_flags=true' : ''}`
        const requestGeneration = this._requestGeneration
        const completions = this._pendingReloads
        this._pendingReloads = new Set()
        this._activeReloads = completions
        this._requestInFlight = true

        const requestAdditionalReload = (): void => {
            if (this._additionalReloadRequested) {
                this._additionalReloadRequested = false
                this._callFlagsEndpoint()
            }
        }
        const handleResponse = (response: ApiResponse): void => {
            const json: Partial<FlagsResponse> & { quotaLimited?: string[] } = this._readFlagsResponse(response.json)
            const errorsLoading = response.statusCode !== 200
            this._requestInFlight = false
            if (requestGeneration !== this._requestGeneration) {
                requestAdditionalReload()
                return
            }
            this._trackStatusZeroReachability(response.statusCode)
            if (!errorsLoading && !this._additionalReloadRequested) {
                this.$anon_distinct_id = undefined
            }
            if (data.disable_flags && !this._additionalReloadRequested) {
                this._settleReloads(completions, 'skipped')
                return
            }
            this._flagsLoadedFromRemote = !errorsLoading

            const flagErrors: string[] = []
            if (response.error) {
                flagErrors.push(
                    response.error instanceof Error && response.error.name === 'AbortError'
                        ? FeatureFlagError.TIMEOUT
                        : response.error instanceof Error
                          ? FeatureFlagError.CONNECTION_ERROR
                          : FeatureFlagError.UNKNOWN_ERROR
                )
            } else if (response.statusCode !== 200) {
                flagErrors.push(FeatureFlagError.apiError(response.statusCode))
            }
            if (json.errorsWhileComputingFlags) {
                flagErrors.push(FeatureFlagError.ERRORS_WHILE_COMPUTING)
            }
            const isQuotaLimited = !!json.quotaLimited?.includes(QuotaLimitedResource.FeatureFlags)
            if (isQuotaLimited) {
                flagErrors.push(FeatureFlagError.QUOTA_LIMITED)
            }
            this._set({ [PERSISTENCE_FEATURE_FLAG_ERRORS]: flagErrors })

            if (isQuotaLimited) {
                this._logger.warn(
                    'You have hit your feature flags quota limit, and will not be able to load feature flags until the quota is reset.  Please visit https://posthog.com/docs/billing/limits-alerts to learn more.'
                )
            } else if (!data.disable_flags) {
                this._receivedFeatureFlags(json, errorsLoading, { partialResponse: isPartialFlagsResponse })
                // A response for an earlier identity has no record for the reads of this one.
                if (
                    !errorsLoading &&
                    data.distinct_id === client.distinctId &&
                    isSameJson(data.groups, client.groups)
                ) {
                    this._sendFlagCallsPendingRecord()
                }
            }
            this._settleReloads(
                completions,
                data.disable_flags
                    ? 'skipped'
                    : flagErrors.length || (!json.flags && !json.featureFlags)
                      ? 'error'
                      : 'loaded'
            )
            requestAdditionalReload()
        }
        const handleError = (error: unknown): void => {
            this._requestInFlight = false
            if (requestGeneration !== this._requestGeneration) {
                requestAdditionalReload()
                return
            }
            this._set({ [PERSISTENCE_FEATURE_FLAG_ERRORS]: [FeatureFlagError.CONNECTION_ERROR] })
            this._logger.error('Feature flag request failed', error)
            if (this._fallBackToPersistedFlags()) {
                this._fireFeatureFlagsCallbacks(true)
            }
            this._settleReloads(completions, 'error')
            requestAdditionalReload()
        }

        // A transport failure resolves with `statusCode: 0` rather than rejecting, so the
        // retry decision lives on the success path; the catch only covers a throw from
        // `sendRequest` itself, which carries no status to classify and stays terminal.
        //
        // Retries are deliberately invisible to the rest of the class: `_requestInFlight`
        // stays true and neither `handleResponse` nor `handleError` runs until the last
        // attempt, so one logical reload still counts once towards the status-zero
        // circuit breaker and fires its callbacks once.
        let attemptsLeft = this._config.requestMaxRetries ?? 1

        const shouldRetry = (): boolean => attemptsLeft > 0 && requestGeneration === this._requestGeneration

        const attempt = (): void => {
            if (requestGeneration !== this._requestGeneration || !this._client || this._config.remoteRequestsDisabled) {
                this._requestInFlight = false
                this._settleReloads(completions, 'skipped')
                requestAdditionalReload()
                return
            }

            const retryLater = (): void => {
                attemptsLeft--
                setTimeout(attempt, FLAGS_RETRY_DELAY_MS)
            }

            try {
                void client
                    // Preserve the legacy request's explicit undefined compression field.
                    // oxlint-disable-next-line typescript/consistent-type-assertions
                    .sendRequest(path, {
                        target: 'flags',
                        method: 'POST',
                        body: data,
                        compression: this._config.compression,
                        sentAt: 'body',
                        timeoutMs: this._config.requestTimeoutMs,
                    } as SendRequestInit)
                    .then((response) => {
                        if (isRetryableFlagsResponse(response) && shouldRetry()) {
                            retryLater()
                            return
                        }
                        handleResponse(response)
                    })
                    .catch(handleError)
            } catch (error) {
                handleError(error)
            }
        }

        attempt()
    }

    /** Reads a `/flags` response body with the reader of the response version this client requests. */
    private _readFlagsResponse(json: unknown): Partial<FlagsResponse> {
        const sent = (json ?? {}) as Partial<FlagsResponse>
        const read = this._responseFormat.read
        if (!read) {
            return sent
        }
        const { body, withoutTypedValues } = read(sent)
        if (withoutTypedValues && !this._loggedResponseWithoutTypedValues) {
            this._loggedResponseWithoutTypedValues = true
            this._logger.info('The /flags response has no typed flag values. Its flags are read as before.')
        }
        return body
    }

    private _hasStatusZeroCircuitBreakerTripped(): boolean {
        return isStatusZeroFailureCircuitBreakerTripped(
            this._consecutiveStatusZeroFailures,
            MAX_CONSECUTIVE_FLAGS_STATUS_ZERO_FAILURES
        )
    }

    private _trackStatusZeroReachability(statusCode: number): void {
        this._consecutiveStatusZeroFailures = updateStatusZeroFailureCount(
            statusCode,
            this._consecutiveStatusZeroFailures,
            MAX_CONSECUTIVE_FLAGS_STATUS_ZERO_FAILURES,
            () =>
                this._logger.warn(
                    'Feature flag requests are failing before receiving an HTTP response; this can happen due to network issues, CORS, browser blocking, or ad blockers. Stopped refreshing feature flags; will try again when connectivity changes.'
                )
        )
    }

    private _flagsNotLoaded(key: string): boolean {
        return !this._hasLoadedFlags && !this.getFlags().length && !this.getFeatureFlagDetails(key)?.failed
    }

    /**
     * Get feature flag's value for user.
     *
     * By default, this method may return cached values from localStorage if the `/flags` endpoint
     * hasn't responded yet. This reduces flicker but means you might briefly see stale values
     * (e.g., a flag that was made globally inactive on the server).
     *
     * An evaluated boolean flag returns `true` or `false`; `undefined` means no current evaluation
     * is available for the key. Globally inactive flags are omitted from the remote `/flags`
     * response, so after that response loads they are unavailable rather than represented by
     * a `false` result.
     *
     * ### Usage:
     *
     *     if(posthog.getFeatureFlag('my-flag') === 'some-variant') { // do something }
     *
     *     // Only use fresh values from the server (returns undefined until /flags responds)
     *     if(posthog.getFeatureFlag('my-flag', { fresh: true }) === 'some-variant') { // do something }
     *
     * @param {String} key Key of the feature flag.
     * @param {Object} options Optional settings.
     * @param {boolean} [options.send_event=true] If false, won't send a $feature_flag_called or $experiment_exposure event to PostHog.
     * @param {boolean} [options.fresh=false] If true, only returns values loaded from the server, not cached localStorage values.
     *                  Use this when you need to ensure the flag value reflects the current server state,
     *                  such as after making a flag globally inactive. Returns undefined until the /flags endpoint responds.
     * @returns {boolean | string | undefined} The flag value, or undefined if no current evaluation is available.
     */
    getFeatureFlag(key: string, options: FeatureFlagOptions = {}): boolean | string | undefined {
        if (options.fresh && !this._flagsLoadedFromRemote) {
            return undefined
        }
        if (this._flagsNotLoaded(key)) {
            this._logger.warn('getFeatureFlag for key "' + key + FLAG_TIMEOUT_MSG)
            return undefined
        }
        // Check if cache is stale and trigger refresh if needed
        if (this._checkAndTriggerStaleRefresh()) {
            return undefined
        }
        const result = this.getFeatureFlagResult(key, options)
        return result?.variant ?? result?.enabled
    }

    /*
     * Retrieves the details for a feature flag.
     *
     * ### Usage:
     *
     *     const details = getFeatureFlagDetails("my-flag")
     *     console.log(details.metadata.version)
     *     console.log(details.reason)
     *
     * @param {String} key Key of the feature flag.
     */
    getFeatureFlagDetails(key: string): FeatureFlagDetail | undefined {
        const detail = this._flagsWithDetails()[key]
        const publicDetail = this._responseFormat.publicDetail
        return detail && publicDetail ? publicDetail(detail) : detail
    }

    /**
     * @deprecated Use `getFeatureFlagResult()` instead which properly tracks the feature flag call.
     * `getFeatureFlagPayload()` does not emit the `$feature_flag_called` event which may result in
     * missing analytics. This method will be removed in a future version.
     */
    getFeatureFlagPayload(key: string): JsonType {
        // Don't send event to maintain backwards compatibility - this method never tracked calls
        const result = this.getFeatureFlagResult(key, { send_event: false })
        return result?.payload
    }

    /**
     * Get a feature flag result including both the flag value and payload, while properly tracking the call.
     * This method emits the `$feature_flag_called` event by default.
     *
     * By default, this method may return cached values from localStorage if the `/flags` endpoint
     * hasn't responded yet. This reduces flicker but means you might briefly see stale values
     * (e.g., a flag that was made globally inactive on the server).
     *
     * A result with `enabled: false` is a conclusive off evaluation. `undefined` means no current
     * evaluation is available for the key. This includes globally inactive flags, which are omitted
     * from the remote `/flags` response.
     *
     * ### Usage:
     *
     *     const result = posthog.getFeatureFlagResult('my-flag')
     *     if (result?.enabled) {
     *         console.log('Flag is enabled with payload:', result.payload)
     *     }
     *
     *     // Only use fresh values from the server
     *     const freshResult = posthog.getFeatureFlagResult('my-flag', { fresh: true })
     *
     * @param {String} key Key of the feature flag.
     * @param {Object} [options] Options for the feature flag lookup.
     * @param {boolean} [options.send_event=true] If false, won't send the $feature_flag_called or $experiment_exposure event.
     * @param {boolean} [options.fresh=false] If true, only returns values loaded from the server, not cached localStorage values.
     *                  Use this when you need to ensure the flag value reflects the current server state.
     *                  Returns undefined until the /flags endpoint responds.
     * @returns {FeatureFlagResult | undefined} The feature flag result including key, enabled, variant, and payload.
     */
    getFeatureFlagResult(key: string, options: FeatureFlagOptions = {}): FeatureFlagResult | undefined {
        if (options.fresh && !this._flagsLoadedFromRemote) {
            return undefined
        }
        if (this._flagsNotLoaded(key)) {
            this._logger.warn('getFeatureFlagResult for key "' + key + FLAG_TIMEOUT_MSG)
            return undefined
        }
        // Check if cache is stale and trigger refresh if needed
        if (this._checkAndTriggerStaleRefresh()) {
            return undefined
        }

        const record = this._prop(PERSISTENCE_FEATURE_FLAG_DETAILS)?.[key]
        const failed = record?.failed
        const storedFlags = failed ? undefined : this._prop(ENABLED_FEATURE_FLAGS)
        const storedPayloads = failed ? undefined : this._prop(PERSISTENCE_FEATURE_FLAG_PAYLOADS)
        const overriddenFlags = this._prop(PERSISTENCE_OVERRIDE_FEATURE_FLAGS)
        const hasOverride = !!overriddenFlags && Object.prototype.hasOwnProperty.call(overriddenFlags, key)
        const flagExists = hasOverride || (!!storedFlags && key in storedFlags)
        const flagValue = hasOverride ? overriddenFlags[key] : storedFlags?.[key]
        const overriddenPayloads = this._prop(PERSISTENCE_OVERRIDE_FEATURE_FLAG_PAYLOADS)
        const payload =
            overriddenPayloads && Object.prototype.hasOwnProperty.call(overriddenPayloads, key)
                ? overriddenPayloads[key]
                : storedPayloads?.[key]
        const flagReportValue = String(flagValue)
        const requestId = this._prop(PERSISTENCE_FEATURE_FLAG_REQUEST_ID) || undefined
        const evaluatedAt = this._prop(PERSISTENCE_FEATURE_FLAG_EVALUATED_AT) || undefined
        let flagCallReported: Record<string, string[]> = this._prop(FLAG_CALL_REPORTED) || {}

        let sessionIdToPersist: string | undefined
        // When session-scoped dedup is enabled, reset the reported flags whenever the session changes.
        if (this._config.deduplicateCallsPerSession) {
            const currentSessionId = this._client?.session?.sessionId
            const storedSessionId = this._prop(FLAG_CALL_REPORTED_SESSION_ID)
            if (currentSessionId && currentSessionId !== storedSessionId) {
                flagCallReported = {}
                sessionIdToPersist = currentSessionId
            }
        }

        if (options.send_event || !('send_event' in options)) {
            // A bootstrapped value has no record.
            const bootstrapReader = flagExists && !hasOverride && !record && this._flagCallContext()
            const captureOff = !this._client?.canCapture
            // While the client rate limit applies, the client drops the event. Hold the read without capturing or
            // marking it, so repeated reads stay cheap until sendFlagCallsPendingCapture() sends it.
            const canCapture = !captureOff && !this._client?.isRateLimited
            // The config version 2 flag events of this read, when a config version 2 record supplied its value.
            const flagEvents = this._configVersion2FlagEvents(key, flagValue)
            // What stands for this read's `$feature_flag_called` among the reported calls of the flag: its value,
            // or the dedupe key of a config version 2 call.
            const reportKey = flagEvents ? flagEvents.calledKey : flagReportValue
            const exposureKey = flagEvents?.exposureKey
            const hold = (): void => this._holdFlagCall(key, flagReportValue, payload, flagEvents?.calledKey)
            if (canCapture) {
                this._flagCallsPendingCapture.delete(key)
            } else {
                // Older SDK versions marked flags as reported while capture was off, but the client dropped the event.
                // Clear those marks so the exposure is sent after consent is granted.
                if (captureOff && Object.keys(flagCallReported).length > 0) {
                    flagCallReported = {}
                    this._set({ [FLAG_CALL_REPORTED]: flagCallReported })
                }
                // Callers such as the React hooks do not read the flag again after consent, so
                // sendFlagCallsPendingCapture() reports this read. A value that is already reported needs no exposure,
                // and with per-session deduplication a later send can land in a session that did not read the flag.
                if (
                    !flagCallReported[key]?.includes(reportKey) ||
                    (exposureKey && !flagCallReported[key]?.includes(exposureKey))
                ) {
                    hold()
                }
            }
            const callIsNew = !flagCallReported[key]?.includes(reportKey)
            // `$experiment_exposure` has its own entries, so a reported call never suppresses its exposure.
            const exposureIsNew = !!exposureKey && !flagCallReported[key]?.includes(exposureKey)
            // The client drops the event while capture is off, so marking the flag as reported would suppress the
            // exposure after consent is granted.
            if (canCapture && flagEvents && (callIsNew || exposureIsNew)) {
                if (sessionIdToPersist) {
                    this._set({
                        [FLAG_CALL_REPORTED]: flagCallReported,
                        [FLAG_CALL_REPORTED_SESSION_ID]: sessionIdToPersist,
                    })
                }
                const events = flagEvents.build(
                    this._flagCalledProperties(key, flagValue, payload, requestId, evaluatedAt)
                )
                // Each event is attempted on its own, so a failed capture of one does not stop the other.
                const callIdentity = callIsNew
                    ? this._captureFlagEventOnce(key, reportKey, events.called, hold)
                    : undefined
                // Application code that runs while the call is captured can change who reads the flag, the
                // session or person processing. The exposure is sent only with the capture identity of its call.
                if (exposureIsNew && events.exposure) {
                    this._captureFlagEventOnce(key, exposureKey, events.exposure, hold, callIdentity)
                }
            } else if (canCapture && callIsNew) {
                if (isArray(flagCallReported[key])) {
                    flagCallReported[key].push(flagReportValue)
                } else {
                    flagCallReported[key] = [flagReportValue]
                }
                this._set({
                    [FLAG_CALL_REPORTED]: flagCallReported,
                    ...(sessionIdToPersist ? { [FLAG_CALL_REPORTED_SESSION_ID]: sessionIdToPersist } : {}),
                })

                const properties = this._flagCalledProperties(key, flagValue, payload, requestId, evaluatedAt)
                if (!this._captureFeatureFlagCalled(properties)) {
                    // The client rate limit dropped the event. Remove the mark so the next capture sends the exposure.
                    this._unmarkFlagCallReported(key, flagReportValue)
                    hold()
                }
            } else if (sessionIdToPersist) {
                this._set({
                    [FLAG_CALL_REPORTED]: flagCallReported,
                    [FLAG_CALL_REPORTED_SESSION_ID]: sessionIdToPersist,
                })
            }
            if (bootstrapReader) {
                // Capturing the call can start a new session, which the read then belongs to. It can also run
                // `before_send`, which can identify somebody else.
                this._flagCallsPendingRecord.set(key, {
                    value: flagReportValue,
                    payload,
                    calledKey: undefined,
                    context: { ...bootstrapReader, sessionId: this._flagCallContext().sessionId },
                })
            }
        } else if (sessionIdToPersist) {
            this._set({
                [FLAG_CALL_REPORTED]: flagCallReported,
                [FLAG_CALL_REPORTED_SESSION_ID]: sessionIdToPersist,
            })
        }

        if (!flagExists) {
            return undefined
        }

        return {
            key,
            enabled: !!flagValue,
            variant: typeof flagValue === 'string' ? flagValue : undefined,
            payload: parsePayload(payload),
        }
    }

    /** The properties of the `$feature_flag_called` event of a read. */
    private _flagCalledProperties(
        key: string,
        flagValue: string | boolean | undefined,
        payload: JsonType,
        requestId: string | undefined,
        evaluatedAt: number | undefined
    ): Record<string, any | undefined> {
        const flagDetails = this._flagsWithDetails()[key]
        const errors: string[] = [...(this._prop(PERSISTENCE_FEATURE_FLAG_ERRORS) ?? [])]
        if (isUndefined(flagValue)) {
            errors.push(flagDetails?.failed ? FeatureFlagError.EVALUATION_FAILED : FeatureFlagError.FLAG_MISSING)
        }

        const properties: Record<string, any | undefined> = {
            $feature_flag: key,
            $feature_flag_response: flagValue,
            $feature_flag_payload: payload ?? null,
            $feature_flag_request_id: requestId,
            $feature_flag_evaluated_at: evaluatedAt,
            $feature_flag_bootstrapped_response: this._config.bootstrap?.featureFlags?.[key] ?? null,
            $feature_flag_bootstrapped_payload: this._config.bootstrap?.featureFlagPayloads?.[key] ?? null,
            // If we haven't yet received a response from the /flags endpoint, we must have used the bootstrapped value
            $used_bootstrap_value: !this._flagsLoadedFromRemote,
        }

        if (!isUndefined(flagDetails?.metadata?.has_experiment)) {
            properties.$feature_flag_has_experiment = flagDetails.metadata.has_experiment
        }

        if (!isUndefined(flagDetails?.metadata?.version)) {
            properties.$feature_flag_version = flagDetails.metadata.version
        }

        const reason = flagDetails?.reason?.description ?? flagDetails?.reason?.code
        if (reason) {
            properties.$feature_flag_reason = reason
        }

        if (flagDetails?.metadata?.id) {
            properties.$feature_flag_id = flagDetails.metadata.id
        }

        // It's possible that flag values were overridden by calling overrideFeatureFlags.
        // We want to capture the original values in case someone forgets they were using overrides
        // and is wondering why their app is acting weird.
        if (!isUndefined(flagDetails?.original_variant) || !isUndefined(flagDetails?.original_enabled)) {
            properties.$feature_flag_original_response = !isUndefined(flagDetails.original_variant)
                ? flagDetails.original_variant
                : flagDetails.original_enabled
        }

        if (flagDetails?.metadata?.original_payload) {
            properties.$feature_flag_original_payload = flagDetails?.metadata?.original_payload
        }

        if (errors.length) {
            properties.$feature_flag_error = errors.join(',')
        }

        return properties
    }

    /**
     * The config version 2 flag events of a read of `key` that returns `flagValue`, when the stored
     * record of the flag is a config version 2 record that supplied that value. A failed record
     * supplies no value, so `flagValue` is `undefined` for it. A value override replaces the
     * record's value, and a bootstrapped flag has no record, so neither has such events. A payload
     * override leaves the value alone, so it keeps them.
     */
    private _configVersion2FlagEvents(
        key: string,
        flagValue: string | boolean | undefined
    ): ConfigVersion2FlagEvents | undefined {
        const flagEvents = this._responseFormat.flagEvents
        // The stored overrides can be anything a caller passed, and only an object overrides flags by key.
        const overriddenFlags: unknown = this._prop(PERSISTENCE_OVERRIDE_FEATURE_FLAGS)
        if (!flagEvents || (isObject(overriddenFlags) && hasOwnProperty.call(overriddenFlags, key))) {
            return undefined
        }
        return flagEvents({
            key,
            response: flagValue,
            groups: this._client?.groups ?? {},
            record: this._prop(PERSISTENCE_FEATURE_FLAG_DETAILS)?.[key],
        })
    }

    /**
     * Captures one config version 2 flag event, once per dedupe key.
     *
     * The key is stored before capture and stays stored while capture runs, so a read during
     * capture does not send the event again. It is removed when capture does not handle the event:
     * the capture call or `before_send` throws, the client rate limit drops the event, or capturing
     * was turned off while the event was captured. A later read then sends the event, and for the
     * last two the read is also held, so the next capture sends it. After a throw, one later read
     * tries again; after a second throw the event waits for the next page or identity. An event
     * that `before_send` discards keeps its key: the application chose to drop it, and later reads
     * would be dropped the same way. A failure is logged and never reaches the read. A flag keeps
     * at most {@link MAX_REPORTED_CALLS_PER_FLAG} reported calls, and a new key evicts the oldest.
     *
     * Returns the capture identity of the event (its distinct ID, groups, session and
     * person-processing setting) once the client resolved it. With `callIdentity`, the identity of
     * the read's call, the event is dropped and its key removed when its identity is another, so a
     * read in the new context sends it.
     */
    private _captureFlagEventOnce(
        key: string,
        dedupeKey: string,
        flagEvent: FlagEvent,
        hold: () => void,
        callIdentity?: string
    ): string | undefined {
        const reported: Record<string, string[]> = this._prop(FLAG_CALL_REPORTED) || {}
        const attempt = key + dedupeKey
        const throws = this._flagEventCaptureThrows.get(attempt) || 0
        // A read that ran while the read's other event was captured can have sent this event already.
        // An event whose capture threw twice is left for the next page: a hook that always throws
        // must not make every read capture again, because each capture uses a rate limit token.
        if (reported[key]?.includes(dedupeKey) || throws > 1) {
            return undefined
        }
        this._set({
            [FLAG_CALL_REPORTED]: {
                ...reported,
                [key]: [...(reported[key] || []), dedupeKey].slice(-MAX_REPORTED_CALLS_PER_FLAG),
            },
        })
        let threw = false
        let identity: string | undefined
        let sessionId: string | undefined
        let rejected = false
        this._flagEventCaptures.set(flagEvent.properties, {
            ...flagEvent.capture,
            failed: () => {
                threw = true
            },
            resolved: (properties) => {
                sessionId = properties.$session_id as string | undefined
                identity = JSON.stringify([
                    properties.distinct_id,
                    properties.$groups,
                    sessionId,
                    properties.$process_person_profile,
                ])
                rejected = !!callIdentity && identity !== callIdentity
                return !rejected
            },
        })
        let handled = false
        try {
            handled =
                this._client?.capture(flagEvent.event, flagEvent.properties) !== false && !!this._client?.canCapture
            if (!handled) {
                hold()
            }
        } catch (error) {
            threw = true
            this._logger.error('Failed to capture ' + flagEvent.event, error)
        }
        if (threw) {
            this._flagEventCaptureThrows.set(attempt, throws + 1)
        }
        const kept = handled && !threw && !rejected
        if (!kept) {
            this._unmarkFlagCallReported(key, dedupeKey)
        }
        // With per-session deduplication, the reported calls belong to the session they were captured in. Capture
        // starts a new session after the tab was idle, and a hook can start one, so the reported calls of the
        // earlier session do not count in it.
        if (
            this._config.deduplicateCallsPerSession &&
            sessionId &&
            sessionId !== this._prop(FLAG_CALL_REPORTED_SESSION_ID)
        ) {
            this._set({
                [FLAG_CALL_REPORTED]: kept ? { [key]: [dedupeKey] } : {},
                [FLAG_CALL_REPORTED_SESSION_ID]: sessionId,
            })
        }
        return identity
    }

    /**
     * How the client captures the config version 2 flag event that this extension is capturing
     * with `properties`, or `undefined` for every other event. The client calls it with the
     * properties object it was given.
     *
     * @internal
     */
    flagEventCapture(properties: object | null | undefined): FlagEventCapture | undefined {
        return properties ? this._flagEventCaptures.get(properties) : undefined
    }

    /** Returns `false` when the client rate limit dropped the event. */
    private _captureFeatureFlagCalled(properties: Record<string, any | undefined>): boolean {
        try {
            return this._client?.capture('$feature_flag_called', properties) !== false
        } catch (error) {
            this._logger.error('Failed to capture feature flag call', error)
            return true
        }
    }

    private _holdFlagCall(key: string, value: string, payload: JsonType, calledKey?: string): void {
        this._flagCallsPendingCapture.set(key, { value, payload, calledKey, context: this._flagCallContext() })
    }

    private _flagCallContext(): FlagCallContext {
        return {
            distinctId: this._client?.distinctId,
            groups: { ...this._client?.groups },
            // Exposures belong to a session only with per-session deduplication. Without it, a read stays valid
            // across a session rotation.
            sessionId: this._config.deduplicateCallsPerSession ? this._client?.session?.sessionId : undefined,
        }
    }

    private _unmarkFlagCallReported(key: string, flagReportValue: string): void {
        const flagCallReported: Record<string, string[]> = this._prop(FLAG_CALL_REPORTED) || {}
        const reportedValues = flagCallReported[key]
        if (!isArray(reportedValues) || !reportedValues.includes(flagReportValue)) {
            return
        }
        flagCallReported[key] = reportedValues.filter((value) => value !== flagReportValue)
        this._set({ [FLAG_CALL_REPORTED]: flagCallReported })
    }

    /*
     * Fetches the payload for a remote config feature flag. This method will bypass any cached values and fetch the latest
     * value from the PostHog API.
     *
     * Note: Because the posthog-js SDK is primarily used with public project API keys, encrypted remote config payloads will
     * be redacted, never decrypted in the response.
     *
     * ### Usage:
     *
     *     getRemoteConfigPayload("home-page-welcome-message", (payload) => console.log(`Fetched remote config: ${payload}`))
     *
     * @param {String} key Key of the feature flag.
     * @param {Function} [callback] The callback function will be called once the remote config feature flag payload has been fetched.
     */
    getRemoteConfigPayload(key: string, callback: RemoteConfigFeatureFlagCallback): void {
        void this._getRemoteConfigPayload(key, callback)
    }

    private async _getRemoteConfigPayload(key: string, callback: RemoteConfigFeatureFlagCallback): Promise<void> {
        const client = this._client
        if (!client) {
            return
        }
        // TODO: Reconsider whether direct remote config payload requests should respect remoteRequestsDisabled.
        const data: Record<string, any> = {
            distinct_id: client.distinctId,
            token: client.projectToken,
            person_properties: { $lib: client.library.name, $lib_version: client.library.version },
        }
        const evaluationContexts = this._getValidEvaluationEnvironments()
        if (evaluationContexts.length) {
            data.evaluation_contexts = evaluationContexts
        }
        const flagKeys = this._getValidFlagKeys()
        if (!isUndefined(flagKeys)) {
            data.flag_keys = flagKeys
        }
        let payload: JsonType | undefined
        try {
            // Every client keeps `v=2` here, whatever response format it requests for its flags: this
            // reads only the payloads from the v2 flag records.
            // Preserve the legacy request's explicit undefined compression field.
            // oxlint-disable-next-line typescript/consistent-type-assertions
            const response = await client.sendRequest('/flags/?v=2', {
                target: 'flags',
                method: 'POST',
                body: data,
                compression: this._config.compression,
                sentAt: 'body',
                timeoutMs: this._config.requestTimeoutMs,
            } as SendRequestInit)
            const json = response.json as Partial<FlagsResponse> | undefined
            const payloads = json ? normalizeFlagsResponse(json, this._logger).featureFlagPayloads : undefined
            payload =
                payloads && hasOwnProperty.call(payloads, key) ? parsePayload(payloads[key] || undefined) : undefined
        } catch (error) {
            this._logger.error('Remote config feature flag request failed', error)
            return
        }
        try {
            callback(payload)
        } catch (error) {
            this._logger.error('Remote config feature flag callback failed', error)
        }
    }

    /**
     * See if feature flag is enabled for user.
     *
     * By default, this method may return cached values from localStorage if the `/flags` endpoint
     * hasn't responded yet. This reduces flicker but means you might briefly see stale values
     * (e.g., a flag that was made globally inactive on the server).
     *
     * A `false` result means the flag value evaluated off; it does not mean the SDK observed the
     * flag's global active setting. When no current evaluation is available, this method returns
     * `options.defaultValue` if provided, otherwise `undefined`. Globally inactive flags are omitted
     * from the remote `/flags` response and therefore have no value.
     *
     * ### Usage:
     *
     *     if(posthog.isFeatureEnabled('beta-feature')) { // do something }
     *
     *     // Only use fresh values from the server
     *     if(posthog.isFeatureEnabled('beta-feature', { fresh: true })) { // do something }
     *
     * @param {String} key Key of the feature flag.
     * @param {Object} [options] Optional settings.
     * @param {boolean} [options.send_event=true] If false, won't send a $feature_flag_called or $experiment_exposure event to PostHog.
     * @param {boolean} [options.fresh=false] If true, only returns values loaded from the server, not cached localStorage values.
     *                  Use this when you need to ensure the flag value reflects the current server state.
     *                  Returns undefined until the /flags endpoint responds.
     * @param {boolean} [options.defaultValue] Value to return when the flag has no value, e.g. flags have not loaded yet or no flag with that key exists.
     * @returns {boolean | undefined} Whether the flag is enabled; when the flag has no value, defaultValue if given, otherwise undefined.
     */
    isFeatureEnabled(key: string, options: IsFeatureEnabledOptions & { defaultValue: boolean }): boolean
    isFeatureEnabled(key: string, options?: IsFeatureEnabledOptions): boolean | undefined
    isFeatureEnabled(key: string, options: IsFeatureEnabledOptions = {}): boolean | undefined {
        if (options.fresh && !this._flagsLoadedFromRemote) {
            return options.defaultValue
        }
        if (this._flagsNotLoaded(key)) {
            this._logger.warn('isFeatureEnabled for key "' + key + FLAG_TIMEOUT_MSG)
            return options.defaultValue
        }
        const flagValue = this.getFeatureFlag(key, options)
        return isUndefined(flagValue) ? options.defaultValue : !!flagValue
    }

    addFeatureFlagsHandler(handler: FeatureFlagsCallback): void {
        this.featureFlagEventHandlers.push(handler)
    }

    removeFeatureFlagsHandler(handler: FeatureFlagsCallback): void {
        this.featureFlagEventHandlers = this.featureFlagEventHandlers.filter((h) => h !== handler)
    }

    receivedFeatureFlags(
        response: Partial<FlagsResponse>,
        errorsLoading?: boolean,
        options?: { partialResponse?: boolean }
    ): void {
        void this._receivedFeatureFlags(response, errorsLoading, options)
    }

    private _receivedFeatureFlags(
        response: Partial<FlagsResponse>,
        errorsLoading?: boolean,
        options?: { partialResponse?: boolean; persist?: boolean }
    ): void {
        if (!this._client) {
            return
        }
        this._hasLoadedFlags = true

        if (options?.persist !== false && mergesIntoCurrentState(response, options)) {
            // Reconcile before deriving writes: failed diagnostics or placeholder cleanup must not
            // claim ownership over an unobserved successful sibling value.
            if (this._crossTabPersistence?.reconcileFeatureFlagsBeforeMerge?.()) {
                this._clearBootstrapState()
            }
        }
        const currentFlags = this.getFlagVariants()
        // Legacy array responses merge against the raw stored payloads and details, not the override-applied getters.
        const isLegacyArrayResponse = !response.flags && isArray(response.featureFlags)
        const currentFlagPayloads = isLegacyArrayResponse
            ? this._prop(PERSISTENCE_FEATURE_FLAG_PAYLOADS) || {}
            : this.getFlagPayloads()
        // The stored records, so a response that is merged into them keeps what they hold.
        const currentFlagDetails = isLegacyArrayResponse
            ? this._prop(PERSISTENCE_FEATURE_FLAG_DETAILS) || {}
            : this._flagsWithDetails()
        const statePatch = parseFlagsResponse(
            response,
            currentFlags,
            currentFlagPayloads,
            currentFlagDetails,
            options,
            this._logger
        )
        if (statePatch) {
            if (options?.persist === false) {
                const hasPersistedFlags = !isUndefined(this._client.kv.get(ENABLED_FEATURE_FLAGS))
                this._bootstrapState = statePatch
                // Keep bootstrapping durable on a first visit, but don't replace a prior remote snapshot.
                if (!hasPersistedFlags) {
                    this._set(statePatch)
                }
            } else {
                this._clearBootstrapState()
                this._markCrossTabFeatureFlagSnapshot(statePatch, response, !!options?.partialResponse)
                this._set(statePatch)
            }
        } else if (errorsLoading) {
            this._fallBackToPersistedFlags()
        }
        // A load that leaves the cache stale (no evaluatedAt, or skewed clocks) keeps the flag set, so a read in
        // a flags callback cannot start another load and loop.
        if (!errorsLoading && !this._isCacheStale()) {
            this._staleCacheRefreshTriggered = false
        }
        this._fireFeatureFlagsCallbacks(errorsLoading)
    }

    /**
     * @deprecated Use overrideFeatureFlags instead. This will be removed in a future version.
     */
    override(flags: boolean | string[] | Record<string, string | boolean>, suppressWarning: boolean = false): void {
        this._logger.warn('override is deprecated. Please use overrideFeatureFlags instead.')
        this.overrideFeatureFlags({
            flags: flags,
            suppressWarning: suppressWarning,
        })
    }

    /**
     * Override feature flags on the client-side. Useful for setting non-persistent feature flags,
     * or for testing/debugging feature flags in the PostHog app.
     *
     * ### Usage:
     *
     *     - posthog.featureFlags.overrideFeatureFlags(false) // clear all overrides
     *     - posthog.featureFlags.overrideFeatureFlags(['beta-feature']) // enable flags
     *     - posthog.featureFlags.overrideFeatureFlags({'beta-feature': 'variant'}) // set variants
     *     - posthog.featureFlags.overrideFeatureFlags({ flags: ['beta-feature'] }) // enable flags
     *     - posthog.featureFlags.overrideFeatureFlags({ flags: {'beta-feature': 'variant'} }) // set variants
     *     - posthog.featureFlags.overrideFeatureFlags({ // set both flags and payloads
     *         flags: {'beta-feature': 'variant'},
     *         payloads: { 'beta-feature': { someData: true } }
     *       })
     *     - posthog.featureFlags.overrideFeatureFlags({ // only override payloads
     *         payloads: { 'beta-feature': { someData: true } }
     *       })
     */
    overrideFeatureFlags(overrideOptions: OverrideFeatureFlagsOptions): void {
        this._overrideFeatureFlags(overrideOptions)
    }

    private _overrideFeatureFlags(overrideOptions: OverrideFeatureFlagsOptions): void {
        if (!this._client) {
            this._logger.warn('posthog.featureFlags.overrideFeatureFlags called before feature flags were ready')
            return
        }

        // Clear all overrides if false, lets you do something like posthog.featureFlags.overrideFeatureFlags(false)
        if (overrideOptions === false) {
            this._remove([PERSISTENCE_OVERRIDE_FEATURE_FLAGS, PERSISTENCE_OVERRIDE_FEATURE_FLAG_PAYLOADS])
            this._fireFeatureFlagsCallbacks()
            forceDebugLogger.info('All overrides cleared')
            return
        }

        // Array syntax: ['flag-a', 'flag-b'] -> { 'flag-a': true, 'flag-b': true }
        if (isArray(overrideOptions)) {
            this._set({ [PERSISTENCE_OVERRIDE_FEATURE_FLAGS]: arrayToFlagsRecord(overrideOptions) })
            this._fireFeatureFlagsCallbacks()
            forceDebugLogger.info('Flag overrides set', { flags: overrideOptions })
            return
        }

        if (
            overrideOptions &&
            typeof overrideOptions === 'object' &&
            ('flags' in overrideOptions || 'payloads' in overrideOptions)
        ) {
            const options = overrideOptions as FeatureFlagOverrideOptions
            this._override_warning = Boolean(options.suppressWarning ?? false)
            const statePatch: FeatureFlagsState = {}
            const flags = options.flags as false | string[] | Record<string, string | boolean> | undefined
            const payloads = options.payloads as false | Record<string, JsonType> | undefined

            // Handle flags if provided, lets you do something like posthog.featureFlags.overrideFeatureFlags({flags: ['beta-feature']})
            if (flags) {
                statePatch[PERSISTENCE_OVERRIDE_FEATURE_FLAGS] = isArray(flags) ? arrayToFlagsRecord(flags) : flags
            }

            // Handle payloads independently, lets you do something like posthog.featureFlags.overrideFeatureFlags({payloads: { 'beta-feature': { someData: true } }})
            if (payloads) {
                statePatch[PERSISTENCE_OVERRIDE_FEATURE_FLAG_PAYLOADS] = payloads
            }

            if (Object.keys(statePatch).length) {
                this._set(statePatch)
            }
            if (flags === false && payloads === false) {
                this._remove([PERSISTENCE_OVERRIDE_FEATURE_FLAGS, PERSISTENCE_OVERRIDE_FEATURE_FLAG_PAYLOADS])
            } else if (flags === false) {
                this._remove(PERSISTENCE_OVERRIDE_FEATURE_FLAGS)
            } else if (payloads === false) {
                this._remove(PERSISTENCE_OVERRIDE_FEATURE_FLAG_PAYLOADS)
            }
            this._fireFeatureFlagsCallbacks()
            if (flags === false) {
                forceDebugLogger.info('Flag overrides cleared')
            } else if (flags) {
                forceDebugLogger.info('Flag overrides set', { flags })
            }
            if (payloads === false) {
                forceDebugLogger.info('Payload overrides cleared')
            } else if (payloads) {
                forceDebugLogger.info('Payload overrides set', { payloads })
            }
            return
        }

        // Fallback: treat as Record<string, string | boolean>, e.g. {'beta-feature': 'variant'}
        if (overrideOptions && typeof overrideOptions === 'object') {
            this._set({
                [PERSISTENCE_OVERRIDE_FEATURE_FLAGS]: overrideOptions as Record<string, string | boolean>,
            })
            this._fireFeatureFlagsCallbacks()
            forceDebugLogger.info('Flag overrides set', { flags: overrideOptions })
            return
        }

        this._logger.warn('Invalid overrideOptions provided to overrideFeatureFlags', { overrideOptions })
    }

    /*
     * Register an event listener that runs when feature flags become available or when they change.
     * If there are flags, the listener is called immediately in addition to being called on future changes.
     *
     * ### Usage:
     *
     *     posthog.onFeatureFlags(function(featureFlags, featureFlagsVariants, { errorsLoading }) { // do something })
     *
     * @param {Function} [callback] The callback function will be called once the feature flags are ready or when they are updated.
     *                              It'll return a list of feature flags enabled for the user, the variants,
     *                              and also a context object indicating whether we succeeded to fetch the flags or not.
     * @returns {Function} A function that can be called to unsubscribe the listener. Used by useEffect when the component unmounts.
     */
    onFeatureFlags(callback: FeatureFlagsCallback): () => void {
        this.addFeatureFlagsHandler(callback)
        if (this._hasLoadedFlags) {
            const { flags, flagVariants } = this._prepareFeatureFlagsForCallbacks()
            // Isolate the callback so a user-provided handler that throws surfaces as a logged
            // error rather than propagating out of onFeatureFlags as a posthog-js SDK error.
            try {
                callback(flags, flagVariants)
            } catch (error) {
                this._logger.error('Error while running feature flags callback', error)
            }
        }
        return () => this.removeFeatureFlagsHandler(callback)
    }

    updateEarlyAccessFeatureEnrollment(key: string, isEnrolled: boolean, stage?: string): void {
        const existing_early_access_features: EarlyAccessFeature[] = this._prop(PERSISTENCE_EARLY_ACCESS_FEATURES) || []
        const feature = existing_early_access_features.find((f) => f.flagKey === key)

        const enrollmentPersonProp = {
            [`$feature_enrollment/${key}`]: isEnrolled,
        }

        const properties: Properties = {
            $feature_flag: key,
            $feature_enrollment: isEnrolled,
            $set: enrollmentPersonProp,
        }

        if (feature) {
            properties['$early_access_feature_name'] = feature.name
        }

        if (stage) {
            properties['$feature_enrollment_stage'] = stage
        }

        const newFlags = { ...this.getFlagVariants(), [key]: isEnrolled }
        const flagDetails = { ...this._prop(PERSISTENCE_FEATURE_FLAG_DETAILS) }
        const replacesFailure = flagDetails[key]?.failed
        const payloads = { ...this._prop(PERSISTENCE_FEATURE_FLAG_PAYLOADS) }
        if (replacesFailure) {
            delete flagDetails[key]
            delete payloads[key]
        }
        this._crossTabPersistence?.markCrossTabFeatureFlagChanges({
            [PERSISTENCE_ACTIVE_FEATURE_FLAGS]: [key],
            [ENABLED_FEATURE_FLAGS]: [key],
            ...(replacesFailure
                ? { [PERSISTENCE_FEATURE_FLAG_DETAILS]: [key], [PERSISTENCE_FEATURE_FLAG_PAYLOADS]: [key] }
                : {}),
            [STORED_PERSON_PROPERTIES_KEY]: Object.keys(enrollmentPersonProp),
        })
        this._set({
            [PERSISTENCE_ACTIVE_FEATURE_FLAGS]: Object.keys(filterActiveFeatureFlags(newFlags)),
            [ENABLED_FEATURE_FLAGS]: newFlags,
            ...(replacesFailure
                ? { [PERSISTENCE_FEATURE_FLAG_DETAILS]: flagDetails, [PERSISTENCE_FEATURE_FLAG_PAYLOADS]: payloads }
                : {}),
            [STORED_PERSON_PROPERTIES_KEY]: {
                ...(this._prop(STORED_PERSON_PROPERTIES_KEY) || {}),
                ...enrollmentPersonProp,
            },
        })
        this._fireFeatureFlagsCallbacks()
        try {
            this._client?.capture('$feature_enrollment_update', properties)
        } catch (error) {
            this._logger.error('Failed to capture early access feature enrollment', error)
        }
    }

    getEarlyAccessFeatures(
        callback: EarlyAccessFeatureCallback,
        force_reload = false,
        stages?: EarlyAccessFeatureStage[]
    ): void {
        const existing_early_access_features = this._prop(PERSISTENCE_EARLY_ACCESS_FEATURES)
        if (existing_early_access_features && !force_reload) {
            callback(existing_early_access_features)
            return
        }
        void this._getEarlyAccessFeatures(callback, stages)
    }

    // TODO: Consider moving early access features to their own extension.
    private async _getEarlyAccessFeatures(
        callback: EarlyAccessFeatureCallback,
        stages?: EarlyAccessFeatureStage[]
    ): Promise<void> {
        const client = this._client
        if (!client) {
            return
        }
        const stageParams = stages ? `&${stages.map((s) => `stage=${s}`).join('&')}` : ''
        let earlyAccessFeatures: EarlyAccessFeature[]
        try {
            const response = await client.sendRequest(
                `/api/early_access_features/?token=${client.projectToken}${stageParams}`,
                {
                    target: 'api',
                    method: 'GET',
                    sentAt: 'query',
                }
            )
            if (!response.json) {
                return
            }
            earlyAccessFeatures = (response.json as EarlyAccessFeatureResponse).earlyAccessFeatures
            this._set({ [PERSISTENCE_EARLY_ACCESS_FEATURES]: earlyAccessFeatures })
        } catch (error) {
            this._logger.error('Early access feature request failed', error)
            return
        }
        try {
            callback(earlyAccessFeatures)
        } catch (error) {
            this._logger.error('Early access feature callback failed', error)
        }
    }

    _prepareFeatureFlagsForCallbacks(): { flags: string[]; flagVariants: Record<string, string | boolean> } {
        const flags = this.getFlags()
        const flagVariants = this.getFlagVariants()

        // Return truthy
        const truthyFlags = flags.filter((flag) => flagVariants[flag])
        const truthyFlagVariants = Object.keys(flagVariants)
            .filter((variantKey) => flagVariants[variantKey])
            .reduce((res: Record<string, string | boolean>, key) => {
                res[key] = flagVariants[key]!
                return res
            }, {})

        return {
            flags: truthyFlags,
            flagVariants: truthyFlagVariants,
        }
    }

    _fireFeatureFlagsCallbacks(errorsLoading?: boolean): void {
        this._rebuildEventProperties()
        const { flags, flagVariants } = this._prepareFeatureFlagsForCallbacks()
        const wasFiring = this._firingFeatureFlagsCallbacks
        this._firingFeatureFlagsCallbacks = true
        this.featureFlagEventHandlers.forEach((handler) => {
            // Isolate each handler: a user-provided onFeatureFlags callback that throws must not
            // break the callback chain (preventing later handlers from firing) or surface as a
            // posthog-js SDK error in error tracking.
            try {
                // Legacy callbacks include this key even when there is no loading outcome.
                // oxlint-disable-next-line typescript/consistent-type-assertions
                handler(flags, flagVariants, { errorsLoading } as Parameters<FeatureFlagsCallback>[2])
            } catch (error) {
                this._logger.error('Error while running feature flags callback', error)
            }
        })
        this._firingFeatureFlagsCallbacks = wasFiring
    }

    /**
     * Set override person properties for feature flags.
     * This is used when dealing with new persons / where you don't want to wait for ingestion
     * to update user properties.
     */
    setPersonPropertiesForFlags(properties: Properties, reloadFeatureFlags = true): void {
        this._setPersonPropertiesForFlags(properties, reloadFeatureFlags)
    }

    private _setPersonPropertiesForFlags(properties: Properties, reloadFeatureFlags = true): void {
        const existingProperties = this._prop(STORED_PERSON_PROPERTIES_KEY) || {}

        // If the caller passes { $set, $set_once }, split them apart so we can apply $set_once
        // semantics (skip keys that already exist). Otherwise treat all properties as $set for
        // backward compatibility with the public API.
        const propsToSet = properties?.['$set'] || (!properties?.['$set_once'] ? properties : {})
        const propsToSetOnce = properties?.['$set_once']

        const setOnceProps: Properties = {}
        if (propsToSetOnce) {
            for (const key in propsToSetOnce) {
                if (Object.prototype.hasOwnProperty.call(propsToSetOnce, key)) {
                    if (!(key in existingProperties)) {
                        setOnceProps[key] = propsToSetOnce[key]
                    }
                }
            }
        }

        this._set({
            [STORED_PERSON_PROPERTIES_KEY]: {
                ...existingProperties,
                ...setOnceProps,
                ...propsToSet,
            },
        })
        if (reloadFeatureFlags) {
            this.reloadFeatureFlags()
        }
    }

    /**
     * Remove override person properties used for feature flags.
     * This is the counterpart to setPersonPropertiesForFlags, used when person properties
     * are unset so flags re-evaluate without the removed values.
     */
    unsetPersonPropertiesForFlags(propertyNames: string[], reloadFeatureFlags = true): void {
        const existingProperties = this._prop(STORED_PERSON_PROPERTIES_KEY) || {}

        const nextProperties: Properties = { ...existingProperties }
        propertyNames.forEach((name) => {
            delete nextProperties[name]
        })

        this._set({ [STORED_PERSON_PROPERTIES_KEY]: nextProperties })
        if (reloadFeatureFlags) {
            this.reloadFeatureFlags()
        }
    }

    resetPersonPropertiesForFlags(reloadFeatureFlags = true): void {
        this._remove(STORED_PERSON_PROPERTIES_KEY)
        if (reloadFeatureFlags) {
            this.reloadFeatureFlags()
        }
    }

    /**
     * Set override group properties for feature flags.
     * This is used when dealing with new groups / where you don't want to wait for ingestion
     * to update properties.
     * Takes in an object, the key of which is the group type.
     * For example:
     *     setGroupPropertiesForFlags({'organization': { name: 'CYZ', employees: '11' } })
     */
    setGroupPropertiesForFlags(properties: { [type: string]: Properties }, reloadFeatureFlags = true): void {
        const existingProperties = (this._prop(STORED_GROUP_PROPERTIES_KEY) || {}) as Record<string, Properties>
        const nextProperties: Record<string, Properties> = { ...existingProperties }
        for (const groupType of Object.keys(properties)) {
            nextProperties[groupType] = { ...existingProperties[groupType], ...properties[groupType] }
        }

        this._set({ [STORED_GROUP_PROPERTIES_KEY]: nextProperties })
        if (reloadFeatureFlags) {
            this.reloadFeatureFlags()
        }
    }

    resetGroupPropertiesForFlags(group_type?: string): void {
        if (group_type) {
            const existingProperties = this._prop(STORED_GROUP_PROPERTIES_KEY) || {}
            this._set({
                [STORED_GROUP_PROPERTIES_KEY]: { ...existingProperties, [group_type]: {} },
            })
        } else {
            this._remove(STORED_GROUP_PROPERTIES_KEY)
        }
    }

    reset(): void {
        this._requestGeneration++
        this._settleReloads(this._pendingReloads, 'cancelled')
        this._settleReloads(this._activeReloads, 'cancelled')
        this._additionalReloadRequested = false
        this._baseEventProperties = {}
        this._eventPropertiesWithFlagValues = {}
        this._bootstrapState = undefined
        this._hasLoadedFlags = false
        this._reloadingDisabled = false
        this._flagsLoadedFromRemote = false
        this.$anon_distinct_id = undefined
        this._clearDebouncer()
        this._override_warning = false
        this._consecutiveStatusZeroFailures = 0
        this._staleCacheRefreshTriggered = false
        this._flagCallsPendingCapture = new Map()
        this._flagCallsPendingRecord = new Map()
        this._flagEventCaptureThrows = new Map()
    }
}
