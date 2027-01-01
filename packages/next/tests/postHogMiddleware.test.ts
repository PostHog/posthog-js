vi.mock('server-only', () => ({}))

import { postHogMiddleware } from '../src/middleware/postHogMiddleware'

// Mock identity module so we can control the generated ID
const {
    mockGenerateAnonymousId,
    mockCookiesSet,
    mockCookiesDelete,
    mockNextResponseNext,
    mockNextResponseRewrite,
    mockNextResponseConstructor,
} = vi.hoisted(() => {
    const mockCookiesSet = vi.fn()
    const mockCookiesDelete = vi.fn()
    return {
        mockGenerateAnonymousId: vi.fn(() => 'mock-anon-id'),
        mockCookiesSet,
        mockCookiesDelete,
        mockNextResponseNext: vi.fn(() => ({
            headers: new Map(),
            cookies: { set: mockCookiesSet, delete: mockCookiesDelete },
        })),
        mockNextResponseRewrite: vi.fn((url: URL, init?: { request?: { headers?: Headers } }) => ({
            headers: new Map(),
            cookies: { set: vi.fn() },
            _rewriteUrl: url,
            _rewriteInit: init,
        })),
        mockNextResponseConstructor: vi.fn(),
    }
})
vi.mock('../src/shared/identity', () => ({
    generateAnonymousId: () => mockGenerateAnonymousId(),
}))

// Mock NextRequest and NextResponse
class MockNextRequest {
    url: string
    method: string
    nextUrl: { pathname: string; search: string; protocol: string }
    cookies: {
        get: (name: string) => { name: string; value: string } | undefined
    }
    headers: Headers

    constructor(
        url: string,
        cookies: Record<string, string> = {},
        options: {
            headers?: Record<string, string>
            method?: string
            rawPathname?: string
        } = {}
    ) {
        this.url = url
        this.method = options.method ?? 'GET'
        const parsed = new URL(url)
        this.nextUrl = {
            pathname: options.rawPathname ?? parsed.pathname,
            search: parsed.search,
            protocol: parsed.protocol,
        }
        const cookieEntries = Object.entries(cookies)
        this.cookies = {
            get: (name: string) => {
                const entry = cookieEntries.find(([k]) => k === name)
                return entry ? { name: entry[0], value: entry[1] } : undefined
            },
        }
        this.headers = new Headers(options.headers)
    }
}

vi.mock('next/server.js', () => ({
    NextResponse: class {
        static next(...args: any[]) {
            return mockNextResponseNext(...args)
        }

        static rewrite(url: URL, init?: { request?: { headers?: Headers } }) {
            return mockNextResponseRewrite(url, init)
        }

        body: unknown
        status: number
        headers: Headers
        cookies = { set: vi.fn() }

        constructor(body?: unknown, init?: { status?: number; headers?: HeadersInit }) {
            mockNextResponseConstructor(body, init)
            this.body = body
            this.status = init?.status ?? 200
            this.headers = new Headers(init?.headers)
        }
    },
}))

const COOKIE_NAME = 'ph_phc_test123_posthog'

