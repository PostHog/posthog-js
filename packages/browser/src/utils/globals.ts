import { window as commonWindow } from '@posthog/browser-common/utils/globals'
import type { Client } from '@posthog/browser-common'
import type { SurveyTriggerHost } from '@posthog/browser-common/survey-event-receiver'
import type { SurveysEventReceiver } from '@posthog/browser-common/surveys-config'
import type { WebVitalsCallbackFlavor, WebVitalsCallbacks } from '@posthog/browser-common/web-vitals'
import type { DeferredStylesheetStats, MutationCost, SnapshotCost } from '@posthog/rrweb-record'
import type { ErrorTracking } from '@posthog/core'
import type { PosthogJsLogger } from '@posthog/browser-common/utils/logger'

import type { PostHog } from '../posthog-core'
import type { BufferedConsoleEntry } from '../logs-types'
import type { SessionIdManager } from '../sessionid'
import type {
    CaptureMetricOptions,
    DeadClicksAutoCaptureConfig,
    HistogramOptions,
    MetricSample,
    ExternalIntegrationKind,
    Properties,
    RemoteConfig,
    SiteAppLoader,
    SessionStartReason,
} from '../types'
import type {
    ConversationsRemoteConfig,
    ConversationsTheme,
    GetMessagesResponse,
    GetTicketsOptions,
    GetTicketsResponse,
    MarkAsReadResponse,
    RestoreFromTokenResponse,
    RequestRestoreLinkResponse,
    SendMessageResponse,
    UserProvidedTraits,
} from '../posthog-conversations-types'
// only importing types here, so won't affect the bundle
import type { SessionRecordingStatus, TriggerType } from '@posthog/browser-common/replay/trigger-matching'
import type {
    TraceparentTargets,
    TracingHeadersDistinctId,
    TracingHeadersHostnames,
    TracingHeadersSessionManagerProvider,
} from '../extensions/tracing-headers-types'
import type { eventWithTime } from '@posthog/browser-common/replay/rrweb-types'

/*
 * Browser-v1's contract with its lazily loaded bundles and legacy window globals.
 * Generic environment access remains owned by browser-common.
 */

export type AssignableWindow = Window &
    typeof globalThis & {
        /*
         * Main PostHog instance
         */
        posthog: any

        /*
         * This is our contract between (potentially) lazily loaded extensions and the SDK
         */
        __PosthogExtensions__?: PostHogExtensions

        /**
         * When loading remote config, we assign it to this global configuration
         * for ease of sharing it with the rest of the SDK
         */
        _POSTHOG_REMOTE_CONFIG?: Record<
            string,
            {
                config: RemoteConfig
                siteApps: SiteAppLoader[]
            }
        >

        /**
         * If this is set on the window, our logger will log to the console
         * for ease of debugging. Used for testing purposes only.
         *
         * @see {Config.DEBUG} from config.ts
         */
        POSTHOG_DEBUG: any

        // Exposed by the browser
        doNotTrack: any

        // See entrypoints/customizations.full.ts
        posthogCustomizations: any

        /**
         * This is a legacy way to expose these functions, but we still need to support it for backwards compatibility
         * Can be removed once we drop support for 1.161.1
         *
         * See entrypoints/exception-autocapture.ts
         *
         * @deprecated use `__PosthogExtensions__.errorWrappingFunctions` instead
         */
        posthogErrorWrappingFunctions: any

        /**
         * Legacy exception autocapture entrypoint names used by posthog-js <= 1.141.0.
         * Both spellings are required because those clients checked one and called the other.
         *
         * See entrypoints/exception-autocapture.ts
         *
         * @deprecated use `__PosthogExtensions__.errorWrappingFunctions` instead
         */
        extendPostHogWithExceptionAutoCapture: any
        extendPostHogWithExceptionAutocapture: any

        /**
         * This is a legacy way to expose these functions, but we still need to support it for backwards compatibility
         * Can be removed once we drop support for 1.161.1
         *
         * See entrypoints/posthog-recorder.ts
         *
         * @deprecated use `__PosthogExtensions__.rrweb` instead
         */
        rrweb: any

        /**
         * This is a legacy way to expose these functions, but we still need to support it for backwards compatibility
         * Can be removed once we drop support for 1.161.1
         *
         * See entrypoints/posthog-recorder.ts
         *
         * @deprecated use `__PosthogExtensions__.rrwebConsoleRecord` instead
         */
        rrwebConsoleRecord: any

        /**
         * This is a legacy way to expose these functions, but we still need to support it for backwards compatibility
         * Can be removed once we drop support for 1.161.1
         *
         * See entrypoints/posthog-recorder.ts
         *
         * @deprecated use `__PosthogExtensions__.getRecordNetworkPlugin` instead
         */
        getRecordNetworkPlugin: any

        /**
         * This is a legacy way to expose these functions, but we still need to support it for backwards compatibility
         * Can be removed once we drop support for 1.161.1
         *
         * See entrypoints/web-vitals.ts
         *
         * @deprecated use `__PosthogExtensions__.postHogWebVitalsCallbacks` instead
         */
        postHogWebVitalsCallbacks: any

        /**
         * This is a legacy way to expose these functions, but we still need to support it for backwards compatibility
         * Can be removed once we drop support for 1.161.1
         *
         * See entrypoints/tracing-headers.ts
         *
         * @deprecated use `__PosthogExtensions__.postHogTracingHeadersPatchFns` instead
         */
        postHogTracingHeadersPatchFns: any

        /**
         * This is a legacy way to expose these functions, but we still need to support it for backwards compatibility
         * Can be removed once we drop support for 1.161.1
         *
         * See entrypoints/surveys.ts
         *
         * @deprecated use `__PosthogExtensions__.generateSurveys` instead
         */
        extendPostHogWithSurveys: any

        /*
         * These are used to handle our toolbar state.
         * @see {Toolbar} from extensions/toolbar.ts
         */
        ph_load_toolbar: any
        ph_load_editor: any
        ph_toolbar_state: any
    } & Record<`__$$ph_site_app_${string}`, any>

