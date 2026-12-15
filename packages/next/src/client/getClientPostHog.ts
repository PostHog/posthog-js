import { posthog as posthogJs } from 'posthog-js'
import type { PostHog } from 'posthog-js'

/**
 * The browser `posthog-js` client instance type.
 *
 * Re-exported under a client-specific name so consumers can type browser
 * helpers without installing `posthog-js` directly or colliding with the
 * server-side `posthog-node` `PostHog` type.
 */
export type ClientPostHog = PostHog

/**
 * Returns the initialized browser `posthog-js` client instance, or `undefined`
 * during SSR or before `<PostHogProvider>` has initialized PostHog.
 *
 * Use this in plain `.ts` modules outside React components—such as Zustand or
 * Redux stores, `fetch`/Axios interceptors, auth listeners, and non-React
 * event handlers—without installing `posthog-js` directly.
 *
 * Inside React components, prefer `usePostHog()` and `useFeatureFlag()` so
 * SSR-bootstrapped feature flags are available via React context during
 * server rendering. In Server Components, Route Handlers, and Server Actions,
 * use `getPostHog()` from `createPostHog()` instead.
 *
 * @example
 * ```ts
 * // lib/analytics.ts
 * import { getClientPostHog } from '@posthog/next'
 *
 * export function trackCheckout(total: number) {
 *     getClientPostHog()?.capture('checkout_completed', { total })
 * }
 * ```
 */
export function getClientPostHog(): ClientPostHog | undefined {
    if (typeof window === 'undefined' || !posthogJs?.__loaded) {
        return undefined
    }
    return posthogJs
}
