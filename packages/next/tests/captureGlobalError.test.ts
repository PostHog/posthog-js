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
    config?: { token?: string }
    [key: string]: unknown
}

const COLD_PATH_INSTANCE_PREFIX = '__posthog_next_global_error_'

function clearDocumentCookies(): void {
    if (typeof document === 'undefined' || !document.cookie) {
        return
    }
    for (const entry of document.cookie.split(';')) {
        const name = entry.split('=')[0]?.trim()
        if (name) {
            document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`
        }
    }
}

describe('captureGlobalError', () => {
    const originalEnv = process.env
    let namedInstances: Map<string, MockNamedPostHog>

    beforeEach(() => {
        vi.clearAllMocks()
        clearDocumentCookies()
        namedInstances = new Map()
        for (const key of Object.keys(mockPostHogJs)) {
            if (key.startsWith(COLD_PATH_INSTANCE_PREFIX)) {
                delete mockPostHogJs[key]
            }
        }
        ;(mockPostHogJs.init as vi.Mock).mockReset()
        ;(mockPostHogJs.captureException as vi.Mock).mockReset()
        mockPostHogJs.__loaded = false
        delete mockPostHogJs.config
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
        expect(namedClient!.captureException).toHaveBeenCalledWith(error, {
            $exception_source: 'nextjs.global_error',
        })
    })

    it('captures directly on the primary singleton without re-initializing when posthog-js is already loaded', () => {
        mockPostHogJs.__loaded = true
        mockPostHogJs.config = { token: 'phc_primary' }
        const error = new Error('Already loaded error')
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation()

        try {
            captureGlobalError(error)

            expect(mockPostHogJs.init).not.toHaveBeenCalled()
            expect(mockPostHogJs.captureException).toHaveBeenCalledTimes(1)
            expect(mockPostHogJs.captureException).toHaveBeenCalledWith(error, {
                $exception_source: 'nextjs.global_error',
            })
            expect(warnSpy).not.toHaveBeenCalled()
        } finally {
            warnSpy.mockRestore()
        }
    })

    it('reuses the primary singleton on the warm path when explicit projectToken matches the loaded token', () => {
        mockPostHogJs.__loaded = true
        mockPostHogJs.config = { token: 'phc_project_a' }
        const error = new Error('Matching explicit token error')

        captureGlobalError(error, { projectToken: '  phc_project_a  ' })

        expect(mockPostHogJs.init).not.toHaveBeenCalled()
        expect(mockPostHogJs.captureException).toHaveBeenCalledTimes(1)
        expect(mockPostHogJs.captureException).toHaveBeenCalledWith(error, {
            $exception_source: 'nextjs.global_error',
        })
    })

    it('routes to an isolated named instance on the warm path when explicit projectToken differs from the loaded primary singleton', () => {
        mockPostHogJs.__loaded = true
        mockPostHogJs.config = { token: 'phc_project_a' }
        const error = new Error('Project B error')
        const expectedName = `${COLD_PATH_INSTANCE_PREFIX}phc_project_b`

        captureGlobalError(error, {
            projectToken: 'phc_project_b',
            clientOptions: { api_host: 'https://eu.i.posthog.com' },
        })

        expect(mockPostHogJs.captureException).not.toHaveBeenCalled()
        expect(mockPostHogJs.init).toHaveBeenCalledTimes(1)
        expect(mockPostHogJs.init).toHaveBeenCalledWith(
            'phc_project_b',
            expect.objectContaining({
                api_host: 'https://eu.i.posthog.com',
                persistence: 'memory',
                persistence_name: expectedName,
            }),
            expectedName
        )
        expect(namedInstances.get(expectedName)?.captureException).toHaveBeenCalledWith(error, {
            $exception_source: 'nextjs.global_error',
        })
    })

    it('rejects secret keys on the warm path without capturing on the loaded primary singleton', () => {
        mockPostHogJs.__loaded = true
        mockPostHogJs.config = { token: 'phc_project_a' }
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation()

        try {
            captureGlobalError(new Error('Secret warm-path error'), { projectToken: 'phx_secret_key' })

            expect(mockPostHogJs.init).not.toHaveBeenCalled()
            expect(mockPostHogJs.captureException).not.toHaveBeenCalled()
            expect(warnSpy).toHaveBeenCalledTimes(1)
            expect(String(warnSpy.mock.calls[0][0])).not.toContain('phx_secret_key')
        } finally {
            warnSpy.mockRestore()
        }
    })

    it('bootstraps distinctID, isIdentifiedID, and active sessionID from an existing PostHog cookie on the cold path', () => {
        const now = Date.now()
        document.cookie = `ph_phc_cookie_user_posthog=${encodeURIComponent(
            JSON.stringify({
                distinct_id: 'user-existing-123',
                $device_id: 'device-abc',
                $user_state: 'identified',
                $sesid: [now - 60_000, 'sess-existing-456', now - 120_000],
            })
        )}; path=/`
        const error = new Error('Cold path returning user error')
        const expectedName = `${COLD_PATH_INSTANCE_PREFIX}phc_cookie_user`

        captureGlobalError(error, { projectToken: 'phc_cookie_user' })

        expect(mockPostHogJs.init).toHaveBeenCalledWith(
            'phc_cookie_user',
            expect.objectContaining({
                persistence: 'memory',
                persistence_name: expectedName,
                bootstrap: {
                    distinctID: 'user-existing-123',
                    isIdentifiedID: true,
                    sessionID: 'sess-existing-456',
                },
            }),
            expectedName
        )
        expect(namedInstances.get(expectedName)?.captureException).toHaveBeenCalledWith(error, {
            $exception_source: 'nextjs.global_error',
        })
    })

    it('omits expired idle sessionID while still bootstrapping distinctID from cookie on the cold path', () => {
        const now = Date.now()
        document.cookie = `ph_phc_expired_sess_posthog=${encodeURIComponent(
            JSON.stringify({
                distinct_id: 'user-returning-789',
                $device_id: 'device-xyz',
                $user_state: 'identified',
                $sesid: [now - 45 * 60 * 1000, 'sess-expired-999', now - 60 * 60 * 1000],
            })
        )}; path=/`
        const expectedName = `${COLD_PATH_INSTANCE_PREFIX}phc_expired_sess`

        captureGlobalError(new Error('Expired session error'), { projectToken: 'phc_expired_sess' })

        const passedConfig = (mockPostHogJs.init as vi.Mock).mock.calls[0][1]
        expect(passedConfig.bootstrap).toEqual({
            distinctID: 'user-returning-789',
            isIdentifiedID: true,
        })
        expect(namedInstances.get(expectedName)?.captureException).toHaveBeenCalledTimes(1)
    })

    it('skips cookie bootstrap when cookieless_mode is always or when opted out via cookie', () => {
        const now = Date.now()
        document.cookie = `ph_phc_cookieless_posthog=${encodeURIComponent(
            JSON.stringify({
                distinct_id: 'user-do-not-leak',
                $device_id: 'device-do-not-leak',
                $user_state: 'identified',
                $sesid: [now - 10_000, 'sess-do-not-leak', now - 20_000],
            })
        )}; path=/`

        captureGlobalError(new Error('Cookieless error'), {
            projectToken: 'phc_cookieless',
            clientOptions: { cookieless_mode: 'always' },
        })
        expect((mockPostHogJs.init as vi.Mock).mock.calls[0][1].bootstrap).toBeUndefined()

        document.cookie = `ph_phc_opted_out_posthog=${encodeURIComponent(
            JSON.stringify({ distinct_id: 'user-opted-out', $user_state: 'identified' })
        )}; path=/`
        document.cookie = `__ph_opt_in_out_phc_opted_out=0; path=/`

        captureGlobalError(new Error('Opted out error'), { projectToken: 'phc_opted_out' })
        expect((mockPostHogJs.init as vi.Mock).mock.calls[1][1].bootstrap).toBeUndefined()
    })

    it('does not mix cookie identity when explicit clientOptions.bootstrap sets a different distinctID, and ignores undefined overrides', () => {
        const now = Date.now()
        document.cookie = `ph_phc_cookie_mismatch_posthog=${encodeURIComponent(
            JSON.stringify({
                distinct_id: 'alice',
                $device_id: 'device-alice',
                $user_state: 'identified',
                $sesid: [now - 10_000, 'sess-alice', now - 20_000],
            })
        )}; path=/`

        captureGlobalError(new Error('Different user bootstrap'), {
            projectToken: 'phc_cookie_mismatch',
            clientOptions: {
                bootstrap: { distinctID: 'bob' },
            },
        })

        expect((mockPostHogJs.init as vi.Mock).mock.calls[0][1].bootstrap).toEqual({
            distinctID: 'bob',
        })

        document.cookie = `ph_phc_cookie_undef_posthog=${encodeURIComponent(
            JSON.stringify({
                distinct_id: 'alice',
                $device_id: 'device-alice',
                $user_state: 'identified',
                $sesid: [now - 10_000, 'sess-alice', now - 20_000],
            })
        )}; path=/`

        captureGlobalError(new Error('Undefined bootstrap overrides'), {
            projectToken: 'phc_cookie_undef',
            clientOptions: {
                bootstrap: { distinctID: undefined, sessionID: undefined },
            },
        })

        expect((mockPostHogJs.init as vi.Mock).mock.calls[1][1].bootstrap).toEqual({
            distinctID: 'alice',
            isIdentifiedID: true,
            sessionID: 'sess-alice',
        })
    })

    it('still captures on the cold path when reading document.cookie throws a SecurityError', () => {
        const cookieDescriptor = Object.getOwnPropertyDescriptor(Document.prototype, 'cookie')
        Object.defineProperty(document, 'cookie', {
            configurable: true,
            get() {
                throw new DOMException('Blocked in sandboxed iframe', 'SecurityError')
            },
        })

        try {
            const error = new Error('Sandboxed iframe crash')
            const expectedName = `${COLD_PATH_INSTANCE_PREFIX}phc_sandbox`
            captureGlobalError(error, { projectToken: 'phc_sandbox' })

            expect(mockPostHogJs.init).toHaveBeenCalledWith(
                'phc_sandbox',
                expect.objectContaining({ persistence: 'memory', persistence_name: expectedName }),
                expectedName
            )
            expect((mockPostHogJs.init as vi.Mock).mock.calls[0][1].bootstrap).toBeUndefined()
            expect(namedInstances.get(expectedName)?.captureException).toHaveBeenCalledWith(error, {
                $exception_source: 'nextjs.global_error',
            })
        } finally {
            if (cookieDescriptor) {
                Object.defineProperty(document, 'cookie', cookieDescriptor)
            } else {
                delete (document as unknown as Record<string, unknown>).cookie
            }
        }
    })

    it('preserves explicit clientOptions.bootstrap fields for matching user over cookie values on the cold path', () => {
        const now = Date.now()
        document.cookie = `ph_phc_cookie_merge_posthog=${encodeURIComponent(
            JSON.stringify({
                distinct_id: 'user-same',
                $device_id: 'user-same',
                $sesid: [now - 10_000, 'sess-from-cookie', now - 20_000],
            })
        )}; path=/`
        const expectedName = `${COLD_PATH_INSTANCE_PREFIX}phc_cookie_merge`

        captureGlobalError(new Error('Bootstrap merge error'), {
            projectToken: 'phc_cookie_merge',
            clientOptions: {
                bootstrap: {
                    distinctID: 'user-same',
                    isIdentifiedID: true,
                },
            },
        })

        expect(mockPostHogJs.init).toHaveBeenCalledWith(
            'phc_cookie_merge',
            expect.objectContaining({
                bootstrap: {
                    distinctID: 'user-same',
                    isIdentifiedID: true,
                    sessionID: 'sess-from-cookie',
                },
            }),
            expectedName
        )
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
        expect(namedClient!.captureException).toHaveBeenNthCalledWith(1, firstError, {
            $exception_source: 'nextjs.global_error',
        })
        expect(namedClient!.captureException).toHaveBeenNthCalledWith(2, secondError, {
            $exception_source: 'nextjs.global_error',
        })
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
        expect(clientA?.captureException).toHaveBeenCalledWith(firstError, {
            $exception_source: 'nextjs.global_error',
        })
        expect(clientB?.captureException).toHaveBeenCalledTimes(1)
        expect(clientB?.captureException).toHaveBeenCalledWith(secondError, {
            $exception_source: 'nextjs.global_error',
        })
    })

    describe('project token resolution and validation', () => {
        it.each([
            [
                'explicit projectToken over env vars',
                { projectToken: '  phc_explicit\n' },
                { NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: 'phc_env', NEXT_PUBLIC_POSTHOG_KEY: 'phc_legacy_env' },
                'phc_explicit',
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
            expect(namedInstances.get(expectedName)?.captureException).toHaveBeenCalledWith(error, {
                $exception_source: 'nextjs.global_error',
            })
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
                expect(namedInstances.get(expectedName)?.captureException).toHaveBeenCalledWith(error, {
                    $exception_source: 'nextjs.global_error',
                })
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
            expect(namedInstances.get(expectedName)?.captureException).toHaveBeenCalledWith(error, {
                $exception_source: 'nextjs.global_error',
            })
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
            expect(namedInstances.get(expectedName)?.captureException).toHaveBeenCalledWith(error, {
                $exception_source: 'nextjs.global_error',
            })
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
                $exception_source: 'nextjs.global_error',
                nextjs_error_digest: 'digest-123',
            })
        })

        it('merges options.properties with default metadata and error.digest without overwriting explicit caller properties', () => {
            mockPostHogJs.__loaded = true
            const error = Object.assign(new Error('Digest override'), { digest: 'digest-123' })

            captureGlobalError(error, {
                properties: {
                    area: 'checkout',
                    $exception_source: 'custom.source',
                    nextjs_error_digest: 'caller-digest',
                },
            })

            expect(mockPostHogJs.captureException).toHaveBeenCalledWith(error, {
                area: 'checkout',
                $exception_source: 'custom.source',
                nextjs_error_digest: 'caller-digest',
            })
        })

        it('preserves default $exception_source and nextjs_error_digest when options.properties passes undefined values', () => {
            mockPostHogJs.__loaded = true
            const error = Object.assign(new Error('Undefined prop override'), { digest: 'digest-keep' })

            captureGlobalError(error, {
                properties: {
                    $exception_source: undefined,
                    nextjs_error_digest: undefined,
                    area: 'checkout',
                },
            })

            expect(mockPostHogJs.captureException).toHaveBeenCalledWith(error, {
                $exception_source: 'nextjs.global_error',
                nextjs_error_digest: 'digest-keep',
                area: 'checkout',
            })
        })

        it('includes $exception_source, nextjs_error_digest, and custom options.properties', () => {
            mockPostHogJs.__loaded = true
            const error = Object.assign(new Error('Combined properties'), { digest: 'digest-456' })

            captureGlobalError(error, {
                properties: { section: 'billing' },
            })

            expect(mockPostHogJs.captureException).toHaveBeenCalledWith(error, {
                $exception_source: 'nextjs.global_error',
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

            expect(mockPostHogJs.captureException).toHaveBeenCalledWith(error, {
                $exception_source: 'nextjs.global_error',
            })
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
            expect((mockPostHogJs.captureException as vi.Mock).mock.calls[0][1]).toEqual({
                $exception_source: 'nextjs.global_error',
                source: 'global-error',
            })
        })

        it('captures non-Error thrown values cleanly', () => {
            mockPostHogJs.__loaded = true

            captureGlobalError('string error')

            expect(mockPostHogJs.captureException).toHaveBeenCalledWith('string error', {
                $exception_source: 'nextjs.global_error',
            })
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
            expect(mockPostHogJs.captureException).toHaveBeenCalledWith(error, {
                $exception_source: 'nextjs.global_error',
            })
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
            expect(namedInstances.get(expectedName)?.captureException).toHaveBeenCalledWith(error, {
                $exception_source: 'nextjs.global_error',
            })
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
                expect(namedInstances.get(expectedName)?.captureException).toHaveBeenCalledWith(error, {
                    $exception_source: 'nextjs.global_error',
                })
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
