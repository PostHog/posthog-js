import type { FeatureFlagDetail, JsonType } from '@posthog/types'
import type { RemoteConfig } from './remote-config'

/**
 * Flags returns feature flags and their payloads
 */
export interface FlagsResponse extends RemoteConfig {
    featureFlags: Record<string, string | boolean>
    featureFlagPayloads: Record<string, JsonType>
    errorsWhileComputingFlags: boolean
    requestId?: string
    flags: Record<string, FeatureFlagDetail>
    evaluatedAt?: number
    /**
     * Server-controlled gate for minimal `$feature_flag_called` events. `true` only when the
     * project opted in; omitted otherwise. Without this field or a non-empty
     * `minimalFlagCalledEventsKeep`, full events are sent.
     */
    minimalFlagCalledEvents?: boolean
    /**
     * Event property keys that minimal `$feature_flag_called` events keep when the event has them.
     * A non-empty list also turns minimal events on. The server sends it in place of
     * `minimalFlagCalledEvents` when the project's test-account filter reads event properties.
     */
    minimalFlagCalledEventsKeep?: string[]
}
