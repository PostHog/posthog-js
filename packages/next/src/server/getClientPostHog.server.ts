import type { ClientPostHog } from '../client/getClientPostHog.js'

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
    return undefined
}
