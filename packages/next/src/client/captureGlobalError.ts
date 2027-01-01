'use client'

import { isArray, isFunction, isNumber, isUndefined } from '@posthog/core'
import { posthog as posthogJs } from 'posthog-js'
import type { BootstrapConfig, PostHog, PostHogConfig } from 'posthog-js'
import {
    isUsableClientProjectToken,
    normalizeConfigValue,
    resolveClientOptions,
    resolveProjectToken,
    type ProjectTokenOptions,
} from '../shared/config.js'
import { cookieStoreFromHeader, isOptedOut, readPostHogCookie, type PostHogCookieState } from '../shared/cookie.js'

const COLD_PATH_INSTANCE_PREFIX = '__posthog_next_global_error_'
const SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000
const SESSION_MAX_LENGTH_MS = 24 * 60 * 60 * 1000

const COLD_PATH_CLIENT_OVERRIDES: Partial<PostHogConfig> = {
    persistence: 'memory',
    autocapture: false,
    capture_pageview: false,
    capture_pageleave: false,
    capture_exceptions: false,
    capture_performance: false,
    capture_dead_clicks: false,
    enable_heatmaps: false,
    capture_webmcp: false,
    disable_session_recording: true,
    disable_surveys: true,
    disable_conversations: true,
    disable_product_tours: true,
    disable_scroll_properties: true,
    disable_external_dependency_loading: true,
    advanced_disable_flags: true,
    advanced_disable_feature_flags: true,
    opt_in_site_apps: false,
    tracing_headers: [],
    trace_propagation_targets: [],
}

function getActiveCookieSessionId(
    state: PostHogCookieState,
    resolvedOptions: Partial<PostHogConfig>
): string | undefined {
    const { sessionId, sessionLastActivityTimestamp: lastActivity, sessionStartTimestamp: start } = state
    if (!sessionId || isUndefined(lastActivity)) {
        return undefined
    }
    const configuredIdleSeconds = resolvedOptions.session_idle_timeout_seconds
    const idleTimeoutMs =
        isNumber(configuredIdleSeconds) && Number.isFinite(configuredIdleSeconds) && configuredIdleSeconds > 0
            ? configuredIdleSeconds * 1000
            : SESSION_IDLE_TIMEOUT_MS
    const now = Date.now()
    const active =
        Math.abs(now - lastActivity) <= idleTimeoutMs &&
        (isUndefined(start) || Math.abs(now - start) <= SESSION_MAX_LENGTH_MS)
    return active ? sessionId : undefined
}

function readColdPathCookieBootstrap(
    projectToken: string,
    resolvedOptions: Partial<PostHogConfig>
): Partial<BootstrapConfig> | undefined {
    if (resolvedOptions.cookieless_mode === 'always' || typeof document === 'undefined') {
        return undefined
    }

    let rawCookie: string
    try {
        if (typeof document.cookie !== 'string' || !document.cookie) {
            return undefined
        }
        rawCookie = document.cookie
    } catch {
        return undefined
    }

    const cookieStore = cookieStoreFromHeader(rawCookie)
    if (isOptedOut(cookieStore, projectToken, resolvedOptions)) {
        return undefined
    }

    const cookieState = readPostHogCookie(cookieStore, projectToken)
    if (!cookieState) {
        return undefined
    }
    const sessionID = getActiveCookieSessionId(cookieState, resolvedOptions)
    return {
        distinctID: cookieState.distinctId,
        isIdentifiedID: cookieState.isIdentified,
        ...(sessionID ? { sessionID } : {}),
    }
}

function mergeColdPathBootstrap(
    cookieBootstrap: Partial<BootstrapConfig> | undefined,
    configuredBootstrap: unknown
): BootstrapConfig | undefined {
    const validConfigured =
        configuredBootstrap && typeof configuredBootstrap === 'object' && !isArray(configuredBootstrap)
            ? (configuredBootstrap as BootstrapConfig)
            : undefined

    if (!validConfigured) {
        return cookieBootstrap
    }
    if (!cookieBootstrap) {
        return validConfigured
    }

    const configuredDistinctId = normalizeConfigValue(validConfigured.distinctID)
    if (configuredDistinctId && configuredDistinctId !== cookieBootstrap.distinctID) {
        return validConfigured
    }

    const merged: BootstrapConfig = { ...cookieBootstrap }
    for (const [key, value] of Object.entries(validConfigured)) {
        if (!isUndefined(value)) {
            ;(merged as Record<string, unknown>)[key] = value
        }
    }
    return merged
}

