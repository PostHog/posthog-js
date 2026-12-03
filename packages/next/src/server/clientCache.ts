import { isArray, isNull, isObject, isUndefined } from '@posthog/core'

type WaitUntil = (promise: Promise<unknown>) => void

type CacheablePostHogOptions = {
    host?: string
    waitUntil?: WaitUntil
}

type PostHogConstructor<TClient, TOptions extends CacheablePostHogOptions> = new (
    projectToken: string,
    options?: Partial<TOptions>
) => TClient

type CacheMeta = {
    initialOptions: Map<string, Record<string, unknown>>
    warnedSignatures: Set<string>
}

export type ClientCacheOptions = {
    initializerHint?: string
    ignoredMismatchKeys?: readonly string[]
}

// Share per-cache metadata through globalThis so separate Next.js webpack layers
// (e.g. instrumentation vs App Router) inspect the same initial options and
// deduplicate warnings while remaining isolated per cache Map instance.
const CACHE_META_KEY = Symbol.for('posthog-nextjs.client-cache-meta')
const metaHolder = globalThis as typeof globalThis & {
    [CACHE_META_KEY]?: WeakMap<object, CacheMeta>
}
const cacheMetaMap = (metaHolder[CACHE_META_KEY] ??= new WeakMap<object, CacheMeta>())

// `host` is part of the cache key.
const IGNORED_OPTION_MISMATCH_KEYS = new Set(['host'])

const DEFAULT_INITIALIZER_HINT = 'Pass matching posthog-node options to each initializer.'

function getCacheMeta(cache: object): CacheMeta {
    let meta = cacheMetaMap.get(cache)
    if (!meta) {
        meta = {
            initialOptions: new Map<string, Record<string, unknown>>(),
            warnedSignatures: new Set<string>(),
        }
        cacheMetaMap.set(cache, meta)
    }
    return meta
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    if (!isObject(value)) {
        return false
    }
    const proto = Object.getPrototypeOf(value)
    return isNull(proto) || proto === Object.prototype
}

function areOptionValuesEqual(a: unknown, b: unknown, depth = 0): boolean {
    if (Object.is(a, b)) {
        return true
    }
    if (depth >= 8) {
        return false
    }
    if (isArray(a) && isArray(b)) {
        if (a.length !== b.length) {
            return false
        }
        return a.every((item, index) => areOptionValuesEqual(item, b[index], depth + 1))
    }
    if (isPlainObject(a) && isPlainObject(b)) {
        const aEntries = Object.entries(a).filter(([, value]) => !isUndefined(value))
        const bEntries = Object.entries(b).filter(([, value]) => !isUndefined(value))
        if (aEntries.length !== bEntries.length) {
            return false
        }
        return aEntries.every(
            ([key, value]) =>
                Object.prototype.hasOwnProperty.call(b, key) && areOptionValuesEqual(value, b[key], depth + 1)
        )
    }
    return false
}

function snapshotDefinedOptions(options?: object): Record<string, unknown> {
    const snapshot: Record<string, unknown> = {}
    if (!options) {
        return snapshot
    }
    for (const [key, value] of Object.entries(options)) {
        if (!isUndefined(value)) {
            snapshot[key] = value
        }
    }
    return snapshot
}

function clearWarnedSignaturesForKey(warnedSignatures: Set<string>, key: string): void {
    const prefix = `${key}\0`
    for (const signature of warnedSignatures) {
        if (signature.startsWith(prefix)) {
            warnedSignatures.delete(signature)
        }
    }
}

function warnOnIgnoredOptions(meta: CacheMeta, key: string, options?: object, cacheOptions?: ClientCacheOptions): void {
    if (!options) {
        return
    }
    const initial = meta.initialOptions.get(key)
    if (!initial) {
        return
    }
    const extraIgnoredKeys = cacheOptions?.ignoredMismatchKeys?.length
        ? new Set(cacheOptions.ignoredMismatchKeys)
        : undefined
    const ignoredKeys: string[] = []
    for (const [optionKey, optionValue] of Object.entries(options)) {
        if (
            isUndefined(optionValue) ||
            IGNORED_OPTION_MISMATCH_KEYS.has(optionKey) ||
            extraIgnoredKeys?.has(optionKey)
        ) {
            continue
        }
        if (!areOptionValuesEqual(optionValue, initial[optionKey])) {
            ignoredKeys.push(optionKey)
        }
    }
    if (ignoredKeys.length === 0) {
        return
    }
    ignoredKeys.sort()
    const signature = `${key}\0${ignoredKeys.join(',')}`
    if (meta.warnedSignatures.has(signature)) {
        return
    }
    meta.warnedSignatures.add(signature)
    const hint = cacheOptions?.initializerHint ?? DEFAULT_INITIALIZER_HINT
    // oxlint-disable-next-line no-console
    console.warn(
        `[PostHog Next.js] PostHog client was already initialized for this project token and host; ignoring option(s): ${ignoredKeys.join(', ')}. ${hint}`
    )
}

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
 * options (e.g. flushAt, flushInterval) return the existing client and warn
 * once per ignored option set.
 *
 * On first call, awaits auto-detection of @vercel/functions waitUntil
 * and merges it into options. Explicit options.waitUntil takes priority.
 */
export async function getOrCreatePostHogClient<TClient, TOptions extends CacheablePostHogOptions>(
    cache: Map<string, Promise<TClient> | TClient>,
    PostHogClient: PostHogConstructor<TClient, TOptions>,
    projectToken: string,
    options?: Partial<TOptions>,
    cacheOptions?: ClientCacheOptions
): Promise<TClient> {
    const key = `${projectToken}:${options?.host ?? ''}`
    const meta = getCacheMeta(cache)
    const cached = cache.get(key)
    if (cached) {
        const client = await cached
        if (cache.get(key) === cached) {
            warnOnIgnoredOptions(meta, key, options, cacheOptions)
        }
        return client
    }

    let initialSnapshot: Record<string, unknown> | undefined
    const pending = (async () => {
        const waitUntil = options?.waitUntil ?? (await autoDetectedWaitUntil)
        // TOptions may declare `waitUntil` narrower than the cacheable base type, so the
        // compiler cannot prove the injected base-typed waitUntil assignable to Partial<TOptions>
        // oxlint-disable-next-line typescript/consistent-type-assertions
        const mergedOptions = {
            ...(waitUntil ? { waitUntil } : {}),
            ...options,
        } as Partial<TOptions>
        const client = new PostHogClient(projectToken, mergedOptions)
        initialSnapshot = snapshotDefinedOptions(mergedOptions)
        return client
    })()

    cache.set(key, pending)

    try {
        const client = await pending
        if (cache.get(key) === pending && initialSnapshot) {
            meta.initialOptions.set(key, initialSnapshot)
            clearWarnedSignaturesForKey(meta.warnedSignatures, key)
        }
        return client
    } catch (error) {
        if (cache.get(key) === pending) {
            cache.delete(key)
            meta.initialOptions.delete(key)
        }
        throw error
    }
}
