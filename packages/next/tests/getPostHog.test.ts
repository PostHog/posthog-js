import { isUndefined } from '@posthog/core'
// Mock posthog-node
const {
    mockCapture,
    mockIdentify,
    mockIsFeatureEnabled,
    mockGetFeatureFlag,
    mockGetFeatureFlagPayload,
    mockGetAllFlags,
    mockGetAllFlagsAndPayloads,
    mockShutdown,
    mockEnterContext,
    mockWithContext,
    mockGetOrCreateNodeClient,
} = vi.hoisted(() => {
    const mockCapture = vi.fn()
    const mockIdentify = vi.fn()
    const mockIsFeatureEnabled = vi.fn()
    const mockGetFeatureFlag = vi.fn()
    const mockGetFeatureFlagPayload = vi.fn()
    const mockGetAllFlags = vi.fn()
    const mockGetAllFlagsAndPayloads = vi.fn()
    const mockShutdown = vi.fn()
    const mockEnterContext = vi.fn()
    const mockWithContext = vi.fn((_, fn) => fn())
    const mockGetOrCreateNodeClient = vi.fn().mockImplementation(() => ({
        capture: mockCapture,
        identify: mockIdentify,
        isFeatureEnabled: mockIsFeatureEnabled,
        getFeatureFlag: mockGetFeatureFlag,
        getFeatureFlagPayload: mockGetFeatureFlagPayload,
        getAllFlags: mockGetAllFlags,
        getAllFlagsAndPayloads: mockGetAllFlagsAndPayloads,
        shutdown: mockShutdown,
        enterContext: mockEnterContext,
        withContext: mockWithContext,
    }))
    return {
        mockCapture,
        mockIdentify,
        mockIsFeatureEnabled,
        mockGetFeatureFlag,
        mockGetFeatureFlagPayload,
        mockGetAllFlags,
        mockGetAllFlagsAndPayloads,
        mockShutdown,
        mockEnterContext,
        mockWithContext,
        mockGetOrCreateNodeClient,
    }
})

vi.mock('posthog-node', async (importOriginal) => {
    const actual = await importOriginal<typeof import('posthog-node')>()
    return {
        ...actual,
        PostHog: vi.fn().mockImplementation(() => ({
            capture: mockCapture,
            identify: mockIdentify,
            isFeatureEnabled: mockIsFeatureEnabled,
            getFeatureFlag: mockGetFeatureFlag,
            getFeatureFlagPayload: mockGetFeatureFlagPayload,
            getAllFlags: mockGetAllFlags,
            getAllFlagsAndPayloads: mockGetAllFlagsAndPayloads,
            shutdown: mockShutdown,
            enterContext: mockEnterContext,
            withContext: mockWithContext,
        })),
    }
})

// Mock next/headers cookies()
function createMockCookies(entries: Record<string, string>) {
    return {
        get: vi.fn((name: string) => {
            const value = entries[name]
            return isUndefined(value) ? undefined : { name, value }
        }),
        getAll: vi.fn(() => Object.entries(entries).map(([name, value]) => ({ name, value }))),
        has: vi.fn((name: string) => name in entries),
    }
}

function createMockHeaders(entries: Record<string, string>) {
    return {
        get: vi.fn((name: string) => entries[name.toLowerCase()] ?? null),
    }
}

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

// Mock clientCache.node to avoid cross-test cache pollution
vi.mock('../src/server/clientCache.node', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../src/server/clientCache.node')>()
    return {
        ...actual,
        getOrCreateNodeClient: (...args: unknown[]) => mockGetOrCreateNodeClient(...args),
    }
})

import { createPostHog } from '../src/server/createPostHog'
import { cookies, headers } from 'next/headers.js'

