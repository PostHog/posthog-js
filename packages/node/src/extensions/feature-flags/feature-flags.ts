import {
  FeatureFlagCondition,
  FeatureFlagEvaluationRuntime,
  FlagProperty,
  FlagPropertyValue,
  PostHogFeatureFlag,
  PropertyGroup,
} from '../../types'
import type {
  FeatureFlagValue,
  JsonType,
  PostHogFetchOptions,
  PostHogFetchResponse,
  UnresolvedFlagReason,
} from '@posthog/core'
import {
  assertFeatureFlagFilterSupported,
  getFeatureFlagHash,
  getFeatureFlagVariant,
  getHoldoutVariant,
  getFeatureFlagVariantLookupTable,
  InconclusiveMatchError,
  isPlainObject,
  isPromise,
  matchFeatureFlagProperty,
  minimalFlagCalledEventsKeepOf,
  parseFeatureFlagSemver,
  raceWithTimeout,
  relativeDateParseForFeatureFlagMatching,
  resolveFeatureFlagPayload,
  safeSetTimeout,
} from '@posthog/core'
import type { ResolvedWorkloadIdentity } from '../../workload-identity/config'
import { WorkloadIdentityError } from '../../workload-identity/errors'
import { WorkloadTokenSource } from '../../workload-identity/token-source'
import { FlagDefinitionCacheProvider, FlagDefinitionCacheData, FlagDefinitionCacheInput } from './cache'
import {
  configV2HasPayloads,
  ConfigV2LocalResult,
  configV2UnresolvedReason,
  dateInTimeZone,
  evaluateConfigV2Definition,
  isConfigVersion1,
  knownTimeZone,
  ParsedConfigV2Definition,
  parseConfigV2Definitions,
} from './feature-flags-v2'

// The field of the external definition cache that holds the definitions whose config version is
// not 1. `flags` keeps the version 1 definitions only, so a release that reads only `flags` never
// evaluates a definition it cannot read. Not part of the public cache types.
const CONFIG_V2_FLAGS_CACHE_FIELD = 'flags_v2'

type FlagDefinitionCacheDataWithConfigV2 = FlagDefinitionCacheData & { [CONFIG_V2_FLAGS_CACHE_FIELD]?: unknown }

/** The definitions of cache data: `flags`, then the ones of another config version. */
function definitionsOf(flagData: FlagDefinitionCacheInput): PostHogFeatureFlag[] {
  const configV2Flags = (flagData as FlagDefinitionCacheDataWithConfigV2)[CONFIG_V2_FLAGS_CACHE_FIELD]
  return Array.isArray(configV2Flags) ? [...flagData.flags, ...(configV2Flags as PostHogFeatureFlag[])] : flagData.flags
}

/**
 * Why cache data cannot be loaded, or undefined when it can. Older cache data, and the raw
 * flag-definitions JSON some SDKs store, can omit `cohorts` and `group_type_mapping`; they read as empty.
 */
function malformedCacheDataReason(flagData: unknown): string | undefined {
  if (!isPlainObject(flagData)) {
    return 'cache data is not an object'
  }
  const hasFlagsWithKeys = (flags: unknown): boolean =>
    Array.isArray(flags) &&
    flags.every((flag) => isPlainObject(flag) && typeof flag.key === 'string' && flag.key.trim().length > 0)
  if (!hasFlagsWithKeys(flagData.flags)) {
    return '`flags` is not an array of flags with a non-blank string `key`'
  }
  // A serializer can write an absent list as null, so a value that isn't a list counts as omitted.
  const configV2Flags = flagData[CONFIG_V2_FLAGS_CACHE_FIELD]
  if (Array.isArray(configV2Flags) && !hasFlagsWithKeys(configV2Flags)) {
    return `\`${CONFIG_V2_FLAGS_CACHE_FIELD}\` is not an array of flags with a non-blank string \`key\``
  }
  for (const field of ['group_type_mapping', 'groupTypeMapping', 'cohorts']) {
    if (flagData[field] != null && !isPlainObject(flagData[field])) {
      return `\`${field}\` is not an object`
    }
  }
  return undefined
}

/**
 * What local evaluation reads from cache data, as JSON with sorted object members, so data that a
 * cache provider stores in another member order, or under one of the two spellings, is the same.
 */
function definitionsFingerprint(flagData: FlagDefinitionCacheInput): string {
  return JSON.stringify(
    {
      flags: definitionsOf(flagData),
      group_type_mapping: flagData.group_type_mapping ?? flagData.groupTypeMapping ?? {},
      cohorts: flagData.cohorts ?? {},
      property_matching_version: flagData.property_matching_version ?? flagData.propertyMatchingVersion,
      minimal_flag_called_events: (flagData.minimal_flag_called_events ?? flagData.minimalFlagCalledEvents) === true,
      minimal_flag_called_events_keep: minimalFlagCalledEventsKeepOf(flagData.minimal_flag_called_events_keep),
      // Dates without an offset read in it.
      timezone: flagData.timezone,
    },
    (_key, value: unknown) =>
      value !== null && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
        : value
  )
}

const SIXTY_SECONDS = 60 * 1000
const FAILED_FIRST_LOAD_RETRY_BACKOFF = 5 * 1000
// Bounds each async flag definition cache provider call, so a provider that never settles cannot stop polling.
const CACHE_PROVIDER_CALL_TIMEOUT_MS = 10_000

/** Text for a value a provider threw, which may not convert to a string. */
function describeError(err: unknown): string {
  try {
    return String(err)
  } catch {
    return Object.prototype.toString.call(err)
  }
}

/** An error the SDK raised about a cache provider call, so its message holds no provider data. */
class CacheProviderCallError extends Error {}

// A definition with no runtime, or one from a server that does not know the field, reports the
// default PostHog applies rather than a third "unknown" state callers would have to handle.
function normalizeEvaluationRuntime(value: unknown): FeatureFlagEvaluationRuntime {
  return value === 'client' || value === 'server' ? value : 'all'
}

// `all` matches every runtime, so the check is symmetric.
function evaluationRuntimesMatch(a: FeatureFlagEvaluationRuntime, b: FeatureFlagEvaluationRuntime): boolean {
  return a === b || a === 'all' || b === 'all'
}

// Outcome of evaluating a single condition group. `out_of_rollout_bound` means the group's property
// filters matched (or there were none) but the rollout percentage excluded the user — the only case
// that triggers a flag's `early_exit` short-circuit.
type ConditionMatchResult = 'match' | 'no_match' | 'out_of_rollout_bound'

class ClientError extends Error {
  constructor(message: string) {
    super()
    Error.captureStackTrace(this, this.constructor)
    this.name = 'ClientError'
    this.message = message
    Object.setPrototypeOf(this, ClientError.prototype)
  }
}

function setCustomErrorPrototype(error: Error, constructor: new (message: string) => Error): void {
  error.name = constructor.name
  Error.captureStackTrace(error, constructor)
  // instanceof doesn't work in ES3 or ES5
  // https://www.dannyguo.com/blog/how-to-fix-instanceof-not-working-for-custom-errors-in-typescript/
  // this is the workaround
  Object.setPrototypeOf(error, constructor.prototype)
}

class RequiresServerEvaluation extends Error {
  constructor(
    message: string,
    // Server-side data such as a static cohort is never available locally.
    readonly reason: UnresolvedFlagReason = 'unsupported_definition'
  ) {
    super(message)
    setCustomErrorPrototype(this, RequiresServerEvaluation)
  }
}

// When several causes apply to one flag, the spec reports the first reason in this order, so
// every SDK picks the same reason whatever order it inspects the filters in.
const UNRESOLVED_REASON_PRECEDENCE: readonly UnresolvedFlagReason[] = [
  'experience_continuity',
  'unsupported_definition',
  'unresolved_dependency',
  'missing_context',
]

function pickUnresolvedReason(
  current: UnresolvedFlagReason | undefined,
  next: UnresolvedFlagReason
): UnresolvedFlagReason {
  if (current === undefined) {
    return next
  }
  return UNRESOLVED_REASON_PRECEDENCE.indexOf(next) < UNRESOLVED_REASON_PRECEDENCE.indexOf(current) ? next : current
}

function preserveRegexUncertainty(error: InconclusiveMatchError, original: unknown): InconclusiveMatchError {
  if (original instanceof InconclusiveMatchError && Symbol.for('posthog.requiresServerRegexEvaluation') in original) {
    Object.defineProperty(error, Symbol.for('posthog.requiresServerRegexEvaluation'), { value: true })
  }
  return error
}

type FeatureFlagsPollerOptions = {
  personalApiKey?: string
  /** Authenticates definitions requests in place of `personalApiKey`. The client never sets both. */
  workloadIdentity?: ResolvedWorkloadIdentity
  projectApiKey: string
  host: string
  pollingInterval: number | null
  timeout?: number
  fetch?: (url: string, options: PostHogFetchOptions) => Promise<PostHogFetchResponse>
  onError?: (error: Error) => void
  onLoad?: (count: number) => void
  /**
   * Called whenever flag definitions are (re)loaded — from the API, the cache provider, or a
   * quota reset — with the server gate and keep list for minimal `$feature_flag_called` events
   * carried by that payload. Lets the client keep a single last-writer-wins setting across the
   * local-eval and remote `/flags` signal sources.
   */
  onMinimalFlagCalledEvents?: (gate: boolean, keep: string[]) => void
  customHeaders?: { [key: string]: string }
  cacheProvider?: FlagDefinitionCacheProvider<FlagDefinitionCacheInput>
  strictLocalEvaluation?: boolean
  /**
   * When set, the poller keeps only flags whose evaluation contexts are empty or share at
   * least one entry with this list. Flags with no evaluation contexts are always kept.
   */
  evaluationContexts?: readonly string[]
}

type FlagEvaluationSnapshot = {
  featureFlagsByKey: Record<string, PostHogFeatureFlag>
  groupTypeMapping: Record<string, string>
  cohorts: Record<string, PropertyGroup>
  filteredOutFlagKeys: Set<string>
  propertyMatchingVersion?: number
  // The project's timezone when the definitions name one this runtime knows.
  timeZone?: string
  // The config version 2 definitions of `featureFlagsByKey`, parsed when they loaded.
  parsedConfigV2Definitions: ReadonlyMap<string, ParsedConfigV2Definition>
}

export type FeatureFlagEvaluationContext = {
  distinctId: string
  groups: Record<string, string>
  personProperties: Record<string, any>
  groupProperties: Record<string, Record<string, any>>
  /** Person property keys known to be absent, without person-metadata keys. */
  personPropertyKeysKnownAbsent?: ReadonlySet<string>
  /** Group property keys known to be absent, by group type name. */
  groupPropertyKeysKnownAbsent?: Record<string, ReadonlySet<string>>
  evaluationCache: Record<string, FeatureFlagValue>
  definitions?: FlagEvaluationSnapshot
}

type ComputeFlagAndPayloadOptions = {
  matchValue?: FeatureFlagValue
  skipLoadCheck?: boolean
}

/**
 * A locally computed flag. `record` is the `/flags?v=4` record of a config version 2 flag, which
 * the client reads and sends flag events from as for a remote record. A version 1 flag has none.
 */
type LocalFlagResult = {
  value: FeatureFlagValue
  payload: JsonType | null
  record?: ConfigV2LocalResult
}

