import { PostHog } from 'posthog-node'
import { getServerSidePostHog } from '../src/pages/getServerSidePostHog'

vi.mock('@vercel/functions', () => ({}))

const { mockEnterContext, mockWithContext, mockGetAllFlags, mockGetAllFlagsAndPayloads } = vi.hoisted(() => ({
    mockEnterContext: vi.fn(),
    mockWithContext: vi.fn((_, fn) => fn()),
    mockGetAllFlags: vi.fn(),
    mockGetAllFlagsAndPayloads: vi.fn(),
}))

vi.mock('posthog-node', () => ({
    PostHog: vi.fn().mockImplementation(() => ({
        enterContext: mockEnterContext,
        withContext: mockWithContext,
        getAllFlags: mockGetAllFlags,
        getAllFlagsAndPayloads: mockGetAllFlagsAndPayloads,
    })),
}))

function createMockContext(cookies: Record<string, string> = {}, extraHeaders: Record<string, string> = {}) {
    return {
        req: {
            headers: {
                cookie: Object.entries(cookies)
                    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
                    .join('; '),
                ...extraHeaders,
            },
        },
        res: {},
        query: {},
        resolvedUrl: '/test',
    } as any
}

describe('getServerSidePostHog', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN
        delete process.env.NEXT_PUBLIC_POSTHOG_KEY
    })

    it('returns a posthog client', async () => {
        const ctx = createMockContext({
            ph_phc_test123_posthog: JSON.stringify({
                distinct_id: 'user_abc',
                $device_id: 'device_xyz',
            }),
        })

        const posthog = await getServerSidePostHog(ctx, 'phc_test123')
        expect(posthog).toBeDefined()
        expect(PostHog).toHaveBeenCalledWith('phc_test123', {
            host: 'https://us.i.posthog.com',
        })
    })

    it('wraps method calls with request context from cookies', async () => {
        const ctx = createMockContext({
            ph_phc_test123_posthog: JSON.stringify({
                distinct_id: 'user_abc',
                $device_id: 'device_xyz',
                $sesid: [1708700000000, 'session-123', 1708700000000],
            }),
        })

        const posthog = await getServerSidePostHog(ctx, 'phc_test123')
        posthog.getAllFlags()

        expect(mockEnterContext).not.toHaveBeenCalled()
        expect(mockWithContext).toHaveBeenCalledWith(
            {
                distinctId: 'user_abc',
                sessionId: 'session-123',
                properties: { $session_id: 'session-123', $device_id: 'device_xyz' },
            },
            expect.any(Function)
        )
        expect(mockGetAllFlags).toHaveBeenCalledWith()
    })

    it('uses the first PostHog identity cookie when duplicate identity cookies are present', async () => {
        const firstCookie = encodeURIComponent(
            JSON.stringify({
                distinct_id: 'first-user',
                $device_id: 'first-device',
                $sesid: [1708700000000, 'first-session', 1708700000000],
            })
        )
        const secondCookie = encodeURIComponent(
            JSON.stringify({
                distinct_id: 'second-user',
                $device_id: 'second-device',
                $sesid: [1708700000000, 'second-session', 1708700000000],
            })
        )
        const ctx = createMockContext(
            {},
            {
                cookie: `ph_phc_test123_posthog=${firstCookie}; ph_phc_test123_posthog=${secondCookie}`,
            }
        )

        const posthog = await getServerSidePostHog(ctx, 'phc_test123')
        posthog.getAllFlags()

        expect(mockWithContext).toHaveBeenCalledWith(
            {
                distinctId: 'first-user',
                sessionId: 'first-session',
                properties: { $session_id: 'first-session', $device_id: 'first-device' },
            },
            expect.any(Function)
        )
    })

    it('reads projectToken from NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN env when not provided', async () => {
        process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = 'phc_env_key'
        const ctx = createMockContext({
            ph_phc_env_key_posthog: JSON.stringify({
                distinct_id: 'user_abc',
                $device_id: 'device_xyz',
            }),
        })

        const posthog = await getServerSidePostHog(ctx)
        posthog.getAllFlags()

        expect(mockWithContext).toHaveBeenCalledWith(
            {
                distinctId: 'user_abc',
                properties: { $device_id: 'device_xyz' },
            },
            expect.any(Function)
        )
    })

    it('warns and returns a disabled client when no projectToken provided and env not set', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation()
        const ctx = createMockContext({})

        const posthog = await getServerSidePostHog(ctx)
        posthog.getAllFlags()

        expect(posthog).toBeDefined()
        expect(PostHog).toHaveBeenCalledWith('', {
            host: 'https://us.i.posthog.com',
        })
        expect(mockEnterContext).not.toHaveBeenCalled()
        expect(mockWithContext).not.toHaveBeenCalled()
        expect(warnSpy).toHaveBeenCalledWith(
            '[PostHog Next.js] projectToken is required — set NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN or pass projectToken. PostHog will not be initialized'
        )
        warnSpy.mockRestore()
    })

    it('trims projectToken and host before creating the node client', async () => {
        const ctx = createMockContext({})

        await getServerSidePostHog(ctx, '  phc_trim_host_test\n', { host: '  https://custom.posthog.com/\t ' })

        expect(PostHog).toHaveBeenCalledWith('phc_trim_host_test', {
            host: 'https://custom.posthog.com/',
        })
    })

    it('defaults host when it is omitted', async () => {
        const ctx = createMockContext({})

        await getServerSidePostHog(ctx, 'phc_default_host_test')

        expect(PostHog).toHaveBeenCalledWith('phc_default_host_test', {
            host: 'https://us.i.posthog.com',
        })
    })

    describe('tracing headers', () => {
        it('uses tracing headers when present and no cookie exists', async () => {
            const ctx = createMockContext(
                {},
                {
                    'x-posthog-session-id': 'header-session-456',
                    'x-posthog-distinct-id': 'header-user-789',
                    'x-posthog-window-id': 'window-abc',
                }
            )

            const posthog = await getServerSidePostHog(ctx, 'phc_test123')
            posthog.getAllFlags()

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
            const ctx = createMockContext(
                {
                    ph_phc_test123_posthog: JSON.stringify({
                        distinct_id: 'cookie-user',
                        $device_id: 'device_xyz',
                        $sesid: [1708700000000, 'cookie-session', 1708700000000],
                    }),
                },
                {
                    'x-posthog-session-id': 'header-session',
                    'x-posthog-distinct-id': 'header-user',
                }
            )

            const posthog = await getServerSidePostHog(ctx, 'phc_test123')
            posthog.getAllFlags()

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
            const ctx = createMockContext({
                ph_phc_test123_posthog: JSON.stringify({
                    distinct_id: 'cookie-user',
                    $device_id: 'device_xyz',
                    $sesid: [1708700000000, 'cookie-session', 1708700000000],
                }),
            })

            const posthog = await getServerSidePostHog(ctx, 'phc_test123')
            posthog.getAllFlags()

            expect(mockWithContext).toHaveBeenCalledWith(
                {
                    distinctId: 'cookie-user',
                    sessionId: 'cookie-session',
                    properties: { $session_id: 'cookie-session', $device_id: 'device_xyz' },
                },
                expect.any(Function)
            )
        })

        it('adds $window_id from tracing headers alongside cookie properties', async () => {
            const ctx = createMockContext(
                {
                    ph_phc_test123_posthog: JSON.stringify({
                        distinct_id: 'cookie-user',
                        $device_id: 'device_xyz',
                        $sesid: [1708700000000, 'cookie-session', 1708700000000],
                    }),
                },
                {
                    'x-posthog-window-id': 'window-123',
                }
            )

            const posthog = await getServerSidePostHog(ctx, 'phc_test123')
            posthog.getAllFlags()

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
        it('returns a request-scoped opted-out proxy when consent cookie is 0', async () => {
            const ctx = createMockContext({
                ph_phc_test123_posthog: JSON.stringify({ distinct_id: 'cookie-user' }),
                __ph_opt_in_out_phc_test123: '0',
            })

            const posthog = await getServerSidePostHog(ctx, 'phc_test123')
            posthog.capture({ event: 'should_not_send' })
            expect(await posthog.getAllFlags()).toEqual({})
            expect(mockWithContext).not.toHaveBeenCalled()
            expect(mockGetAllFlags).not.toHaveBeenCalled()
        })

        it('respects consent config such as opt_out_capturing_by_default', async () => {
            const ctx = createMockContext({})

            const posthog = await getServerSidePostHog(ctx, 'phc_test123', undefined, undefined, {
                opt_out_capturing_by_default: true,
            })
            expect(await posthog.getAllFlags()).toEqual({})
            expect(mockWithContext).not.toHaveBeenCalled()
            expect(mockGetAllFlags).not.toHaveBeenCalled()
        })

        it('treats conflicting duplicate consent cookies as opted out regardless of order', async () => {
            const phCookie = encodeURIComponent(JSON.stringify({ distinct_id: 'cookie-user' }))
            for (const consentCookies of [
                '__ph_opt_in_out_phc_test123=0; __ph_opt_in_out_phc_test123=1',
                '__ph_opt_in_out_phc_test123=1; __ph_opt_in_out_phc_test123=0',
            ]) {
                const ctx = createMockContext(
                    {},
                    {
                        cookie: `ph_phc_test123_posthog=${phCookie}; ${consentCookies}`,
                    }
                )

                const client = await getServerSidePostHog(ctx, 'phc_test123')
                client.capture({ event: 'should_not_send' })
                expect(await client.getAllFlags()).toEqual({})
                expect(mockWithContext).not.toHaveBeenCalled()
                expect(mockGetAllFlags).not.toHaveBeenCalled()
            }

            const unanimousOptInCtx = createMockContext(
                {},
                {
                    cookie: `ph_phc_test123_posthog=${phCookie}; __ph_opt_in_out_phc_test123=1; __ph_opt_in_out_phc_test123=1`,
                }
            )

            const optedInClient = await getServerSidePostHog(unanimousOptInCtx, 'phc_test123')
            await optedInClient.getAllFlags()
            expect(mockWithContext).toHaveBeenCalledWith(
                expect.objectContaining({ distinctId: 'cookie-user' }),
                expect.any(Function)
            )
            expect(mockGetAllFlags).toHaveBeenCalled()
        })
    })
})
