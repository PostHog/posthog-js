// @posthog/core is not side-effect free, so its barrel would add unrelated modules to standalone consumers.
/* oxlint-disable posthog-js/no-direct-array-check, posthog-js/no-direct-function-check, posthog-js/no-direct-null-check, posthog-js/no-direct-undefined-check */
import { patch } from './patch'

/**
 * Hostnames that receive the PostHog tracing headers. Keep `boolean` because the earliest
 * browser-only `__add_tracing_headers` preview option shipped as a boolean, where `true` meant
 * "add tracing headers to every request". Arrays may be mutated in place so installed patches see updates.
 */
export type TracingHeadersHostnames = string[] | boolean | undefined

/**
 * Reads the current distinct ID at request time, so headers follow bootstrap, identify(), reset(),
 * or other identity changes without re-patching fetch/XHR. `undefined` omits the distinct ID header.
 */
export type TracingHeadersDistinctIdProvider = () => string | undefined

/** The session and window ids sent with tracing headers. Without a window id, only the session header is sent. */
export interface TracingHeadersSession {
    readonly sessionId: string
    readonly windowId?: string
}

/** Reads the current session at request time; `undefined` omits the session and window headers. */
export type TracingHeadersSessionProvider = () => TracingHeadersSession | undefined

/**
 * Hostnames or origins that may receive a W3C `traceparent` header. The array may be
 * mutated in place on config changes so installed fetch/XHR patches see updates.
 */
export type TraceparentTargets = string[] | undefined

type BrowserWindow = Window & typeof globalThis

const SESSION_ID_HEADER = 'X-POSTHOG-SESSION-ID'
const WINDOW_ID_HEADER = 'X-POSTHOG-WINDOW-ID'
const DISTINCT_ID_HEADER = 'X-POSTHOG-DISTINCT-ID'
const TRACING_HEADERS = [SESSION_ID_HEADER, WINDOW_ID_HEADER, DISTINCT_ID_HEADER]
// W3C Trace Context, https://www.w3.org/TR/trace-context/#traceparent-header
const TRACEPARENT_HEADER = 'traceparent'
const REQUEST_INIT_KEYS = [
    'attributionReporting',
    'body',
    'browsingTopics',
    'cache',
    'credentials',
    'dispatcher',
    'duplex',
    'integrity',
    'keepalive',
    'method',
    'mode',
    'priority',
    'redirect',
    'referrer',
    'referrerPolicy',
    'signal',
    'window',
]

const noop = (): void => {}

const hasOwnProperty = (value: object, property: PropertyKey): boolean =>
    Object.prototype.hasOwnProperty.call(value, property)

const isObjectLike = (value: unknown): value is object =>
    (typeof value === 'object' && value !== null) || typeof value === 'function'

const isRequest = (value: unknown): value is Request =>
    typeof Request !== 'undefined' &&
    (value instanceof Request || Object.prototype.toString.call(value) === '[object Request]')

const getRequestUrl = (win: BrowserWindow, url: URL | RequestInfo): string | undefined => {
    try {
        if (isRequest(url)) {
            return url.url
        }

        // oxlint-disable-next-line compat/compat
        return new URL(url instanceof URL ? url.toString() : String(url), win.location?.href).toString()
    } catch {
        return undefined
    }
}

