export {
    SurveyEventType,
    SurveyWidgetType,
    SurveyPosition,
    SurveyTabPosition,
    SurveyType,
    SurveyQuestionType,
    SurveyQuestionBranchingType,
    SurveySchedule,
    SurveyEventName,
    SurveyEventProperties,
    DisplaySurveyType,
} from './survey-constants'
import { SurveyEventReceiver } from './survey-event-receiver'
import type { SurveyRenderContext } from './survey-render-context'
import type { ApiResponse, Client } from './client'
import type { DeepReadonly } from './client'
import type { Disposable } from './disposable'
import type { Extension } from './extension'
import { continueWith } from './utils/promise-utils'
import { isBoolean, isNullish, isUndefined, isNumber } from '@posthog/core'

import {
    LOAD_EXT_NOT_FOUND,
    SURVEYS,
    SURVEYS_CACHE_TTL_MS,
    SURVEYS_LOADED_AT,
    SURVEYS_REFRESH_BACKOFF_MS,
} from './surveys-config'
import type { SurveysManager, SurveysEventReceiver } from './surveys-config'
import { type DisplaySurveyOptions, type Survey, type SurveyCallback, type SurveyRenderReason } from './types/surveys'
import { DisplaySurveyType } from './survey-constants'
import type { SurveysConfigSource, SurveysExtensionHost } from './surveys-config'
import type { Properties } from '@posthog/types'
import type { RemoteConfigResult } from './types/remote-config'
import {
    doesSurveyActivateByAction,
    doesSurveyActivateByEvent,
    IN_APP_SURVEY_TYPES,
    isSurveyRunning,
    setSurveySeenOnLocalStorage,
    SURVEY_LOGGER as logger,
    SURVEY_ABANDONED_PREFIX,
    SURVEY_IN_PROGRESS_PREFIX,
    SURVEY_SEEN_PREFIX,
    SURVEY_CAPTURING_DISABLED,
} from './utils/survey-utils'

const SURVEY_NOT_LOADED = 'SDK is not enabled or survey functionality is not yet loaded'
const SURVEY_DISABLED = 'Disabled. Not loading surveys.'

export type SurveyFetchResult = {
    surveys: Survey[]
    context?: { isLoaded: boolean; error?: string }
}

type ActiveMatchingSurveySubscription = {
    callback: SurveyCallback
    active: boolean
    revision: number
    lastResult?: string
}

export class PostHogSurveys implements Extension {
    readonly name: string = 'surveys'
    // this is set to undefined until the remote config is loaded
    // then it's set to true if there are surveys to load
    // or false if there are no surveys to load
    // or false if the surveys feature is disabled in the project settings
    private _isSurveysEnabled?: boolean
    public _surveyEventReceiver: SurveysEventReceiver | null = null
    private _surveyManager: SurveysManager | null = null
    private _isInitializingSurveys = false
    private _surveyInitializationFailed = false
    // Remote config can say there are no surveys to display while the application still uses the
    // surveys API. The renderer then loads on the first API call instead of on every page.
    private _isRendererRequested = false
    private _isRendererDeferred = false
    private _rendererReady: Promise<void> | undefined
    private _resolveRendererReady: (() => void) | undefined
    private _pendingDisplays: { surveyId: string; display: () => void }[] = []
    private _surveyCallbacks: SurveyCallback[] = []
    private _callbacksToldOfFailure = new Set<SurveyCallback>()
    private _activeMatchingSurveyCallbacks: ActiveMatchingSurveySubscription[] = []
    private _activeMatchingSurveyConditionsUnsubscribe: (() => void) | undefined
    // Promise for in-flight survey fetch - allows multiple callers to await the same request
    private _getSurveysInFlightPromise: Promise<SurveyFetchResult> | null = null
    // Backs off the stale-cache refresh for one TTL after a failure, so a surveys-API outage can't
    // turn the ~1s display poll into a per-poll request storm.
    private _lastSurveyRefreshFailedAt: number | null = null
    private _client: Client | undefined
    private _initializingClient: Client | undefined
    private _remoteConfigSubscription: Disposable | undefined
    private _disposed = false
    private _renderTimeouts = new Set<ReturnType<typeof setTimeout>>()
    constructor(private readonly _configSource: SurveysConfigSource) {}