class FeatureFlagsPoller {
  pollingInterval: number | null
  personalApiKey?: string
  projectApiKey: string
  featureFlags: Array<PostHogFeatureFlag>
  featureFlagsByKey: Record<string, PostHogFeatureFlag>
  groupTypeMapping: Record<string, string>
  cohorts: Record<string, PropertyGroup>
  loadedSuccessfullyOnce: boolean
  propertyMatchingVersion?: number
  timeZone?: string
  timeout?: number
  host: FeatureFlagsPollerOptions['host']
  poller?: NodeJS.Timeout
  fetch: (url: string, options: PostHogFetchOptions) => Promise<PostHogFetchResponse>
  debugMode: boolean = false
  onError?: (error: Error) => void
  customHeaders?: { [key: string]: string }
  shouldBeginExponentialBackoff: boolean = false
  backOffCount: number = 0
  onLoad?: (count: number) => void
  private cacheProvider?: FlagDefinitionCacheProvider<FlagDefinitionCacheInput>
  private readonly workloadTokens?: WorkloadTokenSource
  private loadingPromise?: Promise<void>
  // Whether the load in `loadingPromise` waits for a workload token exchange. One that a flag read started doesn't.
  private loadWaitsForExchange = true
  // Resolves when the load in `loadingPromise` starts to wait for a token exchange that flag reads must not wait for,
  // or ends.
  private readsReleased?: Promise<void>
  private releaseReads?: () => void
  // Settles when the cache provider call in progress does, including one that timed out.
  private pendingCacheProviderCall?: Promise<void>
  private pendingCacheProviderCallAbandoned = false
  private cacheProviderShutdownCalled = false
  private cacheProviderShutDown: boolean = false
  private pollerStopped: boolean = false
  // Aborted by stopPoller, ending a flag definitions request in flight.
  private readonly pollerStopController = new AbortController()
  private flagsEtag?: string
  // The fingerprint of the definitions that `flagsEtag` validates, which a cache read compares
  // with what it installs. A string, so a provider that changes cache data in place cannot change it.
  private flagsEtagDefinitions?: string
  private nextFetchAllowedAt?: number
  // With polling disabled, flag reads retry a failed first load no sooner than this.
  private failedFirstLoadRetryAllowedAt?: number
  private failedFirstLoadCount: number = 0
  private strictLocalEvaluation: boolean
  private flagDefinitionsLoadedAt?: number
  private onMinimalFlagCalledEvents?: (gate: boolean, keep: string[]) => void
  private evaluationContexts?: readonly string[]
  // Keys present in the definitions payload but dropped by evaluation-context filtering. A kept
  // flag may still depend on one of these; the remote evaluator pre-seeds such flags as false,
  // so dependency evaluation mirrors that instead of throwing "Missing flag dependency".
  private filteredOutFlagKeys: Set<string> = new Set()
  // Definition fingerprint per flag key already warned about as never locally resolvable.
  private warnedUnresolvableFlags: Map<string, string> = new Map()
  private parsedConfigV2Definitions: ReadonlyMap<string, ParsedConfigV2Definition> = new Map()

  constructor({
    pollingInterval,
    personalApiKey,
    projectApiKey,
    timeout,
    host,
    customHeaders,
    ...options
  }: FeatureFlagsPollerOptions) {
    this.pollingInterval = pollingInterval
    this.personalApiKey = personalApiKey
    this.featureFlags = []
    this.featureFlagsByKey = {}
    this.groupTypeMapping = {}
    this.cohorts = {}
    this.loadedSuccessfullyOnce = false
    this.timeout = timeout
    this.projectApiKey = projectApiKey
    this.host = host
    this.poller = undefined
    this.fetch = options.fetch || fetch
    this.onError = options.onError
    this.customHeaders = customHeaders
    this.onLoad = options.onLoad
    this.onMinimalFlagCalledEvents = options.onMinimalFlagCalledEvents
    this.cacheProvider = options.cacheProvider
    this.strictLocalEvaluation = options.strictLocalEvaluation ?? false
    this.evaluationContexts = options.evaluationContexts
    if (options.workloadIdentity) {
      this.workloadTokens = new WorkloadTokenSource(options.workloadIdentity, {
        fetch: this.fetch,
        headers: customHeaders,
        timeoutMs: timeout,
        stopSignal: this.pollerStopController.signal,
        onWaitForLaterExchange: () => this.releaseReads?.(),
      })
    }
    void this.startOrJoinLoad(true)
  }

  debug(enabled: boolean = true): void {
    this.debugMode = enabled
  }

  private logMsgIfDebug(fn: () => void): void {
    if (this.debugMode) {
      fn()
    }
  }

  private currentDefinitions(): FlagEvaluationSnapshot {
    return {
      featureFlagsByKey: this.featureFlagsByKey,
      groupTypeMapping: this.groupTypeMapping,
      cohorts: this.cohorts,
      filteredOutFlagKeys: this.filteredOutFlagKeys,
      propertyMatchingVersion: this.propertyMatchingVersion,
      timeZone: this.timeZone,
      parsedConfigV2Definitions: this.parsedConfigV2Definitions,
    }
  }

  // Keep definitions and their matching version stable across asynchronous hashes/dependencies.
  private withEvaluationSnapshot(context: FeatureFlagEvaluationContext): FeatureFlagEvaluationContext {
    if (context.definitions) return context
    return {
      ...context,
      // Dependency results belong to this evaluation snapshot, never a prior invocation.
      evaluationCache: {},
      definitions: this.currentDefinitions(),
    }
  }

  private createEvaluationContext(
    distinctId: string,
    groups: Record<string, string> = {},
    personProperties: Record<string, any> = {},
    groupProperties: Record<string, Record<string, any>> = {},
    evaluationCache: Record<string, FeatureFlagValue> = {}
  ): FeatureFlagEvaluationContext {
    return {
      distinctId,
      groups,
      personProperties,
      groupProperties,
      evaluationCache,
    }
  }

  async getFeatureFlag(
    key: string,
    distinctId: string,
    groups: Record<string, string> = {},
    personProperties: Record<string, any> = {},
    groupProperties: Record<string, Record<string, any>> = {}
  ): Promise<FeatureFlagValue | undefined> {
    await this.loadFeatureFlags()

    let response: FeatureFlagValue | undefined = undefined
    let featureFlag = undefined

    if (!this.loadedSuccessfullyOnce) {
      return response
    }

    featureFlag = this.featureFlagsByKey[key]

    if (featureFlag !== undefined) {
      const evaluationContext = this.createEvaluationContext(distinctId, groups, personProperties, groupProperties)
      try {
        const result = await this.computeFlagAndPayloadLocally(featureFlag, evaluationContext)
        response = result.value
        this.logMsgIfDebug(() => console.debug(`Successfully computed flag locally: ${key} -> ${response}`))
      } catch (e) {
        if (e instanceof RequiresServerEvaluation || e instanceof InconclusiveMatchError) {
          this.logMsgIfDebug(() => console.debug(`${e.name} when computing flag locally: ${key}: ${e.message}`))
        } else if (e instanceof Error) {
          this.onError?.(new Error(`Error computing flag locally: ${key}: ${e}`))
        }
      }
    }

    return response
  }

  async getAllFlagsAndPayloads(
    evaluationContext: FeatureFlagEvaluationContext,
    flagKeysToExplicitlyEvaluate?: string[]
  ): Promise<{
    response: Record<string, FeatureFlagValue>
    payloads: Record<string, JsonType>
    unresolved: Record<string, UnresolvedFlagReason>
    /** The `/flags?v=4` record of each config version 2 flag in `response`. */
    records: Record<string, ConfigV2LocalResult>
    /** The definitions that gave `response`, by flag key. A reload during the evaluation does not change them. */
    definitions: Record<string, PostHogFeatureFlag>
    fallbackToFlags: boolean
  }> {
    await this.loadFeatureFlags()

    const response: Record<string, FeatureFlagValue> = {}
    const payloads: Record<string, JsonType> = {}
    const unresolved: Record<string, UnresolvedFlagReason> = {}
    const records: Record<string, ConfigV2LocalResult> = {}
    let fallbackToFlags = this.featureFlags.length == 0

    const flagsToEvaluate = flagKeysToExplicitlyEvaluate
      ? flagKeysToExplicitlyEvaluate.map((key) => this.featureFlagsByKey[key]).filter(Boolean)
      : this.featureFlags

    const sharedEvaluationContext = this.withEvaluationSnapshot({
      ...evaluationContext,
      definitions: undefined,
    })

    await Promise.all(
      flagsToEvaluate.map(async (flag) => {
        try {
          const {
            value: matchValue,
            payload: matchPayload,
            record,
          } = await this.computeFlagAndPayloadLocally(flag, sharedEvaluationContext, { skipLoadCheck: true })
          response[flag.key] = matchValue
          if (matchPayload !== undefined && matchPayload !== null) {
            payloads[flag.key] = matchPayload
          }
          if (record !== undefined) {
            records[flag.key] = record
          }
        } catch (e) {
          if (e instanceof RequiresServerEvaluation || e instanceof InconclusiveMatchError) {
            this.logMsgIfDebug(() => console.debug(`${e.name} when computing flag locally: ${flag.key}: ${e.message}`))
            unresolved[flag.key] = e.reason
          } else if (e instanceof Error) {
            this.onError?.(new Error(`Error computing flag locally: ${flag.key}: ${e}`))
          }
          if (evaluationRuntimesMatch(normalizeEvaluationRuntime(flag.evaluation_runtime), 'server')) {
            fallbackToFlags = true
          }
        }
      })
    )

    const definitions = sharedEvaluationContext.definitions!.featureFlagsByKey
    return { response, payloads, unresolved, records, definitions, fallbackToFlags }
  }

  async computeFlagAndPayloadLocally(
    flag: PostHogFeatureFlag,
    evaluationContext: FeatureFlagEvaluationContext,
    options: ComputeFlagAndPayloadOptions = {}
  ): Promise<LocalFlagResult> {
    const { matchValue, skipLoadCheck = false } = options
    if (this.loadedSuccessfullyOnce) {
      evaluationContext = this.withEvaluationSnapshot(evaluationContext)
    }

    // Only load flags if not already loaded and not skipping the check
    if (!skipLoadCheck) {
      await this.loadFeatureFlags()
    }

    if (!this.loadedSuccessfullyOnce) {
      return { value: false, payload: null }
    }

    evaluationContext = this.withEvaluationSnapshot(evaluationContext)
    flag = evaluationContext.definitions!.featureFlagsByKey[flag.key] ?? flag

    if (!isConfigVersion1(flag)) {
      const parsed = evaluationContext.definitions!.parsedConfigV2Definitions
      // A config version 2 definition has no payloads to look a match value up in. Only a number
      // or object value has a payload, the value itself, rendered as `true`. So a readable
      // definition is evaluated for a match value only when that value is `true` and the flag
      // returns a number or an object. Any other match value has no payload.
      if (
        matchValue !== undefined &&
        !(matchValue === true && configV2HasPayloads(flag)) &&
        configV2UnresolvedReason(flag, parsed) === undefined
      ) {
        return { value: matchValue, payload: null }
      }
      const record = await evaluateConfigV2Definition(flag, parsed, {
        distinctId: evaluationContext.distinctId,
        properties: evaluationContext.personProperties,
        knownAbsentKeys: evaluationContext.personPropertyKeysKnownAbsent,
        propertyMatchingVersion: evaluationContext.definitions!.propertyMatchingVersion,
        timeZone: evaluationContext.definitions!.timeZone,
      })
      if (matchValue !== undefined) {
        // The payload of `true`, without the record's attribution.
        return { value: matchValue, payload: record.value === true ? record.payload : null }
      }
      return { value: record.value, payload: record.payload, record }
    }

    let flagValue: FeatureFlagValue

    // If matchValue is provided, use it directly; otherwise evaluate the flag
    if (matchValue !== undefined) {
      flagValue = matchValue
    } else {
      flagValue = await this.computeFlagValueLocally(flag, evaluationContext)
    }

    // Always compute payload based on the final flagValue (whether provided or computed)
    const payload = resolveFeatureFlagPayload(flag.filters?.payloads, flagValue)

    return { value: flagValue, payload }
  }

