import { PostHog } from './posthog-core'
import Config from './config'
import type { CaptureMetricOptions, HistogramOptions, MetricSample, RequestResponse } from './types'
import { isArray } from '@posthog/core'
import { createLogger } from '@posthog/browser-common/utils/logger'
import { document } from '@posthog/browser-common/utils/globals'
import { addEventListener } from '@posthog/browser-common/utils/general-utils'
import { Extension } from './extensions/types'
import { isPostHogXHR } from './request'
import { assignableWindow, LazyLoadedMetricsInterface } from './utils/globals'
import { getExtensionLoader } from './utils/extension-loader'
import { now, pageWasHidden } from './utils/now'
import { watchPhases } from './utils/resource-timing'
import type { RequestTiming } from './extensions/network-metrics'

const MAX_PENDING_SAMPLES = 1000

// The SDK's own telemetry exports. Timing them would add a sample to every flush, so flushing would never stop.
const TELEMETRY_EXPORT = /\/i\/v1\/(logs|metrics|traces)\b/

const METRIC_TYPES: MetricType[] = ['count', 'gauge', 'histogram']
type MetricType = MetricSample['type']

// `filtered` marks a sample beforeSend has already run on, so the replay runs it at most once.
type PendingSample = { sample: MetricSample; filtered: boolean }

// A snapshot, so later changes to the caller's objects don't reach the queued sample.
const copySample = ({ type, name, value, unit, attributes, bounds }: MetricSample): MetricSample => ({
    type,
    name,
    value,
    unit,
    attributes: attributes && { ...attributes },
    bounds: isArray(bounds) ? bounds.slice() : bounds,
})

/**
 * The `posthog.metrics` extension: a statsd-style pre-aggregating client.
 *
 * ```ts
 * posthog.metrics.count('orders_created', 1)
 * posthog.metrics.gauge('active_connections', 42)
 * posthog.metrics.histogram('api_latency', 187, { unit: 'ms' })
 * ```
 *
 * The aggregator loads from `metrics.js` on first use. Samples recorded before
 * it arrives wait in a capped queue and are aggregated once it loads.
 */
export class PostHogMetrics implements Extension {
    private readonly _logger = createLogger('[metrics]')

    private _client: LazyLoadedMetricsInterface | undefined
    private _pending: PendingSample[] = []
    private _clientLoad: Promise<void> | undefined
    private _clientUnavailable = false
    private _warnedUnloadable = false
    private _stopNetworkMetrics: (() => void) | undefined
    private _networkMetricsLoad: 'loading' | 'failed' | undefined
    // The SDK's own requests that finished while network-metrics.js loaded, and its recorder once it runs.
    private _requests: RequestTiming[] = []
    private _recordRequest: ((request: RequestTiming) => void) | undefined
    private _visibilityChangedAt = -Infinity
    private _disposed = false
    private _visibilityListening = false

    constructor(private readonly _instance: PostHog) {}

    // Only the network wrappers and the hidden-page drain need to be installed eagerly.
    initialize(): void {
        this.onConfigChange()
        if (this._pending.length) {
            // Samples recorded before init() were checked against the default config, so check them
            // against the real consent and beforeSend before anything loads or sends them. With deferred
            // init, samples recorded after init() but before this run were checked already.
            const pending = this._pending
            this._pending = []
            const capturing = this._instance.is_capturing()
            for (const item of pending) {
                if (item.filtered) {
                    this._pending.push(item)
                } else if (capturing) {
                    const sample = this._runBeforeSend(item.sample)
                    if (sample) {
                        this._pending.push({ sample, filtered: true })
                    }
                }
            }
            if (this._pending.length && !this._getClient()) {
                this._loadClient()
            }
        }
        if (!this._disposed && !this._visibilityListening && document?.addEventListener) {
            addEventListener(document, 'visibilitychange', this._onVisibilityChange)
            this._visibilityListening = true
        }
    }

    // A hidden page may never come back or fire `pagehide` (mobile tab
    // switches, app backgrounding), so send the pending window while we can.
    // This is the normal retryable flush, not the unload drain: the page is
    // usually still alive, so a transient failure keeps the window for the
    // next attempt, and the request carries `request_headers`, which
    // `sendBeacon` cannot.
    private _onVisibilityChange = (): void => {
        this._visibilityChangedAt = now()
        if (document?.visibilityState === 'hidden') {
            void this.flush()
        }
    }

    onConfigChange(): void {
        if (this._disposed) {
            return
        }
        const enabled = !!this._instance.config.metrics?.network
        if (enabled && !this._stopNetworkMetrics) {
            this._startNetworkMetrics()
        } else if (!enabled && this._stopNetworkMetrics) {
            this._stopNetworkMetrics()
            this._stopNetworkMetrics = undefined
            this._recordRequest = undefined
        }
    }

