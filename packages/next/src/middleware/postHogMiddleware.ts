import { isFunction } from '@posthog/core'
import { NextResponse } from 'next/server.js'
import type { NextRequest } from 'next/server.js'
import { getPostHogCookieName, readPostHogCookie, serializePostHogCookie, isOptedOut } from '../shared/cookie.js'
import { generateAnonymousId } from '../shared/identity.js'
import {
    getProjectTokenOption,
    isUsableClientProjectToken,
    normalizeConfigValue,
    resolveHost,
    resolveProjectToken,
    type ProjectTokenOptions,
} from '../shared/config.js'
import { COOKIE_MAX_AGE_SECONDS, DEFAULT_API_HOST, DEFAULT_INGEST_PATH } from '../shared/constants.js'

export interface PostHogProxyOptions {
    /** Path prefix to intercept. Default: '/ingest'. */
    pathPrefix?: string
    /** PostHog ingest host to rewrite to. Default: 'https://us.i.posthog.com' */
    host?: string
    /**
     * PostHog static assets host for `/static/*` and `/array/*` requests.
     * Derived automatically for PostHog Cloud hosts (e.g. `us.i.posthog.com` -> `us-assets.i.posthog.com`).
     * Defaults to `host` for self-hosted or custom hosts.
     */
    assetsHost?: string
}

/**
 * Configuration for the PostHog middleware.
 */
export interface PostHogMiddlewareOptions extends ProjectTokenOptions {
    /** Cookie max age in seconds. Default: 365 days. */
    cookieMaxAgeSeconds?: number
    /**
     * An existing response to seed the PostHog cookie on.
     *
     * When provided, the middleware seeds the identity cookie on this response
     * instead of creating a new one via `NextResponse.next()`. This enables
     * composition with other middleware.
     *
     * @example
     * ```ts
     * export default async function middleware(request: NextRequest) {
     *     const response = NextResponse.next()
     *     response.headers.set('x-custom', 'value')
     *     return postHogMiddleware({ response })(request)
     * }
     * ```
     */
    response?: NextResponse
    /**
     * Whether the middleware seeds the anonymous identity cookie on first visit.
     *
     * When `true` (the default), the middleware generates a UUIDv7 anonymous ID
     * and sets the `ph_<key>_posthog` cookie on the first request so that server
     * and client share the same identity from the first render.
     *
     * Set to `false` if you need user consent before setting any cookies. The
     * middleware will not set the cookie and it will only be created by the
     * client SDK.
     */
    seedAnonymousCookie?: boolean
    /**
     * Custom name for the consent cookie.
     * Mirrors the client-side `consent_persistence_name` option.
     */
    consentCookieName?: string
    /**
     * Custom prefix for the consent cookie (appended with the project token).
     * Mirrors the client-side `opt_out_capturing_cookie_prefix` option.
     */
    consentCookiePrefix?: string
    /**
     * Proxy PostHog API requests through your app's domain.
     *
     * When enabled, requests matching the path prefix (default: `/ingest`)
     * are rewritten to the PostHog ingest host, allowing SDK traffic to
     * flow through your app's domain.
     *
     * Set to `true` for defaults, or pass an object to customize the path
     * prefix and/or target host.
     *
     * When using the proxy, set `api_host` to the path prefix (e.g. `/ingest`)
     * in your PostHogProvider options so the client SDK sends requests to
     * your app's domain.
     */
    proxy?: boolean | PostHogProxyOptions
}

interface ResolvedRewriteConfig {
    pathPrefix: string
    apiTarget: URL | null
    assetsTarget: URL | null
    projectToken?: string
}

const ALLOWED_PROXY_METHODS = new Set(['GET', 'POST', 'OPTIONS', 'HEAD'])
const ALLOWED_PROXY_METHODS_HEADER = 'GET, POST, OPTIONS, HEAD'

const POSTHOG_CLOUD_ASSETS_HOSTS: Record<string, string> = {
    'us.i.posthog.com': 'us-assets.i.posthog.com',
    'eu.i.posthog.com': 'eu-assets.i.posthog.com',
    'app.posthog.com': 'us-assets.i.posthog.com',
    'us.posthog.com': 'us-assets.i.posthog.com',
    'eu.posthog.com': 'eu-assets.i.posthog.com',
}

const ALLOWED_PROXY_REQUEST_HEADERS = new Set([
    'accept',
    'accept-encoding',
    'accept-language',
    'access-control-request-headers',
    'access-control-request-method',
    'cache-control',
    'cf-connecting-ip',
    'content-encoding',
    'content-length',
    'content-type',
    'dnt',
    'fastly-client-ip',
    'fly-client-ip',
    'forwarded',
    'if-modified-since',
    'if-none-match',
    'origin',
    'referer',
    'sec-gpc',
    'true-client-ip',
    'user-agent',
    'x-forwarded-for',
    'x-real-ip',
    'x-vercel-forwarded-for',
])

