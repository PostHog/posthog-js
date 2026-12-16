import { createDisposable } from '@posthog/browser-common'
import type {
    ApiResponse,
    CaptureOptions as BrowserCommonCaptureOptions,
    CapturedEventInfo,
    Client,
    DeepReadonly,
    Disposable,
    Extension,
    ExtensionToken,
    KeyValueStore,
    Listener,
    SendRequestInit,
    SessionContext,
} from '@posthog/browser-common'
import { FeatureFlagsCommonExtension } from '@posthog/browser-common/extension-tokens'
import { logger } from '@posthog/browser-common/utils/logger'
import { convertToURL } from '@posthog/browser-common/utils/request-utils'
import { getTimezone } from '@posthog/browser-common/utils/timezone'
import { Compression, isFunction, isUndefined, type Logger } from '@posthog/core'

import Config from '../config'
import { DEVICE_ID } from '../constants'
import { AutocaptureExtension, FeatureFlagsExtension, LogsExtension, SurveysExtension } from '../extension-tokens'
import { extendURLParams } from '../request'
import { now } from '../utils/now'
import { type ResourceTimingWatch, watchResourceTiming } from '../utils/resource-timing'
import type { PostHog } from '../posthog-core'
import type {
    CaptureOptions,
    CaptureResult,
    EventName,
    MetricAttributes,
    Properties,
    QueuedRequestWithOptions,
    RemoteConfigResult,
} from '../types'

const FLAGS_REQUEST_DURATION_METRIC = 'posthog.flags.request.duration'
// Finer than the default bounds between 50ms and 5s, where most browser round trips land.
// The edges include 150, 300, 500 and 1000 so p95 can be compared with the status page thresholds.
const FLAGS_REQUEST_DURATION_BOUNDS = [50, 75, 100, 150, 200, 300, 400, 500, 750, 1000, 1500, 2000, 3000, 5000, 10000]
// The three parts below add up to the total. Network time comes from the Resource Timing entry.
const FLAGS_PRE_SEND_DURATION_METRIC = 'posthog.flags.request.pre_send_duration'
const FLAGS_NETWORK_DURATION_METRIC = 'posthog.flags.request.network_duration'
const FLAGS_MAIN_THREAD_DURATION_METRIC = 'posthog.flags.request.main_thread_duration'
// Pre-send and main-thread time are often a few milliseconds, so these bounds add edges below 50ms.
const FLAGS_SPLIT_DURATION_BOUNDS = [5, 10, 25, ...FLAGS_REQUEST_DURATION_BOUNDS]
// Blocked, DNS, connect, first-byte and download time add up to network time. TLS time is part of connect time.
const FLAGS_BLOCKED_DURATION_METRIC = 'posthog.flags.request.blocked_duration'
const FLAGS_DNS_DURATION_METRIC = 'posthog.flags.request.dns_duration'
const FLAGS_CONNECT_DURATION_METRIC = 'posthog.flags.request.connect_duration'
const FLAGS_TLS_DURATION_METRIC = 'posthog.flags.request.tls_duration'
const FLAGS_FIRST_BYTE_DURATION_METRIC = 'posthog.flags.request.first_byte_duration'
const FLAGS_DOWNLOAD_DURATION_METRIC = 'posthog.flags.request.download_duration'

// Returns false when any time is unset or out of order. A cross-origin entry without
// Timing-Allow-Origin reports 0 for every time after the fetch start.
const inOrder = (times: (number | undefined)[]): boolean => {
    for (let i = 0; i < times.length; i++) {
        if (!times[i] || (i > 0 && times[i]! < times[i - 1]!)) {
            return false
        }
    }
    return true
}

