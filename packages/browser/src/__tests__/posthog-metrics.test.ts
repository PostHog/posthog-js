import type { Mock as VitestMock } from 'vitest'
import { PostHogMetrics } from '../posthog-metrics'
import { PostHog } from '../posthog-core'
import { assignableWindow } from '../utils/globals'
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

                expect(start).toHaveBeenCalledWith(mockPostHog, isPostHogXHR)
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
})
