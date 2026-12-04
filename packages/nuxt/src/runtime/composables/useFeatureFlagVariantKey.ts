import type { Ref } from 'vue'
import { ownValue, useFeatureFlagRef } from '../client/feature-flag-ref'

/**
 * Get the value/variant of a feature flag
 *
 * @remarks
 * This composable initializes with the current feature flag variant key and automatically
 * updates when PostHog feature flags are reloaded.
 *
 * **Server-Side Rendering (SSR) Behavior:**
 * - During SSR, and before a lazily loaded client initializes, the ref holds the value from
 *   `clientConfig.bootstrap`, or `undefined` when the flag is not bootstrapped
 * - The ref updates on the client side once PostHog initializes and processes feature flags
 * - Consider using a fallback value or `v-if` directive when rendering based on this value
 *
 * @example
 * ```ts
 * const variant = useFeatureFlagVariantKey('my-flag')
 * ```
 *
 * @param flag - The feature flag key
 * @returns A reactive ref containing the feature flag value (string | boolean | undefined)
 */
export function useFeatureFlagVariantKey(flag: string): Ref<string | boolean | undefined> {
  return useFeatureFlagRef(
    (posthog) => posthog.getFeatureFlag(flag),
    (bootstrap) => ownValue(bootstrap.featureFlags, flag)
  )
}
