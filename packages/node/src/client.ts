import { version } from './version'

import {
  allSettled,
  ErrorTracking as CoreErrorTracking,
  EVENT_OPTION_LEGACY_PROPERTIES,
  FeatureFlagValue,
  isBlockedUA,
  isPlainObject,
  JsonType,
  isMinimalFlagCalledEventsOn,
  minimalFlagCalledEventsKeepOf,
  minimizeFlagCalledEventProperties,
  PostHogCaptureOptions,
  PostHogCoreStateless,
  PostHogEventProperties,
  PostHogFetchOptions,
  PostHogFetchResponse,
  PostHogFeatureFlagsResponse,
  PostHogFlagsAndPayloadsResponse,
  PostHogFlagsResponse,
  PostHogMetrics,
  PostHogPersistedProperty,
  PostHogTraces,
  PostHogLogs,
  type CaptureLogger,
  type CaptureLogOptions,
  inertSpan,
  Properties,
  resolveMetricsConfig,
  resolveTracesConfig,
  runWithActiveSpan,
  raceWithTimeout,
  safeSetTimeout,
  SyncSpanContextManager,
} from '@posthog/core'
import type {
  Metrics,
  PostHogFeatureFlagDetails,
  Span,
  SpanContextManager,
  StartSpanOptions,
  TraceSdkContext,
  UnresolvedFlagReason,
  PostHogFlagsKnownAbsentPropertyKeys,
} from '@posthog/core'
import {
  AllFlagsOptions,
  CaptureExceptionOptions,
  EventMessage,
  EventOptions,
  FeatureFlagError,
  FeatureFlagErrorType,
  FeatureFlagEvaluationRuntime,
  FeatureFlagOverrideOptions,
  FeatureFlagResult,
  FlagEvaluationOptions,
  GroupIdentifyMessage,
  IdentifyMessage,
  IPostHog,
  OverrideFeatureFlagsOptions,
  PostHogOptions,
  PreparedEventMessage,
  SendFeatureFlagsOptions,
  SetPersonPropertiesMessage,
  UnsetPersonPropertiesMessage,
} from './types'
import {
  EvaluatedFlagRecord,
  FeatureFlagEvaluations,
  FeatureFlagEvaluationsHost,
  FlagCalledEventParams,
} from './feature-flag-evaluations'
import {
  FLAGS_RESPONSE_WITHOUT_TYPED_VALUES_MESSAGE,
  isServerFailedFlagRecord,
  isUnreadableFlagRecord,
  ParsedFlagRecord,
  parsedFlagRecordOf,
  readFlagRecords,
} from './flags-response'
import { resolveAiTraceSampleRate, sampleAiTraceEvent } from './ai-trace-sampling'
import {
  applyFlagEventCapture,
  buildConfigVersion2FlagEvents,
  FlagEvent,
  FlagEventCapture,
  minimizeConfigVersion2FlagCalledProperties,
} from './flag-events'
import {
  type FeatureFlagEvaluationContext,
  FeatureFlagsPoller,
  groupsInRequest,
  InconclusiveMatchError,
  isUsableGroupKey,
  RequiresServerEvaluation,
} from './extensions/feature-flags/feature-flags'
import ErrorTracking from './extensions/error-tracking'
import { getActiveTraceProperties } from './extensions/error-tracking/trace-context'
import { PostHogMemoryStorage } from './storage-memory'
import { ContextData, ContextOptions, IPostHogContext } from './extensions/context/types'
import { AiEventCap, V1CaptureSender, type V1CaptureSenderConfig } from '@posthog/core/capture-v1'
import { AI_CAPTURE_ENDPOINT, ANALYTICS_CAPTURE_ENDPOINT, type CaptureEndpoint } from '@posthog/core/capture-v1'
import type { CaptureError } from '@posthog/core/capture-v1'
import { RemoteConfigPayloadError } from './remote-config-errors'
import { CaptureLane, type CaptureLaneConfig } from './capture-lane/lane'
import { ANALYTICS_MAX_EVENT_BYTES, CAPTURE_BATCH_TARGET_BYTES } from './capture-lane/limits'
import { type CaptureSettings, resolveCaptureSettings } from './capture-lane/settings'
import { type CaptureCompressor, resolveCaptureCodec, webCompressor } from '@posthog/core/capture-v1'
import { canonicalizeUuid, eventUuidv7 } from '@posthog/core/capture-v1'
import { readEventOptions } from '@posthog/core/capture-v1'
import {
  dropIdentifyStyleLegacyPersonProfile,
  fillIdentifyStylePersonProfile,
  fillLibraryProperties,
  fillOptions,
  fillProperties,
  isMergeableObject,
  isUnsetProperty,
  snapshotLayer,
} from './event-defaults'
import { AI_CAPTURE_ROUTE } from './ai-capture/routing'
import { notifyContextListeners } from './extensions/context/listeners'
import { getEventContext } from './extensions/context/event-context'
import { DEFAULT_EMAIL_REQUEST_MAX_RETRIES, DEFAULT_EMAIL_REQUEST_TIMEOUT_MS, EmailSender } from './emails/emails'
import type { Emails } from './emails/types'
import { resolveNodeLogsConfig } from './logs-config'
import { resolveWorkloadIdentity } from './workload-identity/config'

const MINIMUM_POLLING_INTERVAL = 5 * 1000
// setTimeout fires after 1ms for any delay above this, which would defeat the minimum.
const MAXIMUM_POLLING_INTERVAL = 2147483647
// The end of an exit flush's budget kept for cancelled sends to hand their records back to the queues.
const EXIT_FLUSH_SETTLE_MS = 500
const THIRTY_SECONDS = 30 * 1000
const MAX_CACHE_SIZE = 50 * 1000

const WAITUNTIL_DEBOUNCE_MS = 50
const WAITUNTIL_MAX_WAIT_MS = 500
const DEFAULT_NODE_HOST = 'https://us.i.posthog.com'

// Returns null when automatic polling is disabled (null or 0).
function resolveFeatureFlagsPollingInterval(
  interval: number | null | undefined,
  warn: (message: string) => void
): number | null {
  if (interval === null || interval === 0) {
    return null
  }
  if (typeof interval !== 'number' || Number.isNaN(interval)) {
    return THIRTY_SECONDS
  }
  if (interval < MINIMUM_POLLING_INTERVAL) {
    warn(
      `featureFlagsPollingInterval ${interval}ms is below the minimum, so it was raised to ${MINIMUM_POLLING_INTERVAL}ms. Set it to 0 or null to disable automatic polling.`
    )
    return MINIMUM_POLLING_INTERVAL
  }
  if (interval > MAXIMUM_POLLING_INTERVAL) {
    warn(
      `featureFlagsPollingInterval ${interval}ms is above the maximum timer delay, so it was lowered to ${MAXIMUM_POLLING_INTERVAL}ms. Set it to 0 or null to disable automatic polling.`
    )
    return MAXIMUM_POLLING_INTERVAL
  }
  return interval
}

// Process-wide dedup for deprecation warnings — without this, calling a deprecated
// method in a loop would spam logs. Matches Python's `warnings.warn` default-dedup behavior.
const _emittedDeprecations = new Set<string>()

function emitDeprecationWarningOnce(id: string, message: string, log: (message: string) => void = console.warn): void {
  if (_emittedDeprecations.has(id)) {
    return
  }
  _emittedDeprecations.add(id)
  log(`[PostHog] ${message}`)
}

/**
 * @internal — clears the process-wide deprecation dedup set. Test-only.
 */
export function _resetDeprecationWarningsForTests(): void {
  _emittedDeprecations.clear()
}

/**
 * 6.0 renamed these options to camelCase. The old names are deprecated aliases: they still work
 * in 6.x and log one deprecation error per process, and the camelCase name wins when both are set.
 */
const RENAMED_OPTIONS = [
  ['before_send', 'beforeSend'],
  ['custom_blocked_useragents', 'customBlockedUserAgents'],
  ['disable_capture_url_hashes', 'disableCaptureUrlHashes'],
  ['__preview_capture_bot_pageviews', '__previewCaptureBotPageviews'],
] as const

function resolveRenamedOptions(options: PostHogOptions): PostHogOptions {
  const resolved: Record<string, unknown> = { ...options }
  for (const [oldName, newName] of RENAMED_OPTIONS) {
    if (resolved[oldName] !== undefined && resolved[newName] === undefined) {
      resolved[newName] = resolved[oldName]
      emitDeprecationWarningOnce(
        `option ${oldName}`,
        `\`${oldName}\` is deprecated: use \`${newName}\` instead. The old name will be removed in the next major version.`,
        console.error
      )
    }
  }
  return resolved as PostHogOptions
}

function normalizeApiKey(value?: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** Why a project API key disables the client, or undefined when it is usable. Never includes the key. */
function apiKeyProblem(apiKey: string): string | undefined {
  if (!apiKey) {
    return 'No project API key was passed'
  }
  if (apiKey.startsWith('phx_')) {
    return 'A personal API key ("phx_...") was passed where the project API key ("phc_...") belongs'
  }
  return undefined
}

/** A content-free summary of an emitted event's payload for debug logs: names, uuids and counts only. */
function summarizeForDebugLog(payload: unknown): unknown {
  if (Array.isArray(payload)) {
    return `${payload.length} item(s)`
  }
  if (payload instanceof Error) {
    return `${payload.name}: ${payload.message}`
  }
  if (payload && typeof payload === 'object' && typeof (payload as { event?: unknown }).event === 'string') {
    const { event, uuid } = payload as { event: string; uuid?: unknown }
    return uuid === undefined ? { event } : { event, uuid }
  }
  return undefined
}

function normalizePersonalApiKey(value?: unknown): string | undefined {
  const normalizedValue = typeof value === 'string' ? value.trim() : ''
  return normalizedValue || undefined
}

/** Capture options plus a flag that the caller's uuid was already replaced, with its one warning. */
type LaneCaptureOptions = PostHogCaptureOptions & { _invalidUuidWarned?: boolean }

function isUnsetUuid(uuid: unknown): boolean {
  return uuid === undefined || uuid === null || uuid === ''
}

function isInvalidUuid(uuid: unknown): boolean {
  return !isUnsetUuid(uuid) && (typeof uuid !== 'string' || canonicalizeUuid(uuid) === undefined)
}

function normalizeHost(value?: unknown): string {
  const normalizedValue = typeof value === 'string' ? value.trim() : ''
  return normalizedValue || DEFAULT_NODE_HOST
}

/** Properties that set an option or a session field, kept on a minimal `$feature_flag_called` event. */
const FLAG_CALLED_OPTION_SOURCE_PROPERTIES = [
  '$cookieless_mode',
  '$ignore_sent_at',
  '$product_tour_id',
  '$process_person_profile',
  '$session_id',
  '$window_id',
]

/**
 * The options of a `captureException()` or `captureExceptionImmediate()` call. A string second
 * argument, or extra arguments after one that is not an object, is the 5.x positional form
 * `(error, distinctId, properties, uuid, flags)` (no `uuid` for the immediate variant): it still
 * works and logs one deprecation error per process.
 */
function readCaptureExceptionArgs(
  method: string,
  second: unknown,
  rest: unknown[],
  legacyHasUuid: boolean
): CaptureExceptionOptions {
  if (typeof second !== 'string' && (rest.length === 0 || isPlainObject(second))) {
    if (rest.length > 0) {
      emitDeprecationWarningOnce(
        `${method} extra arguments`,
        `${method}(error, options) ignores the arguments after the options object.`
      )
    }
    return isPlainObject(second) ? (second as CaptureExceptionOptions) : {}
  }
  emitDeprecationWarningOnce(
    `${method} positional arguments`,
    `${method}(error, distinctId, properties) is deprecated: pass an object instead, e.g. ` +
      `${method}(error, { distinctId, properties }). The old form will be removed in the next major version.`,
    console.error
  )
  const [properties, ...tail] = rest
  const [uuid, flags] = legacyHasUuid ? tail : [undefined, tail[0]]
  return {
    distinctId: (second ?? undefined) as string | undefined,
    properties: properties as CaptureExceptionOptions['properties'],
    uuid: uuid as string | undefined,
    flags: flags as FeatureFlagEvaluations | undefined,
  }
}

/**
 * A caller value threw while the client read the event, so the event is dropped as
 * `unserializable`. `original` only lets `prepareEventMessage()` reject as it did before; the drop
 * report never uses it, because its message can hold event data.
 */
class UnreadableEventError extends Error {
  constructor(readonly original: unknown) {
    super('A value in the event threw while it was read')
  }
}

/** Runs `read` over caller values; a throw becomes an `UnreadableEventError`. */
function readCallerValues<T>(read: () => T): T {
  try {
    return read()
  } catch (error) {
    throw new UnreadableEventError(error)
  }
}

/**
 * A copy of the event for `beforeSend`, so a hook that mutates it cannot change the caller's
 * objects or the `register()` and context defaults. Plain objects and arrays are copied all the
 * way down; class instances (`Date`, `Buffer`, custom classes) stay shared. The hook always gets
 * an `options` object it can write to.
 */
function isolateForBeforeSend(eventMessage: EventMessage): EventMessage {
  const isolated = copyPlainValues(eventMessage, new WeakMap()) as EventMessage
  isolated.options ??= {}
  return isolated
}

/** Only objects with no prototype or `Object.prototype`: a copy keeps no class or `toJSON` method. */
function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') {
    return false
  }
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

// `seen` keeps a circular value circular, so it serializes as it would without a hook.
function copyPlainValues(value: unknown, seen: WeakMap<object, unknown>): unknown {
  if (!Array.isArray(value) && !isPlainRecord(value)) {
    return value
  }
  const known = seen.get(value)
  if (known !== undefined) {
    return known
  }
  if (Array.isArray(value)) {
    const copy: unknown[] = new Array(value.length)
    seen.set(value, copy)
    value.forEach((item, index) => {
      copy[index] = copyPlainValues(item, seen)
    })
    return copy
  }
  const copy: Record<string, unknown> = Object.getPrototypeOf(value) === null ? Object.create(null) : {}
  seen.set(value, copy)
  for (const key of Object.keys(value)) {
    copy[key] = copyPlainValues(value[key], seen)
  }
  return copy
}

/**
 * The `$identify` properties: `$set` is the caller's `$set`, or every other property when there is
 * none; `$set_once` only when the caller gave one.
 */
function identifyEventProperties(properties: Record<string | number, any>): PostHogEventProperties {
  const { $set, $set_once, $anon_distinct_id, ...rest } = properties
  return {
    $set: $set || rest,
    ...($set_once !== undefined && $set_once !== null ? { $set_once } : {}),
    $anon_distinct_id: $anon_distinct_id ?? undefined,
  }
}

/** How one message type resolves identity and which layers may set which keys. */
type PrepareEventOptions = {
  /** The distinct id when neither the call nor the context gives one; otherwise a personless id is generated. */
  fallbackDistinctId?: string
  /** Whether the context session id fills `$session_id`. */
  contextSession?: boolean
  /** Properties that only the call sets: no layer fills them. */
  callOnlyProperties?: readonly string[]
  /**
   * The event is about a visitor who opted out, so no context or registered property or option fills it, and it takes
   * no active trace: any of those can identify the visitor. Its own properties and options, and the SDK's metadata such
   * as `$lib`, stay.
   */
  forOptedOutVisitor?: boolean
  /** Set the `distinct_id` property to the resolved distinct id. */
  distinctIdProperty?: boolean
  /** How a config version 2 flag event fixes its properties; see `flag-events.ts`. */
  flagEvent?: FlagEventCapture
  /**
   * Called when capture fails: `beforeSend` throws, or the event cannot be prepared or queued.
   * Not called when `beforeSend` discards the event.
   */
  onCaptureFailed?: () => void
}

/** `alias` never takes its target from a context or default, and reports the resolved id. */
const ALIAS_PREPARE_OPTIONS: PrepareEventOptions = { callOnlyProperties: ['alias'], distinctIdProperty: true }

/** The id, or undefined when it is missing, empty or only whitespace. */
function presentDistinctId(value: unknown): string | undefined {
  if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) {
    return undefined
  }
  // Stringified before beforeSend, so a hook that leaves the id alone never sends a non-string.
  return typeof value === 'string' ? value : String(value)
}

function positiveNumberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback
}

function nonNegativeIntegerOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback
}

function normalizeUnsetPersonProperties(value: string | string[]): string[] {
  const propertyNames = Array.isArray(value) ? value : [value]
  return propertyNames.filter(
    (propertyName): propertyName is string => typeof propertyName === 'string' && propertyName.trim().length > 0
  )
}

/**
 * Derive `$feature/{key}` and `$active_feature_flags` event properties from a flat
 * `{ key: value }` map returned by the legacy `sendFeatureFlags` path.
 */
function buildFlagEventProperties(flagValues: Record<string, FeatureFlagValue> | undefined): Record<string, any> {
  if (!flagValues) {
    return {}
  }
  const additionalProperties: Record<string, any> = {}
  for (const [feature, variant] of Object.entries(flagValues)) {
    additionalProperties[`$feature/${feature}`] = variant
  }
  const activeFlags = Object.keys(flagValues)
    .filter((flag) => flagValues[flag] !== false)
    .sort()
  if (activeFlags.length > 0) {
    additionalProperties['$active_feature_flags'] = activeFlags
  }
  return additionalProperties
}

// The flags service rejects longer lists, so they fail here instead of on a remote fallback.
const MAX_KNOWN_ABSENT_PROPERTY_KEYS = 1000
// Persons-table fields such as `created_at` are not person properties, so known absence never hides them.
const PERSON_METADATA_KEY_PREFIX = '__posthog_person_metadata__'

type KnownAbsentPropertyKeys = {
  /** The caller's lists, unchanged, for the `/flags` request. */
  request: PostHogFlagsKnownAbsentPropertyKeys
  person?: ReadonlySet<string>
  groups?: Record<string, ReadonlySet<string>>
}

/** Throws when a list is over the flags service limit; never truncates. */
function readKnownAbsentPropertyKeys(options: {
  personPropertyKeysKnownAbsent?: string[]
  groupPropertyKeysKnownAbsent?: Record<string, string[]>
}): KnownAbsentPropertyKeys {
  // Copies, so the keys sent to `/flags` are the ones validated and used locally.
  const personPropertyKeysKnownAbsent = options.personPropertyKeysKnownAbsent?.slice()
  const groupPropertyKeysKnownAbsent = options.groupPropertyKeysKnownAbsent
    ? Object.fromEntries(
        Object.entries(options.groupPropertyKeysKnownAbsent)
          // Plain JavaScript callers can pass an undefined list; skip it as the `/flags` body does.
          .filter(([, keys]) => keys !== undefined)
          .map(([groupType, keys]) => [groupType, keys.slice()])
      )
    : undefined
  const result: KnownAbsentPropertyKeys = {
    request: { personPropertyKeysKnownAbsent, groupPropertyKeysKnownAbsent },
  }
  if (personPropertyKeysKnownAbsent) {
    if (personPropertyKeysKnownAbsent.length > MAX_KNOWN_ABSENT_PROPERTY_KEYS) {
      throw new Error(`personPropertyKeysKnownAbsent allows at most ${MAX_KNOWN_ABSENT_PROPERTY_KEYS} keys`)
    }
    result.person = new Set(personPropertyKeysKnownAbsent.filter((key) => !key.startsWith(PERSON_METADATA_KEY_PREFIX)))
  }
  if (groupPropertyKeysKnownAbsent) {
    // No prototype, so a group type such as `constructor` has no inherited entry.
    const groups: Record<string, ReadonlySet<string>> = Object.create(null)
    for (const [groupType, keys] of Object.entries(groupPropertyKeysKnownAbsent)) {
      if (keys.length > MAX_KNOWN_ABSENT_PROPERTY_KEYS) {
        throw new Error(
          `groupPropertyKeysKnownAbsent allows at most ${MAX_KNOWN_ABSENT_PROPERTY_KEYS} keys per group type`
        )
      }
      groups[groupType] = new Set(keys)
    }
    result.groups = groups
  }
  return result
}

/**
 * @internal The exception capture that only one runtime can do, such as for the errors of `Bun.serve` handlers. It starts
 * with exception autocapture.
 */
export type RuntimeExceptionCapture = {
  stop: () => void
  /**
   * Captures the errors waiting for the end of the turn, and returns the flushes of the other clients that got one. An
   * error that the app's async error handler still handles keeps waiting for it, unless `force` is set, as at shutdown.
   */
  capturePending: (force?: boolean) => Array<() => Promise<void>>
}

// The actual exported Nodejs API.
export abstract class PostHogBackendClient extends PostHogCoreStateless implements IPostHog {
  private _memoryStorage = new PostHogMemoryStorage()

  private featureFlagsPoller?: FeatureFlagsPoller
  protected errorTracking: ErrorTracking
  private maxCacheSize: number
  public readonly options: PostHogOptions
  protected readonly context?: IPostHogContext
  private _metrics?: PostHogMetrics
  private _traces?: PostHogTraces
  private _logs?: PostHogLogs
  private _captureLogger?: CaptureLogger
  /** Resolved once on first event; `null` means no service name is configured. */
  private _serviceName?: string | null
  /** Read once while the client is constructed, so one process release id holds for its lifetime. */
  private readonly _releaseId?: string
  private _spanContext?: SpanContextManager

  // Created on first use, so a client that never calls captureAi has no AI lane.
  private readonly _captureLanes = new Map<CaptureEndpoint, CaptureLane>()
  private readonly _captureSettings: CaptureSettings
  private readonly _aiEventCap: AiEventCap
  private readonly _aiTraceSampleRate: number | undefined
  private _emails?: EmailSender
  private _isShutdown = false
  // Batches and events delivered when the last exit flush started. Undefined until the first one.
  private _deliveredAtLastExitFlush?: number
  // Capture lanes without a flush timer that hold queued events.
  private _lanesHoldingWithoutTimer = 0
  /** Whether this client captures full AI content: see `enableFullAiCapture` in `PostHogOptions`. */
  public readonly enableFullAiCapture: boolean
  /** Whether PostHog AI integrations redact content: see `privacyMode` in `PostHogOptions`. */
  public readonly privacyMode: boolean

  // Options from registerOptions(). Replaced, never mutated, so an event can keep the object it read.
  private _globalOptions: Record<string, unknown> = {}

  // Feature flag overrides for local testing/development
  private _flagOverrides?: Record<string, FeatureFlagValue>
  private _payloadOverrides?: Record<string, JsonType>

  // Server-controlled setting for minimal $feature_flag_called events. Single client-level setting,
  // last-writer-wins across the two signal sources (v2 /flags responses and the poller's
  // flag-definition loads) — both derive from the same per-team server config and converge.
  private _minimalFlagCalledEvents: boolean = false
  private _minimalFlagCalledEventsKeep: readonly string[] = []

  // Whether this client has logged that /flags sent records without typed values.
  private _loggedFlagsResponseWithoutTypedValues = false

