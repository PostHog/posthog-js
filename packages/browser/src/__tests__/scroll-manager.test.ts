import { ScrollManager } from '../scroll-manager'
import { PostHog } from '../posthog-core'

const mockWindowGetter = vi.fn()
vi.mock('@posthog/browser-common/utils/globals', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@posthog/browser-common/utils/globals')>()),
    get window() {
        return mockWindowGetter()
    },
}))

class MockResizeObserver {
    static instances: MockResizeObserver[] = []
    observed: Element[] = []
    constructor(public callback: ResizeObserverCallback) {
        MockResizeObserver.instances.push(this)
    }
    observe(el: Element) {
        this.observed.push(el)
    }
    disconnect() {
        this.observed = []
    }
    fire() {
        if (!this.observed.length) {
            return
        }
        const entries = this.observed.map((target) => ({ target }) as ResizeObserverEntry)
        this.callback(entries, this as unknown as ResizeObserver)
    }
}

describe('ScrollManager', () => {
    const VIEWPORT = 800
    let listeners: Record<string, () => void>
    let documentElement: { clientHeight: number; scrollHeight: number }
    let fakeWindow: Record<string, any>
    let scrollManager: ScrollManager
    let capturing: boolean
    const mockInstance = (config: Record<string, unknown>) =>
        ({ config, is_capturing: () => capturing }) as unknown as PostHog

    const setPage = (scrollY: number, scrollHeight: number) => {
        fakeWindow.scrollY = scrollY
        documentElement.scrollHeight = scrollHeight
    }
    const startNewPage = (scrollY: number, scrollHeight: number) => {
        setPage(scrollY, scrollHeight)
        scrollManager.resetContext()
        vi.advanceTimersByTime(0)
    }
    const fire = (event: string) => listeners[event]()
    const latestObserver = () => MockResizeObserver.instances[MockResizeObserver.instances.length - 1]

    beforeEach(() => {
        vi.useFakeTimers()
        MockResizeObserver.instances = []
        capturing = true
        listeners = {}
        documentElement = { clientHeight: VIEWPORT, scrollHeight: VIEWPORT }
        fakeWindow = {
            scrollY: 0,
            document: { documentElement, querySelector: () => null },
            addEventListener: (event: string, cb: () => void) => {
                listeners[event] = cb
            },
            ResizeObserver: MockResizeObserver,
        }
        mockWindowGetter.mockImplementation(() => fakeWindow)
        scrollManager = new ScrollManager(mockInstance({}))
        scrollManager.startMeasuringScrollPosition()
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    describe('when the router changes the URL before rendering the new page', () => {
        it("replaces the previous page's scroll sample with the first scroll event", () => {
            startNewPage(1500, 2300)

            setPage(0, VIEWPORT)
            fire('scroll')

            expect(scrollManager.getContext()).toEqual({
                lastScrollY: 0,
                maxScrollY: 0,
                maxScrollHeight: 0,
                lastContentY: VIEWPORT,
                maxContentY: VIEWPORT,
                maxContentHeight: VIEWPORT,
            })
        })

        it("replaces the previous page's height when the content shrinks without a scroll event", () => {
            startNewPage(0, 2300)

            setPage(0, VIEWPORT)
            latestObserver().fire()

            expect(scrollManager.getContext()).toMatchObject({
                maxScrollY: 0,
                maxScrollHeight: 0,
                maxContentY: VIEWPORT,
                maxContentHeight: VIEWPORT,
            })
        })

        it.each(['scrollend', 'resize'])("replaces the previous page's sample on a first %s event", (event) => {
            startNewPage(1500, 2300)

            setPage(0, VIEWPORT)
            fire(event)

            expect(scrollManager.getContext()).toMatchObject({ maxScrollY: 0, maxContentHeight: VIEWPORT })
        })

        it('keeps the sample provisional when the observer fires before the first sample', () => {
            setPage(1500, 2300)
            scrollManager.resetContext()
            latestObserver().fire()
            vi.advanceTimersByTime(0)

            setPage(0, VIEWPORT)
            fire('scroll')

            expect(scrollManager.getContext()).toMatchObject({ maxScrollY: 0, maxContentHeight: VIEWPORT })
        })

        it('keeps the sample provisional when the observer fires before the content height changes', () => {
            startNewPage(1500, 2300)
            latestObserver().fire()

            setPage(0, VIEWPORT)
            fire('scroll')

            expect(scrollManager.getContext()).toMatchObject({ maxScrollY: 0, maxContentHeight: VIEWPORT })
        })
    })

    it('keeps the first sample when the content height has not changed', () => {
        startNewPage(1500, 2300)

        setPage(1400, 2300)
        fire('scroll')

        expect(scrollManager.getContext()).toMatchObject({ lastScrollY: 1400, maxScrollY: 1500 })
    })

    it('does not observe content resizes when scroll properties are disabled', () => {
        scrollManager = new ScrollManager(mockInstance({ disable_scroll_properties: true }))
        scrollManager.resetContext()

        expect(MockResizeObserver.instances).toHaveLength(0)
    })

    it('keeps accumulating the max once a real scroll has been measured', () => {
        startNewPage(0, 2300)

        setPage(1500, 2300)
        fire('scroll')
        setPage(200, 2300)
        fire('scroll')
        setPage(200, 2000)
        fire('resize')

        expect(scrollManager.getContext()).toEqual({
            lastScrollY: 200,
            maxScrollY: 1500,
            maxScrollHeight: 1500,
            lastContentY: 1000,
            maxContentY: 2300,
            maxContentHeight: 2300,
        })
    })

    it('reports the first sample when nothing else is measured', () => {
        startNewPage(300, 2300)

        expect(scrollManager.getContext()).toEqual({
            lastScrollY: 300,
            maxScrollY: 300,
            maxScrollHeight: 1500,
            lastContentY: 1100,
            maxContentY: 1100,
            maxContentHeight: 2300,
        })
    })

    it('observes the current scroll element on each reset and disconnects the previous one', () => {
        scrollManager.resetContext()
        const observer = latestObserver()
        expect(observer.observed).toEqual([documentElement])

        const newRoot = { clientHeight: VIEWPORT, scrollHeight: VIEWPORT }
        fakeWindow.document.documentElement = newRoot
        scrollManager.resetContext()

        expect(MockResizeObserver.instances).toHaveLength(1)
        expect(observer.observed).toEqual([newRoot])
    })

    it('keeps tracking content height after a loading placeholder replaces the first sample', () => {
        startNewPage(0, 2300)

        setPage(0, VIEWPORT)
        latestObserver().fire()
        setPage(0, 2300)
        latestObserver().fire()

        expect(scrollManager.getContext()).toMatchObject({
            maxScrollY: 0,
            maxContentY: VIEWPORT,
            maxContentHeight: 2300,
        })
    })

    it('also observes the body when using the default scroll root', () => {
        const body = { clientHeight: VIEWPORT, scrollHeight: VIEWPORT }
        fakeWindow.document.body = body
        scrollManager.resetContext()

        expect(latestObserver().observed).toEqual([documentElement, body])
    })

    it.each([{}, { disable_scroll_properties: true }])(
        'does not throw on a pageview when the scroll root selector is invalid (%o)',
        (config) => {
            fakeWindow.document.querySelector = () => {
                throw new SyntaxError('invalid selector')
            }
            scrollManager = new ScrollManager(mockInstance({ scroll_root_selector: '[', ...config }))

            expect(() => scrollManager.resetContext()).not.toThrow()
        }
    )

    describe('when navigation replaces a custom scroll root', () => {
        let root: { clientHeight: number; scrollHeight: number; scrollTop: number } | null

        beforeEach(() => {
            root = { clientHeight: VIEWPORT, scrollHeight: 2300, scrollTop: 0 }
            fakeWindow.document.querySelector = () => root
            scrollManager = new ScrollManager(mockInstance({ scroll_root_selector: '#root' }))
            scrollManager.resetContext()
            vi.advanceTimersByTime(0)
        })

        it('keeps the sample provisional while the root is absent', () => {
            root = null
            latestObserver().fire()
            fire('scroll')

            expect(scrollManager.getContext()).toMatchObject({ maxContentHeight: 2300 })
        })

        it('follows the replacement root once it is mounted', () => {
            const oldRoot = root
            root = { clientHeight: VIEWPORT, scrollHeight: VIEWPORT, scrollTop: 0 }
            latestObserver().fire()

            expect(latestObserver().observed).toEqual([root])
            expect(latestObserver().observed).not.toContain(oldRoot)
            expect(scrollManager.getContext()).toMatchObject({ maxScrollY: 0, maxContentHeight: VIEWPORT })
        })
    })

    it('ignores content resizes while capturing is off', () => {
        startNewPage(0, 2300)
        fire('scroll')

        capturing = false
        setPage(0, 4000)
        latestObserver().fire()
        capturing = true

        expect(scrollManager.getContext()).toMatchObject({ maxContentHeight: 2300 })
    })

    it('falls back to scroll events when ResizeObserver is unavailable', () => {
        delete fakeWindow.ResizeObserver
        setPage(1500, 2300)
        expect(() => scrollManager.resetContext()).not.toThrow()
        vi.advanceTimersByTime(0)

        setPage(0, VIEWPORT)
        fire('scroll')

        expect(scrollManager.getContext()).toMatchObject({ maxScrollY: 0, maxContentHeight: VIEWPORT })
    })
})
