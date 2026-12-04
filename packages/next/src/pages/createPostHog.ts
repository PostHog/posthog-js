import { isFunction, isObject } from '@posthog/core'
import type { GetServerSidePropsContext } from 'next'
import type { IPostHog } from 'posthog-node'
import { getServerSidePostHog } from './getServerSidePostHog.js'
import { getProjectTokenOption } from '../shared/config.js'
import type { CreatePostHogConfig as AppCreatePostHogConfig } from '../server/createPostHog.js'
import type {
    PagesPostHogContext,
    PostHogDistinctIdResolver as SharedPostHogDistinctIdResolver,
} from '../shared/identity.js'

export type { PagesPostHogContext }

export type PostHogDistinctIdResolver<TCtx extends PagesPostHogContext = PagesPostHogContext> = (
    ctx: TCtx
) => ReturnType<SharedPostHogDistinctIdResolver>

export interface CreatePostHogConfig<TCtx extends PagesPostHogContext = PagesPostHogContext> extends Omit<
    AppCreatePostHogConfig,
    'getDistinctId'
> {
    /** Resolves a trusted distinct ID from the current Pages Router request. */
    getDistinctId?: PostHogDistinctIdResolver<TCtx>
}

export interface PagesCreatePostHogResult<TCtx extends PagesPostHogContext = PagesPostHogContext> {
    /**
     * Returns a PostHog server client scoped to the current request.
     *
     * Pass `ctx` from `getServerSideProps` (`getPostHog(ctx)`) or `(req, res)`
     * from a Pages Router API route (`getPostHog(req, res)`). A `{ req, res }`
     * object is also accepted structurally as a `PagesPostHogContext`. Identity
     * is read from the request; the configured `getDistinctId` resolver receives
     * the context object (`ctx`, or `{ req, res }` when called positionally).
     *
     * Both `req` and `res` are required so `getDistinctId` resolvers always
     * receive non-optional `ctx.req` and `ctx.res` (for example,
     * `getServerSession(ctx.req, ctx.res, authOptions)`).
     */
    getPostHog: [Pick<TCtx, 'req' | 'res'>] extends [TCtx]
        ? {
              (req: TCtx['req'], res: TCtx['res']): Promise<IPostHog>
              (
                  ctx: [GetServerSidePropsContext] extends [TCtx] ? TCtx | GetServerSidePropsContext : TCtx
              ): Promise<IPostHog>
          }
        : (ctx: TCtx) => Promise<IPostHog>
}

function isNonCallableObject(value: unknown): value is Record<string, unknown> {
    return isObject(value) && !isFunction(value)
}

function isPagesPostHogContext(value: unknown): value is PagesPostHogContext {
    return (
        isNonCallableObject(value) &&
        'req' in value &&
        isNonCallableObject(value.req) &&
        'res' in value &&
        isNonCallableObject(value.res)
    )
}

/**
 * Creates the server-side PostHog entry points for your Pages Router app,
 * bound to your configuration — most notably a server-side identity resolver,
 * so events and feature flags are attributed to the authenticated user
 * regardless of the client-provided distinct id, which is spoofable.
 *
 * Define it once in a shared server module and import it everywhere you need
 * server-side PostHog. Call `getPostHog(ctx)` in `getServerSideProps` or
 * `getPostHog(req, res)` in a Pages Router API route (`{ req, res }` is also
 * accepted structurally as a `PagesPostHogContext`). The resolver receives
 * the context object (`ctx`, or `{ req, res }` when called positionally) so
 * it can read the session from the request.
 *
 * For the App Router, import `createPostHog` from `@posthog/next`.
 *
 * @example
 * ```ts
 * // lib/posthog.ts
 * import { createPostHog } from '@posthog/next/pages'
 *
 * export const { getPostHog } = createPostHog({
 *     getDistinctId: async (ctx) => (await getServerSession(ctx.req, ctx.res, authOptions))?.user?.id,
 * })
 *
 * // pages/index.tsx
 * export const getServerSideProps: GetServerSideProps = async (ctx) => {
 *     const posthog = await getPostHog(ctx)
 *     const flags = await posthog.getAllFlagsAndPayloads()
 *     return { props: { posthogBootstrap: flags } }
 * }
 *
 * // pages/api/checkout.ts
 * export default async function handler(req: NextApiRequest, res: NextApiResponse) {
 *     const posthog = await getPostHog(req, res)
 *     posthog.capture({ event: 'checkout_started' })
 *     res.status(200).json({ ok: true })
 * }
 * ```
 */
export function createPostHog<TCtx extends PagesPostHogContext = PagesPostHogContext>(
    config?: CreatePostHogConfig<TCtx>
): PagesCreatePostHogResult<TCtx>
export function createPostHog<TCtx extends PagesPostHogContext = PagesPostHogContext>(
    config?: Omit<CreatePostHogConfig<TCtx>, 'getDistinctId'> & {
        getDistinctId?: (ctx?: TCtx) => ReturnType<SharedPostHogDistinctIdResolver>
    }
): PagesCreatePostHogResult<TCtx>
export function createPostHog(config?: CreatePostHogConfig): PagesCreatePostHogResult
export function createPostHog<TCtx extends PagesPostHogContext = PagesPostHogContext>(
    config: Omit<CreatePostHogConfig<TCtx>, 'getDistinctId'> & {
        getDistinctId?: (ctx?: TCtx) => ReturnType<SharedPostHogDistinctIdResolver>
    } = {}
): PagesCreatePostHogResult<TCtx> {
    const getDistinctId = config.getDistinctId as SharedPostHogDistinctIdResolver<PagesPostHogContext> | undefined

    function getPostHog(req: PagesPostHogContext['req'], res: PagesPostHogContext['res']): Promise<IPostHog>
    function getPostHog(ctx: PagesPostHogContext | GetServerSidePropsContext): Promise<IPostHog>
    async function getPostHog(
        ctxOrReq: PagesPostHogContext | PagesPostHogContext['req'],
        res?: PagesPostHogContext['res']
    ): Promise<IPostHog> {
        let ctx: PagesPostHogContext
        if (isPagesPostHogContext(ctxOrReq)) {
            ctx = ctxOrReq
        } else if (isNonCallableObject(ctxOrReq) && isNonCallableObject(res)) {
            ctx = { req: ctxOrReq as PagesPostHogContext['req'], res }
        } else {
            throw new TypeError(
                '[PostHog Next.js] getPostHog() requires a Pages Router context ({ req, res }) or (req, res).'
            )
        }
        return getServerSidePostHog(ctx, getProjectTokenOption(config), config.options, getDistinctId, config.consent)
    }

    const result: PagesCreatePostHogResult = { getPostHog }
    return result as PagesCreatePostHogResult<TCtx>
}
