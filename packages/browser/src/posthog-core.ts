import Config from './config'
import { getBundledExtensionLoader, LoadExternalDependency } from './utils/extension-loader'
import { ConsentManager, ConsentStatus, isCookielessMode } from './consent'
import {
    ALIAS_ID_KEY,
    COOKIELESS_MODE_FLAG_PROPERTY,
    COOKIELESS_SENTINEL_VALUE,
    COOKIELESS_ON_REJECT,
    DEVICE_ID,
    DISTINCT_ID,
    DEVICE_MODEL,
    PERSON_PROFILES_IDENTIFIED_ONLY,
    USER_STATE_ANONYMOUS,
    USER_STATE_IDENTIFIED,
    DOM_EVENT_VISIBILITYCHANGE,
    ENABLE_PERSON_PROCESSING,
    EVENT_GROUPIDENTIFY,
    EVENT_IDENTIFY,
    EVENT_PAGELEAVE,
    EVENT_PAGEVIEW,
    FACEBOOK_BROWSER_ID,
    FACEBOOK_CLICK_ID,
    FLAG_CALL_REPORTED,
    GROUPS,
    PEOPLE_DISTINCT_ID_KEY,
    PERSISTENCE_FACEBOOK_BROWSER_ID,
    PERSISTENCE_FACEBOOK_CLICK_ID,
    PERSISTENCE_MINIMAL_FLAG_CALLED_EVENTS,
    SDK_DEBUG_EXTENSIONS_INIT_METHOD,
    SDK_DEBUG_EXTENSIONS_INIT_TIME_MS,
    SESSION_RECORDING_REMOTE_CONFIG,
    STORED_GROUP_PROPERTIES_KEY,
    STORED_PERSON_PROPERTIES_KEY,
    SURVEYS_REQUEST_TIMEOUT_MS,
    USER_ID,
    USER_STATE,
    COOKIELESS_ALWAYS,
    USER_ACTIVITY_EVENT_TAG,
} from './constants'
import { DEFAULT_CONTENT_IGNORELIST_WITH_STEPPERS } from '@posthog/browser-common/utils/autocapture-utils'
import { isDeadClicksEnabledForAutocapture } from './extensions/dead-clicks-autocapture'
import { setupSegmentIntegration } from './extensions/segment-integration'
import { WebMCP } from './extensions/webmcp'
import { SentryIntegration, sentryIntegration, SentryIntegrationOptions } from './extensions/sentry-integration'
import { PageViewManager } from './page-view'
import { PostHogPersistence } from './posthog-persistence'
import {
    type DisplaySurveyOptions,
    type SurveyCallback,
    SurveyEventName,
    SurveyEventProperties,
    type SurveyRenderReason,
} from '@posthog/browser-common'
import { RateLimiter } from './rate-limiter'
import { RemoteConfigLoader } from './remote-config'
import { sendRequest, enableRequestSending } from './request-dispatch'
import { DEFAULT_FLUSH_INTERVAL_MS, RequestQueue } from './request-queue'
import { RetryQueue } from './retry-queue'
import { ScrollManager } from './scroll-manager'
import { SessionPropsManager } from './session-props'
import { SessionIdManager } from './sessionid'
import {
    COOKIE_IDENTITY_BOUND_LOCAL_PROPERTIES,
    localStore,
    parseCookieValue,
    readRawDocumentCookie,
    sessionStore,
    withoutRawCookieCache,
    withRawCookieCache,
} from './storage'
import {
    CaptureLogOptions,
    CaptureOptions,
    CaptureResult,
    type Compression,
    ConfigDefaults,
    EarlyAccessFeatureCallback,
    EarlyAccessFeatureStage,
    EventName,
    ExceptionAutoCaptureConfig,
    FeatureFlagsCallback,
    FeatureFlagOptions,
    FeatureFlagResult,
    IsFeatureEnabledOptions,
    JsonType,
    OverrideConfig,
    PostHogConfig,
    Properties,
    Property,
    QueuedRequestWithOptions,
    RemoteConfigResult,
    RequestCallback,
    ResetOptions,
    SessionIdChangedCallback,
    SnippetArrayItem,
    ToolbarParams,
    PostHogInterface,
} from './types'
import { CONFIG_DEFAULTS_DATES, type RequestResponse, type TreeShakeable } from '@posthog/types'
import {
    _copyAndTruncateStrings,
    addEventListener,
    each,
    eachArray,
    extend,
    isCrossDomainCookie,
    migrateConfigField,
    safewrapClass,
} from '@posthog/browser-common/utils/general-utils'
import { isLikelyBot } from '@posthog/browser-common/utils/blocked-uas'
import { getDeviceModel } from '@posthog/browser-common/utils/device-model-utils'
import { getEventProperties } from '@posthog/browser-common/utils/event-utils'
import { document, location, navigator, userAgent, window } from '@posthog/browser-common/utils/globals'
import { assignableWindow } from './utils/globals'
import { logger } from '@posthog/browser-common/utils/logger'
import { getPersonPropertiesHash } from '@posthog/browser-common/utils/property-utils'
import { RequestRouter, RequestRouterRegion } from './utils/request-router'
import { SimpleEventEmitter } from '@posthog/browser-common/utils/simple-event-emitter'
import {
    DEFAULT_DISPLAY_SURVEY_OPTIONS,
    getSurveyInteractionProperty,
    setSurveySeenOnLocalStorage,
} from '@posthog/browser-common/utils/survey-utils'
import {
    Compression as CoreCompression,
    isEmptyString,
    isFunction,
    isKnownUnsafeEditableEvent,
    isKnownUnsafeEditableEventProperty,
    isNullish,
    isNumber,
    isString,
    isUndefined,
    includes,
    isDistinctIdStringLike,
    isArray,
    isEmptyObject,
    isObject,
    isBoolean,
    getEventUuid,
    minimizeFlagCalledEventProperties,
    minimalFlagCalledEventsKeepOf,
    isMinimalFlagCalledEventsOn,
} from '@posthog/core'
import { uuidv7 } from '@posthog/browser-common/utils/uuidv7'
import { ExternalIntegrations } from './extensions/external-integration'
import { BrowserClientAdapter } from './extensions/browser-client'
import type { Extension as BrowserCommonExtension, ExtensionToken } from '@posthog/browser-common'
import type { BrowserSurveys } from './browser-surveys'
import type { BrowserAutocapture } from './browser-autocapture'
import type { DeadClicksAutocapture } from './extensions/dead-clicks-autocapture'
import type { ExceptionObserver } from './extensions/exception-autocapture'
import type { HistoryAutocapture } from './extensions/history-autocapture'
import type { TracingHeaders } from './extensions/tracing-headers'
import type { WebVitalsAutocapture } from '@posthog/browser-common/web-vitals'
import type { Heatmaps } from './heatmaps'
import type { PostHogConversations } from './extensions/conversations/posthog-conversations'
import type { PostHogExceptions } from './posthog-exceptions'
import type { PostHogLogs } from './posthog-logs'
import type { PostHogMetrics } from './posthog-metrics'
import type { PostHogProductTours } from './posthog-product-tours'
import type { SiteApps } from './site-apps'
import type { SessionRecording } from './extensions/replay/session-recording'
import type { Extension } from './extensions/types'
import type { Toolbar } from './extensions/toolbar'
import type { PostHogFeatureFlags } from './posthog-featureflags'
import type { WebExperiments } from './web-experiments'

/*
SIMPLE STYLE GUIDE:

Use TypeScript accessibility modifiers, e.g. private/protected

If something is not part of the public interface:
* prefix it with _ to allow mangling
* prefix it with __ to disable mangling, but signal that it is internal

Globals should be all caps
*/

/* posthog.init is called with `Partial<PostHogConfig>`
 * and we want to ensure that only valid keys are passed to the config object.
 * TypeScript does not enforce that the object passed does not have extra keys.
 * So someone can call with { bootstrap: { distinctId: '123'} }
 * which is not a valid key. They should have passed distinctID (upper case D).
 * That's a really tricky mistake to spot.
 * The OnlyValidKeys type ensures that only keys that are valid in the PostHogConfig type are allowed.
 */
type OnlyValidKeys<T, Shape> = T extends Shape ? (Exclude<keyof T, keyof Shape> extends never ? T : never) : never

const instances: Record<string, PostHog> = {}

// Tracks re-entrant calls to _execute_array. Used to detect when a third-party
// Proxy (e.g., TikTok's in-app browser) wraps window.posthog and converts method
// calls into push() calls, which would otherwise cause infinite recursion.
let _executeArrayDepth = 0

const __NOOP = () => {}

// Strings identify() rejects as distinct IDs because they come from a caller bug, not a real user.
const isPlaceholderDistinctId = (id: string): boolean =>
    isDistinctIdStringLike(id) || includes(['undefined', 'null'], id.toLowerCase())

const CONSENT_COOKIELESS_WARN = 'Consent opt in/out is not valid with cookieless_mode="always" and will be ignored'
const RESET_CONSENT_WARN =
    'reset() cleared the stored consent, and capturing is now off because of `opt_out_capturing_by_default`. ' +
    'Call opt_in_capturing() again, and prefer calling reset() before opting in rather than after.'
const SURVEYS_NOT_AVAILABLE = 'Surveys module not available'
// Persisted state, besides COOKIE_IDENTITY_BOUND_LOCAL_PROPERTIES, that belongs to the owner of an invalid
// stored distinct_id and must not follow the replacement ID.
const INVALID_DISTINCT_ID_IDENTITY_BOUND_PROPERTIES = [
    USER_ID,
    GROUPS,
    STORED_GROUP_PROPERTIES_KEY,
    ENABLE_PERSON_PROCESSING,
    ALIAS_ID_KEY,
]
const SANITIZE_DEPRECATED = 'sanitize_properties is deprecated. Use before_send instead'
const DENYLIST_INVALID = 'Invalid value for property_denylist config: '

// Recording buttons and capture diagnostics read these from individual events.
const REQUIRED_REPLAY_PROPERTIES = [
    '$recording_status',
    '$sdk_debug_recording_script_not_loaded',
    '$sdk_debug_replay_url_trigger_status',
    '$sdk_debug_replay_event_trigger_status',
    '$sdk_debug_replay_linked_flag_trigger_status',
    '$sdk_debug_replay_rrweb_error',
    '$sdk_debug_replay_internal_buffer_length',
    '$sdk_debug_replay_flushed_size',
]
const EVENTS_WITHOUT_REPLAY_DEBUG_PROPERTIES = ['$feature_flag_called', '$$heatmap', '$snapshot']
const REPLAY_DEBUG_PROPERTIES_INTERVAL_MS = 30_000
const USER_ACTIVITY_THROTTLE_MS = 1000
// a label such as voice_turn. A sentence fails it and stays off the unmasked marker, but one word, a name
// or a number passes, so the docs still tell callers to pass a fixed label
const USER_ACTIVITY_REASON_PATTERN = /^[\w.-]{1,64}$/
const isReplayDebugEvent = (eventName: string): boolean =>
    eventName.charAt(0) === '$' && !includes(EVENTS_WITHOUT_REPLAY_DEBUG_PROPERTIES, eventName)

const FBCLID_PATTERN = /^[A-Za-z0-9_-]{1,400}$/
const FBC_PATTERN = /^fb\.[0-9]+\.[0-9]+\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)?$/
// `fb.<subdomainIndex>.<creationTimeMs>.<randomNumber>`, the shape of Meta's _fbp cookie.
const FBP_PATTERN = /^fb\.[0-9]+\.[0-9]+\.[0-9]+$/

type MetaIdentifierUpdate = {
    value: string
    pending: boolean
}

type PersistedMetaIdentifier = {
    value: string
    delivered: boolean
}

// One Meta identifier PostHog keeps for the Conversions API, and how it is stored.
type MetaIdentifierChannel = {
    property: string
    cookieName: string
    pattern: RegExp
    isClick: boolean
}

type SentMetaIdentifier = { channel: MetaIdentifierChannel; value: string }

const META_IDENTIFIER_CHANNELS: readonly MetaIdentifierChannel[] = [
    { property: FACEBOOK_CLICK_ID, cookieName: '_fbc', pattern: FBC_PATTERN, isClick: true },
    { property: FACEBOOK_BROWSER_ID, cookieName: '_fbp', pattern: FBP_PATTERN, isClick: false },
]

// The pixel's _fbc carries the true click time: it wins for a click the URL or the store holds, or for a newer one.
const fbcCookieWins = (
    cookieFbc: string,
    urlClick: string | undefined,
    stored: PersistedMetaIdentifier | undefined
): boolean => {
    const cookie = cookieFbc.split('.')
    if (urlClick) {
        return cookie[3] === urlClick
    }
    if (!stored) {
        return true
    }
    const known = stored.value.split('.')
    return cookie[3] === known[3] || Number(cookie[2]) > Number(known[2])
}

const getPersistedMetaIdentifier = (
    persistence: PostHogPersistence,
    channel: MetaIdentifierChannel
): PersistedMetaIdentifier | undefined => {
    const stored = persistence.get_property(
        channel.isClick ? PERSISTENCE_FACEBOOK_CLICK_ID : PERSISTENCE_FACEBOOK_BROWSER_ID
    )
    if (isString(stored) && channel.pattern.test(stored)) {
        return { value: stored, delivered: false }
    }
    if (isObject(stored) && isString(stored.value) && channel.pattern.test(stored.value)) {
        return { value: stored.value, delivered: stored.delivered === true }
    }
    return undefined
}

// Keep writes behind the persistence key constants so policy analysis verifies every branch.
const registerMetaIdentifier = (
    persistence: PostHogPersistence,
    channel: MetaIdentifierChannel,
    value: string,
    delivered: boolean
): void => {
    persistence.register({
        [channel.isClick ? PERSISTENCE_FACEBOOK_CLICK_ID : PERSISTENCE_FACEBOOK_BROWSER_ID]: { value, delivered },
    })
}

// A value equal to the stored one keeps its delivery state, so a person property the server
// already accepted does not ride along on every later event.
const storeMetaIdentifier = (
    persistence: PostHogPersistence,
    channel: MetaIdentifierChannel,
    value: string,
    stored: PersistedMetaIdentifier | undefined
): MetaIdentifierUpdate => {
    if (value === stored?.value) {
        return { value, pending: !stored.delivered }
    }
    registerMetaIdentifier(persistence, channel, value, false)
    return { value, pending: true }
}

const updateMetaIdentifier = (
    persistence: PostHogPersistence,
    channel: MetaIdentifierChannel,
    provided: unknown,
    hasProvided: boolean,
    unset: boolean,
    canReadCookie: boolean,
    fbclid?: unknown
): MetaIdentifierUpdate | undefined => {
    const stored = getPersistedMetaIdentifier(persistence, channel)

    // An unset clears the store for this event only: the cookie stays, so a later event reads it again.
    // An invalid explicitly supplied value also clears the store.
    if (unset || (hasProvided && (!isString(provided) || !channel.pattern.test(provided)))) {
        persistence.unregister(channel.isClick ? PERSISTENCE_FACEBOOK_CLICK_ID : PERSISTENCE_FACEBOOK_BROWSER_ID)
        return undefined
    }

    // Keep an explicitly supplied value as the local source of truth too, so a later event with
    // the same fbclid cannot replace its original timestamp.
    if (hasProvided) {
        return storeMetaIdentifier(persistence, channel, provided as string, stored)
    }

    const urlClick = channel.isClick && isString(fbclid) && FBCLID_PATTERN.test(fbclid) ? fbclid : undefined
    const cookieValue = canReadCookie ? parseCookieValue(readRawDocumentCookie(), channel.cookieName) : undefined
    const validCookie = isString(cookieValue) && channel.pattern.test(cookieValue) ? cookieValue : undefined
    if (validCookie && (!channel.isClick || fbcCookieWins(validCookie, urlClick, stored))) {
        return storeMetaIdentifier(persistence, channel, validCookie, stored)
    }

    if (urlClick) {
        if (stored?.value.split('.')[3] === urlClick) {
            return { value: stored.value, pending: !stored.delivered }
        }
        return storeMetaIdentifier(persistence, channel, `fb.1.${Date.now()}.${urlClick}`, stored)
    }

    return stored ? { value: stored.value, pending: !stored.delivered } : undefined
}

const markMetaIdentifiersDelivered = (
    persistence: PostHogPersistence | undefined,
    sent: SentMetaIdentifier[]
): void => {
    if (!persistence) {
        return
    }
    const awaitingDelivery = ({ channel, value }: SentMetaIdentifier) => {
        const stored = getPersistedMetaIdentifier(persistence, channel)
        return stored?.value === value && !stored.delivered
    }
    // Later callbacks in a batch find the value already delivered and skip the refresh.
    const toConfirm = sent.filter(awaitingDelivery)
    if (!toConfirm.length) {
        return
    }
    // A sibling may have stored a newer value since this request was sent.
    persistence.refreshMetaIdentifiers()
    toConfirm
        .filter(awaitingDelivery)
        .forEach(({ channel, value }) => registerMetaIdentifier(persistence, channel, value, true))
}

// Transport-level keys the browser SDK carries inside event properties (unlike other SDKs,
// where they live outside `properties`). They are out of scope of the minimal
// $feature_flag_called allowlist and must survive minimization for ingestion to work.
const FLAG_CALLED_TRANSPORT_PROPERTY_KEYS = ['token', 'distinct_id', COOKIELESS_MODE_FLAG_PROPERTY]

const PRIMARY_INSTANCE_NAME = 'posthog'

const LATEST_DEFAULTS_DATE = [...CONFIG_DEFAULTS_DATES].sort()[CONFIG_DEFAULTS_DATES.length - 1]

// 'latest' sorts after ISO dates, so the comparisons below include all current and future default changes.
const getSessionRecordingDefaults = (defaults?: ConfigDefaults): PostHogConfig['session_recording'] => {
    const sessionRecording: PostHogConfig['session_recording'] = {}
    if (!defaults || defaults === 'unset') {
        return sessionRecording
    }
    if (defaults >= '2025-11-30') {
        sessionRecording.strictMinimumDuration = true
    }
    if (defaults >= '2026-05-30') {
        sessionRecording.canvasCapture = { resolutionScale: 0.6 }
    }
    if (defaults >= '2026-06-25') {
        sessionRecording.streamNetworkBody = true
    }
    if (defaults >= '2026-08-30') {
        sessionRecording.captureJsonLd = true
    }
    return sessionRecording
}

const defaultsThatVaryByConfig = (
    defaults?: ConfigDefaults
): Pick<
    PostHogConfig,
    | 'rageclick'
    | 'capture_pageview'
    | 'session_recording'
    | 'external_scripts_inject_target'
    | 'internal_or_test_user_hostname'
    | 'persistence_save_debounce_ms'
    | 'split_storage'
    | 'detect_google_search_app'
    | 'disable_capture_url_hashes'
    | 'cookieWinsOnConflict'
> => ({
    rageclick:
        defaults && defaults >= '2026-05-30'
            ? { content_ignorelist: DEFAULT_CONTENT_IGNORELIST_WITH_STEPPERS, ignore_text_selection: true }
            : defaults && defaults >= '2025-11-30'
              ? { content_ignorelist: true }
              : true,
    capture_pageview: defaults && defaults >= '2025-05-24' ? 'history_change' : true,
    session_recording: getSessionRecordingDefaults(defaults),
    external_scripts_inject_target: defaults && defaults >= '2026-01-30' ? 'head' : 'body',
    internal_or_test_user_hostname: defaults && defaults >= '2026-01-30' ? /^(localhost|127\.0\.0\.1)$/ : undefined,
    persistence_save_debounce_ms: defaults && defaults >= '2026-05-30' ? 250 : 0,
    split_storage: !!(defaults && defaults >= '2026-05-30'),
    detect_google_search_app: !!(defaults && defaults >= '2026-05-30'),
    disable_capture_url_hashes: !!(defaults && defaults >= '2026-06-25'),
    cookieWinsOnConflict: !!(defaults && defaults !== 'unset' && defaults >= '2026-08-29'),
})

// NOTE: Remember to update `types.ts` when changing a default value
// to guarantee documentation is up to date, make sure to also update our website docs
// NOTE²: This shouldn't ever change because we try very hard to be backwards-compatible
export const defaultConfig = (defaults?: ConfigDefaults): PostHogConfig => ({
    api_host: 'https://us.i.posthog.com',
    flags_api_host: null,
    ui_host: null,
    asset_host: null,
    token: '',
    autocapture: true,
    cross_subdomain_cookie: isCrossDomainCookie(document?.location),
    persistence: 'localStorage+cookie', // up to 1.92.0 this was 'cookie'. It's easy to migrate as 'localStorage+cookie' will migrate data from cookie storage
    persistence_name: '',
    cookie_persisted_properties: [],
    loaded: __NOOP,
    save_campaign_params: true,
    custom_campaign_params: [],
    custom_blocked_useragents: [],
    save_referrer: true,
    capture_pageleave: 'if_capture_pageview', // We'll only capture pageleave events if capture_pageview is also true
    defaults: defaults ?? 'unset',
    __preview_deferred_init_extensions: false, // Opt-in only for now
    __preview_replay_sync_fetch: true, // Preserve application stacks for recorded fetches; old cores without this option retain legacy delegation
    __preview_external_dependency_versioned_paths: false,
    __preview_cookie_wins_on_conflict: false, // Opt-in: fixes cross-subdomain stale-localStorage bug
    debug: (location && isString(location?.search) && location.search.indexOf('__posthog_debug=true') !== -1) || false,
    cookie_expiration: 365,
    upgrade: false,
    disable_session_recording: false,
    disable_persistence: false,
    disable_web_experiments: true, // disabled in beta.
    disable_surveys: false,
    disable_surveys_automatic_display: false,
    disable_conversations: false,
    disable_product_tours: false,
    disableDeviceModel: false,
    reuseAnonymousId: false,
    disable_external_dependency_loading: false,
    strict_script_versioning: 'fallback',
    enable_recording_console_log: undefined, // When undefined, it falls back to the server-side setting
    secure_cookie: window?.location?.protocol === 'https:',
    ip: false,
    opt_out_capturing_by_default: false,
    opt_out_persistence_by_default: false,
    opt_out_useragent_filter: false,
    opt_out_capturing_persistence_type: 'localStorage',
    consent_persistence_name: null,
    opt_out_capturing_cookie_prefix: null,
    opt_in_site_apps: false,
    property_denylist: [],
    respect_dnt: false,
    sanitize_properties: null,
    request_headers: {}, // { header: value, header2: value }
    request_batching: true,
    properties_string_max_length: 65535,
    mask_all_element_attributes: false,
    mask_all_text: false,
    mask_personal_data_properties: false,
    custom_personal_data_properties: [],
    advanced_disable_flags: false,
    advanced_disable_decide: false,
    advanced_disable_feature_flags: false,
    advanced_disable_feature_flags_on_first_load: false,
    advanced_only_evaluate_survey_feature_flags: false,
    advanced_feature_flags_dedup_per_session: false,
    advanced_enable_surveys: false,
    advanced_disable_toolbar_metrics: false,
    feature_flag_request_timeout_ms: 3000,
    feature_flag_request_max_retries: 1,
    surveys_request_timeout_ms: SURVEYS_REQUEST_TIMEOUT_MS,
    on_request_error: (res) => {
        if (res.statusCode === 0) {
            // No HTTP response. The transport and the retry queue already log these (as warnings,
            // since they are expected and retried), so there is nothing to add here.
            return
        }
        const error = 'Bad HTTP status: ' + res.statusCode + ' ' + res.text
        logger.error(error)
    },
    get_device_id: (uuid) => uuid,
    capture_performance: undefined,
    name: 'posthog',
    bootstrap: {},
    disable_compression: false,
    session_idle_timeout_seconds: 30 * 60, // 30 minutes
    person_profiles: PERSON_PROFILES_IDENTIFIED_ONLY,
    before_send: undefined,
    get_current_url: undefined,
    request_queue_config: { flush_interval_ms: DEFAULT_FLUSH_INTERVAL_MS },
    error_tracking: {},

    // Used for internal testing
    _onCapture: __NOOP,

    ...defaultsThatVaryByConfig(defaults),
})

const CONFIG_RENAMES: [keyof PostHogConfig, keyof PostHogConfig][] = [
    ['process_person', 'person_profiles'],
    ['xhr_headers', 'request_headers'],
    ['cookie_name', 'persistence_name'],
    ['disable_cookie', 'disable_persistence'],
    ['__preview_disable_beacon', 'disable_beacon'],
    ['store_google', 'save_campaign_params'],
    ['verbose', 'debug'],
    ['__preview_cookie_wins_on_conflict', 'cookieWinsOnConflict'],
    ['__extensionClasses', 'extensionClasses'],
]

const getConfiguredExtensionClasses = (config: PostHogConfig): PostHogConfig['extensionClasses'] =>
    config.extensionClasses ?? config.__extensionClasses

const getExtensionClasses = (config: PostHogConfig): NonNullable<PostHogConfig['extensionClasses']> => ({
    ...PostHog.__defaultExtensionClasses,
    ...getConfiguredExtensionClasses(config),
})

export const configRenames = (origConfig: Partial<PostHogConfig>): Partial<PostHogConfig> => {
    const renames: Partial<PostHogConfig> = {}
    for (const [oldKey, newKey] of CONFIG_RENAMES) {
        if (!isUndefined((origConfig as any)[oldKey])) {
            ;(renames as any)[newKey] = (origConfig as any)[oldKey]
        }
    }
    // on_xhr_error is not present, as the type is different to on_request_error

    // the original config takes priority over the renames
    const newConfig = extend({}, renames, origConfig)

    // Maintain backwards compatibility for the deprecated preview option while
    // letting the supported options take precedence when they are provided.
    const previewExternalDependencyVersionedPaths = origConfig.__preview_external_dependency_versioned_paths
    if (!isUndefined(previewExternalDependencyVersionedPaths)) {
        if (isUndefined(origConfig.strict_script_versioning)) {
            newConfig.strict_script_versioning = !!previewExternalDependencyVersionedPaths
        }
        if (isString(previewExternalDependencyVersionedPaths) && isUndefined(origConfig.asset_host)) {
            newConfig.asset_host = previewExternalDependencyVersionedPaths
        }
    }

    // merge property_blacklist into property_denylist
    if (isArray(origConfig.property_blacklist)) {
        if (isUndefined(origConfig.property_denylist)) {
            newConfig.property_denylist = origConfig.property_blacklist
        } else if (isArray(origConfig.property_denylist)) {
            newConfig.property_denylist = [...origConfig.property_blacklist, ...origConfig.property_denylist]
        } else {
            logger.error(DENYLIST_INVALID + origConfig.property_denylist)
        }
    }

    return newConfig
}

class DeprecatedWebPerformanceObserver {
    get _forceAllowLocalhost(): boolean {
        return this.__forceAllowLocalhost
    }

    set _forceAllowLocalhost(value: boolean) {
        logger.error(
            'WebPerformanceObserver is deprecated and has no impact on network capture. Use `_forceAllowLocalhostNetworkCapture` on `posthog.sessionRecording`'
        )
        this.__forceAllowLocalhost = value
    }