  private async computeFlagValueLocally(
    flag: PostHogFeatureFlag,
    evaluationContext: FeatureFlagEvaluationContext
  ): Promise<FeatureFlagValue> {
    const { distinctId, groups, personProperties, groupProperties } = evaluationContext

    // Order matters: an inactive flag is always false regardless of continuity. Checking
    // `ensure_experience_continuity` first would cause a disabled-but-continuity flag to come
    // back as undefined instead of the correct `false`.
    if (!flag.active) {
      return false
    }

    if (flag.ensure_experience_continuity) {
      throw new InconclusiveMatchError('Flag has experience continuity enabled', 'experience_continuity')
    }

    const flagFilters = flag.filters || {}

    // Enrollment is a person property, so it is read from the person properties on
    // group-aggregated flags too. A listed enrollment key means not enrolled, even over a
    // supplied value, so evaluation continues through holdouts and release conditions.
    if (
      flagFilters.feature_enrollment === true &&
      !evaluationContext.personPropertyKeysKnownAbsent?.has(featureEnrollmentKey(flag))
    ) {
      return matchFeatureEnrollment(flag, personProperties)
    }

    const aggregation_group_type_index = flagFilters.aggregation_group_type_index

    if (aggregation_group_type_index != undefined) {
      const groupName = evaluationContext.definitions!.groupTypeMapping[String(aggregation_group_type_index)]

      if (!groupName) {
        this.logMsgIfDebug(() =>
          console.warn(
            `[FEATURE FLAGS] Unknown group type index ${aggregation_group_type_index} for feature flag ${flag.key}`
          )
        )
        throw new InconclusiveMatchError('Flag has unknown group type index')
      }

      // Without a usable key, matchFeatureFlagProperties skips each group condition, and conditions
      // with their own person aggregation still run.
      const groupKey = usableGroupKey(groups, groupName)

      if (
        groupKey !== undefined &&
        flag.bucketing_identifier === 'device_id' &&
        (personProperties?.$device_id === undefined ||
          personProperties?.$device_id === null ||
          personProperties?.$device_id === '')
      ) {
        this.logMsgIfDebug(() =>
          console.warn(`[FEATURE FLAGS] Ignoring bucketing_identifier for group flag: ${flag.key}`)
        )
      }

      const focusedGroupProperties = groupProperties[groupName]
      return await this.matchFeatureFlagProperties(
        flag,
        groupKey ?? '',
        focusedGroupProperties,
        evaluationContext,
        evaluationContext.groupPropertyKeysKnownAbsent?.[groupName]
      )
    } else {
      const bucketingValue = this.getBucketingValueForFlag(flag, distinctId, personProperties)
      if (bucketingValue === undefined) {
        this.logMsgIfDebug(() =>
          console.warn(
            `[FEATURE FLAGS] Can't compute feature flag: ${flag.key} without $device_id, falling back to server evaluation`
          )
        )
        // No condition can be checked without a bucketing value, so a cause in the definition
        // also applies, and it outranks missing_context.
        throw new InconclusiveMatchError(
          `Can't compute feature flag: ${flag.key} without $device_id`,
          getDefinitionUnresolvedReason(flag, evaluationContext.definitions!, true) ?? 'missing_context'
        )
      }
      return await this.matchFeatureFlagProperties(
        flag,
        bucketingValue,
        personProperties,
        evaluationContext,
        evaluationContext.personPropertyKeysKnownAbsent
      )
    }
  }

  private getBucketingValueForFlag(
    flag: PostHogFeatureFlag,
    distinctId: string,
    properties: Record<string, any>
  ): string | undefined {
    if (flag.filters?.aggregation_group_type_index != undefined) {
      // Group flags are bucketed by group key in computeFlagValueLocally.
      // If a group flag appears in dependency evaluation, ignore bucketing_identifier
      // to preserve existing behavior and avoid requiring $device_id unexpectedly.
      return distinctId
    }

    return this.getPersonBucketingValue(flag, distinctId, properties)
  }

  private getPersonBucketingValue(
    flag: PostHogFeatureFlag,
    distinctId: string,
    properties: Record<string, any>
  ): string | undefined {
    if (flag.bucketing_identifier === 'device_id') {
      const deviceId = properties?.$device_id
      if (deviceId === undefined || deviceId === null || deviceId === '') {
        return undefined
      }
      return deviceId
    }

    return distinctId
  }

  private async evaluateFlagDependency(
    property: FlagProperty,
    properties: Record<string, any>,
    evaluationContext: FeatureFlagEvaluationContext
  ): Promise<boolean> {
    const { evaluationCache } = evaluationContext
    const targetFlagKey = property.key

    if (!evaluationContext.definitions!.featureFlagsByKey) {
      throw new InconclusiveMatchError('Feature flags not available for dependency evaluation')
    }

    // Check if dependency_chain is present - it should always be provided for flag dependencies
    if (!('dependency_chain' in property)) {
      throw new InconclusiveMatchError(
        `Flag dependency property for '${targetFlagKey}' is missing required 'dependency_chain' field`
      )
    }

    const dependencyChain = property.dependency_chain

    // Check for missing or invalid dependency chain (This should never happen, but being defensive)
    if (!Array.isArray(dependencyChain)) {
      throw new InconclusiveMatchError(
        `Flag dependency property for '${targetFlagKey}' has an invalid 'dependency_chain' (expected array, got ${typeof dependencyChain})`
      )
    }

    // Handle circular dependency (empty chain means circular)  (This should never happen, but being defensive)
    if (dependencyChain.length === 0) {
      throw new InconclusiveMatchError(
        `Circular dependency detected for flag '${targetFlagKey}' (empty dependency chain)`
      )
    }

    // A dependency with no definition outranks one that is only inconclusive, so check the whole
    // chain before evaluating any of it.
    const missingDependency = dependencyChain.find(
      (depFlagKey) =>
        !(depFlagKey in evaluationCache) &&
        !evaluationContext.definitions!.featureFlagsByKey[depFlagKey] &&
        !evaluationContext.definitions!.filteredOutFlagKeys.has(depFlagKey)
    )
    if (missingDependency !== undefined) {
      throw new InconclusiveMatchError(`Missing flag dependency '${missingDependency}' for flag '${targetFlagKey}'`)
    }

    // A config version 1 flag cannot depend on a flag of another config version. Reading one here
    // as version 1 would give it a value, and a later condition must not answer for the flag
    // either, so the whole flag goes to the server.
    const otherVersionDependency = dependencyChain.find((depFlagKey) => {
      const depFlag = evaluationContext.definitions!.featureFlagsByKey[depFlagKey]
      return depFlag !== undefined && !isConfigVersion1(depFlag)
    })
    if (otherVersionDependency !== undefined) {
      throw new RequiresServerEvaluation(
        `Flag dependency '${otherVersionDependency}' for flag '${targetFlagKey}' is not a config version 1 flag`
      )
    }

    // Evaluate all dependencies in the chain order
    for (const depFlagKey of dependencyChain) {
      if (!(depFlagKey in evaluationCache)) {
        // Need to evaluate this dependency first
        const depFlag = evaluationContext.definitions!.featureFlagsByKey[depFlagKey]
        if (!depFlag) {
          // Dependency was dropped by evaluation-context filtering, not genuinely missing (the check
          // above already threw for those). The remote evaluator pre-seeds context-filtered flags as
          // false so conditions like `flag_evaluates_to=false` still match; do the same here.
          evaluationCache[depFlagKey] = false
        } else if (!depFlag.active) {
          // Inactive flag evaluates to false
          evaluationCache[depFlagKey] = false
        } else {
          // Reuse full flag evaluation so dependencies respect person vs group bucketing rules.
          try {
            const depResult = await this.computeFlagValueLocally(depFlag, evaluationContext)
            evaluationCache[depFlagKey] = depResult
          } catch (error) {
            // Only the server knows this dependency's value, and that value can decide which
            // condition of the dependent flag matches, so the dependent flag falls back too.
            if (error instanceof RequiresServerEvaluation) {
              throw new RequiresServerEvaluation(
                `Flag dependency '${depFlagKey}' for flag '${targetFlagKey}' requires server evaluation: ${error.message}`,
                'unresolved_dependency'
              )
            }
            throw preserveRegexUncertainty(
              new InconclusiveMatchError(
                `Error evaluating flag dependency '${depFlagKey}' for flag '${targetFlagKey}': ${error}`,
                'unresolved_dependency'
              ),
              error
            )
          }
        }
      }

      // Check if dependency evaluation was inconclusive
      const cachedResult = evaluationCache[depFlagKey]
      if (cachedResult === null || cachedResult === undefined) {
        throw new InconclusiveMatchError(`Dependency '${depFlagKey}' could not be evaluated`, 'unresolved_dependency')
      }
    }

    // The target flag is specified in property.key (This should match the last element in the dependency chain)
    const targetFlagValue = evaluationCache[targetFlagKey]

    return this.flagEvaluatesToExpectedValue(property.value, targetFlagValue)
  }

  private flagEvaluatesToExpectedValue(expectedValue: FlagPropertyValue, flagValue: FeatureFlagValue): boolean {
    // If the expected value is a boolean, then return true if the flag evaluated to true (or any string variant)
    // If the expected value is false, then only return true if the flag evaluated to false.
    if (typeof expectedValue === 'boolean') {
      return (
        expectedValue === flagValue || (typeof flagValue === 'string' && flagValue !== '' && expectedValue === true)
      )
    }

    // If the expected value is a string, then return true if and only if the flag evaluated to the expected value.
    if (typeof expectedValue === 'string') {
      return flagValue === expectedValue
    }

    // The `flag_evaluates_to` operator is not supported for numbers and arrays.
    return false
  }

  async matchFeatureFlagProperties(
    flag: PostHogFeatureFlag,
    bucketingValue: string,
    properties: Record<string, any>,
    evaluationContext: FeatureFlagEvaluationContext,
    knownAbsentKeys?: ReadonlySet<string>
  ): Promise<FeatureFlagValue> {
    evaluationContext = this.withEvaluationSnapshot(evaluationContext)
    const flagFilters = flag.filters || {}
    const flagAggregation = flagFilters.aggregation_group_type_index
    const { distinctId, groups, groupProperties, personProperties } = evaluationContext

    // The server hashes an empty identifier for the holdout of a group flag without a usable key,
    // so only the server can tell whether that holdout excludes this flag.
    if (flagAggregation != undefined && holdoutCanExclude(flagFilters.holdout)) {
      const flagGroupName = evaluationContext.definitions!.groupTypeMapping[String(flagAggregation)]
      if (!flagGroupName || usableGroupKey(groups, flagGroupName) === undefined) {
        // The release conditions are never checked, so a cause in the definition also applies.
        let definitionReason: UnresolvedFlagReason | undefined
        try {
          definitionReason = getDefinitionUnresolvedReason(flag, evaluationContext.definitions!, true)
        } catch {
          // A malformed definition must not turn the server fallback into an evaluation error.
        }
        throw new InconclusiveMatchError(
          `Can't compute the holdout of group feature flag ${flag.key} without a group key`,
          definitionReason ?? 'missing_context'
        )
      }
    }

    // Holdouts are resolved before the release conditions, so a held-out value is excluded
    // from the flag's targeting rather than being bucketed into a variant.
    const holdoutVariant = await getHoldoutVariant(flagFilters.holdout, bucketingValue)
    if (holdoutVariant !== undefined) {
      return holdoutVariant
    }

    const flagConditions = flagFilters.groups || []
    const earlyExitEnabled = flagFilters.early_exit ?? false
    let inconclusiveReason: UnresolvedFlagReason | undefined = undefined
    let regexError: InconclusiveMatchError | undefined
    const deferredRegexValues = new Set<FeatureFlagValue>()
    let result = undefined

    for (const condition of flagConditions) {
      let effectiveBucketingValue: string | undefined = bucketingValue
      try {
        // A condition uses its own aggregation_group_type_index when it sets one (an explicit null
        // is person aggregation), else the flag's. When it matches the flag's, use the
        // properties/bucketing already resolved by the caller.
        const conditionAggregation = conditionAggregationOf(condition, flagAggregation)

        let effectiveProperties = properties
        let effectiveKnownAbsentKeys = knownAbsentKeys
        let knownAbsentKeysGroupTypeIndex: number | null | undefined = flagAggregation

        if (conditionAggregation != undefined) {
          // Each group condition needs a usable key for its own group type, else it is skipped.
          const groupName = evaluationContext.definitions!.groupTypeMapping[String(conditionAggregation)]
          const groupKey = groupName ? usableGroupKey(groups, groupName) : undefined
          if (!groupName || groupKey === undefined) {
            this.logMsgIfDebug(() =>
              console.debug(
                `[FEATURE FLAGS] Skipping group condition for flag '${flag.key}': group type index ${conditionAggregation} not available`
              )
            )
            continue
          }
          if (conditionAggregation !== flagAggregation) {
            if (!(groupName in groupProperties)) {
              inconclusiveReason = pickUnresolvedReason(inconclusiveReason, 'missing_context')
              continue
            }
            effectiveProperties = groupProperties[groupName]
            effectiveKnownAbsentKeys = evaluationContext.groupPropertyKeysKnownAbsent?.[groupName]
            knownAbsentKeysGroupTypeIndex = conditionAggregation
            effectiveBucketingValue = groupKey
          }
        } else if (flagAggregation != undefined) {
          // A person condition in a group flag reads person properties and buckets as a person
          // flag. Without a $device_id, isConditionMatch still checks its filters first.
          effectiveProperties = personProperties
          effectiveKnownAbsentKeys = evaluationContext.personPropertyKeysKnownAbsent
          knownAbsentKeysGroupTypeIndex = null
          effectiveBucketingValue = this.getPersonBucketingValue(flag, distinctId, personProperties)
        }

        const matchResult = await this.isConditionMatch(
          flag,
          effectiveBucketingValue,
          condition,
          effectiveProperties,
          evaluationContext,
          effectiveKnownAbsentKeys,
          knownAbsentKeysGroupTypeIndex
        )
        if (matchResult === 'match') {
          const variantOverride = condition.variant
          const flagVariants = flagFilters.multivariate?.variants || []
          if (variantOverride && flagVariants.some((variant) => variant.key === variantOverride)) {
            result = variantOverride
          } else {
            result = (await this.getMatchingVariant(flag, effectiveBucketingValue!)) || true
          }
          break
        } else if (earlyExitEnabled && matchResult === 'out_of_rollout_bound') {
          // The condition's property filters (if any) matched and only the rollout check failed,
          // so re-evaluating later groups can't change the outcome. If an earlier condition was
          // inconclusive, stop here but preserve that result so the caller can fall back remotely.
          if (inconclusiveReason) {
            break
          }
          return false
        }
      } catch (e) {
        if (e instanceof RequiresServerEvaluation) {
          // Static cohort or other missing server-side data - must fallback to API.
          // The fallback skips later conditions, so a higher reason in them comes from the definition.
          let definitionReason: UnresolvedFlagReason | undefined
          try {
            definitionReason = getDefinitionUnresolvedReason(flag, evaluationContext.definitions!, true)
          } catch {
            // A malformed definition must not turn the server fallback into an evaluation error.
          }
          const reason = pickUnresolvedReason(
            pickUnresolvedReason(inconclusiveReason, e.reason),
            definitionReason ?? e.reason
          )
          throw reason === e.reason ? e : new RequiresServerEvaluation(e.message, reason)
        } else if (e instanceof InconclusiveMatchError) {
          // Evaluation error (bad regex, invalid date, missing property, etc.)
          // Track that we had an inconclusive match, but try other conditions
          inconclusiveReason = pickUnresolvedReason(inconclusiveReason, e.reason)
          // isConditionMatch drops the regex uncertainty when there is no bucketing value.
          if (Symbol.for('posthog.requiresServerRegexEvaluation') in e && effectiveBucketingValue !== undefined) {
            regexError = e
            if (
              earlyExitEnabled &&
              condition.rollout_percentage != undefined &&
              (await getFeatureFlagHash(flag.key, effectiveBucketingValue)) > condition.rollout_percentage / 100.0
            ) {
              deferredRegexValues.add(false)
            } else {
              const variants = flagFilters.multivariate?.variants || []
              const override = condition.variant
              deferredRegexValues.add(
                override && variants.some((variant) => variant.key === override)
                  ? override
                  : (await this.getMatchingVariant(flag, effectiveBucketingValue)) || true
              )
            }
          }
        } else {
          throw e
        }
      }
    }

    // A later match cannot choose a different value while an earlier regex rule is unresolved.
    if (result !== undefined && !(regexError && [...deferredRegexValues].some((value) => value !== result))) {
      return result
    } else if (inconclusiveReason) {
      // An unresolved condition can still change the selected value.
      throw preserveRegexUncertainty(
        new InconclusiveMatchError(
          "Can't determine if feature flag is enabled or not with given properties",
          inconclusiveReason
        ),
        regexError
      )
    }

    // We can only return False when all conditions are False
    return false
  }

