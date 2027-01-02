import type { PostHogFeatureFlag, PropertyGroup } from '../../types'

/**
 * Represents the complete set of feature flag data needed for local evaluation.
 *
 * This includes flag definitions, group type mappings, and cohort property groups.
 * Newly published data includes snake_case keys and camelCase aliases so existing
 * providers and older Node SDKs can continue to read the same cache.
 */
export interface FlagDefinitionCacheData {
  /** Array of feature flag definitions */
  flags: PostHogFeatureFlag[]
  /** Mapping of group type index to group name, using the flag-definitions endpoint's field name. */
  group_type_mapping?: Record<string, string>
  /** Legacy alias for group_type_mapping, retained for existing providers and cache readers. */
  groupTypeMapping: Record<string, string>
  /** Cohort property groups for local evaluation */
  cohorts: Record<string, PropertyGroup>
  /**
   * Server-controlled gate for minimal `$feature_flag_called` events, from the top-level
   * `minimal_flag_called_events` field of the flag-definitions payload. If this field,
   * its legacy alias and `minimal_flag_called_events_keep` are all absent, full events are sent.
   */
  minimal_flag_called_events?: boolean
  /** Legacy alias for minimal_flag_called_events. */
  minimalFlagCalledEvents?: boolean
  /**
   * Event property keys that minimal `$feature_flag_called` events keep when the event has them,
   * from the top-level `minimal_flag_called_events_keep` field of the flag-definitions payload.
   * A non-empty list also turns minimal events on. Absent when the payload had no list.
   */
  minimal_flag_called_events_keep?: string[]
  /** Top-level definitions matching version; absent in older caches means legacy matching. */
  property_matching_version?: number
  /** Legacy alias for property_matching_version. */
  propertyMatchingVersion?: number
  /**
   * The project's timezone, an IANA name such as `Europe/Oslo`, from the top-level `timezone` field
   * of the flag-definitions payload. Absent when the payload had none, as from older servers;
   * local evaluation then does not know the project's timezone.
   */
  timezone?: string
}

/**
 * Cache reads accept endpoint-shaped snake_case data or older camelCase data.
 * When both forms are present, snake_case takes precedence.
 */
export type FlagDefinitionCacheInput =
  | FlagDefinitionCacheData
  | (Omit<FlagDefinitionCacheData, 'groupTypeMapping'> & {
      group_type_mapping: Record<string, string>
      groupTypeMapping?: Record<string, string>
    })

/**
 * Provider interface for caching feature flag definitions.
 *
 * Implementations can use this to control when flag definitions are fetched
 * and how they're cached (Redis, database, filesystem, etc.).
 *
 * This interface is designed for server-side environments where multiple workers
 * need to share flag definitions and coordinate fetching to reduce API calls.
 * Without a secretKey, personalApiKey or workloadIdentity, instances are cache-only readers: each refresh
 * reads cached definitions without calling shouldFetchFlagDefinitions or publishing data.
 * Instances with a credential coordinate fetching and publish fresh definitions.
 *
 * All methods may throw errors - the poller will catch them, log them with `console.warn` and
 * emit them as `'error'` events, ensuring cache provider errors never break flag evaluation.
 * Async results of getFlagDefinitions, shouldFetchFlagDefinitions and onFlagDefinitionsReceived
 * must settle within 10 seconds. The poller treats a later result as a thrown error and does not
 * cancel the call.
 *
 * The provider is called one call at a time. Until a call settles, including one the poller
 * stopped waiting for, later calls are not made and count as failed calls.
 *
 * @typeParam CacheData - The shape returned by cache reads. Use FlagDefinitionCacheInput
 * to accept snake_case entries as well as legacy camelCase entries.
 *
 * @example
 * ```typescript
 * import type { FlagDefinitionCacheData, FlagDefinitionCacheInput, FlagDefinitionCacheProvider } from 'posthog-node'
 *
 * class RedisFlagCache implements FlagDefinitionCacheProvider<FlagDefinitionCacheInput> {
 *   constructor(private redis: Redis, private teamKey: string) { }
 *
 *   async getFlagDefinitions(): Promise<FlagDefinitionCacheInput | undefined> {
 *     const cached = await this.redis.get(`posthog:flags:${this.teamKey}`)
 *     return cached ? JSON.parse(cached) : undefined
 *   }
 *
 *   async shouldFetchFlagDefinitions(): Promise<boolean> {
 *     // Acquire distributed lock - only one worker fetches
 *     const acquired = await this.redis.set(`posthog:flags:${this.teamKey}:lock`, '1', 'EX', 60, 'NX')
 *     return acquired === 'OK'
 *   }
 *
 *   async onFlagDefinitionsReceived(data: FlagDefinitionCacheData): Promise<void> {
 *     await this.redis.set(`posthog:flags:${this.teamKey}`, JSON.stringify(data), 'EX', 300)
 *     await this.redis.del(`posthog:flags:${this.teamKey}:lock`)
 *   }
 *
 *   async shutdown(): Promise<void> {
 *     await this.redis.del(`posthog:flags:${this.teamKey}:lock`)
 *   }
 * }
 * ```
 */