    private __forceAllowLocalhost: boolean = false
}

/**
 *
 * This is the SDK reference for the PostHog JavaScript Web SDK.
 * You can learn more about example usage in the
 * [JavaScript Web SDK documentation](/docs/libraries/js).
 * You can also follow [framework specific guides](/docs/frameworks)
 * to integrate PostHog into your project.
 *
 * This SDK is designed for browser environments.
 * Use the PostHog [Node.js SDK](/docs/libraries/node) for server-side usage.
 *
 * @constructor
 */
export class PostHog implements PostHogInterface {
    static __defaultExtensionClasses: PostHogConfig['extensionClasses'] = {}
    // Set by the slim entrypoint only, so bundles with default extensions leave the warning table out.
    static __warnIfExtensionsMissing?: (
        userConfig: Partial<PostHogConfig>,
        ext: NonNullable<PostHogConfig['extensionClasses']>
    ) => void

    __loaded: boolean
    config: PostHogConfig
    _originalUserConfig?: Partial<PostHogConfig>
    private _botFilterWarned: boolean = false

    rateLimiter: RateLimiter
    scrollManager: ScrollManager
    pageViewManager: PageViewManager
    featureFlags: TreeShakeable<PostHogFeatureFlags>
    surveys: TreeShakeable<BrowserSurveys>
    conversations: TreeShakeable<PostHogConversations>
    logs: TreeShakeable<PostHogLogs>
    metrics: TreeShakeable<PostHogMetrics>
    experiments: TreeShakeable<WebExperiments>
    toolbar: TreeShakeable<Toolbar>
    exceptions: TreeShakeable<PostHogExceptions>
    consent: ConsentManager

    // These are instance-specific state created after initialisation
    persistence?: PostHogPersistence
    sessionPersistence?: PostHogPersistence
    sessionManager?: SessionIdManager
    sessionPropsManager?: SessionPropsManager
    requestRouter: RequestRouter
    siteApps?: SiteApps
    autocapture?: BrowserAutocapture
    heatmaps?: Heatmaps
    tracingHeaders?: TracingHeaders
    webVitalsAutocapture?: WebVitalsAutocapture
    exceptionObserver?: ExceptionObserver
    deadClicksAutocapture?: DeadClicksAutocapture
    historyAutocapture?: HistoryAutocapture
    /** @deprecated Product tours has been removed. Every method is a no-op. */
    productTours?: PostHogProductTours
    webMCP?: WebMCP

    _requestQueue?: RequestQueue
    _retryQueue?: RetryQueue
    _isPageUnloading = false
    private _isShutdown = false
    sessionRecording?: SessionRecording
    externalIntegrations?: ExternalIntegrations
    webPerformance = new DeprecatedWebPerformanceObserver()

    _initialPageviewCaptured: boolean
    _visibilityStateListener: (() => void) | null
    _personProcessingSetOncePropertiesSent: boolean = false
    _triggered_notifs: any
    compression?: Compression
    __request_queue: QueuedRequestWithOptions[]
    __pending_remote_config_callbacks?: ((response: RequestResponse) => void)[]
    _pendingRemoteConfig?: RemoteConfigResult
    _lastRemoteConfig?: RemoteConfigResult
    _remoteConfigLoader?: RemoteConfigLoader
    analyticsDefaultEndpoint: string
    version: string = Config.LIB_VERSION
    __loadExternalDependency?: LoadExternalDependency = getBundledExtensionLoader()
    _initialPersonProfilesConfig: 'always' | 'never' | 'identified_only' | null
    // Keys registered via register_for_session — cleared when the PostHog session rotates
    _sessionRegisteredPropKeys: Set<string> = new Set()
    _sessionRegisteredPropKeysUnsaved: boolean = false
    _sessionRegisteredPropertiesStorageKey: string = ''
    _cachedPersonProperties: string | null

    SentryIntegration: typeof SentryIntegration
    sentryIntegration: (options?: SentryIntegrationOptions) => ReturnType<typeof sentryIntegration>

    _internalEventEmitter = new SimpleEventEmitter()

    private readonly _extensions: Extension[] = []
    private readonly _extensionEventPropertyProducers: Array<() => Record<string, unknown>> = []
    private _browserClientAdapter: BrowserClientAdapter | undefined
    private _extensionInitTimeout: ReturnType<typeof setTimeout> | undefined
    private _featureFlagsReloadingUnsubscribe: (() => void) | undefined
    private _replayDebugPropertiesPaused = false
    private _lastMarkedUserActivity = 0
    private _hasStableInitialDistinctId = false
    private _hasWarnedAboutVolatileIdentity = false
    private _lastObservedOptedOutAt: number | undefined
    private _reconciledExplicitOptOut = false
    private _hasWarnedAboutMissingHistoryAutocapture = false
    private _hasWarnedAboutMissingExtensions = false
    private _isConsentTransition = false

    private _removeExtension<T extends Extension>(extension: T | undefined): void {
        if (!extension) {
            return
        }
        const idx = this._extensions.indexOf(extension)
        if (idx !== -1) {
            this._extensions.splice(idx, 1)
        }
    }

    private _replaceExtension<T extends Extension>(oldExt: T | undefined, newExt: T): T {
        this._removeExtension(oldExt)
        this._extensions.push(newExt)
        newExt.initialize?.()
        return newExt
    }

    private _inCookielessMode(): boolean {
        return isCookielessMode(this.config, this.consent)
    }

    // memory, sessionStorage, and disable_persistence all drop durable identity: the distinct ID lives in
    // memory for a single page, so each load mints a fresh one that identify() then merges onto the person
    // unless anonymous IDs are reused, eventually pushing it past the distinct-ID display limit and hiding
    // its events from person pages and the session tab. Warn once, when person processing is first requested,
    // unless a stable ID is supplied.
    // Cookieless mode registers a stable sentinel instead of a new uuid, so it is excluded.
    // Bundles without default extensions (module.slim) only create HistoryAutocapture when it is passed via
    // extensionClasses. Without it, a history-based capture_pageview captures the first pageview of each
    // page load and drops every SPA navigation. The first pageview still arrives, so the setup looks healthy.
    // Warn once, and only when the app set capture_pageview itself: the 'history_change' that comes from
    // `defaults` is also what multi-page sites get, and they lose nothing without the extension.
    private _warnIfHistoryAutocaptureMissing(): void {
        if (this._hasWarnedAboutMissingHistoryAutocapture) {
            return
        }
        if (!this._originalUserConfig || !('capture_pageview' in this._originalUserConfig)) {
            return
        }
        const ext = getExtensionClasses(this.config)
        if (ext.historyAutocapture) {
            return
        }
        // Mirrors HistoryAutocapture.isEnabled
        const capturePageview = this.config.capture_pageview
        const tracksHistory =
            capturePageview === 'history_change' ||
            (isObject(capturePageview) &&
                !!(
                    capturePageview.path ||
                    capturePageview.search ||
                    (capturePageview.hash && !this.config.disable_capture_url_hashes)
                ))
        if (!tracksHistory) {
            return
        }
        this._hasWarnedAboutMissingHistoryAutocapture = true
        logger.warn(
            'capture_pageview is set to capture history changes, but the history autocapture extension is not ' +
                'loaded, so only the first pageview of each page load is captured. With the slim bundle, pass ' +
                "extensionClasses: { historyAutocapture: AnalyticsExtensions.historyAutocapture } from 'posthog-js/dist/extension-bundles', " +
                'or set capture_pageview: true to capture page loads only.'
        )
    }

    // The same silent failure as above, for options the app itself set at init. Remote config can turn
    // features on too, but a site that never asked for them loses nothing without their extension.
    private _warnIfConfiguredExtensionsMissing(ext: PostHogConfig['extensionClasses'] = {}): void {
        if (this._hasWarnedAboutMissingExtensions || !this._originalUserConfig) {
            return
        }
        this._hasWarnedAboutMissingExtensions = true
        PostHog.__warnIfExtensionsMissing?.(this._originalUserConfig, ext)
    }

    private _warnIfVolatileIdentityWithoutStableId(): void {
        if (this._hasWarnedAboutVolatileIdentity) {
            return
        }
        if (this.config.reuseAnonymousId) {
            return
        }
        // The Segment integration owns identity and supplies its stable user/anonymous ID before events load.
        if (this.config.segment) {
            return
        }
        if (this._inCookielessMode()) {
            return
        }
        const volatileIdentityPersistence =
            this.config.persistence === 'memory' || this.config.persistence === 'sessionStorage'
        if (!volatileIdentityPersistence && !this.config.disable_persistence) {
            return
        }
        // Only an ID supplied at init is guaranteed to be restored on the next load. setIdentity() and
        // set_config({ bootstrap }) mutate these config fields at runtime without replacing the current distinct ID.
        if (this._hasStableInitialDistinctId) {
            return
        }
        let cause: string
        let lifetime: string
        let fix: string
        if (volatileIdentityPersistence) {
            cause = `persistence is set to '${this.config.persistence}'`
            // sessionStorage survives same-tab reloads and navigation, so it mints a fresh ID per
            // tab/window; memory is dropped on every load.
            lifetime =
                this.config.persistence === 'memory' ? 'on every page load' : 'for every new browser tab or window'
            fix =
                "Either set persistence to 'localStorage+cookie', keep this persistence and pass a stable ID through bootstrap.distinctID, or enable reuseAnonymousId."
        } else {
            cause = 'persistence is disabled (disable_persistence is true)'
            lifetime = 'on every page load'
            fix =
                'Either set disable_persistence to false, keep persistence disabled and pass a stable ID through bootstrap.distinctID, or enable reuseAnonymousId.'
        }
        this._hasWarnedAboutVolatileIdentity = true
        // Unlike logger.warn(), this warning must be visible with the normal debug:false configuration.
        // oxlint-disable-next-line no-console
        console.warn(
            '[PostHog.js]',
            `${cause} but no bootstrap.distinctID was provided. ` +
                `PostHog will mint a new distinct ID ${lifetime}, so calling identify() merges a new ` +
                'ID onto the person each time. A person can then pass the distinct-ID limit and its events stop ' +
                `appearing on person pages and the session tab. ${fix}`
        )
    }

    /**
     * Reconcile identity when shared consent changes in another tab.
     * Rejection must clear retained user state before any cookieless event is constructed.
     *
     * Consent lives in shared cookie/localStorage, but the in-memory distinct_id does not. A tab
     * that started in cookieless mode holds the `$posthog_cookieless` sentinel as its distinct_id;
     * when consent is flipped to opted-in in another tab, this tab stops being cookieless
     * (`_inCookielessMode()` becomes false) while the sentinel remains in memory. If that sentinel
     * then escapes into a real event — or into `identify()` as `$anon_distinct_id` — the plugin
     * server never hashes it and every affected browser collapses onto a single
     * `$posthog_cookieless` person.
     */
    private _syncCookielessIdentity(): void {
        const persistence = this.persistence
        if (!persistence || this._isConsentTransition) {
            return
        }
        if (this._inCookielessMode()) {
            if (
                this.config.cookieless_mode === COOKIELESS_ON_REJECT &&
                this.get_distinct_id() !== COOKIELESS_SENTINEL_VALUE
            ) {
                this._lastObservedOptedOutAt = this.consent.optedOutAt()
                if (this.consent.isExplicitlyOptedOut()) {
                    this._discardQueuesAndDedupeForOptOut()
                }
                this._sync_opt_out_with_persistence()
                this._enterCookielessMode()
            }
            return
        }
        if (this.get_distinct_id() !== COOKIELESS_SENTINEL_VALUE) {
            return
        }

        if (!this._is_persistence_disabled()) {
            // The tab that handled the shared consent change already persisted its replacement
            // identity. Reload it before re-enabling this stale tab's persistence so we neither
            // split one browser across device IDs nor overwrite the shared identity with stale state.
            persistence.load(true)
        }

        const currentDistinctId = this.get_distinct_id()
        if (!currentDistinctId || currentDistinctId === COOKIELESS_SENTINEL_VALUE) {
            const uuid = this.config.get_device_id(uuidv7())
            this.register({
                distinct_id: uuid,
                $device_id: uuid,
            })
            // distinct id == $device_id is a proxy for an anonymous user
            persistence.set_property(USER_STATE, USER_STATE_ANONYMOUS)
        }

        // A cross-tab consent change bypasses opt_in_capturing() in this tab, so reconcile its
        // persistence state now that the shared consent store says persistence is allowed.
        this._lastObservedOptedOutAt = this.consent.optedOutAt()
        this._reconciledExplicitOptOut = false
        this._sync_opt_out_with_persistence()
    }

    // Legacy property to support existing usage - this isn't technically correct but it's what it has always been - a proxy for flags being loaded
    /** @deprecated Use `flagsEndpointWasHit` instead.  We migrated to using a new feature flag endpoint and the new method is more semantically accurate */
    public get decideEndpointWasHit(): boolean {
        return this.featureFlags?.hasLoadedFlags ?? false
    }

    /**
     * Whether feature flags have been initialized for this instance.
     *
     * @remarks
     * Despite the name, this is a proxy for processed feature flag values. It may be true for
     * bootstrapped flags before a network request completes.
     *
     * @returns True once the SDK has processed feature flag values.
     */
    public get flagsEndpointWasHit(): boolean {
        return this.featureFlags?.hasLoadedFlags ?? false
    }

    /** DEPRECATED: We keep this to support existing usage but now one should just call .setPersonProperties */
    people: {
        set: (prop: string | Properties, to?: string, callback?: RequestCallback) => void
        set_once: (prop: string | Properties, to?: string, callback?: RequestCallback) => void
    }

    /**
     * Creates an uninitialized PostHog instance.
     *
     * @remarks
     * Most browser applications should use the default exported singleton and call `posthog.init()`.
     * Construct a new instance only when you need to manage a separate SDK instance manually.
     *
     * @example
     * ```js
     * const instance = new PostHog()
     * instance.init('<ph_project_token>', { api_host: '<ph_client_api_host>' })
     * ```
     */
    constructor() {
        this.config = defaultConfig()

        this.SentryIntegration = SentryIntegration
        this.sentryIntegration = (options?: SentryIntegrationOptions) => sentryIntegration(this, options)
        this.__request_queue = []
        this.__loaded = false
        this.analyticsDefaultEndpoint = '/e/'
        this._initialPageviewCaptured = false
        this._visibilityStateListener = null
        this._initialPersonProfilesConfig = null
        this._cachedPersonProperties = null
        this.scrollManager = new ScrollManager(this)
        this.pageViewManager = new PageViewManager(this)
        this.rateLimiter = new RateLimiter(this)
        this.requestRouter = new RequestRouter(this)
        this.consent = new ConsentManager(this)
        this.externalIntegrations = new ExternalIntegrations(this)

        // Eagerly construct extensions from default classes so they're available before init().
        // For the slim bundle, these remain undefined until _initExtensions sets them from config.
        const ext = PostHog.__defaultExtensionClasses ?? {}
        this.featureFlags = ext.featureFlags && new ext.featureFlags(this)
        this.toolbar = ext.toolbar && new ext.toolbar(this)
        this.surveys = ext.surveys && new ext.surveys(this)
        this.conversations = ext.conversations && new ext.conversations(this)
        this.logs = ext.logs && new ext.logs(this)
        this.metrics = ext.metrics && new ext.metrics(this)
        this.experiments = ext.experiments && new ext.experiments(this)
        this.exceptions = ext.exceptions && new ext.exceptions(this)

        // NOTE: See the property definition for deprecation notice
        this.people = {
            set: (prop: string | Properties, to?: string, callback?: RequestCallback) => {
                const setProps = isString(prop) ? { [prop]: to } : prop
                this.setPersonProperties(setProps)
                callback?.({} as any)
            },
            set_once: (prop: string | Properties, to?: string, callback?: RequestCallback) => {
                const setProps = isString(prop) ? { [prop]: to } : prop
                this.setPersonProperties(undefined, setProps)
                callback?.({} as any)
            },
        }

        this.on('eventCaptured', (data) => logger.info(`send "${data?.event}"`, data))
    }

    // Initialization methods

    /**
     * Initialize a PostHog SDK instance with your project token and configuration options.
     *
     * @remarks
     * Call `posthog.init()` once on page load. If your app already knows the signed-in user at startup,
     * call `posthog.identify()` inside the `loaded` callback.
     *
     * When you initialize extra named instances via the third `name` parameter, each instance is attached
     * to `posthog[name]` and returned directly. Disable `autocapture: false` on secondary instances so clicks
     * and pageviews aren't captured twice. See [configuration options](/docs/libraries/js/config).
     *
     * @example
     * ```js
     * // Basic initialization
     * posthog.init('<ph_project_token>', {
     *     api_host: '<ph_client_api_host>',
     *     defaults: '<ph_posthog_js_defaults>',
     * })
     * ```
     *
     * @example
     * ```js
     * // Identify inside the loaded callback
     * posthog.init('<ph_project_token>', {
     *     api_host: '<ph_client_api_host>',
     *     loaded: (ph) => {
     *         ph.identify('user_123', { email: 'user@example.com' })
     *     },
     * })
     * ```
     *
     * @example
     * ```js
     * // Secondary named instance without duplicate autocapture
     * const secondary = posthog.init('<other_project_token>', {
     *     api_host: '<ph_client_api_host>',
     *     autocapture: false,
     * }, 'secondary')
     * secondary.capture('secondary_event')
     * ```
     *
     * @public
     *
     * @param token - Your PostHog project token
     * @param config - Configuration options overriding defaults
     * @param name - Optional name when running multiple PostHog instances
     *
     * {@label Initialization}
     *
     * @returns The initialized `PostHog` instance
     */
    init(
        token: string,
        config?: OnlyValidKeys<Partial<PostHogConfig>, Partial<PostHogConfig>>,
        name?: string
    ): PostHog {
        if (!name || name === PRIMARY_INSTANCE_NAME) {
            // This means we are initializing the primary instance (i.e. this)
            return this._init(token, config, name)
        } else {
            const namedPosthog = instances[name] ?? new PostHog()
            namedPosthog._init(token, config, name)
            instances[name] = namedPosthog

            // Add as a property to the primary instance (this isn't type-safe but it is how it was always done)
            ;(instances[PRIMARY_INSTANCE_NAME] as any)[name] = namedPosthog

            return namedPosthog
        }
    }

    // posthog._init(token:string, config:object, name:string)
    //
    // This function sets up the current instance of the posthog
    // library.  The difference between this method and the init(...)
    // method is this one initializes the actual instance, whereas the
    // init(...) method sets up a new library and calls _init on it.
    //
    // Note that there are operations that can be asynchronous, so we
    // accept a callback that is called when all the asynchronous work
    // is done. Note that we do not use promises because we want to be
    // IE11 compatible. We could use polyfills, which would make the
    // code a bit cleaner, but will add some overhead.
    //
    _init(token: string, config: Partial<PostHogConfig> = {}, name?: string): PostHog {
        const normalizedToken = isString(token) ? token.trim() : ''
        if (!normalizedToken) {
            logger.critical(
                'PostHog was initialized without a token. This likely indicates a misconfiguration. Please check the first argument passed to posthog.init()'
            )
            return this
        }

        if (this.__loaded) {
            // need to be able to log before having processed debug config
            if (normalizedToken !== this.config?.token) {
                // A second init() with a different project token often means that someone is trying to send
                // events to a second project without giving that instance a name.
                // oxlint-disable-next-line no-console
                console.warn(
                    '[PostHog.js]',
                    `You have already initialized PostHog with a different project token! Re-initializing is a no-op, so events will keep going to the project this instance was initialized with. To capture into a second project, load PostHog once, then initialize a named instance after the SDK has loaded, e.g. posthog.init('${normalizedToken}', { ... }, 'project2')`
                )
            } else {
                // oxlint-disable-next-line no-console
                console.warn('[PostHog.js]', 'You have already initialized PostHog! Re-initializing is a no-op')
            }
            return this
        }

        this.__loaded = true
        this.config = defaultConfig(config.defaults) // fully overwritten by set_config right below
        config.debug = this._checkLocalStorageForDebug(config.debug)
        this._originalUserConfig = config // Store original user config for migration

        this._triggered_notifs = []

        if (config.person_profiles) {
            this._initialPersonProfilesConfig = config.person_profiles
        } else if (config.process_person) {
            this._initialPersonProfilesConfig = config.process_person
        }

        const baseConfig = defaultConfig(config.defaults)
        const userConfig = configRenames(config)
        const mergedConfig = extend({}, baseConfig, userConfig, {
            name: name,
            token: normalizedToken,
        })
        // a partial user-supplied rageclick object should keep the date-gated defaults
        // (e.g. content_ignorelist, ignore_text_selection) rather than replacing them wholesale
        if (isObject(baseConfig.rageclick) && isObject(userConfig.rageclick)) {
            mergedConfig.rageclick = extend({}, baseConfig.rageclick, userConfig.rageclick)
        }
        // likewise a partial user-supplied session_recording keeps the date-gated top-level
        // defaults (e.g. strictMinimumDuration, canvasCapture) it doesn't set. this is a shallow
        // one-level merge: a user-supplied nested object (e.g. their own canvasCapture) still
        // replaces the default one wholesale rather than merging into it.
        if (isObject(baseConfig.session_recording) && isObject(userConfig.session_recording)) {
            mergedConfig.session_recording = extend({}, baseConfig.session_recording, userConfig.session_recording)
        }
        this.set_config(mergedConfig)

        if (this.config.on_xhr_error) {
            logger.error('on_xhr_error is deprecated. Use on_request_error instead')
        }

        this.compression = config.disable_compression ? undefined : CoreCompression.GZipJS

        const persistenceDisabled = this._is_persistence_disabled()
        const allowDisabledRead = !this._inCookielessMode()

        this.persistence = new PostHogPersistence(this.config, persistenceDisabled, true, allowDisabledRead)
        this.sessionPersistence =
            this.config.persistence === 'sessionStorage' || this.config.persistence === 'memory'
                ? this.persistence
                : // sessionStorage sibling shares the primary's storage name; it must not own/clean the split group entries
                  new PostHogPersistence(
                      { ...this.config, persistence: 'sessionStorage' },
                      persistenceDisabled,
                      false,
                      allowDisabledRead
                  )

        const persistenceName = this.config.persistence_name || this.config.token
        this._sessionRegisteredPropertiesStorageKey = 'ph_' + persistenceName + '_session_registered_properties'
        if (this.config.persistence !== 'memory' && !persistenceDisabled && sessionStore._is_supported()) {
            const sessionRegisteredPropKeys = sessionStore._parse(this._sessionRegisteredPropertiesStorageKey)
            if (isArray(sessionRegisteredPropKeys)) {
                sessionRegisteredPropKeys.forEach((key) => {
                    if (isString(key)) {
                        this._sessionRegisteredPropKeys.add(key)
                    }
                })
            }
        } else {
            sessionStore._remove(this._sessionRegisteredPropertiesStorageKey)
        }

        // should I store the initial person profiles config in persistence?
        const initialPersistenceProps = { ...this.persistence.props }
        const initialSessionProps = { ...this.sessionPersistence.props }

        this.register({ $initialization_time: new Date().toISOString() })

        this._lastObservedOptedOutAt = this.consent.optedOutAt()
        this._reconciledExplicitOptOut = !this.is_capturing() && this.consent.isExplicitlyOptedOut()
        this._requestQueue = new RequestQueue(
            (req, transportOverride) => this._send_retriable_request(req, transportOverride),
            this.config.request_queue_config,
            () => this._canFlushQueue()
        )
        this._retryQueue = new RetryQueue(this)
        this.__request_queue = []

        const startInCookielessMode = this._inCookielessMode()

        if (!startInCookielessMode) {
            this.sessionManager = new SessionIdManager(this)
            this.sessionPropsManager = new SessionPropsManager(this, this.sessionManager, this.persistence)
            // Clear user-registered session properties when the current PostHog session is replaced.
            // Browser sessionStorage can outlive multiple PostHog sessions in the same tab.
            this.sessionManager.onSessionId((_sessionId, _windowId, changeReason) => {
                if (
                    changeReason?.activityTimeout ||
                    changeReason?.sessionPastMaximumLength ||
                    changeReason?.crossTabAdoption
                ) {
                    this._clearSessionRegisteredProps()
                }
            })
        }

        if (!isUndefined(this.get_distinct_id()) && !this._hasValidDistinctId()) {
            // A sibling subdomain may already have published a valid identity whose state must be kept.
            this.persistence.syncCookieProperties()
            if (!this._hasValidDistinctId()) {
                // The replacement ID is a new identity, so drop state bound to whoever owned the invalid one.
                // Runs before feature flags load so they never cache the previous owner's flags.
                this.persistence.unregister(COOKIE_IDENTITY_BOUND_LOCAL_PROPERTIES)
                this.persistence.unregister(INVALID_DISTINCT_ID_IDENTITY_BOUND_PROPERTIES)
            }
        }

        this._enrollFeatureFlags()

        // Conditionally defer extension initialization based on config
        if (this.config.__preview_deferred_init_extensions) {
            // EXPERIMENTAL: Defer non-critical extension initialization to next tick
            // This reduces main thread blocking during init
            // while keeping critical path (persistence, sessions, capture) synchronous
            logger.info('Deferring extension initialization to improve startup performance')
            this._extensionInitTimeout = setTimeout(() => {
                this._extensionInitTimeout = undefined
                this._initExtensions(startInCookielessMode)
            }, 0)
        } else {
            // Legacy synchronous initialization (default for now)
            logger.info('Initializing extensions synchronously')
            this._initExtensions(startInCookielessMode)
        }

        // if any instance on the page has debug = true, we set the
        // global debug to be true
        Config.DEBUG = Config.DEBUG || this.config.debug
        if (Config.DEBUG) {
            logger.info('Starting in debug mode', {
                this: this,
                config,
                thisC: { ...this.config },
                p: initialPersistenceProps,
                s: initialSessionProps,
            })
        }

        // When identity_distinct_id is provided at init time, use it as the
        // bootstrap distinct ID so the Person record is created from the first event.
        if (this.config.identity_distinct_id && !config.bootstrap?.distinctID) {
            config.bootstrap = {
                ...config.bootstrap,
                distinctID: this.config.identity_distinct_id,
                isIdentifiedID: true,
            }
        }

        const initialDistinctId = config.bootstrap?.distinctID
        this._hasStableInitialDistinctId = !!initialDistinctId && !isEmptyString(initialDistinctId)

        if (config.bootstrap?.distinctID) {
            const bootstrapDistinctId = config.bootstrap.distinctID
            const hasInvalidStoredDistinctId = !isUndefined(this.get_distinct_id()) && !this._hasValidDistinctId()
            const existingDistinctId = hasInvalidStoredDistinctId ? undefined : this.get_distinct_id()
            const existingUserState = this.persistence.get_property(USER_STATE)

            if (
                config.bootstrap.isIdentifiedID &&
                existingDistinctId != null &&
                existingDistinctId !== bootstrapDistinctId &&
                existingUserState === USER_STATE_ANONYMOUS
            ) {
                // The server bootstrapped identity for an identified user, but local persistence
                // still has an anonymous ID from a previous session. Calling identify() merges
                // the anonymous user into the identified user, ensuring consistent identity
                // for feature flag evaluation and preventing duplicate $feature_flag_called events.
                //
                // Note: this runs during _init(), before _loaded() enables the request queue.
                // The $identify event is enqueued and flushed once the queue starts. The
                // reloadFeatureFlags() call inside identify() sets _reloadDebouncer, so the
                // subsequent ensureFlagsLoaded() from _onRemoteConfig is a no-op (no double request).
                this.identify(bootstrapDistinctId)
            } else if (
                config.bootstrap.isIdentifiedID &&
                existingDistinctId != null &&
                existingDistinctId !== bootstrapDistinctId &&
                existingUserState === USER_STATE_IDENTIFIED
            ) {
                // The existing user is already identified with a different ID. Silently
                // switching identities without an $identify event would corrupt analytics.
                // Preserve the existing identity and log a warning.
                logger.warn(
                    'Bootstrap distinctID differs from an already-identified user. ' +
                        'The existing identity is preserved. Call reset() before reinitializing ' +
                        'if you intend to switch users.'
                )
            } else {
                const uuid = this.config.get_device_id(uuidv7())
                const storedDeviceId = hasInvalidStoredDistinctId ? this._getValidStoredDeviceId() : undefined
                const deviceID = config.bootstrap.isIdentifiedID ? (storedDeviceId ?? uuid) : bootstrapDistinctId
                this.persistence.set_property(
                    USER_STATE,
                    config.bootstrap.isIdentifiedID ? USER_STATE_IDENTIFIED : USER_STATE_ANONYMOUS
                )
                this.register({
                    distinct_id: bootstrapDistinctId,
                    $device_id: deviceID,
                })
            }
        }

        if (startInCookielessMode) {
            this.register_once(
                {
                    distinct_id: COOKIELESS_SENTINEL_VALUE,
                    $device_id: null,
                },
                ''
            )
        } else if (!this._hasValidDistinctId()) {
            const storedDistinctId = this.get_distinct_id()
            if (!isUndefined(storedDistinctId) && !isEmptyString(storedDistinctId)) {
                // A stored null/false would otherwise be sent on every event and dropped at ingestion.
                logger.warn(
                    `Replacing invalid persisted distinct_id of type ${typeof storedDistinctId} with a new anonymous ID`
                )
            }
            const uuid = this.config.get_device_id(uuidv7())
            // get_device_id is user code, and a sibling subdomain may publish a valid identity meanwhile.
            this.persistence.syncCookieProperties()
            if (!this._hasValidDistinctId()) {
                this.register({
                    distinct_id: uuid,
                    $device_id: this._getValidStoredDeviceId() ?? uuid,
                    [USER_STATE]: USER_STATE_ANONYMOUS,
                })
            }
        }

        // Exception hooks must be ready before init returns, even when other extensions are deferred,
        // and after initial identity is established so synchronous console errors carry a distinct_id.
        const ext = getExtensionClasses(this.config)
        if (ext.exceptions) {
            this.exceptions = this.exceptions ?? new ext.exceptions(this)
            // An exceptions class passed in extensionClasses may not have it
            this.exceptions._loadSavedSuppressionRules?.()
            this._extensions.push(this.exceptions)
        }
        if (ext.exceptionObserver) {
            this._extensions.push((this.exceptionObserver = new ext.exceptionObserver(this)))
        }

        // Set up event handler for pageleave
        // Use `onpagehide` if available, see https://calendar.perfplanet.com/2020/beaconing-in-practice/#beaconing-reliability-avoiding-abandons
        //
        // Not making it passive to try and force the browser to handle this before the page is unloaded
        addEventListener(window, 'onpagehide' in self ? 'pagehide' : 'unload', this._handle_unload.bind(this), {
            passive: false,
        })
        // `pagehide` also fires when the browser freezes the page into the back-forward cache, and
        // the same instance resumes on `pageshow`. Without this the page would stay marked as
        // unloading for the rest of its life, and every later unbatched capture would take the
        // beacon path on a fully active page.
        addEventListener(window, 'pageshow', (event) => {
            this._isPageUnloading = false
            if (!this._isShutdown) {
                if ((event as PageTransitionEvent).persisted && this.persistence) {
                    const previousDistinctId = this.persistence.get_property(DISTINCT_ID)
                    const previousUserState = this.persistence.get_property(USER_STATE)
                    this.persistence.load()
                    if (
                        !this._processCookieIdentityChange() &&
                        (previousDistinctId !== this.persistence.get_property(DISTINCT_ID) ||
                            previousUserState !== this.persistence.get_property(USER_STATE))
                    ) {
                        this._processIdentityChange()
                    }
                }
                this._retryQueue?.resume()
            }
        })

        // A hidden page can be frozen and killed without ever firing `pagehide`, mostly on mobile.
        if (document?.addEventListener) {
            addEventListener(document, DOM_EVENT_VISIBILITYCHANGE, this._handle_visibility_change.bind(this))
        }

        // We want to avoid promises for IE11 compatibility, so we use callbacks here
        if (config.segment) {
            setupSegmentIntegration(this, () => this._loaded())
        } else {
            this._loaded()
        }

        if (isFunction(this.config._onCapture) && this.config._onCapture !== __NOOP) {
            logger.warn('onCapture is deprecated. Please use `before_send` instead')
            this.on('eventCaptured', (data) => this.config._onCapture(data.event, data))
        }

        if (this.config.ip) {
            logger.warn(
                'The `ip` config option has NO EFFECT AT ALL and has been deprecated. Use a custom transformation or "Discard IP data" project setting instead. See https://posthog.com/tutorials/web-redact-properties#hiding-customer-ip-address for more information.'
            )
        }

        if (!isUndefined(config.__extensionClasses)) {
            logger.warn('`__extensionClasses` is deprecated. Use `extensionClasses` instead.')
        }

        // Not awaited — the first event may miss $device_model, which is fine for a stable per-device dimension.
        if (!this.config.disableDeviceModel) {
            getDeviceModel()
                .then((model) => {
                    if (model) {
                        this.register({ [DEVICE_MODEL]: model })
                    }
                })
                .catch(__NOOP)
        }

        return this
    }

