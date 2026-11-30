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

vi.mock('posthog-node', () => ({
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
}))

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

// Mock clientCache.node to avoid cross-test cache pollution
vi.mock('../src/server/clientCache.node', () => ({
    getOrCreateNodeClient: (...args: unknown[]) => mockGetOrCreateNodeClient(...args),
}))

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

        expect(mockGetOrCreateNodeClient).toHaveBeenCalledWith('phc_explicit_key', {
            host: 'https://us.i.posthog.com',
        })
    })

    it('falls back to NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN env var when no projectToken provided', async () => {
        process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = 'phc_env_key'
        delete process.env.NEXT_PUBLIC_POSTHOG_KEY

        await createPostHog().getPostHog()

        expect(mockGetOrCreateNodeClient).toHaveBeenCalledWith('phc_env_key', {
            host: 'https://us.i.posthog.com',
        })
    })

    it('warns and returns a disabled client when no projectToken provided and env var missing', async () => {
        delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation()

        const client = await createPostHog().getPostHog()

        expect(client).toBeDefined()
        expect(mockGetOrCreateNodeClient).toHaveBeenCalledWith('', {
            host: 'https://us.i.posthog.com',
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

        expect(mockGetOrCreateNodeClient).toHaveBeenCalledWith('phc_test123', {
            host: 'https://custom.posthog.com',
        })
    })

    it('defaults host when it is omitted', async () => {
        await createPostHog({ projectToken: 'phc_test123' }).getPostHog()

        expect(mockGetOrCreateNodeClient).toHaveBeenCalledWith('phc_test123', {
            host: 'https://us.i.posthog.com',
        })
    })

    it('trims projectToken and host before creating the node client', async () => {
        await createPostHog({
            projectToken: '  phc_test123\n',
            options: { host: '  https://custom.posthog.com/\t ' },
        }).getPostHog()

        expect(mockGetOrCreateNodeClient).toHaveBeenCalledWith('phc_test123', {
            host: 'https://custom.posthog.com/',
        })
    })

    it('reads host from NEXT_PUBLIC_POSTHOG_HOST env var when not in options', async () => {
        process.env.NEXT_PUBLIC_POSTHOG_HOST = 'https://env-host.posthog.com'

        await createPostHog({ projectToken: 'phc_test123' }).getPostHog()

        expect(mockGetOrCreateNodeClient).toHaveBeenCalledWith('phc_test123', {
            host: 'https://env-host.posthog.com',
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

    describe('consent awareness', () => {
        it('returns the client directly without proxy when consent cookie is 0', async () => {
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
            // When opted out, methods should not go through withContext
            client.capture({ distinctId: 'user_abc', event: 'test_event' })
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
})
