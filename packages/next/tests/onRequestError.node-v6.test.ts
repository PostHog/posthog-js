// @vitest-environment node
import { PostHog } from 'posthog-node'
import { captureNextRequestError } from '../src/server/captureRequestError'

describe('captureNextRequestError with real posthog-node v6 client', () => {
    it.each([
        {
            name: 'route error via captureExceptionImmediate',
            context: { routerKind: 'App Router', routePath: '/api/orders', routeType: 'route' },
            expectedMechanism: { type: 'generic', handled: true },
            expectedExceptionSource: undefined,
        },
        {
            name: 'proxy error via captureImmediate',
            context: { routerKind: 'Pages Router', routePath: '/proxy', routeType: 'proxy' },
            expectedMechanism: { type: 'middleware', handled: false },
            expectedExceptionSource: 'nextjs.proxy',
        },
    ])(
        'captures a $name on capture v1 without deprecation errors',
        async ({ context, expectedMechanism, expectedExceptionSource }) => {
            const requests: Array<{ url: string; init?: RequestInit }> = []
            const client = new PostHog('phc_real_v6', {
                host: 'https://us.i.posthog.com',
                disableCompression: true,
                fetch: async (url, init) => {
                    requests.push({ url, init })
                    return { status: 200, text: async () => '{"results":{}}', json: async () => ({ results: {} }) }
                },
            })
            const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)

            try {
                await captureNextRequestError(
                    new Error('boom'),
                    {
                        method: 'POST',
                        path: '/api/orders?secret=1#frag',
                        headers: {
                            host: 'shop.example.com',
                            'x-posthog-distinct-id': 'user_v6',
                            'x-posthog-session-id': 'session_v6',
                        },
                    },
                    context,
                    {
                        apiKey: 'phc_real_v6',
                        serverOptions: { disableCaptureUrlHashes: true },
                    },
                    async () => client
                )

                expect(errorSpy).not.toHaveBeenCalled()
                expect(requests).toHaveLength(1)
                expect(requests[0].url).toBe('https://us.i.posthog.com/i/v1/analytics/events')
                expect(requests[0].init?.headers).toEqual(
                    expect.objectContaining({ Authorization: 'Bearer phc_real_v6' })
                )

                const body = JSON.parse(String(requests[0].init?.body))
                expect(body.batch).toHaveLength(1)
                expect(body.batch[0]).toMatchObject({
                    event: '$exception',
                    distinct_id: 'user_v6',
                    session_id: 'session_v6',
                    properties: expect.objectContaining({
                        $pathname: '/api/orders',
                        ...(expectedExceptionSource ? { $exception_source: expectedExceptionSource } : {}),
                        $exception_list: [
                            expect.objectContaining({ mechanism: expect.objectContaining(expectedMechanism) }),
                        ],
                    }),
                })
                if (!expectedExceptionSource) {
                    expect(body.batch[0].properties).not.toHaveProperty('$exception_source')
                }
            } finally {
                errorSpy.mockRestore()
                await client.shutdown()
            }
        }
    )
})
