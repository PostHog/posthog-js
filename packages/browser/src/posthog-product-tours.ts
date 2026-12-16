import { PostHog } from './posthog-core'
import { ProductTour, ProductTourCallback } from './posthog-product-tours-types'
import {
    PRODUCT_TOURS,
    PRODUCT_TOURS_ACTIVATED,
    PRODUCT_TOURS_ACTIVATED_SESSION,
    PRODUCT_TOURS_ENABLED_SERVER_SIDE,
} from './constants'
import { Extension } from './extensions/types'
import { createLogger } from '@posthog/browser-common/utils/logger'
import { window } from './utils/globals'

const logger = /* @__PURE__ */ createLogger('[Product Tours]')

const LEGACY_PERSISTED_KEYS = [
    PRODUCT_TOURS,
    PRODUCT_TOURS_ACTIVATED,
    PRODUCT_TOURS_ACTIVATED_SESSION,
    PRODUCT_TOURS_ENABLED_SERVER_SIDE,
] as const

const LEGACY_LOCAL_STORAGE_PREFIXES = [
    'ph_product_tour_shown_',
    'ph_product_tour_completed_',
    'ph_product_tour_dismissed_',
    'ph_last_seen_tour_date_',
]
const LEGACY_SESSION_STORAGE_KEY = 'ph_active_product_tour'

/**
 * @deprecated Product tours has been removed. Every method is a no-op.
 */
export class PostHogProductTours implements Extension {
    private _instance: PostHog
    private _loggedDeprecation = false

    constructor(instance: PostHog) {
        this._instance = instance
    }

    initialize(): void {
        const persistence = this._instance.persistence
        // Only visitors who ran an earlier tour-capable SDK pay for the storage scan.
        if (
            !persistence ||
            persistence.isDisabled?.() ||
            !LEGACY_PERSISTED_KEYS.some((key) => key in persistence.props)
        ) {
            return
        }
        persistence.unregister(LEGACY_PERSISTED_KEYS)
        try {
            const localStorage = window?.localStorage
            if (localStorage) {
                const keys: string[] = []
                for (let i = 0; i < localStorage.length; i++) {
                    const key = localStorage.key(i)
                    if (key && LEGACY_LOCAL_STORAGE_PREFIXES.some((prefix) => key.startsWith(prefix))) {
                        keys.push(key)
                    }
                }
                keys.forEach((key) => localStorage.removeItem(key))
            }
            window?.sessionStorage?.removeItem(LEGACY_SESSION_STORAGE_KEY)
        } catch {
            // Storage access can throw when blocked; the leftover keys are never read.
        }
    }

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
