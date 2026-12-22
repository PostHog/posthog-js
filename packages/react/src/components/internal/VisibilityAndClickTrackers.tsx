import React, { Children, ReactElement, ReactNode, useCallback, useEffect, useRef } from 'react'
import { VisibilityAndClickTracker } from './VisibilityAndClickTracker'

/**
 * VisibilityAndClickTrackers is an internal component,
 * its API might change without warning and without being signalled as a breaking change
 *
 * Wraps each of the children passed to it for visiblity and click tracking
 *
 */
export function VisibilityAndClickTrackers({
    children,
    trackInteraction,
    trackView,
    options,
    onInteract,
    onView,
    ...props
}: {
    flag: string
    children: React.ReactNode
    trackInteraction: boolean
    trackView: boolean
    options?: IntersectionObserverInit
    onInteract?: () => void
    onView?: () => void
}): ReactElement<any, any> {
    const clickTrackedRef = useRef(false)
    const visibilityTrackedRef = useRef(false)

    // A new flag needs its own view and interaction. This runs as a cleanup because React runs those
    // before the effects of the children, which start observing for the new flag.
    useEffect(
        () => () => {
            clickTrackedRef.current = false
            visibilityTrackedRef.current = false
        },
        [props.flag]
    )

    const cachedOnClick = useCallback(() => {
        if (!clickTrackedRef.current && trackInteraction && onInteract) {
            onInteract()
            clickTrackedRef.current = true
        }
    }, [trackInteraction, onInteract])

    const onIntersect = (entry: IntersectionObserverEntry) => {
        if (!visibilityTrackedRef.current && entry.isIntersecting && onView) {
            onView()
            visibilityTrackedRef.current = true
        }
    }

    const trackedChildren = Children.map(children, (child: ReactNode) => {
        return (
            <VisibilityAndClickTracker
                onClick={cachedOnClick}
                onIntersect={onIntersect}
                trackView={trackView}
                options={options}
                {...props}
            >
                {child}
            </VisibilityAndClickTracker>
        )
    })

    return <>{trackedChildren}</>
}