  // Insertion-ordered LRU of the `$feature_flag_called` keys already reported per distinct id.
  // Map iteration order is insertion order, so the first entry is always the least recently used.
  private _distinctIdHasSentFlagCalls: Map<string, Set<string>>

  // The `$experiment_exposure` keys already reported per distinct id, kept apart from the
  // `$feature_flag_called` keys so that a reported call never suppresses its exposure. Same bound
  // and eviction. Shutdown clears it.
  private _experimentExposuresReported: Map<string, Set<string>> = new Map()

  /**
   * Snapshot of the `$feature_flag_called` dedupe state, keyed by distinct id.
   * Adding or deleting keys on the returned object does not affect deduplication;
   * assigning a whole object replaces the tracker.
   * @internal
   * @deprecated Not part of the public API; kept for backwards compatibility.
   */
  get distinctIdHasSentFlagCalls(): Record<string, Set<string>> {
    return Object.fromEntries(this._distinctIdHasSentFlagCalls)
  }

  set distinctIdHasSentFlagCalls(value: Record<string, Set<string>>) {
    this._distinctIdHasSentFlagCalls = new Map(Object.entries(value ?? {}))
  }

  // waitUntil debounce state (per-instance)
  private _waitUntilCycle?: {
    resolve: () => void
    startedAt: number
    timer: ReturnType<typeof setTimeout> | undefined
  }

  /**
   * Create a `PostHog` server client (`import { PostHog } from 'posthog-node'`).
   *
   * Keep one client for your server's lifetime and call `await client.shutdown()` on exit. For serverless handlers, reuse a module-scope client and call `await client.flush()`, or pass `waitUntil` in `PostHogOptions`.
   *
   * Passing an empty `apiKey` or a `phx_...` personal API key logs one error and disables the client (`isDisabled === true`). Passing a `phc_...` project token as `secretKey` throws an `Error`.
   *
   * #### Know what to await
   *
   * | Call | Methods | Reach for it when |
   * | --- | --- | --- |
   * | Don't `await` | `capture`, `captureAi`, `identify`, `alias`, `groupIdentify`, `setPersonProperties`, `unsetPersonProperties`, `captureException`, `captureLog`, `logger.*` | Queueing telemetry in memory on the request path without waiting on HTTP |
   * | `await` | `captureImmediate`, `captureAiImmediate`, `identifyImmediate`, `aliasImmediate`, `groupIdentifyImmediate`, `captureExceptionImmediate` | Waiting for an upload attempt to finish before a short-lived handler exits |
   * | `await` | `evaluateFlags`, `getFeatureFlagResult`, `getAllFlags`, `getAllFlagsAndPayloads`, `getRemoteConfigPayload`, `flush`, `shutdown`, `reloadFeatureFlags`, `waitForLocalEvaluationReady` | Reading flags, remote config, or draining queues |
   * | `await` (`{ data, error }`) | `emails.send`, `emails.get`, `emails.setPreferences` | Sending transactional email or updating preferences (never rejects) |
   *
   * @example
   * ```ts
   * // Basic initialization
   * import { PostHog } from 'posthog-node'
   *
   * const client = new PostHog('<ph_project_api_key>', {
   *   host: 'https://us.i.posthog.com',
   * })
   * ```
   *
   * @example
   * ```ts
   * // With a secret key (Project Secret API Key or Personal API Key) for local evaluation and emails
   * const client = new PostHog('<ph_project_api_key>', {
   *   host: 'https://us.i.posthog.com',
   *   secretKey: 'phs_...',
   * })
   * ```
   *
   * @example
   * ```ts
   * // With workload identity for local evaluation: no stored secret key
   * import { PostHog, fileSubjectToken } from 'posthog-node'
   *
   * const client = new PostHog('<ph_project_api_key>', {
   *   host: 'https://us.i.posthog.com',
   *   workloadIdentity: {
   *     projectId: 12345,
   *     subjectToken: fileSubjectToken('/var/run/secrets/posthog/token'),
   *   },
   * })
   * ```
   *
   * {@label Initialization}
   *
   * @param apiKey - Your PostHog project API key (`phc_...`)
   * @param options - Configuration options for the client
   */
  constructor(apiKey: string, options: PostHogOptions = {}) {
    options = resolveRenamedOptions(options)
    // Before super(), so a rejected configuration starts nothing.
    const workloadIdentity = resolveWorkloadIdentity(options, normalizeHost(options.host))
    const normalizedApiKey = normalizeApiKey(apiKey)
    const keyProblem = apiKeyProblem(normalizedApiKey)
    const normalizedOptions = {
      ...options,
      disabled: options.disabled || keyProblem !== undefined,
      // Node's default is higher than the shared core default (1000) because backend
      // workloads are more likely to burst-enqueue synchronously ahead of a flush.
      // Applied after the spread with a nullish fallback so a wrapper forwarding
      // `maxQueueSize: undefined` still gets the Node default, not the core one.
      maxQueueSize: options.maxQueueSize ?? 10000,
      flushInterval: options.flushInterval ?? 5000,
      host: normalizeHost(options.host),
      personalApiKey: normalizePersonalApiKey(options.secretKey ?? options.personalApiKey),
    }

    super(normalizedApiKey, normalizedOptions)

    this.options = normalizedOptions
    const superOptions: unknown = normalizedOptions.superOptions
    if (!this.disabled && superOptions !== undefined && superOptions !== null) {
      if (!isPlainObject(superOptions)) {
        console.error('[PostHog] superOptions takes an object; ignoring the value')
      } else {
        // The same store as registerOptions().
        this._globalOptions = { ...normalizedOptions.superOptions }
      }
    }
    const superProperties: unknown = normalizedOptions.superProperties
    if (!this.disabled && superProperties !== undefined && superProperties !== null) {
      if (!isPlainObject(superProperties)) {
        // console.error, not this._logger: the logger only prints in debug mode, and the properties are lost.
        console.error('[PostHog] superProperties takes an object; ignoring the value')
      } else if (Object.keys(superProperties).length > 0) {
        // The same store as register(), written directly because a constructor can't await it.
        this.props = { ...normalizedOptions.superProperties }
        this.setPersistedProperty(PostHogPersistedProperty.Props, this.props)
      }
    }
    if (keyProblem) {
      // console.error, not this._logger: the logger only prints in debug mode, and the client sends nothing.
      console.error(`[PostHog] ${keyProblem}, so the client is disabled.`)
    }
    this.warnIfCaptureModeSet()
    // console.error, not this._logger: the logger only prints in debug mode, and a bad option changes delivery.
    this._captureSettings = resolveCaptureSettings(normalizedOptions, (message) =>
      console.error(`[PostHog] ${message}`)
    )
    // console.warn, not this._logger: the logger only prints in debug mode.
    this._aiEventCap = new AiEventCap(this._captureSettings.ai.maxEventBytes, (message) =>
      console.warn(`[PostHog] ${message}`)
    )
    this._aiTraceSampleRate = resolveAiTraceSampleRate(normalizedOptions.aiTraceSampleRate, (message) =>
      console.warn(`[PostHog] ${message}`)
    )
    this.enableFullAiCapture = normalizedOptions.enableFullAiCapture === true
    this.privacyMode = normalizedOptions.privacyMode === true
    this.context = this.initializeContext()

    // console.warn, not this._logger: the logger only prints in debug mode, and the interval is changed.
    this.options.featureFlagsPollingInterval = resolveFeatureFlagsPollingInterval(
      normalizedOptions.featureFlagsPollingInterval,
      (message) => console.warn(`[PostHog] ${message}`)
    )

    if (typeof normalizedOptions.waitUntilDebounceMs === 'number') {
      this.options.waitUntilDebounceMs = Math.max(normalizedOptions.waitUntilDebounceMs, 0)
    }
    if (typeof normalizedOptions.waitUntilMaxWaitMs === 'number') {
      this.options.waitUntilMaxWaitMs = Math.max(normalizedOptions.waitUntilMaxWaitMs, 0)
    }

    if (
      !this.disabled &&
      (normalizedOptions.personalApiKey || workloadIdentity || normalizedOptions.flagDefinitionCacheProvider)
    ) {
      if (normalizedOptions.personalApiKey?.includes('phc_')) {
        throw new Error(
          'A project API key ("phc_...") was provided as secretKey or personalApiKey. Pass the project API key as the first constructor argument. For local evaluation, set secretKey (or the deprecated personalApiKey alias) to a server-only Project Secret API Key ("phs_...") or Personal API Key ("phx_...") with feature flag read access.'
        )
      }

      // Only start the poller if local evaluation is enabled (defaults to true for backward compatibility)
      const shouldEnableLocalEvaluation = normalizedOptions.enableLocalEvaluation !== false

      if (shouldEnableLocalEvaluation) {
        if (this.options.featureFlagsPollingInterval === null) {
          console.warn(
            '[PostHog] Automatic feature flag definition polling is disabled (featureFlagsPollingInterval is 0 or null). Definitions refresh only when you call reloadFeatureFlags().'
          )
        }
        this.featureFlagsPoller = new FeatureFlagsPoller({
          pollingInterval: this.options.featureFlagsPollingInterval,
          personalApiKey: normalizedOptions.personalApiKey,
          workloadIdentity,
          projectApiKey: normalizedApiKey,
          timeout: normalizedOptions.requestTimeout ?? 10000, // 10 seconds
          host: this.host,
          fetch: normalizedOptions.fetch,
          onError: (err: Error) => {
            this._events.emit('error', err)
          },
          onLoad: (count: number) => {
            this._events.emit('localEvaluationFlagsLoaded', count)
          },
          onMinimalFlagCalledEvents: (gate, keep) => {
            this._setMinimalFlagCalledEvents(gate, keep)
          },
          customHeaders: this.getCustomHeaders(),
          cacheProvider: normalizedOptions.flagDefinitionCacheProvider,
          strictLocalEvaluation: normalizedOptions.strictLocalEvaluation,
          evaluationContexts: normalizedOptions.evaluationContexts ?? normalizedOptions.evaluationEnvironments,
        })
      }
    }

    this._releaseId = CoreErrorTracking.getInjectedReleaseId()
    this.errorTracking = new ErrorTracking(this, normalizedOptions, this._logger)
    this._distinctIdHasSentFlagCalls = new Map()
    this.maxCacheSize = normalizedOptions.maxCacheSize || MAX_CACHE_SIZE
    if (!this.disabled) {
      this.registerExitFlush()
    }
  }

  /** Arranges to send what is still queued when the process exits on its own. Only the Node entrypoint can. */
  protected registerExitFlush(): void {}

  /**
   * Keeps the client alive for the exit flush while a capture lane without a flush timer holds events, since no timer
   * does. Only the Node entrypoint has an exit flush.
   */
  protected holdForExitFlush(_holding: boolean): void {}

  /** Queues the event on its capture lane instead of the core queue. */
  protected override enqueue(
    type: string,
    message: any,
    options?: PostHogCaptureOptions,
    explicitRoute?: string
  ): void {
    this.wrap(() => {
      if (this.optedOut) {
        this._events.emit(type, `Library is disabled. Not sending event. To re-enable, call posthog.optIn()`)
        return
      }
      const prepared = this._prepareLaneMessage(message, options)
      if (prepared === null) {
        return
      }
      this._captureLane(explicitRoute).enqueue(prepared)
      this._events.emit(type, prepared)
    })
    this.scheduleDebouncedFlush()
  }

  /** Sends the event through its capture lane's sender, without queueing it. */
  protected override async sendImmediate(
    type: string,
    message: any,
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
    const prepared = this._prepareLaneMessage(message, options)
    if (prepared === null) {
      return
    }
    try {
      await this._captureLane(explicitRoute).sendImmediate(prepared)
    } catch (err) {
      this._events.emit('error', err)
    }
  }

  private _prepareLaneMessage(message: any, options?: PostHogCaptureOptions): PostHogEventProperties | null {
    const { _invalidUuidWarned, ...captureOptions } = (options ?? {}) as LaneCaptureOptions
    // beforeSend already ran, so this is the hook's uuid; check it again, warning at most once per call.
    // A missing uuid is generated here, not by core's generator.
    const uuid = this._canonicalEventUuid(captureOptions.uuid, !_invalidUuidWarned) ?? eventUuidv7()
    const prepared = this.processBeforeEnqueue(this.prepareMessage(message, { ...captureOptions, uuid }))
    return prepared === null ? null : this.normalizeMessage(prepared)
  }

  /**
   * The canonical form of a caller's event uuid, or undefined when there is none to keep. An
   * invalid uuid is replaced with a generated one and a warning that never repeats the value.
   */
  private _canonicalEventUuid(uuid: unknown, warnIfInvalid = true): string | undefined {
    if (isUnsetUuid(uuid)) {
      return undefined
    }
    const canonical = typeof uuid === 'string' ? canonicalizeUuid(uuid) : undefined
    if (canonical !== undefined) {
      return canonical
    }
    if (warnIfInvalid) {
      // console.warn, not this._logger: the logger only prints in debug mode, and the event loses its uuid.
      console.warn('[PostHog] Replaced an invalid event uuid with a generated one; uuids must be RFC 4122 strings')
    }
    return eventUuidv7()
  }

  /**
   * Concurrent so a serverless handler waits for one round trip, not two. A
   * failed span export leaves the spans queued rather than rejecting, since
   * callers already treat `flush()` as safe to leave unwrapped.
   */
  private _flushEventsAndSpans(skipThrottledSpans = false): Promise<void> {
    // Pending captures land on their lanes first, so this flush sends them too.
    const events = this.flushWithPendingPromises().then(() => this._flushCaptureLanes())
    const others: Promise<unknown>[] = []
    if (this._traces && !(skipThrottledSpans && this._traces.throttled)) {
      others.push(this._traces.flush().catch(() => {}))
    }
    // Same as spans: an automatic flush leaves logs alone while the endpoint's Retry-After window is open.
    if (this._logs && !(skipThrottledSpans && this._logs.throttled)) {
      // Not `flush()`: it clears the logs timer, and a failure here must re-arm it.
      others.push(this._logs.flushInBackground())
    }
    if (others.length === 0) {
      return events
    }
    // Settled, not `all`: `all` rejects the moment the event flush does, and a
    // serverless host that treats this promise as the end of the invocation can
    // freeze it with the span or log request still open. The events rejection is
    // still the one the caller sees.
    return allSettled([events, ...others]).then(([eventsResult]) => {
      if (eventsResult.status === 'rejected') {
        throw eventsResult.reason
      }
    })
  }

  /**
   * Sends all queued events and spans, and resolves when every send has finished.
   * It does not reject when delivery fails: those failures arrive on the `'error'` event.
   *
   * It has no overall timeout. In an AWS Lambda handler, race it against the time the invocation
   * has left, and keep 100 ms to return. The race limits the wait. It does not cancel the flush.
   *
   * @example
   * ```ts
   * const remainingMs = Math.max(0, context.getRemainingTimeInMillis() - 100)
   * let timer: ReturnType<typeof setTimeout> | undefined
   * try {
   *   await Promise.race([
   *     client.flush(),
   *     new Promise((_, reject) => {
   *       timer = setTimeout(() => reject(new Error('PostHog flush timed out')), remainingMs)
   *     }),
   *   ])
   * } catch (err) {
   *   console.error('PostHog flush failed', err)
   * } finally {
   *   clearTimeout(timer)
   * }
   * ```
   */
  override async flush(): Promise<void> {
    // An app's crash handler often flushes and exits before the end of the turn, when autocapture would capture.
    this.errorTracking.capturePendingExceptions()
    return this._keepRuntimeAlive(this._flushEventsAndSpans())
  }

  /** Every lane flushes concurrently, so a slow lane only delays this promise, not the other lanes' sends. */
  private _flushCaptureLanes(): Promise<void> {
    return Promise.all([...this._captureLanes.values()].map((lane) => lane.flush())).then(() => {})
  }

  /** A flush a lane started on its own, from its timer or `flushAt`. */
  private _onLaneBackgroundFlush(laneFlush: Promise<void>): void {
    // Spans ride along, except while the traces queue is honouring a `Retry-After`
    // window; its own timer picks them up when the window closes.
    const traces = this._traces
    const flush =
      traces && !traces.throttled ? allSettled([laneFlush, traces.flush().catch(() => {})]).then(() => {}) : laneFlush
    void this._keepRuntimeAlive(flush)
  }

  private _keepRuntimeAlive(flushPromise: Promise<void>): Promise<void> {
    const waitUntil = this.options.waitUntil
    // Only register when no debounce promise is already keeping runtime alive
    if (waitUntil && !this._waitUntilCycle) {
      try {
        waitUntil(flushPromise.catch(() => {}))
      } catch {
        // waitUntil may throw outside request context
      }
    }
    return flushPromise
  }

  /**
   * Hands a metrics flush to `waitUntil` so a serverless invocation does not end before the flush timer fires.
   * Request-triggered flushes share one queued send and wait out a metrics backoff.
   * @internal
   */
  _flushMetricsWithinInvocation(): void {
    const waitUntil = this.options.waitUntil
    if (!waitUntil || !this._metrics) {
      return
    }
    try {
      waitUntil(this._metrics.flushCoalesced().catch(() => {}))
    } catch {
      // waitUntil may throw outside request context
    }
  }

  private scheduleDebouncedFlush(): void {
    // `waitUntil` is a serverless construct
    // if it doesn't exist, we can skip all the debounce logic and flush as normal
    const waitUntil = this.options.waitUntil
    if (!waitUntil) {
      return
    }

    if (this.disabled || this.optedOut) {
      return
    }

    if (!this._waitUntilCycle) {
      let resolve: () => void
      const promise = new Promise<void>((r) => {
        resolve = r
      })
      try {
        waitUntil(promise)
      } catch {
        // waitUntil may throw outside request context
        return
      }
      this._waitUntilCycle = { resolve: resolve!, startedAt: Date.now(), timer: undefined }
    }

    // Max time cap: if we've been debouncing too long, flush now to prevent
    // starvation from rapid concurrent captures. I.e., don't let a steady
    // stream of captures keep pushing the flush back indefinitely.
    const elapsed = Date.now() - this._waitUntilCycle.startedAt
    const maxWaitMs = this.options.waitUntilMaxWaitMs ?? WAITUNTIL_MAX_WAIT_MS
    const flushNow = elapsed >= maxWaitMs

    if (this._waitUntilCycle.timer !== undefined) {
      clearTimeout(this._waitUntilCycle.timer)
    }

    if (flushNow) {
      void this.resolveWaitUntilFlush()
      return
    }

    const debounceMs = this.options.waitUntilDebounceMs ?? WAITUNTIL_DEBOUNCE_MS
    this._waitUntilCycle.timer = safeSetTimeout(() => {
      void this.resolveWaitUntilFlush()
    }, debounceMs)
  }

  private _consumeWaitUntilCycle(): (() => void) | undefined {
    const cycle = this._waitUntilCycle
    if (cycle) {
      clearTimeout(cycle.timer)
      this._waitUntilCycle = undefined
    }
    return cycle?.resolve
  }

  private async resolveWaitUntilFlush(): Promise<void> {
    const resolve = this._consumeWaitUntilCycle()
    try {
      await this._flushEventsAndSpans()
    } catch {
      // Flush errors are already logged by flush() internals
    } finally {
      resolve?.()
    }
  }

  /**
   * Get a persisted property value from memory storage.
   *
   * @example
   * ```ts
   * // Get user ID
   * const userId = client.getPersistedProperty('userId')
   * ```
   *
   * @example
   * ```ts
   * // Get session ID
   * const sessionId = client.getPersistedProperty('sessionId')
   * ```
   *
   * {@label Initialization}
   *
   * @param key - The property key to retrieve
   * @returns The stored property value or undefined if not found
   */
  getPersistedProperty(key: PostHogPersistedProperty): any | undefined {
    return this._memoryStorage.getProperty(key)
  }

  /**
   * Set a persisted property value in memory storage.
   *
   * @example
   * ```ts
   * // Set user ID
   * client.setPersistedProperty('userId', 'user_123')
   * ```
   *
   * @example
   * ```ts
   * // Set session ID
   * client.setPersistedProperty('sessionId', 'session_456')
   * ```
   *
   * {@label Initialization}
   *
   * @param key - The property key to set
   * @param value - The value to store (null to remove)
   */
  setPersistedProperty(key: PostHogPersistedProperty, value: any | null): void {
    return this._memoryStorage.setProperty(key, value)
  }

  /**
   * Make an HTTP request using the configured fetch function or default fetch.
   *
   * @example
   * ```ts
   * // POST request
   * const response = await client.fetch('/api/endpoint', {
   *   method: 'POST',
   *   headers: { 'Content-Type': 'application/json' },
   *   body: JSON.stringify(data)
   * })
   * ```
   *
   * @internal
   *
   * {@label Initialization}
   *
   * @param url - The URL to fetch
   * @param options - Fetch options
   * @returns Promise resolving to the fetch response
   */
  fetch(url: string, options: PostHogFetchOptions): Promise<PostHogFetchResponse> {
    return this.options.fetch ? this.options.fetch(url, options) : fetch(url, options)
  }

  /** The lane for `route`; `captureAi` events use the AI lane, every other event the analytics lane. */
  private _captureLane(route?: string): CaptureLane {
    const endpoint = route === AI_CAPTURE_ROUTE ? AI_CAPTURE_ENDPOINT : ANALYTICS_CAPTURE_ENDPOINT
    let lane = this._captureLanes.get(endpoint)
    if (!lane) {
      const compressor = this.captureCompressor()
      lane = new CaptureLane(this._captureLaneConfig(endpoint), {
        sender: new V1CaptureSender(this.captureSenderConfig(endpoint, compressor), {
          fetch: (url, fetchOptions) => this.fetch(url, fetchOptions),
          onError: (error, summary) => this._reportCaptureLoss([error], summary),
          compress: (payload, codec) => compressor.compress(payload, codec),
          onMaxEventBytes: endpoint === AI_CAPTURE_ENDPOINT ? (value) => this._aiEventCap.observe(value) : undefined,
        }),
        onLocalDrops: (errors, summary) => this._reportCaptureLoss(errors, summary),
        onError: (error) => this._events.emit('error', error),
        onFlush: (messages) => this._events.emit('flush', messages),
        onAiContentRemoved: (event, bytesBeforeRemoval, bytesAfterRemoval, limit) => {
          const over = limit === undefined ? 'too large for PostHog' : `over the ${limit} byte limit for AI events`
          // console.warn, not this._logger: the logger only prints in debug mode. Names and sizes only, never content.
          console.warn(
            `[PostHog] Event ${event} has ${bytesBeforeRemoval} bytes of properties, ${over}, so it is sent without its content (${bytesAfterRemoval} bytes)`
          )
        },
        onBackgroundFlush: (flush) => this._onLaneBackgroundFlush(flush),
        onHoldingWithoutTimer: (holding) => {
          this._lanesHoldingWithoutTimer += holding ? 1 : -1
          this.holdForExitFlush(this._lanesHoldingWithoutTimer > 0)
        },
        logger: this._logger,
      })
      this._captureLanes.set(endpoint, lane)
    }
    return lane
  }

