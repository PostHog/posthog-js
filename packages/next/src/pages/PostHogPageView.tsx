import { useEffect, useRef } from 'react'
import { useRouter } from 'next/router.js'
import { usePostHog } from '@posthog/react'
import { stripUrlHash } from '@posthog/core'
import {
    acquirePageleaveCapture,
    getCurrentUrl,
    hasNextTrailingSlash,
    sanitizePageViewUrl,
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
}

/**
 * Tracks pageviews on route change in Next.js Pages Router.
 *
 * Place this component inside your `PostHogProvider` in `pages/_app.tsx`.
 * It captures a `$pageview` event on initial mount and whenever the pathname changes
 * (matching `posthog-js`'s `'history_change'` mode without refiring on query-only
 * or hash-only updates), and enables `$pageleave` capture while mounted unless
 * `capture_pageleave: false` is explicitly configured.
 *
 * Captured `$current_url` values are derived from `router.asPath` and respect
 * `posthog-js` URL settings including `disable_capture_url_hashes`,
 * `mask_personal_data_properties`, and `custom_personal_data_properties`.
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

    const rawAsPath = typeof router.asPath === 'string' ? router.asPath : ''
    const trackedPath = stripUrlHash(stripUrlSearch(rawAsPath))
    const latestAsPathRef = useRef(rawAsPath)
    useEffect(() => {
        latestAsPathRef.current = rawAsPath
    }, [rawAsPath])

    useEffect(() => acquirePageleaveCapture(posthog), [posthog])

    useEffect(() => {
        if (!posthog || !router.isReady || !latestAsPathRef.current) {
            return
        }
        const currentUrl = getCurrentUrl(latestAsPathRef.current, router.basePath, hasNextTrailingSlash())
        if (!currentUrl) {
            return
        }

        posthog.capture('$pageview', {
            $current_url: sanitizePageViewUrl(currentUrl, posthog.config),
            ...(captureRouteTemplate ? { $route: router.pathname.replace(/\[\[\.\.\.([^\]]+)\]\]/g, '[...$1]') } : {}),
        })
    }, [trackedPath, router.basePath, router.pathname, router.isReady, posthog, captureRouteTemplate])

    return null
}
