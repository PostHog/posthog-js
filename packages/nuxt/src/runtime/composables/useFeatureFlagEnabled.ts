import type { Ref } from 'vue'
import { ownValue, useFeatureFlagRef } from '../client/feature-flag-ref'

/**
 * Check if a feature flag is enabled
 *
 * @remarks
 * This composable initializes with the current feature flag value and automatically
 * updates when PostHog feature flags are reloaded. The ref contains `false` for a conclusive off
 * evaluation and `undefined` when no evaluation is available. Globally inactive flags are omitted
 * from remote responses and are therefore unavailable after the latest response loads.
 *
 * **Server-Side Rendering (SSR) Behavior:**
 * - During SSR, and before a lazily loaded client initializes, the ref holds the value from
 *   `clientConfig.bootstrap`, or `undefined` when the flag is not bootstrapped
 * - The ref updates on the client side once PostHog initializes and processes feature flags
 * - Consider using a fallback value or `v-if` directive when rendering based on this value
 *
 * @example
 * ```ts
 * const isEnabled = useFeatureFlagEnabled('my-flag')
 * ```
 *
 * @param flag - The feature flag key
 * @returns A reactive ref containing the feature flag enabled state (boolean | undefined)
 */
export function useFeatureFlagEnabled(flag: string): Ref<boolean | undefined> {
  return useFeatureFlagRef(
    (posthog) => posthog.isFeatureEnabled(flag),
    (bootstrap) => {
      const bootstrapped = ownValue(bootstrap.featureFlags, flag)
      return bootstrapped === undefined ? undefined : !!bootstrapped
    }
  )
}