  async isConditionMatch(
    flag: PostHogFeatureFlag,
    /** Undefined when the condition needs a $device_id that was not passed. */
    bucketingValue: string | undefined,
    condition: FeatureFlagCondition,
    properties: Record<string, any>,
    evaluationContext: FeatureFlagEvaluationContext,
    knownAbsentKeys?: ReadonlySet<string>,
    /** The group type index `knownAbsentKeys` belong to, or null/undefined for person keys. */
    knownAbsentKeysGroupTypeIndex?: number | null
  ): Promise<ConditionMatchResult> {
    evaluationContext = this.withEvaluationSnapshot(evaluationContext)
    const definitions = evaluationContext.definitions!
    const rolloutPercentage = condition.rollout_percentage
    const warnFunction = (msg: string): void => {
      this.logMsgIfDebug(() => console.warn(msg))
    }
    if ((condition.properties || []).length > 0) {
      // Filters in a condition have no defined order, so an inconclusive filter does not stop
      // the loop: a later filter can still rule the condition out or carry a higher-precedence reason.
      let inconclusiveReason: UnresolvedFlagReason | undefined = undefined
      let regexError: InconclusiveMatchError | undefined
      let serverEvaluationError: RequiresServerEvaluation | undefined = undefined
      // In a group condition, person filters and person cohort leaves read the person properties
      // and person listing, as the flags service does. Other filters keep reading the group.
      const conditionAggregation = conditionAggregationOf(condition, flag.filters?.aggregation_group_type_index)
      const personFilterScope: PersonFilterScope | undefined =
        conditionAggregation != null
          ? {
              properties: evaluationContext.personProperties,
              knownAbsentKeys: evaluationContext.personPropertyKeysKnownAbsent,
            }
          : undefined
      for (const prop of condition.properties) {
        const propertyType = prop.type
        const readsPerson = personFilterScope !== undefined && propertyType === 'person'
        let filterProperties = readsPerson ? personFilterScope.properties : properties
        let filterKnownAbsentKeys = readsPerson
          ? personFilterScope.knownAbsentKeys
          : knownAbsentKeysForFilter(prop, knownAbsentKeys, knownAbsentKeysGroupTypeIndex)
        let matches = false

        try {
          const groupSource =
            propertyType === 'group' ? groupFilterSource(prop, conditionAggregation, evaluationContext) : undefined
          if (groupSource === 'no_match') {
            return 'no_match'
          } else if (groupSource !== undefined) {
            filterProperties = groupSource.properties
            filterKnownAbsentKeys =
              groupSource.missingIsAbsent && !Object.prototype.hasOwnProperty.call(filterProperties, prop.key)
                ? new Set([prop.key])
                : groupSource.knownAbsentKeys
          }

          if (propertyType === 'cohort') {
            // In a group condition, the cohort's other leaves read the group properties without a
            // listing, since a cohort's scope is the person.
            matches = await matchCohort(
              prop,
              properties,
              definitions.cohorts,
              this.debugMode,
              (depProp) => this.evaluateFlagDependency(depProp, properties, evaluationContext),
              definitions.propertyMatchingVersion,
              personFilterScope ? undefined : knownAbsentKeys,
              personFilterScope,
              definitions.timeZone
            )
          } else if (propertyType === 'flag') {
            matches = await this.evaluateFlagDependency(prop, properties, evaluationContext)
          } else if (
            !filterKnownAbsentKeys?.has(prop.key) &&
            !Object.prototype.hasOwnProperty.call(filterProperties, prop.key)
          ) {
            // Same result as matchProperty for an absent key, without the cost of throwing for
            // every missing filter now that the loop no longer stops at the first one.
            assertPropertyFilterTypeSupported(prop)
            assertFeatureFlagFilterSupported(prop)
            if (definitions.timeZone !== undefined) {
              readDatesInTimeZone(prop, filterProperties, definitions.timeZone)
            }
            inconclusiveReason = pickUnresolvedReason(inconclusiveReason, 'missing_context')
            continue
          } else {
            matches = matchProperty(
              prop,
              filterProperties,
              warnFunction,
              definitions.propertyMatchingVersion,
              filterKnownAbsentKeys,
              definitions.timeZone
            )
          }
        } catch (e) {
          if (e instanceof RequiresServerEvaluation) {
            // Fall back to the server only when this is the first filter that could not be
            // checked, as when the loop stopped there. After another inconclusive filter, later
            // conditions must still be able to resolve the flag locally.
            if (inconclusiveReason === undefined) {
              serverEvaluationError ??= e
            }
            inconclusiveReason = pickUnresolvedReason(inconclusiveReason, e.reason)
            continue
          }
          if (e instanceof InconclusiveMatchError) {
            if (Symbol.for('posthog.requiresServerRegexEvaluation') in e) regexError = e
            inconclusiveReason = pickUnresolvedReason(inconclusiveReason, e.reason)
            continue
          }
          // After a filter that could not be checked, stop the condition there as inconclusive,
          // so an unexpected error does not stop later conditions from resolving the flag.
          if (inconclusiveReason !== undefined) {
            break
          }
          throw e
        }

        if (!matches) {
          return 'no_match'
        }
      }

      // Rethrow the original error type: matchFeatureFlagProperties stops at it and falls back to
      // the server instead of trying later conditions.
      if (serverEvaluationError) {
        throw serverEvaluationError
      }
      if (inconclusiveReason) {
        const error = new InconclusiveMatchError(
          `Can't determine if a condition of flag ${flag.key} matches`,
          bucketingValue === undefined
            ? pickUnresolvedReason(inconclusiveReason, 'missing_context')
            : inconclusiveReason
        )
        throw bucketingValue === undefined ? error : preserveRegexUncertainty(error, regexError)
      }
    }

    // Property filters (if any) matched, so only now does the missing bucketing value matter.
    if (bucketingValue === undefined) {
      throw new InconclusiveMatchError(`Can't compute feature flag: ${flag.key} without $device_id`, 'missing_context')
    }

    if ((condition.properties || []).length > 0 && rolloutPercentage == undefined) {
      return 'match'
    }

    // Property filters (if any) matched; only the rollout check remains. A failure here means the
    // user was targeted but excluded by rollout — the server-side engine's `OutOfRolloutBound`.
    if (
      rolloutPercentage != undefined &&
      (await getFeatureFlagHash(flag.key, bucketingValue)) > rolloutPercentage / 100.0
    ) {
      return 'out_of_rollout_bound'
    }

    return 'match'
  }

  async getMatchingVariant(flag: PostHogFeatureFlag, bucketingValue: string): Promise<FeatureFlagValue | undefined> {
    return getFeatureFlagVariant(flag.key, bucketingValue, flag.filters?.multivariate?.variants || [])
  }

  variantLookupTable(flag: PostHogFeatureFlag): { valueMin: number; valueMax: number; key: string }[] {
    return getFeatureFlagVariantLookupTable(flag.filters?.multivariate?.variants || [])
  }

  /**
   * Updates the internal flag state with the provided flag data.
   */
  /**
   * Keeps only the flags this SDK instance should evaluate for its configured evaluation
   * contexts. A flag with no evaluation contexts is always kept. A flag with contexts is
   * kept only when it shares at least one with the configured list. Matching is exact, to
   * mirror the remote `/flags` evaluation path. Returns all flags when no contexts are set.
   * Older servers report the flag's contexts under the legacy `evaluation_tags` key, which is
   * read as a fallback.
   */
  private filterFlagsByEvaluationContexts(flags: PostHogFeatureFlag[]): PostHogFeatureFlag[] {
    if (!this.evaluationContexts || this.evaluationContexts.length === 0) {
      return flags
    }

    const contexts = new Set(this.evaluationContexts)
    return flags.filter((flag) => {
      // Older servers (pre-2026-03-11) send the same list under the legacy `evaluation_tags` key.
      const tags = flag.evaluation_contexts ?? flag.evaluation_tags
      if (!tags || tags.length === 0) {
        return true
      }
      return tags.some((tag) => contexts.has(tag))
    })
  }

  getEvaluationRuntimeForFlag(key: string): FeatureFlagEvaluationRuntime | undefined {
    const flag = this.featureFlagsByKey[key]
    return flag ? normalizeEvaluationRuntime(flag.evaluation_runtime) : undefined
  }

  getFlagKeysByEvaluationRuntime(runtime: FeatureFlagEvaluationRuntime): string[] {
    return this.featureFlags
      .filter((flag) => evaluationRuntimesMatch(normalizeEvaluationRuntime(flag.evaluation_runtime), runtime))
      .map((flag) => flag.key)
  }

