/**
 * @vitest-environment jsdom
 */
import React from 'react'
import { render } from '@testing-library/react'
import { posthog as posthogJs, type PostHog, type PostHogConfig } from 'posthog-js'
import { ClientPostHogProvider } from '../src/client/ClientPostHogProvider'
import { PostHogProvider as PagesPostHogProvider } from '../src/pages/PostHogProvider'
import { getClientPostHog } from '../src/client/getClientPostHog'
import { usePostHog } from '../src/client/hooks'
import type { ClientPostHog, PostHogClientConfig } from '../src/index'
import type { ClientPostHog as PagesClientPostHog, PostHogClientConfig as PagesPostHogClientConfig } from '../src/pages'

vi.mock('posthog-js', () => {
    const posthog: Record<string, unknown> = {
        __loaded: false,
        config: {},
        init: vi.fn((_token: string, options?: Partial<PostHogConfig>) => {
            posthog.__loaded = true
            posthog.config = options ?? {}
        }),
        capture: vi.fn(),
        identify: vi.fn(),
        getFeatureFlagResult: vi.fn(),
    }
    return {
        __esModule: true,
        default: posthog,
        posthog,
    }
})

const mockPostHogJs = posthogJs as unknown as {
    __loaded: boolean
    config: Partial<PostHogConfig>
    init: ReturnType<typeof vi.fn>
    capture: ReturnType<typeof vi.fn>
    identify: ReturnType<typeof vi.fn>
    getFeatureFlagResult: ReturnType<typeof vi.fn>
}

describe('getClientPostHog (browser)', () => {
    beforeEach(() => {
        mockPostHogJs.__loaded = false
        mockPostHogJs.config = {}
        mockPostHogJs.init.mockClear()
        mockPostHogJs.capture.mockClear()
        mockPostHogJs.identify.mockClear()
        mockPostHogJs.getFeatureFlagResult.mockClear()
    })

    it('returns undefined before PostHog has been initialized', () => {
        expect(typeof window).toBe('object')
        expect(getClientPostHog()).toBeUndefined()
    })

    it('returns the initialized posthog-js singleton after ClientPostHogProvider renders', () => {
        let hookClient: ClientPostHog | undefined

        function Consumer() {
            hookClient = usePostHog()
            return <div>Ready</div>
        }

        render(
            <ClientPostHogProvider
                projectToken="phc_test123"
                options={{
                    bootstrap: {
                        distinctID: 'user_123',
                        featureFlags: { 'checkout-v2': true },
                    },
                }}
            >
                <Consumer />
            </ClientPostHogProvider>
        )

        const client = getClientPostHog()
        expect(client).toBe(posthogJs)
        expect(client).toBe(hookClient)
        expect(client?.config.bootstrap?.featureFlags).toEqual({ 'checkout-v2': true })

        client?.capture('checkout_completed', { total: 42 })
        expect(mockPostHogJs.capture).toHaveBeenCalledWith('checkout_completed', { total: 42 })
    })

    it('exports ClientPostHog and PostHogClientConfig types compatible with posthog-js', () => {
        mockPostHogJs.__loaded = true

        const client: ClientPostHog | undefined = getClientPostHog()
        const pagesClient: PagesClientPostHog | undefined = client
        const asPostHog: PostHog | undefined = pagesClient
        const config: PostHogClientConfig = {
            api_host: '/ingest',
            capture_pageview: false,
            before_send: (event) => event,
        }
        const pagesConfig: PagesPostHogClientConfig = config

        expect(asPostHog).toBe(posthogJs)
        expect(pagesConfig.api_host).toBe('/ingest')
    })

    it('stays undefined when ClientPostHogProvider receives no projectToken', () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
        try {
            render(
                <ClientPostHogProvider projectToken="">
                    <div>No token</div>
                </ClientPostHogProvider>
            )

            expect(mockPostHogJs.init).not.toHaveBeenCalled()
            expect(getClientPostHog()).toBeUndefined()
        } finally {
            warnSpy.mockRestore()
        }
    })

    it('stays undefined when PagesPostHogProvider rejects a secret key', () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
        try {
            render(
                <PagesPostHogProvider projectToken="phx_secret_key">
                    <div>Rejected</div>
                </PagesPostHogProvider>
            )

            expect(mockPostHogJs.init).not.toHaveBeenCalled()
            expect(getClientPostHog()).toBeUndefined()
        } finally {
            warnSpy.mockRestore()
        }
    })
})
