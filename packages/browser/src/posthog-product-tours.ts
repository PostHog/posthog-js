import { PostHog } from './posthog-core'
import { ProductTour, ProductTourCallback } from './posthog-product-tours-types'
import {
    PRODUCT_TOURS,
    PRODUCT_TOURS_ACTIVATED,
    PRODUCT_TOURS_ACTIVATED_SESSION,
    PRODUCT_TOURS_ENABLED_SERVER_SIDE,
} from './constants'
import { Extension } from './extensions/types'

const LEGACY_PERSISTED_KEYS = [
    PRODUCT_TOURS,
    PRODUCT_TOURS_ACTIVATED,
    PRODUCT_TOURS_ACTIVATED_SESSION,
    PRODUCT_TOURS_ENABLED_SERVER_SIDE,
] as const

/**
 * @deprecated Product tours has been removed. Every method is a no-op.
 */
export class PostHogProductTours implements Extension {
    private _instance: PostHog

    constructor(instance: PostHog) {
        this._instance = instance
    }

    initialize(): void {
        this._instance.persistence?.unregister(LEGACY_PERSISTED_KEYS)
    }

    /** @deprecated Product tours has been removed. This method does nothing. */
    loadIfEnabled(): void {}

    /** @deprecated Product tours has been removed. The callback always receives an empty list. */
    getProductTours(callback: ProductTourCallback, _forceReload: boolean = false): void {
        callback([], { isLoaded: true })
    }

    /** @deprecated Product tours has been removed. The callback always receives an empty list. */
    getActiveProductTours(callback: ProductTourCallback): void {
        callback([], { isLoaded: true })
    }

    /** @deprecated Product tours has been removed. This method does nothing. */
    showProductTour(_tourId: string): void {}

    /** @deprecated Product tours has been removed. This method does nothing. */
    previewTour(_tour: ProductTour): void {}

    /** @deprecated Product tours has been removed. This method does nothing. */
    dismissProductTour(): void {}

    /** @deprecated Product tours has been removed. This method does nothing. */
    nextStep(): void {}

    /** @deprecated Product tours has been removed. This method does nothing. */
    previousStep(): void {}

    /** @deprecated Product tours has been removed. This method does nothing. */
    clearCache(): void {}

    /** @deprecated Product tours has been removed. This method does nothing. */
    resetTour(_tourId: string): void {}

    /** @deprecated Product tours has been removed. This method does nothing. */
    resetAllTours(): void {}

    /** @deprecated Product tours has been removed. This method does nothing. */
    cancelPendingTour(_tourId: string): void {}
}
