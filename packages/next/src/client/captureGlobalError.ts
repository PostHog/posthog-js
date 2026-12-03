'use client'

import { isArray, isUndefined } from '@posthog/core'
import { posthog as posthogJs } from 'posthog-js'
import type { PostHogConfig } from 'posthog-js'
import {
    getProjectTokenOption,
    isUsableClientProjectToken,
    normalizeConfigValue,
    resolveClientOptions,
    resolveProjectToken,
    withDefaultTracingHeaders,
    type ProjectTokenOptions,
} from '../shared/config.js'

export interface CaptureGlobalErrorOptions extends ProjectTokenOptions {
    /**
     * Optional `posthog-js` configuration overrides used if PostHog has not
     * been initialized yet when `captureGlobalError` is called.
     *
     * When `captureGlobalError` initializes `posthog-js` before `<PostHogProvider>`
     * mounts (for example, on a cold-load root-layout crash), these options configure
     * the shared browser singleton for the rest of the page lifecycle —
     * `<PostHogProvider>` will not re-initialize it after `reset()`. Apps that pass
     * custom `clientOptions` to `<PostHogProvider>` — especially consent-gated
     * (`opt_out_capturing_by_default: true`), reverse-proxy (`api_host: '/ingest'`),
     * or privacy/filtering (`property_denylist`, `mask_personal_data_properties`)
     * settings — should share and pass the same `clientOptions` object here.
     */
    clientOptions?: Partial<PostHogConfig>
    /**
     * Additional properties to attach to the captured `$exception` event.
     */
    properties?: Record<string, unknown>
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

function buildGlobalErrorProperties(error: unknown, callerProperties?: unknown): Record<string, unknown> | undefined {
    const digest = getErrorDigest(error)
    const validCallerProperties =
        callerProperties && typeof callerProperties === 'object' && !isArray(callerProperties)
            ? (callerProperties as Record<string, unknown>)
            : undefined

    if (!digest && !validCallerProperties) {
        return undefined
    }

    return {
        ...(digest ? { nextjs_error_digest: digest } : {}),
        ...validCallerProperties,
    }
}

/**
 * Captures a client-side exception from Next.js App Router's `app/global-error.tsx`.
 *
 * When `app/global-error.tsx` renders, Next.js replaces the root `app/layout.tsx`,
 * so `<PostHogProvider>` is not mounted. If `posthog-js` is already initialized
 * in the browser, this helper captures the exception directly; otherwise it
 * initializes the bundled `posthog-js` client with `@posthog/next`'s client
 * defaults before capturing.
 *
 * When `captureGlobalError` initializes `posthog-js` before `<PostHogProvider>`
 * mounts (for example, on a cold-load root-layout crash), the options passed here
 * configure the shared browser singleton for the rest of the page lifecycle —
 * `<PostHogProvider>` will not re-initialize it after `reset()`. Apps that pass
 * custom `clientOptions` to `<PostHogProvider>` — especially consent-gated
 * (`opt_out_capturing_by_default: true`), reverse-proxy (`api_host: '/ingest'`),
 * or privacy/filtering (`property_denylist`, `mask_personal_data_properties`)
 * configurations — should share and pass the same `clientOptions` object to
 * `captureGlobalError(error, { clientOptions })`.
 *
 * Safe to call during SSR (no-ops when `window` is unavailable) and never throws.
 * When `error` carries a Next.js `digest` string, it is attached as
 * `nextjs_error_digest` unless overridden in `options.properties`.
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
 *     // Pass the same `clientOptions` used by `<PostHogProvider>` if you customize
 *     // consent, reverse-proxy (`api_host`), `property_denylist`, or
 *     // `mask_personal_data_properties` settings.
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

        if (!posthogJs.__loaded) {
            const projectToken = resolveProjectToken(getProjectTokenOption(opts ?? {}))
            if (!projectToken || !isUsableClientProjectToken(projectToken)) {
                return
            }

            const clientOptions =
                opts?.clientOptions && typeof opts.clientOptions === 'object' && !isArray(opts.clientOptions)
                    ? opts.clientOptions
                    : undefined
            const resolvedOptions = withDefaultTracingHeaders(resolveClientOptions(clientOptions))
            posthogJs.init(projectToken, resolvedOptions)
        }

        const properties = buildGlobalErrorProperties(error, opts?.properties)
        if (isUndefined(properties)) {
            posthogJs.captureException(error)
        } else {
            posthogJs.captureException(error, properties)
        }
    } catch (captureError) {
        // oxlint-disable-next-line no-console
        console.warn('[PostHog Next.js] Failed to capture global error:', captureError)
    }
}
