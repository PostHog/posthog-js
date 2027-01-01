import RageClick from './extensions/rageclick'
import { CaptureResult, DeadClickCandidate, Properties, RemoteConfig, RemoteConfigResult } from './types'
import { PostHog } from './posthog-core'

import { document, window } from '@posthog/browser-common/utils/globals'
import {
    getEventTarget,
    getParentElement,
    shouldCaptureRageclick,
} from '@posthog/browser-common/utils/autocapture-utils'
import {
    DOM_EVENT_BEFOREUNLOAD,
    DOM_EVENT_VISIBILITYCHANGE,
    HEATMAPS_ENABLED_SERVER_SIDE,
    HEATMAPS_URL_ALLOWLIST,
} from './constants'
import {
    isArray,
    isNull,
    isNumber,
    isNullish,
    isEmptyObject,
    isObject,
    isString,
    isUndefined,
    stripUrlHash,
} from '@posthog/core'
import { createLogger } from '@posthog/browser-common/utils/logger'
import { isElementInToolbar, isElementNode, isTag } from '@posthog/browser-common/utils/element-utils'
import { DeadClicksAutocapture, isDeadClicksEnabledForHeatmaps } from './extensions/dead-clicks-autocapture'
import { includes } from '@posthog/core'
import { addEventListener } from '@posthog/browser-common/utils/general-utils'
import { maskQueryParams } from '@posthog/browser-common/utils/request-utils'
import { PERSONAL_DATA_URL_PARAMS, MASKED } from '@posthog/browser-common/utils/event-utils'
import type { Extension } from './extensions/types'
import { isUrlInHeatmapAllowlist } from './utils/heatmap-url-allowlist'

const DEFAULT_FLUSH_INTERVAL = 5000
export const MAX_BUFFERED_POINTS = 1000
export const MAX_PERSISTED_URL_ALLOWLIST_LENGTH = 2000
const PAGE_URL_PROPERTIES = [
    '$current_url',
    '$pathname',
    '$referrer',
    '$referring_domain',
    '$session_entry_url',
    '$session_entry_pathname',
    '$session_entry_referrer',
    '$session_entry_referring_domain',
]

const logger = /* @__PURE__ */ createLogger('[Heatmaps]')

type HeatmapEventBuffer =
    | {
          [key: string]: Properties[]
      }
    | undefined

function elementOrParentPositionMatches(el: Element | null, matches: string[], breakOnElement?: Element): boolean {
    let curEl: Element | null | false = el

    while (curEl && isElementNode(curEl) && !isTag(curEl, 'body')) {
        if (curEl === breakOnElement) {
            return false
        }

        let position: string | undefined
        try {
            position = (curEl.ownerDocument?.defaultView ?? window)?.getComputedStyle(curEl).position
        } catch {
            return false
        }

        if (includes(matches, position)) {
            return true
        }

        curEl = getParentElement(curEl)
    }

    return false
}

function isValidMouseEvent(e: unknown): e is MouseEvent {
    return isObject(e) && 'clientX' in e && 'clientY' in e && isNumber(e.clientX) && isNumber(e.clientY)
}

function shouldPoll(document: Document | undefined): boolean {
    return document?.visibilityState === 'visible'
}

function isValidUrlAllowlist(value: unknown): value is string[] {
    return isArray(value) && value.every((pattern) => isString(pattern) && pattern.length > 0)
}

function parseUrlAllowlist(value: RemoteConfig['heatmaps']): string[] | null {
    if (!isObject(value) || value.urlAllowlistEnforced !== true || value.captureMode === 'all') {
        return null
    }
    return value.captureMode === 'url_allowlist' && isValidUrlAllowlist(value.urlAllowlist) ? value.urlAllowlist : []
}

export class Heatmaps implements Extension {
    instance: PostHog
    rageclicks: RageClick
    _enabledServerSide: boolean = false

    private get _config() {
        return this.instance.config
    }

    _initialized = false
    _mouseMoveTimeout: ReturnType<typeof setTimeout> | undefined

