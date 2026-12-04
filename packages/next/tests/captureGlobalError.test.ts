import { posthog as posthogJs } from 'posthog-js'
import { captureGlobalError } from '../src/client/captureGlobalError'

interface MockNamedPostHog {
    __loaded: boolean
    captureException: ReturnType<typeof vi.fn>
}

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

const mockPostHogJs = posthogJs as vi.Mocked<typeof posthogJs> & {
    __loaded: boolean
    [key: string]: unknown
}

const COLD_PATH_INSTANCE_PREFIX = '__posthog_next_global_error_'

describe('captureGlobalError', () => {
    const originalEnv = process.env
    let namedInstances: Map<string, MockNamedPostHog>

    beforeEach(() => {
        vi.clearAllMocks()
        namedInstances = new Map()
        for (const key of Object.keys(mockPostHogJs)) {
            if (key.startsWith(COLD_PATH_INSTANCE_PREFIX)) {
                delete mockPostHogJs[key]
            }
        }
        ;(mockPostHogJs.init as vi.Mock).mockReset()
        ;(mockPostHogJs.captureException as vi.Mock).mockReset()
        mockPostHogJs.__loaded = false
        ;(mockPostHogJs.init as vi.Mock).mockImplementation((_token: string, _config: unknown, name?: string) => {
            if (!name || name === 'posthog') {
                mockPostHogJs.__loaded = true
                return mockPostHogJs
            }
            const existing = namedInstances.get(name)
            if (existing) {
                return existing
            }
            const namedClient: MockNamedPostHog = {
                __loaded: true,
                captureException: vi.fn(),
            }
            namedInstances.set(name, namedClient)
            mockPostHogJs[name] = namedClient
            return namedClient
        })
        process.env = { ...originalEnv }
        delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN
        delete process.env.NEXT_PUBLIC_POSTHOG_KEY
        delete process.env.NEXT_PUBLIC_POSTHOG_HOST
    })

    afterAll(() => {
        process.env = originalEnv
    })

    it('initializes an isolated named cold-path instance with conservative defaults without loading the primary singleton', () => {
        process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = 'phc_env_token'
        const error = new Error('Root layout failed')
        const expectedName = `${COLD_PATH_INSTANCE_PREFIX}phc_env_token`

        captureGlobalError(error)

        expect(mockPostHogJs.__loaded).toBe(false)
        expect(mockPostHogJs.captureException).not.toHaveBeenCalled()
        expect(mockPostHogJs.init).toHaveBeenCalledTimes(1)
        expect(mockPostHogJs.init).toHaveBeenCalledWith(
            'phc_env_token',
            {
                api_host: 'https://us.i.posthog.com',
                autocapture: false,
                capture_pageview: false,
                capture_pageleave: false,
                capture_exceptions: false,
                capture_performance: false,
                capture_dead_clicks: false,
                enable_heatmaps: false,
                capture_webmcp: false,
                disable_session_recording: true,
                disable_surveys: true,
                disable_conversations: true,
                disable_product_tours: true,
                disable_scroll_properties: true,
                disable_external_dependency_loading: true,
                advanced_disable_flags: true,
                advanced_disable_feature_flags: true,
                opt_in_site_apps: false,
                tracing_headers: [],
                trace_propagation_targets: [],
                persistence: 'memory',
                persistence_name: expectedName,
                opt_out_capturing_persistence_type: 'cookie',
                opt_out_persistence_by_default: true,
                disable_capture_url_hashes: true,
            },
            expectedName
        )

        const namedClient = namedInstances.get(expectedName)
        expect(namedClient).toBeDefined()
        expect(namedClient!.captureException).toHaveBeenCalledTimes(1)
        expect(namedClient!.captureException).toHaveBeenCalledWith(error)
    })

    it('captures directly on the primary singleton without re-initializing when posthog-js is already loaded', () => {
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

    it('reuses the named cold-path instance on subsequent calls with the same token without re-initializing', () => {
        process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = 'phc_env_token'
        const expectedName = `${COLD_PATH_INSTANCE_PREFIX}phc_env_token`

        const firstError = new Error('First failure')
        const secondError = new Error('Second failure')

        captureGlobalError(firstError)
        captureGlobalError(secondError)

        expect(mockPostHogJs.__loaded).toBe(false)
        expect(mockPostHogJs.init).toHaveBeenCalledTimes(1)
        expect(mockPostHogJs.captureException).not.toHaveBeenCalled()

        const namedClient = namedInstances.get(expectedName)
        expect(namedClient).toBeDefined()
        expect(namedClient!.captureException).toHaveBeenCalledTimes(2)
        expect(namedClient!.captureException).toHaveBeenNthCalledWith(1, firstError)
        expect(namedClient!.captureException).toHaveBeenNthCalledWith(2, secondError)
    })

    it('creates separate named cold-path instances when called with different explicit projectTokens', () => {
        const firstError = new Error('Tenant A failure')
        const secondError = new Error('Tenant B failure')

        captureGlobalError(firstError, { projectToken: 'phc_tenant_a' })
        captureGlobalError(secondError, { projectToken: 'phc_tenant_b' })

        expect(mockPostHogJs.__loaded).toBe(false)
        expect(mockPostHogJs.init).toHaveBeenCalledTimes(2)
        expect(mockPostHogJs.init).toHaveBeenNthCalledWith(
            1,
            'phc_tenant_a',
            expect.objectContaining({ persistence_name: `${COLD_PATH_INSTANCE_PREFIX}phc_tenant_a` }),
            `${COLD_PATH_INSTANCE_PREFIX}phc_tenant_a`
        )
        expect(mockPostHogJs.init).toHaveBeenNthCalledWith(
            2,
            'phc_tenant_b',
            expect.objectContaining({ persistence_name: `${COLD_PATH_INSTANCE_PREFIX}phc_tenant_b` }),
            `${COLD_PATH_INSTANCE_PREFIX}phc_tenant_b`
        )

        const clientA = namedInstances.get(`${COLD_PATH_INSTANCE_PREFIX}phc_tenant_a`)
        const clientB = namedInstances.get(`${COLD_PATH_INSTANCE_PREFIX}phc_tenant_b`)
        expect(clientA?.captureException).toHaveBeenCalledTimes(1)
        expect(clientA?.captureException).toHaveBeenCalledWith(firstError)
        expect(clientB?.captureException).toHaveBeenCalledTimes(1)
        expect(clientB?.captureException).toHaveBeenCalledWith(secondError)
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
            const expectedName = `${COLD_PATH_INSTANCE_PREFIX}${expectedToken}`

            captureGlobalError(error, options)

            expect(mockPostHogJs.init).toHaveBeenCalledWith(expectedToken, expect.any(Object), expectedName)
            expect(namedInstances.get(expectedName)?.captureException).toHaveBeenCalledWith(error)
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
            const expectedName = `${COLD_PATH_INSTANCE_PREFIX}${customToken}`
            const error = new Error('Custom token error')

            try {
                captureGlobalError(error, { projectToken: customToken })

                expect(mockPostHogJs.init).toHaveBeenCalledWith(customToken, expect.any(Object), expectedName)
                expect(namedInstances.get(expectedName)?.captureException).toHaveBeenCalledWith(error)
                expect(warnSpy).toHaveBeenCalledTimes(1)
                expect(String(warnSpy.mock.calls[0][0])).not.toContain(customToken)
            } finally {
                warnSpy.mockRestore()
            }
        })
    })

    describe('clientOptions, host, and ui_host', () => {
        it('applies routing, consent, and privacy clientOptions while pinning cold-path isolation settings', () => {
            const error = new Error('Custom options error')
            const expectedName = `${COLD_PATH_INSTANCE_PREFIX}phc_test123`
            const loadedSpy = vi.fn()

            captureGlobalError(error, {
                projectToken: 'phc_test123',
                clientOptions: {
                    opt_out_capturing_by_default: true,
                    disable_capture_url_hashes: false,
                    property_denylist: ['$ip'],
                    persistence: 'localStorage+cookie',
                    persistence_name: 'shared_app',
                    cookie_name: 'legacy_shared_app',
                    autocapture: true,
                    capture_pageview: 'history_change',
                    capture_pageleave: true,
                    capture_exceptions: true,
                    capture_performance: true,
                    capture_dead_clicks: true,
                    enable_heatmaps: true,
                    capture_webmcp: true,
                    disable_session_recording: false,
                    disable_surveys: false,
                    disable_conversations: false,
                    disable_product_tours: false,
                    disable_scroll_properties: false,
                    disable_external_dependency_loading: false,
                    advanced_disable_flags: false,
                    advanced_disable_feature_flags: false,
                    opt_in_site_apps: true,
                    tracing_headers: ['api.example.com'],
                    addTracingHeaders: ['api.example.com'],
                    __add_tracing_headers: ['api.example.com'],
                    trace_propagation_targets: ['api.example.com'],
                    loaded: loadedSpy,
                    logs: { captureConsoleLogs: true },
                    metrics: { enabled: true },
                } as any,
            })

            const passedConfig = (mockPostHogJs.init as vi.Mock).mock.calls[0][1]
            expect(mockPostHogJs.init).toHaveBeenCalledWith(
                'phc_test123',
                expect.objectContaining({
                    persistence: 'memory',
                    persistence_name: expectedName,
                    autocapture: false,
                    capture_pageview: false,
                    capture_pageleave: false,
                    capture_exceptions: false,
                    capture_performance: false,
                    capture_dead_clicks: false,
                    enable_heatmaps: false,
                    capture_webmcp: false,
                    disable_session_recording: true,
                    disable_surveys: true,
                    disable_conversations: true,
                    disable_product_tours: true,
                    disable_scroll_properties: true,
                    disable_external_dependency_loading: true,
                    advanced_disable_flags: true,
                    advanced_disable_feature_flags: true,
                    opt_in_site_apps: false,
                    tracing_headers: [],
                    trace_propagation_targets: [],
                    opt_out_capturing_persistence_type: 'cookie',
                    opt_out_persistence_by_default: true,
                    opt_out_capturing_by_default: true,
                    disable_capture_url_hashes: false,
                    property_denylist: ['$ip'],
                }),
                expectedName
            )
            expect(passedConfig).not.toHaveProperty('cookie_name')
            expect(passedConfig).not.toHaveProperty('addTracingHeaders')
            expect(passedConfig).not.toHaveProperty('__add_tracing_headers')
            expect(passedConfig).not.toHaveProperty('loaded')
            expect(passedConfig).not.toHaveProperty('logs')
            expect(passedConfig).not.toHaveProperty('metrics')
            expect(loadedSpy).not.toHaveBeenCalled()
            expect(namedInstances.get(expectedName)?.captureException).toHaveBeenCalledWith(error)
        })

        it('keeps cold-path isolation settings defined when clientOptions contains undefined-valued keys', () => {
            const error = new Error('Undefined keys error')
            const expectedName = `${COLD_PATH_INSTANCE_PREFIX}phc_undef_keys`

            captureGlobalError(error, {
                projectToken: 'phc_undef_keys',
                clientOptions: {
                    persistence: undefined,
                    persistence_name: undefined,
                    autocapture: undefined,
                    capture_pageview: undefined,
                    advanced_disable_flags: undefined,
                    tracing_headers: undefined,
                } as any,
            })

            expect(mockPostHogJs.init).toHaveBeenCalledWith(
                'phc_undef_keys',
                expect.objectContaining({
                    persistence: 'memory',
                    persistence_name: expectedName,
                    autocapture: false,
                    capture_pageview: false,
                    advanced_disable_flags: true,
                    tracing_headers: [],
                }),
                expectedName
            )
            expect(namedInstances.get(expectedName)?.captureException).toHaveBeenCalledWith(error)
        })

        it('reads api_host from NEXT_PUBLIC_POSTHOG_HOST when not set in clientOptions', () => {
            process.env.NEXT_PUBLIC_POSTHOG_HOST = '  https://eu.i.posthog.com  '

            captureGlobalError(new Error('Env host error'), { projectToken: 'phc_test123' })

            expect(mockPostHogJs.init).toHaveBeenCalledWith(
                'phc_test123',
                expect.objectContaining({ api_host: 'https://eu.i.posthog.com' }),
                `${COLD_PATH_INSTANCE_PREFIX}phc_test123`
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
                }),
                `${COLD_PATH_INSTANCE_PREFIX}phc_test123`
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
                }),
                `${COLD_PATH_INSTANCE_PREFIX}phc_test123`
            )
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

        it('handles init returning undefined without throwing', () => {
            ;(mockPostHogJs.init as vi.Mock).mockReturnValue(undefined)
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation()

            try {
                expect(() =>
                    captureGlobalError(new Error('Missing client'), { projectToken: 'phc_test123' })
                ).not.toThrow()
                expect(mockPostHogJs.captureException).not.toHaveBeenCalled()
                expect(warnSpy).not.toHaveBeenCalled()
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
            const expectedName = `${COLD_PATH_INSTANCE_PREFIX}phc_test123`

            expect(() =>
                captureGlobalError(error, {
                    projectToken: 'phc_test123',
                    clientOptions: ['bad'] as any,
                    properties: ['bad'] as any,
                })
            ).not.toThrow()

            expect(mockPostHogJs.init).toHaveBeenCalledWith(
                'phc_test123',
                expect.objectContaining({ api_host: 'https://us.i.posthog.com' }),
                expectedName
            )
            expect(namedInstances.get(expectedName)?.captureException).toHaveBeenCalledWith(error)
        })

        it('does not throw if global process is undefined', () => {
            const error = new Error('Process-less browser')
            const expectedName = `${COLD_PATH_INSTANCE_PREFIX}phc_test123`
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
                    expect.objectContaining({ api_host: 'https://us.i.posthog.com' }),
                    expectedName
                )
                expect(namedInstances.get(expectedName)?.captureException).toHaveBeenCalledWith(error)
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
