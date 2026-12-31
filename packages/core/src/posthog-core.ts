import type {
  PostHogAutocaptureElement,
  PostHogFlagsResponse,
  PostHogFeatureFlagsResponse,
  PostHogCoreOptions,
  PostHogEventProperties,
  PostHogCaptureOptions,
  PostHogCaptureOptionsWithEventOptions,
  JsonType,
  PostHogRemoteConfig,
  FeatureFlagValue,
  FeatureFlagResult,
  FeatureFlagResultOptions,
  IsFeatureEnabledOptions,
  PostHogV2FlagsResponse,
  PostHogV1FlagsResponse,
  PostHogFeatureFlagDetails,
  GetFlagsResult,
  PostHogFlagsStorageFormat,
  FeatureFlagDetail,
  Survey,
  SurveyResponse,
  PostHogGroupProperties,
  BeforeSendFn,
  CaptureEvent,
} from './types'
import {
  createFlagsResponseFromFlagsAndPayloads,
  flagDetailsToResults,
  getEnabledFromValue,
  isEnabledFlagValue,
  getFeatureFlagValue,
  getFlagValuesFromFlags,
  getPayloadsFromFlags,
  getVariantFromValue,
  isMinimalFlagCalledEventsOn,
  minimalFlagCalledEventsKeepOf,
  normalizeFlagsResponse,
  parsePayload,
  updateFlagValue,
} from './featureFlagUtils'
import { publicFlagDetail, readFlagRecords } from './flags-response-v4'
import { Compression, FeatureFlagError, PostHogPersistedProperty } from './types'
import { maybeAdd, PostHogCoreStateless, QuotaLimitedFeature } from './posthog-core-stateless'
import { uuidv7 } from './vendor/uuidv7'
import { isEmptyObject, isNullish, getPersonPropertiesHash, isObject, isArray, isString, getEventUuid } from './utils'
import { EventHint } from './error-tracking'

// Stores the parameters for a pending feature flags reload request
interface FlagsAsyncOptions {
  sendAnonDistinctId?: boolean
  fetchConfig?: boolean
  triggerOnRemoteConfig?: boolean
}

interface PendingFlagsRequest extends FlagsAsyncOptions {
  // every caller displaced from this slot, so none is settled against a request it did not make
  waiters: {
    resolve: (value: PostHogFeatureFlagsResponse | undefined) => void
    reject: (reason?: unknown) => void
  }[]
}

const resolveSendFeatureFlagEvent = (options?: FeatureFlagResultOptions): boolean | undefined =>
  options?.sendFeatureFlagEvent ?? options?.sendEvent

// Whether stored flag details hold no flags from a successful load or bootstrap. Details stored before
// the `noFlagsCached` marker existed count as holding none when a failed or quota-limited load left them empty,
// unless they carry `minimalFlagCalledEvents`, which every successful load has written since RN 4.58.0.
const holdsNoCachedFlags = (storedDetails: PostHogFlagsStorageFormat): boolean => {
  if (storedDetails.noFlagsCached !== undefined) {
    return storedDetails.noFlagsCached
  }
  const failedOrQuotaLimited =
    storedDetails.requestError !== undefined ||
    storedDetails.quotaLimited?.includes(QuotaLimitedFeature.FeatureFlags) === true
  return (
    failedOrQuotaLimited &&
    storedDetails.minimalFlagCalledEvents === undefined &&
    Object.keys(storedDetails.flags ?? {}).length === 0
  )
}

// The per-event `options` a caller or the SDK passed with the capture options, which capture v1 sends apart from the properties.
const eventOptionsOf = (options?: PostHogCaptureOptions): { [key: string]: JsonType } | undefined => {
  const eventOptions = (options as { options?: unknown } | undefined)?.options
  return isObject(eventOptions) ? (eventOptions as { [key: string]: JsonType }) : undefined
}

// Events that identify, alias, merge or update a person or group.
const IDENTITY_EVENTS = ['$identify', '$create_alias', '$merge_dangerously', '$groupidentify', '$set', '$set_once']

const isFilledString = (value: unknown): value is string => typeof value === 'string' && value.length > 0

// Fills the SDK's own `$lib` and `$lib_version` as a pair, as posthog-ios and posthog-android 4.0 do: an event without
// a `$lib` gets both, an event naming this SDK's `$lib` without a version gets the version, and another library's
// `$lib` is left as it is.
function fillLibraryIdentity(properties: PostHogEventProperties, lib: JsonType, libVersion: JsonType): void {
  if (!isFilledString(properties.$lib)) {
    properties.$lib = lib
    properties.$lib_version = libVersion
  } else if (properties.$lib === lib && !isFilledString(properties.$lib_version)) {
    properties.$lib_version = libVersion
  }
}

// The person-properties hash of a queued message's distinct id, `$set` and `$set_once`, or null when either isn't an
// object or can't be hashed, such as one holding a cycle or a BigInt.
// Null when the properties can't be serialized, such as a cycle or a BigInt, which skips the duplicate check, as on
// posthog-android.
function personPropertiesHashOrNull(
  distinctId: string,
  userPropertiesToSet?: { [key: string]: JsonType },
  userPropertiesToSetOnce?: { [key: string]: JsonType }
): string | null {
  try {
    return getPersonPropertiesHash(distinctId, userPropertiesToSet, userPropertiesToSetOnce)
  } catch {
    return null
  }
}

function sentPersonPropertiesHash(message: PostHogEventProperties): string | null {
  const properties = (isObject(message.properties) ? message.properties : {}) as PostHogEventProperties
  const set = properties.$set
  const setOnce = properties.$set_once
  if ((!isNullish(set) && !isObject(set)) || (!isNullish(setOnce) && !isObject(setOnce))) {
    return null
  }
  return personPropertiesHashOrNull(
    String(message.distinct_id),
    set as { [key: string]: JsonType } | undefined,
    setOnce as { [key: string]: JsonType } | undefined
  )
}

// How far session activity moves before its timestamp is stored again. The browser SDK uses the same value.
const SESSION_ACTIVITY_PERSIST_GRANULARITY_MS = 5_000

/**
 * The PostHog client core without the feature flag getters that `getFeatureFlagResult()`,
 * `getAllFeatureFlags()` and `updateFlags()` replace.
 */
export abstract class PostHogCoreBase extends PostHogCoreStateless {
  // options
  private sendFeatureFlagEvent: boolean
  private disableRemoteFeatureFlags: boolean
  private flagCallReported: { [key: string]: Set<FeatureFlagValue | undefined> } = {}
  private flagCallsPendingOptIn = new Set<string>()
  private _beforeSend?: BeforeSendFn | BeforeSendFn[]

  // internal
  protected _flagsResponsePromise?: Promise<PostHogFeatureFlagsResponse | undefined>
  protected _sessionExpirationTimeSeconds: number
  private _sessionMaxLengthSeconds: number = 24 * 60 * 60 // 24 hours
  // The latest session activity, and the session timestamp stored at the time, which lags it by less than
  // SESSION_ACTIVITY_PERSIST_GRANULARITY_MS.
  private _sessionActivity?: { sessionId: string; timestamp: number; storedTimestamp: number }
  protected sessionProps: PostHogEventProperties = {}

  // Track if an additional reload was requested while a request was in flight
  // This prevents dropping reload requests (e.g., from identify()) when preload is in progress
  private _pendingFlagsRequest?: PendingFlagsRequest
  // Incremented by reset() and identity changes so a /flags response evaluated for a discarded identity is dropped.
  private _flagsIdentityEpoch = 0
  private _loggedUntypedFlagRecords = false

  // The cached /config sessionRecording that a /flags `false` replaced, so a later /flags object can restore it.
  private _sessionRecordingReplacedByFlags?: { value: PostHogRemoteConfig['sessionRecording'] }

  // person profiles
  protected _personProfiles: 'always' | 'identified_only' | 'never'

  // cache for person properties to avoid duplicate $set events
  protected _cachedPersonProperties: string | null = null
  // The hash a person-properties update being captured records once queued, or null to clear the stored one
  private _pendingPersonPropertiesHash: string | null | undefined = undefined

  constructor(projectToken: string, options?: PostHogCoreOptions) {
    // Default for stateful mode is to not disable geoip. Only override if explicitly set
    const disableGeoipOption = options?.disableGeoip ?? false

    // Default for stateful mode is to timeout at 10s. Only override if explicitly set
    const featureFlagsRequestTimeoutMs = options?.featureFlagsRequestTimeoutMs ?? 10000 // 10 seconds

    super(projectToken, { ...options, disableGeoip: disableGeoipOption, featureFlagsRequestTimeoutMs })

    this.sendFeatureFlagEvent = options?.sendFeatureFlagEvent ?? true
    this.disableRemoteFeatureFlags = options?.disableRemoteFeatureFlags ?? false
    this._sessionExpirationTimeSeconds = options?.sessionExpirationTimeSeconds ?? 1800 // 30 minutes
    this._personProfiles = options?.personProfiles ?? 'identified_only'
    this._beforeSend = options?.before_send
  }

  protected setupBootstrap(options?: Partial<PostHogCoreOptions>): void {
    const bootstrap = options?.bootstrap
    if (!bootstrap) {
      return
    }

    // bootstrap options are only set if no persisted values are found
    // this is to prevent overwriting existing values
    if (bootstrap.distinctId) {
      if (bootstrap.isIdentifiedId) {
        const distinctId = this.getPersistedProperty(PostHogPersistedProperty.DistinctId)

        if (!distinctId) {
          this.setPersistedProperty(PostHogPersistedProperty.DistinctId, bootstrap.distinctId)
          // Mark the user as identified if bootstrapping with an identified ID
          this.setPersistedProperty(PostHogPersistedProperty.PersonMode, 'identified')
        }
      } else {
        const anonymousId = this.getPersistedProperty(PostHogPersistedProperty.AnonymousId)

        if (!anonymousId) {
          this.setPersistedProperty(PostHogPersistedProperty.AnonymousId, bootstrap.distinctId)
        }
      }
    }

    const bootstrapFeatureFlags = bootstrap.featureFlags
    const bootstrapFeatureFlagPayloads = bootstrap.featureFlagPayloads ?? {}
    if (bootstrapFeatureFlags && Object.keys(bootstrapFeatureFlags).length) {
      // Bootstrapped payloads are already decoded values, so a string payload stays a string.
      const normalizedBootstrapFeatureFlagDetails = createFlagsResponseFromFlagsAndPayloads(
        bootstrapFeatureFlags,
        bootstrapFeatureFlagPayloads,
        this.usesLegacyFlagValues() ? parsePayload : (payload) => payload
      )

      if (Object.keys(normalizedBootstrapFeatureFlagDetails.flags).length > 0) {
        this.setBootstrappedFeatureFlagDetails(normalizedBootstrapFeatureFlagDetails)

        const currentFeatureFlagDetails = this.getKnownFeatureFlagDetails() || { flags: {}, requestId: undefined }
        const newFeatureFlagDetails = {
          ...this.getStoredFlagDetails(),
          requestError: undefined,
          noFlagsCached: undefined,
          flags: {
            ...normalizedBootstrapFeatureFlagDetails.flags,
            ...Object.fromEntries(
              Object.entries(currentFeatureFlagDetails.flags).filter(
                ([key, detail]) =>
                  !detail.failed ||
                  !Object.prototype.hasOwnProperty.call(normalizedBootstrapFeatureFlagDetails.flags, key)
              )
            ),
          },
          requestId: normalizedBootstrapFeatureFlagDetails.requestId,
        }

        this.setKnownFeatureFlagDetails(newFeatureFlagDetails)
      }
    }
  }

  private clearProps(): void {
    this.props = undefined
    this.sessionProps = {}
    this.flagCallReported = {}
    this.flagCallsPendingOptIn = new Set()
  }

  on(event: string, cb: (...args: any[]) => void): () => void {
    return this._events.on(event, cb)
  }

  async optIn(): Promise<void> {
    await super.optIn()
    this.wrap(() => {
      const pending = this.flagCallsPendingOptIn
      this.flagCallsPendingOptIn = new Set()
      const distinctId = this.getDistinctId()
      pending.forEach((key) => {
        // A capture listener can call identify() during this loop
        if (this.getDistinctId() === distinctId) {
          this._getFeatureFlagResult(key, { sendEvent: true })
        }
      })
    })
  }

