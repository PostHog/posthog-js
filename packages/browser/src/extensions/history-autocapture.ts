import { PostHog } from '../posthog-core'
import { EVENT_PAGEVIEW } from '../constants'
import { window } from '@posthog/browser-common/utils/globals'
import { addEventListener } from '@posthog/browser-common/utils/general-utils'
import { convertToURL } from '@posthog/browser-common/utils/request-utils'
import { logger } from '@posthog/browser-common/utils/logger'
import { patch } from './replay/rrweb-plugins/patch'
import { isFunction, isNullish, isObject } from '@posthog/core'
import type { CapturePageviewOptions } from '../types'
import type { Extension } from './types'

type HistoryLocation = Pick<Location, 'pathname' | 'search' | 'hash'>

const HISTORY_AUTOCAPTURE_MARKER = '__posthog_history_autocapture__'

type HistoryWrapper = {
    [HISTORY_AUTOCAPTURE_MARKER]?: boolean
    __posthog_layer__?: { next?: unknown }
    __rrweb_layer__?: { next?: unknown }
}

// Check the full wrapper chain instead of just `__posthog_wrapped__`, since other PostHog
// features (e.g. surveys) also patch `window.history` using the shared `patch` helper.
function hasHistoryAutocaptureLayer(method: unknown): boolean {
    const seen: unknown[] = []
    let current: unknown = method
    while (isFunction(current) && seen.indexOf(current) === -1) {
        const wrapped = current as HistoryWrapper
        if (wrapped[HISTORY_AUTOCAPTURE_MARKER]) {
            return true
        }
        seen.push(current)
        const layer = wrapped.__posthog_layer__ ?? wrapped.__rrweb_layer__
        current = layer?.next
    }
    return false
}

/**
 * Captures pageviews when selected URL components change through the history API, browser back/forward navigation,
 * or hash navigation.
 */
export class HistoryAutocapture implements Extension {
    private _instance: PostHog
    private _popstateListener: (() => void) | undefined
    private _hashchangeListener: (() => void) | undefined
    private _lastLocation: HistoryLocation | undefined
    private _pendingPageview: (() => void) | undefined
    private _isFlushingPageview = false

    constructor(instance: PostHog) {
        this._instance = instance
        this._lastLocation = this._getCurrentLocation()
    }

    initialize() {
        this.startIfEnabled()
    }

    public get isEnabled(): boolean {
        const options = this._getCaptureOptions()
        return !!(options.path || options.search || this._shouldCaptureHashChanges(options))
    }

    public startIfEnabled(): void {
        if (this.isEnabled) {
            logger.info('History API monitoring enabled, starting...')
            this.monitorHistoryChanges()
        }
    }

    public startIfEnabledOrStop(): void {
        this.stop()
        this._lastLocation = this._getCurrentLocation()
        this.startIfEnabled()
    }

    public stop(): void {
        if (this._popstateListener) {
            this._popstateListener()
        }
        this._popstateListener = undefined

        if (this._hashchangeListener) {
            this._hashchangeListener()
        }
        this._hashchangeListener = undefined

        logger.info('History API monitoring stopped')
    }

    public monitorHistoryChanges(): void {
        if (!window || !window.history) {
            return
        }

        this._patchHistoryMethod('pushState')
        this._patchHistoryMethod('replaceState')

        this._setupPopstateListener()
        if (this._shouldCaptureHashChanges()) {
            this._setupHashchangeListener()
        }
    }

    private _patchHistoryMethod(method: 'pushState' | 'replaceState'): void {
        if (!window || hasHistoryAutocaptureLayer(window.history[method])) {
            return
        }

        // Old fashioned, we could also use arrow functions but I think the closure for a patch is more reliable
        const self = this
        patch(window.history, method, (originalMethod) => {
            const patchedHistoryMethod = function patchedHistoryMethod(
                this: History,
                state: any,
                title: string,
                url?: string | URL | null
            ): void {
                if (self._isUrlChanging(url)) {
                    self._flushPendingPageview()
                }
                ;(originalMethod as (state: any, title: string, url?: string | URL | null) => void).call(
                    this,
                    state,
                    title,
                    url
                )
                // Navigations made while a pageview is being sent, or while routers render a back/forward traversal
                // inside the popstate event, are captured right away so code that already ran can't precede them.
                self._capturePageview(method, !self._isFlushingPageview && window?.event?.type !== 'popstate')
            }
            Object.defineProperty(patchedHistoryMethod, HISTORY_AUTOCAPTURE_MARKER, {
                enumerable: false,
                value: true,
            })
            return patchedHistoryMethod
        })
    }

