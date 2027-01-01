import { isArray, isFunction, isNull, isObject, isString, isUndefined } from '@posthog/core'
import { normalizeConfigValue, resolveHostOrDefault, resolveProjectToken } from '../shared/config.js'

type WaitUntil = (promise: Promise<unknown>) => void

type CacheablePostHogOptions = {
    host?: string
    waitUntil?: WaitUntil
    beforeSend?: unknown
    before_send?: unknown
    secretKey?: string
    personalApiKey?: string
    disableCaptureUrlHashes?: boolean
    disable_capture_url_hashes?: boolean
    enableExceptionAutocapture?: boolean
}

type PostHogConstructor<TClient, TOptions extends CacheablePostHogOptions> = new (
    projectToken: string,
    options?: Partial<TOptions>
) => TClient

type CacheMeta = {
    initialOptions: Map<string, Record<string, unknown>>
    initializerNames: Map<string, string>
    warnedSignatures: Map<string, Set<string>>
    registeredOptions: Map<string, Record<string, unknown>>
    inFlightShutdowns?: Set<Promise<void>>
}

export type ClientCacheOptions = {
    callerLabel?: string
    initializerHint?: string
    ignoredMismatchKeys?: readonly string[]
}

// Share per-cache metadata through globalThis so separate Next.js webpack layers
// (e.g. instrumentation vs App Router) inspect the same initial options,
// registered startup options, and deduplicate diagnostics while remaining
// isolated per cache Map instance.
const CACHE_META_KEY = Symbol.for('posthog-nextjs.client-cache-meta')
const metaHolder = globalThis as typeof globalThis & {
    [CACHE_META_KEY]?: WeakMap<object, CacheMeta>
}
const cacheMetaMap = (metaHolder[CACHE_META_KEY] ??= new WeakMap<object, CacheMeta>())

const DEFAULT_INITIALIZER_HINT =
    'Configure shared posthog-node options once in registerPostHog({ serverOptions }) and omit them from downstream callers.'

function getCacheMeta(cache: object): CacheMeta {
    let meta = cacheMetaMap.get(cache)
    if (!meta) {
        meta = {
            initialOptions: new Map<string, Record<string, unknown>>(),
            initializerNames: new Map<string, string>(),
            warnedSignatures: new Map<string, Set<string>>(),
            registeredOptions: new Map<string, Record<string, unknown>>(),
            inFlightShutdowns: new Set<Promise<void>>(),
        }
        cacheMetaMap.set(cache, meta)
    }
    return meta
}

function stripTrailingSlashes(value: string): string {
    let end = value.length
    while (end > 0 && value.charCodeAt(end - 1) === 47) {
        end--
    }
    return end === value.length ? value : value.slice(0, end)
}

function normalizeCacheHost(host?: string): string {
    const trimmed = isString(host) ? host.trim() : ''
    if (!trimmed) {
        return ''
    }
    try {
        // oxlint-disable-next-line compat/compat
        const parsed = new URL(trimmed)
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
            const normalizedPath = stripTrailingSlashes(parsed.pathname)
            return `${parsed.origin}${normalizedPath}${parsed.search}${parsed.hash}`
        }
    } catch {
        // Fall back to trimming trailing slashes for non-URL host strings.
    }
    return stripTrailingSlashes(trimmed)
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