    private _isSharedExtension(extension: Extension | BrowserCommonExtension): extension is BrowserCommonExtension {
        const sharedExtension = extension as BrowserCommonExtension
        return isString(sharedExtension.name) && isFunction(sharedExtension.setup)
    }

    private _enrollExtension(extension: Extension | BrowserCommonExtension, initTasks: Array<() => void>): void {
        if (this._isSharedExtension(extension)) {
            initTasks.push(async () => {
                try {
                    await extension.setup(this._getBrowserClientAdapter())
                } catch (error) {
                    logger.error(`Failed to set up extension "${extension.name}"`, error)
                    try {
                        await extension.dispose?.()
                    } catch (cleanupError) {
                        logger.error(`Failed to dispose extension "${extension.name}"`, cleanupError)
                    }
                }
            })
        } else {
            this._extensions.push(extension)
        }
    }

    private _enrollFeatureFlags(): void {
        const FeatureFlagsClass =
            getConfiguredExtensionClasses(this.config)?.featureFlags ?? PostHog.__defaultExtensionClasses?.featureFlags
        if (!FeatureFlagsClass) {
            return
        }
        if (!this.featureFlags || !(this.featureFlags instanceof FeatureFlagsClass)) {
            this._featureFlagsReloadingUnsubscribe?.()
            this._featureFlagsReloadingUnsubscribe = undefined
            this.featureFlags = new FeatureFlagsClass(this)
        }
        if (isFunction(this.featureFlags.onReloading) && isFunction(this.featureFlags.setup)) {
            if (!this._featureFlagsReloadingUnsubscribe) {
                this._featureFlagsReloadingUnsubscribe = this.featureFlags.onReloading(() => {
                    withoutRawCookieCache(() => {
                        this._internalEventEmitter.emit('featureFlagsReloading', true)
                    })
                })
                const featureFlags = this.featureFlags
                void (async () => {
                    try {
                        await featureFlags.setup(this._getBrowserClientAdapter())
                    } catch (error) {
                        logger.error('Failed to set up feature flags', error)
                        const unsubscribe = this._featureFlagsReloadingUnsubscribe
                        this._featureFlagsReloadingUnsubscribe = undefined
                        try {
                            unsubscribe?.()
                        } catch (cleanupError) {
                            logger.error('Failed to unsubscribe feature flag reloading', cleanupError)
                        }
                        try {
                            await featureFlags.dispose()
                        } catch (cleanupError) {
                            logger.error('Failed to dispose feature flags', cleanupError)
                        }
                    }
                })()
            }
        } else {
            this.featureFlags.initialize?.()
        }
    }

    private _initExtensions(startInCookielessMode: boolean): void {
        // we don't support IE11 anymore, so performance.now is safe
        // oxlint-disable-next-line compat/compat
        const initStartTime = performance.now()
        const ext = getExtensionClasses(this.config)
        const initTasks: Array<() => void> = []

        // Due to name mangling, we can't easily iterate and assign these extensions
        // The assignment needs to also be mangled. Thus, the loop is unrolled.
        if (ext.historyAutocapture) {
            this._extensions.push((this.historyAutocapture = new ext.historyAutocapture(this)))
        }
        this._warnIfHistoryAutocaptureMissing()
        this._warnIfConfiguredExtensionsMissing(ext)
        if (ext.tracingHeaders) {
            this._extensions.push((this.tracingHeaders = new ext.tracingHeaders(this)))
        }
        if (ext.siteApps) {
            this._extensions.push((this.siteApps = new ext.siteApps(this)))
        }
        if (ext.sessionRecording && !startInCookielessMode) {
            this._extensions.push((this.sessionRecording = new ext.sessionRecording(this)))
        }
        if (ext.autocapture) {
            this._enrollExtension((this.autocapture = new ext.autocapture(this) as BrowserAutocapture), initTasks)
        }
        if (ext.surveys) {
            this._enrollExtension((this.surveys = this.surveys ?? new ext.surveys(this)), initTasks)
        }
        if (ext.logs) {
            this._enrollExtension((this.logs = this.logs ?? new ext.logs(this)), initTasks)
        }
        if (ext.metrics) {
            this._extensions.push((this.metrics = this.metrics ?? new ext.metrics(this)))
        }
        if (ext.conversations) {
            this._extensions.push((this.conversations = this.conversations ?? new ext.conversations(this)))
        }
        if (ext.productTours) {
            this._extensions.push((this.productTours = new ext.productTours(this)))
        }
        if (ext.heatmaps) {
            this._extensions.push((this.heatmaps = new ext.heatmaps(this)))
        }
        if (ext.webVitalsAutocapture) {
            this._enrollExtension((this.webVitalsAutocapture = new ext.webVitalsAutocapture(this)), initTasks)
        }
        if (ext.deadClicksAutocapture) {
            this._extensions.push(
                (this.deadClicksAutocapture = new ext.deadClicksAutocapture(this, isDeadClicksEnabledForAutocapture))
            )
        }
        if (ext.toolbar) {
            this._extensions.push((this.toolbar = this.toolbar ?? new ext.toolbar(this)))
        }
        if (ext.experiments) {
            this._extensions.push((this.experiments = this.experiments ?? new ext.experiments(this)))
        }
        if (ext.webMCP) {
            this._extensions.push((this.webMCP = this.webMCP ?? new ext.webMCP(this)))
        }

        const hasExtensions = this._extensions.length > 0 || initTasks.length > 0
        if (!this.config.disable_scroll_properties) {
            initTasks.unshift(() => {
                this.scrollManager.startMeasuringScrollPosition()
            })
        }

        this._extensions.forEach((extension) => {
            if (!extension.initialize) return
            initTasks.push(() => {
                extension.initialize?.()
            })
        })

        // Replay any pending remote config that arrived before extensions were ready
        initTasks.push(() => {
            if (this._pendingRemoteConfig) {
                const result = this._pendingRemoteConfig
                this._pendingRemoteConfig = undefined
                this._extensions.forEach((ext) => ext.onRemoteConfig?.(result))
            }
        })

        // Process tasks with time-slicing to avoid blocking
        this._processInitTaskQueue(initTasks, initStartTime, hasExtensions)
    }

    private _processInitTaskQueue(queue: Array<() => void>, initStartTime: number, hasExtensions: boolean): void {
        const TIME_BUDGET_MS = 30 // Respect frame budget (~60fps = 16ms, but we're already deferred)

        while (queue.length > 0) {
            // Only time-slice if deferred init is enabled, otherwise run synchronously
            if (this.config.__preview_deferred_init_extensions) {
                // we don't support IE11 anymore, so performance.now is safe
                const elapsed = performance.now() - initStartTime

                // Check if we've exceeded our time budget
                if (elapsed >= TIME_BUDGET_MS && queue.length > 0) {
                    // Yield to browser, then continue processing
                    this._extensionInitTimeout = setTimeout(() => {
                        this._extensionInitTimeout = undefined
                        this._processInitTaskQueue(queue, initStartTime, hasExtensions)
                    }, 0)
                    return
                }
            }

            // Process next task
            const task = queue.shift()
            if (task) {
                try {
                    task()
                } catch (error) {
                    logger.error('Error initializing extension:', error)
                }
            }
        }

        // All tasks complete - record timing for both sync and deferred modes
        // we don't support IE11 anymore, so performance.now is safe
        // oxlint-disable-next-line compat/compat
        const taskInitTiming = Math.round(performance.now() - initStartTime)
        if (hasExtensions && taskInitTiming > 0) {
            this.register_for_session({
                [SDK_DEBUG_EXTENSIONS_INIT_METHOD]: this.config.__preview_deferred_init_extensions
                    ? 'deferred'
                    : 'synchronous',
                [SDK_DEBUG_EXTENSIONS_INIT_TIME_MS]: taskInitTiming,
            })
        } else if (
            !isUndefined(this.sessionPersistence?.props[SDK_DEBUG_EXTENSIONS_INIT_METHOD]) ||
            !isUndefined(this.sessionPersistence?.props[SDK_DEBUG_EXTENSIONS_INIT_TIME_MS])
        ) {
            // An earlier page load in this session may have registered them, possibly on an older SDK.
            this.unregister_for_session(SDK_DEBUG_EXTENSIONS_INIT_METHOD)
            this.unregister_for_session(SDK_DEBUG_EXTENSIONS_INIT_TIME_MS)
        }
        if (this.config.__preview_deferred_init_extensions) {
            logger.info(`PostHog extensions initialized (${taskInitTiming}ms)`)
        }
    }

    _onRemoteConfig(result: RemoteConfigResult) {
        if (!(document && document.body)) {
            logger.info('document not ready yet, trying again in 500 milliseconds...')
            setTimeout(() => {
                this._onRemoteConfig(result)
            }, 500)
            return
        }

        // Store config in case extensions aren't initialized yet (only needed for deferred init)
        if (this.config.__preview_deferred_init_extensions) {
            this._pendingRemoteConfig = result
        }

        // Cache the latest remote config result so extensions that are created later
        // (e.g. sessionRecording after opt_in_capturing from cookieless mode) can
        // replay it and pick up server-side settings like recording enable flags.
        // Storing the result (not just a config) means a replayed failure is
        // distinguishable from a successful empty config.
        this._lastRemoteConfig = result

        this.compression = undefined
        if (result.ok) {
            const config = result.config
            if (config.supportedCompression && !this.config.disable_compression) {
                this.compression = includes(config['supportedCompression'], CoreCompression.GZipJS)
                    ? CoreCompression.GZipJS
                    : includes(config['supportedCompression'], CoreCompression.Base64)
                      ? CoreCompression.Base64
                      : undefined
            }

            if (config.analytics?.endpoint) {
                this.analyticsDefaultEndpoint = config.analytics.endpoint
            }
        }

        // Runs on failure too: the person_profiles default must be applied even when
        // the remote config could not be fetched.
        this.set_config({
            person_profiles: this._initialPersonProfilesConfig
                ? this._initialPersonProfilesConfig
                : PERSON_PROFILES_IDENTIFIED_ONLY,
        })

        this._internalEventEmitter.emit('extensionsRemoteConfig', result)

        // Every legacy extension receives the canonical result and handles failures itself.
        this._extensions.forEach((ext) => ext.onRemoteConfig?.(result))
    }

    _loaded(): void {
        try {
            this.config.loaded(this)
        } catch (err) {
            logger.critical('`loaded` function failed', err)
        }

        this._start_queue_if_opted_in()

        // Check if current hostname matches internal_or_test_user_hostname pattern and mark as test user before any events
        if (this.config.internal_or_test_user_hostname && location?.hostname) {
            const hostname = location.hostname
            const pattern = this.config.internal_or_test_user_hostname
            const matches = typeof pattern === 'string' ? hostname === pattern : pattern.test(hostname)
            if (matches) {
                this.setInternalOrTestUser()
            }
        }

        // this happens after "loaded" so a user can call identify or any other things before the pageview fires
        if (this.config.capture_pageview) {
            // NOTE: We want to fire this on the next tick as the previous implementation had this side effect
            // and some clients may rely on it
            setTimeout(() => {
                if (this.consent.isOptedIn() || this._inCookielessMode()) {
                    this._captureInitialPageview()
                }
            }, 1)
        }

        this._remoteConfigLoader = new RemoteConfigLoader(this)
        this._remoteConfigLoader.load()
    }

    _start_queue_if_opted_in(): void {
        if (this.is_capturing()) {
            if (this.config.request_batching) {
                this._requestQueue?.enable()
            }
        }
    }

    _dom_loaded(): void {
        if (this.is_capturing()) {
            eachArray(this.__request_queue, (item) => this._send_retriable_request(item))
        }

        this.__request_queue = []
        this._start_queue_if_opted_in()
    }

    _handle_unload(): void {
        if (this._isShutdown) {
            return
        }
        this._isPageUnloading = true

        // Optional-call the method, not just the receiver: after a deploy a cached older
        // lazy-loaded surveys chunk can yield an instance whose prototype lacks handlePageUnload,
        // and `this.surveys?.handlePageUnload()` would still throw "handlePageUnload is not a function".
        this.surveys?.handlePageUnload?.()

        this._reconcileCrossTabOptOut()
        if (this._isFlushBlockedByOptOut()) {
            this._retryQueue?.unload()
            return
        }

        // Metrics are pre-aggregated client-side and don't ride the request
        // queue, so the drain must not depend on `request_batching`.
        void this.metrics?.flush('sendBeacon')

        if (!this.config.request_batching) {
            if (this._shouldCapturePageleave()) {
                this.capture(EVENT_PAGELEAVE, null, { transport: 'sendBeacon' })
            }
            return
        }

        if (this._shouldCapturePageleave()) {
            this.capture(EVENT_PAGELEAVE)
        }

        this.logs?.flushLogs('sendBeacon')
        this._requestQueue?.unload()
        this._retryQueue?.unload()
    }

    // A hidden page usually comes back, so this sends the queue without the unload teardown or a $pageleave.
    _handle_visibility_change(): void {
        if (this._isShutdown) {
            return
        }
        if (document?.visibilityState === 'hidden') {
            this._requestQueue?.flush()
        }
    }

    _send_request(options: QueuedRequestWithOptions): void {
        sendRequest(this, options)
    }

    _send_retriable_request(
        options: QueuedRequestWithOptions,
        transportOverride?: QueuedRequestWithOptions['transport']
    ): void {
        if (this._retryQueue) {
            this._retryQueue.retriableRequest(options, transportOverride)
        } else {
            this._send_request(transportOverride ? { ...options, transport: transportOverride } : options)
        }
    }

    /**
     * _execute_array() deals with processing any posthog function
     * calls that were called before the PostHog library were loaded
     * (and are thus stored in an array so they can be called later)
     *
     * Note: we fire off all the posthog function calls && user defined
     * functions BEFORE we fire off posthog capturing calls. This is so
     * identify/register/set_config calls can properly modify early
     * capturing calls.
     *
     * @param {Array} array
     */
    _execute_array(array: SnippetArrayItem[]): void {
        _executeArrayDepth++
        try {
            let fn_name
            const alias_calls: SnippetArrayItem[] = []
            const other_calls: SnippetArrayItem[] = []
            const capturing_calls: SnippetArrayItem[] = []
            eachArray(array, (item) => {
                if (item) {
                    fn_name = item[0]
                    if (isArray(fn_name)) {
                        capturing_calls.push(item) // chained call e.g. posthog.get_group().set()
                    } else if (isFunction(item)) {
                        try {
                            ;(item as any).call(this)
                        } catch (e) {
                            logger.error('Error executing queued PostHog call', item, e)
                        }
                    } else if (isArray(item) && fn_name === 'alias') {
                        alias_calls.push(item)
                    } else if (
                        isArray(item) &&
                        fn_name.indexOf('capture') !== -1 &&
                        isFunction((this as any)[fn_name])
                    ) {
                        capturing_calls.push(item)
                    } else {
                        other_calls.push(item)
                    }
                }
            })

            const execute = function (calls: SnippetArrayItem[], thisArg: any) {
                eachArray(calls, function (item) {
                    try {
                        if (isArray(item[0])) {
                            // chained call
                            let caller = thisArg
                            each(item, function (call) {
                                caller = caller[call[0]].apply(caller, call.slice(1))
                            })
                        } else {
                            thisArg[item[0]].apply(thisArg, item.slice(1))
                        }
                    } catch (e) {
                        logger.error('Error executing queued PostHog call', item, e)
                    }
                })
            }

            execute(alias_calls, this)
            execute(other_calls, this)
            execute(capturing_calls, this)
        } finally {
            _executeArrayDepth--
        }
    }

    /**
     * push() keeps the standard async-array-push
     * behavior around after the lib is loaded.
     * This is only useful for external integrations that
     * do not wish to rely on our convenience methods
     * (created in the snippet).
     *
     * @example
     * ```js
     * posthog.push(['register', { a: 'b' }]);
     * ```
     *
     * @param {SnippetArrayItem} item A `[function_name, ...args]` array to be executed.
     */
    push(item: SnippetArrayItem): void {
        if (_executeArrayDepth > 0 && isArray(item) && isString(item[0])) {
            // push() is being called while _execute_array is already running.
            // This happens when a third-party Proxy (e.g., TikTok's in-app browser)
            // wraps window.posthog and converts method calls into push() calls,
            // creating an infinite loop: _execute_array -> this[method] -> Proxy ->
            // push -> _execute_array -> ...
            // Dispatch directly from the prototype to break the cycle.
            const fn = (PostHog.prototype as any)[item[0]]
            if (isFunction(fn)) {
                fn.apply(this, item.slice(1))
            }
            return
        }
        this._execute_array([item])
    }

    /**
     * Captures an event with optional properties and configuration.
     *
     * @remarks
     * You can capture arbitrary object-like values as events. [Learn about capture best practices](/docs/product-analytics/capture-events)
     *
     * To send a critical event right before page navigation or reload, pass `{ transport: 'sendBeacon', send_instantly: true }`.
     * Passing `transport: 'sendBeacon'` alone chooses the transport without bypassing the batch queue, so add `send_instantly: true` when you cannot wait for the flush interval.
     *
     * @example
     * ```js
     * // basic event capture
     * posthog.capture('cta-button-clicked', {
     *     button_name: 'Get Started',
     *     page: 'homepage'
     * })
     * ```
     *
     * @example
     * ```js
     * // send immediately before page unload
     * posthog.capture(
     *     'user_clicked_reload',
     *     { button: 'reload' },
     *     { transport: 'sendBeacon', send_instantly: true }
     * )
     * ```
     *
     * {@label Capture}
     *
     * @public
     *
     * @param event_name - The name of the event (e.g., 'Sign Up', 'Button Click', 'Purchase')
     * @param properties - Properties to include with the event describing the user or event details
     * @param options - Optional configuration for the capture request
     *
     * @returns The capture result containing event data, or undefined if capture failed
     */
    capture(
        event_name: EventName,
        properties?: Properties | null,
        options?: CaptureOptions
    ): CaptureResult | undefined {
        return this._captureEvent(event_name, properties, options)
    }

