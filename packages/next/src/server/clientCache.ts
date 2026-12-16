type WaitUntil = (promise: Promise<unknown>) => void

type CacheablePostHogOptions = {
    host?: string
    waitUntil?: WaitUntil
}

type PostHogConstructor<TClient, TOptions extends CacheablePostHogOptions> = new (
    projectToken: string,
    options?: Partial<TOptions>
) => TClient

// Auto-detect waitUntil from @vercel/functions at module load.
// Fails gracefully in environments where it's not available.
const autoDetectedWaitUntil: Promise<WaitUntil | undefined> = import(/* webpackIgnore: true */ '@vercel/functions')
    .then((mod) => mod.waitUntil)
    .catch(() => undefined)

/**
 * Returns a cached PostHog client, creating one if needed.
 *
 * Clients are cached by project key + host. Only the options from the first
 * call for a given key+host pair take effect; subsequent calls with different
 * options (e.g. flushAt, flushInterval) will return the existing client.
 *
 * On first call, awaits auto-detection of @vercel/functions waitUntil
 * and merges it into options. Explicit options.waitUntil takes priority.
 */
export async function getOrCreatePostHogClient<TClient, TOptions extends CacheablePostHogOptions>(
    cache: Map<string, Promise<TClient> | TClient>,
    PostHogClient: PostHogConstructor<TClient, TOptions>,
    projectToken: string,
    options?: Partial<TOptions>
): Promise<TClient> {
    const key = `${projectToken}:${options?.host ?? ''}`
    const cached = cache.get(key)
    if (cached) {
        return await cached
    }

    const pending = (async () => {
        const waitUntil = options?.waitUntil ?? (await autoDetectedWaitUntil)
        // TOptions may declare `waitUntil` narrower than the cacheable base type, so the
        // compiler cannot prove the injected base-typed waitUntil assignable to Partial<TOptions>
        // oxlint-disable-next-line typescript/consistent-type-assertions
        const mergedOptions = {
            ...(waitUntil ? { waitUntil } : {}),
            ...options,
        } as Partial<TOptions>
        return new PostHogClient(projectToken, mergedOptions)
    })()

    cache.set(key, pending)

    try {
        return await pending
    } catch (error) {
        if (cache.get(key) === pending) {
            cache.delete(key)
        }
        throw error
    }
}