// RequestInit is a WebIDL dictionary: native fetch reads known keys via property access, including inherited
// and non-enumerable properties. Avoid `{ ...init, headers }`, which can drop body/signal/duplex/etc. Instead,
// overlay only `headers` while forwarding every other lookup to the caller's original init object.
const createFetchInitWithHeaders = (init: RequestInit | undefined, headers: Headers): RequestInit | undefined => {
    if (init === undefined || init === null) {
        return { headers }
    }
    if (!isObjectLike(init)) {
        return undefined
    }

    const originalInit = init as RequestInit & Record<PropertyKey, unknown>

    if (typeof Proxy === 'undefined' || typeof Reflect === 'undefined') {
        // Older browsers without Proxy still get an inherited overlay, which preserves native fetch property lookup.
        const initWithHeaders = Object.create(originalInit) as RequestInit
        Object.defineProperty(initWithHeaders, 'headers', {
            configurable: true,
            enumerable: true,
            value: headers,
            writable: true,
        })
        return initWithHeaders
    }

    const target: RequestInit & Record<PropertyKey, unknown> = { headers }

    return new Proxy(target, {
        get(target, property) {
            if (hasOwnProperty(target, property)) {
                return Reflect.get(target, property)
            }
            return Reflect.get(originalInit, property, originalInit)
        },
        has(target, property) {
            return hasOwnProperty(target, property) || property in originalInit
        },
        ownKeys(target) {
            const keys = new Set<string | symbol>(Reflect.ownKeys(target))
            Reflect.ownKeys(originalInit).forEach((key) => keys.add(key))
            REQUEST_INIT_KEYS.forEach((key) => {
                if (key in originalInit) {
                    keys.add(key)
                }
            })
            return Array.from(keys)
        },
        getOwnPropertyDescriptor(target, property) {
            const targetDescriptor = Reflect.getOwnPropertyDescriptor(target, property)
            if (targetDescriptor) {
                return targetDescriptor
            }
            if (typeof property === 'string' && REQUEST_INIT_KEYS.includes(property) && property in originalInit) {
                return {
                    configurable: true,
                    enumerable: true,
                    get: () => Reflect.get(originalInit, property, originalInit),
                }
            }

            const descriptor = Reflect.getOwnPropertyDescriptor(originalInit, property)
            return descriptor ? { ...descriptor, configurable: true } : undefined
        },
        getPrototypeOf() {
            return Object.getPrototypeOf(originalInit)
        },
    }) as RequestInit
}

const addTracingHeaders = (
    hostnames: TracingHeadersHostnames,
    getDistinctId: TracingHeadersDistinctIdProvider,
    getSession: TracingHeadersSessionProvider | undefined,
    url: string,
    headers: Headers
): boolean => {
    let reqHostname: string
    try {
        // we don't need to support IE11 here
        // oxlint-disable-next-line compat/compat
        reqHostname = new URL(url).hostname
    } catch {
        // If the URL is invalid, we skip adding tracing headers
        return false
    }
    if (!hostnames) {
        return false
    }
    if (Array.isArray(hostnames) && !hostnames.includes(reqHostname)) {
        return false
    }

    // A request carries only the current PostHog IDs, so a header left over from an earlier request (a retry of an
    // instrumented Request, or one captured before opting out) is removed when there is no current value for it.
    let changed = false
    const removeHeader = (name: string): void => {
        if (headers.has(name)) {
            headers.delete(name)
            changed = true
        }
    }
    // The distinct ID is set first so that, when it cannot be, none of the PostHog headers are added.
    const currentDistinctId = getDistinctId()
    if (currentDistinctId) {
        try {
            headers.set(DISTINCT_ID_HEADER, currentDistinctId)
        } catch {
            // A distinct ID can contain characters a header value cannot (for example non-Latin-1 text). Sending
            // only the session headers would stop a server from finding the person another way, such as the cookie.
            TRACING_HEADERS.forEach(removeHeader)
            return changed
        }
        changed = true
    } else {
        removeHeader(DISTINCT_ID_HEADER)
    }
    const session = getSession?.()
    if (session) {
        headers.set(SESSION_ID_HEADER, session.sessionId)
        if (session.windowId) {
            headers.set(WINDOW_ID_HEADER, session.windowId)
        } else {
            // A caller's window id belongs to some other session, so it must not be paired with this one.
            removeHeader(WINDOW_ID_HEADER)
        }
        changed = true
    } else {
        removeHeader(SESSION_ID_HEADER)
        removeHeader(WINDOW_ID_HEADER)
    }
    return changed
}