    setup(client: Client): void | Promise<void> {
        if (this._disposed) {
            return
        }
        this._initializingClient = client
        return continueWith(client.kv.initialize(), () => {
            if (this._initializingClient !== client || this._disposed) {
                return
            }
            this._initializingClient = undefined
            this._client = client
            const subscription = client.onRemoteConfig(this.onRemoteConfig)
            if (this._disposed) {
                subscription.dispose()
                return
            }
            this._remoteConfigSubscription = subscription
            this.loadIfEnabled()
        })
    }

    dispose(): void {
        if (this._disposed) {
            return
        }
        this._disposed = true
        this._initializingClient = undefined
        this._client = undefined
        this._remoteConfigSubscription?.dispose()
        this._remoteConfigSubscription = undefined
        this._surveyEventReceiver?.dispose()
        this._surveyEventReceiver = null
        this._surveyManager?.dispose?.()
        this._surveyManager = null
        this._surveyCallbacks = []
        this._activeMatchingSurveyCallbacks.forEach((subscription) => {
            subscription.active = false
        })
        this._activeMatchingSurveyCallbacks = []
        this._activeMatchingSurveyConditionsUnsubscribe?.()
        this._activeMatchingSurveyConditionsUnsubscribe = undefined
        this._getSurveysInFlightPromise = null
        this._renderTimeouts.forEach((timeout) => clearTimeout(timeout))
        this._renderTimeouts.clear()
    }

    private get _config() {
        return this._configSource.get()
    }

    getRenderContext(): SurveyRenderContext | undefined {
        if (!this._client) return
        const surveys = this
        return {
            client: this._client,
            get config() {
                return surveys._config
            },
            surveys,
        }
    }

    initialize() {
        this.loadIfEnabled()
    }

    onRemoteConfig = (result: DeepReadonly<RemoteConfigResult>): void => {
        if (this._disposed) {
            return
        }
        // only load surveys if they are enabled and there are surveys to load
        if (this._config.disableSurveys) {
            return
        }

        if (!result.ok) {
            this._surveyInitializationFailed = true
            this._notifyActiveMatchingSurveyCallbacks({
                isLoaded: false,
                error: 'Remote config unavailable. Not loading surveys.',
            })
            return logger.warn('Remote config unavailable. Not loading surveys.')
        }

        const surveys = result.config['surveys']
        if (isNullish(surveys)) {
            return logger.warn('Flags not loaded yet. Not loading surveys.')
        }
        this._isSurveysEnabled = isBoolean(surveys) ? surveys : surveys.length > 0
        logger.info(`flags response received, isSurveysEnabled: ${this._isSurveysEnabled}`)
        this.loadIfEnabled()
    }

    reset(): void {
        // Clear fallback answers even when browser storage is unavailable.
        this._surveyManager?.clearInMemoryInProgressSurveyState?.()
        try {
            // Drop in-memory event/action activations too; they aren't in persistence (which
            // reset() has already cleared), so without this an armed-but-unshown survey would
            // survive a logout/account switch that doesn't reload the page.
            this._surveyEventReceiver?.reset()
            localStorage.removeItem('lastSeenSurveyDate')
            const surveyKeys = []
            for (let i = 0; i < localStorage.length; i++) {
                const key = localStorage.key(i)
                if (
                    key?.startsWith(SURVEY_SEEN_PREFIX) ||
                    key?.startsWith(SURVEY_IN_PROGRESS_PREFIX) ||
                    key?.startsWith(SURVEY_ABANDONED_PREFIX)
                ) {
                    surveyKeys.push(key)
                }
            }

            surveyKeys.forEach((key) => localStorage.removeItem(key))
        } catch {
            // localStorage is not always available (e.g. in cross-origin iframes); resetting survey state is best-effort.
        }
        this._notifyActiveMatchingSurveyCallbacks()
    }