  /**
   * Resets the user's ID and clears all persisted properties.
   *
   * Note: The event queues (`PostHogPersistedProperty.Queue` and the isolated
   * `PostHogPersistedProperty.AiQueue` and `PostHogPersistedProperty.AiCaptureQueue`)
   * and the logs queue (`PostHogPersistedProperty.LogsQueue`) are always preserved
   * regardless of what is passed in `propertiesToKeep`, to ensure in-flight data
   * is not lost when identity changes.
   *
   * @param propertiesToKeep - Optional array of persisted properties to preserve during reset.
   */
  reset(propertiesToKeep?: PostHogPersistedProperty[]): void {
    this.wrap(() => {
      const allPropertiesToKeep = [
        PostHogPersistedProperty.Queue,
        PostHogPersistedProperty.AiQueue,
        PostHogPersistedProperty.AiCaptureQueue,
        PostHogPersistedProperty.LogsQueue,
        ...(propertiesToKeep || []),
      ]

      this._flagsIdentityEpoch++

      // clean up props
      this.clearProps()

      // clear cached person properties
      this._cachedPersonProperties = null

      for (const key of Object.keys(PostHogPersistedProperty) as (keyof typeof PostHogPersistedProperty)[]) {
        if (!allPropertiesToKeep.includes(PostHogPersistedProperty[key])) {
          this.setPersistedProperty((PostHogPersistedProperty as any)[key], null)
        }
      }

      if (this.disableRemoteFeatureFlags && !this.disabled) {
        // No reload runs to emit the change, so emit the now-cleared flags directly
        // (drives onFeatureFlags listeners, e.g. session replay re-arm). Callers re-push
        // the new identity's flags via updateFlags(). Skip when the caller kept
        // FeatureFlagDetails — those flags stay as-is, so there's nothing to emit.
        if (!allPropertiesToKeep.includes(PostHogPersistedProperty.FeatureFlagDetails)) {
          this.setKnownFeatureFlagDetails({ flags: {} })
        }
      } else {
        this.reloadFeatureFlags()
      }
    })
  }

  async _shutdown(shutdownTimeoutMs: number = 30000): Promise<void> {
    try {
      return await super._shutdown(shutdownTimeoutMs)
    } finally {
      this.flagCallReported = {}
    }
  }

  /**
   * Whether flag values keep the legacy semantics: a flag whose variant is an empty string reads as enabled,
   * `$active_feature_flags` lists every loaded flag, bootstrapped string payloads are parsed as JSON, and every
   * `$feature_flag_called` event carries `$used_bootstrap_value`. {@link PostHogCore} keeps them for posthog-js-lite.
   */
  protected usesLegacyFlagValues(): boolean {
    return false
  }

  private isFlagValueEnabled(value: FeatureFlagValue): boolean {
    return this.usesLegacyFlagValues() ? getEnabledFromValue(value) : isEnabledFlagValue(value)
  }

  protected getCommonEventProperties(): PostHogEventProperties {
    const featureFlags = this.getFeatureFlagValues()

    const featureVariantProperties: Record<string, FeatureFlagValue> = {}
    if (featureFlags) {
      for (const [feature, variant] of Object.entries(featureFlags)) {
        featureVariantProperties[`$feature/${feature}`] = variant
      }
    }
    return {
      ...maybeAdd(
        '$active_feature_flags',
        featureFlags
          ? Object.keys(featureFlags).filter(
              (key) => this.usesLegacyFlagValues() || isEnabledFlagValue(featureFlags[key])
            )
          : undefined
      ),
      ...featureVariantProperties,
      ...super.getCommonEventProperties(),
    }
  }

  private enrichProperties(
    properties?: PostHogEventProperties,
    options?: PostHogCaptureOptions
  ): PostHogEventProperties {
    const userProperties = properties || {}
    if (this.usesLegacyEventPropertyOrder()) {
      return {
        ...this.props, // Persisted properties first
        ...this.sessionProps, // Followed by session properties
        ...this.getCommonEventProperties(), // Followed by SDK context and FF props
        ...userProperties, // User specified properties win over all of the above
        $session_id: this.getSessionId(),
      }
    }
    // As in native 4.0: the SDK's own properties, then registered and session properties, then the caller's. A
    // per-call `disableGeoip` sits under the caller's `$geoip_disable`. A `null`, `undefined` or blank `$session_id`
    // counts as unset, and `$lib` and `$lib_version` fill last, as a pair. The SDK session is read, which records
    // session activity and can rotate the session, unless the caller's properties carry a `$session_id`; a
    // registered `$session_id` still wins for the event. A caller `$groups` map adds to the registered groups, its
    // key winning per group type, instead of replacing them.
    const { $lib, $lib_version, ...sdkProperties } = this.getCommonEventProperties()
    const callerSessionId = userProperties.$session_id
    const sessionId = isFilledString(callerSessionId) && callerSessionId.trim() ? undefined : this.getSessionId()
    const registered: PostHogEventProperties = {
      ...sdkProperties,
      ...this.props,
      ...this.sessionProps,
      ...(options?.disableGeoip != null && { $geoip_disable: options.disableGeoip }),
    }
    const enriched: PostHogEventProperties = { ...registered, ...userProperties }
    if (isObject(registered.$groups) && isObject(userProperties.$groups)) {
      enriched.$groups = { ...registered.$groups, ...userProperties.$groups }
    }
    if (!isFilledString(enriched.$session_id) || !enriched.$session_id.trim()) {
      enriched.$session_id = sessionId ?? this.getSessionId()
    }
    fillLibraryIdentity(enriched, $lib, $lib_version)
    return enriched
  }

  /**
   * Whether events use the posthog-js-lite / React Native 4.x property order: the SDK's own properties, such as
   * `$lib`, `$os` and `$feature/<key>`, replace registered ones, the SDK's `$session_id` replaces a registered or
   * caller one, the client-level `disableGeoip` setting replaces a registered or caller `$geoip_disable`, and
   * `capture()` and `identify()` register a caller `$groups`, which on `capture()` then replaces the registered
   * groups for that event.
   * {@link PostHogCore} keeps it for posthog-js-lite and `@posthog/electron`.
   */
  protected usesLegacyEventPropertyOrder(): boolean {
    return false
  }

  /**
   * Whether events use the posthog-js-lite / React Native 4.x person state: the SDK's `$process_person_profile` and
   * `$is_identified` replace a registered or caller value, identity events carry a registered
   * `$process_person_profile`, and `$autocapture` events get neither. {@link PostHogCore} keeps it for
   * posthog-js-lite and `@posthog/electron`.
   */
  protected usesLegacyEventPersonState(): boolean {
    return false
  }

  // A registered or caller `$process_person_profile` or `$is_identified` wins over the SDK's value, as in native
  // 4.0. On a personless event the SDK sets the `process_person_profile: false` capture option, unless the caller
  // set that option, and returns the options to send the event with; PostHog processes the person when both are
  // missing. The option is set before `before_send`, which can't undo it by editing properties. A `null`
  // `$process_person_profile` counts as unset; a `null` or `undefined` `$is_identified` still wins, so the event is
  // sent without it. The legacy person state always sets the SDK's values as properties.
  private stampPersonState(
    properties: PostHogEventProperties,
    options?: PostHogCaptureOptions
  ): PostHogCaptureOptions | undefined {
    const hasPersonProcessing = this._hasPersonProcessing()
    let stampedOptions = options
    if (this.usesLegacyEventPersonState()) {
      properties['$process_person_profile'] = hasPersonProcessing
    } else if (properties['$process_person_profile'] == null) {
      delete properties['$process_person_profile']
      const eventOptions = eventOptionsOf(options)
      if (!hasPersonProcessing && eventOptions?.process_person_profile == null) {
        const personless: PostHogCaptureOptions & { options: { [key: string]: JsonType } } = {
          ...options,
          options: { ...eventOptions, process_person_profile: false },
        }
        stampedOptions = personless
      }
    }
    if (this.usesLegacyEventPersonState() || !Object.prototype.hasOwnProperty.call(properties, '$is_identified')) {
      properties['$is_identified'] = this._isIdentified()
    }
    // If the event has person processing, ensure that all future events will too
    if (hasPersonProcessing) {
      this._requirePersonProcessing('capture')
    }
    return stampedOptions
  }

  // The capture options' `options` go on the message, which capture v1 sends as the event's options. Outside the
  // legacy property order, an event's `$geoip_disable`, then a per-call `disableGeoip`, win over the client-level
  // setting. enrichProperties already layered the per-call value under the caller's and over the registered one.
  protected prepareMessage(message: any, options?: PostHogCaptureOptions): PostHogEventProperties {
    const eventGeoipDisable = message?.properties?.['$geoip_disable']
    const geoipDisable = this.usesLegacyEventPropertyOrder()
      ? undefined
      : eventGeoipDisable != null
        ? eventGeoipDisable
        : options?.disableGeoip
    const prepared = super.prepareMessage(message, options)
    if (geoipDisable != null) {
      ;(prepared.properties as PostHogEventProperties)['$geoip_disable'] = geoipDisable
    }
    const eventOptions = eventOptionsOf(options)
    if (eventOptions) {
      prepared.options = { ...eventOptions }
    }
    return prepared
  }

  // A registered `$process_person_profile` is left off identity events: PostHog drops `$identify`, `$create_alias`
  // and `$groupidentify` when person processing is off, so a registered `false` would break identify, alias and
  // group. `before_send` can still set it.
  private enrichIdentityProperties(
    properties: PostHogEventProperties,
    options?: PostHogCaptureOptions
  ): PostHogEventProperties {
    const enriched = this.enrichProperties(properties, options)
    if (!this.usesLegacyEventPersonState()) {
      delete enriched['$process_person_profile']
    }
    return enriched
  }

  // enrichProperties already merged the common properties under the caller's, so only fill in
  // the ones that are missing instead of overriding the caller. Outside the legacy property order,
  // `$lib` and `$lib_version` fill as a pair.
  protected mergeCommonEventProperties(properties: PostHogEventProperties): PostHogEventProperties {
    if (this.usesLegacyEventPropertyOrder()) {
      return {
        ...this.getCommonEventProperties(),
        ...properties,
      }
    }
    const { $lib, $lib_version, ...sdkProperties } = this.getCommonEventProperties()
    const merged: PostHogEventProperties = { ...sdkProperties, ...properties }
    fillLibraryIdentity(merged, $lib, $lib_version)
    return merged
  }

  /**
   * Returns the current session_id.
   *
   * @remarks
   * This should only be used for informative purposes.
   * Any actual internal use case for the session_id should be handled by the sessionManager.
   *
   * @public
   *
   * @returns The stored session ID for the current session. This may be an empty string if the client is not yet fully initialized.
   */
  getSessionId(): string {
    if (!this._isInitialized) {
      return ''
    }

    let sessionId = this.getPersistedProperty<string>(PostHogPersistedProperty.SessionId)
    const storedLastTimestamp = this.getPersistedProperty<number>(PostHogPersistedProperty.SessionLastTimestamp) || 0
    // A stored session or timestamp this client didn't write, such as another tab's, wins over the in-memory one.
    const activity = this._sessionActivity
    const sessionLastTimestamp =
      sessionId && activity?.sessionId === sessionId && activity.storedTimestamp === storedLastTimestamp
        ? activity.timestamp
        : storedLastTimestamp
    const sessionStartTimestamp = this.getPersistedProperty<number>(PostHogPersistedProperty.SessionStartTimestamp) || 0
    const now = Date.now()
    const sessionLastDif = now - sessionLastTimestamp
    const sessionStartDif = now - sessionStartTimestamp
    let rotated = false
    if (
      !sessionId ||
      sessionLastDif > this._sessionExpirationTimeSeconds * 1000 ||
      sessionStartDif > this._sessionMaxLengthSeconds * 1000
    ) {
      sessionId = uuidv7()
      rotated = true
      this.setPersistedProperty(PostHogPersistedProperty.SessionId, sessionId)
      this.setPersistedProperty(PostHogPersistedProperty.SessionStartTimestamp, now)
    }
    // Storing the timestamp on every call rewrites the whole store on React Native, so it is stored only once it
    // has moved by the granularity. Expiry uses the in-memory timestamp, so the session expires on time.
    let storedTimestamp = storedLastTimestamp
    if (rotated || Math.abs(now - storedLastTimestamp) >= SESSION_ACTIVITY_PERSIST_GRANULARITY_MS) {
      this.setPersistedProperty(PostHogPersistedProperty.SessionLastTimestamp, now)
      storedTimestamp = now
    }
    this._sessionActivity = { sessionId, timestamp: now, storedTimestamp }

    return sessionId
  }

