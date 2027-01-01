/**
 * @vitest-environment node
 */
import React, { useContext } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { PostHogContext, useFeatureFlagEnabled } from '@posthog/react'
import { posthog as posthogJs } from 'posthog-js'
import { PostHogProvider } from '../src/app/PostHogProvider'
import { ClientPostHogProvider as ServerClientPostHogProvider } from '../src/app/ClientPostHogProvider.server'
import { ClientPostHogProvider, PostHogClientBoundary } from '../src/client/ClientPostHogProvider'
import { useFeatureFlag } from '../src/client/hooks'

vi.mock('posthog-js', () => {
    const posthog = {
        __loaded: false,
        init: vi.fn(),
        isFeatureEnabled: vi.fn(() => undefined),
        getFeatureFlagResult: vi.fn(() => undefined),
        onFeatureFlags: vi.fn(() => () => {}),
    }

    return {
        __esModule: true,
        default: {
            default: posthog,
            posthog,
            getFeatureFlagResult: vi.fn(() => undefined),
        },
        posthog,
    }
})

vi.mock('next/headers.js', () => ({
    cookies: vi.fn(),
}))

vi.mock('../src/server/clientCache.node', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../src/server/clientCache.node')>()
    return {
        ...actual,
        getOrCreateNodeClient: vi.fn(),
    }
})

const mockPostHogJs = posthogJs as vi.Mocked<typeof posthogJs> & { __loaded: boolean }

