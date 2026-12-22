import React from 'react'
import type { PostHogConfig } from 'posthog-js'
import { ClientPostHogProvider } from '../client/ClientPostHogProvider.js'
import { getProjectTokenOption, type ProjectTokenOptions } from '../shared/config.js'

export interface PagesPostHogProviderProps extends ProjectTokenOptions {
    /** Optional posthog-js configuration overrides. */
    clientOptions?: Partial<PostHogConfig>
    children: React.ReactNode
}

/**
 * PostHog provider for Next.js Pages Router.
 *
 * Place this in your `pages/_app.tsx` wrapping `<Component {...pageProps} />`.
 *
 * @example
 * ```tsx
 * import { PostHogProvider } from '@posthog/next/pages'
 *
 * export default function App({ Component, pageProps }: AppProps) {
 *   return (
 *     <PostHogProvider projectToken={process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN!}>
 *       <Component {...pageProps} />
 *     </PostHogProvider>
 *   )
 * }
 * ```
 */
export function PostHogProvider({ clientOptions, children, ...tokenOptions }: PagesPostHogProviderProps) {
    return (
        <ClientPostHogProvider projectToken={getProjectTokenOption(tokenOptions)} clientOptions={clientOptions}>
            {children}
        </ClientPostHogProvider>
    )
}