describe('createPostHog().getPostHog', () => {
    const originalEnv = process.env

    beforeEach(() => {
        vi.clearAllMocks()
        process.env = { ...originalEnv }
        process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = 'phc_env_key'
        delete process.env.NEXT_PUBLIC_POSTHOG_KEY

        // Reset to empty cookies and headers by default
        const emptyCookies = createMockCookies({})
        ;(cookies as vi.Mock).mockResolvedValue(emptyCookies)
        const emptyHeaders = createMockHeaders({})
        ;(headers as vi.Mock).mockResolvedValue(emptyHeaders)
    })

    afterAll(() => {
        process.env = originalEnv
    })

    it('returns an IPostHog instance', async () => {
        const client = await createPostHog({ projectToken: 'phc_test123' }).getPostHog()

        expect(client).toBeDefined()
        expect(typeof client.capture).toBe('function')
        expect(typeof client.isFeatureEnabled).toBe('function')
    })

    it('wraps method calls with withContext using cookie identity', async () => {
        const cookieStore = createMockCookies({
            ph_phc_test123_posthog: JSON.stringify({
                distinct_id: 'user_abc',
                $device_id: 'device_xyz',
                $sesid: [1708700000000, 'session-123', 1708700000000],
            }),
        })
        ;(cookies as vi.Mock).mockResolvedValue(cookieStore)

        const client = await createPostHog({ projectToken: 'phc_test123' }).getPostHog()
        client.capture({ distinctId: 'user_abc', event: 'test_event' })

        expect(mockWithContext).toHaveBeenCalledWith(
            {
                distinctId: 'user_abc',
                sessionId: 'session-123',
                properties: { $session_id: 'session-123', $device_id: 'device_xyz' },
            },
            expect.any(Function)
        )
        expect(mockCapture).toHaveBeenCalledWith({ distinctId: 'user_abc', event: 'test_event' })
    })

    it('wraps method calls with withContext with undefined identity when no cookie exists', async () => {
        const cookieStore = createMockCookies({})
        ;(cookies as vi.Mock).mockResolvedValue(cookieStore)

        const client = await createPostHog({ projectToken: 'phc_test123' }).getPostHog()
        client.capture({ distinctId: 'anon', event: 'test_event' })

        expect(mockWithContext).toHaveBeenCalledWith(
            {
                distinctId: undefined,
                sessionId: undefined,
                properties: undefined,
            },
            expect.any(Function)
        )
    })

    it('uses explicit projectToken over env var', async () => {
        process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = 'phc_env_key'
        delete process.env.NEXT_PUBLIC_POSTHOG_KEY

        await createPostHog({ projectToken: 'phc_explicit_key' }).getPostHog()

        expect(mockGetOrCreateNodeClient).toHaveBeenCalledWith('phc_explicit_key', undefined, {
            callerLabel: 'createPostHog',
        })
    })

    it('falls back to NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN env var when no projectToken provided', async () => {
        process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = 'phc_env_key'
        delete process.env.NEXT_PUBLIC_POSTHOG_KEY

        await createPostHog().getPostHog()

        expect(mockGetOrCreateNodeClient).toHaveBeenCalledWith('phc_env_key', undefined, {
            callerLabel: 'createPostHog',
        })
    })

    it('warns and returns a disabled client when no projectToken provided and env var missing', async () => {
        delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation()

        const client = await createPostHog().getPostHog()

        expect(client).toBeDefined()
        expect(mockGetOrCreateNodeClient).toHaveBeenCalledWith('', undefined, {
            callerLabel: 'createPostHog',
        })
        expect(cookies).not.toHaveBeenCalled()
        expect(headers).not.toHaveBeenCalled()
        expect(warnSpy).toHaveBeenCalledWith(
            '[PostHog Next.js] projectToken is required — set NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN or pass projectToken. PostHog will not be initialized'
        )
        warnSpy.mockRestore()
    })

    it('passes host from options to getOrCreateNodeClient', async () => {
        await createPostHog({
            projectToken: 'phc_test123',
            options: { host: 'https://custom.posthog.com' },
        }).getPostHog()

        expect(mockGetOrCreateNodeClient).toHaveBeenCalledWith(
            'phc_test123',
            {
                host: 'https://custom.posthog.com',
            },
            { callerLabel: 'createPostHog' }
        )
    })

    it('omits host when not explicitly passed so clientCache inherits registered or default host', async () => {
        await createPostHog({ projectToken: 'phc_test123' }).getPostHog()

        expect(mockGetOrCreateNodeClient).toHaveBeenCalledWith('phc_test123', undefined, {
            callerLabel: 'createPostHog',
        })
    })

    it('trims projectToken and host before creating the node client', async () => {
        await createPostHog({
            projectToken: '  phc_test123\n',
            options: { host: '  https://custom.posthog.com/\t ' },
        }).getPostHog()

        expect(mockGetOrCreateNodeClient).toHaveBeenCalledWith(
            'phc_test123',
            {
                host: 'https://custom.posthog.com/',
            },
            { callerLabel: 'createPostHog' }
        )
    })

    it('defers NEXT_PUBLIC_POSTHOG_HOST fallback to clientCache when host is omitted from options', async () => {
        process.env.NEXT_PUBLIC_POSTHOG_HOST = 'https://env-host.posthog.com'

        await createPostHog({ projectToken: 'phc_test123' }).getPostHog()

        expect(mockGetOrCreateNodeClient).toHaveBeenCalledWith('phc_test123', undefined, {
            callerLabel: 'createPostHog',
        })

        delete process.env.NEXT_PUBLIC_POSTHOG_HOST
    })

    it('wraps method calls with withContext with just distinctId when cookie has no session or device', async () => {
        const cookieStore = createMockCookies({
            ph_phc_test123_posthog: JSON.stringify({
                distinct_id: 'user_abc',
            }),
        })
        ;(cookies as vi.Mock).mockResolvedValue(cookieStore)

        const client = await createPostHog({ projectToken: 'phc_test123' }).getPostHog()
        client.capture({ distinctId: 'user_abc', event: 'test_event' })

        expect(mockWithContext).toHaveBeenCalledWith(
            {
                distinctId: 'user_abc',
                sessionId: undefined,
                properties: undefined,
            },
            expect.any(Function)
        )
    })

    describe('tracing headers', () => {
        it('uses tracing headers when present and no cookie exists', async () => {
            const cookieStore = createMockCookies({})
            ;(cookies as vi.Mock).mockResolvedValue(cookieStore)
            const headerStore = createMockHeaders({
                'x-posthog-session-id': 'header-session-456',
                'x-posthog-distinct-id': 'header-user-789',
                'x-posthog-window-id': 'window-abc',
            })
            ;(headers as vi.Mock).mockResolvedValue(headerStore)

            const client = await createPostHog({ projectToken: 'phc_test123' }).getPostHog()
            client.capture({ distinctId: 'header-user-789', event: 'test_event' })

            expect(mockWithContext).toHaveBeenCalledWith(
                {
                    distinctId: 'header-user-789',
                    sessionId: 'header-session-456',
                    properties: {
                        $session_id: 'header-session-456',
                        $window_id: 'window-abc',
                    },
                },
                expect.any(Function)
            )
        })

        it('tracing headers override cookie values for distinctId and sessionId', async () => {
            const cookieStore = createMockCookies({
                ph_phc_test123_posthog: JSON.stringify({
                    distinct_id: 'cookie-user',
                    $device_id: 'device_xyz',
                    $sesid: [1708700000000, 'cookie-session', 1708700000000],
                }),
            })
            ;(cookies as vi.Mock).mockResolvedValue(cookieStore)
            const headerStore = createMockHeaders({
                'x-posthog-session-id': 'header-session',
                'x-posthog-distinct-id': 'header-user',
            })
            ;(headers as vi.Mock).mockResolvedValue(headerStore)

            const client = await createPostHog({ projectToken: 'phc_test123' }).getPostHog()
            client.capture({ distinctId: 'header-user', event: 'test_event' })

            expect(mockWithContext).toHaveBeenCalledWith(
                {
                    distinctId: 'header-user',
                    sessionId: 'header-session',
                    properties: {
                        $session_id: 'header-session',
                        $device_id: 'device_xyz',
                    },
                },
                expect.any(Function)
            )
        })

        it('falls back to cookie values when tracing headers are absent', async () => {
            const cookieStore = createMockCookies({
                ph_phc_test123_posthog: JSON.stringify({
                    distinct_id: 'cookie-user',
                    $device_id: 'device_xyz',
                    $sesid: [1708700000000, 'cookie-session', 1708700000000],
                }),
            })
            ;(cookies as vi.Mock).mockResolvedValue(cookieStore)
            const headerStore = createMockHeaders({})
            ;(headers as vi.Mock).mockResolvedValue(headerStore)

            const client = await createPostHog({ projectToken: 'phc_test123' }).getPostHog()
            client.capture({ distinctId: 'cookie-user', event: 'test_event' })

            expect(mockWithContext).toHaveBeenCalledWith(
                {
                    distinctId: 'cookie-user',
                    sessionId: 'cookie-session',
                    properties: {
                        $session_id: 'cookie-session',
                        $device_id: 'device_xyz',
                    },
                },
                expect.any(Function)
            )
        })

        it('adds $window_id from tracing headers alongside cookie properties', async () => {
            const cookieStore = createMockCookies({
                ph_phc_test123_posthog: JSON.stringify({
                    distinct_id: 'cookie-user',
                    $device_id: 'device_xyz',
                    $sesid: [1708700000000, 'cookie-session', 1708700000000],
                }),
            })
            ;(cookies as vi.Mock).mockResolvedValue(cookieStore)
            const headerStore = createMockHeaders({
                'x-posthog-window-id': 'window-123',
            })
            ;(headers as vi.Mock).mockResolvedValue(headerStore)

            const client = await createPostHog({ projectToken: 'phc_test123' }).getPostHog()
            client.capture({ distinctId: 'cookie-user', event: 'test_event' })

            expect(mockWithContext).toHaveBeenCalledWith(
                {
                    distinctId: 'cookie-user',
                    sessionId: 'cookie-session',
                    properties: {
                        $session_id: 'cookie-session',
                        $device_id: 'device_xyz',
                        $window_id: 'window-123',
                    },
                },
                expect.any(Function)
            )
        })
    })

    describe('Next.js io()', () => {
        afterEach(() => {
            nextCache.io = undefined
        })

        it('returns the client only after io() resolves', async () => {
            let releaseIO!: () => void
            nextCache.io = vi.fn(() => new Promise<void>((resolve) => (releaseIO = resolve)))
            let resolved = false

            const pending = createPostHog({ projectToken: 'phc_test123' })
                .getPostHog()
                .then((client) => {
                    resolved = true
                    return client
                })
            await vi.waitFor(() => expect(nextCache.io).toHaveBeenCalledTimes(1))
            expect(resolved).toBe(false)

            releaseIO()
            expect(typeof (await pending).capture).toBe('function')
        })
    })

    describe('consent awareness', () => {
        it('returns a request-scoped opted-out proxy that drops captures and flags when consent cookie is 0', async () => {
            const cookieStore = createMockCookies({
                ph_phc_test123_posthog: JSON.stringify({
                    distinct_id: 'user_abc',
                    $device_id: 'device_xyz',
                }),
                __ph_opt_in_out_phc_test123: '0',
            })
            ;(cookies as vi.Mock).mockResolvedValue(cookieStore)

            const client = await createPostHog({ projectToken: 'phc_test123' }).getPostHog()
            expect(client).toBeDefined()
            expect((client as any).optedOut).toBe(true)
            client.capture({ distinctId: 'user_abc', event: 'test_event' })
            expect(await client.getFeatureFlag('flag-a')).toBeUndefined()
            expect(await client.getAllFlags()).toEqual({})
            expect(await client.getAllFlagsAndPayloads()).toEqual({ featureFlags: {}, featureFlagPayloads: {} })
            const evaluated = await client.evaluateFlags()
            expect(evaluated.isEnabled('flag-a')).toBe(false)
            expect(evaluated.getFlag('flag-a')).toBeUndefined()
            expect(evaluated.onlyAccessed().keys).toEqual([])
            const span = client.startSpan('opted-out-span')
            expect(span.traceparent()).toBeNull()
            expect(span.tracestate()).toBeNull()
            expect(span.recordException(new Error('ignored'))).toBe(span)
            expect(client.getActiveSpan()).toBeNull()
            expect(client.getContext()).toBeUndefined()
            expect(mockCapture).not.toHaveBeenCalled()
            expect(mockGetFeatureFlag).not.toHaveBeenCalled()
            expect(mockGetAllFlags).not.toHaveBeenCalled()
            expect(mockGetAllFlagsAndPayloads).not.toHaveBeenCalled()
            expect(mockWithContext).not.toHaveBeenCalled()
        })

        it('returns an opted-out proxy when the raw Cookie header has conflicting duplicate consent cookies in either order', async () => {
            const phCookie = encodeURIComponent(JSON.stringify({ distinct_id: 'user_abc' }))
            for (const [consentCookies, lastConsentValue] of [
                ['__ph_opt_in_out_phc_test123=0; __ph_opt_in_out_phc_test123=1', '1'],
                ['__ph_opt_in_out_phc_test123=1; __ph_opt_in_out_phc_test123=0', '0'],
            ] as const) {
                // Simulate Next.js collapsing duplicates last-wins in cookies()
                ;(cookies as vi.Mock).mockResolvedValue(
                    createMockCookies({
                        ph_phc_test123_posthog: JSON.stringify({ distinct_id: 'user_abc' }),
                        __ph_opt_in_out_phc_test123: lastConsentValue,
                    })
                )
                ;(headers as vi.Mock).mockResolvedValue(
                    createMockHeaders({
                        cookie: `ph_phc_test123_posthog=${phCookie}; ${consentCookies}`,
                    })
                )

                const client = await createPostHog({ projectToken: 'phc_test123' }).getPostHog()
                expect((client as any).optedOut).toBe(true)
                client.capture({ distinctId: 'user_abc', event: 'should_not_send' })
                expect(mockCapture).not.toHaveBeenCalled()
                expect(mockWithContext).not.toHaveBeenCalled()
            }
        })

        it('honors in-request cookie mutations on cookies() over stale incoming Cookie header values', async () => {
            // 1. Incoming header had opt-out '0', but a Server Action/Route Handler opted in via cookies().set(..., '1')
            ;(cookies as vi.Mock).mockResolvedValue(
                createMockCookies({
                    ph_phc_test123_posthog: JSON.stringify({ distinct_id: 'user_abc' }),
                    __ph_opt_in_out_phc_test123: '1',
                })
            )
            ;(headers as vi.Mock).mockResolvedValue(
                createMockHeaders({
                    cookie: `ph_phc_test123_posthog=${encodeURIComponent(JSON.stringify({ distinct_id: 'user_abc' }))}; __ph_opt_in_out_phc_test123=0`,
                })
            )

            const optedInClient = await createPostHog({ projectToken: 'phc_test123' }).getPostHog()
            expect((optedInClient as any).optedOut).toBeUndefined()
            optedInClient.capture({ event: 'after_opt_in' })
            expect(mockWithContext).toHaveBeenCalledWith(
                expect.objectContaining({ distinctId: 'user_abc' }),
                expect.any(Function)
            )

            // 2. Incoming header had corrupt identity cookie, and middleware replaced it via x-middleware-set-cookie
            mockWithContext.mockClear()
            ;(cookies as vi.Mock).mockResolvedValue(
                createMockCookies({
                    ph_phc_test123_posthog: JSON.stringify({
                        distinct_id: 'recovered_user',
                        $device_id: 'recovered_dev',
                    }),
                })
            )
            ;(headers as vi.Mock).mockResolvedValue(
                createMockHeaders({
                    cookie: 'ph_phc_test123_posthog=not-valid-json',
                })
            )

            const recoveredClient = await createPostHog({ projectToken: 'phc_test123' }).getPostHog()
            recoveredClient.capture({ event: 'after_recovery' })
            expect(mockWithContext).toHaveBeenCalledWith(
                expect.objectContaining({
                    distinctId: 'recovered_user',
                    properties: { $device_id: 'recovered_dev' },
                }),
                expect.any(Function)
            )

            // 3. Incoming header had opt-out '0', and a Server Action deleted it via cookies().delete(...)
            mockWithContext.mockClear()
            ;(cookies as vi.Mock).mockResolvedValue(
                createMockCookies({
                    ph_phc_test123_posthog: JSON.stringify({ distinct_id: 'user_abc' }),
                })
            )
            ;(headers as vi.Mock).mockResolvedValue(
                createMockHeaders({
                    cookie: `ph_phc_test123_posthog=${encodeURIComponent(JSON.stringify({ distinct_id: 'user_abc' }))}; __ph_opt_in_out_phc_test123=0`,
                })
            )

            const afterDeleteClient = await createPostHog({ projectToken: 'phc_test123' }).getPostHog()
            expect((afterDeleteClient as any).optedOut).toBeUndefined()
            afterDeleteClient.capture({ event: 'after_delete' })
            expect(mockWithContext).toHaveBeenCalledWith(
                expect.objectContaining({ distinctId: 'user_abc' }),
                expect.any(Function)
            )
        })

        it('still fails closed when trailing malformed consent segments cause Next.js RequestCookies to differ from cookieStoreFromHeader', async () => {
            const phCookie = encodeURIComponent(JSON.stringify({ distinct_id: 'user_abc' }))
            for (const [consentCookies, nextCollapsedValue] of [
                // @edge-runtime/cookies parses a bare token without '=' as 'true'
                ['__ph_opt_in_out_phc_test123=0; __ph_opt_in_out_phc_test123', 'true'],
                // @edge-runtime/cookies skips pairs whose decodeURIComponent throws and keeps the prior '1'
                ['__ph_opt_in_out_phc_test123=0; __ph_opt_in_out_phc_test123=1; __ph_opt_in_out_phc_test123=%gg', '1'],
            ] as const) {
                ;(cookies as vi.Mock).mockResolvedValue(
                    createMockCookies({
                        ph_phc_test123_posthog: JSON.stringify({ distinct_id: 'user_abc' }),
                        __ph_opt_in_out_phc_test123: nextCollapsedValue,
                    })
                )
                ;(headers as vi.Mock).mockResolvedValue(
                    createMockHeaders({
                        cookie: `ph_phc_test123_posthog=${phCookie}; ${consentCookies}`,
                    })
                )

                const client = await createPostHog({ projectToken: 'phc_test123' }).getPostHog()
                expect((client as any).optedOut).toBe(true)
                client.capture({ distinctId: 'user_abc', event: 'should_not_send' })
                expect(mockCapture).not.toHaveBeenCalled()
                expect(mockWithContext).not.toHaveBeenCalled()
            }
        })

        it('uses the first duplicate identity cookie from the raw Cookie header and falls back to cookies() for middleware-seeded cookies', async () => {
            const first = encodeURIComponent(JSON.stringify({ distinct_id: 'first_user', $device_id: 'first_device' }))
            const second = encodeURIComponent(
                JSON.stringify({ distinct_id: 'second_user', $device_id: 'second_device' })
            )
            ;(cookies as vi.Mock).mockResolvedValue(
                createMockCookies({
                    ph_phc_test123_posthog: JSON.stringify({ distinct_id: 'second_user', $device_id: 'second_device' }),
                })
            )
            ;(headers as vi.Mock).mockResolvedValue(
                createMockHeaders({
                    cookie: `ph_phc_test123_posthog=${first}; ph_phc_test123_posthog=${second}`,
                })
            )

            const client = await createPostHog({ projectToken: 'phc_test123' }).getPostHog()
            client.capture({ event: 'test_event' })
            expect(mockWithContext).toHaveBeenCalledWith(
                expect.objectContaining({ distinctId: 'first_user', properties: { $device_id: 'first_device' } }),
                expect.any(Function)
            )

            mockWithContext.mockClear()
            // Incoming header has unrelated cookies only; middleware seeded the PostHog cookie into cookies()
            ;(cookies as vi.Mock).mockResolvedValue(
                createMockCookies({
                    ph_phc_test123_posthog: JSON.stringify({ distinct_id: 'seeded_user', $device_id: 'seeded_device' }),
                })
            )
            ;(headers as vi.Mock).mockResolvedValue(createMockHeaders({ cookie: 'theme=dark' }))

            const seededClient = await createPostHog({ projectToken: 'phc_test123' }).getPostHog()
            seededClient.capture({ event: 'test_event' })
            expect(mockWithContext).toHaveBeenCalledWith(
                expect.objectContaining({ distinctId: 'seeded_user', properties: { $device_id: 'seeded_device' } }),
                expect.any(Function)
            )
        })

        it('evaluates flags for explicit distinctId on opted-out proxy without sending $feature_flag_called events', async () => {
            const { createOptedOutPostHogProxy } = await import('../src/server/getPostHog')
            const { PostHog } = await vi.importActual<typeof import('posthog-node')>('posthog-node')
            const capturedEvents: Array<Record<string, unknown>> = []
            const flagsResponse = {
                flags: {
                    'kill-switch': {
                        key: 'kill-switch',
                        enabled: true,
                        metadata: { id: 1, version: 1, payload: JSON.stringify({ limit: 10 }) },
                    },
                    'variant-flag': {
                        key: 'variant-flag',
                        enabled: true,
                        variant: 'control',
                        metadata: { id: 2, version: 1 },
                    },
                },
                requestId: 'req-opted-out-test',
            }
            const singleton = new PostHog('phc_test123', {
                host: 'https://us.i.posthog.com',
                disableCompression: true,
                fetch: async (url) => {
                    const body = url.includes('/flags') ? flagsResponse : { status: 1 }
                    return {
                        status: 200,
                        text: async () => JSON.stringify(body),
                        json: async () => body,
                    }
                },
            })
            singleton.on('capture', (event) => capturedEvents.push(event as Record<string, unknown>))

            try {
                const optedOut = createOptedOutPostHogProxy(singleton)

                expect(await optedOut.isFeatureEnabled('kill-switch', 'user-1', { sendFeatureFlagEvents: true })).toBe(
                    true
                )
                expect(await optedOut.getFeatureFlag('variant-flag', 'user-1', { sendFeatureFlagEvents: true })).toBe(
                    'control'
                )
                expect(await optedOut.getFeatureFlagPayload('kill-switch', 'user-1')).toEqual({ limit: 10 })
                expect(
                    await optedOut.getFeatureFlagResult('kill-switch', 'user-1', { sendFeatureFlagEvents: true })
                ).toMatchObject({ enabled: true, payload: { limit: 10 } })
                expect(await optedOut.getAllFlags('user-1')).toEqual({
                    'kill-switch': true,
                    'variant-flag': 'control',
                })
                expect(await optedOut.getAllFlagsAndPayloads('user-1')).toMatchObject({
                    featureFlags: { 'kill-switch': true, 'variant-flag': 'control' },
                    featureFlagPayloads: { 'kill-switch': { limit: 10 } },
                })

                const evaluated = await optedOut.evaluateFlags('user-1')
                expect(evaluated.isEnabled('kill-switch', { sendFeatureFlagEvents: true })).toBe(true)
                expect(evaluated.getFlag('variant-flag', { sendFeatureFlagEvents: true })).toBe('control')
                expect(evaluated.getFlagPayload('kill-switch')).toEqual({ limit: 10 })
                expect(evaluated.only(['kill-switch']).isEnabled('kill-switch', { sendFeatureFlagEvents: true })).toBe(
                    true
                )
                expect(evaluated.onlyAccessed().isEnabled('kill-switch', { sendFeatureFlagEvents: true })).toBe(true)

                // Even inside an ambient outer context, calls without an explicit distinctId return empty
                await singleton.withContext({ distinctId: 'ambient-user' }, async () => {
                    expect(await optedOut.getFeatureFlagResult('kill-switch')).toBeUndefined()
                    expect(await optedOut.getAllFlags()).toEqual({})
                    const empty = await optedOut.evaluateFlags()
                    expect(empty.keys).toEqual([])
                })

                await singleton.flush()
                expect(capturedEvents).toEqual([])

                // Control: the unwrapped singleton emits $feature_flag_called for the same remote flags
                expect(await singleton.isFeatureEnabled('kill-switch', 'user-1', { sendFeatureFlagEvents: true })).toBe(
                    true
                )
                await singleton.flush()
                expect(capturedEvents.some((e) => e.event === '$feature_flag_called')).toBe(true)
            } finally {
                await singleton.shutdown()
            }
        })

        it('preserves inbound traceparent/tracestate pass-through on opted-out proxies without recording', async () => {
            const { createOptedOutPostHogProxy } = await import('../src/server/getPostHog')
            const singletonStartSpan = vi.fn()
            const singletonWithSpan = vi.fn()
            const singletonOn = vi.fn()
            const singletonSetPersistedProperty = vi.fn()
            const optedOut = createOptedOutPostHogProxy({
                startSpan: singletonStartSpan,
                withSpan: singletonWithSpan,
                on: singletonOn,
                setPersistedProperty: singletonSetPersistedProperty,
            } as any)

            expect((optedOut as any).optedOut).toBe(true)
            const unsubscribe = (optedOut as any).on('capture', vi.fn())
            expect(typeof unsubscribe).toBe('function')
            expect(() => unsubscribe()).not.toThrow()
            ;(optedOut as any).setPersistedProperty('leaked', 'value')
            expect(singletonOn).not.toHaveBeenCalled()
            expect(singletonSetPersistedProperty).not.toHaveBeenCalled()

            const inbound = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'
            const started = optedOut.startSpan('proxied', { parent: inbound, tracestate: 'vendor=abc' })
            expect(started.traceparent()).toBe(inbound)
            expect(started.tracestate()).toBe('vendor=abc')
            started.end()

            const noParent = optedOut.startSpan('no-parent')
            expect(noParent.traceparent()).toBeNull()
            expect(noParent.tracestate()).toBeNull()

            let seenActiveInside: ReturnType<typeof optedOut.getActiveSpan> = null
            const result = await optedOut.withSpan(
                'outer',
                { parent: inbound, tracestate: 'vendor=abc' },
                async (outerSpan) => {
                    await Promise.resolve()
                    seenActiveInside = optedOut.getActiveSpan()
                    expect(seenActiveInside).toBe(outerSpan)
                    expect(seenActiveInside?.traceparent()).toBe(inbound)
                    expect(seenActiveInside?.tracestate()).toBe('vendor=abc')
                    return optedOut.withSpan('inner', async (innerSpan) => {
                        await Promise.resolve()
                        return innerSpan.traceparent()
                    })
                }
            )
            expect(result).toBe(inbound)
            expect(optedOut.getActiveSpan()).toBeNull()

            const noParentActive = optedOut.withSpan('unparented', (span) => ({
                traceparent: span.traceparent(),
                active: optedOut.getActiveSpan(),
            }))
            expect(noParentActive).toEqual({ traceparent: null, active: null })

            // Concurrent opted-out proxies isolate pass-through spans across async boundaries
            const secondOptedOut = createOptedOutPostHogProxy({
                startSpan: singletonStartSpan,
                withSpan: singletonWithSpan,
            } as any)
            const inboundB = '00-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbb-01'
            const [concurrentA, concurrentB] = await Promise.all([
                optedOut.withSpan('req-a', { parent: inbound }, async () => {
                    await new Promise((r) => setTimeout(r, 10))
                    return optedOut.getActiveSpan()?.traceparent()
                }),
                secondOptedOut.withSpan('req-b', { parent: inboundB }, async () => {
                    await new Promise((r) => setTimeout(r, 5))
                    return secondOptedOut.getActiveSpan()?.traceparent()
                }),
            ])
            expect(concurrentA).toBe(inbound)
            expect(concurrentB).toBe(inboundB)
            expect(singletonStartSpan).not.toHaveBeenCalled()
            expect(singletonWithSpan).not.toHaveBeenCalled()
        })

        it('respects consent config such as opt_out_capturing_by_default', async () => {
            const client = await createPostHog({
                projectToken: 'phc_test123',
                consent: { opt_out_capturing_by_default: true },
            }).getPostHog()

            client.capture({ event: 'should_not_send' })
            expect(mockCapture).not.toHaveBeenCalled()
            expect(mockWithContext).not.toHaveBeenCalled()
        })

        it('wraps method calls with withContext when consent cookie is 1', async () => {
            const cookieStore = createMockCookies({
                ph_phc_test123_posthog: JSON.stringify({
                    distinct_id: 'user_abc',
                    $device_id: 'device_xyz',
                }),
                __ph_opt_in_out_phc_test123: '1',
            })
            ;(cookies as vi.Mock).mockResolvedValue(cookieStore)

            const client = await createPostHog({ projectToken: 'phc_test123' }).getPostHog()
            client.capture({ distinctId: 'user_abc', event: 'test_event' })

            expect(mockWithContext).toHaveBeenCalledWith(
                expect.objectContaining({ distinctId: 'user_abc' }),
                expect.any(Function)
            )
        })
    })

    describe('request-scoped proxy isolation', () => {
        it('ignores singleton mutator methods on request-scoped clients', async () => {
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation()
            const mockOn = vi.fn()
            const mockSetPersistedProperty = vi.fn()
            mockGetOrCreateNodeClient.mockImplementationOnce(() => ({
                capture: mockCapture,
                identify: mockIdentify,
                isFeatureEnabled: mockIsFeatureEnabled,
                getFeatureFlag: mockGetFeatureFlag,
                getFeatureFlagPayload: mockGetFeatureFlagPayload,
                getAllFlags: mockGetAllFlags,
                getAllFlagsAndPayloads: mockGetAllFlagsAndPayloads,
                shutdown: mockShutdown,
                enterContext: mockEnterContext,
                withContext: mockWithContext,
                on: mockOn,
                setPersistedProperty: mockSetPersistedProperty,
            }))
            const cookieStore = createMockCookies({
                ph_phc_test123_posthog: JSON.stringify({ distinct_id: 'user_abc' }),
            })
            ;(cookies as vi.Mock).mockResolvedValue(cookieStore)

            try {
                const client = await createPostHog({ projectToken: 'phc_test123' }).getPostHog()
                await expect(client.shutdown()).resolves.toBeUndefined()
                await expect((client as any).optOut()).resolves.toBeUndefined()
                await expect((client as any).register({ leaked: true })).resolves.toBeUndefined()
                client.overrideFeatureFlags(['flag-a'])
                ;(client as any).setPersistedProperty('leaked', 'value')
                const unsubscribe = (client as any).on('capture', vi.fn())
                expect(typeof unsubscribe).toBe('function')
                expect(() => unsubscribe()).not.toThrow()

                expect(mockShutdown).not.toHaveBeenCalled()
                expect(mockOn).not.toHaveBeenCalled()
                expect(mockSetPersistedProperty).not.toHaveBeenCalled()
                expect(warnSpy).toHaveBeenCalledTimes(6)
            } finally {
                warnSpy.mockRestore()
            }
        })

        function createFakeContextTarget() {
            const contextStack: Array<Record<string, any>> = []
            const observed: Array<Record<string, any> | undefined> = []

            const target = {
                getContext: () => contextStack[contextStack.length - 1],
                withContext: (data: Record<string, any>, fn: () => unknown, options?: { fresh?: boolean }) => {
                    const prev = options?.fresh ? undefined : contextStack[contextStack.length - 1]
                    const next = {
                        distinctId: data.distinctId ?? prev?.distinctId,
                        sessionId: data.sessionId ?? prev?.sessionId,
                        properties: { ...(prev?.properties ?? {}), ...(data.properties ?? {}) },
                    }
                    contextStack.push(next)
                    try {
                        return fn()
                    } finally {
                        contextStack.pop()
                    }
                },
                capture: () => {
                    observed.push(contextStack[contextStack.length - 1])
                },
            } as any

            return { target, observed }
        }

        it('preserves explicit multi-level nested withContext overrides instead of clobbering them', async () => {
            const { withRequestContext } = await import('../src/server/getPostHog')
            const { target, observed } = createFakeContextTarget()

            const scoped = withRequestContext(target, {
                distinctId: 'cookie-user',
                sessionId: 'req-session',
                properties: { $session_id: 'req-session', source: 'request' },
            })

            scoped.withContext({ distinctId: 'override-user', properties: { role: 'admin' } }, () => {
                scoped.withContext({ properties: { step: 2 } }, () => {
                    scoped.capture({ event: 'admin_action' })
                })
            })

            expect(observed).toEqual([
                {
                    distinctId: 'override-user',
                    sessionId: 'req-session',
                    properties: { $session_id: 'req-session', source: 'request', role: 'admin', step: 2 },
                },
            ])
        })

        it('still applies request contextData inside an unrelated outer target.withContext()', async () => {
            const { withRequestContext } = await import('../src/server/getPostHog')
            const { target, observed } = createFakeContextTarget()

            const scoped = withRequestContext(target, {
                distinctId: 'cookie-user',
                sessionId: 'req-session',
                properties: { $session_id: 'req-session' },
            })

            target.withContext({ properties: { request_id: 'req-123' } }, () => {
                scoped.capture({ event: 'inner_event' })
            })

            expect(observed).toEqual([
                {
                    distinctId: 'cookie-user',
                    sessionId: 'req-session',
                    properties: { request_id: 'req-123', $session_id: 'req-session' },
                },
            ])
        })

        it('preserves fresh context without re-applying request contextData', async () => {
            const { withRequestContext } = await import('../src/server/getPostHog')
            const { target, observed } = createFakeContextTarget()

            const scoped = withRequestContext(target, {
                distinctId: 'cookie-user',
                sessionId: 'req-session',
                properties: { $session_id: 'req-session', source: 'request' },
            })

            scoped.withContext(
                { distinctId: 'fresh' },
                () => {
                    scoped.capture({ event: 'fresh_event' })
                },
                { fresh: true }
            )

            expect(observed).toEqual([
                {
                    distinctId: 'fresh',
                    sessionId: undefined,
                    properties: {},
                },
            ])
        })

        it('does not leak per-request context or opt-out state through lazy singleton getters like logger', async () => {
            const { createOptedOutPostHogProxy, withRequestContext } = await import('../src/server/getPostHog')
            const logged: Array<{ body: string; distinctId?: string }> = []
            let activeContext: { distinctId?: string } | undefined

            class FakeClient {
                private _logger?: { info: (body: string) => void }
                getContext() {
                    return activeContext
                }
                withContext<T>(data: { distinctId?: string }, fn: () => T): T {
                    const prev = activeContext
                    activeContext = { distinctId: data.distinctId ?? prev?.distinctId }
                    try {
                        return fn()
                    } finally {
                        activeContext = prev
                    }
                }
                captureLog({ body }: { body: string }) {
                    logged.push({ body, distinctId: activeContext?.distinctId })
                }
                get logger() {
                    if (!this._logger) {
                        this._logger = { info: (body: string) => this.captureLog({ body }) }
                    }
                    return this._logger
                }
            }

            const singleton = new FakeClient() as any
            const optedOut = createOptedOutPostHogProxy(singleton)
            const req1 = withRequestContext(singleton, { distinctId: 'user-1' })
            const req2 = withRequestContext(singleton, { distinctId: 'user-2' })

            // Accessing logger on opted-out first must neither log nor poison the singleton
            ;(optedOut as any).logger.info('dropped')
            // Accessing logger on req1 must not bind req2 to user-1
            ;(req1 as any).logger.info('from-req1')
            ;(req2 as any).logger.info('from-req2')

            expect(logged).toEqual([
                { body: 'from-req1', distinctId: 'user-1' },
                { body: 'from-req2', distinctId: 'user-2' },
            ])
        })
    })
})