/**
 * This is our contract between (potentially) lazily loaded extensions and the SDK
 * changes to this interface can be breaking changes for users of the SDK
 */

export type ExternalExtensionKind = 'intercom-integration' | 'crisp-chat-integration'

export type { WebVitalsCallbacks } from '@posthog/browser-common/web-vitals'

export type PostHogExtensionKind =
    | 'toolbar'
    | 'exception-autocapture'
    | 'web-vitals'
    | 'web-vitals-with-attribution'
    | 'web-vitals-soft-navs'
    | 'web-vitals-with-attribution-soft-navs'
    | 'recorder'
    | 'lazy-recorder'
    | 'tracing-headers'
    | 'surveys'
    | 'logs'
    | 'conversations'
    | 'dead-clicks-autocapture'
    | 'remote-config'
    | 'web-experiments'
    | 'webmcp'
    | 'metrics'
    | 'network-metrics'
    | ExternalExtensionKind

/** Returns the sanitized form of `html` for the parsing context of each target element. */
export type HtmlSanitizerFactory = (html: string) => (element: Element) => string

/**
 * One finished WebMCP tool call, handed from the core instrumentation to the lazily loaded capture code.
 * Cores load whichever webmcp.js the CDN serves, so never rename or remove fields; only add optional ones.
 */
export interface WebMCPToolCall {
    /** The instances that instrumented the tool; each decides whether it captures. */
    instances: Iterable<PostHog>
    tool: { name: string; description?: string }
    timestamp: Date
    duration: number
    failure?: { error: unknown; errorResult: boolean }
    /** Raw `context` argument, present only when the SDK injected that parameter. */
    intent?: unknown
    /** Raw `llm_model` argument, present only when the SDK injected that parameter. */
    model?: unknown
}

export interface LazyLoadedSessionRecordingInterface {
    readonly supportsSelectMasking?: boolean
    start: (startReason?: SessionStartReason) => void
    stop: () => void
    discard: (options?: { discardProducerEvents?: boolean }) => void
    sessionId: string
    status: SessionRecordingStatus
    onRRwebEmit: (rawEvent: eventWithTime) => void
    log: (message: string, level: 'log' | 'warn' | 'error') => void
    sdkDebugProperties: Properties
    overrideLinkedFlag: () => void
    overrideSampling: () => void
    overrideTrigger: (triggerType: TriggerType) => void
    isStarted: boolean
    tryAddCustomEvent(tag: string, payload: any): boolean
    setDocumentWasEverVisible?: (documentWasEverVisible: boolean) => void
    flushBeforeIdentityReset?: () => void
    discardHeldDataOnStop?: () => void
}

/**
 * The `posthog.metrics` aggregator in `metrics.js`. Cores load whichever metrics.js the CDN
 * serves, so never rename or remove members; only add optional ones.
 */