  resetSessionId(): void {
    this.wrap(() => {
      this._sessionActivity = undefined
      this.setPersistedProperty(PostHogPersistedProperty.SessionId, null)
      this.setPersistedProperty(PostHogPersistedProperty.SessionLastTimestamp, null)
      this.setPersistedProperty(PostHogPersistedProperty.SessionStartTimestamp, null)
    })
  }

  /**
   * Returns the current anonymous ID.
   *
   * This is the ID assigned to users before they are identified. It's used to track
   * anonymous users and link them to identified users when they sign up.
   *
   * {@label Identification}
   *
   * @example
   * ```js
   * // get the anonymous ID
   * const anonId = posthog.getAnonymousId()
   * console.log('Anonymous ID:', anonId)
   * ```
   *
   * @public
   *
   * @returns {string} The stored anonymous ID. This may be an empty string if the client is not yet fully initialized.
   */
  getAnonymousId(): string {
    if (!this._isInitialized) {
      return ''
    }

    let anonId = this.getPersistedProperty<string>(PostHogPersistedProperty.AnonymousId)
    if (!anonId) {
      anonId = uuidv7()
      this.setPersistedProperty(PostHogPersistedProperty.AnonymousId, anonId)
    }
    return anonId
  }

  /**
   * * @returns {string} The stored distinct ID. This may be an empty string if the client is not yet fully initialized.
   */
  getDistinctId(): string {
    if (!this._isInitialized) {
      return ''
    }

    return this.getPersistedProperty<string>(PostHogPersistedProperty.DistinctId) || this.getAnonymousId()
  }

  registerForSession(properties: PostHogEventProperties): void {
    this.sessionProps = {
      ...this.sessionProps,
      ...properties,
    }
  }

  unregisterForSession(property: string): void {
    delete this.sessionProps[property]
  }

  /***
   *** TRACKING
   ***/

  /**
   * Whether `identify()` drops this distinct id: a whitespace-only one, and an empty one unless the legacy
   * person state keeps `identify('')` sending `$set` for the current user.
   */
  protected isIgnoredIdentifyId(distinctId: string | undefined): boolean {
    if (typeof distinctId !== 'string' || distinctId.trim() !== '') {
      return false
    }
    return distinctId !== '' || !this.usesLegacyEventPersonState()
  }

  identify(distinctId?: string, properties?: PostHogEventProperties, options?: PostHogCaptureOptions): void {
    this.wrap(() => {
      if (this.isIgnoredIdentifyId(distinctId)) {
        this._logger.warn('identify() was called with an empty or whitespace-only distinct id, so it is ignored.')
        return
      }

      if (!this._requirePersonProcessing('posthog.identify')) {
        return
      }

      const previousDistinctId = this.getDistinctId()
      // Whether the caller passed an id at all — a bare identify() must not upgrade an anonymous
      // user to identified (browser rejects it in _validateIdentifyId; core has no such guard and
      // would otherwise fall into the matching-id transition below).
      const idWasSupplied = !!distinctId
      distinctId = distinctId || previousDistinctId

      // The legacy property order registers a caller `$groups`, as `capture()` does there.
      if (this.usesLegacyEventPropertyOrder() && properties?.$groups) {
        this.groups(properties.$groups as PostHogGroupProperties)
      }

      // promote $set and $set_once to top level
      const userPropsOnce = properties?.$set_once
      delete properties?.$set_once

      // if no $set is provided we assume all properties are $set
      const userProps = properties?.$set || properties

      const allProperties = this.enrichIdentityProperties(
        {
          $anon_distinct_id: this.getAnonymousId(),
          ...maybeAdd('$set', userProps),
          ...maybeAdd('$set_once', userPropsOnce),
        },
        options
      )

      // Safely cast userProps and userPropsOnce to object types for hash and setPersonProperties
      const userPropsObj = isObject(userProps) ? (userProps as { [key: string]: JsonType }) : undefined
      const userPropsOnceObj = isObject(userPropsOnce) ? (userPropsOnce as { [key: string]: JsonType }) : undefined

      const identityChanged = distinctId !== previousDistinctId
      const shouldTransitionToIdentified = idWasSupplied && !identityChanged && !this._isIdentified()

      if (identityChanged) {
        this._flagsIdentityEpoch++
        // Reads made while opted out belong to the previous identity
        this.flagCallsPendingOptIn = new Set()
        // We keep the AnonymousId to be used by flags calls and identify to link the previousId
        this.setPersistedProperty(PostHogPersistedProperty.AnonymousId, previousDistinctId)
        this.setPersistedProperty(PostHogPersistedProperty.DistinctId, distinctId)
        // Mark the user as identified
        this.setPersistedProperty(PostHogPersistedProperty.PersonMode, 'identified')
        this.reloadFeatureFlags()

        const newDistinctId = distinctId
        this._captureWithPersonPropertiesHash(
          this._surelyProcessesPerson(options)
            ? personPropertiesHashOrNull(newDistinctId, userPropsObj, userPropsOnceObj)
            : null,
          () => super.identifyStateless(newDistinctId, allProperties, options)
        )
      } else if (shouldTransitionToIdentified) {
        // Matching id while still anonymous (e.g. a non-identified bootstrap seeded the same id):
        // upgrade to identified and emit one person-processed $set. There is no anonymous id to
        // merge, so no $identify. Mirrors posthog-js (browser).
        this.setPersistedProperty(PostHogPersistedProperty.PersonMode, 'identified')

        const setProps = userPropsObj || {}
        const setOnceProps = userPropsOnceObj || {}
        this.setPersonPropertiesForFlags({ $set: setProps, $set_once: setOnceProps }, false)
        // The transition event must fire even when an identical property call was cached earlier,
        // so it skips the duplicate check and only records the hash once queued.
        this._captureWithPersonPropertiesHash(
          this._surelyProcessesPerson(options)
            ? personPropertiesHashOrNull(distinctId, userPropsObj, userPropsOnceObj)
            : null,
          () => this.capture('$set', { $set: setProps, $set_once: setOnceProps }, options)
        )

        // The identified state itself is not part of the flags request; reload only when the
        // caller supplied properties that can affect flag evaluation.
        if (userPropsObj || userPropsOnceObj) {
          this.reloadFeatureFlags()
        }
      } else if (userPropsObj || userPropsOnceObj) {
        // If the distinct_id is not changing, but we have user properties to set, we can check if they have changed
        // and if so, send a $set event
        this.setPersonProperties(userPropsObj, userPropsOnceObj, true, options)
      }
    })
  }

  capture(event: string, properties?: PostHogEventProperties, options?: PostHogCaptureOptions): void {
    if (event === '$exception' && !options?._originatedFromCaptureException) {
      this._logger.warn(
        "Using `posthog.capture('$exception')` is unreliable because it does not attach required metadata. Use `posthog.captureException(error)` instead, which attaches required metadata automatically."
      )
    }

    this.wrap(() => {
      const distinctId = this.getDistinctId()

      // The legacy property order registers a caller `$groups`, which can reload feature flags and turn on person
      // processing. Otherwise the caller's groups apply to this event only.
      if (this.usesLegacyEventPropertyOrder() && properties?.$groups) {
        this.groups(properties.$groups as PostHogGroupProperties)
      }

      const allProperties = this.enrichProperties(properties, options)
      // A registered `$process_person_profile` doesn't apply to identity events or person updates.
      if (
        !this.usesLegacyEventPersonState() &&
        IDENTITY_EVENTS.includes(event) &&
        properties?.['$process_person_profile'] == null
      ) {
        delete allProperties['$process_person_profile']
      }
      const stampedOptions = this.stampPersonState(allProperties, options)

      super.captureStateless(distinctId, event, allProperties, stampedOptions)
    })
  }

  alias(alias: string, options?: PostHogCaptureOptions): void {
    this.wrap(() => {
      if (!this._requirePersonProcessing('posthog.alias')) {
        return
      }

      const distinctId = this.getDistinctId()
      const allProperties = this.enrichIdentityProperties({}, options)

      super.aliasStateless(alias, distinctId, allProperties, options)
    })
  }

  autocapture(
    eventType: string,
    elements: PostHogAutocaptureElement[],
    properties: PostHogEventProperties = {},
    options?: PostHogCaptureOptions
  ): void {
    this.wrap(() => {
      const distinctId = this.getDistinctId()
      const autocaptureProperties: PostHogEventProperties = {
        ...this.enrichProperties(properties, options),
        $event_type: eventType,
        $elements: elements,
      }
      const stampedOptions = this.usesLegacyEventPersonState()
        ? options
        : this.stampPersonState(autocaptureProperties, options)
      const payload = {
        distinct_id: distinctId,
        event: '$autocapture',
        properties: autocaptureProperties,
      }

      this.enqueue('autocapture', payload, stampedOptions)
    })
  }

  /***
   *** GROUPS
   ***/

  groups(groups: PostHogGroupProperties): void {
    this.wrap(() => {
      if (!this._requirePersonProcessing('posthog.group')) {
        return
      }

      // Get persisted groups
      const existingGroups = this.props.$groups || {}

      this.register({
        $groups: {
          ...(existingGroups as PostHogGroupProperties),
          ...groups,
        },
      })

      if (Object.keys(groups).find((type) => existingGroups[type as keyof typeof existingGroups] !== groups[type])) {
        this.reloadFeatureFlags()
      }
    })
  }

  private removeGroupPropertiesForFlags(groupType: string): void {
    const properties = this.getPersistedProperty<Record<string, JsonType>>(PostHogPersistedProperty.GroupProperties)
    if (!properties || !(groupType in properties)) {
      return
    }

    const remaining = { ...properties }
    delete remaining[groupType]
    this.setPersistedProperty(PostHogPersistedProperty.GroupProperties, remaining)
  }

  group(
    groupType: string,
    groupKey: string | number,
    groupProperties?: PostHogEventProperties,
    options?: PostHogCaptureOptions
  ): void {
    this.wrap(() => {
      const existingGroups = (this.props.$groups as PostHogGroupProperties) || {}
      const isNewGroup = existingGroups[groupType] !== groupKey

      // Flag properties describe the previous key, so drop them before groups() reloads flags. This lives here and
      // not in groups(), which `$groups` on a single event also goes through. 42 and '42' are the same group.
      const previousKey = existingGroups[groupType]
      if (previousKey !== undefined && String(previousKey) !== String(groupKey) && this._personProfiles !== 'never') {
        this.removeGroupPropertiesForFlags(groupType)
      }

      this.groups({
        [groupType]: groupKey,
      })

      // Send $groupidentify when the group is new/changed OR when properties
      // are provided. Skip only when the group already exists with the same
      // key and no new properties are being set.
      if (isNewGroup || groupProperties) {
        this.groupIdentify(groupType, groupKey, groupProperties, options)
      }
    })
  }

  groupIdentify(
    groupType: string,
    groupKey: string | number,
    groupProperties?: PostHogEventProperties,
    options?: PostHogCaptureOptions
  ): void {
    this.wrap(() => {
      if (!this._requirePersonProcessing('posthog.groupIdentify')) {
        return
      }

      const distinctId = this.getDistinctId()
      const eventProperties = this.enrichIdentityProperties({}, options)
      super.groupIdentifyStateless(groupType, groupKey, groupProperties, options, distinctId, eventProperties)
    })
  }

