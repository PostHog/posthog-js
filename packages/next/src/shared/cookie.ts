// Cookie helpers were lifted to `@posthog/core` so all SDKs (posthog-node,
// posthog-js-lite, etc.) can share them. This module re-exports the public
// surface for any internal `@posthog/next` imports — keep using these from
// `./shared/cookie` within next/, or import directly from `@posthog/core`.
import { cookieStoreFromHeader, isArray, isFunction, isUndefined, type CookieStore } from '@posthog/core'

export {
    cookieStateToProperties,
    cookieStoreFromHeader,
    getConsentCookieName,
    getPostHogCookieName,
    isOptedOut,
    parsePostHogCookie,
    readPostHogCookie,
    serializePostHogCookie,
} from '@posthog/core'
export type {
    ConsentConfig,
    ConsentCookieConfig,
    CookieStore,
    CookieStoreFromHeaderOptions,
    PostHogCookieState,
} from '@posthog/core'

function getFallbackEntries(fallbackStore: CookieStore, name: string): ReadonlyArray<{ name?: string; value: string }> {
    if (isFunction(fallbackStore.getAll)) {
        const all = fallbackStore.getAll(name)
        if (isArray(all)) {
            const matching = all.filter((c) => isUndefined(c.name) || c.name === name)
            if (matching.length > 0) {
                return matching
            }
        }
    }
    const single = fallbackStore.get(name)
    return single ? [{ name, value: single.value }] : []
}

/**
 * Mirrors `@edge-runtime/cookies`'s `parseCookie` so `createRequestCookieStore` can tell
 * whether Next.js's `cookies()` / `request.cookies` still holds the unmutated value parsed
 * from the incoming `Cookie` header versus an in-request mutation (`cookies().set()`/`delete()`
 * or `x-middleware-set-cookie`), without misclassifying parser differentials on malformed
 * header segments (such as bare tokens without `=` or invalid `%` sequences).
 */
function parseLastNextCookieValue(cookieHeader: string, targetName: string): string | undefined {
    let value: string | undefined
    for (const pair of cookieHeader.split(/; */)) {
        if (!pair) {
            continue
        }
        const splitAt = pair.indexOf('=')
        if (splitAt === -1) {
            if (pair === targetName) {
                value = 'true'
            }
            continue
        }
        if (pair.slice(0, splitAt) !== targetName) {
            continue
        }
        try {
            value = decodeURIComponent(pair.slice(splitAt + 1))
        } catch {
            // @edge-runtime/cookies skips pairs whose URI decoding throws.
        }
    }
    return value
}

/**
 * Builds a request `CookieStore` that parses the raw `Cookie` header with first-wins
 * precedence (and preserves all duplicates for fail-closed consent checks) while honoring
 * cookies added, updated, or deleted later in the same request on Next.js's cookie store
 * (such as middleware `response.cookies.set`/`delete` or Server Action `cookies().set`/`delete`).
 */
export function createRequestCookieStore(
    cookieHeader: string | null | undefined,
    fallbackStore: CookieStore
): CookieStore {
    if (!cookieHeader) {
        return fallbackStore
    }

    const headerStore = cookieStoreFromHeader(cookieHeader, { duplicatePrecedence: 'first' })
    const isMutatedInRequest = (name: string): boolean => {
        const fallbackCookie = fallbackStore.get(name)
        const expectedFromHeader = parseLastNextCookieValue(cookieHeader, name)
        return fallbackCookie?.value !== expectedFromHeader
    }

    return {
        get(name: string) {
            if (isMutatedInRequest(name)) {
                return fallbackStore.get(name)
            }
            return headerStore.get(name)
        },
        getAll(name: string) {
            if (isMutatedInRequest(name)) {
                return getFallbackEntries(fallbackStore, name)
            }
            return headerStore.getAll?.(name) ?? []
        },
    }
}