    private _getCurrentLocation(): HistoryLocation | undefined {
        const location = window?.location

        if (!location?.pathname) {
            return
        }

        return {
            pathname: location.pathname,
            search: location.search,
            hash: location.hash,
        }
    }

    private _getCaptureOptions(): CapturePageviewOptions {
        const capturePageview = this._instance.config.capture_pageview

        if (capturePageview === 'history_change') {
            return { path: true }
        }

        return isObject(capturePageview) ? capturePageview : {}
    }

    private _shouldCaptureHashChanges(options: CapturePageviewOptions = this._getCaptureOptions()): boolean {
        return !!options.hash && !this._instance.config.disable_capture_url_hashes
    }

    private _hasLocationChanged(currentLocation: HistoryLocation): boolean {
        const options = this._getCaptureOptions()
        const lastLocation = this._lastLocation

        return !!(
            lastLocation &&
            ((options.path && currentLocation.pathname !== lastLocation.pathname) ||
                (options.search && currentLocation.search !== lastLocation.search) ||
                (this._shouldCaptureHashChanges(options) && currentLocation.hash !== lastLocation.hash))
        )
    }

    private _capturePageview(
        navigationType: 'pushState' | 'replaceState' | 'popstate' | 'hashchange',
        defer = false
    ): void {
        try {
            if (!defer) {
                this._flushPendingPageview()
            }

            const currentLocation = this._getCurrentLocation()

            if (!currentLocation) {
                return
            }

            if (this._hasLocationChanged(currentLocation)) {
                const capturePageview = () =>
                    this._instance.capture(EVENT_PAGEVIEW, { navigation_type: navigationType })
                if (defer) {
                    // Routers can set the new route's document.title after calling the history API in the same task,
                    // so the pageview (which reads the title) is captured once that task's synchronous work is done.
                    this._pendingPageview = capturePageview
                    Promise.resolve().then(() => this._flushPendingPageview())
                } else {
                    capturePageview()
                }
            }

            this._lastLocation = currentLocation
        } catch (error) {
            logger.error(`Error capturing ${navigationType} pageview`, error)
        }
    }

    private _isUrlChanging(url?: string | URL | null): boolean {
        if (isNullish(url) || !window) {
            return false
        }
        return convertToURL(String(url))?.href !== window.location?.href
    }

    // Captures a deferred pageview before the URL changes again, so it keeps the URL it was scheduled for.
    private _flushPendingPageview(): void {
        const pendingPageview = this._pendingPageview
        if (!pendingPageview) {
            return
        }
        this._pendingPageview = undefined
        this._isFlushingPageview = true
        try {
            pendingPageview()
        } catch (error) {
            logger.error('Error capturing deferred pageview', error)
        } finally {
            this._isFlushingPageview = false
        }
        // The URL can also change without the history API (e.g. assigning location.hash) before the pageview is
        // sent, so later changes are compared against the URL that was actually captured.
        this._lastLocation = this._getCurrentLocation()
    }

    private _setupPopstateListener(): void {
        if (this._popstateListener) {
            return
        }

        const handler = () => {
            this._capturePageview('popstate')
        }

        addEventListener(window, 'popstate', handler)
        this._popstateListener = () => {
            if (window) {
                window.removeEventListener('popstate', handler)
            }
        }
    }

    private _setupHashchangeListener(): void {
        if (this._hashchangeListener) {
            return
        }

        const handler = () => {
            this._capturePageview('hashchange')
        }

        addEventListener(window, 'hashchange', handler)
        this._hashchangeListener = () => {
            if (window) {
                window.removeEventListener('hashchange', handler)
            }
        }
    }
}
