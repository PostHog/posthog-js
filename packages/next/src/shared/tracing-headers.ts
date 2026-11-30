import { isFunction, isArray } from '@posthog/core'
import type { PostHogCookieState } from './cookie.js'
import { cookieStateToProperties } from './cookie.js'

/**
 * Header names used by the PostHog browser SDK's tracing headers feature.
 *
 * When `__add_tracing_headers` is enabled in the browser SDK, these headers
 * are added to outgoing fetch/XHR requests so that server-side code can
 * correlate events back to the browser session.
 */
export const POSTHOG_SESSION_ID_HEADER = 'x-posthog-session-id'
export const POSTHOG_DISTINCT_ID_HEADER = 'x-posthog-distinct-id'
export const POSTHOG_WINDOW_ID_HEADER = 'x-posthog-window-id'

export interface TracingHeaderValues {
    distinctId?: string
    sessionId?: string
    windowId?: string
}

const TRACING_HEADER_MAX_LENGTH = 1000
// Remove C0 controls, DEL, and C1 controls from PostHog tracing IDs only.
// oxlint-disable-next-line no-control-regex
const TRACING_HEADER_CONTROL_CHARS_REGEX = /[\x00-\x1f\x7f-\x9f]/g

function sanitizeHeaderValue(value: string | string[] | null | undefined): string | undefined {
    for (const item of isArray(value) ? value : [value]) {
        if (typeof item !== 'string') {
            continue
        }
        const sanitized = item.replace(TRACING_HEADER_CONTROL_CHARS_REGEX, '').trim()
        if (sanitized) {
            return sanitized.slice(0, TRACING_HEADER_MAX_LENGTH)
        }
    }
    return undefined
}

/**
 * Extracts PostHog tracing header values from request headers.
 *
 * Accepts either a Headers-like object with a `.get()` method (e.g. from
 * `next/headers`) or a plain record (e.g. `ctx.req.headers` in Pages Router).
 */
export function readTracingHeaders(
    headers: { get(name: string): string | null } | Record<string, string | string[] | undefined>
): TracingHeaderValues {
    const getValue = (name: string): string | undefined => {
        if (isFunction((headers as { get: unknown }).get)) {
            return sanitizeHeaderValue((headers as { get(name: string): string | null }).get(name))
        }
        const record = headers as Record<string, string | string[] | undefined>
        if (Object.prototype.hasOwnProperty.call(record, name)) {
            const sanitized = sanitizeHeaderValue(record[name])
            if (sanitized) {
                return sanitized
            }
        }
        const lowerName = name.toLowerCase()
        for (const [key, value] of Object.entries(record)) {
            if (key.toLowerCase() === lowerName) {
                const sanitized = sanitizeHeaderValue(value)
                if (sanitized) {
                    return sanitized
                }
            }
        }
        return undefined
    }

    return {
        distinctId: getValue(POSTHOG_DISTINCT_ID_HEADER),
        sessionId: getValue(POSTHOG_SESSION_ID_HEADER),
        windowId: getValue(POSTHOG_WINDOW_ID_HEADER),
    }
}

/**
 * Builds context data by merging cookie state with tracing headers.
 *
 * Tracing headers take precedence over cookie values for `distinctId` and
 * `sessionId` because they represent the browser's current state and are
 * set per-request by the browser SDK.
 */
export function buildContextData(
    tracing: TracingHeaderValues,
    state: PostHogCookieState | null
): { distinctId: string | undefined; sessionId: string | undefined; properties: Record<string, string> | undefined } {
    const mergedProperties: Record<string, string> = {
        ...cookieStateToProperties(state),
        ...(tracing.sessionId ? { $session_id: tracing.sessionId } : {}),
        ...(tracing.windowId ? { $window_id: tracing.windowId } : {}),
    }
    return {
        distinctId: tracing.distinctId || state?.distinctId,
        sessionId: tracing.sessionId || state?.sessionId,
        properties: Object.keys(mergedProperties).length > 0 ? mergedProperties : undefined,
    }
}
