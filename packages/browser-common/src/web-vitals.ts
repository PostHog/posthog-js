import type { PostHogConfig, SupportedWebVitalsMetrics } from '@posthog/types'
import { isArray, isBoolean, isNullish, isNumber, isUndefined, isObject, stripUrlHash } from '@posthog/core'

import type { Client, DeepReadonly } from './client'
import type { Disposable } from './disposable'
import type { Extension } from './extension'
import type { RemoteConfigResult } from './types/remote-config'
import { DOM_EVENT_VISIBILITYCHANGE, WEB_VITALS_ALLOWED_METRICS, WEB_VITALS_ENABLED_SERVER_SIDE } from './constants'
import { addEventListener } from './utils/general-utils'
import { continueWith } from './utils/promise-utils'
import { MASKED, maskQueryParams, PERSONAL_DATA_URL_PARAMS } from './utils/url-masking'

export interface WebVitalsReportOpts {
    reportAllChanges?: boolean
    reportSoftNavs?: boolean
}

/**
 * Options only the attribution build understands, so they are passed to attributed
 * observers and never to the observers in the default bundle.
 */
export interface WebVitalsAttributionReportOpts extends WebVitalsReportOpts {
    includeProcessedEventEntries?: boolean
}

export type WebVitalsCallbackFlavor =
    | 'web-vitals'
    | 'web-vitals-with-attribution'
    | 'web-vitals-soft-navs'
    | 'web-vitals-with-attribution-soft-navs'

export type WebVitalsMetricCallbacks = {
    onLCP: WebVitalsMetricCallback
    onCLS: WebVitalsMetricCallback
    onFCP: WebVitalsMetricCallback
    onINP: WebVitalsMetricCallback
}

export type WebVitalsCallbacks = WebVitalsMetricCallbacks & {
    withoutAttribution?: WebVitalsMetricCallbacks
}

export interface WebVitalsAutocaptureOptions {
    getConfig: () => Partial<
        Pick<
            PostHogConfig,
            | 'capture_performance'
            | 'disable_capture_url_hashes'
            | 'mask_personal_data_properties'
            | 'custom_personal_data_properties'
        >
    >
    loadObservers: (getFlavor: () => WebVitalsCallbackFlavor, onLoad: (callbacks: WebVitalsCallbacks) => void) => void
}

// the metric observer registration function from the web-vitals library (onLCP, onCLS, ...).
// it takes the report callback plus an optional ReportOpts (e.g. `reportSoftNavs`).
type WebVitalsMetricCallback = (onReport: (metric: any) => void, opts?: WebVitalsReportOpts) => void

// Read browser globals when used rather than at import, so importing this module touches no browser state.
const getWindow = (): (Window & typeof globalThis) | undefined => (typeof window === 'undefined' ? undefined : window)
const getLocation = (): Location | undefined => (typeof location === 'undefined' ? undefined : location)

export const DEFAULT_FLUSH_TO_CAPTURE_TIMEOUT_MILLISECONDS = 5000
const ONE_MINUTE_IN_MILLIS = 60 * 1000
export const FIFTEEN_MINUTES_IN_MILLIS = 15 * ONE_MINUTE_IN_MILLIS

// Attribute INP and LCP by default. Their attribution names the slow interaction target
// and the load-phase breakdown, which is what makes a slow number diagnosable.
// CLS is excluded because onCLS with attribution holds detached DOM nodes and leaks in
// single-page apps (see the web-vitals-with-attribution entrypoint).
const ALL_WEB_VITALS_METRICS: SupportedWebVitalsMetrics[] = ['CLS', 'FCP', 'INP', 'LCP']
const DEFAULT_WEB_VITALS_ATTRIBUTION_METRICS: SupportedWebVitalsMetrics[] = ['INP', 'LCP']

