import { PostHog } from './posthog-core'
import { navigator, window } from '@posthog/browser-common/utils/globals'
import {
    WebExperiment,
    WebExperimentsCallback,
    WebExperimentTransform,
    WebExperimentUrlMatchType,
    WebExperimentVariant,
} from './web-experiments-types'
import { WEB_EXPERIMENTS } from './constants'
import { isNullish, isString } from '@posthog/core'
import { getQueryParam } from '@posthog/browser-common/utils/request-utils'
import { isMatchingRegex } from '@posthog/browser-common/utils/regex-utils'
import { propertyComparisons } from '@posthog/browser-common/utils/property-utils'
import { applyUrlTargetingOverride } from '@posthog/browser-common/utils/url-targeting-utils'
import { logger } from '@posthog/browser-common/utils/logger'
import { isLikelyBot } from '@posthog/browser-common/utils/blocked-uas'
import { getCampaignParams } from '@posthog/browser-common/utils/event-utils'
import { Extension } from './extensions/types'
import { assignableWindow, HtmlSanitizerFactory } from './utils/globals'
import { getExtensionLoader } from './utils/extension-loader'

const BOT_REFUSE_MSG = 'Refusing to render web experiment since the viewer is a likely bot'

export const webExperimentUrlValidationMap: Record<
    WebExperimentUrlMatchType,
    (conditionsUrl: string, href: string) => boolean
> = {
    icontains: (conditionsUrl, href) => href.toLowerCase().indexOf(conditionsUrl.toLowerCase()) > -1,
    not_icontains: (conditionsUrl, href) => href.toLowerCase().indexOf(conditionsUrl.toLowerCase()) === -1,
    regex: (conditionsUrl, href) => isMatchingRegex(href, conditionsUrl),
    not_regex: (conditionsUrl, href) => propertyComparisons.not_regex([conditionsUrl], [href]),
    exact: (conditionsUrl, href) => href === conditionsUrl,
    is_not: (conditionsUrl, href) => href !== conditionsUrl,
}

export class WebExperiments implements Extension {
    private _flagToExperiments?: Map<string, WebExperiment>
    private _evaluationGenerations = new Map<string, number>()
    // Set while the sanitizer downloads. Later batches queue behind it so transforms keep their original order.
    private _pendingTransforms?: ((createHtmlSanitizer: HtmlSanitizerFactory | undefined) => void)[]

    private get _config() {
        return this._instance.config
    }

    constructor(private _instance: PostHog) {
        this._instance.onFeatureFlags((flags: string[]) => {
            this.onFeatureFlags(flags)
        })
    }

    // Activation is driven by the onFeatureFlags callback registered in the constructor. The sanitizer download
    // starts here so it runs in parallel with the /flags and experiments requests instead of after them.
    initialize() {
        if (
            this._config.disable_web_experiments ||
            this._config.disable_external_dependency_loading ||
            this._is_bot() ||
            assignableWindow.__PosthogExtensions__?.webExperiments?.createHtmlSanitizer
        ) {
            return
        }
        getExtensionLoader(this._instance)?.(this._instance, 'web-experiments', () => {})
    }

    onFeatureFlags(flags: string[]) {
        if (this._is_bot()) {
            WebExperiments._logInfo(BOT_REFUSE_MSG)
            return
        }

        if (this._config.disable_web_experiments) {
            return
        }

        if (isNullish(this._flagToExperiments)) {
            // Indicates first load so we trigger the loaders
            this._flagToExperiments = new Map<string, WebExperiment>()
            this.loadIfEnabled()
            this.previewWebExperiment()
            return
        }

        WebExperiments._logInfo('applying feature flags', flags)
        flags.forEach((flag) => {
            if (this._flagToExperiments && this._flagToExperiments?.has(flag)) {
                const selectedVariant = this._instance.getFeatureFlag(flag) as unknown as string
                const webExperiment = this._flagToExperiments?.get(flag)
                const generation = this._nextEvaluation(flag)
                if (selectedVariant && webExperiment?.variants[selectedVariant]) {
                    this._applyVariantForFlag(webExperiment, selectedVariant, flag, generation)
                }
            }
        })
    }

