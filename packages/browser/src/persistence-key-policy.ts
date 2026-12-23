import {
    ALIAS_ID_KEY,
    AUTOCAPTURE_DISABLED_SERVER_SIDE,
    CAMPAIGN_IDS_KEY,
    CAPTURE_RATE_LIMIT,
    CLIENT_SESSION_PROPS,
    CONVERSATIONS_LEGACY_TICKET_ID,
    CONVERSATIONS_LEGACY_USER_TRAITS,
    CONVERSATIONS_LEGACY_WIDGET_SESSION_ID,
    CONVERSATIONS_LEGACY_WIDGET_STATE,
    DEAD_CLICKS_ENABLED_SERVER_SIDE,
    ENABLE_PERSON_PROCESSING,
    ENABLED_FEATURE_FLAGS,
    ERROR_TRACKING_CAPTURE_EXTENSION_EXCEPTIONS,
    ERROR_TRACKING_SUPPRESSION_RULES,
    EVENT_TIMERS_KEY,
    EXCEPTION_CAPTURE_ENABLED_SERVER_SIDE,
    FLAG_CALL_REPORTED,
    FLAG_CALL_REPORTED_SESSION_ID,
    GROUPS,
    HEATMAPS_ENABLED_SERVER_SIDE,
    HEATMAPS_URL_ALLOWLIST,
    INITIAL_CAMPAIGN_PARAMS,
    INITIAL_PERSON_INFO,
    INITIAL_REFERRER_INFO,
    LEGACY_ACTIVE_FEATURE_FLAGS,
    LOGS_CAPTURE_ENABLED_SERVER_SIDE,
    PEOPLE_DISTINCT_ID_KEY,
    PERSISTENCE_EARLY_ACCESS_FEATURES,
    PERSISTENCE_FEATURE_FLAG_DETAILS,
    PERSISTENCE_FEATURE_FLAG_ERRORS,
    PERSISTENCE_FEATURE_FLAG_EVALUATED_AT,
    PERSISTENCE_FEATURE_FLAG_PAYLOADS,
    PERSISTENCE_FEATURE_FLAG_REQUEST_ID,
    PERSISTENCE_FACEBOOK_BROWSER_ID,
    PERSISTENCE_FACEBOOK_CLICK_ID,
    PERSISTENCE_MINIMAL_FLAG_CALLED_EVENTS,
    PERSISTENCE_OVERRIDE_FEATURE_FLAGS,
    PERSISTENCE_OVERRIDE_FEATURE_FLAG_PAYLOADS,
    PRODUCT_TOURS,
    PRODUCT_TOURS_ACTIVATED,
    PRODUCT_TOURS_ACTIVATED_SESSION,
    PRODUCT_TOURS_ENABLED_SERVER_SIDE,
    SDK_DEBUG_EXTENSIONS_INIT_METHOD,
    SDK_DEBUG_EXTENSIONS_INIT_TIME_MS,
    SDK_DEBUG_RECORDING_SCRIPT_NOT_LOADED,
    SDK_DEBUG_REPLAY_STALE_CONFIG,
    SDK_DEBUG_REPLAY_EVENT_TRIGGER_STATUS,
    SDK_DEBUG_REPLAY_LINKED_FLAG_TRIGGER_STATUS,
    SDK_DEBUG_REPLAY_MATCHED_RECORDING_TRIGGER_GROUPS,
    SDK_DEBUG_REPLAY_PENDING_TRIGGER_CONDITIONS,
    SDK_DEBUG_REPLAY_REMOTE_TRIGGER_MATCHING_CONFIG,
    SDK_DEBUG_REPLAY_TRIGGER_GROUPS_COUNT,
    SDK_DEBUG_REPLAY_URL_TRIGGER_STATUS,
    SESSION_ID,
    SESSION_RECORDING_EVENT_TRIGGER_ACTIVATED_SESSION,
    SESSION_RECORDING_START_REASON,
    SESSION_RECORDING_FIRST_FULL_SNAPSHOT_TIMESTAMP,
    SESSION_RECORDING_FLUSHED_SIZE,
    SESSION_RECORDING_IS_SAMPLED,
    SESSION_RECORDING_OVERRIDE_EVENT_TRIGGER,
    SESSION_RECORDING_OVERRIDE_LINKED_FLAG,
    SESSION_RECORDING_OVERRIDE_SAMPLING,
    SESSION_RECORDING_OVERRIDE_URL_TRIGGER,
    SESSION_RECORDING_PAST_MINIMUM_DURATION,
    SESSION_RECORDING_SAMPLE_RATE,
    SESSION_RECORDING_REMOTE_CONFIG,
    SESSION_RECORDING_TRIGGER_V2_GROUP_EVENT_PREFIX,
    SESSION_RECORDING_TRIGGER_V2_GROUP_SAMPLING_PREFIX,
    SESSION_RECORDING_TRIGGER_V2_GROUP_URL_PREFIX,
    SESSION_RECORDING_URL_TRIGGER_ACTIVATED_SESSION,
    SESSION_RECORDING_ENABLED_SERVER_SIDE,
    STORED_GROUP_PROPERTIES_KEY,
    STORED_PERSON_PROPERTIES_KEY,
    SURVEYS,
    SURVEYS_ACTIVATED,
    SURVEYS_ACTIVATED_SESSION,
    SURVEYS_ACTIVATED_TIMESTAMPS,
    SURVEYS_LOADED_AT,
    USER_ID,
    USER_STATE,
    WEB_VITALS_ALLOWED_METRICS,
    WEB_VITALS_ENABLED_SERVER_SIDE,
} from './constants'
import type { Properties, Property } from './types'
import { isNull, isObject } from '@posthog/core'

