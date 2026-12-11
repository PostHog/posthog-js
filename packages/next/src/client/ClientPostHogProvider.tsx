'use client'

import React from 'react'
import { posthog as posthogJs } from 'posthog-js'
import { isUndefined } from '@posthog/core'
import { PostHogContext } from '@posthog/react'
import type { PostHogConfig } from 'posthog-js'
import {
    getProjectTokenOption,
    isSecretClientProjectToken,
    isUsableClientProjectToken,
    resolveClientOptions,
    resolveProjectToken,
    type ProjectTokenOptions,
} from '../shared/config.js'

function hasTracingHeadersConfig(options?: Partial<PostHogConfig>): boolean {
    return (
        !isUndefined(options?.tracing_headers) ||
        !isUndefined(options?.addTracingHeaders) ||
        !isUndefined(options?.__add_tracing_headers)
    )
}

function withDefaultTracingHeaders(options: Partial<PostHogConfig>): Partial<PostHogConfig> {
    if (typeof window === 'undefined' || hasTracingHeadersConfig(options)) {
        return options
    }

    const hostname = window.location.hostname
    if (!hostname) {
        return options
    }

    return {
        ...options,
        tracing_headers: [hostname],
    }
}

const PostHogBoundaryContext = React.createContext(false)
let hasPendingProviderInit = false

export interface PostHogClientBoundaryProps {
    projectToken: string
    clientOptions: Partial<PostHogConfig>
    children: React.ReactNode
}

/**
 * Internal `'use client'` boundary shared by `PostHogProvider` and
 * `ClientPostHogProvider`. Expects an already validated `projectToken` and
 * resolved `clientOptions`.
 */
export function PostHogClientBoundary({ projectToken, clientOptions, children }: PostHogClientBoundaryProps) {
    const parentContext = React.useContext(PostHogContext)
    const hasAncestorBoundary = React.useContext(PostHogBoundaryContext)
    const didInitRef = React.useRef(false)
    const warnedAlreadyLoadedRef = React.useRef(false)

    // Initialize eagerly during render on the client so that child effects
    // see a fully configured posthog instance. The `__loaded` guard prevents
    // double-init (e.g. React StrictMode).
    if (typeof window !== 'undefined' && !posthogJs.__loaded) {
        didInitRef.current = true
        posthogJs.init(projectToken, withDefaultTracingHeaders(clientOptions))
        if (posthogJs.__loaded) {
            hasPendingProviderInit = true
        }
    }

    React.useEffect(() => {
        if (didInitRef.current) {
            hasPendingProviderInit = false
            return
        }
        if (!hasAncestorBoundary && hasPendingProviderInit) {
            // An earlier uncommitted render (e.g. Suspense or ErrorBoundary retry)
            // initialized posthog-js; adopt it on the first committed non-nested boundary.
            didInitRef.current = true
            hasPendingProviderInit = false
            return
        }
        if (posthogJs.__loaded && !warnedAlreadyLoadedRef.current) {
            warnedAlreadyLoadedRef.current = true
            // oxlint-disable-next-line no-console
            console.warn(
                '[PostHog Next.js] PostHog was already initialized — clientOptions from this provider will not be applied. Render only one PostHogProvider or ClientPostHogProvider at the root of your app.'
            )
        }
    }, [hasAncestorBoundary])

    return (
        <PostHogBoundaryContext.Provider value={true}>
            <PostHogContext.Provider
                value={{ client: posthogJs, bootstrap: clientOptions.bootstrap ?? parentContext.bootstrap }}
            >
                {children}
            </PostHogContext.Provider>
        </PostHogBoundaryContext.Provider>
    )
}

export interface ClientPostHogProviderProps extends ProjectTokenOptions {
    /** Optional posthog-js configuration overrides. */
    clientOptions?: Partial<PostHogConfig>
    children: React.ReactNode
}

/**
 * Client-side PostHog provider for Next.js.
 *
 * Use this directly in a `'use client'` wrapper when you need to pass
 * non-serializable `clientOptions` (such as `before_send` or `loaded`) that
 * cannot cross the React Server Component boundary through `PostHogProvider`.
 *
 * `ClientPostHogProvider` **replaces** `PostHogProvider` — do not nest both
 * providers in the same tree. Server-side `bootstrapFlags` evaluation is only
 * available on the server `PostHogProvider`; when using
 * `ClientPostHogProvider`, pass any server-evaluated flags via
 * `clientOptions.bootstrap`.
 *
 * Applies `@posthog/next` client defaults, project token resolution and
 * secret-key guards, reverse-proxy `ui_host` derivation, same-origin tracing
 * headers, and SSR bootstrap forwarding automatically.
 *
 * Initializes `posthog-js` eagerly during render on the client rather than
 * deferring to `useEffect`. React fires effects bottom-up, so child
 * `useEffect` hooks (e.g. a consent banner) would access the PostHog instance
 * before the parent provider's `useEffect` calls `init()`. Initializing during
 * render and providing the client via `PostHogContext` guarantees the instance
 * is configured before any child code runs. Because `init()` runs during
 * client render, `clientOptions.loaded` may also run synchronously during
 * render — avoid calling React state setters synchronously inside `loaded`.
 *
 * @example
 * ```tsx
 * // app/providers.tsx
 * 'use client'
 *
 * import { ClientPostHogProvider } from '@posthog/next'
 *
 * export function Providers({ children }: { children: React.ReactNode }) {
 *   return (
 *     <ClientPostHogProvider
 *       clientOptions={{
 *         before_send: (event) => event,
 *       }}
 *     >
 *       {children}
 *     </ClientPostHogProvider>
 *   )
 * }
 * ```
 */
export function ClientPostHogProvider({ clientOptions, children, ...tokenOptions }: ClientPostHogProviderProps) {
    const warnedRef = React.useRef<{ missing?: boolean; secret?: boolean; nonPhc?: boolean }>({})
    const projectToken = resolveProjectToken(getProjectTokenOption(tokenOptions), !warnedRef.current.missing)
    if (!projectToken) {
        warnedRef.current.missing = true
        return <>{children}</>
    }

    const isSecret = isSecretClientProjectToken(projectToken)
    const shouldWarn = isSecret
        ? !warnedRef.current.secret
        : !projectToken.startsWith('phc_') && !warnedRef.current.nonPhc
    if (isSecret) {
        warnedRef.current.secret = true
    } else if (!projectToken.startsWith('phc_')) {
        warnedRef.current.nonPhc = true
    }
    if (!isUsableClientProjectToken(projectToken, shouldWarn)) {
        return <>{children}</>
    }

    const resolvedOptions = resolveClientOptions(clientOptions)

    return (
        <PostHogClientBoundary projectToken={projectToken} clientOptions={resolvedOptions}>
            {children}
        </PostHogClientBoundary>
    )
}
