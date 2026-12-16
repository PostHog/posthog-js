import { PostHog } from '../../posthog-core'
import LazyLoadedDeadClicksAutocapture from '../../entrypoints/dead-clicks-autocapture'
import { DeadClickCandidate } from '../../types'
import { document } from '@posthog/browser-common/utils/globals'
import { assignableWindow } from '../../utils/globals'

// need to fake the timer before jsdom inits
vi.useFakeTimers()
vi.setSystemTime(1000)

// jsdom doesn't implement the Touch/TouchEvent constructors, so we fake just
// enough of the shape that the swipe observer reads (touches / changedTouches)
const triggerTouchEvent = function (
    node: Node,
    eventType: 'touchstart' | 'touchend' | 'touchcancel',
    points: { x: number; y: number }[]
) {
    const event = new Event(eventType, { bubbles: true, cancelable: true })
    const touchList = points.map((p) => ({ clientX: p.x, clientY: p.y }))
    Object.defineProperty(event, eventType === 'touchstart' ? 'touches' : 'changedTouches', {
        value: touchList,
        configurable: true,
    })
    node.dispatchEvent(event)
}

// dispatch a full swipe gesture (touchstart then touchend) between two points
const triggerSwipe = function (node: Node, from: { x: number; y: number }, to: { x: number; y: number }) {
    triggerTouchEvent(node, 'touchstart', [from])
    triggerTouchEvent(node, 'touchend', [to])
}