    previewWebExperiment() {
        const location = WebExperiments.getWindowLocation()
        if (location?.search) {
            const experimentID = getQueryParam(location?.search, '__experiment_id')
            const variant = getQueryParam(location?.search, '__experiment_variant')
            if (experimentID && variant) {
                WebExperiments._logInfo(`previewing web experiments ${experimentID} && ${variant}`)
                this.getWebExperiments(
                    (webExperiments) => {
                        this._showPreviewWebExperiment(parseInt(experimentID), variant, webExperiments)
                    },
                    false,
                    true
                )
            }
        }
    }

    loadIfEnabled() {
        if (this._config.disable_web_experiments) {
            return
        }

        this.getWebExperimentsAndEvaluateDisplayLogic()
    }

    public getWebExperimentsAndEvaluateDisplayLogic = (forceReload: boolean = false): void => {
        this.getWebExperiments((webExperiments) => {
            WebExperiments._logInfo(`retrieved web experiments from the server`)
            this._flagToExperiments = new Map<string, WebExperiment>()
            // Experiments that share a flag are evaluated together, so they must not supersede each other.
            const passGenerations = new Map<string, number>()

            webExperiments.forEach((webExperiment) => {
                if (webExperiment.feature_flag_key) {
                    if (this._flagToExperiments) {
                        WebExperiments._logInfo(
                            `setting flag key `,
                            webExperiment.feature_flag_key,
                            ` to web experiment `,
                            webExperiment
                        )
                        this._flagToExperiments?.set(webExperiment.feature_flag_key, webExperiment)
                    }

                    const flag = webExperiment.feature_flag_key
                    const selectedVariant = this._instance.getFeatureFlag(flag)
                    let generation = passGenerations.get(flag)
                    if (isNullish(generation)) {
                        generation = this._nextEvaluation(flag)
                        passGenerations.set(flag, generation)
                    }
                    if (isString(selectedVariant) && webExperiment.variants[selectedVariant]) {
                        this._applyVariantForFlag(webExperiment, selectedVariant, flag, generation)
                    }
                } else if (webExperiment.variants) {
                    for (const variant in webExperiment.variants) {
                        const testVariant = webExperiment.variants[variant]
                        const matchTest = WebExperiments._matchesTestVariant(testVariant, this._instance)
                        if (matchTest) {
                            this._applyTransforms(webExperiment.name, variant, testVariant.transforms, () =>
                                WebExperiments._matchesTestVariant(testVariant, this._instance)
                            )
                        }
                    }
                }
            })
        }, forceReload)
    }

    public getWebExperiments(callback: WebExperimentsCallback, forceReload: boolean, previewing?: boolean) {
        if (this._config.disable_web_experiments && !previewing) {
            return callback([])
        }

        const existingWebExperiments = this._instance.get_property(WEB_EXPERIMENTS)
        if (existingWebExperiments && !forceReload) {
            return callback(existingWebExperiments)
        }

        this._instance._send_request({
            url: this._instance.requestRouter.endpointFor('api', `/api/web_experiments/?token=${this._config.token}`),
            method: 'GET',
            timestampMode: 'query',
            callback: (response) => {
                if (response.statusCode !== 200 || !response.json) {
                    return callback([])
                }
                const webExperiments = response.json.experiments || []
                return callback(webExperiments)
            },
        })
    }