    /** @internal Capture an event, optionally using properties snapshotted before deferred delivery. */
    _captureEvent(
        event_name: EventName,
        properties?: Properties | null,
        options?: CaptureOptions,
        capturedProperties?: Properties
    ): CaptureResult | undefined {
        // While developing, a developer might purposefully _not_ call init(),
        // in this case, we would like capture to be a noop.
        if (!this.__loaded || !this.persistence || !this.sessionPersistence || !this._requestQueue) {
            logger.uninitializedWarning('posthog.capture')
            return
        }

        if (!this.is_capturing()) {
            logger.info(
                `Event "${event_name}" was not captured because capturing is disabled (opted out or consent pending).`
            )
            return
        }

        // typing doesn't prevent interesting data
        if (isUndefined(event_name) || !isString(event_name)) {
            logger.error('No event name provided to posthog.capture')
            return
        }

        this._reconcileConsentBeforeCapture()
        if (event_name === '$snapshot' && this._inCookielessMode()) {
            return
        }

        const isBot = !this.config.opt_out_useragent_filter && this._is_bot()
        const shouldDropBotEvent = isBot && !this.config.__preview_capture_bot_pageviews

        // We drop bot events unless the preview flag to send bot pageviews is enabled
        // or the user has explicitly opted out of useragent filtering
        if (shouldDropBotEvent) {
            if (!this._botFilterWarned) {
                this._botFilterWarned = true
                // Always visible (not debug-only): otherwise a bot-flagged session silently sends no events
                // oxlint-disable-next-line no-console
                console.warn(
                    '[PostHog.js] Events are being dropped because the user agent looks like a bot. Set `opt_out_useragent_filter: true` to capture them, e.g. in end-to-end tests. Note that logs from `captureLog` are not subject to this filter.'
                )
            }
            logger.info(
                `Event "${event_name}" was not captured because the user agent looks like a bot. Set \`opt_out_useragent_filter: true\` to capture it.`
            )
            return
        }

        const clientRateLimitContext = !options?.skip_client_rate_limiting
            ? this.rateLimiter.clientRateLimitContext()
            : undefined

        if (clientRateLimitContext?.isRateLimited) {
            logger.critical('This capture call is ignored due to client rate limiting.')
            return
        }

        if (properties?.$current_url && !isString(properties?.$current_url)) {
            logger.error(
                'Invalid `$current_url` property provided to `posthog.capture`. Input must be a string. Ignoring provided value.'
            )
            delete properties?.$current_url
        }

        if (event_name === '$exception' && !options?._originatedFromCaptureException) {
            logger.warn(
                "Using `posthog.capture('$exception')` is unreliable because it does not attach required metadata. Use `posthog.captureException(error)` instead, which attaches required metadata automatically."
            )
        }

        const persistence = this.persistence
        const sessionPersistence = this.sessionPersistence
        const prepared = withRawCookieCache(() => {
            // Reconcile sibling-subdomain cookie identity changes before updating
            // sessionPersistence so adopting an anonymous reset does not wipe the
            // campaign, referrer, or search properties recorded for this event.
            persistence.syncCookieProperties()
            const adoptedIdentityChange = this._processCookieIdentityChange()
            if (
                capturedProperties &&
                adoptedIdentityChange &&
                persistence.get_property(USER_STATE) === USER_STATE_ANONYMOUS
            ) {
                return undefined
            }

            // update persistence
            sessionPersistence.update_search_keyword()

            // The initial campaign/referrer props need to be stored in the regular persistence, as they are there to mimic
            // the person-initial props. The non-initial versions are stored in the sessionPersistence, as they are sent
            // with every event and used by the session table to create session-initial props.
            let campaignParams: Properties | undefined
            if (this.config.save_campaign_params) {
                campaignParams = sessionPersistence.update_campaign_params()
            }
            if (this.config.save_referrer) {
                sessionPersistence.update_referrer_info()
            }

            if (this.config.save_campaign_params || this.config.save_referrer) {
                persistence.set_initial_person_info()
            }

            const systemTime = new Date()
            const timestamp = options?.timestamp || systemTime

            // codeql[js/insecure-randomness] Event UUIDs are identifiers for deduplication, not secrets.
            const uuid = getEventUuid(options?.uuid, uuidv7)
            if (
                capturedProperties &&
                capturedProperties['$process_person_profile'] === true &&
                this._hasPersonProcessing()
            ) {
                this._requirePersonProcessing('_calculate_event_properties')
            }
            const data: CaptureResult = {
                uuid,
                event: event_name,
                properties:
                    capturedProperties ??
                    this._calculateEventProperties(event_name, properties || {}, timestamp, uuid, false, true),
            }

            // A config version 2 flag event never carries some properties, and the flags extension names
            // them for the event it is capturing. They are dropped here, after the super properties are
            // merged, so a registered property cannot add them.
            const flagEventCapture = this.featureFlags?.flagEventCapture?.(properties)
            if (flagEventCapture) {
                each(flagEventCapture.omit, (name) => {
                    delete data.properties[name]
                })
                // The extension drops an exposure whose distinct ID, groups, session or person processing is not
                // the one its call was captured with.
                if (flagEventCapture.resolved?.(data.properties) === false) {
                    return undefined
                }
            }

            // Route pageviews to $bot_pageview when bot detected and preview flag enabled
            if (event_name === EVENT_PAGEVIEW && this.config.__preview_capture_bot_pageviews && isBot) {
                data.event = '$bot_pageview'
                // While it's obvious that a $bot_pageview is (likely) from a bot, we explicitly set $browser_type
                // to make it easy to filter and test bot pageviews in the product
                data.properties.$browser_type = 'bot'
            }

            if (clientRateLimitContext) {
                data.properties['$lib_rate_limit_remaining_tokens'] = clientRateLimitContext.remainingTokens
            }

            const minimalFlagCalledEvents =
                event_name === '$feature_flag_called'
                    ? this.get_property(PERSISTENCE_MINIMAL_FLAG_CALLED_EVENTS)
                    : false
            const minimalFlagCalledEventsKeep = minimalFlagCalledEventsKeepOf(minimalFlagCalledEvents)
            // When the server gates this project into minimal $feature_flag_called events and the
            // evaluated flag is not linked to an experiment, the fully merged properties are rebuilt
            // from the strict allowlist below (after the last SDK-added property) so super properties
            // and the context envelope are structurally excluded. Any missing signal falls back to
            // the full event.
            const shouldSendMinimalFlagCalledEvent =
                data.properties['$feature_flag_has_experiment'] === false &&
                isMinimalFlagCalledEventsOn(minimalFlagCalledEvents, minimalFlagCalledEventsKeep)

            const setProperties = options?.$set
            if (setProperties && !shouldSendMinimalFlagCalledEvent) {
                data.$set = options?.$set
            }

            const propertySet = isObject(properties?.$set) ? properties.$set : undefined
            const propertyUnset = isArray(properties?.$unset) ? properties.$unset : []
            const optionUnset = options?.$unset || []
            // Read under the switches of the URL click ID: save_campaign_params off or cookieless mode skips the read.
            const canReadMetaCookie = !!(this.config.save_campaign_params && !this._inCookielessMode())
            persistence.refreshMetaIdentifiersBeforeCapture()
            const metaIdentifiers = META_IDENTIFIER_CHANNELS.map((channel) => {
                const property = channel.property
                const hasOptionValue = !!options?.$set && property in options.$set
                const hasProvided = hasOptionValue || (!!propertySet && property in propertySet)
                const update = updateMetaIdentifier(
                    persistence,
                    channel,
                    hasOptionValue ? options?.$set?.[property] : propertySet?.[property],
                    hasProvided,
                    propertyUnset.indexOf(property) !== -1 || optionUnset.indexOf(property) !== -1,
                    canReadMetaCookie,
                    campaignParams?.fbclid
                )
                if (
                    update &&
                    data.properties.$process_person_profile === true &&
                    update.pending &&
                    !hasProvided &&
                    !shouldSendMinimalFlagCalledEvent
                ) {
                    // An explicit person property supplied by the caller wins over the SDK-derived value.
                    data.$set = { [property]: update.value, ...data.$set }
                }
                return { channel, update }
            })

            return {
                data,
                systemTime,
                timestamp,
                flagEventCapture,
                minimalFlagCalledEventsKeep,
                shouldSendMinimalFlagCalledEvent,
                metaIdentifiers,
            }
        })
        if (!prepared) {
            return
        }
        let { data } = prepared
        const {
            systemTime,
            timestamp,
            flagEventCapture,
            minimalFlagCalledEventsKeep,
            shouldSendMinimalFlagCalledEvent,
            metaIdentifiers,
        } = prepared
        const unsetProperties = options?.$unset
        if (unsetProperties) {
            data.$unset = unsetProperties
        }
        // $groupidentify doesn't process person $set_once on the server, so don't mark
        // initial person props as sent. This ensures they're included with subsequent
        // $identify calls.
        const markSetOnceAsSent = event_name !== EVENT_GROUPIDENTIFY
        // $identify should always include initial props because it creates/merges persons
        // and may be processed before earlier anonymous events on the server
        const forceIncludeInitialProps = event_name === EVENT_IDENTIFY
        // Minimal flag-called events must not carry $set_once. Skipping the calculation (rather
        // than dropping its result) avoids marking the initial person props as sent, so they
        // still go out with the next full event.
        const setOnceProperties =
            shouldSendMinimalFlagCalledEvent ||
            (capturedProperties && data.properties.$process_person_profile === false)
                ? undefined
                : this._calculate_set_once_properties(options?.$set_once, markSetOnceAsSent, forceIncludeInitialProps)
        if (setOnceProperties) {
            data.$set_once = setOnceProperties
        }

        if (!options?._noTruncate) {
            data = _copyAndTruncateStrings(data, this.config.properties_string_max_length)
        }
        data.timestamp = timestamp
        if (!isUndefined(options?.timestamp)) {
            data.properties['$event_time_override_provided'] = true
            data.properties['$event_time_override_system_time'] = systemTime
        }

        // before_send runs after this filter and may deliberately re-add stripped properties;
        // the SDK itself must not enrich beyond allowlisted keys past this point.
        if (shouldSendMinimalFlagCalledEvent) {
            // A config version 2 call also keeps its attribution. A config version 1 call keeps the
            // shared allowlist alone, even when a super property is named like the attribution.
            const keptKeys = FLAG_CALLED_TRANSPORT_PROPERTY_KEYS.concat(minimalFlagCalledEventsKeep)
            data.properties = minimizeFlagCalledEventProperties(
                data.properties,
                flagEventCapture ? keptKeys.concat(flagEventCapture.keep) : keptKeys
            )
        }

        if (event_name === SurveyEventName.DISMISSED || event_name === SurveyEventName.SENT) {
            const surveyId = properties?.[SurveyEventProperties.SURVEY_ID]
            const surveyIteration = properties?.[SurveyEventProperties.SURVEY_ITERATION]
            setSurveySeenOnLocalStorage({ id: surveyId, current_iteration: surveyIteration })
            data.$set = {
                ...data.$set,
                [getSurveyInteractionProperty(
                    { id: surveyId, current_iteration: surveyIteration },
                    event_name === SurveyEventName.SENT ? 'responded' : 'dismissed'
                )]: true,
            }
        } else if (event_name === SurveyEventName.SHOWN) {
            data.$set = {
                ...data.$set,
                [SurveyEventProperties.SURVEY_LAST_SEEN_DATE]: new Date().toISOString(),
            }
        }

        // Top-level $set overriding values from the one from properties is taken from the plugin-server normalizeEvent
        // This doesn't handle $set_once, because posthog-people doesn't either
        const finalSet = { ...data.properties['$set'], ...data['$set'] }
        // A $set that repeats on every event, such as a pending $fbc or $fbp, must not reload flags on every event.
        const storedPersonProperties = this.persistence.get_property(STORED_PERSON_PROPERTIES_KEY) || {}
        if (Object.keys(finalSet).some((key) => storedPersonProperties[key] !== finalSet[key])) {
            this.setPersonPropertiesForFlags(finalSet)
        }

        if (!isNullish(this.config.before_send)) {
            // A hook that throws is a failed capture of a flag event, not a discard.
            const beforeSendResult = this._runBeforeSend(data, flagEventCapture?.failed)
            if (!beforeSendResult) {
                return
            } else {
                data = beforeSendResult
                // codeql[js/insecure-randomness] Event UUIDs are identifiers for deduplication, not secrets.
                data.uuid = getEventUuid(data.uuid, uuidv7)
            }
        }

        if (event_name === '$$heatmap' && this.heatmaps?.filterHeatmapEvent) {
            const filteredHeatmap = this.heatmaps.filterHeatmapEvent(data)
            if (!filteredHeatmap) {
                return
            }
            data = filteredHeatmap
        }

        if (
            this.sessionRecording &&
            !this.sessionRecording.isReplayOff &&
            !this._replayDebugPropertiesPaused &&
            isReplayDebugEvent(event_name)
        ) {
            this._replayDebugPropertiesPaused = true
            setTimeout(() => (this._replayDebugPropertiesPaused = false), REPLAY_DEBUG_PROPERTIES_INTERVAL_MS)
        }

        const metaIdentifiersToConfirm: SentMetaIdentifier[] = []
        metaIdentifiers.forEach(({ channel, update }) => {
            const finalValue =
                data.$set?.[channel.property] ??
                (isObject(data.properties?.$set) ? data.properties.$set[channel.property] : undefined)
            if (update?.pending && finalValue === update.value) {
                metaIdentifiersToConfirm.push({ channel, value: update.value })
            }
        })

        this._internalEventEmitter.emit('eventCaptured', data)

        const url = options?._url ?? this.requestRouter.endpointFor('api', this.analyticsDefaultEndpoint)
        const isSessionRecording = options?._batchKey === 'recordings' || /\/s\/(?:\?|$)/.test(url)
        const requestOptions: QueuedRequestWithOptions = {
            method: 'POST',
            url,
            data,
            compression: 'best-available',
            preferSyncCompression: options?.send_instantly,
            timestampMode: isSessionRecording ? 'body' : 'capture-body',
            batchKey: options?._batchKey,
            ...(isSessionRecording && data.properties?.$session_id
                ? {
                      batchGroup:
                          data.properties.$session_id +
                          (data.properties.$window_id ? `-${data.properties.$window_id}` : ''),
                  }
                : {}),
            ...(options?.transport ? { transport: options.transport } : {}),
            ...(metaIdentifiersToConfirm.length
                ? {
                      fireCallbackOnDrop: true,
                      callback: (response) => {
                          if (response.statusCode >= 200 && response.statusCode < 300) {
                              markMetaIdentifiersDelivered(this.persistence, metaIdentifiersToConfirm)
                          }
                      },
                  }
                : {}),
        }

        // NB an options object without a `_batchKey` also skips the queue, so most calls that pass
        // options are unbatched already and `send_instantly` changes nothing for them
        if (this.config.request_batching && (!options || options?._batchKey) && !options?.send_instantly) {
            this._requestQueue.enqueue(requestOptions)
        } else {
            let transportOverride: QueuedRequestWithOptions['transport']
            // Keep the automatic beacon choice out of queued retries, which may run after a bfcache restore.
            if (
                !requestOptions.transport &&
                !requestOptions.callback &&
                isEmptyObject(this.config.request_headers ?? {}) &&
                this._isPageUnloading
            ) {
                transportOverride = 'sendBeacon'
            }
            this._send_retriable_request(requestOptions, transportOverride)
        }

        // Consent can be granted without opt_in_capturing(), for example in another tab or by a consent manager cookie.
        // Sending after this event keeps its rate limit token, and applies any identity change it picked up first.
        this.featureFlags?.sendFlagCallsPendingCapture()

        return data
    }

    _addCaptureHook(callback: (eventName: string, eventPayload?: CaptureResult) => void): () => void {
        return this.on('eventCaptured', (data) => callback(data.event, data))
    }

    /**
     * Returns an installed browser extension by its typed stable name.
     *
     * @internal
     */
    getExtension<T extends BrowserCommonExtension>(token: ExtensionToken<T>): T | undefined
    /**
     * Returns an installed browser extension by its stable name.
     *
     * @internal
     */
    getExtension<T extends BrowserCommonExtension = BrowserCommonExtension>(name: string): T | undefined
    getExtension<T extends BrowserCommonExtension = BrowserCommonExtension>(name: string): T | undefined {
        return this._browserClientAdapter?.getExtension<T>(name)
    }

    _getBrowserClientAdapter(): BrowserClientAdapter {
        return (this._browserClientAdapter ??= new BrowserClientAdapter(this))
    }

    _registerExtensionEventProperties(producer: () => Record<string, unknown>): () => void {
        this._extensionEventPropertyProducers.push(producer)
        let active = true
        return () => {
            if (!active) {
                return
            }
            active = false
            const index = this._extensionEventPropertyProducers.indexOf(producer)
            if (index !== -1) {
                this._extensionEventPropertyProducers.splice(index, 1)
            }
        }
    }

    private _processCookieIdentityChange(reloadFeatureFlags: boolean = true): boolean {
        if (!this.persistence?.consumeCookieIdentityChange()) {
            return false
        }

        this._processIdentityChange(reloadFeatureFlags)
        return true
    }

    private _processIdentityChange(reloadFeatureFlags: boolean = true): void {
        this._cachedPersonProperties = null
        if (this.persistence?.get_property(USER_STATE) === USER_STATE_ANONYMOUS) {
            // Persistent event properties, including groups, are cleared while
            // reconciling the reset snapshot. Clear the separate session store
            // here before assembling an event under the anonymous identity.
            this.sessionPersistence?.clear()
            this.exceptionObserver?.reset()
            this._sessionRegisteredPropKeys.clear()
            this._persistSessionRegisteredPropKeys()
        }
        this.featureFlags?.reset()
        if (reloadFeatureFlags) {
            this.reloadFeatureFlags()
        }
    }

    /**
     * This method is used internally to calculate the event properties before sending it to PostHog. It can also be
     * used by integrations (e.g. Segment) to enrich events with PostHog properties before sending them to Segment,
     * which is required for some PostHog products to work correctly. (e.g. to have a correct $session_id property).
     *
     * @param {String} eventName The name of the event. This can be anything the user does - 'Button Click', 'Sign Up', '$pageview', etc.
     * @param {Object} eventProperties The properties to include with the event.
     * @param {Date} [timestamp] The timestamp of the event, e.g. for calculating time on page. If not set, it'll automatically be set to the current time.
     * @param {String} [uuid] The uuid of the event, e.g. for storing the $pageview ID.
     * @param {Boolean} [readOnly] Set this if you do not intend to actually send the event, and therefore do not want to update internal state e.g. session timeout
     *
     * @internal
     */
    public calculateEventProperties(
        eventName: string,
        eventProperties: Properties,
        timestamp?: Date,
        uuid?: string,
        readOnly?: boolean
    ): Properties {
        return this._calculateEventProperties(eventName, eventProperties, timestamp, uuid, readOnly, false)
    }

    private _calculateEventProperties(
        eventName: string,
        eventProperties: Properties,
        timestamp?: Date,
        uuid?: string,
        readOnly?: boolean,
        skipCookieSync: boolean = false
    ): Properties {
        timestamp = timestamp || new Date()
        if (!this.persistence || !this.sessionPersistence) {
            return eventProperties
        }

        this._syncCookielessIdentity()

        // Cookies do not emit cross-origin storage events. Reconcile before
        // reading any event properties so already-open sibling subdomains pick
        // up identify/reset changes, including for replay snapshot events.
        if (!skipCookieSync) {
            this.persistence.syncCookieProperties()
            this._processCookieIdentityChange()
        }

        // set defaults
        const startTimestamp = readOnly ? undefined : this.persistence.remove_event_timer(eventName)
        let properties = { ...eventProperties }
        properties['token'] = this.config.token
        properties['$config_defaults'] = this.config.defaults === 'latest' ? LATEST_DEFAULTS_DATE : this.config.defaults

        if (this._inCookielessMode()) {
            // Set a flag to tell the plugin server to use cookieless server hash mode
            properties[COOKIELESS_MODE_FLAG_PROPERTY] = true
        }

        if (eventName === '$snapshot') {
            const persistenceProps = { ...this.persistence.properties(), ...this.sessionPersistence.properties() }
            properties['distinct_id'] = persistenceProps.distinct_id
            if (
                // we spotted one customer that was managing to send `false` for ~9k events a day
                !(isString(properties['distinct_id']) || isNumber(properties['distinct_id'])) ||
                isEmptyString(properties['distinct_id'])
            ) {
                logger.error('Invalid distinct_id for replay event. This indicates a bug in your implementation')
            }
            return properties
        }

        const infoProperties = getEventProperties(
            this.config.mask_personal_data_properties,
            this.config.custom_personal_data_properties,
            this.config.detect_google_search_app,
            this.config.disable_capture_url_hashes
        )

        if (this.sessionManager) {
            const { sessionId, windowId } = this.sessionManager.checkAndGetSessionAndWindowId(
                readOnly,
                timestamp.getTime(),
                true
            )
            properties['$session_id'] = sessionId
            properties['$window_id'] = windowId
        }
        if (this.sessionPropsManager) {
            extend(properties, this.sessionPropsManager.getSessionProps())
        }

        let retryQueueSize: number | undefined
        try {
            if (this.sessionRecording) {
                const replayProperties = this.sessionRecording.sdkDebugProperties
                const includeDebugProperties = !this._replayDebugPropertiesPaused && isReplayDebugEvent(eventName)
                for (const key in replayProperties) {
                    if (includeDebugProperties || includes(REQUIRED_REPLAY_PROPERTIES, key)) {
                        properties[key] = replayProperties[key]
                    }
                }
            }
            retryQueueSize = this._retryQueue?.length
        } catch (e: any) {
            properties['$sdk_debug_error_capturing_properties'] = String(e)
        }

        if (this.requestRouter.region === RequestRouterRegion.CUSTOM) {
            properties['$lib_custom_api_host'] = this.config.api_host
        }

        let pageviewProperties: Record<string, any>
        if (eventName === EVENT_PAGEVIEW && !readOnly) {
            pageviewProperties = this.pageViewManager.doPageView(timestamp, uuid)
        } else if (eventName === EVENT_PAGELEAVE && !readOnly) {
            pageviewProperties = this.pageViewManager.doPageLeave(timestamp)
        } else {
            pageviewProperties = this.pageViewManager.doEvent()
        }
        properties = extend(properties, pageviewProperties)

        if (eventName === EVENT_PAGEVIEW && document) {
            properties['title'] = document.title
        }

        // set $duration if time_event was previously called for this event
        if (!isUndefined(startTimestamp)) {
            const duration_in_ms = timestamp.getTime() - startTimestamp
            properties['$duration'] = parseFloat((duration_in_ms / 1000).toFixed(3))
        }

        // this is only added when this.config.opt_out_useragent_filter is true,
        // or it would always add "browser"
        if (userAgent && this.config.opt_out_useragent_filter) {
            properties['$browser_type'] = this._is_bot() ? 'bot' : 'browser'
        }

        // note: extend writes to the first object, so lets make sure we
        // don't write to the persistence properties object and info
        // properties object by passing in a new object

        // $referrer / $referring_domain are written to the sessionPersistence from document.referrer
        // on every capture, and sessionPersistence is merged after the regular persistence below, so
        // they normally win. When the user has explicitly set one of these via posthog.register()
        // (which writes to the regular persistence), let that value win instead. Resolve the
        // precedence per property so a single registered key does not suppress the other, and a
        // stale session value cannot shadow the registered one. Without this an SPA or iframe
        // reports document.referrer (the iframe's own origin) rather than the registered value.
        const persistenceProperties = this.persistence.properties()
        const sessionPersistenceProperties = this.sessionPersistence.properties()
        const eventGroups = properties['$groups']
        const persistenceGroups = persistenceProperties['$groups']
        // An explicit empty object keeps its existing meaning: omit registered groups for this event.
        if (isObject(eventGroups) && !isEmptyObject(eventGroups)) {
            properties['$groups'] = {
                ...(isObject(persistenceGroups) ? persistenceGroups : {}),
                ...eventGroups,
            }
        }
        each(['$referrer', '$referring_domain'], (referrerKey) => {
            if (referrerKey in persistenceProperties) {
                delete sessionPersistenceProperties[referrerKey]
            }
        })

        const dynamicProperties: Properties = {}
        if (this._extensionEventPropertyProducers.length > 0) {
            for (const producer of this._extensionEventPropertyProducers.slice()) {
                try {
                    extend(dynamicProperties, producer() as Properties)
                } catch (error) {
                    logger.error('Failed to produce browser extension event properties', error)
                }
            }
        }

        // update properties with pageview info and super-properties
        properties = extend({}, infoProperties, persistenceProperties, sessionPersistenceProperties, {
            ...dynamicProperties,
            ...properties,
        })

        // SDK-owned and only sent while requests wait to be retried, so a registered or caller value
        // can't make an empty retry queue look backed up.
        if (retryQueueSize) {
            properties['$sdk_debug_retry_queue_size'] = retryQueueSize
        } else {
            delete properties['$sdk_debug_retry_queue_size']
        }

        properties['$is_identified'] = this._isIdentified()

        if (isArray(this.config.property_denylist)) {
            each(this.config.property_denylist, function (denylisted_prop) {
                delete properties[denylisted_prop]
            })
        } else {
            logger.error(
                DENYLIST_INVALID +
                    this.config.property_denylist +
                    ' or property_blacklist config: ' +
                    this.config.property_blacklist
            )
        }

        const sanitize_properties = this.config.sanitize_properties
        if (sanitize_properties) {
            logger.error(SANITIZE_DEPRECATED)
            properties = withoutRawCookieCache(() => sanitize_properties(properties, eventName))
        }

        // add person processing flag as very last step, so it cannot be overridden
        const hasPersonProcessing = this._hasPersonProcessing()
        properties['$process_person_profile'] = hasPersonProcessing
        // if the event has person processing, ensure that all future events will too, even if the setting changes
        if (hasPersonProcessing && !readOnly) {
            this._requirePersonProcessing('_calculate_event_properties')
        }

        return properties
    }

    /** @deprecated - deprecated in 1.241.0, use `calculateEventProperties` instead  */
    _calculate_event_properties = this.calculateEventProperties.bind(this)

    /**
     * Add additional set_once properties to the event when creating a person profile. This allows us to create the
     * profile with mostly-accurate properties, despite earlier events not setting them. We do this by storing them in
     * persistence.
     * @param dataSetOnce
     * @param markAsSent - if true, marks the properties as sent so they won't be included in future events.
     *                     Set to false for events like $groupidentify where the server doesn't process person props.
     * @param forceIncludeInitialProps - if true, include initial person props even if they've already been sent.
     *                                   Used for $identify which creates/merges persons and may be processed out of order.
     */
    _calculate_set_once_properties(
        dataSetOnce?: Properties,
        markAsSent: boolean = true,
        forceIncludeInitialProps: boolean = false
    ): Properties | undefined {
        if (!this.persistence || !this._hasPersonProcessing()) {
            return dataSetOnce
        }

        if (this._personProcessingSetOncePropertiesSent && !forceIncludeInitialProps) {
            // We only need to send these properties once. Sending them with later events would be redundant and would
            // just require extra work on the server to process them.
            return dataSetOnce
        }
        // if we're an identified person, send initial params with every event
        const initialProps = this.persistence.get_initial_props()
        const sessionProps = this.sessionPropsManager?.getSetOnceProps()
        let setOnceProperties = extend({}, initialProps, sessionProps || {}, dataSetOnce || {})
        const sanitize_properties = this.config.sanitize_properties
        if (sanitize_properties) {
            logger.error(SANITIZE_DEPRECATED)
            setOnceProperties = sanitize_properties(setOnceProperties, '$set_once')
        }
        if (markAsSent) {
            this._personProcessingSetOncePropertiesSent = true
        }
        if (isEmptyObject(setOnceProperties)) {
            return undefined
        }
        return setOnceProperties
    }

    /**
     * Registers super properties that are included with all events.
     *
     * @remarks
     * Super properties are stored in persistence and automatically added to every event you capture.
     * These values will overwrite any existing super properties with the same keys.
     *
     * @example
     * ```js
     * // register a single property
     * posthog.register({ plan: 'premium' })
     * ```
     *
     * {@label Capture}
     *
     * @example
     * ```js
     * // register multiple properties
     * posthog.register({
     *     email: 'user@example.com',
     *     account_type: 'business',
     *     signup_date: '2023-01-15'
     * })
     * ```
     *
     * @example
     * ```js
     * // register with custom expiration
     * posthog.register({ campaign: 'summer_sale' }, 7) // expires in 7 days
     * ```
     *
     * @public
     *
     * @param {Object} properties properties to store about the user
     * @param {Number} [days] How many days since the user's last visit to store the super properties
     */
    register(properties: Properties, days?: number): void {
        this.persistence?.register(properties, days)
    }

    /**
     * Registers super properties only if they haven't been set before.
     *
     * @remarks
     * Unlike `register()`, this method will not overwrite existing super properties.
     * Use this for properties that should only be set once, like signup date or initial referrer.
     *
     * {@label Capture}
     *
     * @example
     * ```js
     * // register once-only properties
     * posthog.register_once({
     *     first_login_date: new Date().toISOString(),
     *     initial_referrer: document.referrer
     * })
     * ```
     *
     * @example
     * ```js
     * // override existing value if it matches default
     * posthog.register_once(
     *     { user_type: 'premium' },
     *     'unknown'  // overwrite if current value is 'unknown'
     * )
     * ```
     *
     * @public
     *
     * @param {Object} properties An associative array of properties to store about the user
     * @param {*} [default_value] Value to override if already set in super properties (ex: 'False') Default: 'None'
     * @param {Number} [days] How many days since the users last visit to store the super properties
     */
    register_once(properties: Properties, default_value?: Property, days?: number): void {
        this.persistence?.register_once(properties, default_value, days)
    }

