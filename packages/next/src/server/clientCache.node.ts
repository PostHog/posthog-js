import { PostHog } from 'posthog-node'
import type { PostHogOptions } from 'posthog-node'
import {
    clearCachedPostHogClients,
    getEffectiveCachedClientOptions,
    getOrCreatePostHogClient,
    getRegisteredCachedHost,
    registerPostHogClientOptions,
    reportCachedClientErrorOnce,
    resetCachedPostHogClients,
    resolveCachedProjectToken,
    shutdownCachedPostHogClients,
} from './clientCache.js'
import type { ClientCacheOptions } from './clientCache.js'

const NODE_INITIALIZER_HINT =
    'Configure shared posthog-node options once in registerPostHog({ serverOptions }) and omit them from downstream callers.'

// With default Next.js bundling, instrumentation and App Router request handlers
// run in separate webpack layers, each loading its own copy of this module. Share
// the cache through globalThis so every layer reuses the same client — otherwise
// the OTel span processor and withPostHogContext can read and write different
// clients' context for the same request.
const CACHE_KEY = Symbol.for('posthog-nextjs.node-client-cache')
const cacheHolder = globalThis as typeof globalThis & { [CACHE_KEY]?: Map<string, Promise<PostHog> | PostHog> }
const cache = (cacheHolder[CACHE_KEY] ??= new Map<string, Promise<PostHog> | PostHog>())

export function registerNodeClientOptions(projectToken: string, options?: Partial<PostHogOptions>): boolean {
    return registerPostHogClientOptions(cache, projectToken, options)
}

export function resolveNodeProjectToken(explicitProjectToken?: unknown): string | undefined {
    return resolveCachedProjectToken(cache, explicitProjectToken)
}

export function getEffectiveNodeClientOptions(projectToken: string): Partial<PostHogOptions> | undefined {
    return getEffectiveCachedClientOptions(cache, projectToken) as Partial<PostHogOptions> | undefined
}

export function getRegisteredNodeHost(projectToken: string): string | undefined {
    return getRegisteredCachedHost(cache, projectToken)
}

export function reportNodeCacheErrorOnce(projectToken: string, signature: string, message: string): void {
    reportCachedClientErrorOnce(cache, projectToken, signature, message)
}

export async function getOrCreateNodeClient(
    projectToken: string,
    options?: Partial<PostHogOptions>,
    cacheOptions?: Pick<ClientCacheOptions, 'callerLabel' | 'ignoredMismatchKeys'>
): Promise<PostHog> {
    return getOrCreatePostHogClient(cache, PostHog, projectToken, options, {
        callerLabel: cacheOptions?.callerLabel,
        initializerHint: NODE_INITIALIZER_HINT,
        ignoredMismatchKeys: cacheOptions?.ignoredMismatchKeys,
    })
}

export async function shutdownNodeClients(shutdownTimeoutMs?: number): Promise<void> {
    await shutdownCachedPostHogClients(cache, shutdownTimeoutMs)
}

export async function resetNodeClientCache(shutdownTimeoutMs?: number): Promise<void> {
    await resetCachedPostHogClients(cache, shutdownTimeoutMs)
}

export function clearNodeClientCache(): void {
    clearCachedPostHogClients(cache)
}
