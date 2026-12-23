// This file replicates some of the types hidden inside `@posthog/rrweb-record`
// (the in-repo rrweb fork) so users can validate types without depending on it directly.
//
// NOTE: Keep this file in sync with `@posthog/rrweb-record` if we ever update it.
// NOTE²: The initial types are not exported, we're only exporting the two types at the bottom.
//        They're only here to allow the bottom types to be more easily defined.

import type {
    blockClass,
    eventWithTime,
    hooksParam,
    KeepIframeSrcFn,
    maskTextClass,
    PackFn,
    RecordPlugin,
    SamplingStrategy,
} from './rrweb-types'

// Replication of `MaskInputOptions` from inside `@posthog/rrweb-record`/`@posthog/rrweb-snapshot`
type MaskInputOptions = Partial<{
    color: boolean
    date: boolean
    'datetime-local': boolean
    email: boolean
    month: boolean
    number: boolean
    range: boolean
    search: boolean
    tel: boolean
    text: boolean
    time: boolean
    url: boolean
    week: boolean
    textarea: boolean
    select: boolean
    password: boolean
    hidden: boolean
}>

// Replication of `MaskInputFn` from inside `@posthog/rrweb-record`/`@posthog/rrweb-snapshot`
type MaskInputFn = (text: string, element: HTMLElement) => string

// Replication of `MaskTextFn` from inside `@posthog/rrweb-record`/`@posthog/rrweb-snapshot`
type MaskTextFn = (text: string, element: HTMLElement | null) => string

// Replication of `MaskAttributeFn` from inside `@posthog/rrweb-record`/`@posthog/rrweb-snapshot`
type MaskAttributeFn = (name: string, value: string, element: Element) => string

// Replication of `CanvasMasking` from inside `@posthog/rrweb-types`
type CanvasMasking = {
    regionsFn?: (
        canvas: HTMLCanvasElement
    ) => Array<{ x: number; y: number; width: number; height: number }> | null | undefined
    configured?: () => boolean
}

// Replication of `SlimDOMOptions` from inside `@posthog/rrweb-record`/`@posthog/rrweb-snapshot`
type SlimDOMOptions = Partial<{
    script: boolean
    comment: boolean
    headFavicon: boolean
    headWhitespace: boolean
    headMetaDescKeywords: boolean
    headMetaSocial: boolean
    headMetaRobots: boolean
    headMetaHttpEquiv: boolean
    headMetaAuthorship: boolean
    headMetaVerification: boolean
    headTitleMutations: boolean
}>

// Replication of `DataURLOptions` from inside `@posthog/rrweb-record`/`@posthog/rrweb-snapshot`
type DataURLOptions = Partial<{
    type: string
    quality: number
}>

// Replication of `ErrorHandler` from inside `@posthog/rrweb-record`
type ErrorHandler = (error: unknown, context?: 'rrweb' | 'host') => void | boolean

// Replication of `recordOptions` from inside `@posthog/rrweb-record`
export type recordOptions = {
    emit?: (e: eventWithTime, isCheckout?: boolean, nonInteractive?: boolean) => void
    checkoutEveryNth?: number
    checkoutEveryNms?: number
    blockClass?: blockClass
    blockSelector?: string
    ignoreClass?: string | RegExp
    ignoreSelector?: string
    maskTextClass?: maskTextClass
    maskTextSelector?: string
    maskAllInputs?: boolean
    maskInputOptions?: MaskInputOptions
    maskInputFn?: MaskInputFn
    /**
     * Opt in to explicit selection masking. Omitted preserves legacy callback behavior.
     * Returning original text from maskInputFn still records it, even for masked selects.
     * Re-evaluated on input, select subtree mutations and snapshots. Use a pure policy.
     * Invalid results and exceptions mask.
     */
    selectMaskingFn?: (element: HTMLSelectElement) => 'masked' | 'unmasked'
    maskTextFn?: MaskTextFn
    maskAllElementAttributes?: boolean
    maskAttributeFn?: MaskAttributeFn
    slimDOMOptions?: SlimDOMOptions | 'all' | true
    maxDepth?: number
    ignoreCSSAttributes?: Set<string>
    attributeFilter?: string[]
    inlineStylesheet?: boolean
    inlineStylesheetBudgetRules?: number
    hooks?: hooksParam
    packFn?: PackFn
    sampling?: SamplingStrategy
    dataURLOptions?: DataURLOptions
    canvasResolutionScale?: number
    canvasMasking?: CanvasMasking
    recordDOM?: boolean
    recordCanvas?: boolean
    recordCrossOriginIframes?: boolean
    recordAfter?: 'DOMContentLoaded' | 'load'
    userTriggeredOnInput?: boolean
    collectFonts?: boolean
    inlineImages?: boolean
    plugins?: RecordPlugin[]
    mousemoveWait?: number
    keepIframeSrcFn?: KeepIframeSrcFn
    errorHandler?: ErrorHandler
}

// Replication of `record` from inside `@posthog/rrweb-record`
export type rrwebRecord = {
    (options: recordOptions): (() => void) | undefined
    addCustomEvent: (tag: string, payload: any) => void
    takeFullSnapshot: () => void
    // absent on recorder bundles older than this property
    isRecording?: () => boolean
    supportsSelectMasking?: boolean
    withStyleRuleSourceHandoff?: (stop: () => void, restart: (cancel: () => void) => void) => void
    mirror: {
        getId(n: Node | undefined | null): number
        getNode(id: number): Node | null
    }
}
