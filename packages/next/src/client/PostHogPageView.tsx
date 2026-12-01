'use client'

import { Suspense, useEffect } from 'react'
import { useParams, usePathname, useSearchParams } from 'next/navigation.js'
import { usePostHog } from '@posthog/react'
import { isArray } from '@posthog/core'
import {
    acquirePageleaveCapture,
    getCurrentUrl,
    getNextBasePath,
    hasNextTrailingSlash,
    maskUrlQueryParams,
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
    /**
     * Include URL query parameters in `$current_url` and capture a new `$pageview`
     * when query parameters change.
     *
     * When `false` (the default), query parameters are omitted from `$current_url`,
     * query-only navigations do not fire additional `$pageview` events, and
     * `useSearchParams()` is not called. Campaign parameters (such as `utm_*`) are
     * still read from the page URL by `posthog-js`.
     *
     * @default false
     */
    captureQueryParams?: boolean
}

/**
 * Tracks pageviews on route change in Next.js App Router.
 *
 * Place this component inside your `PostHogProvider` (typically in `app/layout.tsx`).
 * It will automatically capture a `$pageview` event whenever the route changes
 * and enables `$pageleave` capture while mounted unless `capture_pageleave: false`
 * is explicitly configured.
 *
 * Query parameters are omitted from `$current_url` by default; pass
 * `captureQueryParams` to include them. Includes its own Suspense boundary
 * (required by Next.js navigation hooks under PPR / `useSearchParams()`), so
 * you don't need to wrap it in one yourself.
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
export function PostHogPageView({
    captureRouteTemplate = false,
    captureQueryParams = false,
}: PostHogPageViewProps = {}) {
    const tracker = captureRouteTemplate ? (
        <RouteTemplatePageViewTracker captureQueryParams={captureQueryParams} />
    ) : captureQueryParams ? (
        <SearchParamsPageViewTracker />
    ) : (
        <PageViewTracker />
    )

    return <Suspense fallback={null}>{tracker}</Suspense>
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

function RouteTemplatePageViewTracker({ captureQueryParams }: { captureQueryParams: boolean }) {
    if (typeof useParams !== 'function') {
        if (!hasWarnedAboutUnsupportedRouteTemplates) {
            hasWarnedAboutUnsupportedRouteTemplates = true
            // oxlint-disable-next-line no-console
            console.warn(
                '[PostHog Next.js] captureRouteTemplate requires Next.js 13.3 or later. Capturing pageview without $route.'
            )
        }
        return captureQueryParams ? <SearchParamsPageViewTracker /> : <PageViewTracker />
    }

    return <SupportedRouteTemplatePageViewTracker captureQueryParams={captureQueryParams} />
}

function SupportedRouteTemplatePageViewTracker({ captureQueryParams }: { captureQueryParams: boolean }) {
    const params = useParams<RouteParams>()
    return captureQueryParams ? <SearchParamsPageViewTracker params={params} /> : <PageViewTracker params={params} />
}

function SearchParamsPageViewTracker({ params }: { params?: RouteParams } = {}) {
    const searchParams = useSearchParams()
    const search = searchParams?.toString() ?? ''
    return <PageViewTracker params={params} search={search} />
}

interface PageViewTrackerProps {
    params?: RouteParams
    search?: string
}

function PageViewTracker({ params, search }: PageViewTrackerProps = {}) {
    const pathname = usePathname()
    const posthog = usePostHog()
    const routeTemplate = params && pathname ? computeRouteTemplate(pathname, params) : undefined

    useEffect(() => acquirePageleaveCapture(posthog), [posthog])

    useEffect(() => {
        if (!posthog || pathname == null) {
            return
        }
        const currentUrl = getCurrentUrl(
            search ? `${pathname}?${search}` : pathname,
            getNextBasePath(),
            hasNextTrailingSlash()
        )
        if (!currentUrl) {
            return
        }

        posthog.capture('$pageview', {
            $current_url: search ? maskUrlQueryParams(currentUrl, posthog.config) : currentUrl,
            ...(routeTemplate ? { $route: routeTemplate } : {}),
        })
    }, [pathname, search, posthog, routeTemplate])

    return null
}
