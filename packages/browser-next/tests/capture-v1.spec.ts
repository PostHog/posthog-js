import * as gzip from '../src/platform/gzip'
import {
    buildCaptureV1Event,
    CAPTURE_V1_BATCH_TARGET_BYTES,
    sendCaptureV1Batches,
    type CaptureV1Message,
} from '../src/products/analytics/delivery/capture-v1'
import type { RequestRuntime } from '../src/platform/request'
import type { BrowserFetch } from '../src/core/types'

const message = (overrides: Partial<CaptureV1Message> = {}): CaptureV1Message => ({
    event: 'signed_up',
    uuid: 'event-uuid',
    distinct_id: 'person-1',
    timestamp: '2026-01-02T03:04:05.000Z',
    properties: {},
    ...overrides,
})

const runtime = (fetch: BrowserFetch | undefined): RequestRuntime => [
    {
        api: 'https://example.com/proxy',
        flags: 'https://example.com/proxy',
        assets: 'https://example.com/proxy',
        ui: 'https://example.com',
    },
    'ph_test',
    fetch,
    undefined,
    { remaining: 52_428 },
]

/** Runs a delivery under fake timers with deterministic midpoint jitter (3s, 6s, 12s), advancing through all retries. */
const withFakeTimers = async <T>(
    run: () => Promise<T>,
    { random = 0.5, now }: { random?: number; now?: number } = {}
): Promise<T> => {
    vi.useFakeTimers()
    if (now !== undefined) vi.setSystemTime(now)
    const perf = vi.spyOn(performance, 'now').mockImplementation(() => Date.now())
    const rand = vi.spyOn(Math, 'random').mockReturnValue(random)
    try {
        return await run()
    } finally {
        rand.mockRestore()
        perf.mockRestore()
        vi.useRealTimers()
    }
}