describe('ClientPostHogProvider (SSR)', () => {
    const originalEnv = process.env

    beforeEach(() => {
        ;(mockPostHogJs.init as vi.Mock).mockClear()
        mockPostHogJs.__loaded = false
        process.env = { ...originalEnv }
        delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN
        delete process.env.NEXT_PUBLIC_POSTHOG_KEY
        delete process.env.NEXT_PUBLIC_POSTHOG_HOST
    })

    afterAll(() => {
        process.env = originalEnv
    })

    it('does not call posthog.init during SSR and forwards bootstrap via context to useFeatureFlag and useFeatureFlagEnabled', () => {
        let publicFlagResult: ReturnType<typeof useFeatureFlag>

        function FlagReader() {
            const enabled = useFeatureFlagEnabled('ssr-flag')
            publicFlagResult = useFeatureFlag('ssr-variant')
            return (
                <span data-flag={String(enabled)} data-variant={String(publicFlagResult?.variant)}>
                    {String(enabled)}
                </span>
            )
        }

        const html = renderToStaticMarkup(
            <ClientPostHogProvider
                projectToken="phc_test123"
                clientOptions={{
                    before_send: (event) => event,
                    bootstrap: {
                        featureFlags: { 'ssr-flag': true, 'ssr-variant': 'variant-a' },
                        featureFlagPayloads: { 'ssr-variant': { tier: 'pro' } },
                    },
                }}
            >
                <FlagReader />
            </ClientPostHogProvider>
        )

        expect(typeof window).toBe('undefined')
        expect(mockPostHogJs.init).not.toHaveBeenCalled()
        expect(html).toContain('data-flag="true"')
        expect(html).toContain('data-variant="variant-a"')
        expect(publicFlagResult).toEqual({
            key: 'ssr-variant',
            enabled: true,
            variant: 'variant-a',
            payload: { tier: 'pro' },
        })
    })

    it('rejects secret keys during SSR without calling init or providing context', () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation()
        let contextValue: { client: unknown; bootstrap?: unknown } | undefined
        let flagResult: ReturnType<typeof useFeatureFlag>

        function Reader() {
            contextValue = useContext(PostHogContext)
            flagResult = useFeatureFlag('ssr-flag')
            return <div>Rendered</div>
        }

        try {
            const html = renderToStaticMarkup(
                <ClientPostHogProvider
                    projectToken="phx_ssr_secret"
                    clientOptions={{ bootstrap: { featureFlags: { 'ssr-flag': true } } }}
                >
                    <Reader />
                </ClientPostHogProvider>
            )

            expect(html).toBe('<div>Rendered</div>')
            expect(mockPostHogJs.init).not.toHaveBeenCalled()
            expect(contextValue?.client).not.toBe(mockPostHogJs)
            expect(contextValue?.bootstrap).toBeUndefined()
            expect(flagResult).toBeUndefined()
            expect(warnSpy).toHaveBeenCalledTimes(1)
            expect(String(warnSpy.mock.calls[0][0])).not.toContain('phx_ssr_secret')
        } finally {
            warnSpy.mockRestore()
        }
    })

    it('preserves ancestor PostHogContext bootstrap during SSR when nested without bootstrap', () => {
        const ancestorBootstrap = {
            featureFlags: { 'ancestor-flag': 'variant-a' },
            featureFlagPayloads: { 'ancestor-flag': { source: 'server' } },
        }
        let flagResult: ReturnType<typeof useFeatureFlag>

        function FlagReader() {
            flagResult = useFeatureFlag('ancestor-flag')
            return <span data-variant={String(flagResult?.variant)}>{String(flagResult?.enabled)}</span>
        }

        const html = renderToStaticMarkup(
            <PostHogContext.Provider value={{ client: mockPostHogJs, bootstrap: ancestorBootstrap }}>
                <ClientPostHogProvider projectToken="phc_test123">
                    <FlagReader />
                </ClientPostHogProvider>
            </PostHogContext.Provider>
        )

        expect(mockPostHogJs.init).not.toHaveBeenCalled()
        expect(html).toContain('data-variant="variant-a"')
        expect(flagResult).toEqual({
            key: 'ancestor-flag',
            enabled: true,
            variant: 'variant-a',
            payload: { source: 'server' },
        })
    })

    it('hands off from app PostHogProvider to real PostHogClientBoundary with bootstrap, ui_host: null, and a single non-phc_ warning', async () => {
        process.env.NEXT_PUBLIC_POSTHOG_HOST = 'https://eu.i.posthog.com'
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation()
        let flagResult: ReturnType<typeof useFeatureFlag>

        function FlagReader() {
            flagResult = useFeatureFlag('handoff-flag')
            return <span data-variant={String(flagResult?.variant)}>{String(flagResult?.enabled)}</span>
        }

        try {
            const element = await PostHogProvider({
                projectToken: 'custom_non_phc_token',
                clientOptions: {
                    api_host: '/ingest',
                    ui_host: null,
                    bootstrap: {
                        featureFlags: { 'handoff-flag': 'variant-b' },
                        featureFlagPayloads: { 'handoff-flag': { plan: 'scale' } },
                    },
                },
                children: <FlagReader />,
            })

            const boundaryProps = (element as React.ReactElement<{ clientOptions: Record<string, unknown> }>).props
            expect(boundaryProps.clientOptions).toEqual(
                expect.objectContaining({
                    api_host: '/ingest',
                    ui_host: null,
                })
            )

            const html = renderToStaticMarkup(element)

            expect(mockPostHogJs.init).not.toHaveBeenCalled()
            expect(html).toContain('data-variant="variant-b"')
            expect(flagResult).toEqual({
                key: 'handoff-flag',
                enabled: true,
                variant: 'variant-b',
                payload: { plan: 'scale' },
            })
            expect(warnSpy).toHaveBeenCalledTimes(1)
            expect(String(warnSpy.mock.calls[0][0])).toContain('does not start with "phc_"')
            expect(String(warnSpy.mock.calls[0][0])).not.toContain('custom_non_phc_token')
        } finally {
            warnSpy.mockRestore()
        }
    })

    describe('server-entry ClientPostHogProvider wrapper (react-server / edge)', () => {
        it('rejects secret keys on the server before constructing PostHogClientBoundary', () => {
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation()

            try {
                const element = ServerClientPostHogProvider({
                    projectToken: 'phx_server_secret_key',
                    children: <div>Safe child</div>,
                })

                expect((element as React.ReactElement).type).toBe(React.Fragment)
                expect(renderToStaticMarkup(element)).toBe('<div>Safe child</div>')
                expect(mockPostHogJs.init).not.toHaveBeenCalled()
                expect(warnSpy).toHaveBeenCalledTimes(1)
                expect(String(warnSpy.mock.calls[0][0])).toContain('phx_')
                expect(String(warnSpy.mock.calls[0][0])).not.toContain('phx_server_secret_key')
            } finally {
                warnSpy.mockRestore()
            }
        })

        it('returns children without PostHogClientBoundary when projectToken is missing', () => {
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation()

            try {
                const element = ServerClientPostHogProvider({
                    children: <div>No token child</div>,
                })

                expect((element as React.ReactElement).type).toBe(React.Fragment)
                expect(renderToStaticMarkup(element)).toBe('<div>No token child</div>')
                expect(warnSpy).toHaveBeenCalledTimes(1)
            } finally {
                warnSpy.mockRestore()
            }
        })

        it('hands off valid tokens to PostHogClientBoundary with resolved clientOptions', () => {
            process.env.NEXT_PUBLIC_POSTHOG_HOST = 'https://eu.i.posthog.com'
            const element = ServerClientPostHogProvider({
                projectToken: 'phc_valid_server_token',
                clientOptions: { api_host: '/ingest' },
                children: <div>Valid child</div>,
            })

            const boundary = element as React.ReactElement<{
                projectToken: string
                clientOptions: Record<string, unknown>
            }>
            expect(boundary.type).toBe(PostHogClientBoundary)
            expect(boundary.props.projectToken).toBe('phc_valid_server_token')
            expect(boundary.props.clientOptions).toEqual(
                expect.objectContaining({
                    api_host: '/ingest',
                    ui_host: 'https://eu.posthog.com',
                })
            )
            expect(renderToStaticMarkup(element)).toBe('<div>Valid child</div>')
        })
    })
})