const BEARER_SCHEME_REGEX = /^bearer\s+/i
const POSTHOG_TOKEN_PREFIX_REGEX = /^ph[csx]_/
const ENCODED_PATH_SEPARATOR_REGEX = /%2f|%5c/i

function parseProxyTargetUrl(rawHost: string): URL | null {
    try {
        // oxlint-disable-next-line compat/compat
        const parsed = new URL(rawHost)
        if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || parsed.username || parsed.password) {
            return null
        }
        return parsed
    } catch {
        return null
    }
}

function deriveAssetsTarget(apiTarget: URL, explicitAssetsHost?: string): URL {
    const normalizedAssetsHost = normalizeConfigValue(explicitAssetsHost)
    if (normalizedAssetsHost) {
        const parsed = parseProxyTargetUrl(normalizedAssetsHost)
        if (parsed) {
            return parsed
        }
        // oxlint-disable-next-line no-console
        console.warn('[PostHog Next.js] Invalid proxy.assetsHost — falling back to derived assets host')
    }

    const cloudAssetsHost = POSTHOG_CLOUD_ASSETS_HOSTS[apiTarget.hostname.toLowerCase()]
    if (cloudAssetsHost) {
        const derived = new URL(apiTarget.toString())
        derived.hostname = cloudAssetsHost
        return derived
    }

    return apiTarget
}

function normalizePathPrefix(rawPrefix?: string): string {
    const normalized = normalizeConfigValue(rawPrefix)
    if (!normalized) {
        return DEFAULT_INGEST_PATH
    }
    const withLeadingSlash = normalized.startsWith('/') ? normalized : `/${normalized}`
    const withoutTrailingSlash = withLeadingSlash.replace(/\/+$/, '')
    return withoutTrailingSlash || DEFAULT_INGEST_PATH
}

function resolveProxyConfig(
    proxy: boolean | PostHogProxyOptions | undefined,
    projectToken?: string
): ResolvedRewriteConfig | null {
    if (!proxy) {
        return null
    }
    const options = typeof proxy === 'object' ? proxy : {}
    const pathPrefix = normalizePathPrefix(options.pathPrefix)

    const explicitHost = normalizeConfigValue(options.host)
    let apiTarget: URL | null
    if (explicitHost) {
        apiTarget = parseProxyTargetUrl(explicitHost)
        if (!apiTarget) {
            // oxlint-disable-next-line no-console
            console.warn('[PostHog Next.js] Invalid proxy.host — proxy requests will be rejected')
        }
    } else {
        const envHost = resolveHost()
        if (envHost) {
            apiTarget = parseProxyTargetUrl(envHost)
            if (!apiTarget) {
                // oxlint-disable-next-line no-console
                console.warn(
                    '[PostHog Next.js] NEXT_PUBLIC_POSTHOG_HOST is not an absolute http(s) URL — using default PostHog host for proxy'
                )
                apiTarget = parseProxyTargetUrl(DEFAULT_API_HOST)
            }
        } else {
            apiTarget = parseProxyTargetUrl(DEFAULT_API_HOST)
        }
    }

    const assetsTarget = apiTarget ? deriveAssetsTarget(apiTarget, options.assetsHost) : null
    return { pathPrefix, apiTarget, assetsTarget, projectToken }
}

function isAssetPath(pathname: string): boolean {
    return (
        pathname === '/static' ||
        pathname.startsWith('/static/') ||
        pathname === '/array' ||
        pathname.startsWith('/array/')
    )
}

function isAllowedPostHogAuthHeader(value: string, projectToken?: string): boolean {
    const match = BEARER_SCHEME_REGEX.exec(value)
    if (!match) {
        return false
    }
    const token = value.slice(match[0].length)
    if (POSTHOG_TOKEN_PREFIX_REGEX.test(token)) {
        return true
    }
    return Boolean(projectToken && token === projectToken)
}

function isAllowedProxyHeader(name: string, value: string, isAsset: boolean, projectToken?: string): boolean {
    const lower = name.toLowerCase()
    if (ALLOWED_PROXY_REQUEST_HEADERS.has(lower)) {
        return true
    }
    if (lower.startsWith('posthog-') || lower.startsWith('sec-ch-ua') || lower.startsWith('sec-fetch-')) {
        return true
    }
    if (!isAsset && lower === 'x-conversations-token') {
        return true
    }
    if (!isAsset && lower === 'authorization') {
        return isAllowedPostHogAuthHeader(value, projectToken)
    }
    return false
}

function buildSanitizedProxyHeaders(
    request: NextRequest,
    target: URL,
    isAsset: boolean,
    projectToken?: string
): Headers {
    const sanitized = new Headers()
    const rawHeaders = request.headers
    if (rawHeaders && isFunction(rawHeaders.forEach)) {
        rawHeaders.forEach((value, name) => {
            if (isAllowedProxyHeader(name, value, isAsset, projectToken)) {
                sanitized.set(name, value)
            }
        })
    }
    sanitized.set('host', target.host)
    return sanitized
}