describe('Capture Analytics V1', () => {
    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('builds the root event shape without mutating the normalized message', () => {
        const input = message({
            properties: {
                token: 'ph_test',
                distinct_id: 'person-1',
                plan: 'pro',
                $device_id: 'device-1',
                $groups: { company: 'posthog' },
                $unset: ['old_property'],
                $set: { email: 'person@example.com' },
                $set_once: { source: 'docs' },
                $session_id: 'session-1',
                $window_id: 'window-1',
                $lib: 'web',
                $lib_version: '1.2.3',
            },
        })
        const snapshot = structuredClone(input)

        expect(buildCaptureV1Event(input)).toEqual({
            event: 'signed_up',
            uuid: 'event-uuid',
            distinct_id: 'person-1',
            timestamp: '2026-01-02T03:04:05.000Z',
            session_id: 'session-1',
            window_id: 'window-1',
            options: {},
            properties: {
                plan: 'pro',
                $device_id: 'device-1',
                $groups: { company: 'posthog' },
                $unset: ['old_property'],
                $set: { email: 'person@example.com' },
                $set_once: { source: 'docs' },
            },
        })
        expect(input).toEqual(snapshot)
    })

    it.each([
        ['$cookieless_mode', true, 'cookieless_mode', true],
        ['$cookieless_mode', ' 0 ', 'cookieless_mode', false],
        ['$ignore_sent_at', 1, 'disable_skew_correction', true],
        ['$process_person_profile', 'FALSE', 'process_person_profile', false],
        ['$product_tour_id', 'tour-1', 'product_tour_id', 'tour-1'],
    ] as const)('promotes %s into typed options', (property, value, option, expected) => {
        const event = buildCaptureV1Event(message({ properties: { [property]: value, keep: true } }))

        expect(event.options[option]).toBe(expected)
        expect(event.properties).toEqual({ keep: true })
    })

    it('strips malformed controls without rejecting the event', () => {
        expect(
            buildCaptureV1Event(
                message({ properties: { $cookieless_mode: 'maybe', $product_tour_id: 42, keep: true } })
            )
        ).toMatchObject({ options: {}, properties: { keep: true } })
    })

    it('ignores enumerable properties inherited by the option sentinel table', () => {
        Object.defineProperty(Object.prototype, 'inherited_capture_control', {
            configurable: true,
            enumerable: true,
            get: () => {
                throw new Error('inherited control was read')
            },
        })
        try {
            expect(buildCaptureV1Event(message())).toMatchObject({ options: {}, properties: {} })
        } finally {
            delete (Object.prototype as Record<string, unknown>).inherited_capture_control
        }
    })

    it('sends the exact Fetch request contract through a proxy path', async () => {
        const requests: Array<{ url: string; init: RequestInit }> = []
        const fetch: BrowserFetch = async (input, init = {}) => {
            requests.push({ url: String(input), init })
            return new Response('{"results":{}}', { status: 200 })
        }

        const result = await sendCaptureV1Batches(runtime(fetch), [message()], '1.2.3')

        expect(result).toMatchObject({ statusCode: 200, retry: [], drops: [] })
        expect(requests).toHaveLength(1)
        expect(requests[0]?.url).toBe('https://example.com/proxy/i/v1/analytics/events')
        expect(requests[0]?.init).toMatchObject({ method: 'POST', credentials: 'omit' })
        const headers = requests[0]?.init.headers as Record<string, string>
        expect(headers).toMatchObject({
            'Content-Type': 'application/json',
            Authorization: 'Bearer ph_test',
            'PostHog-Sdk-Info': 'posthog-js/1.2.3',
            'PostHog-Attempt': '1',
        })
        expect(headers['PostHog-Request-Id']).toMatch(/^[0-9a-f-]{36}$/)
        expect(headers['PostHog-Request-Timestamp']).toMatch(/^\d{4}-\d{2}-\d{2}T/)
        expect(headers).not.toHaveProperty('User-Agent')
        expect(headers).not.toHaveProperty('Content-Encoding')

        const body = JSON.parse(String(requests[0]?.init.body)) as Record<string, unknown>
        expect(body.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T/)
        expect(body.batch).toEqual([buildCaptureV1Event(message())])
        expect(body).not.toHaveProperty('api_key')
        expect(body).not.toHaveProperty('token')
        expect(body).not.toHaveProperty('sent_at')
    })

    describe('batch partitioning', () => {
        const requestBodies = (requests: RequestInit[]): string[] => requests.map(({ body }) => String(body))
        const many = (count: number) =>
            Array.from({ length: count }, (_, index) => message({ event: `event-${index}`, uuid: `uuid-${index}` }))

        it('partitions 101 events at the canonical 100-event boundary without reordering', async () => {
            const requests: RequestInit[] = []
            const fetch: BrowserFetch = async (_input, init = {}) => {
                requests.push(init)
                return new Response('{"results":{}}', { status: 200 })
            }
            const events = many(101)

            const result = await sendCaptureV1Batches(runtime(fetch), events, '1.2.3')

            expect(result).toMatchObject({ statusCode: 200, retry: [], drops: [] })
            const batches = requestBodies(requests).map((body) => JSON.parse(body).batch as CaptureV1Message[])
            expect(batches.map((batch) => batch.length)).toEqual([100, 1])
            expect(batches.flat().map(({ uuid }) => uuid)).toEqual(events.map(({ uuid }) => uuid))
        })

        it.each([
            ['ASCII', 'a'],
            ['multibyte', 'é'],
        ])('uses exact UTF-8 envelope bytes at the 5 MiB %s boundary', async (_label, padChar) => {
            const unitBytes = new TextEncoder().encode(padChar).length
            const base = [
                message({ uuid: 'first', properties: { value: '' } }),
                message({ uuid: 'second', properties: { value: '' } }),
            ]
            const emptyEnvelopeBytes = new TextEncoder().encode(
                `{"created_at":"2026-01-02T03:04:05.000Z","batch":[${base.map((m) => JSON.stringify(buildCaptureV1Event(m))).join(',')}]}`
            ).length
            const remaining = CAPTURE_V1_BATCH_TARGET_BYTES - emptyEnvelopeBytes
            const halfChars = Math.floor(remaining / (2 * unitBytes))
            const firstValue = padChar.repeat(halfChars)
            const exactSecondBytes = remaining - halfChars * unitBytes
            const secondValue =
                padChar.repeat(Math.floor(exactSecondBytes / unitBytes)) + 'x'.repeat(exactSecondBytes % unitBytes)

            const atBoundary: RequestInit[] = []
            await sendCaptureV1Batches(
                runtime(async (_input, init = {}) => {
                    atBoundary.push(init)
                    return new Response('{"results":{}}', { status: 200 })
                }),
                [
                    message({ uuid: 'first', properties: { value: firstValue } }),
                    message({ uuid: 'second', properties: { value: secondValue } }),
                ],
                '1.2.3'
            )

            const overBoundary: RequestInit[] = []
            await sendCaptureV1Batches(
                runtime(async (_input, init = {}) => {
                    overBoundary.push(init)
                    return new Response('{"results":{}}', { status: 200 })
                }),
                [
                    message({ uuid: 'first', properties: { value: firstValue } }),
                    message({ uuid: 'second', properties: { value: `${secondValue}x` } }),
                ],
                '1.2.3'
            )

            expect(atBoundary).toHaveLength(1)
            expect(new TextEncoder().encode(String(atBoundary[0]?.body))).toHaveLength(CAPTURE_V1_BATCH_TARGET_BYTES)
            expect(overBoundary).toHaveLength(2)
        })

        it('sends one event alone when it exceeds the soft 5 MiB byte target', async () => {
            const requests: RequestInit[] = []
            await sendCaptureV1Batches(
                runtime(async (_input, init = {}) => {
                    requests.push(init)
                    return new Response('{"results":{}}', { status: 200 })
                }),
                [message({ properties: { value: 'x'.repeat(CAPTURE_V1_BATCH_TARGET_BYTES + 100) } })],
                '1.2.3'
            )

            expect(requests).toHaveLength(1)
            expect(new TextEncoder().encode(String(requests[0]?.body)).length).toBeGreaterThan(
                CAPTURE_V1_BATCH_TARGET_BYTES
            )
        })

        it('sends partitioned requests sequentially', async () => {
            const requests: RequestInit[] = []
            let finishFirst: ((response: Response) => void) | undefined
            const first = new Promise<Response>((resolve) => {
                finishFirst = resolve
            })
            const fetch = vi
                .fn<Parameters<BrowserFetch>, ReturnType<BrowserFetch>>()
                .mockImplementationOnce(async (_input, init = {}) => {
                    requests.push(init)
                    return first
                })
                .mockImplementation(async (_input, init = {}) => {
                    requests.push(init)
                    return new Response('{"results":{}}', { status: 200 })
                })

            const delivery = sendCaptureV1Batches(runtime(fetch), many(101), '1.2.3')
            await Promise.resolve()
            await Promise.resolve()
            expect(fetch).toHaveBeenCalledTimes(1)

            finishFirst?.(new Response('{"results":{}}', { status: 200 }))
            await delivery
            expect(fetch).toHaveBeenCalledTimes(2)
            expect(requestBodies(requests).map((body) => JSON.parse(body).batch.length)).toEqual([100, 1])
        })

        it('coordinates partial retries independently across multiple requests', async () => {
            await withFakeTimers(async () => {
                const requests: RequestInit[] = []
                const fetch: BrowserFetch = async (_input, init = {}) => {
                    requests.push(init)
                    const uuids = (JSON.parse(String(init.body)).batch as CaptureV1Message[]).map(({ uuid }) => uuid)
                    return new Response(
                        JSON.stringify({
                            results:
                                requests.length === 1
                                    ? { [uuids[1]!]: { result: 'retry' } }
                                    : Object.fromEntries(uuids.map((uuid) => [uuid, { result: 'ok' }])),
                        }),
                        { status: 200 }
                    )
                }

                const delivery = sendCaptureV1Batches(runtime(fetch), many(101), '1.2.3')
                await vi.advanceTimersByTimeAsync(3_000)
                const result = await delivery

                expect(
                    requestBodies(requests).map((body) => (JSON.parse(body).batch as CaptureV1Message[]).length)
                ).toEqual([100, 1, 1])
                expect(JSON.parse(String(requests[1]?.body)).batch[0].uuid).toBe('uuid-1')
                expect(JSON.parse(String(requests[2]?.body)).batch[0].uuid).toBe('uuid-100')
                expect(result).toMatchObject({ statusCode: 200, retry: [], drops: [] })
            })
        })

        it('treats a 413 as terminal for its request and continues later batches without splitting', async () => {
            const requests: RequestInit[] = []
            const fetch: BrowserFetch = async (_input, init = {}) => {
                requests.push(init)
                return requests.length === 1
                    ? new Response('too large', { status: 413 })
                    : new Response('{"results":{}}', { status: 200 })
            }

            const result = await sendCaptureV1Batches(runtime(fetch), many(101), '1.2.3')

            expect(requests).toHaveLength(2)
            expect(requestBodies(requests).map((body) => JSON.parse(body).batch.length)).toEqual([100, 1])
            expect(result.retry).toEqual([])
            expect(result.error).toBeInstanceOf(Error)
        })

        it('returns only never-attempted batches when delivery is cancelled between requests', async () => {
            let canRetryChecks = 0
            const fetch = vi.fn<Parameters<BrowserFetch>, ReturnType<BrowserFetch>>(async (_input, init = {}) => {
                const uuid = (JSON.parse(String(init.body)).batch as CaptureV1Message[])[0]!.uuid
                return new Response(
                    JSON.stringify({ results: { [uuid]: { result: 'drop', details: 'not_persisted' } } }),
                    { status: 200 }
                )
            })

            const events = [...many(100), message({ uuid: 'unsent-1' }), message({ uuid: 'unsent-2' })]
            const result = await sendCaptureV1Batches(runtime(fetch), events, '1.2.3', {
                canRetry: () => ++canRetryChecks <= 2,
            })

            expect(fetch).toHaveBeenCalledTimes(1)
            expect(result.retry).toEqual(['unsent-1', 'unsent-2'])
            expect(result.error).toHaveProperty('message', 'Capture V1 dropped one or more events')
            expect(result.terminalError).toHaveProperty('message', 'Capture V1 retry was cancelled')
        })

        it('preserves source identity for an unsent duplicate UUID after an accepted batch', async () => {
            let canRetryChecks = 0
            const accepted = message({ event: 'accepted', uuid: 'duplicate' })
            const unsent = message({ event: 'unsent', uuid: 'duplicate' })

            const result = await sendCaptureV1Batches(
                runtime(async () => new Response('{"results":{}}', { status: 200 })),
                [accepted, ...many(99), unsent],
                '1.2.3',
                { canRetry: () => ++canRetryChecks <= 2 }
            )

            expect(result.retry).toEqual(['duplicate'])
            expect(result.retryMessages).toEqual([unsent])
            expect(result.retryMessages).not.toContain(accepted)
        })
    })

    describe('compression', () => {
        const compressibleMessage = () => message({ properties: { value: 'compressible'.repeat(200) } })

        it('sends valid native gzip for an eligible exact V1 envelope', async () => {
            let request: RequestInit | undefined
            const result = await sendCaptureV1Batches(
                runtime(async (_input, init = {}) => {
                    request = init
                    return new Response('{"results":{}}', { status: 200 })
                }),
                [compressibleMessage()],
                '1.2.3',
                { compressionEnabled: true }
            )

            expect(result).toMatchObject({ statusCode: 200, retry: [], drops: [] })
            expect(request?.headers).toMatchObject({ 'Content-Encoding': 'gzip', 'Content-Type': 'application/json' })
            expect(request?.body).toBeInstanceOf(Blob)
            const decompressed = await new Response(
                (request?.body as Blob).stream().pipeThrough(new DecompressionStream('gzip'))
            ).json()
            expect(decompressed).toMatchObject({ batch: [{ uuid: 'event-uuid' }] })
        })

        it('does not compress a body below the 1 KiB threshold', async () => {
            const spy = vi.spyOn(gzip, 'nativeGzip')
            let request: RequestInit | undefined
            await sendCaptureV1Batches(
                runtime(async (_input, init = {}) => {
                    request = init
                    return new Response('{"results":{}}', { status: 200 })
                }),
                [message()],
                '1.2.3',
                { compressionEnabled: true }
            )

            expect(spy).not.toHaveBeenCalled()
            expect(request?.body).toEqual(expect.any(String))
            expect(request?.headers).not.toHaveProperty('Content-Encoding')
        })

        it.each([
            ['failure', () => Promise.reject(new Error('compression failed'))],
            ['expansion', (payload: string) => Promise.resolve(new Blob([payload, payload]))],
        ])('falls back to the unchanged JSON body on compression %s', async (_label, impl) => {
            vi.spyOn(gzip, 'nativeGzip').mockImplementation(impl)
            let request: RequestInit | undefined
            await sendCaptureV1Batches(
                runtime(async (_input, init = {}) => {
                    request = init
                    return new Response('{"results":{}}', { status: 200 })
                }),
                [compressibleMessage()],
                '1.2.3',
                { compressionEnabled: true }
            )

            expect(request?.body).toEqual(expect.any(String))
            expect(JSON.parse(String(request?.body)).batch).toHaveLength(1)
            expect(request?.headers).not.toHaveProperty('Content-Encoding')
            expect((request?.headers as Record<string, string>)['PostHog-Attempt']).toBe('1')
        })

        it('falls back when the native compression capability is hostile', async () => {
            const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'CompressionStream')
            let request: RequestInit | undefined
            try {
                Object.defineProperty(globalThis, 'CompressionStream', {
                    configurable: true,
                    get() {
                        throw new Error('blocked capability')
                    },
                })
                await sendCaptureV1Batches(
                    runtime(async (_input, init = {}) => {
                        request = init
                        return new Response('{"results":{}}', { status: 200 })
                    }),
                    [compressibleMessage()],
                    '1.2.3',
                    { compressionEnabled: true }
                )
            } finally {
                if (descriptor) {
                    Object.defineProperty(globalThis, 'CompressionStream', descriptor)
                } else {
                    delete (globalThis as { CompressionStream?: typeof CompressionStream }).CompressionStream
                }
            }

            expect(request?.body).toEqual(expect.any(String))
            expect(request?.headers).not.toHaveProperty('Content-Encoding')
        })

        it('stops before Fetch when continuation is revoked during compression without a signal', async () => {
            let allowed = true
            let startCompression: (() => void) | undefined
            let finishCompression: ((body: Blob) => void) | undefined
            const compressionStarted = new Promise<void>((resolve) => {
                startCompression = resolve
            })
            const compression = new Promise<Blob>((resolve) => {
                finishCompression = resolve
            })
            vi.spyOn(gzip, 'nativeGzip').mockImplementation(() => {
                startCompression?.()
                return compression
            })
            const fetch = vi.fn<Parameters<BrowserFetch>, ReturnType<BrowserFetch>>()
            const delivery = sendCaptureV1Batches(runtime(fetch), [compressibleMessage()], '1.2.3', {
                compressionEnabled: true,
                canRetry: () => allowed,
            })

            await compressionStarted
            allowed = false
            finishCompression?.(new Blob([new Uint8Array([0])]))
            const result = await delivery

            expect(fetch).not.toHaveBeenCalled()
            expect(result.retry).toEqual(['event-uuid'])
            expect(result.error).toHaveProperty('message', 'Capture V1 retry was cancelled')
        })

        it('falls back when native compression returns malformed gzip', async () => {
            const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'CompressionStream')
            let request: RequestInit | undefined
            try {
                class MalformedCompressionStream {
                    readonly readable = new ReadableStream<Uint8Array>({
                        start(controller) {
                            controller.enqueue(new Uint8Array([0x1f, 0x8b, 0x08]))
                            controller.close()
                        },
                    })
                    readonly writable = new WritableStream<Uint8Array>()
                }
                Object.defineProperty(globalThis, 'CompressionStream', {
                    configurable: true,
                    value: MalformedCompressionStream,
                })
                await sendCaptureV1Batches(
                    runtime(async (_input, init = {}) => {
                        request = init
                        return new Response('{"results":{}}', { status: 200 })
                    }),
                    [compressibleMessage()],
                    '1.2.3',
                    { compressionEnabled: true }
                )
            } finally {
                if (descriptor) {
                    Object.defineProperty(globalThis, 'CompressionStream', descriptor)
                } else {
                    delete (globalThis as { CompressionStream?: typeof CompressionStream }).CompressionStream
                }
            }

            expect(request?.body).toEqual(expect.any(String))
            expect(request?.headers).not.toHaveProperty('Content-Encoding')
        })

        it('bounds stalled compression at 1s and sends the original request without consuming an attempt', async () => {
            await withFakeTimers(async () => {
                vi.spyOn(gzip, 'nativeGzip').mockImplementation(() => new Promise(() => {}))
                const fetch = vi.fn<Parameters<BrowserFetch>, ReturnType<BrowserFetch>>(
                    async () => new Response('{"results":{}}', { status: 200 })
                )
                const delivery = sendCaptureV1Batches(runtime(fetch), [compressibleMessage()], '1.2.3', {
                    compressionEnabled: true,
                })
                await vi.advanceTimersByTimeAsync(1_000)
                const result = await delivery

                expect(fetch).toHaveBeenCalledTimes(1)
                expect(fetch.mock.calls[0]?.[1]?.body).toEqual(expect.any(String))
                expect(fetch.mock.calls[0]?.[1]?.headers).not.toHaveProperty('Content-Encoding')
                expect(result).toMatchObject({ statusCode: 200, retry: [], drops: [] })
            })
        })

        it('recompresses only the pruned partial-retry envelope with stable logical metadata', async () => {
            await withFakeTimers(async () => {
                const payloads: string[] = []
                const requests: RequestInit[] = []
                vi.spyOn(gzip, 'nativeGzip').mockImplementation(async (payload: string) => {
                    payloads.push(payload)
                    return new Blob([new Uint8Array([0])])
                })
                const fetch: BrowserFetch = async (_input, init = {}) => {
                    requests.push(init)
                    return requests.length === 1
                        ? new Response('{"results":{"retry":{"result":"retry"}}}', { status: 200 })
                        : new Response('{"results":{}}', { status: 200 })
                }

                const pad = 'x'.repeat(1_200)
                const delivery = sendCaptureV1Batches(
                    runtime(fetch),
                    [
                        message({ uuid: 'accepted', properties: { pad } }),
                        message({ uuid: 'retry', properties: { pad } }),
                    ],
                    '1.2.3',
                    { compressionEnabled: true }
                )
                await vi.advanceTimersByTimeAsync(3_000)
                const result = await delivery

                expect(
                    payloads.map((payload) => JSON.parse(payload).batch.map(({ uuid }: CaptureV1Message) => uuid))
                ).toEqual([['accepted', 'retry'], ['retry']])
                const requestIds = requests.map(
                    ({ headers }) => (headers as Record<string, string>)['PostHog-Request-Id']
                )
                expect(requestIds[0]).toBeTruthy()
                expect(requestIds[1]).toBe(requestIds[0])
                expect(payloads.map((payload) => JSON.parse(payload).created_at)).toEqual([
                    JSON.parse(payloads[0]!).created_at,
                    JSON.parse(payloads[0]!).created_at,
                ])
                expect(result).toMatchObject({ statusCode: 200, retry: [], drops: [] })
            })
        })
    })

    it.each(['ok', 'warning', 'future-result'])('accepts the %s result without retrying', async (code) => {
        const fetch: BrowserFetch = async () =>
            new Response(JSON.stringify({ results: { 'event-uuid': { result: code } } }), { status: 200 })

        const result = await sendCaptureV1Batches(runtime(fetch), [message()], '1.2.3')

        expect(result).toMatchObject({ statusCode: 200, retry: [], drops: [] })
        expect(result).not.toHaveProperty('error')
    })

    it.each([
        ['a missing UUID result', { results: { other: { result: 'retry' } } }],
        ['an omitted results map', { status: 1 }],
    ])('accepts %s', async (_label, body) => {
        const fetch: BrowserFetch = async () => new Response(JSON.stringify(body), { status: 200 })

        const result = await sendCaptureV1Batches(runtime(fetch), [message()], '1.2.3')

        expect(result).toMatchObject({ statusCode: 200, retry: [], drops: [] })
        expect(result).not.toHaveProperty('error')
    })

    it('classifies retry and drop results without throwing', async () => {
        await withFakeTimers(async () => {
            const fetch: BrowserFetch = async () =>
                new Response(
                    JSON.stringify({
                        results: {
                            retry: { result: 'retry' },
                            drop: { result: 'drop', details: 'invalid event' },
                        },
                    }),
                    { status: 200 }
                )

            const delivery = sendCaptureV1Batches(
                runtime(fetch),
                [message({ uuid: 'accepted' }), message({ uuid: 'retry' }), message({ uuid: 'drop' })],
                '1.2.3'
            )
            await vi.advanceTimersByTimeAsync(25_000)
            const result = await delivery

            expect(result.retry).toEqual(['retry'])
            expect(result.drops).toEqual([{ uuid: 'drop', details: 'invalid event' }])
            expect(result.error).toBeInstanceOf(Error)
        })
    })

    it.each([
        ['missing Fetch', undefined],
        ['a rejected Fetch', (() => Promise.reject(new Error('offline'))) as BrowserFetch],
    ])('contains %s failures', async (_label, fetch) => {
        await withFakeTimers(async () => {
            const delivery = sendCaptureV1Batches(runtime(fetch), [message()], '1.2.3')
            await vi.advanceTimersByTimeAsync(25_000)
            await expect(delivery).resolves.toMatchObject({
                statusCode: 0,
                retry: ['event-uuid'],
                drops: [],
                error: expect.anything(),
            })
        })
    })

    it.each([
        ['invalid JSON', 'not-json'],
        ['a non-object body', '[]'],
        ['a non-object results map', '{"results":[]}'],
    ])('treats %s in a 2xx response as a terminal failure', async (_label, body) => {
        const fetch: BrowserFetch = async () => new Response(body, { status: 200 })

        await expect(sendCaptureV1Batches(runtime(fetch), [message()], '1.2.3')).resolves.toMatchObject({
            statusCode: 200,
            retry: [],
            drops: [],
            error: expect.anything(),
        })
    })

    it.each([408, 500, 502, 503, 504])('classifies HTTP %s as retryable and exhausts retries', async (status) => {
        await withFakeTimers(async () => {
            const fetch = vi.fn<Parameters<BrowserFetch>, ReturnType<BrowserFetch>>(
                async () => new Response('{}', { status })
            )
            const delivery = sendCaptureV1Batches(runtime(fetch), [message()], '1.2.3')
            await vi.advanceTimersByTimeAsync(25_000)

            await expect(delivery).resolves.toMatchObject({
                statusCode: status,
                retry: ['event-uuid'],
                drops: [],
            })
            expect(fetch).toHaveBeenCalledTimes(4)
        })
    })

    it.each([400, 401, 402, 403, 413, 415, 429])('treats HTTP %s as terminal', async (status) => {
        const fetch = vi
            .fn<Parameters<BrowserFetch>, ReturnType<BrowserFetch>>()
            .mockResolvedValue(new Response('{}', { status }))

        await expect(sendCaptureV1Batches(runtime(fetch), [message()], '1.2.3')).resolves.toMatchObject({
            statusCode: status,
            retry: [],
            drops: [],
            error: expect.anything(),
        })
        expect(fetch).toHaveBeenCalledTimes(1)
    })

    it.each([
        [429, []],
        [503, ['event-uuid']],
    ])('preserves HTTP %s classification when reading its body fails', async (status, retry) => {
        await withFakeTimers(async () => {
            const fetch: BrowserFetch = async () =>
                ({
                    ok: false,
                    status,
                    headers: new Headers(),
                    text: () => Promise.reject(new Error('body stream failed')),
                }) as Response

            const delivery = sendCaptureV1Batches(runtime(fetch), [message()], '1.2.3')
            await vi.advanceTimersByTimeAsync(25_000)
            await expect(delivery).resolves.toMatchObject({
                statusCode: status,
                retry,
                drops: [],
                error: expect.anything(),
            })
        })
    })

    it.each([200, 503])('retries HTTP %s when reading its body fails', async (status) => {
        await withFakeTimers(async () => {
            const failedBodyResponse = {
                status,
                headers: new Headers(),
                text: () => Promise.reject(new Error('body stream failed')),
            } as Response
            const fetch = vi
                .fn<Parameters<BrowserFetch>, ReturnType<BrowserFetch>>()
                .mockResolvedValueOnce(failedBodyResponse)
                .mockResolvedValueOnce(new Response('{"results":{}}', { status: 200 }))

            const delivery = sendCaptureV1Batches(runtime(fetch), [message()], '1.2.3')
            await vi.advanceTimersByTimeAsync(2_999)
            expect(fetch).toHaveBeenCalledTimes(1)
            await vi.advanceTimersByTimeAsync(1)
            const result = await delivery

            expect(fetch).toHaveBeenCalledTimes(2)
            expect(result).toMatchObject({ statusCode: 200, retry: [], drops: [] })
        })
    })

    it('retries only instructed events while preserving logical batch metadata', async () => {
        await withFakeTimers(
            async () => {
                const requests: RequestInit[] = []
                const fetch: BrowserFetch = async (_input, init = {}) => {
                    requests.push(init)
                    return requests.length === 1
                        ? new Response(
                              JSON.stringify({
                                  results: {
                                      accepted: { result: 'ok' },
                                      retry: { result: 'retry' },
                                      drop: { result: 'drop', details: 'invalid event' },
                                  },
                              }),
                              { status: 200 }
                          )
                        : new Response(JSON.stringify({ results: { retry: { result: 'ok' } } }), { status: 200 })
                }

                const delivery = sendCaptureV1Batches(
                    runtime(fetch),
                    [message({ uuid: 'accepted' }), message({ uuid: 'retry' }), message({ uuid: 'drop' })],
                    '1.2.3'
                )
                await vi.advanceTimersByTimeAsync(2_999)
                expect(requests).toHaveLength(1)
                await vi.advanceTimersByTimeAsync(1)
                const result = await delivery

                expect(requests).toHaveLength(2)
                const firstBody = JSON.parse(String(requests[0]?.body)) as {
                    created_at: string
                    batch: CaptureV1Message[]
                }
                const secondBody = JSON.parse(String(requests[1]?.body)) as typeof firstBody
                expect(firstBody.batch.map(({ uuid }) => uuid)).toEqual(['accepted', 'retry', 'drop'])
                expect(secondBody.batch.map(({ uuid }) => uuid)).toEqual(['retry'])
                expect(secondBody.created_at).toBe(firstBody.created_at)
                expect(secondBody.batch[0]).toMatchObject(firstBody.batch[1] ?? {})

                const firstHeaders = requests[0]?.headers as Record<string, string>
                const secondHeaders = requests[1]?.headers as Record<string, string>
                expect(firstHeaders['PostHog-Request-Id']).toBeTruthy()
                expect(secondHeaders['PostHog-Request-Id']).toBe(firstHeaders['PostHog-Request-Id'])
                expect(firstHeaders['PostHog-Attempt']).toBe('1')
                expect(secondHeaders['PostHog-Attempt']).toBe('2')
                expect(firstHeaders['PostHog-Request-Timestamp']).not.toBe(secondHeaders['PostHog-Request-Timestamp'])
                expect(result.retry).toEqual([])
                expect(result.drops).toEqual([{ uuid: 'drop', details: 'invalid event' }])
                expect(result.outcomes).toEqual({
                    accepted: { result: 'ok' },
                    retry: { result: 'ok' },
                    drop: { result: 'drop', details: 'invalid event' },
                })
                expect(result.error).toBeInstanceOf(Error)
                expect(result.terminalError).toBeUndefined()
            },
            { now: Date.parse('2026-01-01T00:00:00.000Z') }
        )
    })

    it.each([408, 500, 502, 503, 504])('retries transient HTTP %s and then succeeds', async (status) => {
        await withFakeTimers(async () => {
            const fetch = vi
                .fn<Parameters<BrowserFetch>, ReturnType<BrowserFetch>>()
                .mockResolvedValueOnce(new Response('{}', { status }))
                .mockResolvedValueOnce(new Response('{"results":{}}', { status: 200 }))

            const delivery = sendCaptureV1Batches(runtime(fetch), [message()], '1.2.3')
            await vi.advanceTimersByTimeAsync(3_000)
            const result = await delivery

            expect(fetch).toHaveBeenCalledTimes(2)
            expect(result).toMatchObject({ statusCode: 200, retry: [], drops: [] })
            expect(result).not.toHaveProperty('error')
        })
    })

    it('retries a transport failure and then succeeds', async () => {
        await withFakeTimers(async () => {
            const fetch = vi
                .fn<Parameters<BrowserFetch>, ReturnType<BrowserFetch>>()
                .mockRejectedValueOnce(new Error('offline'))
                .mockResolvedValueOnce(new Response('{"results":{}}', { status: 200 }))

            const delivery = sendCaptureV1Batches(runtime(fetch), [message()], '1.2.3')
            await vi.advanceTimersByTimeAsync(3_000)
            const result = await delivery

            expect(fetch).toHaveBeenCalledTimes(2)
            expect(result).toMatchObject({ statusCode: 200, retry: [], drops: [] })
        })
    })

    it.each([
        [0, 1_500],
        [0.5, 3_000],
        [1, 4_500],
    ])('applies bounded jitter for random value %s', async (randomValue, expectedDelay) => {
        await withFakeTimers(
            async () => {
                const fetch = vi
                    .fn<Parameters<BrowserFetch>, ReturnType<BrowserFetch>>()
                    .mockResolvedValueOnce(new Response('{}', { status: 503 }))
                    .mockResolvedValueOnce(new Response('{"results":{}}', { status: 200 }))

                const delivery = sendCaptureV1Batches(runtime(fetch), [message()], '1.2.3')
                await vi.advanceTimersByTimeAsync(expectedDelay - 1)
                expect(fetch).toHaveBeenCalledTimes(1)
                await vi.advanceTimersByTimeAsync(1)
                await delivery
                expect(fetch).toHaveBeenCalledTimes(2)
            },
            { random: randomValue }
        )
    })

    it.each([
        [
            'delta seconds on a partial retry',
            () =>
                new Response('{"results":{"event-uuid":{"result":"retry"}}}', {
                    status: 200,
                    headers: { 'Retry-After': '10' },
                }),
            Date.parse('2026-01-01T00:00:00.000Z'),
            10_000,
        ],
        [
            'an HTTP date on a transient response',
            () =>
                new Response('{}', {
                    status: 503,
                    headers: { 'Retry-After': 'Thu, 01 Jan 2026 00:00:20 GMT' },
                }),
            Date.parse('2026-01-01T00:00:00.000Z'),
            20_000,
        ],
    ] as const)('honors %s', async (_label, firstResponse, now, expectedDelay) => {
        await withFakeTimers(
            async () => {
                const fetch = vi
                    .fn<Parameters<BrowserFetch>, ReturnType<BrowserFetch>>()
                    .mockResolvedValueOnce(firstResponse())
                    .mockResolvedValueOnce(new Response('{"results":{}}', { status: 200 }))

                const delivery = sendCaptureV1Batches(runtime(fetch), [message()], '1.2.3')
                await vi.advanceTimersByTimeAsync(expectedDelay - 1)
                expect(fetch).toHaveBeenCalledTimes(1)
                await vi.advanceTimersByTimeAsync(1)
                await delivery
                expect(fetch).toHaveBeenCalledTimes(2)
            },
            { now }
        )
    })

    it('ignores an overflowing Retry-After value', async () => {
        await withFakeTimers(async () => {
            const fetch = vi
                .fn<Parameters<BrowserFetch>, ReturnType<BrowserFetch>>()
                .mockResolvedValueOnce(
                    new Response('{}', { status: 503, headers: { 'Retry-After': `9${'0'.repeat(305)}` } })
                )
                .mockResolvedValueOnce(new Response('{"results":{}}', { status: 200 }))

            const delivery = sendCaptureV1Batches(runtime(fetch), [message()], '1.2.3')
            await vi.advanceTimersByTimeAsync(2_999)
            expect(fetch).toHaveBeenCalledTimes(1)
            await vi.advanceTimersByTimeAsync(1)
            await delivery
            expect(fetch).toHaveBeenCalledTimes(2)
        })
    })

    it('clamps Retry-After to the 30s maximum backoff', async () => {
        await withFakeTimers(async () => {
            const fetch = vi
                .fn<Parameters<BrowserFetch>, ReturnType<BrowserFetch>>()
                .mockResolvedValueOnce(new Response('{}', { status: 503, headers: { 'Retry-After': '120' } }))
                .mockResolvedValueOnce(new Response('{"results":{}}', { status: 200 }))

            const delivery = sendCaptureV1Batches(runtime(fetch), [message()], '1.2.3')
            await vi.advanceTimersByTimeAsync(29_999)
            expect(fetch).toHaveBeenCalledTimes(1)
            await vi.advanceTimersByTimeAsync(1)
            await delivery
            expect(fetch).toHaveBeenCalledTimes(2)
        })
    })

    it('surfaces only the remaining UUIDs after 4-attempt retry exhaustion with exponential backoff', async () => {
        await withFakeTimers(async () => {
            const timestamps: number[] = []
            const requests: RequestInit[] = []
            const fetch: BrowserFetch = async (_input, init = {}) => {
                timestamps.push(Date.now())
                requests.push(init)
                return new Response('{"results":{"retry":{"result":"retry"}}}', { status: 200 })
            }

            const delivery = sendCaptureV1Batches(
                runtime(fetch),
                [message({ uuid: 'accepted' }), message({ uuid: 'retry' })],
                '1.2.3'
            )
            await vi.advanceTimersByTimeAsync(3_000 + 6_000 + 12_000)
            const result = await delivery

            expect(requests).toHaveLength(4)
            expect(
                requests.map(({ body }) =>
                    (JSON.parse(String(body)) as { batch: CaptureV1Message[] }).batch.map(({ uuid }) => uuid)
                )
            ).toEqual([['accepted', 'retry'], ['retry'], ['retry'], ['retry']])
            expect(timestamps.slice(1).map((t, i) => t - timestamps[i]!)).toEqual([3_000, 6_000, 12_000])
            expect(result.retry).toEqual(['retry'])
            expect(result.error).toBeInstanceOf(Error)
        })
    })

    it('stops before backoff when retry permission is revoked', async () => {
        await withFakeTimers(async () => {
            let canRetry = true
            const fetch = vi.fn<Parameters<BrowserFetch>, ReturnType<BrowserFetch>>().mockImplementation(async () => {
                canRetry = false
                return new Response('{}', { status: 503 })
            })

            const result = await sendCaptureV1Batches(runtime(fetch), [message()], '1.2.3', {
                canRetry: () => canRetry,
            })

            expect(fetch).toHaveBeenCalledTimes(1)
            expect(vi.getTimerCount()).toBe(0)
            expect(result.retry).toEqual(['event-uuid'])
            expect(result.error).toBeInstanceOf(Error)
        })
    })

    it('rechecks retry permission after backoff', async () => {
        await withFakeTimers(async () => {
            let canRetry = true
            const fetch = vi
                .fn<Parameters<BrowserFetch>, ReturnType<BrowserFetch>>()
                .mockResolvedValue(new Response('{}', { status: 503 }))

            const delivery = sendCaptureV1Batches(runtime(fetch), [message()], '1.2.3', {
                canRetry: () => canRetry,
            })
            await vi.advanceTimersByTimeAsync(1_000)
            canRetry = false
            await vi.advanceTimersByTimeAsync(2_000)
            const result = await delivery

            expect(fetch).toHaveBeenCalledTimes(1)
            expect(result.retry).toEqual(['event-uuid'])
            expect(result.error).toBeInstanceOf(Error)
        })
    })

    it('aborts a request that stalls before response headers after 10s', async () => {
        await withFakeTimers(
            async () => {
                let signal: AbortSignal | undefined
                const fetch = vi.fn<Parameters<BrowserFetch>, ReturnType<BrowserFetch>>().mockImplementation(
                    async (_input, init = {}) =>
                        new Promise<Response>((_resolve, reject) => {
                            signal = init.signal ?? undefined
                            if (signal) {
                                signal.onabort = () => reject(new Error('Fetch observed abort'))
                            }
                        })
                )

                const delivery = sendCaptureV1Batches(runtime(fetch), [message()], '1.2.3')
                await vi.advanceTimersByTimeAsync(9_999)
                expect(fetch).toHaveBeenCalledTimes(1)
                expect(signal?.aborted).toBe(false)

                await vi.advanceTimersByTimeAsync(1)
                expect(signal?.aborted).toBe(true)

                // Exhaust remaining 3 attempts (random=0 -> 1.5s, 3s, 6s delays; 4*10s + 10.5s = 50.5s < 60s).
                await vi.advanceTimersByTimeAsync(41_000)
                const result = await delivery

                expect(fetch).toHaveBeenCalledTimes(4)
                expect(result).toMatchObject({ statusCode: 0, retry: ['event-uuid'], error: expect.anything() })
                expect(result.error).toMatchObject({
                    name: 'AbortError',
                    message: 'Capture V1 request timed out waiting for response headers after 10000ms',
                })
                expect(vi.getTimerCount()).toBe(0)
            },
            { random: 0 }
        )
    })

    it('cancels an active request when the owning lane aborts', async () => {
        await withFakeTimers(async () => {
            const controller = new AbortController()
            let requestSignal: AbortSignal | undefined
            const fetch = vi.fn<Parameters<BrowserFetch>, ReturnType<BrowserFetch>>().mockImplementation(
                async (_input, init = {}) =>
                    new Promise<Response>((_resolve, reject) => {
                        requestSignal = init.signal ?? undefined
                        if (requestSignal) {
                            requestSignal.onabort = () => reject(new Error('Fetch observed abort'))
                        }
                    })
            )

            const delivery = sendCaptureV1Batches(runtime(fetch), [message()], '1.2.3', {
                signal: controller.signal,
            })
            await vi.advanceTimersByTimeAsync(0)
            controller.abort()
            const result = await delivery

            expect(requestSignal?.aborted).toBe(true)
            expect(fetch).toHaveBeenCalledTimes(1)
            expect(result.retry).toEqual(['event-uuid'])
            expect(result.error).toHaveProperty('message', 'Capture V1 retry was cancelled')
            expect(vi.getTimerCount()).toBe(0)
        })
    })

    it('cancels the body when an injected Fetch resolves after its timeout', async () => {
        await withFakeTimers(async () => {
            let resolveFetch: ((response: Response) => void) | undefined
            const fetch = vi.fn<Parameters<BrowserFetch>, ReturnType<BrowserFetch>>().mockImplementation(
                () =>
                    new Promise<Response>((resolve) => {
                        resolveFetch = resolve
                    })
            )
            let checks = 0
            const delivery = sendCaptureV1Batches(runtime(fetch), [message()], '1.2.3', {
                canRetry: () => ++checks <= 2,
            })
            await vi.advanceTimersByTimeAsync(10_000)
            await delivery

            const cancel = vi.fn().mockResolvedValue(undefined)
            resolveFetch?.({ body: { cancel } } as unknown as Response)
            await vi.advanceTimersByTimeAsync(0)

            expect(cancel).toHaveBeenCalledTimes(1)
            expect(vi.getTimerCount()).toBe(0)
        })
    })

    it('retries when reading a successful response body times out at 10s', async () => {
        await withFakeTimers(async () => {
            const cancel = vi.fn().mockResolvedValue(undefined)
            const stalledResponse = {
                status: 200,
                headers: new Headers(),
                body: { cancel },
                text: () => new Promise<string>(() => {}),
            } as unknown as Response
            const fetch = vi
                .fn<Parameters<BrowserFetch>, ReturnType<BrowserFetch>>()
                .mockResolvedValueOnce(stalledResponse)
                .mockResolvedValueOnce(new Response('{"results":{}}', { status: 200 }))

            const delivery = sendCaptureV1Batches(runtime(fetch), [message()], '1.2.3')
            await vi.advanceTimersByTimeAsync(10_000 + 3_000)
            const result = await delivery

            expect(cancel).toHaveBeenCalledTimes(1)
            expect(fetch).toHaveBeenCalledTimes(2)
            expect(result).toMatchObject({ statusCode: 200, retry: [], drops: [] })
            expect(vi.getTimerCount()).toBe(0)
        })
    })

    it('clamps an attempt timeout to the remaining 60s elapsed budget', async () => {
        await withFakeTimers(async () => {
            // Two 29s Retry-After backoffs leave 2s of the 60s elapsed budget for attempt 3.
            const fetch = vi
                .fn<Parameters<BrowserFetch>, ReturnType<BrowserFetch>>()
                .mockResolvedValueOnce(new Response('{}', { status: 503, headers: { 'Retry-After': '29' } }))
                .mockResolvedValueOnce(new Response('{}', { status: 503, headers: { 'Retry-After': '29' } }))
                .mockImplementationOnce(async () => new Promise<Response>(() => {}))

            const delivery = sendCaptureV1Batches(runtime(fetch), [message()], '1.2.3')
            await vi.advanceTimersByTimeAsync(58_000)
            expect(fetch).toHaveBeenCalledTimes(3)
            await vi.advanceTimersByTimeAsync(1_999)
            expect(vi.getTimerCount()).toBeGreaterThan(0)
            await vi.advanceTimersByTimeAsync(1)
            const result = await delivery

            expect(result.retry).toEqual(['event-uuid'])
            expect(result.error).toHaveProperty('message', 'Capture V1 exhausted its elapsed retry budget')
            expect(vi.getTimerCount()).toBe(0)
        })
    })

    it('does not start Fetch when request setup exhausts the 60s elapsed budget', async () => {
        await withFakeTimers(async () => {
            const fetch = vi.fn<Parameters<BrowserFetch>, ReturnType<BrowserFetch>>()
            vi.spyOn(gzip, 'nativeGzip').mockImplementation(async () => {
                vi.setSystemTime(Date.now() + 61_000)
                return new Blob([new Uint8Array([0])])
            })

            const result = await sendCaptureV1Batches(
                runtime(fetch),
                [message({ properties: { value: 'x'.repeat(2_000) } })],
                '1.2.3',
                { compressionEnabled: true }
            )

            expect(fetch).not.toHaveBeenCalled()
            expect(result.retry).toEqual(['event-uuid'])
            expect(result.error).toHaveProperty('message', 'Capture V1 exhausted its elapsed retry budget')
        })
    })

    it('does not start a backoff that would consume the remaining 60s elapsed budget', async () => {
        await withFakeTimers(async () => {
            const fetch = vi
                .fn<Parameters<BrowserFetch>, ReturnType<BrowserFetch>>()
                .mockResolvedValueOnce(new Response('{}', { status: 503, headers: { 'Retry-After': '30' } }))
                .mockResolvedValueOnce(new Response('{}', { status: 503, headers: { 'Retry-After': '30' } }))

            const delivery = sendCaptureV1Batches(runtime(fetch), [message()], '1.2.3')
            await vi.advanceTimersByTimeAsync(30_000)
            const result = await delivery

            expect(fetch).toHaveBeenCalledTimes(2)
            expect(vi.getTimerCount()).toBe(0)
            expect(result.retry).toEqual(['event-uuid'])
            expect(result.error).toHaveProperty('message', 'Capture V1 exhausted its elapsed retry budget')
        })
    })

    it('does not start another attempt after backoff wakes past the 60s elapsed budget', async () => {
        await withFakeTimers(async () => {
            const fetch = vi
                .fn<Parameters<BrowserFetch>, ReturnType<BrowserFetch>>()
                .mockResolvedValue(new Response('{}', { status: 503 }))

            const delivery = sendCaptureV1Batches(runtime(fetch), [message()], '1.2.3')
            await vi.advanceTimersByTimeAsync(1_000)
            // Simulate system/tab sleep jumping the clock past the 60s budget before backoff finishes.
            vi.setSystemTime(Date.now() + 60_000)
            await vi.advanceTimersByTimeAsync(2_000)
            const result = await delivery

            expect(fetch).toHaveBeenCalledTimes(1)
            expect(result.retry).toEqual(['event-uuid'])
            expect(result.error).toHaveProperty('message', 'Capture V1 exhausted its elapsed retry budget')
        })
    })

    it('contains serialization failures', async () => {
        const fetch = vi.fn<Parameters<BrowserFetch>, ReturnType<BrowserFetch>>()

        await expect(
            sendCaptureV1Batches(runtime(fetch), [message({ properties: { invalid: 1n } })], '1.2.3')
        ).resolves.toMatchObject({ statusCode: 0, retry: ['event-uuid'], error: expect.anything() })
        expect(fetch).not.toHaveBeenCalled()
    })
})
