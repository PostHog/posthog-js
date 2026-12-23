export const TOOLBAR_ID = '__POSTHOG_TOOLBAR__'
export const TOOLBAR_CONTAINER_CLASS = 'toolbar-global-fade-container'
export const SDK_DIST_CHANNEL = '$sdk_dist_channel'

export const PERSISTENCE_EARLY_ACCESS_FEATURES = '$early_access_features'
// Earlier versions store the enabled flag keys here. This version no longer writes it, but clears it with the other
// caches of a person, because an earlier version that reads it adds it to every event.
export const LEGACY_ACTIVE_FEATURE_FLAGS = '$active_feature_flags'
/** @deprecated Released versions of `@posthog/browser` import this name. */
export const PERSISTENCE_ACTIVE_FEATURE_FLAGS = LEGACY_ACTIVE_FEATURE_FLAGS
export const PERSISTENCE_FEATURE_FLAG_DETAILS = '$feature_flag_details'
export const PERSISTENCE_FEATURE_FLAG_ERRORS = '$feature_flag_errors'
export const PERSISTENCE_FEATURE_FLAG_EVALUATED_AT = '$feature_flag_evaluated_at'
export const PERSISTENCE_FEATURE_FLAG_REQUEST_ID = '$feature_flag_request_id'
export const PERSISTENCE_MINIMAL_FLAG_CALLED_EVENTS = '$minimal_flag_called_events'
export const ENABLED_FEATURE_FLAGS = '$enabled_feature_flags'
export const STORED_GROUP_PROPERTIES_KEY = '$stored_group_properties'
export const STORED_PERSON_PROPERTIES_KEY = '$stored_person_properties'
export const FLAG_CALL_REPORTED = '$flag_call_reported'
export const FLAG_CALL_REPORTED_SESSION_ID = '$flag_call_reported_session_id'
export const PERSISTENCE_FEATURE_FLAG_PAYLOADS = '$feature_flag_payloads'
export const PERSISTENCE_OVERRIDE_FEATURE_FLAGS = '$override_feature_flags'
export const PERSISTENCE_OVERRIDE_FEATURE_FLAG_PAYLOADS = '$override_feature_flag_payloads'
export const DOM_EVENT_VISIBILITYCHANGE = 'visibilitychange'
export const WEB_VITALS_ENABLED_SERVER_SIDE = '$web_vitals_enabled_server_side'
export const WEB_VITALS_ALLOWED_METRICS = '$web_vitals_allowed_metrics'

export const AUTOCAPTURE_DISABLED_SERVER_SIDE = '$autocapture_disabled_server_side'
export const EXCEPTION_CAPTURE_ENABLED_SERVER_SIDE = '$exception_capture_enabled_server_side'

/** Below surveys in the z-index hierarchy: surveys > support. */
export const Z_INDEX_CONVERSATIONS = 2147483644
