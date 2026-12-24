import { PostHog } from 'posthog-node'
import type { PostHogOptions } from 'posthog-node'
import {
    clearCachedPostHogClients,
    getEffectiveCachedClientOptions,
    getOrCreatePostHogClient,
    registerPostHogClientOptions,
    resetCachedPostHogClients,
    resolveCachedProjectToken,
    shutdownCachedPostHogClients,
} from './clientCache.js'
import type { ClientCacheOptions } from './clientCache.js'

const EDGE_INITIALIZER_HINT =
    'Configure shared posthog-node options once in registerPostHog({ serverOptions }) and omit them from downstream callers.'

// Share the Edge cache through globalThis so instrumentation and Edge handlers
// executing in the same isolate reuse the same client and registered startup options.
const CACHE_KEY = Symbol.for('posthog-nextjs.edge-client-cache')
const cacheHolder = globalThis as typeof globalThis & { [CACHE_KEY]?: Map<string, Promise<PostHog> | PostHog> }
const cache = (cacheHolder[CACHE_KEY] ??= new Map<string, Promise<PostHog> | PostHog>())

export function registerEdgeClientOptions(projectToken: string, options?: Partial<PostHogOptions>): boolean {
    return registerPostHogClientOptions(cache, projectToken, options)
}

export function resolveEdgeProjectToken(explicitProjectToken?: unknown): string | undefined {
    return resolveCachedProjectToken(cache, explicitProjectToken)
}

export function getEffectiveEdgeClientOptions(projectToken: string): Partial<PostHogOptions> | undefined {
    return getEffectiveCachedClientOptions(cache, projectToken) as Partial<PostHogOptions> | undefined
}

export async function getOrCreateEdgeClient(
    projectToken: string,
    options?: Partial<PostHogOptions>,
    cacheOptions?: Pick<ClientCacheOptions, 'callerLabel' | 'ignoredMismatchKeys'>
): Promise<PostHog> {
    return getOrCreatePostHogClient(cache, PostHog, projectToken, options, {
        callerLabel: cacheOptions?.callerLabel,
        initializerHint: EDGE_INITIALIZER_HINT,
        ignoredMismatchKeys: cacheOptions?.ignoredMismatchKeys,
    })
}

export async function shutdownEdgeClients(shutdownTimeoutMs?: number): Promise<void> {
    await shutdownCachedPostHogClients(cache, shutdownTimeoutMs)
}

export async function resetEdgeClientCache(shutdownTimeoutMs?: number): Promise<void> {
    await resetCachedPostHogClients(cache, shutdownTimeoutMs)
}

export function clearEdgeClientCache(): void {
    clearCachedPostHogClients(cache)
}
