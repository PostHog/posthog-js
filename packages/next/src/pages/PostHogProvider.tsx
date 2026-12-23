import React from 'react'
import { ClientPostHogProvider } from '../client/ClientPostHogProvider.js'
import {
    NEXTJS_CLIENT_DEFAULTS,
    getProjectTokenOption,
    isSecretClientProjectToken,
    isUsableClientProjectToken,
    resolveHostOrDefault,
    resolveProjectToken,
    resolveUiHost,
    type PostHogClientConfig,
    type ProjectTokenOptions,
} from '../shared/config.js'

export interface PagesPostHogProviderProps extends ProjectTokenOptions {
    /** Optional posthog-js configuration overrides. */
    clientOptions?: PostHogClientConfig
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
    const warnedRef = React.useRef<{ secret?: boolean; nonPhc?: boolean }>({})
    const projectToken = resolveProjectToken(getProjectTokenOption(tokenOptions))
    if (!projectToken) {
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

    const host = resolveHostOrDefault(clientOptions?.api_host)
    const uiHost = resolveUiHost(host, clientOptions?.ui_host)
    const resolvedOptions: PostHogClientConfig = {
        ...NEXTJS_CLIENT_DEFAULTS,
        ...clientOptions,
        ...(host ? { api_host: host } : {}),
        ...(uiHost ? { ui_host: uiHost } : {}),
    }

    return (
        <ClientPostHogProvider projectToken={projectToken} options={resolvedOptions}>
            {children}
        </ClientPostHogProvider>
    )
}
