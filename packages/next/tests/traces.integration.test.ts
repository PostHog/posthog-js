// @vitest-environment node
import { AsyncLocalStorage } from 'node:async_hooks'
import { isUndefined } from '@posthog/core'
import type { GetServerSidePropsContext } from 'next'
import { cookies, headers } from 'next/headers.js'
import { createPostHog } from '../src/server/createPostHog.js'
import { registerPostHog } from '../src/server/register.js'
import { createPostHog as createPagesPostHog } from '../src/pages/createPostHog.js'
import { resetNodeClientCache } from '../src/server/clientCache.node.js'

interface TestOtlpAttrValue {
    stringValue?: string
    intValue?: string
    doubleValue?: number
    boolValue?: boolean
}

interface TestOtlpKeyValue {
    key: string
    value: TestOtlpAttrValue
}

interface TestOtlpSpan {
    traceId: string
    spanId: string
    parentSpanId?: string
    name: string
    attributes?: TestOtlpKeyValue[]
    events?: Array<{ name: string }>
    status?: { code?: number; message?: string }
}

interface TestOtlpTracesPayload {
    resourceSpans: Array<{
        resource?: { attributes?: TestOtlpKeyValue[] }
        scopeSpans: Array<{ spans: TestOtlpSpan[] }>
    }>
}

vi.mock('next/headers.js', () => ({ cookies: vi.fn(), headers: vi.fn() }))
vi.mock('@vercel/functions', () => ({}))

type RequestStore = {
    headers: Headers
    cookies: Record<string, string>
}

interface CapturedFetchRequest {
    url: string
    body: unknown
}

function createFetchRecorder() {
    const requests: CapturedFetchRequest[] = []
    const fetchMock = vi.fn(async (url: string, init?: { body?: unknown }) => {
        let parsed: unknown = init?.body
        if (typeof init?.body === 'string') {
            try {
                parsed = JSON.parse(init.body)
            } catch {
                parsed = init.body
            }
        }
        requests.push({ url, body: parsed })
        return {
            status: 200,
            text: async () => '{}',
            json: async () => ({}),
        }
    })

    const tracePayloads = (): TestOtlpTracesPayload[] =>
        requests.filter((r) => r.url.includes('/i/v1/traces')).map((r) => r.body as TestOtlpTracesPayload)

    const sentSpans = (): TestOtlpSpan[] =>
        tracePayloads().flatMap((payload) =>
            payload.resourceSpans.flatMap((rs) => rs.scopeSpans.flatMap((ss) => ss.spans))
        )

    const logPayloads = (): Array<Record<string, unknown>> =>
        requests.filter((r) => r.url.includes('/i/v1/logs')).map((r) => r.body as Record<string, unknown>)

    return { fetchMock, requests, tracePayloads, sentSpans, logPayloads }
}

function getAttr(span: TestOtlpSpan, key: string): unknown {
    const attr = span.attributes?.find((a) => a.key === key)
    if (!attr) return undefined
    const v = attr.value
    if (!isUndefined(v.stringValue)) return v.stringValue
    if (!isUndefined(v.intValue)) return v.intValue
    if (!isUndefined(v.doubleValue)) return v.doubleValue
    if (!isUndefined(v.boolValue)) return v.boolValue
    return v
}