// web-vitals attribution objects can carry DOM nodes and large PerformanceEntry arrays.
// We keep only these small scalar fields so the captured payload stays bounded.
const WEB_VITALS_ATTRIBUTION_ALLOWLIST = [
    // INP: which element was interacted with, plus the phase breakdown
    'interactionTarget',
    'interactionType',
    'inputDelay',
    'processingDuration',
    'presentationDelay',
    'loadState',
    // LCP: which element rendered, plus the load-phase breakdown
    'target',
    'url',
    'timeToFirstByte',
    'resourceLoadDelay',
    'resourceLoadDuration',
    'elementRenderDelay',
    // CLS: the single largest shift
    'largestShiftTarget',
    'largestShiftTime',
    'largestShiftValue',
    // FCP
    'firstByteToFCP',
]

type WebVitalsEventBuffer = {
    navigationKey: string | undefined
    url: string | undefined
    metrics: any[]
    firstMetricTimestamp: number | undefined
}

export class WebVitalsAutocapture implements Extension {
    readonly name = 'webVitalsAutocapture'
    private _client: Client | undefined
    private _remoteConfigSubscription?: Disposable
    private _disposed = false
    private _enabledServerSide: boolean = false
    private _initialized = false
    private _loadRequests = 0

    private _buffer: WebVitalsEventBuffer = {
        navigationKey: undefined,
        url: undefined,
        metrics: [],
        firstMetricTimestamp: undefined,
    }
    private _delayedFlushTimer: ReturnType<typeof setTimeout> | undefined

    constructor(private readonly _options: WebVitalsAutocaptureOptions) {}

    setup(client: Client): void | Promise<void> {
        if (this._disposed) return

        this._client = client
        const start = () => {
            if (this._disposed) return
            this._enabledServerSide = !!client.kv.get(WEB_VITALS_ENABLED_SERVER_SIDE)
            // Subscribe first so a replayed remote config replaces the saved hint before anything starts.
            const loadRequests = this._loadRequests
            const subscription = client.onRemoteConfig((result) => this.onRemoteConfig(result))
            if (this._disposed) {
                subscription.dispose()
                return
            }
            this._remoteConfigSubscription = subscription
            // The replay may already have started loading.
            if (this._loadRequests === loadRequests) this.startIfEnabled()
        }

        return continueWith(client.kv.initialize(), start)
    }

    dispose(): void {
        if (this._disposed) return
        this._disposed = true
        this._remoteConfigSubscription?.dispose()
        const window = getWindow()
        window?.document.removeEventListener(DOM_EVENT_VISIBILITYCHANGE, this._onVisibilityChange)
        window?.removeEventListener('pagehide', this._onPageHide)
        this._clearBuffer()
        this._client = undefined
    }

    /** Discard metrics that are buffered but not yet captured. */
    clearPendingMetrics(): void {
        this._clearBuffer()
    }

    private get _perfConfig(): PostHogConfig['capture_performance'] {
        return this._options.getConfig().capture_performance
    }

    public get allowedMetrics(): SupportedWebVitalsMetrics[] {
        const clientConfigMetricAllowList: SupportedWebVitalsMetrics[] | undefined = isObject(this._perfConfig)
            ? this._perfConfig?.web_vitals_allowed_metrics
            : undefined
        return !isNullish(clientConfigMetricAllowList)
            ? clientConfigMetricAllowList
            : this._client?.kv.get<SupportedWebVitalsMetrics[]>(WEB_VITALS_ALLOWED_METRICS) || ALL_WEB_VITALS_METRICS
    }

    public get flushToCaptureTimeoutMs(): number {
        const clientConfig: number | undefined = isObject(this._perfConfig)
            ? this._perfConfig.web_vitals_delayed_flush_ms
            : undefined
        return clientConfig || DEFAULT_FLUSH_TO_CAPTURE_TIMEOUT_MILLISECONDS
    }

    // The metrics we capture attribution for. `true` attributes all metrics, `false` none,
    // an array names them explicitly, and the default attributes INP and LCP only.
    public get attributionMetrics(): SupportedWebVitalsMetrics[] {
        const clientConfig = isObject(this._perfConfig) ? this._perfConfig.web_vitals_attribution : undefined
        if (isBoolean(clientConfig)) {
            return clientConfig ? ALL_WEB_VITALS_METRICS : []
        }
        if (isArray(clientConfig)) {
            return clientConfig
        }
        return DEFAULT_WEB_VITALS_ATTRIBUTION_METRICS
    }

