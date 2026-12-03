import { posthog as posthogJs } from 'posthog-js'
import { captureGlobalError } from '../src/client/captureGlobalError'

vi.mock('posthog-js', () => {
    const posthog = {
        __loaded: false,
        init: vi.fn(),
        captureException: vi.fn(),
    }

    return {
        __esModule: true,
        default: { default: posthog, posthog },
        posthog,
    }
})

const mockPostHogJs = posthogJs as vi.Mocked<typeof posthogJs> & { __loaded: boolean }

describe('captureGlobalError', () => {
    const originalEnv = process.env

    beforeEach(() => {
        vi.clearAllMocks()
        ;(mockPostHogJs.init as vi.Mock).mockReset()
        ;(mockPostHogJs.captureException as vi.Mock).mockReset()
        mockPostHogJs.__loaded = false
        process.env = { ...originalEnv }
        delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN
        delete process.env.NEXT_PUBLIC_POSTHOG_KEY
        delete process.env.NEXT_PUBLIC_POSTHOG_HOST
    })

    afterAll(() => {
        process.env = originalEnv
    })

    it('initializes posthog-js with Next.js defaults and captures the error when not yet loaded', () => {
        process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = 'phc_env_token'
        const error = new Error('Root layout failed')

        captureGlobalError(error)

        expect(mockPostHogJs.init).toHaveBeenCalledTimes(1)
        expect(mockPostHogJs.init).toHaveBeenCalledWith('phc_env_token', {
            api_host: 'https://us.i.posthog.com',
            capture_pageview: false,
            capture_exceptions: true,
            persistence: 'localStorage+cookie',
            opt_out_capturing_persistence_type: 'cookie',
            opt_out_persistence_by_default: true,
            disable_capture_url_hashes: true,
            tracing_headers: [window.location.hostname],
        })
        expect(mockPostHogJs.captureException).toHaveBeenCalledTimes(1)
        expect(mockPostHogJs.captureException).toHaveBeenCalledWith(error)
    })

    it('captures directly without re-initializing when posthog-js is already loaded', () => {
        mockPostHogJs.__loaded = true
        const error = new Error('Already loaded error')
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation()

        try {
            captureGlobalError(error)

            expect(mockPostHogJs.init).not.toHaveBeenCalled()
            expect(mockPostHogJs.captureException).toHaveBeenCalledTimes(1)
            expect(mockPostHogJs.captureException).toHaveBeenCalledWith(error)
            expect(warnSpy).not.toHaveBeenCalled()
        } finally {
            warnSpy.mockRestore()
        }
    })

    it('does not re-initialize on subsequent calls after init marks posthog-js loaded', () => {
        process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = 'phc_env_token'
        ;(mockPostHogJs.init as vi.Mock).mockImplementation(() => {
            mockPostHogJs.__loaded = true
        })

        const firstError = new Error('First failure')
        const secondError = new Error('Second failure')

        captureGlobalError(firstError)
        captureGlobalError(secondError)

        expect(mockPostHogJs.init).toHaveBeenCalledTimes(1)
        expect(mockPostHogJs.captureException).toHaveBeenCalledTimes(2)
        expect(mockPostHogJs.captureException).toHaveBeenNthCalledWith(1, firstError)
        expect(mockPostHogJs.captureException).toHaveBeenNthCalledWith(2, secondError)
    })

    describe('project token resolution and validation', () => {
        it.each([
            [
                'explicit projectToken over apiKey and env vars',
                { projectToken: '  phc_explicit\n', apiKey: 'phc_deprecated' },
                { NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: 'phc_env', NEXT_PUBLIC_POSTHOG_KEY: 'phc_legacy_env' },
                'phc_explicit',
            ],
            [
                'deprecated apiKey over env vars',
                { apiKey: '  phc_deprecated  ' },
                { NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: 'phc_env', NEXT_PUBLIC_POSTHOG_KEY: 'phc_legacy_env' },
                'phc_deprecated',
            ],
            [
                'NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN over NEXT_PUBLIC_POSTHOG_KEY',
                undefined,
                { NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: 'phc_env', NEXT_PUBLIC_POSTHOG_KEY: 'phc_legacy_env' },
                'phc_env',
            ],
            [
                'legacy NEXT_PUBLIC_POSTHOG_KEY fallback',
                undefined,
                { NEXT_PUBLIC_POSTHOG_KEY: 'phc_legacy_env' },
                'phc_legacy_env',
            ],
        ])('resolves %s', (_label, options, env, expectedToken) => {
            Object.assign(process.env, env)
            const error = new Error('Token resolution test')

            captureGlobalError(error, options)

            expect(mockPostHogJs.init).toHaveBeenCalledWith(expectedToken, expect.any(Object))
            expect(mockPostHogJs.captureException).toHaveBeenCalledWith(error)
        })

        it('warns and no-ops when no project token is configured', () => {
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation()

            try {
                captureGlobalError(new Error('Missing token'))

                expect(mockPostHogJs.init).not.toHaveBeenCalled()
                expect(mockPostHogJs.captureException).not.toHaveBeenCalled()
                expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('projectToken is required'))
            } finally {
                warnSpy.mockRestore()
            }
        })

        it.each([
            ['phx_', 'phx_secret_personal_key'],
            ['phs_', 'phs_secret_project_key'],
            ['pha_', 'pha_secret_oauth_access'],
            ['phr_', 'phr_secret_oauth_refresh'],
            ['phh_', 'phh_secret_hook_key'],
            ['phe_', 'phe_secret_internal_key'],
        ])('rejects %s secret keys without initializing, capturing, or logging the raw secret', (prefix, secret) => {
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation()

            try {
                captureGlobalError(new Error('Secret key test'), { projectToken: secret })

                expect(mockPostHogJs.init).not.toHaveBeenCalled()
                expect(mockPostHogJs.captureException).not.toHaveBeenCalled()
                expect(warnSpy).toHaveBeenCalledTimes(1)
                expect(String(warnSpy.mock.calls[0][0])).toContain(prefix)
                expect(String(warnSpy.mock.calls[0][0])).not.toContain(secret)
            } finally {
                warnSpy.mockRestore()
            }
        })

        it('warns for non-phc_ custom tokens without echoing them, while still initializing and capturing', () => {
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation()
            const customToken = 'custom_non_phc_token'
            const error = new Error('Custom token error')

            try {
                captureGlobalError(error, { projectToken: customToken })

                expect(mockPostHogJs.init).toHaveBeenCalledWith(customToken, expect.any(Object))
                expect(mockPostHogJs.captureException).toHaveBeenCalledWith(error)
                expect(warnSpy).toHaveBeenCalledTimes(1)
                expect(String(warnSpy.mock.calls[0][0])).not.toContain(customToken)
            } finally {
                warnSpy.mockRestore()
            }
        })
    })

    describe('clientOptions, host, ui_host, and tracing_headers', () => {
        it('allows clientOptions to override NEXTJS_CLIENT_DEFAULTS', () => {
            const error = new Error('Custom options error')

            captureGlobalError(error, {
                projectToken: 'phc_test123',
                clientOptions: {
                    capture_exceptions: false,
                    persistence: 'memory',
                    disable_capture_url_hashes: false,
                    tracing_headers: [],
                },
            })

            expect(mockPostHogJs.init).toHaveBeenCalledWith(
                'phc_test123',
                expect.objectContaining({
                    capture_exceptions: false,
                    persistence: 'memory',
                    opt_out_capturing_persistence_type: 'cookie',
                    opt_out_persistence_by_default: true,
                    disable_capture_url_hashes: false,
                    tracing_headers: [],
                })
            )
            expect(mockPostHogJs.captureException).toHaveBeenCalledWith(error)
        })

        it('reads api_host from NEXT_PUBLIC_POSTHOG_HOST when not set in clientOptions', () => {
            process.env.NEXT_PUBLIC_POSTHOG_HOST = '  https://eu.i.posthog.com  '

            captureGlobalError(new Error('Env host error'), { projectToken: 'phc_test123' })

            expect(mockPostHogJs.init).toHaveBeenCalledWith(
                'phc_test123',
                expect.objectContaining({ api_host: 'https://eu.i.posthog.com' })
            )
        })

        it('derives ui_host when clientOptions.api_host is a relative proxy path', () => {
            process.env.NEXT_PUBLIC_POSTHOG_HOST = 'https://eu.i.posthog.com'

            captureGlobalError(new Error('Proxy error'), {
                projectToken: 'phc_test123',
                clientOptions: { api_host: '/ingest' },
            })

            expect(mockPostHogJs.init).toHaveBeenCalledWith(
                'phc_test123',
                expect.objectContaining({
                    api_host: '/ingest',
                    ui_host: 'https://eu.posthog.com',
                    tracing_headers: [window.location.hostname],
                })
            )
        })

        it('respects explicit ui_host over derived ui_host for relative proxy paths', () => {
            process.env.NEXT_PUBLIC_POSTHOG_HOST = 'https://eu.i.posthog.com'

            captureGlobalError(new Error('Explicit ui_host error'), {
                projectToken: 'phc_test123',
                clientOptions: {
                    api_host: '/ingest',
                    ui_host: 'https://custom-ui.example.com',
                },
            })

            expect(mockPostHogJs.init).toHaveBeenCalledWith(
                'phc_test123',
                expect.objectContaining({
                    api_host: '/ingest',
                    ui_host: 'https://custom-ui.example.com',
                })
            )
        })

        it.each([
            ['addTracingHeaders', { addTracingHeaders: ['api.example.com'] }],
            ['__add_tracing_headers', { __add_tracing_headers: ['api.example.com'] }],
        ])('preserves deprecated %s without adding tracing_headers', (_name, clientOptions) => {
            captureGlobalError(new Error('Tracing alias'), {
                projectToken: 'phc_test123',
                clientOptions: clientOptions as any,
            })

            const passedConfig = (mockPostHogJs.init as vi.Mock).mock.calls[0][1]
            expect(passedConfig).toMatchObject(clientOptions)
            expect(passedConfig).not.toHaveProperty('tracing_headers')
        })
    })

    describe('error.digest and caller properties', () => {
        it('attaches trimmed error.digest as nextjs_error_digest', () => {
            mockPostHogJs.__loaded = true
            const error = Object.assign(new Error('Digest error'), { digest: '  digest-123  ' })

            captureGlobalError(error)

            expect(mockPostHogJs.captureException).toHaveBeenCalledWith(error, {
                nextjs_error_digest: 'digest-123',
            })
        })

        it('merges options.properties with error.digest without overwriting explicit caller properties', () => {
            mockPostHogJs.__loaded = true
            const error = Object.assign(new Error('Digest override'), { digest: 'digest-123' })

            captureGlobalError(error, {
                properties: {
                    area: 'checkout',
                    nextjs_error_digest: 'caller-digest',
                },
            })

            expect(mockPostHogJs.captureException).toHaveBeenCalledWith(error, {
                area: 'checkout',
                nextjs_error_digest: 'caller-digest',
            })
        })

        it('includes both nextjs_error_digest and custom options.properties', () => {
            mockPostHogJs.__loaded = true
            const error = Object.assign(new Error('Combined properties'), { digest: 'digest-456' })

            captureGlobalError(error, {
                properties: { section: 'billing' },
            })

            expect(mockPostHogJs.captureException).toHaveBeenCalledWith(error, {
                nextjs_error_digest: 'digest-456',
                section: 'billing',
            })
        })

        it.each([
            ['blank string', '   '],
            ['empty string', ''],
            ['number', 42],
            ['null', null],
            ['object', { value: 'abc' }],
        ])('ignores non-usable error.digest (%s)', (_label, digest) => {
            mockPostHogJs.__loaded = true
            const error = Object.assign(new Error('Invalid digest'), { digest })

            captureGlobalError(error)

            expect(mockPostHogJs.captureException).toHaveBeenCalledWith(error)
        })

        it('still captures the error if reading error.digest throws', () => {
            mockPostHogJs.__loaded = true
            const error = new Error('Hostile digest getter')
            Object.defineProperty(error, 'digest', {
                get() {
                    throw new Error('getter blew up')
                },
            })

            captureGlobalError(error, { properties: { source: 'global-error' } })

            expect(mockPostHogJs.captureException).toHaveBeenCalledTimes(1)
            expect((mockPostHogJs.captureException as vi.Mock).mock.calls[0][0]).toBe(error)
            expect((mockPostHogJs.captureException as vi.Mock).mock.calls[0][1]).toEqual({ source: 'global-error' })
        })

        it('captures non-Error thrown values cleanly', () => {
            mockPostHogJs.__loaded = true

            captureGlobalError('string error')

            expect(mockPostHogJs.captureException).toHaveBeenCalledWith('string error')
        })
    })

    describe('no-throw and runtime safety', () => {
        it('swallows and warns when posthog-js captureException throws', () => {
            mockPostHogJs.__loaded = true
            ;(mockPostHogJs.captureException as vi.Mock).mockImplementation(() => {
                throw new Error('capture exploded')
            })
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation()

            try {
                expect(() => captureGlobalError(new Error('Boom'))).not.toThrow()
                expect(warnSpy).toHaveBeenCalledWith(
                    '[PostHog Next.js] Failed to capture global error:',
                    expect.any(Error)
                )
            } finally {
                warnSpy.mockRestore()
            }
        })

        it('swallows and warns when posthog-js init throws', () => {
            ;(mockPostHogJs.init as vi.Mock).mockImplementation(() => {
                throw new Error('init exploded')
            })
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation()

            try {
                expect(() => captureGlobalError(new Error('Boom'), { projectToken: 'phc_test123' })).not.toThrow()
                expect(mockPostHogJs.captureException).not.toHaveBeenCalled()
                expect(warnSpy).toHaveBeenCalledWith(
                    '[PostHog Next.js] Failed to capture global error:',
                    expect.any(Error)
                )
            } finally {
                warnSpy.mockRestore()
            }
        })

        it('handles malformed non-object options without throwing', () => {
            mockPostHogJs.__loaded = true
            const error = new Error('Malformed options')

            expect(() => captureGlobalError(error, null as any)).not.toThrow()
            expect(mockPostHogJs.captureException).toHaveBeenCalledWith(error)
        })

        it('ignores non-plain-object properties and clientOptions at runtime', () => {
            const error = new Error('Array options')

            expect(() =>
                captureGlobalError(error, {
                    projectToken: 'phc_test123',
                    clientOptions: ['bad'] as any,
                    properties: ['bad'] as any,
                })
            ).not.toThrow()

            expect(mockPostHogJs.init).toHaveBeenCalledWith(
                'phc_test123',
                expect.objectContaining({ api_host: 'https://us.i.posthog.com' })
            )
            expect(mockPostHogJs.captureException).toHaveBeenCalledWith(error)
        })

        it('does not throw if global process is undefined', () => {
            const error = new Error('Process-less browser')
            const originalProcess = globalThis.process
            Object.defineProperty(globalThis, 'process', {
                value: undefined,
                configurable: true,
                writable: true,
            })

            try {
                expect(() => captureGlobalError(error, { projectToken: 'phc_test123' })).not.toThrow()
                expect(mockPostHogJs.init).toHaveBeenCalledWith(
                    'phc_test123',
                    expect.objectContaining({ api_host: 'https://us.i.posthog.com' })
                )
                expect(mockPostHogJs.captureException).toHaveBeenCalledWith(error)
            } finally {
                Object.defineProperty(globalThis, 'process', {
                    value: originalProcess,
                    configurable: true,
                    writable: true,
                })
            }
        })
    })
})
