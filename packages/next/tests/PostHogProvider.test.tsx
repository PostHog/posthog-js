import { isUndefined } from '@posthog/core'
import React from 'react'
import { render, screen } from '@testing-library/react'
import { cookies, headers } from 'next/headers.js'
import { PostHogProvider } from '../src/app/PostHogProvider'

// Mock ClientPostHogProvider
const mockClientProvider = vi.hoisted(() => vi.fn())
vi.mock('../src/client/ClientPostHogProvider', () => ({
    ClientPostHogProvider: (props: any) => mockClientProvider(props),
}))

// Mock next/headers
vi.mock('next/headers.js', () => ({
    cookies: vi.fn(),
    headers: vi.fn(),
}))

const nextCache = vi.hoisted(() => ({ io: undefined as undefined | (() => Promise<void>) }))
vi.mock('next/cache.js', () => ({
    get io() {
        return nextCache.io
    },
}))

const { mockGetAllFlagsAndPayloads } = vi.hoisted(() => ({
    mockGetAllFlagsAndPayloads: vi.fn(),
}))

vi.mock('../src/server/clientCache.node', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../src/server/clientCache.node')>()
    return {
        ...actual,
        getOrCreateNodeClient: vi.fn().mockImplementation(() => ({
            getAllFlagsAndPayloads: (...args: any[]) => mockGetAllFlagsAndPayloads(...args),
        })),
    }
})

// in test, just call the function directly (no caching)
;(React as any).cache = (fn: (...args: unknown[]) => unknown) => fn