    loadIfEnabled() {
        if (this._disposed || !this._client) {
            return
        }
        const config = this._config
        // Initial guard clauses
        if (this._surveyManager) {
            return
        } // Already loaded
        if (this._isInitializingSurveys) {
            logger.info('Already initializing surveys, skipping...')
            return
        }
        if (config.disableSurveys) {
            logger.info(SURVEY_DISABLED)
            return
        }
        if (config.cookielessMode && this._client.isOptedOut) {
            logger.info('Not loading surveys in cookieless mode without consent.')
            return
        }

        const phExtensions = this._configSource.getExtensions()
        if (!phExtensions) {
            this._handleSurveyLoadError('PostHog Extensions not found.')
            return
        }

        // waiting for remote config to load
        // if surveys is forced enable (like external surveys), ignore the remote config and load surveys
        if (isUndefined(this._isSurveysEnabled) && !config.advancedEnableSurveys) {
            return
        }

        const isSurveysEnabled = this._isSurveysEnabled || config.advancedEnableSurveys

        // Synchronous calls such as `canRenderSurvey` answer from cached definitions, and only once the
        // renderer is there. So with definitions from an earlier visit it must not wait for the first call.
        if (
            !isSurveysEnabled &&
            !this._isRendererRequested &&
            !phExtensions.generateSurveys &&
            !this._hasCachedSurveys()
        ) {
            this._isRendererDeferred = true
            return
        }

        this._isInitializingSurveys = true
        this._surveyInitializationFailed = false

        try {
            const generateSurveys = phExtensions.generateSurveys
            if (generateSurveys) {
                // Surveys code is already loaded
                this._completeSurveyInitialization(generateSurveys, isSurveysEnabled)
                this._isInitializingSurveys = false
                return
            }

            // If we reach here, surveys code is not loaded yet
            const loadExternalDependency = phExtensions.loadExternalDependency
            if (!loadExternalDependency) {
                // Cannot load surveys code
                this._handleSurveyLoadError(LOAD_EXT_NOT_FOUND)
                this._isInitializingSurveys = false
                return
            }

            // Keep the initialization guard active until the dependency callback completes.
            loadExternalDependency((err) => {
                try {
                    if (this._disposed) {
                        return
                    }
                    const loadedExtensions = this._configSource.getExtensions()
                    if (err || !loadedExtensions?.generateSurveys) {
                        if (this._isRendererDeferred) {
                            // The script loader answers from a failed script tag while it is in the page.
                            // Remove ours, so that the next API call can load the renderer again.
                            ;((err as Event | undefined)?.target as Element | undefined)?.remove?.()
                        }
                        this._handleSurveyLoadError('Could not load surveys script', err)
                    } else {
                        // Need to get the function reference again inside the callback
                        this._completeSurveyInitialization(loadedExtensions.generateSurveys, isSurveysEnabled)
                    }
                } finally {
                    this._isInitializingSurveys = false
                    this._settleRenderer()
                }
            })
        } catch (e) {
            this._isInitializingSurveys = false
            this._handleSurveyLoadError('Error initializing surveys', e)
            throw e
        }
    }

    /**
     * Records that the application uses the surveys API and starts loading a deferred renderer.
     * Returns a promise only while that renderer is loading. It also resolves when loading fails,
     * for example on a dropped connection, and then the next API call tries again. A stalled script
     * must not withhold results for longer than a request may take.
     */
    private _requestRenderer(): Promise<void> | undefined {
        this._isRendererRequested = true
        if (!this._isRendererDeferred) {
            return
        }
        if (!this._rendererReady) {
            this._rendererReady = new Promise((resolve) => {
                const settle = () => {
                    clearTimeout(timeout)
                    this._renderTimeouts.delete(timeout)
                    resolve()
                }
                const timeout = setTimeout(settle, this._config.requestTimeoutMs || 60000)
                this._renderTimeouts.add(timeout)
                this._resolveRendererReady = settle
            })
            try {
                this.loadIfEnabled()
            } catch {
                // Already reported by loadIfEnabled. An API call must not throw because of it.
            }
            if (!this._isInitializingSurveys) {
                this._settleRenderer()
                return
            }
            // Every API call needs the definitions too, so fetch them alongside the renderer.
            this.getSurveys(() => {})
        }
        return this._rendererReady
    }

    private _whenRendererSettles(rendererReady: Promise<void>, callback: () => void): void {
        void rendererReady
            .then(() => {
                if (!this._disposed) {
                    callback()
                }
            })
            .catch((error) => logger.error('Error in survey callback', error))
    }

    private _hasCachedSurveys(): boolean {
        return !!this._client?.kv.get<Survey[]>(SURVEYS)?.length
    }

    private _settleRenderer(): void {
        this._rendererReady = undefined
        this._resolveRendererReady?.()
    }