    // The page's requests made before network-metrics.js loads are not recorded. The SDK's own are queued.
    private _startNetworkMetrics(): void {
        const start = assignableWindow.__PosthogExtensions__?.networkMetrics?.start
        if (start) {
            try {
                this._stopNetworkMetrics = start(this._instance, isPostHogXHR, (record) => {
                    this._recordRequest = record
                    const requests = this._requests
                    this._requests = []
                    for (const request of requests) {
                        record(request)
                    }
                })
            } catch (e) {
                this._logger.error('Failed to start network metrics', e)
            }
            return
        }
        if (this._networkMetricsLoad) {
            return
        }
        const loadExternalDependency = this._instance.config.disable_external_dependency_loading
            ? undefined
            : getExtensionLoader(this._instance)
        if (!loadExternalDependency) {
            this._logger.warn(
                'metrics.network needs network-metrics.js, which this build cannot load. Use a build with extensions bundled or import posthog-js/dist/network-metrics.'
            )
            return
        }
        this._networkMetricsLoad = 'loading'
        loadExternalDependency(this._instance, 'network-metrics', (error) => {
            if (!assignableWindow.__PosthogExtensions__?.networkMetrics?.start) {
                this._networkMetricsLoad = 'failed'
                this._dropRequests()
                this._logger.warn('could not load network-metrics.js, so network requests are not recorded', error)
                return
            }
            this._networkMetricsLoad = undefined
            this.onConfigChange()
            // Recorded by now, unless metrics.network was turned off or the network metrics code is too old.
            this._dropRequests()
        })
    }

    private _dropRequests(): void {
        for (const request of this._requests) {
            request.watch?.stop()
        }
        this._requests = []
    }

    /**
     * Times one of the SDK's own requests for `metrics.network`, whose wrappers never see them: the SDK's
     * fetch is the one captured at load, and its XHRs are skipped. The transport calls this just before it
     * sends, and the returned function with the response. A request that finishes while network-metrics.js
     * loads waits in a capped queue, so the first `/flags` request is recorded too.
     */
    _timeRequest(method: string, url: string): ((response: RequestResponse) => void) | undefined {
        const network = this._instance.config.metrics?.network
        if (!network || this._disposed || TELEMETRY_EXPORT.test(url)) {
            return undefined
        }
        const start = now()
        const startWall = Date.now()
        const watch = watchPhases(network === true ? {} : network, { method, url })
        return (response) => {
            const end = now()
            const request: RequestTiming = {
                method,
                url,
                start,
                end,
                status: response.statusCode,
                failure: response.error,
                hidden: pageWasHidden(this._visibilityChangedAt, start, startWall, end),
                watch,
            }
            if (this._recordRequest) {
                this._recordRequest(request)
            } else if (this._networkMetricsLoad === 'loading' && this._requests.length < MAX_PENDING_SAMPLES) {
                this._requests.push(request)
            } else {
                watch?.stop()
            }
        }
    }

    /** Add to a counter — things that only go up. Value defaults to 1. */
    count(name: string, value: number = 1, options?: CaptureMetricOptions): void {
        this._record('count', name, value, options)
    }

    /** Record the current value of something that goes up and down. */
    gauge(name: string, value: number, options?: CaptureMetricOptions): void {
        this._record('gauge', name, value, options)
    }

    /** Record one observation of a distribution (latency, payload size). */
    histogram(name: string, value: number, options?: HistogramOptions): void {
        this._record('histogram', name, value, options)
    }

    /**
     * Sends the aggregated window now. With a transport, the window is
     * drained synchronously — bypassing the flush serializer, which could be
     * awaiting an in-flight send that will never finish during unload — and
     * the payload is handed to that transport in the same tick, so the
     * pagehide `sendBeacon` drain survives the page going away. A drained
     * window is not retried; the page is gone either way. Before `metrics.js`
     * loads, a flush without a transport waits for it; one with a transport
     * has nothing to send.
     */
    flush(transport?: 'XHR' | 'fetch' | 'sendBeacon'): Promise<void> {
        const client = this._getClient()
        if (client) {
            return client.flush(transport)
        }
        if (transport || !this._clientLoad) {
            return Promise.resolve()
        }
        return this._clientLoad.then(() => this._getClient()?.flush())
    }

    reset(): void {
        this._pending = []
        this._client?.reset()
    }

