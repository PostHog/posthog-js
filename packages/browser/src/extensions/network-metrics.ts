import { isFunction, isString } from '@posthog/core'
import { addEventListener } from '@posthog/browser-common/utils/general-utils'
import { convertToURL } from '@posthog/browser-common/utils/request-utils'
import { document, window } from '@posthog/browser-common/utils/globals'
import { createLogger } from '@posthog/browser-common/utils/logger'
import type { PostHog } from '../posthog-core'
import { now, pageWasHidden } from '../utils/now'
import { type ResourceTimingWatch, watchPhases } from '../utils/resource-timing'
import type { MetricAttributes, NetworkMetricsConfig, NetworkMetricsRequest } from '../types'
import { patch } from './replay/rrweb-plugins/patch'

const logger = /* @__PURE__ */ createLogger('[NetworkMetrics]')

const DEFAULT_METRIC_NAME = 'http.client.request.duration'
const PHASE_METRIC_NAME = 'posthog.http.client.phase.duration'

// All-digit segments, or hex/uuid-like segments of 8+ characters that contain a digit.
const isIdLikeSegment = (segment: string): boolean =>
    /^\d+$/.test(segment) || (segment.length >= 8 && /^[0-9a-f-]*\d[0-9a-f-]*$/i.test(segment))

const templatePath = (pathname: string): string =>
    pathname
        .split('/')
        .map((segment) => (isIdLikeSegment(segment) ? ':id' : segment))
        .join('/')

const DEFAULT_PORTS: Record<string, number> = { 'http:': 80, 'https:': 443 }

const KNOWN_HTTP_METHODS = new Set(['CONNECT', 'DELETE', 'GET', 'HEAD', 'OPTIONS', 'PATCH', 'POST', 'PUT', 'TRACE'])

const urlAttributes = (url: HTMLAnchorElement): MetricAttributes => ({
    'server.address':
        url.hostname.startsWith('[') && url.hostname.endsWith(']') ? url.hostname.slice(1, -1) : url.hostname,
    'server.port': Number(url.port) || DEFAULT_PORTS[url.protocol],
    'url.scheme': url.protocol.slice(0, -1),
    'url.template': templatePath(url.pathname),
})

// OTel: a 4xx or 5xx response reports its status as the error type; a request that
// got no response reports the exception name, or `_OTHER` when there is none.
const errorType = (status: number | undefined, failure: unknown): string | undefined => {
    if (status) {
        return status >= 400 ? String(status) : undefined
    }
    return (failure as Error | undefined)?.name || '_OTHER'
}

const methodAttributes = (method: string): MetricAttributes => {
    const original = KNOWN_HTTP_METHODS.has(method) ? method : '_OTHER'
    return {
        'http.request.method': original,
        ...(original === '_OTHER' && method !== original ? { 'http.request.method_original': method } : {}),
    }
}

const networkConfig = (instance: PostHog): NetworkMetricsConfig | undefined => {
    const network = instance.config.metrics?.network
    return network === true ? {} : network || undefined
}

/** A finished request, from the wrappers or from the SDK's own transport. `start` and `end` are `now()` readings. */
export type RequestTiming = NetworkMetricsRequest & {
    start: number
    end: number
    /** 0 or undefined when no response arrived. */
    status?: number
    failure?: unknown
    /** The fetch resolved, so a missing status is an opaque response rather than a failure. */
    fulfilled?: boolean
    /** The page was hidden, or the device slept, while the request was in flight. */
    hidden?: boolean
    /** The request's Resource Timing watch, when `phases` asked for it. */
    watch?: ResourceTimingWatch
}

// A request in flight. `startWall` is `Date.now()` at `start`, to tell when the device slept.
type Observed = NetworkMetricsRequest & Pick<RequestTiming, 'start' | 'watch'> & { startWall: number }

type Finish = (observed: Observed, status: number | undefined, failure?: unknown, fulfilled?: boolean) => void

type IsPostHogXHR = (xhr: XMLHttpRequest) => boolean

// The SDK's transport hands each of its own requests to `record` once network-metrics.js runs.
type OnPostHogRequest = (record: (request: RequestTiming) => void) => void

// A server-sent event stream stays open for as long as the page listens, so its
// duration measures the subscription, not a request. Recording it would pin the
// percentiles of any app with a stream open to the top bucket.
const isEventStream = (contentType: string | null | undefined): boolean =>
    isString(contentType) && contentType.toLowerCase().indexOf('text/event-stream') === 0

const safeContentType = (read: () => string | null | undefined): string | null | undefined => {
    try {
        return read()
    } catch {
        return undefined
    }
}

const observe = (method: unknown, url: unknown): NetworkMetricsRequest => {
    const observedUrl = String(url)
    return {
        method: String(method).toUpperCase(),
        url: convertToURL(observedUrl)?.href || observedUrl,
    }
}

