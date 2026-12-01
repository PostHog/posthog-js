import { useEffect } from 'react'
import { useRouter } from 'next/router.js'
import { usePostHog } from '@posthog/react'
import { stripUrlHash } from '@posthog/core'
import {
    acquirePageleaveCapture,
    getCurrentUrl,
    hasNextTrailingSlash,
    maskUrlQueryParams,
    stripUrlSearch,
} from '../shared/browser.js'

export interface PostHogPageViewProps {
    /**
     * Capture the Next.js route template in `$route`, such as `/posts/[id]`.
     * The concrete URL remains available in `$current_url` and `$pathname`.
     * Optional catch-all parameters use the normalized `[...param]` form.
     *
     * @default false
     */
    captureRouteTemplate?: boolean
    /**
     * Include URL query parameters in `$current_url` and capture a new `$pageview`
     * when query parameters change.
     *
     * When `false` (the default), query parameters are stripped from `$current_url`
     * and query-only navigations do not fire additional `$pageview` events. Campaign
     * parameters (such as `utm_*`) are still read from the page URL by `posthog-js`.
     *
     * @default false
     */
    captureQueryParams?: boolean
}

/**
 * Tracks pageviews on route change in Next.js Pages Router.
 *
 * Place this component inside your `PostHogProvider` in `pages/_app.tsx`.
 * It will automatically capture a `$pageview` event whenever the route changes
 * and enables `$pageleave` capture while mounted unless `capture_pageleave: false`
 * is explicitly configured.
 *
 * Query parameters are stripped from `router.asPath` by default; pass
 * `captureQueryParams` to include them. Hash fragments are preserved unless
 * `disable_capture_url_hashes` is enabled on the browser client.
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
export function PostHogPageView({
    captureRouteTemplate = false,
    captureQueryParams = false,
}: PostHogPageViewProps = {}) {
    const router = useRouter()
    const posthog = usePostHog()

    useEffect(() => acquirePageleaveCapture(posthog), [posthog])

    const rawPath = typeof router.asPath === 'string' ? router.asPath : ''
    const pathWithoutQuery = captureQueryParams ? rawPath : stripUrlSearch(rawPath)
    const trackedPath =
        posthog?.config?.disable_capture_url_hashes === true ? stripUrlHash(pathWithoutQuery) : pathWithoutQuery

    useEffect(() => {
        if (!posthog || !router.isReady || !trackedPath) {
            return
        }
        const currentUrl = getCurrentUrl(trackedPath, router.basePath, hasNextTrailingSlash())
        if (!currentUrl) {
            return
        }

        posthog.capture('$pageview', {
            $current_url: captureQueryParams ? maskUrlQueryParams(currentUrl, posthog.config) : currentUrl,
            ...(captureRouteTemplate ? { $route: router.pathname.replace(/\[\[\.\.\.([^\]]+)\]\]/g, '[...$1]') } : {}),
        })
    }, [
        trackedPath,
        router.basePath,
        router.pathname,
        router.isReady,
        posthog,
        captureRouteTemplate,
        captureQueryParams,
    ])

    return null
}
