import {
  FeatureFlagDetail,
  FeatureFlagResult,
  FeatureFlagValue,
  JsonType,
  PostHogFlagsResponse,
  PostHogV1FlagsResponse,
  PostHogV2FlagsResponse,
  PostHogFlagsAndPayloadsResponse,
  PartialWithRequired,
  PostHogFeatureFlagsResponse,
} from './types'
import { hasOwnProperty } from './utils/type-utils'

export const normalizeFlagsResponse = (
  flagsResponse:
    | PartialWithRequired<PostHogV2FlagsResponse, 'flags'>
    | PartialWithRequired<PostHogV1FlagsResponse, 'featureFlags' | 'featureFlagPayloads'>,
  decodePayload: (payload: any) => any = parsePayload
): PostHogFeatureFlagsResponse => {
  if ('flags' in flagsResponse) {
    // Convert v2 format to v1 format
    const featureFlags = getFlagValuesFromFlags(flagsResponse.flags)
    const featureFlagPayloads = getPayloadsFromFlags(flagsResponse.flags, decodePayload)

    return {
      ...flagsResponse,
      featureFlags,
      featureFlagPayloads,
    }
  } else {
    // Convert v1 format to v2 format
    const featureFlags = flagsResponse.featureFlags ?? {}
    const featureFlagPayloads = Object.fromEntries(
      Object.entries(flagsResponse.featureFlagPayloads || {}).map(([k, v]) => [k, decodePayload(v)])
    )

    const flags = Object.fromEntries(
      Object.entries(featureFlags).map(([key, value]) => [
        key,
        getFlagDetailFromFlagAndPayload(key, value, featureFlagPayloads[key]),
      ])
    )

    return {
      ...flagsResponse,
      featureFlags,
      featureFlagPayloads,
      flags,
    }
  }
}

function getFlagDetailFromFlagAndPayload(
  key: string,
  value: FeatureFlagValue,
  payload: JsonType | undefined
): FeatureFlagDetail {
  return {
    key: key,
    enabled: typeof value === 'string' ? true : value,
    variant: typeof value === 'string' ? value : undefined,
    reason: undefined,
    metadata: {
      id: undefined,
      version: undefined,
      payload: payload !== undefined ? JSON.stringify(payload) : undefined,
      description: undefined,
    },
  }
}

/**
 * Get the flag values from the flags v4 response.
 * @param flags - The flags
 * @returns The flag values
 */
export const getFlagValuesFromFlags = (flags: PostHogFlagsResponse['flags']): PostHogFlagsResponse['featureFlags'] => {
  return Object.fromEntries(
    Object.entries(flags ?? {})
      .map(([key, detail]) => [key, getFeatureFlagValue(detail)])
      .filter(([, value]): boolean => value !== undefined)
  )
}

/**
 * Get the payloads from the flags v4 response.
 * @param flags - The flags
 * @returns The payloads
 */
export const getPayloadsFromFlags = (
  flags: PostHogFlagsResponse['flags'],
  decodePayload: (payload: any) => any = parsePayload
): PostHogFlagsResponse['featureFlagPayloads'] => {
  const safeFlags = flags ?? {}
  return Object.fromEntries(
    Object.keys(safeFlags)
      .filter((flag) => {
        const details = safeFlags[flag]
        return !details.failed && details.enabled && details.metadata && details.metadata.payload !== undefined
      })
      .map((flag) => {
        const payload = safeFlags[flag].metadata?.payload as string
        return [flag, payload !== undefined ? decodePayload(payload) : undefined]
      })
  )
}

export const getFeatureFlagValue = (detail: FeatureFlagDetail | undefined): FeatureFlagValue | undefined => {
  return detail === undefined || detail.failed === true ? undefined : (detail.variant ?? detail.enabled)
}

export const parsePayload = (response: any): any => {
  if (typeof response !== 'string') {
    return response
  }

  try {
    return JSON.parse(response)
  } catch {
    return response
  }
}

/**
 * Get the normalized flag details from the flags and payloads.
 * This is used to convert things like bootstrap and stored feature flags and payloads to the v4 format.
 * This helps us ensure backwards compatibility.
 * If a key exists in the featureFlagPayloads that is not in the featureFlags, we treat it as a true feature flag.
 *
 * @param featureFlags - The feature flags
 * @param featureFlagPayloads - The feature flag payloads
 * @returns The normalized flag details
 */
