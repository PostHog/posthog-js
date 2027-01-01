import type { GetServerSidePropsContext } from 'next'
import type { PostHogOptions, IPostHog } from 'posthog-node'
import { getOrCreateNodeClient, resolveNodeProjectToken } from '../server/clientCache.node.js'
import { cookieStoreFromHeader, readPostHogCookie, isOptedOut, type ConsentConfig } from '../shared/cookie.js'
import { normalizeConfigValue } from '../shared/config.js'
import { readTracingHeaders, buildContextData } from '../shared/tracing-headers.js'
import { resolveServerDistinctId, type PostHogDistinctIdResolver } from '../shared/identity.js'
import { createOptedOutPostHogProxy, withRequestContext } from '../server/getPostHog.js'

export async function getServerSidePostHog(
    ctx: GetServerSidePropsContext,
    projectToken?: string,
    options?: Partial<PostHogOptions>,
    getDistinctId?: PostHogDistinctIdResolver,
    consent?: ConsentConfig
): Promise<IPostHog> {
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
    const client = await getOrCreateNodeClient(resolvedProjectToken ?? '', resolvedOptions, {
        callerLabel: 'createPostHog',
    })

    if (!resolvedProjectToken) {
        return client
    }

    const cookieStore = cookieStoreFromHeader(ctx.req.headers.cookie || '', { duplicatePrecedence: 'first' })

    if (isOptedOut(cookieStore, resolvedProjectToken, consent)) {
        return createOptedOutPostHogProxy(client)
    }

    const state = readPostHogCookie(cookieStore, resolvedProjectToken)
    const tracing = readTracingHeaders(ctx.req.headers)
    const contextData = buildContextData(tracing, state)

    if (getDistinctId) {
        const serverDistinctId = await resolveServerDistinctId(getDistinctId, ctx)
        if (serverDistinctId) {
            contextData.distinctId = serverDistinctId
        }
    }

    return withRequestContext(client, contextData)
}
