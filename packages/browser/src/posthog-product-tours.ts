import { PostHog } from './posthog-core'
import { ProductTour, ProductTourCallback } from './posthog-product-tours-types'
import { Extension } from './extensions/types'
import { createLogger } from '@posthog/browser-common/utils/logger'

const logger = /* @__PURE__ */ createLogger('[Product Tours]')

/**
 * @deprecated Product tours has been removed. Every method is a no-op.
 */
export class PostHogProductTours implements Extension {
    private _loggedDeprecation = false

    constructor(_instance: PostHog) {}

    /** Persistence removes the tour state that earlier versions stored, so there is nothing to set up. */
    initialize(): void {}

    private _warnDeprecated(): void {
        if (!this._loggedDeprecation) {
            this._loggedDeprecation = true
            logger.warn('posthog.productTours is deprecated and does nothing. Product tours has been removed.')
        }
    }

    /** @deprecated Product tours has been removed. This method does nothing. */
    loadIfEnabled(): void {}

    /** @deprecated Product tours has been removed. The callback always receives an empty list. */
    getProductTours(callback: ProductTourCallback, _forceReload: boolean = false): void {
        this._warnDeprecated()
        callback([], { isLoaded: true })
    }

    /** @deprecated Product tours has been removed. The callback always receives an empty list. */
    getActiveProductTours(callback: ProductTourCallback): void {
        this._warnDeprecated()
        callback([], { isLoaded: true })
    }

    /** @deprecated Product tours has been removed. This method does nothing. */
    showProductTour(_tourId: string): void {
        this._warnDeprecated()
    }

    /** @deprecated Product tours has been removed. This method does nothing. */
    previewTour(_tour: ProductTour): void {
        this._warnDeprecated()
    }

    /** @deprecated Product tours has been removed. This method does nothing. */
    dismissProductTour(): void {
        this._warnDeprecated()
    }

    /** @deprecated Product tours has been removed. This method does nothing. */
    nextStep(): void {
        this._warnDeprecated()
    }

    /** @deprecated Product tours has been removed. This method does nothing. */
    previousStep(): void {
        this._warnDeprecated()
    }

    /** @deprecated Product tours has been removed. This method does nothing. */
    clearCache(): void {
        this._warnDeprecated()
    }

    /** @deprecated Product tours has been removed. This method does nothing. */
    resetTour(_tourId: string): void {
        this._warnDeprecated()
    }

    /** @deprecated Product tours has been removed. This method does nothing. */
    resetAllTours(): void {
        this._warnDeprecated()
    }

    /** @deprecated Product tours has been removed. This method does nothing. */
    cancelPendingTour(_tourId: string): void {
        this._warnDeprecated()
    }
}
