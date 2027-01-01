import { isUndefined } from '@posthog/core'
const { mockCapture, mockGetAllFlags, mockWithContext, mockEnterContext, mockGetOrCreateNodeClient } = vi.hoisted(
    () => {
        const mockCapture = vi.fn()
        const mockGetAllFlags = vi.fn()
        const mockWithContext = vi.fn((_, fn) => fn())
        const mockEnterContext = vi.fn()
        const mockGetOrCreateNodeClient = vi.fn().mockImplementation(() => ({
            capture: mockCapture,
            getAllFlags: mockGetAllFlags,
            withContext: mockWithContext,
            enterContext: mockEnterContext,
        }))
        return { mockCapture, mockGetAllFlags, mockWithContext, mockEnterContext, mockGetOrCreateNodeClient }
    }
)

vi.mock('posthog-node', () => ({
    PostHog: vi.fn().mockImplementation(() => ({
        capture: mockCapture,
        getAllFlags: mockGetAllFlags,
        withContext: mockWithContext,
        enterContext: mockEnterContext,
    })),
}))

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
    cookies: vi.fn(() => Promise.resolve(createMockCookies({}))),
    headers: vi.fn(() => Promise.resolve(createMockHeaders({}))),
}))

// Mock clientCache.node to avoid cross-test cache pollution
vi.mock('../src/server/clientCache.node', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../src/server/clientCache.node')>()
    return {
        ...actual,
        getOrCreateNodeClient: (...args: unknown[]) => mockGetOrCreateNodeClient(...args),
    }
})

import http from 'node:http'
import { Socket } from 'node:net'
import type { GetServerSidePropsContext, NextApiRequest, NextApiResponse } from 'next'
import { createPostHog } from '../src/server/createPostHog'
import { createPostHog as createPagesPostHog, type PagesPostHogContext } from '../src/pages/createPostHog'
import { cookies, headers } from 'next/headers.js'

