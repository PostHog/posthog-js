import type { Component, ErrorInfo } from 'react'
import type { CaptureResult } from 'posthog-js'
import type { PostHogErrorBoundary } from '../components/PostHogErrorBoundary'
import { PostHog } from '../context'
import { isFunction } from '../utils/type-utils'
import { addReactComponentStack } from './react-component-stack'

export type ReactRootErrorKind = 'uncaught' | 'caught' | 'recoverable'

export type ReactRootErrorInfo = {
    componentStack?: string | null
}

export type ReactCaughtErrorInfo = ReactRootErrorInfo & {
    errorBoundary?: Component<any, any>
}

export type ReactRootErrorHandlers = {
    onUncaughtError: (error: unknown, errorInfo: ReactRootErrorInfo) => void
    onCaughtError: (error: unknown, errorInfo: ReactCaughtErrorInfo) => void
    onRecoverableError: (error: unknown, errorInfo: ReactRootErrorInfo) => void
}

export type SetupReactRootErrorHandlersOptions = {
    /** Additional properties to include on captured exception events. */
    additionalProperties?:
        | Record<string, any>
        | ((
              error: unknown,
              errorInfo: ReactRootErrorInfo | ReactCaughtErrorInfo,
              kind: ReactRootErrorKind
          ) => Record<string, any> | undefined)
    /** Optional callback invoked after an error is captured. */
    callback?: (
        event: CaptureResult | undefined,
        error: unknown,
        errorInfo: ReactRootErrorInfo | ReactCaughtErrorInfo,
        kind: ReactRootErrorKind
    ) => void
    /**
     * Whether to capture errors caught by non-PostHog error boundaries.
     * Errors caught by `PostHogErrorBoundary` are always skipped to avoid duplicate reporting.
     * @default true
     */
    captureCaughtErrors?: boolean | ((error: unknown, errorInfo: ReactCaughtErrorInfo) => boolean)
    /**
     * Whether to capture recoverable errors (such as hydration mismatches).
     * @default true
     */
    captureRecoverableErrors?: boolean
}

export const setupReactErrorHandler = (
    client: PostHog,
    callback?: (event: CaptureResult | undefined, error: any, errorInfo: ErrorInfo) => void
) => {
    return (error: any, errorInfo: ErrorInfo): void => {
        const event = client.captureException(addReactComponentStack(error, errorInfo.componentStack))
        if (callback) {
            callback(event, error, errorInfo)
        }
    }
}

const isPostHogErrorBoundary = (boundary: unknown): boundary is PostHogErrorBoundary =>
    Boolean(
        boundary &&
        typeof boundary === 'object' &&
        boundary.constructor &&
        (boundary.constructor as { __isPostHogErrorBoundary?: unknown }).__isPostHogErrorBoundary === true
    )

/**
 * Creates React 19 `createRoot` / `hydrateRoot` error handlers (`onUncaughtError`,
 * `onCaughtError`, `onRecoverableError`) that report errors to PostHog.
 *
 * Designed to pair cleanly with `<PostHogErrorBoundary>`: use `<PostHogErrorBoundary>`
 * for scoped fallback UI, `resetError`, and per-boundary `additionalProperties`, while
 * `setupReactRootErrorHandlers` captures uncaught errors, recoverable hydration errors,
 * and errors caught by non-PostHog error boundaries. Errors caught by
 * `<PostHogErrorBoundary>` are automatically skipped in `onCaughtError` to prevent
 * duplicate reporting.
 */
export const setupReactRootErrorHandlers = (
    client: PostHog,
    options?: SetupReactRootErrorHandlersOptions
): ReactRootErrorHandlers => {
    const opts = options || {}

    const capture = (
        kind: ReactRootErrorKind,
        error: unknown,
        errorInfo: ReactRootErrorInfo | ReactCaughtErrorInfo
    ): void => {
        const properties: Record<string, any> = { $react_error_kind: kind }
        const addProps = opts.additionalProperties
        if (addProps) {
            try {
                const extra = isFunction(addProps) ? addProps(error, errorInfo, kind) : addProps
                if (extra && typeof extra === 'object') {
                    Object.assign(properties, extra)
                }
            } catch {
                // Never allow user property resolvers to re-enter React's root error path.
            }
        }
        let event: CaptureResult | undefined
        try {
            event = client.captureException(
                addReactComponentStack(error, errorInfo && errorInfo.componentStack),
                properties
            )
        } catch {
            // Never allow capture failures to re-enter React's root error path.
        }
        if (opts.callback) {
            try {
                opts.callback(event, error, errorInfo, kind)
            } catch {
                // Never allow user callbacks to re-enter React's root error path.
            }
        }
    }

    return {
        onUncaughtError: (error, errorInfo) => capture('uncaught', error, errorInfo),
        onCaughtError: (error, errorInfo) => {
            if (isPostHogErrorBoundary(errorInfo && errorInfo.errorBoundary) || opts.captureCaughtErrors === false) {
                return
            }
            if (isFunction(opts.captureCaughtErrors)) {
                try {
                    if (!opts.captureCaughtErrors(error, errorInfo)) {
                        return
                    }
                } catch {
                    // Fall through to capture the original error if the filter throws.
                }
            }
            capture('caught', error, errorInfo)
        },
        onRecoverableError: (error, errorInfo) => {
            if (opts.captureRecoverableErrors !== false) {
                capture('recoverable', error, errorInfo)
            }
        },
    }
}
