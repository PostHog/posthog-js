import React from 'react'
import { PostHogClientBoundary, type ClientPostHogProviderProps } from '../client/ClientPostHogProvider.js'
import { isUsableClientProjectToken, resolveClientOptions, resolveProjectToken } from '../shared/config.js'

// Server-side guard wrapper exported from the `react-server` / `edge` entries so
// misconfigured secret keys (`phx_`, `phs_`, etc.) passed from a Server Component
// are rejected before constructing the `'use client'` boundary and entering the
// RSC payload. `'use client'` modules resolve `@posthog/next` via `index.client.js`
// to the `'use client'` implementation directly.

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
    const projectToken = resolveProjectToken(explicitToken)
    if (!projectToken || !isUsableClientProjectToken(projectToken)) {
        return <>{children}</>
    }

    const resolvedOptions = resolveClientOptions(clientOptions)

    return (
        <PostHogClientBoundary projectToken={projectToken} clientOptions={resolvedOptions}>
            {children}
        </PostHogClientBoundary>
    )
}
