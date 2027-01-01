import { isFunction, isUndefined } from '@posthog/core'
import type { GetServerSidePropsContext } from 'next'
import type { IPostHog } from 'posthog-node'
import type { PostHogContextSpanProcessor } from 'posthog-node/otel'
import type { CreatePostHogConfig, PagesPostHogContext, PostHogDistinctIdResolver } from './pages/createPostHog.js'
import { isNonCallableObject, isPagesPostHogContext } from './pages/context.js'
import { resolvePagesPostHogRequest } from './pages/getServerSidePostHog.js'
import { createSpanProcessorFactory, runWithResolvedSpanContext } from './server/spanContext.js'
import { getProjectTokenOption } from './shared/config.js'

export type { CreatePostHogConfig, PagesPostHogContext, PostHogDistinctIdResolver }

export interface PagesPostHogSpanContext {
    /** Add this processor to the application's existing Node.js tracer provider before it handles requests. */
    createContextSpanProcessor(): Promise<PostHogContextSpanProcessor>
    /**
     * Scope Node.js Pages Router work (`getServerSideProps` or API routes).
     * Pass `(ctx, work)` from `getServerSideProps` or `(req, res, work)` from an API route.
     * Context stays active for work the callback starts, including after it settles or throws.
     * Earlier server spans are enriched only through parent links observed by the processor;
     * a sampler-dropped intermediate span breaks that chain. New recording child spans still receive context.
     */
    withPostHogContext: {
        <T>(
            req: PagesPostHogContext['req'],
            res: PagesPostHogContext['res'],
            work: (posthog: IPostHog) => T | Promise<T>
        ): Promise<T>
        <T>(
            ctx: PagesPostHogContext | GetServerSidePropsContext,
            work: (posthog: IPostHog) => T | Promise<T>
        ): Promise<T>
    }
}

/**
 * Reuse the same configuration as `createPostHog` from `@posthog/next/pages`;
 * this entry point requires the Node.js runtime and OpenTelemetry.
 */
export function createPostHogSpanContext(config: CreatePostHogConfig = {}): PagesPostHogSpanContext {
    const projectToken = getProjectTokenOption(config)
    const createContextSpanProcessor = createSpanProcessorFactory(projectToken, config.options)

    function withPostHogContext<T>(
        req: PagesPostHogContext['req'],
        res: PagesPostHogContext['res'],
        work: (posthog: IPostHog) => T | Promise<T>
    ): Promise<T>
    function withPostHogContext<T>(
        ctx: PagesPostHogContext | GetServerSidePropsContext,
        work: (posthog: IPostHog) => T | Promise<T>
    ): Promise<T>
    async function withPostHogContext<T>(
        ctxOrReq: PagesPostHogContext | PagesPostHogContext['req'],
        resOrWork: PagesPostHogContext['res'] | ((posthog: IPostHog) => T | Promise<T>),
        maybeWork?: (posthog: IPostHog) => T | Promise<T>
    ): Promise<T> {
        let ctx: PagesPostHogContext
        let work: (posthog: IPostHog) => T | Promise<T>

        if (isPagesPostHogContext(ctxOrReq) && isFunction(resOrWork) && isUndefined(maybeWork)) {
            ctx = ctxOrReq
            work = resOrWork
        } else if (isNonCallableObject(ctxOrReq) && isNonCallableObject(resOrWork) && isFunction(maybeWork)) {
            ctx = {
                req: ctxOrReq as unknown as PagesPostHogContext['req'],
                res: resOrWork as PagesPostHogContext['res'],
            }
            work = maybeWork
        } else {
            throw new TypeError(
                '[PostHog Next.js] withPostHogContext() requires (ctx, work) or (req, res, work) with a Pages Router context ({ req, res }) and callback.'
            )
        }

        const resolved = await resolvePagesPostHogRequest(
            ctx,
            projectToken,
            config.options,
            config.getDistinctId,
            config.consent,
            'createPostHogSpanContext'
        )
        return runWithResolvedSpanContext(resolved, work)
    }

    return {
        createContextSpanProcessor,
        withPostHogContext,
    }
}
