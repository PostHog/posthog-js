import { getCurrentScope, onScopeDispose, ref, watch, type Ref } from 'vue'
import { useNuxtApp, useRuntimeConfig } from '#app'
import type { BootstrapConfig, PostHog } from 'posthog-js'
import type { PostHogClientConfig } from '../../module'

// The lazy client provides the instance through a ref, so this also picks up a client that loads after setup.
// Until the client has processed flags, bootstrapped values fill in values it doesn't have yet.
// `hasClientValue` decides whether the client's answer is used instead of bootstrap. It defaults to "the value is
// defined"; the payload composable passes "the client has a result for the flag", so a variant without a payload is
// never paired with another variant's bootstrapped payload.
export function useFeatureFlagRef<T>(
  read: (posthog: PostHog) => T,
  readBootstrap: (bootstrap: BootstrapConfig) => T | undefined,
  hasClientValue: (posthog: PostHog, value: T) => boolean = (_posthog, value) => value !== undefined
): Ref<T | undefined> {
  const nuxtApp = useNuxtApp()
  const { $posthog } = nuxtApp
  const bootstrap = (useRuntimeConfig().public.posthogClientConfig as PostHogClientConfig | undefined)?.bootstrap
  const value = ref<T>() as Ref<T | undefined>
  let unsubscribe: (() => void) | undefined

  const update = (posthog: PostHog | undefined) => {
    const current = posthog ? read(posthog) : undefined
    const useBootstrap =
      bootstrap && !posthog?.flagsEndpointWasHit && !(posthog && hasClientValue(posthog, current as T))
    value.value = useBootstrap ? readBootstrap(bootstrap) : current
  }

  // Outside a component or caller-owned scope nothing would unsubscribe, so return the current value only. Route
  // middleware runs in the app-wide scope, which lives until the app is torn down, so it counts as no scope.
  const scope = getCurrentScope()
  if (!scope || scope === nuxtApp._scope) {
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