  private _captureLaneConfig(endpoint: CaptureEndpoint): CaptureLaneConfig {
    const isAi = endpoint === AI_CAPTURE_ENDPOINT
    // The AI queue cap bounds memory for large events, so it is kept as set and the AI lane flushes no later than when
    // its queue is full. The analytics queue keeps its floor at flushAt, so the flushAt trigger can always fire.
    const flushAt = isAi ? Math.min(this.flushAt, this._captureSettings.ai.maxQueueSize) : this.flushAt
    return {
      endpoint,
      flushAt,
      flushIntervalMs: this.options.flushInterval ?? 5000,
      maxBatchSize: Math.max(flushAt, this.options.maxBatchSize ?? 100),
      maxQueueSize: isAi
        ? this._captureSettings.ai.maxQueueSize
        : Math.max(this.flushAt, this.options.maxQueueSize ?? 10000),
      targetBatchBytes: CAPTURE_BATCH_TARGET_BYTES,
      maxEventBytes: isAi ? () => this._aiEventCap.limit() : () => ANALYTICS_MAX_EVENT_BYTES,
      maxEventBytesOf: isAi ? 'properties' : 'event',
      removeAiContentWhenTooLarge: isAi,
    }
  }

  /** Emits each error; with no `'error'` listener, logs `summary` once instead, since the events are lost. */
  private _reportCaptureLoss(errors: CaptureError[], summary: string): void {
    const errorListeners = this._events.events['error']?.length ?? 0
    for (const error of errors) {
      this._events.emit('error', error)
    }
    if (errorListeners === 0) {
      // console.warn, not this._logger: the logger only prints in debug mode.
      console.warn(`[PostHog] ${summary}`)
    }
  }

  /**
   * Compresses capture request bodies. The edge build uses CompressionStream; the Node
   * entrypoint overrides this with node:zlib.
   *
   * @internal
   */
  protected captureCompressor(): CaptureCompressor {
    return webCompressor
  }

  private captureSenderConfig(path: CaptureEndpoint, compressor: CaptureCompressor): V1CaptureSenderConfig {
    const laneSettings = path === AI_CAPTURE_ENDPOINT ? this._captureSettings.ai : this._captureSettings.analytics
    const compression = resolveCaptureCodec(laneSettings.compression, compressor, (fallback) =>
      this._logger.debug(`zstd compression is not available in this runtime; ${path} uses ${fallback} instead`)
    )
    return {
      host: this.host,
      path,
      projectToken: this.projectToken,
      libraryId: this.getLibraryId(),
      libraryVersion: this.getLibraryVersion(),
      userAgent: this.getCustomUserAgent() || undefined,
      historicalMigration: this.historicalMigration,
      compression,
      requestTimeoutMs: laneSettings.requestTimeoutMs,
      maxRetries: this._captureSettings.maxRetries,
      isDebug: this.isDebug,
    }
  }

  private warnIfCaptureModeSet(): void {
    const captureMode = typeof process !== 'undefined' ? process.env?.POSTHOG_CAPTURE_MODE : undefined
    if (captureMode !== undefined) {
      // console.warn, not this._logger: the logger only prints in debug mode, which cannot be on yet.
      console.warn('[PostHog] POSTHOG_CAPTURE_MODE is no longer read. Capture always uses capture v1.')
    }
  }

  /**
   * Get the library version from package.json.
   *
   * @example
   * ```ts
   * // Get version
   * const version = client.getLibraryVersion()
   * console.log(`Using PostHog SDK version: ${version}`)
   * ```
   *
   * {@label Initialization}
   *
   * @returns The current library version string
   */
  getLibraryVersion(): string {
    return version
  }

  /**
   * The `posthog.metrics` API: a statsd-style pre-aggregating metrics client — alpha.
   * Samples are folded into per-series aggregates in memory and flushed
   * periodically as one OTLP data point per series per window, so recording
   * from hot paths is cheap. Configure via the `metrics` client option.
   *
   * @example
   * ```ts
   * client.metrics.count('jobs.processed', 1, { attributes: { queue: 'default' } })
   * client.metrics.gauge('queue.depth', 42)
   * client.metrics.histogram('job.duration', 187, { unit: 'ms' })
   * ```
   *
   * {@label Metrics}
   */
  public get metrics(): Metrics {
    if (!this._metrics) {
      // Lazy: `this` is the MetricsHost (isDisabled/optedOut/_sendMetricsBatch
      // live on PostHogCoreStateless), so nothing is set up until first use.
      this._metrics = new PostHogMetrics(this, resolveMetricsConfig(this.options.metrics), this._logger)
    }
    return this._metrics
  }

  /**
   * The `posthog.logs` pipeline, built on first use.
   */
  private get _logsPipeline(): PostHogLogs {
    if (!this._logs) {
      const config = resolveNodeLogsConfig(this.options.logs, {
        serviceName: this._resolveServiceName() ?? undefined,
        hostResourceAttributes: this.hostResourceAttributes(),
      })
      this._logs = new PostHogLogs(
        this,
        config,
        this._logger,
        () => this._logContext(),
        (fn) => fn(),
        undefined,
        undefined,
        () => this.disabled || this.optedOut
      )
    }
    return this._logs
  }

  /** Identity attached to each log record, from the current `withContext`. */
  private _logContext(): { distinctId?: string; sessionId?: string } {
    const context = this.context?.get()
    return { distinctId: context?.distinctId, sessionId: context?.sessionId }
  }

  /**
   * Captures one structured log record to PostHog Logs. Attaches the active span's
   * ids and the `withContext` person and session unless the options set their own.
   *
   * {@label Logs}
   *
   * @example
   * ```ts
   * client.captureLog({ body: 'payment failed', level: 'error', attributes: { code: 'E001' } })
   * ```
   */
  captureLog(options: CaptureLogOptions): void {
    let record = options
    if (!options.trace_id && !options.span_id) {
      const span = this.getActiveSpan()
      const traceId = span?.traceId
      const spanId = span?.spanId
      if (traceId && spanId) {
        const flags = parseInt(span?.traceparent()?.split('-')[3] ?? '', 16)
        record = {
          ...options,
          trace_id: traceId,
          span_id: spanId,
          ...(options.trace_flags === undefined && !Number.isNaN(flags) && { trace_flags: flags }),
        }
      }
    }
    this._logsPipeline.captureLog(record)
    // A handler that only logs still has to hold the invocation open.
    this.scheduleDebouncedFlush()
  }

  /**
   * Per-level logger: `client.logger.info('message', { attributes })`. Equivalent to
   * `captureLog` at the matching severity.
   *
   * {@label Logs}
   *
   * @example
   * ```ts
   * client.logger.info('checkout completed', { order_id: 'ord_789' })
   * client.logger.error('payment failed', { code: 'E001' })
   * ```
   */
  public get logger(): CaptureLogger {
    if (!this._captureLogger) {
      const log =
        (level: NonNullable<CaptureLogOptions['level']>) =>
        (body: string, attributes?: CaptureLogOptions['attributes']): void =>
          this.captureLog({ body, level, attributes })
      this._captureLogger = {
        trace: log('trace'),
        debug: log('debug'),
        info: log('info'),
        warn: log('warn'),
        error: log('error'),
        fatal: log('fatal'),
      }
    }
    return this._captureLogger
  }

  /**
   * Send transactional email from PostHog templates or inline code, read send status, and update topic preferences.
   *
   * - **Credentials and scopes.** Needs `secretKey` (`phs_...`). `send` needs `transactional_email:write`, `get` needs `transactional_email:read` or `transactional_email:write`, `setPreferences` needs `messaging_preference:write`, and `hog_flow:write` keys cover all three. Set `enableLocalEvaluation: false` when the key is only for email.
   * - **Routing and retries.** Requests go to `appHost`, or the PostHog Cloud app host for `host`. Configure `emailRequestTimeoutMs` and `emailRequestMaxRetries` per client.
   * - **Result handling.** `send`, `get`, and `setPreferences` resolve to `{ data, error }` and never reject. `data.id` is the queued email's ID for `get`.
   * - **Lifecycle.** A disabled client returns `client_disabled`, and a shut-down client returns `client_closed`.
   *
   * @example
   * ```ts
   * const client = new PostHog('phc_...', { secretKey: 'phs_...', host: 'https://eu.i.posthog.com' })
   * const { data, error } = await client.emails.send({
   *   to: 'user@example.com',
   *   templateKey: 'welcome',
   *   subject: 'Welcome to Acme',
   *   html: '<p>Hi Ada, welcome to Acme.</p>',
   *   distinctId: 'user_123',
   *   idempotencyKey: 'welcome:user_123',
   * })
   * if (error) {
   *   console.error(error.code, error.message)
   * } else {
   *   const status = await client.emails.get(data.id) // later, for example from a job
   * }
   *
   * // From a preference center: opt out of one topic, keep the rest
   * await client.emails.setPreferences({ to: 'user@example.com', topics: { newsletter: false } })
   * ```
   *
   * {@label Emails}
   */
  public get emails(): Emails {
    if (!this._emails) {
      this._emails = new EmailSender(
        {
          secretKey: this.options.personalApiKey,
          host: this.host,
          appHost: this.options.appHost,
          requestTimeoutMs: positiveNumberOr(this.options.emailRequestTimeoutMs, DEFAULT_EMAIL_REQUEST_TIMEOUT_MS),
          maxRetries: nonNegativeIntegerOr(this.options.emailRequestMaxRetries, DEFAULT_EMAIL_REQUEST_MAX_RETRIES),
          migratedFrom: this.options.migratedFrom,
          reactRenderer: this.options.reactEmailRenderer,
        },
        {
          fetch: (url, fetchOptions) => this.fetch(url, fetchOptions),
          isDisabled: () => this.disabled,
          isClosed: () => this._isShutdown,
          logger: this._logger,
          userAgent: this.getCustomUserAgent() || undefined,
        }
      )
    }
    return this._emails
  }

  /**
   * Active-span tracking. Overridden by the Node entrypoint with an
   * `AsyncLocalStorage`-backed manager; the edge build keeps this synchronous
   * fallback, matching how `initializeContext` already differs between them.
   */
  protected initializeSpanContextManager(): SpanContextManager {
    return new SyncSpanContextManager()
  }

  /**
   * Runtime-detected OTLP resource attributes for every span. Overridden by the
   * Node entrypoint with the host OS; the edge build contributes none, keeping
   * `node:os` out of an edge bundle, which cannot resolve it.
   */
  protected hostResourceAttributes(): Record<string, string> {
    return {}
  }

  /**
   * Active-span tracking, built on first use. Lives on the client rather than
   * on the traces pipeline because a client with tracing off still activates a
   * pass-through span, so it needs the same store the pipeline would use.
   */
  private get _spanContextManager(): SpanContextManager {
    if (!this._spanContext) {
      this._spanContext = this.initializeSpanContextManager()
    }
    return this._spanContext
  }

  /**
   * The traces pipeline, built on first use. Returns `undefined` when the
   * `traces` client option is absent — tracing is off until configured.
   */
  private get _tracesPipeline(): PostHogTraces | undefined {
    if (!this.options.traces) {
      return undefined
    }
    if (!this._traces) {
      this._traces = new PostHogTraces(
        this,
        resolveTracesConfig(this.options.traces, this.hostResourceAttributes(), this._logger),
        this._logger,
        () => this._tracingContext(),
        this._spanContextManager,
        // A handler that only traces still has to hold the invocation open.
        () => this.scheduleDebouncedFlush()
      )
    }
    return this._traces
  }

  /**
   * PostHog context attached to every span, so traces join back to persons and
   * sessions. A server process has no ambient identity, so these come from the
   * current request context — the Express/NestJS middleware or `withContext`.
   */
  private _tracingContext(): TraceSdkContext {
    const context = this.context?.get()
    return { distinctId: context?.distinctId, sessionId: context?.sessionId }
  }

  /**
   * Starts a span without making it active — for work that can't wrap a
   * callback. Prefer `withSpan`, which ends the span for you.
   *
   * Always returns a handle, so calling code never has to branch: when the
   * `traces` option is absent, the SDK is disabled, or the user has opted out,
   * the handle is inert and nothing is exported. An inert handle given a
   * `parent` header still returns it from `traceparent()`, so a service with
   * tracing off passes a distributed trace through instead of severing it.
   *
   * {@label Traces}
   *
   * @experimental Subject to change in a minor release.
   *
   * @example
   * ```ts
   * const span = posthog.startSpan('checkout', { attributes: { plan: 'pro' } })
   * span.setAttribute('cart.items', 3)
   * span.end()
   * ```
   */
  startSpan(name: string, options?: StartSpanOptions): Span {
    return this._tracesPipeline?.startSpan(name, options) ?? inertSpan(options, this._spanContextManager.active())
  }

  /**
   * Runs a callback with a span active for its duration and ends the span for
   * you — at return for a sync callback, at settle for an async one. Takes an
   * optional `StartSpanOptions` between the name and the callback:
   * `withSpan(name, fn)` or `withSpan(name, options, fn)`.
   *
   * Spans started inside the callback nest under it automatically. If the
   * callback throws or rejects, the span records the exception and the original
   * error is rethrown unchanged. A callback that ends the span itself gets the
   * rethrow but not the recording, since the span is already exported by then.
   *
   * Spans nest across `await` only on the Node runtime, which tracks the active
   * span with `AsyncLocalStorage`. The edge build restores the active span when
   * the callback returns its promise, so spans started after an `await` there
   * begin a new trace.
   *
   * {@label Traces}
   *
   * @experimental Subject to change in a minor release.
   *
   * @example
   * ```ts
   * await posthog.withSpan('POST /checkout', { parent: req.get('traceparent') }, async (span) => {
   *   span.setAttribute('plan', user.plan)
   *   return processOrder()
   * })
   * ```
   */
  withSpan<T>(name: string, fn: (span: Span) => T): T
  withSpan<T>(name: string, options: StartSpanOptions, fn: (span: Span) => T): T
  withSpan<T>(name: string, optionsOrFn: StartSpanOptions | ((span: Span) => T), maybeFn?: (span: Span) => T): T {
    const options = typeof optionsOrFn === 'function' ? undefined : optionsOrFn
    const fn = (typeof optionsOrFn === 'function' ? optionsOrFn : maybeFn) as (span: Span) => T

    const pipeline = this._tracesPipeline
    if (!pipeline) {
      // Tracing off: still run the callback exactly once, with an inert handle.
      // A handle carrying an inbound `parent` is activated, so `getActiveSpan()`
      // inside the callback can propagate the trace onward.
      return runWithActiveSpan(this._spanContextManager, inertSpan(options, this._spanContextManager.active()), fn)
    }
    return options ? pipeline.withSpan(name, options, fn) : pipeline.withSpan(name, fn)
  }

  /**
   * The span currently active on this async execution path, or `null` outside
   * any `withSpan` callback.
   *
   * On the edge build this returns `null` after an `await`, because the active
   * span is tracked synchronously there.
   *
   * {@label Traces}
   *
   * @experimental Subject to change in a minor release.
   *
   * @example
   * ```ts
   * // Propagate the trace to another service
   * const traceparent = posthog.getActiveSpan()?.traceparent()
   * await fetch(url, { headers: traceparent ? { traceparent } : {} })
   * ```
   */
  getActiveSpan(): Span | null {
    // Read from the store directly rather than through the pipeline: the two
    // share one manager, and with tracing off there is no pipeline to ask.
    return this._spanContextManager.active() ?? null
  }

  /**
   * Get the custom user agent string for this client.
   *
   * @example
   * ```ts
   * // Get user agent
   * const userAgent = client.getCustomUserAgent()
   * // Returns: "posthog-node/5.7.0"
   * ```
   *
   * {@label Identification}
   *
   * @returns The formatted user agent string
   */
  getCustomUserAgent(): string {
    return `${this.getLibraryId()}/${this.getLibraryVersion()}`
  }

  /**
   * posthog-node and posthog-edge are server runtimes, so `/flags` requests declare
   * `evaluation_runtime: 'server'` and receive `server` and `all` flags. This matches what the
   * server already infers from a recognized `posthog-node` / `posthog-edge` User-Agent, but
   * does not depend on that header surviving proxies, gateways, or edge runtimes.
   */
  protected override getEvaluationRuntime(): 'server' {
    return 'server'
  }

  /**
   * posthog-node and posthog-edge request the v4 `/flags` response, which carries one typed
   * value per flag plus its reason and rule metadata. A server that does not serve v4 answers
   * with the older record, which is read as before. Other SDKs on the shared core keep `v=2`.
   *
   * The reader reads each flag record into its legacy rendering and keeps the parsed record,
   * then reads the rest of the response with the shared reader.
   */
  protected override getFlagsResponseFormat(): {
    version: 4
    read: (body: unknown) => PostHogFeatureFlagsResponse
  } {
    const shared = super.getFlagsResponseFormat()
    return {
      version: 4,
      read: (response) => {
        const { body, withoutTypedValues } = readFlagRecords(response)
        if (withoutTypedValues && !this._loggedFlagsResponseWithoutTypedValues) {
          this._loggedFlagsResponseWithoutTypedValues = true
          this._logger.info(FLAGS_RESPONSE_WITHOUT_TYPED_VALUES_MESSAGE)
        }
        const normalized = shared.read(body)
        // Parser failures keep their legacy disabled value; only server failures are unevaluated.
        if (isPlainObject(normalized.flags)) {
          for (const [key, detail] of Object.entries(normalized.flags)) {
            if (isUnreadableFlagRecord(detail)) {
              normalized.featureFlags[key] = false
            }
          }
        }
        return normalized
      },
    }
  }

  /**
   * The properties the SDK adds to an event: `$is_server` (unless the `isServer` option is
   * `false`), `$geoip_disable` (when the `disableGeoip` option is on), feature flag properties,
   * the release id when one is configured, and for `$exception` events the active OpenTelemetry
   * trace ids. They fill only the keys every other layer left unset.
   */
  private async _sdkEventProperties(
    event: string,
    properties: PostHogEventProperties,
    distinctId: string,
    flagInputs: Pick<EventMessage, 'groups' | 'flags' | 'sendFeatureFlags' | 'disableGeoip'>,
    withActiveTrace = true
  ): Promise<PostHogEventProperties> {
    const sdkProperties: PostHogEventProperties = {
      ...this._serviceNameProperties(),
      ...(await this._flagEventProperties(distinctId, flagInputs)),
    }
    if (this.options.isServer ?? true) {
      sdkProperties.$is_server = true
    }
    if (this.options.disableGeoip ?? true) {
      sdkProperties.$geoip_disable = true
    }
    if (this._releaseId) {
      sdkProperties.$release_id = this._releaseId
    }
    if (event === '$exception' && withActiveTrace) {
      // Both ids or neither, so a trace id is never paired with another trace's span id.
      if (isUnsetProperty(properties, '$trace_id') && isUnsetProperty(properties, '$span_id')) {
        Object.assign(sdkProperties, await getActiveTraceProperties())
      }
    }
    return sdkProperties
  }

  /**
   * `$feature/<key>` and `$active_feature_flags` from a `flags` snapshot or, when there is none,
   * from `sendFeatureFlags`. Any failure gives no flag properties, and the event is still sent.
   */
  private async _flagEventProperties(
    distinctId: string,
    {
      groups,
      flags,
      sendFeatureFlags,
      disableGeoip,
    }: Pick<EventMessage, 'groups' | 'flags' | 'sendFeatureFlags' | 'disableGeoip'>
  ): Promise<PostHogEventProperties> {
    try {
      // An explicit `flags` snapshot always wins: the event carries the values the code branched
      // on, with no additional network call.
      if (flags) {
        if (sendFeatureFlags) {
          console.warn(
            '[PostHog] Both `flags` and `sendFeatureFlags` were passed to capture(); using `flags` and ignoring `sendFeatureFlags`.'
          )
        }
        return flags._getEventProperties()
      }

      if (sendFeatureFlags) {
        emitDeprecationWarningOnce(
          'sendFeatureFlags',
          '`sendFeatureFlags` is deprecated and will be removed in a future major version. ' +
            'Pass a `flags` snapshot from `posthog.evaluateFlags(...)` instead — it avoids a ' +
            'second `/flags` request per capture and guarantees the event carries the exact ' +
            'flag values your code branched on.'
        )
        // If we are sending feature flags, we evaluate them locally if the user prefers it, otherwise we fall back to remote evaluation
        const sendFeatureFlagsOptions = typeof sendFeatureFlags === 'object' ? sendFeatureFlags : undefined
        const flagValues = await this.getFeatureFlagsForEvent(distinctId, groups, disableGeoip, sendFeatureFlagsOptions)
        return buildFlagEventProperties(flagValues)
      }
    } catch {
      return {}
    }

    // $feature_flag_called events are not enriched with cached flags — the flags
    // on that event should reflect the specific call, not a potentially stale snapshot.
    return {}
  }

  /**
   * Enable the PostHog client (opt-in).
   *
   * @example
   * ```ts
   * // Enable client
   * await client.enable()
   * // Client is now enabled and will capture events
   * ```
   *
   * {@label Privacy}
   *
   * @returns Promise that resolves when the client is enabled
   */
  enable(): Promise<void> {
    return super.optIn()
  }

  /**
   * Disable the PostHog client (opt-out).
   *
   * @example
   * ```ts
   * // Disable client
   * await client.disable()
   * // Client is now disabled and will not capture events
   * ```
   *
   * {@label Privacy}
   *
   * @returns Promise that resolves when the client is disabled
   */
  disable(): Promise<void> {
    return super.optOut()
  }

  /**
   * Enable or disable debug logging.
   *
   * @example
   * ```ts
   * // Enable debug logging
   * client.debug(true)
   * ```
   *
   * @example
   * ```ts
   * // Disable debug logging
   * client.debug(false)
   * ```
   *
   * {@label Initialization}
   *
   * @param enabled - Whether to enable debug logging
   */
  debug(enabled: boolean = true): void {
    super.debug(enabled)
    this.featureFlagsPoller?.debug(enabled)
  }

  /**
   * Checks whether the client is disabled from capturing events.
   *
   * {@label Privacy}
   *
   * @example
   * ```ts
   * if (!client.isDisabled) {
   *   client.capture({ distinctId: 'user_123', event: 'page_viewed' })
   * }
   * ```
   *
   * @returns `true` when capture and network requests are disabled
   */
  override get isDisabled(): boolean {
    return super.isDisabled
  }

  /**
   * Checks whether debug logging is enabled on this client.
   *
   * {@label Initialization}
   *
   * @example
   * ```ts
   * if (client.isDebug) {
   *   console.log('PostHog debug logging is active')
   * }
   * ```
   *
   * @returns `true` when debug logging is active
   */
  override get isDebug(): boolean {
    return super.isDebug
  }

  /**
   * Checks whether the client is currently opted out.
   *
   * {@label Privacy}
   *
   * @example
   * ```ts
   * if (client.optedOut) {
   *   console.log('Capture is paused for this client')
   * }
   * ```
   *
   * @returns `true` when the client is opted out
   */
  override get optedOut(): boolean {
    return super.optedOut
  }

