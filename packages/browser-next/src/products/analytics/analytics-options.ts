export type PersonProfileMode = 'always' | 'never' | 'identified_only'

/** Options owned by the analytics product, whether loaded automatically or explicitly composed. */
export interface AnalyticsOptions {
    /**
     * Controls person processing. Defaults to `identified_only`.
     *
     * With `identified_only`, `setPersonProperties`, `unsetPersonProperties`, `createPersonProfile`,
     * `setInternalOrTestUser`, `alias`, `groupIdentify` and group registration enable person processing for an anonymous user until `reset()`, so their later events are
     * billed as identified events even if they never sign in. This is intentional, so person properties are never
     * lost. Pass properties to `identify` instead to keep anonymous users personless.
     */
    personProfiles?: PersonProfileMode
    /** Number of queued events that triggers delivery. Defaults to 20; clamped to the V1 limit of 100. */
    flushAt?: number
    /** Maximum delay in milliseconds before queued events are delivered. Defaults to 3000; 0 disables it. */
    flushInterval?: number
}