/**
 * - `event`: include the stored key/value on captured events as-is.
 * - `hidden`: keep the key in persistence only; never expose it on captured events.
 */
export type PersistenceKeyExposure = 'event' | 'hidden'

/**
 * Keys sharing a `storageGroup` are persisted together in their own storage
 * entry (`<name>__<group>`) instead of the main persistence blob, when the
 * `split_storage` config is enabled. Keys without a group
 * stay in the main blob. Members of one group are written in a single entry so
 * an atomic `register` of the whole group lands as one write (no torn state).
 */
export type PersistenceStorageGroup = 'flags' | 'surveys'

export const PERSISTENCE_STORAGE_GROUPS: readonly PersistenceStorageGroup[] = ['flags', 'surveys']

interface PersistenceKeyPolicyEntry {
    exposure: PersistenceKeyExposure
    storageGroup?: PersistenceStorageGroup
    /**
     * Per-request metadata that changes on every remote load even when the
     * meaningful content is unchanged. A volatile key never marks its storage
     * group dirty and is excluded from the group fingerprint, so a
     * volatile-only change does not rewrite — and cross-tab re-broadcast — a
     * large group entry. The freshest value rides along on the next content
     * write; the on-disk copy may lag in-memory until then.
     */
    volatile?: boolean
    shouldSkipFromEventProperties?: (value: Property) => boolean
}

const HIDDEN_POLICY: PersistenceKeyPolicyEntry = { exposure: 'hidden' }
const EVENT_POLICY: PersistenceKeyPolicyEntry = { exposure: 'event' }
const FLAGS_GROUP_POLICY: PersistenceKeyPolicyEntry = { exposure: 'hidden', storageGroup: 'flags' }
const FLAGS_VOLATILE_POLICY: PersistenceKeyPolicyEntry = {
    exposure: 'hidden',
    storageGroup: 'flags',
    volatile: true,
}

const buildPersistenceKeyPolicy = (
    groups: ReadonlyArray<readonly [PersistenceKeyPolicyEntry, readonly string[]]>,
    base: Record<string, PersistenceKeyPolicyEntry>
): Record<string, PersistenceKeyPolicyEntry> => {
    const result: Record<string, PersistenceKeyPolicyEntry> = {}
    Object.keys(base).forEach((key) => {
        result[key] = base[key]
    })
    groups.forEach(([policy, keys]) => {
        keys.forEach((key) => {
            result[key] = policy
        })
    })
    return result
}

