import { getCurrentScope, onScopeDispose, ref, watch, type Ref } from 'vue'
import { useNuxtApp, useRuntimeConfig } from '#app'
import type { BootstrapConfig, PostHog } from 'posthog-js'
import type { PostHogClientConfig } from '../../module'

// The lazy client provides the instance through a ref, so this also picks up a client that loads after setup.
// Until the client has processed flags, bootstrapped values fill in values it doesn't have yet.
export function useFeatureFlagRef<T>(
  read: (posthog: PostHog) => T,
  readBootstrap: (bootstrap: BootstrapConfig) => T | undefined
): Ref<T | undefined> {
  const { $posthog } = useNuxtApp()
  const bootstrap = (useRuntimeConfig().public.posthogClientConfig as PostHogClientConfig | undefined)?.bootstrap
  const value = ref<T>() as Ref<T | undefined>
  let unsubscribe: (() => void) | undefined

  const update = (posthog: PostHog | undefined) => {
    const current = posthog ? read(posthog) : undefined
    value.value =
      current === undefined && bootstrap && !posthog?.flagsEndpointWasHit ? readBootstrap(bootstrap) : current
  }

  // Without a scope (for example in route middleware) nothing could unsubscribe, so return the current value only.
  if (!getCurrentScope()) {
    update(($posthog as (() => PostHog | undefined) | undefined)?.())
    return value
  }

  const stop = watch(
    () => ($posthog as (() => PostHog | undefined) | undefined)?.(),
    (posthog) => {
      unsubscribe?.()
      unsubscribe = undefined
      update(posthog)
      if (posthog) {
        unsubscribe = posthog.onFeatureFlags?.(() => update(posthog))
      }
    },
    { immediate: true }
  )

  onScopeDispose(() => {
    stop()
    unsubscribe?.()
  })

  return value
}

export function ownValue<T>(record: Record<string, T> | null | undefined, key: string): T | undefined {
  return record && Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined
}