// metrics.js is a separate bundle with its own copy of Config, so the loading bundle passes in
// what its debug() and _overrideSDKInfo() change.
export interface MetricsClientOptions {
    logger?: PosthogJsLogger
    sdkInfo?: () => { name: string; version: string }
}

export interface LazyLoadedMetricsInterface {
    count: (name: string, value: number, options?: CaptureMetricOptions) => void
    gauge: (name: string, value: number, options?: CaptureMetricOptions) => void
    histogram: (name: string, value: number, options?: HistogramOptions) => void
    // Aggregates a sample that already went through metrics.beforeSend. Optional so an older metrics.js still loads.
    recordFiltered?: (sample: MetricSample) => void
    flush: (transport?: 'XHR' | 'fetch' | 'sendBeacon') => Promise<void>
    reset: () => void
}

/**
 * surveys.js is a separate bundle with its own copy of Config, so the core passes in its logger to
 * keep `debug: true` working for trigger logs.
 */
export interface SurveyEventReceiverOptions {
    /** Called when the set of activated surveys may have changed. */
    onActivationChanged?: () => void
    logger?: PosthogJsLogger
}

export interface LazyLoadedDeadClicksAutocaptureInterface {
    start: (observerTarget: Node) => void
    stop: () => void
    discardPending?: () => void
}

export interface LazyLoadedConversationsInterface {
    // Widget control
    show: () => void
    hide: () => void
    open: () => void
    close: () => void
    isVisible: () => boolean
    setTheme: (theme: ConversationsTheme) => void

    // Lifecycle
    reset: () => void

    // Identity verification
    setIdentity: () => void
    clearIdentity: () => void

    // API methods
    sendMessage: (message: string, userTraits?: UserProvidedTraits, newTicket?: boolean) => Promise<SendMessageResponse>
    getMessages: (ticketId?: string, after?: string) => Promise<GetMessagesResponse>
    markAsRead: (ticketId?: string) => Promise<MarkAsReadResponse>
    getTickets: (options?: GetTicketsOptions) => Promise<GetTicketsResponse>
    requestRestoreLink: (email: string) => Promise<RequestRestoreLinkResponse>
    restoreFromToken: (restoreToken: string) => Promise<RestoreFromTokenResponse>
    restoreFromUrlToken: () => Promise<RestoreFromTokenResponse | null>
    getCurrentTicketId: () => string | null
    getWidgetSessionId: () => string
}

interface PostHogExtensions {
    loadExternalDependency?: (
        posthog: PostHog,
        kind: PostHogExtensionKind,
        callback: (error?: string | Event, event?: Event) => void
    ) => void

    loadSiteApp?: (posthog: PostHog, appUrl: string, callback: (error?: string | Event, event?: Event) => void) => void