// Runtime lookups only need keys that deviate from the default event-visible, main-blob behavior
// (hidden exposure, split storage groups, volatile freshness keys, or value-based event filtering).
const RUNTIME_PERSISTENCE_KEY_POLICY: Record<string, PersistenceKeyPolicyEntry> =
    /* @__PURE__ */ buildPersistenceKeyPolicy(
        [
            [
                HIDDEN_POLICY,
                [
                    PEOPLE_DISTINCT_ID_KEY,
                    ALIAS_ID_KEY,
                    CAMPAIGN_IDS_KEY,
                    EVENT_TIMERS_KEY,
                    PERSISTENCE_FACEBOOK_CLICK_ID,
                    PERSISTENCE_FACEBOOK_BROWSER_ID,
                    HEATMAPS_ENABLED_SERVER_SIDE,
                    HEATMAPS_URL_ALLOWLIST,
                    LOGS_CAPTURE_ENABLED_SERVER_SIDE,
                    ERROR_TRACKING_SUPPRESSION_RULES,
                    PRODUCT_TOURS_ENABLED_SERVER_SIDE,
                    SESSION_RECORDING_REMOTE_CONFIG,
                    SESSION_RECORDING_ENABLED_SERVER_SIDE,
                    SESSION_ID,
                    SESSION_RECORDING_FLUSHED_SIZE,
                    PERSISTENCE_EARLY_ACCESS_FEATURES,
                    PERSISTENCE_OVERRIDE_FEATURE_FLAGS,
                    PERSISTENCE_OVERRIDE_FEATURE_FLAG_PAYLOADS,
                    STORED_PERSON_PROPERTIES_KEY,
                    STORED_GROUP_PROPERTIES_KEY,
                    SURVEYS_ACTIVATED,
                    SURVEYS_ACTIVATED_SESSION,
                    SURVEYS_ACTIVATED_TIMESTAMPS,
                    PRODUCT_TOURS,
                    PRODUCT_TOURS_ACTIVATED,
                    PRODUCT_TOURS_ACTIVATED_SESSION,
                    FLAG_CALL_REPORTED,
                    FLAG_CALL_REPORTED_SESSION_ID,
                    PERSISTENCE_FEATURE_FLAG_ERRORS,
                    USER_STATE,
                    CLIENT_SESSION_PROPS,
                    CAPTURE_RATE_LIMIT,
                    INITIAL_CAMPAIGN_PARAMS,
                    INITIAL_REFERRER_INFO,
                    INITIAL_PERSON_INFO,
                    ENABLE_PERSON_PROCESSING,
                    // replay debug state: SessionRecording.sdkDebugProperties adds it to the events that carry replay debug properties
                    SDK_DEBUG_RECORDING_SCRIPT_NOT_LOADED,
                    SDK_DEBUG_REPLAY_STALE_CONFIG,
                    SDK_DEBUG_REPLAY_EVENT_TRIGGER_STATUS,
                    SDK_DEBUG_REPLAY_LINKED_FLAG_TRIGGER_STATUS,
                    SDK_DEBUG_REPLAY_MATCHED_RECORDING_TRIGGER_GROUPS,
                    SDK_DEBUG_REPLAY_PENDING_TRIGGER_CONDITIONS,
                    SDK_DEBUG_REPLAY_REMOTE_TRIGGER_MATCHING_CONFIG,
                    SDK_DEBUG_REPLAY_TRIGGER_GROUPS_COUNT,
                    SDK_DEBUG_REPLAY_URL_TRIGGER_STATUS,
                ],
            ],
            [
                FLAGS_GROUP_POLICY,
                [
                    ENABLED_FEATURE_FLAGS,
                    LEGACY_ACTIVE_FEATURE_FLAGS,
                    PERSISTENCE_FEATURE_FLAG_DETAILS,
                    PERSISTENCE_FEATURE_FLAG_PAYLOADS,
                    // Server gate for minimal $feature_flag_called events — internal state that must never
                    // leak into event properties.
                    PERSISTENCE_MINIMAL_FLAG_CALLED_EVENTS,
                ],
            ],
            [FLAGS_VOLATILE_POLICY, [PERSISTENCE_FEATURE_FLAG_REQUEST_ID, PERSISTENCE_FEATURE_FLAG_EVALUATED_AT]],
        ],
        {
            [SESSION_RECORDING_SAMPLE_RATE]: {
                exposure: 'event',
                shouldSkipFromEventProperties: isNull,
            },
            [SURVEYS]: { exposure: 'hidden', storageGroup: 'surveys' },
            [SURVEYS_LOADED_AT]: { exposure: 'hidden', storageGroup: 'surveys', volatile: true },
        }
    )

