import { useEffect } from 'react'
import { useRouter } from 'next/router.js'
import { usePostHog } from '@posthog/react'
import { stripUrlHash } from '@posthog/core'
import { acquirePageleaveCapture, getCurrentUrl, hasNextTrailingSlash } from '../shared/browser.js'

export interface PostHogPageViewProps {
    /**
     * Capture the Next.js route template in `$route`, such as `/posts/[id]`.
     * The concrete URL remains available in `$current_url` and `$pathname`.
     * Optional catch-all parameters use the normalized `[...param]` form.
     *
     * @default false
     */
    captureRouteTemplate?: boolean
}

/**
 * Tracks pageviews on route change in Next.js Pages Router.
 *
 * Place this component inside your `PostHogProvider` in `pages/_app.tsx`.
 * It will automatically capture a `$pageview` event whenever the route changes
 * and enables `$pageleave` capture while mounted unless `capture_pageleave: false`
 * is explicitly configured.
 *
 * Uses `router.asPath` which includes query parameters and may include hash fragments.
 *
 * @example
 * ```tsx
 * // pages/_app.tsx
 * import { PostHogProvider, PostHogPageView } from '@posthog/next/pages'
 *
 * export default function App({ Component, pageProps }: AppProps) {
 *   return (
 *     <PostHogProvider projectToken={process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN!}>
 *       <PostHogPageView />
 *       <Component {...pageProps} />
 *     </PostHogProvider>
 *   )
 * }
 * ```
 */
export function PostHogPageView({ captureRouteTemplate = false }: PostHogPageViewProps = {}) {
    const router = useRouter()
    const posthog = usePostHog()

    useEffect(() => acquirePageleaveCapture(posthog), [posthog])

    useEffect(() => {
        const currentUrl = getCurrentUrl(router.asPath, router.basePath, hasNextTrailingSlash())
        const currentUrlWithoutHash =
            posthog?.config?.disable_capture_url_hashes === true && currentUrl ? stripUrlHash(currentUrl) : currentUrl
        if (!posthog || !router.isReady || !currentUrlWithoutHash) {
            return
        }

        posthog.capture('$pageview', {
            $current_url: currentUrlWithoutHash,
            ...(captureRouteTemplate ? { $route: router.pathname.replace(/\[\[\.\.\.([^\]]+)\]\]/g, '[...$1]') } : {}),
        })
    }, [router.asPath, router.basePath, router.pathname, router.isReady, posthog, captureRouteTemplate])

    return null
}
