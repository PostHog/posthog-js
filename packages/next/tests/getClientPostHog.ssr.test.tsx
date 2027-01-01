/**
 * @vitest-environment node
 */
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { posthog as posthogJs } from 'posthog-js'
import { ClientPostHogProvider } from '../src/client/ClientPostHogProvider'
import { getClientPostHog as getClientPostHogBrowser } from '../src/client/getClientPostHog'
import { getClientPostHog as getClientPostHogServer } from '../src/server/getClientPostHog.server'

vi.mock('posthog-js', () => {
    const posthog = {
        __loaded: false,
        init: vi.fn(),
        capture: vi.fn(),
    }
    return {
        __esModule: true,
        default: posthog,
        posthog,
    }
})

const mockPostHogJs = posthogJs as unknown as {
    __loaded: boolean
    init: ReturnType<typeof vi.fn>
    capture: ReturnType<typeof vi.fn>
}

describe('getClientPostHog (SSR / server)', () => {
    beforeEach(() => {
        mockPostHogJs.__loaded = false
        mockPostHogJs.init.mockClear()
        mockPostHogJs.capture.mockClear()
    })

    it('returns undefined during SSR when window is unavailable', () => {
        expect(typeof window).toBe('undefined')
        expect(getClientPostHogBrowser()).toBeUndefined()
    })

    it('returns undefined during SSR even if posthog-js __loaded is true', () => {
        mockPostHogJs.__loaded = true
        expect(getClientPostHogBrowser()).toBeUndefined()
    })

    it('returns undefined when called during SSR render inside ClientPostHogProvider', () => {
        let clientDuringRender: unknown = 'sentinel'

        function Reader() {
            clientDuringRender = getClientPostHogBrowser()
            return <div>SSR</div>
        }

        const html = renderToStaticMarkup(
            <ClientPostHogProvider
                projectToken="phc_test123"
                options={{ bootstrap: { featureFlags: { 'ssr-flag': true } } }}
            >
                <Reader />
            </ClientPostHogProvider>
        )

        expect(html).toBe('<div>SSR</div>')
        expect(clientDuringRender).toBeUndefined()
        expect(mockPostHogJs.init).not.toHaveBeenCalled()
    })

    it('returns undefined from the server/edge stub without touching posthog-js', () => {
        mockPostHogJs.__loaded = true
        expect(getClientPostHogServer()).toBeUndefined()
    })
})
