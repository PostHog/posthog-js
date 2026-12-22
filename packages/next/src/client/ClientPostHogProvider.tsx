'use client'

import React from 'react'
import { posthog as posthogJs } from 'posthog-js'
import { isArray, isFunction, isNull, isUndefined } from '@posthog/core'
import { PostHogContext } from '@posthog/react'
import type { PostHogConfig } from 'posthog-js'
import {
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

type PendingProviderInit = {
    projectToken: string
    clientOptions: Partial<PostHogConfig>
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    if (!value || typeof value !== 'object') {
        return false
    }
    const proto = Object.getPrototypeOf(value)
    return proto === Object.prototype || isNull(proto)
}

function areOptionValuesCompatible(a: unknown, b: unknown, depth: number = 0): boolean {
    if (Object.is(a, b)) {
        return true
    }
    if (isFunction(a) && isFunction(b)) {
        return true
    }
    if (a instanceof RegExp && b instanceof RegExp) {
        return a.source === b.source && a.flags === b.flags
    }
    if (depth >= 8) {
        return false
    }
    if (isArray(a) && isArray(b)) {
        return a.length === b.length && a.every((item, index) => areOptionValuesCompatible(item, b[index], depth + 1))
    }
    if (isPlainObject(a) && isPlainObject(b)) {
        const aEntries = Object.entries(a).filter(([, value]) => !isUndefined(value))
        const bEntries = Object.entries(b).filter(([, value]) => !isUndefined(value))
        if (aEntries.length !== bEntries.length) {
            return false
        }
        return aEntries.every(
            ([key, value]) =>
                Object.prototype.hasOwnProperty.call(b, key) && areOptionValuesCompatible(value, b[key], depth + 1)
        )
    }
    return false
}

function matchesPendingProviderInit(
    pending: PendingProviderInit,
    projectToken: string,
    clientOptions: Partial<PostHogConfig>
): boolean {
    return pending.projectToken === projectToken && areOptionValuesCompatible(pending.clientOptions, clientOptions)
}

const PostHogBoundaryContext = React.createContext(false)
let pendingProviderInit: PendingProviderInit | null = null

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
    const latestConfigRef = React.useRef<PendingProviderInit>({ projectToken, clientOptions })
    latestConfigRef.current = { projectToken, clientOptions }

    // Initialize eagerly during render on the client so that child effects
    // see a fully configured posthog instance. The `__loaded` guard prevents
    // double-init (e.g. React StrictMode).
    if (typeof window !== 'undefined' && !posthogJs.__loaded) {
        didInitRef.current = true
        posthogJs.init(projectToken, withDefaultTracingHeaders(clientOptions))
        if (posthogJs.__loaded) {
            pendingProviderInit = { projectToken, clientOptions }
        }
    }

    React.useEffect(() => {
        if (didInitRef.current) {
            pendingProviderInit = null
            return
        }
        if (
            !hasAncestorBoundary &&
            pendingProviderInit &&
            matchesPendingProviderInit(
                pendingProviderInit,
                latestConfigRef.current.projectToken,
                latestConfigRef.current.clientOptions
            )
        ) {
            // An earlier uncommitted render of this provider (e.g. Suspense or ErrorBoundary retry)
            // initialized posthog-js; adopt it when the matching non-nested boundary commits.
            didInitRef.current = true
            pendingProviderInit = null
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

export interface ClientPostHogProviderProps extends Omit<ProjectTokenOptions, 'apiKey'> {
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
 * Omit `projectToken` to read `NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN`, or pass a
 * public `phc_` token from your `'use client'` wrapper — never pass a server
 * secret key across the React Server Component boundary.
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
export function ClientPostHogProvider({
    projectToken: explicitToken,
    clientOptions,
    children,
}: ClientPostHogProviderProps) {
    const warnedRef = React.useRef<{ missing?: boolean; secret?: boolean; nonPhc?: boolean }>({})
    const projectToken = resolveProjectToken(explicitToken, !warnedRef.current.missing)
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