const randomHex = (win: BrowserWindow, byteLength: number): string => {
    const bytes = new Uint8Array(byteLength)
    const crypto = win.crypto
    if (crypto && typeof crypto.getRandomValues === 'function') {
        crypto.getRandomValues(bytes)
    } else {
        for (let i = 0; i < byteLength; i++) {
            bytes[i] = Math.floor(Math.random() * 256)
        }
    }
    let hex = ''
    for (let i = 0; i < byteLength; i++) {
        const byte = bytes[i] as number
        hex += (byte < 16 ? '0' : '') + byte.toString(16)
    }
    return hex
}

// All-zero trace and span ids are invalid, so regenerate in the (astronomically unlikely) all-zero case.
const randomNonZeroHex = (win: BrowserWindow, byteLength: number): string => {
    let hex = randomHex(win, byteLength)
    while (/^0+$/.test(hex)) {
        hex = randomHex(win, byteLength)
    }
    return hex
}

// OpenTelemetry's XHR instrumentation wraps send() with shimmer (which marks the wrapper `__wrapped`) and injects
// traceparent from inside it through the global propagator. If it wrapped send() before we did, it runs after our
// injection, and XHR appends rather than replaces, so the header would end up with two comma-joined values.
// Leave those requests to it. Its default only propagates to same-origin URLs (cross-origin needs its
// `propagateTraceHeaderCorsUrls`, which we can't read), so we only step aside for same-origin requests and still
// set the header for cross-origin targets it would skip. (If it wraps send() after us, it sets the header first
// and setRequestHeader sees it.)
const isSameOrigin = (win: BrowserWindow, url: string): boolean => {
    try {
        // oxlint-disable-next-line compat/compat
        return new URL(url, win.location.href).origin === win.location.origin
    } catch {
        return false
    }
}

type PatchedFunction = {
    __wrapped?: unknown
    __posthog_layer__?: { next?: unknown }
    __rrweb_layer__?: { next?: unknown }
}

const otelWrapsSendBelow = (win: BrowserWindow, next: unknown): boolean => {
    try {
        let current: unknown = next
        // Other posthog/rrweb patch layers (e.g. session replay network capture) can sit between us and it.
        for (let depth = 0; typeof current === 'function' && depth < 20; depth++) {
            const fn = current as PatchedFunction
            if (fn.__wrapped) {
                const otel = (win as unknown as Record<symbol, { propagation?: unknown } | undefined>)[
                    Symbol.for('opentelemetry.js.api.1')
                ]
                return !!otel?.propagation
            }
            current = (fn.__posthog_layer__ ?? fn.__rrweb_layer__)?.next
        }
        return false
    } catch {
        return false
    }
}

const isTraceparentHeaderName = (name: unknown): boolean => {
    try {
        // Native XHR converts the name with String(), so `new String('traceparent')` is the same header.
        return String(name).toLowerCase() === TRACEPARENT_HEADER
    } catch {
        return false
    }
}

// A fresh trace per request, version 00, sampled flag 01. No client span is recorded, so the parent id
// is a span id that only exists in this header; the server span becomes the root of the stored trace.
const createTraceparent = (win: BrowserWindow): string =>
    `00-${randomNonZeroHex(win, 16)}-${randomNonZeroHex(win, 8)}-01`

const targetOrigin = (target: string): string | undefined => {
    try {
        // oxlint-disable-next-line compat/compat
        return new URL(target).origin
    } catch {
        return undefined
    }
}

/**
 * Targets are matched exactly: entries containing `://` are compared to the request origin
 * (e.g. `https://api.example.com:8443`), anything else to the request hostname (e.g. `api.example.com`).
 */
const isTraceparentTarget = (targets: TraceparentTargets, url: string): boolean => {
    if (!Array.isArray(targets) || targets.length === 0) {
        return false
    }
    let parsed: URL
    try {
        // oxlint-disable-next-line compat/compat
        parsed = new URL(url)
    } catch {
        return false
    }
    for (let i = 0; i < targets.length; i++) {
        const target = targets[i]
        if (typeof target !== 'string') {
            continue
        }
        if (target.indexOf('://') > -1) {
            // Parse the target too, so default ports (`https://api.example.com:443`) and case match URL.origin.
            if (targetOrigin(target) === parsed.origin) {
                return true
            }
        } else if (target.toLowerCase() === parsed.hostname) {
            return true
        }
    }
    return false
}