    public get useAttribution(): boolean {
        return this.attributionMetrics.length > 0
    }

    public get useSoftNavs(): boolean {
        const clientConfig: boolean | undefined = isObject(this._perfConfig)
            ? this._perfConfig.__preview_web_vitals_soft_navs
            : undefined
        return clientConfig ?? false
    }

    public get _maxAllowedValue(): number {
        const configured =
            isObject(this._perfConfig) && isNumber(this._perfConfig.__web_vitals_max_value)
                ? this._perfConfig.__web_vitals_max_value
                : FIFTEEN_MINUTES_IN_MILLIS
        // you can set to 0 to disable the check or any value over ten seconds
        // 1 milli to 1 minute will be set to 15 minutes, cos that would be a silly low maximum
        return 0 < configured && configured <= ONE_MINUTE_IN_MILLIS ? FIFTEEN_MINUTES_IN_MILLIS : configured
    }

    public get isEnabled(): boolean {
        // Always disable web vitals if we're not on http or https
        const protocol = getLocation()?.protocol
        if (protocol !== 'http:' && protocol !== 'https:') {
            this._client?.logger.info('[Web Vitals] disabled on non-http/https protocols')
            return false
        }

        // Otherwise, check config
        const clientConfig = isObject(this._perfConfig)
            ? this._perfConfig.web_vitals
            : isBoolean(this._perfConfig)
              ? this._perfConfig
              : undefined
        return isBoolean(clientConfig) ? clientConfig : this._enabledServerSide
    }

    public startIfEnabled(): void {
        if (this._client && !this._disposed && this.isEnabled && !this._initialized) {
            this._loadRequests++
            this._client.logger.info('[Web Vitals] enabled, starting...')
            this._options.loadObservers(() => this._callbackFlavor, this._startCapturing)
        }
    }

    public startIfEnabledOrStop(): void {
        if (this.isEnabled) {
            this.startIfEnabled()
        } else {
            this._clearBuffer()
        }
    }

    public onRemoteConfig(result: DeepReadonly<RemoteConfigResult>): void {
        if (!this._client || this._disposed || !result.ok) {
            // Failure behaves like a response without a capturePerformance key.
            return
        }

        const response = result.config
        if (!('capturePerformance' in response)) {
            return
        }

        const webVitalsOptIn = isObject(response.capturePerformance) && !!response.capturePerformance.web_vitals

        const allowedMetrics = isObject(response.capturePerformance)
            ? response.capturePerformance.web_vitals_allowed_metrics
            : undefined

        this._client.kv.set({
            [WEB_VITALS_ENABLED_SERVER_SIDE]: webVitalsOptIn,
            [WEB_VITALS_ALLOWED_METRICS]: allowedMetrics,
        })
        // store this in-memory in case persistence is disabled
        this._enabledServerSide = webVitalsOptIn

        this.startIfEnabled()
    }

    private get _callbackFlavor(): WebVitalsCallbackFlavor {
        return this.useSoftNavs
            ? this.useAttribution
                ? 'web-vitals-with-attribution-soft-navs'
                : 'web-vitals-soft-navs'
            : this.useAttribution
              ? 'web-vitals-with-attribution'
              : 'web-vitals'
    }

    private _maskedURL(url?: string): string | undefined {
        const href = url || getWindow()?.location.href
        if (!href) {
            this._client?.logger.error('[Web Vitals] Could not determine current URL')
            return undefined
        }

        const config = this._options.getConfig()
        const urlWithoutHash = config.disable_capture_url_hashes ? stripUrlHash(href) : href

        // mask url query params
        const maskPersonalDataProperties = config.mask_personal_data_properties
        const customPersonalDataProperties = config.custom_personal_data_properties

        const paramsToMask = maskPersonalDataProperties
            ? [...PERSONAL_DATA_URL_PARAMS, ...(customPersonalDataProperties || [])]
            : []

        return maskQueryParams(urlWithoutHash, paramsToMask, MASKED)
    }

