import React from 'react'
import { render } from '@testing-library/react'
import { PostHogPageView } from '../src/pages/PostHogPageView'

const { mockCapture, mockUsePostHog, mockRouterState } = vi.hoisted(() => {
    const mockCapture = vi.fn()
    return {
        mockCapture,
        mockUsePostHog: vi.fn(() => ({ capture: mockCapture, config: { disable_capture_url_hashes: false } })),
        mockRouterState: { current: { asPath: '/initial', pathname: '/initial', isReady: true } },
    }
})

vi.mock('@posthog/react', () => ({
    usePostHog: () => mockUsePostHog(),
}))

vi.mock('next/router.js', () => ({
    useRouter: () => mockRouterState.current,
}))

describe('Pages PostHogPageView', () => {
    beforeEach(() => {
        mockCapture.mockClear()
        mockUsePostHog.mockReset()
        mockUsePostHog.mockReturnValue({ capture: mockCapture, config: { disable_capture_url_hashes: false } })
        mockRouterState.current = { asPath: '/initial', pathname: '/initial', isReady: true }
    })

    it('captures a $pageview event on mount', () => {
        render(<PostHogPageView />)
        expect(mockCapture).toHaveBeenCalledWith('$pageview', {
            $current_url: 'http://localhost/initial',
        })
    })

    it.each([
        [
            'strips query params and keeps hash fragments by default',
            undefined,
            false,
            'http://localhost/search#section',
        ],
        [
            'strips query params and keeps hash fragments when disable_capture_url_hashes is false',
            false,
            false,
            'http://localhost/search#section',
        ],
        [
            'strips query params and hash fragments when disable_capture_url_hashes is true',
            true,
            false,
            'http://localhost/search',
        ],
        [
            'keeps query params and hash fragments when captureQueryParams is true',
            false,
            true,
            'http://localhost/search?q=hello&page=2#section',
        ],
        [
            'keeps query params and strips hash fragments when captureQueryParams and disable_capture_url_hashes are true',
            true,
            true,
            'http://localhost/search?q=hello&page=2',
        ],
    ])('%s', (_description, disableCaptureUrlHashes, captureQueryParams, expectedUrl) => {
        mockUsePostHog.mockReturnValue({
            capture: mockCapture,
            config: { disable_capture_url_hashes: disableCaptureUrlHashes },
        })
        mockRouterState.current = { asPath: '/search?q=hello&page=2#section', pathname: '/search', isReady: true }
        render(<PostHogPageView captureQueryParams={captureQueryParams} />)
        expect(mockCapture).toHaveBeenCalledWith('$pageview', {
            $current_url: expectedUrl,
        })
    })

    it('does not refire $pageview on query-only asPath changes by default, and refires when captureQueryParams is true', () => {
        mockRouterState.current = { asPath: '/search?page=1', pathname: '/search', isReady: true }
        const defaultRender = render(<PostHogPageView />)
        expect(mockCapture).toHaveBeenCalledTimes(1)
        expect(mockCapture).toHaveBeenCalledWith('$pageview', {
            $current_url: 'http://localhost/search',
        })

        mockRouterState.current = { asPath: '/search?page=2', pathname: '/search', isReady: true }
        defaultRender.rerender(<PostHogPageView />)
        expect(mockCapture).toHaveBeenCalledTimes(1)
        defaultRender.unmount()

        mockCapture.mockClear()
        mockRouterState.current = { asPath: '/search?page=1', pathname: '/search', isReady: true }
        const optInRender = render(<PostHogPageView captureQueryParams />)
        expect(mockCapture).toHaveBeenCalledTimes(1)
        expect(mockCapture).toHaveBeenCalledWith('$pageview', {
            $current_url: 'http://localhost/search?page=1',
        })

        mockRouterState.current = { asPath: '/search?page=2', pathname: '/search', isReady: true }
        optInRender.rerender(<PostHogPageView captureQueryParams />)
        expect(mockCapture).toHaveBeenCalledTimes(2)
        expect(mockCapture).toHaveBeenLastCalledWith('$pageview', {
            $current_url: 'http://localhost/search?page=2',
        })
    })

    it('applies posthog-js mask_personal_data_properties and custom_personal_data_properties when captureQueryParams is true', () => {
        mockUsePostHog.mockReturnValue({
            capture: mockCapture,
            config: {
                disable_capture_url_hashes: false,
                mask_personal_data_properties: true,
                custom_personal_data_properties: ['email'],
            },
        } as any)
        mockRouterState.current = {
            asPath: '/search?gclid=abc123&email=alice@example.com&tab=overview#section',
            pathname: '/search',
            isReady: true,
        }

        render(<PostHogPageView captureQueryParams />)
        expect(mockCapture).toHaveBeenCalledWith('$pageview', {
            $current_url: 'http://localhost/search?gclid=<masked>&email=<masked>&tab=overview#section',
        })
    })

    it('preserves percent-encoded %3F in path and ? inside hash fragments when stripping query params', () => {
        mockRouterState.current = { asPath: '/files/a%3Fb?token=secret', pathname: '/files/[name]', isReady: true }
        render(<PostHogPageView />)
        expect(mockCapture).toHaveBeenLastCalledWith('$pageview', {
            $current_url: 'http://localhost/files/a%3Fb',
        })

        mockRouterState.current = { asPath: '/docs#section?not-query', pathname: '/docs', isReady: true }
        render(<PostHogPageView />)
        expect(mockCapture).toHaveBeenLastCalledWith('$pageview', {
            $current_url: 'http://localhost/docs#section?not-query',
        })

        mockRouterState.current = { asPath: '/docs?token=secret#section?not-query', pathname: '/docs', isReady: true }
        render(<PostHogPageView />)
        expect(mockCapture).toHaveBeenLastCalledWith('$pageview', {
            $current_url: 'http://localhost/docs#section?not-query',
        })
    })

    it('captures the route template while stripping query params by default', () => {
        mockRouterState.current = { asPath: '/posts/123?ref=test#comments', pathname: '/posts/[id]', isReady: true }

        render(<PostHogPageView captureRouteTemplate />)

        expect(mockCapture).toHaveBeenCalledWith('$pageview', {
            $current_url: 'http://localhost/posts/123#comments',
            $route: '/posts/[id]',
        })
    })

    it('normalizes optional catch-all route templates', () => {
        mockRouterState.current = {
            asPath: '/docs/guides/setup',
            pathname: '/docs/[[...slug]]',
            isReady: true,
        }

        render(<PostHogPageView captureRouteTemplate />)

        expect(mockCapture).toHaveBeenCalledWith('$pageview', {
            $current_url: 'http://localhost/docs/guides/setup',
            $route: '/docs/[...slug]',
        })
    })

    it('captures a new $pageview when asPath changes', () => {
        const { rerender } = render(<PostHogPageView />)
        expect(mockCapture).toHaveBeenCalledTimes(1)

        mockRouterState.current = { asPath: '/new-page', pathname: '/new-page', isReady: true }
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

    it('does not capture if router is not ready', () => {
        mockRouterState.current = { asPath: '/initial', pathname: '/initial', isReady: false }
        render(<PostHogPageView />)
        expect(mockCapture).not.toHaveBeenCalled()
    })

    it('captures pageview once router becomes ready', () => {
        mockRouterState.current = { asPath: '/initial', pathname: '/initial', isReady: false }
        const { rerender } = render(<PostHogPageView />)
        expect(mockCapture).not.toHaveBeenCalled()

        mockRouterState.current = { asPath: '/initial', pathname: '/initial', isReady: true }
        rerender(<PostHogPageView />)
        expect(mockCapture).toHaveBeenCalledTimes(1)
        expect(mockCapture).toHaveBeenCalledWith('$pageview', {
            $current_url: 'http://localhost/initial',
        })
    })

    it.each([
        [
            'a nested route with query (stripped by default)',
            '/docs',
            '/pricing?plan=pro',
            '/pricing',
            false,
            'http://localhost/docs/pricing',
        ],
        [
            'a nested route with query (captureQueryParams: true)',
            '/docs',
            '/pricing?plan=pro',
            '/pricing',
            true,
            'http://localhost/docs/pricing?plan=pro',
        ],
        ['the root route', '/docs', '/', '/', false, 'http://localhost/docs'],
        ['the root route with query (stripped by default)', '/docs', '/?tab=1', '/', false, 'http://localhost/docs'],
        [
            'the root route with query (captureQueryParams: true)',
            '/docs',
            '/?tab=1',
            '/',
            true,
            'http://localhost/docs?tab=1',
        ],
        ['the root route with hash', '/docs', '/#top', '/', false, 'http://localhost/docs#top'],
        ['a trailing-slash basePath at root', '/docs/', '/', '/', false, 'http://localhost/docs'],
        [
            'a trailing-slash basePath on a nested route',
            '/docs/',
            '/pricing?plan=pro',
            '/pricing',
            true,
            'http://localhost/docs/pricing?plan=pro',
        ],
    ])(
        'prepends router.basePath to $current_url for %s',
        (_label, basePath, asPath, pathname, captureQueryParams, expectedUrl) => {
            mockRouterState.current = {
                asPath,
                pathname,
                basePath,
                isReady: true,
            } as any
            render(<PostHogPageView captureQueryParams={captureQueryParams} />)

            expect(mockCapture).toHaveBeenCalledWith('$pageview', {
                $current_url: expectedUrl,
            })
        }
    )

    it.each([
        ['the root route', '/docs', '/', false, 'http://localhost/docs/'],
        ['the root route with query (stripped by default)', '/docs', '/?tab=1', false, 'http://localhost/docs/'],
        [
            'the root route with query (captureQueryParams: true)',
            '/docs',
            '/?tab=1',
            true,
            'http://localhost/docs/?tab=1',
        ],
        ['the root route with hash', '/docs', '/#top', false, 'http://localhost/docs/#top'],
        ['a trailing-slash basePath at root', '/docs/', '/', false, 'http://localhost/docs/'],
    ])(
        'preserves trailing slash at basePath root when __NEXT_TRAILING_SLASH is true for %s',
        (_label, basePath, asPath, captureQueryParams, expectedUrl) => {
            process.env.__NEXT_TRAILING_SLASH = 'true'
            mockRouterState.current = {
                asPath,
                pathname: '/',
                basePath,
                isReady: true,
            } as any

            try {
                render(<PostHogPageView captureQueryParams={captureQueryParams} />)

                expect(mockCapture).toHaveBeenCalledWith('$pageview', {
                    $current_url: expectedUrl,
                })
            } finally {
                delete process.env.__NEXT_TRAILING_SLASH
            }
        }
    )

    it('enables capture_pageleave while mounted when on default if_capture_pageview and respects explicit false', () => {
        const config: { disable_capture_url_hashes: boolean; capture_pageleave: boolean | 'if_capture_pageview' } = {
            disable_capture_url_hashes: false,
            capture_pageleave: 'if_capture_pageview',
        }
        const setConfig = vi.fn((next: Partial<typeof config>) => {
            Object.assign(config, next)
        })
        mockUsePostHog.mockReturnValue({ capture: mockCapture, config, set_config: setConfig } as any)

        const first = render(<PostHogPageView />)
        expect(setConfig).toHaveBeenCalledWith({ capture_pageleave: true })
        expect(config.capture_pageleave).toBe(true)
        first.unmount()
        expect(config.capture_pageleave).toBe('if_capture_pageview')

        setConfig.mockClear()
        config.capture_pageleave = false
        const second = render(<PostHogPageView />)
        expect(setConfig).not.toHaveBeenCalled()
        second.unmount()
        expect(setConfig).not.toHaveBeenCalled()
    })
})
