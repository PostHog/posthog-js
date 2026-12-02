'use client'

import { Suspense, useEffect, useRef } from 'react'
import { useParams, usePathname, useSearchParams } from 'next/navigation.js'
import { usePostHog } from '@posthog/react'
import { isArray } from '@posthog/core'
import {
    acquirePageleaveCapture,
    getCurrentUrl,
    getNextBasePath,
    hasNextTrailingSlash,
    resolveRawSearch,
    sanitizePageViewUrl,
} from '../shared/browser.js'

export interface PostHogPageViewProps {
    /**
     * Capture a best-effort Next.js route template in `$route`, such as `/posts/[id]`.
     * The concrete URL remains available in `$current_url` and `$pathname`.
     *
     * App Router route-template capture requires Next.js 13.3 or later. On earlier versions, pageviews are captured
     * without `$route`. Templates are inferred from `useParams()`, ambiguous matches omit `$route`, and optional
     * catch-all parameters use the normalized `[...param]` form when populated.
     *
     * @default false
     */
    captureRouteTemplate?: boolean
}

/**
 * Tracks pageviews on route change in Next.js App Router.
 *
 * Place this component inside your `PostHogProvider` (typically in `app/layout.tsx`).
 * It captures a `$pageview` event on initial mount and whenever the pathname changes
 * (matching `posthog-js`'s `'history_change'` mode without refiring on query-only
 * updates), and enables `$pageleave` capture while mounted unless
 * `capture_pageleave: false` is explicitly configured.
 *
 * Captured `$current_url` values respect `posthog-js` URL settings including
 * `disable_capture_url_hashes`, `mask_personal_data_properties`, and
 * `custom_personal_data_properties`.
 *
 * Includes its own Suspense boundary (required by `useSearchParams()`), so you
 * don't need to wrap it in one yourself.
 *
 * @example
 * ```tsx
 * // app/layout.tsx
 * import { PostHogProvider, PostHogPageView } from '@posthog/next'
 *
 * export default function RootLayout({ children }: { children: React.ReactNode }) {
 *   return (
 *     <html>
 *       <body>
 *         <PostHogProvider projectToken={process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN!}>
 *           <PostHogPageView />
 *           {children}
 *         </PostHogProvider>
 *       </body>
 *     </html>
 *   )
 * }
 * ```
 */
export function PostHogPageView({ captureRouteTemplate = false }: PostHogPageViewProps = {}) {
    return (
        <Suspense fallback={null}>
            {captureRouteTemplate ? <RouteTemplatePageViewTracker /> : <PageViewTracker />}
        </Suspense>
    )
}

type RouteParams = Record<string, string | string[] | undefined>

function decodedSegmentMatches(segment: string, value: string): boolean {
    if (segment === value) {
        return true
    }

    try {
        return decodeURIComponent(segment) === value
    } catch {
        return false
    }
}

function findMatchingIndexes(segments: string[], values: string[]): number[] {
    const matches: number[] = []

    for (let index = 0; index + values.length <= segments.length; index++) {
        if (values.every((value, offset) => decodedSegmentMatches(segments[index + offset], value))) {
            matches.push(index)
        }
    }

    return matches
}

function computeRouteTemplate(pathname: string, params: RouteParams): string | undefined {
    const segments = pathname.split('/')

    for (const [paramName, paramValue] of Object.entries(params)) {
        if (!isArray(paramValue) || paramValue.length === 0) {
            continue
        }

        const matches = findMatchingIndexes(segments, paramValue)
        if (matches.length !== 1) {
            return undefined
        }
        segments.splice(matches[0], paramValue.length, `[...${paramName}]`)
    }

    for (const [paramName, paramValue] of Object.entries(params)) {
        if (typeof paramValue !== 'string' || !paramValue) {
            continue
        }

        const matches = findMatchingIndexes(segments, [paramValue])
        if (matches.length !== 1) {
            return undefined
        }
        segments[matches[0]] = `[${paramName}]`
    }

    return segments.join('/')
}

let hasWarnedAboutUnsupportedRouteTemplates = false

function RouteTemplatePageViewTracker() {
    if (typeof useParams !== 'function') {
        if (!hasWarnedAboutUnsupportedRouteTemplates) {
            hasWarnedAboutUnsupportedRouteTemplates = true
            // oxlint-disable-next-line no-console
            console.warn(
                '[PostHog Next.js] captureRouteTemplate requires Next.js 13.3 or later. Capturing pageview without $route.'
            )
        }
        return <PageViewTracker />
    }

    return <SupportedRouteTemplatePageViewTracker />
}

function SupportedRouteTemplatePageViewTracker() {
    const params = useParams<RouteParams>()
    return <PageViewTracker params={params} />
}

interface PageViewTrackerProps {
    params?: RouteParams
}

function PageViewTracker({ params }: PageViewTrackerProps = {}) {
    const pathname = usePathname()
    const searchParams = useSearchParams()
    const posthog = usePostHog()
    const routeTemplate = params && pathname ? computeRouteTemplate(pathname, params) : undefined

    const search = searchParams?.toString() ?? ''
    const latestSearchRef = useRef(search)
    useEffect(() => {
        latestSearchRef.current = search
    }, [search])

    useEffect(() => acquirePageleaveCapture(posthog), [posthog])

    useEffect(() => {
        if (!posthog || pathname == null) {
            return
        }
        const currentSearch = resolveRawSearch(latestSearchRef.current)
        const hash = typeof window !== 'undefined' && !pathname.includes('#') ? window.location.hash : ''
        const pathWithQuery = currentSearch ? `${pathname}?${currentSearch}` : pathname
        const currentUrl = getCurrentUrl(
            hash ? `${pathWithQuery}${hash}` : pathWithQuery,
            getNextBasePath(),
            hasNextTrailingSlash()
        )
        if (!currentUrl) {
            return
        }

        posthog.capture('$pageview', {
            $current_url: sanitizePageViewUrl(currentUrl, posthog.config),
            ...(routeTemplate ? { $route: routeTemplate } : {}),
        })
    }, [pathname, posthog, routeTemplate])

    return null
}