    /**
     * Registers super properties for the current session only.
     *
     * @remarks
     * Session super properties are automatically added to all events during the current browser session.
     * Unlike regular super properties, these are cleared when the session ends and are stored in sessionStorage.
     *
     * {@label Capture}
     *
     * @example
     * ```js
     * // register session-specific properties
     * posthog.register_for_session({
     *     current_page_type: 'checkout',
     *     ab_test_variant: 'control'
     * })
     * ```
     *
     * @example
     * ```js
     * // register properties for user flow tracking
     * posthog.register_for_session({
     *     selected_plan: 'pro',
     *     completed_steps: 3,
     *     flow_id: 'signup_flow_v2'
     * })
     * ```
     *
     * @public
     *
     * @param {Object} properties An associative array of properties to store about the user
     */
    register_for_session(properties: Properties): void {
        this.persistence?.syncCookieProperties()
        this._processCookieIdentityChange()
        const propsSaved = this.sessionPersistence?.register(properties)
        const trackedKeyCount = this._sessionRegisteredPropKeys.size
        Object.keys(properties).forEach((key) => this._sessionRegisteredPropKeys.add(key))
        // rewritten with every props save or after a failed write, so a lost key list is restored, and skipped otherwise
        if (
            propsSaved ||
            this._sessionRegisteredPropKeysUnsaved ||
            this._sessionRegisteredPropKeys.size !== trackedKeyCount
        ) {
            this._persistSessionRegisteredPropKeys()
        }
    }

    /**
     * Removes a super property from persistent storage.
     *
     * @remarks
     * This will stop the property from being automatically included in future events.
     * The property will be permanently removed from the user's profile.
     *
     * {@label Capture}
     *
     * @example
     * ```js
     * // remove a super property
     * posthog.unregister('plan_type')
     * ```
     *
     * @public
     *
     * @param {String} property The name of the super property to remove
     */
    unregister(property: string): void {
        this.persistence?.unregister(property)
    }

    /**
     * Removes a session super property from the current session.
     *
     * @remarks
     * This will stop the property from being automatically included in future events for this session.
     * The property is removed from sessionStorage.
     *
     * {@label Capture}
     *
     * @example
     * ```js
     * // remove a session property
     * posthog.unregister_for_session('current_flow')
     * ```
     *
     * @public
     *
     * @param {String} property The name of the session super property to remove
     */
    unregister_for_session(property: string): void {
        this.sessionPersistence?.unregister(property)
        this._sessionRegisteredPropKeys.delete(property)
        this._persistSessionRegisteredPropKeys()
    }

    _register_single(prop: string, value: Property) {
        this.register({ [prop]: value })
    }

    _clearSessionRegisteredProps(): void {
        this._sessionRegisteredPropKeys.forEach((property) => {
            this.sessionPersistence?.unregister(property)
        })
        this._sessionRegisteredPropKeys.clear()
        this._persistSessionRegisteredPropKeys()
    }

    _persistSessionRegisteredPropKeys(): void {
        this._sessionRegisteredPropKeysUnsaved = false
        if (!this._sessionRegisteredPropertiesStorageKey) {
            return
        }

        if (
            this.config.persistence === 'memory' ||
            this.sessionPersistence?._disabled ||
            !sessionStore._is_supported()
        ) {
            sessionStore._remove(this._sessionRegisteredPropertiesStorageKey)
            return
        }

        const registeredProperties: string[] = []
        this._sessionRegisteredPropKeys.forEach((property) => registeredProperties.push(property))
        if (registeredProperties.length > 0) {
            this._sessionRegisteredPropKeysUnsaved = !sessionStore._set(
                this._sessionRegisteredPropertiesStorageKey,
                registeredProperties
            )
        } else {
            sessionStore._remove(this._sessionRegisteredPropertiesStorageKey)
        }
    }

    /**
     * Gets the value of a feature flag for the current user.
     *
     * @remarks
     * Returns the feature flag value which can be a boolean, string, or undefined.
     * Supports multivariate flags that can return custom string values. An evaluated boolean flag
     * returns `true` or `false`; `undefined` means no current evaluation is available for the key.
     * Globally inactive flags are omitted from the remote `/flags` response, so after that response
     * loads they are unavailable rather than represented by a `false` result.
     *
     * {@label Feature flags}
     *
     * @example
     * ```js
     * // check boolean flag
     * if (posthog.getFeatureFlag('new-feature')) {
     *     // show new feature
     * }
     * ```
     *
     * @example
     * ```js
     * // check multivariate flag
     * const variant = posthog.getFeatureFlag('button-color')
     * if (variant === 'red') {
     *     // show red button
     * }
     * ```
     *
     * @public
     *
     * @param {string} key Key of the feature flag.
     * @param {FeatureFlagOptions} [options] Optional lookup settings. If `{ send_event: false }`, we won't send a `$feature_flag_called` event to PostHog, or the `$experiment_exposure` event of a config version 2 experiment split. If `{ fresh: true }`, we won't return cached values from localStorage - only values loaded from the server.
     * @returns {boolean | string | undefined} The feature flag value, or undefined if the flag is unavailable.
     */
    getFeatureFlag(key: string, options?: FeatureFlagOptions): boolean | string | undefined {
        this._reconcileCrossTabOptOut()
        return this.featureFlags?.getFeatureFlag(key, options)
    }

    /**
     * Get feature flag payload value matching key for user (supports multivariate flags).
     *
     * {@label Feature flags}
     *
     * @example
     * ```js
     * const betaFeature = posthog.getFeatureFlagResult('beta-feature')
     * if (betaFeature?.variant === 'some-value') {
     *      const someValue = betaFeature?.payload
     *      // do something
     * }
     * ```
     *
     * @public
     *
     * @deprecated Use `getFeatureFlagResult()` instead
     *
     * @param {string} key Key of the feature flag.
     * @returns {JsonType} The feature flag payload.
     */
    getFeatureFlagPayload(key: string): JsonType {
        return this.featureFlags?.getFeatureFlagPayload(key)
    }

    /**
     * Get a feature flag evaluation result including both the flag value and payload.
     *
     * A result with `enabled: false` is a conclusive off evaluation. `undefined` means no current
     * evaluation is available for the key. This includes globally inactive flags, which are omitted
     * from the remote `/flags` response.
     *
     * By default, this method emits the `$feature_flag_called` event, and also `$experiment_exposure` when a
     * config version 2 experiment split supplies the value.
     *
     * {@label Feature flags}
     *
     * @example
     * ```js
     * const result = posthog.getFeatureFlagResult('my-flag')
     * if (result?.enabled) {
     *     console.log('Flag is enabled with payload:', result.payload)
     * }
     * ```
     *
     * @example
     * ```js
     * // multivariate flag
     * const result = posthog.getFeatureFlagResult('button-color')
     * if (result?.variant === 'red') {
     *     showRedButton(result.payload)
     * }
     * ```
     *
     * @public
     *
     * @param {string} key Key of the feature flag.
     * @param {Object} [options] Options for the feature flag lookup.
     * @param {boolean} [options.send_event=true] If false, won't send the $feature_flag_called or $experiment_exposure event.
     * @param {boolean} [options.fresh=false] If true, won't return cached values from localStorage - only values loaded from the server.
     * @returns {FeatureFlagResult | undefined} The feature flag result including key, enabled, variant, and payload.
     */
    getFeatureFlagResult(key: string, options?: FeatureFlagOptions): FeatureFlagResult | undefined {
        this._reconcileCrossTabOptOut()
        return this.featureFlags?.getFeatureFlagResult(key, options)
    }

    /**
     * Returns all currently cached feature flags as `FeatureFlagResult`s. This is a synchronous read of
     * the flags from the last load (no network request); call `reloadFeatureFlags()` first to refresh.
     * Conclusive off evaluations are included with `enabled: false`; keys omitted from the response,
     * including globally inactive flags, are absent. Unlike `getFeatureFlag()`, this method does not
     * send a `$feature_flag_called` event.
     *
     * @returns {FeatureFlagResult[]} All loaded flags, or an empty array if none are loaded.
     */
    getAllFeatureFlags(): FeatureFlagResult[] {
        return this.featureFlags?.getAllFeatureFlags() ?? []
    }

    /**
     * Checks if a feature flag is enabled for the current user.
     *
     * @remarks
     * Returns `true` or `false` when the flag has an evaluation value. A `false` result means the
     * value evaluated off; it does not mean the SDK observed the flag's global active setting.
     * Returns `undefined` when no current evaluation is available, unless `defaultValue` is given.
     * Globally inactive flags are omitted from the remote `/flags` response and therefore have no
     * value. This is a convenience method that treats any truthy value as enabled.
     *
     * {@label Feature flags}
     *
     * @example
     * ```js
     * // simple feature flag check
     * if (posthog.isFeatureEnabled('new-checkout')) {
     *     showNewCheckout()
     * }
     * ```
     *
     * @example
     * ```js
     * // disable event tracking
     * if (posthog.isFeatureEnabled('feature', { send_event: false })) {
     *     // flag checked without sending $feature_flag_called event
     * }
     * ```
     *
     * @public
     *
     * @param {string} key Key of the feature flag.
     * @param {IsFeatureEnabledOptions} [options] Optional lookup settings. If `{ send_event: false }`, we won't send a `$feature_flag_called` event to PostHog, or the `$experiment_exposure` event of a config version 2 experiment split. If `{ fresh: true }`, we won't return cached values from localStorage - only values loaded from the server. If `{ defaultValue: false }`, we return that value instead of undefined when the flag has no value.
     * @returns {boolean | undefined} Whether the feature flag is enabled; when the flag has no value, defaultValue if given, otherwise undefined.
     */
    isFeatureEnabled(key: string, options: IsFeatureEnabledOptions & { defaultValue: boolean }): boolean
    isFeatureEnabled(key: string, options?: IsFeatureEnabledOptions): boolean | undefined
    isFeatureEnabled(key: string, options?: IsFeatureEnabledOptions): boolean | undefined {
        this._reconcileCrossTabOptOut()
        return this.featureFlags?.isFeatureEnabled(key, options) ?? options?.defaultValue
    }

    /**
     * Feature flag values are cached. If something has changed with your user and you'd like to refetch their flag values, call this method.
     *
     * {@label Feature flags}
     *
     * @example
     * ```js
     * posthog.reloadFeatureFlags()
     * ```
     *
     * @public
     */
    reloadFeatureFlags(): void {
        this.featureFlags?.reloadFeatureFlags()
    }

    /**
     * Manually update feature flag values without making a network request.
     *
     * This is useful when you have feature flag values from an external source
     * (e.g., server-side evaluation, edge middleware) and want to inject them
     * into the client SDK.
     *
     * {@label Feature flags}
     *
     * @example
     * ```js
     * // Replace all flags with server-evaluated values
     * posthog.updateFlags({
     *   'my-flag': true,
     *   'my-experiment': 'variant-a'
     * })
     *
     * // Merge with existing flags (update only specified flags)
     * posthog.updateFlags(
     *   { 'my-flag': true },
     *   undefined,
     *   { merge: true }
     * )
     *
     * // With payloads
     * posthog.updateFlags(
     *   { 'my-flag': true },
     *   { 'my-flag': { some: 'data' } }
     * )
     * ```
     *
     * @param flags - An object mapping flag keys to their values (boolean or string variant)
     * @param payloads - Optional object mapping flag keys to their JSON payloads
     * @param options - Optional settings. Use `{ merge: true }` to merge with existing flags instead of replacing.
     * @public
     */
    updateFlags(
        flags: Record<string, boolean | string>,
        payloads?: Record<string, JsonType>,
        options?: { merge?: boolean }
    ): void {
        this.featureFlags?.updateFlags(flags, payloads, options)
    }

    /**
     * Opt the user in or out of an early access feature. [Learn more in the docs](/docs/feature-flags/early-access-feature-management#option-2-custom-implementation)
     *
     * {@label Feature flags}
     *
     * @example
     * ```js
     * // Opt in to an early access feature
     * posthog.updateEarlyAccessFeatureEnrollment('beta-feature', true)
     *
     * // Opt out
     * posthog.updateEarlyAccessFeatureEnrollment('beta-feature', false)
     * ```
     *
     * @public
     *
     * @param {String} key The key of the feature flag to update.
     * @param {Boolean} isEnrolled Whether the user is enrolled in the feature.
     * @param {String} [stage] The stage of the feature flag to update.
     */
    updateEarlyAccessFeatureEnrollment(key: string, isEnrolled: boolean, stage?: string): void {
        this.featureFlags?.updateEarlyAccessFeatureEnrollment(key, isEnrolled, stage)
    }

    /**
     * Get the list of early access features. To check enrollment status, use `isFeatureEnabled`. [Learn more in the docs](/docs/feature-flags/early-access-feature-management#option-2-custom-implementation)
     *
     * {@label Feature flags}
     *
     * @example
     * ```js
     * posthog.getEarlyAccessFeatures((features) => {
     *     const betaFeatures = features.filter((feature) => feature.stage === 'beta')
     *     console.log(betaFeatures)
     * }, true, ['concept', 'beta'])
     * ```
     *
     * @public
     *
     * @param {Function} callback The callback function will be called when the early access features are loaded.
     * @param {Boolean} [force_reload] Whether to force a reload of the early access features.
     * @param {String[]} [stages] The stages of the early access features to load.
     */
    getEarlyAccessFeatures(
        callback: EarlyAccessFeatureCallback,
        force_reload = false,
        stages?: EarlyAccessFeatureStage[]
    ): void {
        return this.featureFlags?.getEarlyAccessFeatures(callback, force_reload, stages)
    }

    /**
     * Exposes a set of events that PostHog will emit.
     * e.g. `eventCaptured` is emitted immediately before trying to send an event
     *
     * Unlike  `onFeatureFlags` and `onSessionId` these are not called when the
     * listener is registered, the first callback will be the next event
     * _after_ registering a listener
     *
     * Available events:
     * - `eventCaptured`: Emitted immediately before trying to send an event
     * - `featureFlagsReloading`: Emitted when feature flags are being reloaded (e.g. after `identify()`, `group()`, or `reloadFeatureFlags()`)
     *
     * {@label Capture}
     *
     * @example
     * ```js
     * posthog.on('eventCaptured', (event) => {
     *   console.log(event)
     * })
     * ```
     *
     * @example
     * ```js
     * // Track when feature flags are reloading to show a loading state
     * posthog.on('featureFlagsReloading', () => {
     *   console.log('Feature flags are being reloaded...')
     * })
     * ```
     *
     * @public
     *
     * @param {String} event The event to listen for.
     * @param {Function} cb The callback function to call when the event is emitted.
     * @returns {Function} A function that can be called to unsubscribe the listener.
     */
    on(event: 'eventCaptured' | 'featureFlagsReloading', cb: (...args: any[]) => void): () => void {
        return this._internalEventEmitter.on(event, cb)
    }

    /**
     * Register an event listener that runs when feature flags become available or when they change.
     * If there are flags, the listener is called immediately in addition to being called on future changes.
     * Note that this is not called only when we fetch feature flags from the server, but also when they change in the browser,
     * including when another open tab of your site stores new flags.
     * Do not call `reloadFeatureFlags()` inside this callback: each reload in one tab triggers the callback in the other tabs,
     * which can send flag requests in a loop.
     *
     * {@label Feature flags}
     *
     * @public
     *
     * @example
     * ```js
     * posthog.onFeatureFlags(function(featureFlags, featureFlagsVariants, { errorsLoading }) {
     *     // do something
     * })
     * ```
     *
     * @param callback - The callback function will be called once the feature flags are ready or when they are updated.
     *                   It'll return a list of feature flags enabled for the user, the variants,
     *                   and also a context object indicating whether we succeeded to fetch the flags or not.
     * @returns A function that can be called to unsubscribe the listener. Used by `useEffect` when the component unmounts.
     */
    onFeatureFlags(callback: FeatureFlagsCallback): () => void {
        if (!this.featureFlags) {
            callback([], {}, { errorsLoading: true })
            return () => {}
        }
        return this.featureFlags.onFeatureFlags(callback)
    }

    /**
     * Register an event listener that runs when surveys are loaded.
     *
     * Callback parameters:
     * - surveys: Survey[]: An array containing all survey objects fetched from PostHog using the getSurveys method
     * - context: { isLoaded: boolean, error?: string }: An object indicating if the surveys were loaded successfully
     *
     * {@label Surveys}
     *
     * @example
     * ```js
     * posthog.onSurveysLoaded((surveys, context) => { // do something })
     * ```
     *
     * @param {SurveyCallback} callback The callback function will be called when surveys are loaded or updated.
     * @returns A function that can be called to unsubscribe the listener.
     */
    onSurveysLoaded(callback: SurveyCallback): () => void {
        if (!this.surveys) {
            callback([], { isLoaded: false, error: SURVEYS_NOT_AVAILABLE })
            return () => {}
        }
        return this.surveys.onSurveysLoaded(callback)
    }

    /**
     * Register an event listener that runs whenever the session id or window id change.
     * If there is already a session id, the listener is called immediately in addition to being called on future changes.
     *
     * Can be used, for example, to sync the PostHog session id with a backend session.
     *
     * {@label Identification}
     *
     * @public
     *
     * @example
     * ```js
     * posthog.onSessionId(function(sessionId, windowId) { // do something })
     * ```
     *
     * @param callback - Called once a session ID is present or when it or the window ID changes.
     * @returns Unsubscribe function.
     */
    onSessionId(callback: SessionIdChangedCallback): () => void {
        return this.sessionManager?.onSessionId(callback) ?? (() => {})
    }

    /**
     * Get list of all surveys.
     *
     * {@label Surveys}
     *
     * @example
     * ```js
     * function callback(surveys, context) {
     *   // do something
     * }
     *
     * posthog.getSurveys(callback, false)
     * ```
     *
     * @public
     *
     * @param {SurveyCallback} callback Function that receives the array of surveys.
     * @param {boolean} [forceReload] Optional boolean to force an API call for updated surveys.
     */
    getSurveys(callback: SurveyCallback, forceReload = false): void {
        this.surveys
            ? this.surveys.getSurveys(callback, forceReload)
            : callback([], { isLoaded: false, error: SURVEYS_NOT_AVAILABLE })
    }

    /**
     * Get surveys that should be enabled for the current user. See [fetching surveys documentation](/docs/surveys/implementing-custom-surveys#fetching-surveys-manually) for more details.
     *
     * {@label Surveys}
     *
     * @example
     * ```js
     * posthog.getActiveMatchingSurveys((surveys) => {
     *      // do something
     * })
     * ```
     *
     * @public
     *
     * @param {SurveyCallback} callback The callback function will be called when the surveys are loaded or updated.
     * @param {boolean} [forceReload] Whether to force a reload of the surveys.
     */
    getActiveMatchingSurveys(callback: SurveyCallback, forceReload = false): void {
        this.surveys
            ? this.surveys.getActiveMatchingSurveys(callback, forceReload)
            : callback([], { isLoaded: false, error: SURVEYS_NOT_AVAILABLE })
    }

    /**
     * Register an event listener that runs when the set of active matching surveys changes.
     * The listener receives the initial matching set and updates after event/action triggers,
     * cancellation, consumption, session expiry, definitions refresh, captured pageviews,
     * feature-flag updates, marking a survey as seen, and reset. Unchanged results are suppressed.
     *
     * URL conditions are re-evaluated on captured `$pageview` events, including automatic SPA
     * pageviews when `capture_pageview` is `'history_change'`. With automatic pageviews disabled,
     * capture `$pageview` after navigation. This does not observe arbitrary DOM mutations or time
     * passing; selector, device and wait-period conditions are checked on the supported updates.
     *
     * The optional callback context distinguishes load errors from a successfully loaded empty
     * result. New subscribers receive the current snapshot without replaying earlier errors:
     * a settled unavailable state is `([], { isLoaded: false })`, while usable cached definitions
     * are evaluated normally. An initial load already in progress delivers when it resolves.
     * Recoverable load failures keep the subscription alive. Unsubscribing prevents any
     * further delivery, including callbacks from an outstanding initial request.
     *
     * {@label Surveys}
     *
     * @example
     * ```js
     * const unsubscribe = posthog.onActiveMatchingSurveysChanged((surveys) => {
     *     // respond to changes in currently matching surveys
     * })
     * ```
     *
     * @public
     *
     * @param {SurveyCallback} callback The callback to call with active matching surveys.
     * @returns A function that can be called to unsubscribe the listener.
     */
    onActiveMatchingSurveysChanged(callback: SurveyCallback): () => void {
        if (!this.surveys) {
            callback([], { isLoaded: false, error: SURVEYS_NOT_AVAILABLE })
            return () => {}
        }
        return this.surveys.onActiveMatchingSurveysChanged(callback)
    }

    /**
     * Although we recommend using popover surveys and display conditions,
     * if you want to show surveys programmatically without setting up all
     * the extra logic needed for API surveys, you can render surveys
     * programmatically with the renderSurvey method.
     *
     * This takes a survey ID and an HTML selector to render an unstyled survey.
     *
     * {@label Surveys}
     *
     * @example
     * ```js
     * posthog.renderSurvey(coolSurveyID, '#survey-container')
     * ```
     *
     * @deprecated Use displaySurvey instead - it's more complete and also supports popover surveys.
     *
     * @public
     *
     * @param {String} surveyId The ID of the survey to render.
     * @param {String} selector The selector of the HTML element to render the survey on.
     */
    renderSurvey(surveyId: string, selector: string): void {
        this.surveys?.renderSurvey(surveyId, selector)
    }

    /**
     * Display a survey programmatically as either a popover or inline element.
     *
     * @param {string} surveyId The survey ID to display.
     * @param {DisplaySurveyOptions} [options] Display configuration. Defaults to a popover that respects dashboard conditions and delays.
     *
     * @example
     * ```js
     * // Display as popover (respects all conditions defined in the dashboard)
     * posthog.displaySurvey('survey-id-123')
     * ```
     *
     * @example
     * ```js
     * // Display inline in a specific element
     * posthog.displaySurvey('survey-id-123', {
     *   displayType: DisplaySurveyType.Inline,
     *   ignoreConditions: false,
     *   ignoreDelay: false,
     *   selector: '#survey-container'
     * })
     * ```
     *
     * @example
     * ```js
     * // Force display ignoring conditions and delays
     * posthog.displaySurvey('survey-id-123', {
     *   displayType: DisplaySurveyType.Popover,
     *   ignoreConditions: true,
     *   ignoreDelay: true
     * })
     * ```
     *
     * {@label Surveys}
     */
    displaySurvey(surveyId: string, options: DisplaySurveyOptions = DEFAULT_DISPLAY_SURVEY_OPTIONS): void {
        this.surveys?.displaySurvey(surveyId, options)
    }

    /**
     * Cancels a pending survey that is waiting to be displayed (e.g., due to a popup delay).
     *
     * {@label Surveys}
     *
     * @param {string} surveyId The survey ID whose pending display should be cancelled.
     */
    cancelPendingSurvey(surveyId: string): void {
        this.surveys?.cancelPendingSurvey(surveyId)
    }

    /**
     * Checks the feature flags associated with this Survey to see if the survey can be rendered.
     * This method is deprecated because it's synchronous and won't return the correct result if surveys are not loaded.
     * Use `canRenderSurveyAsync` instead.
     *
     * {@label Surveys}
     *
     * @public
     * @deprecated
     *
     * @param surveyId The ID of the survey to check.
     * @returns A SurveyRenderReason object indicating if the survey can be rendered.
     */
    canRenderSurvey(surveyId: string): SurveyRenderReason | null {
        return (
            this.surveys?.canRenderSurvey(surveyId) ?? {
                visible: false,
                disabledReason: SURVEYS_NOT_AVAILABLE,
            }
        )
    }

    /**
     * Checks the feature flags associated with this Survey to see if the survey can be rendered.
     *
     * {@label Surveys}
     *
     * @example
     * ```js
     * posthog.canRenderSurveyAsync(surveyId).then((result) => {
     *     if (result.visible) {
     *         // Survey can be rendered
     *         console.log('Survey can be rendered')
     *     } else {
     *         // Survey cannot be rendered
     *         console.log('Survey cannot be rendered:', result.disabledReason)
     *     }
     * })
     * ```
     *
     * @public
     *
     * @param surveyId The ID of the survey to check.
     * @param forceReload If true, the survey will be reloaded from the server, Default: false
     * @returns A SurveyRenderReason object indicating if the survey can be rendered.
     */
    canRenderSurveyAsync(surveyId: string, forceReload = false): Promise<SurveyRenderReason> {
        return (
            this.surveys?.canRenderSurveyAsync(surveyId, forceReload) ??
            // oxlint-disable-next-line compat/compat
            Promise.resolve({ visible: false, disabledReason: SURVEYS_NOT_AVAILABLE })
        )
    }

    private _hasValidDistinctId(): boolean {
        const distinctId: unknown = this.get_distinct_id()
        if (isNumber(distinctId)) {
            return isFinite(distinctId)
        }
        if (!isString(distinctId) || isEmptyString(distinctId)) {
            return false
        }
        // Ingestion refuses to merge placeholder IDs, so every browser holding one shares a person forever.
        if (distinctId === COOKIELESS_SENTINEL_VALUE) {
            return this._inCookielessMode()
        }
        return !isPlaceholderDistinctId(distinctId)
    }

    private _getValidStoredDeviceId(): string | undefined {
        const deviceId: unknown = this.get_property('$device_id')
        return isString(deviceId) && !isEmptyString(deviceId) ? deviceId : undefined
    }

    private _validateIdentifyId(id: string | undefined): id is string {
        if (!id || isEmptyString(id)) {
            logger.critical('Unique user id has not been set in posthog.identify')
            return false
        }
        if (id === COOKIELESS_SENTINEL_VALUE) {
            logger.critical(
                `The string "${id}" was set in posthog.identify which indicates an error. This ID is only used as a sentinel value.`
            )
            return false
        }
        if (isPlaceholderDistinctId(id)) {
            logger.critical(
                `The string "${id}" was set in posthog.identify which indicates an error. This ID should be unique to the user and not a hardcoded string.`
            )
            return false
        }
        return true
    }

