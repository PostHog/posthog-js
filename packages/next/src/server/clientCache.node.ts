import { PostHog } from 'posthog-node'
import type { PostHogOptions } from 'posthog-node'
import { getOrCreatePostHogClient } from './clientCache.js'
import type { ClientCacheOptions } from './clientCache.js'

const NODE_INITIALIZER_HINT =
    'Pass shared posthog-node options to the first initializer (for example, createRegister({ serverOptions }) in instrumentation.ts).'

// With default Next.js bundling, instrumentation and App Router request handlers
// run in separate webpack layers, each loading its own copy of this module. Share
// the cache through globalThis so every layer reuses the same client — otherwise
// the OTel span processor and withPostHogContext can read and write different
// clients' context for the same request.
const CACHE_KEY = Symbol.for('posthog-nextjs.node-client-cache')
const cacheHolder = globalThis as typeof globalThis & { [CACHE_KEY]?: Map<string, Promise<PostHog> | PostHog> }
const cache = (cacheHolder[CACHE_KEY] ??= new Map<string, Promise<PostHog> | PostHog>())

export async function getOrCreateNodeClient(
    projectToken: string,
    options?: Partial<PostHogOptions>,
    cacheOptions?: Pick<ClientCacheOptions, 'ignoredMismatchKeys'>
): Promise<PostHog> {
    return getOrCreatePostHogClient(cache, PostHog, projectToken, options, {
        initializerHint: NODE_INITIALIZER_HINT,
        ignoredMismatchKeys: cacheOptions?.ignoredMismatchKeys,
    })
}