function buildColdPathClientOptions(
    clientOptions: Partial<PostHogConfig> | undefined,
    instanceName: string,
    projectToken: string
): Partial<PostHogConfig> {
    const resolved = resolveClientOptions(clientOptions)
    delete resolved.cookie_name
    delete resolved.addTracingHeaders
    delete resolved.__add_tracing_headers
    delete resolved.loaded
    delete resolved.logs
    delete resolved.metrics

    const cookieBootstrap = readColdPathCookieBootstrap(projectToken, resolved)
    const bootstrap = mergeColdPathBootstrap(cookieBootstrap, resolved.bootstrap)

    return {
        ...resolved,
        ...COLD_PATH_CLIENT_OVERRIDES,
        ...(bootstrap ? { bootstrap } : {}),
        persistence_name: instanceName,
    }
}

export interface CaptureGlobalErrorOptions extends Omit<ProjectTokenOptions, 'apiKey'> {
    /**
     * Optional `posthog-js` configuration overrides used on the cold path when
     * the primary `posthog-js` singleton has not been initialized yet.
     *
     * On a cold-load crash before `<PostHogProvider>` mounts, `captureGlobalError`
     * initializes an isolated named `posthog-js` instance with memory-only
     * persistence and non-error features disabled so the primary singleton remains
     * uninitialized for `<PostHogProvider>` after `reset()`. Pass matching
     * `clientOptions` (such as `api_host: '/ingest'`, `opt_out_capturing_by_default: true`,
     * `property_denylist`, or `mask_personal_data_properties`) so the cold-path
     * `$exception` event uses the same proxy, consent, and privacy settings.
     */
    clientOptions?: Partial<PostHogConfig>
    /**
     * Additional properties to attach to the captured `$exception` event.
     */
    properties?: Record<string, unknown>
}

function getColdPathInstanceName(projectToken: string): string {
    return `${COLD_PATH_INSTANCE_PREFIX}${projectToken}`
}

function getExistingColdPathInstance(instanceName: string): PostHog | undefined {
    if (!Object.prototype.hasOwnProperty.call(posthogJs, instanceName)) {
        return undefined
    }
    const candidate = (posthogJs as unknown as Record<string, unknown>)[instanceName]
    if (
        candidate &&
        typeof candidate === 'object' &&
        (candidate as PostHog).__loaded &&
        isFunction((candidate as PostHog).captureException)
    ) {
        return candidate as PostHog
    }
    return undefined
}

function getErrorDigest(error: unknown): string | undefined {
    if (!error || typeof error !== 'object') {
        return undefined
    }
    try {
        return normalizeConfigValue((error as { digest?: unknown }).digest)
    } catch {
        return undefined
    }
}

function buildGlobalErrorProperties(error: unknown, callerProperties?: unknown): Record<string, unknown> {
    const digest = getErrorDigest(error)
    const validCallerProperties =
        callerProperties && typeof callerProperties === 'object' && !isArray(callerProperties)
            ? (callerProperties as Record<string, unknown>)
            : undefined

    const properties: Record<string, unknown> = {
        ...validCallerProperties,
    }
    if (isUndefined(properties.$exception_source)) {
        properties.$exception_source = 'nextjs.global_error'
    }
    if (digest && isUndefined(properties.nextjs_error_digest)) {
        properties.nextjs_error_digest = digest
    }
    return properties
}