    /**
     * Associates a user with a unique identifier instead of an auto-generated ID.
     * Learn more about [identifying users](/docs/product-analytics/identify)
     *
     * {@label Identification}
     *
     * @remarks
     * By default, PostHog assigns each user a randomly generated `distinct_id`. Use this method to
     * replace that ID with your own unique identifier (like a user ID from your database).
     *
     * Under `person_profiles: 'identified_only'` (the default), calling `identify`, `alias`, `group`,
     * `setPersonProperties`, `unsetPersonProperties`, `createPersonProfile` or `setGroupPropertiesForFlags`
     * creates a person profile for the user. Calling `setPersonPropertiesForFlags` does not create a person profile.
     *
     * @example
     * ```js
     * // basic identification
     * posthog.identify('user_12345')
     * ```
     *
     * @example
     * ```js
     * // identify with user properties
     * posthog.identify('user_12345', {
     *     email: 'user@example.com',
     *     plan: 'premium'
     * })
     * ```
     *
     * @example
     * ```js
     * // identify with set and set_once properties
     * posthog.identify('user_12345',
     *     { last_login: new Date() },  // updates every time
     *     { signup_date: new Date() }  // sets only once
     * )
     * ```
     *
     * @public
     *
     * @param {String} [new_distinct_id] A non-empty string that uniquely identifies a user.
     * @param {Object} [userPropertiesToSet] Optional: An associative array of properties to store about the user. Note: For feature flag evaluations, if the same key is present in the userPropertiesToSetOnce,
     *  it will be overwritten by the value in userPropertiesToSet.
     * @param {Object} [userPropertiesToSetOnce] Optional: An associative array of properties to store about the user. If property is previously set, this does not override that value.
     */
    identify(new_distinct_id: string, userPropertiesToSet?: Properties, userPropertiesToSetOnce?: Properties): void {
        if (!this.__loaded || !this.persistence) {
            return logger.uninitializedWarning('posthog.identify')
        }
        if (isNumber(new_distinct_id)) {
            new_distinct_id = (new_distinct_id as number).toString()
            logger.warn(
                'The first argument to posthog.identify was a number, but it should be a string. It has been converted to a string.'
            )
        }

        if (!this._validateIdentifyId(new_distinct_id)) {
            return
        }

        if (!this._requirePersonProcessing('posthog.identify')) {
            return
        }

        this._syncCookielessIdentity()

        // Adopt any sibling identity first, then make this explicit identify
        // authoritative until its complete replacement cookie is published. Keep
        // the pre-sync identity so adopting the requested ID still performs the
        // normal feature-flag identity-change side effects in this tab.
        const preSyncDistinctId = this.get_distinct_id()
        const identityChangedDuringSync =
            this.persistence.syncCookieProperties() && this.get_distinct_id() !== preSyncDistinctId
        // Clean up the adopted identity before applying this call's explicit
        // person properties. Consuming it during the $identify/$set capture would
        // otherwise remove the properties that were just supplied by the caller.
        const processedCookieIdentityChange = this._processCookieIdentityChange(false)
        const cookieSyncSuppressionStarted = this.persistence._beginCookieSyncSuppression()
        let identifyCompleted = false
        try {
            const previous_distinct_id = this.get_distinct_id()
            this.register({ $user_id: new_distinct_id })

            if (!this.get_property(DEVICE_ID)) {
                // The persisted distinct id might not actually be a device id at all
                // it might be a distinct id of the user from before
                const device_id = previous_distinct_id
                this.register_once(
                    {
                        $had_persisted_distinct_id: true,
                        $device_id: device_id,
                    },
                    ''
                )
            }

            // if the previous distinct id had an alias stored, then we clear it
            if (new_distinct_id !== previous_distinct_id && new_distinct_id !== this.get_property(ALIAS_ID_KEY)) {
                this.unregister(ALIAS_ID_KEY)
                this.register({ distinct_id: new_distinct_id })
            }

            const isKnownAnonymous =
                (this.persistence.get_property(USER_STATE) || USER_STATE_ANONYMOUS) === USER_STATE_ANONYMOUS

            const identityDidChange = new_distinct_id !== previous_distinct_id
            const shouldTransitionToIdentified = !identityDidChange && isKnownAnonymous
            if (identityDidChange && !isKnownAnonymous) {
                this.sessionRecording?.discardHeldDataOnStop()
            }

            // send an $identify event any time the distinct_id is changing and the old ID is an anonymous ID
            // - logic on the server will determine whether or not to do anything with it.
            if (identityDidChange && isKnownAnonymous) {
                const identifyProperties = this.config.reuseAnonymousId
                    ? { distinct_id: new_distinct_id }
                    : { distinct_id: new_distinct_id, $anon_distinct_id: previous_distinct_id }

                this.persistence.set_property(USER_STATE, USER_STATE_IDENTIFIED)

                // Update current user properties
                this.setPersonPropertiesForFlags(
                    { $set: userPropertiesToSet || {}, $set_once: userPropertiesToSetOnce || {} },
                    false
                )

                if (this.config.cookieWinsOnConflict) {
                    // Publish the identity transition before capture so sibling
                    // subdomains never observe the old cookie during the debounce window.
                    this.persistence._publishSuppressedCookieSnapshot()
                }

                // Only remember properties that capture accepted. Caching a call that capture
                // dropped would make the caller's retry look like a duplicate and drop it too.
                if (
                    this.capture(EVENT_IDENTIFY, identifyProperties, {
                        $set: userPropertiesToSet || {},
                        $set_once: userPropertiesToSetOnce || {},
                    })
                ) {
                    this._cachedPersonProperties = getPersonPropertiesHash(
                        new_distinct_id,
                        userPropertiesToSet,
                        userPropertiesToSetOnce
                    )
                }

                // Forward the previous distinct id for default flag consistency, or clear
                // any stale handoff when reuseAnonymousId opts out of anonymous merging.
                this.featureFlags?.setAnonymousDistinctId(
                    this.config.reuseAnonymousId ? undefined : previous_distinct_id
                )
            } else if (shouldTransitionToIdentified) {
                this.persistence.set_property(USER_STATE, USER_STATE_IDENTIFIED)

                const setProperties = userPropertiesToSet || {}
                const setOnceProperties = userPropertiesToSetOnce || {}
                this.setPersonPropertiesForFlags({ $set: setProperties, $set_once: setOnceProperties }, false)
                if (this.config.cookieWinsOnConflict) {
                    this.persistence._publishSuppressedCookieSnapshot()
                }
                // This transition must create/update the person even when an identical property call was cached earlier.
                // Cache only after capture so deduplication cannot suppress the transition event.
                if (this.capture('$set', { $set: setProperties, $set_once: setOnceProperties })) {
                    this._cachedPersonProperties = getPersonPropertiesHash(
                        new_distinct_id,
                        userPropertiesToSet,
                        userPropertiesToSetOnce
                    )
                }
            } else if (userPropertiesToSet || userPropertiesToSetOnce) {
                // If the distinct_id is not changing, but we have user properties to set, we can check if they have changed
                // and if so, send a $set event

                this.setPersonProperties(userPropertiesToSet, userPropertiesToSetOnce)
            }

            // Reload active feature flags if the distinct ID changes. Clear stored flag calls because they belong to the
            // previous identity. A same-ID transition only needs a reload when the caller supplied properties that can
            // affect flag evaluation; the anonymous/identified state itself is not part of the /flags request.
            if (identityDidChange || identityChangedDuringSync || processedCookieIdentityChange) {
                this.reloadFeatureFlags()
                if (this.featureFlags) {
                    this.featureFlags.resetFlagCallReported()
                } else {
                    this.unregister(FLAG_CALL_REPORTED)
                }
            } else if (shouldTransitionToIdentified && (userPropertiesToSet || userPropertiesToSetOnce)) {
                this.reloadFeatureFlags()
            }
            identifyCompleted = true
        } finally {
            if (cookieSyncSuppressionStarted) {
                // Do not publish a partially assembled identity when a customer
                // callback or capture hook throws during identify().
                this.persistence._endCookieSyncSuppression(identifyCompleted)
            }
        }
    }

    /**
     * Sets properties on the person profile associated with the current `distinct_id`.
     * Learn more about [identifying users](/docs/product-analytics/identify)
     *
     * {@label Identification}
     *
     * @remarks
     * Updates user properties that are stored with the person profile in PostHog.
     *
     * If `person_profiles` is `identified_only` (the default) and the user is still anonymous, this creates a
     * person profile and enables person processing for that user. This is stored and stays on until `reset()`,
     * so this call and every later event from that user are processed and billed as identified events, even
     * if they never call `identify`. This is intentional, so the properties are never lost.
     *
     * To keep anonymous visitors personless, wait until you know who the user is and pass the properties to
     * `identify(distinctId, userPropertiesToSet, userPropertiesToSetOnce)`, or call this method after `identify`.
     * To target feature flags without creating a profile, use `setPersonPropertiesForFlags`.
     *
     * If `person_profiles` is set to `never`, this call is ignored.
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
     * // set properties
     * posthog.setPersonProperties(
     *     { name: 'Max Hedgehog' },  // $set properties
     *     { initial_url: '/blog' }   // $set_once properties
     * )
     * ```
     *
     * @public
     *
     * @param {Object} [userPropertiesToSet] Optional: An associative array of properties to store about the user. Note: For feature flag evaluations, if the same key is present in the userPropertiesToSetOnce,
     *  it will be overwritten by the value in userPropertiesToSet.
     * @param {Object} [userPropertiesToSetOnce] Optional: An associative array of properties to store about the user. If property is previously set, this does not override that value.
     */
    setPersonProperties(userPropertiesToSet?: Properties, userPropertiesToSetOnce?: Properties): void {
        if (!userPropertiesToSet && !userPropertiesToSetOnce) {
            return
        }

        this._reconcileCrossTabOptOut()

        if (!this._requirePersonProcessing('posthog.setPersonProperties')) {
            return
        }

        const hash = getPersonPropertiesHash(this.get_distinct_id(), userPropertiesToSet, userPropertiesToSetOnce)

        // if exactly this $set call has been sent before, don't send it again - determine based on hash of properties
        if (this._cachedPersonProperties === hash) {
            logger.info('A duplicate setPersonProperties call was made with the same properties. It has been ignored.')
            return
        }

        // Update current user properties
        this.setPersonPropertiesForFlags(
            { $set: userPropertiesToSet || {}, $set_once: userPropertiesToSetOnce || {} },
            true
        )

        if (this.capture('$set', { $set: userPropertiesToSet || {}, $set_once: userPropertiesToSetOnce || {} })) {
            this._cachedPersonProperties = hash
        }
    }

    /**
     * Removes properties from the person profile associated with the current `distinct_id`.
     * Learn more about [identifying users](/docs/product-analytics/identify)
     *
     * {@label Identification}
     *
     * @remarks
     * Deletes the given person properties from the person profile in PostHog. This is the
     * counterpart to {@link setPersonProperties} — instead of hand-passing `$unset` inside a
     * `capture()` call, you can remove properties with a dedicated method.
     * Like {@link setPersonProperties}, under `person_profiles: 'identified_only'` this creates a person profile
     * for an anonymous user and keeps person processing on for their later events until `reset()`.
     * If `person_profiles` is set to `never`, this call is ignored.
     *
     * `$fbc` and `$fbp` read by the SDK are unset for this call only. `save_campaign_params: false` stops the reads.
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
     * @param {String|String[]} propertyNames The name (or names) of the person properties to remove.
     */
    unsetPersonProperties(propertyNames: string | string[]): void {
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
        this.featureFlags?.unsetPersonPropertiesForFlags(names, true)

        this.capture('$set', { $unset: names })

        // Invalidate the setPersonProperties dedupe cache so a subsequent set of an unset
        // property is not skipped as a duplicate.
        this._cachedPersonProperties = null
    }

    /**
     * Associates the user with a group for group-based analytics.
     * Learn more about [groups](/docs/product-analytics/group-analytics)
     *
     * {@label Identification}
     *
     * @remarks
     * Groups allow you to analyze users collectively (e.g., by organization, team, or account).
     * This sets the group association for all subsequent events and reloads feature flags.
     *
     * @example
     * ```js
     * // associate user with an organization
     * posthog.group('organization', 'org_12345', {
     *     name: 'Acme Corp',
     *     plan: 'enterprise'
     * })
     * ```
     *
     * @example
     * ```js
     * // associate with multiple group types
     * posthog.group('organization', 'org_12345')
     * posthog.group('team', 'team_67890')
     * ```
     *
     * @public
     *
     * @param {String} groupType Group type (example: 'organization')
     * @param {String} groupKey Group key (example: 'org::5')
     * @param {Object} groupPropertiesToSet Optional properties to set for group
     */
    group(groupType: string, groupKey: string, groupPropertiesToSet?: Properties): void {
        if (!groupType || !groupKey) {
            logger.error('posthog.group requires a group type and group key')
            return
        }

        // Apply a sibling reset before reading or writing groups so this explicit
        // mutation is newer than the adopted cookie snapshot.
        this.persistence?.syncCookieProperties()
        this._processCookieIdentityChange()
        const existingGroups = this.getGroups()
        const isNewGroup = existingGroups[groupType] !== groupKey

        // if group key changes, remove stored group properties
        if (isNewGroup) {
            this.resetGroupPropertiesForFlags(groupType)
        }

        this.register({ $groups: { ...existingGroups, [groupType]: groupKey } })

        // Send $groupidentify when the group is new/changed OR when properties
        // are provided, but only when the event can be processed. The local group
        // association remains useful for events and feature flags without person processing.
        if ((isNewGroup || groupPropertiesToSet) && this._hasPersonProcessing()) {
            const groupIdentifyProperties: Properties = {
                $group_type: groupType,
                $group_key: groupKey,
            }
            if (groupPropertiesToSet) {
                groupIdentifyProperties.$group_set = groupPropertiesToSet
            }
            this.capture(EVENT_GROUPIDENTIFY, groupIdentifyProperties)
        }

        if (groupPropertiesToSet) {
            this.setGroupPropertiesForFlags({ [groupType]: groupPropertiesToSet })
        }

        // If groups change and no properties change, reload feature flags.
        // The property change reload case is handled in setGroupPropertiesForFlags.
        if (isNewGroup && !groupPropertiesToSet) {
            this.reloadFeatureFlags()
        }
    }

    /**
     * Resets only the group properties of the user currently logged in.
     * Learn more about [groups](/docs/product-analytics/group-analytics)
     *
     * {@label Identification}
     *
     * @example
     * ```js
     * posthog.resetGroups()
     * ```
     *
     * @public
     */
    resetGroups(): void {
        this.register({ $groups: {} })
        this.resetGroupPropertiesForFlags()

        // If groups changed, reload feature flags.
        this.reloadFeatureFlags()
    }

    /**
     * Sometimes, you might want to evaluate feature flags using properties that haven't been ingested yet,
     * or were set incorrectly earlier. You can do so by setting properties the flag depends on with these calls:
     *
     * {@label Feature flags}
     *
     * @example
     * ```js
     * // Set properties
     * posthog.setPersonPropertiesForFlags({'property1': 'value', property2: 'value2'})
     * ```
     *
     * @example
     * ```js
     * // Set properties without reloading
     * posthog.setPersonPropertiesForFlags({'property1': 'value', property2: 'value2'}, false)
     * ```
     *
     * @public
     *
     * @param {Object} properties The properties to override.
     * @param {Boolean} [reloadFeatureFlags] Whether to reload feature flags.
     */
    setPersonPropertiesForFlags(properties: Properties, reloadFeatureFlags = true): void {
        this.featureFlags?.setPersonPropertiesForFlags(properties, reloadFeatureFlags)
    }

    /**
     * Resets the person properties for feature flags.
     *
     * {@label Feature flags}
     *
     * @public
     *
     * @example
     * ```js
     * posthog.resetPersonPropertiesForFlags()
     * ```
     *
     * @example
     * ```js
     * // Reset properties without reloading
     * posthog.resetPersonPropertiesForFlags(false)
     * ```
     *
     * @param {Boolean} [reloadFeatureFlags=true] Whether to reload feature flags.
     */
    resetPersonPropertiesForFlags(reloadFeatureFlags = true): void {
        this.featureFlags?.resetPersonPropertiesForFlags(reloadFeatureFlags)
    }

    /**
     * Set override group properties for feature flags.
     * This is used when dealing with new groups / where you don't want to wait for ingestion
     * to update properties.
     * Takes in an object, the key of which is the group type.
     *
     * {@label Feature flags}
     *
     * @remarks
     * Unlike {@link setPersonPropertiesForFlags}, under `person_profiles: 'identified_only'` this creates a person
     * profile for an anonymous user and keeps person processing on for their later events until `reset()`.
     * If `person_profiles` is set to `never`, this call is ignored.
     *
     * @public
     *
     * @example
     * ```js
     * // Set properties with reload
     * posthog.setGroupPropertiesForFlags({'organization': { name: 'CYZ', employees: '11' } })
     * ```
     *
     * @example
     * ```js
     * // Set properties without reload
     * posthog.setGroupPropertiesForFlags({'organization': { name: 'CYZ', employees: '11' } }, false)
     * ```
     *
     * @param {Object} properties The properties to override, the key of which is the group type.
     * @param {Boolean} [reloadFeatureFlags] Whether to reload feature flags.
     */
    setGroupPropertiesForFlags(properties: { [type: string]: Properties }, reloadFeatureFlags = true): void {
        if (!this._requirePersonProcessing('posthog.setGroupPropertiesForFlags')) {
            return
        }
        this.featureFlags?.setGroupPropertiesForFlags(properties, reloadFeatureFlags)
    }

    /**
     * Resets the group properties for feature flags.
     *
     * {@label Feature flags}
     *
     * @public
     *
     * @example
     * ```js
     * posthog.resetGroupPropertiesForFlags()
     * ```
     *
     * @param {string} [group_type] Optional group type to reset. If omitted, all group properties are reset.
     */
    resetGroupPropertiesForFlags(group_type?: string): void {
        this.featureFlags?.resetGroupPropertiesForFlags(group_type)
    }

    /**
     * Resets all user data and starts a fresh session.
     *
     * ⚠️ **Warning**: Only call this when a user logs out. Calling at the wrong time can cause split sessions.
     *
     * This clears:
     * - Session ID and super properties
     * - User identification (sets new random distinct_id)
     * - Cached data and consent settings
     *
     * ⚠️ **Warning**: because consent is cleared, `reset()` returns the instance to the default
     * consent state. With `opt_out_capturing_by_default` that default is opted out,
     * so calling `reset()` *after* `opt_in_capturing()` silently stops capturing.
     * Always `reset()` first, then opt in.
     *
     * {@label Identification}
     * @example
     * ```js
     * // reset on user logout
     * function logout() {
     *     posthog.reset()
     *     // redirect to login page
     * }
     * ```
     *
     * @example
     * ```js
     * // reset and generate new device ID
     * posthog.reset(true)  // also resets device_id
     * ```
     *
     * @example
     * ```js
     * // reset with a custom anonymous ID and bootstrapped feature flags
     * posthog.reset({
     *     bootstrap: {
     *         distinctID: myAnonymousID,
     *         isIdentifiedID: false,
     *         featureFlags: { 'my-flag': true },
     *     }
     * })
     * ```
     *
     * @example
     * ```js
     * // with opt_out_capturing_by_default, reset() before opting in, never after
     * posthog.reset()
     * posthog.opt_in_capturing()
     * ```
     *
     * @public
     *
     * @param options Boolean to reset the device ID (legacy), or reset options including bootstrap values.
     */
    reset(options?: boolean | ResetOptions): void {
        const reset_device_id = isBoolean(options) ? options : options?.resetDeviceID
        const bootstrap = isBoolean(options) ? undefined : options?.bootstrap
        this._reset(reset_device_id, false, bootstrap)
    }

    private _reset(
        reset_device_id?: boolean,
        isConsentTransition = false,
        bootstrap?: ResetOptions['bootstrap']
    ): void {
        logger.info('reset')
        if (!this.__loaded) {
            return logger.uninitializedWarning('posthog.reset')
        }
        this._retryQueue?.clearStoredReplayHandoff()
        const bootstrapSessionID = bootstrap?.sessionID
        this.config.bootstrap = bootstrap || this._originalUserConfig?.bootstrap || {}
        this.featureFlags?.updateConfig?.(this.config, this._shouldDisableFlags())

        const device_id = this.get_property(DEVICE_ID)
        // $device_model describes the physical device, not the user, so preserve it across reset()
        // the same way $device_id is — it is only ever re-resolved at init.
        const device_model = this.get_property(DEVICE_MODEL)
        // Snapshot the session-recording remote config before clearing persistence.
        // It's server-defined config (sample rate, masking, canvas, triggers, …),
        // not user state, and must survive reset(). Otherwise start('session_id_changed')
        // bails on the next session rotation: rrweb is torn down with no replacement
        // and the new session opens with no FullSnapshot until the next periodic
        // checkout (~5 min later).
        const recordingRemoteConfig = this.get_property(SESSION_RECORDING_REMOTE_CONFIG)

        if (!isConsentTransition) {
            this._reconcileCrossTabOptOut()
        }

        // must run while the pre-reset distinct_id and consent state still apply
        this.sessionRecording?.flushBeforeIdentityReset()

        // Consent is user state, so reset() clears it along with the rest. But when capturing is
        // opted out by default that flips capturing back off, and nothing else surfaces it: events
        // are dropped with no error. Warn instead of failing silently.
        const wasCapturing = this.is_capturing()
        const wasOptedOut = this.has_opted_out_capturing()
        this.exceptionObserver?.reset()

        if (!isConsentTransition) {
            this.consent.reset()
            this._lastObservedOptedOutAt = this.consent.optedOutAt()
            this._reconciledExplicitOptOut = false
            // Dead clicks queued before the reset belong to the old identity.
            this.deadClicksAutocapture?.discardPending()
        }

        if (!isConsentTransition && wasCapturing && !this.is_capturing()) {
            // Unlike logger.warn(), this warning must be visible with the normal debug:false configuration.
            // oxlint-disable-next-line no-console
            console.warn('[PostHog.js]', RESET_CONSENT_WARN)
        }

        const cookieSyncSuppressionStarted = this.persistence?._beginCookieSyncSuppression?.()
        const wasConsentTransition = this._isConsentTransition
        this._isConsentTransition = wasConsentTransition || isConsentTransition
        let resetCompleted = false
        try {
            this.persistence?.clear()
            this.sessionPersistence?.clear()
            this._sessionRegisteredPropKeys.clear()
            this._persistSessionRegisteredPropKeys()

            if (!isUndefined(recordingRemoteConfig)) {
                this.persistence?.register({ [SESSION_RECORDING_REMOTE_CONFIG]: recordingRemoteConfig })
            }
            this.surveys?.reset()
            this.featureFlags?.reset()
            this.conversations?.reset()
            this.logs?.reset()
            this.metrics?.reset()
            this.persistence?.set_property(USER_STATE, USER_STATE_ANONYMOUS)
            this.sessionManager?.resetSessionId()
            this._cachedPersonProperties = null
            if (this.config.cookieless_mode === COOKIELESS_ALWAYS) {
                this.register_once(
                    {
                        distinct_id: COOKIELESS_SENTINEL_VALUE,
                        $device_id: null,
                    },
                    ''
                )
            } else {
                const uuid = this.config.get_device_id(uuidv7())
                this.register_once(
                    {
                        distinct_id: uuid,
                        $device_id: reset_device_id ? uuid : device_id,
                    },
                    ''
                )
                if (!reset_device_id && !isUndefined(device_model)) {
                    this.register({ [DEVICE_MODEL]: device_model })
                }
            }

            this.register(
                {
                    $last_posthog_reset: new Date().toISOString(),
                },
                1
            )

            if (bootstrap) {
                if (bootstrap.distinctID && !this._inCookielessMode()) {
                    this.persistence?.set_property(
                        USER_STATE,
                        bootstrap.isIdentifiedID ? USER_STATE_IDENTIFIED : USER_STATE_ANONYMOUS
                    )
                    this.register({ distinct_id: bootstrap.distinctID })
                }

                this.featureFlags?.initialize()

                if (
                    !isNullish(bootstrapSessionID) &&
                    !this.sessionManager?.setBootstrapSessionId(bootstrapSessionID, true)
                ) {
                    const bootstrapWithoutSessionID = { ...bootstrap }
                    delete bootstrapWithoutSessionID.sessionID
                    this.config.bootstrap = bootstrapWithoutSessionID
                }
            }

            // Clear HMAC identity verification fields
            delete this.config.identity_distinct_id
            delete this.config.identity_hash
            delete this.config.identity_claims
            resetCompleted = true
        } finally {
            this._isConsentTransition = wasConsentTransition
            if (cookieSyncSuppressionStarted) {
                // Publish the reset identity as one complete cookie before another
                // sibling tab can resurrect the pre-reset state. Always release
                // suppression, including when a customer callback throws.
                this.persistence?._endCookieSyncSuppression?.(resetCompleted)
            }
        }

        // conversations.reset() drops the remote config the extension was loaded with, and no new
        // remote-config request follows a reset, so hand it the cached result again. Otherwise the
        // widget stays unavailable until the next page load. When consent is still missing (e.g. the
        // cookieless opt-in transition), loadIfEnabled() waits and opt_in_capturing() loads it.
        if (this._lastRemoteConfig) {
            this.conversations?.onRemoteConfig(this._lastRemoteConfig)
        }

        if (!isConsentTransition && wasOptedOut) {
            this._startReplayIfConsentAllows()
        }

        // Reload feature flags for the reset user, just like identify()
        // does when the distinct_id changes.
        this.reloadFeatureFlags()
    }

    /**
     * Flushes any queued events and resolves once teardown is complete.
     *
     * @remarks
     * This exists primarily for parity with the server-side
     * [Node.js SDK](/docs/libraries/node), whose `shutdown()` you call once before a
     * process exits. In the browser there is no process to exit, so this method
     * performs synchronous best-effort extension cleanup, flushes the request
     * queues, and always resolves.
     *
     * It is safe to call in isomorphic teardown code (for example a Nuxt/Next module
     * that calls `shutdown()` on both the server and the client) so the same
     * symmetric cleanup works in either environment without throwing.
     *
     * {@label Lifecycle}
     * @example
     * ```js
     * // symmetric teardown that runs on both server and client
     * await posthog.shutdown()
     * ```
     *
     * @public
     *
     * @returns Resolves once best-effort cleanup and queue flushing complete.
     */
    async shutdown(_shutdownTimeoutMs?: number): Promise<void> {
        void _shutdownTimeoutMs
        if (!this.__loaded) {
            logger.uninitializedWarning('posthog.shutdown')
            return
        }

        this._isShutdown = true
        clearTimeout(this._extensionInitTimeout)
        this._extensionInitTimeout = undefined
        const unsubscribe = this._featureFlagsReloadingUnsubscribe
        this._featureFlagsReloadingUnsubscribe = undefined

        // Flush buffered events before releasing their resources when consent allows. Each cleanup is
        // independent so a failure cannot leave the remaining subscriptions installed.
        this._reconcileCrossTabOptOut()
        const canFlush = !this._isFlushBlockedByOptOut()
        for (const cleanup of [
            () => this.sessionRecording?.dispose(canFlush ? undefined : { discardBufferedEvents: true }),
            () => this.scrollManager.dispose(),
            () => (canFlush ? this.logs?.flushLogs('sendBeacon') : undefined),
            () => (canFlush ? this.metrics?.flush('sendBeacon') : undefined),
            () => this.metrics?.dispose(),
            () => this.logs?.dispose(),
            () => this.exceptionObserver?.dispose(),
            () => this.surveys?.dispose(),
            () => this.autocapture?.dispose(),
            () => this.webVitalsAutocapture?.dispose(),
            () => unsubscribe?.(),
            () => (canFlush ? this._requestQueue?.unload() : this._requestQueue?.discard()),
            () => this._retryQueue?.unload(),
            () => this.featureFlags?.destroy(),
            () => this.persistence?.destroy(),
            () => this.sessionPersistence?.destroy(),
        ]) {
            try {
                const result = cleanup() as unknown
                if (result && isFunction((result as PromiseLike<void>).then)) {
                    void (result as PromiseLike<void>).then(undefined, (error) => {
                        logger.error('Error during shutdown', error)
                    })
                }
            } catch (error) {
                logger.error('Error during shutdown', error)
            }
        }
    }

