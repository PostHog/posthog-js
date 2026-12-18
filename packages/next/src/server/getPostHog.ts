import { AsyncLocalStorage } from 'node:async_hooks'
import { inertSpan, isFunction, isNull, type Span, type StartSpanOptions } from '@posthog/core'
import { FeatureFlagEvaluations, type PostHog, type PostHogOptions, type IPostHog } from 'posthog-node'
import { cookies, headers } from 'next/headers.js'
import { getOrCreateNodeClient, resolveNodeProjectToken } from './clientCache.node.js'
import { readPostHogCookie, isOptedOut, type ConsentConfig } from '../shared/cookie.js'
import { normalizeConfigValue } from '../shared/config.js'
import { readTracingHeaders, buildContextData } from '../shared/tracing-headers.js'
import { resolveServerDistinctId, type PostHogDistinctIdResolver } from '../shared/identity.js'

const SYNC_SINGLETON_MUTATORS = new Set<string | symbol>(['overrideFeatureFlags', 'debug', 'setPersistedProperty'])

const ASYNC_SINGLETON_MUTATORS = new Set<string | symbol>([
    'register',
    'unregister',
    'registerOptions',
    'unregisterOptions',
    'optOut',
    'optIn',
    'disable',
    'enable',
    'shutdown',
])

const OPTED_OUT_SYNC_NOOPS = new Set<string | symbol>([
    'capture',
    'captureException',
    'captureAi',
    'captureLog',
    'identify',
    'setPersonProperties',
    'unsetPersonProperties',
    'alias',
    'groupIdentify',
    ...SYNC_SINGLETON_MUTATORS,
])

const OPTED_OUT_ASYNC_VOID_NOOPS = new Set<string | symbol>([
    'captureImmediate',
    'captureExceptionImmediate',
    'captureAiImmediate',
    'identifyImmediate',
    'aliasImmediate',
    'groupIdentifyImmediate',
    'flush',
    'reloadFeatureFlags',
    ...ASYNC_SINGLETON_MUTATORS,
])

const INERT_LOGGER = {
    trace: () => {},
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
    fatal: () => {},
}

const INERT_METRICS = {
    count: () => {},
    gauge: () => {},
    histogram: () => {},
    flush: async () => {},
}

const INERT_FLAG_EVALUATIONS_HOST = {
    captureFlagCalledEventIfNeeded: () => {},
    resolveSendFeatureFlagEvents: () => false,
    logWarning: () => {},
}

function createEmptyFlagEvaluations(): FeatureFlagEvaluations {
    return new FeatureFlagEvaluations({
        host: INERT_FLAG_EVALUATIONS_HOST,
        distinctId: '',
        flags: {},
    })
}

function withFlagEventsDisabled(options: unknown): Record<string, unknown> {
    return options && typeof options === 'object'
        ? { ...(options as Record<string, unknown>), sendFeatureFlagEvents: false }
        : { sendFeatureFlagEvents: false }
}

function runWithoutContext<T>(target: IPostHog, fn: () => T): T {
    return isFunction(target.withContext) ? target.withContext({}, fn, { fresh: true }) : fn()
}

function wrapOptedOutFlagEvaluations(evaluations: FeatureFlagEvaluations): FeatureFlagEvaluations {
    return new Proxy(evaluations, {
        get(target, prop) {
            if (prop === 'isEnabled' || prop === 'getFlag') {
                const fn = Reflect.get(target, prop, target) as (
                    key: string,
                    options?: Record<string, unknown>
                ) => unknown
                return (key: string, options?: Record<string, unknown>) =>
                    fn.call(target, key, withFlagEventsDisabled(options))
            }
            if (prop === 'only' || prop === 'onlyAccessed') {
                const fn = Reflect.get(target, prop, target) as (...args: unknown[]) => FeatureFlagEvaluations
                return (...args: unknown[]) => wrapOptedOutFlagEvaluations(fn.apply(target, args))
            }
            const value = Reflect.get(target, prop, target)
            return isFunction(value) ? value.bind(target) : value
        },
    })
}

const activeProxyScopes = new AsyncLocalStorage<ReadonlySet<symbol>>()
const activePassThrough = new AsyncLocalStorage<Span | undefined>()

