import { isNull, isUndefined } from '@posthog/core'
import type { PostHogConfig } from 'posthog-js'
import type { PostHogOptions } from 'posthog-node'
import { DEFAULT_API_HOST } from './constants.js'

function readEnvProjectToken(): string | undefined {
    try {
        return process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN
    } catch {
        return undefined
    }
}

function readEnvLegacyKey(): string | undefined {
    try {
        return process.env.NEXT_PUBLIC_POSTHOG_KEY
    } catch {
        return undefined
    }
}

function readEnvHost(): string | undefined {
    try {
        return process.env.NEXT_PUBLIC_POSTHOG_HOST
    } catch {
        return undefined
    }
}

/**
 * Configuration for the client-side PostHog provider.
 * Extends the standard posthog-js config.
 */
export type PostHogClientConfig = Partial<PostHogConfig>

/**
 * Configuration for the server-side PostHog client.
 * Extends the standard posthog-node options.
 */
export type PostHogServerConfig = PostHogOptions

export function normalizeConfigValue(value?: unknown): string | undefined {
    const normalizedValue = typeof value === 'string' ? value.trim() : ''
    return normalizedValue || undefined
}

/**
 * Options that accept the project token. `apiKey` is the deprecated name.
 */
export interface ProjectTokenOptions {
    /**
     * Your PostHog project token, which starts with `phc_`.
     * If omitted, reads from `NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN` (falling back to the deprecated `NEXT_PUBLIC_POSTHOG_KEY`).
     */
    projectToken?: string
    /**
     * Your PostHog project token. Ignored when `projectToken` is set.
     *
     * @deprecated Use `projectToken` instead. This will be removed in the next major version.
     */
    apiKey?: string
}

/**
 * Returns the explicitly configured project token, preferring `projectToken`
 * over the deprecated `apiKey`.
 */
export function getProjectTokenOption({ projectToken, apiKey }: ProjectTokenOptions): string | undefined {
    return normalizeConfigValue(projectToken) ?? normalizeConfigValue(apiKey)
}

/**
 * Resolves the PostHog project token from an explicit value, the
 * `NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN` env var, or the legacy
 * `NEXT_PUBLIC_POSTHOG_KEY` env var, in that order.
 *
 * Warns and returns undefined if none is available.
 */
export function resolveProjectToken(projectToken?: unknown, shouldWarn: boolean = true): string | undefined {
    const resolved =
        normalizeConfigValue(projectToken) ??
        normalizeConfigValue(readEnvProjectToken()) ??
        normalizeConfigValue(readEnvLegacyKey())
    if (!resolved && shouldWarn) {
        // oxlint-disable-next-line no-console
        console.warn(
            '[PostHog Next.js] projectToken is required — set NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN or pass projectToken. PostHog will not be initialized'
        )
    }
    return resolved
}

const POSTHOG_CLOUD_UI_HOSTS = new Map<string, string>([
    ['us.i.posthog.com', 'https://us.posthog.com'],
    ['us-assets.i.posthog.com', 'https://us.posthog.com'],
    ['app.posthog.com', 'https://us.posthog.com'],
    ['us.posthog.com', 'https://us.posthog.com'],
    ['eu.i.posthog.com', 'https://eu.posthog.com'],
    ['eu-assets.i.posthog.com', 'https://eu.posthog.com'],
    ['eu.posthog.com', 'https://eu.posthog.com'],
])

export function resolveHost(host?: unknown): string | undefined {
    return normalizeConfigValue(host) ?? normalizeConfigValue(readEnvHost())
}

export function resolveHostOrDefault(host?: unknown): string {
    return resolveHost(host) ?? DEFAULT_API_HOST
}

/**
 * Returns a registered server host only when it is safe to forward to the
 * browser: a valid `http:` or `https:` URL without embedded userinfo credentials.
 */
export function sanitizePublicRegisteredHost(host?: string): string | undefined {
    const normalized = normalizeConfigValue(host)
    if (!normalized) {
        return undefined
    }

    try {
        // oxlint-disable-next-line compat/compat
        const parsed = new URL(normalized)
        if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || parsed.username || parsed.password) {
            return undefined
        }
        return normalized
    } catch {
        return undefined
    }
}

/**
 * Resolves `ui_host` for browser initialization when `api_host` is a relative
 * reverse-proxy path (such as `/ingest`). Explicit `ui_host` always wins.
 */
export function resolveUiHost(
    apiHost: string,
    explicitUiHost?: string | null,
    upstreamHost?: string
): string | undefined {
    if (isNull(explicitUiHost)) {
        return undefined
    }
    const normalizedExplicit = normalizeConfigValue(explicitUiHost)
    if (normalizedExplicit) {
        return normalizedExplicit
    }

    if (!apiHost.startsWith('/') || apiHost.startsWith('//')) {
        return undefined
    }

    const envHost = normalizeConfigValue(readEnvHost())
    const normalizedUpstream = normalizeConfigValue(upstreamHost)
    const candidateHost =
        (envHost && !envHost.startsWith('/') ? envHost : undefined) ??
        (normalizedUpstream && !normalizedUpstream.startsWith('/') ? normalizedUpstream : undefined)
    if (!candidateHost) {
        return undefined
    }

    try {
        // oxlint-disable-next-line compat/compat
        const parsed = new URL(candidateHost)
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
            return undefined
        }
        return POSTHOG_CLOUD_UI_HOSTS.get(parsed.hostname.toLowerCase()) ?? parsed.origin
    } catch {
        return undefined
    }
}

