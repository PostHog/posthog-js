import type { ErrorTracking } from '@posthog/core'
import { isFunction, isString } from '@posthog/core/utils'
import { originalConsoleMethod } from './utils/console-original'

export type ErrorEventArgs = [
    event: string | Event,
    source?: string | undefined,
    lineno?: number | undefined,
    colno?: number | undefined,
    error?: Error | undefined,
]

type CaptureExceptionFn = (props: ErrorTracking.ErrorProperties) => void

// The same mutable layer that `patch` in browser-common and rrweb-utils attaches to its wrappers,
// so each of them can splice its own wrapper out from under the others.
interface WrapperLayer {
    next: unknown
    // Set on the layers of this file, which check `next` before every call. `patch` calls it as is.
    checksNext?: boolean
}

const layerOf = (method: unknown): WrapperLayer | undefined =>
    isFunction(method) ? ((method as any).__posthog_layer__ ?? (method as any).__rrweb_layer__) : undefined

/** Each function installs one global handler and returns a function that restores the previous handler. */
export interface ErrorWrappingFunctions {
    wrapOnError(captureFn: CaptureExceptionFn): () => void
    wrapUnhandledRejection(captureFn: CaptureExceptionFn, defaultReturnValue?: boolean): () => void
    wrapConsoleError(captureFn: CaptureExceptionFn): () => void
}

export interface ErrorWrappingOptions {
    /** Converts captured values into exception properties. */
    builder: ErrorTracking.ErrorPropertiesBuilder
    /** The global whose `onerror` and `onunhandledrejection` handlers are wrapped. */
    window: any
    /** Matches the first console argument of the SDK's own diagnostics, which are never captured. */
    diagnosticPrefix: RegExp
    logger?: { info: (...args: any[]) => void }
}

// Exception autocapture must never throw into customer code. Do not log in the catch because
// console.error may be instrumented and would re-enter exception autocapture.
const safely = <T>(fn: () => T, fallback: T): T => {
    try {
        return fn()
    } catch {
        return fallback
    }
}

const safelyBuildAndCapture = (
    captureFn: CaptureExceptionFn,
    buildProperties: () => ErrorTracking.ErrorProperties
): void => safely(() => captureFn(buildProperties()), undefined)

// Firefox throws on every read, write and call that touches an object from another compartment or
// from a destroyed document, such as a handler left behind by a removed or cross-origin iframe.
// The handler is probed inside the guard and called outside it, so an unreachable handler is
// skipped while errors from a reachable one still reach the page.
const isReachableFunction = (handler: unknown): handler is (...args: any[]) => any =>
    safely(() => isFunction(handler) && isFunction(handler.call), false)

const markInstrumented = (wrapper: any, layer: WrapperLayer): void =>
    safely(() => {
        wrapper.__POSTHOG_INSTRUMENTED__ = true
        Object.defineProperty(wrapper, '__posthog_layer__', { enumerable: false, value: layer })
    }, undefined)

// Other code (another error tool, the app, logs capture) can install its own handler on top of
// PostHog's. Writing the original back would then remove that handler for the rest of the page.
// So the original is restored only while PostHog's wrapper is still the installed handler, and the
// wrapper is spliced out from under other PostHog and rrweb layers. Under any other handler the
// wrapper stays in the chain: the caller has stopped it capturing, so it only forwards to the
// original, and the handler installed on top keeps working.
const restore = (owner: any, key: string, wrapper: unknown, layer: WrapperLayer): void => {
    // Deleting the marker can throw on a frozen or unreachable wrapper. It is guarded on its own
    // so that failure cannot skip the restore, which is the functional half.
    safely(() => {
        delete (wrapper as any).__POSTHOG_INSTRUMENTED__
    }, undefined)
    safely(() => {
        const installed = owner[key]
        if (installed === wrapper) {
            owner[key] = layer.next
            return
        }
        const visited: WrapperLayer[] = []
        let current = layerOf(installed)
        while (current && visited.indexOf(current) === -1) {
            if (current.next === wrapper) {
                // Without a handler to hand over, the stopped wrapper stays as a no-op under `patch`.
                if (current.checksNext || isReachableFunction(layer.next)) {
                    current.next = layer.next
                }
                return
            }
            visited.push(current)
            current = layerOf(current.next)
        }
    }, undefined)
}