    /**
     * Set HMAC-based identity verification.
     *
     * @remarks
     * When set, products like conversations use server-verified identity
     * (distinct_id + HMAC hash) instead of anonymous session identifiers.
     * The hash should be computed server-side as HMAC-SHA256 of the
     * distinct_id, signed with the Secret API key from Support settings.
     * Project secret API keys (project settings) and personal API keys are rejected.
     * Any additional signed identity claims are cleared because they are
     * bound to the previously configured distinct_id.
     *
     * @param distinctId - The verified user distinct_id
     * @param hash - HMAC-SHA256 of distinctId, signed with the Secret API key from Support settings
     *
     * @example
     * ```js
     * posthog.setIdentity('user_123', 'a1b2c3d4e5f6...')
     * ```
     *
     * @public
     */
    setIdentity(distinctId: string, hash: string): void {
        delete this.config.identity_claims
        this.config.identity_distinct_id = distinctId
        this.config.identity_hash = hash
        this.alias(distinctId)
        this.conversations?._onIdentityChanged()
    }

    /**
     * Clear HMAC-based identity verification, reverting to anonymous mode.
     *
     * @example
     * ```js
     * posthog.clearIdentity()
     * ```
     *
     * @public
     */
    clearIdentity(): void {
        delete this.config.identity_distinct_id
        delete this.config.identity_hash
        delete this.config.identity_claims
        this.conversations?._onIdentityCleared()
    }

    /**
     * Returns the current distinct ID for the user.
     *
     * @remarks
     * This is either the auto-generated ID or the ID set via `identify()`.
     * The distinct ID is used to associate events with users in PostHog.
     *
     * {@label Identification}
     *
     * @example
     * ```js
     * // get the current user ID
     * const userId = posthog.get_distinct_id()
     * console.log('Current user:', userId)
     * ```
     *
     * @example
     * ```js
     * // use in loaded callback
     * posthog.init('<ph_project_token>', {
     *     loaded: (posthog) => {
     *         const id = posthog.get_distinct_id()
     *         // use the ID
     *     }
     * })
     * ```
     *
     * @public
     *
     * @returns The current distinct ID
     */
    get_distinct_id(): string {
        return this.get_property('distinct_id')
    }