const addTraceparentHeader = (
    win: BrowserWindow,
    targets: TraceparentTargets,
    url: string,
    headers: Headers
): boolean => {
    // Never overwrite a traceparent the app (or another instrumentation) already set.
    if (headers.has(TRACEPARENT_HEADER) || !isTraceparentTarget(targets, url)) {
        return false
    }
    headers.set(TRACEPARENT_HEADER, createTraceparent(win))
    return true
}

type FetchArgs = [URL | RequestInfo] | [URL | RequestInfo, RequestInit | undefined]

/**
 * Wraps `win.fetch` so matching requests carry the PostHog tracing headers and `traceparent`.
 * Values are read per request. Returns a function that removes the wrapper.
 */
export const patchFetch = (
    win: BrowserWindow | undefined,
    hostnames: TracingHeadersHostnames,
    getDistinctId: TracingHeadersDistinctIdProvider,
    getSession?: TracingHeadersSessionProvider,
    traceparentTargets?: TraceparentTargets
): (() => void) => {
    if (!win) {
        return noop
    }
    // oxlint-disable-next-line typescript/ban-ts-comment
    // @ts-ignore
    return patch(win, 'fetch', (originalFetch: typeof fetch) => {
        return function (this: unknown, url: URL | RequestInfo, init?: RequestInit | undefined) {
            const originalArgs = (arguments.length > 1 ? [url, init] : [url]) as FetchArgs
            let fetchArgs = originalArgs

            try {
                const requestUrl = getRequestUrl(win, url)
                if (requestUrl) {
                    if (isRequest(url)) {
                        // For fetch(Request, init), construct a new Request so init overrides are applied and the
                        // caller's Request is not mutated. For fetch(url, init), avoid this because it exposes string
                        // bodies as ReadableStreams to downstream wrappers in Safari.
                        const req = new Request(url, init)
                        // The new Request has taken the caller's body, so it is sent even when the tracing headers
                        // cannot be prepared. They are matched against its destination, which a `url` property
                        // override cannot change.
                        fetchArgs = [req]
                        try {
                            // Prepared on a copy so a failure part way leaves the request's headers as they were.
                            const tracingHeaders = new Headers(req.headers)
                            if (addTracingHeaders(hostnames, getDistinctId, getSession, req.url, tracingHeaders)) {
                                TRACING_HEADERS.forEach((name) => {
                                    const value = tracingHeaders.get(name)
                                    if (value === null) {
                                        req.headers.delete(name)
                                    } else {
                                        req.headers.set(name, value)
                                    }
                                })
                            }
                        } catch {
                            // Send the request without tracing headers.
                        }
                        addTraceparentHeader(win, traceparentTargets, req.url, req.headers)
                    } else {
                        const headers = new Headers(isObjectLike(init) ? init.headers : undefined)
                        const addedTracingHeaders = addTracingHeaders(
                            hostnames,
                            getDistinctId,
                            getSession,
                            requestUrl,
                            headers
                        )
                        const addedTraceparent = addTraceparentHeader(win, traceparentTargets, requestUrl, headers)
                        if (addedTracingHeaders || addedTraceparent) {
                            const initWithHeaders = createFetchInitWithHeaders(init, headers)
                            if (initWithHeaders) {
                                fetchArgs = [url, initWithHeaders]
                            }
                        }
                    }
                }
            } catch {
                fetchArgs = originalArgs
            }

            return originalFetch.apply(this, fetchArgs)
        }
    })
}

/**
 * Wraps `win.XMLHttpRequest` so matching requests carry the PostHog tracing headers, set after `open()`,
 * and `traceparent`, set in `send()`. Returns a function that removes the wrappers.
 */