// `window.onerror` exposes the location positionally, so preserve it when there is no Error object.
const resolveOnErrorInput = ([event, source, lineno, colno, error]: ErrorEventArgs): unknown => {
    if (error != null) {
        return error
    }
    if (isString(event) && isString(source) && source.length > 0 && typeof ErrorEvent !== 'undefined') {
        try {
            return new ErrorEvent('error', {
                message: event,
                filename: source,
                // ErrorEvent reads a missing position as 0.
                lineno: lineno ?? 0,
                colno: colno ?? 0,
            })
        } catch {
            return event
        }
    }
    return event
}

/** Creates the global error, unhandled rejection and console error wrappers used by exception autocapture. */
export function createErrorWrappingFunctions({
    builder,
    window: win,
    diagnosticPrefix,
    logger,
}: ErrorWrappingOptions): ErrorWrappingFunctions {
    const wrapOnError = (captureFn: CaptureExceptionFn) => {
        if (!win) {
            logger?.info('window not available, cannot wrap onerror')
        }
        const layer: WrapperLayer = { next: safely(() => win.onerror, undefined), checksNext: true }
        let activeCaptureFn: CaptureExceptionFn | undefined = captureFn

        const wrapper = function (...args: ErrorEventArgs): boolean {
            if (activeCaptureFn) {
                safelyBuildAndCapture(activeCaptureFn, () =>
                    builder.buildFromUnknown(resolveOnErrorInput(args), {
                        mechanism: { handled: false },
                    })
                )
            }
            const { next } = layer
            if (!isReachableFunction(next)) {
                return false
            }
            return next(...args) ?? false
        }
        win.onerror = wrapper
        markInstrumented(wrapper, layer)

        return () => {
            activeCaptureFn = undefined
            restore(win, 'onerror', wrapper, layer)
        }
    }

    const wrapUnhandledRejection = (captureFn: CaptureExceptionFn, defaultReturnValue = false) => {
        if (!win) {
            logger?.info('window not available, cannot wrap onUnhandledRejection')
        }

        const layer: WrapperLayer = { next: safely(() => win.onunhandledrejection, undefined), checksNext: true }
        let activeCaptureFn: CaptureExceptionFn | undefined = captureFn

        const wrapper = function (ev: PromiseRejectionEvent): boolean {
            if (activeCaptureFn) {
                safelyBuildAndCapture(activeCaptureFn, () =>
                    builder.buildFromUnknown(ev, {
                        mechanism: { handled: false },
                    })
                )
            }
            const { next } = layer
            if (!isReachableFunction(next)) {
                return defaultReturnValue
            }
            return next(ev) ?? false
        }
        win.onunhandledrejection = wrapper
        markInstrumented(wrapper, layer)

        return () => {
            activeCaptureFn = undefined
            restore(win, 'onunhandledrejection', wrapper, layer)
        }
    }

    const wrapConsoleError = (captureFn: CaptureExceptionFn) => {
        const con = console as any
        if (!con) {
            logger?.info('console not available, cannot wrap console.error')
        }

        const layer: WrapperLayer = { next: safely(() => con.error, undefined), checksNext: true }
        let activeCaptureFn: CaptureExceptionFn | undefined = captureFn

        const wrapper = function (...args: any[]): void {
            // Check before selecting an Error argument, which loses the diagnostic prefix.
            // SDK loggers pass the prefix and diagnostic separately, including in older bundles.
            const isInternalDiagnostic = () =>
                safely(
                    () =>
                        args.length > 1 &&
                        isString(args[0]) &&
                        (diagnosticPrefix.test(args[0]) || args[0] === 'rrweb logger error:'),
                    false
                )
            if (activeCaptureFn && !isInternalDiagnostic()) {
                safelyBuildAndCapture(activeCaptureFn, () => {
                    let event
                    if (args.length == 1) {
                        event = args[0]
                    } else {
                        event = args.join(' ')
                    }
                    const error = args.find((arg) => arg instanceof Error)
                    return builder.buildFromUnknown(error || event, {
                        mechanism: { handled: true, type: 'onconsole' },
                        syntheticException: new Error('PostHog syntheticException'),
                        skipFirstLines: 2,
                    })
                })
            }
            const { next } = layer
            if (isReachableFunction(next)) {
                next(...args)
            }
        }
        con.error = wrapper
        markInstrumented(wrapper, layer)
        // SDK loggers follow this marker to the native method, so their diagnostics skip this capture.
        safely(() => {
            ;(wrapper as any).__rrweb_original__ = originalConsoleMethod(layer.next)
        }, undefined)

        return () => {
            activeCaptureFn = undefined
            restore(con, 'error', wrapper, layer)
        }
    }

    return { wrapOnError, wrapUnhandledRejection, wrapConsoleError }
}
