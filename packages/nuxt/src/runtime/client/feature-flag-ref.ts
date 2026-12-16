import { getCurrentScope, onScopeDispose, ref, watch, type Ref } from 'vue'
import { useNuxtApp } from '#app'
import type { PostHog } from 'posthog-js'

// The lazy client provides the instance through a ref, so this also picks up a client that loads after setup.
export function useFeatureFlagRef<T>(read: (posthog: PostHog) => T): Ref<T | undefined> {
  const nuxtApp = useNuxtApp()
  const getClient = () => (nuxtApp.$posthog as (() => PostHog | undefined) | undefined)?.()
  const value = ref<T>() as Ref<T | undefined>

  // Outside a component or caller-owned scope nothing would unsubscribe, so return the current value only. Route
  // middleware runs in the app-wide scope, which lives until the app is torn down, so it counts as no scope.
  const scope = getCurrentScope()
  if (!scope || scope === nuxtApp._scope) {
    const posthog = getClient()
    value.value = posthog ? read(posthog) : undefined
    return value
  }

  let unsubscribe: (() => void) | undefined
  const stop = watch(
    getClient,
    (posthog) => {
      unsubscribe?.()
      unsubscribe = undefined
      value.value = posthog ? read(posthog) : undefined
      if (posthog) {
        unsubscribe = posthog.onFeatureFlags?.(() => {
          value.value = read(posthog)
        })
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
