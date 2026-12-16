import type { PostHogOptions, IPostHog } from 'posthog-node'
import { cookies, headers } from 'next/headers.js'
import { readPostHogCookie, isOptedOut, type ConsentConfig } from '../shared/cookie.js'
import { readTracingHeaders, buildContextData } from '../shared/tracing-headers.js'
import { resolveServerDistinctId, type PostHogDistinctIdResolver } from '../shared/identity.js'
import {
    createOptedOutPostHogProxy,
    getConfiguredPostHogClient,
    guardSingletonMutators,
    withRequestContext,
    type ResolvedPostHogRequest,
} from './requestClient.js'

export { createOptedOutPostHogProxy, getConfiguredPostHogClient, guardSingletonMutators, withRequestContext }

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

export async function resolvePostHogRequest(
    projectToken?: string,
    options?: Partial<PostHogOptions>,
    getDistinctId?: PostHogDistinctIdResolver,
    consent?: ConsentConfig
): Promise<ResolvedPostHogRequest> {
    const { client, resolvedProjectToken } = await getConfiguredPostHogClient(projectToken, options)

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