function rewriteToPostHog(request: NextRequest, config: ResolvedRewriteConfig): NextResponse {
    if (request.method && !ALLOWED_PROXY_METHODS.has(request.method.toUpperCase())) {
        return new NextResponse('Method Not Allowed', {
            status: 405,
            headers: { Allow: ALLOWED_PROXY_METHODS_HEADER },
        })
    }

    if (!config.apiTarget) {
        return new NextResponse('Invalid rewrite destination', { status: 400 })
    }

    const pathname = request.nextUrl.pathname.slice(config.pathPrefix.length) || '/'

    if (pathname.startsWith('//') || pathname.includes('\\') || ENCODED_PATH_SEPARATOR_REGEX.test(pathname)) {
        return new NextResponse('Invalid rewrite destination', { status: 400 })
    }

    let normalizedPathname: string
    try {
        // oxlint-disable-next-line compat/compat
        const parsedPath = new URL(pathname, 'https://posthog.invalid')
        if (parsedPath.origin !== 'https://posthog.invalid' || parsedPath.username || parsedPath.password) {
            return new NextResponse('Invalid rewrite destination', { status: 400 })
        }
        normalizedPathname = parsedPath.pathname
    } catch {
        return new NextResponse('Invalid rewrite destination', { status: 400 })
    }

    const isAsset = isAssetPath(normalizedPathname)
    const target = isAsset ? (config.assetsTarget ?? config.apiTarget) : config.apiTarget
    const basePath = target.pathname.replace(/\/+$/, '')
    const joinedPath = `${basePath}${pathname.startsWith('/') ? pathname : `/${pathname}`}`

    let url: URL
    try {
        // oxlint-disable-next-line compat/compat
        url = new URL(joinedPath, target.origin)
    } catch {
        return new NextResponse('Invalid rewrite destination', { status: 400 })
    }

    const escapesBasePath = basePath !== '' && url.pathname !== basePath && !url.pathname.startsWith(`${basePath}/`)
    if (url.origin !== target.origin || url.username || url.password || escapesBasePath) {
        return new NextResponse('Invalid rewrite destination', { status: 400 })
    }

    url.search = request.nextUrl.search
    const headers = buildSanitizedProxyHeaders(request, target, isAsset, config.projectToken)
    return NextResponse.rewrite(url, { request: { headers } })
}

function matchesPathPrefix(pathname: string, pathPrefix: string): boolean {
    return pathname === pathPrefix || pathname.startsWith(`${pathPrefix}/`)
}

/**
 * Creates a Next.js middleware that seeds the PostHog identity cookie
 * on first visit and optionally rewrites API requests to PostHog's
 * ingest host.
 *
 * @example Standalone (simplest — reads the project token from NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN)
 * ```ts
 * // middleware.ts
 * import { postHogMiddleware } from '@posthog/next'
 *
 * export default postHogMiddleware({ proxy: true })
 *
 * export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'] }
 * ```
 *
 * @example Composed with other middleware
 * ```ts
 * import { postHogMiddleware } from '@posthog/next'
 *
 * export default async function middleware(request: NextRequest) {
 *   const response = otherMiddleware(request)
 *   return postHogMiddleware({ proxy: true, response })(request)
 * }
 * ```
 */
export function postHogMiddleware(config: PostHogMiddlewareOptions = {}) {
    const resolvedToken = resolveProjectToken(getProjectTokenOption(config))
    const projectToken = resolvedToken && isUsableClientProjectToken(resolvedToken) ? resolvedToken : undefined
    const proxyConfig = resolveProxyConfig(config.proxy, projectToken)

    return async function middleware(request: NextRequest) {
        // Proxy ingest requests to PostHog's host. These are API calls
        // from the browser SDK and don't need cookie seeding.
        if (proxyConfig && matchesPathPrefix(request.nextUrl.pathname, proxyConfig.pathPrefix)) {
            return rewriteToPostHog(request, proxyConfig)
        }

        const response = config.response ?? NextResponse.next()
        if (!projectToken) {
            return response
        }

        const cookieName = getPostHogCookieName(projectToken)
        const state = readPostHogCookie(request.cookies, projectToken)

        const shouldSeed = config.seedAnonymousCookie ?? true
        const optedOut = isOptedOut(request.cookies, projectToken, {
            opt_out_capturing_by_default: !shouldSeed,
            consent_persistence_name: config.consentCookieName,
            opt_out_capturing_cookie_prefix: config.consentCookiePrefix,
        })

        if (optedOut) {
            if (state || request.cookies.get(cookieName)) {
                response.cookies.delete(cookieName)
            }
            return response
        }

        // Seed the PostHog cookie on first visit so server and client
        // share the same identity from the first render.
        if (!state) {
            const distinctId = generateAnonymousId()
            response.cookies.set(cookieName, serializePostHogCookie(distinctId), {
                path: '/',
                sameSite: 'lax',
                secure: request.nextUrl.protocol === 'https:',
                maxAge: config.cookieMaxAgeSeconds ?? COOKIE_MAX_AGE_SECONDS,
                httpOnly: false,
            })
        }

        return response
    }
}