export const patchXHR = (
    win: BrowserWindow | undefined,
    hostnames: TracingHeadersHostnames,
    getDistinctId: TracingHeadersDistinctIdProvider,
    getSession?: TracingHeadersSessionProvider,
    traceparentTargets?: TraceparentTargets
): (() => void) => {
    if (!win?.XMLHttpRequest) {
        return noop
    }
    // The app sets its own XHR headers after open(), and setRequestHeader appends rather than replaces,
    // so the request url is remembered in open() and traceparent is only decided and set in send(), against
    // the live target list, unless the app set one in between.
    const pendingTraceparents =
        Array.isArray(traceparentTargets) && typeof WeakMap !== 'undefined'
            ? new WeakMap<XMLHttpRequest, string>()
            : undefined

    const restoreOpen = patch(
        win.XMLHttpRequest.prototype,
        'open',
        // oxlint-disable-next-line typescript/ban-ts-comment
        // @ts-ignore
        (originalOpen: typeof XMLHttpRequest.prototype.open) => {
            return function (
                method: string,
                url: string | URL,
                async = true,
                username?: string | null,
                password?: string | null
            ) {
                // because this function is returned in its actual context `this` _is_ an XMLHttpRequest
                // oxlint-disable-next-line typescript/ban-ts-comment
                // @ts-ignore
                const xhr = this as XMLHttpRequest

                let headers = new Headers()
                const requestUrl = getRequestUrl(win, url)
                if (requestUrl) {
                    try {
                        addTracingHeaders(hostnames, getDistinctId, getSession, requestUrl, headers)
                    } catch {
                        // Do not let tracing header preparation break the host app's XHR.
                        headers = new Headers()
                    }
                }
                if (pendingTraceparents) {
                    pendingTraceparents.delete(xhr)
                    if (requestUrl) {
                        pendingTraceparents.set(xhr, requestUrl)
                    }
                }

                const result = originalOpen.call(xhr, method, url, async, username, password)

                TRACING_HEADERS.forEach((header) => {
                    const value = headers.get(header)
                    if (value) {
                        try {
                            xhr.setRequestHeader(header, value)
                        } catch {
                            // Do not let tracing header injection break the host app's XHR.
                        }
                    }
                })

                return result
            }
        }
    )

    if (!pendingTraceparents) {
        return restoreOpen
    }

    const xhrPrototype = win.XMLHttpRequest.prototype
    const restoreSetRequestHeader = patch(
        xhrPrototype,
        'setRequestHeader',
        // oxlint-disable-next-line typescript/ban-ts-comment
        // @ts-ignore
        (originalSetRequestHeader: typeof XMLHttpRequest.prototype.setRequestHeader) => {
            return function (this: XMLHttpRequest, name: string, value: string) {
                if (isTraceparentHeaderName(name)) {
                    pendingTraceparents.delete(this)
                }
                return originalSetRequestHeader.call(this, name, value)
            }
        }
    )
    const restoreSend = patch(
        xhrPrototype,
        'send',
        // oxlint-disable-next-line typescript/ban-ts-comment
        // @ts-ignore
        (originalSend: typeof XMLHttpRequest.prototype.send) => {
            return function (this: XMLHttpRequest) {
                const requestUrl = pendingTraceparents.get(this)
                if (requestUrl) {
                    pendingTraceparents.delete(this)
                    try {
                        if (
                            isTraceparentTarget(traceparentTargets, requestUrl) &&
                            !(isSameOrigin(win, requestUrl) && otelWrapsSendBelow(win, sendLayer?.next))
                        ) {
                            this.setRequestHeader(TRACEPARENT_HEADER, createTraceparent(win))
                        }
                    } catch {
                        // Do not let traceparent injection break the host app's XHR.
                    }
                }
                // oxlint-disable-next-line prefer-rest-params
                return originalSend.apply(this, arguments as unknown as Parameters<XMLHttpRequest['send']>)
            }
        }
    )

    // patch() hands the wrapper a delegate, so read what sits beneath it from the installed layer.
    let sendLayer: PatchedFunction['__posthog_layer__']
    try {
        sendLayer = (xhrPrototype.send as PatchedFunction | undefined)?.__posthog_layer__
    } catch {
        // A browser shim may expose send through a getter that throws.
    }

    return () => {
        restoreSend()
        restoreSetRequestHeader()
        restoreOpen()
    }
}
