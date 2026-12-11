import { useNuxtApp } from '#app'
import type { PostHog } from 'posthog-js'
import { noopPostHog, type QueuedPostHog } from '../client/queue'

/**
 * Get a PostHog client for calls whose return value you don't need, such as `capture` and `identify`
 *
 * @remarks
 * With `clientLoading: 'lazy'`, calls made before posthog-js loads are queued and replayed in order
 * once it initializes, so they aren't lost. While it loads, calls beyond the first 100 are dropped,
 * except consent, identity, group, and session recording calls. Once the queue has been replayed, and with
 * the default eager loading, calls go straight to the PostHog client.
 *
 * It is typed to expose only methods that can be queued, typed as returning nothing. Don't rely on their
 * results: with eager loading this is the PostHog client itself. Use `usePostHog()` for everything else.
 * During server-side rendering, calls are ignored. Nuxt plugins that use it must run after the PostHog
 * plugin, so add `dependsOn: ['posthog-client']` to them.
 *
 * @example
 * ```ts
 * const posthog = useQueuedPostHog()
 * posthog.capture('event')
 * ```
 *
 * @returns A PostHog client limited to calls that can be queued
 */
export function useQueuedPostHog(): QueuedPostHog {
  const { $posthog, $posthogQueued, ssrContext } = useNuxtApp()
  const client =
    ($posthogQueued as (() => QueuedPostHog) | undefined)?.() ??
    ($posthog as (() => PostHog | undefined) | undefined)?.()
  if (!client && !ssrContext) {
    console.error(
      "[PostHog] useQueuedPostHog() was called before the PostHog plugin ran, so this call is ignored. In a Nuxt plugin, add dependsOn: ['posthog-client']."
    )
  }
  return client ?? noopPostHog
}
