// @vitest-environment node
import { AsyncLocalStorage } from 'node:async_hooks'
import { context, trace, ROOT_CONTEXT, SpanKind, type Attributes } from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import {
    BasicTracerProvider,
    InMemorySpanExporter,
    SimpleSpanProcessor,
    SamplingDecision,
} from '@opentelemetry/sdk-trace-base'
import { PostHog, type IPostHog } from 'posthog-node'
import { cookies, headers } from 'next/headers.js'
import { createPostHog } from '../src/server/createPostHog.js'
import { createPostHogSpanContext } from '../src/otel.js'

const { cachedClient } = vi.hoisted(() => ({ cachedClient: vi.fn() }))
vi.mock('../src/server/clientCache.node.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../src/server/clientCache.node.js')>()
    return { ...actual, getOrCreateNodeClient: cachedClient }
})
vi.mock('next/headers.js', () => ({ cookies: vi.fn(), headers: vi.fn() }))

describe('Next.js optional span context', () => {
    const manager = new AsyncLocalStorageContextManager()
    const requests = new AsyncLocalStorage<{ headers: Headers; consent?: string }>()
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
        client = new PostHog('phc_test', {
            disableCompression: true,
            fetch: async () => ({
                status: 200,
                text: async () => '{"results":{}}',
                json: async () => ({ results: {} }),
            }),
        })
        cachedClient.mockResolvedValue(client)
        const defaultHeaders = new Headers({
            'x-posthog-session-id': 'header-session',
            'x-posthog-distinct-id': 'header-person',
        })
        vi.mocked(headers).mockImplementation(async () => (requests.getStore()?.headers ?? defaultHeaders) as any)
        vi.mocked(cookies).mockImplementation(
            async () =>
                ({
                    get: (name: string) =>
                        name === '__ph_opt_in_out_phc_test' && requests.getStore()?.consent
                            ? { value: requests.getStore()?.consent }
                            : undefined,
                }) as any
        )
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
        return { bridge, tracer: provider.getTracer('next-test') }
    }

    it.each([{}, { sessionId: 'explicit-session', posthogDistinctId: 'explicit-person' }])(
        'enriches the nearest server ancestor and preserves %j',
        async (attributes: Attributes) => {
            const { bridge, tracer } = await setup()
            const outer = tracer.startSpan('outer', { kind: SpanKind.SERVER })
            await context.with(trace.setSpan(ROOT_CONTEXT, outer), async () => {
                await tracer.startActiveSpan('nearest', { kind: SpanKind.SERVER, attributes }, async (server) => {
                    await tracer.startActiveSpan('inner', async (inner) => {
                        await bridge.withPostHogContext(async () => {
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
        await tracer.startActiveSpan('server', { kind: SpanKind.SERVER }, async (server) => {
            await tracer.startActiveSpan('dropped', async (dropped) => {
                expect(dropped.isRecording()).toBe(false)
                await tracer.startActiveSpan('inner', async (inner) => {
                    await bridge.withPostHogContext(() => tracer.startSpan('child').end())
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

    it('uses the configured cached client at startup without reading a request', async () => {
        const getDistinctId = vi.fn(() => 'trusted-person')
        const { bridge } = await setup({ getDistinctId })
        expect(cookies).not.toHaveBeenCalled()
        expect(headers).not.toHaveBeenCalled()
        expect(getDistinctId).not.toHaveBeenCalled()
        const scoped = await createPostHog({ ...config, getDistinctId }).getPostHog()
        expect(scoped.getContext()?.distinctId).toBe('trusted-person')
        await bridge.withPostHogContext((requestClient) =>
            expect(requestClient.getContext()?.distinctId).toBe('trusted-person')
        )
        expect(getDistinctId).toHaveBeenCalledTimes(1)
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

        await bridge.createContextSpanProcessor()
        expect(cachedClient).toHaveBeenLastCalledWith(expected, options, {
            callerLabel: 'createPostHogSpanContext',
        })

        cachedClient.mockClear()
        await bridge.withPostHogContext(() => undefined)
        expect(cachedClient).toHaveBeenLastCalledWith(expected, options, {
            callerLabel: 'createPostHogSpanContext',
        })
    })

    it.each(['success', 'failure'])('keeps context for async SDK work after %s', async (outcome) => {
        const { bridge, tracer } = await setup()
        let requestContext: ReturnType<IPostHog['getContext']>
        let release!: () => void
        let work!: Promise<void>
        const result = bridge.withPostHogContext((requestClient) => {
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
        await requests.run(
            {
                headers: new Headers({
                    'x-posthog-session-id': 'request-session',
                    'x-posthog-distinct-id': 'request-person',
                }),
                consent,
            },
            () =>
                bridge.withPostHogContext((requestClient) => {
                    expect(requestClient.getContext()?.distinctId).toBe(consent === '0' ? undefined : 'trusted-person')
                    tracer.startSpan('child').end()
                })
        )
        await provider.forceFlush()
        expect(exporter.getFinishedSpans()[0].attributes).toEqual(
            consent === '0' ? {} : { sessionId: 'request-session', posthogDistinctId: 'trusted-person' }
        )
        expect(getDistinctId).toHaveBeenCalledTimes(consent === '0' ? 0 : 1)
    })

    it.each(['ordinary', 'redirect'])('preserves resolver %s errors', async (kind) => {
        const error = Object.assign(
            new Error('resolver failure'),
            kind === 'redirect' ? { digest: 'NEXT_REDIRECT;replace;/example;307;' } : {}
        )
        const { bridge } = await setup({
            getDistinctId: () => {
                throw error
            },
        })
        const run = bridge.withPostHogContext((requestClient) => requestClient.getContext()?.distinctId)
        if (kind === 'redirect') await expect(run).rejects.toBe(error)
        else expect(await run).toBe('header-person')
        expect(client.getContext()).toBeUndefined()
    })

    it.each([
        ['context lookups', (requestClient: IPostHog) => requestClient.getContext()?.distinctId],
        [
            'captures',
            (requestClient: IPostHog) => {
                const captured = new Promise<string>((resolve) =>
                    client.on('capture', (message) => resolve(message.distinct_id))
                )
                requestClient.capture({ event: 'nested' })
                return captured
            },
        ],
    ])('keeps nested application identity for %s', async (_, readDistinctId) => {
        const { bridge } = await setup()
        const distinctId = await bridge.withPostHogContext((requestClient) =>
            requestClient.withContext({ distinctId: 'authenticated-person' }, () => readDistinctId(requestClient))
        )
        expect(distinctId).toBe('authenticated-person')
    })

    it('isolates concurrent requests through awaited work', async () => {
        const { bridge, tracer } = await setup()
        await Promise.all(
            ['first', 'second'].map((id) =>
                requests.run({ headers: new Headers({ 'x-posthog-session-id': id }) }, () =>
                    bridge.withPostHogContext(async () => {
                        await Promise.resolve()
                        tracer.startSpan(id).end()
                    })
                )
            )
        )
        await provider.forceFlush()
        expect(exporter.getFinishedSpans().map((span) => span.attributes)).toEqual(
            expect.arrayContaining([{ sessionId: 'first' }, { sessionId: 'second' }])
        )
    })

    it('applies trusted getDistinctId from createPostHog().getPostHog() inside withPostHogContext without getDistinctId', async () => {
        const { bridge } = await setup()
        const { getPostHog } = createPostHog({ ...config, getDistinctId: () => 'trusted-person' })

        const captured = new Promise<string>((resolve) =>
            client.on('capture', (message) => resolve(message.distinct_id))
        )

        await bridge.withPostHogContext(async (requestClient) => {
            expect(requestClient.getContext()?.distinctId).toBe('header-person')
            const scoped = await getPostHog()
            expect(scoped.getContext()?.distinctId).toBe('trusted-person')
            scoped.capture({ event: 'trusted_event' })
        })

        expect(await captured).toBe('trusted-person')
    })

    it('guards shared singleton mutators on the non-opted-out client passed to withPostHogContext', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const shutdownSpy = vi.spyOn(client, 'shutdown')
        const overrideSpy = vi.spyOn(client, 'overrideFeatureFlags')
        const onSpy = vi.spyOn(client, 'on')
        const { bridge } = await setup()

        try {
            await bridge.withPostHogContext(async (requestClient) => {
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

        try {
            await requests.run(
                {
                    headers: new Headers({
                        'x-posthog-session-id': 'request-session',
                        'x-posthog-distinct-id': 'request-person',
                    }),
                    consent: consentCookie,
                },
                () =>
                    bridge.withPostHogContext(async (requestClient) => {
                        requestClient.capture({ event: 'dropped_event' })
                        expect(await requestClient.getAllFlags()).toEqual({})
                        const evaluated = await requestClient.evaluateFlags()
                        expect(evaluated.isEnabled('flag-a')).toBe(false)
                        expect(evaluated.getFlag('flag-a')).toBeUndefined()
                        expect(evaluated.onlyAccessed().keys).toEqual([])
                    })
            )

            expect(captureSpy).not.toHaveBeenCalled()
            expect(getAllFlagsSpy).not.toHaveBeenCalled()
            expect(evaluateFlagsSpy).not.toHaveBeenCalled()
        } finally {
            captureSpy.mockRestore()
            getAllFlagsSpy.mockRestore()
            evaluateFlagsSpy.mockRestore()
        }
    })
})
