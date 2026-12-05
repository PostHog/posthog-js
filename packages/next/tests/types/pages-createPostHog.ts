import type { GetServerSidePropsContext, NextApiRequest, NextApiResponse } from 'next'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { PostHogDistinctIdResolver as RootPostHogDistinctIdResolver } from '../../src/index.js'
import {
    createPostHog,
    type CreatePostHogConfig,
    type PagesCreatePostHogResult,
    type PagesPostHogContext as ExportedPagesPostHogContext,
} from '../../src/pages.js'

function mockGetServerSession(
    req: GetServerSidePropsContext['req'],
    res: GetServerSidePropsContext['res']
): Promise<{ user?: { id?: string } } | null> {
    void req
    void res
    return Promise.resolve({ user: { id: 'session-user' } })
}

export async function checkDefaultPagesCreatePostHog(
    gsspCtx: GetServerSidePropsContext,
    apiReq: NextApiRequest,
    apiRes: NextApiResponse,
    typedApiRes: NextApiResponse<{ ok: boolean }>
): Promise<void> {
    const result = createPostHog({
        projectToken: 'phc_test123',
        getDistinctId: async (ctx) => {
            const exportedCtx: ExportedPagesPostHogContext = ctx
            const req: IncomingMessage & { cookies: Partial<Record<string, string>> } = exportedCtx.req
            const res: ServerResponse = exportedCtx.res
            void req
            void res
            return (await mockGetServerSession(ctx.req, ctx.res))?.user?.id
        },
    })

    const typedResult: PagesCreatePostHogResult = result
    await typedResult.getPostHog(gsspCtx)
    await typedResult.getPostHog({ req: gsspCtx.req, res: gsspCtx.res, query: {}, resolvedUrl: '/' })
    await typedResult.getPostHog({
        req: apiReq,
        res: apiRes,
        query: { slug: 'hello' },
        resolvedUrl: '/hello',
        params: { slug: 'hello' },
        locale: 'en',
    })
    await typedResult.getPostHog({ req: apiReq, res: apiRes })
    await typedResult.getPostHog({ req: apiReq, res: typedApiRes })
    await typedResult.getPostHog(apiReq, apiRes)
    await typedResult.getPostHog(apiReq, typedApiRes)

    const defaultNoConfig = createPostHog()
    await defaultNoConfig.getPostHog({ req: gsspCtx.req, res: gsspCtx.res, query: {}, resolvedUrl: '/' })

    // @ts-expect-error res is required when calling getPostHog positionally
    void typedResult.getPostHog(apiReq)
    // @ts-expect-error excess properties outside PagesPostHogContext and GetServerSidePropsContext are rejected
    void typedResult.getPostHog({ req: apiReq, res: apiRes, unexpected: true })
}

export async function checkUtilityTypes(
    gsspCtx: GetServerSidePropsContext,
    apiReq: NextApiRequest,
    apiRes: NextApiResponse,
    returned: ReturnType<typeof createPostHog>
): Promise<void> {
    const gsspParams: Parameters<PagesCreatePostHogResult['getPostHog']> = [gsspCtx]
    void gsspParams

    const defaultResult: PagesCreatePostHogResult = returned
    await defaultResult.getPostHog(gsspCtx)
    await defaultResult.getPostHog({ req: apiReq, res: apiRes })
    await defaultResult.getPostHog(apiReq, apiRes)
}

export function checkCreatePostHogParameters(cfg: CreatePostHogConfig): PagesCreatePostHogResult {
    const param: Parameters<typeof createPostHog>[0] = cfg
    const inlineParam: NonNullable<Parameters<typeof createPostHog>[0]> = {
        projectToken: 'phc_test123',
        getDistinctId: (ctx) => String(ctx.req.headers['x-user'] ?? ''),
    }
    void inlineParam
    return createPostHog(param)
}

export async function checkExplicitGetServerSidePropsResolver(
    gsspCtx: GetServerSidePropsContext,
    apiReq: NextApiRequest,
    apiRes: NextApiResponse
): Promise<void> {
    const gsspOnly: PagesCreatePostHogResult<GetServerSidePropsContext> = createPostHog({
        projectToken: 'phc_test123',
        getDistinctId: (ctx: GetServerSidePropsContext) => ctx.resolvedUrl,
    })

    await gsspOnly.getPostHog(gsspCtx)

    // @ts-expect-error resolver requires full GetServerSidePropsContext
    void gsspOnly.getPostHog({ req: apiReq, res: apiRes })
    // @ts-expect-error resolver requires full GetServerSidePropsContext
    void gsspOnly.getPostHog(apiReq, apiRes)
}

