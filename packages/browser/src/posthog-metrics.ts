import Config from './config'
import { PostHog } from './posthog-core'
import type { CaptureMetricOptions, HistogramOptions, OtlpMetricsPayload } from './types'
import { PostHogMetrics as CorePostHogMetrics, isUndefined, resolveMetricsConfig } from '@posthog/core'
import type { SendMetricsBatchOutcome } from '@posthog/core'
import { createLogger } from '@posthog/browser-common/utils/logger'
import { document } from '@posthog/browser-common/utils/globals'
import { addEventListener } from '@posthog/browser-common/utils/general-utils'
import { Extension } from './extensions/types'
import { isPostHogXHR } from './request'
import { assignableWindow } from './utils/globals'
import { getExtensionLoader } from './utils/extension-loader'

const METRICS_ENDPOINT = '/i/v1/metrics'
// Safety backstop for a `_send_request` that never calls back — same policy
// as logs: above the request layer's own 60s timeout so a real request
// always settles via its callback first.
const METRICS_SEND_TIMEOUT_MS = 90000
// Every tab of an app writes to the same series, and the backend keeps a
// bounded number of points per series per hour. One export a minute per tab,
// instead of core's 10s, gives six times the headroom with no extra series, and
// folds more requests into each histogram point. A closing tab's partial window
// still goes out through the pagehide `sendBeacon` drain, and a backgrounded
// tab's through the `visibilitychange` flush below, since mobile browsers can
// kill a hidden tab without firing `pagehide`.
const BROWSER_DEFAULT_FLUSH_INTERVAL_MS = 60000

/**
 * The `posthog.metrics` extension: a statsd-style pre-aggregating client.
 *
 * ```ts
 * posthog.metrics.count('orders_created', 1)
 * posthog.metrics.gauge('active_connections', 42)
 * posthog.metrics.histogram('api_latency', 187, { unit: 'ms' })
 * ```
 *
 * Aggregation, series identity, and flush policy live in core's
 * `PostHogMetrics`; this wrapper adapts it to the browser request layer.
 */
export class PostHogMetrics implements Extension {
    private readonly _logger = createLogger('[metrics]')

    private _core: CorePostHogMetrics | undefined
    // The `metrics` config the current `_core` was built from; a change rebuilds it.
    private _resolvedFrom: PostHog['config']['metrics']
    private _stopNetworkMetrics: (() => void) | undefined
    private _networkMetricsLoad: 'loading' | 'failed' | undefined
    private _disposed = false
    private _visibilityListening = false

    constructor(private readonly _instance: PostHog) {}

