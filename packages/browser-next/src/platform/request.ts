import type { ApiResponse, SendRequestInit } from '@posthog/browser-common'

import type { BrowserFetch, BrowserNavigator } from '../core/types'

export const createFailedResponse = (error?: unknown): ApiResponse => ({
    statusCode: 0,
    error,
})

const toApiResponse = async (response: Response): Promise<ApiResponse> => {
    const text = await response.text()
    let json: unknown

    if (text) {
        try {
            json = JSON.parse(text)
        } catch {
            // The response was not JSON.
        }
    }

    return {
        statusCode: response.status,
        ...(text ? { text } : {}),
        ...(json !== undefined ? { json } : {}),
    }
}

// `location.origin` differs from the document's real origin in `srcdoc` and sandboxed frames, and opaque documents
// (such as `data:` and some `about:blank` frames) report `'null'` for both. In document contexts, check
// `document.domain` rather than the replaceable `globalThis.origin` so a page with a global `var origin = ...` still
// sends its origin (while sandboxed and opaque frames report `""`). Suppress the referrer otherwise so Fetch never
// resolves `"null/"` or overrides a document's `no-referrer` policy.
const getReferrerOptions = (): Pick<RequestInit, 'referrer'> => {
    try {
        const origin = globalThis.location?.origin
        const hasRealOrigin =
            typeof globalThis.document?.domain === 'string'
                ? !!globalThis.document.domain
                : origin === globalThis.origin
        return { referrer: origin && origin !== 'null' && hasRealOrigin ? `${origin}/` : '' }
    } catch {
        return { referrer: '' }
    }
}

/**
 * Sends at most the page's origin as the referrer, never its path or query. Setting `referrer` and not
 * `referrerPolicy` leaves the page's own policy, such as `no-referrer`, in charge of whether it is sent.
 */
export const withOriginReferrer =
    (fetch: BrowserFetch): BrowserFetch =>
    (input, init) =>
        fetch(input, { ...getReferrerOptions(), ...init })

/** The client's share of the browser's 64 KiB keepalive quota at unload, as posthog-js budgets it. */
export const KEEPALIVE_BUDGET_BYTES = Math.floor(64 * 1024 * 0.8)

export type RequestRuntime = [
    hosts: { api: string; flags: string; assets: string; ui: string },
    projectToken: string,
    fetch: BrowserFetch | undefined,
    navigator: BrowserNavigator | undefined,
    /** Keepalive bytes left for unload delivery, shared by analytics and replay as posthog-js shares one pool. */
    keepalive: { remaining: number },
]

export const sendRequest = async (
    runtime: RequestRuntime,
    path: string,
    init: SendRequestInit = {},
    canSend: () => boolean = () => true,
    signal?: AbortSignal
): Promise<ApiResponse> => {
    let url: URL
    let body: string | undefined
    let method: string
    let headers: Record<string, string>

    try {
        if (!path.startsWith('/') || path.startsWith('//') || path.startsWith('/\\')) {
            return createFailedResponse(new Error('Request paths must be relative to a configured PostHog host'))
        }

        const baseUrl = new URL(`${runtime[0][init.target ?? 'api']}/`)
        url = new URL(`.${path}`, baseUrl)
        if (url.origin !== baseUrl.origin) {
            return createFailedResponse(new Error('Request path resolved outside the configured PostHog host'))
        }
        for (const [key, value] of Object.entries(init.query ?? {})) {
            url.searchParams.set(key, value)
        }
        // Extensions cannot replace the host client's authentication token.
        url.searchParams.set('token', runtime[1])
        body = init.body === undefined ? undefined : JSON.stringify(init.body)
        method = init.method ?? (body === undefined ? 'GET' : 'POST')
        headers = { ...init.headers }
    } catch (error) {
        return createFailedResponse(error)
    }

    if (!canSend()) {
        return createFailedResponse(new Error('PostHog requests are disabled'))
    }

    const navigator = runtime[3]
    let beacon: BrowserNavigator['sendBeacon']
    try {
        beacon = navigator?.sendBeacon
    } catch {
        // Fall back to Fetch.
    }
    if (init.transport === 'sendBeacon' && method === 'POST' && beacon) {
        try {
            const data =
                body === undefined || typeof Blob !== 'function' ? body : new Blob([body], { type: 'application/json' })
            if (!canSend()) {
                return createFailedResponse(new Error('PostHog requests are disabled'))
            }
            if (beacon.call(navigator, url.toString(), data)) {
                return { statusCode: 202 }
            }
        } catch {
            // Fall back to Fetch with keepalive.
        }
    }

    const fetch = runtime[2]
    if (!fetch) {
        return createFailedResponse(new Error('Fetch is not available'))
    }

    const controller = typeof globalThis.AbortController === 'function' ? new globalThis.AbortController() : undefined
    const abort = () => controller?.abort(signal?.reason)
    if (controller && signal) {
        if (signal.aborted) {
            abort()
        } else {
            // oxlint-disable-next-line posthog-js/no-add-event-listener
            signal.addEventListener('abort', abort, { once: true })
        }
    }
    const timeout =
        controller && init.timeoutMs ? globalThis.setTimeout(() => controller.abort(), init.timeoutMs) : undefined

    try {
        const requestInit: RequestInit = { method, credentials: 'omit', headers }
        if (body !== undefined) {
            requestInit.body = body
            headers['Content-Type'] ??= 'application/json'
        }
        if (init.transport === 'sendBeacon') {
            requestInit.keepalive = true
        }
        const requestSignal = controller?.signal ?? signal
        if (requestSignal) {
            requestInit.signal = requestSignal
        }
        if (!canSend()) {
            return createFailedResponse(new Error('PostHog requests are disabled'))
        }

        return await toApiResponse(await fetch(url, requestInit))
    } catch (error) {
        return createFailedResponse(error)
    } finally {
        if (controller && signal) {
            signal.removeEventListener('abort', abort)
        }
        if (timeout !== undefined) {
            globalThis.clearTimeout(timeout)
        }
    }
}