export async function checkOptionalGetServerSidePropsResolver(
    gsspCtx: GetServerSidePropsContext,
    apiReq: NextApiRequest,
    apiRes: NextApiResponse
): Promise<void> {
    const gsspOptional: PagesCreatePostHogResult<GetServerSidePropsContext> = createPostHog({
        projectToken: 'phc_test123',
        getDistinctId: (ctx?: GetServerSidePropsContext) => ctx?.resolvedUrl,
    })

    await gsspOptional.getPostHog(gsspCtx)

    // @ts-expect-error resolver requires full GetServerSidePropsContext
    void gsspOptional.getPostHog({ req: apiReq, res: apiRes })
    // @ts-expect-error resolver requires full GetServerSidePropsContext
    void gsspOptional.getPostHog(apiReq, apiRes)
}

export async function checkNarrowedApiRouteResolver(
    gsspCtx: GetServerSidePropsContext,
    apiReq: NextApiRequest,
    apiRes: NextApiResponse,
    typedApiRes: NextApiResponse<{ ok: boolean }>
): Promise<void> {
    const apiOnly = createPostHog({
        projectToken: 'phc_test123',
        getDistinctId: (ctx: { req: NextApiRequest; res: NextApiResponse }) => String(ctx.req.body ?? ''),
    })

    await apiOnly.getPostHog({ req: apiReq, res: apiRes })
    await apiOnly.getPostHog(apiReq, apiRes)
    await apiOnly.getPostHog(apiReq, typedApiRes)

    // @ts-expect-error GetServerSidePropsContext['req'] does not satisfy NextApiRequest
    void apiOnly.getPostHog(gsspCtx)
    // @ts-expect-error narrowed TCtx does not widen to inline GetServerSidePropsContext literals
    void apiOnly.getPostHog({ req: apiReq, res: apiRes, query: {}, resolvedUrl: '/' })
    // @ts-expect-error res is required when calling getPostHog positionally
    void apiOnly.getPostHog(apiReq)

    const apiOptional = createPostHog({
        projectToken: 'phc_test123',
        getDistinctId: (ctx?: { req: NextApiRequest; res: NextApiResponse }) => String(ctx?.req.body ?? ''),
    })

    await apiOptional.getPostHog({ req: apiReq, res: apiRes })
    await apiOptional.getPostHog(apiReq, apiRes)
    await apiOptional.getPostHog(apiReq, typedApiRes)

    // @ts-expect-error GetServerSidePropsContext['req'] does not satisfy NextApiRequest
    void apiOptional.getPostHog(gsspCtx)
    // @ts-expect-error res is required when calling getPostHog positionally
    void apiOptional.getPostHog(apiReq)
}

export async function checkZeroArgAndSupertypeResolvers(
    gsspCtx: GetServerSidePropsContext,
    apiReq: NextApiRequest,
    apiRes: NextApiResponse
): Promise<void> {
    const zeroArg: PagesCreatePostHogResult = createPostHog({
        projectToken: 'phc_test123',
        getDistinctId: () => 'static-user',
    })
    await zeroArg.getPostHog(gsspCtx)
    await zeroArg.getPostHog(apiReq, apiRes)

    const httpOnly: PagesCreatePostHogResult = createPostHog({
        projectToken: 'phc_test123',
        getDistinctId: (ctx: { req: IncomingMessage; res: ServerResponse }) => String(ctx.req.headers['x-user'] ?? ''),
    })
    await httpOnly.getPostHog(gsspCtx)
    await httpOnly.getPostHog({ req: gsspCtx.req, res: gsspCtx.res, query: {}, resolvedUrl: '/' })
    await httpOnly.getPostHog(apiReq, apiRes)

    const conflictingOptional = createPostHog({
        projectToken: 'phc_test123',
        getDistinctId: (ctx: ExportedPagesPostHogContext & { resolvedUrl?: number }) => String(ctx.resolvedUrl ?? ''),
    })
    await conflictingOptional.getPostHog({ req: apiReq, res: apiRes })
    // @ts-expect-error conflicting optional property prevents widening to GetServerSidePropsContext
    void conflictingOptional.getPostHog({ req: gsspCtx.req, res: gsspCtx.res, query: {}, resolvedUrl: '/' })
}

export function checkRootDistinctIdResolverBackwardsCompatibility(): RootPostHogDistinctIdResolver {
    return (ctx?: GetServerSidePropsContext) => ctx?.resolvedUrl
}