  /***
   * PROPERTIES
   ***/
  setPersonPropertiesForFlags(properties: { [type: string]: JsonType }, reloadFeatureFlags = true): void {
    this.wrap(() => {
      const existingProperties =
        this.getPersistedProperty<Record<string, JsonType>>(PostHogPersistedProperty.PersonProperties) || {}

      // If the caller passes { $set, $set_once }, split them apart so we can apply $set_once
      // semantics (skip keys that already exist). Otherwise treat all properties as $set for
      // backward compatibility with the public API.
      const propsToSet =
        (properties?.['$set'] as Record<string, JsonType>) || (!properties?.['$set_once'] ? properties : {})
      const propsToSetOnce = properties?.['$set_once'] as Record<string, JsonType> | undefined

      const setOnceProps: Record<string, JsonType> = {}
      if (propsToSetOnce) {
        for (const key in propsToSetOnce) {
          if (Object.prototype.hasOwnProperty.call(propsToSetOnce, key)) {
            if (!(key in existingProperties)) {
              setOnceProps[key] = propsToSetOnce[key]
            }
          }
        }
      }

      this.setPersistedProperty<PostHogEventProperties>(PostHogPersistedProperty.PersonProperties, {
        ...existingProperties,
        ...setOnceProps,
        ...propsToSet,
      })

      if (reloadFeatureFlags) {
        this.reloadFeatureFlags()
      }
    })
  }

  resetPersonPropertiesForFlags(): void {
    this.wrap(() => {
      this.setPersistedProperty<PostHogEventProperties>(PostHogPersistedProperty.PersonProperties, null)
    })
  }

  setGroupPropertiesForFlags(properties: { [type: string]: Record<string, JsonType> }): void {
    this.wrap(() => {
      // Get persisted group properties
      const existingProperties =
        this.getPersistedProperty<Record<string, Record<string, JsonType>>>(PostHogPersistedProperty.GroupProperties) ||
        {}

      if (Object.keys(existingProperties).length !== 0) {
        Object.keys(existingProperties).forEach((groupType) => {
          existingProperties[groupType] = {
            ...existingProperties[groupType],
            ...properties[groupType],
          }
          delete properties[groupType]
        })
      }

      this.setPersistedProperty<PostHogEventProperties>(PostHogPersistedProperty.GroupProperties, {
        ...existingProperties,
        ...properties,
      })
    })
  }

  resetGroupPropertiesForFlags(): void {
    this.wrap(() => {
      this.setPersistedProperty<PostHogEventProperties>(PostHogPersistedProperty.GroupProperties, null)
    })
  }

  private async remoteConfigAsync(): Promise<PostHogRemoteConfig | undefined> {
    await this._initPromise
    if (this.disabled) {
      return undefined
    }
    if (this._remoteConfigResponsePromise) {
      return this._remoteConfigResponsePromise
    }
    return this._remoteConfigAsync()
  }

  /***
   *** FEATURE FLAGS
   ***/
  protected async flagsAsync(options?: FlagsAsyncOptions): Promise<PostHogFeatureFlagsResponse | undefined> {
    const { sendAnonDistinctId = true, fetchConfig = false, triggerOnRemoteConfig = false } = options ?? {}
    await this._initPromise
    if (this.disabled) {
      return undefined
    }
    // Config-fetching requests still go out (carrying disable_flags); only pure reloads no-op.
    if (this.disableRemoteFeatureFlags && !fetchConfig) {
      this._logger.info('Feature flags are disabled (disableRemoteFeatureFlags), skipping reload.')
      return undefined
    }
    if (this._flagsResponsePromise) {
      // Queue rather than drop, so an identity-changing reload still reaches the server. Displaced
      // callers are carried over rather than settled against the in-flight request: that request
      // was issued before their context changed, so it cannot reflect it. Options are merged so
      // the single queued request satisfies every caller behind it — one caller asking for the
      // remote config or for $anon_distinct_id is enough for the re-issued request to carry it.
      this._logger.info('Feature flags are being loaded already, queuing reload.')
      const pending = this._pendingFlagsRequest
      return new Promise((resolve, reject) => {
        this._pendingFlagsRequest = {
          sendAnonDistinctId: sendAnonDistinctId || !!pending?.sendAnonDistinctId,
          fetchConfig: fetchConfig || !!pending?.fetchConfig,
          triggerOnRemoteConfig: triggerOnRemoteConfig || !!pending?.triggerOnRemoteConfig,
          waiters: [...(pending?.waiters ?? []), { resolve, reject }],
        }
      })
    }
    return this._flagsAsync({ sendAnonDistinctId, fetchConfig, triggerOnRemoteConfig })
  }

  /**
   * Called when remote config has been loaded (from either the remote config endpoint or the flags endpoint).
   * Override in subclasses to react to remote config changes (e.g., gating error tracking, session replay features).
   *
   * The full response is passed so consumers can read whatever fields they need.
   * This is called exactly once per remote config load cycle.
   *
   * @param _response The remote config or flags response containing config fields
   */
  protected onRemoteConfig(_response: PostHogRemoteConfig): void {
    // Override in subclasses
  }

  /**
   * Conditionally triggers onRemoteConfig if requested.
   * Only _remoteConfigAsync passes triggerOnRemoteConfig=true to apply remote config values
   * (errorTracking, capturePerformance, etc.) on initial load.
   * User-triggered reloadFeatureFlags/reloadFeatureFlagsAsync don't set this,
   * so they won't re-trigger onRemoteConfig or reinstall/uninstall integrations.
   */
  private maybeNotifyRemoteConfig(shouldTrigger: boolean, response: PostHogRemoteConfig): void {
    if (shouldTrigger) {
      try {
        this.onRemoteConfig(response)
      } catch (e) {
        this._logger.error('Error in onRemoteConfig callback:', e)
      }
    }
  }

  private cacheSessionReplay(source: string, response?: PostHogRemoteConfig): void {
    const sessionReplay = response?.sessionRecording
    if (sessionReplay) {
      this.setPersistedProperty(PostHogPersistedProperty.SessionReplay, sessionReplay)
      this._logger.info(`Session replay config from ${source}: `, JSON.stringify(sessionReplay))
    } else if (typeof sessionReplay === 'boolean' && sessionReplay === false) {
      // if session replay is disabled, we don't need to cache it
      // we need to check for this because the response might be undefined (/flags does not return sessionRecording yet)
      this._logger.info(`Session replay config from ${source} disabled.`)
      this.setPersistedProperty(PostHogPersistedProperty.SessionReplay, null)
    }
  }

  // SDKs read the project's replay switch from the cached /config, which a newer /flags can turn off.
  // Only the off switch is copied: a /flags object may omit settings /config carries (console logs,
  // sample rate), and a /config off stays until the next /config says otherwise. A later /flags object
  // undoes only an off that /flags itself wrote.
  private syncRemoteConfigSessionRecording(response: PostHogRemoteConfig): void {
    const remoteConfig = this.getPersistedProperty<Omit<PostHogRemoteConfig, 'surveys'>>(
      PostHogPersistedProperty.RemoteConfig
    )
    if (response.sessionRecording === false) {
      if (remoteConfig?.sessionRecording === false) {
        return
      }
      this._sessionRecordingReplacedByFlags = { value: remoteConfig?.sessionRecording }
      this.setPersistedProperty<Omit<PostHogRemoteConfig, 'surveys'>>(PostHogPersistedProperty.RemoteConfig, {
        ...remoteConfig,
        sessionRecording: false,
      })
      return
    }
    const replaced = this._sessionRecordingReplacedByFlags
    if (!response.sessionRecording || !replaced) {
      return
    }
    this._sessionRecordingReplacedByFlags = undefined
    if (remoteConfig?.sessionRecording !== false) {
      return
    }
    this.setPersistedProperty<Omit<PostHogRemoteConfig, 'surveys'>>(PostHogPersistedProperty.RemoteConfig, {
      ...remoteConfig,
      sessionRecording: replaced.value,
    })
  }

  private async _remoteConfigAsync(): Promise<PostHogRemoteConfig | undefined> {
    this._remoteConfigResponsePromise = this._initPromise
      .then(() => {
        let remoteConfig = this.getPersistedProperty<Omit<PostHogRemoteConfig, 'surveys'>>(
          PostHogPersistedProperty.RemoteConfig
        )

        this._logger.info('Cached remote config: ', JSON.stringify(remoteConfig))

        return super.getRemoteConfig().then((response) => {
          if (response) {
            const remoteConfigWithoutSurveys = { ...response }
            delete remoteConfigWithoutSurveys.surveys

            this._logger.info('Fetched remote config: ', JSON.stringify(remoteConfigWithoutSurveys))

            if (this.disableSurveys === false) {
              const surveys = response.surveys

              let hasSurveys = true

              if (!Array.isArray(surveys)) {
                // If surveys is not an array, it means there are no surveys (its a boolean instead)
                this._logger.info('There are no surveys.')
                hasSurveys = false
              } else {
                this._logger.info('Surveys fetched from remote config: ', JSON.stringify(surveys))
              }

              if (hasSurveys) {
                this.setPersistedProperty<SurveyResponse['surveys']>(
                  PostHogPersistedProperty.Surveys,
                  surveys as Survey[]
                )
              } else {
                this.setPersistedProperty<SurveyResponse['surveys']>(PostHogPersistedProperty.Surveys, null)
              }
            } else {
              this.setPersistedProperty<SurveyResponse['surveys']>(PostHogPersistedProperty.Surveys, null)
            }
            // we cache the surveys in its own storage key
            this.setPersistedProperty<Omit<PostHogRemoteConfig, 'surveys'>>(
              PostHogPersistedProperty.RemoteConfig,
              remoteConfigWithoutSurveys
            )
            this._sessionRecordingReplacedByFlags = undefined

            this.cacheSessionReplay('remote config', response)

            // we only dont load flags if the remote config has no feature flags
            let willLoadFlags = false
            if (response.hasFeatureFlags === false) {
              if (!this.disableRemoteFeatureFlags) {
                this.setKnownFeatureFlagDetails({ flags: {} })
              }

              this._logger.warn('Remote config has no feature flags, will not load feature flags.')
            } else if (this.preloadFeatureFlags !== false && !this.disableRemoteFeatureFlags) {
              willLoadFlags = true
              this.flagsAsync({ sendAnonDistinctId: true, fetchConfig: true, triggerOnRemoteConfig: true })
            }

            if (!response.supportedCompression?.includes(Compression.GZipJS)) {
              this.disableCompression = true
            }

            // Notify onRemoteConfig only if flags won't be loaded.
            // When flags will be loaded, _flagsAsync will call onRemoteConfig instead
            // (via triggerOnRemoteConfig=true), ensuring it fires exactly once.
            this.maybeNotifyRemoteConfig(!willLoadFlags, response)

            remoteConfig = response
          } else if (this.preloadFeatureFlags !== false && !this.disableRemoteFeatureFlags) {
            // A failed config fetch must not skip the startup flags load. The flags request also asks for the config.
            this.flagsAsync({ sendAnonDistinctId: true, fetchConfig: true, triggerOnRemoteConfig: true })
          }

          return remoteConfig
        })
      })
      .finally(() => {
        this._remoteConfigResponsePromise = undefined
      })
    return this._remoteConfigResponsePromise
  }

  /** The device's IANA time zone, such as `Europe/Berlin`, sent as `timezone` on `/flags` requests. */
  protected getFlagsRequestTimezone(): string | undefined {
    return undefined
  }

  // An SDK can discard an obsolete result without recording it as a request failure.
  protected getFlagsForContext(
    ...args: Parameters<PostHogCoreStateless['getFlags']>
  ): Promise<GetFlagsResult | undefined> {
    return super.getFlags(...args)
  }

