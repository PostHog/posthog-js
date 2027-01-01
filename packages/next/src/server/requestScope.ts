import type { PostHog, PostHogOptions, IPostHog } from 'posthog-node'
import { cookies, headers } from 'next/headers.js'
import { getOrCreateNodeClient, resolveNodeProjectToken } from './clientCache.node.js'
import { createOptedOutPostHogProxy, withRequestContext } from './getPostHog.js'
import { awaitRequestIO } from './requestIO.js'
import { createRequestCookieStore, readPostHogCookie, isOptedOut, type ConsentConfig } from '../shared/cookie.js'
import { normalizeConfigValue } from '../shared/config.js'
import { readTracingHeaders, buildContextData } from '../shared/tracing-headers.js'
import { resolveServerDistinctId, type PostHogDistinctIdResolver } from '../shared/identity.js'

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

    const nextCookies = await cookies()
    await awaitRequestIO()
    const headerStore = await headers()

    const cookieStore = createRequestCookieStore(headerStore?.get?.('cookie'), nextCookies)

    if (isOptedOut(cookieStore, resolvedProjectToken, consent)) {
        return { client, optedOut: true }
    }

    const state = readPostHogCookie(cookieStore, resolvedProjectToken)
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
