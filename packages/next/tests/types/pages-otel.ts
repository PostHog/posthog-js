import type { GetServerSidePropsContext, NextApiRequest, NextApiResponse } from 'next'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createPostHog, type CreatePostHogConfig } from '../../src/pages.js'
import {
    createPostHogSpanContext,
    type PagesPostHogContext,
    type PagesPostHogSpanContext,
    type PostHogDistinctIdResolver,
} from '../../src/pages-otel.js'

export async function checkPagesSpanContextConfigReuse(
    gsspCtx: GetServerSidePropsContext,
    apiReq: NextApiRequest,
    apiRes: NextApiResponse,
    typedApiRes: NextApiResponse<{ ok: boolean }>
): Promise<void> {
    const config: CreatePostHogConfig = {
        projectToken: 'phc_test123',
        getDistinctId: async (ctx) => {
            const exportedCtx: PagesPostHogContext = ctx
            const req: IncomingMessage & { cookies: Partial<Record<string, string>> } = exportedCtx.req
            const res: ServerResponse = exportedCtx.res
            void req
            void res
            return 'user-123'
        },
    }

    const { getPostHog } = createPostHog(config)
    const spanContext: PagesPostHogSpanContext = createPostHogSpanContext(config)
    void getPostHog

    const processor = await spanContext.createContextSpanProcessor()
    void processor

    const gsspValue: number = await spanContext.withPostHogContext(gsspCtx, async (posthog) => {
        posthog.capture({ event: 'gssp_event' })
        return 42
    })
    void gsspValue

    const structuralValue: string = await spanContext.withPostHogContext({ req: apiReq, res: apiRes }, () => 'ok')
    void structuralValue

    const apiValue: boolean = await spanContext.withPostHogContext(apiReq, apiRes, async () => true)
    void apiValue

    const typedApiValue: boolean = await spanContext.withPostHogContext(apiReq, typedApiRes, () => true)
    void typedApiValue

    const resolver: PostHogDistinctIdResolver = (ctx) => String(ctx.req.headers['x-user'] ?? '')
    createPostHogSpanContext({ getDistinctId: resolver })

    // @ts-expect-error callback alone is not valid for Pages Router withPostHogContext
    void spanContext.withPostHogContext(async () => 'nope')
    // @ts-expect-error res is required when calling withPostHogContext positionally
    void spanContext.withPostHogContext(apiReq, async () => 'nope')
    // @ts-expect-error excess properties outside PagesPostHogContext and GetServerSidePropsContext are rejected
    void spanContext.withPostHogContext({ req: apiReq, res: apiRes, unexpected: true }, () => 'nope')
}