// Plain event-visible keys only; anything else belongs in RUNTIME_PERSISTENCE_KEY_POLICY.
export const PERSISTENCE_KEY_POLICY: Record<string, PersistenceKeyPolicyEntry> =
    /* @__PURE__ */ buildPersistenceKeyPolicy(
        [
            [
                EVENT_POLICY,
                [
                    AUTOCAPTURE_DISABLED_SERVER_SIDE,
                    EXCEPTION_CAPTURE_ENABLED_SERVER_SIDE,
                    ERROR_TRACKING_CAPTURE_EXTENSION_EXCEPTIONS,
                    WEB_VITALS_ENABLED_SERVER_SIDE,
                    DEAD_CLICKS_ENABLED_SERVER_SIDE,
                    WEB_VITALS_ALLOWED_METRICS,
                    SESSION_RECORDING_IS_SAMPLED,
                    SESSION_RECORDING_PAST_MINIMUM_DURATION,
                    SESSION_RECORDING_URL_TRIGGER_ACTIVATED_SESSION,
                    SESSION_RECORDING_EVENT_TRIGGER_ACTIVATED_SESSION,
                    SESSION_RECORDING_FIRST_FULL_SNAPSHOT_TIMESTAMP,
                    CONVERSATIONS_LEGACY_WIDGET_SESSION_ID,
                    CONVERSATIONS_LEGACY_TICKET_ID,
                    CONVERSATIONS_LEGACY_WIDGET_STATE,
                    CONVERSATIONS_LEGACY_USER_TRAITS,
                    GROUPS,
                    USER_ID,
                    SESSION_RECORDING_OVERRIDE_SAMPLING,
                    SESSION_RECORDING_OVERRIDE_LINKED_FLAG,
                    SESSION_RECORDING_OVERRIDE_URL_TRIGGER,
                    SESSION_RECORDING_OVERRIDE_EVENT_TRIGGER,
                    SDK_DEBUG_EXTENSIONS_INIT_METHOD,
                    SDK_DEBUG_EXTENSIONS_INIT_TIME_MS,
                    SESSION_RECORDING_START_REASON,
                ],
            ],
        ],
        RUNTIME_PERSISTENCE_KEY_POLICY
    )

const HIDDEN_KEY_PREFIXES = [
    SESSION_RECORDING_TRIGGER_V2_GROUP_EVENT_PREFIX,
    SESSION_RECORDING_TRIGGER_V2_GROUP_URL_PREFIX,
    SESSION_RECORDING_TRIGGER_V2_GROUP_SAMPLING_PREFIX,
]

const lookupPersistenceKeyPolicy = (
    table: Record<string, PersistenceKeyPolicyEntry>,
    key: string
): PersistenceKeyPolicyEntry | undefined =>
    table[key] || (HIDDEN_KEY_PREFIXES.some((prefix) => key.indexOf(prefix) === 0) ? HIDDEN_POLICY : undefined)

export const getRuntimePersistenceKeyPolicy = (key: string): PersistenceKeyPolicyEntry | undefined =>
    lookupPersistenceKeyPolicy(RUNTIME_PERSISTENCE_KEY_POLICY, key)

export const getPersistenceKeyPolicy = (key: string): PersistenceKeyPolicyEntry | undefined =>
    lookupPersistenceKeyPolicy(PERSISTENCE_KEY_POLICY, key)

// Storage can hold SDK state under these names, written by this version or an earlier one. This version keeps that
// state off events. A value the caller registers under one of them is stored under CALLER_PROPERTY_KEY_PREFIX and
// the name, so that no version mistakes it for SDK state or SDK state for it, and is sent under the name.
const SDK_STATE_EVENT_PROPERTY_NAMES: readonly string[] = [
    LEGACY_ACTIVE_FEATURE_FLAGS,
    PERSISTENCE_FEATURE_FLAG_PAYLOADS,
    SURVEYS_ACTIVATED,
    PRODUCT_TOURS,
    PRODUCT_TOURS_ACTIVATED,
    PRODUCT_TOURS_ENABLED_SERVER_SIDE,
]
const CALLER_PROPERTY_KEY_PREFIX = '$caller_property/'

// A name is stored with the prefix when it is one of those names or is the prefix and such a name, so every stored key
// decodes to exactly one name. Any other name, including one that starts with the prefix, is stored as it is.
const isStoredWithPrefix = (name: string): boolean => {
    let rest = name
    while (rest.indexOf(CALLER_PROPERTY_KEY_PREFIX) === 0) {
        rest = rest.slice(CALLER_PROPERTY_KEY_PREFIX.length)
    }
    return SDK_STATE_EVENT_PROPERTY_NAMES.indexOf(rest) !== -1
}

/** The persistence key of a property the caller registers. */
export const callerPropertyKey = (name: string): string =>
    isStoredWithPrefix(name) ? CALLER_PROPERTY_KEY_PREFIX + name : name

/** The properties the caller registers, keyed by their persistence keys. */
export const callerPropertyKeys = (properties: Properties): Properties => {
    if (!isObject(properties)) {
        return properties
    }
    const keyed: Properties = {}
    Object.keys(properties).forEach((name) => {
        keyed[callerPropertyKey(name)] = properties[name]
    })
    return keyed
}

/** The event property name of a persistence key. */
export const eventPropertyName = (key: string): string => {
    const name = key.slice(CALLER_PROPERTY_KEY_PREFIX.length)
    return key.indexOf(CALLER_PROPERTY_KEY_PREFIX) === 0 && isStoredWithPrefix(name) ? name : key
}