    private _buffer: HeatmapEventBuffer
    private _mouseMoveCapturing = false
    private _consentChangedAt = 0
    private _flushInterval: ReturnType<typeof setInterval> | null = null
    private _deadClicksCapture: DeadClicksAutocapture | undefined
    private _deadClickPoints = new WeakMap<MouseEvent, { url: string; properties: Properties }>()
    private _onClickHandler: ((e: Event) => void) | undefined
    private _onMouseMoveHandler: ((e: Event) => void) | undefined
    private _flushHandler: (() => void) | undefined
    private _onVisibilityChange_handler: (() => void) | undefined
    private _urlAllowlist: string[] | null | undefined

    constructor(instance: PostHog) {
        this.instance = instance
        this._enabledServerSide = !!this.instance.persistence?.props[HEATMAPS_ENABLED_SERVER_SIDE]
        const persistedAllowlist = this.instance.persistence?.props[HEATMAPS_URL_ALLOWLIST]
        if (isNull(persistedAllowlist) || isValidUrlAllowlist(persistedAllowlist)) {
            this._urlAllowlist = persistedAllowlist
        }
        this.rageclicks = new RageClick(instance.config.rageclick)
    }

    initialize() {
        this.startIfEnabled()
    }

    public get flushIntervalMilliseconds(): number {
        let flushInterval = DEFAULT_FLUSH_INTERVAL
        if (isObject(this._config.capture_heatmaps) && this._config.capture_heatmaps.flush_interval_milliseconds) {
            flushInterval = this._config.capture_heatmaps.flush_interval_milliseconds
        }
        return flushInterval
    }

    public get isEnabled(): boolean {
        if (this._urlAllowlist?.length === 0) {
            return false
        }
        if (!isNullish(this._config.capture_heatmaps)) {
            return this._config.capture_heatmaps !== false
        }
        if (!isNullish(this._config.enable_heatmaps)) {
            return this._config.enable_heatmaps
        }
        return this._enabledServerSide
    }

    public startIfEnabled(): void {
        if (this.isEnabled) {
            // nested if here since we only want to run the else
            // if this.enabled === false
            // not if this method is called more than once
            if (this._initialized) {
                return
            }
            logger.info('starting...')
            this._setupListeners()
            this._onVisibilityChange()
        } else {
            clearInterval(this._flushInterval ?? undefined)
            this._removeListeners()
            this.getAndClearBuffer()
        }
    }

    public onRemoteConfig(result: RemoteConfigResult) {
        if (!result.ok) {
            return
        }

        const response = result.config
        if (!('heatmaps' in response)) {
            if (isUndefined(this._urlAllowlist)) {
                this._setUrlAllowlist(null)
            }
            return
        }

        const heatmaps = response['heatmaps']
        const urlAllowlist = parseUrlAllowlist(heatmaps)
        const optIn = !!heatmaps && urlAllowlist?.length !== 0

        const persistence = this.instance.persistence
        if (persistence) {
            persistence.register({ [HEATMAPS_ENABLED_SERVER_SIDE]: optIn })
            const canSaveUrlAllowlist =
                isNull(urlAllowlist) ||
                (!persistence._isCookieOnly() &&
                    JSON.stringify(urlAllowlist).length <= MAX_PERSISTED_URL_ALLOWLIST_LENGTH)
            if (heatmaps && canSaveUrlAllowlist) {
                persistence.register({ [HEATMAPS_URL_ALLOWLIST]: urlAllowlist })
            } else {
                persistence.unregister(HEATMAPS_URL_ALLOWLIST)
            }
        }
        // store this in-memory in case persistence is disabled
        this._enabledServerSide = optIn
        this._setUrlAllowlist(urlAllowlist)
        this.startIfEnabled()
    }

    private _setUrlAllowlist(urlAllowlist: string[] | null): void {
        this._urlAllowlist = urlAllowlist

        const buffer = this._buffer
        if (!urlAllowlist || !buffer || this._hasCaptureHooks) {
            return
        }
        for (const url of Object.keys(buffer)) {
            if (!isUrlInHeatmapAllowlist(url, urlAllowlist)) {
                delete buffer[url]
            }
        }
    }

    private get _hasCaptureHooks(): boolean {
        return !!(this._config.sanitize_properties || this._config.before_send)
    }