    /** Helper to finalize survey initialization */
    private _completeSurveyInitialization(
        generateSurveysFn: NonNullable<SurveysExtensionHost['generateSurveys']>,
        isSurveysEnabled: boolean
    ): void {
        if (this._disposed) {
            return
        }
        this._surveyManager = generateSurveysFn(isSurveysEnabled)
        this._isRendererDeferred = false
        this._surveyEventReceiver = this._createEventReceiver(this._client!, this._notifyActiveMatchingSurveyCallbacks)
        const cachedSurveys = this._client?.kv.get<Survey[]>(SURVEYS)
        if (cachedSurveys) {
            this._registerEventOrActionBasedSurveys(cachedSurveys)
        }
        logger.info('Surveys loaded successfully')
        // Establish the subscription's initial value before existing load callbacks can capture
        // events and cause activation transitions.
        this._startActiveMatchingSurveyConditions()
        this._notifyActiveMatchingSurveyCallbacks()
        this._notifySurveyCallbacks({ isLoaded: true })
    }

    protected _createEventReceiver(client: Client, onActivationChanged?: () => void): SurveyEventReceiver {
        return new SurveyEventReceiver(client, this, undefined, onActivationChanged)
    }

    /** Helper to handle errors during survey loading */
    private _handleSurveyLoadError(message: string, error?: any): void {
        this._surveyInitializationFailed = true
        logger.error(message, error)
        this._notifyActiveMatchingSurveyCallbacks({ isLoaded: false, error: message })
        this._notifySurveyCallbacks({ isLoaded: false, error: message })
    }

    /**
     * Register a callback that runs when surveys are initialized.
     * ### Usage:
     *
     *     posthog.onSurveysLoaded((surveys) => {
     *         // You can work with all surveys
     *         console.log('All available surveys:', surveys)
     *
     *         // Or get active matching surveys
     *         posthog.getActiveMatchingSurveys((activeMatchingSurveys) => {
     *             if (activeMatchingSurveys.length > 0) {
     *                 posthog.renderSurvey(activeMatchingSurveys[0].id, '#survey-container')
     *             }
     *         })
     *     })
     *
     * @param {Function} callback The callback function will be called when surveys are loaded or updated.
     *                           It receives the array of all surveys and a context object with error status.
     * @returns {Function} A function that can be called to unsubscribe the listener.
     */
    onSurveysLoaded(callback: SurveyCallback): () => void {
        this._surveyCallbacks.push(callback)

        if (this._surveyManager) {
            this._notifySurveyCallbacks({
                isLoaded: true,
            })
        } else {
            this._requestRenderer()
        }
        // Return unsubscribe function
        return () => {
            this._surveyCallbacks = this._surveyCallbacks.filter((cb: SurveyCallback) => cb !== callback)
            this._callbacksToldOfFailure.delete(callback)
        }
    }

    getSurveys(callback: SurveyCallback, forceReload = false): void {
        if (this._disposed) {
            return
        }
        const client = this._client
        if (!client) {
            return callback([], { isLoaded: false, error: SURVEY_NOT_LOADED })
        }
        if (this._config.disableSurveys) {
            logger.info(SURVEY_DISABLED)
            return callback([])
        }

        const rendererReady = this._requestRenderer()
        const surveys = client.kv.get<Survey[]>(SURVEYS)
        if (surveys && !forceReload) {
            if (rendererReady) {
                // Callbacks render or check the surveys they receive, which needs the renderer.
                this._whenRendererSettles(rendererReady, () => callback(surveys, { isLoaded: true }))
            } else {
                callback(surveys, { isLoaded: true })
            }
            if (this._shouldBackgroundRefreshSurveys()) {
                this.getSurveys(() => {}, true)
            }
            return
        }

        if (this._getSurveysInFlightPromise) {
            void this._getSurveysInFlightPromise
                .then(({ surveys, context }) => {
                    if (!this._disposed) {
                        callback(surveys, context)
                    }
                })
                .catch((error) => logger.error('Error in survey callback', error))
            return
        }

        const request = client
            .sendRequest('/api/surveys/', {
                method: 'GET',
                query: { token: client.projectToken },
                sentAt: 'query',
                timeoutMs: this._config.requestTimeoutMs,
            })
            .then(
                (response) => {
                    try {
                        return this._handleSurveyResponse(client, response)
                    } catch (error) {
                        logger.error('Error processing surveys response', error)
                        return this._handleSurveyResponse(client, { statusCode: 0, error })
                    }
                },
                (error) => this._handleSurveyResponse(client, { statusCode: 0, error })
            )
            .then((result) => (rendererReady ? rendererReady.then(() => result) : result))
        this._getSurveysInFlightPromise = request

        const clearInFlight = (): void => {
            if (this._getSurveysInFlightPromise === request) {
                this._getSurveysInFlightPromise = null
            }
        }
        void request
            .then((result) => {
                clearInFlight()
                if (!this._disposed) {
                    // The cache and receiver definitions are now current, and the request is no
                    // longer in flight. Notify even when a background refresh had a no-op caller.
                    // Deliver errors directly so a failed refresh cannot recursively start a fetch.
                    this._notifyActiveMatchingSurveyCallbacks(result.context)
                    callback(result.surveys, result.context)
                }
            }, clearInFlight)
            .catch((error) => logger.error('Error in survey callback', error))
    }