    errorWrappingFunctions?: {
        wrapOnError: (captureFn: (props: ErrorTracking.ErrorProperties) => void) => () => void
        wrapUnhandledRejection: (captureFn: (props: ErrorTracking.ErrorProperties) => void) => () => void
        wrapConsoleError: (captureFn: (props: ErrorTracking.ErrorProperties) => void) => () => void
    }
    rrweb?: {
        record: any
        version: string
        wasMaxDepthReached?: () => boolean
        resetMaxDepthState?: () => void
        // see rrweb-snapshot/src/snapshot-cost.ts
        getLastSnapshotCost?: () => SnapshotCost | null
        getMutationCost?: () => MutationCost
        getDeferredStylesheetStats?: () => DeferredStylesheetStats
        getDiscardedDurationSamples?: () => number
        // see rrweb/src/record/observer.ts
        getObserverInitFailures?: () => string[] | undefined
        resetSnapshotCostState?: () => void
        // the session recorder currently driving `record`; set and cleared by the recorder itself
        recorderOwner?: object
    }
    rrwebPlugins?: { getRecordConsolePlugin: any; getRecordNetworkPlugin?: any }
    generateSurveys?: (posthog: PostHog, isSurveysEnabled: boolean) => any | undefined
    /**
     * The event and action triggers of surveys, in surveys.js next to `generateSurveys`. Cores load
     * whichever surveys.js the CDN serves, so only exchange unmangled names across this boundary and only
     * add optional members.
     * - Cores that bundle their own receiver ignore this and keep passing it to the renderer as
     *   `posthog.surveys._surveyEventReceiver`.
     * - Optional here because an older surveys.js doesn't have it. Surveys with event or action triggers
     *   then stay inactive; all other surveys work.
     */
    createSurveyEventReceiver?: (
        client: Client,
        surveys: SurveyTriggerHost,
        options?: SurveyEventReceiverOptions
    ) => SurveysEventReceiver
    generateProductTours?: (posthog: PostHog, isEnabled: boolean) => any | undefined
    logs?: {
        initializeLogs?: (host: PostHog | Client) => (() => void) | undefined
        replayConsoleBuffer?: (host: PostHog | Client, entries: BufferedConsoleEntry[]) => void
    }
    /** @deprecated Use `postHogWebVitalsCallbacksByFlavor` to select callbacks explicitly. */
    postHogWebVitalsCallbacks?: WebVitalsCallbacks
    postHogWebVitalsCallbacksByFlavor?: Partial<Record<WebVitalsCallbackFlavor, WebVitalsCallbacks>>
    /**
     * @deprecated
     *
     * this was introduced briefly, it is now always a no-op and only kept for backwards compatibility
     */
    loadWebVitalsCallbacks?: (useAttribution?: boolean) => PostHogExtensions['postHogWebVitalsCallbacks']
    tracingHeadersPatchFns?: {
        _patchFetch: (
            hostnames: TracingHeadersHostnames,
            distinctId: TracingHeadersDistinctId,
            sessionManager?: SessionIdManager,
            traceparentTargets?: TraceparentTargets,
            getSessionManager?: TracingHeadersSessionManagerProvider
        ) => () => void
        _patchXHR: (
            hostnames: TracingHeadersHostnames,
            distinctId: TracingHeadersDistinctId,
            sessionManager?: SessionIdManager,
            traceparentTargets?: TraceparentTargets,
            getSessionManager?: TracingHeadersSessionManagerProvider
        ) => () => void
    }
    initDeadClicksAutocapture?: (
        ph: PostHog,
        config: DeadClicksAutoCaptureConfig
    ) => LazyLoadedDeadClicksAutocaptureInterface
    integrations?: {
        [K in ExternalIntegrationKind]?: { start: (posthog: PostHog) => void; stop: () => void }
    }
    initSessionRecording?: ((ph: PostHog, documentWasEverVisible?: boolean) => LazyLoadedSessionRecordingInterface) & {
        supportsSelectMasking?: boolean
    }
    webExperiments?: {
        createHtmlSanitizer?: HtmlSanitizerFactory
    }
    webMCP?: {
        captureToolCall?: (call: WebMCPToolCall) => void
    }
    metrics?: {
        createClient?: (instance: PostHog, options?: MetricsClientOptions) => LazyLoadedMetricsInterface
    }
    // Cores load whichever network-metrics.js the CDN serves, so keep this signature compatible.
    networkMetrics?: {
        start?: (instance: PostHog, isPostHogXHR: (xhr: XMLHttpRequest) => boolean) => () => void
    }
    initConversations?: (config: ConversationsRemoteConfig, posthog: PostHog) => LazyLoadedConversationsInterface
}

const globalObject: typeof globalThis | undefined = typeof globalThis !== 'undefined' ? globalThis : commonWindow

// React Native polyfills retained for browser-v1 compatibility.
if (globalObject && typeof self === 'undefined') {
    ;(globalObject as any).self = globalObject
}
if (globalObject && typeof File === 'undefined') {
    ;(globalObject as any).File = function () {}
}

export {
    AbortController,
    CompressionStream,
    document,
    fetch,
    isBrowserOnline,
    location,
    navigator,
    userAgent,
    window,
    XMLHttpRequest,
} from '@posthog/browser-common/utils/globals'

export const assignableWindow: AssignableWindow = commonWindow ?? ({} as any)

// The router and customizations ship in separate bundles. Symbols are shared across
// copies in the same realm and cannot be shadowed by named HTML elements.
interface RoutingState {
    active?: { prefix: string; widget: boolean; shareExclusion: boolean; original?: string; encoded?: string }
    exclusions?: Set<string>
}
const localRoutingState: RoutingState = {}
export function routingState(): RoutingState {
    if (!globalObject || typeof Symbol === 'undefined' || !Symbol.for) {
        return localRoutingState
    }
    const key = Symbol.for('posthog.routing.v1')
    const scope = globalObject as typeof globalThis & { [key: symbol]: RoutingState }
    return (scope[key] ||= {})
}