    public filterHeatmapEvent(event: CaptureResult): CaptureResult | undefined {
        const allowlist = this._urlAllowlist
        if (!allowlist) {
            return event
        }
        const pointsByUrl = event.properties['$heatmap_data']
        if (!isObject(pointsByUrl)) {
            return undefined
        }
        const allowedPoints: Record<string, unknown> = {}
        let hasAllowedPoints = false
        for (const url of Object.keys(pointsByUrl)) {
            if (isUrlInHeatmapAllowlist(url, allowlist)) {
                allowedPoints[url] = pointsByUrl[url]
                hasAllowedPoints = true
            }
        }
        if (!hasAllowedPoints) {
            return undefined
        }
        const properties: Properties = { ...event.properties, $heatmap_data: allowedPoints }
        for (const key of PAGE_URL_PROPERTIES) {
            delete properties[key]
        }
        const filtered: CaptureResult = { ...event, properties }
        delete filtered.$set_once
        return filtered
    }

    private _heatmapUrlFor(href: string | undefined): string | undefined {
        if (isUndefined(href)) {
            return undefined
        }
        const url = this._buildHeatmapUrl(href)
        if (this._urlAllowlist && !this._hasCaptureHooks && !isUrlInHeatmapAllowlist(url, this._urlAllowlist)) {
            logger.info('not capturing heatmap data, URL is not in the capture URL allowlist', url)
            return undefined
        }
        return url
    }

    private _buildHeatmapUrl(href: string): string {
        const rawUrl = this._config.disable_capture_url_hashes ? stripUrlHash(href) : href

        // mask url query params
        const maskPersonalDataProperties = this._config.mask_personal_data_properties
        const customPersonalDataProperties = this._config.custom_personal_data_properties

        const paramsToMask = maskPersonalDataProperties
            ? [...PERSONAL_DATA_URL_PARAMS, ...(customPersonalDataProperties || [])]
            : []

        return maskQueryParams(rawUrl, paramsToMask, MASKED)
    }

    public getAndClearBuffer(): HeatmapEventBuffer {
        const buffer = this._buffer
        this._buffer = undefined
        return buffer
    }

    public discardPending(): void {
        this._consentChangedAt = Date.now()
        this._deadClickPoints = new WeakMap()
        clearTimeout(this._mouseMoveTimeout)
        this._mouseMoveTimeout = undefined
        this.getAndClearBuffer()
    }

    private _onDeadClick(click: DeadClickCandidate): void {
        // heatmaps only plots click coordinates; this also rejects swipe candidates (never
        // expected on this path), since a swipe's TouchEvent has no clientX/clientY
        if (
            !isValidMouseEvent(click.originalEvent) ||
            click.timestamp <= this._consentChangedAt ||
            !this.instance.is_capturing()
        ) {
            return
        }
        const point = this._deadClickPoints.get(click.originalEvent)
        if (point) {
            this._deadClickPoints.delete(click.originalEvent)
            this._capture(point.url, { ...point.properties, type: 'deadclick' })
        }
    }

    private _onVisibilityChange(): void {
        // always clear the interval just in case
        if (this._flushInterval) {
            clearInterval(this._flushInterval)
        }

        this._flushInterval = shouldPoll(document)
            ? setInterval(this._flush.bind(this), this.flushIntervalMilliseconds)
            : null
    }

    private _setupListeners(): void {
        if (!window || !document) {
            return
        }

        this._flushHandler = this._flush.bind(this)
        addEventListener(window, DOM_EVENT_BEFOREUNLOAD, this._flushHandler)

        this._onClickHandler = (e) => this._onClick((e || window?.event) as MouseEvent)
        addEventListener(document, 'click', this._onClickHandler, { capture: true })

        this._onMouseMoveHandler = (e) => this._onMouseMove((e || window?.event) as MouseEvent)
        addEventListener(document, 'mousemove', this._onMouseMoveHandler, { capture: true })

        this._deadClicksCapture = new DeadClicksAutocapture(
            this.instance,
            isDeadClicksEnabledForHeatmaps,
            this._onDeadClick.bind(this)
        )
        this._deadClicksCapture.startIfEnabledOrStop()

        this._onVisibilityChange_handler = this._onVisibilityChange.bind(this)
        addEventListener(document, DOM_EVENT_VISIBILITYCHANGE, this._onVisibilityChange_handler)

        this._initialized = true
    }