describe('LazyLoadedDeadClicksAutocapture - dead swipes', () => {
    let fakeInstance: PostHog
    let lazyLoadedDeadClicksAutocapture: LazyLoadedDeadClicksAutocapture

    beforeEach(async () => {
        vi.setSystemTime(1000)

        assignableWindow.__PosthogExtensions__ = assignableWindow.__PosthogExtensions__ || {}
        assignableWindow.__PosthogExtensions__.loadExternalDependency = vi
            .fn()
            .mockImplementation(() => (_ph: PostHog, _name: string, cb: (err?: Error) => void) => {
                cb()
            })

        fakeInstance = {
            config: {
                capture_dead_clicks: true,
            },
            persistence: {
                props: {},
            },
            capture: vi.fn(),
            is_capturing: () => true,
            has_opted_out_capturing: () => false,
        } as unknown as Partial<PostHog> as PostHog

        lazyLoadedDeadClicksAutocapture = new LazyLoadedDeadClicksAutocapture(fakeInstance)
        lazyLoadedDeadClicksAutocapture.start(document)
    })

    describe('swipe detection', () => {
        it('starts without a touch start recorded', () => {
            expect(lazyLoadedDeadClicksAutocapture['_touchStart']).toBe(undefined)
        })

        it('records the touch start position and time', () => {
            triggerTouchEvent(document.body, 'touchstart', [{ x: 100, y: 100 }])

            expect(lazyLoadedDeadClicksAutocapture['_touchStart']).toEqual({
                x: 100,
                y: 100,
                timestamp: 1000,
                consentOptedOut: false,
            })
        })

        it('stores a swipe candidate when the gesture is beyond the threshold', () => {
            triggerSwipe(document.body, { x: 100, y: 200 }, { x: 100, y: 40 })

            expect(lazyLoadedDeadClicksAutocapture['_clicks']).toHaveLength(1)
            const candidate = lazyLoadedDeadClicksAutocapture['_clicks'][0]
            expect(candidate.type).toBe('swipe')
            expect(candidate.swipeDirection).toBe('up')
            expect(candidate.swipeDistancePx).toBe(160)
        })

        it('does not store a swipe whose touch started while capturing was off', () => {
            fakeInstance.is_capturing = () => false
            triggerTouchEvent(document.body, 'touchstart', [{ x: 100, y: 200 }])

            fakeInstance.is_capturing = () => true
            triggerTouchEvent(document.body, 'touchend', [{ x: 100, y: 40 }])

            expect(lazyLoadedDeadClicksAutocapture['_clicks']).toHaveLength(0)
        })

        it.each([
            [
                'a consent change in this tab',
                (detector: LazyLoadedDeadClicksAutocapture) => {
                    detector.discardPending()
                },
            ],
            [
                'a consent change in another tab',
                (_: LazyLoadedDeadClicksAutocapture, instance: PostHog) => {
                    instance.has_opted_out_capturing = () => true
                },
            ],
        ])('does not report a swipe whose gesture spans %s', (_, changeConsent) => {
            triggerTouchEvent(document.body, 'touchstart', [{ x: 100, y: 200 }])
            changeConsent(lazyLoadedDeadClicksAutocapture, fakeInstance)
            triggerTouchEvent(document.body, 'touchend', [{ x: 100, y: 40 }])

            vi.setSystemTime(4000)
            lazyLoadedDeadClicksAutocapture['_checkClicks']()

            expect(fakeInstance.capture).not.toHaveBeenCalled()
        })

        it('reports a swipe made soon after another swipe whose gesture spanned a consent change in another tab', () => {
            triggerTouchEvent(document.body, 'touchstart', [{ x: 100, y: 200 }])
            fakeInstance.has_opted_out_capturing = () => true
            triggerTouchEvent(document.body, 'touchend', [{ x: 100, y: 40 }])

            vi.setSystemTime(1350)
            triggerSwipe(document.body, { x: 100, y: 200 }, { x: 100, y: 40 })

            vi.setSystemTime(4500)
            lazyLoadedDeadClicksAutocapture['_checkClicks']()

            expect(fakeInstance.capture).toHaveBeenCalledTimes(1)
            expect(fakeInstance.capture).toHaveBeenCalledWith('$dead_swipe', expect.anything(), {
                timestamp: new Date(1350),
            })
        })

        it('does not report or count a swipe once capturing has stopped', () => {
            triggerSwipe(document.body, { x: 100, y: 200 }, { x: 100, y: 40 })
            fakeInstance.is_capturing = () => false

            vi.setSystemTime(4000)
            lazyLoadedDeadClicksAutocapture['_checkClicks']()

            expect(fakeInstance.capture).not.toHaveBeenCalled()
            expect(lazyLoadedDeadClicksAutocapture['_deadSwipesCaptured']).toBe(0)
        })

        it('does not store a candidate for a tiny movement below the threshold', () => {
            triggerSwipe(document.body, { x: 100, y: 100 }, { x: 110, y: 105 })

            expect(lazyLoadedDeadClicksAutocapture['_clicks']).toHaveLength(0)
        })

        it('does not store a candidate for a touchend with no preceding touchstart', () => {
            triggerTouchEvent(document.body, 'touchend', [{ x: 300, y: 40 }])

            expect(lazyLoadedDeadClicksAutocapture['_clicks']).toHaveLength(0)
        })

        it('does not treat a multi-touch gesture (pinch/zoom) as a swipe', () => {
            // two fingers down => not a swipe, even if one finger travels far before lifting
            triggerTouchEvent(document.body, 'touchstart', [
                { x: 100, y: 200 },
                { x: 140, y: 200 },
            ])
            triggerTouchEvent(document.body, 'touchend', [{ x: 100, y: 40 }])

            expect(lazyLoadedDeadClicksAutocapture['_clicks']).toHaveLength(0)
        })

        it('clears the tracked origin when a second finger lands mid-gesture', () => {
            triggerTouchEvent(document.body, 'touchstart', [{ x: 100, y: 200 }])
            // a second finger arriving turns this into a pinch, not a swipe
            triggerTouchEvent(document.body, 'touchstart', [
                { x: 100, y: 200 },
                { x: 140, y: 200 },
            ])

            expect(lazyLoadedDeadClicksAutocapture['_touchStart']).toBe(undefined)
        })

        it('clears the tracked origin on touchcancel so the next gesture is measured fresh', () => {
            triggerTouchEvent(document.body, 'touchstart', [{ x: 100, y: 200 }])
            triggerTouchEvent(document.body, 'touchcancel', [{ x: 100, y: 200 }])

            expect(lazyLoadedDeadClicksAutocapture['_touchStart']).toBe(undefined)

            // a plain tap after the cancelled gesture must not be measured against the stale origin
            triggerTouchEvent(document.body, 'touchend', [{ x: 100, y: 40 }])
            expect(lazyLoadedDeadClicksAutocapture['_clicks']).toHaveLength(0)
        })

        it('does not store swipes after stop', () => {
            lazyLoadedDeadClicksAutocapture.stop()

            triggerSwipe(document.body, { x: 100, y: 200 }, { x: 100, y: 40 })

            expect(lazyLoadedDeadClicksAutocapture['_clicks']).toHaveLength(0)
        })

        it('clears the tracked origin on stop, so a restart cannot pair it with a later touchend', () => {
            triggerTouchEvent(document.body, 'touchstart', [{ x: 100, y: 200 }])

            lazyLoadedDeadClicksAutocapture.stop()

            expect(lazyLoadedDeadClicksAutocapture['_touchStart']).toBe(undefined)
        })

        it('sets the check timer when detecting a swipe', () => {
            expect(lazyLoadedDeadClicksAutocapture['_checkClickTimer']).toBe(undefined)

            triggerSwipe(document.body, { x: 100, y: 200 }, { x: 100, y: 40 })

            expect(lazyLoadedDeadClicksAutocapture['_checkClickTimer']).not.toBe(undefined)
        })

        it.each([
            { scenario: 'right', from: { x: 20, y: 100 }, to: { x: 120, y: 100 }, direction: 'right' },
            { scenario: 'left', from: { x: 120, y: 100 }, to: { x: 20, y: 100 }, direction: 'left' },
            { scenario: 'down', from: { x: 100, y: 20 }, to: { x: 100, y: 120 }, direction: 'down' },
            { scenario: 'up', from: { x: 100, y: 120 }, to: { x: 100, y: 20 }, direction: 'up' },
        ])('detects a $scenario swipe', ({ from, to, direction }) => {
            triggerSwipe(document.body, from, to)

            expect(lazyLoadedDeadClicksAutocapture['_clicks'][0].swipeDirection).toBe(direction)
        })
    })

    describe('activity during the gesture', () => {
        // a swipe's effect mostly happens while the finger is still down (dragging scrolls the
        // page, a finger-following carousel mutates the DOM), i.e. before the candidate exists,
        // so the post-gesture checks in _checkClicks cannot see it

        it.each([
            {
                scenario: 'the page scrolled',
                act: () => {
                    document.body.dispatchEvent(new Event('scroll'))
                },
            },
            {
                scenario: 'the DOM mutated',
                // MutationObserver delivery is async in jsdom, so poke the timestamp it would set
                act: () => {
                    lazyLoadedDeadClicksAutocapture['_lastMutation'] = 1050
                },
            },
            {
                scenario: 'the selection changed',
                act: () => {
                    lazyLoadedDeadClicksAutocapture['_lastSelectionChanged'] = 1050
                },
            },
        ])('does not store a candidate when $scenario while the finger was down', ({ act }) => {
            triggerTouchEvent(document.body, 'touchstart', [{ x: 100, y: 200 }])

            vi.setSystemTime(1050)
            act()

            vi.setSystemTime(1100)
            triggerTouchEvent(document.body, 'touchend', [{ x: 100, y: 40 }])

            expect(lazyLoadedDeadClicksAutocapture['_clicks']).toHaveLength(0)

            // and nothing is captured once the check runs
            lazyLoadedDeadClicksAutocapture['_checkClicks']()
            expect(fakeInstance.capture).not.toHaveBeenCalled()
        })

        it('still stores a candidate when the only activity happened before the gesture began', () => {
            vi.setSystemTime(900)
            document.body.dispatchEvent(new Event('scroll'))
            lazyLoadedDeadClicksAutocapture['_lastMutation'] = 900
            lazyLoadedDeadClicksAutocapture['_lastSelectionChanged'] = 900

            vi.setSystemTime(1000)
            triggerSwipe(document.body, { x: 100, y: 200 }, { x: 100, y: 40 })

            expect(lazyLoadedDeadClicksAutocapture['_clicks']).toHaveLength(1)
        })
    })

    describe('unobservable surfaces', () => {
        // canvas/WebGL repaints are not DOM mutations and native media controls live in a
        // closed UA shadow root, so deadness cannot be judged over those surfaces.
        // jsdom has no layout, so elementsFromPoint is faked per test
        let canvas: HTMLCanvasElement | undefined

        const addCanvas = () => {
            canvas = document.createElement('canvas')
            document.body.append(canvas)
        }

        afterEach(() => {
            canvas?.remove()
            canvas = undefined
            delete (document as any).elementsFromPoint
        })

        it('does not store a swipe when the finger was over a canvas', () => {
            addCanvas()
            ;(document as any).elementsFromPoint = vi.fn().mockReturnValue([canvas, document.body])

            triggerSwipe(document.body, { x: 100, y: 200 }, { x: 100, y: 40 })

            expect(lazyLoadedDeadClicksAutocapture['_clicks']).toHaveLength(0)
        })

        it('still stores a swipe when the finger was not over the surface', () => {
            addCanvas()
            ;(document as any).elementsFromPoint = vi.fn().mockReturnValue([document.body])

            triggerSwipe(document.body, { x: 100, y: 200 }, { x: 100, y: 40 })

            expect(lazyLoadedDeadClicksAutocapture['_clicks']).toHaveLength(1)
        })

        it('does not hit-test at all on pages without such surfaces', () => {
            const elementsFromPoint = vi.fn().mockReturnValue([])
            ;(document as any).elementsFromPoint = elementsFromPoint

            triggerSwipe(document.body, { x: 100, y: 200 }, { x: 100, y: 40 })

            expect(lazyLoadedDeadClicksAutocapture['_clicks']).toHaveLength(1)
            expect(elementsFromPoint).not.toHaveBeenCalled()
        })

        it('rechecks for surfaces once the DOM has mutated', () => {
            const elementsFromPoint = vi.fn().mockReturnValue([])
            ;(document as any).elementsFromPoint = elementsFromPoint

            // first swipe: no canvas on the page, so the cached answer is "none" and no hit-test runs
            triggerSwipe(document.body, { x: 100, y: 200 }, { x: 100, y: 40 })
            expect(lazyLoadedDeadClicksAutocapture['_clicks']).toHaveLength(1)
            expect(elementsFromPoint).not.toHaveBeenCalled()

            // a canvas arrives; MutationObserver delivery is async in jsdom, so poke the timestamp
            addCanvas()
            lazyLoadedDeadClicksAutocapture['_lastMutation'] = 3000
            elementsFromPoint.mockReturnValue([canvas])

            vi.setSystemTime(5000)
            triggerSwipe(document.body, { x: 100, y: 200 }, { x: 100, y: 40 })

            expect(elementsFromPoint).toHaveBeenCalled()
            expect(lazyLoadedDeadClicksAutocapture['_clicks']).toHaveLength(1)
        })
    })

    describe('swipe ignore', () => {
        it('ignores swipes on the html node', () => {
            const fakeHTML = document.createElement('html')
            document.body.append(fakeHTML)

            triggerSwipe(fakeHTML, { x: 100, y: 200 }, { x: 100, y: 40 })

            expect(lazyLoadedDeadClicksAutocapture['_clicks']).toHaveLength(0)
        })

        it.each(['ph-no-deadclick', 'ph-no-capture'])('ignores swipes on elements with the %s class', (className) => {
            const el = document.createElement('div')
            el.className = className
            document.body.append(el)

            triggerSwipe(el, { x: 100, y: 200 }, { x: 100, y: 40 })

            expect(lazyLoadedDeadClicksAutocapture['_clicks']).toHaveLength(0)
        })

        it('ignores repeated swipes on the same node within one second', () => {
            const el = document.createElement('div')
            document.body.append(el)

            vi.setSystemTime(1000)
            triggerSwipe(el, { x: 100, y: 200 }, { x: 100, y: 40 })

            vi.setSystemTime(1500)
            triggerSwipe(el, { x: 100, y: 200 }, { x: 100, y: 40 })

            expect(lazyLoadedDeadClicksAutocapture['_clicks']).toHaveLength(1)
        })

        it('unlike clicks, a swipe on an anchor is still a candidate', () => {
            const anchor = document.createElement('a')
            anchor.setAttribute('href', '/some/page')
            document.body.append(anchor)

            triggerSwipe(anchor, { x: 100, y: 200 }, { x: 100, y: 40 })

            expect(lazyLoadedDeadClicksAutocapture['_clicks']).toHaveLength(1)
        })
    })

    describe('config gating', () => {
        it.each([
            { scenario: 'capture_dead_swipes is false', config: { capture_dead_swipes: false } },
            // the 160px swipe below is under this custom threshold
            { scenario: 'the swipe is below a custom swipe_threshold_px', config: { swipe_threshold_px: 200 } },
        ])('does not store a swipe when $scenario', ({ config }) => {
            lazyLoadedDeadClicksAutocapture.stop()
            lazyLoadedDeadClicksAutocapture = new LazyLoadedDeadClicksAutocapture(fakeInstance, config)
            lazyLoadedDeadClicksAutocapture.start(document)

            triggerSwipe(document.body, { x: 100, y: 200 }, { x: 100, y: 40 })

            expect(lazyLoadedDeadClicksAutocapture['_clicks']).toHaveLength(0)
        })
    })

    describe('dead swipe capture', () => {
        beforeEach(() => {
            vi.setSystemTime(0)
        })

        const pushSwipeCandidate = (overrides: Partial<DeadClickCandidate> = {}) => {
            lazyLoadedDeadClicksAutocapture['_clicks'].push({
                consentOptedOut: false,
                node: document.body,
                originalEvent: { type: 'touchend' } as unknown as TouchEvent,
                timestamp: 900,
                type: 'swipe',
                swipeDirection: 'up',
                swipeDistancePx: 160,
                ...overrides,
            })
        }

        it('swipe followed by scroll within threshold, not a dead swipe', () => {
            pushSwipeCandidate({ scrollDelayMs: 99 })

            lazyLoadedDeadClicksAutocapture['_checkClicks']()

            expect(lazyLoadedDeadClicksAutocapture['_clicks']).toHaveLength(0)
            expect(fakeInstance.capture).not.toHaveBeenCalled()
        })

        it('swipe followed by mutation, not a dead swipe', () => {
            pushSwipeCandidate()
            lazyLoadedDeadClicksAutocapture['_lastMutation'] = 1000

            lazyLoadedDeadClicksAutocapture['_checkClicks']()

            expect(lazyLoadedDeadClicksAutocapture['_clicks']).toHaveLength(0)
            expect(fakeInstance.capture).not.toHaveBeenCalled()
        })

        it('swipe followed by a scroll after threshold, dead swipe', () => {
            pushSwipeCandidate({ scrollDelayMs: 2501 })
            vi.setSystemTime(3401)

            lazyLoadedDeadClicksAutocapture['_checkClicks']()

            expect(lazyLoadedDeadClicksAutocapture['_clicks']).toHaveLength(0)
            expect(fakeInstance.capture).toHaveBeenCalledWith(
                '$dead_swipe',
                expect.objectContaining({
                    $dead_swipe_absolute_delay_ms: 2501,
                    $dead_swipe_absolute_timeout: false,
                    $dead_swipe_event_timestamp: 900,
                    $dead_swipe_mutation_delay_ms: undefined,
                    $dead_swipe_mutation_timeout: false,
                    $dead_swipe_scroll_delay_ms: 2501,
                    $dead_swipe_scroll_timeout: true,
                    $dead_swipe_selection_changed_delay_ms: undefined,
                    $dead_swipe_selection_changed_timeout: false,
                    $dead_swipe_visibility_changed_delay_ms: undefined,
                    $dead_swipe_visibility_changed_timeout: false,
                    $dead_swipe_direction: 'up',
                    $dead_swipe_distance_px: 160,
                    $event_type: 'touchend',
                }),
                { timestamp: new Date(900) }
            )
        })

        it('swipe followed by nothing for too long, dead swipe', () => {
            pushSwipeCandidate({ swipeDirection: 'left', swipeDistancePx: 120 })

            vi.setSystemTime(3001 + 900)
            lazyLoadedDeadClicksAutocapture['_checkClicks']()

            expect(lazyLoadedDeadClicksAutocapture['_clicks']).toHaveLength(0)
            expect(fakeInstance.capture).toHaveBeenCalledWith(
                '$dead_swipe',
                expect.objectContaining({
                    $dead_swipe_absolute_delay_ms: 3001,
                    $dead_swipe_absolute_timeout: true,
                    $dead_swipe_direction: 'left',
                    $dead_swipe_distance_px: 120,
                }),
                { timestamp: new Date(900) }
            )
        })

        it('a swipe never captures a $dead_click event', () => {
            pushSwipeCandidate({ scrollDelayMs: 2501 })

            lazyLoadedDeadClicksAutocapture['_checkClicks']()

            expect(fakeInstance.capture).toHaveBeenCalledTimes(1)
            expect(fakeInstance.capture).not.toHaveBeenCalledWith('$dead_click', expect.anything(), expect.anything())
        })
    })

    describe('page load capture limit', () => {
        beforeEach(() => {
            vi.setSystemTime(0)
        })

        it('drops dead swipes beyond max_dead_swipes_per_page_load instead of capturing them', () => {
            lazyLoadedDeadClicksAutocapture.stop()
            lazyLoadedDeadClicksAutocapture = new LazyLoadedDeadClicksAutocapture(fakeInstance, {
                max_dead_swipes_per_page_load: 2,
            })
            lazyLoadedDeadClicksAutocapture.start(document)

            for (let i = 0; i < 3; i++) {
                const node = document.createElement('div')
                document.body.append(node)
                lazyLoadedDeadClicksAutocapture['_clicks'].push({
                    consentOptedOut: false,
                    node,
                    originalEvent: { type: 'touchend' } as unknown as TouchEvent,
                    timestamp: 900,
                    type: 'swipe',
                    swipeDirection: 'up',
                    swipeDistancePx: 160,
                    scrollDelayMs: 2501,
                })
            }

            lazyLoadedDeadClicksAutocapture['_checkClicks']()

            expect(fakeInstance.capture).toHaveBeenCalledTimes(2)
            // the third is dropped, not requeued for a later check
            expect(lazyLoadedDeadClicksAutocapture['_clicks']).toHaveLength(0)
        })

        it('stops observing gestures entirely once the limit is spent', () => {
            lazyLoadedDeadClicksAutocapture['_deadSwipesCaptured'] = 10

            triggerSwipe(document.body, { x: 100, y: 200 }, { x: 100, y: 40 })

            expect(lazyLoadedDeadClicksAutocapture['_clicks']).toHaveLength(0)
        })

        it('does not limit dead clicks', () => {
            lazyLoadedDeadClicksAutocapture['_deadSwipesCaptured'] = 10
            lazyLoadedDeadClicksAutocapture['_clicks'].push({
                consentOptedOut: false,
                node: document.body,
                originalEvent: { type: 'click' } as unknown as MouseEvent,
                timestamp: 900,
                type: 'click',
                scrollDelayMs: 2501,
            })

            lazyLoadedDeadClicksAutocapture['_checkClicks']()

            expect(fakeInstance.capture).toHaveBeenCalledTimes(1)
            expect(fakeInstance.capture).toHaveBeenCalledWith('$dead_click', expect.anything(), expect.anything())
        })
    })
})