/**
 * Captures a client-side exception from Next.js App Router's `app/global-error.tsx`.
 *
 * When `app/global-error.tsx` renders, Next.js replaces the root `app/layout.tsx`,
 * so `<PostHogProvider>` is not mounted. If the primary `posthog-js` singleton is
 * already initialized in the browser (and matches any explicit `projectToken`),
 * this helper captures the exception on it directly. Otherwise, it initializes an
 * isolated named `posthog-js` instance with memory-only persistence (bootstrapping
 * `distinctID` and `sessionID` from an existing PostHog cookie when present) and
 * non-error features disabled (preserving cookie-based consent checks) so
 * `<PostHogProvider>` can still initialize the primary singleton with your app's
 * full configuration after `reset()`.
 *
 * When `<PostHogProvider>` is configured with custom `clientOptions` — such as a
 * reverse proxy (`api_host: '/ingest'`), consent gating
 * (`opt_out_capturing_by_default: true`), or privacy/filtering settings
 * (`property_denylist`, `mask_personal_data_properties`) — pass matching
 * `clientOptions` here so cold-path `$exception` capture applies the same rules.
 * In multi-project apps, pass the explicit `projectToken` matching the active
 * project; when `projectToken` is omitted, it falls back to
 * `NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN` (or legacy `NEXT_PUBLIC_POSTHOG_KEY`),
 * which Next.js inlines into the client bundle.
 *
 * Safe to call during SSR (no-ops when `window` is unavailable) and never throws.
 * Attaches `$exception_source: 'nextjs.global_error'` by default. When `error`
 * carries a Next.js `digest` string (a Server Component error whose message is
 * redacted in production), it is attached as `nextjs_error_digest` so the client
 * event can be correlated with the full server error captured by `onRequestError`.
 * If you already use `onRequestError` and prefer not to capture generic client
 * copies of server errors, guard the call with `if (!error.digest) captureGlobalError(error)`.
 * Both `$exception_source` and `nextjs_error_digest` can be overridden in
 * `options.properties`.
 *
 * @example
 * ```tsx
 * // app/global-error.tsx
 * 'use client'
 *
 * import { useEffect } from 'react'
 * import { captureGlobalError } from '@posthog/next'
 *
 * export default function GlobalError({
 *   error,
 *   reset,
 * }: {
 *   error: Error & { digest?: string }
 *   reset: () => void
 * }) {
 *   useEffect(() => {
 *     // Pass matching `clientOptions` (e.g. `api_host`, `opt_out_capturing_by_default`)
 *     // and explicit `projectToken` in multi-project apps when customized on `<PostHogProvider>`.
 *     captureGlobalError(error)
 *   }, [error])
 *
 *   return (
 *     <html>
 *       <body>
 *         <h2>Something went wrong</h2>
 *         <button onClick={() => reset()}>Try again</button>
 *       </body>
 *     </html>
 *   )
 * }
 * ```
 */
export function captureGlobalError(error: unknown, options?: CaptureGlobalErrorOptions): void {
    if (typeof window === 'undefined') {
        return
    }

    try {
        const opts = options && typeof options === 'object' ? options : undefined
        const explicitToken = normalizeConfigValue(opts?.projectToken)

        let client: PostHog | undefined
        if (explicitToken) {
            if (!isUsableClientProjectToken(explicitToken)) {
                return
            }
            const loadedToken = normalizeConfigValue(posthogJs.config?.token)
            if (posthogJs.__loaded && loadedToken === explicitToken) {
                client = posthogJs
            }
        } else if (posthogJs.__loaded) {
            client = posthogJs
        }

        if (!client) {
            const projectToken = explicitToken ?? resolveProjectToken(undefined)
            if (!projectToken || (!explicitToken && !isUsableClientProjectToken(projectToken))) {
                return
            }

            const instanceName = getColdPathInstanceName(projectToken)
            client = getExistingColdPathInstance(instanceName)

            if (!client) {
                const clientOptions =
                    opts?.clientOptions && typeof opts.clientOptions === 'object' && !isArray(opts.clientOptions)
                        ? opts.clientOptions
                        : undefined
                const resolvedOptions = buildColdPathClientOptions(clientOptions, instanceName, projectToken)
                client = posthogJs.init(projectToken, resolvedOptions, instanceName)
            }
        }

        if (!client || !isFunction(client.captureException)) {
            return
        }

        const properties = buildGlobalErrorProperties(error, opts?.properties)
        client.captureException(error, properties)
    } catch (captureError) {
        // oxlint-disable-next-line no-console
        console.warn('[PostHog Next.js] Failed to capture global error:', captureError)
    }
}