// `responseEnd` is the entry's response end, capped at the SDK callback.
const connectionPhases = (
    entry: PerformanceResourceTiming,
    responseEnd: number
): { durations: [string, number][]; attributes: MetricAttributes } | undefined => {
    const {
        startTime,
        domainLookupStart,
        domainLookupEnd,
        connectStart,
        connectEnd,
        secureConnectionStart,
        requestStart,
        responseStart,
    } = entry
    // A service worker can answer the request without the network. Its times then describe the worker.
    if (
        entry.workerStart > 0 ||
        !inOrder([
            startTime,
            domainLookupStart,
            domainLookupEnd,
            connectStart,
            connectEnd,
            requestStart,
            responseStart,
            responseEnd,
        ]) ||
        (secureConnectionStart && !inOrder([connectStart, secureConnectionStart, connectEnd]))
    ) {
        return undefined
    }
    const dns = domainLookupEnd - domainLookupStart
    const connect = connectEnd - connectStart
    const tls: [string, number][] = secureConnectionStart
        ? [[FLAGS_TLS_DURATION_METRIC, connectEnd - secureConnectionStart]]
        : []
    const durations: [string, number][] = [
        [FLAGS_BLOCKED_DURATION_METRIC, requestStart - startTime - dns - connect],
        [FLAGS_DNS_DURATION_METRIC, dns],
        [FLAGS_CONNECT_DURATION_METRIC, connect],
        ...tls,
        [FLAGS_FIRST_BYTE_DURATION_METRIC, responseStart - requestStart],
        [FLAGS_DOWNLOAD_DURATION_METRIC, responseEnd - responseStart],
    ]
    // When the connection started before this fetch, the browser sets every connection time to the fetch start.
    // DNS and connect time are then 0, and any wait for that connection counts as blocked time.
    const attributes: MetricAttributes = { 'posthog.connection.reused': connect === 0 }
    // The ALPN ID, such as `h2`, `h3` or `http/1.1`.
    if (entry.nextHopProtocol) {
        attributes['posthog.connection.protocol'] = entry.nextHopProtocol
    }
    return { durations, attributes }
}

// OTel: a 4xx or 5xx response reports its status as the error type. Without a response,
// the request timed out (an AbortError) or failed for another reason.
const flagsErrorType = (status: number | undefined, error: unknown): string | undefined => {
    if (status) {
        return status >= 400 ? String(status) : undefined
    }
    return (error as Error | undefined)?.name === 'AbortError' ? 'timeout' : '_OTHER'
}

const flagsAttributes = (endpoint: string, response: ApiResponse): MetricAttributes => {
    const status = response.statusCode || undefined
    const attributes: MetricAttributes = {
        'server.address': (convertToURL(endpoint)?.hostname ?? endpoint).replace(/^\[(.*)\]$/, '$1'),
    }
    if (status) {
        attributes['http.response.status_code'] = status
    }
    const errorType = flagsErrorType(status, response.error)
    if (errorType) {
        attributes['error.type'] = errorType
    }
    const timezone = getTimezone()
    if (timezone) {
        attributes['client.timezone'] = timezone
    }
    return attributes
}

class BrowserClientKeyValueStore implements KeyValueStore {
    constructor(private readonly _instance: PostHog) {}

    initialize(): void {}

    get<T = unknown>(key: string): T | undefined
    get<T extends object>(keys: readonly (keyof T & string)[]): Partial<T>
    get(keyOrKeys: string | readonly string[]): unknown {
        const persistence = this._instance.persistence
        if (typeof keyOrKeys === 'string') {
            return persistence?.get_property(keyOrKeys)
        }
        const values: Record<string, unknown> = {}
        for (const key of keyOrKeys) {
            const value = persistence?.get_property(key)
            if (!isUndefined(value)) {
                values[key] = value
            }
        }
        return values
    }

    set(key: string, value: unknown): void
    set(values: Record<string, unknown>): void
    set(properties: string | Record<string, unknown>, value?: unknown): void {
        this._instance.persistence?.register(
            (typeof properties === 'string' ? { [properties]: value } : properties) as Properties
        )
    }

    remove(keyOrKeys: string | readonly string[]): void {
        this._instance.persistence?.unregister(keyOrKeys)
    }
}

const REMOTE_CONFIG_EVENT = 'extensionsRemoteConfig'

/** A capability view of a PostHog instance. The instance owns extension lifecycle. */
export class BrowserClientAdapter implements Client {
    readonly kv: KeyValueStore
    readonly onSession: Listener<string>
    readonly onEvent: Listener<CapturedEventInfo>
    readonly onRemoteConfig: Listener<DeepReadonly<RemoteConfigResult>>

    private readonly _logger: Logger

