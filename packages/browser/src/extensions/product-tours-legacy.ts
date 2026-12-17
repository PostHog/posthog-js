import type { JSX } from 'preact'

import type { PostHog } from '../posthog-core'
import type {
    ProductTour,
    ProductTourAppearance,
    ProductTourCallback,
    ProductTourStep,
} from '../posthog-product-tours-types'

/** @deprecated Product tours has been removed. */
export interface SelectorGroup {
    cardinality: number
    cssSelectors: Array<{
        css: string
        offset: number
    }>
}

/** @deprecated Product tours has been removed. */
export interface AutoData {
    notextGroups: SelectorGroup[]
    textGroups: SelectorGroup[]
}

/** @deprecated Product tours has been removed. */
export interface InferredSelector {
    autoData: string
    text: string | null
    excludeText?: boolean
    precision?: number
}

/** @deprecated Product tours has been removed. Always returns null. */
export function findElement(_selector: InferredSelector): HTMLElement | null {
    return null
}

/** @deprecated Product tours has been removed. Always returns null. */
export function getElementPath(_el: HTMLElement | null, _depth?: number): string | null {
    return null
}

/** @deprecated Product tours has been removed. Always returns false. */
export function elementIsVisible(_element: HTMLElement, _cache: WeakMap<HTMLElement, boolean>): boolean {
    return false
}

/** @deprecated Product tours has been removed. */
export interface RenderProductTourPreviewOptions {
    step: ProductTourStep
    appearance?: ProductTourAppearance
    parentElement: HTMLElement
    stepIndex?: number
    totalSteps?: number
    style?: JSX.CSSProperties
    posthog?: PostHog
}

/** @deprecated Product tours has been removed. This function does nothing. */
export function renderProductTourPreview(_options: RenderProductTourPreviewOptions): void {}

const noop = (): void => {}

// Older cores still load /static/1/product-tours.js and call every one of these methods on
// the result, so the manager must keep its full shape.
/** @deprecated Product tours has been removed. Returns a manager whose methods do nothing. */
export function generateProductTours(_posthog: PostHog, _isEnabled: boolean) {
    return {
        start: noop,
        stop: noop,
        showTourById: noop as (tourId: string) => void,
        previewTour: noop as (tour: ProductTour) => void,
        dismissTour: noop as (reason?: string) => void,
        nextStep: noop,
        previousStep: noop,
        getActiveProductTours: (callback: ProductTourCallback): void => callback([], { isLoaded: true }),
        resetTour: noop as (tourId: string) => void,
        resetAllTours: noop,
        cancelPendingTour: noop as (tourId: string) => void,
    }
}