  private async _flagsAsync(options?: FlagsAsyncOptions): Promise<PostHogFeatureFlagsResponse | undefined> {
    const sendAnonDistinctId = options?.sendAnonDistinctId ?? true
    const fetchConfig = options?.fetchConfig ?? false
    const triggerOnRemoteConfig = options?.triggerOnRemoteConfig ?? false
    let discardedForPreviousIdentity = false
    let queuedReloadForNewIdentity: Promise<PostHogFeatureFlagsResponse | undefined> | undefined
    this._flagsResponsePromise = this._initPromise
      .then(async () => {
        const identityEpoch = this._flagsIdentityEpoch
        const distinctId = this.getDistinctId()
        const groups = this.props.$groups || {}
        const personProperties =
          this.getPersistedProperty<Record<string, string>>(PostHogPersistedProperty.PersonProperties) || {}
        const groupProperties =
          this.getPersistedProperty<Record<string, Record<string, string>>>(PostHogPersistedProperty.GroupProperties) ||
          {}

        const deviceId = this.getPersistedProperty<string>(PostHogPersistedProperty.DeviceId)

        const extraProperties = {
          $anon_distinct_id: sendAnonDistinctId ? this.getAnonymousId() : undefined,
          // Only set by the React Native SDK; omitted from JSON when DeviceId is not persisted
          $device_id: deviceId ?? undefined,
          ...maybeAdd('timezone', this.getFlagsRequestTimezone()),
          ...(this.disableRemoteFeatureFlags ? { disable_flags: true } : {}),
        }

        const result = await this.getFlagsForContext(
          distinctId,
          groups as PostHogGroupProperties,
          personProperties,
          groupProperties,
          extraProperties,
          fetchConfig
        )

        if (result === undefined) return undefined
        if (identityEpoch !== this._flagsIdentityEpoch) {
          this._logger.info('[FEATURE FLAGS] Discarding flags evaluated before reset() or identify().')
          if (result.success) {
            this.cacheSessionReplay('flags', result.response)
            this.syncRemoteConfigSessionRecording(result.response)
            this.maybeNotifyRemoteConfig(triggerOnRemoteConfig, result.response)
          }
          discardedForPreviousIdentity = true
          return undefined
        }
        if (!result.success) {
          if (!this.disableRemoteFeatureFlags) {
            // Keep the persisted gate alongside the kept flags — a failed request is not a
            // signal that the server turned minimal flag-called events off.
            const storedDetails = this.getStoredFlagDetails()
            this.setKnownFeatureFlagDetails({
              flags: this.getKnownFeatureFlagDetails()?.flags ?? {},
              requestError: result.error,
              minimalFlagCalledEvents: storedDetails?.minimalFlagCalledEvents,
              minimalFlagCalledEventsKeep: storedDetails?.minimalFlagCalledEventsKeep,
              noFlagsCached: !storedDetails || holdsNoCachedFlags(storedDetails),
            })
          }
          return undefined
        }

        const res = result.response

        if (res?.quotaLimited?.includes(QuotaLimitedFeature.FeatureFlags)) {
          if (!this.disableRemoteFeatureFlags) {
            const storedDetails = this.getStoredFlagDetails()
            this.setKnownFeatureFlagDetails({
              flags: this.getKnownFeatureFlagDetails()?.flags ?? {},
              quotaLimited: res.quotaLimited,
              minimalFlagCalledEvents: storedDetails?.minimalFlagCalledEvents,
              minimalFlagCalledEventsKeep: storedDetails?.minimalFlagCalledEventsKeep,
              noFlagsCached: !storedDetails || holdsNoCachedFlags(storedDetails),
            })
          }
          this._logger.warn(
            '[FEATURE FLAGS] Feature flags quota limit exceeded. Learn more about billing limits at https://posthog.com/docs/billing/limits-alerts'
          )
          this.maybeNotifyRemoteConfig(triggerOnRemoteConfig, res)
          return res
        }
        if (res?.featureFlags) {
          if (this.disableRemoteFeatureFlags) {
            this.cacheSessionReplay('flags', res)
            this.syncRemoteConfigSessionRecording(res)
            this.maybeNotifyRemoteConfig(triggerOnRemoteConfig, res)
            return res
          }

          let newFeatureFlagDetails = res
          if (res.errorsWhileComputingFlags) {
            // if not all flags were computed, we upsert flags instead of replacing them
            const currentFlagDetails = this.getKnownFeatureFlagDetails()
            this._logger.info('Cached feature flags: ', JSON.stringify(currentFlagDetails))

            const filteredFlags: Record<string, FeatureFlagDetail> = {}
            for (const key in res.flags) {
              // A failed record carries diagnostics, but cannot replace a successful cached value.
              if (!res.flags[key].failed || getFeatureFlagValue(currentFlagDetails?.flags[key]) === undefined) {
                filteredFlags[key] = res.flags[key]
              }
            }

            newFeatureFlagDetails = {
              ...res,
              flags: { ...currentFlagDetails?.flags, ...filteredFlags },
            }
          }
          // Store the recording config before setKnownFeatureFlagDetails, which synchronously
          // emits 'featureflags' — listeners (e.g. RN session replay re-evaluation) read this
          // config and must see the version matching the new flag values.
          this.cacheSessionReplay('flags', res)
          this.syncRemoteConfigSessionRecording(res)
          const minimalFlagCalledEventsKeep = minimalFlagCalledEventsKeepOf(res.minimalFlagCalledEventsKeep)
          this.setKnownFeatureFlagDetails({
            flags: newFeatureFlagDetails.flags,
            requestId: res.requestId,
            evaluatedAt: res.evaluatedAt,
            errorsWhileComputingFlags: res.errorsWhileComputingFlags,
            quotaLimited: res.quotaLimited,
            // Absence of both fields turns minimal events off, so full events are sent.
            minimalFlagCalledEvents: res.minimalFlagCalledEvents === true,
            minimalFlagCalledEventsKeep:
              minimalFlagCalledEventsKeep.length > 0 ? minimalFlagCalledEventsKeep : undefined,
          })
          // Mark that we hit the /flags endpoint so we can capture this in the $feature_flag_called event
          this.setPersistedProperty(PostHogPersistedProperty.FlagsEndpointWasHit, true)

          this.maybeNotifyRemoteConfig(triggerOnRemoteConfig, res)
        }
        return res
      })
      .finally(() => {
        this._flagsResponsePromise = undefined

        // Check if there's a pending reload request and execute it
        const pendingRequest = this._pendingFlagsRequest
        if (pendingRequest) {
          // Registered here rather than when discarding: the reset()/identify() reload only queues
          // itself after awaiting _initPromise, so it may not be pending yet at that point.
          if (discardedForPreviousIdentity) {
            queuedReloadForNewIdentity = new Promise((resolve, reject) => {
              pendingRequest.waiters.push({ resolve, reject })
            })
          }
          this._pendingFlagsRequest = undefined
          this._logger.info('Executing pending feature flags reload.')
          // Execute the pending request and resolve its promise with the result
          this.flagsAsync({
            sendAnonDistinctId: pendingRequest.sendAnonDistinctId,
            fetchConfig: pendingRequest.fetchConfig,
            triggerOnRemoteConfig: pendingRequest.triggerOnRemoteConfig,
          })
            .then((res) => pendingRequest.waiters.forEach((w) => w.resolve(res)))
            .catch((e) => pendingRequest.waiters.forEach((w) => w.reject(e)))
        }
      })
    const res = await this._flagsResponsePromise
    return queuedReloadForNewIdentity ?? res
  }

  private setKnownFeatureFlagDetails(flagsResponse: PostHogFlagsStorageFormat | null): void {
    this.wrap(() => {
      this.setPersistedProperty<PostHogFlagsStorageFormat>(PostHogPersistedProperty.FeatureFlagDetails, flagsResponse)

      this._events.emit('featureflags', getFlagValuesFromFlags(flagsResponse?.flags ?? {}))
    })
  }

  private getKnownFeatureFlagDetails(): PostHogFeatureFlagDetails | undefined {
    const storedDetails = this.getPersistedProperty<PostHogFlagsStorageFormat>(
      PostHogPersistedProperty.FeatureFlagDetails
    )
    if (!storedDetails) {
      // Rebuild from the stored feature flags and feature flag payloads
      const featureFlags = this.getPersistedProperty<PostHogFlagsResponse['featureFlags']>(
        PostHogPersistedProperty.FeatureFlags
      )
      const featureFlagPayloads = this.getPersistedProperty<PostHogFlagsResponse['featureFlagPayloads']>(
        PostHogPersistedProperty.FeatureFlagPayloads
      )

      if (featureFlags === undefined && featureFlagPayloads === undefined) {
        return undefined
      }

      return createFlagsResponseFromFlagsAndPayloads(featureFlags ?? {}, featureFlagPayloads ?? {})
    }

    return normalizeFlagsResponse(storedDetails as PostHogV1FlagsResponse | PostHogV2FlagsResponse, (payload) =>
      this.decodeFeatureFlagPayload(payload)
    ) as PostHogFeatureFlagDetails
  }

  private getStoredFlagDetails(): PostHogFlagsStorageFormat | undefined {
    return this.getPersistedProperty<PostHogFlagsStorageFormat>(PostHogPersistedProperty.FeatureFlagDetails)
  }

  /** Whether the latest feature flag load failed. A quota-limited response is not a failure. */
  protected didLatestFeatureFlagsLoadFail(): boolean {
    return this.getStoredFlagDetails()?.requestError !== undefined
  }

  protected isMinimalFlagCalledEventsEnabled(): boolean {
    return isMinimalFlagCalledEventsOn(
      this.getStoredFlagDetails()?.minimalFlagCalledEvents,
      this.getMinimalFlagCalledEventsKeep()
    )
  }

  protected getMinimalFlagCalledEventsKeep(): readonly string[] {
    return minimalFlagCalledEventsKeepOf(this.getStoredFlagDetails()?.minimalFlagCalledEventsKeep)
  }

  protected getKnownFeatureFlags(): PostHogFlagsResponse['featureFlags'] | undefined {
    const featureFlagDetails = this.getKnownFeatureFlagDetails()
    if (!featureFlagDetails) {
      return undefined
    }
    return getFlagValuesFromFlags(featureFlagDetails.flags)
  }

  private getBootstrappedFeatureFlagDetails(): PostHogFeatureFlagDetails | undefined {
    const details = this.getPersistedProperty<PostHogFeatureFlagDetails>(
      PostHogPersistedProperty.BootstrapFeatureFlagDetails
    )
    if (!details) {
      return undefined
    }
    return details
  }

  private setBootstrappedFeatureFlagDetails(details: PostHogFeatureFlagDetails): void {
    this.setPersistedProperty<PostHogFeatureFlagDetails>(PostHogPersistedProperty.BootstrapFeatureFlagDetails, details)
  }

  private getBootstrappedFeatureFlags(): PostHogFlagsResponse['featureFlags'] | undefined {
    const details = this.getBootstrappedFeatureFlagDetails()
    if (!details) {
      return undefined
    }
    return getFlagValuesFromFlags(details.flags)
  }

  private getBootstrappedFeatureFlagPayloads(): PostHogFlagsResponse['featureFlagPayloads'] | undefined {
    const details = this.getBootstrappedFeatureFlagDetails()
    if (!details) {
      return undefined
    }
    return getPayloadsFromFlags(details.flags, (payload) => this.decodeFeatureFlagPayload(payload))
  }

  /**
   * Returns the current evaluation result for a feature flag. `enabled: false` is a conclusive
   * off result; `undefined` means no evaluation is available for the key.
   */
  getFeatureFlagResult(key: string, options?: FeatureFlagResultOptions): FeatureFlagResult | undefined {
    return this._getFeatureFlagResult(key, { sendEvent: resolveSendFeatureFlagEvent(options) })
  }

  /** Decodes a flag's stored serialized payload. */
  protected decodeFeatureFlagPayload(payload: any): JsonType {
    return parsePayload(payload)
  }

  /**
   * Whether this client requests the v4 `/flags` response, which carries one typed value per flag plus its
   * reason and rule metadata. A server that does not serve v4 answers with the older record, which is read as before.
   */
  protected requestsTypedFlagRecords(): boolean {
    return false
  }

  // A v1 response carries raw payloads, so they're decoded with this client's decoder as they're read.
  protected getFlagsResponseFormat(): {
    version: 2 | 4
    read: (body: unknown) => PostHogFeatureFlagsResponse
  } {
    const read = (body: unknown): PostHogFeatureFlagsResponse =>
      normalizeFlagsResponse(body as PostHogV1FlagsResponse | PostHogV2FlagsResponse, (payload) =>
        this.decodeFeatureFlagPayload(payload)
      )
    if (!this.requestsTypedFlagRecords()) {
      return { version: super.getFlagsResponseFormat().version, read }
    }
    return {
      version: 4,
      read: (response) => {
        const { body, withoutTypedValues } = readFlagRecords(response as Parameters<typeof readFlagRecords>[0])
        if (withoutTypedValues && !this._loggedUntypedFlagRecords) {
          this._loggedUntypedFlagRecords = true
          this._logger.info(
            "[FEATURE FLAGS] The server doesn't support /flags?v=4. Feature flags are read from the older response."
          )
        }
        return read(body)
      },
    }
  }