  /**
   * Opts the client in so it resumes capturing events.
   *
   * Equivalent to `enable()`.
   *
   * {@label Privacy}
   *
   * @example
   * ```ts
   * await client.optIn()
   * ```
   *
   * @returns Promise that resolves when the client opts back in
   */
  override optIn(): Promise<void> {
    return super.optIn()
  }

  /**
   * Opts the client out so it stops capturing events.
   *
   * Equivalent to `disable()`.
   *
   * {@label Privacy}
   *
   * @example
   * ```ts
   * await client.optOut()
   * ```
   *
   * @returns Promise that resolves when the client opts out
   */
  override optOut(): Promise<void> {
    return super.optOut()
  }

  protected describeDebugPayload(payload: unknown): unknown {
    return summarizeForDebugLog(payload)
  }

  private _warnIfInvalidCapture(
    props: EventMessage,
    stringArgumentWarning: string,
    exceptionCaptureWarning: string
  ): void {
    if (typeof props === 'string') {
      this._logger.warn(stringArgumentWarning)
    }
    if (props.event === '$exception' && !props._originatedFromCaptureException) {
      this._logger.warn(exceptionCaptureWarning)
    }
  }

  private _sendPreparedEvent(
    type: string,
    props: EventMessage,
    immediate: boolean,
    prepareOptions?: PrepareEventOptions,
    explicitRoute?: string
  ): Promise<void> {
    const invalidUuidWarned = isInvalidUuid(props.uuid)
    const uuid = this._canonicalEventUuid(props.uuid)
    if (uuid !== props.uuid) {
      props = { ...props, uuid }
    }
    if (!immediate) {
      // Prepare can wait on I/O (sampling hash, `/flags`), and the debounced flush awaits pending prepares.
      this.scheduleDebouncedFlush()
    }
    return this.addPendingPromise(
      this._prepareEventMessage(props, prepareOptions)
        .then(({ distinctId, event, properties, options, uuid, timestamp }) => {
          // The queue drops the event without an error when the client was disabled or opted out
          // while the event was prepared, so a flag event's dedupe key is released here.
          if (this.disabled || this.optedOut) {
            prepareOptions?.onCaptureFailed?.()
          }
          const captureOptions: LaneCaptureOptions = {
            timestamp,
            // `$geoip_disable` is already set before beforeSend; core must not add it after.
            disableGeoip: false,
            uuid,
            _invalidUuidWarned: invalidUuidWarned,
          }
          const message = {
            // Set directly, not as `distinctId`: core drops a falsy `distinctId`, which would hide what beforeSend left.
            distinct_id: distinctId,
            event,
            properties,
            ...(options !== undefined ? { options } : {}),
          }
          return immediate
            ? this.sendImmediate(type, message, captureOptions, explicitRoute)
            : this.enqueue(type, message, captureOptions, explicitRoute)
        })
        .catch((err) => {
          // A `beforeSend` discard rejects with null; it is not a failure.
          // Only a caller value that threw is a local drop; anything else is an SDK failure.
          if (err instanceof UnreadableEventError) {
            this._dropUnreadableEvent(uuid, immediate, explicitRoute)
            prepareOptions?.onCaptureFailed?.()
          } else if (err) {
            console.error(err)
            prepareOptions?.onCaptureFailed?.()
          }
        })
    )
  }

  private _dropUnreadableEvent(uuid: string | undefined, immediate: boolean, explicitRoute?: string): void {
    if (this.disabled || this.optedOut) {
      return
    }
    this._captureLane(explicitRoute).dropUnserializable(uuid, immediate)
    if (!immediate) {
      // The next flush reports the drop, so a serverless host must stay alive for it.
      this.scheduleDebouncedFlush()
    }
  }

  _capturePreparedEvent(props: EventMessage, immediate: boolean): Promise<void> {
    return this._sendPreparedEvent('capture', props, immediate)
  }

  /**
   * @internal Starts the exception capture that only this runtime can do, such as the errors of `Bun.serve` handlers,
   * when exception autocapture starts.
   */
  _startRuntimeExceptionCapture(): RuntimeExceptionCapture {
    return { stop: () => undefined, capturePending: () => [] }
  }

  /**
   * @internal Tells the exception capture that only this runtime can do that the app captured this error, so a capture
   * of it that waits for an async error handler skips this project.
   */
  _noteExplicitCapture(_error: unknown): void {}

  /**
   * Queues an exception event a framework integration built. It skips an error that exception autocapture already sent
   * to this project in this turn, and logs a failure instead of rejecting, so `shutdown()` still flushes the queue.
   * With `forOptedOutVisitor`, no context or registered property or option, and no active trace, fills the event. `buildEvent` asks `admit`
   * once it has parsed the error and before it enriches the frames: an `automatic` capture goes through the exception
   * rate limiter for request errors there, so an exception the limiter drops costs no enrichment. Resolves once the
   * event is queued.
   * @internal
   */
  _captureIntegrationException(
    error: unknown,
    buildEvent: (admit: (exception: EventMessage['properties']) => boolean) => Promise<EventMessage | undefined>,
    { forOptedOutVisitor = false, automatic = false }: { forOptedOutVisitor?: boolean; automatic?: boolean } = {}
  ): Promise<void> {
    const alreadyAutocaptured = automatic && this.errorTracking.isAutocaptured(error)
    const claimed = automatic
      ? this.errorTracking.claimAutocapture(error)
      : this.errorTracking.claimExplicitCapture(error)
    if (!claimed) {
      return Promise.resolve()
    }
    const admit = (exception: EventMessage['properties']): boolean => {
      if (!automatic || !this.errorTracking.isRateLimited({ properties: exception }, true)) {
        return true
      }
      if (!alreadyAutocaptured) {
        this.errorTracking.releaseAutocapture(error)
      }
      return false
    }
    return this.addPendingPromise(
      buildEvent(admit)
        .then((msg) => msg && this._sendPreparedEvent('capture', msg, false, { forOptedOutVisitor }))
        .catch((captureError) => {
          this._logger.error('Failed to capture an exception:', captureError)
        })
    )
  }

  /**
   * Queue an event in memory to send asynchronously without blocking the caller.
   *
   * Events with a `distinctId` (explicit or from `withContext()`) create or update person profiles by default unless `options.process_person_profile` is `false` on the call, in `withContext()`, or via `registerOptions()`. Pass `$set` and `$set_once` inside `properties` to set person properties, pass `groups` (such as `{ company: 'acme' }`) to link groups, or send `event: '$pageview'` with `$current_url` for backend-only pageviews.
   *
   * Omitting `distinctId` outside an identified context generates a UUIDv7 and sends a personless event (`options: { process_person_profile: false }`). Pass `options: { process_person_profile: false }` to send a personless event for a known `distinctId`.
   *
   * Pass `flags` from `evaluateFlags()` to attach evaluated flags without extra requests. Use `captureException()` instead of `capture({ event: '$exception' })`, and don't mix `capture()` with `captureImmediate()` when event order matters.
   *
   * @example
   * ```ts
   * // Basic capture with person properties and groups
   * client.capture({
   *   distinctId: 'user_123',
   *   event: 'movie_played',
   *   properties: {
   *     movie_id: '123',
   *     $set: { name: 'Max Hedgehog' },
   *     $set_once: { initial_url: '/blog' },
   *   },
   *   groups: { company: 'acme' },
   * })
   * ```
   *
   * @example
   * ```ts
   * // Personless event for a known user
   * client.capture({
   *   distinctId: 'user_123',
   *   event: 'background_job',
   *   options: { process_person_profile: false },
   * })
   * ```
   *
   * {@label Capture}
   *
   * @param props - The event payload
   * @returns void
   */
  capture(props: EventMessage): void {
    this._warnIfInvalidCapture(
      props,
      'Called capture() with a string as the first argument when an object was expected.',
      "Using `posthog.capture('$exception')` is unreliable because it does not attach required metadata. Use `posthog.captureException(error)` instead, which attaches required metadata automatically."
    )
    this._capturePreparedEvent(props, false)
  }

  /**
   * Send an event immediately and wait for the HTTP send attempt to settle.
   *
   * Use in short-lived runtimes where the process can freeze before a background flush. Follows the same `distinctId`, person-profile, `properties`, `groups`, and `flags` rules as `capture()`, and shouldn't be mixed with queued `capture()` calls when order matters.
   *
   * @example
   * ```ts
   * // Basic immediate capture
   * await client.captureImmediate({
   *   distinctId: 'user_123',
   *   event: 'button_clicked',
   *   properties: { button_color: 'red' },
   * })
   * ```
   *
   * @example
   * ```ts
   * // With an evaluated flags snapshot
   * const flags = await client.evaluateFlags('user_123')
   * await client.captureImmediate({
   *   distinctId: 'user_123',
   *   event: 'user_action',
   *   flags,
   * })
   * ```
   *
   * @example
   * ```ts
   * // Personless immediate capture
   * await client.captureImmediate({
   *   distinctId: 'user_123',
   *   event: 'webhook_received',
   *   options: { process_person_profile: false },
   * })
   * ```
   *
   * {@label Capture}
   *
   * @param props - The event payload
   * @returns Promise that resolves when the send attempt completes
   */
  async captureImmediate(props: EventMessage): Promise<void> {
    this._warnIfInvalidCapture(
      props,
      'Called captureImmediate() with a string as the first argument when an object was expected.',
      "Capturing a `$exception` event via `posthog.captureImmediate('$exception')` is unreliable because it does not attach required metadata. Use `posthog.captureExceptionImmediate(error)` instead, which attaches this metadata by default."
    )
    return this._capturePreparedEvent(props, true)
  }

  /**
   * Capture an AI event on the dedicated AI capture endpoint.
   *
   * Beta: the signature is stable; operational limits (per-event size cap,
   * batching, endpoint) may change without notice. Delivery is async. The
   * payload is sent as given, except that an event whose properties exceed the
   * per-event size cap is sent without its content properties.
   *
   * {@label Capture}
   *
   * @param props - The event properties
   * @returns The event UUID, or `undefined` when the client is disabled
   */
  captureAi(props: EventMessage): string | undefined {
    if (this.disabled) {
      return undefined
    }
    const uuid = this._canonicalEventUuid(props.uuid) ?? eventUuidv7()
    void this._sendPreparedAiEvent({ ...props, uuid }, false)
    return uuid
  }

  /**
   * Capture an AI event on the dedicated AI capture endpoint, resolving after
   * the send completes. Use in short-lived processes (serverless) where the
   * runtime may freeze before a background flush runs.
   *
   * {@label Capture}
   *
   * @param props - The event properties
   * @returns The event UUID, or `undefined` when the client is disabled
   */
  async captureAiImmediate(props: EventMessage): Promise<string | undefined> {
    if (this.disabled) {
      return undefined
    }
    const uuid = this._canonicalEventUuid(props.uuid) ?? eventUuidv7()
    await this._sendPreparedAiEvent({ ...props, uuid }, true)
    return uuid
  }

  private _sendPreparedAiEvent(props: EventMessage, immediate: boolean): Promise<void> {
    if (typeof props?.event === 'string' && !props.event.startsWith('$ai_')) {
      this._logger.debug(`captureAi called with non-AI event ${props.event}; routing it to the AI endpoint anyway.`)
    }
    return this._sendPreparedEvent('capture', props, immediate, undefined, AI_CAPTURE_ROUTE)
  }

  /**
   * Queue an `$identify` event setting person properties for `distinctId`.
   *
   * Use the same `distinctId` your frontend passes to `posthog.identify()` so server events, session replays, error tracking, and traces link to one person. Server `identify()` holds no ambient anonymous ID and only merges one when `$anon_distinct_id` is passed in `properties`.
   *
   * Prefer `$set` or `$set_once` on `capture()` (or `setPersonProperties()`) when you only need to update properties without linking an anonymous ID.
   *
   * @example
   * ```ts
   * // Basic identify with properties
   * client.identify({
   *   distinctId: 'user_123',
   *   properties: {
   *     name: 'John Doe',
   *     email: 'john@example.com',
   *     plan: 'premium',
   *   },
   * })
   * ```
   *
   * @example
   * ```ts
   * // Using $set, $set_once, and $anon_distinct_id
   * client.identify({
   *   distinctId: 'user_123',
   *   properties: {
   *     $set: { name: 'John Doe', email: 'john@example.com' },
   *     $set_once: { first_login: new Date().toISOString() },
   *     $anon_distinct_id: 'anonymous_user_456',
   *   },
   * })
   * ```
   *
   * {@label Identification}
   *
   * @param data - The identify payload containing `distinctId` and `properties`
   */
  identify({ distinctId, properties = {}, disableGeoip, options }: IdentifyMessage): void {
    const eventProperties = identifyEventProperties(properties)
    this._sendPreparedEvent(
      'identify',
      { distinctId, event: '$identify', properties: eventProperties, disableGeoip, options },
      false
    )
  }

  /**
   * Send an `$identify` event immediately and wait for the HTTP send attempt to settle.
   *
   * Use in short-lived runtimes where the process can freeze before a background flush. Follows the same `distinctId` matching and `$anon_distinct_id` rules as `identify()`.
   *
   * @example
   * ```ts
   * // Basic immediate identify
   * await client.identifyImmediate({
   *   distinctId: 'user_123',
   *   properties: {
   *     name: 'John Doe',
   *     email: 'john@example.com',
   *   },
   * })
   * ```
   *
   * {@label Identification}
   *
   * @param data - The identify payload containing `distinctId` and `properties`
   * @returns Promise that resolves when the identify call settles
   */
  async identifyImmediate({ distinctId, properties = {}, disableGeoip, options }: IdentifyMessage): Promise<void> {
    const eventProperties = identifyEventProperties(properties)
    await this._sendPreparedEvent(
      'identify',
      { distinctId, event: '$identify', properties: eventProperties, disableGeoip, options },
      true
    )
  }

  /**
   * Queue a `$set` event to set or set-once properties on a person profile.
   *
   * Falls back to `withContext()` when `distinctId` is blank, and no-ops when both `properties` and `propertiesOnce` are empty.
   *
   * @example
   * ```ts
   * client.setPersonProperties({
   *   distinctId: 'user_123',
   *   properties: { plan: 'premium' },
   *   propertiesOnce: { first_seen: '2026-06-15' },
   * })
   * ```
   *
   * {@label Identification}
   *
   * @param data - Distinct ID and person properties to set
   */
  setPersonProperties({ distinctId, properties = {}, propertiesOnce = {}, options }: SetPersonPropertiesMessage): void {
    if (Object.keys(properties).length === 0 && Object.keys(propertiesOnce).length === 0) {
      return
    }

    const eventProperties: Record<string, any> = {}
    if (Object.keys(properties).length > 0) {
      eventProperties.$set = properties
    }
    if (Object.keys(propertiesOnce).length > 0) {
      eventProperties.$set_once = propertiesOnce
    }

    this.capture({
      distinctId,
      event: '$set',
      properties: eventProperties,
      options,
    })
  }

  /**
   * Queue a `$set` event carrying `$unset` to remove properties from a person profile.
   *
   * Falls back to `withContext()` when `distinctId` is blank, and no-ops when `properties` is empty.
   *
   * @example
   * ```ts
   * client.unsetPersonProperties({
   *   distinctId: 'user_123',
   *   properties: ['plan', 'email'],
   * })
   * ```
   *
   * {@label Identification}
   *
   * @param data - Distinct ID and property names to unset
   */
  unsetPersonProperties({ distinctId, properties, options }: UnsetPersonPropertiesMessage): void {
    const propertyNames = normalizeUnsetPersonProperties(properties)
    if (propertyNames.length === 0) {
      return
    }

    this.capture({ distinctId, event: '$set', properties: { $unset: propertyNames }, options })
  }

  /**
   * Queue a `$create_alias` event linking `alias` (the previous or secondary ID) to `distinctId` (the primary user ID).
   *
   * `distinctId` falls back to `withContext()` when blank, while `alias` never reads from context or `register()`. Never alias to shared placeholder values such as `'anonymous'` or `'null'`. Frontend `posthog.identify()` already links anonymous users, so backend `alias()` is mainly for backend-only flows.
   *
   * @example
   * ```ts
   * // Link an anonymous user ID to a primary user ID
   * client.alias({
   *   distinctId: 'user_456',
   *   alias: 'anonymous_123',
   * })
   * ```
   *
   * {@label Identification}
   *
   * @param data - Primary `distinctId`, previous `alias`, and optional flags or options
   */
  alias(data: { distinctId: string; alias: string; disableGeoip?: boolean; options?: EventOptions }): void {
    this._sendPreparedEvent(
      'alias',
      {
        distinctId: data.distinctId,
        event: '$create_alias',
        properties: { alias: data.alias },
        disableGeoip: data.disableGeoip,
        options: data.options,
      },
      false,
      ALIAS_PREPARE_OPTIONS
    )
  }

  /**
   * Send a `$create_alias` event immediately to link `alias` to `distinctId`.
   *
   * Follows the same ID precedence and placeholder warnings as `alias()`. Use in short-lived runtimes where the process can freeze before a background flush.
   *
   * @example
   * ```ts
   * // Link an anonymous user ID to a primary user ID immediately
   * await client.aliasImmediate({
   *   distinctId: 'user_456',
   *   alias: 'anonymous_123',
   * })
   * ```
   *
   * {@label Identification}
   *
   * @param data - Primary `distinctId`, previous `alias`, and optional flags or options
   * @returns Promise that resolves when the alias call settles
   */
  async aliasImmediate(data: {
    distinctId: string
    alias: string
    disableGeoip?: boolean
    options?: EventOptions
  }): Promise<void> {
    await this._sendPreparedEvent(
      'alias',
      {
        distinctId: data.distinctId,
        event: '$create_alias',
        properties: { alias: data.alias },
        disableGeoip: data.disableGeoip,
        options: data.options,
      },
      true,
      ALIAS_PREPARE_OPTIONS
    )
  }

  /**
   * Check if local evaluation of feature flags is ready.
   *
   * @example
   * ```ts
   * // Check if ready before evaluating
   * if (client.isLocalEvaluationReady()) {
   *   const flags = await client.evaluateFlags('user_123', { onlyEvaluateLocally: true })
   *   const value = flags.getFlag('flag-key')
   * } else {
   *   const flags = await client.evaluateFlags('user_123')
   *   const value = flags.getFlag('flag-key')
   * }
   * ```
   *
   * @remarks
   * Readiness requires at least one loaded flag definition. A successful load that returns no flags (for example, after every flag is deleted) doesn't count as ready, and readiness returns to `false` if a later load returns no flags. To react to every successful load, including empty ones, listen for the `localEvaluationFlagsLoaded` event, which reports the number of loaded flags.
   *
   * {@label Feature flags}
   *
   * @returns `true` if flag definitions have loaded and include at least one flag, `false` otherwise
   */
  isLocalEvaluationReady(): boolean {
    return this.featureFlagsPoller?.isLocalEvaluationReady() ?? false
  }

  /**
   * Get where a locally loaded feature flag is meant to be evaluated.
   *
   * @remarks
   * Read from the definitions local evaluation already holds, so no request is made. A
   * definition that carries no runtime reports `all`, the default PostHog applies.
   *
   * @example
   * ```ts
   * const runtime = client.getFeatureFlagEvaluationRuntime('my-flag')
   * // Returns: 'client'
   * ```
   *
   * {@label Feature flags}
   *
   * @param key - The feature flag key
   * @returns The flag's evaluation runtime, or undefined when local evaluation has not loaded a
   * definition for this key
   */
  getFeatureFlagEvaluationRuntime(key: string): FeatureFlagEvaluationRuntime | undefined {
    return this.featureFlagsPoller?.getEvaluationRuntimeForFlag(key)
  }

  /**
   * Get the keys of locally loaded flags that a runtime can evaluate.
   *
   * @remarks
   * A flag set to `all` suits either runtime, so it is returned for `client` and for `server`,
   * and asking for `all` returns every loaded flag. Use this to decide which flags to hand to a
   * browser when a backend serves flags to its own frontend.
   *
   * @example
   * ```ts
   * const clientKeys = client.getFeatureFlagKeysByEvaluationRuntime('client')
   * // Returns: ['web-banner', 'shared-copy']
   * ```
   *
   * {@label Feature flags}
   *
   * @param evaluationRuntime - The runtime to match
   * @returns The matching flag keys, in the order local evaluation loaded them. Empty when no
   * definitions are loaded
   */
  getFeatureFlagKeysByEvaluationRuntime(evaluationRuntime: FeatureFlagEvaluationRuntime): string[] {
    return this.featureFlagsPoller?.getFlagKeysByEvaluationRuntime(evaluationRuntime) ?? []
  }

