import { ScrollManager } from '../scroll-manager'
import { PostHog } from '../posthog-core'

const mockWindowGetter = vi.fn()
vi.mock('@posthog/browser-common/utils/globals', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@posthog/browser-common/utils/globals')>()),
    get document() {
        return mockWindowGetter().document
    },
    get window() {
        return mockWindowGetter()
    },
}))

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
    const waitForHeightCheck = () => vi.advanceTimersByTime(250)

    beforeEach(() => {
        vi.useFakeTimers()
        capturing = true
        listeners = {}
        documentElement = { clientHeight: VIEWPORT, scrollHeight: VIEWPORT }
        fakeWindow = {
            scrollY: 0,
            innerHeight: VIEWPORT,
            document: { documentElement, querySelector: () => null },
            addEventListener: (event: string, cb: () => void) => {
                listeners[event] = cb
            },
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
            waitForHeightCheck()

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

        it('keeps the sample provisional when the height is checked before it changes', () => {
            startNewPage(1500, 2300)
            waitForHeightCheck()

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

    it('keeps tracking content height after a loading placeholder replaces the first sample', () => {
        startNewPage(0, 2300)

        setPage(0, VIEWPORT)
        waitForHeightCheck()
        setPage(0, 2300)
        waitForHeightCheck()

        expect(scrollManager.getContext()).toMatchObject({
            maxScrollY: 0,
            maxContentY: VIEWPORT,
            maxContentHeight: 2300,
        })
    })

    it('does not throw from the height check when the scroll root selector is invalid', () => {
        fakeWindow.document.querySelector = () => {
            throw new SyntaxError('invalid selector')
        }
        new ScrollManager(mockInstance({ scroll_root_selector: '[' })).startMeasuringScrollPosition()

        expect(waitForHeightCheck).not.toThrow()
    })

    describe('when navigation replaces a custom scroll root', () => {
        let root: { clientHeight: number; scrollHeight: number; scrollTop: number } | null

        beforeEach(() => {
            root = { clientHeight: VIEWPORT, scrollHeight: 2300, scrollTop: 0 }
            fakeWindow.document.querySelector = () => root
            scrollManager = new ScrollManager(mockInstance({ scroll_root_selector: '#root' }))
            scrollManager.startMeasuringScrollPosition()
            scrollManager.resetContext()
            vi.advanceTimersByTime(0)
        })

        it('keeps the sample provisional while the root is absent', () => {
            root = null
            waitForHeightCheck()
            fire('scroll')

            expect(scrollManager.getContext()).toMatchObject({ maxContentHeight: 2300 })
        })

        it('follows the replacement root once it is mounted', () => {
            root = { clientHeight: VIEWPORT, scrollHeight: VIEWPORT, scrollTop: 0 }
            waitForHeightCheck()

            expect(scrollManager.getContext()).toMatchObject({ maxScrollY: 0, maxContentHeight: VIEWPORT })
        })
    })

    it('ignores content height changes while capturing is off', () => {
        startNewPage(0, 2300)
        fire('scroll')

        capturing = false
        setPage(0, 4000)
        waitForHeightCheck()
        capturing = true

        expect(scrollManager.getContext()).toMatchObject({ maxContentHeight: 2300 })
    })

    it('does not read the height while the page is hidden, and catches up once it is visible', () => {
        startNewPage(0, 2300)

        fakeWindow.document.hidden = true
        setPage(0, VIEWPORT)
        waitForHeightCheck()
        expect(scrollManager.getContext()).toMatchObject({ maxContentHeight: 2300 })

        fakeWindow.document.hidden = false
        waitForHeightCheck()
        expect(scrollManager.getContext()).toMatchObject({ maxContentHeight: VIEWPORT })
    })

    it('uses the original timer when zone.js has replaced it', () => {
        const originalSetInterval = vi.fn()
        fakeWindow.__zone_symbol__setInterval = originalSetInterval
        const timersBefore = vi.getTimerCount()

        new ScrollManager(mockInstance({})).startMeasuringScrollPosition()

        expect(originalSetInterval).toHaveBeenCalledWith(expect.any(Function), 250)
        expect(vi.getTimerCount()).toBe(timersBefore)
    })
})
