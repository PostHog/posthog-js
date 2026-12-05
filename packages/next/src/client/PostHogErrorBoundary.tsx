'use client'

import type React from 'react'
import {
    PostHogErrorBoundary as ReactPostHogErrorBoundary,
    type PostHogErrorBoundaryFallbackProps,
    type PostHogErrorBoundaryProps,
} from '@posthog/react'
import { isNextControlFlowError } from '../shared/identity.js'

export type { PostHogErrorBoundaryProps, PostHogErrorBoundaryFallbackProps }

const PENDING_CATCH = Symbol('posthog.next.pendingCatch')

/**
 * Error boundary that captures client-side React render errors with PostHog and
 * renders a fallback UI.
 *
 * Available from `@posthog/next` (App Router) and `@posthog/next/pages` (Pages Router).
 * Place it inside `PostHogProvider` so caught errors are reported through the configured
 * PostHog client.
 *
 * In App Router Server Components, static JSX `fallback` elements and plain-object
 * `additionalProperties` can be passed directly. Function `fallback`, function `children`,
 * and function `additionalProperties` props must be passed from a `'use client'` component
 * so they do not cross the React Server Component serialization boundary.
 *
 * Next.js App Router control-flow errors (`notFound()`, `redirect()`, `permanentRedirect()`,
 * `forbidden()`, `unauthorized()`, and dynamic-rendering bailouts) are rethrown so Next.js
 * continues handling navigation and HTTP error fallbacks instead of capturing them as
 * exceptions.
 *
 * Captures client-side React render errors only. Use Next.js `error.tsx` / `global-error.tsx`
 * and `onRequestError` for server and route errors. In persistent layouts, call `resetError`
 * or key the boundary by route to clear fallback state across navigations.
 */
export class PostHogErrorBoundary extends ReactPostHogErrorBoundary {
    static getDerivedStateFromError(error: unknown): { exceptionEvent: unknown } {
        if (isNextControlFlowError(error)) {
            throw error
        }
        return { exceptionEvent: PENDING_CATCH }
    }

    override componentDidCatch(error: unknown, errorInfo: React.ErrorInfo): void {
        if (isNextControlFlowError(error)) {
            throw error
        }
        super.componentDidCatch(
            error,
            errorInfo.componentStack != null ? errorInfo : { ...errorInfo, componentStack: '' }
        )
    }

    public override render(): React.ReactNode {
        if (this.state.exceptionEvent === PENDING_CATCH) {
            return null
        }
        return super.render()
    }
}