    private _handleSurveyResponse(client: Client, response: ApiResponse): SurveyFetchResult {
        if (this._disposed) {
            return { surveys: [], context: { isLoaded: false, error: SURVEY_NOT_LOADED } }
        }

        const statusCode = response.statusCode
        if (statusCode !== 200 || !response.json) {
            const error = `Surveys API could not be loaded, status: ${statusCode}`
            if (statusCode !== 0) {
                logger.error(error)
            } else if (!response.error) {
                logger.warn(error)
            }
            this._lastSurveyRefreshFailedAt = Date.now()
            return { surveys: [], context: { isLoaded: false, error } }
        }

        this._lastSurveyRefreshFailedAt = null
        const surveys = (response.json as { surveys?: Survey[] }).surveys || []

        // Stamp when these definitions were fetched so the split-storage loader can tell a fresher
        // main-blob write-back from a stale `__surveys` entry.
        client.kv.set({ [SURVEYS]: surveys, [SURVEYS_LOADED_AT]: Date.now() })
        this._registerEventOrActionBasedSurveys(surveys)
        return { surveys, context: { isLoaded: true } }
    }

    private _registerEventOrActionBasedSurveys(surveys: Survey[]): void {
        const eventOrActionBasedSurveys = surveys.filter(
            (survey) =>
                isSurveyRunning(survey) && (doesSurveyActivateByEvent(survey) || doesSurveyActivateByAction(survey))
        )
        // Survey API responses and the cached definition set are complete snapshots. Replacing the
        // receiver registry removes triggers that were deleted or changed by a definitions refresh.
        this._registerSurveyTriggers(eventOrActionBasedSurveys)
    }

    protected _registerSurveyTriggers(surveys: Survey[]): void {
        this._surveyEventReceiver?.replace(surveys)
    }

    /**
     * Whether to kick off a background refresh of the cached definitions: the cache is stale, no
     * fetch is already in flight, and we're not backing off after a recent failure.
     */
    private _shouldBackgroundRefreshSurveys(): boolean {
        return this._isSurveyCacheStale() && !this._getSurveysInFlightPromise && !this._isSurveyRefreshBackingOff()
    }

    /**
     * Whether the cached `$surveys` definitions have aged past their TTL. Returns false when no
     * timestamp is recorded (e.g. surveys injected directly in tests) so the cache stays valid.
     */
    private _isSurveyCacheStale(): boolean {
        const surveysLoadedAt = this._client?.kv.get(SURVEYS_LOADED_AT)
        return isNumber(surveysLoadedAt) && Date.now() - surveysLoadedAt > SURVEYS_CACHE_TTL_MS
    }

    private _isSurveyRefreshBackingOff(): boolean {
        return (
            isNumber(this._lastSurveyRefreshFailedAt) &&
            Date.now() - this._lastSurveyRefreshFailedAt < SURVEYS_REFRESH_BACKOFF_MS
        )
    }

    /**
     * Marks a survey as seen for the current device, mirroring the local state the SDK records
     * when it shows or sends a survey itself.
     *
     * Use this when you display surveys through your own backend/integration (so the SDK never
     * captures the `survey shown`/`sent`/`dismissed` events) and still want PostHog's display
     * logic to honour the "already seen" and wait-period checks on subsequent page loads.
     *
     * Note: surveys configured to repeat (`schedule: 'always'` or event `repeatedActivation`)
     * intentionally bypass the seen check, so marking them as seen will not stop them showing.
     *
     * @param surveyId The ID of the survey to mark as seen.
     * @param options Optional settings. `iteration` is the survey's current iteration number, if any.
     */
    markSurveyAsSeen(surveyId: string, options?: { iteration?: number | null }): void {
        const survey = { id: surveyId, current_iteration: options?.iteration ?? null }
        setSurveySeenOnLocalStorage(survey)
        try {
            localStorage.setItem('lastSeenSurveyDate', new Date().toISOString())
        } catch {
            // localStorage is not always available (e.g. in cross-origin iframes); best-effort only.
        }
        this._notifyActiveMatchingSurveyCallbacks()
    }