  /**
   * Returns all currently cached feature flags as `FeatureFlagResult`s. This is a synchronous read of
   * the flags from the last load (no network request) and does not send a `$feature_flag_called` event.
   *
   * Returns `undefined` while no flags are cached, such as before the first successful load or when no
   * flags were bootstrapped, and a list, empty when no flags apply, once they are.
   */
  getAllFeatureFlags(): FeatureFlagResult[] | undefined {
    const flags = this.getFeatureFlagDetails()?.flags
    const storedDetails = this.getStoredFlagDetails()
    if (!flags || (storedDetails && holdsNoCachedFlags(storedDetails))) {
      return undefined
    }
    return flagDetailsToResults(
      flags,
      (payload) => this.decodeFeatureFlagPayload(payload),
      (value) => this.isFlagValueEnabled(value)
    )
  }

  protected _getFeatureFlagResult(
    key: string,
    options: {
      /** Whether to send an event that the flag was evaluated. This defaults to true,
       * but will respect the instance-level sendFeatureFlagEvent setting.
       */
      sendEvent?: boolean
      /**
       * Preserves the legacy missing-flag behavior of the named function.
       * Each value matches how that function handled missing flags before getFeatureFlagResult existed:
       * - 'getFeatureFlag': returns a default only when non-empty flags are cached
       * - 'getFeatureFlagPayload': returns a default whenever any flags response was stored (even if empty, e.g. error/quota)
       * Without this, missing flags simply return undefined (this is usually what you want).
       */
      missingFlagBehavior?: 'getFeatureFlag' | 'getFeatureFlagPayload'
    } = {}
  ): FeatureFlagResult | undefined {
    const storedDetails = this.getStoredFlagDetails()
    const details = this.getFeatureFlagDetails()
    const isQuotaLimited = storedDetails?.quotaLimited?.includes(QuotaLimitedFeature.FeatureFlags)
    const featureFlag = details?.flags[key]
    const flagValue: FeatureFlagValue | undefined = getFeatureFlagValue(featureFlag)
    const sendEventRequested = options.sendEvent ?? this.sendFeatureFlagEvent
    // Callers such as the React Native hooks do not read the flag again after opt in, so optIn() reports this read.
    if (sendEventRequested && this.optedOut) {
      this.flagCallsPendingOptIn.add(key)
    }
    // An opted-out client drops the event, so marking the flag as reported would suppress the exposure after opt in.
    const sendEvent = sendEventRequested && !this.optedOut && !this.flagCallReported[key]?.has(flagValue)

    if (sendEvent) {
      const errors: string[] = []
      if (storedDetails?.requestError) {
        const { type, statusCode } = storedDetails.requestError
        if (type === 'timeout') {
          errors.push(FeatureFlagError.TIMEOUT)
        } else if (type === 'api_error' && statusCode !== undefined) {
          errors.push(FeatureFlagError.apiError(statusCode))
        } else if (type === 'connection_error') {
          errors.push(FeatureFlagError.CONNECTION_ERROR)
        } else {
          errors.push(FeatureFlagError.UNKNOWN_ERROR)
        }
      } else if (storedDetails) {
        if (storedDetails.errorsWhileComputingFlags) {
          errors.push(FeatureFlagError.ERRORS_WHILE_COMPUTING)
        }
        if (isQuotaLimited) {
          errors.push(FeatureFlagError.QUOTA_LIMITED)
        } else if (flagValue === undefined && !featureFlag) {
          // Track missing flags only when we had a successful, non-limited request.
          // When quota limited or request failed, we cannot determine if the flag is truly missing.
          errors.push(FeatureFlagError.FLAG_MISSING)
        }
      }

      if (flagValue === undefined && featureFlag?.failed) {
        errors.push(FeatureFlagError.EVALUATION_FAILED)
      }

      const bootstrappedResponse = this.getBootstrappedFeatureFlags()?.[key]
      const bootstrappedPayload = this.getBootstrappedFeatureFlagPayloads()?.[key]
      const featureFlagError = errors.length > 0 ? errors.join(',') : undefined

      this.flagCallReported[key] = this.flagCallReported[key] ?? new Set()
      this.flagCallReported[key].add(flagValue)

      const properties: Record<string, any> = {
        $feature_flag: key,
        $feature_flag_response: flagValue,
        ...maybeAdd('$feature_flag_id', featureFlag?.metadata?.id),
        ...maybeAdd('$feature_flag_version', featureFlag?.metadata?.version),
        ...maybeAdd('$feature_flag_reason', featureFlag?.reason?.description ?? featureFlag?.reason?.code),
        ...maybeAdd('$feature_flag_bootstrapped_response', bootstrappedResponse),
        ...maybeAdd('$feature_flag_bootstrapped_payload', bootstrappedPayload),
        // If we haven't yet received a response from the /flags endpoint, we must have used the bootstrapped value.
        // Only a bootstrapped flag gets it, as in posthog-ios and posthog-android, unless legacy flag values are kept.
        ...(this.usesLegacyFlagValues() || bootstrappedResponse !== undefined
          ? { $used_bootstrap_value: !this.getPersistedProperty(PostHogPersistedProperty.FlagsEndpointWasHit) }
          : {}),
        ...maybeAdd('$feature_flag_request_id', details?.requestId),
        ...maybeAdd('$feature_flag_evaluated_at', details?.evaluatedAt),
        ...maybeAdd('$feature_flag_error', featureFlagError),
        ...maybeAdd('$feature_flag_has_experiment', featureFlag?.metadata?.has_experiment),
      }

      this.capture('$feature_flag_called', properties)
    }

    if (flagValue === undefined) {
      // TRICKY: getFeatureFlagPayload and getFeatureFlag had different criteria for
      //         "missing flag" vs "flags not loaded" return values before
      //         _getFeatureFlagResult existed. Preserved for backward compatibility.
      switch (options.missingFlagBehavior) {
        case 'getFeatureFlagPayload':
          return details ? { key, enabled: false, payload: null } : undefined
        case 'getFeatureFlag':
          return details && Object.keys(details.featureFlags).length
            ? { key, enabled: false, payload: null }
            : undefined
        case undefined:
          return undefined
      }
    }

    const rawPayload = featureFlag?.metadata?.payload
    const payload = rawPayload !== undefined ? this.decodeFeatureFlagPayload(rawPayload) : null
    return {
      key,
      enabled: this.isFlagValueEnabled(flagValue),
      variant: getVariantFromValue(flagValue),
      payload,
    }
  }

  /** Returns the current feature flag value, or `undefined` when no evaluation is available for the key. */
  getFeatureFlag(key: string, options?: FeatureFlagResultOptions): FeatureFlagValue | undefined {
    const result = this._getFeatureFlagResult(key, { sendEvent: resolveSendFeatureFlagEvent(options) })
    return result?.variant ?? result?.enabled
  }

  /** The value of every loaded flag, keyed by flag key, with local overrides applied. */
  protected getFeatureFlagValues(): PostHogFlagsResponse['featureFlags'] | undefined {
    return this.getFeatureFlagDetails()?.featureFlags
  }

  getFeatureFlagDetails(): PostHogFeatureFlagDetails | undefined {
    // NOTE: We don't check for _initPromise here as the function is designed to be
    // callable before the state being loaded anyways
    let details = this.getKnownFeatureFlagDetails()
    if (details) {
      // The typed value and rule metadata of a stored v4 record are internal.
      details = {
        ...details,
        flags: Object.fromEntries(
          Object.entries(details.flags ?? {}).map(([key, flag]) => [key, publicFlagDetail(flag)])
        ),
      }
    }
    const overriddenFlags = this.getPersistedProperty<PostHogFlagsResponse['featureFlags']>(
      PostHogPersistedProperty.OverrideFeatureFlags
    )

    if (!overriddenFlags) {
      return details
    }

    details = details ?? { featureFlags: {}, featureFlagPayloads: {}, flags: {} }

    // Copy before applying overrides so reads don't mutate the stored flags in place.
    const flags: Record<string, FeatureFlagDetail> = { ...(details.flags ?? {}) }

    for (const key in overriddenFlags) {
      if (!overriddenFlags[key]) {
        delete flags[key]
      } else {
        // An override can name a flag that never loaded, which has no stored detail to take the key from.
        flags[key] = { ...updateFlagValue(flags[key], overriddenFlags[key]), key }
      }
    }

    const result = {
      ...details,
      flags,
    }

    return normalizeFlagsResponse(result, (payload) =>
      this.decodeFeatureFlagPayload(payload)
    ) as PostHogFeatureFlagDetails
  }

  /**
   * Returns whether the current feature flag value is enabled. When no evaluation is available,
   * `defaultValue` is returned if provided; without one, `getFeatureFlag()` decides the result.
   */
  isFeatureEnabled(key: string, options: IsFeatureEnabledOptions & { defaultValue: boolean }): boolean
  isFeatureEnabled(key: string, options?: IsFeatureEnabledOptions): boolean | undefined
  isFeatureEnabled(key: string, options?: IsFeatureEnabledOptions): boolean | undefined {
    if (options?.defaultValue === undefined) {
      const response = this.getFeatureFlag(key, options)
      return response === undefined ? undefined : !!response
    }
    const result = this._getFeatureFlagResult(key, { sendEvent: resolveSendFeatureFlagEvent(options) })
    const value = result?.variant ?? result?.enabled
    return value === undefined ? options.defaultValue : !!value
  }

  // Used when we want to trigger the reload but we don't care about the result
  reloadFeatureFlags(options?: {
    /**
     * Called with the loaded flags when the reload finishes.
     *
     * @deprecated Use `reloadFeatureFlagsAsync()` to wait for the reload instead.
     */
    cb?: (err?: Error, flags?: PostHogFlagsResponse['featureFlags']) => void
  }): void {
    if (this.disableRemoteFeatureFlags && !this.disabled) {
      this._initPromise.then(() => options?.cb?.(undefined, this.getFeatureFlagValues()))
      return
    }
    this.flagsAsync({ sendAnonDistinctId: true })
      .then((res) => {
        options?.cb?.(undefined, res?.featureFlags)
      })
      .catch((e) => {
        options?.cb?.(e, undefined)
        if (!options?.cb) {
          this._logger.info('Error reloading feature flags', e)
        }
      })
  }

  async reloadRemoteConfigAsync(): Promise<PostHogRemoteConfig | undefined> {
    return await this.remoteConfigAsync()
  }

  /** Reloads feature flags and resolves with every loaded flag's value. */
  protected async loadFeatureFlagsAsync(
    sendAnonDistinctId?: boolean
  ): Promise<PostHogFlagsResponse['featureFlags'] | undefined> {
    if (this.disableRemoteFeatureFlags && !this.disabled) {
      await this._initPromise
      return this.getFeatureFlagValues()
    }
    return (await this.flagsAsync({ sendAnonDistinctId: sendAnonDistinctId }))?.featureFlags
  }

