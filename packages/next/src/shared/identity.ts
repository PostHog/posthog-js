import { isNullish, isNumber, uuidv7 } from '@posthog/core'
import type { GetServerSidePropsContext } from 'next'

/**
 * Generates a random anonymous distinct_id using UUIDv7.
 * Used as a fallback when no PostHog cookie is available.
 */
export function generateAnonymousId(): string {
    return uuidv7()
}

/**
 * Minimal request/response context accepted by `@posthog/next/pages`
 * `createPostHog().getPostHog(...)`.
 *
 * Satisfied by both `GetServerSidePropsContext` and `{ req, res }` from a
 * Pages Router API route (`NextApiRequest`, `NextApiResponse`). Both `req`
 * and `res` are required so `getDistinctId` resolvers always receive
 * non-optional `ctx.req` and `ctx.res` (for example,
 * `getServerSession(ctx.req, ctx.res, authOptions)`).
 */
export type PagesPostHogContext = Pick<GetServerSidePropsContext, 'req' | 'res'>

/**
 * Resolves the distinct id of the user making the current request, from a
 * server-side source of truth (e.g. the app's auth session).
 *
 * In App Router/no-arg `getPostHog()`, called at most once per request with no
 * context argument, so it may read request-scoped state such as
 * `cookies()` / `headers()` or auth helpers like next-auth's `auth()`. For
 * Pages Router, use `PostHogDistinctIdResolver` from `@posthog/next/pages`,
 * which receives `PagesPostHogContext` (`{ req, res }`). Return
 * `null`/`undefined` when there is no authenticated user to fall back to the
 * client-provided identity (PostHog cookie / tracing headers).
 */
export type PostHogDistinctIdResolver = (
    ctx?: GetServerSidePropsContext
) => string | null | undefined | Promise<string | null | undefined>

/**
 * Resolves the distinct id of the user making the current Pages Router request,
 * from a server-side source of truth (e.g. the app's auth session).
 *
 * Called once per `getPostHog(ctx)` or `getPostHog(req, res)` call with a
 * `PagesPostHogContext` (`{ req, res }`), so Pages Router auth helpers such as
 * `getServerSession(ctx.req, ctx.res, ...)` can be used in both
 * `getServerSideProps` and API routes. Return `null`/`undefined` when there is
 * no authenticated user to fall back to the client-provided identity (PostHog
 * cookie / tracing headers).
 */
export type PagesPostHogDistinctIdResolver = (ctx: PagesPostHogContext) => ReturnType<PostHogDistinctIdResolver>

/**
 * Next.js implements redirect()/notFound() and dynamic-rendering bailouts as
 * thrown errors carrying a `digest` marker. They must propagate to the
 * framework, never be swallowed. Checked by digest rather than
 * `unstable_rethrow` because that API doesn't exist across the supported
 * `next >= 13` peer range.
 */
export function isNextControlFlowError(error: unknown): boolean {
    let digest: unknown
    try {
        digest = (error as { digest?: unknown } | null | undefined)?.digest
    } catch {
        return false
    }
    return (
        typeof digest === 'string' &&
        (digest === 'NEXT_NOT_FOUND' ||
            digest === 'NEXT_REDIRECT' ||
            digest.startsWith('NEXT_REDIRECT;') ||
            digest.startsWith('NEXT_HTTP_ERROR_FALLBACK;') ||
            digest === 'DYNAMIC_SERVER_USAGE' ||
            digest === 'BAILOUT_TO_CLIENT_SIDE_RENDERING')
    )
}

/**
 * Runs a distinct id resolver, tolerating failures.
 *
 * Returns undefined for empty/blank/non-string ids (numbers are converted,
 * matching posthog-js `identify()`), and on error warns and returns undefined
 * so identity falls back to the client-provided values — a broken resolver
 * must not break the app's request handling. Next.js control-flow errors
 * (redirect, notFound, dynamic bailouts) are rethrown.
 */
export function resolveServerDistinctId(resolver: PostHogDistinctIdResolver): Promise<string | undefined>
export function resolveServerDistinctId(
    resolver: PagesPostHogDistinctIdResolver,
    ctx: PagesPostHogContext
): Promise<string | undefined>
export async function resolveServerDistinctId(
    resolver: PostHogDistinctIdResolver | PagesPostHogDistinctIdResolver,
    ctx?: PagesPostHogContext
): Promise<string | undefined> {
    try {
        const distinctId = ctx
            ? await (resolver as PagesPostHogDistinctIdResolver)(ctx)
            : await (resolver as PostHogDistinctIdResolver)()
        if (isNullish(distinctId)) {
            return undefined
        }
        if (isNumber(distinctId)) {
            // oxlint-disable-next-line no-console
            console.warn(
                '[PostHog Next.js] getDistinctId returned a number, but it should be a string. It has been converted to a string.'
            )
            return String(distinctId)
        }
        if (typeof distinctId !== 'string') {
            // oxlint-disable-next-line no-console
            console.warn(
                '[PostHog Next.js] getDistinctId returned a non-string value — falling back to client-provided identity'
            )
            return undefined
        }
        const trimmed = distinctId.trim()
        return trimmed !== '' ? trimmed : undefined
    } catch (error) {
        if (isNextControlFlowError(error)) {
            throw error
        }
        // oxlint-disable-next-line no-console
        console.warn('[PostHog Next.js] getDistinctId threw — falling back to client-provided identity', error)
        return undefined
    }
}