    constructor(readonly instance: PostHog) {
        this._logger = logger
        this.kv = new BrowserClientKeyValueStore(instance)
        this.onSession = (handler) => {
            return createDisposable(
                this.instance.onSessionId((sessionId) => {
                    try {
                        handler(sessionId)
                    } catch (error) {
                        this._logger.error('Browser extension session listener failed', error)
                    }
                })
            )
        }
        this.onEvent = (handler) => {
            const unsubscribe = this.instance._addCaptureHook((event, payload) => {
                if (!payload) return
                try {
                    handler({
                        event,
                        properties: payload.properties,
                    })
                } catch (error) {
                    this._logger.error('Browser extension event listener failed', error)
                }
            })
            return createDisposable(unsubscribe)
        }
        this.onRemoteConfig = (handler) => {
            const invoke = (result: RemoteConfigResult): void => {
                try {
                    handler(result)
                } catch (error) {
                    this._logger.error('Browser extension remote config listener failed', error)
                }
            }
            const unsubscribe = this.instance._internalEventEmitter.on(REMOTE_CONFIG_EVENT, invoke)
            if (this.instance._lastRemoteConfig) {
                invoke(this.instance._lastRemoteConfig)
            }
            return createDisposable(unsubscribe)
        }
    }

    get logger(): Logger {
        return this._logger
    }

    get distinctId(): string {
        return this.instance.get_distinct_id()
    }

    get anonymousId(): string {
        return (this.instance.get_property(DEVICE_ID) as string | undefined) ?? this.distinctId
    }

    get deviceId(): string | undefined {
        const value = this.instance.get_property(DEVICE_ID)
        return typeof value === 'string' ? value : undefined
    }

    get library(): { name: string; version: string } {
        return { name: Config.LIB_NAME, version: Config.LIB_VERSION }
    }

    get initialPersonProperties(): Record<string, unknown> {
        return (this.instance.persistence?.get_initial_props() ?? {}) as Record<string, unknown>
    }

    get groups(): Record<string, string> {
        return this.instance.getGroups() as Record<string, string>
    }

    get session(): SessionContext {
        try {
            const current = this.instance.sessionManager?.checkAndGetSessionAndWindowId(true)
            return {
                sessionId: current?.sessionId ?? '',
                windowId: current?.windowId ?? '',
                sessionStartTimestamp: current?.sessionStartTimestamp ?? 0,
                lastActivityTimestamp: current?.lastActivityTimestamp ?? 0,
            }
        } catch {
            return { sessionId: '', windowId: '', sessionStartTimestamp: 0, lastActivityTimestamp: 0 }
        }
    }

    get isOptedOut(): boolean {
        return this.instance.has_opted_out_capturing()
    }

    get canCapture(): boolean {
        // Older cores have no is_capturing() or cookieless mode.
        return isFunction(this.instance.is_capturing) ? this.instance.is_capturing() : !this.isOptedOut
    }

    get isRateLimited(): boolean {
        return !!this.instance.rateLimiter?.isClientRateLimited
    }

    get projectToken(): string {
        return this.instance.config.token
    }

    getExtension<T extends Extension>(token: ExtensionToken<T>): T | undefined
    getExtension<T extends Extension = Extension>(name: string): T | undefined
    getExtension<T extends Extension = Extension>(name: string): T | undefined {
        let extension: Extension | undefined
        switch (name) {
            case FeatureFlagsExtension:
            case FeatureFlagsCommonExtension:
                extension = this.instance.featureFlags
                break
            case LogsExtension:
                extension = this.instance.logs
                break
            case SurveysExtension:
                extension = this.instance.surveys
                break
            case AutocaptureExtension:
                extension = this.instance.autocapture
                break
        }
        return extension as T | undefined
    }

    capture(event: string, properties?: Properties | null, options?: BrowserCommonCaptureOptions): boolean {
        if (!options) {
            return this._notRateLimited(this.instance.capture(event as EventName, properties))
        }

        const captureOptions: CaptureOptions = {
            timestamp: options.timestamp,
            uuid: options.uuid,
            $set: options.set as Properties | undefined,
            $set_once: options.setOnce as Properties | undefined,
            ...(options.delivery === 'unload' ? { transport: 'sendBeacon' as const, send_instantly: true } : {}),
            ...(options.delivery === 'immediate' ? { send_instantly: true } : {}),
        }
        return this._notRateLimited(this.instance.capture(event as EventName, properties, captureOptions))
    }

    private _notRateLimited(result: CaptureResult | undefined): boolean {
        // capture() returns undefined for every dropped event. The rate limiter tells a rate limit drop apart from
        // a drop the app chose, for example in before_send.
        return !isUndefined(result) || !this.instance.rateLimiter?.lastEventRateLimited
    }

    registerDynamicEventProperties(producer: () => Record<string, unknown>): Disposable {
        return createDisposable(this.instance._registerExtensionEventProperties(producer))
    }

