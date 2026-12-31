import type { Properties } from '@posthog/types'
import type { Survey, SurveyCallback, DisplaySurveyPopoverOptions } from './types/surveys'

export const SURVEYS = '$surveys'
export const SURVEYS_LOADED_AT = '$surveys_loaded_at'
// How long the cached `$surveys` definitions are considered fresh. After this, the next
// `getSurveys` call serves the cache immediately but kicks off a background refresh so
// server-side changes (e.g. a survey switched from popover to API) propagate to a
// long-lived tab without needing a page reload.
export const SURVEYS_CACHE_TTL_MS = 5 * 60 * 1000 // 5 minutes
// After a failed background refresh we back off for the same window as the cache TTL before
// trying again. Aliased to make the shared duration intentional rather than coincidental.
export const SURVEYS_REFRESH_BACKOFF_MS = SURVEYS_CACHE_TTL_MS
// When a load fails with nothing cached there are no surveys to show, so we retry after this long and double the wait
// each time up to SURVEYS_REFRESH_BACKOFF_MS.
export const SURVEYS_LOAD_BACKOFF_MS = 5 * 1000 // 5 seconds
export const LOAD_EXT_NOT_FOUND = 'PostHog loadExternalDependency extension not found.'

export interface SurveysConfig {
    disableSurveys: boolean
    cookielessMode: boolean
    advancedEnableSurveys: boolean
    requestTimeoutMs: number
    prefillFromUrl?: boolean | undefined
    automaticDisplay?: boolean | undefined
    featureFlagEvaluation?: boolean | undefined
    overrideLanguage?: string | null | undefined
    uiHost?: string | undefined
    get_current_url?: ((url: string) => string) | undefined
    prepareStylesheet?: ((stylesheet: HTMLStyleElement) => HTMLStyleElement | null) | undefined
}

/** Rendering and eligibility operations used by the surveys lifecycle. */
export interface SurveysManager {
    clearInMemoryInProgressSurveyState?(): void
    getActiveMatchingSurveys(callback: SurveyCallback, forceReload?: boolean): void
    checkSurveyEligibility(survey: Survey): { eligible: boolean; reason?: string | undefined }
    checkSurveyRenderability(survey: Survey): { eligible: boolean; reason?: string | undefined }
    renderSurvey(survey: Survey, element: Element, properties?: Properties): void
    handlePopoverSurvey(survey: Survey, options?: DisplaySurveyPopoverOptions): void
    cancelSurvey(surveyId: string): void
    handlePageUnload?(): void
    startAutomaticDisplay?(): void
    dispose?(): void
}

/** Trigger state owned by the host's event/action receiver. */
export interface SurveysEventReceiver {
    register(surveys: Survey[]): void
    replace(surveys: Survey[]): void
    reset(): void
    dispose(): void
    getSurveys(): string[]
    getActivationTimestamp(surveyId: string): number | undefined
}

export interface SurveysExtensionHost {
    generateSurveys?: ((isSurveysEnabled: boolean) => SurveysManager) | undefined
    loadExternalDependency?: ((callback: (error?: unknown) => void) => void) | undefined
}

export interface SurveysConfigSource {
    get(): Readonly<SurveysConfig>
    getExtensions(): SurveysExtensionHost | undefined
    onMatchingConditionsChanged?(callback: () => void): () => void
}

export const SURVEYS_ACTIVATED = '$surveys_activated'
export const SURVEYS_ACTIVATED_SESSION = '$surveys_activated_session'
export const SURVEYS_ACTIVATED_TIMESTAMPS = '$surveys_activated_timestamps'