    // The aggregator builds lazily on the first capture so it sees post-init
    // config; only the network wrappers and the hidden-page drain need to be
    // installed eagerly.
    initialize(): void {
        this.onConfigChange()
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
        }
    }

    // Requests made before network-metrics.js loads are not recorded.
    private _startNetworkMetrics(): void {
        const start = assignableWindow.__PosthogExtensions__?.networkMetrics?.start
        if (start) {
            try {
                this._stopNetworkMetrics = start(this._instance, isPostHogXHR)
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
            this._networkMetricsLoad = 'failed'
            this._logger.warn(
                'metrics.network needs network-metrics.js, which this build cannot load. Use a build with extensions bundled or import posthog-js/dist/network-metrics.'
            )
            return
        }
        this._networkMetricsLoad = 'loading'
        loadExternalDependency(this._instance, 'network-metrics', (error) => {
            if (!assignableWindow.__PosthogExtensions__?.networkMetrics?.start) {
                this._networkMetricsLoad = 'failed'
                this._logger.warn('could not load network-metrics.js, so network requests are not recorded', error)
                return
            }
            this._networkMetricsLoad = undefined
            this.onConfigChange()
        })
    }

    // The extension is constructed before `init` applies config, so build the
    // core lazily and rebuild when `config.metrics` is swapped (e.g. via
    // `set_config`). A rebuild drops the old core's pending window — acceptable
    // for a config swap, which is rare and usually happens at startup.
    // A disposed extension returns no core, so a late capture cannot restart the flush timer.
    private _getCore(): CorePostHogMetrics | undefined {
        if (this._disposed) {
            return undefined
        }
        const metricsConfig = this._instance?.config?.metrics
        if (!this._core || this._resolvedFrom !== metricsConfig) {
            this._core?.reset()
            this._resolvedFrom = metricsConfig
            const resolved = resolveMetricsConfig(metricsConfig)
            if (isUndefined(metricsConfig?.flushIntervalMs)) {
                resolved.flushIntervalMs = BROWSER_DEFAULT_FLUSH_INTERVAL_MS
            }
            this._core = new CorePostHogMetrics(this._createHost(), resolved, this._logger)
        }
        return this._core
    }

    /** Add to a counter — things that only go up. Value defaults to 1. */
    count(name: string, value: number = 1, options?: CaptureMetricOptions): void {
        this._getCore()?.count(name, value, options)
    }

    /** Record the current value of something that goes up and down. */
    gauge(name: string, value: number, options?: CaptureMetricOptions): void {
        this._getCore()?.gauge(name, value, options)
    }

    /** Record one observation of a distribution (latency, payload size). */
    histogram(name: string, value: number, options?: HistogramOptions): void {
        this._getCore()?.histogram(name, value, options)
    }

    /**
     * Sends the aggregated window now. With a transport, the window is
     * drained synchronously — bypassing the flush serializer, which could be
     * awaiting an in-flight send that will never finish during unload — and
     * the payload is handed to that transport in the same tick, so the
     * pagehide `sendBeacon` drain survives the page going away. A drained
     * window is not retried; the page is gone either way.
     */
    flush(transport?: 'XHR' | 'fetch' | 'sendBeacon'): Promise<void> {
        if (!this._core) {
            return Promise.resolve()
        }
        if (transport) {
            const payload = this._core.drainWindow()
            if (payload) {
                void this._sendMetricsBatch(payload, transport)
            }

            return Promise.resolve()
        }
        return this._core.flush().catch((err) => this._logger.error('PostHog metrics flush failed:', err))
    }

    reset(): void {
        this._core?.reset()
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
        this._core?.reset()
    }

    // Host adapter for core's `PostHogMetrics`; structurally checked against
    // `MetricsHost` at the `new CorePostHogMetrics` call.
    private _createHost() {
        const ph = this._instance
        const self = this
        return {
            get isDisabled() {
                return false
            },
            // The browser gates capture through `is_capturing()`.
            get optedOut() {
                return !ph.is_capturing()
            },
            _sendMetricsBatch: (payload: OtlpMetricsPayload) => self._sendMetricsBatch(payload),
            getLibraryId: () => Config.LIB_NAME,
            getLibraryVersion: () => Config.LIB_VERSION,
        }
    }

    private _sendMetricsBatch(
        payload: OtlpMetricsPayload,
        transport?: 'XHR' | 'fetch' | 'sendBeacon'
    ): Promise<SendMetricsBatchOutcome> {
        // oxlint-disable-next-line compat/compat
        return new Promise((resolve) => {
            let settled = false
            const settle = (outcome: SendMetricsBatchOutcome): void => {
                if (settled) {
                    return
                }
                settled = true
                clearTimeout(timer)
                resolve(outcome)
            }

            // Backstop for `_send_request` paths that never call back, so the
            // promise always settles and core's flush can't wedge.
            const timer = setTimeout(
                () => settle({ kind: 'retry-later', error: new Error('metrics request timed out') }),
                METRICS_SEND_TIMEOUT_MS
            )

            this._instance._send_request({
                method: 'POST',
                url: this._metricsUrl(),
                data: payload,
                compression: 'best-available',
                batchKey: 'metrics',
                ...(transport && { transport }),
                // A hidden tab can be frozen before async CompressionStream
                // finishes, so the request would never reach fetch. Metrics
                // payloads are small, so synchronous gzip is cheap.
                ...(document?.visibilityState === 'hidden' && { preferSyncCompression: true }),
                // Notify on the drop paths (not loaded, rate limited) so they retry, not stall.
                fireCallbackOnDrop: true,
                callback: (response) => {
                    const status = response.statusCode
                    if (status >= 200 && status < 300) {
                        settle({ kind: 'ok' })
                    } else if (status === 413) {
                        settle({ kind: 'too-large' })
                    } else if (status === 0 || status === 408 || status === 429 || status >= 500) {
                        // Transient (network / timeout / rate-limit / server error): keep and retry.
                        settle({
                            kind: 'retry-later',
                            error: response.error ?? new Error(`metrics request failed with status ${status}`),
                        })
                    } else {
                        // Client error (4xx): won't succeed on retry, drop.
                        settle({ kind: 'fatal', error: new Error(`metrics request failed with status ${status}`) })
                    }
                },
            })
        })
    }

    private _metricsUrl(): string {
        return (
            this._instance.requestRouter.endpointFor('api', METRICS_ENDPOINT) +
            '?token=' +
            encodeURIComponent(this._instance.config.token)
        )
    }
}