    /** Helper method to notify all registered callbacks */
    private _notifySurveyCallbacks(context: { isLoaded: boolean; error?: string }): void {
        for (const callback of this._surveyCallbacks) {
            if (this._disposed) return
            try {
                if (!context.isLoaded) {
                    // A callback that uses the API when it hears of a failure would otherwise retry in a
                    // loop for as long as the connection is down.
                    if (!this._isRendererDeferred || !this._callbacksToldOfFailure.has(callback)) {
                        this._callbacksToldOfFailure.add(callback)
                        callback([], context)
                    }
                } else {
                    this.getSurveys(callback)
                }
            } catch (error) {
                logger.error('Error in survey callback', error)
            }
        }
    }

    getActiveMatchingSurveys(callback: SurveyCallback, forceReload = false): void {
        const rendererReady = this._requestRenderer()
        if (rendererReady) {
            this._whenRendererSettles(rendererReady, () => {
                if (this._surveyManager) {
                    this._surveyManager.getActiveMatchingSurveys(callback, forceReload)
                } else {
                    callback([], { isLoaded: false, error: SURVEY_NOT_LOADED })
                }
            })
            return
        }
        if (isNullish(this._surveyManager)) {
            logger.warn('init was not called')
            return
        }
        return this._surveyManager.getActiveMatchingSurveys(callback, forceReload)
    }

    onActiveMatchingSurveysChanged(callback: SurveyCallback): () => void {
        if (this._disposed) {
            return () => {}
        }
        const subscription: ActiveMatchingSurveySubscription = { callback, active: true, revision: 0 }
        this._activeMatchingSurveyCallbacks.push(subscription)
        this._startActiveMatchingSurveyConditions()
        this._requestRenderer()
        const cached = this._client?.kv.get<Survey[]>(SURVEYS)
        const unavailable =
            this._config.disableSurveys ||
            (!this._surveyManager && this._surveyInitializationFailed && !this._isInitializingSurveys) ||
            (!cached && !isNullish(this._lastSurveyRefreshFailedAt) && !this._getSurveysInFlightPromise)
        if (unavailable) {
            // Report current availability, not an error that happened before registration.
            this._notifyActiveMatchingSurveyCallback(subscription, { isLoaded: false })
        } else if (this._surveyManager) {
            this._notifyActiveMatchingSurveyCallback(subscription)
        }
        return () => {
            subscription.active = false
            this._activeMatchingSurveyCallbacks = this._activeMatchingSurveyCallbacks.filter(
                (current) => current !== subscription
            )
            if (this._activeMatchingSurveyCallbacks.length === 0) {
                this._activeMatchingSurveyConditionsUnsubscribe?.()
                this._activeMatchingSurveyConditionsUnsubscribe = undefined
            }
        }
    }

    private _startActiveMatchingSurveyConditions(): void {
        if (this._surveyManager && this._activeMatchingSurveyCallbacks.length > 0) {
            this._activeMatchingSurveyConditionsUnsubscribe ??= this._configSource.onMatchingConditionsChanged?.(
                this._notifyActiveMatchingSurveyCallbacks
            )
        }
    }