export const createFlagsResponseFromFlagsAndPayloads = (
  featureFlags: PostHogV1FlagsResponse['featureFlags'],
  featureFlagPayloads: PostHogV1FlagsResponse['featureFlagPayloads'],
  decodePayload: (payload: any) => any = parsePayload
): PostHogFeatureFlagsResponse => {
  // If a feature flag payload key is not in the feature flags, we treat it as true feature flag.
  const allKeys = [...new Set([...Object.keys(featureFlags ?? {}), ...Object.keys(featureFlagPayloads ?? {})])]
  const flagValues = allKeys
    .filter((flag) => featureFlags?.[flag] !== undefined || Object.prototype.hasOwnProperty.call(featureFlagPayloads ?? {}, flag))
    .reduce((res: Record<string, FeatureFlagValue>, key) => ((res[key] = featureFlags?.[key] ?? true), res), {})

  const flagDetails: PostHogFlagsAndPayloadsResponse = {
    featureFlags: flagValues,
    featureFlagPayloads: featureFlagPayloads ?? {},
  }

  return normalizeFlagsResponse(flagDetails as PostHogV1FlagsResponse, decodePayload)
}

export const updateFlagValue = (flag: FeatureFlagDetail, value: FeatureFlagValue): FeatureFlagDetail => {
  return {
    ...flag,
    ...(flag?.failed
      ? { failed: false, metadata: flag.metadata ? { ...flag.metadata, payload: undefined } : undefined }
      : {}),
    enabled: getEnabledFromValue(value),
    variant: getVariantFromValue(value),
  }
}

export function getEnabledFromValue(value: FeatureFlagValue): boolean {
  return typeof value === 'string' ? true : value
}

/** Whether a flag value is on: `true`, or a variant that isn't an empty string. */
export function isEnabledFlagValue(value: FeatureFlagValue | undefined): boolean {
  return value === true || (typeof value === 'string' && value !== '')
}

export function getVariantFromValue(value: FeatureFlagValue): string | undefined {
  return typeof value === 'string' ? value : undefined
}

export const flagDetailsToResults = (
  flagDetails: Record<string, FeatureFlagDetail>,
  decodePayload: (payload: any) => JsonType = parsePayload,
  isEnabled: (value: FeatureFlagValue) => boolean = getEnabledFromValue
): FeatureFlagResult[] => {
  return Object.values(flagDetails)
    .filter((detail) => !detail.failed)
    .map((detail) => {
      const value = detail.variant ?? detail.enabled
      const rawPayload = detail.metadata?.payload
      return {
        key: detail.key,
        enabled: isEnabled(value),
        variant: getVariantFromValue(value),
        payload: rawPayload !== undefined ? decodePayload(rawPayload) : null,
      }
    })
}

/**
 * Strict allowlist of event properties kept on a minimal `$feature_flag_called` event.
 *
 * When the server gates a project into minimal flag-called events (see
 * {@link isMinimalFlagCalledEventsOn}) and the evaluated flag is not linked to an
 * experiment (`has_experiment === false`), the event is rebuilt from this list plus the
 * project's keep list.
 * Everything else — super properties, `$set`/`$set_once`, the `$feature/<key>`
 * enumeration, `$active_feature_flags`, and the context envelope — is dropped.
 *
 * The list holds the keys every SDK keeps. Client SDKs also keep
 * {@link MINIMAL_FLAG_CALLED_EVENT_CLIENT_PROPERTIES}. Entries are inert where an
 * SDK never sets them.
 */
export const MINIMAL_FLAG_CALLED_EVENT_CAMPAIGN_PROPERTIES = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
  'gad_source',
  'mc_cid',
  'gclid',
  'gclsrc',
  'dclid',
  'gbraid',
  'wbraid',
  'fbclid',
  'msclkid',
  'twclid',
  'li_fat_id',
  'igshid',
  'ttclid',
  'rdt_cid',
  'epik',
  'qclid',
  'sccid',
  'oppref',
  'bfcid',
  'irclid',
  '_kx',
] as const

export const MINIMAL_FLAG_CALLED_EVENT_PROPERTIES: readonly string[] = [
  // Flag identity
  '$feature_flag',
  '$feature_flag_response',
  '$feature_flag_has_experiment',
  // Evaluation debug
  '$feature_flag_id',
  '$feature_flag_version',
  '$feature_flag_reason',
  '$feature_flag_request_id',
  '$feature_flag_evaluated_at',
  '$feature_flag_error',
  'locally_evaluated',
  // Correctness-required processing controls
  '$groups',
  '$process_person_profile',
  '$geoip_disable',
  // Ingestion inputs. Ingestion fills `$ip` from the capture request only when the event has none.
  // A server SDK that attached the visitor's IP therefore must keep it. Ingestion treats an event
  // with a truthy `$cookieless_mode` as cookieless. Cookieless ingestion hashes `$ip`,
  // `$raw_user_agent`, `$host`, `$timezone` and `$cookieless_extra` into the distinct ID. It drops
  // an event that lacks the user agent, IP or host. These keys stay whether or not the event is
  // cookieless, because the `cookieless_mode` option or a `before_send` hook can mark an event
  // cookieless after minimization.
  '$ip',
  '$cookieless_mode',
  '$raw_user_agent',
  '$host',
  '$timezone',
  '$cookieless_extra',
  // Session-level attribution. The server session table derives session-initial UTM
  // and channel type from whichever event lands first in a session, so these keys must
  // survive minimization. The full `$referrer` URL is intentionally excluded.
  '$referring_domain',
  // Campaign params are stored as super properties under their bare names (no `$`
  // prefix). This list is kept in sync with the browser SDK's canonical `CAMPAIGN_PARAMS`
  // by an exhaustive browser regression test. Entries are inert on SDKs that never set them.
  ...MINIMAL_FLAG_CALLED_EVENT_CAMPAIGN_PROPERTIES,
  // Linkage / SDK identity
  '$session_id',
  '$window_id',
  '$lib',
  '$lib_version',
  '$device_id',
  '$is_server',
  // A release id is static and low-cardinality for the lifetime of a process, so a minimized
  // event keeps the release the read happened on. Inert on SDKs that never stamp it.
  '$release_id',
]