describe('postHogMiddleware', () => {
    const originalEnv = process.env

    beforeEach(() => {
        vi.clearAllMocks()
        mockGenerateAnonymousId.mockReturnValue('mock-anon-id')
        process.env = { ...originalEnv }
        delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN
        delete process.env.NEXT_PUBLIC_POSTHOG_KEY
    })

    afterAll(() => {
        process.env = originalEnv
    })

    it('returns a middleware function', () => {
        const middleware = postHogMiddleware({ projectToken: 'phc_test123' })
        expect(typeof middleware).toBe('function')
    })

    it('calls NextResponse.next()', async () => {
        const middleware = postHogMiddleware({ projectToken: 'phc_test123' })
        const req = new MockNextRequest('https://example.com/page')

        await middleware(req as any)
        expect(mockNextResponseNext).toHaveBeenCalled()
    })

    describe('projectToken resolution', () => {
        it.each(['phx_secret_personal_key', 'phs_secret_project_key'])(
            'warns without echoing secret token and skips cookie seeding for %s',
            async (secretKey) => {
                const warnSpy = vi.spyOn(console, 'warn').mockImplementation()
                try {
                    const middleware = postHogMiddleware({ projectToken: secretKey })
                    await middleware(new MockNextRequest('https://example.com/') as any)

                    expect(mockCookiesSet).not.toHaveBeenCalled()
                    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Revoke this key'))
                    expect(warnSpy).not.toHaveBeenCalledWith(expect.stringContaining(secretKey))
                } finally {
                    warnSpy.mockRestore()
                }
            }
        )

        it('reads projectToken from NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN when not in config', async () => {
            process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = 'phc_from_env'
            const middleware = postHogMiddleware({})
            const req = new MockNextRequest('https://example.com/')

            await middleware(req as any)

            expect(mockCookiesSet).toHaveBeenCalledWith(
                'ph_phc_from_env_posthog',
                expect.any(String),
                expect.any(Object)
            )
        })

        it('prefers config projectToken over env var', async () => {
            process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = 'phc_from_env'
            const middleware = postHogMiddleware({ projectToken: 'phc_test123' })
            const req = new MockNextRequest('https://example.com/')

            await middleware(req as any)

            expect(mockCookiesSet).toHaveBeenCalledWith(COOKIE_NAME, expect.any(String), expect.any(Object))
        })

        it.each([
            ['deprecated apiKey', { apiKey: 'phc_test123' }],
            ['projectToken over apiKey', { projectToken: 'phc_test123', apiKey: 'phc_legacy' }],
        ])('accepts %s', async (_case, config) => {
            const middleware = postHogMiddleware(config)
            const req = new MockNextRequest('https://example.com/')

            await middleware(req as any)

            expect(mockCookiesSet).toHaveBeenCalledWith(COOKIE_NAME, expect.any(String), expect.any(Object))
        })

        it('reads projectToken from legacy NEXT_PUBLIC_POSTHOG_KEY when the new env var is unset', async () => {
            delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN
            process.env.NEXT_PUBLIC_POSTHOG_KEY = 'phc_from_env'
            const middleware = postHogMiddleware({})
            const req = new MockNextRequest('https://example.com/')

            await middleware(req as any)

            expect(mockCookiesSet).toHaveBeenCalledWith(
                'ph_phc_from_env_posthog',
                expect.any(String),
                expect.any(Object)
            )
        })

        it('trims projectToken before seeding cookies', async () => {
            const middleware = postHogMiddleware({ projectToken: '  phc_test123\n' })
            const req = new MockNextRequest('https://example.com/')

            await middleware(req as any)

            expect(mockCookiesSet).toHaveBeenCalledWith(COOKIE_NAME, expect.any(String), expect.any(Object))
        })

        it('warns and skips cookie seeding when neither config nor env var provides projectToken', async () => {
            delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation()
            const middleware = postHogMiddleware({})
            const req = new MockNextRequest('https://example.com/')

            await middleware(req as any)

            expect(warnSpy).toHaveBeenCalledWith(
                '[PostHog Next.js] projectToken is required — set NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN or pass projectToken. PostHog will not be initialized'
            )
            expect(mockCookiesSet).not.toHaveBeenCalled()
            expect(mockNextResponseNext).toHaveBeenCalled()
            warnSpy.mockRestore()
        })
    })

    describe('cookie seeding', () => {
        it('seeds cookie on first visit', async () => {
            const middleware = postHogMiddleware({ projectToken: 'phc_test123' })
            const req = new MockNextRequest('https://example.com/')

            await middleware(req as any)

            expect(mockCookiesSet).toHaveBeenCalledWith(
                COOKIE_NAME,
                expect.any(String),
                expect.objectContaining({
                    path: '/',
                    sameSite: 'lax',
                    maxAge: 365 * 24 * 60 * 60,
                    httpOnly: false,
                })
            )

            // Verify the cookie value is valid PostHog cookie JSON
            const cookieValue = mockCookiesSet.mock.calls[0][1]
            const parsed = JSON.parse(cookieValue)
            expect(parsed.distinct_id).toBe('mock-anon-id')
            expect(parsed.$device_id).toBe('mock-anon-id')
        })

        it('uses the generated anonymous ID in the cookie', async () => {
            mockGenerateAnonymousId.mockReturnValue('seeded-uuid-v7')

            const middleware = postHogMiddleware({ projectToken: 'phc_test123' })
            const req = new MockNextRequest('https://example.com/')

            await middleware(req as any)

            const cookieValue = mockCookiesSet.mock.calls[0][1]
            const parsed = JSON.parse(cookieValue)
            expect(parsed.distinct_id).toBe('seeded-uuid-v7')
        })

        it('uses custom cookieMaxAgeSeconds when provided', async () => {
            const middleware = postHogMiddleware({
                projectToken: 'phc_test123',
                cookieMaxAgeSeconds: 3600,
            })
            const req = new MockNextRequest('https://example.com/')

            await middleware(req as any)

            expect(mockCookiesSet).toHaveBeenCalledWith(
                COOKIE_NAME,
                expect.any(String),
                expect.objectContaining({ maxAge: 3600 })
            )
        })

        it('does not overwrite existing cookie', async () => {
            const middleware = postHogMiddleware({ projectToken: 'phc_test123' })
            const req = new MockNextRequest('https://example.com/', {
                [COOKIE_NAME]: JSON.stringify({
                    distinct_id: 'existing-user',
                    $device_id: 'existing-device',
                }),
            })

            await middleware(req as any)
            expect(mockCookiesSet).not.toHaveBeenCalled()
        })
    })

    describe('composable response', () => {
        it('uses the provided response instead of creating one', async () => {
            const providedCookiesSet = vi.fn()
            const providedResponse = {
                headers: new Map(),
                cookies: { set: providedCookiesSet },
            }

            const middleware = postHogMiddleware({
                projectToken: 'phc_test123',
                response: providedResponse as any,
            })
            const req = new MockNextRequest('https://example.com/')

            const result = await middleware(req as any)

            expect(mockNextResponseNext).not.toHaveBeenCalled()
            expect(result).toBe(providedResponse)
            expect(providedCookiesSet).toHaveBeenCalledWith(
                COOKIE_NAME,
                expect.any(String),
                expect.objectContaining({ path: '/', sameSite: 'lax' })
            )
        })

        it('returns the provided response unmodified when cookie exists', async () => {
            const providedCookiesSet = vi.fn()
            const providedResponse = {
                headers: new Map(),
                cookies: { set: providedCookiesSet },
            }

            const middleware = postHogMiddleware({
                projectToken: 'phc_test123',
                response: providedResponse as any,
            })
            const req = new MockNextRequest('https://example.com/', {
                [COOKIE_NAME]: JSON.stringify({
                    distinct_id: 'existing-user',
                    $device_id: 'existing-device',
                }),
            })

            const result = await middleware(req as any)

            expect(result).toBe(providedResponse)
            expect(providedCookiesSet).not.toHaveBeenCalled()
        })
    })

    describe('proxy', () => {
        it('proxies ingest requests to PostHog host', async () => {
            const middleware = postHogMiddleware({
                projectToken: 'phc_test123',
                proxy: true,
            })
            const req = new MockNextRequest('https://example.com/ingest/e/')

            await middleware(req as any)

            expect(mockNextResponseRewrite).toHaveBeenCalledWith(expect.any(URL), {
                request: { headers: expect.any(Headers) },
            })
            const rewriteUrl: URL = mockNextResponseRewrite.mock.calls[0][0]
            expect(rewriteUrl.origin).toBe('https://us.i.posthog.com')
            expect(rewriteUrl.pathname).toBe('/e/')
        })

        it('strips cookies, non-PostHog auth, and internal headers while forwarding allowed headers', async () => {
            const middleware = postHogMiddleware({
                projectToken: 'phc_test123',
                proxy: true,
            })
            const req = new MockNextRequest(
                'https://example.com/ingest/e/',
                {},
                {
                    method: 'POST',
                    headers: {
                        cookie: 'session=super-secret-jwt; ph_phc_test123_posthog=abc',
                        authorization: 'Bearer user-session-jwt',
                        'proxy-authorization': 'Basic secret',
                        'cf-access-jwt-assertion': 'edge-secret',
                        'x-custom-secret': 'do-not-leak',
                        'content-type': 'application/json',
                        'content-encoding': 'gzip',
                        'user-agent': 'Mozilla/5.0',
                        'x-forwarded-for': '203.0.113.1',
                        'posthog-request-id': 'req-123',
                        'sec-ch-ua': '"Chromium"',
                    },
                }
            )

            await middleware(req as any)

            const rewrittenHeaders: Headers = mockNextResponseRewrite.mock.calls[0][1].request.headers
            expect(rewrittenHeaders.get('host')).toBe('us.i.posthog.com')
            expect(rewrittenHeaders.get('cookie')).toBeNull()
            expect(rewrittenHeaders.get('authorization')).toBeNull()
            expect(rewrittenHeaders.get('proxy-authorization')).toBeNull()
            expect(rewrittenHeaders.get('cf-access-jwt-assertion')).toBeNull()
            expect(rewrittenHeaders.get('x-custom-secret')).toBeNull()
            expect(rewrittenHeaders.get('content-type')).toBe('application/json')
            expect(rewrittenHeaders.get('content-encoding')).toBe('gzip')
            expect(rewrittenHeaders.get('user-agent')).toBe('Mozilla/5.0')
            expect(rewrittenHeaders.get('x-forwarded-for')).toBe('203.0.113.1')
            expect(rewrittenHeaders.get('posthog-request-id')).toBe('req-123')
            expect(rewrittenHeaders.get('sec-ch-ua')).toBe('"Chromium"')
        })

        it.each(['Bearer phc_proj123', 'bearer phc_proj123', 'Bearer phs_flag123', 'Bearer phx_personal123'])(
            'preserves PostHog authorization header %s',
            async (authHeader) => {
                const middleware = postHogMiddleware({
                    projectToken: 'phc_test123',
                    proxy: true,
                })
                const req = new MockNextRequest(
                    'https://example.com/ingest/i/v1/analytics/events',
                    {},
                    { method: 'POST', headers: { authorization: authHeader } }
                )

                await middleware(req as any)

                const rewrittenHeaders: Headers = mockNextResponseRewrite.mock.calls[0][1].request.headers
                expect(rewrittenHeaders.get('authorization')).toBe(authHeader)
            }
        )

        it('preserves exact legacy non-phc_ projectToken authorization header and rejects other tokens', async () => {
            const middleware = postHogMiddleware({
                projectToken: 'legacy_project_token_123',
                proxy: true,
            })

            await middleware(
                new MockNextRequest(
                    'https://example.com/ingest/i/v1/analytics/events',
                    {},
                    {
                        method: 'POST',
                        headers: { authorization: 'Bearer legacy_project_token_123' },
                    }
                ) as any
            )
            expect(mockNextResponseRewrite.mock.calls[0][1].request.headers.get('authorization')).toBe(
                'Bearer legacy_project_token_123'
            )

            mockNextResponseRewrite.mockClear()
            await middleware(
                new MockNextRequest(
                    'https://example.com/ingest/i/v1/analytics/events',
                    {},
                    { method: 'POST', headers: { authorization: 'Bearer other_token' } }
                ) as any
            )
            expect(mockNextResponseRewrite.mock.calls[0][1].request.headers.get('authorization')).toBeNull()

            mockNextResponseRewrite.mockClear()
            await middleware(
                new MockNextRequest(
                    'https://example.com/ingest/i/v1/analytics/events',
                    {},
                    {
                        method: 'POST',
                        headers: { authorization: 'Bearer phc_proj123, Bearer app_session_jwt' },
                    }
                ) as any
            )
            expect(mockNextResponseRewrite.mock.calls[0][1].request.headers.get('authorization')).toBeNull()
        })

        it('preserves x-conversations-token on Conversations widget API requests while stripping cookie', async () => {
            const middleware = postHogMiddleware({
                projectToken: 'phc_test123',
                proxy: true,
            })
            const req = new MockNextRequest(
                'https://example.com/ingest/api/conversations/v1/widget/message',
                {},
                {
                    method: 'POST',
                    headers: {
                        cookie: 'session=super-secret-jwt',
                        'x-conversations-token': 'conv_widget_token_123',
                        'content-type': 'application/json',
                    },
                }
            )

            await middleware(req as any)

            const rewrittenHeaders: Headers = mockNextResponseRewrite.mock.calls[0][1].request.headers
            expect(rewrittenHeaders.get('x-conversations-token')).toBe('conv_widget_token_123')
            expect(rewrittenHeaders.get('cookie')).toBeNull()
        })

        it('preserves CORS preflight headers on OPTIONS requests while stripping cookie', async () => {
            const middleware = postHogMiddleware({
                projectToken: 'phc_test123',
                proxy: true,
            })
            const req = new MockNextRequest(
                'https://example.com/ingest/i/v1/analytics/events',
                {},
                {
                    method: 'OPTIONS',
                    headers: {
                        cookie: 'session=super-secret-jwt',
                        origin: 'https://app.example.com',
                        'access-control-request-method': 'POST',
                        'access-control-request-headers': 'authorization, content-type',
                    },
                }
            )

            await middleware(req as any)

            const rewrittenHeaders: Headers = mockNextResponseRewrite.mock.calls[0][1].request.headers
            expect(rewrittenHeaders.get('origin')).toBe('https://app.example.com')
            expect(rewrittenHeaders.get('access-control-request-method')).toBe('POST')
            expect(rewrittenHeaders.get('access-control-request-headers')).toBe('authorization, content-type')
            expect(rewrittenHeaders.get('cookie')).toBeNull()
        })

        it('strips authorization, referer, and x-conversations-token on asset requests', async () => {
            const middleware = postHogMiddleware({
                projectToken: 'phc_test123',
                proxy: true,
            })
            const req = new MockNextRequest(
                'https://example.com/ingest/static/recorder.js',
                {},
                {
                    method: 'GET',
                    headers: {
                        authorization: 'Bearer phc_test123',
                        referer: 'https://example.com/reset-password?token=secret',
                        'x-conversations-token': 'conv_widget_token_123',
                        'user-agent': 'Mozilla/5.0',
                    },
                }
            )

            await middleware(req as any)

            const rewrittenHeaders: Headers = mockNextResponseRewrite.mock.calls[0][1].request.headers
            expect(rewrittenHeaders.get('authorization')).toBeNull()
            expect(rewrittenHeaders.get('referer')).toBeNull()
            expect(rewrittenHeaders.get('x-conversations-token')).toBeNull()
            expect(rewrittenHeaders.get('user-agent')).toBe('Mozilla/5.0')
        })

        it.each([
            [
                'US /static/*',
                'https://us.i.posthog.com',
                '/ingest/static/recorder.js',
                'https://us-assets.i.posthog.com',
                '/static/recorder.js',
            ],
            [
                'US /array/*',
                'https://us.i.posthog.com',
                '/ingest/array/phc_test/config.js',
                'https://us-assets.i.posthog.com',
                '/array/phc_test/config.js',
            ],
            [
                'EU /static/*',
                'https://eu.i.posthog.com',
                '/ingest/static/surveys.js',
                'https://eu-assets.i.posthog.com',
                '/static/surveys.js',
            ],
            [
                'EU /array/*',
                'https://eu.i.posthog.com',
                '/ingest/array/phc_test/config.js',
                'https://eu-assets.i.posthog.com',
                '/array/phc_test/config.js',
            ],
            [
                'app.posthog.com /static/*',
                'https://app.posthog.com',
                '/ingest/static/recorder.js',
                'https://us-assets.i.posthog.com',
                '/static/recorder.js',
            ],
            [
                'us.posthog.com /static/*',
                'https://us.posthog.com',
                '/ingest/static/recorder.js',
                'https://us-assets.i.posthog.com',
                '/static/recorder.js',
            ],
            [
                'eu.posthog.com /static/*',
                'https://eu.posthog.com',
                '/ingest/static/surveys.js',
                'https://eu-assets.i.posthog.com',
                '/static/surveys.js',
            ],
            [
                'self-hosted /static/*',
                'https://analytics.company.com',
                '/ingest/static/recorder.js',
                'https://analytics.company.com',
                '/static/recorder.js',
            ],
        ])('routes %s to the expected assets host', async (_label, host, path, expectedOrigin, expectedPath) => {
            const middleware = postHogMiddleware({
                projectToken: 'phc_test123',
                proxy: { host },
            })
            const req = new MockNextRequest(`https://example.com${path}`)

            await middleware(req as any)

            const rewriteUrl: URL = mockNextResponseRewrite.mock.calls[0][0]
            const rewrittenHeaders: Headers = mockNextResponseRewrite.mock.calls[0][1].request.headers
            expect(rewriteUrl.origin).toBe(expectedOrigin)
            expect(rewriteUrl.pathname).toBe(expectedPath)
            expect(rewrittenHeaders.get('host')).toBe(new URL(expectedOrigin).host)
        })

        it('routes /static/* to proxy.host for self-hosted or custom hosts', async () => {
            const middleware = postHogMiddleware({
                projectToken: 'phc_test123',
                proxy: {
                    host: 'https://analytics.company.com',
                },
            })
            const req = new MockNextRequest('https://example.com/ingest/static/recorder.js')

            await middleware(req as any)

            const rewriteUrl: URL = mockNextResponseRewrite.mock.calls[0][0]
            expect(rewriteUrl.origin).toBe('https://analytics.company.com')
            expect(rewriteUrl.pathname).toBe('/static/recorder.js')
        })

        it.each(['/ingest', 'ftp://us.i.posthog.com', 'https://user:pass@us.i.posthog.com'])(
            'warns and returns 400 when explicit proxy.host is invalid (%s)',
            async (invalidHost) => {
                const warnSpy = vi.spyOn(console, 'warn').mockImplementation()

                try {
                    const middleware = postHogMiddleware({
                        projectToken: 'phc_test123',
                        proxy: { host: invalidHost },
                    })

                    const response = await middleware(new MockNextRequest('https://example.com/ingest/e/') as any)

                    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Invalid proxy.host'))
                    expect(response.status).toBe(400)
                    expect(mockNextResponseRewrite).not.toHaveBeenCalled()
                } finally {
                    warnSpy.mockRestore()
                }
            }
        )

        it('does not route /static/../e/ to the assets host', async () => {
            const middleware = postHogMiddleware({
                projectToken: 'phc_test123',
                proxy: true,
            })
            const req = new MockNextRequest(
                'https://example.com/ingest/static/../e/',
                {},
                { rawPathname: '/ingest/static/../e/' }
            )

            await middleware(req as any)

            const rewriteUrl: URL = mockNextResponseRewrite.mock.calls[0][0]
            expect(rewriteUrl.origin).toBe('https://us.i.posthog.com')
            expect(rewriteUrl.pathname).toBe('/e/')
        })

        it.each(['/ingest//a:b', '/ingest//[::1', '/ingest/\\a:b', '/ingest//user:pass@us.i.posthog.com/e'])(
            'returns 400 without throwing for crafted path %s',
            async (rawPathname) => {
                const middleware = postHogMiddleware({
                    projectToken: 'phc_test123',
                    proxy: true,
                })
                const req = new MockNextRequest('https://example.com/ingest/e/', {}, { rawPathname })

                const response = await middleware(req as any)

                expect(response.status).toBe(400)
                expect(mockNextResponseRewrite).not.toHaveBeenCalled()
            }
        )

        it.each(['/ingest/..%2fadmin', '/ingest/%2e%2e%2fadmin', '/ingest/..%5cadmin', '/ingest/static/..%2fe/'])(
            'returns 400 for percent-encoded path separator %s',
            async (rawPathname) => {
                const middleware = postHogMiddleware({
                    projectToken: 'phc_test123',
                    proxy: true,
                })
                const req = new MockNextRequest(`https://example.com${rawPathname}`, {}, { rawPathname })

                const response = await middleware(req as any)

                expect(response.status).toBe(400)
                expect(mockNextResponseConstructor).toHaveBeenCalledWith('Invalid rewrite destination', { status: 400 })
                expect(mockNextResponseRewrite).not.toHaveBeenCalled()
            }
        )

        it('preserves base path on custom proxy.host and blocks traversal out of it', async () => {
            const middleware = postHogMiddleware({
                projectToken: 'phc_test123',
                proxy: { host: 'https://internal.corp/posthog' },
            })

            await middleware(new MockNextRequest('https://example.com/ingest/e/') as any)
            expect(mockNextResponseRewrite).toHaveBeenCalledTimes(1)
            expect(mockNextResponseRewrite.mock.calls[0][0].href).toBe('https://internal.corp/posthog/e/')

            mockNextResponseRewrite.mockClear()
            const traversal = await middleware(
                new MockNextRequest('https://example.com/ingest/e/', {}, { rawPathname: '/ingest/../../admin' }) as any
            )
            expect(traversal.status).toBe(400)
            expect(mockNextResponseRewrite).not.toHaveBeenCalled()
        })

        it('warns and rejects proxy requests with 400 when NEXT_PUBLIC_POSTHOG_HOST is a relative path', async () => {
            process.env.NEXT_PUBLIC_POSTHOG_HOST = '/ingest'
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation()

            try {
                const middleware = postHogMiddleware({
                    projectToken: 'phc_test123',
                    proxy: true,
                })
                const response = await middleware(new MockNextRequest('https://example.com/ingest/e/') as any)

                expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('NEXT_PUBLIC_POSTHOG_HOST'))
                expect(response.status).toBe(400)
                expect(mockNextResponseRewrite).not.toHaveBeenCalled()
            } finally {
                warnSpy.mockRestore()
            }
        })

        it.each(['PUT', 'DELETE', 'PATCH'])('returns 405 for disallowed proxy method %s', async (method) => {
            const middleware = postHogMiddleware({
                projectToken: 'phc_test123',
                proxy: true,
            })
            const req = new MockNextRequest('https://example.com/ingest/e/', {}, { method })

            const response = await middleware(req as any)

            expect(response.status).toBe(405)
            expect(response.headers.get('allow')).toBe('GET, POST, OPTIONS, HEAD')
            expect(mockNextResponseRewrite).not.toHaveBeenCalled()
        })

        it('preserves query string on proxy', async () => {
            const middleware = postHogMiddleware({
                projectToken: 'phc_test123',
                proxy: true,
            })
            const req = new MockNextRequest('https://example.com/ingest/flags?v=2')

            await middleware(req as any)

            const rewriteUrl: URL = mockNextResponseRewrite.mock.calls[0][0]
            expect(rewriteUrl.pathname).toBe('/flags')
            expect(rewriteUrl.search).toBe('?v=2')
        })

        it('does not proxy non-ingest paths', async () => {
            const middleware = postHogMiddleware({
                projectToken: 'phc_test123',
                proxy: true,
            })
            const req = new MockNextRequest('https://example.com/about')

            await middleware(req as any)

            expect(mockNextResponseRewrite).not.toHaveBeenCalled()
            expect(mockNextResponseNext).toHaveBeenCalled()
        })

        it('does not proxy paths that only partially match the prefix', async () => {
            const middleware = postHogMiddleware({
                projectToken: 'phc_test123',
                proxy: true,
            })
            const req = new MockNextRequest('https://example.com/ingestion')

            await middleware(req as any)

            expect(mockNextResponseRewrite).not.toHaveBeenCalled()
            expect(mockNextResponseNext).toHaveBeenCalled()
        })

        it('returns 400 for invalid proxy requests', async () => {
            const middleware = postHogMiddleware({
                projectToken: 'phc_test123',
                proxy: true,
            })
            const ingestionUrl = 'https://example.com/ingest/'
            const additionalPath = 'favicon.ico'
            const req = new MockNextRequest(`${ingestionUrl}/${additionalPath}`)

            const response = await middleware(req as any)

            expect(response.status).toBe(400)
            expect(mockNextResponseConstructor).toHaveBeenCalledWith('Invalid rewrite destination', { status: 400 })
            expect(mockNextResponseRewrite).not.toHaveBeenCalled()
        })

        it('does not seed cookie on proxied requests', async () => {
            const middleware = postHogMiddleware({
                projectToken: 'phc_test123',
                proxy: true,
            })
            const req = new MockNextRequest('https://example.com/ingest/e/')

            await middleware(req as any)

            expect(mockCookiesSet).not.toHaveBeenCalled()
        })

        it('proxies exact prefix path to root', async () => {
            const middleware = postHogMiddleware({
                projectToken: 'phc_test123',
                proxy: true,
            })
            const req = new MockNextRequest('https://example.com/ingest')

            await middleware(req as any)

            const rewriteUrl: URL = mockNextResponseRewrite.mock.calls[0][0]
            expect(rewriteUrl.pathname).toBe('/')
        })

        it('supports custom pathPrefix', async () => {
            const middleware = postHogMiddleware({
                projectToken: 'phc_test123',
                proxy: { pathPrefix: '/ph-proxy' },
            })
            const req = new MockNextRequest('https://example.com/ph-proxy/e/')

            await middleware(req as any)

            const rewriteUrl: URL = mockNextResponseRewrite.mock.calls[0][0]
            expect(rewriteUrl.origin).toBe('https://us.i.posthog.com')
            expect(rewriteUrl.pathname).toBe('/e/')
        })

        it('normalizes pathPrefix without leading slash', async () => {
            const middleware = postHogMiddleware({
                projectToken: 'phc_test123',
                proxy: { pathPrefix: 'ingest' },
            })
            const req = new MockNextRequest('https://example.com/ingest/e/')

            await middleware(req as any)

            expect(mockNextResponseRewrite).toHaveBeenCalled()
            const rewriteUrl: URL = mockNextResponseRewrite.mock.calls[0][0]
            expect(rewriteUrl.pathname).toBe('/e/')
        })

        it.each(['', '   ', '/', '///'])(
            'falls back to /ingest instead of proxying the whole site when pathPrefix is %j',
            async (pathPrefix) => {
                const middleware = postHogMiddleware({
                    projectToken: 'phc_test123',
                    proxy: { pathPrefix },
                })

                await middleware(new MockNextRequest('https://example.com/about') as any)
                expect(mockNextResponseRewrite).not.toHaveBeenCalled()
                expect(mockNextResponseNext).toHaveBeenCalled()

                await middleware(new MockNextRequest('https://example.com/ingest/e/') as any)
                expect(mockNextResponseRewrite).toHaveBeenCalledTimes(1)
            }
        )

        it('supports custom host', async () => {
            const middleware = postHogMiddleware({
                projectToken: 'phc_test123',
                proxy: { host: 'https://eu.i.posthog.com' },
            })
            const req = new MockNextRequest('https://example.com/ingest/e/')

            await middleware(req as any)

            const rewriteUrl: URL = mockNextResponseRewrite.mock.calls[0][0]
            expect(rewriteUrl.origin).toBe('https://eu.i.posthog.com')
            expect(rewriteUrl.pathname).toBe('/e/')
        })

        it('trims custom proxy host before rewriting', async () => {
            const middleware = postHogMiddleware({
                projectToken: 'phc_test123',
                proxy: { host: '  https://eu.i.posthog.com/\t ' },
            })
            const req = new MockNextRequest('https://example.com/ingest/e/')

            await middleware(req as any)

            const rewriteUrl: URL = mockNextResponseRewrite.mock.calls[0][0]
            expect(rewriteUrl.origin).toBe('https://eu.i.posthog.com')
            expect(rewriteUrl.pathname).toBe('/e/')
        })

        it('has no effect when proxy is false', async () => {
            const middleware = postHogMiddleware({
                projectToken: 'phc_test123',
                proxy: false,
            })
            const req = new MockNextRequest('https://example.com/ingest/e/')

            await middleware(req as any)

            expect(mockNextResponseRewrite).not.toHaveBeenCalled()
            expect(mockNextResponseNext).toHaveBeenCalled()
        })

        it('has no effect when proxy is undefined', async () => {
            const middleware = postHogMiddleware({
                projectToken: 'phc_test123',
            })
            const req = new MockNextRequest('https://example.com/ingest/e/')

            await middleware(req as any)

            expect(mockNextResponseRewrite).not.toHaveBeenCalled()
            expect(mockNextResponseNext).toHaveBeenCalled()
        })
    })

    describe('consent awareness', () => {
        const CONSENT_COOKIE = '__ph_opt_in_out_phc_test123'

        it('does not seed identity cookie when opted out (consent cookie = 0)', async () => {
            const middleware = postHogMiddleware({ projectToken: 'phc_test123' })
            const req = new MockNextRequest('https://example.com/', {
                [CONSENT_COOKIE]: '0',
            })

            await middleware(req as any)
            expect(mockCookiesSet).not.toHaveBeenCalled()
        })

        it('seeds identity cookie when opted in (consent cookie = 1)', async () => {
            const middleware = postHogMiddleware({ projectToken: 'phc_test123' })
            const req = new MockNextRequest('https://example.com/', {
                [CONSENT_COOKIE]: '1',
            })

            await middleware(req as any)
            expect(mockCookiesSet).toHaveBeenCalledWith(COOKIE_NAME, expect.any(String), expect.any(Object))
        })

        it('does not seed or delete cookies when seedAnonymousCookie is false, even with consent cookies present', async () => {
            const middleware = postHogMiddleware({
                projectToken: 'phc_test123',
                seedAnonymousCookie: false,
            })

            await middleware(new MockNextRequest('https://example.com/', { [CONSENT_COOKIE]: '1' }) as any)
            expect(mockCookiesSet).not.toHaveBeenCalled()

            await middleware(
                new MockNextRequest('https://example.com/', {
                    [COOKIE_NAME]: JSON.stringify({ distinct_id: 'user_123' }),
                    [CONSENT_COOKIE]: '0',
                }) as any
            )
            expect(mockCookiesDelete).not.toHaveBeenCalled()
        })

        it('defers seeding until opted in when consent.opt_out_capturing_by_default is true', async () => {
            const middleware = postHogMiddleware({
                projectToken: 'phc_test123',
                consent: { opt_out_capturing_by_default: true },
            })

            await middleware(new MockNextRequest('https://example.com/') as any)
            expect(mockCookiesSet).not.toHaveBeenCalled()

            await middleware(new MockNextRequest('https://example.com/', { [CONSENT_COOKIE]: '1' }) as any)
            expect(mockCookiesSet).toHaveBeenCalledWith(COOKIE_NAME, expect.any(String), expect.any(Object))
        })

        it('seeds when no consent cookie and seedAnonymousCookie is true (default)', async () => {
            const middleware = postHogMiddleware({ projectToken: 'phc_test123' })
            const req = new MockNextRequest('https://example.com/')

            await middleware(req as any)
            expect(mockCookiesSet).toHaveBeenCalled()
        })

        it('deletes existing identity cookie when opted out', async () => {
            const middleware = postHogMiddleware({ projectToken: 'phc_test123' })
            const req = new MockNextRequest('https://example.com/', {
                [COOKIE_NAME]: JSON.stringify({
                    distinct_id: 'user_123',
                    $device_id: 'device_abc',
                }),
                [CONSENT_COOKIE]: '0',
            })

            await middleware(req as any)
            expect(mockCookiesDelete).toHaveBeenCalledWith(COOKIE_NAME)
        })

        it('deletes malformed identity cookie when opted out', async () => {
            const middleware = postHogMiddleware({ projectToken: 'phc_test123' })
            const req = new MockNextRequest('https://example.com/', {
                [COOKIE_NAME]: 'not-valid-json',
                [CONSENT_COOKIE]: '0',
            })

            await middleware(req as any)
            expect(mockCookiesDelete).toHaveBeenCalledWith(COOKIE_NAME)
        })

        it('respects consent.consent_persistence_name and consent.opt_out_capturing_cookie_prefix', async () => {
            const byName = postHogMiddleware({
                projectToken: 'phc_test123',
                consent: { consent_persistence_name: 'my_consent' },
            })
            await byName(new MockNextRequest('https://example.com/', { my_consent: '0' }) as any)
            expect(mockCookiesSet).not.toHaveBeenCalled()

            const byPrefix = postHogMiddleware({
                projectToken: 'phc_test123',
                consent: { opt_out_capturing_cookie_prefix: 'custom_opt_' },
            })
            await byPrefix(new MockNextRequest('https://example.com/', { custom_opt_phc_test123: '0' }) as any)
            expect(mockCookiesSet).not.toHaveBeenCalled()
        })

        it('treats conflicting duplicate consent cookies in the raw Cookie header as opted out in either order', async () => {
            const middleware = postHogMiddleware({ projectToken: 'phc_test123' })
            const identityCookie = JSON.stringify({ distinct_id: 'user_123' })
            const encodedIdentity = encodeURIComponent(identityCookie)

            for (const [consentCookies, lastConsentValue] of [
                [`${CONSENT_COOKIE}=0; ${CONSENT_COOKIE}=1`, '1'],
                [`${CONSENT_COOKIE}=1; ${CONSENT_COOKIE}=0`, '0'],
            ] as const) {
                mockCookiesSet.mockClear()
                mockCookiesDelete.mockClear()
                const req = new MockNextRequest(
                    'https://example.com/',
                    // Simulate Next.js collapsing duplicates last-wins in request.cookies
                    { [COOKIE_NAME]: identityCookie, [CONSENT_COOKIE]: lastConsentValue },
                    { headers: { cookie: `${COOKIE_NAME}=${encodedIdentity}; ${consentCookies}` } }
                )

                await middleware(req as any)
                expect(mockCookiesSet).not.toHaveBeenCalled()
                expect(mockCookiesDelete).toHaveBeenCalledWith(COOKIE_NAME)
            }
        })

        it('uses the first duplicate identity cookie from the raw Cookie header when deciding whether to seed', async () => {
            const middleware = postHogMiddleware({ projectToken: 'phc_test123' })
            const validIdentity = JSON.stringify({ distinct_id: 'user_123' })
            const encodedValid = encodeURIComponent(validIdentity)

            // Valid first + corrupt second: first-wins finds a valid identity and does not re-seed
            const validFirstReq = new MockNextRequest(
                'https://example.com/',
                { [COOKIE_NAME]: 'not-json' },
                { headers: { cookie: `${COOKIE_NAME}=${encodedValid}; ${COOKIE_NAME}=not-json` } }
            )
            await middleware(validFirstReq as any)
            expect(mockCookiesSet).not.toHaveBeenCalled()

            // Corrupt first + valid second: first-wins sees invalid state and seeds an anonymous cookie
            mockCookiesSet.mockClear()
            const corruptFirstReq = new MockNextRequest(
                'https://example.com/',
                { [COOKIE_NAME]: validIdentity },
                { headers: { cookie: `${COOKIE_NAME}=not-json; ${COOKIE_NAME}=${encodedValid}` } }
            )
            await middleware(corruptFirstReq as any)
            expect(mockCookiesSet).toHaveBeenCalledWith(COOKIE_NAME, expect.any(String), expect.any(Object))
        })
    })
})
