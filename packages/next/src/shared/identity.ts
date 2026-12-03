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
 * In App Router/no-arg `getPostHog()`, called at most once per request with
 * `undefined` context, so it may read request-scoped state such as
 * `cookies()` / `headers()` or auth helpers like next-auth's `auth()`. In
 * Pages Router/`getPostHog(ctx)` (or `getPostHog(req, res)`), called once per
 * call with the provided `PagesPostHogContext` (`GetServerSidePropsContext` or
 * `{ req, res }` from an API route), so Pages Router auth helpers (e.g.
 * `getServerSession(ctx.req, ctx.res, ...)`) can be used. Return
 * `null`/`undefined` when there is no authenticated user
 * to fall back to the client-provided identity (PostHog cookie / tracing
 * headers).
 */
export type PostHogDistinctIdResolver<TCtx extends PagesPostHogContext = GetServerSidePropsContext> = (
    ctx?: TCtx
) => string | null | undefined | Promise<string | null | undefined>

/**
 * Next.js implements redirect()/notFound() and dynamic-rendering bailouts as
 * thrown errors carrying a `digest` marker. They must propagate to the
 * framework, never be swallowed. Checked by digest rather than
 * `unstable_rethrow` because that API doesn't exist across the supported
 * `next >= 13` peer range.
 */
function isNextControlFlowError(error: unknown): boolean {
    const digest = (error as { digest?: unknown } | null | undefined)?.digest
    return (
        typeof digest === 'string' &&
        (digest.startsWith('NEXT_REDIRECT') ||
            digest === 'NEXT_NOT_FOUND' ||
            digest.startsWith('NEXT_HTTP_ERROR_FALLBACK') ||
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
export async function resolveServerDistinctId<TCtx extends PagesPostHogContext = PagesPostHogContext>(
    resolver: PostHogDistinctIdResolver<TCtx>,
    ctx?: TCtx
): Promise<string | undefined> {
    try {
        const distinctId = await resolver(ctx)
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
