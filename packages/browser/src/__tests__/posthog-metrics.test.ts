import type { Mock as VitestMock } from 'vitest'
import { PostHogMetrics } from '../posthog-metrics'
import { PostHog } from '../posthog-core'
import { assignableWindow } from '../utils/globals'
import '../entrypoints/metrics'
import Config from '../config'
import { MetricsClient } from '../extensions/metrics-client'
import '../entrypoints/network-metrics'
import { isPostHogXHR } from '../request'

const mockLogger = vi.hoisted(() => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
}))

vi.mock('@posthog/browser-common/utils/logger', () => ({
    createLogger: vi.fn(() => mockLogger),
}))

describe('posthog-metrics', () => {
    let mockPostHog: PostHog
    let metrics: PostHogMetrics

    const sentRequests = (): any[] => (mockPostHog._send_request as VitestMock).mock.calls.map((c) => c[0])

    const respondWithStatus = (statusCode: number): void => {
        ;(mockPostHog._send_request as VitestMock).mockImplementation((opts: any) => opts.callback?.({ statusCode }))
    }

    beforeEach(() => {
        vi.clearAllMocks()
        vi.useFakeTimers()

        mockPostHog = {
            __loaded: true,
            config: {
                token: 'test-token',
                metrics: { serviceName: 'checkout-web' },
            },
            requestRouter: {
                endpointFor: vi.fn((_kind: string, path: string) => `https://us.i.posthog.com${path}`),
            },
            _send_request: vi.fn((opts: any) => opts.callback?.({ statusCode: 200 })),
            is_capturing: vi.fn(() => true),
        } as unknown as PostHog

        metrics = new PostHogMetrics(mockPostHog)
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('sends aggregated metrics to /i/v1/metrics with the project token', async () => {
        metrics.count('orders_created', 1)
        metrics.count('orders_created', 2)
        await metrics.flush()

        const requests = sentRequests()
        expect(requests).toHaveLength(1)
        expect(requests[0].url).toBe('https://us.i.posthog.com/i/v1/metrics?token=test-token')
        expect(requests[0].method).toBe('POST')
        expect(requests[0].batchKey).toBe('metrics')

        const metric = requests[0].data.resourceMetrics[0].scopeMetrics[0].metrics[0]
        expect(metric.name).toBe('orders_created')
        expect(metric.sum.dataPoints[0].asDouble).toBe(3)

        const resourceAttrs = requests[0].data.resourceMetrics[0].resource.attributes
        expect(resourceAttrs).toContainEqual({ key: 'service.name', value: { stringValue: 'checkout-web' } })
    })

    it('flushes automatically once a minute by default', () => {
        metrics.gauge('active_connections', 42)
        expect(mockPostHog._send_request).not.toHaveBeenCalled()

        vi.advanceTimersByTime(59999)
        expect(mockPostHog._send_request).not.toHaveBeenCalled()
        vi.advanceTimersByTime(1)
        expect(mockPostHog._send_request).toHaveBeenCalledTimes(1)
    })

    it('honours an explicit flushIntervalMs', () => {
        mockPostHog.config.metrics = { serviceName: 'checkout-web', flushIntervalMs: 10000 }
        metrics.gauge('active_connections', 42)

        vi.advanceTimersByTime(10000)
        expect(mockPostHog._send_request).toHaveBeenCalledTimes(1)
    })

    it('folds samples from one minute into one data point per series', () => {
        for (let i = 0; i < 6; i++) {
            metrics.histogram('http.client.request.duration', 100, { unit: 'ms' })
            vi.advanceTimersByTime(10000)
        }
        const requests = sentRequests()
        expect(requests).toHaveLength(1)
        const point = requests[0].data.resourceMetrics[0].scopeMetrics[0].metrics[0].histogram.dataPoints
        expect(point).toHaveLength(1)
        expect(point[0].count).toBe(6)
    })

    it('retains the window on transient failures and drops it on client errors', async () => {
        respondWithStatus(429)
        metrics.count('a', 5)
        await metrics.flush()

        respondWithStatus(200)
        await metrics.flush()
        expect(sentRequests()[1].data.resourceMetrics[0].scopeMetrics[0].metrics[0].sum.dataPoints[0].asDouble).toBe(5)

        respondWithStatus(400)
        metrics.count('b', 1)
        await metrics.flush()

        respondWithStatus(200)
        metrics.count('b', 2)
        await metrics.flush()
        const last = sentRequests()[3].data.resourceMetrics[0].scopeMetrics[0].metrics[0]
        expect(last.name).toBe('b')
        expect(last.sum.dataPoints[0].asDouble).toBe(2)
    })

    it('retains the window on a 408', async () => {
        respondWithStatus(408)
        metrics.count('a', 5)
        await metrics.flush()

        respondWithStatus(200)
        await metrics.flush()
        expect(sentRequests()[1].data.resourceMetrics[0].scopeMetrics[0].metrics[0].sum.dataPoints[0].asDouble).toBe(5)
    })

    it('captures nothing when the instance is not capturing', async () => {
        ;(mockPostHog.is_capturing as VitestMock).mockReturnValue(false)
        metrics.count('a', 1)
        await metrics.flush()
        expect(mockPostHog._send_request).not.toHaveBeenCalled()
    })

    it('drains over the given transport on flush(transport)', () => {
        metrics.histogram('api_latency', 187, { unit: 'ms' })
        metrics.flush('sendBeacon')

        const requests = sentRequests()
        expect(requests).toHaveLength(1)
        expect(requests[0].transport).toBe('sendBeacon')
        const metric = requests[0].data.resourceMetrics[0].scopeMetrics[0].metrics[0]
        expect(metric.unit).toBe('ms')
        expect(metric.histogram.dataPoints[0].count).toBe(1)
    })

    describe('hidden-page drain', () => {
        const setVisibility = (state: DocumentVisibilityState): void => {
            Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
            document.dispatchEvent(new Event('visibilitychange'))
        }

        afterEach(() => {
            metrics.dispose()
            setVisibility('visible')
        })

        it('flushes the pending window on the normal transport when the page becomes hidden', () => {
            metrics.initialize()
            metrics.count('orders_created', 2)

            setVisibility('hidden')

            const requests = sentRequests()
            expect(requests).toHaveLength(1)
            // Not sendBeacon: the default transport carries request_headers.
            expect(requests[0].transport).toBeUndefined()
            expect(requests[0].data.resourceMetrics[0].scopeMetrics[0].metrics[0].sum.dataPoints[0].asDouble).toBe(2)
            // A frozen tab may never finish async CompressionStream work.
            expect(requests[0].preferSyncCompression).toBe(true)
        })

        it('keeps async compression for sends while the page is visible', async () => {
            metrics.count('orders_created', 1)
            await metrics.flush()
            expect(sentRequests()[0].preferSyncCompression).toBeUndefined()
        })

        it('keeps the window for retry when the hidden-page flush fails transiently', async () => {
            respondWithStatus(503)
            metrics.initialize()
            metrics.count('orders_created', 4)

            setVisibility('hidden')
            await vi.waitFor(() => expect(sentRequests()).toHaveLength(1))

            respondWithStatus(200)
            await vi.advanceTimersByTimeAsync(120000)

            expect(sentRequests().length).toBeGreaterThanOrEqual(2)
            const retried = sentRequests()[sentRequests().length - 1]
            expect(retried.data.resourceMetrics[0].scopeMetrics[0].metrics[0].sum.dataPoints[0].asDouble).toBe(4)
        })

        it('does not send when the page becomes visible, or after dispose', () => {
            metrics.initialize()
            metrics.count('orders_created', 1)
            setVisibility('visible')
            expect(sentRequests()).toHaveLength(0)

            metrics.dispose()
            setVisibility('hidden')
            expect(sentRequests()).toHaveLength(0)
        })
    })

    it('sends a histogram in the bounds its caller passes', async () => {
        metrics.histogram('api_latency', 120, { unit: 'ms', bounds: [100, 200] })
        await metrics.flush()

        const dp = sentRequests()[0].data.resourceMetrics[0].scopeMetrics[0].metrics[0].histogram.dataPoints[0]
        expect(dp.explicitBounds).toEqual([100, 200])
        expect(dp.bucketCounts).toEqual([0, 1, 0])
    })

    it('drains synchronously over the given transport even while another flush is in flight', () => {
        // First request hangs: its callback is never invoked, so the core's
        // flush serializer keeps a pending promise (the pagehide race).
        ;(mockPostHog._send_request as VitestMock).mockImplementation(() => {})
        metrics.count('a', 1)
        void metrics.flush()

        metrics.histogram('api_latency', 187, { unit: 'ms' })
        metrics.flush('sendBeacon')

        const beacon = sentRequests().find((r) => r.transport === 'sendBeacon')
        expect(beacon).toBeDefined()
        const metric = beacon.data.resourceMetrics[0].scopeMetrics[0].metrics[0]
        expect(metric.name).toBe('api_latency')
        expect(metric.histogram.dataPoints[0].count).toBe(1)
    })

    it('rebuilds the aggregator when the metrics config object is swapped', async () => {
        metrics.count('a', 1)
        await metrics.flush()
        ;(mockPostHog.config as any).metrics = { serviceName: 'renamed-service' }
        metrics.count('a', 1)
        await metrics.flush()

        const resourceAttrs = sentRequests()[1].data.resourceMetrics[0].resource.attributes
        expect(resourceAttrs).toContainEqual({ key: 'service.name', value: { stringValue: 'renamed-service' } })
    })

    describe('client.timezone resource attribute', () => {
        const timezoneAttributes = async (): Promise<unknown[]> => {
            metrics.count('orders_created')
            await metrics.flush()
            return sentRequests()[0]
                .data.resourceMetrics[0].resource.attributes.filter(
                    ({ key }: { key: string }) => key === 'client.timezone'
                )
                .map(({ value }: { value: unknown }) => value)
        }

        beforeEach(() => {
            vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
                timeZone: 'Europe/Berlin',
            } as Intl.ResolvedDateTimeFormatOptions)
        })

        afterEach(() => {
            vi.restoreAllMocks()
        })

        it("adds the browser's timezone to every metric", async () => {
            expect(await timezoneAttributes()).toEqual([{ stringValue: 'Europe/Berlin' }])
        })

        it('lets resourceAttributes replace it', async () => {
            ;(mockPostHog.config as any).metrics = { resourceAttributes: { 'client.timezone': 'UTC' } }

            expect(await timezoneAttributes()).toEqual([{ stringValue: 'UTC' }])
        })

        it('leaves it out when timezone is false', async () => {
            ;(mockPostHog.config as any).metrics = { timezone: false }

            expect(await timezoneAttributes()).toEqual([])
        })

        it.each([
            [
                'Intl throws',
                () =>
                    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(() => {
                        throw new Error('no Intl')
                    }),
            ],
            [
                'Intl reports no timezone',
                () =>
                    vi
                        .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
                        .mockReturnValue({} as Intl.ResolvedDateTimeFormatOptions),
            ],
        ])('leaves it out when %s', async (_name, breakIntl) => {
            breakIntl()

            expect(await timezoneAttributes()).toEqual([])
        })
    })

    it.each([
        ['count', (m: PostHogMetrics) => m.count('orders_created')],
        ['gauge', (m: PostHogMetrics) => m.gauge('queue_depth', 3)],
        ['histogram', (m: PostHogMetrics) => m.histogram('posthog.flags.request.duration', 42, { unit: 'ms' })],
    ])('drops a %s captured after dispose without starting a flush timer', async (_name, capture) => {
        metrics.dispose()

        capture(metrics)

        expect(vi.getTimerCount()).toBe(0)
        await metrics.flush()
        expect(sentRequests()).toHaveLength(0)
    })

    describe('metrics.js is a separate bundle', () => {
        it("reports through the loading bundle's logger and SDK info", async () => {
            const createClient = vi.spyOn(assignableWindow.__PosthogExtensions__.metrics!, 'createClient')
            const libName = Config.LIB_NAME
            Config.LIB_NAME = 'custom-wrapper-sdk'
            try {
                metrics.count('orders_created')
                await metrics.flush()
            } finally {
                Config.LIB_NAME = libName
            }

            expect(createClient.mock.calls[0][1]!.logger).toBe(mockLogger)
            createClient.mockRestore()
            const attrs = sentRequests()[0].data.resourceMetrics[0].resource.attributes
            expect(attrs).toContainEqual({ key: 'telemetry.sdk.name', value: { stringValue: 'custom-wrapper-sdk' } })
        })

        it('uses the logger and SDK info it is given', async () => {
            const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
            const client = new MetricsClient(mockPostHog, {
                logger: logger as any,
                sdkInfo: () => ({ name: 'custom-wrapper-sdk', version: '9.9.9' }),
            })

            client.count('negative_count', -1)
            client.count('valid_count', 1)
            await client.flush()

            expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("Dropping count 'negative_count'"))
            const attrs = sentRequests()[0].data.resourceMetrics[0].resource.attributes
            expect(attrs).toContainEqual({ key: 'telemetry.sdk.name', value: { stringValue: 'custom-wrapper-sdk' } })
            expect(attrs).toContainEqual({ key: 'telemetry.sdk.version', value: { stringValue: '9.9.9' } })
        })
    })

    describe('network metrics', () => {
        const originalFetch = window.fetch
        const isFetchWrapped = (): boolean => !!(window.fetch as any).__posthog_wrapped__

        beforeEach(() => {
            Object.defineProperty(window, 'fetch', { configurable: true, value: vi.fn(), writable: true })
        })

        afterEach(() => {
            metrics.dispose()
            Object.defineProperty(window, 'fetch', { configurable: true, value: originalFetch, writable: true })
        })

        it.each([
            [undefined, false],
            [false, false],
            [true, true],
            [{ name: 'api.duration' }, true],
        ])('with metrics.network = %j wraps fetch on initialize: %s', (network, wrapped) => {
            ;(mockPostHog.config as any).metrics = { network }

            metrics.initialize()

            expect(isFetchWrapped()).toBe(wrapped)
        })

        it('stops wrapping on dispose, so shutdown leaves no wrapper behind', () => {
            ;(mockPostHog.config as any).metrics = { network: true }
            metrics.initialize()
            expect(isFetchWrapped()).toBe(true)

            metrics.dispose()

            expect(isFetchWrapped()).toBe(false)
        })

        it('does not reinstall wrappers when initialize runs after dispose', () => {
            ;(mockPostHog.config as any).metrics = { network: true }

            metrics.dispose()
            metrics.initialize()

            expect(isFetchWrapped()).toBe(false)
        })

        it('does not reinstall wrappers when config changes after dispose', () => {
            metrics.dispose()
            ;(mockPostHog.config as any).metrics = { network: true }

            metrics.onConfigChange()

            expect(isFetchWrapped()).toBe(false)
        })

        it.each([
            ['the SDK sends a telemetry export', 'https://us.i.posthog.com/i/v1/metrics?token=test-token', true],
            ['the SDK sends a logs export', 'https://us.i.posthog.com/i/v1/logs?token=test-token', true],
            ['metrics.network is off', 'https://us.i.posthog.com/flags/?v=2', false],
        ])('does not time a request when %s', (_, url, network) => {
            ;(mockPostHog.config as any).metrics = { network }
            metrics.initialize()

            expect(metrics._timeRequest('POST', url)).toBeUndefined()
        })

        it("labels the SDK's request when the page was hidden while it was in flight", () => {
            const histogram = vi.fn()
            ;(mockPostHog as any).metrics = { histogram }
            ;(mockPostHog.config as any).metrics = { network: true }
            metrics.initialize()
            let clock = 100
            const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => (clock += 10))
            onTestFinished(() => nowSpy.mockRestore())

            const done = metrics._timeRequest('POST', 'https://us.i.posthog.com/flags/?v=2')
            document.dispatchEvent(new Event('visibilitychange'))
            done?.({ statusCode: 200 })
            metrics._timeRequest('POST', 'https://us.i.posthog.com/flags/?v=2')?.({ statusCode: 200 })

            expect(histogram.mock.calls.map((call) => call[2].attributes['posthog.page.hidden'])).toEqual([
                true,
                undefined,
            ])
        })

        it.each([
            [[true, false], false],
            [[true, false, true], true],
            [[false, true], true],
        ])('after network config changes %j fetch is wrapped: %s', (changes, wrapped) => {
            metrics.initialize()
            for (const network of changes) {
                ;(mockPostHog.config as any).metrics = { network }
                metrics.onConfigChange()
            }
            expect(isFetchWrapped()).toBe(wrapped)
        })

        describe('before network-metrics.js loads', () => {
            let networkMetrics: typeof assignableWindow.__PosthogExtensions__.networkMetrics
            let loadExternalDependency: VitestMock

            beforeEach(() => {
                networkMetrics = assignableWindow.__PosthogExtensions__.networkMetrics
                delete assignableWindow.__PosthogExtensions__.networkMetrics
                loadExternalDependency = vi.fn()
                assignableWindow.__PosthogExtensions__.loadExternalDependency = loadExternalDependency
                ;(mockPostHog.config as any).metrics = { network: true }
            })

            afterEach(() => {
                assignableWindow.__PosthogExtensions__.networkMetrics = networkMetrics
                delete assignableWindow.__PosthogExtensions__.loadExternalDependency
            })

            const finishLoading = (error?: string): void => {
                if (!error) {
                    assignableWindow.__PosthogExtensions__.networkMetrics = networkMetrics
                }
                loadExternalDependency.mock.calls[0][2](error)
            }

            it('wraps fetch once network-metrics.js arrives', () => {
                metrics.initialize()

                expect(loadExternalDependency).toHaveBeenCalledWith(
                    mockPostHog,
                    'network-metrics',
                    expect.any(Function)
                )
                expect(isFetchWrapped()).toBe(false)

                finishLoading()

                expect(isFetchWrapped()).toBe(true)
            })

            it("passes network-metrics.js this core's check for the SDK's own requests", () => {
                const start = vi.fn(() => vi.fn())
                assignableWindow.__PosthogExtensions__.networkMetrics = { start }

                metrics.initialize()

                expect(start).toHaveBeenCalledWith(mockPostHog, isPostHogXHR, expect.any(Function))
            })

            it("records the SDK's own requests that finish before network-metrics.js arrives, such as the first /flags", () => {
                const histogram = vi.fn()
                ;(mockPostHog as any).metrics = { histogram }
                metrics.initialize()

                metrics._timeRequest('POST', 'https://us.i.posthog.com/flags/?v=2')?.({ statusCode: 200 })
                expect(histogram).not.toHaveBeenCalled()

                finishLoading()

                expect(histogram).toHaveBeenCalledTimes(1)
                expect(histogram).toHaveBeenCalledWith('http.client.request.duration', expect.any(Number), {
                    unit: 'ms',
                    attributes: {
                        'http.request.method': 'POST',
                        'server.address': 'us.i.posthog.com',
                        'server.port': 443,
                        'url.scheme': 'https',
                        'url.template': '/flags/',
                        'http.response.status_code': 200,
                    },
                })
            })

            it("drops the SDK's queued requests when network-metrics.js fails to load", () => {
                const histogram = vi.fn()
                ;(mockPostHog as any).metrics = { histogram }
                metrics.initialize()
                metrics._timeRequest('POST', 'https://us.i.posthog.com/flags/?v=2')?.({ statusCode: 200 })

                finishLoading('blocked')
                assignableWindow.__PosthogExtensions__.networkMetrics = networkMetrics
                metrics.onConfigChange()

                expect(isFetchWrapped()).toBe(true)
                expect(histogram).not.toHaveBeenCalled()
            })

            it('keeps working when network-metrics.js throws on start', () => {
                assignableWindow.__PosthogExtensions__.networkMetrics = {
                    start: () => {
                        throw new Error('boom')
                    },
                }

                expect(() => metrics.initialize()).not.toThrow()
                expect(isFetchWrapped()).toBe(false)
            })

            it.each([
                ['metrics.network is turned off', () => ((mockPostHog.config as any).metrics = { network: false })],
                ['the extension is disposed', () => metrics.dispose()],
            ])('does not wrap fetch when %s before network-metrics.js arrives', (_, change) => {
                metrics.initialize()
                change()

                finishLoading()

                expect(isFetchWrapped()).toBe(false)
            })

            it('loads network-metrics.js once, and not again after it fails', () => {
                metrics.initialize()
                metrics.onConfigChange()
                finishLoading('blocked')

                metrics.onConfigChange()

                expect(loadExternalDependency).toHaveBeenCalledTimes(1)
                expect(isFetchWrapped()).toBe(false)
            })

            it.each([
                ['external dependency loading is disabled', { disable_external_dependency_loading: true }],
                ['the build has no extension loader', {}],
            ])('does not wrap fetch when %s', (_, config) => {
                if (!('disable_external_dependency_loading' in config)) {
                    delete assignableWindow.__PosthogExtensions__.loadExternalDependency
                }
                Object.assign(mockPostHog.config, config)

                metrics.initialize()

                expect(loadExternalDependency).not.toHaveBeenCalled()
                expect(isFetchWrapped()).toBe(false)
            })

            it('loads network-metrics.js once external dependency loading is re-enabled', () => {
                Object.assign(mockPostHog.config, { disable_external_dependency_loading: true })
                metrics.initialize()

                Object.assign(mockPostHog.config, { disable_external_dependency_loading: false })
                metrics.onConfigChange()

                expect(loadExternalDependency).toHaveBeenCalledTimes(1)
            })
        })
    })

    describe('before metrics.js loads', () => {
        let lazyMetrics: typeof assignableWindow.__PosthogExtensions__.metrics
        let loadExternalDependency: VitestMock

        beforeEach(() => {
            lazyMetrics = assignableWindow.__PosthogExtensions__.metrics
            delete assignableWindow.__PosthogExtensions__.metrics
            loadExternalDependency = vi.fn()
            assignableWindow.__PosthogExtensions__.loadExternalDependency = loadExternalDependency
        })

        afterEach(() => {
            assignableWindow.__PosthogExtensions__.metrics = lazyMetrics
            delete assignableWindow.__PosthogExtensions__.loadExternalDependency
        })

        const finishLoading = (error?: string): void => {
            if (!error) {
                assignableWindow.__PosthogExtensions__.metrics = lazyMetrics
            }
            loadExternalDependency.mock.calls[0][2](error)
        }

        const sentMetrics = (): any[] =>
            sentRequests().flatMap((request) => request.data.resourceMetrics[0].scopeMetrics[0].metrics)

        it('aggregates samples recorded before metrics.js arrives, as they were when recorded', async () => {
            const attributes = { route: '/checkout' }
            metrics.count('orders_created', 2, { attributes })
            metrics.histogram('api_latency', 187, { unit: 'ms' })
            attributes.route = '/changed'

            expect(loadExternalDependency).toHaveBeenCalledTimes(1)
            expect(loadExternalDependency).toHaveBeenCalledWith(mockPostHog, 'metrics', expect.any(Function))
            finishLoading()
            await metrics.flush()

            const [count, histogram] = sentMetrics()
            expect(count.sum.dataPoints[0].asDouble).toBe(2)
            expect(count.sum.dataPoints[0].attributes).toEqual([{ key: 'route', value: { stringValue: '/checkout' } }])
            expect(histogram.histogram.dataPoints[0].count).toBe(1)
        })

        it('flush() waits for metrics.js and then sends', async () => {
            metrics.count('orders_created')
            const flushed = metrics.flush()

            finishLoading()
            await flushed

            expect(sentMetrics()[0].name).toBe('orders_created')
        })

        it('drops samples recorded while not capturing, even if capturing resumes before metrics.js arrives', async () => {
            ;(mockPostHog.is_capturing as VitestMock).mockReturnValue(false)
            metrics.count('opted_out')
            ;(mockPostHog.is_capturing as VitestMock).mockReturnValue(true)
            metrics.count('opted_in')

            finishLoading()
            await metrics.flush()

            expect(sentMetrics().map((metric) => metric.name)).toEqual(['opted_in'])
        })

        it('drops samples beforeSend rejected when recorded, even if the filter changes before metrics.js arrives', async () => {
            mockPostHog.config.metrics = { beforeSend: (m) => (m.name === 'sensitive' ? null : m) }
            metrics.count('sensitive')
            metrics.count('allowed')
            mockPostHog.config.metrics = {}

            finishLoading()
            await metrics.flush()

            expect(sentMetrics().map((metric) => metric.name)).toEqual(['allowed'])
        })

        it('keeps beforeSend redactions made when recorded, even if the filter changes before metrics.js arrives', async () => {
            mockPostHog.config.metrics = {
                beforeSend: (m) => ({ ...m, attributes: { route: m.attributes?.route ?? '' } }),
            }
            metrics.count('orders_created', 1, { attributes: { secret: 's3cr3t', route: '/checkout' } })
            mockPostHog.config.metrics = {}

            finishLoading()
            await metrics.flush()

            expect(sentMetrics()[0].sum.dataPoints[0].attributes).toEqual([
                { key: 'route', value: { stringValue: '/checkout' } },
            ])
        })

        it('runs beforeSend once per sample queued before metrics.js arrives', async () => {
            let calls = 0
            mockPostHog.config.metrics = {
                beforeSend: (m) => {
                    calls++
                    if (!m.attributes?.allow_export) {
                        return null
                    }
                    const { allow_export: _, ...rest } = m.attributes
                    return { ...m, name: `web.${m.name}`, value: m.value * 1000, attributes: rest }
                },
            }
            metrics.count('orders_created', 2, { attributes: { allow_export: true, route: '/pay' } })
            finishLoading()
            await metrics.flush()

            expect(calls).toBe(1)
            expect(sentMetrics()).toHaveLength(1)
            expect(sentMetrics()[0].name).toBe('web.orders_created')
            expect(sentMetrics()[0].sum.dataPoints[0].asDouble).toBe(2000)
        })

        it('logs and drops a sample whose beforeSend throws before metrics.js arrives', async () => {
            const error = new Error('boom')
            mockPostHog.config.metrics = {
                beforeSend: (m) => {
                    if (m.name === 'broken') {
                        throw error
                    }
                    return m
                },
            }
            metrics.count('broken')
            metrics.count('allowed')

            expect(mockLogger.error).toHaveBeenCalledWith('Error in beforeSend function for metric:', error)

            finishLoading()
            await metrics.flush()

            expect(sentMetrics().map((metric) => metric.name)).toEqual(['allowed'])
        })

        it('ignores option keys that would overwrite the sample fields', async () => {
            mockPostHog.config.metrics = { beforeSend: (m) => m }
            metrics.count('orders_created', 2, { name: 'other', type: 'gauge', value: 9 } as any)
            finishLoading()
            await metrics.flush()

            expect(sentMetrics()[0].name).toBe('orders_created')
            expect(sentMetrics()[0].sum.dataPoints[0].asDouble).toBe(2)
        })

        it('waits for init() before loading metrics.js, then sends what was queued', async () => {
            mockPostHog.__loaded = false
            metrics.count('before_init')
            expect(loadExternalDependency).not.toHaveBeenCalled()

            mockPostHog.__loaded = true
            metrics.initialize()
            finishLoading()
            await metrics.flush()

            expect(sentMetrics()[0].name).toBe('before_init')
        })

        it('queues at most 1000 samples', async () => {
            for (let i = 0; i < 1001; i++) {
                metrics.count('ticks')
            }

            finishLoading()
            await metrics.flush()

            expect(sentMetrics()[0].sum.dataPoints[0].asDouble).toBe(1000)
        })

        it('keeps working when metrics.js throws on start', async () => {
            assignableWindow.__PosthogExtensions__.metrics = {
                createClient: () => {
                    throw new Error('boom')
                },
            }

            expect(() => metrics.count('orders_created')).not.toThrow()
            expect(() => metrics.count('orders_created')).not.toThrow()
            expect(loadExternalDependency).not.toHaveBeenCalled()
            await expect(metrics.flush()).resolves.toBeUndefined()
        })

        it('settles flush() when replaying the queue throws', async () => {
            metrics.count('orders_created')
            const flushed = metrics.flush()
            assignableWindow.__PosthogExtensions__.metrics = {
                createClient: () =>
                    Object.assign(lazyMetrics!.createClient!(mockPostHog), {
                        recordFiltered: () => {
                            throw new Error('boom')
                        },
                    }),
            }

            expect(() => loadExternalDependency.mock.calls[0][2]()).toThrow('boom')
            await expect(flushed).resolves.toBeUndefined()
        })

        it('sends queued samples before newer ones when metrics.js registers without this load', async () => {
            metrics.gauge('temp', 10)
            metrics.count('orders_created', 1)
            assignableWindow.__PosthogExtensions__.metrics = lazyMetrics
            metrics.gauge('temp', 20)
            metrics.count('orders_created', 2)
            loadExternalDependency.mock.calls[0][2]()
            await metrics.flush()

            const [gauge, count] = sentMetrics()
            expect(gauge.gauge.dataPoints[0].asDouble).toBe(20)
            expect(count.sum.dataPoints[0].asDouble).toBe(3)
        })

        it('uses an already registered metrics.js at init() instead of loading it', async () => {
            mockPostHog.__loaded = false
            metrics.count('before_init')
            assignableWindow.__PosthogExtensions__.metrics = lazyMetrics
            mockPostHog.__loaded = true
            mockPostHog.config.disable_external_dependency_loading = true
            metrics.initialize()
            await metrics.flush()

            expect(loadExternalDependency).not.toHaveBeenCalled()
            expect(mockLogger.warn).not.toHaveBeenCalled()
            expect(sentMetrics()[0].name).toBe('before_init')
        })

        it.each([
            ['opted out', { opt_out_capturing_by_default: true }],
            ['rejected by beforeSend', { metrics: { beforeSend: () => null } }],
        ])('does not load metrics.js at init() when every queued sample is %s', (_, config) => {
            mockPostHog.__loaded = false
            metrics.count('before_init')
            mockPostHog.__loaded = true
            Object.assign(mockPostHog.config, config)
            if ('opt_out_capturing_by_default' in config) {
                ;(mockPostHog.is_capturing as VitestMock).mockReturnValue(false)
            }
            metrics.initialize()

            expect(loadExternalDependency).not.toHaveBeenCalled()
        })

        it('runs beforeSend at init() on samples recorded before it', async () => {
            mockPostHog.__loaded = false
            metrics.count('before_init')
            mockPostHog.__loaded = true
            const beforeSend = vi.fn((m) => ({ ...m, name: `web.${m.name}` }))
            mockPostHog.config.metrics = { beforeSend }
            metrics.initialize()
            finishLoading()
            await metrics.flush()

            expect(beforeSend).toHaveBeenCalledTimes(1)
            expect(sentMetrics()[0].name).toBe('web.before_init')
        })

        it('runs beforeSend once on samples recorded after init() but before a deferred initialize()', async () => {
            const beforeSend = vi.fn((m) => ({ ...m, name: `web.${m.name}` }))
            mockPostHog.config.metrics = { beforeSend }
            metrics.count('orders_created')
            metrics.initialize()
            finishLoading()
            await metrics.flush()

            expect(beforeSend).toHaveBeenCalledTimes(1)
            expect(sentMetrics()[0].name).toBe('web.orders_created')
        })

        it('runs beforeSend on samples recorded before init() when metrics.js registers before a deferred initialize()', async () => {
            mockPostHog.__loaded = false
            metrics.count('before_init', 1, { attributes: { secret: 's3cr3t', route: '/pay' } })
            assignableWindow.__PosthogExtensions__.metrics = lazyMetrics
            mockPostHog.__loaded = true
            mockPostHog.config.metrics = {
                beforeSend: (m) => ({ ...m, attributes: { route: m.attributes?.route ?? '' } }),
            }
            metrics.count('after_init', 1, { attributes: { route: '/ok' } })
            await metrics.flush()

            const attributes = sentMetrics().flatMap((metric) => metric.sum.dataPoints[0].attributes)
            expect(attributes).toEqual([
                { key: 'route', value: { stringValue: '/pay' } },
                { key: 'route', value: { stringValue: '/ok' } },
            ])
        })

        it.each([
            ['reset', () => metrics.reset()],
            ['dispose', () => metrics.dispose()],
        ])('sends nothing queued before %s', async (_, clear) => {
            metrics.count('orders_created')
            clear()

            finishLoading()
            await metrics.flush()

            expect(mockPostHog._send_request).not.toHaveBeenCalled()
        })

        it('drops queued samples and stops queueing when metrics.js fails to load', async () => {
            metrics.count('orders_created')
            finishLoading('blocked')
            metrics.count('orders_created')
            await metrics.flush()

            expect(loadExternalDependency).toHaveBeenCalledTimes(1)
            expect(mockPostHog._send_request).not.toHaveBeenCalled()
        })

        it('drops queued samples without rejecting when the loader throws', async () => {
            loadExternalDependency.mockImplementation(() => {
                throw new Error('blocked')
            })

            metrics.count('orders_created')
            await expect(metrics.flush()).resolves.toBeUndefined()

            expect(mockPostHog._send_request).not.toHaveBeenCalled()
        })

        it.each([
            ['external dependency loading is disabled', { disable_external_dependency_loading: true }],
            ['the build has no extension loader', {}],
        ])('sends nothing when %s', async (_, config) => {
            if (!('disable_external_dependency_loading' in config)) {
                delete assignableWindow.__PosthogExtensions__.loadExternalDependency
            }
            Object.assign(mockPostHog.config, config)

            metrics.count('orders_created')
            await metrics.flush()

            expect(loadExternalDependency).not.toHaveBeenCalled()
            expect(mockPostHog._send_request).not.toHaveBeenCalled()
        })
    })
})
