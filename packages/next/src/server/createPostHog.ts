import type { PostHogOptions, IPostHog } from 'posthog-node'
import { getRequestScopedPostHog } from './requestScope.js'
import type { PostHogDistinctIdResolver } from '../shared/identity.js'
import { getProjectTokenOption, type ProjectTokenOptions } from '../shared/config.js'
import type { ConsentConfig } from '../shared/cookie.js'

export interface CreatePostHogConfig extends ProjectTokenOptions {
    /**
     * Optional `posthog-node` configuration (e.g., `{ host: '...' }`).
     *
     * @deprecated Configure shared `posthog-node` options once via `registerPostHog({ serverOptions })`
     * in `instrumentation.ts` (supported out of the box in Next.js 15+, and in Next.js 13.2–14 with
     * `experimental: { instrumentationHook: true }`) and omit `options` here.
     */
    options?: Partial<PostHogOptions>
    /**
     * Consent configuration matching your client-side `PostHogProvider` / `postHogMiddleware`
     * settings (`opt_out_capturing_by_default`, `consent_persistence_name`,
     * `opt_out_capturing_cookie_prefix`).
     *
     * Defaults to checking the `__ph_opt_in_out_<token>` cookie and treating users as
     * opted in unless the cookie opts them out. When a request is opted out, `getPostHog()`
     * returns a request-scoped opted-out client that drops captures and telemetry (including
     * `$feature_flag_called` events) while still allowing server-side feature flag evaluation
     * when an explicit `distinctId` is provided.
     *
     * @example
     * ```ts
     * export const { getPostHog } = createPostHog({
     *     consent: { opt_out_capturing_by_default: true },
     * })
     * ```
     */
    consent?: ConsentConfig
    /**
     * Resolves a trusted distinct id for the current request, such as an auth
     * session user id. A non-empty result overrides the client-provided
     * cookie/tracing distinct id for server events and flag evaluations, while
     * session/device/window linkage stays client-provided. Return nullish to
     * fall back to the client identity.
     *
     * Runs in request scope and may call `cookies()`/`headers()` or auth
     * helpers that do. In the App Router it runs at most once per request:
     * repeated `getPostHog()` calls share a single resolution. In the Pages
     * Router (`@posthog/next/pages`) it runs once per `getPostHog(...)` call
     * and receives the `PagesPostHogContext` (`GetServerSidePropsContext` or
     * `{ req, res }` from a Pages Router API route). Skipped for opted-out
     * users. Errors are logged and treated as no identity; Next.js
     * control-flow errors propagate normally.
     */
    getDistinctId?: PostHogDistinctIdResolver
}

export interface CreatePostHogResult {
    /**
     * Returns a PostHog server client scoped to the current request.
     *
     * Call it from server components, route handlers, or server actions — it
     * reads `cookies()` and `headers()` internally, which opts the route into
     * dynamic rendering. In the Pages Router, use `createPostHog` from
     * `@posthog/next/pages` instead.
     */
    getPostHog: () => Promise<IPostHog>
}

/**
 * Creates the server-side PostHog entry points for your App Router app, bound
 * to your configuration — most notably a server-side identity resolver, so
 * events and feature flags are attributed to the authenticated user regardless
 * of the client-provided distinct id, which is spoofable.
 *
 * Define it once in a shared server module and import it everywhere you need
 * server-side PostHog. Mark that module `server-only` so accidental client
 * imports fail at build time.
 *
 * For the Pages Router, import `createPostHog` from `@posthog/next/pages`.
 *
 * @example
 * ```ts
 * // lib/posthog.ts
 * import 'server-only'
 * import { createPostHog } from '@posthog/next'
 * import { auth } from '@/auth'
 *
 * export const { getPostHog } = createPostHog({
 *     getDistinctId: async () => (await auth())?.user?.id,
 * })
 * ```
 *
 * ```ts
 * // app/api/checkout/route.ts
 * import { getPostHog } from '@/lib/posthog'
 *
 * export async function POST() {
 *     const posthog = await getPostHog()
 *     // Attributed to the logged-in user, or the client identity when logged out
 *     posthog.capture({ event: 'checkout_started' })
 * }
 * ```
 */
export function createPostHog(config: CreatePostHogConfig = {}): CreatePostHogResult {
    return {
        getPostHog: () =>
            getRequestScopedPostHog(
                getProjectTokenOption(config),
                config.options,
                config.getDistinctId,
                config.consent
            ),
    }
}
