import { getOrCreateNodeClient, resolveNodeProjectToken, shutdownNodeClients } from './server/clientCache.node.js'
import { getSharedServerPostHog, type ServerPostHog, type ServerPostHogOptions } from './server/getServerPostHog.js'

export { registerPostHog, type RegisterOptions } from './server/register.js'
export type { ServerPostHog, ServerPostHogOptions } from './server/getServerPostHog.js'
export type { PostHogServerConfig } from './shared/config.js'

/**
 * Returns the shared server-side `posthog-node` client without reading Next.js
 * request APIs (`cookies()`, `headers()`, or `{ req, res }`).
 *
 * Use this for server code outside an HTTP request—such as `generateStaticParams`,
 * `getStaticProps`, `getStaticPaths`, `after()`, cron jobs, `instrumentation.ts`,
 * Edge route handlers, queue workers, and standalone CLI scripts—without installing
 * `posthog-node` directly.
 *
 * For request-scoped App Router or Pages Router handlers where user cookies,
 * consent, tracing headers, or `getDistinctId` should be applied automatically,
 * use `getPostHog()` from `createPostHog()` instead.
 *
 * **Configuration:** Configure shared `posthog-node` options (`secretKey`,
 * `beforeSend`, `host`, `privacyMode`, etc.) once via `registerPostHog({ serverOptions })`
 * (in `instrumentation.ts` or at startup in standalone scripts). If `registerPostHog`
 * was not called, `getServerPostHog()` lazily creates a default client. When no
 * `projectToken` or environment variable is set, `getServerPostHog()` reuses the
 * sole registered project; when multiple projects are registered, pass `projectToken`
 * to select one.
 *
 * **Identity & consent:** Because this helper runs outside request scope,
 * per-request cookies, consent checks, and `getDistinctId` do not apply. Pass
 * `distinctId` explicitly (or omit it for personless events).
 *
 * **Flushing vs. shutdown:** The returned client blocks singleton-mutating methods
 * (including `client.shutdown()`) so one caller cannot break a running server.
 * Inside Next.js routes, build steps, or background callbacks, call
 * `await posthog.flush()` or `await posthog.captureImmediate(...)`. Call
 * {@link shutdownPostHog} only when the process itself is exiting. For
 * OpenTelemetry span enrichment in Next.js, use `createPostHogSpanContext()`
 * from `@posthog/next/otel` rather than passing this guarded client proxy
 * directly to `posthog-node/otel`.
 *
 * @example
 * ```ts
 * // scripts/backfill.ts
 * import { getServerPostHog, registerPostHog, shutdownPostHog } from '@posthog/next/server'
 *
 * await registerPostHog({
 *     serverOptions: { flushAt: 1, enableExceptionAutocapture: false },
 * })
 * const posthog = await getServerPostHog()
 * posthog.capture({ distinctId: 'user_123', event: 'account_migrated' })
 * await shutdownPostHog()
 * ```
 */
export async function getServerPostHog(options?: ServerPostHogOptions): Promise<ServerPostHog> {
    return getSharedServerPostHog(options, getOrCreateNodeClient, resolveNodeProjectToken)
}

/**
 * Flushes, shuts down, and evicts all cached server-side PostHog clients for
 * this process while retaining any startup configuration recorded via
 * `registerPostHog()`.
 *
 * Call this **only** on process exit—such as at the end of a CLI script or inside
 * a `SIGTERM` handler—to drain queued telemetry and stop background timers (like
 * local feature-flag polling when `secretKey` is configured) so Node.js can exit
 * cleanly.
 *
 * Do **not** call `shutdownPostHog()` inside a Next.js route handler, Server
 * Component, `getStaticProps`, or `generateStaticParams`: it tears down the
 * shared process client, including any process-level exception autocapture
 * listeners installed by `registerPostHog()`. Use `await posthog.flush()` or
 * `await posthog.captureImmediate(...)` there instead.
 *
 * Safe to call repeatedly or concurrently; teardown errors are logged rather
 * than thrown.
 */
export async function shutdownPostHog(shutdownTimeoutMs?: number): Promise<void> {
    await shutdownNodeClients(shutdownTimeoutMs)
}