// Called just before the request goes out, so a Resource Timing watch starts before the request does.
const begin = (request: NetworkMetricsRequest, config: NetworkMetricsConfig): Observed => ({
    ...request,
    start: now(),
    startWall: Date.now(),
    watch: watchPhases(config, request),
})

// The config while the wrapper should observe requests, `undefined` once it is stopped or turned off.
type Enabled = () => NetworkMetricsConfig | undefined

// Resource Timing gives every request its start and response end. Same-origin requests, and cross-origin
// ones allowed by `Timing-Allow-Origin`, also get the connection steps; skipped when they took no time,
// such as on a reused connection.
const recordPhases = (
    instance: PostHog,
    entry: PerformanceResourceTiming,
    request: RequestTiming,
    attributes: MetricAttributes
): void => {
    // A responseEnd before startTime, such as 0, would make network time negative.
    if (entry.responseEnd < entry.startTime) {
        return
    }
    const phase = (name: string, from: number, to: number, always?: boolean): void => {
        if (always || (from > 0 && to > from)) {
            instance.metrics?.histogram(PHASE_METRIC_NAME, to - from, {
                unit: 'ms',
                attributes: { ...attributes, 'posthog.phase': name },
            })
        }
    }
    phase('queue', request.start, entry.startTime, true)
    phase('network', entry.startTime, entry.responseEnd, true)
    phase('dns', entry.domainLookupStart, entry.domainLookupEnd)
    phase('connect', entry.connectStart, entry.connectEnd)
    phase('tls', entry.secureConnectionStart, entry.connectEnd)
    phase('ttfb', entry.requestStart, entry.responseStart)
}

const record = (instance: PostHog, config: NetworkMetricsConfig | undefined, request: RequestTiming): void => {
    let onEntry: ((entry: PerformanceResourceTiming) => void) | undefined
    try {
        if (!config) {
            return
        }
        // A status of 0 means no response arrived (fetch's opaque no-cors responses report it too),
        // which the callback contract calls `undefined`. Normalised once here for every transport.
        const status = request.status || undefined
        const durationMs = request.end - request.start
        const url = convertToURL(request.url)
        if (url && url.protocol !== 'http:' && url.protocol !== 'https:') {
            return
        }
        const described: NetworkMetricsRequest = { url: url?.href || request.url, method: request.method }
        const name = isFunction(config.name)
            ? config.name(described)
            : isString(config.name)
              ? config.name
              : DEFAULT_METRIC_NAME
        if (!name) {
            return
        }
        const error = request.fulfilled && !status ? undefined : errorType(status, request.failure)
        const attributes: MetricAttributes = {
            ...methodAttributes(described.method),
            ...(url ? urlAttributes(url) : {}),
            ...(status ? { 'http.response.status_code': status } : {}),
            ...(error ? { 'error.type': error } : {}),
            ...(request.hidden ? { 'posthog.page.hidden': true } : {}),
            ...config.attributes?.(described, { status, durationMs }),
        }
        instance.metrics?.histogram(name, durationMs, { unit: 'ms', attributes })
        // Without a response there is no response end to split at.
        if (status) {
            onEntry = (entry) => recordPhases(instance, entry, request, attributes)
        }
    } catch (e) {
        logger.error('Failed to record network metric', e)
    }
    if (request.watch) {
        if (onEntry) {
            request.watch.take(request.end, onEntry)
        } else {
            request.watch.stop()
        }
    }
}

const noop = (): void => {}

const patchFetch = (enabled: Enabled, finish: Finish): (() => void) => {
    if (!isFunction(window?.fetch)) {
        return noop
    }
    return patch(window as any, 'fetch', (originalFetch: any) => {
        return function (this: unknown, ...args: unknown[]) {
            const config = enabled()
            let observed: Observed | undefined
            if (config) {
                try {
                    const [input, init] = args
                    observed = begin(
                        observe(
                            (init as RequestInit | undefined)?.method ?? (input as Request)?.method ?? 'GET',
                            (input as Request)?.url ?? input
                        ),
                        config
                    )
                } catch (e) {
                    logger.error('Failed to observe fetch', e)
                }
            }
            const result = originalFetch.apply(this, args)
            if (!observed) {
                return result
            }
            const inFlight = observed
            try {
                return result.then(
                    (response: Response) => {
                        if (isEventStream(safeContentType(() => response?.headers?.get('content-type')))) {
                            inFlight.watch?.stop()
                        } else {
                            finish(inFlight, response?.status, undefined, true)
                        }
                        return response
                    },
                    (error: unknown) => {
                        finish(inFlight, undefined, error)
                        throw error
                    }
                )
            } catch (e) {
                logger.error('Failed to observe fetch', e)
                inFlight.watch?.stop()
                return result
            }
        }
    })
}

// Named like the errors a fetch rejects with, so both transports report the same `error.type`.
const XHR_FAILURES: Record<string, string> = { abort: 'AbortError', timeout: 'TimeoutError' }