function interceptSingletonMutator(prop: string | symbol): ((...args: unknown[]) => unknown) | undefined {
    if (SYNC_SINGLETON_MUTATORS.has(prop)) {
        return () => {
            // oxlint-disable-next-line no-console
            console.warn(
                `[PostHog Next.js] "${String(prop)}()" is ignored on a request-scoped client because it would mutate the shared PostHog singleton across requests.`
            )
            return undefined
        }
    }
    if (ASYNC_SINGLETON_MUTATORS.has(prop)) {
        return async () => {
            // oxlint-disable-next-line no-console
            console.warn(
                `[PostHog Next.js] "${String(prop)}()" is ignored on a request-scoped client because it would mutate the shared PostHog singleton across requests.`
            )
            return undefined
        }
    }
    if (prop === 'on') {
        return () => {
            // oxlint-disable-next-line no-console
            console.warn(
                '[PostHog Next.js] "on()" is ignored on a request-scoped client because it would mutate the shared PostHog singleton across requests.'
            )
            return () => {}
        }
    }
    return undefined
}

/**
 * Wraps the shared client in a Proxy that blocks mutators capable of affecting
 * other requests, without altering the active AsyncLocalStorage context.
 */
export function guardSingletonMutators(client: IPostHog): IPostHog {
    return new Proxy(client, {
        get(target, prop) {
            const mutator = interceptSingletonMutator(prop)
            if (mutator) {
                return mutator
            }
            const value = Reflect.get(target, prop, target)
            return isFunction(value) ? value.bind(target) : value
        },
    }) as IPostHog
}

/**
 * Returns a request-scoped opted-out `IPostHog` wrapper that drops captures
 * and telemetry, suppresses `$feature_flag_called` events while still allowing
 * explicit-`distinctId` flag evaluation, and never mutates the shared singleton.
 */
export function createOptedOutPostHogProxy(client: IPostHog): IPostHog {
    return new Proxy(client, {
        get(target, prop) {
            if (prop === 'optedOut') {
                return true
            }
            if (prop === 'on') {
                return () => () => {}
            }
            if (OPTED_OUT_SYNC_NOOPS.has(prop)) {
                return () => undefined
            }
            if (OPTED_OUT_ASYNC_VOID_NOOPS.has(prop)) {
                return async () => undefined
            }
            if (prop === 'isFeatureEnabled' || prop === 'getFeatureFlag') {
                const fn = Reflect.get(target, prop, target) as (...args: unknown[]) => Promise<unknown>
                return async (key: string, distinctId?: string, options?: unknown, ...rest: unknown[]) => {
                    if (typeof distinctId !== 'string' || !distinctId) {
                        return undefined
                    }
                    return runWithoutContext(target, () =>
                        fn.call(target, key, distinctId, withFlagEventsDisabled(options), ...rest)
                    )
                }
            }
            if (prop === 'getFeatureFlagPayload') {
                const fn = Reflect.get(target, prop, target) as (...args: unknown[]) => Promise<unknown>
                return async (
                    key: string,
                    distinctId?: string,
                    matchValue?: unknown,
                    options?: unknown,
                    ...rest: unknown[]
                ) => {
                    if (typeof distinctId !== 'string' || !distinctId) {
                        return undefined
                    }
                    return runWithoutContext(target, () =>
                        fn.call(target, key, distinctId, matchValue, withFlagEventsDisabled(options), ...rest)
                    )
                }
            }
            if (prop === 'getFeatureFlagResult') {
                const fn = Reflect.get(target, prop, target) as (...args: unknown[]) => Promise<unknown>
                return async (key: string, distinctIdOrOptions?: unknown, options?: unknown, ...rest: unknown[]) => {
                    if (typeof distinctIdOrOptions !== 'string' || !distinctIdOrOptions) {
                        return undefined
                    }
                    return runWithoutContext(target, () =>
                        fn.call(target, key, distinctIdOrOptions, withFlagEventsDisabled(options), ...rest)
                    )
                }
            }
            if (prop === 'getAllFlags') {
                const fn = Reflect.get(target, prop, target) as (...args: unknown[]) => Promise<unknown>
                return async (distinctIdOrOptions?: unknown, ...rest: unknown[]) => {
                    if (typeof distinctIdOrOptions !== 'string' || !distinctIdOrOptions) {
                        return {}
                    }
                    return runWithoutContext(target, () => fn.call(target, distinctIdOrOptions, ...rest))
                }
            }
            if (prop === 'getAllFlagsAndPayloads') {
                const fn = Reflect.get(target, prop, target) as (...args: unknown[]) => Promise<unknown>
                return async (distinctIdOrOptions?: unknown, ...rest: unknown[]) => {
                    if (typeof distinctIdOrOptions !== 'string' || !distinctIdOrOptions) {
                        return { featureFlags: {}, featureFlagPayloads: {} }
                    }
                    return runWithoutContext(target, () => fn.call(target, distinctIdOrOptions, ...rest))
                }
            }
            if (prop === 'evaluateFlags') {
                const fn = Reflect.get(target, prop, target) as (...args: unknown[]) => Promise<FeatureFlagEvaluations>
                return async (distinctIdOrOptions?: unknown, ...rest: unknown[]) => {
                    if (typeof distinctIdOrOptions !== 'string' || !distinctIdOrOptions) {
                        return createEmptyFlagEvaluations()
                    }
                    const evaluated = await runWithoutContext(target, () =>
                        fn.call(target, distinctIdOrOptions, ...rest)
                    )
                    return wrapOptedOutFlagEvaluations(evaluated)
                }
            }
            if (prop === 'getContext') {
                return () => undefined
            }
            if (prop === 'withContext') {
                return <T>(_data: unknown, fn: () => T) => fn()
            }
            if (prop === 'startSpan') {
                return (_name: string, options?: StartSpanOptions) => inertSpan(options, activePassThrough.getStore())
            }
            if (prop === 'withSpan') {
                return <T>(
                    _name: string,
                    optionsOrFn: StartSpanOptions | ((span: Span) => T),
                    maybeFn?: (span: Span) => T
                ) => {
                    const options = isFunction(optionsOrFn) ? undefined : optionsOrFn
                    const fn = (isFunction(optionsOrFn) ? optionsOrFn : maybeFn) as ((span: Span) => T) | undefined
                    if (!fn) {
                        return undefined
                    }
                    const span = inertSpan(options, activePassThrough.getStore())
                    if (!isNull(span.traceparent())) {
                        return activePassThrough.run(span, () => fn(span))
                    }
                    return fn(span)
                }
            }
            if (prop === 'getActiveSpan') {
                return () => activePassThrough.getStore() ?? null
            }
            if (prop === 'logger') {
                return INERT_LOGGER
            }
            if (prop === 'metrics') {
                return INERT_METRICS
            }
            const value = Reflect.get(target, prop, target)
            return isFunction(value) ? value.bind(target) : value
        },
    }) as IPostHog
}

