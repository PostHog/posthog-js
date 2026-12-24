import { getOrCreateEdgeClient, resolveEdgeProjectToken, shutdownEdgeClients } from './server/clientCache.edge.js'
import { getSharedServerPostHog, type ServerPostHog, type ServerPostHogOptions } from './server/getServerPostHog.js'

export { registerPostHog, type RegisterOptions } from './server.edge.js'
export type { ServerPostHog, ServerPostHogOptions } from './server/getServerPostHog.js'
export type { PostHogServerConfig } from './shared/config.js'

/**
 * Returns the shared Edge-runtime `posthog-node` client without reading Next.js
 * request APIs (`cookies()`, `headers()`, or `{ req, res }`).
 *
 * Configure shared `posthog-node` options (`beforeSend`, `host`, `privacyMode`,
 * etc.) via `registerPostHog({ serverOptions })`. `withContext()` is a
 * pass-through in Edge, so pass `distinctId` explicitly on calls.
 *
 * Inside Edge route handlers and middleware, prefer `await posthog.captureImmediate(...)`
 * or `await posthog.flush()` rather than {@link shutdownPostHog}.
 */
export async function getServerPostHog(options?: ServerPostHogOptions): Promise<ServerPostHog> {
    return getSharedServerPostHog(options, getOrCreateEdgeClient, resolveEdgeProjectToken)
}

/**
 * Flushes, shuts down, and evicts all cached Edge-runtime PostHog clients in
 * the current isolate while retaining any configuration recorded via
 * `registerPostHog()`.
 *
 * Prefer `await posthog.flush()` or `await posthog.captureImmediate(...)` inside
 * Edge route handlers and middleware so warm isolates keep reusing their cached
 * client. Safe to call repeatedly or concurrently; teardown errors are logged
 * rather than thrown.
 */
export async function shutdownPostHog(shutdownTimeoutMs?: number): Promise<void> {
    await shutdownEdgeClients(shutdownTimeoutMs)
}