  private updateFlagState(flagData: FlagDefinitionCacheInput): void {
    const allFlags = definitionsOf(flagData)
    const flags = this.filterFlagsByEvaluationContexts(allFlags)
    const featureFlagsByKey = flags.reduce<Record<string, PostHogFeatureFlag>>(
      (acc, curr) => ((acc[curr.key] = curr), acc),
      {}
    )
    // Remember which definitions were dropped by context filtering so dependency evaluation can
    // treat them as false (mirroring the remote path) rather than as genuinely missing.
    const keptKeys = new Set(flags.map((flag) => flag.key))
    const filteredOutFlagKeys = new Set(allFlags.filter((flag) => !keptKeys.has(flag.key)).map((flag) => flag.key))
    this.featureFlags = flags
    this.featureFlagsByKey = featureFlagsByKey
    this.parsedConfigV2Definitions = parseConfigV2Definitions(flags)
    this.filteredOutFlagKeys = filteredOutFlagKeys
    this.groupTypeMapping = flagData.group_type_mapping ?? flagData.groupTypeMapping ?? {}
    this.cohorts = flagData.cohorts ?? {}
    this.propertyMatchingVersion = flagData.property_matching_version ?? flagData.propertyMatchingVersion
    this.timeZone = knownTimeZone(flagData.timezone)
    this.loadedSuccessfullyOnce = true
    // Absence of both fields (older cached data, older servers) always means full events.
    this.onMinimalFlagCalledEvents?.(
      (flagData.minimal_flag_called_events ?? flagData.minimalFlagCalledEvents) === true,
      minimalFlagCalledEventsKeepOf(flagData.minimal_flag_called_events_keep)
    )
  }

  /**
   * Warn about server-applicable flags whose definition local evaluation cannot resolve.
   * Called after loading flag definitions when local evaluation is enabled. Each flag is
   * warned about once until its definition changes.
   */
  private warnAboutUnresolvableFlags(flags: PostHogFeatureFlag[]): void {
    const experienceContinuityFlags: string[] = []
    const unsupportedDefinitionFlags: string[] = []
    // Rebuilt from the current definitions, so a flag that is deleted or becomes resolvable is
    // forgotten and warns again if it later returns to an unresolvable definition.
    const warnedFlags = new Map<string, string>()
    const definitions = this.currentDefinitions()
    for (const flag of flags) {
      // Client-only definitions are retained for server-side bootstrapping.
      if (!evaluationRuntimesMatch(normalizeEvaluationRuntime(flag.evaluation_runtime), 'server')) {
        continue
      }
      const reason = getDefinitionUnresolvedReason(flag, definitions)
      if (!reason) {
        continue
      }
      const fingerprint = JSON.stringify(flag)
      warnedFlags.set(flag.key, fingerprint)
      if (this.warnedUnresolvableFlags.get(flag.key) === fingerprint) {
        continue
      }
      if (reason === 'experience_continuity') {
        experienceContinuityFlags.push(flag.key)
      } else {
        unsupportedDefinitionFlags.push(flag.key)
      }
    }
    this.warnedUnresolvableFlags = warnedFlags

    if (experienceContinuityFlags.length > 0) {
      const consequence = this.strictLocalEvaluation
        ? `With strictLocalEvaluation enabled these flags are left unresolved. ` +
          `To evaluate them locally, disable experience continuity on these flags in PostHog.`
        : `Experience continuity is incompatible with local evaluation and will cause a server request on every ` +
          `flag evaluation, negating local evaluation cost savings. ` +
          `To avoid server requests and unexpected costs, either disable experience continuity on these flags ` +
          `in PostHog, use strictLocalEvaluation: true in client init, or pass onlyEvaluateLocally: true ` +
          `per flag call (flags that cannot be evaluated locally will return undefined).`
      console.warn(
        `[PostHog] You are using local evaluation but ${experienceContinuityFlags.length} flag(s) have experience ` +
          `continuity enabled and cannot be resolved locally (reason: experience_continuity): ` +
          `${experienceContinuityFlags.join(', ')}. ` +
          consequence
      )
    }

    if (unsupportedDefinitionFlags.length > 0) {
      const consequence = this.strictLocalEvaluation
        ? `With strictLocalEvaluation enabled these flags are left unresolved when evaluation reaches that part.`
        : `Evaluating these flags falls back to a server request when evaluation reaches that part.`
      console.warn(
        `[PostHog] You are using local evaluation but ${unsupportedDefinitionFlags.length} flag(s) use something ` +
          `local evaluation does not support, such as a static cohort, an unknown operator or filter type, ` +
          `or a missing or circular flag dependency ` +
          `(reason: unsupported_definition): ${unsupportedDefinitionFlags.join(', ')}. ` +
          `${consequence} To evaluate them locally, change these flags in PostHog or upgrade posthog-node.`
      )
    }
  }

  /**
   * Reports a cache provider failure through `onError`, and as a warning so it shows without an `'error'` listener.
   * The warning includes the error text only for errors the SDK raised itself, since an error thrown by the provider
   * may carry credentials or cached data that the `'error'` listener should get the chance to redact.
   */
  private reportCacheProviderError(context: string, err?: unknown): void {
    const ownError = err === undefined || err instanceof CacheProviderCallError
    const detail = err === undefined ? '' : `: ${describeError(err)}`
    console.warn(`[PostHog] [FEATURE FLAGS] ${context}${ownError ? detail : ' (details in the error event)'}`)
    this.onError?.(new Error(`${context}${detail}`))
  }

  /**
   * Calls the cache provider one call at a time, rejecting if an async result does not settle in time.
   * Until a call's result settles, including one this gave up waiting for, later calls fail without
   * reaching the provider, as do calls once the provider has been shut down.
   */
  private async callCacheProvider<T>(
    method: string,
    call: (provider: FlagDefinitionCacheProvider<FlagDefinitionCacheInput>) => Promise<T> | T,
    timeoutMs: number = CACHE_PROVIDER_CALL_TIMEOUT_MS
  ): Promise<T> {
    if (!this.cacheProvider || this.cacheProviderShutDown) {
      throw new CacheProviderCallError(`${method} skipped: the cache provider has been shut down`)
    }
    if (this.pendingCacheProviderCall) {
      throw new CacheProviderCallError(`${method} skipped: an earlier cache provider call has not settled`)
    }
    const result = call(this.cacheProvider)
    if (!isPromise(result)) {
      return result as T
    }
    const pending: Promise<T> = Promise.resolve(result)
    const settled = pending.then(
      () => {},
      () => {}
    )
    this.pendingCacheProviderCall = settled
    this.pendingCacheProviderCallAbandoned = false
    void settled.then(() => {
      if (this.pendingCacheProviderCall === settled) {
        this.pendingCacheProviderCall = undefined
        this.pendingCacheProviderCallAbandoned = false
      }
    })
    return (await raceWithTimeout(pending, timeoutMs, () => {
      if (this.pendingCacheProviderCall === settled) {
        this.pendingCacheProviderCallAbandoned = true
      }
      throw new CacheProviderCallError(`${method} timed out after ${timeoutMs}ms`)
    })) as T
  }

  /**
   * Attempts to load flags from cache and update internal state.
   * Returns true if flags were successfully loaded from cache, false otherwise.
   */
  private async loadFromCache(debugMessage: string): Promise<boolean> {
    if (!this.cacheProvider) {
      return false
    }

    try {
      const cached = await this.callCacheProvider('getFlagDefinitions', (provider) => provider.getFlagDefinitions())
      // undefined is the documented miss; null is accepted too, as many cache clients return it.
      if (cached !== undefined && cached !== null) {
        const malformedReason = malformedCacheDataReason(cached)
        if (malformedReason) {
          throw new CacheProviderCallError(`malformed flag definitions: ${malformedReason}`)
        }
        // The ETag validates the definitions this client fetched. A 304 for it would keep other
        // definitions read from the cache, such as the legacy feed an older release wrote, until
        // the feed changes.
        const fingerprint = this.flagsEtag === undefined ? undefined : definitionsFingerprint(cached)
        this.updateFlagState(cached)
        if (fingerprint !== this.flagsEtagDefinitions) {
          this.flagsEtag = undefined
          this.flagsEtagDefinitions = undefined
        }
        this.logMsgIfDebug(() => console.debug(`[FEATURE FLAGS] ${debugMessage} (${this.featureFlags.length} flags)`))
        this.onLoad?.(this.featureFlags.length)
        // Warn only about flags this instance actually evaluates locally; context-filtered flags
        // are absent from the kept set and never take the server-fallback path.
        this.warnAboutUnresolvableFlags(this.featureFlags)
        return true
      }
      return false
    } catch (err) {
      if (!this.cacheProviderShutDown) {
        this.reportCacheProviderError('Failed to load from cache', err)
      }
      return false
    }
  }

  async loadFeatureFlags(forceReload = false): Promise<void> {
    if (this.loadedSuccessfullyOnce && !forceReload) {
      return
    }

    // Respect backoff for on-demand fetches (e.g., from getFeatureFlag calls).
    // The poller uses forceReload=true and has already waited the backoff period.
    if (!forceReload && this.nextFetchAllowedAt && Date.now() < this.nextFetchAllowedAt) {
      this.logMsgIfDebug(() => console.debug('[FEATURE FLAGS] Skipping fetch, in backoff period'))
      return
    }
    // Reads still join an in-flight load (e.g. a manual refresh) during this backoff.
    if (
      !forceReload &&
      !this.loadingPromise &&
      this.failedFirstLoadRetryAllowedAt &&
      Date.now() < this.failedFirstLoadRetryAllowedAt
    ) {
      this.logMsgIfDebug(() => console.debug('[FEATURE FLAGS] Skipping fetch, in failed first load backoff period'))
      return
    }

    if (!forceReload && this.readSkipsLoad()) {
      this.logMsgIfDebug(() => console.debug('[FEATURE FLAGS] Skipping fetch, waiting for a workload token'))
      return
    }

    const load = this.startOrJoinLoad(forceReload)
    return forceReload || !this.readsReleased ? load : Promise.race([load, this.readsReleased])
  }

  /** Whether a load that a flag read starts would have no workload token to send its request with. */
  private readSkipsLoad(): boolean {
    if (!this.workloadTokens || this.loadingPromise) {
      return false
    }
    // With polling off, only reads look in the provider's cache again, which needs no token. Their backoff limits that.
    const readsPollTheCache = this.cacheProvider !== undefined && this.pollingInterval === null
    return !readsPollTheCache && this.workloadTokens.hasNoTokenForNow()
  }

  /** Whether this instance can fetch definitions from PostHog, rather than only read them from a cache provider. */
  private hasPrivilegedAuth(): boolean {
    return Boolean(this.personalApiKey) || this.workloadTokens !== undefined
  }

  private async startOrJoinLoad(waitForExchange: boolean): Promise<void> {
    if (this.loadingPromise && this.workloadTokens && waitForExchange && !this.loadWaitsForExchange) {
      // A load for a read can skip its request rather than wait for a token exchange, and a poll or a
      // manual refresh has to wait for one, so it runs its own load.
      await this.loadingPromise
      return this.startOrJoinLoad(true)
    }

    if (!this.loadingPromise) {
      // Once stopped, a read still joins a load in flight but starts none.
      if (this.pollerStopped) {
        return
      }
      this.loadWaitsForExchange = waitForExchange
      if (this.workloadTokens) {
        this.readsReleased = new Promise((resolve) => (this.releaseReads = resolve))
      }
      this.loadingPromise = this._loadFeatureFlags(waitForExchange)
        .catch((err) => this.logMsgIfDebug(() => console.debug(`[FEATURE FLAGS] Failed to load feature flags: ${err}`)))
        .finally(() => {
          this.loadingPromise = undefined
          // Otherwise the promise would keep every read that joined this load, and its async context, in memory.
          this.releaseReads?.()
          // Cache-only readers send no definitions request, so they keep retrying the provider on every read.
          if (this.pollingInterval === null && !this.loadedSuccessfullyOnce && this.hasPrivilegedAuth()) {
            this.failedFirstLoadRetryAllowedAt =
              Date.now() + Math.min(SIXTY_SECONDS, FAILED_FIRST_LOAD_RETRY_BACKOFF * 2 ** this.failedFirstLoadCount)
            this.failedFirstLoadCount += 1
          }
        })
    }

    return this.loadingPromise
  }

