import Config from '../config'
import type { PostHog } from '../posthog-core'
import type { CaptureMetricOptions, HistogramOptions, MetricSample, OtlpMetricsPayload } from '../types'
import { PostHogMetrics as CorePostHogMetrics, isFunction, isUndefined, resolveMetricsConfig } from '@posthog/core'
import type { SendMetricsBatchOutcome } from '@posthog/core'
import { createLogger } from '@posthog/browser-common/utils/logger'
import { document } from '@posthog/browser-common/utils/globals'
import type { LazyLoadedMetricsInterface, MetricsClientOptions } from '../utils/globals'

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
 * The aggregator and transport behind `posthog.metrics`, loaded from `metrics.js`.
 * Aggregation, series identity, and flush policy live in core's
 * `PostHogMetrics`; this adapts it to the browser request layer.
 */
export class MetricsClient implements LazyLoadedMetricsInterface {
    private readonly _logger
    private readonly _sdkInfo

    private _core: CorePostHogMetrics | undefined
    // The `metrics` config the current `_core` was built from; a change rebuilds it.
    private _resolvedFrom: PostHog['config']['metrics']

    constructor(
        private readonly _instance: PostHog,
        options?: MetricsClientOptions
    ) {
        this._logger = options?.logger ?? createLogger('[metrics]')
        this._sdkInfo = options?.sdkInfo ?? (() => ({ name: Config.LIB_NAME, version: Config.LIB_VERSION }))
    }

    // Rebuilds the core when `config.metrics` is swapped (e.g. via `set_config`).
    // A rebuild drops the old core's pending window — acceptable for a config
    // swap, which is rare and usually happens at startup.
    private _getCore(): CorePostHogMetrics {
        const metricsConfig = this._instance?.config?.metrics
        let core = this._core
        if (!core || this._resolvedFrom !== metricsConfig) {
            core?.reset()
            this._resolvedFrom = metricsConfig
            const resolved = resolveMetricsConfig(metricsConfig)
            if (isUndefined(metricsConfig?.flushIntervalMs)) {
                resolved.flushIntervalMs = BROWSER_DEFAULT_FLUSH_INTERVAL_MS
            }
            core = this._core = new CorePostHogMetrics(this._createHost(), resolved, this._logger)
        }
        return core
    }

    count(name: string, value: number, options?: CaptureMetricOptions): void {
        this._getCore().count(name, value, options)
    }

    gauge(name: string, value: number, options?: CaptureMetricOptions): void {
        this._getCore().gauge(name, value, options)
    }

    histogram(name: string, value: number, options?: HistogramOptions): void {
        this._getCore().histogram(name, value, options)
    }

    recordFiltered(sample: MetricSample): void {
        this._getCore()._captureFiltered(sample)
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
            getLibraryId: () => self._sdkInfo().name,
            getLibraryVersion: () => self._sdkInfo().version,
        }
    }

    private _isConsentBlocked(): boolean {
        if (isFunction(this._instance._canFlushQueue)) {
            return !this._instance._canFlushQueue()
        }
        return !this._instance.is_capturing() && !!this._instance.consent?.isExplicitlyOptedOut?.()
    }

    private _sendMetricsBatch(
        payload: OtlpMetricsPayload,
        transport?: 'XHR' | 'fetch' | 'sendBeacon'
    ): Promise<SendMetricsBatchOutcome> {
        if (this._isConsentBlocked()) {
            this.reset()
            return Promise.resolve({ kind: 'ok' })
        }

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
            const timer = setTimeout(() => {
                if (this._isConsentBlocked()) {
                    this.reset()
                    settle({ kind: 'ok' })
                } else {
                    settle({ kind: 'retry-later', error: new Error('metrics request timed out') })
                }
            }, METRICS_SEND_TIMEOUT_MS)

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
                        if (this._isConsentBlocked()) {
                            this.reset()
                            settle({ kind: 'ok' })
                        } else {
                            // Transient (network / timeout / rate-limit / server error): keep and retry.
                            settle({
                                kind: 'retry-later',
                                error: response.error ?? new Error(`metrics request failed with status ${status}`),
                            })
                        }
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
