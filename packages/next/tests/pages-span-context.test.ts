// @vitest-environment node
import { context, trace, ROOT_CONTEXT, SpanKind, type Attributes } from '@opentelemetry/api'
import { isUndefined } from '@posthog/core'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import {
    BasicTracerProvider,
    InMemorySpanExporter,
    SimpleSpanProcessor,
    SamplingDecision,
} from '@opentelemetry/sdk-trace-base'
import type { GetServerSidePropsContext, NextApiRequest, NextApiResponse } from 'next'
import { PostHog, type IPostHog } from 'posthog-node'
import { createPostHog, type PagesPostHogContext } from '../src/pages/createPostHog.js'
import { createPostHogSpanContext } from '../src/pages-otel.js'

const { cachedClient } = vi.hoisted(() => ({ cachedClient: vi.fn() }))
vi.mock('../src/server/clientCache.node.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../src/server/clientCache.node.js')>()
    return { ...actual, getOrCreateNodeClient: cachedClient }
})

function createPagesRequest(
    extraHeaders: Record<string, string> = {},
    cookies: Record<string, string> = {}
): { ctx: GetServerSidePropsContext; req: NextApiRequest; res: NextApiResponse } {
    const cookieHeader = Object.entries(cookies)
        .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
        .join('; ')
    const headers: Record<string, string> = {
        ...(cookieHeader ? { cookie: cookieHeader } : {}),
        ...extraHeaders,
    }
    const req = { headers, cookies } as unknown as NextApiRequest
    const res = {} as unknown as NextApiResponse
    const ctx = {
        req,
        res,
        query: {},
        resolvedUrl: '/dashboard',
    } as unknown as GetServerSidePropsContext
    return { ctx, req, res }
}