  /**
   * Returns true if the feature flags poller has loaded successfully at least once and has more than 0 feature flags.
   * This is useful to check if local evaluation is ready before calling getFeatureFlag.
   * A successful load with no flags does not count as ready; the `localEvaluationFlagsLoaded` event
   * fires for every successful load and reports the flag count.
   */
  isLocalEvaluationReady(): boolean {
    return (this.loadedSuccessfullyOnce ?? false) && (this.featureFlags?.length ?? 0) > 0
  }

  /**
   * Returns the timestamp (in milliseconds) when flag definitions were last loaded.
   * Returns undefined if flags have not been loaded yet.
   */
  getFlagDefinitionsLoadedAt(): number | undefined {
    return this.flagDefinitionsLoadedAt
  }

  /**
   * If a client is misconfigured with an invalid or improper API key, the polling interval is doubled each time
   * until a successful request is made, up to a maximum of 60 seconds. A configured interval above 60 seconds
   * is kept as it is, so that backing off never polls more often than normal.
   *
   * @returns The polling interval to use for the next request.
   */
  private getPollingInterval(): number {
    // Keep on-demand error backoff even when automatic polling is disabled.
    const interval = this.pollingInterval ?? 30_000
    if (!this.shouldBeginExponentialBackoff) {
      return interval
    }

    return Math.max(interval, Math.min(SIXTY_SECONDS, interval * 2 ** this.backOffCount))
  }

  /**
   * Enter backoff state after receiving an error response (401, 403, 429).
   * This enables exponential backoff for the poller and blocks on-demand fetches.
   */
  private beginBackoff(): void {
    this.shouldBeginExponentialBackoff = true
    this.backOffCount += 1
    // Use the same backoff interval as the poller to avoid overwhelming
    // the server with on-demand requests while polling is backed off.
    this.nextFetchAllowedAt = Date.now() + this.getPollingInterval()
  }

  /**
   * Clear backoff state after a successful response (200, 304).
   * This resets the polling interval and allows on-demand fetches immediately.
   */
  private clearBackoff(): void {
    this.shouldBeginExponentialBackoff = false
    this.backOffCount = 0
    this.nextFetchAllowedAt = undefined
  }

  async _loadFeatureFlags(waitForExchange: boolean = true): Promise<void> {
    if (this.poller) {
      clearTimeout(this.poller)
      this.poller = undefined
    }

    try {
      if (this.cacheProvider && !this.hasPrivilegedAuth()) {
        // Cache-only readers must not acquire fetch leadership from the provider.
        await this.loadFromCache('Loaded flags from cache (cache-only reader)')
        return
      }

      let shouldFetch = true
      if (this.cacheProvider) {
        try {
          shouldFetch = await this.callCacheProvider('shouldFetchFlagDefinitions', (provider) =>
            provider.shouldFetchFlagDefinitions()
          )
        } catch (err) {
          if (!this.cacheProviderShutDown) {
            this.reportCacheProviderError('Error in shouldFetchFlagDefinitions', err)
          }
          // Important: if `shouldFetchFlagDefinitions` throws or times out,
          // we default to fetching.
        }
      }

      if (this.cacheProviderShutDown) {
        return
      }

      if (!shouldFetch) {
        // If we're not supposed to fetch, we assume another instance
        // is handling it. In this case, we'll just reload from cache.
        const loaded = await this.loadFromCache('Loaded flags from cache (skipped fetch)')
        if (loaded) {
          return
        }

        if (this.loadedSuccessfullyOnce) {
          // Respect the decision to not fetch, even if it means
          // keeping stale feature flags.
          return
        }

        // If we've gotten here:
        // - A cache provider is configured
        // - We've been asked not to fetch
        // - We failed to load from cache
        // - We have no feature flag definitions to work with.
        //
        // This is the only case where we'll ignore the shouldFetch
        // decision and proceed to fetch, because the alternative is
        // worse: local evaluation is impossible.
      }

      if (this.pollerStopped) {
        return
      }
      const res = this.workloadTokens
        ? await this.workloadTokens.send((token) => this._requestFeatureFlagDefinitions(token), waitForExchange)
        : await this._requestFeatureFlagDefinitions()

      // Undefined when there is no valid workload token to send the request with
      if (!res) {
        // Don't override existing flags when something goes wrong
        return
      }

      // NB ON ERROR HANDLING & `loadedSuccessfullyOnce`:
      //
      // `loadedSuccessfullyOnce` indicates we've successfully loaded a valid set of flags at least once.
      // If we set it to `true` in an error scenario (e.g. 402 Over Quota, 401 Invalid Key, etc.),
      // any manual call to `loadFeatureFlags()` (without forceReload) will skip refetching entirely,
      // leaving us stuck with zero or outdated flags. The poller does keep running, but we also want
      // manual reloads to be possible as soon as the error condition is resolved.
      //
      // Therefore, on error statuses, we do *not* set `loadedSuccessfullyOnce = true`, ensuring that
      // both the background poller and any subsequent manual calls can keep trying to load flags
      // once the issue (quota, permission, rate limit, etc.) is resolved.
      switch (res.status) {
        case 304:
          // Not Modified - flags haven't changed, keep using cached data
          this.logMsgIfDebug(() => console.debug('[FEATURE FLAGS] Flags not modified (304), using cached data'))
          // Update ETag if server sent one (304 can include updated ETag per HTTP spec)
          this.flagsEtag = res.headers?.get('ETag') ?? this.flagsEtag
          this.loadedSuccessfullyOnce = true
          this.clearBackoff()
          return

        case 401:
          if (this.workloadTokens) {
            // The poll schedule stays, since a later poll is what exchanges for a new token. Only flag reads
            // back off, so that before the first load they don't each send the rejected token again.
            this.nextFetchAllowedAt = Date.now() + Math.min(SIXTY_SECONDS, this.getPollingInterval())
            throw new ClientError(
              "PostHog rejected the workload identity token on the flag definitions request. Check the project's trusted workloads."
            )
          }
          // Invalid API key
          this.beginBackoff()
          throw new ClientError(
            `Your project key or secret key is invalid. Setting next polling interval to ${this.getPollingInterval()}ms. More information: https://posthog.com/docs/api#rate-limiting`
          )

        case 402:
          // Quota exceeded - clear all flags
          console.warn(
            '[FEATURE FLAGS] Feature flags quota limit exceeded - unsetting all local flags. Learn more about billing limits at https://posthog.com/docs/billing/limits-alerts'
          )
          this.featureFlags = []
          this.featureFlagsByKey = {}
          this.parsedConfigV2Definitions = new Map()
          this.filteredOutFlagKeys = new Set()
          this.groupTypeMapping = {}
          this.cohorts = {}
          this.propertyMatchingVersion = undefined
          this.timeZone = undefined
          this.onMinimalFlagCalledEvents?.(false, [])
          return

        case 403:
          // Permissions issue
          this.beginBackoff()
          throw new ClientError(
            this.workloadTokens
              ? `Your workload identity does not have permission to fetch feature flag definitions for local evaluation. Setting next polling interval to ${this.getPollingInterval()}ms. Check that the trusted workload grants feature_flag:read, that workloadIdentity.projectId and the Project API key are for the same project, and that your organization allows this IP address.`
              : `Your secret key does not have permission to fetch feature flag definitions for local evaluation. Setting next polling interval to ${this.getPollingInterval()}ms. Are you sure you're using the correct secret and Project API key pair? More information: https://posthog.com/docs/api/overview`
          )

        case 429:
          // Rate limited
          this.beginBackoff()
          throw new ClientError(
            `You are being rate limited. Setting next polling interval to ${this.getPollingInterval()}ms. More information: https://posthog.com/docs/api#rate-limiting`
          )

        case 200: {
          // Process successful response
          const responseJson = ((await res.json()) as { [key: string]: any }) ?? {}
          if (!('flags' in responseJson)) {
            this.onError?.(new Error(`Invalid response when getting feature flags: ${JSON.stringify(responseJson)}`))
            return
          }

          // Store ETag from response for subsequent conditional requests
          // Clear it if server stops sending one
          this.flagsEtag = res.headers?.get('ETag') ?? undefined

          const groupTypeMapping = (responseJson.group_type_mapping as Record<string, string>) || {}
          // Absence of both fields turns minimal events off, so full events are sent.
          const minimalFlagCalledEvents = responseJson.minimal_flag_called_events === true
          const fetchedKeep = responseJson.minimal_flag_called_events_keep
          const minimalFlagCalledEventsKeep = minimalFlagCalledEventsKeepOf(fetchedKeep)
          const flags: PostHogFeatureFlag[] = (responseJson.flags as PostHogFeatureFlag[]) ?? []
          const flagData: FlagDefinitionCacheDataWithConfigV2 = {
            flags: flags.filter(isConfigVersion1),
            group_type_mapping: groupTypeMapping,
            cohorts: (responseJson.cohorts as Record<string, PropertyGroup>) || {},
            minimal_flag_called_events: minimalFlagCalledEvents,
            property_matching_version: responseJson.property_matching_version,
            propertyMatchingVersion: responseJson.property_matching_version,
            // Keep existing providers and older Node SDKs compatible with newly written entries.
            groupTypeMapping,
            minimalFlagCalledEvents,
          }
          if (typeof responseJson.timezone === 'string') {
            flagData.timezone = responseJson.timezone
          }
          // An invalid list reads as empty, so only a valid list has as many keys as the fetched array.
          if (Array.isArray(fetchedKeep) && minimalFlagCalledEventsKeep.length === fetchedKeep.length) {
            flagData.minimal_flag_called_events_keep = minimalFlagCalledEventsKeep
          }
          const configV2Flags = flags.filter((flag) => !isConfigVersion1(flag))
          if (configV2Flags.length > 0) {
            // Left out without such flags, so the data stays as before for them.
            flagData[CONFIG_V2_FLAGS_CACHE_FIELD] = configV2Flags
          }

          this.updateFlagState(flagData)
          // Taken before the provider receives flagData, which it may keep and change. Only a cache
          // read compares it, so a client without a provider does not compute it.
          this.flagsEtagDefinitions =
            this.cacheProvider && this.flagsEtag !== undefined ? definitionsFingerprint(flagData) : undefined
          // Set timestamp to when definitions were actually fetched from server
          this.flagDefinitionsLoadedAt = Date.now()
          this.clearBackoff()

          if (this.cacheProvider && shouldFetch && !this.pollerStopped) {
            // Only notify the cache if it's actually expecting new data
            // E.g., if we weren't supposed to fetch but we missed the
            // cache, we may not have a lock, so we skip this step
            try {
              await this.callCacheProvider('onFlagDefinitionsReceived', (provider) =>
                provider.onFlagDefinitionsReceived(flagData)
              )
            } catch (err) {
              if (!this.cacheProviderShutDown) {
                this.reportCacheProviderError('Failed to store in cache', err)
              }
              // Continue anyway, the data at least made it to memory
            }
          }

          this.onLoad?.(this.featureFlags.length)
          // Warn only about the kept (context-filtered) flags, not the full payload.
          this.warnAboutUnresolvableFlags(this.featureFlags)
          break
        }

        default:
          // Something else went wrong, or the server is down.
          // In this case, don't override existing flags
          return
      }
    } catch (err) {
      if (err instanceof ClientError || err instanceof WorkloadIdentityError) {
        this.onError?.(err)
      }
    } finally {
      if (!this.pollerStopped && this.pollingInterval !== null) {
        this.poller = setTimeout(() => this.loadFeatureFlags(true), this.getPollingInterval())
      }
    }
  }

  private getPrivilegedRequestOptions(
    credential: string,
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' = 'GET',
    etag?: string
  ): PostHogFetchOptions {
    const headers: { [key: string]: string } = {
      ...this.customHeaders,
      'Content-Type': 'application/json',
      Authorization: `Bearer ${credential}`,
    }

    if (etag) {
      headers['If-None-Match'] = etag
    }

    return {
      method,
      headers,
    }
  }