function isOptionValueMatchingInitial(
    optionKey: string,
    optionValue: unknown,
    initial: Record<string, unknown>
): boolean {
    if (optionKey === 'host') {
        return (
            isString(optionValue) &&
            isString(initial.host) &&
            normalizeCacheHost(optionValue) === normalizeCacheHost(initial.host)
        )
    }
    if (optionKey === 'beforeSend' || optionKey === 'before_send') {
        return areOptionValuesEqual(optionValue, initial.beforeSend ?? initial.before_send)
    }
    if (optionKey === 'secretKey' || optionKey === 'personalApiKey') {
        return areOptionValuesEqual(optionValue, initial.secretKey ?? initial.personalApiKey)
    }
    if (optionKey === 'disableCaptureUrlHashes' || optionKey === 'disable_capture_url_hashes') {
        return areOptionValuesEqual(optionValue, initial.disableCaptureUrlHashes ?? initial.disable_capture_url_hashes)
    }
    if (optionKey === 'enableExceptionAutocapture') {
        return Boolean(optionValue) === Boolean(initial.enableExceptionAutocapture)
    }
    return areOptionValuesEqual(optionValue, initial[optionKey])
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

const SHADOWED_OPTION_ALIASES: Readonly<Record<string, string>> = {
    before_send: 'beforeSend',
    personalApiKey: 'secretKey',
    disable_capture_url_hashes: 'disableCaptureUrlHashes',
}

function reportIgnoredOptions(meta: CacheMeta, key: string, options?: object, cacheOptions?: ClientCacheOptions): void {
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
    const optionsRecord = options as Record<string, unknown>
    const ignoredKeys: string[] = []
    for (const [optionKey, optionValue] of Object.entries(options)) {
        if (isUndefined(optionValue) || extraIgnoredKeys?.has(optionKey)) {
            continue
        }
        const canonicalKey = SHADOWED_OPTION_ALIASES[optionKey]
        if (canonicalKey && !isUndefined(optionsRecord[canonicalKey])) {
            continue
        }
        if (!isOptionValueMatchingInitial(optionKey, optionValue, initial)) {
            ignoredKeys.push(optionKey)
        }
    }
    if (ignoredKeys.length === 0) {
        return
    }
    ignoredKeys.sort()
    const callerLabel = cacheOptions?.callerLabel ?? ''
    const signature = `${callerLabel}:${ignoredKeys.join(',')}`
    const originalInitializer = meta.initializerNames.get(key)
    const initializedBy = originalInitializer ? ` by ${originalInitializer}` : ''
    const fromCaller = callerLabel ? ` from ${callerLabel}` : ''
    const hint = cacheOptions?.initializerHint ?? DEFAULT_INITIALIZER_HINT
    reportMetaErrorOnce(
        meta,
        key,
        signature,
        `[PostHog Next.js] PostHog client was already initialized${initializedBy}; ignoring option(s)${fromCaller}: ${ignoredKeys.join(', ')}. ${hint}`
    )
}

function reportMetaErrorOnce(meta: CacheMeta, key: string, signature: string, message: string): void {
    let warnedForKey = meta.warnedSignatures.get(key)
    if (warnedForKey?.has(signature)) {
        return
    }
    if (!warnedForKey) {
        warnedForKey = new Set<string>()
        meta.warnedSignatures.set(key, warnedForKey)
    }
    warnedForKey.add(signature)
    // oxlint-disable-next-line no-console
    console.error(message)
}

export function reportCachedClientErrorOnce(cache: object, key: string, signature: string, message: string): void {
    reportMetaErrorOnce(getCacheMeta(cache), key, signature, message)
}

export function getEffectiveCachedClientOptions(
    cache: object,
    projectToken: string
): Record<string, unknown> | undefined {
    const meta = getCacheMeta(cache)
    return meta.initialOptions.get(projectToken) ?? meta.registeredOptions.get(projectToken)
}

export function getRegisteredCachedHost(cache: object, projectToken: string): string | undefined {
    const registered = getCacheMeta(cache).registeredOptions.get(projectToken)
    return normalizeConfigValue(registered?.host)
}

// Auto-detect waitUntil from @vercel/functions at module load.
// Fails gracefully in environments where it's not available.
const autoDetectedWaitUntil: Promise<WaitUntil | undefined> = import(/* webpackIgnore: true */ '@vercel/functions')
    .then((mod) => mod.waitUntil)
    .catch(() => undefined)

/**
 * Synchronously records the authoritative startup configuration for a project
 * token. The first valid explicit registration wins; subsequent conflicting
 * calls leave the stored configuration untouched.
 */
export function registerPostHogClientOptions<TOptions extends CacheablePostHogOptions>(
    cache: object,
    projectToken: string,
    options?: Partial<TOptions>
): boolean {
    const meta = getCacheMeta(cache)
    if (meta.registeredOptions.has(projectToken)) {
        return false
    }
    const resolvedHost = normalizeConfigValue(options?.host) ?? resolveHostOrDefault()
    meta.registeredOptions.set(projectToken, snapshotDefinedOptions({ ...options, host: resolvedHost }))
    return true
}

/**
 * Resolves the server project token using explicit selection, environment
 * configuration, or the sole registered project in the given runtime cache.
 */
export function resolveCachedProjectToken(cache: object, explicitProjectToken?: unknown): string | undefined {
    const explicit = normalizeConfigValue(explicitProjectToken)
    if (explicit) {
        return explicit
    }
    const envToken =
        normalizeConfigValue(process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN) ??
        normalizeConfigValue(process.env.NEXT_PUBLIC_POSTHOG_KEY)
    if (envToken) {
        return envToken
    }
    const registeredTokens = Array.from(getCacheMeta(cache).registeredOptions.keys())
    if (registeredTokens.length === 1) {
        return registeredTokens[0]
    }
    if (registeredTokens.length > 1) {
        // oxlint-disable-next-line no-console
        console.warn('[PostHog Next.js] Multiple PostHog projects are registered; pass projectToken to select one.')
        return undefined
    }
    return resolveProjectToken(undefined)
}

/**
 * Returns a cached PostHog client for `projectToken`, creating one if needed.
 *
 * Clients are cached strictly by `projectToken` within each runtime. Conflicting
 * options across callers are unsupported: subsequent calls with different options
 * reuse the live client and emit a deduplicated `console.error` naming both
 * callers and the ignored option keys without logging values.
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
    const key = projectToken
    const meta = getCacheMeta(cache)
    const cached = cache.get(key)
    if (cached) {
        const client = await cached
        if (cache.get(key) === cached) {
            reportIgnoredOptions(meta, key, options, cacheOptions)
        }
        return client
    }

    const registered = meta.registeredOptions.get(key)
    const effectiveOptions = (registered ?? options) as Partial<TOptions> | undefined
    const resolvedHost = normalizeConfigValue(effectiveOptions?.host) ?? resolveHostOrDefault()
    const initializerName = registered ? 'registerPostHog' : cacheOptions?.callerLabel

    const entryRef: { pending?: Promise<TClient> } = {}
    const initPromise: Promise<TClient> = (async () => {
        const detectedWaitUntil = await autoDetectedWaitUntil
        const waitUntil = effectiveOptions?.waitUntil ?? detectedWaitUntil
        const waitUntilOptions = waitUntil ? { waitUntil } : {}
        // TOptions may declare `waitUntil` narrower than the cacheable base type, so the
        // compiler cannot prove the injected base-typed waitUntil assignable to Partial<TOptions>
        // oxlint-disable-next-line typescript/consistent-type-assertions
        const mergedOptions = {
            ...waitUntilOptions,
            ...effectiveOptions,
            host: resolvedHost,
        } as Partial<TOptions>
        const client = new PostHogClient(projectToken, mergedOptions)
        if (cache.get(key) === entryRef.pending) {
            meta.initialOptions.set(key, snapshotDefinedOptions(mergedOptions))
            if (initializerName) {
                meta.initializerNames.set(key, initializerName)
            } else {
                meta.initializerNames.delete(key)
            }
            meta.warnedSignatures.delete(key)
        }
        return client
    })()
    entryRef.pending = initPromise

    cache.set(key, initPromise)
    meta.initialOptions.set(key, snapshotDefinedOptions({ ...effectiveOptions, host: resolvedHost }))
    if (initializerName) {
        meta.initializerNames.set(key, initializerName)
    } else {
        meta.initializerNames.delete(key)
    }

    try {
        const client = await initPromise
        if (cache.get(key) === initPromise && registered && options) {
            reportIgnoredOptions(meta, key, options, cacheOptions)
        }
        return client
    } catch (error) {
        if (cache.get(key) === initPromise) {
            cache.delete(key)
            meta.initialOptions.delete(key)
            meta.initializerNames.delete(key)
        }
        throw error
    }
}

type ShutdownablePostHogClient = {
    shutdown?: (shutdownTimeoutMs?: number) => Promise<void>
}

/**
 * Shuts down and evicts all cached PostHog clients (including any in-flight
 * cold-start initializations). Registered startup options are retained so
 * subsequent lookups after shutdown reconstruct clients with the same startup
 * configuration. Safe to call repeatedly or concurrently; teardown errors are
 * logged rather than thrown.
 */
export async function shutdownCachedPostHogClients<TClient extends ShutdownablePostHogClient>(
    cache: Map<string, Promise<TClient> | TClient>,
    shutdownTimeoutMs?: number
): Promise<void> {
    const meta = getCacheMeta(cache)
    const inFlightShutdowns = (meta.inFlightShutdowns ??= new Set<Promise<void>>())
    const priorShutdowns = Array.from(inFlightShutdowns)
    const entries = Array.from(cache.entries())

    for (const [key, entry] of entries) {
        if (cache.get(key) === entry) {
            cache.delete(key)
            meta.initialOptions.delete(key)
            meta.initializerNames.delete(key)
            meta.warnedSignatures.delete(key)
        }
    }

    if (entries.length > 0) {
        const currentShutdown = Promise.allSettled(
            entries.map(async ([, entry]) => {
                let client: TClient
                try {
                    client = await entry
                } catch {
                    return
                }

                if (isFunction(client?.shutdown)) {
                    try {
                        await client.shutdown(shutdownTimeoutMs)
                    } catch (error) {
                        // oxlint-disable-next-line no-console
                        console.warn('[PostHog Next.js] Failed to shut down PostHog client:', error)
                    }
                }
            })
        ).then(() => undefined)

        inFlightShutdowns.add(currentShutdown)
        const trackedShutdown = currentShutdown.finally(() => {
            inFlightShutdowns.delete(currentShutdown)
        })
        await Promise.all([...priorShutdowns, trackedShutdown])
        return
    }

    if (priorShutdowns.length > 0) {
        await Promise.all(priorShutdowns)
    }
}

/**
 * Internal test helper: shuts down cached clients and clears all cache metadata
 * (including registered startup options) so subsequent tests start fresh.
 */
export async function resetCachedPostHogClients<TClient extends ShutdownablePostHogClient>(
    cache: Map<string, Promise<TClient> | TClient>,
    shutdownTimeoutMs?: number
): Promise<void> {
    await shutdownCachedPostHogClients(cache, shutdownTimeoutMs)
    const meta = getCacheMeta(cache)
    meta.initialOptions.clear()
    meta.initializerNames.clear()
    meta.warnedSignatures.clear()
    meta.registeredOptions.clear()
}

/**
 * Internal test helper: clears cached clients and all cache metadata
 * (including registered startup options) so subsequent tests start fresh.
 */
export function clearCachedPostHogClients(cache: Map<string, unknown>): void {
    cache.clear()
    const meta = getCacheMeta(cache)
    meta.initialOptions.clear()
    meta.initializerNames.clear()
    meta.warnedSignatures.clear()
    meta.registeredOptions.clear()
}