  /**
   * Replaces (or merges into) the stored feature flags and payloads with locally supplied
   * values, exactly as if they had been returned by the flags endpoint: the values are
   * persisted, `getFeatureFlag()`/`getFeatureFlagResult()` read them back, and
   * `onFeatureFlags` listeners fire. Makes no network request.
   *
   * Intended for apps that evaluate flags outside the SDK (e.g. server-side local
   * evaluation) and push the results in at runtime, typically together with the
   * `disableRemoteFeatureFlags` option so the SDK never fetches flags itself.
   *
   * The values are cleared by `reset()`, so push them again after an identity change.
   *
   * @param flags - Flag keys mapped to their values (boolean, or a variant string)
   * @param payloads - Optional flag keys mapped to their JSON payloads
   * @param options - Set `merge: true` to merge with the currently stored flags instead of replacing them
   */
  updateFlags(
    flags: Record<string, FeatureFlagValue>,
    payloads?: Record<string, JsonType>,
    options?: { merge?: boolean }
  ): void {
    this.wrap(() => {
      // Merge against the raw stored flags, not the override-applied view.
      const existingDetails = options?.merge ? this.getKnownFeatureFlagDetails()?.flags : undefined
      const existingFlags = existingDetails ? getFlagValuesFromFlags(existingDetails) : {}
      const existingPayloads: Record<string, JsonType> = {}
      for (const key in existingDetails) {
        const storedPayload = existingDetails[key].metadata?.payload
        if (!existingDetails[key].failed && storedPayload !== undefined) {
          existingPayloads[key] = this.decodeFeatureFlagPayload(storedPayload)
        }
      }
      const finalFlags = { ...existingFlags, ...flags }
      const finalPayloads = { ...existingPayloads, ...(payloads ?? {}) }

      const flagDetails: Record<string, FeatureFlagDetail> = {}
      for (const [key, value] of Object.entries(finalFlags)) {
        const payload = finalPayloads[key]
        let serializedPayload: string | undefined
        if (payload !== undefined) {
          try {
            serializedPayload = JSON.stringify(payload)
          } catch (e) {
            this._logger.error(`updateFlags: could not serialize the payload for flag "${key}", dropping it.`, e)
          }
        }
        flagDetails[key] = {
          key,
          enabled: getEnabledFromValue(value),
          variant: getVariantFromValue(value),
          reason: undefined,
          // Locally supplied flags have no server-side id/version
          metadata: {
            id: undefined,
            version: undefined,
            description: undefined,
            payload: serializedPayload,
          },
        }
      }

      this.setKnownFeatureFlagDetails({ flags: flagDetails })
    })
  }

  /**
   * Capture a caught exception manually
   *
   * {@label Error tracking}
   *
   * @public
   *
   * @example
   * ```js
   * // Capture a caught exception
   * try {
   *   // something that might throw
   * } catch (error) {
   *   posthog.captureException(error)
   * }
   * ```
   *
   * @example
   * ```js
   * // With additional properties
   * posthog.captureException(error, {
   *   customProperty: 'value',
   *   anotherProperty: ['I', 'can be a list'],
   *   ...
   * })
   * ```
   *
   * @param {Error} error The error to capture
   * @param {Object} [additionalProperties] Any additional properties to add to the error event
   * @returns {CaptureResult} The result of the capture
   */
  captureException(error: unknown, additionalProperties?: PostHogEventProperties, hint?: EventHint): void {
    try {
      const exceptionProperties = this.getErrorPropertiesBuilder().buildFromUnknown(error, hint)
      this.capture(
        '$exception',
        { ...exceptionProperties, ...additionalProperties } as unknown as PostHogEventProperties,
        { _originatedFromCaptureException: true }
      )
    } catch (e) {
      this._logger.error('Error while capturing $exception:', e)
    }
  }

  /**
   * Capture written user feedback for a LLM trace. Numeric values are converted to strings.
   *
   * {@label LLM analytics}
   *
   * @public
   *
   * @param traceId The trace ID to capture feedback for.
   * @param userFeedback The feedback to capture.
   */
  captureTraceFeedback(traceId: string | number, userFeedback: string): void {
    this.capture('$ai_feedback', {
      $ai_feedback_text: userFeedback,
      $ai_trace_id: String(traceId),
    })
  }

  /**
   * Capture a metric for a LLM trace. Numeric values are converted to strings.
   *
   * {@label LLM analytics}
   *
   * @public
   *
   * @param traceId The trace ID to capture the metric for.
   * @param metricName The name of the metric to capture.
   * @param metricValue The value of the metric to capture.
   */
  captureTraceMetric(traceId: string | number, metricName: string, metricValue: string | number | boolean): void {
    this.capture('$ai_metric', {
      $ai_metric_name: metricName,
      $ai_metric_value: String(metricValue),
      $ai_trace_id: String(traceId),
    })
  }

  /***
   *** PERSON PROFILES
   ***/

  /**
   * Returns whether the current user is identified (has a person profile).
   *
   * This checks:
   * 1. If PersonMode is explicitly set to 'identified'
   * 2. For backwards compatibility: if DistinctId differs from AnonymousId
   *    (meaning the user was identified before the SDK was upgraded)
   *
   * @internal
   */
  protected _isIdentified(): boolean {
    const personMode = this.getPersistedProperty<string>(PostHogPersistedProperty.PersonMode)

    // If PersonMode is explicitly set, use that
    if (personMode === 'identified') {
      return true
    }

    // For backwards compatibility: if PersonMode is not set but DistinctId differs from AnonymousId,
    // the user was identified before this SDK version was installed
    if (personMode === undefined) {
      const distinctId = this.getPersistedProperty<string>(PostHogPersistedProperty.DistinctId)
      const anonymousId = this.getPersistedProperty<string>(PostHogPersistedProperty.AnonymousId)

      // If both exist and are different, the user was previously identified
      if (distinctId && anonymousId && distinctId !== anonymousId) {
        return true
      }
    }

    return false
  }

  /**
   * Returns the current groups object from super properties.
   * @internal
   */
  protected _getGroups(): PostHogGroupProperties {
    return (this.props.$groups || {}) as PostHogGroupProperties
  }

  /**
   * Determines whether the current user should have person processing enabled.
   *
   * Returns true if:
   * - person_profiles is set to 'always', OR
   * - person_profiles is 'identified_only' AND (user is identified OR has groups OR person processing was explicitly enabled)
   *
   * Returns false if:
   * - person_profiles is 'never', OR
   * - person_profiles is 'identified_only' AND user is not identified AND has no groups AND person processing was not enabled
   *
   * @internal
   */
  protected _hasPersonProcessing(): boolean {
    if (this._personProfiles === 'always') {
      return true
    }

    if (this._personProfiles === 'never') {
      return false
    }

    // person_profiles === 'identified_only'
    // Check if user is identified, has groups, or person processing was explicitly enabled
    const isIdentified = this._isIdentified()
    const hasGroups = Object.keys(this._getGroups()).length > 0
    const personProcessingEnabled =
      this.getPersistedProperty<boolean>(PostHogPersistedProperty.EnablePersonProcessing) === true

    return isIdentified || hasGroups || personProcessingEnabled
  }

  /**
   * Enables person processing if the config allows it.
   *
   * If person_profiles is 'never', this logs an error and returns false.
   * Otherwise, it enables person processing and returns true.
   *
   * @param functionName - The name of the function calling this method (for error messages)
   * @returns true if person processing is enabled, false if it's blocked by config
   * @internal
   */
  protected _requirePersonProcessing(functionName: string): boolean {
    if (this._personProfiles === 'never') {
      this._logger.error(`${functionName} was called, but personProfiles is set to "never". This call will be ignored.`)
      return false
    }

    // Mark that person processing has been explicitly enabled
    this.setPersistedProperty(PostHogPersistedProperty.EnablePersonProcessing, true)
    return true
  }

  /**
   * Creates a person profile for the current user, if they don't already have one.
   *
   * If personProfiles is 'identified_only' and no profile exists, this will create one.
   * If personProfiles is 'never', this will log an error and do nothing.
   * If personProfiles is 'always' or a profile already exists, this is a no-op.
   *
   * @public
   */
  createPersonProfile(): void {
    if (this._hasPersonProcessing()) {
      // Person profile already exists, no need to do anything
      return
    }
    if (!this._requirePersonProcessing('posthog.createPersonProfile')) {
      return
    }
    // Capture a $set event to create the person profile
    // We don't set any properties here, but the server will create the profile
    this.capture('$set', { $set: {}, $set_once: {} })
  }

  /**
   * Sets properties on the person profile associated with the current `distinct_id`.
   * Learn more about [identifying users](https://posthog.com/docs/product-analytics/identify)
   *
   * {@label Identification}
   *
   * @remarks
   * Updates user properties that are stored with the person profile in PostHog.
   *
   * If `personProfiles` is `identified_only` (the default) and the user is still anonymous, this creates a
   * person profile and enables person processing for that user. This is stored and stays on until `reset()`,
   * so this call and every later event from that user are processed and billed as identified events, even
   * if they never call `identify`. This is intentional, so the properties are never lost.
   *
   * To keep anonymous users personless, wait until you know who the user is and pass the properties to
   * `identify(distinctId, { $set, $set_once })`, or call this method after `identify`.
   * To target feature flags without creating a profile, use `setPersonPropertiesForFlags`.
   *
   * If `personProfiles` is set to `never`, this call is ignored.
   *
   * @example
   * ```js
   * // set user properties
   * posthog.setPersonProperties({
   *     email: 'user@example.com',
   *     plan: 'premium'
   * })
   * ```
   *
   * @example
   * ```js
   * // set properties with $set_once
   * posthog.setPersonProperties(
   *     { name: 'Max Hedgehog' },  // $set properties
   *     { initial_url: '/blog' }   // $set_once properties
   * )
   * ```
   *
   * @public
   *
   * @param userPropertiesToSet - Optional: An object of properties to store about the user.
   *   These properties will overwrite any existing values for the same keys.
   * @param userPropertiesToSetOnce - Optional: An object of properties to store about the user.
   *   If a property is previously set, this does not override that value.
   * @param reloadFeatureFlags - Whether to reload feature flags after setting the properties. Defaults to true.
   * @param options - Optional capture options for the `$set` event
   */
  setPersonProperties(
    userPropertiesToSet?: { [key: string]: JsonType },
    userPropertiesToSetOnce?: { [key: string]: JsonType },
    reloadFeatureFlags = true,
    options?: PostHogCaptureOptions
  ): void {
    this.wrap(() => {
      const isSetEmpty = isNullish(userPropertiesToSet) || isEmptyObject(userPropertiesToSet)
      const isSetOnceEmpty = isNullish(userPropertiesToSetOnce) || isEmptyObject(userPropertiesToSetOnce)
      if (isSetEmpty && isSetOnceEmpty) {
        return
      }

      if (!this._requirePersonProcessing('posthog.setPersonProperties')) {
        return
      }

      const hash = personPropertiesHashOrNull(this.getDistinctId(), userPropertiesToSet, userPropertiesToSetOnce)
      const tracksHash = this._surelyProcessesPerson(options)

      // If exactly this $set call has been sent before, don't send it again - determine based on hash of properties
      if (tracksHash && hash !== null && this._cachedPersonProperties === hash) {
        this._logger.info(
          'A duplicate setPersonProperties call was made with the same properties. It has been ignored.'
        )
        return
      }

      // Update person properties for feature flags evaluation
      this.setPersonPropertiesForFlags(
        { $set: userPropertiesToSet || {}, $set_once: userPropertiesToSetOnce || {} },
        reloadFeatureFlags
      )

      // An update that may be personless leaves the person unchanged, so it must not suppress the next one.
      this._captureWithPersonPropertiesHash(tracksHash ? hash : null, () =>
        this.capture('$set', { $set: userPropertiesToSet || {}, $set_once: userPropertiesToSetOnce || {} }, options)
      )
    })
  }

  /**
   * Whether an update with these capture options surely processes the person: its
   * `process_person_profile` option is missing, `null` or the Boolean `true`. Other values are not
   * parsed, because PostHog decides how to read them. Used to skip a duplicate before capture; the
   * event as sent decides whether the hash is recorded (see {@link _recordPersonPropertiesHash}).
   */
  private _surelyProcessesPerson(options?: PostHogCaptureOptionsWithEventOptions): boolean {
    const eventOptions: unknown = options?.options
    const setting: unknown = isObject(eventOptions) ? eventOptions.process_person_profile : undefined
    return isNullish(setting) || setting === true
  }

  // Runs `capture`, which captures one person-properties update synchronously, so the update's hash is recorded
  // or cleared once it is queued. An update that `before_send` drops, or that isn't queued, leaves the hash alone.
  private _captureWithPersonPropertiesHash(hash: string | null, capture: () => void): void {
    this._pendingPersonPropertiesHash = hash
    try {
      capture()
    } finally {
      this._pendingPersonPropertiesHash = undefined
    }
  }

