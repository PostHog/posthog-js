import type { Mock as VitestMock } from 'vitest'
import '../helpers/mock-logger'
import { HistoryAutocapture } from '../../extensions/history-autocapture'
import { addEventListener } from '@posthog/browser-common/utils/general-utils'
import { patch } from '@posthog/browser-common/utils/patch'
import type { PostHogConfig } from '../../types'

// pushState and replaceState pageviews are captured in a microtask
const flushDeferredPageviews = () => Promise.resolve()

describe('HistoryAutocapture', () => {
    let posthog: any
    let capture: VitestMock
    let historyAutocapture: HistoryAutocapture
    let originalPushState: typeof window.history.pushState
    let originalReplaceState: typeof window.history.replaceState
    let pageViewManagerDoPageView: VitestMock
    let scrollManagerResetContext: VitestMock
    let mockLocation: { pathname: string; search: string; hash: string; href: string }

    const restartWithCapturePageview = (capturePageview: PostHogConfig['capture_pageview']): void => {
        historyAutocapture.stop()
        window.history.pushState = originalPushState
        window.history.replaceState = originalReplaceState
        posthog.config.capture_pageview = capturePageview
        historyAutocapture = new HistoryAutocapture(posthog)
        historyAutocapture.startIfEnabled()
        capture.mockClear()
    }

    beforeEach(() => {
        originalPushState = window.history.pushState
        originalReplaceState = window.history.replaceState

        // Setup mock location, doing it this way we can use the history methods as triggers
        // on the actual implementation but control the location object for the tests
        mockLocation = {
            pathname: '/initial',
            search: '',
            hash: '',
            href: 'http://localhost/initial',
        }
        Object.defineProperty(window, 'location', {
            get: () => mockLocation,
            configurable: true,
        })

        capture = vi.fn()
        pageViewManagerDoPageView = vi.fn().mockReturnValue({ $pageview_id: 'test-id' })
        scrollManagerResetContext = vi.fn()

        posthog = {
            capture,
            config: {
                capture_pageview: 'history_change',
            },
            pageViewManager: {
                doPageView: pageViewManagerDoPageView,
            },
            scrollManager: {
                resetContext: scrollManagerResetContext,
            },
        }

        historyAutocapture = new HistoryAutocapture(posthog)
        historyAutocapture.startIfEnabled()
    })

    afterEach(() => {
        window.history.pushState = originalPushState
        window.history.replaceState = originalReplaceState

        historyAutocapture.stop()
    })

    describe('Initialization and Configuration', () => {
        it('should initialize correctly', () => {
            expect(historyAutocapture).toBeDefined()
            expect((window.history.pushState as any).__posthog_wrapped__).toBe(true)
            expect((window.history.replaceState as any).__posthog_wrapped__).toBe(true)
        })

        it('should NOT be enabled with true option for backwards compatibility', () => {
            posthog.config.capture_pageview = true
            const historyAutocaptureEnabled = new HistoryAutocapture(posthog)
            expect(historyAutocaptureEnabled.isEnabled).toBe(false)
        })

        it('should be disabled with false option', () => {
            posthog.config.capture_pageview = false
            const historyAutocaptureDisabled = new HistoryAutocapture(posthog)
            expect(historyAutocaptureDisabled.isEnabled).toBe(false)
        })

        it('should be enabled with history_change option', () => {
            posthog.config.capture_pageview = 'history_change'
            const historyAutocaptureEnabled = new HistoryAutocapture(posthog)
            expect(historyAutocaptureEnabled.isEnabled).toBe(true)
        })

        it('should be enabled with granular options', () => {
            posthog.config.capture_pageview = { search: true }
            const historyAutocaptureEnabled = new HistoryAutocapture(posthog)
            expect(historyAutocaptureEnabled.isEnabled).toBe(true)
        })

        it.each([{}, { path: false, search: false, hash: false }])(
            'should be disabled when granular options %p select no URL components',
            (capturePageview) => {
                posthog.config.capture_pageview = capturePageview
                const historyAutocaptureDisabled = new HistoryAutocapture(posthog)
                expect(historyAutocaptureDisabled.isEnabled).toBe(false)
            }
        )

        it('should be disabled when only hash is selected but URL hash capture is disabled', () => {
            posthog.config.capture_pageview = { hash: true }
            posthog.config.disable_capture_url_hashes = true
            const historyAutocaptureDisabled = new HistoryAutocapture(posthog)
            expect(historyAutocaptureDisabled.isEnabled).toBe(false)
        })

        it('should not setup event listeners if feature is disabled', () => {
            historyAutocapture.stop()
            const addListener = vi.spyOn(window, 'addEventListener')
            window.history.pushState = originalPushState
            window.history.replaceState = originalReplaceState

            posthog.config.capture_pageview = false
            const historyAutocaptureDisabled = new HistoryAutocapture(posthog)
            historyAutocaptureDisabled.startIfEnabled()
            expect(
                addListener.mock.calls.filter(([event]) => event === 'popstate' || event === 'hashchange')
            ).toHaveLength(0)
            capture.mockClear()
            mockLocation.pathname = '/disabled-path'
            window.dispatchEvent(new Event('popstate'))
            mockLocation.hash = '#disabled-hash'
            window.dispatchEvent(new Event('hashchange'))
            expect(capture).not.toHaveBeenCalled()
            historyAutocaptureDisabled.stop()
            addListener.mockRestore()

            expect((window.history.pushState as any).__posthog_wrapped__).toBeUndefined()
            expect((window.history.replaceState as any).__posthog_wrapped__).toBeUndefined()
        })

        it('should be idempotent - calling monitorHistoryChanges multiple times', async () => {
            capture.mockClear()

            historyAutocapture.monitorHistoryChanges()
            historyAutocapture.monitorHistoryChanges()

            mockLocation.pathname = '/test-page'
            window.history.pushState({ page: 1 }, 'Test Page', '/test-page')
            await flushDeferredPageviews()

            expect(capture).toHaveBeenCalledTimes(1)
        })

        it.each(['pushState', 'replaceState'] as const)(
            'should still patch %s when another PostHog layer wrapped it first',
            async (method) => {
                historyAutocapture.stop()
                window.history.pushState = originalPushState
                window.history.replaceState = originalReplaceState

                const otherLayerCall = vi.fn()
                const unpatchOther = patch(window.history, method, (orig) => {
                    return function (this: History, ...args: Parameters<History['pushState']>) {
                        const result = (orig as History['pushState']).apply(this, args)
                        otherLayerCall()
                        return result
                    }
                })

                try {
                    const fresh = new HistoryAutocapture(posthog)
                    fresh.startIfEnabled()
                    capture.mockClear()

                    mockLocation.pathname = '/wrapped-first'
                    window.history[method]({ page: 1 }, 'Wrapped', '/wrapped-first')
                    await flushDeferredPageviews()

                    expect(otherLayerCall).toHaveBeenCalledTimes(1)
                    expect(capture).toHaveBeenCalledTimes(1)
                    expect(capture).toHaveBeenCalledWith('$pageview', { navigation_type: method })

                    // Removing the lower layer leaves HistoryAutocapture active.
                    unpatchOther()
                    otherLayerCall.mockClear()
                    capture.mockClear()
                    mockLocation.pathname = '/after-unpatch-lower'
                    window.history[method]({ page: 2 }, 'After', '/after-unpatch-lower')
                    await flushDeferredPageviews()

                    expect(otherLayerCall).not.toHaveBeenCalled()
                    expect(capture).toHaveBeenCalledTimes(1)
                    fresh.stop()
                } finally {
                    unpatchOther()
                }
            }
        )

        it.each(['pushState', 'replaceState'] as const)(
            'should not double-patch %s when another PostHog layer sits on top',
            async (method) => {
                const otherLayerCall = vi.fn()
                const unpatchOther = patch(window.history, method, (orig) => {
                    return function (this: History, ...args: Parameters<History['pushState']>) {
                        const result = (orig as History['pushState']).apply(this, args)
                        otherLayerCall()
                        return result
                    }
                })

                try {
                    historyAutocapture.monitorHistoryChanges()
                    capture.mockClear()

                    mockLocation.pathname = '/wrapped-on-top'
                    window.history[method]({ page: 1 }, 'Wrapped', '/wrapped-on-top')
                    await flushDeferredPageviews()

                    expect(otherLayerCall).toHaveBeenCalledTimes(1)
                    expect(capture).toHaveBeenCalledTimes(1)
                    expect(capture).toHaveBeenCalledWith('$pageview', { navigation_type: method })

                    unpatchOther()
                    capture.mockClear()
                    mockLocation.pathname = '/after-unpatch-upper'
                    window.history[method]({ page: 2 }, 'After', '/after-unpatch-upper')
                    await flushDeferredPageviews()

                    expect(capture).toHaveBeenCalledTimes(1)
                } finally {
                    unpatchOther()
                }
            }
        )

        it('should apply granular options when configuration changes at runtime', () => {
            restartWithCapturePageview({ path: true })

            posthog.config.capture_pageview = { hash: true }
            historyAutocapture.startIfEnabledOrStop()

            mockLocation.hash = '#section'
            window.dispatchEvent(new Event('hashchange'))

            expect(capture).toHaveBeenCalledWith('$pageview', { navigation_type: 'hashchange' })

            posthog.config.capture_pageview = false
            historyAutocapture.startIfEnabledOrStop()
            capture.mockClear()

            mockLocation.hash = '#details'
            window.dispatchEvent(new Event('hashchange'))

            expect(capture).not.toHaveBeenCalled()
        })
    })

    describe('pushState events', () => {
        it('should capture pageview when pathname changes with pushState', async () => {
            capture.mockClear()

            mockLocation.pathname = '/new-path'
            window.history.pushState({ page: 1 }, 'Test Page', '/new-path')
            await flushDeferredPageviews()

            expect(capture).toHaveBeenCalledTimes(1)
            expect(capture).toHaveBeenCalledWith('$pageview', { navigation_type: 'pushState' })
        })

        it('should not capture when only the query string changes with history_change', async () => {
            capture.mockClear()

            mockLocation.search = '?param=value'
            window.history.pushState({ page: 1 }, 'Test Page', '/initial?param=value')
            await flushDeferredPageviews()

            expect(capture).not.toHaveBeenCalled()
        })

        it('should not capture pageview when capture_pageview is disabled', async () => {
            restartWithCapturePageview(false)

            mockLocation.pathname = '/new-disabled-path'
            window.history.pushState({ page: 1 }, 'Test Page', '/new-disabled-path')
            await flushDeferredPageviews()

            expect(capture).not.toHaveBeenCalled()
        })
    })

    describe('replaceState events', () => {
        it('should capture pageview when pathname changes with replaceState', async () => {
            capture.mockClear()

            mockLocation.pathname = '/replaced-path'
            window.history.replaceState({ page: 2 }, 'Test Page 2', '/replaced-path')
            await flushDeferredPageviews()

            expect(capture).toHaveBeenCalledTimes(1)
            expect(capture).toHaveBeenCalledWith('$pageview', { navigation_type: 'replaceState' })
        })

        it('should not capture when only the hash changes with history_change', async () => {
            capture.mockClear()

            mockLocation.hash = '#section'
            window.history.replaceState({ page: 2 }, 'Test Page 2', '/initial#section')
            await flushDeferredPageviews()

            expect(capture).not.toHaveBeenCalled()
        })
    })

    describe('popstate events', () => {
        it('should capture pageview when pathname changes with popstate', () => {
            capture.mockClear()

            mockLocation.pathname = '/popstate-path'
            window.dispatchEvent(new PopStateEvent('popstate', { state: { page: 3 } }))

            expect(capture).toHaveBeenCalledTimes(1)
            expect(capture).toHaveBeenCalledWith('$pageview', { navigation_type: 'popstate' })
        })

        it('should not capture pageview when pathname does not change with popstate', () => {
            capture.mockClear()

            window.dispatchEvent(new PopStateEvent('popstate', { state: { page: 3 } }))

            expect(capture).not.toHaveBeenCalled()
        })
    })

    describe('granular URL options', () => {
        it('should capture pathname changes when path is enabled', async () => {
            restartWithCapturePageview({ path: true })

            mockLocation.pathname = '/new-path'
            window.history.pushState({ page: 1 }, 'Test Page', '/new-path')
            await flushDeferredPageviews()

            expect(capture).toHaveBeenCalledWith('$pageview', { navigation_type: 'pushState' })
        })

        it('should capture query string changes when search is enabled', async () => {
            restartWithCapturePageview({ search: true })

            mockLocation.search = '?param=value'
            window.history.pushState({ page: 1 }, 'Test Page', '/initial?param=value')
            await flushDeferredPageviews()

            expect(capture).toHaveBeenCalledWith('$pageview', { navigation_type: 'pushState' })
        })

        it('should capture hash changes through the history API when hash is enabled', async () => {
            restartWithCapturePageview({ hash: true })

            mockLocation.hash = '#section'
            window.history.replaceState({ page: 1 }, 'Test Page', '/initial#section')
            await flushDeferredPageviews()

            expect(capture).toHaveBeenCalledWith('$pageview', { navigation_type: 'replaceState' })
        })

        it('should capture selected URL changes on popstate', () => {
            restartWithCapturePageview({ search: true })

            mockLocation.search = '?page=2'
            window.dispatchEvent(new PopStateEvent('popstate', { state: { page: 2 } }))

            expect(capture).toHaveBeenCalledWith('$pageview', { navigation_type: 'popstate' })
        })

        it('should ignore changes to URL components that are not enabled', async () => {
            restartWithCapturePageview({ search: true })

            mockLocation.pathname = '/new-path'
            mockLocation.hash = '#section'
            window.history.pushState({ page: 1 }, 'Test Page', '/new-path#section')
            await flushDeferredPageviews()

            expect(capture).not.toHaveBeenCalled()
        })

        it('should capture once when multiple enabled URL components change', async () => {
            restartWithCapturePageview({ path: true, search: true, hash: true })

            mockLocation.pathname = '/new-path'
            mockLocation.search = '?param=value'
            mockLocation.hash = '#section'
            window.history.pushState({ page: 1 }, 'Test Page', '/new-path?param=value#section')
            await flushDeferredPageviews()

            expect(capture).toHaveBeenCalledTimes(1)
        })

        it('should not capture when a history method is called with an identical URL', async () => {
            restartWithCapturePageview({ path: true, search: true, hash: true })

            window.history.pushState({ page: 1 }, 'Test Page', '/initial')
            await flushDeferredPageviews()

            expect(capture).not.toHaveBeenCalled()
        })

        it('should not capture hash changes when disable_capture_url_hashes is set', async () => {
            posthog.config.disable_capture_url_hashes = true
            restartWithCapturePageview({ hash: true })

            mockLocation.hash = '#section'
            window.history.pushState({ page: 1 }, 'Test Page', '/initial#section')
            await flushDeferredPageviews()

            expect(capture).not.toHaveBeenCalled()
        })
    })

    describe('hashchange events', () => {
        it('should not capture direct hash changes with history_change', () => {
            capture.mockClear()

            mockLocation.hash = '#section'
            window.dispatchEvent(new Event('hashchange'))

            expect(capture).not.toHaveBeenCalled()
        })

        it('should capture direct hash changes when hash is enabled', () => {
            restartWithCapturePageview({ hash: true })

            mockLocation.hash = '#section'
            window.dispatchEvent(new Event('hashchange'))

            expect(capture).toHaveBeenCalledWith('$pageview', { navigation_type: 'hashchange' })
        })

        it('should not capture a false pageview on a no-op history call after a direct hash change', async () => {
            restartWithCapturePageview({ hash: true })

            mockLocation.hash = '#section'
            window.dispatchEvent(new Event('hashchange'))

            expect(capture).toHaveBeenCalledTimes(1)
            capture.mockClear()

            window.history.replaceState({ page: 1 }, 'Test Page', '/initial#section')
            await flushDeferredPageviews()

            expect(capture).not.toHaveBeenCalled()
        })

        it('should capture once when a hash traversal fires popstate and hashchange', () => {
            restartWithCapturePageview({ hash: true })

            mockLocation.hash = '#section'
            window.dispatchEvent(new PopStateEvent('popstate'))
            window.dispatchEvent(new Event('hashchange'))

            expect(capture).toHaveBeenCalledTimes(1)
            expect(capture).toHaveBeenCalledWith('$pageview', { navigation_type: 'popstate' })
        })

        it('should not capture on hashchange when disable_capture_url_hashes is set', () => {
            posthog.config.disable_capture_url_hashes = true
            restartWithCapturePageview({ hash: true })

            mockLocation.hash = '#section'
            window.dispatchEvent(new Event('hashchange'))

            expect(capture).not.toHaveBeenCalled()
        })
    })

    describe('Complex URL changes', () => {
        it('should capture pageview when pathname changes even with query parameter changes', async () => {
            capture.mockClear()

            mockLocation.pathname = '/products'
            mockLocation.search = '?category=electronics'
            window.history.pushState({ page: 1 }, 'Products', '/products?category=electronics')
            await flushDeferredPageviews()

            expect(capture).toHaveBeenCalledTimes(1)
            expect(capture).toHaveBeenCalledWith('$pageview', { navigation_type: 'pushState' })
        })

        it('should capture pageview when pathname changes even with hash changes', async () => {
            capture.mockClear()

            mockLocation.pathname = '/about'
            mockLocation.hash = '#team'
            window.history.pushState({ page: 1 }, 'About', '/about#team')
            await flushDeferredPageviews()

            expect(capture).toHaveBeenCalledTimes(1)
            expect(capture).toHaveBeenCalledWith('$pageview', { navigation_type: 'pushState' })
        })

        it('should capture pageview when pathname changes with query and hash changes', async () => {
            capture.mockClear()

            mockLocation.pathname = '/blog'
            mockLocation.search = '?author=john'
            mockLocation.hash = '#comments'
            window.history.pushState({ page: 1 }, 'Blog', '/blog?author=john#comments')
            await flushDeferredPageviews()

            expect(capture).toHaveBeenCalledTimes(1)
            expect(capture).toHaveBeenCalledWith('$pageview', { navigation_type: 'pushState' })
        })

        it('should not capture with history_change when only query and hash change together', async () => {
            capture.mockClear()

            mockLocation.search = '?filter=new'
            mockLocation.hash = '#results'
            window.history.pushState({ page: 1 }, 'Filter Results', '/initial?filter=new#results')
            await flushDeferredPageviews()

            expect(capture).not.toHaveBeenCalled()
        })
    })

    describe('Edge cases', () => {
        it('should capture pageview when changing to root path', async () => {
            capture.mockClear()

            // Set initial path to something other than root
            mockLocation.pathname = '/some-path'

            // Then navigate to root
            mockLocation.pathname = '/'
            window.history.pushState({ page: 1 }, 'Home', '/')
            await flushDeferredPageviews()

            expect(capture).toHaveBeenCalledTimes(1)
            expect(capture).toHaveBeenCalledWith('$pageview', { navigation_type: 'pushState' })
        })

        it('should capture pageview when changing from root path', async () => {
            capture.mockClear()

            // Set initial path to root
            mockLocation.pathname = '/'

            restartWithCapturePageview('history_change')

            // Then navigate to another path
            mockLocation.pathname = '/dashboard'
            window.history.pushState({ page: 1 }, 'Dashboard', '/dashboard')
            await flushDeferredPageviews()

            expect(capture).toHaveBeenCalledTimes(1)
            expect(capture).toHaveBeenCalledWith('$pageview', { navigation_type: 'pushState' })
        })

        it('should capture pageview for trailing slash differences in the same path', async () => {
            // This test checks if we're normalizing paths before comparison
            // Currently the implementation does a direct comparison which means
            // /path and /path/ would be considered different pathnames

            // This behavior might vary depending on your specific requirements
            capture.mockClear()

            // Set initial path without trailing slash
            mockLocation.pathname = '/profile'

            restartWithCapturePageview('history_change')

            mockLocation.pathname = '/profile/'
            window.history.pushState({ page: 1 }, 'Profile', '/profile/')
            await flushDeferredPageviews()

            // Based on current implementation this SHOULD capture a pageview
            // because pathnames are directly compared without normalization
            expect(capture).toHaveBeenCalledTimes(1)
            expect(capture).toHaveBeenCalledWith('$pageview', { navigation_type: 'pushState' })
        })
    })

    describe('History capture forwarding', () => {
        it('should forward a history navigation to capture', async () => {
            // Update location and trigger pushState
            mockLocation.pathname = '/pageviewmanager-test'
            window.history.pushState({ page: 1 }, 'Test Page', '/pageviewmanager-test')
            await flushDeferredPageviews()

            expect(capture).toHaveBeenCalledWith('$pageview', { navigation_type: 'pushState' })
            expect(capture).toHaveBeenCalledTimes(1)
        })

        it('should forward each successive history navigation once', async () => {
            // First navigation
            mockLocation.pathname = '/page-1'
            window.history.pushState({ page: 1 }, 'Page 1', '/page-1')
            await flushDeferredPageviews()

            expect(capture).toHaveBeenCalledTimes(1)
            expect(capture).toHaveBeenCalledWith('$pageview', { navigation_type: 'pushState' })
            capture.mockClear()

            // Second navigation
            mockLocation.pathname = '/page-2'
            window.history.pushState({ page: 2 }, 'Page 2', '/page-2')
            await flushDeferredPageviews()

            expect(capture).toHaveBeenCalledTimes(1)
            expect(capture).toHaveBeenCalledWith('$pageview', { navigation_type: 'pushState' })
        })
    })

    describe('Deferred capture', () => {
        const restartWithLocationUpdatingHistory = (): void => {
            historyAutocapture.stop()
            const setUrl = (url: string): void => {
                mockLocation.pathname = url
                mockLocation.href = `http://localhost${url}`
            }
            window.history.pushState = ((_state: any, _title: string, url: string) => setUrl(url)) as any
            window.history.replaceState = ((_state: any, _title: string, url: string) => setUrl(url)) as any
            historyAutocapture = new HistoryAutocapture(posthog)
            historyAutocapture.startIfEnabled()
        }

        it('should capture the title set after pushState in the same task', async () => {
            const titles: string[] = []
            capture.mockImplementation(() => titles.push(document.title))
            document.title = 'Previous page'

            mockLocation.pathname = '/new-page'
            window.history.pushState({}, '', '/new-page')
            document.title = 'New page'

            expect(capture).not.toHaveBeenCalled()
            await flushDeferredPageviews()
            expect(titles).toEqual(['New page'])
        })

        it('should keep each URL when the history API navigates twice in the same task', async () => {
            restartWithLocationUpdatingHistory()
            const pathnames: string[] = []
            capture.mockImplementation(() => pathnames.push(mockLocation.pathname))

            window.history.pushState({}, '', '/first')
            window.history.replaceState({}, '', '/second')
            await flushDeferredPageviews()

            expect(pathnames).toEqual(['/first', '/second'])
            expect(capture).toHaveBeenNthCalledWith(1, '$pageview', { navigation_type: 'pushState' })
            expect(capture).toHaveBeenNthCalledWith(2, '$pageview', { navigation_type: 'replaceState' })
        })

        it('should not capture early when the history API is called again with the same URL', async () => {
            restartWithLocationUpdatingHistory()
            const titles: string[] = []
            capture.mockImplementation(() => titles.push(document.title))
            document.title = 'Previous page'

            window.history.pushState({}, '', '/new-page')
            window.history.replaceState({ scroll: 0 }, '', '/new-page')
            document.title = 'New page'
            await flushDeferredPageviews()

            expect(titles).toEqual(['New page'])
        })

        it('should capture a navigation made while a pageview is being sent', async () => {
            restartWithLocationUpdatingHistory()
            const pathnames: string[] = []
            capture.mockImplementation(() => {
                pathnames.push(mockLocation.pathname)
                if (mockLocation.pathname === '/a') {
                    window.history.pushState({}, '', '/nested')
                }
            })

            window.history.pushState({}, '', '/a')
            window.history.pushState({}, '', '/b')
            await flushDeferredPageviews()

            expect(pathnames).toEqual(['/a', '/nested', '/b'])
        })

        it('should capture history calls made during popstate before later code in that event runs', () => {
            let capturesBeforeRouterContinued: number | undefined
            const routerPopstateListener = (): void => {
                window.history.replaceState({}, '', '/traversed')
                capturesBeforeRouterContinued = capture.mock.calls.length
            }
            addEventListener(window, 'popstate', routerPopstateListener)
            restartWithLocationUpdatingHistory()

            window.dispatchEvent(new PopStateEvent('popstate'))
            window.removeEventListener('popstate', routerPopstateListener)

            expect(capturesBeforeRouterContinued).toBe(1)
            expect(capture).toHaveBeenCalledWith('$pageview', { navigation_type: 'replaceState' })
        })

        it('should not capture twice when the hash changes before a deferred pageview is sent', async () => {
            posthog.config.capture_pageview = { path: true, hash: true }
            restartWithLocationUpdatingHistory()
            const urls: string[] = []
            capture.mockImplementation(() => urls.push(mockLocation.pathname + mockLocation.hash))

            window.history.pushState({}, '', '/about')
            mockLocation.hash = '#details'
            window.dispatchEvent(new PopStateEvent('popstate'))
            await flushDeferredPageviews()
            window.dispatchEvent(new HashChangeEvent('hashchange'))

            expect(urls).toEqual(['/about#details'])
        })
    })

    describe('Error handling', () => {
        it('should handle errors gracefully if location is undefined', () => {
            capture.mockClear()

            const tempLocation = mockLocation
            mockLocation = undefined

            expect(() => {
                window.history.pushState({ page: 1 }, 'Test Page', '/new-path')
            }).not.toThrow()

            mockLocation = tempLocation
        })
    })

    describe('Cleanup', () => {
        it('should properly clean up event listeners when stopped', () => {
            historyAutocapture.stop()
            const addEventListenerSpy = vi.spyOn(window, 'addEventListener')
            const removeEventListenerSpy = vi.spyOn(window, 'removeEventListener')

            // Create a new instance to track the fresh add/remove calls
            posthog.config.capture_pageview = { hash: true }
            const newHistoryAutocapture = new HistoryAutocapture(posthog)
            newHistoryAutocapture.startIfEnabled()

            expect(addEventListenerSpy).toHaveBeenCalledWith('popstate', expect.any(Function), expect.any(Object))
            expect(addEventListenerSpy).toHaveBeenCalledWith('hashchange', expect.any(Function), expect.any(Object))
            capture.mockClear()
            mockLocation.hash = '#before-stop'
            window.dispatchEvent(new Event('hashchange'))
            expect(capture).toHaveBeenCalledTimes(1)
            const handlers = addEventListenerSpy.mock.calls.filter(
                ([event]) => event === 'popstate' || event === 'hashchange'
            )
            newHistoryAutocapture.stop()
            for (const [event, handler] of handlers) {
                expect(removeEventListenerSpy).toHaveBeenCalledWith(event, handler)
            }
            capture.mockClear()
            mockLocation.hash = '#after-stop'
            window.dispatchEvent(new Event('hashchange'))
            window.dispatchEvent(new Event('popstate'))
            expect(capture).not.toHaveBeenCalled()

            expect(removeEventListenerSpy).toHaveBeenCalledWith('popstate', expect.any(Function))
            expect(removeEventListenerSpy).toHaveBeenCalledWith('hashchange', expect.any(Function))

            addEventListenerSpy.mockRestore()
            removeEventListenerSpy.mockRestore()
        })
    })
})