    private _clearBuffer(): void {
        clearTimeout(this._delayedFlushTimer)
        this._delayedFlushTimer = undefined
        this._buffer = { navigationKey: undefined, url: undefined, metrics: [], firstMetricTimestamp: undefined }
    }

    private _flushToCapture = (onPageHide = false) => {
        const buffer = this._buffer
        this._clearBuffer()
        if (buffer.metrics.length === 0) {
            return
        }

        this._client?.capture(
            '$web_vitals',
            {
                $current_url: buffer.url,
                ...buffer.metrics.reduce(
                    (acc, metric) => ({
                        ...acc,
                        // the entire event so we can use it in the future e.g. includes google's rating
                        [`$web_vitals_${metric.name}_event`]: { ...metric },
                        [`$web_vitals_${metric.name}_value`]: metric.value,
                    }),
                    {}
                ),
            },
            onPageHide ? { delivery: 'unload' } : undefined
        )
    }

    private _addToBuffer = (metric: any) => {
        // web-vitals observers can't be disconnected, so ignore their reports while capture is off
        if (!this._client || this._disposed || !this.isEnabled) return
        this._buffer = this._buffer || {
            navigationKey: undefined,
            url: undefined,
            metrics: [],
            firstMetricTimestamp: undefined,
        }

        if (isNullish(metric?.name) || isNullish(metric?.value)) {
            this._client.logger.error('[Web Vitals] Invalid metric received', metric)
            return
        }

        const navigationURL = typeof metric.navigationURL === 'string' ? metric.navigationURL : undefined
        const $currentUrl = this._maskedURL(navigationURL)
        if (isUndefined($currentUrl)) {
            return
        }
        const hasNavigationId = isNumber(metric.navigationId) || typeof metric.navigationId === 'string'
        const navigationKey = hasNavigationId ? `navigation:${metric.navigationId}` : `url:${$currentUrl}`

        // we observe some very large values sometimes, we'll ignore them
        // since the likelihood of LCP > 1 hour being correct is very low
        if (this._maxAllowedValue && metric.value >= this._maxAllowedValue) {
            this._client.logger.error('[Web Vitals] Ignoring metric with value >= ' + this._maxAllowedValue, metric)
            return
        }

        const navigationHasChanged = this._buffer.navigationKey !== navigationKey

        if (navigationHasChanged) {
            // we need to send what we have
            this._flushToCapture()
            if (this._disposed) return

            // poor performance is >4s, we wait twice that time to send
            // this is in case we haven't received all metrics
            // we'll at least gather some
            this._delayedFlushTimer = setTimeout(this._flushToCapture, this.flushToCaptureTimeoutMs)
        }

        if (isUndefined(this._buffer.navigationKey)) {
            this._buffer.navigationKey = navigationKey
            this._buffer.url = $currentUrl
        }

        this._buffer.firstMetricTimestamp = isUndefined(this._buffer.firstMetricTimestamp)
            ? Date.now()
            : this._buffer.firstMetricTimestamp

        const sessionIds = this._client.session
        const bufferedMetric: Record<string, unknown> = {
            ...metric,
            ...(navigationURL ? { navigationURL: $currentUrl } : {}),
            $current_url: $currentUrl,
            timestamp: Date.now(),
        }

        // `entries` is an array of raw PerformanceEntry objects that serialises to `[{}]`.
        // It adds payload weight with no diagnostic value, so we always drop it.
        delete bufferedMetric.entries

        // Keep attribution only for the metrics we attribute, and bound it to small fields.
        if (isObject(metric.attribution) && this.attributionMetrics.indexOf(metric.name) > -1) {
            const attribution: Record<string, unknown> = {}
            for (const key of WEB_VITALS_ATTRIBUTION_ALLOWLIST) {
                const value =
                    key === 'url' && typeof metric.attribution[key] === 'string'
                        ? this._maskedURL(metric.attribution[key])
                        : metric.attribution[key]
                if (!isUndefined(value)) {
                    attribution[key] = value
                }
            }
            bufferedMetric.attribution = attribution
        } else {
            delete bufferedMetric.attribution
        }
        if (sessionIds?.sessionId && sessionIds.windowId) {
            bufferedMetric.$session_id = sessionIds.sessionId
            bufferedMetric.$window_id = sessionIds.windowId
        }

        this._buffer.metrics.push(bufferedMetric)

        if (this._buffer.metrics.length === this.allowedMetrics.length) {
            // we have all allowed metrics
            this._flushToCapture()
        }
    }