  /**
   * Records the pending hash from the update as sent, after `before_send`, or clears the stored one. The update
   * surely processes the person when it keeps its name and its distinct id, `$set` and `$set_once`, and its
   * `process_person_profile` option (or, when that is missing or null, its `$process_person_profile` property)
   * is missing, null or the Boolean `true`.
   */
  private _recordPersonPropertiesHash(
    captured: { hash: string | null; event: unknown; payloadHash: string | null },
    sent: PostHogEventProperties
  ): void {
    const option = isObject(sent.options) ? (sent.options as PostHogEventProperties).process_person_profile : undefined
    const properties = (isObject(sent.properties) ? sent.properties : {}) as PostHogEventProperties
    const setting = isNullish(option) ? properties.$process_person_profile : option
    const surelyProcessesPerson =
      captured.hash !== null &&
      sent.event === captured.event &&
      (isNullish(setting) || setting === true) &&
      captured.payloadHash !== null &&
      sentPersonPropertiesHash(sent) === captured.payloadHash
    this._cachedPersonProperties = surelyProcessesPerson ? captured.hash : null
  }

  /**
   * Removes properties from the person profile associated with the current `distinct_id`.
   * Learn more about [identifying users](https://posthog.com/docs/product-analytics/identify)
   *
   * {@label Identification}
   *
   * @remarks
   * Deletes the given person properties from the person profile in PostHog. This is the
   * counterpart to {@link setPersonProperties} — instead of hand-passing `$unset` inside a
   * `capture()` call, you can remove properties with a dedicated method.
   * Like {@link setPersonProperties}, under `personProfiles: 'identified_only'` this creates a person profile
   * for an anonymous user and keeps person processing on for their later events until `reset()`.
   * If `personProfiles` is set to `never`, this call is ignored.
   *
   * @example
   * ```js
   * // remove a single property
   * posthog.unsetPersonProperties('plan')
   * ```
   *
   * @example
   * ```js
   * // remove multiple properties
   * posthog.unsetPersonProperties(['plan', 'email'])
   * ```
   *
   * @public
   *
   * @param propertyNames - The name (or names) of the person properties to remove.
   * @param reloadFeatureFlags - Whether to reload feature flags after removing the properties. Defaults to true.
   * @param options - Optional capture options for the `$set` event
   */
  unsetPersonProperties(
    propertyNames: string | string[],
    reloadFeatureFlags = true,
    options?: PostHogCaptureOptions
  ): void {
    this.wrap(() => {
      const names = (isArray(propertyNames) ? propertyNames : [propertyNames]).filter(
        (name) => isString(name) && name.length > 0
      )
      if (names.length === 0) {
        return
      }

      if (!this._requirePersonProcessing('posthog.unsetPersonProperties')) {
        return
      }

      // Remove the properties from the locally-stored person properties used for flag evaluation
      // so flags re-evaluate without the unset values, mirroring setPersonPropertiesForFlags.
      const existingProperties =
        this.getPersistedProperty<Record<string, JsonType>>(PostHogPersistedProperty.PersonProperties) || {}
      const nextProperties = { ...existingProperties }
      for (const name of names) {
        delete nextProperties[name]
      }
      this.setPersistedProperty<PostHogEventProperties>(PostHogPersistedProperty.PersonProperties, nextProperties)

      if (reloadFeatureFlags) {
        this.reloadFeatureFlags()
      }

      this.capture('$set', { $unset: names }, options)

      // Invalidate the setPersonProperties dedupe cache so a subsequent set of an unset
      // property is not skipped as a duplicate.
      this._cachedPersonProperties = null
    })
  }

  /**
   * Override processBeforeEnqueue to run before_send hooks.
   * This runs after prepareMessage, giving users full control over the final event.
   *
   * The internal message contains many fields (event, distinct_id, properties, timestamp, uuid).
   * Deprecated top-level type, library, and library_version values may still be present on legacy
   * queued messages; type is a no-op, while library and library_version are only used as fallbacks
   * for the official properties.$lib and properties.$lib_version fields.
   * CaptureEvent exposes a subset matching the web SDK's
   * CaptureResult: uuid, event, properties, $set, $set_once, timestamp, plus options when the event has them.
   * Note: $set/$set_once are extracted from properties.$set and properties.$set_once.
   */
  protected processBeforeEnqueue(message: PostHogEventProperties): PostHogEventProperties | null {
    // Taken first, so a capture nested in `before_send` never records it.
    const hash = this._pendingPersonPropertiesHash
    this._pendingPersonPropertiesHash = undefined
    // Read before `before_send`, which can change the message in place.
    const captured =
      hash === undefined ? undefined : { hash, event: message.event, payloadHash: sentPersonPropertiesHash(message) }
    const result = this._runBeforeSendOnMessage(message)
    if (result && captured) {
      this._recordPersonPropertiesHash(captured, result)
    }
    return result
  }

  private _runBeforeSendOnMessage(message: PostHogEventProperties): PostHogEventProperties | null {
    if (!this._beforeSend) {
      return message
    }

    // Convert internal message format to CaptureEvent (user-facing interface matching web SDK's CaptureResult)
    const timestamp = message.timestamp
    const props = (message.properties || {}) as PostHogEventProperties
    const captureEvent: CaptureEvent = {
      uuid: message.uuid as string,
      event: message.event as string,
      properties: props,
      $set: props.$set as PostHogEventProperties | undefined,
      $set_once: props.$set_once as PostHogEventProperties | undefined,
      // Convert timestamp to Date if it's a string (from currentISOTime())
      timestamp: typeof timestamp === 'string' ? new Date(timestamp) : (timestamp as unknown as Date | undefined),
    }
    if (message.options !== undefined) {
      captureEvent.options = message.options as CaptureEvent['options']
    }

    const result = this._runBeforeSend(captureEvent)

    if (!result) {
      return null
    }

    // Apply modifications from CaptureEvent back to internal message
    // Put $set/$set_once back into properties where they belong
    const resultProps: PostHogEventProperties = { ...(result.properties ?? props) }
    if (result.$set !== undefined) {
      resultProps.$set = result.$set as JsonType
    } else {
      delete resultProps.$set
    }
    if (result.$set_once !== undefined) {
      resultProps.$set_once = result.$set_once as JsonType
    } else {
      delete resultProps.$set_once
    }

    return {
      ...message,
      uuid: getEventUuid(result.uuid ?? message.uuid, uuidv7),
      event: result.event,
      properties: resultProps,
      timestamp: result.timestamp as unknown as JsonType,
      ...(result.options !== undefined ? { options: result.options as JsonType } : {}),
    }
  }

  /**
   * Runs the before_send hook(s) on the given capture event.
   * If any hook returns null, the event is dropped.
   *
   * @param captureEvent The event to process
   * @returns The processed event, or null if the event should be dropped
   */
  private _runBeforeSend(captureEvent: CaptureEvent): CaptureEvent | null {
    const beforeSend = this._beforeSend
    if (!beforeSend) {
      return captureEvent
    }
    const fns = Array.isArray(beforeSend) ? beforeSend : [beforeSend]
    let result: CaptureEvent | null = captureEvent

    for (const fn of fns) {
      try {
        result = fn(result)
        if (!result) {
          this._logger.info(`Event '${captureEvent.event}' was rejected in before_send function`)
          return null
        }
      } catch (e) {
        // The error's message can carry the data the hook was redacting, so only its type is logged.
        const errorType = e instanceof Error ? e.name : typeof e
        this._logger.error(`Error in before_send function for event '${captureEvent.event}' (${errorType})`)
        return null
      }
    }

    return result
  }
}

/** The PostHog client core, including the deprecated feature flag getters. */
export abstract class PostHogCore extends PostHogCoreBase {
  protected usesLegacyEventPersonState(): boolean {
    return true
  }

  protected usesLegacyEventPropertyOrder(): boolean {
    return true
  }

  protected usesLegacyFlagValues(): boolean {
    return true
  }

  async reloadFeatureFlagsAsync(
    sendAnonDistinctId?: boolean
  ): Promise<PostHogFlagsResponse['featureFlags'] | undefined> {
    return this.loadFeatureFlagsAsync(sendAnonDistinctId)
  }

  /**
   * Returns all currently cached feature flags as `FeatureFlagResult`s, with local overrides applied, or an
   * empty list while none are cached. This is a synchronous read of the flags from the last load (no network
   * request) and does not send a `$feature_flag_called` event.
   */
  getAllFeatureFlags(): FeatureFlagResult[] {
    return flagDetailsToResults(this.getFeatureFlagDetails()?.flags ?? {})
  }

  onFeatureFlags(cb: (flags: PostHogFlagsResponse['featureFlags']) => void): () => void {
    return this.on('featureflags', async () => {
      const flags = this.getFeatureFlagValues()
      if (flags) {
        cb(flags)
      }
    })
  }

  /**
   * Returns the current feature flag value. For backwards compatibility, a missing key can resolve
   * to `false` once a non-empty flag response has been stored. Use `getFeatureFlagResult()` when
   * code must distinguish a conclusive off result from an unavailable key.
   */
  getFeatureFlag(key: string, options?: FeatureFlagResultOptions): FeatureFlagValue | undefined {
    const result = this._getFeatureFlagResult(key, {
      missingFlagBehavior: 'getFeatureFlag',
      sendEvent: resolveSendFeatureFlagEvent(options),
    })
    return result?.variant ?? result?.enabled
  }

  /**
   * @deprecated Use `getFeatureFlagResult()` instead, which returns the flag value and payload from a single evaluation.
   */
  getFeatureFlagPayload(key: string): JsonType | undefined {
    const result = this._getFeatureFlagResult(key, { missingFlagBehavior: 'getFeatureFlagPayload', sendEvent: false })
    return result?.payload
  }

  /**
   * Returns the payload of every loaded flag, keyed by flag key.
   *
   * @deprecated Use `getAllFeatureFlags()` instead, which returns each flag's value and payload together.
   */
  getFeatureFlagPayloads(): PostHogFlagsResponse['featureFlagPayloads'] | undefined {
    return this.getFeatureFlagDetails()?.featureFlagPayloads
  }

  /**
   * Returns the value of every loaded flag, keyed by flag key.
   *
   * @deprecated Use `getAllFeatureFlags()` instead, which returns each flag's value and payload together.
   */
  getFeatureFlags(): PostHogFlagsResponse['featureFlags'] | undefined {
    // NOTE: We don't check for _initPromise here as the function is designed to be
    // callable before the state being loaded anyways
    return this.getFeatureFlagDetails()?.featureFlags
  }

  /**
   * Returns the values and payloads of every loaded flag, as two maps keyed by flag key.
   *
   * @deprecated Use `getAllFeatureFlags()` instead, which returns each flag's value and payload together.
   */
  getFeatureFlagsAndPayloads(): {
    flags: PostHogFlagsResponse['featureFlags'] | undefined
    payloads: PostHogFlagsResponse['featureFlagPayloads'] | undefined
  } {
    const flags = this.getFeatureFlags()
    const payloads = this.getFeatureFlagPayloads()

    return {
      flags,
      payloads,
    }
  }

  /**
   * Calls `cb` with the flag's value whenever flags load.
   *
   * @deprecated Use `onFeatureFlags()` and read the flag with `getFeatureFlagResult()` in the callback.
   */
  onFeatureFlag(key: string, cb: (value: FeatureFlagValue) => void): () => void {
    return this.on('featureflags', async () => {
      const flagResponse = this.getFeatureFlag(key)
      if (flagResponse !== undefined) {
        cb(flagResponse)
      }
    })
  }

  /**
   * Overrides the values of the given flags locally until cleared with `null`.
   *
   * @deprecated Use `updateFlags()` instead. To keep the values from being replaced by the next flags load, also set `disableRemoteFeatureFlags`.
   */
  async overrideFeatureFlag(flags: PostHogFlagsResponse['featureFlags'] | null): Promise<void> {
    this.wrap(() => {
      if (flags === null) {
        return this.setPersistedProperty(PostHogPersistedProperty.OverrideFeatureFlags, null)
      }
      return this.setPersistedProperty(PostHogPersistedProperty.OverrideFeatureFlags, flags)
    })
  }
}