    private _removeListeners(): void {
        if (!window || !document) {
            return
        }

        if (this._flushHandler) {
            window.removeEventListener(DOM_EVENT_BEFOREUNLOAD, this._flushHandler)
        }

        if (this._onClickHandler) {
            document.removeEventListener('click', this._onClickHandler, { capture: true })
        }

        if (this._onMouseMoveHandler) {
            document.removeEventListener('mousemove', this._onMouseMoveHandler, { capture: true })
        }

        if (this._onVisibilityChange_handler) {
            document.removeEventListener(DOM_EVENT_VISIBILITYCHANGE, this._onVisibilityChange_handler)
        }

        clearTimeout(this._mouseMoveTimeout)
        this._mouseMoveTimeout = undefined

        this._deadClicksCapture?.stop()
        this._deadClickPoints = new WeakMap()

        this._initialized = false
    }

    private _getProperties(e: MouseEvent, type: string): Properties {
        // We need to know if the target element is fixed or not
        // If fixed then we won't account for scrolling
        // If not then we will account for scrolling

        const scrollY = this.instance.scrollManager.scrollY()
        const scrollX = this.instance.scrollManager.scrollX()
        const scrollElement = this.instance.scrollManager.scrollElement()

        const isFixedOrSticky = elementOrParentPositionMatches(getEventTarget(e), ['fixed', 'sticky'], scrollElement)

        return {
            x: e.clientX + (isFixedOrSticky ? 0 : scrollX),
            y: e.clientY + (isFixedOrSticky ? 0 : scrollY),
            target_fixed: isFixedOrSticky,
            type,
        }
    }

    private _onClick(e: MouseEvent): void {
        // recording a heatmap point must never throw into the host page's event handlers
        try {
            if (isElementInToolbar(e.target) || !isValidMouseEvent(e) || !this.instance.is_capturing()) {
                return
            }

            const url = this._heatmapUrlFor(window?.location.href)
            if (isUndefined(url)) {
                return
            }

            const properties = this._getProperties(e, 'click')
            this._deadClickPoints.set(e, { url, properties })

            if (
                this.rageclicks?.isRageClick(e.clientX, e.clientY, new Date().getTime(), getEventTarget(e)) &&
                shouldCaptureRageclick(getEventTarget(e), this.instance.config.rageclick)
            ) {
                this._capture(url, {
                    ...properties,
                    type: 'rageclick',
                })
            }

            this._capture(url, properties)
        } catch (err) {
            logger.error('failed to record click', err)
        }
    }

    private _onMouseMove(e: Event): void {
        try {
            if (isElementInToolbar(e.target) || !isValidMouseEvent(e)) {
                return
            }

            if (isUndefined(this._mouseMoveTimeout)) {
                this._mouseMoveCapturing = this.instance.is_capturing()
            }

            const href = window?.location.href
            clearTimeout(this._mouseMoveTimeout)

            this._mouseMoveTimeout = setTimeout(() => {
                this._mouseMoveTimeout = undefined
                try {
                    if (!this._mouseMoveCapturing || !this.instance.is_capturing() || window?.location.href !== href) {
                        return
                    }
                    const url = this._heatmapUrlFor(href)
                    if (isUndefined(url)) {
                        return
                    }
                    this._capture(url, this._getProperties(e as MouseEvent, 'mousemove'))
                } catch (err) {
                    logger.error('failed to record mousemove', err)
                }
            }, 500)
        } catch (err) {
            logger.error('failed to record mousemove', err)
        }
    }

    private _capture(url: string, properties: Properties): void {
        if (this._bufferedPointCount() >= MAX_BUFFERED_POINTS && !this._canFlush()) {
            return
        }

        this._buffer = this._buffer || {}

        if (!this._buffer[url]) {
            this._buffer[url] = []
        }

        this._buffer[url].push(properties)

        if (this._bufferedPointCount() >= MAX_BUFFERED_POINTS) {
            this._flush()
        }
    }

    private _bufferedPointCount(): number {
        const buffer = this._buffer
        if (!buffer) {
            return 0
        }
        let count = 0
        for (const url of Object.keys(buffer)) {
            count += buffer[url].length
        }
        return count
    }

    private _canFlush(): boolean {
        return !isUndefined(this._urlAllowlist) || this.instance._shouldDisableFlags()
    }

    private _flush(): void {
        this.instance._reconcileConsentBeforeCapture?.()
        if (!this._buffer || isEmptyObject(this._buffer) || !this._canFlush()) {
            return
        }

        this.instance.capture('$$heatmap', {
            $heatmap_data: this.getAndClearBuffer(),
        })
    }
}