    private _showPreviewWebExperiment(experimentID: number, variant: string, webExperiments: WebExperiment[]) {
        const previewExperiments = webExperiments.filter((exp) => exp.id === experimentID)
        if (previewExperiments && previewExperiments.length > 0) {
            WebExperiments._logInfo(
                `Previewing web experiment [${previewExperiments[0].name}] with variant [${variant}]`
            )
            this._applyTransforms(
                previewExperiments[0].name,
                variant,
                previewExperiments[0].variants[variant].transforms
            )
        }
    }
    // A variant carries its own URL conditions whether or not the experiment runs on a feature flag, so the
    // flag only decides who sees the variant, never which pages it changes.
    private _applyVariantForFlag(webExperiment: WebExperiment, variant: string, flag: string, generation: number) {
        const testVariant = webExperiment.variants[variant]
        if (!WebExperiments._matchUrlConditions(testVariant, this._instance)) {
            WebExperiments._logInfo(
                `skipping variant ${variant} of experiment ${webExperiment.name} because this page does not match its url conditions`
            )
            return
        }
        this._applyTransforms(
            webExperiment.name,
            variant,
            testVariant.transforms,
            () =>
                this._evaluationGenerations.get(flag) === generation &&
                this._instance.getFeatureFlag(flag, { send_event: false }) === variant &&
                WebExperiments._matchUrlConditions(testVariant, this._instance)
        )
    }

    // HTML transforms can wait for the sanitizer download, so each evaluation supersedes any pending
    // apply from an earlier one. Otherwise a variant could land after the flag moved on.
    private _nextEvaluation(flag: string): number {
        const generation = (this._evaluationGenerations.get(flag) ?? 0) + 1
        this._evaluationGenerations.set(flag, generation)
        return generation
    }

    private static _matchesTestVariant(testVariant: WebExperimentVariant, instance: PostHog) {
        if (isNullish(testVariant.conditions)) {
            return false
        }
        return (
            WebExperiments._matchUrlConditions(testVariant, instance) && WebExperiments._matchUTMConditions(testVariant)
        )
    }

    private static _matchUrlConditions(testVariant: WebExperimentVariant, instance: PostHog): boolean {
        if (isNullish(testVariant.conditions) || isNullish(testVariant.conditions?.url)) {
            return true
        }

        const location = WebExperiments.getWindowLocation()
        if (location) {
            // honors the `get_current_url` config hook so apps that rewrite their URL can target experiments correctly
            const href = applyUrlTargetingOverride(instance, location.href)
            const urlCheck = testVariant.conditions?.url
                ? webExperimentUrlValidationMap[testVariant.conditions?.urlMatchType ?? 'icontains'](
                      testVariant.conditions.url,
                      href
                  )
                : true
            return urlCheck
        }

        return false
    }

    public static getWindowLocation(): Location | undefined {
        return window?.location
    }

    private static _matchUTMConditions(testVariant: WebExperimentVariant): boolean {
        if (isNullish(testVariant.conditions) || isNullish(testVariant.conditions?.utm)) {
            return true
        }
        const campaignParams = getCampaignParams()
        if (campaignParams['utm_source']) {
            const utmCampaignMatched = testVariant.conditions?.utm?.utm_campaign
                ? testVariant.conditions?.utm?.utm_campaign == campaignParams['utm_campaign']
                : true

            const utmSourceMatched = testVariant.conditions?.utm?.utm_source
                ? testVariant.conditions?.utm?.utm_source == campaignParams['utm_source']
                : true

            const utmMediumMatched = testVariant.conditions?.utm?.utm_medium
                ? testVariant.conditions?.utm?.utm_medium == campaignParams['utm_medium']
                : true

            const utmTermMatched = testVariant.conditions?.utm?.utm_term
                ? testVariant.conditions?.utm?.utm_term == campaignParams['utm_term']
                : true

            return utmCampaignMatched && utmMediumMatched && utmTermMatched && utmSourceMatched
        }

        return false
    }

    private static _logInfo(msg: string, ...args: any[]) {
        logger.info(`[WebExperiments] ${msg}`, args)
    }

    private static _logWarn(msg: string, ...args: any[]) {
        logger.warn(`[WebExperiments] ${msg}`, args)
    }

