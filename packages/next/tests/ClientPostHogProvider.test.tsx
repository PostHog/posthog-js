import React, { useContext } from 'react'
import { act, render, screen } from '@testing-library/react'
import { ClientPostHogProvider } from '../src/client/ClientPostHogProvider'
import { PostHogContext, useFeatureFlagEnabled } from '@posthog/react'
import { posthog as posthogJs } from 'posthog-js'

vi.mock('posthog-js', () => {
    const posthog = {
        __loaded: false,
        init: vi.fn(),
        isFeatureEnabled: vi.fn(() => undefined),
        onFeatureFlags: vi.fn(() => () => {}),
    }

    return {
        __esModule: true,
        // Native Node ESM resolves the posthog-js CommonJS default import to
        // the exports object. Model that shape so the provider must select the
        // named singleton instead of accidentally placing this object in context.
        default: { default: posthog, posthog },
        posthog,
    }
})

const mockPostHogJs = posthogJs as vi.Mocked<typeof posthogJs> & { __loaded: boolean }

/** Helper component that exposes the PostHogContext value for assertions. */
function ContextReader({ onContext }: { onContext: (ctx: { client: any; bootstrap?: any }) => void }) {
    const ctx = useContext(PostHogContext)
    onContext(ctx)
    return null
}

describe('ClientPostHogProvider', () => {
    const originalEnv = process.env

    beforeEach(() => {
        ;(mockPostHogJs.init as vi.Mock).mockClear()
        ;(mockPostHogJs.isFeatureEnabled as vi.Mock).mockClear()
        ;(mockPostHogJs.onFeatureFlags as vi.Mock).mockClear()
        mockPostHogJs.__loaded = false
        process.env = { ...originalEnv }
        delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN
        delete process.env.NEXT_PUBLIC_POSTHOG_KEY
        delete process.env.NEXT_PUBLIC_POSTHOG_HOST
    })

    afterAll(() => {
        process.env = originalEnv
    })

    it('renders children', () => {
        render(
            <ClientPostHogProvider projectToken="phc_test123">
                <div data-testid="child">Hello</div>
            </ClientPostHogProvider>
        )
        expect(screen.getByTestId('child')).toBeInTheDocument()
    })

    it('calls init with projectToken, NEXTJS_CLIENT_DEFAULTS, and clientOptions', () => {
        const clientOptions = { api_host: 'https://custom.posthog.com' }
        render(
            <ClientPostHogProvider projectToken="phc_test123" clientOptions={clientOptions}>
                <div>Child</div>
            </ClientPostHogProvider>
        )
        expect(mockPostHogJs.init).toHaveBeenCalledWith(
            'phc_test123',
            expect.objectContaining({
                api_host: 'https://custom.posthog.com',
                capture_pageview: false,
                capture_exceptions: true,
                persistence: 'localStorage+cookie',
                opt_out_capturing_persistence_type: 'cookie',
                opt_out_persistence_by_default: true,
                disable_capture_url_hashes: true,
                tracing_headers: [window.location.hostname],
            })
        )
    })

    it('allows user clientOptions to override NEXTJS_CLIENT_DEFAULTS', () => {
        render(
            <ClientPostHogProvider
                projectToken="phc_test123"
                clientOptions={{
                    capture_pageview: true,
                    capture_exceptions: false,
                    persistence: 'memory',
                    opt_out_persistence_by_default: false,
                    disable_capture_url_hashes: false,
                }}
            >
                <div>Child</div>
            </ClientPostHogProvider>
        )
        expect(mockPostHogJs.init).toHaveBeenCalledWith(
            'phc_test123',
            expect.objectContaining({
                api_host: 'https://us.i.posthog.com',
                capture_pageview: true,
                capture_exceptions: false,
                persistence: 'memory',
                opt_out_capturing_persistence_type: 'cookie',
                opt_out_persistence_by_default: false,
                disable_capture_url_hashes: false,
            })
        )
    })

    it('forwards non-serializable function-valued clientOptions (before_send, loaded, sanitize_properties)', () => {
        const beforeSend = vi.fn((event) => event)
        const loaded = vi.fn()
        const sanitizeProperties = vi.fn((props) => props)

        render(
            <ClientPostHogProvider
                projectToken="phc_test123"
                clientOptions={{
                    before_send: beforeSend,
                    loaded,
                    sanitize_properties: sanitizeProperties,
                }}
            >
                <div>Child</div>
            </ClientPostHogProvider>
        )

        expect(mockPostHogJs.init).toHaveBeenCalledTimes(1)
        const initOptions = (mockPostHogJs.init as vi.Mock).mock.calls[0][1]
        expect(initOptions.before_send).toBe(beforeSend)
        expect(initOptions.loaded).toBe(loaded)
        expect(initOptions.sanitize_properties).toBe(sanitizeProperties)
    })

    describe('environment variable and token fallbacks', () => {
        it('reads projectToken from NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN when prop is omitted', () => {
            process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = 'phc_from_env'
            render(
                <ClientPostHogProvider>
                    <div>Child</div>
                </ClientPostHogProvider>
            )
            expect(mockPostHogJs.init).toHaveBeenCalledWith(
                'phc_from_env',
                expect.objectContaining({ api_host: 'https://us.i.posthog.com' })
            )
        })

        it('falls back to legacy NEXT_PUBLIC_POSTHOG_KEY when NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN is unset', () => {
            process.env.NEXT_PUBLIC_POSTHOG_KEY = 'phc_legacy_env'
            render(
                <ClientPostHogProvider>
                    <div>Child</div>
                </ClientPostHogProvider>
            )
            expect(mockPostHogJs.init).toHaveBeenCalledWith('phc_legacy_env', expect.any(Object))
        })

        it('prefers explicit projectToken over env vars', () => {
            process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = 'phc_from_env'
            render(
                <ClientPostHogProvider projectToken="phc_from_prop">
                    <div>Child</div>
                </ClientPostHogProvider>
            )
            expect(mockPostHogJs.init).toHaveBeenCalledWith('phc_from_prop', expect.any(Object))
        })

        it('trims projectToken and api_host from props and env vars', () => {
            process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = '  phc_from_env\n'
            process.env.NEXT_PUBLIC_POSTHOG_HOST = '  https://env-host.posthog.com/\t '
            render(
                <ClientPostHogProvider>
                    <div>Child</div>
                </ClientPostHogProvider>
            )
            expect(mockPostHogJs.init).toHaveBeenCalledWith(
                'phc_from_env',
                expect.objectContaining({ api_host: 'https://env-host.posthog.com/' })
            )
        })
    })

    describe('reverse-proxy ui_host resolution', () => {
        it('derives EU ui_host when clientOptions.api_host is a relative proxy path', () => {
            process.env.NEXT_PUBLIC_POSTHOG_HOST = 'https://eu.i.posthog.com'
            render(
                <ClientPostHogProvider projectToken="phc_test123" clientOptions={{ api_host: '/ingest' }}>
                    <div>Child</div>
                </ClientPostHogProvider>
            )
            expect(mockPostHogJs.init).toHaveBeenCalledWith(
                'phc_test123',
                expect.objectContaining({
                    api_host: '/ingest',
                    ui_host: 'https://eu.posthog.com',
                })
            )
        })

        it('preserves explicit ui_host: null when clientOptions.api_host is a relative proxy path', () => {
            process.env.NEXT_PUBLIC_POSTHOG_HOST = 'https://eu.i.posthog.com'
            render(
                <ClientPostHogProvider
                    projectToken="phc_test123"
                    clientOptions={{ api_host: '/ingest', ui_host: null }}
                >
                    <div>Child</div>
                </ClientPostHogProvider>
            )
            expect(mockPostHogJs.init).toHaveBeenCalledWith(
                'phc_test123',
                expect.objectContaining({
                    api_host: '/ingest',
                    ui_host: null,
                })
            )
        })
    })

    describe('tracing headers defaults', () => {
        it('defaults tracing headers to the current hostname', () => {
            render(
                <ClientPostHogProvider projectToken="phc_test123">
                    <div>Child</div>
                </ClientPostHogProvider>
            )
            expect(mockPostHogJs.init).toHaveBeenCalledWith(
                'phc_test123',
                expect.objectContaining({ tracing_headers: [window.location.hostname] })
            )
        })

        it('preserves explicit tracing headers opt-out', () => {
            render(
                <ClientPostHogProvider projectToken="phc_test123" clientOptions={{ tracing_headers: [] }}>
                    <div>Child</div>
                </ClientPostHogProvider>
            )
            expect(mockPostHogJs.init).toHaveBeenCalledWith(
                'phc_test123',
                expect.objectContaining({ tracing_headers: [] })
            )
        })

        it.each([
            ['deprecated addTracingHeaders alias', { addTracingHeaders: ['api.example.com'] }],
            ['deprecated __add_tracing_headers alias', { __add_tracing_headers: ['api.example.com'] }],
        ])('preserves %s without adding tracing_headers', (_name, clientOptions) => {
            render(
                <ClientPostHogProvider projectToken="phc_test123" clientOptions={clientOptions as any}>
                    <div>Child</div>
                </ClientPostHogProvider>
            )
            expect(mockPostHogJs.init).toHaveBeenCalledWith('phc_test123', expect.objectContaining(clientOptions))
            const initOptions = (mockPostHogJs.init as vi.Mock).mock.calls[0][1]
            expect(initOptions).not.toHaveProperty('tracing_headers')
        })
    })

    it('provides posthog client via context', () => {
        let contextValue: any
        render(
            <ClientPostHogProvider projectToken="phc_test123">
                <ContextReader onContext={(ctx) => (contextValue = ctx)} />
            </ClientPostHogProvider>
        )
        expect(contextValue.client).toBe(mockPostHogJs)
    })

    it('passes clientOptions.bootstrap and advanced_disable_feature_flags_on_first_load to posthog-js', () => {
        const bootstrap = {
            distinctID: 'user_abc',
            isIdentifiedID: true,
            featureFlags: { 'flag-a': true, 'flag-b': 'variant-1' },
        }
        render(
            <ClientPostHogProvider
                projectToken="phc_test123"
                clientOptions={{ bootstrap, advanced_disable_feature_flags_on_first_load: true }}
            >
                <div>Child</div>
            </ClientPostHogProvider>
        )
        expect(mockPostHogJs.init).toHaveBeenCalledWith(
            'phc_test123',
            expect.objectContaining({
                bootstrap,
                advanced_disable_feature_flags_on_first_load: true,
                tracing_headers: [window.location.hostname],
            })
        )
    })

    it('provides clientOptions.bootstrap via context for SSR hook access', () => {
        const bootstrap = {
            featureFlags: { 'flag-a': true, 'flag-b': 'variant-1' },
            featureFlagPayloads: { 'flag-b': { key: 'value' } },
        }
        let contextValue: any
        render(
            <ClientPostHogProvider projectToken="phc_test123" clientOptions={{ bootstrap }}>
                <ContextReader onContext={(ctx) => (contextValue = ctx)} />
            </ClientPostHogProvider>
        )
        expect(contextValue.bootstrap).toEqual(bootstrap)
    })

    it('context bootstrap is undefined when clientOptions.bootstrap is not provided', () => {
        let contextValue: any
        render(
            <ClientPostHogProvider projectToken="phc_test123">
                <ContextReader onContext={(ctx) => (contextValue = ctx)} />
            </ClientPostHogProvider>
        )
        expect(contextValue.bootstrap).toBeUndefined()
    })

    it('does not call init and warns once across rerenders when already loaded', () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation()
        mockPostHogJs.__loaded = true
        try {
            const { rerender } = render(
                <ClientPostHogProvider projectToken="phc_test123">
                    <div>Child</div>
                </ClientPostHogProvider>
            )
            rerender(
                <ClientPostHogProvider projectToken="phc_test123" clientOptions={{ capture_exceptions: false }}>
                    <div>Child</div>
                </ClientPostHogProvider>
            )

            expect(mockPostHogJs.init).not.toHaveBeenCalled()
            expect(warnSpy).toHaveBeenCalledTimes(1)
            expect(String(warnSpy.mock.calls[0][0])).toContain('already initialized')
        } finally {
            warnSpy.mockRestore()
        }
    })

    it('preserves ancestor PostHogContext bootstrap when clientOptions.bootstrap is omitted, and allows explicit override', () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation()
        mockPostHogJs.__loaded = true
        const ancestorBootstrap = {
            featureFlags: { 'ancestor-flag': true },
            featureFlagPayloads: { 'ancestor-flag': { source: 'ancestor' } },
        }
        const overrideBootstrap = {
            featureFlags: { 'override-flag': 'variant-b' },
        }
        let contextValue: any

        try {
            const { rerender } = render(
                <PostHogContext.Provider value={{ client: mockPostHogJs, bootstrap: ancestorBootstrap }}>
                    <ClientPostHogProvider projectToken="phc_test123">
                        <ContextReader onContext={(ctx) => (contextValue = ctx)} />
                    </ClientPostHogProvider>
                </PostHogContext.Provider>
            )

            expect(mockPostHogJs.init).not.toHaveBeenCalled()
            expect(contextValue.bootstrap).toEqual(ancestorBootstrap)
            expect(warnSpy).toHaveBeenCalledTimes(1)
            expect(String(warnSpy.mock.calls[0][0])).toContain('already initialized')

            rerender(
                <PostHogContext.Provider value={{ client: mockPostHogJs, bootstrap: ancestorBootstrap }}>
                    <ClientPostHogProvider projectToken="phc_test123" clientOptions={{ bootstrap: overrideBootstrap }}>
                        <ContextReader onContext={(ctx) => (contextValue = ctx)} />
                    </ClientPostHogProvider>
                </PostHogContext.Provider>
            )

            expect(contextValue.bootstrap).toEqual(overrideBootstrap)
            expect(warnSpy).toHaveBeenCalledTimes(1)
        } finally {
            warnSpy.mockRestore()
        }
    })

    it('calls init once with 0 warnings under React.StrictMode', () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation()
        ;(mockPostHogJs.init as vi.Mock).mockImplementation(() => {
            mockPostHogJs.__loaded = true
        })

        try {
            render(
                <React.StrictMode>
                    <ClientPostHogProvider projectToken="phc_test123">
                        <div data-testid="strict-child">Hello</div>
                    </ClientPostHogProvider>
                </React.StrictMode>
            )

            expect(screen.getByTestId('strict-child')).toBeInTheDocument()
            expect(mockPostHogJs.init).toHaveBeenCalledTimes(1)
            expect(warnSpy).not.toHaveBeenCalled()
        } finally {
            ;(mockPostHogJs.init as vi.Mock).mockReset()
            warnSpy.mockRestore()
        }
    })

    it('calls init once with 0 warnings under React.StrictMode and Suspense', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation()
        ;(mockPostHogJs.init as vi.Mock).mockImplementation(() => {
            mockPostHogJs.__loaded = true
        })

        let resolveSuspense!: () => void
        let ready = false
        const suspensePromise = new Promise<void>((resolve) => {
            resolveSuspense = () => {
                ready = true
                resolve()
            }
        })

        function SuspendingChild() {
            if (!ready) {
                throw suspensePromise
            }
            return <div data-testid="suspense-child">Loaded</div>
        }

        try {
            render(
                <React.StrictMode>
                    <React.Suspense fallback={<div data-testid="suspense-fallback">Loading</div>}>
                        <ClientPostHogProvider projectToken="phc_test123">
                            <SuspendingChild />
                        </ClientPostHogProvider>
                    </React.Suspense>
                </React.StrictMode>
            )

            expect(screen.getByTestId('suspense-fallback')).toBeInTheDocument()

            await act(async () => {
                resolveSuspense()
                await suspensePromise
            })

            expect(screen.getByTestId('suspense-child')).toBeInTheDocument()
            expect(mockPostHogJs.init).toHaveBeenCalledTimes(1)
            expect(warnSpy).not.toHaveBeenCalled()
        } finally {
            ;(mockPostHogJs.init as vi.Mock).mockReset()
            warnSpy.mockRestore()
        }
    })

    it('warns when a different provider commits in a Suspense fallback after an abandoned init', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation()
        ;(mockPostHogJs.init as vi.Mock).mockImplementation(() => {
            mockPostHogJs.__loaded = true
        })

        let resolveSuspense!: () => void
        let ready = false
        const suspensePromise = new Promise<void>((resolve) => {
            resolveSuspense = () => {
                ready = true
                resolve()
            }
        })

        function SuspendingChild() {
            if (!ready) {
                throw suspensePromise
            }
            return <div data-testid="suspense-child-a">Loaded A</div>
        }

        try {
            render(
                <React.Suspense
                    fallback={
                        <ClientPostHogProvider projectToken="phc_project_B" clientOptions={{ before_send: () => null }}>
                            <div data-testid="suspense-fallback-b">Loading B</div>
                        </ClientPostHogProvider>
                    }
                >
                    <ClientPostHogProvider projectToken="phc_project_A">
                        <SuspendingChild />
                    </ClientPostHogProvider>
                </React.Suspense>
            )

            expect(screen.getByTestId('suspense-fallback-b')).toBeInTheDocument()
            expect(mockPostHogJs.init).toHaveBeenCalledTimes(1)
            expect(mockPostHogJs.init).toHaveBeenCalledWith('phc_project_A', expect.any(Object))
            expect(warnSpy).toHaveBeenCalledTimes(1)
            expect(String(warnSpy.mock.calls[0]?.[0] ?? '')).toContain('PostHog was already initialized')

            // Once Suspense resolves and Provider A commits, it adopts its own init without warning.
            await act(async () => {
                resolveSuspense()
                await suspensePromise
            })

            expect(screen.getByTestId('suspense-child-a')).toBeInTheDocument()
            expect(warnSpy).toHaveBeenCalledTimes(1)
        } finally {
            ;(mockPostHogJs.init as vi.Mock).mockReset()
            warnSpy.mockRestore()
        }
    })

    it('warns on same-token Suspense fallback with different clientOptions and adopts inline options on retry', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation()
        ;(mockPostHogJs.init as vi.Mock).mockImplementation(() => {
            mockPostHogJs.__loaded = true
        })

        let resolveSuspense!: () => void
        let ready = false
        const suspensePromise = new Promise<void>((resolve) => {
            resolveSuspense = () => {
                ready = true
                resolve()
            }
        })

        function SuspendingChild() {
            if (!ready) {
                throw suspensePromise
            }
            return <div data-testid="suspense-child-same-token">Loaded</div>
        }

        function InlineConfiguredProvider({ children }: { children: React.ReactNode }) {
            return (
                <ClientPostHogProvider
                    projectToken="phc_same_token"
                    clientOptions={{
                        before_send: (event) => event,
                        tracing_headers: ['example.com'],
                        autocapture: { url_allowlist: [/^https:\/\/example\.com/i] },
                        bootstrap: { featureFlagPayloads: { nested: { a: { b: { c: 1 } } } } },
                    }}
                >
                    {children}
                </ClientPostHogProvider>
            )
        }

        try {
            render(
                <React.Suspense
                    fallback={
                        <ClientPostHogProvider
                            projectToken="phc_same_token"
                            clientOptions={{ opt_out_capturing_by_default: true }}
                        >
                            <div data-testid="suspense-fallback-same-token">Fallback</div>
                        </ClientPostHogProvider>
                    }
                >
                    <InlineConfiguredProvider>
                        <SuspendingChild />
                    </InlineConfiguredProvider>
                </React.Suspense>
            )

            expect(screen.getByTestId('suspense-fallback-same-token')).toBeInTheDocument()
            expect(mockPostHogJs.init).toHaveBeenCalledTimes(1)
            expect(warnSpy).toHaveBeenCalledTimes(1)
            expect(String(warnSpy.mock.calls[0]?.[0] ?? '')).toContain('PostHog was already initialized')

            // Resolving Suspense re-renders InlineConfiguredProvider with fresh inline function/array/RegExp/nested object
            // references, which should adopt its own init with no additional warning.
            await act(async () => {
                resolveSuspense()
                await suspensePromise
            })

            expect(screen.getByTestId('suspense-child-same-token')).toBeInTheDocument()
            expect(warnSpy).toHaveBeenCalledTimes(1)
        } finally {
            ;(mockPostHogJs.init as vi.Mock).mockReset()
            warnSpy.mockRestore()
        }
    })

    it('calls init once with 0 warnings under React.StrictMode and ErrorBoundary recovery', () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation()
        const errorSpy = vi.spyOn(console, 'error').mockImplementation()
        ;(mockPostHogJs.init as vi.Mock).mockImplementation(() => {
            mockPostHogJs.__loaded = true
        })

        let shouldThrow = true

        class TestErrorBoundary extends React.Component<{ children: React.ReactNode }, { hasError: boolean }> {
            state = { hasError: false }

            static getDerivedStateFromError() {
                return { hasError: true }
            }

            reset() {
                this.setState({ hasError: false })
            }

            render() {
                if (this.state.hasError) {
                    return <div data-testid="error-fallback">Error</div>
                }
                return this.props.children
            }
        }

        function RecoverableChild() {
            if (shouldThrow) {
                throw new Error('transient render error')
            }
            return <div data-testid="recovered-child">Recovered</div>
        }

        const boundaryRef = React.createRef<TestErrorBoundary>()

        try {
            render(
                <React.StrictMode>
                    <TestErrorBoundary ref={boundaryRef}>
                        <ClientPostHogProvider projectToken="phc_test123">
                            <RecoverableChild />
                        </ClientPostHogProvider>
                    </TestErrorBoundary>
                </React.StrictMode>
            )

            expect(screen.getByTestId('error-fallback')).toBeInTheDocument()

            shouldThrow = false
            act(() => {
                boundaryRef.current?.reset()
            })

            expect(screen.getByTestId('recovered-child')).toBeInTheDocument()
            expect(mockPostHogJs.init).toHaveBeenCalledTimes(1)
            expect(warnSpy).not.toHaveBeenCalled()
        } finally {
            ;(mockPostHogJs.init as vi.Mock).mockReset()
            warnSpy.mockRestore()
            errorSpy.mockRestore()
        }
    })

    it('warns once when a ClientPostHogProvider is nested inside another in the same initial render under React.StrictMode', () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation()
        ;(mockPostHogJs.init as vi.Mock).mockImplementation(() => {
            mockPostHogJs.__loaded = true
        })

        try {
            render(
                <React.StrictMode>
                    <ClientPostHogProvider projectToken="phc_outer">
                        <ClientPostHogProvider projectToken="phc_inner">
                            <div data-testid="nested-child">Nested</div>
                        </ClientPostHogProvider>
                    </ClientPostHogProvider>
                </React.StrictMode>
            )

            expect(screen.getByTestId('nested-child')).toBeInTheDocument()
            expect(mockPostHogJs.init).toHaveBeenCalledTimes(1)
            expect(warnSpy).toHaveBeenCalledTimes(1)
            expect(String(warnSpy.mock.calls[0][0])).toContain('already initialized')
        } finally {
            ;(mockPostHogJs.init as vi.Mock).mockReset()
            warnSpy.mockRestore()
        }
    })

    it('warns once when sibling ClientPostHogProvider instances render in the same initial pass under React.StrictMode', () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation()
        ;(mockPostHogJs.init as vi.Mock).mockImplementation(() => {
            mockPostHogJs.__loaded = true
        })

        try {
            render(
                <React.StrictMode>
                    <ClientPostHogProvider projectToken="phc_first">
                        <div data-testid="first-child">First</div>
                    </ClientPostHogProvider>
                    <ClientPostHogProvider projectToken="phc_second">
                        <div data-testid="second-child">Second</div>
                    </ClientPostHogProvider>
                </React.StrictMode>
            )

            expect(screen.getByTestId('first-child')).toBeInTheDocument()
            expect(screen.getByTestId('second-child')).toBeInTheDocument()
            expect(mockPostHogJs.init).toHaveBeenCalledTimes(1)
            expect(warnSpy).toHaveBeenCalledTimes(1)
            expect(String(warnSpy.mock.calls[0][0])).toContain('already initialized')
        } finally {
            ;(mockPostHogJs.init as vi.Mock).mockReset()
            warnSpy.mockRestore()
        }
    })

    it('useFeatureFlagEnabled returns bootstrapped value before client loads flags', () => {
        // Simulates SSR: posthog-js has no loaded flags, but bootstrap is provided.
        // The hook should fall back to the bootstrap value from context.
        const bootstrap = {
            featureFlags: { 'my-flag': true, 'my-experiment': 'variant-a' },
        }
        let flagValue: boolean | undefined
        function FlagReader() {
            flagValue = useFeatureFlagEnabled('my-flag')
            return <div data-testid="flag">{String(flagValue)}</div>
        }
        render(
            <ClientPostHogProvider projectToken="phc_test123" clientOptions={{ bootstrap }}>
                <FlagReader />
            </ClientPostHogProvider>
        )
        expect(flagValue).toBe(true)
        expect(screen.getByTestId('flag')).toHaveTextContent('true')
    })

    it('useFeatureFlagEnabled returns undefined for unknown flag even with bootstrap', () => {
        const bootstrap = {
            featureFlags: { 'my-flag': true },
        }
        let flagValue: boolean | undefined
        function FlagReader() {
            flagValue = useFeatureFlagEnabled('unknown-flag')
            return null
        }
        render(
            <ClientPostHogProvider projectToken="phc_test123" clientOptions={{ bootstrap }}>
                <FlagReader />
            </ClientPostHogProvider>
        )
        expect(flagValue).toBeUndefined()
    })

    describe('token guards and warnings', () => {
        it('renders children without initializing and warns once across rerenders when projectToken is missing', () => {
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation()
            try {
                const { rerender } = render(
                    <ClientPostHogProvider projectToken="">
                        <div data-testid="child">Child</div>
                    </ClientPostHogProvider>
                )
                rerender(
                    <ClientPostHogProvider projectToken="">
                        <div data-testid="child">Child</div>
                    </ClientPostHogProvider>
                )

                expect(warnSpy).toHaveBeenCalledTimes(1)
                expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('projectToken is required'))
                expect(mockPostHogJs.init).not.toHaveBeenCalled()
                expect(screen.getByTestId('child')).toBeInTheDocument()
            } finally {
                warnSpy.mockRestore()
            }
        })

        it.each([
            ['phx_', 'phx_secret_personal_api_key'],
            ['phs_', 'phs_secret_project_api_key'],
            ['pha_', 'pha_secret_oauth_access'],
            ['phr_', 'phr_secret_oauth_refresh'],
            ['phh_', 'phh_secret_hook_key'],
            ['phe_', 'phe_secret_internal_key'],
        ])('refuses %s secret key without initializing or echoing the raw key', (prefix, secret) => {
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation()
            let contextValue: any
            try {
                render(
                    <ClientPostHogProvider projectToken={secret}>
                        <ContextReader onContext={(ctx) => (contextValue = ctx)} />
                        <div data-testid="child">Child</div>
                    </ClientPostHogProvider>
                )

                expect(screen.getByTestId('child')).toBeInTheDocument()
                expect(mockPostHogJs.init).not.toHaveBeenCalled()
                expect(contextValue.client).not.toBe(mockPostHogJs)
                expect(warnSpy).toHaveBeenCalledTimes(1)
                expect(String(warnSpy.mock.calls[0][0])).toContain(prefix)
                expect(String(warnSpy.mock.calls[0][0])).not.toContain(secret)
            } finally {
                warnSpy.mockRestore()
            }
        })

        it('refuses a secret key supplied via NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN', () => {
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation()
            const secret = 'phx_env_secret_key'
            process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = secret
            try {
                render(
                    <ClientPostHogProvider>
                        <div data-testid="child">Child</div>
                    </ClientPostHogProvider>
                )

                expect(screen.getByTestId('child')).toBeInTheDocument()
                expect(mockPostHogJs.init).not.toHaveBeenCalled()
                expect(warnSpy).toHaveBeenCalledTimes(1)
                expect(String(warnSpy.mock.calls[0][0])).not.toContain(secret)
            } finally {
                warnSpy.mockRestore()
            }
        })

        it('warns once on non-phc_ tokens and still warns and refuses phx_ on rerender', () => {
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation()
            const secret = 'phx_after_non_phc_secret'
            try {
                const { rerender } = render(
                    <ClientPostHogProvider projectToken="custom_token">
                        <div data-testid="child">Child</div>
                    </ClientPostHogProvider>
                )

                expect(mockPostHogJs.init).toHaveBeenCalledTimes(1)
                expect(warnSpy).toHaveBeenCalledTimes(1)
                expect(String(warnSpy.mock.calls[0][0])).not.toContain('custom_token')

                mockPostHogJs.init.mockClear()
                warnSpy.mockClear()

                rerender(
                    <ClientPostHogProvider projectToken="custom_token">
                        <div data-testid="child">Child</div>
                    </ClientPostHogProvider>
                )
                expect(warnSpy).not.toHaveBeenCalled()

                mockPostHogJs.init.mockClear()
                rerender(
                    <ClientPostHogProvider projectToken={secret}>
                        <div data-testid="child">Child</div>
                    </ClientPostHogProvider>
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
    })
})
