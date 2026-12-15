import type { PostHog, PostHogOptions } from 'posthog-node'
import { getProjectTokenOption, type ProjectTokenOptions } from '../shared/config.js'
import type { ClientCacheOptions } from './clientCache.js'
import { guardSingletonMutators, type SingletonMutatorGuardOptions } from './guardSingletonMutators.js'

/**
 * The server-side `posthog-node` client instance type.
 *
 * Re-exported under a server-specific name so consumers can type server
 * helpers without installing `posthog-node` directly or colliding with the
 * browser `PostHog` type from `posthog-js`.
 */
export type ServerPostHog = PostHog

/**
 * Project selector options for {@link getServerPostHog}.
 *
 * Configure shared `posthog-node` options (`secretKey`, `beforeSend`, `host`,
 * `privacyMode`, `flushAt`, etc.) once via `registerPostHog({ serverOptions })`
 * rather than passing them to `getServerPostHog()`.
 */
export type ServerPostHogOptions = ProjectTokenOptions

type GetOrCreateServerClient = (
    projectToken: string,
    options?: Partial<PostHogOptions>,
    cacheOptions?: Pick<ClientCacheOptions, 'callerLabel' | 'ignoredMismatchKeys'>
) => Promise<PostHog>

type ResolveServerProjectToken = (explicitProjectToken?: unknown) => string | undefined

const SHARED_SERVER_CLIENT_GUARD_OPTIONS: SingletonMutatorGuardOptions = {
    clientLabel: 'the shared server client',
    reason: 'because it would mutate the shared PostHog singleton.',
    shutdownHint:
        ' Use "flush()" to drain queued events, or call "shutdownPostHog()" from "@posthog/next/server" on process exit.',
}

export async function getSharedServerPostHog(
    options: ServerPostHogOptions | undefined,
    getOrCreateClient: GetOrCreateServerClient,
    resolveToken: ResolveServerProjectToken
): Promise<ServerPostHog> {
    const resolvedProjectToken = resolveToken(getProjectTokenOption(options ?? {}))
    const client = await getOrCreateClient(resolvedProjectToken ?? '', undefined, {
        callerLabel: 'getServerPostHog',
    })
    return guardSingletonMutators(client, SHARED_SERVER_CLIENT_GUARD_OPTIONS)
}