describe('Next.js built-in spans without OpenTelemetry', () => {
    const originalEnv = process.env
    const requestStorage = new AsyncLocalStorage<RequestStore>()
    let tokenSeq = 0

    const nextToken = (suffix: string) => `phc_traces_int_${++tokenSeq}_${suffix}`

    beforeEach(() => {
        vi.clearAllMocks()
        process.env = { ...originalEnv, NEXT_RUNTIME: 'nodejs' }
        vi.mocked(headers).mockImplementation(async () => (requestStorage.getStore()?.headers ?? new Headers()) as any)
        vi.mocked(cookies).mockImplementation(async () => {
            const store = requestStorage.getStore()?.cookies ?? {}
            return {
                get: (name: string) => (name in store ? { name, value: store[name] } : undefined),
                getAll: () => Object.entries(store).map(([name, value]) => ({ name, value })),
                has: (name: string) => name in store,
            } as any
        })
    })

    afterEach(async () => {
        await resetNodeClientCache()
    })

    afterAll(() => {
        process.env = originalEnv
    })

    it('exports OTLP spans from App Router getPostHog().withSpan with trusted distinctId, sessionId, and nested spans across separate getPostHog() calls', async () => {
        const projectToken = nextToken('app_nested')
        const host = 'https://traces-app-nested.example.com'
        const { fetchMock, tracePayloads, sentSpans } = createFetchRecorder()

        const { getPostHog } = createPostHog({
            projectToken,
            getDistinctId: async () => 'auth-user-42',
            options: {
                host,
                disableCompression: true,
                fetchRetryCount: 0,
                fetch: fetchMock as any,
                traces: {
                    serviceName: 'nextjs-checkout',
                    environment: 'test',
                },
            },
        })

        async function runInnerHelper() {
            const ph = await getPostHog()
            return ph.withSpan(
                'charge-card',
                { kind: 'client', attributes: { 'payment.provider': 'stripe' } },
                async () => {
                    await Promise.resolve()
                    return 'charged'
                }
            )
        }

        const result = await requestStorage.run(
            {
                headers: new Headers({
                    'x-posthog-distinct-id': 'spoofed-client-id',
                    'x-posthog-session-id': 'sess-app-123',
                }),
                cookies: {},
            },
            async () => {
                const posthog = await getPostHog()
                const value = await posthog.withSpan('POST /api/checkout', { kind: 'server' }, async (span) => {
                    span.setAttribute('cart.items', 3)
                    await Promise.resolve()
                    return runInnerHelper()
                })
                await posthog.flush()
                return value
            }
        )

        expect(result).toBe('charged')

        const payloads = tracePayloads()
        expect(payloads.length).toBeGreaterThan(0)
        const resourceAttrs = payloads[0].resourceSpans[0].resource?.attributes ?? []
        expect(resourceAttrs).toEqual(
            expect.arrayContaining([
                { key: 'service.name', value: { stringValue: 'nextjs-checkout' } },
                { key: 'deployment.environment', value: { stringValue: 'test' } },
            ])
        )

        const spans = sentSpans()
        expect(spans).toHaveLength(2)
        const outer = spans.find((s) => s.name === 'POST /api/checkout')!
        const inner = spans.find((s) => s.name === 'charge-card')!
        expect(outer).toBeDefined()
        expect(inner).toBeDefined()

        // Inner span nested under outer across await and separate getPostHog() calls
        expect(inner.traceId).toBe(outer.traceId)
        expect(inner.parentSpanId).toBe(outer.spanId)

        // Both spans carry trusted distinctId and sessionId
        for (const span of [outer, inner]) {
            expect(getAttr(span, 'posthogDistinctId')).toBe('auth-user-42')
            expect(getAttr(span, 'sessionId')).toBe('sess-app-123')
        }
        expect(getAttr(outer, 'cart.items')).toBe('3')
        expect(getAttr(inner, 'payment.provider')).toBe('stripe')
    })

    it('records callback errors on withSpan and rethrows them unchanged', async () => {
        const projectToken = nextToken('error')
        const host = 'https://traces-error.example.com'
        const { fetchMock, sentSpans } = createFetchRecorder()

        const { getPostHog } = createPostHog({
            projectToken,
            options: {
                host,
                disableCompression: true,
                fetchRetryCount: 0,
                fetch: fetchMock as any,
                traces: { serviceName: 'nextjs-error-test' },
            },
        })

        const boom = new Error('payment declined')
        await requestStorage.run(
            {
                headers: new Headers({
                    'x-posthog-distinct-id': 'user-err',
                    'x-posthog-session-id': 'sess-err',
                }),
                cookies: {},
            },
            async () => {
                const posthog = await getPostHog()
                await expect(
                    posthog.withSpan('charge', async () => {
                        await Promise.resolve()
                        throw boom
                    })
                ).rejects.toBe(boom)
                await posthog.flush()
            }
        )

        const [span] = sentSpans()
        expect(span.name).toBe('charge')
        expect(span.status?.code).toBe(2)
        expect(span.events?.some((e) => e.name === 'exception')).toBe(true)
        expect(getAttr(span, 'posthogDistinctId')).toBe('user-err')
        expect(getAttr(span, 'sessionId')).toBe('sess-err')
    })

    it('isolates concurrent requests across awaited withSpan work', async () => {
        const projectToken = nextToken('concurrent')
        const host = 'https://traces-concurrent.example.com'
        const { fetchMock, sentSpans } = createFetchRecorder()

        const { getPostHog } = createPostHog({
            projectToken,
            options: {
                host,
                disableCompression: true,
                fetchRetryCount: 0,
                fetch: fetchMock as any,
                traces: { serviceName: 'nextjs-concurrent' },
            },
        })

        await Promise.all([
            requestStorage.run(
                {
                    headers: new Headers({
                        'x-posthog-distinct-id': 'user-a',
                        'x-posthog-session-id': 'sess-a',
                    }),
                    cookies: {},
                },
                async () => {
                    const posthog = await getPostHog()
                    await posthog.withSpan('req-a', async () => {
                        await new Promise((r) => setTimeout(r, 15))
                        posthog.startSpan('child-a').end()
                    })
                }
            ),
            requestStorage.run(
                {
                    headers: new Headers({
                        'x-posthog-distinct-id': 'user-b',
                        'x-posthog-session-id': 'sess-b',
                    }),
                    cookies: {},
                },
                async () => {
                    const posthog = await getPostHog()
                    await posthog.withSpan('req-b', async () => {
                        await new Promise((r) => setTimeout(r, 5))
                        posthog.startSpan('child-b').end()
                    })
                }
            ),
        ])

        await requestStorage.run({ headers: new Headers(), cookies: {} }, async () => {
            const posthog = await getPostHog()
            await posthog.flush()
        })

        const spans = sentSpans()
        const reqA = spans.find((s) => s.name === 'req-a')!
        const childA = spans.find((s) => s.name === 'child-a')!
        const reqB = spans.find((s) => s.name === 'req-b')!
        const childB = spans.find((s) => s.name === 'child-b')!

        expect(childA.traceId).toBe(reqA.traceId)
        expect(childA.parentSpanId).toBe(reqA.spanId)
        expect(childB.traceId).toBe(reqB.traceId)
        expect(childB.parentSpanId).toBe(reqB.spanId)
        expect(reqA.traceId).not.toBe(reqB.traceId)

        expect(getAttr(reqA, 'posthogDistinctId')).toBe('user-a')
        expect(getAttr(childA, 'posthogDistinctId')).toBe('user-a')
        expect(getAttr(childA, 'sessionId')).toBe('sess-a')
        expect(getAttr(reqB, 'posthogDistinctId')).toBe('user-b')
        expect(getAttr(childB, 'posthogDistinctId')).toBe('user-b')
        expect(getAttr(childB, 'sessionId')).toBe('sess-b')
    })

    it('correlates posthog.logger calls with the active span traceId and spanId', async () => {
        const projectToken = nextToken('logs')
        const host = 'https://traces-logs.example.com'
        const { fetchMock, sentSpans, logPayloads } = createFetchRecorder()

        const { getPostHog } = createPostHog({
            projectToken,
            options: {
                host,
                disableCompression: true,
                fetchRetryCount: 0,
                fetch: fetchMock as any,
                traces: { serviceName: 'nextjs-logs' },
            },
        })

        await requestStorage.run(
            {
                headers: new Headers({
                    'x-posthog-distinct-id': 'user-log',
                    'x-posthog-session-id': 'sess-log',
                }),
                cookies: {},
            },
            async () => {
                const posthog = await getPostHog()
                await posthog.withSpan('log-op', async () => {
                    posthog.logger.info('order processed', { order_id: 'ord_1' })
                })
                await posthog.flush()
            }
        )

        const [span] = sentSpans()
        expect(span).toBeDefined()

        const logRecords = logPayloads().flatMap((p: any) =>
            (p.resourceLogs ?? []).flatMap((rl: any) => (rl.scopeLogs ?? []).flatMap((sl: any) => sl.logRecords ?? []))
        )
        expect(logRecords).toHaveLength(1)
        expect(logRecords[0].traceId).toBe(span.traceId)
        expect(logRecords[0].spanId).toBe(span.spanId)
    })

    it('flushes spans via waitUntil without requiring explicit flush() or shutdown()', async () => {
        const projectToken = nextToken('waituntil')
        const host = 'https://traces-waituntil.example.com'
        const { fetchMock, sentSpans } = createFetchRecorder()
        const waitUntilPromises: Promise<unknown>[] = []
        const waitUntil = vi.fn((p: Promise<unknown>) => {
            waitUntilPromises.push(p)
        })

        const { getPostHog } = createPostHog({
            projectToken,
            options: {
                host,
                disableCompression: true,
                fetchRetryCount: 0,
                fetch: fetchMock as any,
                waitUntil,
                waitUntilDebounceMs: 10,
                flushInterval: 60_000,
                traces: { serviceName: 'nextjs-waituntil', flushIntervalMs: 60_000 },
            },
        })

        await requestStorage.run(
            {
                headers: new Headers({ 'x-posthog-distinct-id': 'user-wu' }),
                cookies: {},
            },
            async () => {
                const posthog = await getPostHog()
                posthog.startSpan('bg-span').end()
            }
        )

        expect(waitUntil).toHaveBeenCalled()
        await Promise.all(waitUntilPromises)

        expect(sentSpans().map((s) => s.name)).toEqual(['bg-span'])
    })

    it('exports zero spans when opted out while preserving inbound traceparent pass-through', async () => {
        const projectToken = nextToken('opted_out')
        const host = 'https://traces-opted-out.example.com'
        const { fetchMock, sentSpans } = createFetchRecorder()

        const { getPostHog } = createPostHog({
            projectToken,
            options: {
                host,
                disableCompression: true,
                fetchRetryCount: 0,
                fetch: fetchMock as any,
                traces: { serviceName: 'nextjs-optout' },
            },
        })

        const inbound = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'
        const echoed = await requestStorage.run(
            {
                headers: new Headers({ 'x-posthog-distinct-id': 'user-optout' }),
                cookies: { [`__ph_opt_in_out_${projectToken}`]: '0' },
            },
            async () => {
                const posthog = await getPostHog()
                return posthog.withSpan('opted-out-op', { parent: inbound }, async (span) => {
                    await Promise.resolve()
                    expect(posthog.getActiveSpan()).toBe(span)
                    return span.traceparent()
                })
            }
        )

        expect(echoed).toBe(inbound)

        // Flush through an opted-in request to prove nothing was queued on the singleton
        await requestStorage.run({ headers: new Headers(), cookies: {} }, async () => {
            const posthog = await getPostHog()
            await posthog.flush()
        })
        expect(sentSpans()).toEqual([])
    })

    it('shares startup registerPostHog traces and beforeSpanSend with downstream createPostHog() without errors', async () => {
        const projectToken = nextToken('register_shared')
        const host = 'https://traces-register.example.com'
        const { fetchMock, sentSpans } = createFetchRecorder()
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const beforeSpanSend = vi.fn((span) => {
            delete span.attributes.secret
            return span
        })

        try {
            await registerPostHog({
                projectToken,
                host,
                serverOptions: {
                    disableCompression: true,
                    fetchRetryCount: 0,
                    fetch: fetchMock as any,
                    enableExceptionAutocapture: false,
                    traces: {
                        serviceName: 'startup-service',
                        beforeSpanSend,
                    },
                },
            })

            // Downstream createPostHog omits shared serverOptions and host, inheriting traces + beforeSpanSend.
            const { getPostHog } = createPostHog({ projectToken })

            await requestStorage.run(
                {
                    headers: new Headers({
                        'x-posthog-distinct-id': 'user-reg',
                        'x-posthog-session-id': 'sess-reg',
                    }),
                    cookies: {},
                },
                async () => {
                    const posthog = await getPostHog()
                    await posthog.withSpan(
                        'registered-op',
                        { attributes: { secret: 'redact-me', safe: 'ok' } },
                        () => {}
                    )
                    await posthog.flush()
                }
            )

            expect(errorSpy).not.toHaveBeenCalled()
            expect(warnSpy).not.toHaveBeenCalled()
            expect(beforeSpanSend).toHaveBeenCalledTimes(1)
            const [span] = sentSpans()
            expect(span.name).toBe('registered-op')
            expect(getAttr(span, 'secret')).toBeUndefined()
            expect(getAttr(span, 'safe')).toBe('ok')
            expect(getAttr(span, 'posthogDistinctId')).toBe('user-reg')
            expect(getAttr(span, 'sessionId')).toBe('sess-reg')
        } finally {
            errorSpy.mockRestore()
            warnSpy.mockRestore()
        }
    })

    it('exports spans with identity and session from Pages Router createPostHog().getPostHog(ctx)', async () => {
        const projectToken = nextToken('pages')
        const host = 'https://traces-pages.example.com'
        const { fetchMock, sentSpans } = createFetchRecorder()

        const { getPostHog } = createPagesPostHog({
            projectToken,
            options: {
                host,
                disableCompression: true,
                fetchRetryCount: 0,
                fetch: fetchMock as any,
                traces: { serviceName: 'nextjs-pages' },
            },
        })

        const ctx = {
            req: {
                headers: {
                    cookie: `ph_${projectToken}_posthog=${encodeURIComponent(
                        JSON.stringify({
                            distinct_id: 'pages-user',
                            $sesid: [Date.now(), 'pages-session', Date.now()],
                        })
                    )}`,
                },
            },
            res: {},
            query: {},
            resolvedUrl: '/dashboard',
        } as unknown as GetServerSidePropsContext

        const posthog = await getPostHog(ctx)
        await posthog.withSpan('gssp /dashboard', { kind: 'server' }, async () => {
            await Promise.resolve()
            posthog.startSpan('load-data').end()
        })
        await posthog.flush()

        const spans = sentSpans()
        expect(spans).toHaveLength(2)
        const outer = spans.find((s) => s.name === 'gssp /dashboard')!
        const inner = spans.find((s) => s.name === 'load-data')!
        expect(inner.traceId).toBe(outer.traceId)
        expect(inner.parentSpanId).toBe(outer.spanId)
        expect(getAttr(outer, 'posthogDistinctId')).toBe('pages-user')
        expect(getAttr(outer, 'sessionId')).toBe('pages-session')
        expect(getAttr(inner, 'posthogDistinctId')).toBe('pages-user')
        expect(getAttr(inner, 'sessionId')).toBe('pages-session')
    })
})
