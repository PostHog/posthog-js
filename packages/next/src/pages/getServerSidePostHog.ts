import type { PostHogOptions, IPostHog } from 'posthog-node'
import { cookieStoreFromHeader, readPostHogCookie, isOptedOut, type ConsentConfig } from '../shared/cookie.js'
import { readTracingHeaders, buildContextData } from '../shared/tracing-headers.js'
import {
    resolveServerDistinctId,
    type PagesPostHogContext,
    type PagesPostHogDistinctIdResolver,
} from '../shared/identity.js'
import {
    createOptedOutPostHogProxy,
    getConfiguredPostHogClient,
    withRequestContext,
    type ResolvedPostHogRequest,
} from '../server/getPostHog.js'

export async function resolvePagesPostHogRequest(
    ctx: PagesPostHogContext,
    projectToken?: string,
    options?: Partial<PostHogOptions>,
    getDistinctId?: PagesPostHogDistinctIdResolver,
    consent?: ConsentConfig,
    callerLabel = 'createPostHog'
): Promise<ResolvedPostHogRequest> {
    const { client, resolvedProjectToken } = await getConfiguredPostHogClient(projectToken, options, callerLabel)

    if (!resolvedProjectToken) {
        return { client }
    }

    const headers = ctx.req.headers ?? {}
    const cookieStore = cookieStoreFromHeader(headers.cookie || '')

    if (isOptedOut(cookieStore, resolvedProjectToken, consent)) {
        return { client, optedOut: true }
    }

    const state = readPostHogCookie(cookieStore, resolvedProjectToken)
    const tracing = readTracingHeaders(headers)
    const contextData = buildContextData(tracing, state)

    if (getDistinctId) {
        const serverDistinctId = await resolveServerDistinctId(getDistinctId, ctx)
        if (serverDistinctId) {
            contextData.distinctId = serverDistinctId
        }
    }

    return { client, contextData }
}

export async function getServerSidePostHog(
    ctx: PagesPostHogContext,
    projectToken?: string,
    options?: Partial<PostHogOptions>,
    getDistinctId?: PagesPostHogDistinctIdResolver,
    consent?: ConsentConfig
): Promise<IPostHog> {
    const { client, contextData, optedOut } = await resolvePagesPostHogRequest(
        ctx,
        projectToken,
        options,
        getDistinctId,
        consent
    )
    if (optedOut) {
        return createOptedOutPostHogProxy(client)
    }
    return contextData ? withRequestContext(client, contextData) : client
}
