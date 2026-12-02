import React from 'react'
import { render } from '@testing-library/react'
import { PostHogPageView } from '../src/client/PostHogPageView'

const { mockCapture, mockUsePostHog, mockNavigation } = vi.hoisted(() => {
    const mockCapture = vi.fn()
    return {
        mockCapture,
        mockUsePostHog: vi.fn(() => ({ capture: mockCapture })),
        mockNavigation: {
            pathname: '/initial',
            searchParams: new URLSearchParams(),
            params: {} as Record<string, string | string[] | undefined>,
            useParams: undefined as (() => Record<string, string | string[] | undefined>) | undefined,
        },
    }
})
mockNavigation.useParams = () => mockNavigation.params

vi.mock('@posthog/react', () => ({
    usePostHog: () => mockUsePostHog(),
}))

vi.mock('next/navigation.js', () => ({
    usePathname: () => mockNavigation.pathname,
    useSearchParams: () => mockNavigation.searchParams,
    get useParams() {
        return mockNavigation.useParams
    },
}))

describe('PostHogPageView', () => {
    beforeEach(() => {
        mockCapture.mockClear()
        mockUsePostHog.mockReset()
        mockUsePostHog.mockReturnValue({ capture: mockCapture })
        mockNavigation.pathname = '/initial'
        mockNavigation.searchParams = new URLSearchParams()
        mockNavigation.params = {}
        mockNavigation.useParams = () => mockNavigation.params
    })

    it('captures a $pageview event on mount', () => {
        render(<PostHogPageView />)
        expect(mockCapture).toHaveBeenCalledWith('$pageview', {
            $current_url: 'http://localhost/initial',
        })
    })

    it('includes search params in the captured URL without refiring on query-only changes', () => {
        mockNavigation.searchParams = new URLSearchParams('q=hello&page=2')
        const { rerender } = render(<PostHogPageView />)
        expect(mockCapture).toHaveBeenCalledTimes(1)
        expect(mockCapture).toHaveBeenCalledWith('$pageview', {
            $current_url: 'http://localhost/initial?q=hello&page=2',
        })

        // Query-only update does not refire $pageview
        mockNavigation.searchParams = new URLSearchParams('q=hello&page=3')
        rerender(<PostHogPageView />)
        expect(mockCapture).toHaveBeenCalledTimes(1)

        // Pathname change fires a new $pageview with the latest query string
        mockNavigation.pathname = '/results'
        mockNavigation.searchParams = new URLSearchParams('q=world&page=1')
        rerender(<PostHogPageView />)
        expect(mockCapture).toHaveBeenCalledTimes(2)
        expect(mockCapture).toHaveBeenLastCalledWith('$pageview', {
            $current_url: 'http://localhost/results?q=world&page=1',
        })
    })

    it('applies posthog-js mask_personal_data_properties, custom_personal_data_properties, and disable_capture_url_hashes', () => {
        mockNavigation.pathname = '/initial'
        mockNavigation.searchParams = new URLSearchParams('gclid=abc123&email=alice@example.com&tab=overview')
        window.history.replaceState(null, '', '/initial?gclid=abc123&email=alice@example.com&tab=overview#section')

        try {
            mockUsePostHog.mockReturnValue({
                capture: mockCapture,
                config: {
                    disable_capture_url_hashes: true,
                    mask_personal_data_properties: true,
                    custom_personal_data_properties: ['email'],
                },
            } as any)

            render(<PostHogPageView />)
            expect(mockCapture).toHaveBeenCalledWith('$pageview', {
                $current_url: 'http://localhost/initial?gclid=<masked>&email=<masked>&tab=overview',
            })

            mockCapture.mockClear()
            mockUsePostHog.mockReturnValue({
                capture: mockCapture,
                config: {
                    disable_capture_url_hashes: false,
                    mask_personal_data_properties: true,
                    custom_personal_data_properties: ['email'],
                },
            } as any)
            render(<PostHogPageView />)
            expect(mockCapture).toHaveBeenCalledWith('$pageview', {
                $current_url: 'http://localhost/initial?gclid=<masked>&email=<masked>&tab=overview#section',
            })

            mockCapture.mockClear()
            mockUsePostHog.mockReturnValue({
                capture: mockCapture,
                config: {
                    disable_capture_url_hashes: false,
                    mask_personal_data_properties: false,
                    custom_personal_data_properties: ['email'],
                },
            } as any)
            render(<PostHogPageView />)
            expect(mockCapture).toHaveBeenCalledWith('$pageview', {
                $current_url: 'http://localhost/initial?gclid=abc123&email=alice@example.com&tab=overview#section',
            })
        } finally {
            window.history.replaceState(null, '', '/')
        }
    })

    it('masks bracketed custom keys, nested redirect params, and default params without custom list', () => {
        mockNavigation.pathname = '/search'
        mockNavigation.searchParams = new URLSearchParams('user[email]=alice@example.com&tab=1')
        window.history.replaceState(null, '', '/search?user[email]=alice@example.com&tab=1')

        try {
            mockUsePostHog.mockReturnValue({
                capture: mockCapture,
                config: {
                    disable_capture_url_hashes: true,
                    mask_personal_data_properties: true,
                    custom_personal_data_properties: ['user[email]'],
                },
            } as any)

            const { rerender, unmount } = render(<PostHogPageView />)
            expect(mockCapture).toHaveBeenCalledWith('$pageview', {
                $current_url: 'http://localhost/search?user[email]=<masked>&tab=1',
            })

            mockCapture.mockClear()
            mockNavigation.pathname = '/login'
            mockNavigation.searchParams = new URLSearchParams('next=/cart?gclid=secret123&other=2')
            window.history.replaceState(null, '', '/login?next=/cart?gclid=secret123&other=2')
            mockUsePostHog.mockReturnValue({
                capture: mockCapture,
                config: {
                    disable_capture_url_hashes: true,
                    mask_personal_data_properties: true,
                },
            } as any)
            rerender(<PostHogPageView />)
            expect(mockCapture).toHaveBeenCalledWith('$pageview', {
                $current_url: 'http://localhost/login?next=/cart?gclid=<masked>&other=2',
            })
            unmount()

            // Fallback when window.location.search is absent (only useSearchParams() is populated)
            mockCapture.mockClear()
            window.history.replaceState(null, '', '/search')
            mockNavigation.pathname = '/search'
            mockNavigation.searchParams = new URLSearchParams('user[email]=alice@example.com&tab=1')
            mockUsePostHog.mockReturnValue({
                capture: mockCapture,
                config: {
                    disable_capture_url_hashes: true,
                    mask_personal_data_properties: true,
                    custom_personal_data_properties: ['user[email]'],
                },
            } as any)
            render(<PostHogPageView />)
            expect(mockCapture).toHaveBeenCalledWith('$pageview', {
                $current_url: 'http://localhost/search?user%5Bemail%5D=<masked>&tab=1',
            })
        } finally {
            window.history.replaceState(null, '', '/')
        }
    })

    it('masks lowercase hex, partially encoded, spaced (+/%20), and nested encoded query keys without throwing on malformed escapes', () => {
        const rawQuery =
            'access%5Ftoken=secret1&user%5bemail%5d=alice@example.com&%67clid=abc&my+key=s1&my%20key=s2&%ZZ=keep&tab=1'
        mockNavigation.pathname = '/callback'
        mockNavigation.searchParams = new URLSearchParams(rawQuery)
        window.history.replaceState(null, '', `/callback?${rawQuery}`)

        try {
            mockUsePostHog.mockReturnValue({
                capture: mockCapture,
                config: {
                    disable_capture_url_hashes: true,
                    mask_personal_data_properties: true,
                    custom_personal_data_properties: ['access_token', 'user[email]', 'my key'],
                },
            } as any)

            const { rerender } = render(<PostHogPageView />)
            expect(mockCapture).toHaveBeenCalledWith('$pageview', {
                $current_url:
                    'http://localhost/callback?access%5Ftoken=<masked>&user%5bemail%5d=<masked>&%67clid=<masked>&my+key=<masked>&my%20key=<masked>&%ZZ=keep&tab=1',
            })

            mockCapture.mockClear()
            mockNavigation.pathname = '/redirect'
            mockNavigation.searchParams = new URLSearchParams('next=/cart?%67clid=secret123&other=2')
            window.history.replaceState(null, '', '/redirect?next=/cart?%67clid=secret123&other=2')
            rerender(<PostHogPageView />)
            expect(mockCapture).toHaveBeenCalledWith('$pageview', {
                $current_url: 'http://localhost/redirect?next=/cart?%67clid=<masked>&other=2',
            })
        } finally {
            window.history.replaceState(null, '', '/')
        }
    })

    it.each([
        ['a dynamic segment', '/users/123', { id: '123' }, '/users/[id]'],
        [
            'multiple dynamic segments',
            '/users/123/posts/456',
            { userId: '123', postId: '456' },
            '/users/[userId]/posts/[postId]',
        ],
        ['a catch-all segment', '/docs/guides/setup', { slug: ['guides', 'setup'] }, '/docs/[...slug]'],
        ['an encoded segment', '/users/Jane%20Doe', { name: 'Jane Doe' }, '/users/[name]'],
    ])('captures the route template for %s', (_description, pathname, params, expectedTemplate) => {
        mockNavigation.pathname = pathname
        mockNavigation.params = params
        mockNavigation.searchParams = new URLSearchParams('ref=test')

        render(<PostHogPageView captureRouteTemplate />)

        expect(mockCapture).toHaveBeenCalledWith('$pageview', {
            $current_url: `http://localhost${pathname}?ref=test`,
            $route: expectedTemplate,
        })
    })

    it('omits the route template when it is ambiguous', () => {
        mockNavigation.pathname = '/orgs/1/projects/1'
        mockNavigation.params = { orgId: '1', projectId: '1' }

        render(<PostHogPageView captureRouteTemplate />)

        expect(mockCapture).toHaveBeenCalledWith('$pageview', {
            $current_url: 'http://localhost/orgs/1/projects/1',
        })
    })

    it('falls back to ordinary pageview capture when useParams is unavailable', () => {
        mockNavigation.useParams = undefined
        const consoleWarn = vi.spyOn(console, 'warn').mockImplementation()

        try {
            const { rerender } = render(<PostHogPageView captureRouteTemplate />)
            rerender(<PostHogPageView captureRouteTemplate />)

            expect(mockCapture).toHaveBeenCalledWith('$pageview', {
                $current_url: 'http://localhost/initial',
            })
            expect(consoleWarn).toHaveBeenCalledTimes(1)
            expect(consoleWarn).toHaveBeenCalledWith(
                '[PostHog Next.js] captureRouteTemplate requires Next.js 13.3 or later. Capturing pageview without $route.'
            )
        } finally {
            consoleWarn.mockRestore()
        }
    })

    it('captures a new $pageview when pathname changes', () => {
        const { rerender } = render(<PostHogPageView />)
        expect(mockCapture).toHaveBeenCalledTimes(1)

        mockNavigation.pathname = '/new-page'
        rerender(<PostHogPageView />)
        expect(mockCapture).toHaveBeenCalledTimes(2)
        expect(mockCapture).toHaveBeenLastCalledWith('$pageview', {
            $current_url: 'http://localhost/new-page',
        })
    })

    it('does not capture if posthog client is not available', () => {
        mockUsePostHog.mockReturnValueOnce(null)
        render(<PostHogPageView />)
        expect(mockCapture).not.toHaveBeenCalled()
    })

    it.each([
        ['a regular route', '/docs', '/getting-started', 'tab=app', 'http://localhost/docs/getting-started?tab=app'],
        ['a route whose path starts with basePath', '/docs', '/docs/intro', '', 'http://localhost/docs/docs/intro'],
        ['the root route', '/docs', '/', '', 'http://localhost/docs'],
        ['the root route with search params', '/docs', '/', 'tab=1', 'http://localhost/docs?tab=1'],
        ['the root route with hash', '/docs', '/#top', '', 'http://localhost/docs#top'],
        ['a trailing-slash basePath at root', '/docs/', '/', '', 'http://localhost/docs'],
        [
            'a trailing-slash basePath on a nested route',
            '/docs/',
            '/getting-started',
            '',
            'http://localhost/docs/getting-started',
        ],
    ])('prepends Next.js basePath for %s', (_label, basePath, pathname, search, expectedUrl) => {
        process.env.__NEXT_ROUTER_BASEPATH = basePath
        mockNavigation.pathname = pathname
        mockNavigation.searchParams = new URLSearchParams(search)

        try {
            render(<PostHogPageView />)
            expect(mockCapture).toHaveBeenCalledWith('$pageview', {
                $current_url: expectedUrl,
            })
        } finally {
            delete process.env.__NEXT_ROUTER_BASEPATH
        }
    })

    it.each([
        ['the root route', '/docs', '/', '', 'http://localhost/docs/'],
        ['the root route with search params', '/docs', '/', 'tab=1', 'http://localhost/docs/?tab=1'],
        ['the root route with hash', '/docs', '/#top', '', 'http://localhost/docs/#top'],
        ['a trailing-slash basePath at root', '/docs/', '/', '', 'http://localhost/docs/'],
    ])(
        'preserves trailing slash at basePath root when __NEXT_TRAILING_SLASH is true for %s',
        (_label, basePath, pathname, search, expectedUrl) => {
            process.env.__NEXT_ROUTER_BASEPATH = basePath
            process.env.__NEXT_TRAILING_SLASH = 'true'
            mockNavigation.pathname = pathname
            mockNavigation.searchParams = new URLSearchParams(search)

            try {
                render(<PostHogPageView />)
                expect(mockCapture).toHaveBeenCalledWith('$pageview', {
                    $current_url: expectedUrl,
                })
            } finally {
                delete process.env.__NEXT_ROUTER_BASEPATH
                delete process.env.__NEXT_TRAILING_SLASH
            }
        }
    )

    it('captures $pageview without throwing when global process is undefined', () => {
        vi.stubGlobal('process', undefined)

        try {
            render(<PostHogPageView />)
            expect(mockCapture).toHaveBeenCalledWith('$pageview', {
                $current_url: 'http://localhost/initial',
            })
        } finally {
            vi.unstubAllGlobals()
        }
    })

    it('handles null searchParams and skips capture when pathname is null', () => {
        mockNavigation.searchParams = null as unknown as URLSearchParams
        render(<PostHogPageView />)
        expect(mockCapture).toHaveBeenCalledWith('$pageview', {
            $current_url: 'http://localhost/initial',
        })

        mockCapture.mockClear()
        mockNavigation.pathname = null as unknown as string
        render(<PostHogPageView />)
        expect(mockCapture).not.toHaveBeenCalled()
    })

    describe('pageleave capture', () => {
        function createConfigurableClient(initialCapturePageleave: boolean | 'if_capture_pageview') {
            const config: { capture_pageleave: boolean | 'if_capture_pageview' } = {
                capture_pageleave: initialCapturePageleave,
            }
            const setConfig = vi.fn((next: Partial<typeof config>) => {
                Object.assign(config, next)
            })
            return { capture: mockCapture, config, set_config: setConfig }
        }

        it('enables capture_pageleave on mount and restores it on unmount when on default if_capture_pageview', () => {
            const client = createConfigurableClient('if_capture_pageview')
            mockUsePostHog.mockReturnValue(client as any)

            const { unmount } = render(<PostHogPageView />)
            expect(client.set_config).toHaveBeenCalledWith({ capture_pageleave: true })
            expect(client.config.capture_pageleave).toBe(true)

            unmount()
            expect(client.set_config).toHaveBeenLastCalledWith({ capture_pageleave: 'if_capture_pageview' })
            expect(client.config.capture_pageleave).toBe('if_capture_pageview')
        })

        it('respects explicit capture_pageleave: false and capture_pageleave: true', () => {
            const disabledClient = createConfigurableClient(false)
            mockUsePostHog.mockReturnValue(disabledClient as any)
            const first = render(<PostHogPageView />)
            expect(disabledClient.set_config).not.toHaveBeenCalled()
            first.unmount()
            expect(disabledClient.set_config).not.toHaveBeenCalled()

            const enabledClient = createConfigurableClient(true)
            mockUsePostHog.mockReturnValue(enabledClient as any)
            const second = render(<PostHogPageView />)
            expect(enabledClient.set_config).not.toHaveBeenCalled()
            second.unmount()
            expect(enabledClient.set_config).not.toHaveBeenCalled()
            expect(enabledClient.config.capture_pageleave).toBe(true)
        })

        it('keeps capture_pageleave enabled until the last PostHogPageView unmounts', () => {
            const client = createConfigurableClient('if_capture_pageview')
            mockUsePostHog.mockReturnValue(client as any)

            const first = render(<PostHogPageView />)
            const second = render(<PostHogPageView />)
            expect(client.set_config).toHaveBeenCalledTimes(1)
            expect(client.config.capture_pageleave).toBe(true)

            first.unmount()
            expect(client.config.capture_pageleave).toBe(true)

            second.unmount()
            expect(client.config.capture_pageleave).toBe('if_capture_pageview')
        })

        it('does not mutate an uninitialized posthog client (__loaded === false)', () => {
            const client = { ...createConfigurableClient('if_capture_pageview'), __loaded: false }
            mockUsePostHog.mockReturnValue(client as any)

            const { unmount } = render(<PostHogPageView />)
            expect(client.set_config).not.toHaveBeenCalled()
            unmount()
            expect(client.set_config).not.toHaveBeenCalled()
        })
    })
})