    private _notifyActiveMatchingSurveyCallback(
        subscription: ActiveMatchingSurveySubscription,
        context?: { isLoaded: boolean; error?: string }
    ): void {
        if (this._disposed || !subscription.active) {
            return
        }
        const revision = ++subscription.revision
        const deliver: SurveyCallback = (surveys) => {
            // Removing an entry from the registry cannot cancel an already queued callback.
            // Also discard evaluations superseded by a refresh or a re-entrant capture.
            if (this._disposed || !subscription.active || revision !== subscription.revision) {
                return
            }
            try {
                const resultContext = context ?? { isLoaded: true }
                // Compare the matching definitions and load state, not just activation IDs.
                // A changed URL, flag or definition can change eligibility without re-arming.
                // The script and the definitions fail with different errors. Report one outage once, so
                // that a callback that uses the API does not keep both retrying.
                const result = JSON.stringify([surveys, this._isRendererDeferred || resultContext])
                if (result === subscription.lastResult) {
                    return
                }
                subscription.lastResult = result
                subscription.callback(surveys, resultContext)
            } catch (error) {
                // This guard runs at delivery time, including after an asynchronous fetch.
                logger.error('Error in active matching surveys callback', error)
            }
        }
        try {
            if (context && !context.isLoaded) {
                deliver([])
            } else {
                // Not through the public method: a notification is no API call and must not load the renderer.
                this._surveyManager?.getActiveMatchingSurveys(deliver)
            }
        } catch (error) {
            logger.error('Error in active matching surveys callback', error)
        }
    }

    private _notifyActiveMatchingSurveyCallbacks = (context?: { isLoaded: boolean; error?: string }): void => {
        this._activeMatchingSurveyCallbacks
            .slice()
            .forEach((subscription) => this._notifyActiveMatchingSurveyCallback(subscription, context))
    }

    private _getSurveyById(surveyId: string): Survey | null {
        let survey: Survey | null = null
        this.getSurveys((surveys) => {
            survey = surveys.find((x) => x.id === surveyId) ?? null
        })
        return survey
    }

    private _checkSurveyEligibility(surveyId: string | Survey): { eligible: boolean; reason?: string | undefined } {
        if (isNullish(this._surveyManager)) {
            return { eligible: false, reason: SURVEY_NOT_LOADED }
        }
        const survey = typeof surveyId === 'string' ? this._getSurveyById(surveyId) : surveyId
        if (!survey) {
            return { eligible: false, reason: 'Survey not found' }
        }
        return this._surveyManager.checkSurveyEligibility(survey)
    }

    private _checkSurveyRenderability(surveyId: string | Survey): { eligible: boolean; reason?: string | undefined } {
        if (!this._client?.canCapture) {
            return { eligible: false, reason: SURVEY_CAPTURING_DISABLED }
        }
        const survey = typeof surveyId === 'string' ? this._getSurveyById(surveyId) : surveyId
        if (isNullish(this._surveyManager)) {
            const reason = survey || this._hasCachedSurveys() ? SURVEY_NOT_LOADED : 'Survey not found'
            return { eligible: false, reason }
        }
        if (!survey) {
            return { eligible: false, reason: 'Survey not found' }
        }
        return this._surveyManager.checkSurveyRenderability(survey)
    }

    canRenderSurvey(surveyId: string | Survey): SurveyRenderReason {
        if (!this._requestRenderer() && isNullish(this._surveyManager)) {
            logger.warn('init was not called')
            return { visible: false, disabledReason: SURVEY_NOT_LOADED }
        }
        const eligibility = this._checkSurveyRenderability(surveyId)

        // Keep the callback/result shape identical when no disabled reason is present.
        // oxlint-disable-next-line typescript/consistent-type-assertions
        return { visible: eligibility.eligible, disabledReason: eligibility.reason } as SurveyRenderReason
    }

    canRenderSurveyAsync(surveyId: string, forceReload: boolean): Promise<SurveyRenderReason> {
        // Ensure surveys are loaded before checking
        // Using Promise to wrap the callback-based getSurveys method
        if (!this._requestRenderer() && isNullish(this._surveyManager)) {
            logger.warn('init was not called')
            return Promise.resolve({
                visible: false,
                disabledReason: SURVEY_NOT_LOADED,
            })
        }

        // oxlint-disable-next-line compat/compat
        return new Promise<SurveyRenderReason>((resolve) => {
            this.getSurveys((surveys) => {
                const survey = surveys.find((x) => x.id === surveyId) ?? null
                if (!survey) {
                    resolve({ visible: false, disabledReason: 'Survey not found' })
                } else {
                    const eligibility = this._checkSurveyRenderability(survey)
                    // oxlint-disable-next-line typescript/consistent-type-assertions
                    resolve({ visible: eligibility.eligible, disabledReason: eligibility.reason } as SurveyRenderReason)
                }
            }, forceReload)
        })
    }