const SECRET_KEY_PREFIXES = ['phx_', 'phs_', 'pha_', 'phr_', 'phh_', 'phe_'] as const

export function isSecretClientProjectToken(projectToken: string): boolean {
    return SECRET_KEY_PREFIXES.some((prefix) => projectToken.startsWith(prefix))
}

/**
 * Validates a resolved client project token without logging its raw value.
 * Returns `false` for secret/backend keys (`phx_`, `phs_`, `pha_`, `phr_`, `phh_`, `phe_`),
 * which must never be sent to browsers.
 */
export function isUsableClientProjectToken(projectToken: string, shouldWarn: boolean = true): boolean {
    if (isSecretClientProjectToken(projectToken)) {
        if (shouldWarn) {
            const prefix = projectToken.slice(0, 4)
            // oxlint-disable-next-line no-console
            console.warn(
                `[PostHog Next.js] projectToken starts with "${prefix}", which is a secret key and must not be used in the browser — PostHog will not be initialized. Revoke this key if it may have been exposed and use your project token ("phc_") instead.`
            )
        }
        return false
    }

    if (!projectToken.startsWith('phc_') && shouldWarn) {
        // oxlint-disable-next-line no-console
        console.warn(
            '[PostHog Next.js] projectToken does not start with "phc_". This may not be a valid PostHog project token.'
        )
    }

    return true
}

/**
 * Next.js-specific defaults for the posthog-js client.
 *
 * These ensure the server can read both identity and consent state from cookies:
 * - `capture_pageview: false` — disables posthog-js automatic pageviews so the
 *   `PostHogPageView` component can handle them without duplicates (mounting
 *   `PostHogPageView` enables `$pageleave` capture unless `capture_pageleave: false`)
 * - `capture_exceptions: true` — enables browser-side unhandled error and
 *   rejection capture by default for Next.js apps
 * - `persistence: 'localStorage+cookie'` — already the posthog-js default, made explicit
 * - `opt_out_capturing_persistence_type: 'cookie'` — writes consent state to a cookie
 *   so middleware/server components can read it (posthog-js default is 'localStorage')
 * - `opt_out_persistence_by_default: true` — when opted out, disables persistence
 *   so posthog-js does not write cookies or localStorage; the middleware
 *   handles deleting the identity cookie separately
 * - `disable_capture_url_hashes: true` — strips URL `#hash` fragments from
 *   automatically captured URLs, matching posthog-js `defaults >= '2026-06-25'`
 *
 * Users can override any of these via the `clientOptions` prop on PostHogProvider
 * or ClientPostHogProvider.
 */
export const NEXTJS_CLIENT_DEFAULTS: Partial<PostHogConfig> = {
    capture_pageview: false,
    capture_exceptions: true,
    persistence: 'localStorage+cookie',
    opt_out_capturing_persistence_type: 'cookie',
    opt_out_persistence_by_default: true,
    disable_capture_url_hashes: true,
}

/**
 * Resolves browser `posthog-js` options by applying `NEXTJS_CLIENT_DEFAULTS`,
 * explicit overrides, `api_host` resolution (falling back to an optional
 * sanitized `upstreamHost` before `DEFAULT_API_HOST`), and automatic `ui_host`
 * derivation for relative reverse-proxy paths.
 */
export function resolveClientOptions(
    clientOptions?: Partial<PostHogConfig>,
    upstreamHost?: string
): Partial<PostHogConfig> {
    const host = resolveHost(clientOptions?.api_host) ?? normalizeConfigValue(upstreamHost) ?? DEFAULT_API_HOST
    const uiHost = resolveUiHost(host, clientOptions?.ui_host, upstreamHost)
    return {
        ...NEXTJS_CLIENT_DEFAULTS,
        ...clientOptions,
        ...(host ? { api_host: host } : {}),
        ...(uiHost ? { ui_host: uiHost } : {}),
    }
}

function hasTracingHeadersConfig(options?: Partial<PostHogConfig>): boolean {
    return (
        !isUndefined(options?.tracing_headers) ||
        !isUndefined(options?.addTracingHeaders) ||
        !isUndefined(options?.__add_tracing_headers)
    )
}

/**
 * Adds the current browser hostname to `tracing_headers` unless the caller
 * already configured tracing headers (including deprecated aliases).
 */
export function withDefaultTracingHeaders(options?: Partial<PostHogConfig>): Partial<PostHogConfig> | undefined {
    if (typeof window === 'undefined' || hasTracingHeadersConfig(options)) {
        return options
    }

    const hostname = window.location?.hostname
    if (!hostname) {
        return options
    }

    return {
        ...options,
        tracing_headers: [hostname],
    }
}