describe('Next.js Pages Router optional span context (@posthog/next/pages/otel)', () => {
    const manager = new AsyncLocalStorageContextManager()
    let client: PostHog
    let provider: BasicTracerProvider
    let exporter: InMemorySpanExporter
    const config = { projectToken: 'phc_test', options: { host: 'https://example.com' } }

    beforeAll(() => context.setGlobalContextManager(manager.enable()))
    afterAll(() => {
        context.disable()
        manager.disable()
    })
    beforeEach(() => {
        cachedClient.mockReset()
        client = new PostHog('phc_test', {
            disableCompression: true,
            fetch: async () => ({
                status: 200,
                text: async () => '{"results":{}}',
                json: async () => ({ results: {} }),
            }),
        })
        cachedClient.mockResolvedValue(client)
        exporter = new InMemorySpanExporter()
    })
    afterEach(async () => {
        await provider?.shutdown()
        await client.shutdown()
    })

    async function setup(overrides = {}) {
        const bridge = createPostHogSpanContext({ ...config, ...overrides })
        provider = new BasicTracerProvider({
            spanProcessors: [await bridge.createContextSpanProcessor(), new SimpleSpanProcessor(exporter)],
        })
        return { bridge, tracer: provider.getTracer('next-pages-test') }
    }

    it.each([{}, { sessionId: 'explicit-session', posthogDistinctId: 'explicit-person' }])(
        'enriches the nearest server ancestor from GetServerSidePropsContext and preserves %j',
        async (attributes: Attributes) => {
            const { bridge, tracer } = await setup()
            const { ctx } = createPagesRequest({
                'x-posthog-session-id': 'header-session',
                'x-posthog-distinct-id': 'header-person',
            })
            const outer = tracer.startSpan('outer', { kind: SpanKind.SERVER })
            await context.with(trace.setSpan(ROOT_CONTEXT, outer), async () => {
                await tracer.startActiveSpan('nearest', { kind: SpanKind.SERVER, attributes }, async (server) => {
                    await tracer.startActiveSpan('inner', async (inner) => {
                        await bridge.withPostHogContext(ctx, async () => {
                            await Promise.resolve()
                            tracer.startSpan('child').end()
                        })
                        inner.end()
                    })
                    server.end()
                })
            })
            outer.end()
            await provider.forceFlush()
            const spans = exporter.getFinishedSpans()
            expect(spans.find((span) => span.name === 'nearest')?.attributes).toEqual({
                sessionId: 'header-session',
                posthogDistinctId: 'header-person',
                ...attributes,
            })
            expect(spans.find((span) => span.name === 'outer')?.attributes).toEqual({})
            expect(spans.find((span) => span.name === 'child')?.attributes).toEqual({
                sessionId: 'header-session',
                posthogDistinctId: 'header-person',
            })
        }
    )

    it('supports Pages Router API route (req, res, work) and { req, res } structural context', async () => {
        const getDistinctId = vi.fn((ctx: PagesPostHogContext) => {
            expect(ctx.req).toBeDefined()
            expect(ctx.res).toBeDefined()
            return String(ctx.req.headers['x-auth-user'] ?? '')
        })
        const { bridge, tracer } = await setup({ getDistinctId })

        const api = createPagesRequest({
            'x-posthog-session-id': 'api-session',
            'x-posthog-distinct-id': 'client-id',
            'x-auth-user': 'trusted-api-user',
        })
        const apiResult = await bridge.withPostHogContext(api.req, api.res, async (requestClient) => {
            expect(requestClient.getContext()?.distinctId).toBe('trusted-api-user')
            tracer.startSpan('api-child').end()
            return 'api-ok'
        })
        expect(apiResult).toBe('api-ok')

        const structural = createPagesRequest(
            {},
            {
                ph_phc_test_posthog: JSON.stringify({
                    distinct_id: 'cookie-user',
                    $sesid: [Date.now(), 'cookie-session', Date.now()],
                }),
            }
        )
        const structuralResult = await bridge.withPostHogContext(
            { req: structural.req, res: structural.res },
            async () => {
                tracer.startSpan('structural-child').end()
                return 'structural-ok'
            }
        )
        expect(structuralResult).toBe('structural-ok')

        await provider.forceFlush()
        const spans = exporter.getFinishedSpans()
        expect(spans.find((s) => s.name === 'api-child')?.attributes).toEqual({
            sessionId: 'api-session',
            posthogDistinctId: 'trusted-api-user',
        })
        expect(spans.find((s) => s.name === 'structural-child')?.attributes).toEqual({
            sessionId: 'cookie-session',
            posthogDistinctId: 'cookie-user',
        })
        expect(getDistinctId).toHaveBeenCalledTimes(2)
    })

    it('does not guess server ancestry across a sampler-dropped span', async () => {
        const bridge = createPostHogSpanContext(config)
        provider = new BasicTracerProvider({
            sampler: {
                shouldSample: (_parent, _traceId, name) => ({
                    decision: name === 'dropped' ? SamplingDecision.NOT_RECORD : SamplingDecision.RECORD_AND_SAMPLED,
                }),
                toString: () => 'drop-intermediate',
            },
            spanProcessors: [await bridge.createContextSpanProcessor(), new SimpleSpanProcessor(exporter)],
        })
        const tracer = provider.getTracer('sampled-gap')
        const { ctx } = createPagesRequest({
            'x-posthog-session-id': 'header-session',
            'x-posthog-distinct-id': 'header-person',
        })
        await tracer.startActiveSpan('server', { kind: SpanKind.SERVER }, async (server) => {
            await tracer.startActiveSpan('dropped', async (dropped) => {
                expect(dropped.isRecording()).toBe(false)
                await tracer.startActiveSpan('inner', async (inner) => {
                    await bridge.withPostHogContext(ctx, () => tracer.startSpan('child').end())
                    inner.end()
                })
                dropped.end()
            })
            server.end()
        })
        await provider.forceFlush()
        const spans = exporter.getFinishedSpans()
        expect(spans.find((span) => span.name === 'server')?.attributes).toEqual({})
        expect(spans.some((span) => span.name === 'dropped')).toBe(false)
        for (const name of ['inner', 'child']) {
            expect(spans.find((span) => span.name === name)?.attributes).toEqual({
                sessionId: 'header-session',
                posthogDistinctId: 'header-person',
            })
        }
    })

    it('uses the configured cached client at startup without reading a request and shares config with @posthog/next/pages createPostHog', async () => {
        const getDistinctId = vi.fn((_ctx: PagesPostHogContext) => 'trusted-person')
        const sharedConfig = { ...config, getDistinctId }
        const { bridge } = await setup({ getDistinctId })
        expect(getDistinctId).not.toHaveBeenCalled()

        const { ctx } = createPagesRequest({ 'x-posthog-session-id': 'sess-1' })
        const scoped = await createPostHog(sharedConfig).getPostHog(ctx)
        expect(scoped.getContext()?.distinctId).toBe('trusted-person')

        await bridge.withPostHogContext(ctx, (requestClient) =>
            expect(requestClient.getContext()?.distinctId).toBe('trusted-person')
        )
        expect(getDistinctId).toHaveBeenCalledTimes(2)
        expect(cachedClient).toHaveBeenLastCalledWith(config.projectToken, config.options, {
            callerLabel: 'createPostHogSpanContext',
        })
    })

    it.each([
        ['deprecated apiKey', { apiKey: 'phc_legacy' }, 'phc_legacy'],
        ['projectToken over deprecated apiKey', { projectToken: 'phc_new', apiKey: 'phc_legacy' }, 'phc_new'],
    ])('accepts %s in createContextSpanProcessor and withPostHogContext', async (_case, tokenConfig, expected) => {
        const options = { host: 'https://example.com' }
        const bridge = createPostHogSpanContext({ ...tokenConfig, options })
        const { ctx } = createPagesRequest()

        await bridge.createContextSpanProcessor()
        expect(cachedClient).toHaveBeenLastCalledWith(expected, options, {
            callerLabel: 'createPostHogSpanContext',
        })

        cachedClient.mockClear()
        await bridge.withPostHogContext(ctx, () => undefined)
        expect(cachedClient).toHaveBeenLastCalledWith(expected, options, {
            callerLabel: 'createPostHogSpanContext',
        })
    })

    it.each(['success', 'failure'])('keeps context for async SDK work after %s', async (outcome) => {
        const { bridge, tracer } = await setup()
        const { ctx } = createPagesRequest({
            'x-posthog-session-id': 'header-session',
            'x-posthog-distinct-id': 'header-person',
        })
        let requestContext: ReturnType<IPostHog['getContext']>
        let release!: () => void
        let work!: Promise<void>
        const result = bridge.withPostHogContext(ctx, (requestClient) => {
            requestContext = requestClient.getContext()
            work = requestClient.withSpan('job', async () => {
                await new Promise<void>((resolve) => {
                    release = resolve
                })
                tracer.startSpan('late-work').end()
            })
            if (outcome === 'failure') throw new Error('request failure')
            return 'ok'
        })
        if (outcome === 'failure') await expect(result).rejects.toThrow('request failure')
        else expect(await result).toBe('ok')
        release()
        await work
        await provider.forceFlush()
        const expected = { sessionId: requestContext?.sessionId, posthogDistinctId: requestContext?.distinctId }
        expect(expected.sessionId).toEqual(expect.any(String))
        expect(exporter.getFinishedSpans().map((span) => span.attributes)).toEqual([expected])
        expect(client.getContext()).toBeUndefined()
    })

    it.each(['0', '1'])('keeps consent=%s identity and resolver behavior', async (consent) => {
        const getDistinctId = vi.fn(() => 'trusted-person')
        const { bridge, tracer } = await setup({ getDistinctId })
        const { ctx } = createPagesRequest(
            {
                'x-posthog-session-id': 'request-session',
                'x-posthog-distinct-id': 'request-person',
            },
            { __ph_opt_in_out_phc_test: consent }
        )
        await bridge.withPostHogContext(ctx, (requestClient) => {
            expect(requestClient.getContext()?.distinctId).toBe(consent === '0' ? undefined : 'trusted-person')
            tracer.startSpan('child').end()
        })
        await provider.forceFlush()
        expect(exporter.getFinishedSpans()[0].attributes).toEqual(
            consent === '0' ? {} : { sessionId: 'request-session', posthogDistinctId: 'trusted-person' }
        )
        expect(getDistinctId).toHaveBeenCalledTimes(consent === '0' ? 0 : 1)
    })

    it('falls back to client identity when getDistinctId throws an ordinary error', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
        try {
            const { bridge } = await setup({
                getDistinctId: () => {
                    throw new Error('resolver failure')
                },
            })
            const { ctx } = createPagesRequest({
                'x-posthog-session-id': 'header-session',
                'x-posthog-distinct-id': 'header-person',
            })
            const distinctId = await bridge.withPostHogContext(
                ctx,
                (requestClient) => requestClient.getContext()?.distinctId
            )
            expect(distinctId).toBe('header-person')
            expect(client.getContext()).toBeUndefined()
        } finally {
            warnSpy.mockRestore()
        }
    })

    it('keeps nested application identity inside withPostHogContext', async () => {
        const { bridge } = await setup()
        const { ctx } = createPagesRequest({ 'x-posthog-distinct-id': 'header-person' })
        const distinctId = await bridge.withPostHogContext(ctx, (requestClient) =>
            requestClient.withContext(
                { distinctId: 'authenticated-person' },
                () => requestClient.getContext()?.distinctId
            )
        )
        expect(distinctId).toBe('authenticated-person')
    })

    it('isolates concurrent requests through awaited work', async () => {
        const { bridge, tracer } = await setup()
        await Promise.all(
            ['first', 'second'].map((id) => {
                const { req, res } = createPagesRequest({ 'x-posthog-session-id': id })
                return bridge.withPostHogContext(req, res, async () => {
                    await Promise.resolve()
                    tracer.startSpan(id).end()
                })
            })
        )
        await provider.forceFlush()
        expect(exporter.getFinishedSpans().map((span) => span.attributes)).toEqual(
            expect.arrayContaining([{ sessionId: 'first' }, { sessionId: 'second' }])
        )
    })

    it('guards shared singleton mutators on the non-opted-out client passed to withPostHogContext', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const shutdownSpy = vi.spyOn(client, 'shutdown')
        const overrideSpy = vi.spyOn(client, 'overrideFeatureFlags')
        const onSpy = vi.spyOn(client, 'on')
        const { bridge } = await setup()
        const { ctx } = createPagesRequest({ 'x-posthog-distinct-id': 'user-1' })

        try {
            await bridge.withPostHogContext(ctx, async (requestClient) => {
                await expect(requestClient.shutdown()).resolves.toBeUndefined()
                requestClient.overrideFeatureFlags(['flag-a'])
                const unsubscribe = (requestClient as any).on('capture', vi.fn())
                expect(typeof unsubscribe).toBe('function')
                expect(() => unsubscribe()).not.toThrow()
            })

            expect(shutdownSpy).not.toHaveBeenCalled()
            expect(overrideSpy).not.toHaveBeenCalled()
            expect(onSpy).not.toHaveBeenCalled()
            expect(warnSpy).toHaveBeenCalledTimes(3)
        } finally {
            warnSpy.mockRestore()
            shutdownSpy.mockRestore()
            overrideSpy.mockRestore()
            onSpy.mockRestore()
        }
    })

    it.each([
        ['consent config opt_out_capturing_by_default', { consent: { opt_out_capturing_by_default: true } }, undefined],
        ['consent cookie 0', {}, '0'],
    ])('drops captures and returns empty flags when opted out via %s', async (_label, overrides, consentCookie) => {
        const captureSpy = vi.spyOn(client, 'capture')
        const getAllFlagsSpy = vi.spyOn(client, 'getAllFlags')
        const evaluateFlagsSpy = vi.spyOn(client, 'evaluateFlags')
        const { bridge } = await setup(overrides)
        const { ctx } = createPagesRequest(
            { 'x-posthog-session-id': 'request-session', 'x-posthog-distinct-id': 'request-person' },
            consentCookie ? { __ph_opt_in_out_phc_test: consentCookie } : {}
        )

        try {
            await bridge.withPostHogContext(ctx, async (requestClient) => {
                requestClient.capture({ event: 'dropped_event' })
                expect(await requestClient.getAllFlags()).toEqual({})
                const evaluated = await requestClient.evaluateFlags()
                expect(evaluated.isEnabled('flag-a')).toBe(false)
                expect(evaluated.getFlag('flag-a')).toBeUndefined()
                expect(evaluated.onlyAccessed().keys).toEqual([])
            })

            expect(captureSpy).not.toHaveBeenCalled()
            expect(getAllFlagsSpy).not.toHaveBeenCalled()
            expect(evaluateFlagsSpy).not.toHaveBeenCalled()
        } finally {
            captureSpy.mockRestore()
            getAllFlagsSpy.mockRestore()
            evaluateFlagsSpy.mockRestore()
        }
    })

    it('rejects invalid runtime arguments with a TypeError', async () => {
        const { bridge } = await setup()
        const { req } = createPagesRequest()

        await expect((bridge.withPostHogContext as any)(() => {})).rejects.toThrow(TypeError)
        await expect((bridge.withPostHogContext as any)(req, () => {})).rejects.toThrow(TypeError)
        await expect(
            (bridge.withPostHogContext as any)(
                req,
                () => {},
                () => {}
            )
        ).rejects.toThrow(TypeError)
        await expect((bridge.withPostHogContext as any)(null, () => {})).rejects.toThrow(TypeError)
    })

    it('runs callback without enriching spans when projectToken is missing', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const originalToken = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN
        const originalLegacy = process.env.NEXT_PUBLIC_POSTHOG_KEY
        delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN
        delete process.env.NEXT_PUBLIC_POSTHOG_KEY

        try {
            const bridge = createPostHogSpanContext({ options: { host: 'https://example.com' } })
            provider = new BasicTracerProvider({
                spanProcessors: [await bridge.createContextSpanProcessor(), new SimpleSpanProcessor(exporter)],
            })
            const tracer = provider.getTracer('missing-token')
            const { ctx } = createPagesRequest({ 'x-posthog-session-id': 'ignored-session' })
            const result = await bridge.withPostHogContext(ctx, () => {
                tracer.startSpan('unconfigured').end()
                return 'done'
            })
            expect(result).toBe('done')
            await provider.forceFlush()
            expect(exporter.getFinishedSpans()[0].attributes).toEqual({})
        } finally {
            warnSpy.mockRestore()
            if (!isUndefined(originalToken)) process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = originalToken
            if (!isUndefined(originalLegacy)) process.env.NEXT_PUBLIC_POSTHOG_KEY = originalLegacy
        }
    })

    it('evicts a rejected createContextSpanProcessor promise so a subsequent call can recover', async () => {
        cachedClient.mockRejectedValueOnce(new Error('transient init failure'))
        const bridge = createPostHogSpanContext(config)

        await expect(bridge.createContextSpanProcessor()).rejects.toThrow('transient init failure')

        cachedClient.mockResolvedValueOnce(client)
        const processor = await bridge.createContextSpanProcessor()
        expect(processor).toBeDefined()
        expect(cachedClient).toHaveBeenCalledTimes(2)
    })

    it('tolerates a request object with missing headers without aborting the callback', async () => {
        const { bridge, tracer } = await setup()
        const result = await bridge.withPostHogContext({ req: {} as any, res: {} as any }, () => {
            tracer.startSpan('missing-headers').end()
            return 'ok'
        })
        expect(result).toBe('ok')
        await provider.forceFlush()
        expect(exporter.getFinishedSpans()[0].attributes).toEqual({})
    })
})