    private _onVisibilityChange = () => {
        if (getWindow()?.document.visibilityState === 'hidden') {
            this._flushToCapture(true)
        }
    }

    private _onPageHide = () => this._flushToCapture(true)

    private _startCapturing = (callbacks: WebVitalsCallbacks) => {
        // IMPORTANT: web-vitals does not provide cleanup functions and warns against
        // calling functions more than once per page load. Each call creates new
        // PerformanceObservers that persist for the page lifetime.
        // See: https://github.com/GoogleChrome/web-vitals/issues/629
        // Remote config may have turned capture off while the observers were loading.
        if (this._disposed || this._initialized || !this.isEnabled) {
            return
        }

        let onLCP: WebVitalsMetricCallback | undefined
        let onCLS: WebVitalsMetricCallback | undefined
        let onFCP: WebVitalsMetricCallback | undefined
        let onINP: WebVitalsMetricCallback | undefined
        // only the attribution bundle exposes unattributed observers alongside the attributed
        // ones, so its presence tells us the attribution-only opts are understood
        let isAttributionBundle = false

        if (!isUndefined(callbacks)) {
            const withoutAttribution = callbacks.withoutAttribution
            const attributionMetrics = this.attributionMetrics
            isAttributionBundle = !isUndefined(withoutAttribution)
            onLCP =
                attributionMetrics.indexOf('LCP') > -1 ? callbacks.onLCP : withoutAttribution?.onLCP || callbacks.onLCP
            onCLS =
                attributionMetrics.indexOf('CLS') > -1 ? callbacks.onCLS : withoutAttribution?.onCLS || callbacks.onCLS
            onFCP =
                attributionMetrics.indexOf('FCP') > -1 ? callbacks.onFCP : withoutAttribution?.onFCP || callbacks.onFCP
            onINP =
                attributionMetrics.indexOf('INP') > -1 ? callbacks.onINP : withoutAttribution?.onINP || callbacks.onINP
        }

        if (!onLCP || !onCLS || !onFCP || !onINP) {
            this._client?.logger.error('[Web Vitals] callbacks not loaded - not starting')
            return
        }

        // Scope metrics to the browser's Soft Navigation entries when opted in, so SPA
        // route changes don't keep inflating the metric against the original hard navigation.
        const reportOpts: WebVitalsReportOpts = { reportSoftNavs: this.useSoftNavs }

        // `processedEventEntries` is an array of raw event-timing entries the attributed onINP
        // retains but we never read, so we opt out of populating it. The option only exists in
        // the attribution build, so keep it off the default bundle's observers.
        const inpReportOpts: WebVitalsAttributionReportOpts =
            isAttributionBundle && this.attributionMetrics.indexOf('INP') > -1
                ? { ...reportOpts, includeProcessedEventEntries: false }
                : reportOpts

        // register performance observers
        if (this.allowedMetrics.indexOf('LCP') > -1) {
            onLCP(this._addToBuffer.bind(this), reportOpts)
        }
        if (this.allowedMetrics.indexOf('CLS') > -1) {
            onCLS(this._addToBuffer.bind(this), reportOpts)
        }
        if (this.allowedMetrics.indexOf('FCP') > -1) {
            onFCP(this._addToBuffer.bind(this), reportOpts)
        }
        if (this.allowedMetrics.indexOf('INP') > -1) {
            onINP(this._addToBuffer.bind(this), inpReportOpts)
        }

        // Register after the web-vitals observers so their hidden-page callbacks
        // can place final LCP, CLS and INP reports into the buffer before it drains.
        if (this._disposed) return
        const window = getWindow()
        addEventListener(window?.document, DOM_EVENT_VISIBILITYCHANGE, this._onVisibilityChange)
        addEventListener(window, 'pagehide', this._onPageHide)

        this._initialized = true
    }
}