/**
 * Properties a minimal `$feature_flag_called` event keeps unless it carries the server marker
 * (`$is_server: true`). On a server event they describe the request being handled.
 */
export const MINIMAL_FLAG_CALLED_EVENT_CLIENT_PROPERTIES: readonly string[] = [
  // The server session table takes a session's entry URL from its first event and its end URL
  // from its last event. On a server, `$current_url` is the backend request URL.
  '$current_url',
  // The server session table takes a session's initial browser, OS, device type and viewport
  // from the first event in the session. It stores a missing value as an empty string. A minimal
  // event without these keys therefore blanks them.
  '$browser',
  '$browser_version',
  '$os',
  // Ingestion copies `$os_name` into `$os` for SDKs that report only `$os_name`, such as React Native.
  '$os_name',
  '$os_version',
  '$device_type',
  '$viewport_width',
  '$viewport_height',
]

/**
 * The keys of a project's keep list for minimal `$feature_flag_called` events, from
 * `minimalFlagCalledEventsKeep` on the `/flags` response or `minimal_flag_called_events_keep`
 * on the local-evaluation definitions. The server lists the event properties that the
 * project's test-account filter reads, so a minimal event still matches that filter.
 * Anything other than an array of strings yields an empty list. The result is a copy, so a later
 * change to `value` does not reach it.
 */
export const minimalFlagCalledEventsKeepOf = (value: unknown): string[] => {
  if (!Array.isArray(value)) {
    return []
  }
  const keys: string[] = []
  // `every` skips an empty slot. An index loop reads it as `undefined`.
  for (let i = 0; i < value.length; i++) {
    if (typeof value[i] !== 'string') {
      return []
    }
    keys.push(value[i])
  }
  return keys
}

/**
 * Whether a flags payload turns minimal `$feature_flag_called` events on. A server that sends a
 * keep list leaves out the boolean gate. SDKs that predate the list then send full events.
 * Never store the combined result as `true`. An older SDK that reads it from shared storage would send
 * minimal events without the listed properties.
 */
export const isMinimalFlagCalledEventsOn = (gate: unknown, keep: readonly string[]): boolean =>
  gate === true || keep.length > 0

/**
 * Builds the minimal `$feature_flag_called` property set from fully assembled event
 * properties. Constructs a new object from {@link MINIMAL_FLAG_CALLED_EVENT_PROPERTIES}
 * rather than deleting keys, so anything not explicitly allowlisted is structurally
 * excluded. An event without `$is_server: true` also keeps {@link MINIMAL_FLAG_CALLED_EVENT_CLIENT_PROPERTIES}.
 * The event's own marker decides this, so posthog-node 6 releases that call this without knowing
 * the list strip it too. Ingestion uses the same check to tell server events apart.
 * `transportKeys` names further keys to keep, such as the browser SDK's `token` and
 * `distinct_id` or the project's keep list. Each key is kept only when the event has it.
 */
export const minimizeFlagCalledEventProperties = (
  properties: Record<string, any>,
  transportKeys: readonly string[] = []
): Record<string, any> => {
  const minimal: Record<string, any> = {}
  const copyKey = (key: string): void => {
    // The server names some keys, so a key such as `toString` must not match an inherited member.
    if (hasOwnProperty.call(properties, key) && properties[key] !== undefined) {
      // Assigning `__proto__` would replace the prototype of the result.
      Object.defineProperty(minimal, key, {
        value: properties[key],
        enumerable: true,
        writable: true,
        configurable: true,
      })
    }
  }
  MINIMAL_FLAG_CALLED_EVENT_PROPERTIES.forEach(copyKey)
  if (properties.$is_server !== true) {
    MINIMAL_FLAG_CALLED_EVENT_CLIENT_PROPERTIES.forEach(copyKey)
  }
  transportKeys.forEach(copyKey)
  return minimal
}