const patchXHR = (enabled: Enabled, finish: Finish, isPostHogXHR: IsPostHogXHR): (() => void) => {
    const prototype = window?.XMLHttpRequest?.prototype
    if (!prototype) {
        return noop
    }
    const requests = new WeakMap<XMLHttpRequest, NetworkMetricsRequest>()

    const restoreOpen = patch(prototype, 'open', (originalOpen: any) => {
        return function (this: XMLHttpRequest, ...args: unknown[]) {
            try {
                if (!isPostHogXHR(this)) {
                    requests.set(this, observe(args[0], args[1]))
                }
            } catch (e) {
                logger.error('Failed to observe XHR open', e)
            }
            return originalOpen.apply(this, args)
        }
    })
    const restoreSend = patch(prototype, 'send', (originalSend: any) => {
        return function (this: XMLHttpRequest, ...args: unknown[]) {
            let stopObserving: (() => void) | undefined
            try {
                const request = requests.get(this)
                const config = request && enabled()
                if (config) {
                    const observed = begin(request, config)
                    const readIsEventStream = (): boolean =>
                        isEventStream(safeContentType(() => this.getResponseHeader('content-type')))
                    // An aborted, timed-out or failed XHR has its response headers cleared
                    // before loadend, so classify the stream when the headers arrive.
                    let eventStream = false
                    let failure: { name: string } | undefined
                    const onFailure = (event: Event): void => {
                        failure = { name: XHR_FAILURES[event.type] }
                    }
                    const listeners: Record<string, (event: Event) => void> = {
                        readystatechange: () => {
                            if (this.readyState === 2) {
                                eventStream = readIsEventStream()
                            }
                        },
                        abort: onFailure,
                        timeout: onFailure,
                        loadend: () => {
                            removeListeners()
                            if (eventStream || readIsEventStream()) {
                                observed.watch?.stop()
                            } else {
                                finish(observed, this.status, failure)
                            }
                        },
                    }
                    const removeListeners = (): void => {
                        for (const type in listeners) {
                            this.removeEventListener(type, listeners[type])
                        }
                    }
                    stopObserving = () => {
                        removeListeners()
                        observed.watch?.stop()
                    }
                    for (const type in listeners) {
                        addEventListener(this as unknown as Element, type, listeners[type])
                    }
                }
            } catch (e) {
                logger.error('Failed to observe XHR send', e)
            }
            try {
                return originalSend.apply(this, args)
            } catch (e) {
                stopObserving?.()
                throw e
            }
        }
    })

    return () => {
        restoreOpen()
        restoreSend()
    }
}

/**
 * Records a duration histogram for every HTTP or HTTPS `fetch` and
 * `XMLHttpRequest` the page makes, except server-sent event streams
 * (`text/event-stream` responses). Observation only: the
 * wrappers never change the request arguments or its settlement. Fetch returns
 * a derived promise so rejected requests remain observable to the caller and to
 * the browser's unhandled-rejection handling.
 *
 * Each transport is measured to the boundary its API exposes: a `fetch` promise
 * settles when the response headers arrive, and `loadend` fires after the whole
 * XHR response body. Aligning them would mean reading the fetch response body,
 * which an observer must not do.
 *
 * The SDK's own requests never reach the wrappers: its fetch is the one captured
 * at load, and `isPostHogXHR` marks its XHRs. Its transport times them instead and
 * hands them over through `onPostHogRequest`, including those that finished before
 * this code loaded, so each is recorded once. Both come from the core that sends
 * the SDK's requests, because this code loads as its own script and cannot see
 * that core's state. Older cores pass no `onPostHogRequest`.
 *
 * While `metrics.network` is off the wrappers pass every request straight
 * through. The returned function removes them; if another wrapper was layered
 * on top and ours cannot be spliced out, it stays in place as a pass-through.
 */
export const startNetworkMetrics = (
    instance: PostHog,
    isPostHogXHR: IsPostHogXHR,
    onPostHogRequest?: OnPostHogRequest
): (() => void) => {
    let active = true
    let visibilityChangedAt = -Infinity
    const onVisibilityChange = (): void => {
        visibilityChangedAt = now()
    }
    const enabled: Enabled = () => (active ? networkConfig(instance) : undefined)
    const finish: Finish = (observed, status, failure, fulfilled) => {
        const end = now()
        record(instance, enabled(), {
            ...observed,
            end,
            status,
            failure,
            fulfilled,
            hidden: pageWasHidden(visibilityChangedAt, observed.start, observed.startWall, end),
        })
    }
    addEventListener(document, 'visibilitychange', onVisibilityChange)
    const restoreFetch = patchFetch(enabled, finish)
    const restoreXHR = patchXHR(enabled, finish, isPostHogXHR)
    onPostHogRequest?.((request) => record(instance, enabled(), request))
    return () => {
        active = false
        document?.removeEventListener('visibilitychange', onVisibilityChange)
        restoreFetch()
        restoreXHR()
    }
}