export interface FlagDefinitionCacheProvider<CacheData extends FlagDefinitionCacheInput = FlagDefinitionCacheData> {
  /**
   * Retrieve cached flag definitions.
   *
   * Called when the poller is refreshing in-memory flag definitions. If this returns undefined, null or
   * malformed data, throws an error, or returns an async result that does not settle within 10 seconds, the
   * poller will fetch fresh data from the PostHog API if no flag definitions are in memory and a
   * secretKey, personalApiKey or workloadIdentity is configured. Otherwise, existing in-memory definitions are
   * retained until the next refresh.
   *
   * @returns cached definitions if available, undefined (or null) if cache is empty
   * @throws if an error occurs while accessing the cache (error will be logged)
   */
  getFlagDefinitions(): Promise<CacheData | undefined> | CacheData | undefined

  /**
   * Determines whether this instance should fetch new flag definitions.
   *
   * Called only when a secretKey, personalApiKey or workloadIdentity is configured. Cache-only readers
   * skip this method and read cached definitions directly on each refresh.
   * Use this to implement distributed coordination (e.g., via distributed locks)
   * to ensure only one credentialed instance fetches at a time in a multi-worker setup.
   *
   * When multiple workers share a cache, typically only one should fetch while
   * others use cached data. Implementations can use Redis locks, database locks,
   * or other coordination mechanisms.
   *
   * If this throws, or an async result does not settle within 10 seconds, the error is logged
   * and this instance fetches from PostHog.
   *
   * @returns true if this instance should fetch, false to skip and read cache
   * @throws if coordination backend is unavailable (error will be logged, fetch continues)
   */
  shouldFetchFlagDefinitions(): Promise<boolean> | boolean

  /**
   * Called after successfully receiving new flag definitions from PostHog.
   *
   * Store the definitions in your cache backend here. This is called only
   * after a successful API response with valid flag data.
   *
   * If this method throws, or an async result does not settle within 10 seconds, the error is
   * logged but flag definitions are still stored in memory, ensuring local evaluation can still
   * be performed.
   *
   * @param data - The complete flag definition data from PostHog
   * @throws if storage backend is unavailable (error will be logged)
   */
  onFlagDefinitionsReceived(data: FlagDefinitionCacheData): Promise<void> | void

  /**
   * Called when the PostHog client shuts down.
   *
   * Release any held locks, close connections, or clean up resources here.
   *
   * Both sync and async cleanup are supported. Shutdown stops a flag definitions request in flight,
   * waits for the rest of a flag definition load in progress, then calls this; both share the
   * client shutdown timeout (default 30s), to prevent the process shutdown from hanging indefinitely. If a provider call
   * has still not settled by then, client shutdown doesn't wait for it: this is called once that
   * call settles, so it never overlaps another call, and gets 10 seconds. If that call never
   * settles, this is never called. It is called at most once, and no other method is called
   * after it.
   *
   * @returns Promise that resolves when cleanup is complete, or void for sync cleanup
   */
  shutdown(): Promise<void> | void
}