describe('createPostHog', () => {
    const originalEnv = process.env

    beforeEach(() => {
        vi.clearAllMocks()
        process.env = { ...originalEnv }
        process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = 'phc_env_key'
        delete process.env.NEXT_PUBLIC_POSTHOG_KEY
        ;(cookies as vi.Mock).mockResolvedValue(createMockCookies({}))
        ;(headers as vi.Mock).mockResolvedValue(createMockHeaders({}))
    })

    afterAll(() => {
        process.env = originalEnv
    })

    it('passes projectToken and options from config to the node client', async () => {
        const { getPostHog } = createPostHog({
            projectToken: 'phc_test123',
            options: { host: 'https://custom.posthog.com' },
        })

        await getPostHog()

        expect(mockGetOrCreateNodeClient).toHaveBeenCalledWith(
            'phc_test123',
            {
                host: 'https://custom.posthog.com',
            },
            { callerLabel: 'createPostHog' }
        )
    })

    it.each([
        ['deprecated apiKey', { apiKey: 'phc_legacy' }, 'phc_legacy'],
        ['projectToken over deprecated apiKey', { projectToken: 'phc_new', apiKey: 'phc_legacy' }, 'phc_new'],
    ])('accepts %s', async (_case, config, expected) => {
        const { getPostHog } = createPostHog(config)
        await getPostHog()

        expect(mockGetOrCreateNodeClient).toHaveBeenCalledWith(expected, undefined, { callerLabel: 'createPostHog' })
    })

    it('behaves like getPostHog when no getDistinctId is configured', async () => {
        ;(cookies as vi.Mock).mockResolvedValue(
            createMockCookies({
                ph_phc_test123_posthog: JSON.stringify({ distinct_id: 'cookie-user' }),
            })
        )

        const { getPostHog } = createPostHog({ projectToken: 'phc_test123' })
        const client = await getPostHog()
        client.capture({ event: 'test_event' })

        expect(mockWithContext).toHaveBeenCalledWith(
            expect.objectContaining({ distinctId: 'cookie-user' }),
            expect.any(Function)
        )
    })

    describe('getDistinctId resolver', () => {
        it('server-resolved distinct id overrides cookie identity', async () => {
            ;(cookies as vi.Mock).mockResolvedValue(
                createMockCookies({
                    ph_phc_test123_posthog: JSON.stringify({
                        distinct_id: 'cookie-user',
                        $device_id: 'device_xyz',
                        $sesid: [1708700000000, 'cookie-session', 1708700000000],
                    }),
                })
            )

            const { getPostHog } = createPostHog({
                projectToken: 'phc_test123',
                getDistinctId: async () => 'server-user',
            })
            const client = await getPostHog()
            client.capture({ event: 'test_event' })

            expect(mockWithContext).toHaveBeenCalledWith(
                {
                    distinctId: 'server-user',
                    sessionId: 'cookie-session',
                    properties: { $session_id: 'cookie-session', $device_id: 'device_xyz' },
                },
                expect.any(Function)
            )
        })

        it('server-resolved distinct id overrides tracing headers', async () => {
            ;(headers as vi.Mock).mockResolvedValue(
                createMockHeaders({
                    'x-posthog-distinct-id': 'header-user',
                    'x-posthog-session-id': 'header-session',
                })
            )

            const { getPostHog } = createPostHog({
                projectToken: 'phc_test123',
                getDistinctId: () => 'server-user',
            })
            const client = await getPostHog()
            client.capture({ event: 'test_event' })

            expect(mockWithContext).toHaveBeenCalledWith(
                expect.objectContaining({ distinctId: 'server-user', sessionId: 'header-session' }),
                expect.any(Function)
            )
        })

        it('sets identity when no client identity exists at all', async () => {
            const { getPostHog } = createPostHog({
                projectToken: 'phc_test123',
                getDistinctId: async () => 'server-user',
            })
            const client = await getPostHog()
            client.capture({ event: 'test_event' })

            expect(mockWithContext).toHaveBeenCalledWith(
                { distinctId: 'server-user', sessionId: undefined, properties: undefined },
                expect.any(Function)
            )
        })

        it.each([null, undefined, '', '   '])(
            'falls back to client identity when the resolver returns %p',
            async (resolved) => {
                ;(cookies as vi.Mock).mockResolvedValue(
                    createMockCookies({
                        ph_phc_test123_posthog: JSON.stringify({ distinct_id: 'cookie-user' }),
                    })
                )

                const { getPostHog } = createPostHog({
                    projectToken: 'phc_test123',
                    getDistinctId: async () => resolved,
                })
                const client = await getPostHog()
                client.capture({ event: 'test_event' })

                expect(mockWithContext).toHaveBeenCalledWith(
                    expect.objectContaining({ distinctId: 'cookie-user' }),
                    expect.any(Function)
                )
            }
        )

        it('warns and falls back to client identity when the resolver throws', async () => {
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation()
            ;(cookies as vi.Mock).mockResolvedValue(
                createMockCookies({
                    ph_phc_test123_posthog: JSON.stringify({ distinct_id: 'cookie-user' }),
                })
            )

            const { getPostHog } = createPostHog({
                projectToken: 'phc_test123',
                getDistinctId: async () => {
                    throw new Error('auth unavailable')
                },
            })
            const client = await getPostHog()
            client.capture({ event: 'test_event' })

            expect(mockWithContext).toHaveBeenCalledWith(
                expect.objectContaining({ distinctId: 'cookie-user' }),
                expect.any(Function)
            )
            expect(warnSpy).toHaveBeenCalledWith(
                '[PostHog Next.js] getDistinctId threw — falling back to client-provided identity',
                expect.any(Error)
            )
            warnSpy.mockRestore()
        })

        it.each([
            'NEXT_REDIRECT;replace;/login;307;',
            'NEXT_NOT_FOUND',
            'NEXT_HTTP_ERROR_FALLBACK;404',
            'DYNAMIC_SERVER_USAGE',
            'BAILOUT_TO_CLIENT_SIDE_RENDERING',
        ])('rethrows Next.js control-flow errors with digest %s', async (digest) => {
            const { getPostHog } = createPostHog({
                projectToken: 'phc_test123',
                getDistinctId: async () => {
                    throw Object.assign(new Error(digest), { digest })
                },
            })

            await expect(getPostHog()).rejects.toMatchObject({ digest })
        })

        it('converts a numeric distinct id to a string with a warning', async () => {
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation()

            const { getPostHog } = createPostHog({
                projectToken: 'phc_test123',
                getDistinctId: () => 42 as unknown as string,
            })
            const client = await getPostHog()
            client.capture({ event: 'test_event' })

            expect(mockWithContext).toHaveBeenCalledWith(
                expect.objectContaining({ distinctId: '42' }),
                expect.any(Function)
            )
            expect(warnSpy).toHaveBeenCalledWith(
                '[PostHog Next.js] getDistinctId returned a number, but it should be a string. It has been converted to a string.'
            )
            warnSpy.mockRestore()
        })

        it('warns and falls back to client identity when the resolver returns a non-string object', async () => {
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation()
            ;(cookies as vi.Mock).mockResolvedValue(
                createMockCookies({
                    ph_phc_test123_posthog: JSON.stringify({ distinct_id: 'cookie-user' }),
                })
            )

            const { getPostHog } = createPostHog({
                projectToken: 'phc_test123',
                getDistinctId: () => ({ id: 'user' }) as unknown as string,
            })
            const client = await getPostHog()
            client.capture({ event: 'test_event' })

            expect(mockWithContext).toHaveBeenCalledWith(
                expect.objectContaining({ distinctId: 'cookie-user' }),
                expect.any(Function)
            )
            expect(warnSpy).toHaveBeenCalledWith(
                '[PostHog Next.js] getDistinctId returned a non-string value — falling back to client-provided identity'
            )
            warnSpy.mockRestore()
        })

        it('does not call the resolver when the user is opted out', async () => {
            ;(cookies as vi.Mock).mockResolvedValue(
                createMockCookies({
                    __ph_opt_in_out_phc_test123: '0',
                })
            )
            const getDistinctId = vi.fn(() => 'server-user')

            const { getPostHog } = createPostHog({ projectToken: 'phc_test123', getDistinctId })
            const client = await getPostHog()
            client.capture({ event: 'test_event' })

            expect(getDistinctId).not.toHaveBeenCalled()
            expect(mockWithContext).not.toHaveBeenCalled()
        })

        it('does not call the resolver when no projectToken is available', async () => {
            delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation()
            const getDistinctId = vi.fn(() => 'server-user')

            const { getPostHog } = createPostHog({ getDistinctId })
            await getPostHog()

            expect(getDistinctId).not.toHaveBeenCalled()
            warnSpy.mockRestore()
        })

        it('does not re-run the resolver per captured event', async () => {
            const getDistinctId = vi.fn(() => 'server-user')

            const { getPostHog } = createPostHog({ projectToken: 'phc_test123', getDistinctId })
            const client = await getPostHog()
            client.capture({ event: 'one' })
            client.capture({ event: 'two' })

            expect(getDistinctId).toHaveBeenCalledTimes(1)
        })

        it('resolves identity once per request across multiple getPostHog() calls', async () => {
            const getDistinctId = vi.fn(() => 'server-user')

            const { getPostHog } = createPostHog({ projectToken: 'phc_test123', getDistinctId })
            const client1 = await getPostHog()
            const client2 = await getPostHog()
            client1.capture({ event: 'one' })
            client2.capture({ event: 'two' })

            expect(getDistinctId).toHaveBeenCalledTimes(1)
            expect(mockWithContext).toHaveBeenCalledWith(
                expect.objectContaining({ distinctId: 'server-user' }),
                expect.any(Function)
            )
        })

        it('shares an in-flight resolver promise for concurrent getPostHog() calls in the same request', async () => {
            let resolveDistinctId!: (distinctId: string) => void
            const distinctIdPromise = new Promise<string>((resolve) => {
                resolveDistinctId = resolve
            })
            let markResolverStarted!: () => void
            const resolverStarted = new Promise<void>((resolve) => {
                markResolverStarted = resolve
            })
            const getDistinctId = vi.fn(() => {
                markResolverStarted()
                return distinctIdPromise
            })

            // The headers() mock resolves the same store object for the whole
            // test, mirroring how Next returns one headers instance per request.
            const { getPostHog } = createPostHog({ projectToken: 'phc_test123', getDistinctId })
            const clientsPromise = Promise.all([getPostHog(), getPostHog()])

            await resolverStarted
            expect(getDistinctId).toHaveBeenCalledTimes(1)

            resolveDistinctId('server-user')
            const [client1, client2] = await clientsPromise
            client1.capture({ event: 'one' })
            client2.capture({ event: 'two' })

            expect(getDistinctId).toHaveBeenCalledTimes(1)
            expect(mockWithContext).toHaveBeenCalledWith(
                expect.objectContaining({ distinctId: 'server-user' }),
                expect.any(Function)
            )
        })

        it('resolves identity again for a new request', async () => {
            const getDistinctId = vi.fn(() => 'server-user')

            const { getPostHog } = createPostHog({ projectToken: 'phc_test123', getDistinctId })
            await getPostHog()
            ;(headers as vi.Mock).mockResolvedValue(createMockHeaders({}))
            await getPostHog()

            expect(getDistinctId).toHaveBeenCalledTimes(2)
        })

        it('keeps identities separate across interleaved requests on the shared client', async () => {
            const sharedClient = { capture: mockCapture, withContext: mockWithContext, enterContext: mockEnterContext }
            mockGetOrCreateNodeClient.mockReturnValue(sharedClient)

            const factoryA = createPostHog({ projectToken: 'phc_test123', getDistinctId: async () => 'user-a' })
            const factoryB = createPostHog({ projectToken: 'phc_test123', getDistinctId: async () => 'user-b' })

            const [clientA, clientB] = await Promise.all([factoryA.getPostHog(), factoryB.getPostHog()])
            clientA.capture({ event: 'from_a' })
            clientB.capture({ event: 'from_b' })

            expect(mockWithContext).toHaveBeenNthCalledWith(
                1,
                expect.objectContaining({ distinctId: 'user-a' }),
                expect.any(Function)
            )
            expect(mockWithContext).toHaveBeenNthCalledWith(
                2,
                expect.objectContaining({ distinctId: 'user-b' }),
                expect.any(Function)
            )
        })
    })

    describe('createPostHog (Pages Router)', () => {
        function createMockPagesRequest(
            pagesCookies: Record<string, string> = {},
            extraHeaders: Record<string, string> = {}
        ) {
            return {
                headers: {
                    cookie: Object.entries(pagesCookies)
                        .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
                        .join('; '),
                    ...extraHeaders,
                },
                cookies: pagesCookies,
            } as unknown as NextApiRequest
        }

        function createMockPagesResponse() {
            return {} as unknown as NextApiResponse
        }

        function createMockPagesContext(
            pagesCookies: Record<string, string> = {},
            extraHeaders: Record<string, string> = {}
        ): GetServerSidePropsContext {
            return {
                req: createMockPagesRequest(pagesCookies, extraHeaders),
                res: createMockPagesResponse(),
                query: { slug: 'hello' },
                resolvedUrl: '/test',
            } as unknown as GetServerSidePropsContext
        }

        it.each([
            ['deprecated apiKey', { apiKey: 'phc_legacy' }, 'phc_legacy'],
            ['projectToken over deprecated apiKey', { projectToken: 'phc_new', apiKey: 'phc_legacy' }, 'phc_new'],
        ])('accepts %s', async (_case, config, expected) => {
            const ctx = createMockPagesContext()
            const { getPostHog } = createPagesPostHog(config)
            await getPostHog(ctx)

            expect(mockGetOrCreateNodeClient).toHaveBeenCalledWith(expected, undefined, {
                callerLabel: 'createPostHog',
            })
        })

        it('passes the GetServerSidePropsContext to the resolver and applies the server distinct id', async () => {
            const ctx = createMockPagesContext({
                ph_phc_test123_posthog: JSON.stringify({ distinct_id: 'cookie-user' }),
            })
            const { getPostHog } = createPagesPostHog({
                projectToken: 'phc_test123',
                getDistinctId: (resolverContext) => {
                    expect(resolverContext).toBe(ctx)
                    expect(resolverContext.req).toBe(ctx.req)
                    expect(resolverContext.res).toBe(ctx.res)
                    return 'server-user'
                },
            })

            const client = await getPostHog(ctx)
            client.capture({ event: 'test_event' })

            expect(mockWithContext).toHaveBeenCalledWith(
                expect.objectContaining({ distinctId: 'server-user' }),
                expect.any(Function)
            )
        })

        it('falls back to the cookie distinct id when the resolver returns null', async () => {
            const ctx = createMockPagesContext({
                ph_phc_test123_posthog: JSON.stringify({ distinct_id: 'cookie-user' }),
            })

            const { getPostHog } = createPagesPostHog({ projectToken: 'phc_test123', getDistinctId: () => null })
            const client = await getPostHog(ctx)
            client.capture({ event: 'test_event' })

            expect(mockWithContext).toHaveBeenCalledWith(
                expect.objectContaining({ distinctId: 'cookie-user' }),
                expect.any(Function)
            )
        })

        it('does not call the resolver when the user is opted out', async () => {
            const getDistinctId = vi.fn(() => 'server-user')
            const ctx = createMockPagesContext({ __ph_opt_in_out_phc_test123: '0' })

            const { getPostHog } = createPagesPostHog({ projectToken: 'phc_test123', getDistinctId })
            const client = await getPostHog(ctx)
            client.capture({ event: 'test_event' })

            expect(getDistinctId).not.toHaveBeenCalled()
            expect(mockWithContext).not.toHaveBeenCalled()
        })

        it('respects consent config such as opt_out_capturing_by_default', async () => {
            const ctx = createMockPagesContext()

            const { getPostHog } = createPagesPostHog({
                projectToken: 'phc_test123',
                consent: { opt_out_capturing_by_default: true },
            })
            const client = await getPostHog(ctx)
            client.capture({ event: 'should_not_send' })

            expect(await client.getAllFlags()).toEqual({})
            expect(mockCapture).not.toHaveBeenCalled()
            expect(mockGetAllFlags).not.toHaveBeenCalled()
            expect(mockWithContext).not.toHaveBeenCalled()
        })

        it('never uses enterContext (it does not survive the await boundary back to getServerSideProps)', async () => {
            const ctx = createMockPagesContext({
                ph_phc_test123_posthog: JSON.stringify({ distinct_id: 'cookie-user' }),
            })

            const { getPostHog } = createPagesPostHog({ projectToken: 'phc_test123' })
            await getPostHog(ctx)

            expect(mockEnterContext).not.toHaveBeenCalled()
        })

        describe.each([
            [
                'object form ({ req, res })',
                (
                    getPostHog: ReturnType<typeof createPagesPostHog>['getPostHog'],
                    req: NextApiRequest,
                    res: NextApiResponse
                ) => getPostHog({ req, res }),
            ],
            [
                'positional form (req, res)',
                (
                    getPostHog: ReturnType<typeof createPagesPostHog>['getPostHog'],
                    req: NextApiRequest,
                    res: NextApiResponse
                ) => getPostHog(req, res),
            ],
        ])('Pages API route support — %s', (_form, callGetPostHog) => {
            it('reads identity and session context from cookies', async () => {
                const req = createMockPagesRequest({
                    ph_phc_test123_posthog: JSON.stringify({
                        distinct_id: 'cookie-user',
                        $device_id: 'device_xyz',
                        $sesid: [1708700000000, 'cookie-session', 1708700000000],
                    }),
                })
                const res = createMockPagesResponse()

                const { getPostHog } = createPagesPostHog({ projectToken: 'phc_test123' })
                const client = await callGetPostHog(getPostHog, req, res)
                client.capture({ event: 'api_event' })

                expect(mockEnterContext).not.toHaveBeenCalled()
                expect(mockWithContext).toHaveBeenCalledWith(
                    {
                        distinctId: 'cookie-user',
                        sessionId: 'cookie-session',
                        properties: { $session_id: 'cookie-session', $device_id: 'device_xyz' },
                    },
                    expect.any(Function)
                )
            })

            it('reads tracing headers from the API request', async () => {
                const req = createMockPagesRequest(
                    {},
                    {
                        'x-posthog-distinct-id': 'header-user',
                        'x-posthog-session-id': 'header-session',
                        'x-posthog-window-id': 'header-window',
                    }
                )
                const res = createMockPagesResponse()

                const { getPostHog } = createPagesPostHog({ projectToken: 'phc_test123' })
                const client = await callGetPostHog(getPostHog, req, res)
                client.capture({ event: 'api_event' })

                expect(mockWithContext).toHaveBeenCalledWith(
                    {
                        distinctId: 'header-user',
                        sessionId: 'header-session',
                        properties: {
                            $session_id: 'header-session',
                            $window_id: 'header-window',
                        },
                    },
                    expect.any(Function)
                )
            })

            it('passes { req, res } to getDistinctId and overrides cookie identity', async () => {
                const req = createMockPagesRequest({
                    ph_phc_test123_posthog: JSON.stringify({ distinct_id: 'cookie-user' }),
                })
                const res = createMockPagesResponse()
                const getDistinctId = vi.fn((resolverContext: PagesPostHogContext) => {
                    expect(resolverContext.req).toBe(req)
                    expect(resolverContext.res).toBe(res)
                    return 'server-user'
                })

                const { getPostHog } = createPagesPostHog({
                    projectToken: 'phc_test123',
                    getDistinctId,
                })
                const client = await callGetPostHog(getPostHog, req, res)
                client.capture({ event: 'api_event' })

                expect(getDistinctId).toHaveBeenCalledTimes(1)
                expect(mockWithContext).toHaveBeenCalledWith(
                    expect.objectContaining({ distinctId: 'server-user' }),
                    expect.any(Function)
                )
            })

            it('falls back to cookie identity when getDistinctId returns null', async () => {
                const req = createMockPagesRequest({
                    ph_phc_test123_posthog: JSON.stringify({ distinct_id: 'cookie-user' }),
                })
                const res = createMockPagesResponse()

                const { getPostHog } = createPagesPostHog({
                    projectToken: 'phc_test123',
                    getDistinctId: () => null,
                })
                const client = await callGetPostHog(getPostHog, req, res)
                client.capture({ event: 'api_event' })

                expect(mockWithContext).toHaveBeenCalledWith(
                    expect.objectContaining({ distinctId: 'cookie-user' }),
                    expect.any(Function)
                )
            })

            it('respects opt-out cookie and skips getDistinctId', async () => {
                const getDistinctId = vi.fn(() => 'server-user')
                const req = createMockPagesRequest({
                    ph_phc_test123_posthog: JSON.stringify({ distinct_id: 'cookie-user' }),
                    __ph_opt_in_out_phc_test123: '0',
                })
                const res = createMockPagesResponse()

                const { getPostHog } = createPagesPostHog({
                    projectToken: 'phc_test123',
                    getDistinctId,
                })
                const client = await callGetPostHog(getPostHog, req, res)
                client.capture({ event: 'should_not_send' })

                expect(await client.getAllFlags()).toEqual({})
                expect(getDistinctId).not.toHaveBeenCalled()
                expect(mockCapture).not.toHaveBeenCalled()
                expect(mockWithContext).not.toHaveBeenCalled()
            })

            it('respects opt_out_capturing_by_default consent config', async () => {
                const getDistinctId = vi.fn(() => 'server-user')
                const req = createMockPagesRequest()
                const res = createMockPagesResponse()

                const { getPostHog } = createPagesPostHog({
                    projectToken: 'phc_test123',
                    getDistinctId,
                    consent: { opt_out_capturing_by_default: true },
                })
                const client = await callGetPostHog(getPostHog, req, res)
                client.capture({ event: 'should_not_send' })

                expect(await client.getAllFlags()).toEqual({})
                expect(getDistinctId).not.toHaveBeenCalled()
                expect(mockCapture).not.toHaveBeenCalled()
                expect(mockWithContext).not.toHaveBeenCalled()
            })
        })

        it('resolves distinct id from a getServerSession-style (req, res) helper across GSSP and API routes', async () => {
            const mockGetServerSession = vi.fn(
                (
                    req: GetServerSidePropsContext['req'],
                    res: GetServerSidePropsContext['res']
                ): Promise<{ user?: { id?: string } } | null> => {
                    void req
                    void res
                    return Promise.resolve({ user: { id: 'session-user' } })
                }
            )

            const { getPostHog } = createPagesPostHog({
                projectToken: 'phc_test123',
                getDistinctId: async (ctx) => (await mockGetServerSession(ctx.req, ctx.res))?.user?.id,
            })

            const gsspCtx = createMockPagesContext()
            const apiReq = createMockPagesRequest()
            const apiRes = createMockPagesResponse()

            const clientFromGssp = await getPostHog(gsspCtx)
            const clientFromObj = await getPostHog({ req: apiReq, res: apiRes })
            const clientFromPositional = await getPostHog(apiReq, apiRes)

            clientFromGssp.capture({ event: 'from_gssp' })
            clientFromObj.capture({ event: 'from_obj' })
            clientFromPositional.capture({ event: 'from_positional' })

            expect(mockGetServerSession).toHaveBeenNthCalledWith(1, gsspCtx.req, gsspCtx.res)
            expect(mockGetServerSession).toHaveBeenNthCalledWith(2, apiReq, apiRes)
            expect(mockGetServerSession).toHaveBeenNthCalledWith(3, apiReq, apiRes)
            expect(mockWithContext).toHaveBeenCalledTimes(3)
            for (const call of mockWithContext.mock.calls) {
                expect(call[0]).toEqual(expect.objectContaining({ distinctId: 'session-user' }))
            }
        })

        it('throws a descriptive TypeError in plain JS when called without res or with an invalid context', async () => {
            const { getPostHog } = createPagesPostHog({ projectToken: 'phc_test123' })
            const apiReq = createMockPagesRequest()
            const untypedGetPostHog = getPostHog as unknown as (...args: unknown[]) => Promise<unknown>
            const expectedError = new TypeError(
                '[PostHog Next.js] getPostHog() requires a Pages Router context ({ req, res }) or (req, res).'
            )

            await expect(untypedGetPostHog(apiReq)).rejects.toThrow(expectedError)
            await expect(untypedGetPostHog(undefined)).rejects.toThrow(expectedError)
            await expect(untypedGetPostHog({ req: apiReq })).rejects.toThrow(expectedError)
            await expect(untypedGetPostHog({ req: apiReq, res: undefined })).rejects.toThrow(expectedError)
            await expect(untypedGetPostHog(apiReq, 0)).rejects.toThrow(expectedError)

            const socket = new Socket()
            try {
                const incomingMessage = new http.IncomingMessage(socket)
                const serverResponse = new http.ServerResponse(incomingMessage)
                await expect(untypedGetPostHog(serverResponse)).rejects.toThrow(expectedError)
            } finally {
                socket.destroy()
            }
        })

        it('rejects callable res values before invoking getDistinctId in both object and positional forms', async () => {
            const getDistinctId = vi.fn(() => 'server-user')
            const { getPostHog } = createPagesPostHog({ projectToken: 'phc_test123', getDistinctId })
            const apiReq = createMockPagesRequest({
                ph_phc_test123_posthog: JSON.stringify({ distinct_id: 'cookie-user' }),
            })
            const apiRes = createMockPagesResponse()
            const nextCallback = vi.fn()
            const untypedGetPostHog = getPostHog as unknown as (...args: unknown[]) => Promise<unknown>
            const expectedError = new TypeError(
                '[PostHog Next.js] getPostHog() requires a Pages Router context ({ req, res }) or (req, res).'
            )

            await expect(untypedGetPostHog(apiReq, nextCallback)).rejects.toThrow(expectedError)
            await expect(untypedGetPostHog({ req: apiReq, res: nextCallback })).rejects.toThrow(expectedError)
            await expect(untypedGetPostHog(nextCallback, apiRes)).rejects.toThrow(expectedError)
            await expect(untypedGetPostHog({ req: nextCallback, res: apiRes })).rejects.toThrow(expectedError)
            await expect(untypedGetPostHog(nextCallback)).rejects.toThrow(expectedError)

            expect(getDistinctId).not.toHaveBeenCalled()
            expect(nextCallback).not.toHaveBeenCalled()
            expect(mockWithContext).not.toHaveBeenCalled()
        })

        it('preserves a context object when an unexpected second argument is passed', async () => {
            const ctx = createMockPagesContext({
                ph_phc_test123_posthog: JSON.stringify({ distinct_id: 'cookie-user' }),
            })
            const getDistinctId = vi.fn((resolverContext: PagesPostHogContext) => {
                expect(resolverContext).toBe(ctx)
                return 'server-user'
            })

            const { getPostHog } = createPagesPostHog({ projectToken: 'phc_test123', getDistinctId })
            const untypedGetPostHog = getPostHog as unknown as (...args: unknown[]) => ReturnType<typeof getPostHog>

            const client = await untypedGetPostHog(ctx, 0)
            client.capture({ event: 'mapped_event' })

            expect(getDistinctId).toHaveBeenCalledWith(ctx)
            expect(mockWithContext).toHaveBeenCalledWith(
                expect.objectContaining({ distinctId: 'server-user' }),
                expect.any(Function)
            )
        })
    })
})