    private _applyTransforms(
        experiment: string,
        variant: string,
        transforms: WebExperimentTransform[],
        isCurrent: () => boolean = () => true
    ) {
        if (this._is_bot()) {
            WebExperiments._logInfo(BOT_REFUSE_MSG)
            return
        }

        if (variant === 'control') {
            WebExperiments._logInfo('Control variants leave the page unmodified.')
            return
        }

        const applyLater = (createHtmlSanitizer: HtmlSanitizerFactory | undefined) => {
            // The config, flag, URL or page may have changed while the sanitizer was downloading.
            if (this._config.disable_web_experiments || this._is_bot() || !isCurrent()) {
                WebExperiments._logInfo(`skipping stale variant ${variant} for experiment ${experiment}`)
                return
            }
            WebExperiments._runTransforms(experiment, variant, transforms, createHtmlSanitizer)
        }
        if (this._pendingTransforms) {
            this._pendingTransforms.push(applyLater)
            return
        }

        const createHtmlSanitizer = assignableWindow.__PosthogExtensions__?.webExperiments?.createHtmlSanitizer
        if (createHtmlSanitizer || !transforms.some((transform) => transform.selector && transform.html)) {
            return WebExperiments._runTransforms(experiment, variant, transforms, createHtmlSanitizer)
        }
        const pending = (this._pendingTransforms = [applyLater])
        this._loadHtmlSanitizer((loaded) => {
            this._pendingTransforms = undefined
            pending.forEach((apply) => apply(loaded))
        })
    }

    private static _runTransforms(
        experiment: string,
        variant: string,
        transforms: WebExperimentTransform[],
        createHtmlSanitizer: HtmlSanitizerFactory | undefined
    ) {
        transforms.forEach((transform) => {
            if (transform.selector) {
                WebExperiments._logInfo(
                    `applying transform of variant ${variant} for experiment ${experiment} `,
                    transform
                )

                // oxlint-disable-next-line no-restricted-globals
                const elements = document?.querySelectorAll(transform.selector)
                if (!elements?.length) {
                    // The flag still counts the exposure, so without this the variant reads as a null result.
                    WebExperiments._logWarn(
                        `no element on this page matches selector ${transform.selector} of variant ${variant} for experiment ${experiment}`
                    )
                    return
                }
                const sanitize = transform.html && createHtmlSanitizer?.(transform.html)
                elements.forEach((element) => {
                    // Sanitized plain text can still execute inside existing HTML or SVG script elements.
                    if (element.localName.toLowerCase() === 'script') {
                        return
                    }

                    const htmlElement = element as HTMLElement
                    if (sanitize) {
                        htmlElement.innerHTML = sanitize(element)
                    }

                    if (transform.css) {
                        htmlElement.setAttribute('style', transform.css)
                    }
                })
            }
        })
    }

    // Without the sanitizer, HTML is skipped so a blocked or failed download never applies unsanitized markup.
    private _loadHtmlSanitizer(callback: (createHtmlSanitizer: HtmlSanitizerFactory | undefined) => void) {
        const skipHtml = (error?: string | Event) => {
            WebExperiments._logWarn('skipping html transforms because the sanitizer could not be loaded', error)
            callback(undefined)
        }
        const loadExternalDependency = getExtensionLoader(this._instance)
        if (!loadExternalDependency) {
            return skipHtml()
        }
        loadExternalDependency(this._instance, 'web-experiments', (error) => {
            const loaded = assignableWindow.__PosthogExtensions__?.webExperiments?.createHtmlSanitizer
            if (error || !loaded) {
                return skipHtml(error)
            }
            callback(loaded)
        })
    }

    _is_bot(): boolean | undefined {
        if (navigator && this._instance) {
            return isLikelyBot(navigator, this._config.custom_blocked_useragents)
        } else {
            return undefined
        }
    }
}