describe('PostHogProvider', () => {
    const originalEnv = process.env

    beforeEach(() => {
        mockClientProvider.mockReset()
        mockClientProvider.mockImplementation(({ children }: { children: React.ReactNode }) => (
            <div data-testid="client-provider">{children}</div>
        ))
        ;(headers as vi.Mock).mockResolvedValue({ get: vi.fn(() => null) })
        process.env = { ...originalEnv }
        delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN
        delete process.env.NEXT_PUBLIC_POSTHOG_KEY
    })

    afterAll(() => {
        process.env = originalEnv
    })

    it('renders children via ClientPostHogProvider', async () => {
        const element = await PostHogProvider({
            projectToken: 'phc_test123',
            children: <div data-testid="child">Hello</div>,
        })
        render(element)
        expect(screen.getByTestId('child')).toBeInTheDocument()
    })

    it('passes projectToken and clientOptions to ClientPostHogProvider', async () => {
        const clientOptions = { api_host: 'https://custom.posthog.com' }
        const element = await PostHogProvider({
            projectToken: 'phc_test123',
            clientOptions,
            children: <div>Child</div>,
        })
        render(element)
        expect(mockClientProvider).toHaveBeenCalledWith(
            expect.objectContaining({
                projectToken: 'phc_test123',
                options: expect.objectContaining({ api_host: 'https://custom.posthog.com' }),
            })
        )
    })

    it('trims projectToken and api_host before passing them to ClientPostHogProvider', async () => {
        const element = await PostHogProvider({
            projectToken: '  phc_test123\n',
            clientOptions: { api_host: '  https://custom.posthog.com/\t ' },
            children: <div>Child</div>,
        })
        render(element)
        expect(mockClientProvider).toHaveBeenCalledWith(
            expect.objectContaining({
                projectToken: 'phc_test123',
                options: expect.objectContaining({ api_host: 'https://custom.posthog.com/' }),
            })
        )
    })

    it('does not add bootstrap to options when bootstrapFlags is not set', async () => {
        const element = await PostHogProvider({
            projectToken: 'phc_test123',
            children: <div>Child</div>,
        })
        render(element)
        expect(mockClientProvider.mock.calls[0][0]).not.toHaveProperty('bootstrap')
        expect(mockClientProvider.mock.calls[0][0].options).not.toHaveProperty('bootstrap')
    })

    describe('Next.js client defaults', () => {
        it('applies Next.js-specific defaults when no options provided', async () => {
            const element = await PostHogProvider({
                projectToken: 'phc_test123',
                children: <div>Child</div>,
            })
            render(element)
            expect(mockClientProvider).toHaveBeenCalledWith(
                expect.objectContaining({
                    options: expect.objectContaining({
                        api_host: 'https://us.i.posthog.com',
                        capture_exceptions: true,
                        persistence: 'localStorage+cookie',
                        opt_out_capturing_persistence_type: 'cookie',
                        opt_out_persistence_by_default: true,
                        disable_capture_url_hashes: true,
                    }),
                })
            )
        })

        it('allows user clientOptions to override defaults', async () => {
            const element = await PostHogProvider({
                projectToken: 'phc_test123',
                clientOptions: {
                    capture_exceptions: false,
                    persistence: 'memory',
                    opt_out_persistence_by_default: false,
                    disable_capture_url_hashes: false,
                },
                children: <div>Child</div>,
            })
            render(element)
            expect(mockClientProvider).toHaveBeenCalledWith(
                expect.objectContaining({
                    options: expect.objectContaining({
                        capture_exceptions: false,
                        persistence: 'memory',
                        opt_out_capturing_persistence_type: 'cookie',
                        opt_out_persistence_by_default: false,
                        disable_capture_url_hashes: false,
                    }),
                })
            )
        })
    })

    it('does not call cookies() when bootstrapFlags is off (static-safe)', async () => {
        const element = await PostHogProvider({
            projectToken: 'phc_test123',
            children: <div>Child</div>,
        })
        render(element)

        expect(cookies).not.toHaveBeenCalled()
    })

    it('warns and renders children without ClientPostHogProvider when projectToken is empty and env var is not set', async () => {
        delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation()

        const element = await PostHogProvider({
            projectToken: '',
            children: <div data-testid="child">Child</div>,
        })
        render(element)

        expect(screen.getByTestId('child')).toBeInTheDocument()
        expect(mockClientProvider).not.toHaveBeenCalled()
        expect(warnSpy).toHaveBeenCalledWith(
            '[PostHog Next.js] projectToken is required — set NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN or pass projectToken. PostHog will not be initialized'
        )
        warnSpy.mockRestore()
    })

    it('warns without echoing the token when projectToken does not start with phc_', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation()
        const element = await PostHogProvider({
            projectToken: 'not_a_valid_key',
            children: <div>Child</div>,
        })
        render(element)
        expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('does not start with "phc_"'))
        expect(warnSpy.mock.calls[0][0]).not.toContain('not_a_valid_key')
        warnSpy.mockRestore()
    })

    it('refuses phx_ personal API keys without logging the raw key or rendering ClientPostHogProvider', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation()
        const secret = 'phx_secret_personal_api_key'
        const element = await PostHogProvider({
            projectToken: secret,
            bootstrapFlags: true,
            children: <div data-testid="child">Child</div>,
        })
        render(element)

        expect(screen.getByTestId('child')).toBeInTheDocument()
        expect(mockClientProvider).not.toHaveBeenCalled()
        expect(cookies).not.toHaveBeenCalled()
        expect(warnSpy).toHaveBeenCalledTimes(1)
        expect(warnSpy.mock.calls[0][0]).not.toContain(secret)
        warnSpy.mockRestore()
    })

    it('derives EU ui_host when clientOptions.api_host is a relative proxy path', async () => {
        process.env.NEXT_PUBLIC_POSTHOG_HOST = 'https://eu.i.posthog.com'
        const element = await PostHogProvider({
            projectToken: 'phc_test123',
            clientOptions: { api_host: '/ingest' },
            children: <div>Child</div>,
        })
        render(element)

        expect(mockClientProvider).toHaveBeenCalledWith(
            expect.objectContaining({
                options: expect.objectContaining({
                    api_host: '/ingest',
                    ui_host: 'https://eu.posthog.com',
                }),
            })
        )
    })

    it('does not warn when projectToken starts with phc_', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation()
        const element = await PostHogProvider({
            projectToken: 'phc_test123',
            children: <div>Child</div>,
        })
        render(element)
        expect(warnSpy).not.toHaveBeenCalled()
        warnSpy.mockRestore()
    })

    describe('environment variable defaults', () => {
        it('reads projectToken from NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN when prop is omitted', async () => {
            process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = 'phc_from_env'
            const element = await PostHogProvider({
                children: <div>Child</div>,
            })
            render(element)
            expect(mockClientProvider).toHaveBeenCalledWith(expect.objectContaining({ projectToken: 'phc_from_env' }))
        })

        it('prefers projectToken prop over env var', async () => {
            process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = 'phc_from_env'
            const element = await PostHogProvider({
                projectToken: 'phc_from_prop',
                children: <div>Child</div>,
            })
            render(element)
            expect(mockClientProvider).toHaveBeenCalledWith(expect.objectContaining({ projectToken: 'phc_from_prop' }))
        })

        it.each([
            ['deprecated apiKey prop', { apiKey: 'phc_legacy' }, 'phc_legacy'],
            ['projectToken over deprecated apiKey', { projectToken: 'phc_new', apiKey: 'phc_legacy' }, 'phc_new'],
        ])('accepts %s', async (_case, props, expected) => {
            const element = await PostHogProvider({
                ...props,
                children: <div>Child</div>,
            })
            render(element)
            expect(mockClientProvider).toHaveBeenCalledWith(expect.objectContaining({ projectToken: expected }))
        })

        it('reads api_host from NEXT_PUBLIC_POSTHOG_HOST when not in clientOptions', async () => {
            process.env.NEXT_PUBLIC_POSTHOG_HOST = 'https://eu.posthog.com'
            const element = await PostHogProvider({
                projectToken: 'phc_test123',
                children: <div>Child</div>,
            })
            render(element)
            expect(mockClientProvider).toHaveBeenCalledWith(
                expect.objectContaining({
                    options: expect.objectContaining({ api_host: 'https://eu.posthog.com' }),
                })
            )
        })

        it('trims projectToken and api_host from env vars', async () => {
            process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = '  phc_from_env\n'
            process.env.NEXT_PUBLIC_POSTHOG_HOST = '  https://eu.posthog.com/\t '
            const element = await PostHogProvider({
                children: <div>Child</div>,
            })
            render(element)
            expect(mockClientProvider).toHaveBeenCalledWith(
                expect.objectContaining({
                    projectToken: 'phc_from_env',
                    options: expect.objectContaining({ api_host: 'https://eu.posthog.com/' }),
                })
            )
        })

        it('prefers clientOptions.api_host over env var', async () => {
            process.env.NEXT_PUBLIC_POSTHOG_HOST = 'https://eu.posthog.com'
            const element = await PostHogProvider({
                projectToken: 'phc_test123',
                clientOptions: { api_host: 'https://custom.posthog.com' },
                children: <div>Child</div>,
            })
            render(element)
            expect(mockClientProvider).toHaveBeenCalledWith(
                expect.objectContaining({
                    options: expect.objectContaining({ api_host: 'https://custom.posthog.com' }),
                })
            )
        })
    })

    describe('with bootstrapFlags', () => {
        const identifiedCookieValue = JSON.stringify({
            distinct_id: 'user_abc',
            $device_id: 'device_xyz',
            $user_state: 'identified',
        })

        function setupCookieMock(cookieValue: string) {
            vi.mocked(cookies).mockResolvedValue({
                get: vi.fn((name: string) => {
                    if (name === 'ph_phc_test123_posthog') {
                        return { name, value: cookieValue }
                    }
                    // Consent cookie — opted in so flag evaluation proceeds
                    if (name === '__ph_opt_in_out_phc_test123') {
                        return { name, value: '1' }
                    }
                    return undefined
                }),
            })
        }

        beforeEach(() => {
            mockGetAllFlagsAndPayloads.mockReset()

            mockGetAllFlagsAndPayloads.mockResolvedValue({
                featureFlags: { 'flag-1': true },
                featureFlagPayloads: { 'flag-1': { color: 'blue' } },
            })

            setupCookieMock(identifiedCookieValue)
        })

        it('evaluates all flags when bootstrapFlags is true', async () => {
            const element = await PostHogProvider({
                projectToken: 'phc_test123',
                bootstrapFlags: true,
                children: <div>Child</div>,
            })
            render(element)

            expect(mockGetAllFlagsAndPayloads).toHaveBeenCalledWith('user_abc', {})
            expect(mockClientProvider).toHaveBeenCalledWith(
                expect.objectContaining({
                    options: expect.objectContaining({
                        bootstrap: expect.objectContaining({
                            featureFlags: { 'flag-1': true },
                            featureFlagPayloads: { 'flag-1': { color: 'blue' } },
                        }),
                    }),
                })
            )
        })

        describe('Next.js io()', () => {
            afterEach(() => {
                nextCache.io = undefined
            })

            it('evaluates flags only after io() resolves', async () => {
                let releaseIO!: () => void
                nextCache.io = vi.fn(() => new Promise<void>((resolve) => (releaseIO = resolve)))

                const pending = PostHogProvider({
                    projectToken: 'phc_test123',
                    bootstrapFlags: true,
                    children: <div>Child</div>,
                })
                await vi.waitFor(() => expect(nextCache.io).toHaveBeenCalledTimes(1))
                expect(mockGetAllFlagsAndPayloads).not.toHaveBeenCalled()

                releaseIO()
                render(await pending)
                expect(mockGetAllFlagsAndPayloads).toHaveBeenCalledWith('user_abc', {})
            })

            it('propagates errors from io() so Next.js can handle prerender control flow', async () => {
                const abortError = new Error('prerender aborted')
                nextCache.io = vi.fn().mockRejectedValue(abortError)
                const warnSpy = vi.spyOn(console, 'warn').mockImplementation()

                await expect(
                    PostHogProvider({
                        projectToken: 'phc_test123',
                        bootstrapFlags: true,
                        children: <div>Child</div>,
                    })
                ).rejects.toBe(abortError)

                expect(mockGetAllFlagsAndPayloads).not.toHaveBeenCalled()
                expect(warnSpy).not.toHaveBeenCalled()
                warnSpy.mockRestore()
            })
        })

        it('uses evaluated flags as the source of truth while preserving configured identity and session data', async () => {
            const clientBootstrap = {
                distinctID: 'user_abc',
                isIdentifiedID: true,
                sessionID: '019f6199-c144-764d-8527-964285825db8',
                featureFlags: { 'flag-1': false, 'client-only': true },
                featureFlagPayloads: { 'flag-1': { color: 'red' }, 'client-only': { source: 'client' } },
            }
            const element = await PostHogProvider({
                projectToken: 'phc_test123',
                clientOptions: { bootstrap: clientBootstrap },
                bootstrapFlags: true,
                children: <div>Child</div>,
            })
            render(element)

            expect(mockClientProvider).toHaveBeenCalledWith(
                expect.objectContaining({
                    options: expect.objectContaining({
                        bootstrap: {
                            distinctID: 'user_abc',
                            isIdentifiedID: true,
                            sessionID: '019f6199-c144-764d-8527-964285825db8',
                            featureFlags: { 'flag-1': true },
                            featureFlagPayloads: { 'flag-1': { color: 'blue' } },
                        },
                    }),
                })
            )
        })

        it('replaces configured flags with an empty evaluated result', async () => {
            mockGetAllFlagsAndPayloads.mockResolvedValue({ featureFlags: {}, featureFlagPayloads: {} })

            const element = await PostHogProvider({
                projectToken: 'phc_test123',
                clientOptions: {
                    bootstrap: {
                        featureFlags: { 'configured-flag': true },
                        featureFlagPayloads: { 'configured-flag': { source: 'client' } },
                    },
                },
                bootstrapFlags: true,
                children: <div>Child</div>,
            })
            render(element)

            expect(mockClientProvider).toHaveBeenCalledWith(
                expect.objectContaining({
                    options: expect.objectContaining({
                        bootstrap: expect.objectContaining({
                            featureFlags: {},
                            featureFlagPayloads: {},
                        }),
                    }),
                })
            )
        })

        it('overwrites targeted evaluated flags while preserving non-evaluated configured flags', async () => {
            mockGetAllFlagsAndPayloads.mockResolvedValue({
                featureFlags: { 'flag-1': true },
                featureFlagPayloads: {},
            })

            const element = await PostHogProvider({
                projectToken: 'phc_test123',
                clientOptions: {
                    bootstrap: {
                        featureFlags: { 'flag-1': false, 'client-only': true },
                        featureFlagPayloads: {
                            'flag-1': { color: 'red' },
                            'client-only': { source: 'client' },
                        },
                    },
                },
                bootstrapFlags: { flags: ['flag-1'] },
                children: <div>Child</div>,
            })
            render(element)

            expect(mockClientProvider).toHaveBeenCalledWith(
                expect.objectContaining({
                    options: expect.objectContaining({
                        bootstrap: expect.objectContaining({
                            featureFlags: { 'flag-1': true, 'client-only': true },
                            featureFlagPayloads: { 'client-only': { source: 'client' } },
                        }),
                    }),
                })
            )
        })

        it('skips server evaluation when the configured identity differs from the cookie', async () => {
            const clientBootstrap = {
                distinctID: 'configured-distinct-id',
                isIdentifiedID: true,
                featureFlags: { 'client-only': true },
            }
            const element = await PostHogProvider({
                projectToken: 'phc_test123',
                clientOptions: { bootstrap: clientBootstrap },
                bootstrapFlags: true,
                children: <div>Child</div>,
            })
            render(element)

            expect(mockGetAllFlagsAndPayloads).not.toHaveBeenCalled()
            expect(mockClientProvider).toHaveBeenCalledWith(
                expect.objectContaining({
                    options: expect.objectContaining({ bootstrap: clientBootstrap }),
                })
            )
            expect(mockClientProvider.mock.calls[0][0].options).not.toHaveProperty(
                'advanced_disable_feature_flags_on_first_load',
                true
            )
        })

        it('evaluates specific flags when flagKeys provided', async () => {
            const element = await PostHogProvider({
                projectToken: 'phc_test123',
                bootstrapFlags: { flags: ['flag-1'] },
                children: <div>Child</div>,
            })
            render(element)

            expect(mockGetAllFlagsAndPayloads).toHaveBeenCalledWith('user_abc', { flagKeys: ['flag-1'] })
        })

        it('always includes payloads in bootstrap', async () => {
            const element = await PostHogProvider({
                projectToken: 'phc_test123',
                bootstrapFlags: true,
                children: <div>Child</div>,
            })
            render(element)

            expect(mockGetAllFlagsAndPayloads).toHaveBeenCalled()
            expect(mockClientProvider).toHaveBeenCalledWith(
                expect.objectContaining({
                    options: expect.objectContaining({
                        bootstrap: expect.objectContaining({
                            featureFlagPayloads: { 'flag-1': { color: 'blue' } },
                        }),
                    }),
                })
            )
        })

        it('disables first flag load on client when bootstrap succeeds', async () => {
            const element = await PostHogProvider({
                projectToken: 'phc_test123',
                bootstrapFlags: true,
                children: <div>Child</div>,
            })
            render(element)

            expect(mockClientProvider).toHaveBeenCalledWith(
                expect.objectContaining({
                    options: expect.objectContaining({
                        advanced_disable_feature_flags_on_first_load: true,
                    }),
                })
            )
        })

        it('propagates errors from cookies() so Next.js can handle dynamic rendering control flow', async () => {
            const dynamicUsageError = Object.assign(new Error('Dynamic server usage'), {
                digest: 'DYNAMIC_SERVER_USAGE',
            })
            vi.mocked(cookies).mockRejectedValueOnce(dynamicUsageError)
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation()

            await expect(
                PostHogProvider({
                    projectToken: 'phc_test123',
                    bootstrapFlags: true,
                    children: <div>Child</div>,
                })
            ).rejects.toBe(dynamicUsageError)

            expect(mockGetAllFlagsAndPayloads).not.toHaveBeenCalled()
            expect(warnSpy).not.toHaveBeenCalled()
            warnSpy.mockRestore()
        })

        it('renders without bootstrap when flag evaluation fails', async () => {
            mockGetAllFlagsAndPayloads.mockRejectedValue(new Error('network timeout'))
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation()

            const element = await PostHogProvider({
                projectToken: 'phc_test123',
                bootstrapFlags: true,
                children: <div>Child</div>,
            })
            render(element)

            expect(mockClientProvider.mock.calls[0][0]).not.toHaveProperty('bootstrap')
            expect(mockClientProvider.mock.calls[0][0].options).not.toHaveProperty('bootstrap')
            expect(warnSpy).toHaveBeenCalledWith(
                '[PostHog Next.js] Failed to evaluate bootstrap flags:',
                expect.any(Error)
            )
            warnSpy.mockRestore()
        })

        it('does not disable first flag load when bootstrap fails', async () => {
            mockGetAllFlagsAndPayloads.mockRejectedValue(new Error('network timeout'))
            vi.spyOn(console, 'warn').mockImplementation()

            const element = await PostHogProvider({
                projectToken: 'phc_test123',
                bootstrapFlags: true,
                children: <div>Child</div>,
            })
            render(element)

            expect(mockClientProvider).toHaveBeenCalledWith(
                expect.objectContaining({
                    options: expect.not.objectContaining({
                        advanced_disable_feature_flags_on_first_load: true,
                    }),
                })
            )
        })
    })

    describe('consent awareness', () => {
        const identifiedCookieValue = JSON.stringify({
            distinct_id: 'user_abc',
            $device_id: 'device_xyz',
            $user_state: 'identified',
        })

        function setupCookiesWithConsent(cookieValues: Record<string, string>) {
            vi.mocked(cookies).mockResolvedValue({
                get: vi.fn((name: string) => {
                    const value = cookieValues[name]
                    return isUndefined(value) ? undefined : { name, value }
                }),
            })
        }

        beforeEach(() => {
            mockGetAllFlagsAndPayloads.mockReset()
            mockGetAllFlagsAndPayloads.mockResolvedValue({
                featureFlags: { 'flag-1': true },
                featureFlagPayloads: { 'flag-1': { color: 'blue' } },
            })
        })

        it('skips flag evaluation when consent cookie is 0', async () => {
            setupCookiesWithConsent({
                ph_phc_test123_posthog: identifiedCookieValue,
                __ph_opt_in_out_phc_test123: '0',
            })

            const element = await PostHogProvider({
                projectToken: 'phc_test123',
                bootstrapFlags: true,
                children: <div>Child</div>,
            })
            render(element)

            expect(mockGetAllFlagsAndPayloads).not.toHaveBeenCalled()
            expect(mockClientProvider.mock.calls[0][0]).not.toHaveProperty('bootstrap')
            expect(mockClientProvider.mock.calls[0][0].options).not.toHaveProperty('bootstrap')
        })

        it('evaluates flags when consent cookie is 1', async () => {
            setupCookiesWithConsent({
                ph_phc_test123_posthog: identifiedCookieValue,
                __ph_opt_in_out_phc_test123: '1',
            })

            const element = await PostHogProvider({
                projectToken: 'phc_test123',
                bootstrapFlags: true,
                children: <div>Child</div>,
            })
            render(element)

            expect(mockGetAllFlagsAndPayloads).toHaveBeenCalledWith('user_abc', {})
        })

        it('skips flag evaluation when no consent cookie and opt_out_capturing_by_default is true', async () => {
            setupCookiesWithConsent({
                ph_phc_test123_posthog: identifiedCookieValue,
            })

            const element = await PostHogProvider({
                projectToken: 'phc_test123',
                clientOptions: { opt_out_capturing_by_default: true },
                bootstrapFlags: true,
                children: <div>Child</div>,
            })
            render(element)

            expect(mockGetAllFlagsAndPayloads).not.toHaveBeenCalled()
            expect(mockClientProvider.mock.calls[0][0]).not.toHaveProperty('bootstrap')
            expect(mockClientProvider.mock.calls[0][0].options).not.toHaveProperty('bootstrap')
        })

        it('evaluates flags when no consent cookie and opt_out_capturing_by_default is false (default)', async () => {
            setupCookiesWithConsent({
                ph_phc_test123_posthog: identifiedCookieValue,
            })

            const element = await PostHogProvider({
                projectToken: 'phc_test123',
                bootstrapFlags: true,
                children: <div>Child</div>,
            })
            render(element)

            expect(mockGetAllFlagsAndPayloads).toHaveBeenCalledWith('user_abc', {})
        })

        it('skips flag evaluation when the raw Cookie header has conflicting duplicate consent cookies in either order', async () => {
            const encodedIdentity = encodeURIComponent(identifiedCookieValue)
            for (const [consentCookies, lastConsentValue] of [
                ['__ph_opt_in_out_phc_test123=0; __ph_opt_in_out_phc_test123=1', '1'],
                ['__ph_opt_in_out_phc_test123=1; __ph_opt_in_out_phc_test123=0', '0'],
            ] as const) {
                setupCookiesWithConsent({
                    ph_phc_test123_posthog: identifiedCookieValue,
                    __ph_opt_in_out_phc_test123: lastConsentValue,
                })
                ;(headers as vi.Mock).mockResolvedValue({
                    get: vi.fn((name: string) =>
                        name === 'cookie' ? `ph_phc_test123_posthog=${encodedIdentity}; ${consentCookies}` : null
                    ),
                })

                const element = await PostHogProvider({
                    projectToken: 'phc_test123',
                    bootstrapFlags: true,
                    children: <div>Child</div>,
                })
                render(element)

                expect(mockGetAllFlagsAndPayloads).not.toHaveBeenCalled()
            }
        })

        it('uses the first duplicate identity cookie from the raw Cookie header when bootstrapping flags', async () => {
            const firstIdentity = JSON.stringify({ distinct_id: 'first_user', $user_state: 'identified' })
            const secondIdentity = JSON.stringify({ distinct_id: 'second_user', $user_state: 'identified' })
            setupCookiesWithConsent({
                ph_phc_test123_posthog: secondIdentity,
            })
            ;(headers as vi.Mock).mockResolvedValue({
                get: vi.fn((name: string) =>
                    name === 'cookie'
                        ? `ph_phc_test123_posthog=${encodeURIComponent(firstIdentity)}; ph_phc_test123_posthog=${encodeURIComponent(secondIdentity)}`
                        : null
                ),
            })

            const element = await PostHogProvider({
                projectToken: 'phc_test123',
                bootstrapFlags: true,
                children: <div>Child</div>,
            })
            render(element)

            expect(mockGetAllFlagsAndPayloads).toHaveBeenCalledWith('first_user', {})
        })
    })
})
