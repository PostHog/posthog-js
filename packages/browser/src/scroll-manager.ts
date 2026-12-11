import { window } from '@posthog/browser-common/utils/globals'
import { PostHog } from './posthog-core'
import { addEventListener } from '@posthog/browser-common/utils/general-utils'
import { isArray, trySafe } from '@posthog/core'

export interface ScrollContext {
    // scroll is how far down the page the user has scrolled,
    // content is how far down the page the user can view content
    // (e.g. if the page is 1000 tall, but the user's screen is only 500 tall,
    // and they don't scroll at all, then scroll is 0 and content is 500)
    maxScrollHeight?: number
    maxScrollY?: number
    lastScrollY?: number
    maxContentHeight?: number
    maxContentY?: number
    lastContentY?: number
}

// This class is responsible for tracking scroll events and maintaining the scroll context
export class ScrollManager {
    private _context: ScrollContext | undefined
    // The first sample after a reset can read the previous page, because some routers (e.g. the Next.js Pages Router)
    // call pushState before rendering the new page. The next real measurement replaces it if the content height changed.
    private _hasProvisionalSample = false
    private _contentResizeObserver: ResizeObserver | undefined
    private _observedRoot: Element | undefined

    constructor(private _instance: PostHog) {}

    private get _scrollRoot() {
        return this._instance.config.scroll_root_selector
    }

    getContext(): ScrollContext | undefined {
        return this._context
    }

    resetContext(): ScrollContext | undefined {
        const ctx = this._context
        this._context = undefined
        this._hasProvisionalSample = true

        // Not _measure: this sample must stay provisional
        setTimeout(this._updateScrollData, 0)
        trySafe(() => this._observeContentResize())

        return ctx
    }

    private _measure = () => {
        if (this._hasProvisionalSample) {
            const el = this.scrollElement()
            // A router can remove the scroll root before mounting its replacement
            if (!el) {
                return
            }
            this._hasProvisionalSample = false
            if (el.scrollHeight !== this._context?.maxContentHeight) {
                this._context = undefined
            }
        }
        this._updateScrollData()
    }

    private _onContentResize = () => {
        const el = this.scrollElement()
        if (!el) {
            return
        }
        if (el !== this._observedRoot) {
            trySafe(() => this._observeContentResize())
        }
        // ResizeObserver also fires once on observe(), possibly before the new page renders
        if (this._context && el.scrollHeight !== this._context.maxContentHeight && this._instance.is_capturing()) {
            this._measure()
        }
    }

    // Leaving an unscrolled long page for a short one fires no scroll event, so watch the content height instead
    private _observeContentResize() {
        const ResizeObserverImpl = window?.ResizeObserver
        if (this._instance.config.disable_scroll_properties || !ResizeObserverImpl) {
            return
        }
        const el = this.scrollElement()
        if (!el) {
            return
        }
        this._contentResizeObserver = this._contentResizeObserver ?? new ResizeObserverImpl(this._onContentResize)
        this._contentResizeObserver.disconnect()
        this._contentResizeObserver.observe(el)
        this._observedRoot = el
        // A fixed-height root (html { height: 100% }) doesn't resize with its content, but an auto-height body does
        const body = window?.document?.body
        if (!this._scrollRoot && body) {
            this._contentResizeObserver.observe(body)
        }
    }

    private _updateScrollData = () => {
        if (!this._context) {
            this._context = {}
        }

        const el = this.scrollElement()

        const scrollY = this.scrollY()
        const scrollHeight = el ? Math.max(0, el.scrollHeight - el.clientHeight) : 0
        const contentY = scrollY + (el?.clientHeight || 0)
        const contentHeight = el?.scrollHeight || 0

        this._context.lastScrollY = Math.ceil(scrollY)
        this._context.maxScrollY = Math.max(scrollY, this._context.maxScrollY ?? 0)
        this._context.maxScrollHeight = Math.max(scrollHeight, this._context.maxScrollHeight ?? 0)

        this._context.lastContentY = contentY
        this._context.maxContentY = Math.max(contentY, this._context.maxContentY ?? 0)
        this._context.maxContentHeight = Math.max(contentHeight, this._context.maxContentHeight ?? 0)
    }

    // `capture: true` is required to get scroll events for other scrollable elements
    // on the page, not just the window
    // see https://developer.mozilla.org/en-US/docs/Web/API/EventTarget/addEventListener#usecapture
    startMeasuringScrollPosition() {
        addEventListener(window, 'scroll', this._measure, { capture: true })
        addEventListener(window, 'scrollend', this._measure, { capture: true })
        addEventListener(window, 'resize', this._measure)
    }

    public scrollElement(): Element | undefined {
        if (this._scrollRoot) {
            const selectors = isArray(this._scrollRoot) ? this._scrollRoot : [this._scrollRoot]
            for (const selector of selectors) {
                const element = window?.document?.querySelector(selector)
                if (element) {
                    return element
                }
            }
            return undefined
        } else {
            return window?.document?.documentElement
        }
    }

    private _scrollPosition(axis: 'x' | 'y'): number {
        const elementKey = axis === 'y' ? 'scrollTop' : 'scrollLeft'
        if (this._scrollRoot) {
            const element = this.scrollElement()
            return (element && element[elementKey]) || 0
        }

        if (!window) {
            return 0
        }
        return axis === 'y'
            ? window.scrollY || window.pageYOffset || window.document?.documentElement?.scrollTop || 0
            : window.scrollX || window.pageXOffset || window.document?.documentElement?.scrollLeft || 0
    }

    public scrollY(): number {
        return this._scrollPosition('y')
    }

    public scrollX(): number {
        return this._scrollPosition('x')
    }
}