/**
 * Wraps the shared client in a Proxy that applies request-scoped context
 * to every method call. We can't use enterContext() here because
 * AsyncLocalStorage.enterWith() doesn't propagate back to the caller
 * across the await boundary of this async function.
 */
export function withRequestContext(client: IPostHog, contextData: Parameters<IPostHog['withContext']>[0]): IPostHog {
    const scopeId = Symbol('posthog-next-request-scope')
    const isInsideOwnScope = () => activeProxyScopes.getStore()?.has(scopeId) === true
    const enterOwnScope = <T>(fn: () => T): T => {
        const next = new Set(activeProxyScopes.getStore())
        next.add(scopeId)
        return activeProxyScopes.run(next, fn)
    }

    const runWithRequestContext = <T>(target: IPostHog, fn: () => T): T => {
        if (isInsideOwnScope()) {
            return fn()
        }
        return enterOwnScope(() => target.withContext(contextData, fn))
    }

    return new Proxy(client, {
        get(target, prop) {
            const mutator = interceptSingletonMutator(prop)
            if (mutator) {
                return mutator
            }
            if (prop === 'withContext') {
                return <T>(
                    innerData: Parameters<IPostHog['withContext']>[0],
                    fn: () => T,
                    options?: Parameters<IPostHog['withContext']>[2]
                ) => {
                    if (options?.fresh === true || isInsideOwnScope()) {
                        return enterOwnScope(() => target.withContext(innerData, fn, options))
                    }
                    return enterOwnScope(() =>
                        target.withContext(contextData, () => target.withContext(innerData, fn, options))
                    )
                }
            }
            if (prop === 'logger') {
                const baseLogger = Reflect.get(target, 'logger', target) as Record<string, unknown> | undefined
                if (!baseLogger) {
                    return baseLogger
                }
                const wrapLog =
                    (level: string) =>
                    (...args: unknown[]) => {
                        const fn = baseLogger[level]
                        if (isFunction(fn)) {
                            return runWithRequestContext(target, () => fn.apply(baseLogger, args))
                        }
                        return undefined
                    }
                return {
                    trace: wrapLog('trace'),
                    debug: wrapLog('debug'),
                    info: wrapLog('info'),
                    warn: wrapLog('warn'),
                    error: wrapLog('error'),
                    fatal: wrapLog('fatal'),
                }
            }
            const value = Reflect.get(target, prop, target)
            if (isFunction(value)) {
                return (...args: unknown[]) => runWithRequestContext(target, () => value.apply(target, args))
            }
            return value
        },
    }) as IPostHog
}