  async _requestFeatureFlagDefinitions(
    credential: string | undefined = this.personalApiKey
  ): Promise<PostHogFetchResponse> {
    if (!credential) {
      throw new ClientError('A secretKey or personalApiKey is required to fetch feature flag definitions from PostHog.')
    }

    // v=2 selects the feed with config version 2 definitions. For a project without them, and on
    // a server that ignores v, the body is the same.
    const url = `${this.host}/flags/definitions?token=${this.projectApiKey}&send_cohorts&v=2`

    const options = this.getPrivilegedRequestOptions(credential, 'GET', this.flagsEtag)

    const controller = new AbortController()
    options.signal = controller.signal
    let abortTimeout = null

    if (this.timeout && typeof this.timeout === 'number') {
      abortTimeout = safeSetTimeout(() => {
        controller.abort()
      }, this.timeout)
    }

    // Stopping the poller aborts the request and stops waiting for it, since a custom fetch may ignore the signal.
    let rejectStopped!: (reason: Error) => void
    const stopped = new Promise<never>((_, reject) => (rejectStopped = reject))
    stopped.catch(() => {})
    const onPollerStopped = (): void => {
      controller.abort()
      rejectStopped(new Error('flag definitions request stopped: the poller has been stopped'))
    }
    const pollerStopSignal = this.pollerStopController.signal
    if (pollerStopSignal.aborted) {
      onPollerStopped()
    } else {
      pollerStopSignal.addEventListener('abort', onPollerStopped)
    }

    const clearAbortTimeout = () => {
      clearTimeout(abortTimeout)
      pollerStopSignal.removeEventListener('abort', onPollerStopped)
    }

    try {
      // Unbind fetch from `this` to avoid potential issues in edge environments, e.g., Cloudflare Workers:
      // https://developers.cloudflare.com/workers/observability/errors/#illegal-invocation-errors
      const fetch = this.fetch
      const res = await Promise.race([fetch(url, options), stopped])

      if (res.status !== 200) {
        clearAbortTimeout()
        return res
      }

      return {
        status: res.status,
        headers: res.headers,
        body: res.body,
        text: async () => {
          try {
            return await Promise.race([res.text(), stopped])
          } finally {
            clearAbortTimeout()
          }
        },
        json: async () => {
          try {
            return await Promise.race([res.json(), stopped])
          } finally {
            clearAbortTimeout()
          }
        },
      }
    } catch (err) {
      clearAbortTimeout()
      throw err
    }
  }

  /**
   * Stops polling and shuts the cache provider down, all within `timeoutMs`. It aborts a flag
   * definitions request in flight and waits for the rest of a load in progress and a pending
   * provider call. If a provider call is still pending then, provider shutdown is deferred until that
   * call settles, so it never overlaps another call.
   */
  async stopPoller(timeoutMs: number = 30000): Promise<void> {
    const deadline = Date.now() + timeoutMs
    this.pollerStopped = true
    this.pollerStopController.abort()
    clearTimeout(this.poller)
    this.poller = undefined

    if (!this.cacheProvider || this.cacheProviderShutDown) {
      return
    }
    if (this.loadingPromise) {
      await raceWithTimeout(this.loadingPromise, Math.max(0, deadline - Date.now()))
    }
    // A call that already outlived its own limit isn't waited for, so it can't use up the budget for flushing events.
    if (this.pendingCacheProviderCall && !this.pendingCacheProviderCallAbandoned) {
      await raceWithTimeout(this.pendingCacheProviderCall, Math.max(0, deadline - Date.now()))
    }
    const pending = this.pendingCacheProviderCall
    if (pending) {
      if (this.cacheProviderShutDown) {
        return
      }
      // No other provider call may start from here on. The provider still gets its cleanup, once the stuck call
      // settles, so connections or timers it closes in shutdown() don't outlive the client.
      this.cacheProviderShutDown = true
      this.reportCacheProviderError(
        'Deferred cache provider shutdown: an earlier cache provider call has not settled, so shutdown() runs once it does'
      )
      void pending.then(() => this.shutDownCacheProvider(CACHE_PROVIDER_CALL_TIMEOUT_MS))
      return
    }
    await this.shutDownCacheProvider(Math.max(0, deadline - Date.now()))
  }

  private async shutDownCacheProvider(timeoutMs: number): Promise<void> {
    if (!this.cacheProvider || this.cacheProviderShutdownCalled) {
      return
    }
    this.cacheProviderShutdownCalled = true
    this.cacheProviderShutDown = true
    try {
      const result = this.cacheProvider.shutdown()
      if (isPromise(result)) {
        await raceWithTimeout(Promise.resolve(result), timeoutMs, () => {
          throw new CacheProviderCallError(`shutdown timed out after ${timeoutMs}ms`)
        })
      }
    } catch (err) {
      this.reportCacheProviderError('Error during cache shutdown', err)
    }
  }
}

/** Whether a group key counts as a key: a non-empty string or a number, as on the server. */
export function isUsableGroupKey(groupKey: unknown): groupKey is string | number {
  return (
    (typeof groupKey === 'string' && groupKey !== '') || (typeof groupKey === 'number' && Number.isFinite(groupKey))
  )
}

/**
 * The group key as the /flags request carries it under `name`. The request is JSON, so an object such as a
 * MongoDB `ObjectId` counts as its JSON value. A `BigInt`, which JSON refuses, counts as its text.
 */
function groupKeyInRequest(name: string, groupKey: unknown): unknown {
  if (typeof groupKey === 'bigint') {
    return String(groupKey)
  }
  if (typeof groupKey !== 'object') {
    return groupKey
  }
  try {
    return JSON.parse(JSON.stringify({ [name]: groupKey }))[name]
  } catch {
    return groupKey
  }
}

/** The groups as the /flags request carries them. A flag read resolves them once, so that all its parts use the same key. */
export function groupsInRequest(groups: Record<string, any> | undefined): Record<string, any> | undefined {
  return groups && Object.fromEntries(Object.entries(groups).map(([name, key]) => [name, groupKeyInRequest(name, key)]))
}

/** The key of the group type, or undefined when it is omitted or unusable and so counts as no group key. */
function usableGroupKey(groups: Record<string, unknown>, groupName: string): string | undefined {
  const groupKey = groups[groupName]
  return isUsableGroupKey(groupKey) ? String(groupKey) : undefined
}

/** The condition's own aggregation when it sets one (null is person aggregation), else the flag's. */
function conditionAggregationOf(
  condition: FeatureFlagCondition,
  flagAggregation: number | null | undefined
): number | null | undefined {
  return condition.aggregation_group_type_index !== undefined ? condition.aggregation_group_type_index : flagAggregation
}

/** Whether getHoldoutVariant could return a holdout variant for some bucketing value. */
function holdoutCanExclude(holdout: { id: number; exclusion_percentage: number } | null | undefined): boolean {
  if (holdout == null || holdout.id == null || holdout.exclusion_percentage == null) {
    return false
  }
  const percentage = Number(holdout.exclusion_percentage)
  return Number.isFinite(percentage) && percentage > 0
}

/**
 * The unresolved reason that comes from the flag's definition alone, so it is known when
 * definitions load. Matches the reason local evaluation reports for the same cause.
 */
function getDefinitionUnresolvedReason(
  flag: PostHogFeatureFlag,
  definitions: FlagEvaluationSnapshot,
  /** True when evaluation already continued past enrollment, for a known-absent enrollment key. */
  ignoreFeatureEnrollment = false
): UnresolvedFlagReason | undefined {
  if (!isConfigVersion1(flag)) {
    return configV2UnresolvedReason(flag, definitions.parsedConfigV2Definitions)
  }
  if (!flag.active) {
    return undefined
  }
  if (flag.ensure_experience_continuity) {
    return 'experience_continuity'
  }
  const flagFilters = flag.filters || {}
  // Enrollment decides the flag before the group aggregation and release conditions are read.
  if (flagFilters.feature_enrollment === true && !ignoreFeatureEnrollment) {
    return undefined
  }
  const aggregation = flagFilters.aggregation_group_type_index
  if (aggregation != undefined && !definitions.groupTypeMapping[String(aggregation)]) {
    return 'unsupported_definition'
  }
  const usesUnsupportedProperty = (flagFilters.groups || []).some((condition) =>
    (condition.properties || []).some(
      (property) =>
        isUnsupportedProperty(property, definitions, new Set()) ||
        isGroupFilterWithoutGroupType(property, conditionAggregationOf(condition, aggregation))
    )
  )
  return usesUnsupportedProperty ? 'unsupported_definition' : undefined
}

function featureEnrollmentKey(flag: PostHogFeatureFlag): string {
  return `$feature_enrollment/${flag.key}`
}

// An early-access feature flag returns the person's enrollment at once: `true` or `"true"` means
// enrolled, and any other value that was passed, `null` included, means opted out. Without the
// enrollment property the flag can't be resolved locally.
function matchFeatureEnrollment(flag: PostHogFeatureFlag, personProperties: Record<string, any>): boolean {
  const enrollmentKey = featureEnrollmentKey(flag)
  const enrollment = personProperties[enrollmentKey]
  // `undefined` is omitted from JSON, so /flags would read the stored enrollment.
  if (enrollment === undefined) {
    throw new InconclusiveMatchError(
      `Flag has feature enrollment and '${enrollmentKey}' was not passed`,
      'missing_context'
    )
  }
  return enrollment === true || enrollment === 'true'
}

function isUnsupportedProperty(
  property: FlagProperty,
  definitions: FlagEvaluationSnapshot,
  visitedCohortIds: Set<string>
): boolean {
  if (property.type === 'flag') {
    const dependencyChain = property.dependency_chain
    if (!Array.isArray(dependencyChain) || dependencyChain.length === 0) {
      return true
    }
    return dependencyChain.some((key) => {
      const dependency = definitions.featureFlagsByKey[key]
      if (dependency === undefined) {
        return !definitions.filteredOutFlagKeys.has(key)
      }
      return !isConfigVersion1(dependency)
    })
  }
  if (property.type !== 'cohort') {
    try {
      assertPropertyFilterTypeSupported(property)
      assertFeatureFlagFilterSupported(property)
      return false
    } catch (e) {
      if (e instanceof InconclusiveMatchError) {
        return true
      }
      throw e
    }
  }
  const cohortId = String(property.value)
  if (!(cohortId in definitions.cohorts)) {
    return true
  }
  if (visitedCohortIds.has(cohortId)) {
    return false
  }
  visitedCohortIds.add(cohortId)
  return isUnsupportedPropertyGroup(definitions.cohorts[cohortId], definitions, visitedCohortIds)
}

function isUnsupportedPropertyGroup(
  group: PropertyGroup | undefined,
  definitions: FlagEvaluationSnapshot,
  visitedCohortIds: Set<string>
): boolean {
  return (group?.values ?? []).some((value: PropertyGroup | FlagProperty) =>
    'values' in value
      ? isUnsupportedPropertyGroup(value, definitions, visitedCohortIds)
      : isUnsupportedProperty(value, definitions, visitedCohortIds)
  )
}

/** A group filter without `group_type_index` in a person condition has no group type to read. */
function isGroupFilterWithoutGroupType(
  property: FlagProperty & { group_type_index?: number | null },
  conditionAggregation: number | null | undefined
): boolean {
  return property.type === 'group' && property.group_type_index == null && conditionAggregation == null
}

type GroupFilterSource = {
  properties: Record<string, any>
  knownAbsentKeys?: ReadonlySet<string>
  /** The properties are complete, so a key missing from them is absent. */
  missingIsAbsent: boolean
}

/**
 * Where a group filter reads its properties when that differs from the condition's properties, as
 * the flags service routes it: a filter of another group type reads that group type, and one
 * without `group_type_index` in a person condition is unsupported. Undefined means the condition's
 * properties apply.
 */
function groupFilterSource(
  property: FlagProperty & { group_type_index?: number | null },
  conditionAggregation: number | null | undefined,
  evaluationContext: FeatureFlagEvaluationContext
): GroupFilterSource | 'no_match' | undefined {
  if (isGroupFilterWithoutGroupType(property, conditionAggregation)) {
    throw new InconclusiveMatchError(
      `Can't evaluate group filter '${property.key}' without a group_type_index in a person condition locally`,
      'unsupported_definition'
    )
  }
  const index = property.group_type_index
  if (index == null || index === conditionAggregation) {
    return undefined
  }
  const { groups, groupProperties, groupPropertyKeysKnownAbsent } = evaluationContext
  const groupName = evaluationContext.definitions!.groupTypeMapping[String(index)]
  if (!groupName) {
    // The flags service can't tell which supplied group has this index, so with any group context
    // the filter doesn't match. Without it, the filter reads no properties.
    return hasGroupContext(groups, groupProperties) ? 'no_match' : { properties: {}, missingIsAbsent: true }
  }
  return {
    properties:
      (Object.prototype.hasOwnProperty.call(groupProperties, groupName) ? groupProperties[groupName] : undefined) ?? {},
    knownAbsentKeys: groupPropertyKeysKnownAbsent?.[groupName],
    // Without a usable key there is no group to load properties for, so the supplied ones are complete.
    missingIsAbsent: usableGroupKey(groups, groupName) === undefined,
  }
}