  /**
   * Wait for local evaluation of feature flags to be ready.
   *
   * @example
   * ```ts
   * // Wait for local evaluation
   * const isReady = await client.waitForLocalEvaluationReady()
   * if (isReady) {
   *   console.log('Local evaluation is ready')
   * } else {
   *   console.log('Local evaluation timed out')
   * }
   * ```
   *
   * @example
   * ```ts
   * // Wait with custom timeout
   * const isReady = await client.waitForLocalEvaluationReady(10000) // 10 seconds
   * ```
   *
   * @remarks
   * Like {@link isLocalEvaluationReady}, this requires at least one loaded flag definition. If the
   * first load after the call returns no flags, the promise resolves to `false` without waiting for
   * the timeout. To react to every successful load, including empty ones, listen for the
   * `localEvaluationFlagsLoaded` event, which reports the number of loaded flags.
   *
   * {@label Feature flags}
   *
   * @param timeoutMs - Timeout in milliseconds
   * @returns Promise that resolves to true if ready, false if timed out or if the next load returned no flags
   */
  async waitForLocalEvaluationReady(timeoutMs: number = 30000): Promise<boolean> {
    if (this.isLocalEvaluationReady()) {
      return true
    }

    if (this.featureFlagsPoller === undefined) {
      return false
    }

    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        cleanup()
        resolve(false)
      }, timeoutMs)

      const cleanup = this._events.on('localEvaluationFlagsLoaded', (count: number) => {
        clearTimeout(timeout)
        cleanup()
        resolve(count > 0)
      })
    })
  }

  private _resolveDistinctId<T>(
    distinctIdOrOptions: string | T | undefined,
    options: T | undefined
  ): { distinctId: string | undefined; options: T | undefined } {
    if (typeof distinctIdOrOptions === 'string') {
      return { distinctId: distinctIdOrOptions, options }
    }
    return { distinctId: this.context?.get()?.distinctId, options: distinctIdOrOptions }
  }

  /**
   * Treats a `/flags` body whose `flags` field is not an object (for example `null`, a string or
   * an array) like a failed request. Every remote flag read goes through this method, so callers
   * get the same fallback, `$feature_flag_error` and `error` event as for a failed request instead of a `TypeError`.
   */
  protected override async getFeatureFlagDetailsStateless(
    distinctId: string,
    groups: Record<string, string | number> = {},
    personProperties: Record<string, string> = {},
    groupProperties: Record<string, Record<string, string>> = {},
    disableGeoip?: boolean,
    flagKeysToEvaluate?: string[],
    knownAbsentPropertyKeys?: PostHogFlagsKnownAbsentPropertyKeys
  ): Promise<PostHogFeatureFlagDetails | undefined> {
    const details = await super.getFeatureFlagDetailsStateless(
      distinctId,
      groups,
      personProperties,
      groupProperties,
      disableGeoip,
      flagKeysToEvaluate,
      knownAbsentPropertyKeys
    )
    if (details !== undefined && !isPlainObject(details.flags)) {
      const message = '/flags response has a non-object `flags` field, treating it as a failed request'
      this._logger.warn(`[FEATURE FLAGS] ${message}`)
      this._events.emit('error', new Error(message))
      return undefined
    }
    return details
  }

  /**
   * Internal method that handles feature flag evaluation with full details.
   * Used by getFeatureFlag, getFeatureFlagPayload, and getFeatureFlagResult.
   *
   * @param key - The feature flag key
   * @param distinctId - The user's distinct ID
   * @param options - Evaluation options (includes sendFeatureFlagEvents, defaults to true)
   * @param matchValue - Optional match value for payload lookup (used by getFeatureFlagPayload)
   * @returns Promise that resolves to the flag result, or undefined when no evaluation is available
   */
  private async _getFeatureFlagResult(
    key: string,
    distinctId: string,
    options: {
      groups?: Record<string, string>
      personProperties?: Properties
      groupProperties?: Record<string, Properties>
      personPropertyKeysKnownAbsent?: string[]
      groupPropertyKeysKnownAbsent?: Record<string, string[]>
      onlyEvaluateLocally?: boolean
      sendFeatureFlagEvents?: boolean
      disableGeoip?: boolean
    } = {},
    matchValue?: FeatureFlagValue
  ): Promise<FeatureFlagResult | undefined> {
    if (this.disabled) {
      this._logger.warn('The client is disabled')
      return undefined
    }

    const knownAbsentPropertyKeys = readKnownAbsentPropertyKeys(options)
    const sendFeatureFlagEvents = options.sendFeatureFlagEvents ?? true
    // Check for overrides first - they take precedence over all evaluation
    if (this._flagOverrides !== undefined && key in this._flagOverrides) {
      const overrideValue = this._flagOverrides[key]
      // undefined override simulates "flag doesn't exist"
      if (overrideValue === undefined) {
        return undefined
      }
      const overridePayload = this._payloadOverrides?.[key]
      return {
        key,
        enabled: overrideValue !== false,
        variant: typeof overrideValue === 'string' ? overrideValue : undefined,
        payload: overridePayload,
      }
    }

    const { disableGeoip } = options
    const groups = groupsInRequest(options.groups)
    let { onlyEvaluateLocally, personProperties, groupProperties } = options

    const adjustedProperties = this.addLocalPersonAndGroupProperties(
      distinctId,
      groups,
      personProperties,
      groupProperties
    )

    personProperties = adjustedProperties.allPersonProperties
    groupProperties = adjustedProperties.allGroupProperties
    const evaluationContext = this.createFeatureFlagEvaluationContext(
      distinctId,
      groups,
      this.personPropertiesForLocalEvaluation(distinctId, personProperties),
      groupProperties,
      knownAbsentPropertyKeys
    )

    // set defaults
    if (onlyEvaluateLocally == undefined) {
      onlyEvaluateLocally = this.options.strictLocalEvaluation ?? false
    }

    let result: FeatureFlagResult | undefined = undefined
    let flagWasLocallyEvaluated = false
    let requestId: string | undefined = undefined
    let evaluatedAt: number | undefined = undefined
    let featureFlagError: FeatureFlagErrorType | undefined = undefined
    // Track metadata for feature-flag-called events.
    let flagId: number | undefined = undefined
    let flagVersion: number | undefined = undefined
    let flagReason: string | undefined = undefined
    let flagHasExperiment: boolean | undefined = undefined
    // The parsed record supplies the value or failure diagnostics. Only a successful
    // experiment split sends $experiment_exposure.
    let flagRecord: ParsedFlagRecord | undefined = undefined

    // Try local evaluation first
    const localEvaluationEnabled = this.featureFlagsPoller !== undefined
    if (localEvaluationEnabled) {
      await this.featureFlagsPoller?.loadFeatureFlags()

      const flag = this.featureFlagsPoller?.featureFlagsByKey[key]
      if (flag) {
        try {
          const localResult = await this.featureFlagsPoller?.computeFlagAndPayloadLocally(flag, evaluationContext, {
            matchValue,
          })
          if (localResult) {
            flagWasLocallyEvaluated = true
            const value = localResult.value
            flagId = flag.id
            flagVersion = flag.version ?? undefined
            flagReason = 'Evaluated locally'
            flagHasExperiment = flag.has_experiment
            result = {
              key,
              enabled: value !== false,
              variant: typeof value === 'string' ? value : undefined,
              payload: localResult.payload ?? undefined,
              reason: flagReason,
              reasonCode: flag.active === false ? 'flag_disabled' : undefined,
            }
            if (localResult.record !== undefined) {
              // A config version 2 flag: its record is read, and its events built, as a remote one.
              flagRecord = localResult.record.record
              flagId = flagRecord.metadata.id
              flagVersion = flagRecord.metadata.version
              flagHasExperiment = flagRecord.metadata.hasExperiment
              result.reasonCode = flagRecord.reason?.code
            }
          }
        } catch (e) {
          if (e instanceof RequiresServerEvaluation || e instanceof InconclusiveMatchError) {
            // Fall through to server evaluation
            this._logger?.info(`${e.name} when computing flag locally: ${key}: ${e.message}`)
          } else {
            throw e
          }
        }
      }
    }

    // Fall back to remote evaluation if needed
    if (!flagWasLocallyEvaluated && !onlyEvaluateLocally) {
      const flagsResponse = await this.getFeatureFlagDetailsStateless(
        evaluationContext.distinctId,
        evaluationContext.groups,
        personProperties,
        groupProperties,
        disableGeoip,
        [key],
        knownAbsentPropertyKeys.request
      )

      if (flagsResponse === undefined) {
        featureFlagError = FeatureFlagError.UNKNOWN_ERROR
      } else {
        this._setMinimalFlagCalledEvents(
          flagsResponse.minimalFlagCalledEvents,
          flagsResponse.minimalFlagCalledEventsKeep
        )
        requestId = flagsResponse.requestId
        evaluatedAt = flagsResponse.evaluatedAt

        const errors: string[] = []

        if (flagsResponse.errorsWhileComputingFlags) {
          errors.push(FeatureFlagError.ERRORS_WHILE_COMPUTING)
        }

        if (flagsResponse.quotaLimited?.includes('feature_flags')) {
          errors.push(FeatureFlagError.QUOTA_LIMITED)
        }

        const flagDetail = flagsResponse.flags[key]

        if (flagDetail === undefined) {
          errors.push(FeatureFlagError.FLAG_MISSING)
        } else {
          // Extract metadata for event tracking
          flagId = flagDetail.metadata?.id
          flagVersion = flagDetail.metadata?.version
          flagReason = flagDetail.reason?.description ?? flagDetail.reason?.code
          flagHasExperiment = flagDetail.metadata?.has_experiment

          flagRecord = parsedFlagRecordOf(flagDetail)
          if (isServerFailedFlagRecord(flagRecord)) {
            errors.push(FeatureFlagError.EVALUATION_FAILED)
          } else {
            // Parse payload once from the API response
            let parsedPayload: JsonType | undefined = undefined
            if (flagDetail.metadata?.payload !== undefined) {
              try {
                parsedPayload = JSON.parse(flagDetail.metadata.payload)
              } catch {
                // If parsing fails, return the raw string (matches parsePayload behavior)
                parsedPayload = flagDetail.metadata.payload
              }
            }

            result = {
              key,
              enabled: flagDetail.enabled,
              // The flags API serializes missing variants as null
              variant: flagDetail.variant ?? undefined,
              payload: parsedPayload,
              reason: flagReason,
              reasonCode: flagDetail.reason?.code,
            }
          }
        }

        if (flagDetail !== undefined && isUnreadableFlagRecord(flagDetail)) {
          // The record had a known field with the wrong JSON type, so the flag reads as disabled.
          // A single-flag read reports what a failed /flags request reports: an unknown error
          // and no request details.
          featureFlagError = FeatureFlagError.UNKNOWN_ERROR
          requestId = undefined
          evaluatedAt = undefined
        } else if (errors.length > 0) {
          featureFlagError = errors.join(',')
        }
      }
    }

    // Send feature flag event if configured
    if (sendFeatureFlagEvents) {
      const response = result === undefined ? undefined : result.enabled === false ? false : (result.variant ?? true)
      const properties: Record<string, any> = {
        $feature_flag: key,
        $feature_flag_response: response,
        $feature_flag_id: flagId,
        $feature_flag_version: flagVersion,
        $feature_flag_reason: flagReason,
        locally_evaluated: flagWasLocallyEvaluated,
        [`$feature/${key}`]: response,
        $feature_flag_request_id: requestId,
        $feature_flag_evaluated_at: flagWasLocallyEvaluated ? Date.now() : evaluatedAt,
      }

      if (flagHasExperiment !== undefined) {
        properties.$feature_flag_has_experiment = flagHasExperiment
      }

      if (flagWasLocallyEvaluated && this.featureFlagsPoller) {
        const flagDefinitionsLoadedAt = this.featureFlagsPoller.getFlagDefinitionsLoadedAt()
        if (flagDefinitionsLoadedAt !== undefined) {
          properties.$feature_flag_definitions_loaded_at = flagDefinitionsLoadedAt
        }
      }

      if (featureFlagError) {
        properties.$feature_flag_error = featureFlagError
      }

      this._captureFlagCalledEventIfNeeded({
        distinctId,
        key,
        response,
        groups,
        disableGeoip,
        properties,
        record: flagRecord,
      })
    }

    // Apply payload override if present (even when there's no flag override)
    // This ensures consistency with getFeatureFlagPayload behavior
    if (result !== undefined && this._payloadOverrides !== undefined && key in this._payloadOverrides) {
      result = {
        ...result,
        payload: this._payloadOverrides[key],
      }
    }

    return result
  }

  /**
   * Get the value of a feature flag for a specific user.
   *
   * A boolean `false` is a conclusive off evaluation. `undefined` means no result is available,
   * for example because the key was not returned or local-only evaluation was inconclusive.
   * Local evaluation resolves cached inactive definitions to `false`; remote evaluation omits
   * globally inactive flags, so the result depends on which evaluation path is available.
   *
   * @example
   * ```ts
   * // Basic feature flag check
   * const flagValue = await client.getFeatureFlag('new-feature', 'user_123')
   * if (flagValue === 'variant-a') {
   *   // Show variant A
   * } else if (flagValue === 'variant-b') {
   *   // Show variant B
   * } else {
   *   // Flag evaluated off, or no value was returned
   * }
   * ```
   *
   * @example
   * ```ts
   * // With groups and properties
   * const flagValue = await client.getFeatureFlag('org-feature', 'user_123', {
   *   groups: { organization: 'acme-corp' },
   *   personProperties: { plan: 'enterprise' },
   *   groupProperties: { organization: { tier: 'premium' } }
   * })
   * ```
   *
   * @example
   * ```ts
   * // Only evaluate locally
   * const flagValue = await client.getFeatureFlag('local-flag', 'user_123', {
   *   onlyEvaluateLocally: true
   * })
   * ```
   *
   * {@label Feature flags}
   *
   * @deprecated Use {@link evaluateFlags} and call `flags.getFlag(key)` on the returned snapshot.
   *   This consolidates flag evaluation into a single `/flags` request per incoming request and
   *   avoids drift between the values your code branched on and the values attached to events.
   *   Will be removed in the next major version.
   *
   * @param key - The feature flag key
   * @param distinctId - The user's distinct ID
   * @param options - Optional configuration for flag evaluation
   * @returns Promise that resolves to the flag value, or undefined when no evaluation is available
   */
  async getFeatureFlag(
    key: string,
    distinctId: string,
    options?: {
      groups?: Record<string, string>
      personProperties?: Properties
      groupProperties?: Record<string, Properties>
      personPropertyKeysKnownAbsent?: string[]
      groupPropertyKeysKnownAbsent?: Record<string, string[]>
      onlyEvaluateLocally?: boolean
      sendFeatureFlagEvents?: boolean
      disableGeoip?: boolean
    }
  ): Promise<FeatureFlagValue | undefined> {
    emitDeprecationWarningOnce(
      'getFeatureFlag',
      '`getFeatureFlag` is deprecated and will be removed in a future major version. ' +
        'Use `posthog.evaluateFlags(distinctId, ...)` and call `flags.getFlag(key)` instead — ' +
        'this consolidates flag evaluation into a single `/flags` request per incoming request.'
    )
    const result = await this._getFeatureFlagResult(key, distinctId, {
      ...options,
      sendFeatureFlagEvents: this._resolveSendFeatureFlagEvents(options?.sendFeatureFlagEvents),
    })
    if (result === undefined) {
      return undefined
    }
    if (result.enabled === false) {
      return false
    }
    return result.variant ?? true
  }

  /**
   * Get the payload for a feature flag.
   *
   * @example
   * ```ts
   * // Get payload for a feature flag
   * const payload = await client.getFeatureFlagPayload('flag-key', 'user_123')
   * if (payload) {
   *   console.log('Flag payload:', payload)
   * }
   * ```
   *
   * @example
   * ```ts
   * // Get payload with specific match value
   * const payload = await client.getFeatureFlagPayload('flag-key', 'user_123', 'variant-a')
   * ```
   *
   * @example
   * ```ts
   * // With groups and properties
   * const payload = await client.getFeatureFlagPayload('org-flag', 'user_123', undefined, {
   *   groups: { organization: 'acme-corp' },
   *   personProperties: { plan: 'enterprise' }
   * })
   * ```
   *
   * {@label Feature flags}
   *
   * @deprecated Use {@link evaluateFlags} and call `flags.getFlagPayload(key)` on the returned
   *   snapshot. This consolidates flag evaluation into a single `/flags` request per incoming
   *   request. Will be removed in the next major version.
   *
   * @param key - The feature flag key
   * @param distinctId - The user's distinct ID
   * @param matchValue - Optional match value to get payload for
   * @param options - Optional configuration for flag evaluation
   * @returns Promise that resolves to the flag payload or undefined
   */
  async getFeatureFlagPayload(
    key: string,
    distinctId: string,
    matchValue?: FeatureFlagValue,
    options?: {
      groups?: Record<string, string>
      personProperties?: Properties
      groupProperties?: Record<string, Properties>
      personPropertyKeysKnownAbsent?: string[]
      groupPropertyKeysKnownAbsent?: Record<string, string[]>
      onlyEvaluateLocally?: boolean
      /** @deprecated THIS OPTION HAS NO EFFECT, kept here for backwards compatibility reasons. */
      sendFeatureFlagEvents?: boolean
      disableGeoip?: boolean
    }
  ): Promise<JsonType | undefined> {
    emitDeprecationWarningOnce(
      'getFeatureFlagPayload',
      '`getFeatureFlagPayload` is deprecated and will be removed in a future major version. ' +
        'Use `posthog.evaluateFlags(distinctId, ...)` and call `flags.getFlagPayload(key)` instead — ' +
        'this consolidates flag evaluation into a single `/flags` request per incoming request.'
    )
    // Check for payload overrides first - they take precedence over all evaluation
    // This is checked independently from flag overrides
    if (this._payloadOverrides !== undefined && key in this._payloadOverrides) {
      return this._payloadOverrides[key]
    }

    // sendFeatureFlagEvents is intentionally ignored for payload-only calls.
    // getFeatureFlagPayload never sends $feature_flag_called events, matching pre-refactoring behavior.
    // The option is kept in the signature for backwards compatibility (marked @deprecated above).
    const result = await this._getFeatureFlagResult(
      key,
      distinctId,
      { ...options, sendFeatureFlagEvents: false },
      matchValue
    )

    // Return undefined when API fails or flag not found
    if (result === undefined) {
      return undefined
    }

    // Return payload if available, null if flag exists but no payload
    return result.payload ?? null
  }

  /**
   * Get the result of evaluating a feature flag, including its value and payload.
   * This is more efficient than calling getFeatureFlag and getFeatureFlagPayload separately when you need both.
   * A result with `enabled: false` is a conclusive off evaluation; `undefined` means no evaluation
   * is available. Local evaluation resolves cached inactive definitions to `enabled: false`, while
   * remote evaluation omits globally inactive flags.
   *
   * @example
   * ```ts
   * // Get flag result
   * const result = await client.getFeatureFlagResult('my-flag', 'user_123')
   * if (result) {
   *   console.log('Flag enabled:', result.enabled)
   *   console.log('Variant:', result.variant)
   *   console.log('Payload:', result.payload)
   * }
   * ```
   *
   * @example
   * ```ts
   * // With groups and properties
   * const result = await client.getFeatureFlagResult('org-feature', 'user_123', {
   *   groups: { organization: 'acme-corp' },
   *   personProperties: { plan: 'enterprise' }
   * })
   * ```
   *
   * {@label Feature flags}
   *
   * @param key - The feature flag key
   * @param distinctId - The user's distinct ID
   * @param options - Optional configuration for flag evaluation
   * @returns Promise that resolves to the flag result or undefined
   */
  async getFeatureFlagResult(key: string, options?: FlagEvaluationOptions): Promise<FeatureFlagResult | undefined>
  async getFeatureFlagResult(
    key: string,
    distinctId: string,
    options?: FlagEvaluationOptions
  ): Promise<FeatureFlagResult | undefined>
  async getFeatureFlagResult(
    key: string,
    distinctIdOrOptions?: string | FlagEvaluationOptions,
    options?: FlagEvaluationOptions
  ): Promise<FeatureFlagResult | undefined> {
    const { distinctId: resolvedDistinctId, options: resolvedOptions } = this._resolveDistinctId(
      distinctIdOrOptions,
      options
    )

    if (!resolvedDistinctId) {
      this._logger.warn('[PostHog] distinctId is required — pass it explicitly or use withContext()')
      return undefined
    }

    return this._getFeatureFlagResult(key, resolvedDistinctId, {
      ...resolvedOptions,
      sendFeatureFlagEvents: this._resolveSendFeatureFlagEvents(resolvedOptions?.sendFeatureFlagEvents),
    })
  }

  /**
   * Get the remote config payload for a feature flag.
   *
   * @example
   * ```ts
   * // Get remote config payload
   * const payload = await client.getRemoteConfigPayload('flag-key')
   * if (payload) {
   *   console.log('Remote config payload:', payload)
   * }
   * ```
   *
   * {@label Feature flags}
   *
   * @param flagKey - The feature flag key
   * @returns Promise that resolves to:
   * - the payload, when the flag has one
   * - `null`, when the flag is disabled
   * - `undefined`, when the flag has no payload, or the request failed. A response with a status
   *   outside 200 to 299 emits a `RemoteConfigPayloadError` carrying the `statusCode` and `flagKey` on the
   *   client's `error` event; a network error, a timeout or an unreadable body emits the underlying error there.
   * @throws Error if neither `secretKey` nor `personalApiKey` is configured. Set `enableLocalEvaluation: false` when `secretKey` is only for remote config or email.
   */
  async getRemoteConfigPayload(flagKey: string): Promise<JsonType | undefined> {
    if (this.disabled) {
      this._logger.warn('The client is disabled')
      return undefined
    }

    if (!this.options.personalApiKey) {
      throw new Error('Personal API key is required for remote config payload decryption')
    }

    const response = await this._requestRemoteConfigPayload(flagKey)
    if (!response) {
      return undefined
    }

    if (response.status < 200 || response.status >= 300) {
      // The error body is not read, so cancel it to release the connection
      void Promise.resolve(response.body?.cancel()).catch(() => {})
      this._events.emit('error', new RemoteConfigPayloadError(flagKey, response.status))
      return undefined
    }

    let parsed: JsonType
    try {
      // A flag with no payload is answered with an empty body
      const body = await response.text()
      if (!body.trim()) {
        return undefined
      }
      parsed = JSON.parse(body)
    } catch (error) {
      this._events.emit('error', error)
      return undefined
    }

    // The payload from the endpoint is stored as a JSON encoded string. So when we return
    // it, it's effectively double encoded. As far as we know, we should never get single-encoded
    // JSON, but we'll be defensive here just in case.
    if (typeof parsed === 'string') {
      try {
        // If the parsed value is a string, try parsing it again to handle double-encoded JSON
        return JSON.parse(parsed)
      } catch (e) {
        // If second parse fails, return the string as is
        return parsed
      }
    }
    return parsed
  }

  /**
   * Check if a feature flag is enabled for a specific user.
   *
   * @example
   * ```ts
   * // Basic feature flag check
   * const isEnabled = await client.isFeatureEnabled('new-feature', 'user_123')
   * if (isEnabled) {
   *   // Feature is enabled
   *   console.log('New feature is active')
   * } else {
   *   // Flag evaluated off, or no value was returned
   *   console.log('New feature is not active')
   * }
   * ```
   *
   * @example
   * ```ts
   * // With groups and properties
   * const isEnabled = await client.isFeatureEnabled('org-feature', 'user_123', {
   *   groups: { organization: 'acme-corp' },
   *   personProperties: { plan: 'enterprise' }
   * })
   * ```
   *
   * {@label Feature flags}
   *
   * @deprecated Use {@link evaluateFlags} and call `flags.isEnabled(key)` on the returned snapshot.
   *   This consolidates flag evaluation into a single `/flags` request per incoming request.
   *   Will be removed in the next major version.
   *
   * @param key - The feature flag key
   * @param distinctId - The user's distinct ID
   * @param options - Optional configuration for flag evaluation
   * @returns Promise that resolves to true if the flag evaluates on, false if it conclusively evaluates off, or undefined when no evaluation is available
   */
  async isFeatureEnabled(
    key: string,
    distinctId: string,
    options?: {
      groups?: Record<string, string>
      personProperties?: Properties
      groupProperties?: Record<string, Properties>
      personPropertyKeysKnownAbsent?: string[]
      groupPropertyKeysKnownAbsent?: Record<string, string[]>
      onlyEvaluateLocally?: boolean
      sendFeatureFlagEvents?: boolean
      disableGeoip?: boolean
    }
  ): Promise<boolean | undefined> {
    emitDeprecationWarningOnce(
      'isFeatureEnabled',
      '`isFeatureEnabled` is deprecated and will be removed in a future major version. ' +
        'Use `posthog.evaluateFlags(distinctId, ...)` and call `flags.isEnabled(key)` instead — ' +
        'this consolidates flag evaluation into a single `/flags` request per incoming request.'
    )
    // Bypass the public `getFeatureFlag` so the user only sees one deprecation warning per call.
    const result = await this._getFeatureFlagResult(key, distinctId, {
      ...options,
      sendFeatureFlagEvents: this._resolveSendFeatureFlagEvents(options?.sendFeatureFlagEvents),
    })
    if (result === undefined) {
      return undefined
    }
    if (result.enabled === false) {
      return false
    }
    const feat: FeatureFlagValue = result.variant ?? true
    return !!feat || false
  }

  /**
   * Get all feature flag values for a specific user.
   *
   * @example
   * ```ts
   * // Get all flags for a user
   * const allFlags = await client.getAllFlags('user_123')
   * console.log('User flags:', allFlags)
   * // Output: { 'flag-1': 'variant-a', 'flag-2': false, 'flag-3': 'variant-b' }
   * ```
   *
   * @example
   * ```ts
   * // With specific flag keys
   * const specificFlags = await client.getAllFlags('user_123', {
   *   flagKeys: ['flag-1', 'flag-2']
   * })
   * ```
   *
   * @example
   * ```ts
   * // With groups and properties
   * const orgFlags = await client.getAllFlags('user_123', {
   *   groups: { organization: 'acme-corp' },
   *   personProperties: { plan: 'enterprise' }
   * })
   * ```
   *
   * {@label Feature flags}
   *
   * @param distinctId - The user's distinct ID
   * @param options - Optional configuration for flag evaluation
   * @returns Promise that resolves to a record of flag keys and their values
   */
  async getAllFlags(options?: AllFlagsOptions): Promise<Record<string, FeatureFlagValue>>
  async getAllFlags(distinctId: string, options?: AllFlagsOptions): Promise<Record<string, FeatureFlagValue>>
  async getAllFlags(
    distinctIdOrOptions?: string | AllFlagsOptions,
    options?: AllFlagsOptions
  ): Promise<Record<string, FeatureFlagValue>> {
    const { distinctId: resolvedDistinctId, options: resolvedOptions } = this._resolveDistinctId(
      distinctIdOrOptions,
      options
    )
    if (!resolvedDistinctId) {
      this._logger.warn(
        '[PostHog] distinctId is required to get feature flags — pass it explicitly or use withContext()'
      )
      return {}
    }

    const response = await this.getAllFlagsAndPayloads(resolvedDistinctId, resolvedOptions)
    return response.featureFlags || {}
  }

  /**
   * Get all feature flag values and payloads for a specific user.
   *
   * @example
   * ```ts
   * // Get all flags and payloads for a user
   * const result = await client.getAllFlagsAndPayloads('user_123')
   * console.log('Flags:', result.featureFlags)
   * console.log('Payloads:', result.featureFlagPayloads)
   * ```
   *
   * @example
   * ```ts
   * // With specific flag keys
   * const result = await client.getAllFlagsAndPayloads('user_123', {
   *   flagKeys: ['flag-1', 'flag-2']
   * })
   * ```
   *
   * @example
   * ```ts
   * // Only evaluate locally
   * const result = await client.getAllFlagsAndPayloads('user_123', {
   *   onlyEvaluateLocally: true
   * })
   * ```
   *
   * {@label Feature flags}
   *
   * @param distinctId - The user's distinct ID
   * @param options - Optional configuration for flag evaluation
   * @returns Promise that resolves to flags and payloads
   */
  async getAllFlagsAndPayloads(options?: AllFlagsOptions): Promise<PostHogFlagsAndPayloadsResponse>
  async getAllFlagsAndPayloads(distinctId: string, options?: AllFlagsOptions): Promise<PostHogFlagsAndPayloadsResponse>
  async getAllFlagsAndPayloads(
    distinctIdOrOptions?: string | AllFlagsOptions,
    options?: AllFlagsOptions
  ): Promise<PostHogFlagsAndPayloadsResponse> {
    const { distinctId: resolvedDistinctId, options: resolvedOptions } = this._resolveDistinctId(
      distinctIdOrOptions,
      options
    )
    if (!resolvedDistinctId) {
      this._logger.warn(
        '[PostHog] distinctId is required to get feature flags and payloads — pass it explicitly or use withContext()'
      )
      return { featureFlags: {}, featureFlagPayloads: {} }
    }

    if (this.disabled) {
      this._logger.warn('The client is disabled')
      return { featureFlags: {}, featureFlagPayloads: {} }
    }

    const { disableGeoip, flagKeys } = resolvedOptions || {}
    const groups = groupsInRequest(resolvedOptions?.groups)
    let { onlyEvaluateLocally, personProperties, groupProperties } = resolvedOptions || {}
    const knownAbsentPropertyKeys = readKnownAbsentPropertyKeys(resolvedOptions || {})

    const adjustedProperties = this.addLocalPersonAndGroupProperties(
      resolvedDistinctId,
      groups,
      personProperties,
      groupProperties
    )

    personProperties = adjustedProperties.allPersonProperties
    groupProperties = adjustedProperties.allGroupProperties
    const evaluationContext = this.createFeatureFlagEvaluationContext(
      resolvedDistinctId,
      groups,
      this.personPropertiesForLocalEvaluation(resolvedDistinctId, personProperties),
      groupProperties,
      knownAbsentPropertyKeys
    )

    // set defaults
    if (onlyEvaluateLocally == undefined) {
      onlyEvaluateLocally = this.options.strictLocalEvaluation ?? false
    }

    const localEvaluationResult = await this.featureFlagsPoller?.getAllFlagsAndPayloads(evaluationContext, flagKeys)

    let featureFlags = {}
    let featureFlagPayloads: Record<string, JsonType> = {}
    let fallbackToFlags = true
    if (localEvaluationResult) {
      featureFlags = localEvaluationResult.response
      featureFlagPayloads = localEvaluationResult.payloads
      fallbackToFlags = localEvaluationResult.fallbackToFlags
    }

    if (fallbackToFlags && !onlyEvaluateLocally) {
      const remoteEvaluationResult = await super.getFeatureFlagsAndPayloadsStateless(
        evaluationContext.distinctId,
        evaluationContext.groups,
        personProperties,
        groupProperties,
        disableGeoip,
        flagKeys,
        knownAbsentPropertyKeys.request
      )
      const remoteFlags = remoteEvaluationResult.flags || {}
      // The local payload belongs to the local value, so a remote value replaces both.
      for (const key of Object.keys(remoteFlags)) {
        delete featureFlagPayloads[key]
      }
      featureFlags = {
        ...featureFlags,
        ...remoteFlags,
      }
      featureFlagPayloads = {
        ...featureFlagPayloads,
        ...(remoteEvaluationResult.payloads || {}),
      }
    }

    // Apply overrides last - they take precedence over all evaluation
    if (this._flagOverrides !== undefined) {
      featureFlags = {
        ...featureFlags,
        ...this._flagOverrides,
      }
    }
    if (this._payloadOverrides !== undefined) {
      featureFlagPayloads = {
        ...featureFlagPayloads,
        ...this._payloadOverrides,
      }
    }

    return { featureFlags, featureFlagPayloads }
  }

  /**
   * Evaluate all feature flags for a user in a single call and return a
   * {@link FeatureFlagEvaluations} snapshot. Branch on `.isEnabled()` / `.getFlag()`,
   * then pass the same snapshot to `capture()` via the `flags` option so the
   * captured event carries the exact flag values the code branched on.
   *
   * Prefer this over repeated `isFeatureEnabled()` / `getFeatureFlag()` calls and
   * over `capture({ sendFeatureFlags: true })` — it consolidates flag evaluation
   * into a single `/flags` request per incoming request.
   *
   * **Local evaluation is transparent.** When the poller can resolve a flag from
   * cached definitions, no network call is made and the snapshot's `$feature_flag_called`
   * events are tagged `locally_evaluated: true`. A requested key missing from local
   * definitions is included in a `/flags` fallback unless `onlyEvaluateLocally` is true.
   * Locally resolved values remain authoritative when remote results are merged. In particular,
   * a cached inactive definition is a conclusive `false` result locally, while remote evaluation
   * omits globally inactive flags and therefore leaves those keys absent.
   *
   * **Exposure events.** `isEnabled()` and `getFlag()` send a `$feature_flag_called` event the
   * first time each flag value is read for a user. Experiments use these events as exposures.
   * When a config version 2 flag assigns an experiment variant, locally or remotely, the read also
   * sends `$experiment_exposure`, once per user, groups, flag, rule and variant.
   * The client's `sendFeatureFlagEvent` option sets the default for these reads. Pass
   * `{ sendFeatureFlagEvents: true }` or `{ sendFeatureFlagEvents: false }` to a read to override
   * it, so one snapshot can serve both experiment flags and flags that should send no events.
   * The option governs both events. `getFlagPayload()` never sends events.
   *
   * **Trim the request.** Pass `flagKeys` to scope local evaluation, the underlying
   * `/flags` request, and the returned snapshot to a subset of flags. Remote evaluation
   * responses are not cached, so a key missing both locally and remotely costs one
   * `/flags` request per `evaluateFlags()` call.
   *
   * **Trim the event payload.** Use `flags.only([...])` or `flags.onlyAccessed()`
   * to filter which flags get attached to a captured event without re-fetching.
   *
   * @example
   * Basic usage:
   * ```ts
   * const flags = await client.evaluateFlags('user_123', {
   *   personProperties: { plan: 'enterprise' },
   * })
   * if (flags.isEnabled('new-dashboard')) {
   *   renderNewDashboard()
   * }
   * client.capture({ distinctId: 'user_123', event: 'page_viewed', flags })
   * ```
   *
   * @example
   * Scope the `/flags` request to specific keys:
   * ```ts
   * const flags = await client.evaluateFlags('user_123', {
   *   flagKeys: ['new-dashboard', 'checkout-flow'],
   *   personProperties: { plan: 'enterprise' },
   * })
   * ```
   *
   * @example
   * Attach only the flags the developer actually checked:
   * ```ts
   * const flags = await client.evaluateFlags('user_123')
   * if (flags.isEnabled('new-dashboard')) { ... }
   * client.capture({ distinctId: 'user_123', event: 'page_viewed', flags: flags.onlyAccessed() })
   * ```
   *
   * @example
   * Use `withContext()` to avoid repeating the distinctId:
   * ```ts
   * await client.withContext({ distinctId: 'user_123' }, async () => {
   *   const flags = await client.evaluateFlags()
   *   if (flags.isEnabled('new-dashboard')) { ... }
   *   client.capture({ event: 'page_viewed', flags })
   * })
   * ```
   *
   * {@label Feature flags}
   *
   * @param distinctIdOrOptions - The user's distinct ID, or options when the distinctId comes from `withContext()`
   * @param options - Optional configuration for flag evaluation. Supports the same fields as `getAllFlags()`. `flagKeys` scopes local evaluation, the `/flags` request, and the returned snapshot. `onlyEvaluateLocally` prevents fallback and leaves unresolved keys absent; the snapshot's `unresolvedFlags` lists them with a reason.
   * @returns Promise that resolves to a `FeatureFlagEvaluations` snapshot
   */
  async evaluateFlags(options?: AllFlagsOptions): Promise<FeatureFlagEvaluations>
  async evaluateFlags(distinctId: string, options?: AllFlagsOptions): Promise<FeatureFlagEvaluations>
  async evaluateFlags(
    distinctIdOrOptions?: string | AllFlagsOptions,
    options?: AllFlagsOptions
  ): Promise<FeatureFlagEvaluations> {
    const { distinctId: resolvedDistinctId, options: resolvedOptions } = this._resolveDistinctId(
      distinctIdOrOptions,
      options
    )

    if (!resolvedDistinctId) {
      this._logger.warn(
        '[PostHog] distinctId is required to evaluate feature flags — pass it explicitly or use withContext()'
      )
      return new FeatureFlagEvaluations({
        host: this._getFeatureFlagEvaluationsHost(),
        distinctId: '',
        flags: {},
      })
    }

    if (this.disabled) {
      this._logger.warn('The client is disabled')
      return new FeatureFlagEvaluations({
        host: this._getFeatureFlagEvaluationsHost(),
        distinctId: resolvedDistinctId,
        flags: {},
      })
    }

    const { disableGeoip } = resolvedOptions || {}
    const groups = groupsInRequest(resolvedOptions?.groups)
    const flagKeys = resolvedOptions?.flagKeys ?? undefined
    const knownAbsentPropertyKeys = readKnownAbsentPropertyKeys(resolvedOptions || {})

    if (flagKeys?.length === 0) {
      return new FeatureFlagEvaluations({
        host: this._getFeatureFlagEvaluationsHost(),
        distinctId: resolvedDistinctId,
        groups,
        disableGeoip,
        flags: {},
      })
    }

    let { onlyEvaluateLocally, personProperties, groupProperties } = resolvedOptions || {}

    const adjustedProperties = this.addLocalPersonAndGroupProperties(
      resolvedDistinctId,
      groups,
      personProperties,
      groupProperties
    )
    personProperties = adjustedProperties.allPersonProperties
    groupProperties = adjustedProperties.allGroupProperties
    const evaluationContext = this.createFeatureFlagEvaluationContext(
      resolvedDistinctId,
      groups,
      this.personPropertiesForLocalEvaluation(resolvedDistinctId, personProperties),
      groupProperties,
      knownAbsentPropertyKeys
    )

    if (onlyEvaluateLocally == undefined) {
      onlyEvaluateLocally = this.options.strictLocalEvaluation ?? false
    }

    const requestedFlagKeys = flagKeys ? new Set(flagKeys) : undefined
    const records: Record<string, EvaluatedFlagRecord> = {}
    let requestId: string | undefined = undefined
    let evaluatedAt: number | undefined = undefined
    let errorsWhileComputing = false
    let quotaLimited = false

    // Try local evaluation first and decorate each flag with metadata from the poller.
    // `flagKeys` scopes the evaluation to a subset of definitions when provided.
    const localResult = await this.featureFlagsPoller?.getAllFlagsAndPayloads(evaluationContext, flagKeys)
    const locallyEvaluatedKeys = new Set<string>()
    if (localResult) {
      for (const [key, value] of Object.entries(localResult.response)) {
        const flagDef = localResult.definitions[key]
        // A config version 2 flag has the record a /flags?v=4 response gives, which supplies its
        // id, version, experiment link and flag events.
        const parsed = localResult.records[key]?.record
        records[key] = {
          key,
          enabled: value !== false,
          variant: typeof value === 'string' ? value : undefined,
          payload: localResult.payloads[key],
          id: parsed !== undefined ? parsed.metadata.id : flagDef?.id,
          version: parsed !== undefined ? parsed.metadata.version : (flagDef?.version ?? undefined),
          reason: 'Evaluated locally',
          locallyEvaluated: true,
          hasExperiment: parsed !== undefined ? parsed.metadata.hasExperiment : flagDef?.has_experiment,
          ...(parsed !== undefined ? { parsed } : {}),
        }
        locallyEvaluatedKeys.add(key)
      }
    }

    // Fall back to remote evaluation for any flags the poller couldn't resolve locally.
    // We use the detail-shaped endpoint so the resulting records carry id/version/reason
    // and fired $feature_flag_called events match what isFeatureEnabled()/getFeatureFlag() emit.
    const requestedFlagMissingLocally =
      requestedFlagKeys !== undefined &&
      Array.from(requestedFlagKeys).some((key) => this.featureFlagsPoller?.featureFlagsByKey[key] === undefined)
    const fallbackToFlags = localResult ? localResult.fallbackToFlags || requestedFlagMissingLocally : true
    if (fallbackToFlags && !onlyEvaluateLocally) {
      const details = await this.getFeatureFlagDetailsStateless(
        evaluationContext.distinctId,
        evaluationContext.groups,
        personProperties,
        groupProperties,
        disableGeoip,
        flagKeys,
        knownAbsentPropertyKeys.request
      )
      if (details) {
        this._setMinimalFlagCalledEvents(details.minimalFlagCalledEvents, details.minimalFlagCalledEventsKeep)
        requestId = details.requestId
        evaluatedAt = details.evaluatedAt
        errorsWhileComputing = Boolean((details as any).errorsWhileComputingFlags)
        quotaLimited = Array.isArray(details.quotaLimited) && details.quotaLimited.includes('feature_flags')
        for (const [key, detail] of Object.entries(details.flags)) {
          if (locallyEvaluatedKeys.has(key)) {
            continue
          }
          const parsed = parsedFlagRecordOf(detail)
          let parsedPayload: JsonType | undefined = undefined
          if (!isServerFailedFlagRecord(parsed) && detail.metadata?.payload !== undefined) {
            try {
              parsedPayload = JSON.parse(detail.metadata.payload)
            } catch {
              parsedPayload = detail.metadata.payload
            }
          }
          records[key] = {
            key,
            enabled: detail.enabled,
            variant: detail.variant,
            payload: parsedPayload,
            id: detail.metadata?.id,
            version: detail.metadata?.version,
            reason: detail.reason?.description ?? detail.reason?.code,
            locallyEvaluated: false,
            hasExperiment: detail.metadata?.has_experiment,
            parsed,
          }
        }
      }
    }

    // Apply overrides last so they take precedence over evaluation.
    if (this._flagOverrides !== undefined) {
      for (const [key, value] of Object.entries(this._flagOverrides)) {
        if (value === undefined) {
          delete records[key]
          continue
        }
        const existing = records[key]
        records[key] = {
          key,
          enabled: value !== false,
          variant: typeof value === 'string' ? value : undefined,
          payload: existing?.payload,
          id: existing?.id,
          version: existing?.version,
          reason: existing?.reason,
          locallyEvaluated: existing?.locallyEvaluated ?? false,
          hasExperiment: existing?.hasExperiment,
        }
      }
    }
    if (this._payloadOverrides !== undefined) {
      for (const [key, payload] of Object.entries(this._payloadOverrides)) {
        const existing = records[key]
        if (existing) {
          // A payload override keeps the parsed record, because the record still supplied the
          // flag's value. A value override, above, drops it.
          records[key] = { ...existing, payload }
        }
      }
    }

    if (requestedFlagKeys !== undefined) {
      for (const key of Object.keys(records)) {
        if (!requestedFlagKeys.has(key)) {
          delete records[key]
        }
      }
    }

    // A flag a remote fallback or override resolved has a value, so it is not unresolved.
    const unresolvedFlags: Record<string, UnresolvedFlagReason> = {}
    for (const [key, reason] of Object.entries(localResult?.unresolved ?? {})) {
      const parsed = records[key]?.parsed
      if (!Object.prototype.hasOwnProperty.call(records, key) || (parsed && isServerFailedFlagRecord(parsed))) {
        unresolvedFlags[key] = reason
      }
    }

    return new FeatureFlagEvaluations({
      host: this._getFeatureFlagEvaluationsHost(),
      distinctId: resolvedDistinctId,
      groups,
      disableGeoip,
      flags: records,
      unresolvedFlags,
      requestId,
      evaluatedAt,
      flagDefinitionsLoadedAt: this.featureFlagsPoller?.getFlagDefinitionsLoadedAt(),
      errorsWhileComputing,
      quotaLimited,
    })
  }

  private _setMinimalFlagCalledEvents(gate: unknown, keep: unknown): void {
    this._minimalFlagCalledEventsKeep = minimalFlagCalledEventsKeepOf(keep)
    this._minimalFlagCalledEvents = isMinimalFlagCalledEventsOn(gate, this._minimalFlagCalledEventsKeep)
  }

  /**
   * Minimal iff this is a `$feature_flag_called` event, the server gate is on, and the flag
   * is known to not be linked to an experiment. Any missing signal — no gate seen yet,
   * `$feature_flag_has_experiment` absent — falls back to the full event.
   *
   * @internal
   */
  private _shouldSendMinimalFlagCalledEvent(event: string, properties: PostHogEventProperties): boolean {
    return (
      event === '$feature_flag_called' &&
      this._minimalFlagCalledEvents &&
      properties.$feature_flag_has_experiment === false
    )
  }

  /**
   * Sends the flag events of a flag read: `$feature_flag_called` and, for a config version 2
   * experiment split, `$experiment_exposure`. Shared by the single-flag evaluation path and
   * `FeatureFlagEvaluations.isEnabled() / getFlag()` so both paths report and dedupe identically.
   *
   * `$feature_flag_called` is sent if the (distinctId, flag, response, groups) tuple hasn't already
   * been reported for this client. When `params.record` is a config version 2 record, both events
   * are built from it in one step (see `flag-events.ts`): the call gains the record's attribution
   * and its tuple gains the attribution too, and a complete experiment split also sends
   * `$experiment_exposure`, deduped in its own namespace. Config version 1 events are sent and
   * deduped as before.
   *
   * @internal
   */
  protected _captureFlagCalledEventIfNeeded(params: FlagCalledEventParams): void {
    const { distinctId, key, response, groups, disableGeoip, properties, record } = params

    const configVersion2Events = buildConfigVersion2FlagEvents({ key, response, groups, properties, record })
    if (configVersion2Events !== undefined) {
      // Each event is attempted on its own, so a failed capture of one does not stop the other.
      this._captureFlagEventOnce(this._distinctIdHasSentFlagCalls, distinctId, configVersion2Events.flagCalled, params)
      if (configVersion2Events.exposure !== undefined) {
        // Keyed by the distinct id as the event carries it, a string.
        this._captureFlagEventOnce(
          this._experimentExposuresReported,
          String(distinctId),
          configVersion2Events.exposure,
          params
        )
      }
      return
    }

    const groupSuffix =
      groups && Object.keys(groups).length > 0
        ? `_${JSON.stringify(Object.entries(groups).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))}`
        : ''
    const featureFlagReportedKey = `${key}_${response}${groupSuffix}`

    if (this._reserveFlagEventKey(this._distinctIdHasSentFlagCalls, distinctId, featureFlagReportedKey) === undefined) {
      return
    }

    this.capture({
      distinctId,
      event: '$feature_flag_called',
      properties,
      groups,
      disableGeoip,
    })
  }

  /**
   * Adds `key` to the keys reported for `distinctId` unless it is there already, and returns the
   * set that now holds it, or `undefined` when the event was already reported or is being
   * captured. Node runs one read at a time, so the check and the add are one step.
   *
   * The cache is an LRU of distinct ids: each call moves `distinctId` to the most recently used
   * end, and adding a key evicts only the least recently used distinct ids. Clearing the whole
   * cache under capacity pressure would re-send events for every active user at once. The current
   * id is always kept, even when maxCacheSize is below 1.
   */
  private _reserveFlagEventKey(
    cache: Map<string, Set<string>>,
    distinctId: string,
    key: string
  ): Set<string> | undefined {
    const reported = cache.get(distinctId) ?? new Set<string>()

    // Re-insert so the distinct id moves to the most-recently-used end of the map.
    cache.delete(distinctId)
    cache.set(distinctId, reported)

    if (reported.has(key)) {
      return undefined
    }

    reported.add(key)

    while (cache.size > Math.max(this.maxCacheSize, 1)) {
      const lruDistinctId = cache.keys().next().value
      if (lruDistinctId === undefined) {
        break
      }
      cache.delete(lruDistinctId)
    }
    return reported
  }

  /**
   * Captures one config version 2 flag event, once per key in `cache`.
   *
   * The key is reserved before capture and stays reserved while capture runs, so a read during
   * capture does not send the event again. It is released when capture fails, so a later read
   * sends the event: the capture call throws, the client is disabled or opted out (also while the
   * event is prepared), `beforeSend` throws, or the event cannot be prepared or queued. An event that `beforeSend` discards keeps
   * its key: the application chose to drop it, and later reads would be dropped the same way.
   * A failure is logged and never reaches the read.
   */
  private _captureFlagEventOnce(
    cache: Map<string, Set<string>>,
    distinctId: string,
    flagEvent: FlagEvent,
    params: FlagCalledEventParams
  ): void {
    const reported = this._reserveFlagEventKey(cache, distinctId, flagEvent.dedupeKey)
    if (reported === undefined) {
      return
    }
    let released = false
    const release = (): void => {
      if (!released) {
        released = true
        reported.delete(flagEvent.dedupeKey)
      }
    }
    try {
      if (this.disabled || this.optedOut) {
        release()
        return
      }
      void this._sendPreparedEvent(
        'capture',
        {
          distinctId: params.distinctId,
          event: flagEvent.event,
          properties: flagEvent.properties,
          groups: params.groups,
          disableGeoip: params.disableGeoip,
        },
        false,
        { flagEvent: flagEvent.capture, onCaptureFailed: release }
      )
    } catch (error) {
      this._logger.error(`[FEATURE FLAGS] Failed to capture ${flagEvent.event}:`, error)
      release()
    }
  }

  /**
   * Whether a flag read sends `$feature_flag_called`: the per-call option wins, then the
   * client's `sendFeatureFlagEvent` option, then `true`. Shared by the single-flag getters
   * and `FeatureFlagEvaluations.isEnabled() / getFlag()`.
   */
  private _resolveSendFeatureFlagEvents(perCall?: boolean): boolean {
    return perCall ?? this.options.sendFeatureFlagEvent ?? true
  }

  private _featureFlagEvaluationsHost?: FeatureFlagEvaluationsHost

  private _getFeatureFlagEvaluationsHost(): FeatureFlagEvaluationsHost {
    if (!this._featureFlagEvaluationsHost) {
      this._featureFlagEvaluationsHost = {
        captureFlagCalledEventIfNeeded: (params) => this._captureFlagCalledEventIfNeeded(params),
        resolveSendFeatureFlagEvents: (perRead) => this._resolveSendFeatureFlagEvents(perRead),
        logWarning: (message) => {
          if (this.options.featureFlagsLogWarnings !== false) {
            // These warnings guide API usage (misuse of `onlyAccessed()` / `only()`) and
            // should always surface — unlike `this._logger.warn` which is gated on debug mode.
            console.warn(`[PostHog] ${message}`)
          }
        },
      }
    }
    return this._featureFlagEvaluationsHost
  }

  /**
   * Queue a `$groupidentify` event to create or update a group and its properties (requires Group Analytics).
   *
   * Projects support up to 5 group types. Set `name` in `properties` for the group's display name in PostHog, otherwise PostHog shows `groupKey`. When `distinctId` is omitted outside `withContext()`, it falls back to `$<groupType>_<groupKey>`. Group identify events don't inherit context `sessionId`. Pass `groups` on `capture()` and `evaluateFlags()` to link events and flags to the group.
   *
   * @example
   * ```ts
   * // Create or update a company group
   * client.groupIdentify({
   *   groupType: 'company',
   *   groupKey: 'acme-corp',
   *   properties: {
   *     name: 'Acme Corporation',
   *     industry: 'Technology',
   *     employee_count: 500,
   *   },
   *   distinctId: 'user_123',
   * })
   * ```
   *
   * @example
   * ```ts
   * // Update organization properties using fallback distinctId ($organization_org-456)
   * client.groupIdentify({
   *   groupType: 'organization',
   *   groupKey: 'org-456',
   *   properties: {
   *     plan: 'enterprise',
   *     region: 'US-West',
   *   },
   * })
   * ```
   *
   * {@label Identification}
   *
   * @param data - Group identify payload
   */
  groupIdentify({ groupType, groupKey, properties, distinctId, disableGeoip, options }: GroupIdentifyMessage): void {
    this._sendPreparedEvent(
      'capture',
      {
        distinctId,
        event: '$groupidentify',
        properties: {
          $group_type: groupType,
          $group_key: groupKey,
          $group_set: properties || {},
        },
        disableGeoip,
        options,
      },
      false,
      { fallbackDistinctId: `$${groupType}_${groupKey}`, contextSession: false }
    )
  }

  /**
   * Send a `$groupidentify` event immediately and wait for the HTTP send attempt to settle.
   *
   * Follows the same `name` property, `distinctId` fallback (`$<groupType>_<groupKey>`), and `groups` linking rules as `groupIdentify()`. Use in short-lived runtimes where the process can freeze before a background flush.
   *
   * @example
   * ```ts
   * // Immediately create or update a company group
   * await client.groupIdentifyImmediate({
   *   groupType: 'company',
   *   groupKey: 'acme-corp',
   *   properties: {
   *     name: 'Acme Corporation',
   *     industry: 'Technology',
   *     employee_count: 500,
   *   },
   * })
   * ```
   *
   * {@label Identification}
   *
   * @param data - Group identify payload
   * @returns Promise that resolves when the group identify call settles
   */
  async groupIdentifyImmediate({
    groupType,
    groupKey,
    properties,
    distinctId,
    disableGeoip,
    options,
  }: GroupIdentifyMessage): Promise<void> {
    await this._sendPreparedEvent(
      'capture',
      {
        distinctId,
        event: '$groupidentify',
        properties: {
          $group_type: groupType,
          $group_key: groupKey,
          $group_set: properties || {},
        },
        disableGeoip,
        options,
      },
      true,
      { fallbackDistinctId: `$${groupType}_${groupKey}`, contextSession: false }
    )
  }

  /**
   * Reload feature flag definitions from the configured cache provider or PostHog for local evaluation.
   *
   * @example
   * ```ts
   * // Force reload of feature flags
   * await client.reloadFeatureFlags()
   * console.log('Feature flags reloaded')
   * ```
   *
   * @example
   * ```ts
   * // Reload before evaluating flags
   * await client.reloadFeatureFlags()
   * const flags = await client.evaluateFlags('user_123')
   * const value = flags.getFlag('flag-key')
   * ```
   *
   * {@label Feature flags}
   *
   * @returns Promise that resolves when flags are reloaded
   */
  async reloadFeatureFlags(): Promise<void> {
    await this.featureFlagsPoller?.loadFeatureFlags(true)
  }

  /**
   * Override feature flags locally. Useful for testing and local development.
   * Overridden flags take precedence over both local evaluation and remote evaluation.
   *
   * @example
   * ```ts
   * // Clear all overrides
   * client.overrideFeatureFlags(false)
   *
   * // Enable a list of flags (sets them to true)
   * client.overrideFeatureFlags(['flag-a', 'flag-b'])
   *
   * // Set specific flag values/variants
   * client.overrideFeatureFlags({ 'my-flag': 'variant-a', 'other-flag': true })
   *
   * // Set both flags and payloads
   * client.overrideFeatureFlags({
   *   flags: { 'my-flag': 'variant-a' },
   *   payloads: { 'my-flag': { discount: 20 } }
   * })
   * ```
   *
   * {@label Feature flags}
   *
   * @param overrides - Flag overrides configuration
   */
  overrideFeatureFlags(overrides: OverrideFeatureFlagsOptions): void {
    const flagArrayToRecord = (flags: string[]) => Object.fromEntries(flags.map((f) => [f, true]))

    if (overrides === false) {
      this._flagOverrides = undefined
      this._payloadOverrides = undefined
      return
    }

    // Array syntax: ['flag-a', 'flag-b'] -> { 'flag-a': true, 'flag-b': true }
    if (Array.isArray(overrides)) {
      this._flagOverrides = flagArrayToRecord(overrides)
      return
    }

    if (this._isFeatureFlagOverrideOptions(overrides)) {
      if ('flags' in overrides) {
        if (overrides.flags === false) {
          this._flagOverrides = undefined
        } else if (Array.isArray(overrides.flags)) {
          this._flagOverrides = flagArrayToRecord(overrides.flags)
        } else if (overrides.flags !== undefined) {
          this._flagOverrides = { ...overrides.flags }
        }
      }

      if ('payloads' in overrides) {
        if (overrides.payloads === false) {
          this._payloadOverrides = undefined
        } else if (overrides.payloads !== undefined) {
          this._payloadOverrides = { ...overrides.payloads }
        }
      }

      return
    }

    // Fallback: treat as Record<string, FeatureFlagValue>
    this._flagOverrides = { ...overrides }
  }

  /**
   * Type guard to check if overrides is a FeatureFlagOverrideOptions object.
   *
   * This distinguishes between:
   * - { flags: { 'flag-a': true } } -> FeatureFlagOverrideOptions (flags is an object/array/false)
   * - { flags: true } -> Record<string, FeatureFlagValue> (a flag named "flags" with value true)
   */
  private _isFeatureFlagOverrideOptions(overrides: unknown): overrides is FeatureFlagOverrideOptions {
    if (typeof overrides !== 'object' || overrides === null || Array.isArray(overrides)) {
      return false
    }

    const obj = overrides as Record<string, unknown>

    // Check if 'flags' key exists and has a valid structure for FeatureFlagOverrideOptions
    // Valid values: false, string[], or Record<string, FeatureFlagValue> (an object)
    if ('flags' in obj) {
      const flagsValue = obj['flags']
      // If flags is false, an array, or a plain object - it's FeatureFlagOverrideOptions
      // If flags is a boolean true or a string - it's a flag named "flags" with that value
      if (
        flagsValue === false ||
        Array.isArray(flagsValue) ||
        (typeof flagsValue === 'object' && flagsValue !== null)
      ) {
        return true
      }
    }

    // Check if 'payloads' key exists and has a valid structure for FeatureFlagOverrideOptions
    // Valid values: false or Record<string, JsonType> (an object)
    if ('payloads' in obj) {
      const payloadsValue = obj['payloads']
      // If payloads is false or a plain object - it's FeatureFlagOverrideOptions
      // If payloads is a string or boolean true - it's a flag named "payloads" with that value
      if (payloadsValue === false || (typeof payloadsValue === 'object' && payloadsValue !== null)) {
        return true
      }
    }

    return false
  }

  /**
   * Register properties that every event sent by this client carries.
   *
   * @remarks
   * Each event fills the keys it left unset in this order: the event's own values, then context
   * properties, then these, then the values the SDK adds (such as `$is_server` and
   * `$geoip_disable`). `beforeSend` sees the result and can change it.
   *
   * A `$process_person_profile` registered here never reaches `$identify`, `$create_alias`,
   * `$merge_dangerously`, `$groupidentify`, `$set` or `$set_once` events (see `registerOptions()`).
   *
   * @example
   * ```ts
   * await client.register({ service: 'billing' })
   * ```
   *
   * {@label Capture}
   *
   * @param properties - The properties to add to every event
   */
  override register(properties: PostHogEventProperties): Promise<void> {
    return super.register(properties)
  }

  /**
   * Remove a property added with `register()` or the `superProperties` option.
   *
   * {@label Capture}
   *
   * @param property - The property name to remove
   */
  override unregister(property: string): Promise<void> {
    return super.unregister(property)
  }

  /**
   * Register options that every event sent by this client carries.
   *
   * @remarks
   * Each event fills the options it left unset (missing or `null`) in this order: the event's own
   * `options`, then context options, then these, then the options the SDK adds (such as
   * `process_person_profile: false` for an event with no distinct id). `beforeSend` sees the
   * result and can change it. Values are sent to capture unchanged. Capture drops an event whose
   * option value it cannot read, so a bad value registered here drops every event.
   *
   * A `$identify`, `$create_alias`, `$merge_dangerously`, `$groupidentify`, `$set` or `$set_once`
   * event whose call leaves `process_person_profile` unset gets `true` instead of a value registered
   * here, unless its distinct id is generated.
   *
   * @example
   * ```ts
   * await client.registerOptions({ cookieless_mode: true })
   * ```
   *
   * {@label Capture}
   *
   * @param options - The options to add to every event
   */
  async registerOptions(options: EventOptions): Promise<void> {
    if (!isPlainObject(options)) {
      // console.error, not this._logger: the logger only prints in debug mode, and the options are lost.
      console.error('[PostHog] registerOptions takes an object; ignoring the value')
      return
    }
    this._globalOptions = { ...this._globalOptions, ...options }
  }

  /**
   * Remove an option added with `registerOptions()` or the `superOptions` option.
   *
   * {@label Capture}
   *
   * @param key - The option name to remove
   */
  async unregisterOptions(key: string): Promise<void> {
    const remaining = { ...this._globalOptions }
    delete remaining[key]
    this._globalOptions = remaining
  }

  protected abstract initializeContext(): IPostHogContext | undefined

  /**
   * Run a function with request-scoped context using `AsyncLocalStorage` so state propagates down function calls and `await`.
   *
   * By default, nested contexts inherit parent state while overriding keys locally without mutating the parent. Pass `{ fresh: true }` at request or job boundaries to clear inherited state, and pass `{ signal }` to end a context when an `AbortSignal` aborts.
   *
   * Events and exceptions inherit `distinctId`, `sessionId` (`$session_id`, except `groupIdentify()`), `properties`, and `options`. `evaluateFlags()`, `getAllFlags()`, `getAllFlagsAndPayloads()`, and `getFeatureFlagResult()` read `distinctId` when omitted. Logs and spans inherit `distinctId` and `sessionId`. Pass a UUIDv7 `sessionId` (such as `x-posthog-session-id` from `posthog-js`) to link backend telemetry to Session Replay.
   *
   * On `posthog-node/edge`, `withContext()` runs `fn` directly without `AsyncLocalStorage`, so nested calls won't see context data.
   *
   * @remarks
   * Context `properties` and `options` fill only what an event left unset: the event's own values win, and context values beat `register()`, `registerOptions()`, and SDK defaults. `beforeSend` sees the result and can change it.
   *
   * On `$identify`, `$create_alias`, `$merge_dangerously`, `$groupidentify`, `$set`, and `$set_once` events, a context `process_person_profile` option applies only when the distinct ID is generated, and a `$process_person_profile` property never applies (see `registerOptions()`).
   *
   * @example
   * ```ts
   * posthog.withContext({ distinctId: 'user_123' }, () => {
   *   posthog.capture({ event: 'button clicked' })
   * })
   * ```
   *
   * {@label Context}
   *
   * @param data - Context data to apply (`sessionId`, `distinctId`, `properties`, `options`)
   * @param fn - Function to run with the context
   * @param options - Context options (`fresh: true` to clear inherited state, `signal` to expire on abort)
   * @returns The return value of the function
   */
  withContext<T>(data: Partial<ContextData>, fn: () => T, options?: ContextOptions): T {
    if (!this.context) {
      // Context not supported in this environment (e.g., edge runtime)
      return fn()
    }

    return this.context.run(
      data,
      () => {
        notifyContextListeners(this)
        return fn()
      },
      options
    )
  }

  /**
   * Read the active `withContext()` data, or `undefined` outside a context (and always `undefined` on `posthog-node/edge`).
   *
   * @example
   * ```ts
   * // Get current context within a withContext block
   * posthog.withContext({ distinctId: 'user_123' }, () => {
   *   const context = posthog.getContext()
   *   console.log(context?.distinctId) // 'user_123'
   * })
   * ```
   *
   * {@label Context}
   *
   * @returns The current context data, or `undefined` if no context is active
   */
  getContext(): ContextData | undefined {
    return this.context?.get()
  }

  /**
   * Shuts down the client, drains pending queues, and flushes queued telemetry before exit.
   *
   * Call `shutdown()` once on process exit. Use `flush()` when you'll keep reusing the client.
   *
   * - **What it stops and drains.** Halts flag polling, calls `flagDefinitionCacheProvider.shutdown()`, and drains analytics events, AI events, logs, metrics, and ended spans.
   * - **Shared timeout budget.** Analytics queues and OTel signal flushing share `shutdownTimeoutMs`. Open spans that haven't ended are discarded.
   * - **Delivery vs. ingestion.** Resolving confirms the client tried to drain within `shutdownTimeoutMs`, not that PostHog ingested every event.
   *
   * @example
   * ```ts
   * await client.shutdown()
   * ```
   *
   * @example
   * ```ts
   * // Shutdown with a 5-second timeout
   * await client.shutdown(5000)
   * ```
   *
   * {@label Shutdown}
   *
   * @param shutdownTimeoutMs - Maximum wait in milliseconds, defaulting to `30000`
   * @returns Promise that resolves when shutdown finishes or hits `shutdownTimeoutMs`
   */
  override shutdown(shutdownTimeoutMs: number = 30000): Promise<void> {
    return super.shutdown(shutdownTimeoutMs)
  }

  /**
   * Internal shutdown hook invoked by `shutdown()`.
   *
   * @param shutdownTimeoutMs - Maximum wait in milliseconds
   * @returns Promise that resolves when internal shutdown completes
   */
  async _shutdown(shutdownTimeoutMs?: number): Promise<void> {
    // One absolute deadline for the whole shutdown: the metrics flush race and
    // super._shutdown spend from the same budget, so shutdown(500) can't take
    // ~1000ms by giving each phase a fresh full timeout.
    const shutdownDeadlineMs = Date.now() + (shutdownTimeoutMs ?? 30000)
    this._isShutdown = true
    // An exit flush past its deadline must not cancel what shutdown sends.
    this.resumeOtlpSends()
    for (const lane of this._captureLanes.values()) {
      lane.endDrain()
    }
    // Sends that started before shutdown keep running alongside the flushes below, within the same budget.
    const emailsDrained = this._emails?.drain()
    // Logs drain alongside the other pipelines rather than ahead of them, so a stalled
    // logs endpoint can't spend the budget traces and events need.
    const logs = this._logs
    let logsDrainStopped = false
    const oldestQueuedLog = (): unknown =>
      (this.getPersistedProperty(PostHogPersistedProperty.LogsQueue) as unknown[] | undefined)?.[0]
    // One flush only sends what was queued when it started, so records logged while it was in
    // flight (a SIGTERM handler logging after calling shutdown) need another pass. Stops once a
    // pass leaves the oldest record in place (the endpoint is down), the race below has ended, or
    // the deadline has passed. The deadline check matters when every pass resolves without yielding
    // to timers (a fetch that logs each request), since the race's timeout could then never fire.
    const drainLogs = async (pipeline: PostHogLogs): Promise<void> => {
      let oldest = oldestQueuedLog()
      while (oldest !== undefined && !logsDrainStopped && Date.now() < shutdownDeadlineMs) {
        await pipeline.flush().catch(() => {})
        const next = oldestQueuedLog()
        if (next === oldest) {
          return
        }
        oldest = next
      }
    }
    const logsDrained = logs
      ? raceWithTimeout(drainLogs(logs), Math.max(0, shutdownDeadlineMs - Date.now())).then(() => {
          logsDrainStopped = true
          logs.reset()
          // Retire a flush that lost the race: otherwise, when it settles with records
          // left, its background retry re-arms the timer and keeps sending after shutdown.
          logs.clearQueue()
        })
      : undefined
    // Cancel any pending debounced flush — shutdown will flush directly.
    const resolve = this._consumeWaitUntilCycle()

    // Runs alongside the flushes below, so waiting for a flag load in progress can't use up the budget for events.
    // Settled straight away, so a failure is never an unhandled rejection while the flushes run.
    const pollerStopped = this.featureFlagsPoller
      ?.stopPoller(Math.max(0, shutdownDeadlineMs - Date.now()))
      .catch((error) => this._events.emit('error', error))
    this.errorTracking.shutdown()
    if (this._metrics) {
      // Send whatever is aggregated in the current window, then clear the flush
      // timer so it can't fire after teardown. Raced against the shutdown budget:
      // this flush runs before super._shutdown starts its own timeout, so an
      // unresponsive transport must not be able to hold shutdown past the
      // caller's deadline (its retry stack alone can take ~49s).
      await raceWithTimeout(
        this._metrics.flush().catch(() => {}),
        Math.max(0, shutdownDeadlineMs - Date.now())
      )
      // reset() also invalidates a flush that lost the race above: when its
      // send finally settles, the stale window is discarded instead of being
      // merged back onto a re-armed timer after teardown.
      this._metrics.reset()
    }
    if (this._traces) {
      // Same treatment as metrics: send what's queued, raced against the shared
      // shutdown budget, then reset so a losing flush can't re-arm a timer.
      await raceWithTimeout(
        this._traces.flush().catch(() => {}),
        Math.max(0, shutdownDeadlineMs - Date.now())
      )
      this._traces.reset()
    }
    const remainingMs = Math.max(0, shutdownDeadlineMs - Date.now())
    // Wait for the email sends next to the core flush, not before it, so a slow send can't use up the budget for events.
    const emailsSettled = emailsDrained ? raceWithTimeout(emailsDrained, remainingMs) : undefined
    try {
      // The core shutdown waits for pending captures to land on their lanes; the lanes drain meanwhile,
      // then once more for whatever those captures added.
      await Promise.all([super._shutdown(remainingMs), this._drainCaptureLanes(shutdownDeadlineMs)])
      await this._drainCaptureLanes(shutdownDeadlineMs)
    } finally {
      for (const lane of this._captureLanes.values()) {
        lane.finishShutdown()
      }
      await emailsSettled
      await logsDrained
      await pollerStopped
      this._distinctIdHasSentFlagCalls.clear()
      this._experimentExposuresReported.clear()
      resolve?.()
    }
  }

  /** Events, and logs, metrics and traces batches, the endpoints have accepted. */
  private _deliveredCount(): number {
    let delivered = this.otlpBatchesSent
    for (const lane of this._captureLanes.values()) {
      delivered += lane.accepted
    }
    return delivered
  }

  /** Events, log records, metric series and spans waiting to be sent. */
  private _pendingCount(): number {
    let count =
      (this._logs?._pendingCount ?? 0) + (this._metrics?._pendingCount ?? 0) + (this._traces?._pendingCount ?? 0)
    for (const lane of this._captureLanes.values()) {
      count += lane.length
    }
    return count
  }

  /**
   * Sends what is queued, as a process ends on its own, without stopping the client: Node can still run more work
   * after `beforeExit`. At `deadlineMs` the sends still in flight are cancelled and their records stay queued, so
   * retries can't hold the process open. After the first, it runs only when something was delivered since the last
   * one started, so a failing endpoint can't make each `beforeExit` start another, even when an `'error'` listener
   * captures each failure. Skips a queue the endpoint asked to wait, and anything once the user opted out.
   * Never rejects.
   */
  protected async flushBeforeExit(deadlineMs: number): Promise<void> {
    let deadlineTimer: ReturnType<typeof safeSetTimeout> | undefined
    let drained: CaptureLane[] = []
    let cancelled = false
    try {
      if (this.optedOut || this._pendingCount() === 0) {
        return
      }
      const delivered = this._deliveredCount()
      if (this._deliveredAtLastExitFlush !== undefined && delivered === this._deliveredAtLastExitFlush) {
        return
      }
      this._deliveredAtLastExitFlush = delivered
      // Sends stop early enough that settling still ends by `deadlineMs`.
      const sendDeadlineMs = deadlineMs - EXIT_FLUSH_SETTLE_MS
      drained = [...this._captureLanes.values()]
      const logFailure = (error: unknown): void => this._logger.error('Failed to send queued data before exit:', error)
      const flushes = Promise.all(
        [
          ...drained.map((lane) => lane.drain(sendDeadlineMs)),
          // flushInBackground, not flush: it re-arms the logs timer for what stays queued.
          this._logs?.throttled ? undefined : this._logs?.flushInBackground(),
          // flushCoalesced, not flush: it starts nothing while a failed send is backing off.
          this._metrics?.flushCoalesced(),
          this._traces?.throttled ? undefined : this._traces?.flush(),
        ].map((flush) => flush?.catch(logFailure))
      )
      const deadline = new Promise<'deadline'>((resolve) => {
        deadlineTimer = safeSetTimeout(() => resolve('deadline'), Math.max(0, sendDeadlineMs - Date.now()))
      })
      if ((await Promise.race([flushes, deadline])) === 'deadline' && !this._isShutdown) {
        cancelled = true
        this.cancelOtlpSends(new Error('PostHog exit flush deadline reached'))
        // Cancelled sends settle at once, and what they return to the queues counts as left over.
        await raceWithTimeout(flushes, Math.max(0, deadlineMs - Date.now()))
      }
    } catch (error) {
      this._logger.error('Failed to send queued data before exit:', error)
    } finally {
      clearTimeout(deadlineTimer)
      if (cancelled) {
        this.resumeOtlpSends()
      }
      // A shutdown that started meanwhile owns the lanes' abort timers.
      if (!this._isShutdown) {
        for (const lane of drained) {
          lane.endDrain()
        }
      }
    }
  }

  private _drainCaptureLanes(deadlineMs: number): Promise<void> {
    return Promise.all([...this._captureLanes.values()].map((lane) => lane.drain(deadlineMs))).then(() => {})
  }

  private async _requestRemoteConfigPayload(flagKey: string): Promise<PostHogFetchResponse | undefined> {
    if (this.disabled || !this.apiKey || !this.options.personalApiKey) {
      return undefined
    }

    let flagKeySegment: string
    try {
      flagKeySegment = encodeURIComponent(flagKey)
    } catch (error) {
      // A key with an unpaired UTF-16 surrogate cannot be encoded
      this._events.emit('error', error)
      return undefined
    }

    // Checked after encoding so non-string keys that stringify to a dot segment are caught too;
    // percent-encoding leaves `.` and `..` unchanged, and they would resolve as dot segments
    if (flagKeySegment === '' || flagKeySegment === '.' || flagKeySegment === '..') {
      this._events.emit('error', new Error('Remote config requires a non-empty, non-dot flag key'))
      return undefined
    }

    const url = `${this.host}/api/projects/@current/feature_flags/${flagKeySegment}/remote_config?token=${encodeURIComponent(this.apiKey)}`

    const options: PostHogFetchOptions = {
      method: 'GET',
      headers: {
        ...this.getCustomHeaders(),
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.options.personalApiKey}`,
      },
    }

    let abortTimeout = null
    if (this.options.requestTimeout && typeof this.options.requestTimeout === 'number') {
      const controller = new AbortController()
      abortTimeout = safeSetTimeout(() => {
        controller.abort()
      }, this.options.requestTimeout)
      options.signal = controller.signal
    }

    try {
      return await this.fetch(url, options)
    } catch (error) {
      this._events.emit('error', error)
      return undefined
    } finally {
      if (abortTimeout) {
        clearTimeout(abortTimeout)
      }
    }
  }

  private extractPropertiesFromEvent(
    eventProperties?: Record<string | number, any>,
    groups?: Record<string, string | number>
  ): {
    personProperties: Record<string, string>
    groupProperties: Record<string, Record<string, string>>
  } {
    if (!eventProperties) {
      return { personProperties: {}, groupProperties: {} }
    }

    const personProperties: Record<string, string> = {}
    const groupProperties: Record<string, Record<string, string>> = {}

    for (const [key, value] of Object.entries(eventProperties)) {
      // If the value is a plain object and the key exists in groups, treat it as group properties
      if (isPlainObject(value) && groups && key in groups) {
        const groupProps: Record<string, string> = {}
        for (const [groupKey, groupValue] of Object.entries(value as Record<string, any>)) {
          groupProps[String(groupKey)] = String(groupValue)
        }
        groupProperties[String(key)] = groupProps
      } else {
        // Otherwise treat as person property
        personProperties[String(key)] = String(value)
      }
    }

    return { personProperties, groupProperties }
  }

  private async getFeatureFlagsForEvent(
    distinctId: string,
    groups?: Record<string, string | number>,
    disableGeoip?: boolean,
    sendFeatureFlagsOptions?: SendFeatureFlagsOptions
  ): Promise<PostHogFlagsResponse['featureFlags'] | undefined> {
    if (this.disabled || !this.apiKey) {
      this._logger.warn('The client is disabled')
      return undefined
    }

    groups = groupsInRequest(groups)

    // Use properties directly from options if they exist
    const finalPersonProperties = sendFeatureFlagsOptions?.personProperties || {}
    const finalGroupProperties = sendFeatureFlagsOptions?.groupProperties || {}
    const flagKeys = sendFeatureFlagsOptions?.flagKeys
    const { personPropertyKeysKnownAbsent, groupPropertyKeysKnownAbsent } = sendFeatureFlagsOptions || {}
    const knownAbsentPropertyKeys = readKnownAbsentPropertyKeys({
      personPropertyKeysKnownAbsent,
      groupPropertyKeysKnownAbsent,
    })

    // Check if we should only evaluate locally
    const onlyEvaluateLocally =
      sendFeatureFlagsOptions?.onlyEvaluateLocally ?? this.options.strictLocalEvaluation ?? false

    // If onlyEvaluateLocally is true, only use local evaluation
    if (onlyEvaluateLocally) {
      if ((this.featureFlagsPoller?.featureFlags?.length || 0) > 0) {
        const groupsWithStringValues: Record<string, string> = {}
        for (const [key, value] of Object.entries(groups || {})) {
          if (isUsableGroupKey(value)) {
            groupsWithStringValues[key] = String(value)
          }
        }

        return await this.getAllFlags(distinctId, {
          groups: groupsWithStringValues,
          personProperties: finalPersonProperties,
          groupProperties: finalGroupProperties,
          personPropertyKeysKnownAbsent,
          groupPropertyKeysKnownAbsent,
          disableGeoip,
          onlyEvaluateLocally: true,
          flagKeys,
        })
      } else {
        // If onlyEvaluateLocally is true but we don't have local flags, return empty
        return {}
      }
    }

    // Prefer local evaluation if available (default behavior; I'd rather not penalize users who haven't updated to the new API but still want to use local evaluation)
    if ((this.featureFlagsPoller?.featureFlags?.length || 0) > 0) {
      const groupsWithStringValues: Record<string, string> = {}
      for (const [key, value] of Object.entries(groups || {})) {
        if (isUsableGroupKey(value)) {
          groupsWithStringValues[key] = String(value)
        }
      }

      return await this.getAllFlags(distinctId, {
        groups: groupsWithStringValues,
        personProperties: finalPersonProperties,
        groupProperties: finalGroupProperties,
        personPropertyKeysKnownAbsent,
        groupPropertyKeysKnownAbsent,
        disableGeoip,
        onlyEvaluateLocally: true,
        flagKeys,
      })
    }

    // Fall back to remote evaluation if local evaluation is not available
    return (
      await super.getFeatureFlagsStateless(
        distinctId,
        groups,
        finalPersonProperties,
        finalGroupProperties,
        disableGeoip,
        undefined,
        knownAbsentPropertyKeys.request
      )
    ).flags
  }

  private addLocalPersonAndGroupProperties(
    distinctId: string,
    groups?: Record<string, string>,
    personProperties?: Properties,
    groupProperties?: Record<string, Properties>
  ): { allPersonProperties: Properties; allGroupProperties: Record<string, Properties> } {
    const allPersonProperties = { ...(personProperties || {}) }

    // Properties of a group type without a key still give the flags service group context and the
    // values that group filters of that group type read.
    const allGroupProperties: Record<string, Properties> = {}
    for (const [groupName, properties] of Object.entries(groupProperties || {})) {
      if (properties != null) {
        allGroupProperties[groupName] = properties
      }
    }
    if (groups) {
      for (const groupName of Object.keys(groups)) {
        allGroupProperties[groupName] = {
          $group_key: groups[groupName],
          ...(groupProperties?.[groupName] || {}),
        }
      }
    }

    return { allPersonProperties, allGroupProperties }
  }

  private personPropertiesForLocalEvaluation(distinctId: string, personProperties?: Properties): Record<string, any> {
    return { distinct_id: distinctId, ...(personProperties || {}) }
  }

  private createFeatureFlagEvaluationContext(
    distinctId: string,
    groups?: Record<string, string>,
    personProperties?: Properties,
    groupProperties?: Record<string, Properties>,
    knownAbsentPropertyKeys?: KnownAbsentPropertyKeys
  ): FeatureFlagEvaluationContext {
    return {
      distinctId,
      groups: groups || {},
      personProperties: personProperties || {},
      groupProperties: groupProperties || {},
      personPropertyKeysKnownAbsent: knownAbsentPropertyKeys?.person,
      groupPropertyKeysKnownAbsent: knownAbsentPropertyKeys?.groups,
      evaluationCache: {},
    }
  }

  /**
   * Capture an error exception as an event.
   *
   * @remarks
   * The 5.x positional form `captureException(error, distinctId, properties, uuid, flags)` still
   * works in 6.x but logs a deprecation error once per process, and will be removed in the next
   * major version.
   *
   * @example
   * ```ts
   * // Capture an error with user ID
   * try {
   *   // Some risky operation
   *   riskyOperation()
   * } catch (error) {
   *   client.captureException(error, { distinctId: 'user_123' })
   * }
   * ```
   *
   * @example
   * ```ts
   * // Capture with additional properties and a level
   * try {
   *   apiCall()
   * } catch (error) {
   *   client.captureException(error, {
   *     distinctId: 'user_123',
   *     properties: { endpoint: '/api/users', method: 'POST', status_code: 500 },
   *     level: 'warning',
   *   })
   * }
   * ```
   *
   * {@label Error tracking}
   *
   * @param error - The error to capture
   * @param options - Optional distinct id, properties, options, uuid, flags snapshot and level
   */
  captureException(error: unknown, options?: CaptureExceptionOptions): void
  captureException(error: unknown, options?: unknown, ...legacyArgs: unknown[]): void {
    const exceptionOptions = readCaptureExceptionArgs('captureException', options, legacyArgs, true)
    if (!ErrorTracking.isPreviouslyCapturedError(error) && this.errorTracking.claimExplicitCapture(error)) {
      const syntheticException = new Error('PostHog syntheticException')
      this.addPendingPromise(
        this._buildExceptionEvent(error, syntheticException, exceptionOptions).then((msg) =>
          this._capturePreparedEvent(msg, false)
        )
      )
    }
  }

  /**
   * Capture an error exception as an event immediately (synchronously).
   *
   * @remarks
   * The 5.x positional form `captureExceptionImmediate(error, distinctId, properties, flags)` still
   * works in 6.x but logs a deprecation error once per process, and will be removed in the next
   * major version.
   *
   * @example
   * ```ts
   * // Capture an error immediately with user ID
   * try {
   *   // Some risky operation
   *   riskyOperation()
   * } catch (error) {
   *   await client.captureExceptionImmediate(error, { distinctId: 'user_123' })
   * }
   * ```
   *
   * @example
   * ```ts
   * // Capture with additional properties
   * try {
   *   apiCall()
   * } catch (error) {
   *   await client.captureExceptionImmediate(error, {
   *     distinctId: 'user_123',
   *     properties: { endpoint: '/api/users', method: 'POST', status_code: 500 },
   *   })
   * }
   * ```
   *
   * {@label Error tracking}
   *
   * @param error - The error to capture
   * @param options - Optional distinct id, properties, options, uuid, flags snapshot and level
   * @returns Promise that resolves when the error is captured
   */
  captureExceptionImmediate(error: unknown, options?: CaptureExceptionOptions): Promise<void>
  async captureExceptionImmediate(error: unknown, options?: unknown, ...legacyArgs: unknown[]): Promise<void> {
    const exceptionOptions = readCaptureExceptionArgs('captureExceptionImmediate', options, legacyArgs, false)
    if (!ErrorTracking.isPreviouslyCapturedError(error) && this.errorTracking.claimExplicitCapture(error)) {
      const syntheticException = new Error('PostHog syntheticException')
      return this.addPendingPromise(
        this._buildExceptionEvent(error, syntheticException, exceptionOptions).then((msg) => this.captureImmediate(msg))
      )
    }
  }

  private async _buildExceptionEvent(
    error: unknown,
    syntheticException: Error,
    { distinctId, properties, options, uuid, flags, level }: CaptureExceptionOptions
  ): Promise<EventMessage> {
    const msg = await ErrorTracking.buildEventMessage(
      this.getErrorPropertiesBuilder(),
      error,
      { syntheticException },
      distinctId,
      properties,
      level,
      this.getContext()
    )
    return { ...msg, options, uuid, flags }
  }

  /**
   * The configured service name, stamped on events as `service_name` so events
   * from several services sharing one project can be told apart. Resolved with
   * the same resolvers as the traces and metrics `service.name`, so the event
   * carries the name the telemetry does: traces first (`resourceAttributes`,
   * then `serviceName`), then metrics the same way. Host resource attributes
   * are only `os.*`, so they never supply the name. Lowest precedence: a
   * property set by the caller, the context or `register` wins.
   */
  private _serviceNameProperties(): PostHogEventProperties {
    const serviceName = this._resolveServiceName()
    return serviceName ? { service_name: serviceName } : {}
  }

  /** The configured service name shared by events and logs, or `null` when none is set. */
  private _resolveServiceName(): string | null {
    if (this._serviceName === undefined) {
      this._serviceName =
        (this.options.traces
          ? resolveTracesConfig(this.options.traces, this.hostResourceAttributes()).serviceName
          : undefined) ||
        resolveMetricsConfig(this.options.metrics).serviceName ||
        null
    }
    return this._serviceName
  }

  /**
   * Build an event as `capture()` would send it, without sending it.
   *
   * @remarks
   * The result has the same shape as the message passed in: `options` holds the event's options
   * after every layer filled them, and `uuid`, `timestamp` and `disableGeoip` are top-level fields.
   * Rejects with `null` when `beforeSend` or `aiTraceSampleRate` drops the event.
   *
   * @example
   * ```ts
   * const message = await client.prepareEventMessage({ distinctId: 'user_123', event: 'button_clicked' })
   * console.log(message.properties.$is_server, message.options)
   * ```
   *
   * {@label Capture}
   *
   * @param props - The event to build
   * @returns The event with its properties and options filled, after `beforeSend`
   */
  public async prepareEventMessage(props: EventMessage): Promise<PreparedEventMessage> {
    try {
      return await this._prepareEventMessage(props)
    } catch (error) {
      throw error instanceof UnreadableEventError ? error.original : error
    }
  }

  /**
   * Build an event in the canonical order: identity, the call's own values, then the values it left
   * unset from context, then `register()` / `registerOptions()`, then the SDK, then the SDK's own
   * `$lib` / `$lib_version`, then the minimal `$feature_flag_called` allowlist, then `beforeSend`,
   * which has the final say.
   */
  private async _prepareEventMessage(
    props: EventMessage,
    prepareOptions: PrepareEventOptions = {}
  ): Promise<PreparedEventMessage> {
    const {
      distinctId,
      event,
      properties,
      groups,
      flags,
      sendFeatureFlags,
      timestamp,
      disableGeoip,
      uuid,
    }: EventMessage = props
    const callOptions = readEventOptions(props.options)

    // Read every layer now, before the first await, so later changes never reach this event.
    const contextData = getEventContext(props, this.context?.get())
    const contextProperties = snapshotLayer(contextData?.properties)
    const contextOptions = snapshotLayer(contextData?.options)
    const globalProperties = snapshotLayer(this.props)
    const globalOptions = this._globalOptions
    // A relabel after capture(), such as `@posthog/mcp`'s `instrument()`, does not reach this event.
    // captureException() gets here only after building its event, so a relabel in between does.
    const libraryId = this.getLibraryId()
    const libraryVersion = this.getLibraryVersion()

    const resolvedDistinctId =
      presentDistinctId(distinctId) ?? presentDistinctId(contextData?.distinctId) ?? prepareOptions.fallbackDistinctId
    const eventDistinctId = resolvedDistinctId ?? eventUuidv7()

    const eventProperties: PostHogEventProperties = readCallerValues(() => ({ ...(properties || {}) }))
    // Read before any layer fills properties, so only the caller's own value counts.
    const callerPersonProfile = eventProperties[EVENT_OPTION_LEGACY_PROPERTIES.process_person_profile]
    if (prepareOptions.distinctIdProperty) {
      eventProperties.distinct_id = eventDistinctId
    }
    if (
      !prepareOptions.forOptedOutVisitor &&
      (prepareOptions.contextSession ?? true) &&
      contextData?.sessionId &&
      isUnsetProperty(eventProperties, '$session_id')
    ) {
      eventProperties.$session_id = contextData.sessionId
    }
    if (isPlainObject(groups) && Object.keys(groups).length > 0) {
      const existingGroups = eventProperties.$groups
      eventProperties.$groups = isMergeableObject(existingGroups) ? { ...existingGroups, ...groups } : { ...groups }
    }
    if (disableGeoip !== undefined && disableGeoip !== null) {
      fillProperties(eventProperties, [{ $geoip_disable: disableGeoip }])
    }

    if (!prepareOptions.forOptedOutVisitor) {
      fillProperties(eventProperties, [contextProperties, globalProperties], prepareOptions.callOnlyProperties)
    }
    if (!(await sampleAiTraceEvent(event, eventProperties, this._aiTraceSampleRate))) {
      this._logger.info(`Event '${event}' was dropped by aiTraceSampleRate`)
      return Promise.reject(null)
    }
    fillProperties(eventProperties, [
      await this._sdkEventProperties(
        event,
        eventProperties,
        eventDistinctId,
        { groups, flags, sendFeatureFlags, disableGeoip },
        !prepareOptions.forOptedOutVisitor
      ),
    ])
    fillLibraryProperties(eventProperties, libraryId, libraryVersion)

    const filledOptions: Record<string, JsonType> = { ...callOptions }
    fillIdentifyStylePersonProfile(event, filledOptions, callerPersonProfile, resolvedDistinctId !== undefined)
    fillOptions(filledOptions, [
      ...(prepareOptions.forOptedOutVisitor ? [] : [contextOptions, globalOptions]),
      resolvedDistinctId !== undefined ? undefined : { process_person_profile: false },
    ])
    dropIdentifyStyleLegacyPersonProfile(event, filledOptions, eventProperties)
    const eventOptions = callOptions !== undefined || Object.keys(filledOptions).length > 0 ? filledOptions : undefined

    // A config version 2 flag event fixes its attribution after every layer is filled, so no layer
    // can change it or add a field the event never carries.
    const flagEvent = prepareOptions.flagEvent
    const enrichedProperties = flagEvent ? applyFlagEventCapture(eventProperties, flagEvent) : eventProperties

    // Runs after every fill and before beforeSend, so no default can re-add a stripped property
    // but a hook still can. A config version 2 event also keeps its attribution.
    let finalProperties = enrichedProperties
    if (this._shouldSendMinimalFlagCalledEvent(event, enrichedProperties)) {
      const keptKeys = FLAG_CALLED_OPTION_SOURCE_PROPERTIES.concat(this._minimalFlagCalledEventsKeep)
      finalProperties = flagEvent
        ? minimizeConfigVersion2FlagCalledProperties(enrichedProperties, keptKeys)
        : minimizeFlagCalledEventProperties(enrichedProperties, keptKeys)
    }

    let finalEvent = event
    if (
      event === '$pageview' &&
      this.options.__previewCaptureBotPageviews &&
      typeof finalProperties.$raw_user_agent === 'string' &&
      isBlockedUA(finalProperties.$raw_user_agent, this.options.customBlockedUserAgents || [])
    ) {
      finalEvent = '$bot_pageview'
      finalProperties.$browser_type = 'bot'
    }

    const eventMessage = this._runBeforeSend(
      {
        distinctId: eventDistinctId,
        event: finalEvent,
        properties: finalProperties,
        groups,
        flags,
        sendFeatureFlags,
        timestamp,
        disableGeoip,
        uuid,
        options: eventOptions,
      },
      prepareOptions.onCaptureFailed
    )

    if (!eventMessage) {
      return Promise.reject(null)
    }

    // Clean the exception properties only after beforeSend has finished redacting them.
    const hookProperties = eventMessage.properties
    const preparedProperties =
      props._originatedFromCaptureException && hookProperties
        ? readCallerValues(() => ErrorTracking.prepareEventProperties(hookProperties))
        : hookProperties

    return {
      distinctId: eventMessage.distinctId!,
      event: eventMessage.event,
      properties: preparedProperties || {},
      options: eventMessage.options,
      uuid: eventMessage.uuid,
      timestamp: eventMessage.timestamp,
      disableGeoip: eventMessage.disableGeoip,
    }
  }

  // `onError` is called when a hook throws. A hook that returns null discards the event, which
  // is not an error.
  private _runBeforeSend(eventMessage: EventMessage, onError?: () => void): EventMessage | null {
    const beforeSend = this.options.beforeSend
    if (!beforeSend) {
      return eventMessage
    }

    const fns = Array.isArray(beforeSend) ? beforeSend : [beforeSend]
    let result: EventMessage | null = readCallerValues(() => isolateForBeforeSend(eventMessage))

    for (const fn of fns) {
      try {
        result = fn(result)
        if (!result) {
          this._logger.info(`Event '${eventMessage.event}' was rejected in beforeSend function`)
          return null
        }
        if (!result.properties || Object.keys(result.properties).length === 0) {
          const message = `Event '${result.event}' has no properties after beforeSend function, this is likely an error.`
          this._logger.warn(message)
        }
      } catch (error) {
        // The error's message can carry the data the hook was redacting, so only its type is logged.
        const errorType = error instanceof Error ? error.name : typeof error
        // console.error, not this._logger: the logger only prints in debug mode, and the event is lost.
        console.error(`[PostHog] Error in beforeSend function for event '${eventMessage.event}' (${errorType})`)
        onError?.()
        return null
      }
    }

    return result
  }
}
