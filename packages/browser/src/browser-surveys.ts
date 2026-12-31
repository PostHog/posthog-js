import { addEventListener } from '@posthog/browser-common/utils/general-utils'
import { SurveyEventName, type Client } from '@posthog/browser-common'
import type { PostHog } from './posthog-core'
import { PostHogSurveysBase } from '@posthog/browser-common/surveys'
import type {
    SurveysConfig,
    SurveysConfigSource,
    SurveysEventReceiver,
    SurveysExtensionHost,
} from '@posthog/browser-common/surveys-config'
import { SURVEY_LOGGER as logger } from '@posthog/browser-common/utils/survey-utils'
import type { SurveyRenderContext } from '@posthog/browser-common/survey-render-context'
import { assignableWindow, window } from './utils/globals'
import { BrowserClientAdapter } from './extensions/browser-client'
import { getExtensionLoader } from './utils/extension-loader'

class BrowserSurveysConfigSource implements SurveysConfigSource {
    private _loadSettled = false

    constructor(private readonly _instance?: PostHog) {}

    get(): SurveysConfig {
        const config = this._instance?.config
        return {
            disableSurveys: !!config?.disable_surveys,
            cookielessMode: !!config?.cookieless_mode,
            advancedEnableSurveys: !!config?.advanced_enable_surveys,
            requestTimeoutMs: config?.surveys_request_timeout_ms ?? 10000,
            prefillFromUrl: !!config?.surveys?.prefillFromUrl,
            automaticDisplay: !config?.disable_surveys_automatic_display,
            featureFlagEvaluation: !config?.advanced_disable_feature_flags,
            overrideLanguage: config?.override_display_language,
            prepareStylesheet: config?.prepare_external_dependency_stylesheet,
            get_current_url: config?.get_current_url,
            uiHost: this._instance?.requestRouter?.endpointFor('ui', ''),
        }
    }

    getExtensions(): SurveysExtensionHost | undefined {
        const extensions = assignableWindow?.__PosthogExtensions__
        if (!extensions || !this._instance) return
        const instance = this._instance
        const { generateSurveys, createSurveyEventReceiver } = extensions
        const loadExternalDependency = getExtensionLoader(instance)
        // Another core on the page may have registered a surveys.js from before it had the event
        // receiver. Load this core's own first, and use the older one only when that doesn't help.
        const isReady = createSurveyEventReceiver || this._loadSettled || !loadExternalDependency
        return {
            generateSurveys:
                generateSurveys && isReady
                    ? (isSurveysEnabled) => generateSurveys(instance, isSurveysEnabled)
                    : undefined,
            loadExternalDependency: loadExternalDependency
                ? (callback) =>
                      loadExternalDependency(instance, 'surveys', (error) => {
                          this._loadSettled = true
                          callback(generateSurveys ? undefined : error)
                      })
                : undefined,
        }
    }
    onMatchingConditionsChanged(callback: () => void): () => void {
        const unsubscribeCapture = this._instance?._addCaptureHook((event) => {
            // Capture hooks run from `eventCaptured`, after `PostHog.capture` has applied
            // survey seen-state for dismissal/submission lifecycle events. Re-evaluate here
            // so untargeted surveys are removed immediately as well as event/action surveys.
            if (
                event === '$pageview' ||
                event === SurveyEventName.SHOWN ||
                event === SurveyEventName.DISMISSED ||
                event === SurveyEventName.SENT
            ) {
                callback()
            }
        })
        // Rendering updates cooldown state even when shown-event telemetry is suppressed.
        const onShown = () => callback()
        addEventListener(window, 'PHSurveyShown', onShown)
        // onFeatureFlags may synchronously deliver its cached value while registering.
        // The subscription establishes its own initial value after these hooks are attached.
        let listening = false
        const unsubscribeFlags = this._instance?.onFeatureFlags(() => {
            if (listening) {
                callback()
            }
        })
        listening = true
        return () => {
            listening = false
            unsubscribeCapture?.()
            unsubscribeFlags?.()
            window?.removeEventListener('PHSurveyShown', onShown)
        }
    }
}

/** Browser-v1 configuration and lazy-loading adapter for the shared surveys extension. */
export class BrowserSurveys extends PostHogSurveysBase {
    constructor(instance: PostHog) {
        super(new BrowserSurveysConfigSource(instance))
    }

    protected _createEventReceiver(client: Client, onActivationChanged?: () => void): SurveysEventReceiver | null {
        const create = assignableWindow?.__PosthogExtensions__?.createSurveyEventReceiver
        if (!create) {
            logger.warn('surveys.js is too old for this SDK, so event and action triggers do not work.')
            return null
        }
        return create(client, this, { onActivationChanged, logger })
    }
}

const compatibilityContexts = new WeakMap<PostHog, SurveyRenderContext>()

/** Called by the lazy bundle and preview entrypoint, never as a modern pre-setup fallback. */
export function getSurveyRenderContext(instance?: PostHog): SurveyRenderContext | undefined {
    const config = new BrowserSurveysConfigSource(instance)
    if (!instance)
        return {
            get config() {
                return config.get()
            },
        }
    if (instance.surveys?.getRenderContext) return instance.surveys.getRenderContext()
    let context = compatibilityContexts.get(instance)
    if (!context) {
        // Older posthog-js cores can load a newer surveys bundle. Adapt their existing
        // instances for lookup only; the core retains ownership of setup and disposal.
        context = {
            client: new BrowserClientAdapter(instance),
            get config() {
                return config.get()
            },
            surveys: instance.surveys,
        }
        compatibilityContexts.set(instance, context)
    }
    return context
}