    /**
     * Returns the current groups.
     *
     * {@label Identification}
     *
     * @public
     *
     * @returns The current groups
     */
    getGroups(): Record<string, any> {
        return this.get_property('$groups') || {}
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
    get_session_id(): string {
        return this.sessionManager?.checkAndGetSessionAndWindowId(true).sessionId ?? ''
    }

    /**
     * Returns the Replay url for the current session.
     *
     * {@label Session replay}
     *
     * @public
     *
     * @example
     * ```js
     * // basic usage
     * posthog.get_session_replay_url()
     * ```
     *
     * @example
     * ```js
     * // timestamp
     * posthog.get_session_replay_url({ withTimestamp: true })
     * ```
     *
     * @example
     * ```js
     * // timestamp and lookback
     * posthog.get_session_replay_url({
     *   withTimestamp: true,
     *   timestampLookBack: 30 // look back 30 seconds
     * })
     * ```
     *
     * @param {Object} [options] Options for the URL.
     * @param {boolean} [options.withTimestamp] Whether to include the timestamp in the URL.
     * @param {number} [options.timestampLookBack] How many seconds to look back for the timestamp.
     * @returns The URL for the current session replay, or an empty string if sessions are unavailable.
     */
    get_session_replay_url(options?: { withTimestamp?: boolean; timestampLookBack?: number }): string {
        if (!this.sessionManager) {
            return ''
        }
        const { sessionId, sessionStartTimestamp } = this.sessionManager.checkAndGetSessionAndWindowId(true)
        let url = this.requestRouter.endpointFor('ui', `/project/${this.config.token}/replay/${sessionId}`)
        if (options?.withTimestamp && sessionStartTimestamp) {
            const LOOK_BACK = options.timestampLookBack ?? 10
            if (!sessionStartTimestamp) {
                return url
            }
            const recordingStartTime = Math.max(
                Math.floor((new Date().getTime() - sessionStartTimestamp) / 1000) - LOOK_BACK,
                0
            )
            url += `?t=${recordingStartTime}`
        }

        return url
    }

    /**
     * Creates an alias linking two distinct user identifiers. Learn more about [identifying users](/docs/product-analytics/identify)
     *
     * {@label Identification}
     *
     * @remarks
     * PostHog will use this to link two distinct_ids going forward (not retroactively).
     * Call this when a user signs up to connect their anonymous session with their account.
     *
     *
     * @example
     * ```js
     * // link anonymous user to account on signup
     * posthog.alias('user_12345')
     * ```
     *
     * @example
     * ```js
     * // explicit alias with original ID
     * posthog.alias('user_12345', 'anonymous_abc123')
     * ```
     *
     * @public
     *
     * @param {String} alias A unique identifier that you want to use for this user in the future.
     * @param {String} [original] The current identifier being used for this user.
     * @returns The `$create_alias` capture result, `-1` if alias matches the current distinct ID, `-2` if aliasing would duplicate a People user, or void if person processing is disabled.
     */
    alias(alias: string, original?: string): CaptureResult | void | number {
        // If the $people_distinct_id key exists in persistence, there has been a previous
        // posthog.people.identify() call made for this user. It is VERY BAD to make an alias with
        // this ID, as it will duplicate users.
        if (alias === this.get_property(PEOPLE_DISTINCT_ID_KEY)) {
            logger.critical('Attempting to create alias for existing People user - aborting.')
            return -2
        }
        if (!this._requirePersonProcessing('posthog.alias')) {
            return
        }

        if (isUndefined(original)) {
            original = this.get_distinct_id()
        }
        if (alias !== original) {
            this._register_single(ALIAS_ID_KEY, alias)
            return this.capture('$create_alias', { alias: alias, distinct_id: original })
        } else {
            logger.warn('alias matches current distinct_id - skipping api call.')
            this.identify(alias)
            return -1
        }
    }

    /**
     * Updates the configuration of the PostHog instance.
     *
     * {@label Initialization}
     *
     * @public
     *
     * @param {Partial<PostHogConfig>} config A dictionary of new configuration values to update
     */
    set_config(config: Partial<PostHogConfig>): void {
        const oldConfig = { ...this.config }
        if (isObject(config)) {
            const updatedConfig = configRenames(config)
            extend(this.config, updatedConfig)

            const isPersistenceDisabled = this._is_persistence_disabled()
            // _init creates persistence after applying the initial configuration.
            if (this.persistence) {
                const sharesPersistence =
                    this.config.persistence === 'sessionStorage' || this.config.persistence === 'memory'
                if (sharesPersistence && this.sessionPersistence !== this.persistence) {
                    // Drop the outgoing entry and pending write before the primary takes over.
                    this.sessionPersistence?.remove()
                    this.sessionPersistence?.destroy()
                }
                this.persistence.update_config(this.config, oldConfig, isPersistenceDisabled)
                if (sharesPersistence) {
                    this.sessionPersistence = this.persistence
                } else if (this.sessionPersistence === this.persistence) {
                    // Leaving a shared backend requires a separate sessionStorage store.
                    this.sessionPersistence = new PostHogPersistence(
                        { ...this.config, persistence: 'sessionStorage' },
                        isPersistenceDisabled,
                        false
                    )
                } else {
                    this.sessionPersistence?.update_config(
                        { ...this.config, persistence: 'sessionStorage' },
                        { ...oldConfig, persistence: 'sessionStorage' },
                        isPersistenceDisabled
                    )
                }
            }

            const debugConfigFromLocalStorage = this._checkLocalStorageForDebug(this.config.debug)
            if (isBoolean(debugConfigFromLocalStorage)) {
                this.config.debug = debugConfigFromLocalStorage
            }

            if (isBoolean(this.config.debug)) {
                if (this.config.debug) {
                    Config.DEBUG = true
                    localStore._is_supported() && localStore._set('ph_debug', true)
                    logger.info('set_config', {
                        config,
                        oldConfig,
                        newConfig: { ...this.config },
                    })
                } else {
                    Config.DEBUG = false
                    localStore._is_supported() && localStore._remove('ph_debug')
                }
            }

            this.featureFlags?.updateConfig?.(this.config, this._shouldDisableFlags())

            this.exceptionObserver?.onConfigChange(updatedConfig, oldConfig)
            this.exceptions?.onConfigChange()
            this.metrics?.onConfigChange()
            this.webMCP?.startIfEnabled()

            if (
                config.disable_session_recording ||
                config.persistence === 'memory' ||
                config.before_send ||
                config.session_recording?.selectMaskingFn
            ) {
                this._retryQueue?.clearStoredReplayHandoff()
            }
            this.sessionRecording?.startIfEnabledOrStop()
            this.tracingHeaders?.startIfEnabledOrStop()
            this.autocapture?.startIfEnabled()
            this.heatmaps?.startIfEnabled()
            this.webVitalsAutocapture?.startIfEnabledOrStop()
            if ('capture_pageview' in config || 'disable_capture_url_hashes' in config) {
                this.historyAutocapture?.startIfEnabledOrStop()
            }
            this.exceptionObserver?.startIfEnabledOrStop()
            this.deadClicksAutocapture?.startIfEnabledOrStop()
            this.surveys?.loadIfEnabled()
            this._sync_opt_out_with_persistence()
            this.externalIntegrations?.startIfEnabledOrStop()

            if (!oldConfig.segment && this.config.segment && this.persistence) {
                setupSegmentIntegration(this, __NOOP, false)
            }
        }
    }

    /**
     * @internal
     * Allows wrapper SDKs (e.g. posthog-flutter, posthog-react-native) to override the
     * `$lib` and `$lib_version` properties sent with every event.
     *
     * This is not a public API and may change without notice.
     */
    _overrideSDKInfo(sdkName: string, sdkVersion: string): void {
        Config.LIB_NAME = sdkName
        Config.LIB_VERSION = sdkVersion
    }

    /**
     * Turns session recording on and sets `disable_session_recording` to `false`.
     *
     * {@label Session replay}
     *
     * @public
     *
     * @example
     * ```js
     * // Start and ignore controls
     * posthog.startSessionRecording(true)
     * ```
     *
     * @example
     * ```js
     * // Start and override specific controls
     * posthog.startSessionRecording({
     *   sampling: true,
     *   linked_flag: false,
     *   url_trigger: true,
     * })
     * ```
     *
     * @param override.sampling - optional boolean to override the default sampling behavior - ensures the next session recording to start will not be skipped by sampling config.
     * @param override.linked_flag - optional boolean to override the default linked_flag behavior - ensures the next session recording to start will not be skipped by linked_flag config.
     * @param override.url_trigger - optional boolean to override the default url_trigger behavior - ensures the next session recording to start will not be skipped by url_trigger config.
     * @param override.event_trigger - optional boolean to override the default event_trigger behavior - ensures the next session recording to start will not be skipped by event_trigger config.
     * @param override - optional boolean to override the default sampling behavior - ensures the next session recording to start will not be skipped by sampling or linked_flag config. `true` is shorthand for { sampling: true, linked_flag: true }
     */
    startSessionRecording(
        override?: { sampling?: boolean; linked_flag?: boolean; url_trigger?: true; event_trigger?: true } | true
    ): void {
        const overrideAll = override === true
        const overrideConfig: OverrideConfig = {
            sampling: overrideAll || !!override?.sampling,
            linked_flag: overrideAll || !!override?.linked_flag,
            url_trigger: overrideAll || !!override?.url_trigger,
            event_trigger: overrideAll || !!override?.event_trigger,
        }

        if (Object.values(overrideConfig).some(Boolean)) {
            // allow the session id check to rotate session id if necessary
            this.sessionManager?.checkAndGetSessionAndWindowId()

            if (overrideConfig.sampling) {
                this.sessionRecording?.overrideSampling()
            }

            if (overrideConfig.linked_flag) {
                this.sessionRecording?.overrideLinkedFlag()
            }

            if (overrideConfig.url_trigger) {
                this.sessionRecording?.overrideTrigger('url')
            }

            if (overrideConfig.event_trigger) {
                this.sessionRecording?.overrideTrigger('event')
            }
        }

        this.set_config({ disable_session_recording: false })
    }

    /**
     * Turns session recording off and sets `disable_session_recording` to `true`.
     *
     * {@label Session replay}
     *
     * @public
     *
     * @example
     * ```js
     * // Stop session recording
     * posthog.stopSessionRecording()
     * ```
     */
    stopSessionRecording(): void {
        this.set_config({ disable_session_recording: true })
    }

    /**
     * Returns whether session recording is currently running.
     *
     * {@label Session replay}
     *
     * @public
     *
     * @example
     * ```js
     * // Stop session recording if it's running
     * if (posthog.sessionRecordingStarted()) {
     *   posthog.stopSessionRecording()
     * }
     * ```
     *
     * @returns Whether session recording is currently running.
     */
    sessionRecordingStarted(): boolean {
        return !!this.sessionRecording?.started
    }

    /**
     * Tells PostHog the user is active when they interact without using the page, for example by voice.
     *
     * {@label Session replay}
     *
     * @remarks
     * Sessions and session replay only count clicks, key presses, scrolls, and touches as activity.
     * Call this when your app knows the user is engaged without that input, such as while they speak to a voice agent.
     * While the page is visible, it keeps the session from timing out, and while session replay records, it also wakes
     * an idle recording and counts toward the recording's active time. Calls on a page that is not visible and calls
     * less than a second apart are ignored.
     * Activity ends about 5 seconds after the last call, so call it repeatedly while the engagement lasts, for example
     * from events that fire while someone speaks. Calls up to 5 seconds apart count as one continuous active stretch.
     * Call it for the conversation, not for background data updates, or a page left open keeps recording.
     *
     * @public
     *
     * @example
     * ```js
     * // partial transcripts arrive several times a second while the user speaks
     * speechToText.on('partial_transcript', () => posthog.markUserActivity('user_speech'))
     * // audio chunks arrive while the agent replies
     * voiceAgent.on('audio_chunk', () => posthog.markUserActivity('agent_speech'))
     * ```
     *
     * @param reason - optional label shown on the recording timeline: up to 64 letters, digits, `_`, `.` or `-`.
     * Any other value is dropped. Replay masking does not apply to it, and the format check cannot tell a label from
     * a name or a number, so pass a fixed label such as `voice_turn`, never what the user said or who they are.
     */
    markUserActivity(reason?: string): void {
        // a page that is not visible (a background tab, or a prerender) shows nothing worth recording.
        // Its session check can also rotate the session (past the 24-hour cap, for example) while replay
        // is not idle, and that rotation starts a recording with no interaction hold, so an app that keeps
        // reporting activity there would ship recordings nobody watched
        // in cookieless mode replay is off, and a session check could write this tab's stale identity back to a
        // cookie that a rejection in another tab deleted
        if (
            !this.__loaded ||
            !this.sessionManager ||
            !this.is_capturing() ||
            this._inCookielessMode() ||
            document?.visibilityState !== 'visible'
        ) {
            return
        }
        const now = Date.now()
        const sinceLastMark = now - this._lastMarkedUserActivity
        // a negative gap means the clock moved backwards, and throttling on it would drop every call until
        // the clock caught up with the last mark
        if (sinceLastMark >= 0 && sinceLastMark < USER_ACTIVITY_THROTTLE_MS) {
            return
        }
        this._lastMarkedUserActivity = now

        // runs before the marker, because after a long silence this check is what restarts a replay
        // the idle reset stopped, and the marker must reach that new recording to release its hold
        this.sessionManager.checkAndGetSessionAndWindowId(false)
        if (this.sessionRecording?.started) {
            this.sessionRecording.tryAddCustomEvent(USER_ACTIVITY_EVENT_TAG, {
                reason: isString(reason) && USER_ACTIVITY_REASON_PATTERN.test(reason) ? reason : undefined,
            })
        }
    }

    /**
     * Captures a caught exception manually.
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
     * })
     * ```
     *
     * @param {unknown} error The error or exception-like value to capture.
     * @param {Properties} [additionalProperties] Any additional properties to add to the error event.
     * @returns The result of the capture, or undefined if exception capture is unavailable.
     */
    captureException(error: unknown, additionalProperties?: Properties): CaptureResult | undefined {
        try {
            if (!this.exceptions) return

            const syntheticException = new Error('PostHog syntheticException')
            const errorToProperties = this.exceptions.buildProperties(error, {
                handled: true,
                syntheticException,
            })
            return this.exceptions.sendExceptionEvent({
                ...errorToProperties,
                ...additionalProperties,
            })
        } catch {
            // Exception capture must never throw into customer code. Do not log here because
            // console.error may be instrumented and would re-enter exception autocapture.
            return
        }
    }

    /**
     * Add a breadcrumb-like step that will be attached to the next captured exception.
     *
     * {@label Error tracking}
     *
     * @public
     *
     * @example
     * ```js
     * posthog.addExceptionStep('Checkout button clicked', {
     *   checkout_id: 'ch_123',
     * })
     * ```
     *
     * @param {string} message The step message.
     * @param {Properties} [properties] Additional context for this step.
     */
    addExceptionStep(message: string, properties?: Properties): void {
        this.exceptions?.addExceptionStep(message, properties)
    }

    /**
     * Capture a log entry and send it to the PostHog logs endpoint.
     *
     * Note: logs are not subject to the user agent (bot) filter that drops events,
     * so they are still sent from sessions whose events are dropped.
     *
     * {@label Logs}
     *
     * @public
     *
     * @example
     * ```js
     * posthog.captureLog({
     *   body: 'checkout completed',
     *   level: 'info',
     *   attributes: { order_id: 'ord_789', amount_cents: 4999 },
     * })
     * ```
     *
     * @param {CaptureLogOptions} options The log entry options
     */
    captureLog(options: CaptureLogOptions): void {
        this.logs?.captureLog(options)
    }

    private static _noopLogger = (() => {
        const noop = () => {}
        return { trace: noop, debug: noop, info: noop, warn: noop, error: noop, fatal: noop }
    })()

    /**
     * Logger with convenience methods for each severity level.
     *
     * @example
     * ```js
     * posthog.logger.info('checkout completed', { order_id: 'ord_789' })
     * posthog.logger.error('payment failed', { error_code: 'E001' })
     * ```
     */
    get logger() {
        return this.logs?.logger ?? PostHog._noopLogger
    }

    /**
     * Turns exception autocapture on and updates the `capture_exceptions` config option.
     *
     * {@label Error tracking}
     *
     * @public
     *
     * @example
     * ```js
     * // Start with default exception autocapture rules. No-op if already enabled
     * posthog.startExceptionAutocapture()
     * ```
     *
     * @example
     * ```js
     * // Start and override controls
     * posthog.startExceptionAutocapture({
     *   capture_unhandled_errors: true,
     *   capture_unhandled_rejections: true,
     *   capture_console_errors: false,
     * })
     * ```
     *
     * @param config - optional configuration option to control the exception autocapture behavior
     */
    startExceptionAutocapture(config?: ExceptionAutoCaptureConfig): void {
        this.set_config({ capture_exceptions: config ?? true })
    }

    /**
     * Turns exception autocapture off by setting `capture_exceptions` to `false`.
     *
     * {@label Error tracking}
     *
     * @public
     *
     * @example
     * ```js
     * // Stop capturing exceptions automatically
     * posthog.stopExceptionAutocapture()
     * ```
     */
    stopExceptionAutocapture(): void {
        this.set_config({ capture_exceptions: false })
    }

    /**
     * Returns whether the [toolbar](/docs/toolbar) loaded.
     *
     * {@label Toolbar}
     *
     * @public
     *
     * @param {ToolbarParams} params Toolbar parameters.
     * @returns Whether the toolbar loaded.
     */

    loadToolbar(params: ToolbarParams): boolean {
        return this.toolbar?.loadToolbar(params) ?? false
    }

    /**
     * Returns the value of a super property. Returns undefined if the property doesn't exist.
     *
     * {@label Identification}
     *
     * @remarks
     * get_property() can only be called after the PostHog library has finished loading.
     * init() has a loaded function available to handle this automatically.
     *
     * @example
     * ```js
     * // grab value for '$user_id' after the posthog library has loaded
     * posthog.init('<ph_project_token>', {
     *     loaded: function(posthog) {
     *         user_id = posthog.get_property('$user_id');
     *     }
     * });
     * ```
     * @public
     *
     * @param {String} property_name The name of the super property you want to retrieve
     * @returns The stored property value, or undefined if it is not set.
     */
    get_property(property_name: string): Property | undefined {
        return this.persistence?.props[property_name]
    }

    /**
     * Returns the value of the session super property named property_name. If no such
     * property is set, getSessionProperty() will return the undefined value.
     *
     * {@label Identification}
     *
     * @public
     *
     * @remarks
     * This is based on browser-level `sessionStorage`, NOT the PostHog session.
     * getSessionProperty() can only be called after the PostHog library has finished loading.
     * init() has a loaded function available to handle this automatically.
     *
     * @example
     * ```js
     * // grab value for 'user_id' after the posthog library has loaded
     * posthog.init('<ph_project_token>', {
     *     loaded: function(posthog) {
     *         user_id = posthog.getSessionProperty('user_id');
     *     }
     * });
     * ```
     *
     * @param {String} property_name The name of the session super property you want to retrieve
     * @returns The stored session property value, or undefined if it is not set.
     */
    getSessionProperty(property_name: string): Property | undefined {
        return this.sessionPersistence?.props[property_name]
    }

    /**
     * Returns a string representation of the PostHog instance.
     *
     * {@label Initialization}
     *
     * @internal
     */
    toString(): string {
        let name = this.config.name ?? PRIMARY_INSTANCE_NAME
        if (name !== PRIMARY_INSTANCE_NAME) {
            name = PRIMARY_INSTANCE_NAME + '.' + name
        }
        return name
    }

    _isIdentified(): boolean {
        return (
            this.persistence?.get_property(USER_STATE) === USER_STATE_IDENTIFIED ||
            this.sessionPersistence?.get_property(USER_STATE) === USER_STATE_IDENTIFIED
        )
    }

    _hasPersonProcessing(): boolean {
        return !(
            this.config.person_profiles === 'never' ||
            (this.config.person_profiles === PERSON_PROFILES_IDENTIFIED_ONLY &&
                !this._isIdentified() &&
                isEmptyObject(this.getGroups()) &&
                !this.persistence?.props?.[ALIAS_ID_KEY] &&
                !this.persistence?.props?.[ENABLE_PERSON_PROCESSING])
        )
    }

    _shouldCapturePageleave(): boolean {
        return (
            this.config.capture_pageleave === true ||
            (this.config.capture_pageleave === 'if_capture_pageview' && !!this.config.capture_pageview)
        )
    }

    /**
     *  Creates a person profile for the current user, if they don't already have one and config.person_profiles is set
     *  to 'identified_only'. Produces a warning and does not create a profile if config.person_profiles is set to
     *  'never'. Learn more about [person profiles](/docs/product-analytics/identify)
     *
     * {@label Identification}
     *
     * @public
     *
     * @example
     * ```js
     * posthog.createPersonProfile()
     * ```
     */
    createPersonProfile(): void {
        if (this._hasPersonProcessing()) {
            // if a person profile already exists, don't send an event when we don't need to
            return
        }
        if (!this._requirePersonProcessing('posthog.createPersonProfile')) {
            return
        }
        // sent a $set event. We don't set any properties here, but attribution props will be added later
        this.setPersonProperties({}, {})
    }

    /**
     * Marks the current user as a test user by setting the `$internal_or_test_user` person property to `true`.
     * This also enables person processing for the current user.
     *
     * This is useful for excluding internal or test users from analytics. See [how to filter internal users](/tutorials/filter-internal-users) and create a cohort with `$internal_or_test_user` set.
     *
     * {@label Identification}
     *
     * @example
     * ```js
     * // Manually mark as test user
     * posthog.setInternalOrTestUser()
     *
     * // Or use internal_or_test_user_hostname config for automatic detection
     * posthog.init('<ph_project_token>', { internal_or_test_user_hostname: 'localhost' })
     * ```
     *
     * @public
     */
    setInternalOrTestUser(): void {
        if (!this._requirePersonProcessing('posthog.setInternalOrTestUser')) {
            return
        }
        this.setPersonProperties({ $internal_or_test_user: true })
    }

    /**
     * Enables person processing if possible, returns true if it does so or already enabled, false otherwise
     *
     * @param function_name
     */
    _requirePersonProcessing(function_name: string): boolean {
        if (this.config.person_profiles === 'never') {
            logger.error(
                function_name + ' was called, but process_person is set to "never". This call will be ignored.'
            )
            return false
        }
        this._warnIfVolatileIdentityWithoutStableId()
        this._register_single(ENABLE_PERSON_PROCESSING, true)
        return true
    }

    private _is_persistence_disabled(): boolean {
        if (this.config.cookieless_mode === 'always') {
            return true
        }
        const isOptedOut = this.consent.isOptedOut()
        const defaultPersistenceDisabled =
            this.config.opt_out_persistence_by_default || this.config.cookieless_mode === COOKIELESS_ON_REJECT

        // TRICKY: We want a deterministic state for persistence so that a new pageload has the same persistence
        return this.config.disable_persistence || (isOptedOut && !!defaultPersistenceDisabled)
    }

    private _clearOptimisticDeduplicationState(): void {
        this._personProcessingSetOncePropertiesSent = false
        this._cachedPersonProperties = null
        // Sync disabled persistence before unregistering so cross-tab opt-out reconciliation under
        // `opt_out_persistence_by_default` or `cookieless_mode: 'on_reject'` does not resurrect
        // deleted cookies/localStorage when clearing `$flag_call_reported`.
        if (this._is_persistence_disabled()) {
            if (this.persistence && !this.persistence._disabled) {
                this.persistence.set_disabled(true)
            }
            if (this.sessionPersistence && !this.sessionPersistence._disabled) {
                this.sessionPersistence.set_disabled(true)
            }
        }
        // Clears both `$feature_flag_called` and `$experiment_exposure` dedupe entries while
        // preserving `_flagCallsPendingCapture` and delivery-confirmed `metaIdentifiers`.
        this.persistence?.unregister(FLAG_CALL_REPORTED)
    }

    private _discardQueuesAndDedupeForOptOut(): void {
        this._requestQueue?.discard()
        this._retryQueue?.discard()
        this.logs?._onOptOut()
        this.metrics?.reset()
        this.webVitalsAutocapture?.clearPendingMetrics()
        this._clearOptimisticDeduplicationState()
    }

    private _discardPendingCapturesForOptOut(): void {
        this._discardQueuesAndDedupeForOptOut()
        this.heatmaps?.discardPending()
        this.deadClicksAutocapture?.discardPending()
        this.exceptionObserver?.reset()
    }

    private _isFlushBlockedByOptOut(): boolean {
        if (this.config.cookieless_mode === COOKIELESS_ALWAYS) {
            return false
        }
        const explicitlyOptedOut = !this.is_capturing() && this.consent.isExplicitlyOptedOut()
        const unenteredCookielessReject =
            this.config.cookieless_mode === COOKIELESS_ON_REJECT &&
            this.consent.isExplicitlyOptedOut() &&
            this.get_distinct_id() !== COOKIELESS_SENTINEL_VALUE
        return explicitlyOptedOut || unenteredCookielessReject
    }

    // Invariant: call before enqueueing into any opt-out-discarded queue or reading any cleared
    // optimistic deduplication cache, so unseen cross-tab opt-outs are reconciled before fresh
    // post-transition data is admitted or deduplicated.
    private _reconcileCrossTabOptOut(): boolean {
        if (!this.__loaded || this.config.cookieless_mode === COOKIELESS_ALWAYS) {
            return false
        }

        const isAlreadyCookieless =
            this.config.cookieless_mode === COOKIELESS_ON_REJECT && this.get_distinct_id() === COOKIELESS_SENTINEL_VALUE
        const optedOutAt = this.consent.optedOutAt()
        const crossTabCookielessReject =
            this.config.cookieless_mode === COOKIELESS_ON_REJECT &&
            this.consent.isExplicitlyOptedOut() &&
            !isAlreadyCookieless
        const optedOutAtChanged =
            !isAlreadyCookieless && !isUndefined(optedOutAt) && optedOutAt !== this._lastObservedOptedOutAt
        const explicitlyOptedOut = !this.is_capturing() && this.consent.isExplicitlyOptedOut()
        if (!explicitlyOptedOut) {
            this._reconciledExplicitOptOut = false
        }
        const needsExplicitOptOutReconcile = explicitlyOptedOut && !this._reconciledExplicitOptOut

        if (needsExplicitOptOutReconcile || crossTabCookielessReject || optedOutAtChanged) {
            this._lastObservedOptedOutAt = optedOutAt
            this._reconciledExplicitOptOut = explicitlyOptedOut
            // Only discard passive interaction buffers (heatmaps, dead clicks, exceptions) when
            // currently opted out or rejecting into cookieless mode; when another tab opted out
            // and already opted back in, avoid wiping post-opt-in interaction buffers.
            if (explicitlyOptedOut || crossTabCookielessReject) {
                this._discardPendingCapturesForOptOut()
                try {
                    this.sessionRecording?.discardOnOptOut()
                } catch (e) {
                    logger.error('could not discard session recording data on opt-out', e)
                }
            } else {
                this._discardQueuesAndDedupeForOptOut()
            }
            return true
        }

        return false
    }

    /** @internal */
    _reconcileConsentBeforeCapture(): void {
        this._syncCookielessIdentity()
        this._reconcileCrossTabOptOut()
    }

    /** @internal */
    _canFlushQueue(): boolean {
        if (this._reconcileCrossTabOptOut()) {
            return false
        }
        return !this._isFlushBlockedByOptOut()
    }

    private _sync_opt_out_with_persistence(): boolean {
        const persistenceDisabled = this._is_persistence_disabled()

        if (this.consent.isOptedOut()) {
            this._retryQueue?.clearReplayRetries()
        } else if (persistenceDisabled) {
            this._retryQueue?.clearStoredReplayHandoff()
        }

        // Discard pending queues, retries, buffers, and optimistic deduplication markers on
        // explicit opt-out (before disabling persistence so `$flag_call_reported` removal is
        // persisted when storage stays enabled). When capturing is off due to pending consent
        // (e.g. `clear_opt_in_out_capturing()` under `opt_out_capturing_by_default`), release
        // only passive buffers so explicitly captured events/logs can still flush.
        if (!this.is_capturing()) {
            if (this.consent.isExplicitlyOptedOut()) {
                this._discardPendingCapturesForOptOut()
            } else {
                this.logs?._onOptOut(true)
                this.webVitalsAutocapture?.clearPendingMetrics()
                this.heatmaps?.discardPending()
                this.deadClicksAutocapture?.discardPending()
                this.exceptionObserver?.reset()
            }
        }

        if (this.persistence?._disabled !== persistenceDisabled) {
            this.persistence?.set_disabled(persistenceDisabled)
        }
        if (this.sessionPersistence?._disabled !== persistenceDisabled) {
            this.sessionPersistence?.set_disabled(persistenceDisabled)
        }
        this._persistSessionRegisteredPropKeys()
        return persistenceDisabled
    }

    /**
     * Opts the user into data capturing and persistence.
     *
     * {@label Privacy}
     *
     * @remarks
     * Enables event tracking and data persistence (cookies/localStorage) for this PostHog instance.
     * By default, captures an `$opt_in` event unless disabled. The event is only captured when the user was not
     * already opted in, so calling this on every page load (for example from a consent tool callback that re-applies
     * stored consent) sends it once per user rather than once per page.
     *
     * @example
     * ```js
     * // simple opt-in
     * posthog.opt_in_capturing()
     * ```
     *
     * @example
     * ```js
     * // opt-in with custom event and properties
     * posthog.opt_in_capturing({
     *     captureEventName: 'Privacy Accepted',
     *     captureProperties: { source: 'banner' }
     * })
     * ```
     *
     * @example
     * ```js
     * // opt-in without capturing event
     * posthog.opt_in_capturing({
     *     captureEventName: false
     * })
     * ```
     *
     * @public
     *
     * @param {Object} [options] A dictionary of opt-in options.
     * @param {EventName | null | false} [options.captureEventName] Event name to use for capturing the opt-in action. Set to `null` or `false` to skip capturing the opt-in event. Defaults to `$opt_in`.
     * @param {Properties} [options.captureProperties] Set of properties to capture along with the opt-in action.
     */
    opt_in_capturing(options?: {
        captureEventName?: EventName | null | false /** event name to be used for capturing the opt-in action */
        captureProperties?: Properties /** set of properties to be captured along with the opt-in action */
    }): void {
        if (this.config.cookieless_mode === COOKIELESS_ALWAYS) {
            logger.warn(CONSENT_COOKIELESS_WARN)
            return
        }
        this._reconcileCrossTabOptOut()
        this._lastObservedOptedOutAt = this.consent.optedOutAt()
        this._reconciledExplicitOptOut = false
        if (this._inCookielessMode()) {
            // Identity changes must not let queued recorder work flush under the replacement identity.
            this.sessionRecording?.dispose({ discardBufferedEvents: true })
            // If the user was being treated as rejected in on_reject mode (either explicitly opted out, or opted out by default via opt_out_capturing_by_default), then before we can start sending regular non-cookieless events
            // we need to reset the instance to ensure that there is no leaking of state or data between the cookieless and regular events
            this._reset(true, true)
            this.sessionManager?.destroy()
            this.pageViewManager?.destroy()
            this.sessionManager = new SessionIdManager(this)
            this.pageViewManager = new PageViewManager(this)
            if (this.persistence) {
                this.sessionPropsManager = new SessionPropsManager(this, this.sessionManager, this.persistence)
            }
            const SessionRecordingClass =
                getConfiguredExtensionClasses(this.config)?.sessionRecording ??
                PostHog.__defaultExtensionClasses?.sessionRecording
            if (SessionRecordingClass) {
                this.sessionRecording = this._replaceExtension(
                    this.sessionRecording,
                    new SessionRecordingClass(this) as SessionRecording
                )
                // Replay the cached remote config result so the new recorder picks up
                // server-side settings (enable flag, endpoint, sampling) that arrived while
                // we were still in cookieless mode and sessionRecording didn't yet exist.
                if (this._lastRemoteConfig) {
                    this.sessionRecording?.onRemoteConfig?.(this._lastRemoteConfig)
                }
            }
        }

        const wasAlreadyGranted = this.consent.consent === ConsentStatus.GRANTED
        if (wasAlreadyGranted) {
            // Consent granted in another tab leaves this tab holding the cookieless sentinel, and no $opt_in capture
            // will heal it below. Adopt the shared identity before re-enabling persistence saves the stale one over it.
            this._syncCookielessIdentity()
        } else {
            this.heatmaps?.discardPending()
            this.deadClicksAutocapture?.discardPending()
        }

        this.consent.optInOut(true)
        this._sync_opt_out_with_persistence()

        // Start queue after opting in
        this._start_queue_if_opted_in()

        // Restart session recording if it should now be enabled
        // (this handles the case where opt_out_capturing_by_default or cookieless_mode prevented it from starting)
        this.sessionRecording?.startIfEnabledOrStop()

        // Reinitialize surveys if we're in cookieless mode and just opted in
        if (this.config.cookieless_mode == COOKIELESS_ON_REJECT) {
            this.surveys?.loadIfEnabled()
            // Conversations doesn't load while opted out in cookieless mode; its remote config was
            // replayed by _reset() above (or arrived while opted out), so load it now.
            this.conversations?.loadIfEnabled()
        }

        // Don't capture if captureEventName is null or false, or if consent was already granted. Consent tools
        // often re-apply stored consent on every page load, which would otherwise send one event per page.
        if (!wasAlreadyGranted && (isUndefined(options?.captureEventName) || options?.captureEventName)) {
            this.capture(options?.captureEventName ?? '$opt_in', options?.captureProperties, { send_instantly: true })
        }

        // Covers an opt in that captures no event. Adopt a sibling subdomain's identity first, so that a read made
        // under the previous identity is dropped instead of reported under the new one.
        this.persistence?.syncCookieProperties()
        this._processCookieIdentityChange()
        this.featureFlags?.sendFlagCallsPendingCapture()

        if (this.config.capture_pageview) {
            this._captureInitialPageview()
        }
    }

    /**
     * Opts the user out of data capturing and persistence.
     *
     * {@label Privacy}
     *
     * @remarks
     * Disables event tracking and data persistence (cookies/localStorage) for this PostHog instance.
     * If `opt_out_persistence_by_default` is true, SDK persistence will also be disabled.
     * Pending queued and retrying events, logs, and buffered session recordings are discarded and
     * will not be sent (including after a subsequent `opt_in_capturing()`). If you need a final
     * pre-opt-out event delivered before opting out, capture it with `{ send_instantly: true }`
     * before calling `opt_out_capturing()`.
     *
     * @example
     * ```js
     * // opt user out (e.g., on privacy settings page)
     * posthog.opt_out_capturing()
     * ```
     *
     * @public
     */
    opt_out_capturing(): void {
        if (this.config.cookieless_mode === COOKIELESS_ALWAYS) {
            logger.warn(CONSENT_COOKIELESS_WARN)
            return
        }

        const wasAlreadyCookieless =
            this.config.cookieless_mode === COOKIELESS_ON_REJECT && this.get_distinct_id() === COOKIELESS_SENTINEL_VALUE

        this.consent.optInOut(false)
        this._lastObservedOptedOutAt = this.consent.optedOutAt()
        this._reconciledExplicitOptOut = !this.is_capturing() && this.consent.isExplicitlyOptedOut()

        if (this.config.cookieless_mode === COOKIELESS_ON_REJECT) {
            if (!wasAlreadyCookieless) {
                this._discardPendingCapturesForOptOut()
            }
            this._sync_opt_out_with_persistence()
            this._enterCookielessMode()
            return
        }

        try {
            this.sessionRecording?.discardOnOptOut()
        } catch (e) {
            // the opt-out itself must always take effect
            logger.error('could not discard session recording data on opt-out', e)
        }
        this._sync_opt_out_with_persistence()
    }

    private _enterCookielessMode(): void {
        const sessionRecording = this.sessionRecording
        // Identity changes must not let queued recorder work flush under the cookieless identity.
        sessionRecording?.dispose({ discardBufferedEvents: true })

        if (this.get_distinct_id() !== COOKIELESS_SENTINEL_VALUE) {
            this.heatmaps?.discardPending()
            this._reset(true, true)
        }
        this.register({
            distinct_id: COOKIELESS_SENTINEL_VALUE,
            $device_id: null,
        })
        // Detach the recorder before sessionManager goes away so pending work cannot outlive it.
        this._removeExtension(sessionRecording)
        this.sessionRecording = undefined
        this.sessionManager?.destroy()
        this.pageViewManager?.destroy()
        this.sessionManager = undefined
        this.sessionPropsManager = undefined
        if (this.config.capture_pageview) {
            this._captureInitialPageview()
        }
        // Pending consent does not start the queue; shared rejection must enable cookieless delivery too.
        this._start_queue_if_opted_in()
    }

    /**
     * Checks if the user has opted into data capturing.
     *
     * {@label Privacy}
     *
     * @remarks
     * Returns the current consent status for event tracking and data persistence.
     *
     * @example
     * ```js
     * if (posthog.has_opted_in_capturing()) {
     *     // show analytics features
     * }
     * ```
     *
     * @public
     *
     * @returns {boolean} current opt-in status
     */
    has_opted_in_capturing(): boolean {
        return this.consent.isOptedIn()
    }

    /**
     * Checks if the user has opted out of data capturing.
     *
     * {@label Privacy}
     *
     * @remarks
     * Returns the current consent status for event tracking and data persistence.
     *
     * In cookieless `'always'` mode this returns `true`, because the SDK does not store data for the user. Events are
     * still captured in this mode. To check if the SDK captures events, use `is_capturing()`.
     *
     * @example
     * ```js
     * if (posthog.has_opted_out_capturing()) {
     *     // disable analytics features
     * }
     * ```
     *
     * @public
     *
     * @returns {boolean} current opt-out status
     */
    has_opted_out_capturing(): boolean {
        return this.consent.isOptedOut()
    }

    /**
     * Returns the explicit consent status of the user.
     *
     * @remarks
     * This can be used to check if the user has explicitly opted in or out of data capturing, or neither. This does not
     * take the default config options into account, only whether the user has made an explicit choice, so this can be
     * used to determine whether to show an initial cookie banner or not.
     *
     * @example
     * ```js
     * const consentStatus = posthog.get_explicit_consent_status()
     * if (consentStatus === "granted") {
     *     // user has explicitly opted in
     * } else if (consentStatus === "denied") {
     *     // user has explicitly opted out
     * } else if (consentStatus === "pending"){
     *     // user has not made a choice, show consent banner
     * }
     * ```
     *
     * @public
     *
     * @returns The current explicit consent status.
     */
    get_explicit_consent_status(): 'granted' | 'denied' | 'pending' {
        const consent = this.consent.consent
        return consent === ConsentStatus.GRANTED ? 'granted' : consent === ConsentStatus.DENIED ? 'denied' : 'pending'
    }

    /**
     * Checks whether the PostHog library is currently capturing events.
     *
     * Usually this means that the user has not opted out of capturing, but the exact behaviour can be controlled by
     * some config options.
     *
     * Additionally, if the cookieless_mode is set to `'on_reject'`, we will capture events in cookieless mode if the
     * user has opted out or been defaulted to opt-out.
     *
     * {@label Privacy}
     *
     * @remarks
     * Controlled by `cookieless_mode`, `opt_out_persistence_by_default`, and `respect_dnt`.
     *
     * @returns Whether the SDK is capturing events.
     */
    is_capturing(): boolean {
        // Customer callbacks during reset must not emit events with a partially reset identity.
        if (this._isConsentTransition) {
            return false
        }
        if (this.config.cookieless_mode === COOKIELESS_ALWAYS) {
            return true
        }
        if (this.config.cookieless_mode === COOKIELESS_ON_REJECT) {
            return this.consent.isRejected() || this.consent.isOptedIn()
        } else {
            return !this.has_opted_out_capturing()
        }
    }

    /**
     * Clear the user's opt in/out status of data capturing and cookies/localstorage for this PostHog instance
     *
     * {@label Privacy}
     *
     * @public
     *
     */
    clear_opt_in_out_capturing(): void {
        this._reconcileCrossTabOptOut()
        this._lastObservedOptedOutAt = this.consent.optedOutAt()
        this._reconciledExplicitOptOut = false
        this.consent.reset()
        this.deadClicksAutocapture?.discardPending()
        this._sync_opt_out_with_persistence()
        this._startReplayIfConsentAllows()
    }

    // An opt-out stops and discards replay, so clearing stored consent has to start it again when
    // the default config allows capturing. When clearing consent leaves it pending under
    // `opt_out_capturing_by_default`, a running recorder stays: it holds what it recorded with consent.
    private _startReplayIfConsentAllows(): void {
        if (!this.has_opted_out_capturing()) {
            this.sessionRecording?.startIfEnabledOrStop()
        }
    }

    _is_bot(): boolean | undefined {
        if (navigator) {
            return isLikelyBot(navigator, this.config.custom_blocked_useragents)
        } else {
            return undefined
        }
    }

    _captureInitialPageview(): void {
        if (!document) {
            return
        }

        // If page is not visible, add a listener to detect when the page becomes visible
        // and trigger the pageview only then
        // This is useful to avoid `prerender` calls from Chrome/Wordpress/SPAs
        // that are not visible to the user

        if (document.visibilityState !== 'visible') {
            if (!this._visibilityStateListener) {
                this._visibilityStateListener = this._captureInitialPageview.bind(this)
                addEventListener(document, DOM_EVENT_VISIBILITYCHANGE, this._visibilityStateListener)
            }

            return
        }

        // Extra check here to guarantee we only ever trigger a single `$pageview` event
        if (!this._initialPageviewCaptured) {
            this._initialPageviewCaptured = true
            this.capture(EVENT_PAGEVIEW, { title: document.title }, { send_instantly: true })

            // After we've captured the initial pageview, we can remove the listener
            if (this._visibilityStateListener) {
                document.removeEventListener(DOM_EVENT_VISIBILITYCHANGE, this._visibilityStateListener)
                this._visibilityStateListener = null
            }
        }
    }

    /**
     * Enables or disables debug mode for detailed logging.
     *
     * @remarks
     * Debug mode logs all PostHog calls to the browser console for troubleshooting.
     * Can also be enabled by adding `?__posthog_debug=true` to the URL.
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
    debug(debug?: boolean): void {
        if (debug === false) {
            window?.console.log("You've disabled debug mode.")
            this.set_config({ debug: false })
        } else {
            window?.console.log(
                "You're now in debug mode. All calls to PostHog will be logged in your console.\nYou can disable this with `posthog.debug(false)`."
            )
            this.set_config({ debug: true })
        }
    }

    /**
     * Helper method to check if external API calls (flags/decide) should be disabled
     * Handles migration from old `advanced_disable_decide` to new `advanced_disable_flags`
     */
    _shouldDisableFlags(): boolean {
        // Check if advanced_disable_flags was explicitly set in original config
        const originalConfig = this._originalUserConfig || {}
        if ('advanced_disable_flags' in originalConfig) {
            return !!originalConfig.advanced_disable_flags
        }

        // Check if advanced_disable_flags was set post-init (different from default false)
        if (this.config.advanced_disable_flags !== false) {
            return !!this.config.advanced_disable_flags
        }

        // Check for post-init changes to advanced_disable_decide
        if (this.config.advanced_disable_decide === true) {
            logger.warn(
                "Config field 'advanced_disable_decide' is deprecated. Please use 'advanced_disable_flags' instead. " +
                    'The old field will be removed in a future major version.'
            )
            return true
        }

        // Fall back to migration logic for original user config
        return migrateConfigField(originalConfig, 'advanced_disable_flags', 'advanced_disable_decide', false, logger)
    }

    // `onError` is called when a hook throws. A hook that returns null discards the event, which
    // is not an error.
    private _runBeforeSend(data: CaptureResult, onError?: () => void): CaptureResult | null {
        if (isNullish(this.config.before_send)) {
            return data
        }

        // Some properties are required for the event to be ingested - e.g. `token`
        // carries the project api_key, and ingest rejects any event that arrives
        // without it (a 401). Snapshot which of these were present before the hooks
        // run, so we can tell if a hook removed one (the names are captured here, so
        // a hook that mutates `data.properties` in place can't hide the removal).
        const requiredProperties = Object.keys(data.properties ?? {}).filter(isKnownUnsafeEditableEventProperty)

        const fns = isArray(this.config.before_send) ? this.config.before_send : [this.config.before_send]
        let beforeSendResult: CaptureResult | null = data
        for (const fn of fns) {
            try {
                beforeSendResult = fn(beforeSendResult)
                if (isNullish(beforeSendResult)) {
                    const logMessage = `Event '${data.event}' was rejected in beforeSend function`
                    if (isKnownUnsafeEditableEvent(data.event)) {
                        logger.warn(`${logMessage}. This can cause unexpected behavior.`)
                    } else {
                        logger.info(logMessage)
                    }
                    return null
                }
                if (!beforeSendResult.properties || isEmptyObject(beforeSendResult.properties)) {
                    logger.warn(
                        `Event '${data.event}' has no properties after beforeSend function, this is likely an error.`
                    )
                }
            } catch (e) {
                logger.error(`Error in beforeSend function for event '${data.event}':`, e)
                onError?.()
                return null
            }
        }
        // If a beforeSend hook removed a property the event needs to be ingested
        // (e.g. a generic token/PII scrubber matching /token/i dropping `token`),
        // ingest would silently reject every such event with a 401. Drop the event
        // here and warn instead - we don't restore the property, since the removal
        // may have been intentional.
        for (const property of requiredProperties) {
            if (beforeSendResult.properties && isNullish(beforeSendResult.properties[property])) {
                logger.warn(
                    `Event '${data.event}' had its '${property}' property removed in a beforeSend function. This property is required for ingestion, so the event will be dropped.`
                )
                return null
            }
        }
        return beforeSendResult
    }

    /**
     * Returns the current page view ID.
     *
     * {@label Initialization}
     *
     * @public
     *
     * @returns The current page view ID, or undefined if no page view has been captured.
     */
    public getPageViewId(): string | undefined {
        return this.pageViewManager._currentPageview?.pageViewId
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
    captureTraceFeedback(traceId: string | number, userFeedback: string) {
        this.capture('$ai_feedback', {
            $ai_trace_id: String(traceId),
            $ai_feedback_text: userFeedback,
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
    captureTraceMetric(traceId: string | number, metricName: string, metricValue: string | number | boolean) {
        this.capture('$ai_metric', {
            $ai_trace_id: String(traceId),
            $ai_metric_name: metricName,
            $ai_metric_value: String(metricValue),
        })
    }

    private _checkLocalStorageForDebug(debugConfig: boolean | undefined) {
        const explicitlyFalse = isBoolean(debugConfig) && !debugConfig
        const isTrueInLocalStorage = localStore._is_supported() && localStore._get('ph_debug') === 'true'
        return explicitlyFalse ? false : isTrueInLocalStorage ? true : debugConfig
    }
}

safewrapClass(PostHog, ['identify'])

const add_dom_loaded_handler = function () {
    // Cross browser DOM Loaded support
    function dom_loaded_handler() {
        // function flag since we only want to execute this once
        if ((dom_loaded_handler as any).done) {
            return
        }
        ;(dom_loaded_handler as any).done = true

        enableRequestSending()

        each(instances, function (inst: PostHog) {
            inst._dom_loaded()
        })
    }

    if (document?.addEventListener) {
        if (document.readyState === 'complete') {
            // safari 4 can fire the DOMContentLoaded event before loading all
            // external JS (including this file). you will see some copypasta
            // on the internet that checks for 'complete' and 'loaded', but
            // 'loaded' is an IE thing
            dom_loaded_handler()
        } else {
            addEventListener(document, 'DOMContentLoaded', dom_loaded_handler, { capture: false })
        }

        return
    }

    // Only IE6-8 don't support `document.addEventListener` and we don't support them
    // so let's simply log an error stating PostHog couldn't be initialized
    // We're checking for `window` to avoid erroring out on a SSR context
    if (window) {
        logger.error("Browser doesn't support `document.addEventListener` so PostHog couldn't be initialized")
    }
}

export function init_from_snippet(): void {
    Config.SDK_DIST_CHANNEL = 'cdn'

    const snippetPostHog = assignableWindow['posthog']

    // The snippet stub always has an _i initialization queue, while a materialized SDK instance does not.
    // Multiple snippet init() calls can insert array.js more than once, so do not let a later execution replace
    // the live global instance (including an unloaded primary with loaded named instances).
    if (snippetPostHog && !isArray(snippetPostHog['_i']) && isFunction(snippetPostHog['init'])) {
        return
    }

    const posthogMain = (instances[PRIMARY_INSTANCE_NAME] = new PostHog())

    if (snippetPostHog) {
        /**
         * The snippet uses some clever tricks to allow deferred loading of array.js (this code)
         *
         * window.posthog is an array which the queue of calls made before the lib is loaded
         * It has methods attached to it to simulate the posthog object so for instance
         *
         * window.posthog.init("TOKEN", {api_host: "foo" })
         * window.posthog.capture("my-event", {foo: "bar" })
         *
         * ... will mean that window.posthog will look like this:
         * window.posthog == [
         *  ["my-event", {foo: "bar"}]
         * ]
         *
         * window.posthog[_i] == [
         *   ["TOKEN", {api_host: "foo" }, "posthog"]
         * ]
         *
         * If a name is given to the init function then the same as above is true but as a sub-property on the object:
         *
         * window.posthog.init("TOKEN", {}, "ph2")
         * window.posthog.ph2.people.set({foo: "bar"})
         *
         * window.posthog.ph2 == []
         * window.posthog.people == [
         *  ["set", {foo: "bar"}]
         * ]
         *
         */

        // Call all pre-loaded init calls properly

        const processedSnippetQueues: any[] = []
        each(snippetPostHog['_i'], function (item: [token: string, config: Partial<PostHogConfig>, name: string]) {
            if (item && isArray(item)) {
                const instance = posthogMain.init(item[0], item[1], item[2])

                const instanceSnippet = snippetPostHog[item[2]] || snippetPostHog

                if (instance.__loaded && processedSnippetQueues.indexOf(instanceSnippet) === -1) {
                    processedSnippetQueues.push(instanceSnippet)
                    // Crunch through the people queue first - we queue this data up &
                    // flush on identify, so it's better to do all these operations first
                    instance._execute_array.call(instance.people, instanceSnippet.people)
                    instance._execute_array(instanceSnippet)
                }
            }
        })

        // Eager loaders can finish before init(). Retain the primary queue until initialization succeeds.
        const peopleQueue = snippetPostHog.people
        if (!posthogMain.__loaded && isArray(snippetPostHog)) {
            const init = posthogMain.init
            let pending = true
            posthogMain.init = (token, config, name) => {
                const instance = init.call(posthogMain, token, config, name)
                if (pending && instance === posthogMain && instance.__loaded) {
                    pending = false
                    posthogMain.init = init
                    instance._execute_array.call(instance.people, peopleQueue)
                    instance._execute_array(snippetPostHog)
                }
                return instance
            }
        }
    }

    // Keep the snippet sentinel so another pasted snippet cannot replace live SDK methods with queue stubs.
    ;(posthogMain as any).__SV = 1
    assignableWindow['posthog'] = posthogMain

    add_dom_loaded_handler()
}

export function init_as_module(): PostHog {
    Config.SDK_DIST_CHANNEL = 'npm'
    const posthogMain = (instances[PRIMARY_INSTANCE_NAME] = new PostHog())

    add_dom_loaded_handler()

    return posthogMain
}