    /**
     * Stops everything this extension installed: the global `fetch` and
     * `XMLHttpRequest` wrappers, and the aggregator's pending window and timer.
     * `shutdown()` calls this after its final flush, so a shut down instance
     * leaves nothing behind in the page.
     */
    dispose(): void {
        this._disposed = true
        document?.removeEventListener?.('visibilitychange', this._onVisibilityChange)
        this._visibilityListening = false
        this._stopNetworkMetrics?.()
        this._stopNetworkMetrics = undefined
        this._recordRequest = undefined
        this._dropRequests()
        this.reset()
    }

    private _record(type: MetricType, name: string, value: number, options: HistogramOptions | undefined): void {
        if (this._disposed) {
            return
        }
        const client = this._getClient()
        if (client) {
            client[type](name, value, options)
            return
        }
        // Consent is checked when the sample is recorded, not when metrics.js arrives,
        // so a later opt-in cannot pick up samples recorded while opted out.
        if (this._clientUnavailable || !this._instance.is_capturing() || this._pending.length >= MAX_PENDING_SAMPLES) {
            return
        }
        const filtered = this._instance.__loaded
        let pending: MetricSample | null
        try {
            pending = copySample({
                type,
                name,
                value,
                unit: options?.unit,
                attributes: options?.attributes,
                bounds: options?.bounds,
            })
            // Likewise for beforeSend: what it rejects or redacts now stays that way, and the replay
            // skips it, so it runs once per sample.
            if (filtered) {
                pending = this._runBeforeSend(pending)
            }
        } catch (e) {
            this._logger.warn(`Dropping metric '${name}': options could not be read`, e)
            return
        }
        if (!pending) {
            return
        }
        this._pending.push({ sample: pending, filtered })
        // Before init() the config (asset host, integrity, external loading) is not known yet.
        if (this._instance.__loaded) {
            this._loadClient()
        }
    }

    private _runBeforeSend(sample: MetricSample): MetricSample | null {
        const beforeSend = this._instance.config.metrics?.beforeSend
        if (!beforeSend) {
            return sample
        }
        let result: MetricSample | null = sample
        for (const fn of isArray(beforeSend) ? beforeSend : [beforeSend]) {
            try {
                result = fn(result)
            } catch (e) {
                this._logger.error('Error in beforeSend function for metric:', e)
                return null
            }
            if (!result) {
                return null
            }
        }
        return METRIC_TYPES.indexOf(result.type) === -1 ? null : copySample(result)
    }

    private _getClient(): LazyLoadedMetricsInterface | undefined {
        if (!this._client && !this._disposed) {
            const createClient = assignableWindow.__PosthogExtensions__?.metrics?.createClient
            if (createClient) {
                try {
                    this._client = createClient(this._instance, {
                        logger: this._logger,
                        sdkInfo: () => ({ name: Config.LIB_NAME, version: Config.LIB_VERSION }),
                    })
                } catch (e) {
                    this._logger.error('Failed to start metrics', e)
                    this._clientUnavailable = true
                    this._pending = []
                }
            }
        }
        // Whoever registers metrics.js first, queued samples go out before any newer one. Before init()
        // they wait for initialize() to check them. A sample beforeSend has not run on yet goes through
        // the client's own consent check and beforeSend.
        if (this._client && this._pending.length && this._instance.__loaded) {
            const pending = this._pending
            this._pending = []
            for (const { sample, filtered } of pending) {
                if (filtered && this._client.recordFiltered) {
                    this._client.recordFiltered(sample)
                } else {
                    this._client[sample.type](sample.name, sample.value, sample)
                }
            }
        }
        return this._client
    }

    private _loadClient(): void {
        if (this._clientLoad || this._clientUnavailable) {
            return
        }
        const loadExternalDependency = this._instance.config.disable_external_dependency_loading
            ? undefined
            : getExtensionLoader(this._instance)
        if (!loadExternalDependency) {
            this._pending = []
            if (!this._warnedUnloadable) {
                this._warnedUnloadable = true
                this._logger.warn(
                    'posthog.metrics needs metrics.js, which this build cannot load. Use a build with extensions bundled or import posthog-js/dist/metrics.'
                )
            }
            return
        }
        // oxlint-disable-next-line compat/compat
        this._clientLoad = new Promise((resolve) => {
            let settled = false
            const onLoaded = (error?: unknown) => {
                if (settled) {
                    return
                }
                settled = true
                try {
                    if (!this._getClient() && !this._disposed) {
                        this._clientUnavailable = true
                        this._pending = []
                        this._logger.warn('could not load metrics.js, so posthog.metrics samples are not sent', error)
                    }
                } finally {
                    resolve()
                }
            }
            try {
                loadExternalDependency(this._instance, 'metrics', onLoaded)
            } catch (e) {
                onLoaded(e)
            }
        })
    }
}