/**
 * Dedupes server identity resolution per request. Next's request store reuses
 * the same read-only headers object for repeated `headers()` calls, so a
 * WeakMap keyed on it scopes the cache to the request and lets entries be
 * garbage-collected with it. This is the same mechanism used by the Flags
 * SDK's `dedupe()` helper; React's `cache()` is a no-op outside RSC render and
 * unavailable under the `react >= 18` peer range.
 *
 * Results are keyed per resolver so factories with different resolvers don't
 * share identities. Rejections are cached too, ensuring a rethrown Next.js
 * control-flow error is rethrown on every call in the request.
 */
const resolverResultsByRequest = new WeakMap<object, Map<PostHogDistinctIdResolver, Promise<string | undefined>>>()

function resolveServerDistinctIdOncePerRequest(
    headerStore: object,
    getDistinctId: PostHogDistinctIdResolver
): Promise<string | undefined> {
    let byResolver = resolverResultsByRequest.get(headerStore)
    if (!byResolver) {
        byResolver = new Map()
        resolverResultsByRequest.set(headerStore, byResolver)
    }

    let result = byResolver.get(getDistinctId)
    if (!result) {
        result = resolveServerDistinctId(getDistinctId)
        byResolver.set(getDistinctId, result)
    }
    return result
}

export async function getConfiguredPostHogClient(
    projectToken?: string,
    options?: Partial<PostHogOptions>,
    callerLabel = 'createPostHog'
): Promise<{ client: PostHog; resolvedProjectToken?: string }> {
    const resolvedProjectToken = resolveNodeProjectToken(projectToken)
    const explicitHost = normalizeConfigValue(options?.host)
    const { host: _ignoredHost, ...restOptions } = options ?? {}
    const resolvedOptions =
        options || explicitHost
            ? {
                  ...restOptions,
                  ...(explicitHost ? { host: explicitHost } : {}),
              }
            : undefined
    const client = await getOrCreateNodeClient(resolvedProjectToken ?? '', resolvedOptions, { callerLabel })

    return { client, resolvedProjectToken }
}

export async function resolvePostHogRequest(
    projectToken?: string,
    options?: Partial<PostHogOptions>,
    getDistinctId?: PostHogDistinctIdResolver,
    consent?: ConsentConfig,
    callerLabel = 'createPostHog'
): Promise<{ client: PostHog; contextData?: Parameters<IPostHog['withContext']>[0]; optedOut?: boolean }> {
    const { client, resolvedProjectToken } = await getConfiguredPostHogClient(projectToken, options, callerLabel)

    if (!resolvedProjectToken) {
        return { client }
    }

    const cookieStore = await cookies()

    if (isOptedOut(cookieStore, resolvedProjectToken, consent)) {
        return { client, optedOut: true }
    }

    const state = readPostHogCookie(cookieStore, resolvedProjectToken)
    const headerStore = await headers()
    const tracing = readTracingHeaders(headerStore)
    const contextData = buildContextData(tracing, state)

    if (getDistinctId) {
        const serverDistinctId = await resolveServerDistinctIdOncePerRequest(headerStore, getDistinctId)
        if (serverDistinctId) {
            contextData.distinctId = serverDistinctId
        }
    }

    return { client, contextData }
}

export async function getRequestScopedPostHog(
    projectToken?: string,
    options?: Partial<PostHogOptions>,
    getDistinctId?: PostHogDistinctIdResolver,
    consent?: ConsentConfig
): Promise<IPostHog> {
    const { client, contextData, optedOut } = await resolvePostHogRequest(projectToken, options, getDistinctId, consent)
    if (optedOut) {
        return createOptedOutPostHogProxy(client)
    }
    return contextData ? withRequestContext(client, contextData) : client
}
