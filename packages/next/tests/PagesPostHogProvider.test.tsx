import React, { useContext } from 'react'
import { render, screen } from '@testing-library/react'
import { PostHogContext } from '@posthog/react'
import { posthog as posthogJs } from 'posthog-js'
import { PostHogProvider } from '../src/pages/PostHogProvider'

vi.mock('posthog-js', () => {
    const posthog = {
        __loaded: false,
        init: vi.fn(),
        isFeatureEnabled: vi.fn(() => undefined),
        onFeatureFlags: vi.fn(() => () => {}),
    }

    return {
        __esModule: true,
        default: { default: posthog, posthog },
        posthog,
    }
})

const mockPostHogJs = posthogJs as vi.Mocked<typeof posthogJs> & { __loaded: boolean }

function ContextReader({ onContext }: { onContext: (ctx: { client: any; bootstrap?: any }) => void }) {
    const ctx = useContext(PostHogContext)
    onContext(ctx)
    return null
}

describe('Pages PostHogProvider', () => {
    const originalEnv = process.env

    beforeEach(() => {
        vi.clearAllMocks()
        mockPostHogJs.__loaded = false
        process.env = { ...originalEnv }
        delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN
        delete process.env.NEXT_PUBLIC_POSTHOG_KEY
        delete process.env.NEXT_PUBLIC_POSTHOG_HOST
    })

    afterAll(() => {
        process.env = originalEnv
    })

    it('renders children and provides posthog client via context', () => {
        let contextValue: any
        render(
            <PostHogProvider projectToken="phc_test123">
                <ContextReader onContext={(ctx) => (contextValue = ctx)} />
                <div data-testid="child">Hello</div>
            </PostHogProvider>
        )
        expect(screen.getByTestId('child')).toBeInTheDocument()
        expect(contextValue.client).toBe(mockPostHogJs)
    })

    it('initializes posthog-js with projectToken', () => {
        render(
            <PostHogProvider projectToken="phc_test123">
                <div>Child</div>
            </PostHogProvider>
        )
        expect(mockPostHogJs.init).toHaveBeenCalledWith('phc_test123', expect.any(Object))
    })

    it('warns and renders children without initializing when projectToken is empty and env var is not set', () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation()
        let contextValue: any

        render(
            <PostHogProvider projectToken="">
                <ContextReader onContext={(ctx) => (contextValue = ctx)} />
                <div data-testid="child">Child</div>
            </PostHogProvider>
        )

        expect(screen.getByTestId('child')).toBeInTheDocument()
        expect(mockPostHogJs.init).not.toHaveBeenCalled()
        expect(contextValue.client).not.toBe(mockPostHogJs)
        expect(warnSpy).toHaveBeenCalledWith(
            '[PostHog Next.js] projectToken is required — set NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN or pass projectToken. PostHog will not be initialized'
        )
        warnSpy.mockRestore()
    })

    it('trims projectToken and api_host before initializing posthog-js', () => {
        render(
            <PostHogProvider
                projectToken={'  phc_test123\n'}
                clientOptions={{ api_host: '  https://custom.posthog.com/\t ' }}
            >
                <div>Child</div>
            </PostHogProvider>
        )
        expect(mockPostHogJs.init).toHaveBeenCalledWith(
            'phc_test123',
            expect.objectContaining({ api_host: 'https://custom.posthog.com/' })
        )
    })

    it('applies NEXTJS_CLIENT_DEFAULTS to init options', () => {
        render(
            <PostHogProvider projectToken="phc_test123">
                <div>Child</div>
            </PostHogProvider>
        )
        expect(mockPostHogJs.init).toHaveBeenCalledWith(
            'phc_test123',
            expect.objectContaining({
                api_host: 'https://us.i.posthog.com',
                capture_pageview: false,
                capture_exceptions: true,
                persistence: 'localStorage+cookie',
                opt_out_capturing_persistence_type: 'cookie',
                opt_out_persistence_by_default: true,
                disable_capture_url_hashes: true,
            })
        )
    })

    it('allows user clientOptions to override defaults', () => {
        render(
            <PostHogProvider
                projectToken="phc_test123"
                clientOptions={{ capture_exceptions: false, persistence: 'memory', disable_capture_url_hashes: false }}
            >
                <div>Child</div>
            </PostHogProvider>
        )
        expect(mockPostHogJs.init).toHaveBeenCalledWith(
            'phc_test123',
            expect.objectContaining({
                capture_exceptions: false,
                persistence: 'memory',
                opt_out_capturing_persistence_type: 'cookie',
                disable_capture_url_hashes: false,
            })
        )
    })

    it('resolves api_host from env when not provided', () => {
        process.env.NEXT_PUBLIC_POSTHOG_HOST = 'https://env-host.posthog.com'
        render(
            <PostHogProvider projectToken="phc_test123">
                <div>Child</div>
            </PostHogProvider>
        )
        expect(mockPostHogJs.init).toHaveBeenCalledWith(
            'phc_test123',
            expect.objectContaining({
                api_host: 'https://env-host.posthog.com',
            })
        )
    })

    it('trims projectToken and api_host from env vars', () => {
        process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = '  phc_from_env\n'
        process.env.NEXT_PUBLIC_POSTHOG_HOST = '  https://env-host.posthog.com/\t '
        render(
            <PostHogProvider>
                <div>Child</div>
            </PostHogProvider>
        )
        expect(mockPostHogJs.init).toHaveBeenCalledWith(
            'phc_from_env',
            expect.objectContaining({
                api_host: 'https://env-host.posthog.com/',
            })
        )
    })

    it.each([
        ['deprecated apiKey prop', { apiKey: 'phc_legacy' }, 'phc_legacy'],
        ['projectToken over deprecated apiKey', { projectToken: 'phc_new', apiKey: 'phc_legacy' }, 'phc_new'],
    ])('accepts %s', (_case, props, expected) => {
        render(
            <PostHogProvider {...props}>
                <div>Child</div>
            </PostHogProvider>
        )

        expect(mockPostHogJs.init).toHaveBeenCalledWith(expected, expect.any(Object))
    })

    it('refuses phx_ personal API keys without initializing posthog-js', () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation()
        const secret = 'phx_pages_secret_key'

        try {
            render(
                <PostHogProvider projectToken={secret}>
                    <div data-testid="child">Child</div>
                </PostHogProvider>
            )

            expect(screen.getByTestId('child')).toBeInTheDocument()
            expect(mockPostHogJs.init).not.toHaveBeenCalled()
            expect(warnSpy).toHaveBeenCalledTimes(1)
            expect(String(warnSpy.mock.calls[0][0])).toContain('phx_')
            expect(String(warnSpy.mock.calls[0][0])).not.toContain(secret)
        } finally {
            warnSpy.mockRestore()
        }
    })

    it('still warns and refuses a phx_ secret key after a prior non-phc_ token warning', () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation()
        const secret = 'phx_after_non_phc_secret'

        try {
            const { rerender } = render(
                <PostHogProvider projectToken="custom_token">
                    <div data-testid="child">Child</div>
                </PostHogProvider>
            )

            expect(mockPostHogJs.init).toHaveBeenCalledTimes(1)
            expect(warnSpy).toHaveBeenCalledTimes(1)

            mockPostHogJs.init.mockClear()
            warnSpy.mockClear()

            rerender(
                <PostHogProvider projectToken={secret}>
                    <div data-testid="child">Child</div>
                </PostHogProvider>
            )

            expect(screen.getByTestId('child')).toBeInTheDocument()
            expect(mockPostHogJs.init).not.toHaveBeenCalled()
            expect(warnSpy).toHaveBeenCalledTimes(1)
            expect(String(warnSpy.mock.calls[0][0])).toContain('phx_')
            expect(String(warnSpy.mock.calls[0][0])).not.toContain(secret)
        } finally {
            warnSpy.mockRestore()
        }
    })

    it('derives EU ui_host when clientOptions.api_host is a relative proxy path', () => {
        process.env.NEXT_PUBLIC_POSTHOG_HOST = 'https://eu.i.posthog.com'

        render(
            <PostHogProvider projectToken="phc_test123" clientOptions={{ api_host: '/ingest' }}>
                <div>Child</div>
            </PostHogProvider>
        )

        expect(mockPostHogJs.init).toHaveBeenCalledWith(
            'phc_test123',
            expect.objectContaining({
                api_host: '/ingest',
                ui_host: 'https://eu.posthog.com',
            })
        )
    })

    it('passes clientOptions.bootstrap to posthog-js and context', () => {
        const bootstrap = { featureFlags: { 'flag-a': true } }
        let contextValue: any
        render(
            <PostHogProvider projectToken="phc_test123" clientOptions={{ bootstrap }}>
                <ContextReader onContext={(ctx) => (contextValue = ctx)} />
            </PostHogProvider>
        )
        expect(mockPostHogJs.init).toHaveBeenCalledWith('phc_test123', expect.objectContaining({ bootstrap }))
        expect(contextValue.bootstrap).toEqual(bootstrap)
    })
})
