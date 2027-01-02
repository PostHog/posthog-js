import React, { Children, MouseEventHandler, ReactElement, ReactNode, useCallback, useRef, useState } from 'react'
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
    onClick,
    ...props
}: {
    flag: string
    children: React.ReactNode
    trackInteraction: boolean
    trackView: boolean
    options?: IntersectionObserverInit
    onInteract?: () => void
    onView?: () => void
    onClick?: MouseEventHandler<HTMLDivElement>
}): ReactElement<any, any> {
    // A new object every time `flag` changes. The refs hold the one they last tracked, so a new flag gets
    // its own view and interaction, while effects that re-run for the same flag (StrictMode, Activity) don't.
    const [flagInstance, setFlagInstance] = useState(() => ({ flag: props.flag }))
    let currentFlagInstance = flagInstance
    if (flagInstance.flag !== props.flag) {
        currentFlagInstance = { flag: props.flag }
        setFlagInstance(currentFlagInstance)
    }

    const clickTrackedForRef = useRef<{ flag: string } | null>(null)
    const visibilityTrackedForRef = useRef<{ flag: string } | null>(null)

    const cachedOnClick = useCallback(
        (event: React.MouseEvent<HTMLDivElement>) => {
            if (clickTrackedForRef.current !== currentFlagInstance && trackInteraction && onInteract) {
                onInteract()
                clickTrackedForRef.current = currentFlagInstance
            }
            onClick?.(event)
        },
        [currentFlagInstance, trackInteraction, onInteract, onClick]
    )

    const onIntersect = (entry: IntersectionObserverEntry) => {
        if (visibilityTrackedForRef.current !== currentFlagInstance && entry.isIntersecting && onView) {
            onView()
            visibilityTrackedForRef.current = currentFlagInstance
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