    /**
     * Repeats a display call once a deferred renderer has loaded. Returns false when the call has
     * no definitions to display yet, or when no renderer is loading.
     */
    private _displayWhenRendererReady(survey: string | Survey, display: () => void): boolean {
        const rendererReady = this._requestRenderer()
        const isId = typeof survey === 'string'
        if (!rendererReady || (isId && !this._hasCachedSurveys())) {
            return false
        }
        const pending = { surveyId: isId ? survey : survey.id, display }
        this._pendingDisplays.push(pending)
        this._whenRendererSettles(rendererReady, () => {
            const index = this._pendingDisplays.indexOf(pending)
            if (index >= 0) {
                this._pendingDisplays.splice(index, 1)
                if (this._surveyManager) {
                    display()
                }
            }
        })
        return true
    }

    renderSurvey(surveyId: string | Survey, selector: string, properties?: Properties): void {
        if (!this._client?.canCapture) {
            return
        }
        if (this._displayWhenRendererReady(surveyId, () => this.renderSurvey(surveyId, selector, properties))) {
            return
        }
        if (isNullish(this._surveyManager)) {
            logger.warn('init was not called')
            return
        }
        const survey = typeof surveyId === 'string' ? this._getSurveyById(surveyId) : surveyId
        if (!survey?.id) {
            logger.warn('Survey not found')
            return
        }
        if (!IN_APP_SURVEY_TYPES.includes(survey.type)) {
            logger.warn(`Surveys of type ${survey.type} cannot be rendered in the app`)
            return
        }
        const elem = (typeof document === 'undefined' ? undefined : document)?.querySelector(selector)
        if (!elem) {
            logger.warn('Survey element not found')
            return
        }
        if (survey.appearance?.surveyPopupDelaySeconds) {
            logger.info(
                `Rendering survey ${survey.id} with delay of ${survey.appearance.surveyPopupDelaySeconds} seconds`
            )
            const timeout = setTimeout(() => {
                this._renderTimeouts.delete(timeout)
                if (this._disposed || !this._client?.canCapture) {
                    return
                }
                logger.info(
                    `Rendering survey ${survey.id} with delay of ${survey.appearance?.surveyPopupDelaySeconds} seconds`
                )
                this._surveyManager?.renderSurvey(survey, elem, properties)
                logger.info(`Survey ${survey.id} rendered`)
            }, survey.appearance.surveyPopupDelaySeconds * 1000)
            this._renderTimeouts.add(timeout)
            return
        }
        this._surveyManager.renderSurvey(survey, elem, properties)
    }

    displaySurvey(surveyId: string, options: DisplaySurveyOptions): void {
        if (!this._client?.canCapture) {
            return
        }
        if (this._displayWhenRendererReady(surveyId, () => this.displaySurvey(surveyId, options))) {
            return
        }
        if (isNullish(this._surveyManager)) {
            logger.warn('init was not called')
            return
        }
        const survey = this._getSurveyById(surveyId)
        if (!survey) {
            logger.warn('Survey not found')
            return
        }
        let surveyToDisplay = survey
        if (survey.appearance?.surveyPopupDelaySeconds && options.ignoreDelay) {
            surveyToDisplay = {
                ...survey,
                appearance: {
                    ...survey.appearance,
                    surveyPopupDelaySeconds: 0,
                },
            }
        }
        if (options.displayType !== DisplaySurveyType.Popover && options.initialResponses) {
            logger.warn('initialResponses is only supported for popover surveys. prefill will not be applied.')
        }
        if (options.ignoreConditions === false) {
            // Explicit display goes through eligibility only, not renderability: the event/action
            // trigger state lives in memory and is irrelevant when the caller asks to show the survey.
            const eligibility = this._checkSurveyEligibility(survey)
            if (!eligibility.eligible) {
                logger.warn('Survey is not eligible to be displayed: ', eligibility.reason)
                return
            }
        }
        if (options.displayType === DisplaySurveyType.Inline) {
            this.renderSurvey(surveyToDisplay, options.selector, options.properties)
            return
        }
        this._surveyManager.handlePopoverSurvey(surveyToDisplay, options)
    }

    cancelPendingSurvey(surveyId: string): void {
        this._pendingDisplays = this._pendingDisplays.filter((pending) => pending.surveyId !== surveyId)
        if (this._isRendererDeferred) {
            return
        }
        if (isNullish(this._surveyManager)) {
            logger.warn('init was not called')
            return
        }
        this._surveyManager.cancelSurvey(surveyId)
    }

    handlePageUnload(): void {
        this._surveyManager?.handlePageUnload?.()
    }
}
