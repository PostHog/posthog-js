import type { Mock as VitestMock, SpyInstance as VitestSpyInstance } from 'vitest'
import { fetch } from '@posthog/browser-common/utils/globals'
import { PostHogMetrics } from '../posthog-metrics'
import type { PostHog } from '../posthog-core'
import { sendRequest } from '../request-dispatch'
import { assignableWindow } from '../utils/globals'
import '../entrypoints/network-metrics'

// The SDK's XMLHttpRequest is the page's, so the network metrics wrappers patch the prototype its requests use.
const { FakeXHR } = vi.hoisted(() => {
    class FakeXHR extends EventTarget {
        static last: FakeXHR
        status = 0
        readyState = 0
        responseText = '{}'
        timeout = 0
        onloadend: (() => void) | null = null
        ontimeout: (() => void) | null = null

        constructor() {
            super()
            FakeXHR.last = this
        }

        open(): void {}
        setRequestHeader(): void {}
        send(): void {}
        getResponseHeader(): string | null {
            return null
        }

        finish(status: number, failure?: 'timeout'): void {
            this.status = status
            this.readyState = 4
            if (failure) {
                this.ontimeout?.()
                this.dispatchEvent(new Event(failure))
            }
            this.onloadend?.()
            this.dispatchEvent(new Event('loadend'))
        }
    }
    return { FakeXHR }
})

vi.mock('@posthog/browser-common/utils/globals', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@posthog/browser-common/utils/globals')>()),
    fetch: vi.fn(),
    XMLHttpRequest: FakeXHR,
    AbortController: globalThis.AbortController,
    CompressionStream: undefined,
}))

vi.mock('@posthog/browser-common/utils/logger', async (importOriginal) => {
    const silent = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
    return {
        ...(await importOriginal<typeof import('@posthog/browser-common/utils/logger')>()),
        logger: silent,
        createLogger: () => silent,
    }
})

const FLAGS_URL = 'https://us.i.posthog.com/flags/?v=2'

const settle = (ms = 0): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

describe("network metrics for the SDK's own requests", () => {
    const originalXHR = window.XMLHttpRequest
    let instance: PostHog
    let metrics: PostHogMetrics
    let histogram: VitestSpyInstance

    const durations = (): any[] => histogram.mock.calls.filter(([name]) => name === 'http.client.request.duration')

    const send = (url: string, transport: 'fetch' | 'XHR', timeout?: number): void =>
        sendRequest(instance, { url, method: 'POST', data: { token: 'test-token' }, transport, timeout })

    beforeEach(() => {
        window.XMLHttpRequest = FakeXHR as unknown as typeof XMLHttpRequest
        ;(fetch as VitestMock).mockReset()
        ;(fetch as VitestMock).mockImplementation(() => Promise.resolve(new Response('{}', { status: 200 })))
        instance = {
            __loaded: true,
            config: { metrics: { network: true }, request_headers: {} },
            rateLimiter: { isServerRateLimited: () => false, checkForLimiting: vi.fn() },
            is_capturing: () => true,
        } as unknown as PostHog
        metrics = new PostHogMetrics(instance)
        ;(instance as { metrics?: PostHogMetrics }).metrics = metrics
        histogram = vi.spyOn(metrics, 'histogram').mockImplementation(() => {})
    })

    afterEach(() => {
        metrics.dispose()
        window.XMLHttpRequest = originalXHR
    })

    it('records the first /flags request, sent before network-metrics.js loads', async () => {
        const networkMetrics = assignableWindow.__PosthogExtensions__.networkMetrics
        delete assignableWindow.__PosthogExtensions__.networkMetrics
        const loadExternalDependency = vi.fn()
        assignableWindow.__PosthogExtensions__.loadExternalDependency = loadExternalDependency
        try {
            metrics.initialize()
            send(FLAGS_URL, 'fetch')
            await settle()
            expect(durations()).toHaveLength(0)

            assignableWindow.__PosthogExtensions__.networkMetrics = networkMetrics
            loadExternalDependency.mock.calls[0][2]()

            expect(durations()).toHaveLength(1)
            expect(durations()[0][2].attributes).toMatchObject({
                'server.address': 'us.i.posthog.com',
                'url.template': '/flags/',
                'http.response.status_code': 200,
            })
        } finally {
            assignableWindow.__PosthogExtensions__.networkMetrics = networkMetrics
            delete assignableWindow.__PosthogExtensions__.loadExternalDependency
        }
    })

    it.each(['fetch', 'XHR'] as const)(
        "records the SDK's own %s request once while the network metrics wrappers are installed",
        async (transport) => {
            metrics.initialize()

            send(FLAGS_URL, transport)
            if (transport === 'XHR') {
                FakeXHR.last.finish(200)
            }
            await settle()

            expect(durations()).toHaveLength(1)
            expect(durations()[0][2].attributes['url.template']).toBe('/flags/')
        }
    )

    it.each(['fetch', 'XHR'] as const)("labels the SDK's own %s timeout as a TimeoutError", async (transport) => {
        // A browser that does not pass the abort reason on rejects with a generic AbortError.
        ;(fetch as VitestMock).mockImplementation(
            (_url: string, init: RequestInit) =>
                new Promise((_resolve, reject) => {
                    // oxlint-disable-next-line posthog-js/no-add-event-listener
                    init.signal?.addEventListener('abort', () =>
                        reject(new DOMException('The operation was aborted.', 'AbortError'))
                    )
                })
        )
        metrics.initialize()

        send(FLAGS_URL, transport, 10)
        if (transport === 'XHR') {
            FakeXHR.last.finish(0, 'timeout')
        }
        await settle(30)

        expect(durations()).toHaveLength(1)
        expect(durations()[0][2].attributes['error.type']).toBe('TimeoutError')
    })

    it.each(['/i/v1/metrics', '/i/v1/logs'])("does not time the SDK's own %s export", async (path) => {
        metrics.initialize()

        send(`https://us.i.posthog.com${path}?token=test-token`, 'fetch')
        await settle()

        expect(fetch).toHaveBeenCalledTimes(1)
        expect(durations()).toHaveLength(0)
    })
})