/** A usable group key, or a group property other than an unusable `$group_key`, as the flags service decides. */
function hasGroupContext(
  groups: Record<string, unknown>,
  groupProperties: Record<string, Record<string, any>>
): boolean {
  return (
    Object.values(groups).some(isUsableGroupKey) ||
    Object.values(groupProperties).some((properties) =>
      Object.entries(properties || {}).some(
        // The /flags request is JSON, which leaves out these values, so they give no context there either.
        ([key, value]) =>
          value !== undefined &&
          typeof value !== 'function' &&
          typeof value !== 'symbol' &&
          (key !== '$group_key' || isUsableGroupKey(groupKeyInRequest(key, value)))
      )
    )
  )
}

/**
 * Person keys apply only to person filters and group keys only to group filters of their own group
 * type. A group filter without `group_type_index` belongs to the condition's group type. Other filter
 * types, such as `person_metadata`, never resolve from a listing.
 */
function knownAbsentKeysForFilter(
  property: FlagProperty & { group_type_index?: number | null },
  knownAbsentKeys: ReadonlySet<string> | undefined,
  knownAbsentKeysGroupTypeIndex: number | null | undefined
): ReadonlySet<string> | undefined {
  if (knownAbsentKeysGroupTypeIndex == null) {
    return property.type === 'person' ? knownAbsentKeys : undefined
  }
  return property.type === 'group' &&
    (property.group_type_index ?? knownAbsentKeysGroupTypeIndex) === knownAbsentKeysGroupTypeIndex
    ? knownAbsentKeys
    : undefined
}

// Filter types matched against the person or group properties the caller passes. Cohort and
// flag filters have their own matching. Any other type, such as `person_metadata` (a value the
// server reads from the persons table, not from person properties), can't be evaluated locally:
// matching it against a caller property of the same key could disagree with /flags. A missing,
// null, or empty type is a person filter.
const PROPERTY_FILTER_TYPES = new Set<string | null | undefined>([undefined, null, '', 'person', 'group'])

function assertPropertyFilterTypeSupported(property: FlagProperty): void {
  if (!PROPERTY_FILTER_TYPES.has(property.type)) {
    throw new InconclusiveMatchError(
      `Can't evaluate a '${property.type}' filter on '${property.key}' locally`,
      'unsupported_definition'
    )
  }
}

// `timeZone` is the project's timezone when the definitions name one this runtime knows.
function matchProperty(
  property: FeatureFlagCondition['properties'][number],
  propertyValues: Record<string, any>,
  warnFunction?: (msg: string) => void,
  propertyMatchingVersion?: number,
  knownAbsentKeys?: ReadonlySet<string>,
  timeZone?: string
): boolean {
  assertPropertyFilterTypeSupported(property)
  // The shared matcher resolves a known-absent key without reading the filter's date.
  if (timeZone !== undefined && !knownAbsentKeys?.has(property.key)) {
    ;[property, propertyValues] = readDatesInTimeZone(property, propertyValues, timeZone)
  }
  return matchFeatureFlagProperty(property, propertyValues, {
    warnFunction,
    propertyMatchingVersion,
    knownAbsentKeys,
  })
}

/**
 * Replaces each date of a date filter that `dateInTimeZone` reads with its `Date`, which the shared
 * matcher compares as given. A date with no instant in the timezone leaves the filter undecided, in
 * the shared matcher's order: a `null` property does not match, as for any filter; a filter value
 * it cannot read outranks an absent property, which is missing context; then the property value.
 */
function readDatesInTimeZone(
  property: FlagProperty,
  propertyValues: Record<string, any>,
  timeZone: string
): [FlagProperty, Record<string, any>] {
  if (property.operator !== 'is_date_after' && property.operator !== 'is_date_before') {
    return [property, propertyValues]
  }
  const present = Object.prototype.hasOwnProperty.call(propertyValues, property.key)
  const value = present ? propertyValues[property.key] : undefined
  const filterDate = typeof property.value === 'string' ? dateInTimeZone(property.value, timeZone, true) : undefined
  // Debug logs print these messages, so they leave out the filter's key and operand and the
  // property's value. `timeZone` is a name `Intl` knows.
  if (filterDate === null && !(present && value === null)) {
    throw undecidedDate(`A filter date can't be read in ${timeZone} locally`, 'unsupported_definition')
  }
  const filter = filterDate ? { ...property, value: filterDate as unknown as FlagPropertyValue } : property
  const subjectDate = typeof value === 'string' ? dateInTimeZone(value, timeZone, false) : undefined
  if (subjectDate === null) {
    assertFeatureFlagFilterSupported(filter)
    throw undecidedDate(`A property date can't be read in ${timeZone} locally`, 'missing_context')
  }
  // The shared matcher reads only the filter's key.
  return [filter, subjectDate ? { [property.key]: subjectDate } : propertyValues]
}

/**
 * A date this evaluator leaves to the flags service. Like a regex outside the portable subset, it
 * carries the mark that stops a later rule from deciding the flag when this rule could give another
 * value: `false` with early exit for a person outside its rollout, or a variant of its own.
 */
function undecidedDate(message: string, reason: UnresolvedFlagReason): InconclusiveMatchError {
  const error = new InconclusiveMatchError(message, reason)
  Object.defineProperty(error, Symbol.for('posthog.requiresServerRegexEvaluation'), { value: true })
  return error
}

function parseSemver(value: string): [number, number, number] {
  return parseFeatureFlagSemver(value, 'strict')
}

function checkCohortExists(cohortId: string, cohortProperties: FeatureFlagsPoller['cohorts']): void {
  if (!(cohortId in cohortProperties)) {
    throw new RequiresServerEvaluation(
      `cohort ${cohortId} not found in local cohorts - likely a static cohort that requires server evaluation`
    )
  }
}

type FlagDependencyEvaluator = (prop: FlagProperty) => Promise<boolean>

/** The person properties and person listing that person filters read in a group condition. */
type PersonFilterScope = {
  properties: Record<string, any>
  knownAbsentKeys?: ReadonlySet<string>
}

async function matchCohort(
  property: FeatureFlagCondition['properties'][number],
  propertyValues: Record<string, any>,
  cohortProperties: FeatureFlagsPoller['cohorts'],
  debugMode: boolean = false,
  flagDependencyEvaluator?: FlagDependencyEvaluator,
  propertyMatchingVersion?: number,
  knownAbsentKeys?: ReadonlySet<string>,
  personFilterScope?: PersonFilterScope,
  timeZone?: string
): Promise<boolean> {
  const cohortId = String(property.value)
  checkCohortExists(cohortId, cohortProperties)

  const propertyGroup = cohortProperties[cohortId]
  const inCohort = await matchPropertyGroup(
    propertyGroup,
    propertyValues,
    cohortProperties,
    debugMode,
    flagDependencyEvaluator,
    propertyMatchingVersion,
    knownAbsentKeys,
    personFilterScope,
    timeZone
  )
  return property.operator === 'not_in' ? !inCohort : inCohort
}

async function matchPropertyGroup(
  propertyGroup: PropertyGroup,
  propertyValues: Record<string, any>,
  cohortProperties: FeatureFlagsPoller['cohorts'],
  debugMode: boolean = false,
  flagDependencyEvaluator?: FlagDependencyEvaluator,
  propertyMatchingVersion?: number,
  knownAbsentKeys?: ReadonlySet<string>,
  personFilterScope?: PersonFilterScope,
  timeZone?: string
): Promise<boolean> {
  // The backend's canonical empty PropertyGroup is {}.
  if (!propertyGroup || Object.keys(propertyGroup).length === 0) {
    return true
  }

  const propertyGroupType = (propertyGroup.type as string) === 'property' ? 'AND' : propertyGroup.type
  if (propertyGroupType !== 'AND' && propertyGroupType !== 'OR') {
    throw new RequiresServerEvaluation(`Unsupported cohort property group type: ${propertyGroup.type}`)
  }
  const properties = propertyGroup.values

  if (!properties || properties.length === 0) {
    return propertyGroupType === 'AND'
  }

  let inconclusiveReason: UnresolvedFlagReason | undefined = undefined
  let regexError: InconclusiveMatchError | undefined

  if ('values' in properties[0]) {
    // a nested property group
    for (const prop of properties as PropertyGroup[]) {
      try {
        const matches = await matchPropertyGroup(
          prop,
          propertyValues,
          cohortProperties,
          debugMode,
          flagDependencyEvaluator,
          propertyMatchingVersion,
          knownAbsentKeys,
          personFilterScope,
          timeZone
        )
        if (propertyGroupType === 'AND') {
          if (!matches) {
            return false
          }
        } else {
          // OR group
          if (matches) {
            return true
          }
        }
      } catch (err) {
        if (err instanceof RequiresServerEvaluation) {
          // Immediately propagate - this condition requires server-side data
          throw err
        } else if (err instanceof InconclusiveMatchError) {
          if (debugMode) {
            console.debug(`Failed to compute property ${prop} locally: ${err}`)
          }
          inconclusiveReason = pickUnresolvedReason(inconclusiveReason, err.reason)
          if (Symbol.for('posthog.requiresServerRegexEvaluation') in err) regexError = err
        } else {
          throw err
        }
      }
    }

    if (inconclusiveReason) {
      throw preserveRegexUncertainty(
        new InconclusiveMatchError("Can't match cohort without a given cohort property value", inconclusiveReason),
        regexError
      )
    }
    // if we get here, all matched in AND case, or none matched in OR case
    return propertyGroupType === 'AND'
  } else {
    for (const prop of properties as FlagProperty[]) {
      try {
        let matches: boolean
        if (prop.type === 'cohort') {
          matches = await matchCohort(
            prop,
            propertyValues,
            cohortProperties,
            debugMode,
            flagDependencyEvaluator,
            propertyMatchingVersion,
            knownAbsentKeys,
            personFilterScope,
            timeZone
          )
        } else if (prop.type === 'flag') {
          if (!flagDependencyEvaluator) {
            throw new InconclusiveMatchError(
              `Flag dependency '${prop.key || 'unknown'}' cannot be evaluated without a flag dependency evaluator`
            )
          }
          matches = await flagDependencyEvaluator(prop)
        } else if (personFilterScope && prop.type === 'person') {
          matches = matchProperty(
            prop,
            personFilterScope.properties,
            undefined,
            propertyMatchingVersion,
            personFilterScope.knownAbsentKeys,
            timeZone
          )
        } else {
          // Cohorts only receive person keys, so they apply only to person leaves.
          matches = matchProperty(
            prop,
            propertyValues,
            undefined,
            propertyMatchingVersion,
            knownAbsentKeysForFilter(prop, knownAbsentKeys, null),
            timeZone
          )
        }

        const negation = prop.negation || false

        if (propertyGroupType === 'AND') {
          // if negated property, do the inverse
          if (!matches && !negation) {
            return false
          }
          if (matches && negation) {
            return false
          }
        } else {
          // OR group
          if (matches && !negation) {
            return true
          }
          if (!matches && negation) {
            return true
          }
        }
      } catch (err) {
        if (err instanceof RequiresServerEvaluation) {
          // Immediately propagate - this condition requires server-side data
          throw err
        } else if (err instanceof InconclusiveMatchError) {
          if (debugMode) {
            console.debug(`Failed to compute property ${prop} locally: ${err}`)
          }
          inconclusiveReason = pickUnresolvedReason(inconclusiveReason, err.reason)
          if (Symbol.for('posthog.requiresServerRegexEvaluation') in err) regexError = err
        } else {
          throw err
        }
      }
    }

    if (inconclusiveReason) {
      throw preserveRegexUncertainty(
        new InconclusiveMatchError("can't match cohort without a given cohort property value", inconclusiveReason),
        regexError
      )
    }

    // if we get here, all matched in AND case, or none matched in OR case
    return propertyGroupType === 'AND'
  }
}

export {
  FeatureFlagsPoller,
  matchProperty,
  relativeDateParseForFeatureFlagMatching,
  parseSemver,
  InconclusiveMatchError,
  RequiresServerEvaluation,
  ClientError,
}