    async sendRequest(path: string, init: SendRequestInit = {}): Promise<ApiResponse> {
        const target = init.target ?? 'api'
        const pathWithQuery = init.query ? extendURLParams(path, init.query) : path
        const endpoint = this.instance.requestRouter.endpointFor(target, pathWithQuery)
        const isLogsRequest = target === 'api' && path === '/i/v1/logs'
        const requestOptions: QueuedRequestWithOptions = {
            method: init.method,
            url: endpoint,
            data: init.body as QueuedRequestWithOptions['data'],
            headers: init.headers,
            timeout: init.timeoutMs,
            fireCallbackOnDrop: true,
            transport: init.transport,
            compression: init.compression,
            compressionFallback:
                init.target === 'flags' && init.compression === 'best-available' ? Compression.Base64 : undefined,
            timestampMode: init.sentAt,
        }

        if (isLogsRequest) {
            requestOptions.batchKey = 'logs'
        }

        if (init.transport === 'sendBeacon') {
            this.instance._send_request(requestOptions)
            return { statusCode: 202 }
        }

        // oxlint-disable-next-line compat/compat -- The shared Client transport is intentionally awaitable.
        return new Promise((resolve) => {
            requestOptions.callback = resolve
            if (target === 'flags' && this.instance.config.metrics?.flags) {
                let dispatchedAt: number | undefined
                let resourceTiming: ResourceTimingWatch | undefined
                requestOptions.onDispatch = () => {
                    dispatchedAt = now()
                }
                requestOptions.onSend = (url) => {
                    resourceTiming = watchResourceTiming(url)
                }
                requestOptions.callback = (response) => {
                    resolve(response)
                    if (isUndefined(dispatchedAt)) {
                        return
                    }
                    const startedAt = dispatchedAt
                    const completedAt = now()
                    try {
                        const attributes = flagsAttributes(endpoint, response)
                        this._recordFlagsHistogram(
                            FLAGS_REQUEST_DURATION_METRIC,
                            completedAt - startedAt,
                            FLAGS_REQUEST_DURATION_BOUNDS,
                            attributes
                        )
                        // Without a response there is no response end to split at.
                        if (response.statusCode && resourceTiming) {
                            resourceTiming.take(completedAt, (entry) =>
                                this._recordFlagsSplit(entry, startedAt, completedAt, attributes)
                            )
                            return
                        }
                    } catch (e) {
                        logger.error('Failed to record the /flags request timing', e)
                    }
                    resourceTiming?.stop()
                }
            }
            this.instance._send_request(requestOptions)
        })
    }

    private _recordFlagsSplit(
        entry: PerformanceResourceTiming,
        dispatchedAt: number,
        completedAt: number,
        attributes: MetricAttributes
    ): void {
        // A responseEnd before startTime, such as 0, would make network time negative.
        if (entry.responseEnd < entry.startTime) {
            return
        }
        try {
            const responseEnd = Math.min(entry.responseEnd, completedAt)
            this._recordFlagsHistogram(
                FLAGS_PRE_SEND_DURATION_METRIC,
                entry.startTime - dispatchedAt,
                FLAGS_SPLIT_DURATION_BOUNDS,
                attributes
            )
            this._recordFlagsHistogram(
                FLAGS_NETWORK_DURATION_METRIC,
                responseEnd - entry.startTime,
                FLAGS_REQUEST_DURATION_BOUNDS,
                attributes
            )
            this._recordFlagsHistogram(
                FLAGS_MAIN_THREAD_DURATION_METRIC,
                completedAt - responseEnd,
                FLAGS_SPLIT_DURATION_BOUNDS,
                attributes
            )
            const phases = connectionPhases(entry, responseEnd)
            if (phases) {
                const phaseAttributes = { ...attributes, ...phases.attributes }
                for (const [metric, duration] of phases.durations) {
                    this._recordFlagsHistogram(metric, duration, FLAGS_SPLIT_DURATION_BOUNDS, phaseAttributes)
                }
            }
        } catch (e) {
            logger.error('Failed to record the /flags request timing split', e)
        }
    }

    private _recordFlagsHistogram(
        metric: string,
        durationMs: number,
        bounds: number[],
        attributes: MetricAttributes
    ): void {
        // Core passes attributes to `beforeSend` by reference, so each histogram gets its own copy.
        this.instance.metrics?.histogram(metric, durationMs, { unit: 'ms', attributes: { ...attributes }, bounds })
    }
}
