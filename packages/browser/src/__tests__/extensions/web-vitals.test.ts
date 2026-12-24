import type { Mock as VitestMock } from 'vitest'
import '../helpers/mock-logger'

import { createPosthogInstance, createRemoteConfig } from '../helpers/posthog-instance'
import { uuidv7 } from '@posthog/browser-common/utils/uuidv7'
import { PostHog } from '../../posthog-core'
import {
    FlagsResponse,
    PerformanceCaptureConfig,
    PostHogConfig,
    RemoteConfig,
    SupportedWebVitalsMetrics,
} from '../../types'
import { assignableWindow } from '../../utils/globals'
import {
    DEFAULT_FLUSH_TO_CAPTURE_TIMEOUT_MILLISECONDS,
    FIFTEEN_MINUTES_IN_MILLIS,
} from '@posthog/browser-common/web-vitals'
import {
    WEB_VITALS_ENABLED_SERVER_SIDE,
    WEB_VITALS_ALLOWED_METRICS,
    COOKIELESS_MODE_FLAG_PROPERTY,
} from '../../constants'

vi.useFakeTimers()

// `var` so the hoisted vi.mock factory below can assign to it without TDZ.
// Previously masked by babel-vi transpiling `let` -> `var` because IE 11
// was in package.json#browserslist. `vi.hoisted()` would be the modern
// fix but needs babel-plugin-vi-hoist 30 (vi 30 catalog bump).
// oxlint-disable-next-line no-var
var mockLocation: VitestMock

vi.mock('@posthog/browser-common/utils/globals', async (importOriginal) => {
    const original = await importOriginal<typeof import('@posthog/browser-common/utils/globals')>()
    mockLocation = vi.fn().mockReturnValue({
        protocol: 'http:',
        host: 'localhost',
        pathname: '/',
        search: '',
        hash: '',
        href: 'http://localhost/',
    })

    const mockWindow = original.window || global.window
    Object.defineProperty(mockWindow, 'location', {
        get: () => mockLocation(),
        configurable: true,
    })

    return {
        ...original,
        get location() {
            return mockLocation()
        },
        window: mockWindow,
    }
})

describe('web vitals', () => {
    it('does not start from a saved hint when fresh remote config turns web vitals off while the script loads', async () => {
        const persistenceName = `web-vitals-hint-${uuidv7()}`
        window.localStorage.setItem(`ph_${persistenceName}`, JSON.stringify({ [WEB_VITALS_ENABLED_SERVER_SIDE]: true }))
        const callbacks = { onLCP: vi.fn(), onCLS: vi.fn(), onFCP: vi.fn(), onINP: vi.fn() }
        let finishLoading: (() => void) | undefined
        assignableWindow.__PosthogExtensions__ = {
            postHogWebVitalsCallbacksByFlavor: {},
            loadExternalDependency: (_instance, kind, loaded) => {
                finishLoading = () => {
                    assignableWindow.__PosthogExtensions__!.postHogWebVitalsCallbacksByFlavor![kind] = callbacks
                    loaded()
                }
            },
        }
        try {
            const instance = await createPosthogInstance(uuidv7(), {
                persistence: 'localStorage',
                persistence_name: persistenceName,
                capture_pageview: false,
            })
            // The saved hint started loading the script.
            expect(finishLoading).toBeDefined()

            instance._onRemoteConfig({
                ok: true,
                config: createRemoteConfig({ capturePerformance: { web_vitals: false } }),
            })
            finishLoading?.()

            expect(callbacks.onLCP).not.toHaveBeenCalled()
            expect(callbacks.onCLS).not.toHaveBeenCalled()
            await instance.shutdown()
        } finally {
            window.localStorage.removeItem(`ph_${persistenceName}`)
        }
    })

    const resetLocation = () =>
        mockLocation.mockReturnValue({
            protocol: 'http:',
            host: 'localhost',
            pathname: '/',
            search: '',
            hash: '',
            href: 'http://localhost/',
        })
    beforeEach(() => {
        resetLocation()
        assignableWindow.__PosthogExtensions__ = {}
        onLCPCallback = onCLSCallback = onFCPCallback = onINPCallback = undefined
    })
    afterEach(() => {
        resetLocation()
        vi.clearAllTimers()
    })

    let posthog: PostHog
    let beforeSendMock = vi.fn().mockImplementation((e) => e)
    let onLCPCallback: ((metric: Record<string, any>) => void) | undefined = undefined
    let onCLSCallback: ((metric: Record<string, any>) => void) | undefined = undefined
    let onFCPCallback: ((metric: Record<string, any>) => void) | undefined = undefined
    let onINPCallback: ((metric: Record<string, any>) => void) | undefined = undefined
    const loadScriptMock = vi.fn()

    const emitAllMetrics = () => {
        onLCPCallback?.({ name: 'LCP', value: 123.45, extra: 'property' })
        onCLSCallback?.({ name: 'CLS', value: 123.45, extra: 'property' })
        onFCPCallback?.({ name: 'FCP', value: 123.45, extra: 'property' })
        onINPCallback?.({ name: 'INP', value: 123.45, extra: 'property' })
    }

    const expectedEmittedWebVitals = (name: string) => ({
        $current_url: 'http://localhost/',
        $session_id: expect.any(String),
        $window_id: expect.any(String),
        timestamp: expect.any(Number),
        name: name,
        value: 123.45,
        extra: 'property',
    })

    it('does not install stale observers when the attribution option changes during loading', async () => {
        let finishPlain: (() => void) | undefined
        let finishAttributed: (() => void) | undefined
        assignableWindow.__PosthogExtensions__ = {
            loadExternalDependency: (_instance, kind, loaded) => {
                if (kind === 'web-vitals') finishPlain = loaded
                if (kind === 'web-vitals-with-attribution') finishAttributed = loaded
            },
            postHogWebVitalsCallbacksByFlavor: {},
        }
        const instance = await createPosthogInstance(undefined, {
            capture_performance: { web_vitals: true, web_vitals_attribution: false },
            loaded: (posthog) => posthog.set_config({ capture_performance: { web_vitals: true } }),
        })
        instance._onRemoteConfig({ ok: true, config: createRemoteConfig({ capturePerformance: { web_vitals: true } }) })
        expect(finishPlain).toBeDefined()
        expect(finishAttributed).toBeDefined()

        const plain = { onCLS: vi.fn(), onFCP: vi.fn(), onINP: vi.fn(), onLCP: vi.fn() }
        const attributed = { onCLS: vi.fn(), onFCP: vi.fn(), onINP: vi.fn(), onLCP: vi.fn() }
        const extensions = assignableWindow.__PosthogExtensions__!
        extensions.postHogWebVitalsCallbacksByFlavor!['web-vitals'] = plain
        finishPlain?.()
        expect(plain.onLCP).not.toHaveBeenCalled()
        extensions.postHogWebVitalsCallbacksByFlavor!['web-vitals-with-attribution'] = attributed
        finishAttributed?.()
        expect(attributed.onLCP).toHaveBeenCalledOnce()
        await instance.shutdown()
    })

    it('stops buffering after shutdown, including reports from observers that cannot be disconnected', async () => {
        assignableWindow.__PosthogExtensions__ = {
            postHogWebVitalsCallbacks: {
                onCLS: (report) => {
                    onCLSCallback = report
                },
                onLCP: vi.fn(),
                onFCP: vi.fn(),
                onINP: vi.fn(),
            },
        }
        const instance = await createPosthogInstance(undefined, {
            capture_performance: { web_vitals: true, web_vitals_attribution: false },
        })
        const capture = vi.spyOn(instance, 'capture')
        expect(onCLSCallback).toBeDefined()
        onCLSCallback?.({ name: 'CLS', value: 0.1 })

        await instance.shutdown()
        onCLSCallback?.({ name: 'CLS', value: 0.2 })
        window.dispatchEvent(new Event('pagehide'))
        vi.advanceTimersByTime(DEFAULT_FLUSH_TO_CAPTURE_TIMEOUT_MILLISECONDS + 1)
        expect(capture.mock.calls.some(([event]) => event === '$web_vitals')).toBe(false)
    })

    describe.each([
        ['capture_performance: false', false],
        ['capture_performance.web_vitals: false', { web_vitals: false }],
    ])('when set_config turns web vitals off with %s', (_name, disabled) => {
        const start = async (capturePerformance: PostHogConfig['capture_performance']) => {
            const onCLS = vi.fn()
            assignableWindow.__PosthogExtensions__ = {
                postHogWebVitalsCallbacks: { onCLS, onLCP: vi.fn(), onFCP: vi.fn(), onINP: vi.fn() },
            }
            const instance = await createPosthogInstance(uuidv7(), {
                capture_performance: capturePerformance,
                capture_pageview: false,
            })
            const capture = vi.spyOn(instance, 'capture')
            const webVitalsEvents = () => capture.mock.calls.filter(([event]) => event === '$web_vitals')
            return { instance, onCLS, webVitalsEvents }
        }

        const flush = () => vi.advanceTimersByTime(DEFAULT_FLUSH_TO_CAPTURE_TIMEOUT_MILLISECONDS + 1)

        it('drops buffered metrics and ignores later reports', async () => {
            const { instance, onCLS, webVitalsEvents } = await start({
                web_vitals: true,
                web_vitals_attribution: false,
            })
            const report = onCLS.mock.calls[0][0]
            report({ name: 'CLS', value: 0.1 })

            instance.set_config({ capture_performance: disabled })
            flush()
            report({ name: 'CLS', value: 0.2 })
            window.dispatchEvent(new Event('pagehide'))
            flush()

            expect(webVitalsEvents()).toHaveLength(0)
        })

        it('captures again once re-enabled, without registering the observers twice', async () => {
            const { instance, onCLS, webVitalsEvents } = await start({
                web_vitals: true,
                web_vitals_attribution: false,
            })

            instance.set_config({ capture_performance: disabled })
            instance.set_config({ capture_performance: { web_vitals: true, web_vitals_attribution: false } })
            onCLS.mock.calls[0][0]({ name: 'CLS', value: 0.3 })
            flush()

            expect(onCLS).toHaveBeenCalledOnce()
            expect(webVitalsEvents()).toHaveLength(1)
        })

        it('starts when set_config enables web vitals after init', async () => {
            const { instance, onCLS } = await start(disabled)
            expect(onCLS).not.toHaveBeenCalled()

            instance.set_config({ capture_performance: { web_vitals: true, web_vitals_attribution: false } })

            expect(onCLS).toHaveBeenCalledOnce()
        })
    })

    describe.each([
        [
            undefined,
            ['CLS', 'FCP', 'INP', 'LCP'] as SupportedWebVitalsMetrics[],
            {
                $web_vitals_LCP_event: expectedEmittedWebVitals('LCP'),
                $web_vitals_LCP_value: 123.45,
                $web_vitals_CLS_event: expectedEmittedWebVitals('CLS'),
                $web_vitals_CLS_value: 123.45,
                $web_vitals_FCP_event: expectedEmittedWebVitals('FCP'),
                $web_vitals_FCP_value: 123.45,
                $web_vitals_INP_event: expectedEmittedWebVitals('INP'),
                $web_vitals_INP_value: 123.45,
            },
        ],
        [
            null,
            ['CLS', 'FCP', 'INP', 'LCP'] as SupportedWebVitalsMetrics[],
            {
                $web_vitals_LCP_event: expectedEmittedWebVitals('LCP'),
                $web_vitals_LCP_value: 123.45,
                $web_vitals_CLS_event: expectedEmittedWebVitals('CLS'),
                $web_vitals_CLS_value: 123.45,
                $web_vitals_FCP_event: expectedEmittedWebVitals('FCP'),
                $web_vitals_FCP_value: 123.45,
                $web_vitals_INP_event: expectedEmittedWebVitals('INP'),
                $web_vitals_INP_value: 123.45,
            },
        ],
        [
            ['CLS', 'FCP', 'INP', 'LCP'] as SupportedWebVitalsMetrics[],
            ['CLS', 'FCP', 'INP', 'LCP'] as SupportedWebVitalsMetrics[],
            {
                $web_vitals_LCP_event: expectedEmittedWebVitals('LCP'),
                $web_vitals_LCP_value: 123.45,
                $web_vitals_CLS_event: expectedEmittedWebVitals('CLS'),
                $web_vitals_CLS_value: 123.45,
                $web_vitals_FCP_event: expectedEmittedWebVitals('FCP'),
                $web_vitals_FCP_value: 123.45,
                $web_vitals_INP_event: expectedEmittedWebVitals('INP'),
                $web_vitals_INP_value: 123.45,
            },
        ],
        [
            ['CLS', 'FCP'] as SupportedWebVitalsMetrics[],
            ['CLS', 'FCP'] as SupportedWebVitalsMetrics[],
            {
                $web_vitals_CLS_event: expectedEmittedWebVitals('CLS'),
                $web_vitals_CLS_value: 123.45,
                $web_vitals_FCP_event: expectedEmittedWebVitals('FCP'),
                $web_vitals_FCP_value: 123.45,
            },
        ],
    ])(
        'the behaviour when client config is %s',
        (
            clientConfig: SupportedWebVitalsMetrics[] | undefined | null,
            expectedAllowedMetrics: SupportedWebVitalsMetrics[],
            expectedProperties: Record<string, any>
        ) => {
            beforeEach(async () => {
                beforeSendMock.mockClear()
                posthog = await createPosthogInstance(uuidv7(), {
                    before_send: beforeSendMock,
                    capture_performance: { web_vitals: true, web_vitals_allowed_metrics: clientConfig },
                    // sometimes pageviews sneak in and make asserting on mock capture tricky
                    capture_pageview: false,
                })

                loadScriptMock.mockImplementation((_ph, kind, callback) => {
                    // we need a set of fake web vitals handlers, so we can manually trigger the events
                    assignableWindow.__PosthogExtensions__ = {}
                    assignableWindow.__PosthogExtensions__.postHogWebVitalsCallbacksByFlavor = {
                        [kind]: {
                            onLCP: (cb: any) => {
                                onLCPCallback = cb
                            },
                            onCLS: (cb: any) => {
                                onCLSCallback = cb
                            },
                            onFCP: (cb: any) => {
                                onFCPCallback = cb
                            },
                            onINP: (cb: any) => {
                                onINPCallback = cb
                            },
                        },
                    }
                    callback()
                })

                assignableWindow.__PosthogExtensions__ = {}
                assignableWindow.__PosthogExtensions__.loadExternalDependency = loadScriptMock

                // need to force this to get the web vitals script loaded
                posthog.webVitalsAutocapture!.onRemoteConfig({
                    ok: true,
                    config: {
                        capturePerformance: { web_vitals: true },
                    } as unknown as FlagsResponse,
                })

                expect(posthog.webVitalsAutocapture.allowedMetrics).toEqual(expectedAllowedMetrics)
            })

            it('should emit when all allowed metrics are captured', async () => {
                emitAllMetrics()

                expect(beforeSendMock).toBeCalledTimes(1)

                expect(beforeSendMock.mock.lastCall).toMatchObject([
                    {
                        event: '$web_vitals',
                        properties: expectedProperties,
                    },
                ])
            })

            it('should emit after 5 seconds even when only 1 to 3 metrics captured', async () => {
                onCLSCallback?.({ name: 'CLS', value: 123.45, extra: 'property' })

                expect(beforeSendMock).toBeCalledTimes(0)
                vi.advanceTimersByTime(4999)
                expect(beforeSendMock.mock.calls.filter(([event]) => event.event === '$web_vitals')).toHaveLength(0)
                vi.advanceTimersByTime(1)
                expect(beforeSendMock.mock.calls.filter(([event]) => event.event === '$web_vitals')).toHaveLength(1)

                // for some reason advancing the timer emits a $pageview event as well 🤷
                expect(beforeSendMock.mock.lastCall).toMatchObject([
                    {
                        event: '$web_vitals',
                        properties: {
                            $web_vitals_CLS_event: expectedEmittedWebVitals('CLS'),
                            $web_vitals_CLS_value: 123.45,
                        },
                    },
                ])
            })

            it('should emit after configured timeout even when only 1 to 3 metrics captured', async () => {
                ;(posthog.config.capture_performance as PerformanceCaptureConfig).web_vitals_delayed_flush_ms = 1000
                onCLSCallback?.({ name: 'CLS', value: 123.45, extra: 'property' })

                expect(beforeSendMock).toBeCalledTimes(0)
                vi.advanceTimersByTime(999)
                expect(beforeSendMock.mock.calls.filter(([event]) => event.event === '$web_vitals')).toHaveLength(0)
                vi.advanceTimersByTime(1)
                expect(beforeSendMock.mock.calls.filter(([event]) => event.event === '$web_vitals')).toHaveLength(1)

                expect(beforeSendMock.mock.lastCall).toMatchObject([
                    {
                        event: '$web_vitals',
                        properties: {
                            $web_vitals_CLS_event: expectedEmittedWebVitals('CLS'),
                            $web_vitals_CLS_value: 123.45,
                        },
                    },
                ])
            })

            it('flushes a pending web vital immediately on pagehide without resending on the timer (#5318)', () => {
                const captureSpy = vi.spyOn(posthog, 'capture')
                try {
                    onCLSCallback?.({ name: 'CLS', value: 123.45, extra: 'property' })
                    expect(captureSpy.mock.calls.filter(([event]) => event === '$web_vitals')).toHaveLength(0)

                    window.dispatchEvent(new Event('pagehide'))

                    expect(captureSpy).toHaveBeenCalledWith(
                        '$web_vitals',
                        expect.objectContaining({ $web_vitals_CLS_value: 123.45 }),
                        expect.objectContaining({ send_instantly: true, transport: 'sendBeacon' })
                    )
                    vi.advanceTimersByTime(DEFAULT_FLUSH_TO_CAPTURE_TIMEOUT_MILLISECONDS + 1)
                    expect(captureSpy.mock.calls.filter(([event]) => event === '$web_vitals')).toHaveLength(1)
                } finally {
                    captureSpy.mockRestore()
                }
            })

            it('flushes on visibilitychange to hidden, but not on visible (#5318)', () => {
                const captureSpy = vi.spyOn(posthog, 'capture')
                const visibilityState = vi.spyOn(document, 'visibilityState', 'get')
                try {
                    onCLSCallback?.({ name: 'CLS', value: 123.45, extra: 'property' })
                    visibilityState.mockReturnValue('visible')
                    document.dispatchEvent(new Event('visibilitychange'))
                    expect(captureSpy.mock.calls.filter(([event]) => event === '$web_vitals')).toHaveLength(0)

                    visibilityState.mockReturnValue('hidden')
                    document.dispatchEvent(new Event('visibilitychange'))

                    expect(captureSpy).toHaveBeenCalledWith(
                        '$web_vitals',
                        expect.objectContaining({ $web_vitals_CLS_value: 123.45 }),
                        expect.objectContaining({ send_instantly: true, transport: 'sendBeacon' })
                    )
                    window.dispatchEvent(new Event('pagehide'))
                    expect(captureSpy.mock.calls.filter(([event]) => event === '$web_vitals')).toHaveLength(1)
                } finally {
                    visibilityState.mockRestore()
                    captureSpy.mockRestore()
                }
            })

            it('should ignore a ridiculous value', async () => {
                onCLSCallback?.({ name: 'CLS', value: FIFTEEN_MINUTES_IN_MILLIS, extra: 'property' })

                expect(beforeSendMock).toBeCalledTimes(0)

                vi.advanceTimersByTime(DEFAULT_FLUSH_TO_CAPTURE_TIMEOUT_MILLISECONDS + 1)

                expect(beforeSendMock.mock.calls).toEqual([])
            })

            it('can be configured not to ignore a ridiculous value', async () => {
                posthog.config.capture_performance = { __web_vitals_max_value: 0 }
                onCLSCallback?.({ name: 'CLS', value: FIFTEEN_MINUTES_IN_MILLIS, extra: 'property' })

                expect(beforeSendMock).toBeCalledTimes(0)

                vi.advanceTimersByTime(DEFAULT_FLUSH_TO_CAPTURE_TIMEOUT_MILLISECONDS + 1)

                expect(beforeSendMock).toBeCalledTimes(1)
            })
        }
    )

    describe('cookieless_mode (no SessionIdManager)', () => {
        const expectedEmittedWebVitalsCookieless = (name: string) => ({
            $current_url: 'http://localhost/',
            timestamp: expect.any(Number),
            name: name,
            value: 123.45,
            extra: 'property',
        })

        beforeEach(async () => {
            beforeSendMock.mockClear()
            onLCPCallback = undefined
            onCLSCallback = undefined
            onFCPCallback = undefined
            onINPCallback = undefined

            posthog = await createPosthogInstance(uuidv7(), {
                before_send: beforeSendMock,
                cookieless_mode: 'always',
                capture_performance: { web_vitals: true, web_vitals_allowed_metrics: ['CLS', 'FCP'] },
                capture_pageview: false,
            })

            expect(posthog.sessionManager).toBeUndefined()

            loadScriptMock.mockImplementation((_ph, kind, callback) => {
                assignableWindow.__PosthogExtensions__ = {}
                assignableWindow.__PosthogExtensions__.postHogWebVitalsCallbacksByFlavor = {
                    [kind]: {
                        onLCP: (cb: any) => {
                            onLCPCallback = cb
                        },
                        onCLS: (cb: any) => {
                            onCLSCallback = cb
                        },
                        onFCP: (cb: any) => {
                            onFCPCallback = cb
                        },
                        onINP: (cb: any) => {
                            onINPCallback = cb
                        },
                    },
                }
                callback()
            })

            assignableWindow.__PosthogExtensions__ = {}
            assignableWindow.__PosthogExtensions__.loadExternalDependency = loadScriptMock

            posthog.webVitalsAutocapture!.onRemoteConfig({
                ok: true,
                config: {
                    capturePerformance: { web_vitals: true },
                } as unknown as FlagsResponse,
            })

            expect(posthog.webVitalsAutocapture!.allowedMetrics).toEqual(['CLS', 'FCP'])
        })

        it('emits web vitals without nested $session_id or $window_id; sets $cookieless_mode on payload', async () => {
            onCLSCallback?.({ name: 'CLS', value: 123.45, extra: 'property' })
            onFCPCallback?.({ name: 'FCP', value: 123.45, extra: 'property' })

            expect(beforeSendMock).toBeCalledTimes(1)

            const payload = beforeSendMock.mock.calls[0][0]
            expect(payload.event).toBe('$web_vitals')
            expect(payload.properties[COOKIELESS_MODE_FLAG_PROPERTY]).toBe(true)
            expect(payload.properties.$web_vitals_CLS_event).toEqual(expectedEmittedWebVitalsCookieless('CLS'))
            expect(payload.properties.$web_vitals_FCP_event).toEqual(expectedEmittedWebVitalsCookieless('FCP'))
            expect(payload.properties.$web_vitals_CLS_event).not.toHaveProperty('$session_id')
            expect(payload.properties.$web_vitals_CLS_event).not.toHaveProperty('$window_id')
            expect(payload.properties.$web_vitals_FCP_event).not.toHaveProperty('$session_id')
            expect(payload.properties.$web_vitals_FCP_event).not.toHaveProperty('$window_id')
        })

        it('emits on delayed flush without nested session ids when only one metric is captured', async () => {
            onCLSCallback?.({ name: 'CLS', value: 123.45, extra: 'property' })

            vi.advanceTimersByTime(DEFAULT_FLUSH_TO_CAPTURE_TIMEOUT_MILLISECONDS + 1)

            expect(beforeSendMock).toBeCalledTimes(1)
            const payload = beforeSendMock.mock.calls[0][0]
            expect(payload.event).toBe('$web_vitals')
            expect(payload.properties[COOKIELESS_MODE_FLAG_PROPERTY]).toBe(true)
            expect(payload.properties.$web_vitals_CLS_event).not.toHaveProperty('$session_id')
            expect(payload.properties.$web_vitals_CLS_event).not.toHaveProperty('$window_id')
        })
    })

    describe('cookieless_mode on_reject after opt_out', () => {
        const expectedEmittedWebVitalsCookieless = (name: string) => ({
            $current_url: 'http://localhost/',
            timestamp: expect.any(Number),
            name: name,
            value: 123.45,
            extra: 'property',
        })

        beforeEach(async () => {
            beforeSendMock.mockClear()
            onLCPCallback = undefined
            onCLSCallback = undefined
            onFCPCallback = undefined
            onINPCallback = undefined

            posthog = await createPosthogInstance(uuidv7(), {
                before_send: beforeSendMock,
                cookieless_mode: 'on_reject',
                capture_performance: { web_vitals: true, web_vitals_allowed_metrics: ['CLS', 'FCP'] },
                capture_pageview: false,
            })

            posthog.opt_out_capturing()
            beforeSendMock.mockClear()

            expect(posthog.sessionManager).toBeUndefined()

            loadScriptMock.mockImplementation((_ph, kind, callback) => {
                assignableWindow.__PosthogExtensions__ = {}
                assignableWindow.__PosthogExtensions__.postHogWebVitalsCallbacksByFlavor = {
                    [kind]: {
                        onLCP: (cb: any) => {
                            onLCPCallback = cb
                        },
                        onCLS: (cb: any) => {
                            onCLSCallback = cb
                        },
                        onFCP: (cb: any) => {
                            onFCPCallback = cb
                        },
                        onINP: (cb: any) => {
                            onINPCallback = cb
                        },
                    },
                }
                callback()
            })

            assignableWindow.__PosthogExtensions__ = {}
            assignableWindow.__PosthogExtensions__.loadExternalDependency = loadScriptMock

            posthog.webVitalsAutocapture!.onRemoteConfig({
                ok: true,
                config: {
                    capturePerformance: { web_vitals: true },
                } as unknown as FlagsResponse,
            })

            expect(posthog.webVitalsAutocapture!.allowedMetrics).toEqual(['CLS', 'FCP'])
        })

        it('emits cookieless web vitals after opt_out with no nested session ids', async () => {
            onCLSCallback?.({ name: 'CLS', value: 123.45, extra: 'property' })
            onFCPCallback?.({ name: 'FCP', value: 123.45, extra: 'property' })

            expect(beforeSendMock).toBeCalledTimes(1)

            const payload = beforeSendMock.mock.calls[0][0]
            expect(payload.event).toBe('$web_vitals')
            expect(payload.properties[COOKIELESS_MODE_FLAG_PROPERTY]).toBe(true)
            expect(payload.properties.distinct_id).toBe('$posthog_cookieless')
            expect(payload.properties.$session_id).toBeUndefined()
            expect(payload.properties.$window_id).toBeUndefined()
            expect(payload.properties.$web_vitals_CLS_event).toEqual(expectedEmittedWebVitalsCookieless('CLS'))
            expect(payload.properties.$web_vitals_FCP_event).toEqual(expectedEmittedWebVitalsCookieless('FCP'))
            expect(payload.properties.$web_vitals_CLS_event).not.toHaveProperty('$session_id')
            expect(payload.properties.$web_vitals_FCP_event).not.toHaveProperty('$session_id')
        })
    })

    describe('web_vitals_attribution config', () => {
        it.each([
            [undefined, true],
            [true, true],
            [false, false],
            [[] as SupportedWebVitalsMetrics[], false],
            [['INP'] as SupportedWebVitalsMetrics[], true],
        ])(
            'when web_vitals_attribution is %p, useAttribution should be %p',
            async (attributionConfig, expectedUseAttribution) => {
                posthog = await createPosthogInstance(uuidv7(), {
                    capture_performance: { web_vitals: true, web_vitals_attribution: attributionConfig },
                    capture_pageview: false,
                })

                expect(posthog.webVitalsAutocapture!.useAttribution).toBe(expectedUseAttribution)
            }
        )

        it.each([
            [undefined, 'web-vitals-with-attribution'],
            [false, 'web-vitals'],
            [true, 'web-vitals-with-attribution'],
        ])('when web_vitals_attribution is %p, should load %s bundle', async (attributionConfig, expectedBundle) => {
            const loadScriptMock = vi.fn().mockImplementation((_ph, _kind, callback) => {
                assignableWindow.__PosthogExtensions__ = {}
                assignableWindow.__PosthogExtensions__.postHogWebVitalsCallbacks = {
                    onLCP: vi.fn(),
                    onCLS: vi.fn(),
                    onFCP: vi.fn(),
                    onINP: vi.fn(),
                }
                callback()
            })

            assignableWindow.__PosthogExtensions__ = {}
            assignableWindow.__PosthogExtensions__.loadExternalDependency = loadScriptMock

            posthog = await createPosthogInstance(uuidv7(), {
                capture_performance: { web_vitals: true, web_vitals_attribution: attributionConfig },
                capture_pageview: false,
            })

            posthog.webVitalsAutocapture!.onRemoteConfig({
                ok: true,
                config: {
                    capturePerformance: { web_vitals: true },
                } as RemoteConfig,
            })

            expect(loadScriptMock).toHaveBeenCalledWith(expect.anything(), expectedBundle, expect.any(Function))
        })

        it('uses unattributed observers for metrics excluded from the default attribution list', async () => {
            const attributed = {
                onLCP: vi.fn(),
                onCLS: vi.fn(),
                onFCP: vi.fn(),
                onINP: vi.fn(),
            }
            const withoutAttribution = {
                onLCP: vi.fn(),
                onCLS: vi.fn(),
                onFCP: vi.fn(),
                onINP: vi.fn(),
            }
            const loadScriptMock = vi.fn().mockImplementation((_ph, kind, callback) => {
                assignableWindow.__PosthogExtensions__ = {
                    postHogWebVitalsCallbacksByFlavor: {
                        [kind]: { ...attributed, withoutAttribution },
                    },
                }
                callback()
            })
            assignableWindow.__PosthogExtensions__ = { loadExternalDependency: loadScriptMock }

            posthog = await createPosthogInstance(uuidv7(), {
                capture_performance: { web_vitals: true },
                capture_pageview: false,
            })

            expect(attributed.onLCP).toHaveBeenCalled()
            expect(attributed.onINP).toHaveBeenCalled()
            expect(attributed.onCLS).not.toHaveBeenCalled()
            expect(attributed.onFCP).not.toHaveBeenCalled()
            expect(withoutAttribution.onCLS).toHaveBeenCalled()
            expect(withoutAttribution.onFCP).toHaveBeenCalled()
            expect(withoutAttribution.onLCP).not.toHaveBeenCalled()
            expect(withoutAttribution.onINP).not.toHaveBeenCalled()
        })

        it('opts out of processedEventEntries on the attributed onINP only', async () => {
            const attributed = {
                onLCP: vi.fn(),
                onCLS: vi.fn(),
                onFCP: vi.fn(),
                onINP: vi.fn(),
            }
            const withoutAttribution = {
                onLCP: vi.fn(),
                onCLS: vi.fn(),
                onFCP: vi.fn(),
                onINP: vi.fn(),
            }
            const loadScriptMock = vi.fn().mockImplementation((_ph, kind, callback) => {
                assignableWindow.__PosthogExtensions__ = {
                    postHogWebVitalsCallbacksByFlavor: {
                        [kind]: { ...attributed, withoutAttribution },
                    },
                }
                callback()
            })
            assignableWindow.__PosthogExtensions__ = { loadExternalDependency: loadScriptMock }

            posthog = await createPosthogInstance(uuidv7(), {
                capture_performance: { web_vitals: true },
                capture_pageview: false,
            })

            expect(attributed.onINP).toHaveBeenCalledWith(expect.any(Function), {
                reportSoftNavs: false,
                includeProcessedEventEntries: false,
            })
            // the other observers, attributed or not, only ever see the shared opts
            for (const observer of [attributed.onLCP, withoutAttribution.onCLS, withoutAttribution.onFCP]) {
                expect(observer).toHaveBeenCalledWith(expect.any(Function), { reportSoftNavs: false })
            }
        })

        it('does not pass attribution-only opts to the default bundle', async () => {
            const callbacks = {
                onLCP: vi.fn(),
                onCLS: vi.fn(),
                onFCP: vi.fn(),
                onINP: vi.fn(),
            }
            const loadScriptMock = vi.fn().mockImplementation((_ph, kind, callback) => {
                assignableWindow.__PosthogExtensions__ = {
                    postHogWebVitalsCallbacksByFlavor: { [kind]: callbacks },
                }
                callback()
            })
            assignableWindow.__PosthogExtensions__ = { loadExternalDependency: loadScriptMock }

            posthog = await createPosthogInstance(uuidv7(), {
                capture_performance: { web_vitals: true, web_vitals_attribution: false },
                capture_pageview: false,
            })

            expect(loadScriptMock).toHaveBeenCalledWith(expect.anything(), 'web-vitals', expect.any(Function))
            expect(callbacks.onINP).toHaveBeenCalledWith(expect.any(Function), { reportSoftNavs: false })
        })
    })

    describe('captured metric payload', () => {
        const setupAndEmit = async (
            config: Partial<PerformanceCaptureConfig>,
            emit: () => void,
            posthogConfig: Partial<PostHogConfig> = {}
        ): Promise<Record<string, any>> => {
            beforeSendMock = vi.fn().mockImplementation((e) => e)
            onLCPCallback = onCLSCallback = onFCPCallback = onINPCallback = undefined

            const loadScriptMock = vi.fn().mockImplementation((_ph, kind, callback) => {
                assignableWindow.__PosthogExtensions__ = {
                    postHogWebVitalsCallbacksByFlavor: {
                        [kind]: {
                            onLCP: (cb: any) => (onLCPCallback = cb),
                            onCLS: (cb: any) => (onCLSCallback = cb),
                            onFCP: (cb: any) => (onFCPCallback = cb),
                            onINP: (cb: any) => (onINPCallback = cb),
                        },
                    },
                }
                callback()
            })
            assignableWindow.__PosthogExtensions__ = { loadExternalDependency: loadScriptMock }

            posthog = await createPosthogInstance(uuidv7(), {
                ...posthogConfig,
                before_send: beforeSendMock,
                capture_performance: { web_vitals: true, ...config },
                capture_pageview: false,
            })
            posthog.webVitalsAutocapture!.onRemoteConfig({
                ok: true,
                config: { capturePerformance: { web_vitals: true } } as RemoteConfig,
            })

            emit()
            vi.advanceTimersByTime(DEFAULT_FLUSH_TO_CAPTURE_TIMEOUT_MILLISECONDS + 1)
            const call = beforeSendMock.mock.calls.find((c: any[]) => c[0].event === '$web_vitals')
            return call![0].properties
        }

        it('drops the useless entries array from the captured metric', async () => {
            const properties = await setupAndEmit({}, () => {
                onINPCallback?.({ name: 'INP', value: 100, entries: [{}] })
            })

            expect(properties.$web_vitals_INP_event).not.toHaveProperty('entries')
        })

        it('keeps only whitelisted attribution fields for an attributed metric', async () => {
            const properties = await setupAndEmit({}, () => {
                onINPCallback?.({
                    name: 'INP',
                    value: 100,
                    attribution: {
                        interactionTarget: 'button#pay',
                        inputDelay: 10,
                        processingDuration: 20,
                        presentationDelay: 30,
                        interactionTargetElement: { huge: 'node' },
                        longAnimationFrameEntries: [{ scripts: [{ duration: 1 }] }],
                    },
                })
            })

            expect(properties.$web_vitals_INP_event.attribution).toEqual({
                interactionTarget: 'button#pay',
                inputDelay: 10,
                processingDuration: 20,
                presentationDelay: 30,
            })
        })

        it('keeps the LCP target in attribution', async () => {
            const properties = await setupAndEmit({}, () => {
                onLCPCallback?.({
                    name: 'LCP',
                    value: 100,
                    attribution: { target: 'img#hero', elementRenderDelay: 20 },
                })
            })

            expect(properties.$web_vitals_LCP_event.attribution).toEqual({
                target: 'img#hero',
                elementRenderDelay: 20,
            })
        })

        it('masks personal data and removes hashes from LCP resource URLs', async () => {
            const properties = await setupAndEmit(
                {},
                () => {
                    onLCPCallback?.({
                        name: 'LCP',
                        value: 100,
                        attribution: {
                            url: 'https://cdn.example.com/hero.jpg?token=secret&size=large#private',
                        },
                    })
                },
                {
                    mask_personal_data_properties: true,
                    custom_personal_data_properties: ['token'],
                    disable_capture_url_hashes: true,
                }
            )

            expect(properties.$web_vitals_LCP_event.attribution.url).toBe(
                'https://cdn.example.com/hero.jpg?token=<masked>&size=large'
            )
        })

        it('drops attribution for CLS by default', async () => {
            const properties = await setupAndEmit({}, () => {
                onCLSCallback?.({
                    name: 'CLS',
                    value: 0.1,
                    attribution: { largestShiftTarget: 'div#banner', largestShiftValue: 0.1 },
                })
            })

            expect(properties.$web_vitals_CLS_event).not.toHaveProperty('attribution')
        })
    })

    describe('__preview_web_vitals_soft_navs config', () => {
        it.each([
            [undefined, false],
            [true, true],
            [false, false],
        ])(
            'when __preview_web_vitals_soft_navs is %p, useSoftNavs should be %p',
            async (softNavsConfig, expectedUseSoftNavs) => {
                posthog = await createPosthogInstance(uuidv7(), {
                    capture_performance: { web_vitals: true, __preview_web_vitals_soft_navs: softNavsConfig },
                    capture_pageview: false,
                })

                expect(posthog.webVitalsAutocapture!.useSoftNavs).toBe(expectedUseSoftNavs)
            }
        )

        it.each([
            // [soft_navs, attribution, expected bundle]
            [undefined, undefined, 'web-vitals-with-attribution'],
            [false, false, 'web-vitals'],
            [true, undefined, 'web-vitals-with-attribution-soft-navs'],
            [true, false, 'web-vitals-soft-navs'],
            [true, true, 'web-vitals-with-attribution-soft-navs'],
            [false, true, 'web-vitals-with-attribution'],
        ])(
            'when __preview_web_vitals_soft_navs is %p and web_vitals_attribution is %p, should load %s bundle',
            async (softNavsConfig, attributionConfig, expectedBundle) => {
                const loadScriptMock = vi.fn().mockImplementation((_ph, kind, callback) => {
                    assignableWindow.__PosthogExtensions__ = {
                        postHogWebVitalsCallbacksByFlavor: {
                            [kind]: {
                                onLCP: vi.fn(),
                                onCLS: vi.fn(),
                                onFCP: vi.fn(),
                                onINP: vi.fn(),
                            },
                        },
                    }
                    callback()
                })

                assignableWindow.__PosthogExtensions__ = {}
                assignableWindow.__PosthogExtensions__.loadExternalDependency = loadScriptMock

                posthog = await createPosthogInstance(uuidv7(), {
                    capture_performance: {
                        web_vitals: true,
                        __preview_web_vitals_soft_navs: softNavsConfig,
                        web_vitals_attribution: attributionConfig,
                    },
                    capture_pageview: false,
                })

                posthog.webVitalsAutocapture!.onRemoteConfig({
                    ok: true,
                    config: {
                        capturePerformance: { web_vitals: true },
                    } as RemoteConfig,
                })

                expect(loadScriptMock).toHaveBeenCalledWith(expect.anything(), expectedBundle, expect.any(Function))
            }
        )

        it.each([
            [undefined, false],
            [true, true],
            [false, false],
        ])(
            'when __preview_web_vitals_soft_navs is %p, passes reportSoftNavs=%p to the observers',
            async (softNavsConfig, expectedReportSoftNavs) => {
                const onLCP = vi.fn()
                const onCLS = vi.fn()
                const onFCP = vi.fn()
                const onINP = vi.fn()

                const loadScriptMock = vi.fn().mockImplementation((_ph, kind, callback) => {
                    assignableWindow.__PosthogExtensions__ = {
                        postHogWebVitalsCallbacksByFlavor: {
                            [kind]: { onLCP, onCLS, onFCP, onINP },
                        },
                    }
                    callback()
                })

                assignableWindow.__PosthogExtensions__ = {}
                assignableWindow.__PosthogExtensions__.loadExternalDependency = loadScriptMock

                posthog = await createPosthogInstance(uuidv7(), {
                    capture_performance: { web_vitals: true, __preview_web_vitals_soft_navs: softNavsConfig },
                    capture_pageview: false,
                })

                posthog.webVitalsAutocapture!.onRemoteConfig({
                    ok: true,
                    config: {
                        capturePerformance: { web_vitals: true },
                    } as RemoteConfig,
                })

                for (const observer of [onLCP, onCLS, onFCP, onINP]) {
                    expect(observer).toHaveBeenCalledWith(expect.any(Function), {
                        reportSoftNavs: expectedReportSoftNavs,
                    })
                }
            }
        )

        it('loads soft-nav callbacks when stable callbacks were preloaded by another instance', async () => {
            const stableOnLCP = vi.fn()
            const softOnLCP = vi.fn()
            const softCallbacks = {
                onLCP: softOnLCP,
                onCLS: vi.fn(),
                onFCP: vi.fn(),
                onINP: vi.fn(),
            }
            const stableCallbacks = {
                onLCP: stableOnLCP,
                onCLS: vi.fn(),
                onFCP: vi.fn(),
                onINP: vi.fn(),
            }
            const loadExternalDependency = vi.fn((_ph, kind, callback) => {
                assignableWindow.__PosthogExtensions__!.postHogWebVitalsCallbacksByFlavor![kind] = softCallbacks
                callback()
            })
            assignableWindow.__PosthogExtensions__ = {
                postHogWebVitalsCallbacks: stableCallbacks,
                postHogWebVitalsCallbacksByFlavor: { 'web-vitals': stableCallbacks },
                loadExternalDependency,
            }

            posthog = await createPosthogInstance(uuidv7(), {
                capture_performance: {
                    web_vitals: true,
                    __preview_web_vitals_soft_navs: true,
                    web_vitals_attribution: false,
                },
                capture_pageview: false,
            })

            expect(loadExternalDependency).toHaveBeenCalledWith(
                expect.anything(),
                'web-vitals-soft-navs',
                expect.any(Function)
            )
            expect(softOnLCP).toHaveBeenCalledWith(expect.any(Function), { reportSoftNavs: true })
            expect(stableOnLCP).not.toHaveBeenCalled()
        })

        it('loads default callbacks when a non-default flavor overwrote the legacy callback slot', async () => {
            const softAttributionOnLCP = vi.fn()
            const stableOnLCP = vi.fn()
            const softAttributionCallbacks = {
                onLCP: softAttributionOnLCP,
                onCLS: vi.fn(),
                onFCP: vi.fn(),
                onINP: vi.fn(),
            }
            const stableCallbacks = {
                onLCP: stableOnLCP,
                onCLS: vi.fn(),
                onFCP: vi.fn(),
                onINP: vi.fn(),
            }
            const loadExternalDependency = vi.fn((_ph, kind, callback) => {
                assignableWindow.__PosthogExtensions__!.postHogWebVitalsCallbacksByFlavor![kind] = stableCallbacks
                callback()
            })
            assignableWindow.__PosthogExtensions__ = {
                postHogWebVitalsCallbacks: softAttributionCallbacks,
                postHogWebVitalsCallbacksByFlavor: {
                    'web-vitals-with-attribution-soft-navs': softAttributionCallbacks,
                },
                loadExternalDependency,
            }

            posthog = await createPosthogInstance(uuidv7(), {
                capture_performance: { web_vitals: true, web_vitals_attribution: false },
                capture_pageview: false,
            })

            expect(loadExternalDependency).toHaveBeenCalledWith(expect.anything(), 'web-vitals', expect.any(Function))
            expect(stableOnLCP).toHaveBeenCalledWith(expect.any(Function), { reportSoftNavs: false })
            expect(softAttributionOnLCP).not.toHaveBeenCalled()
        })

        it('uses the requested preloaded callback flavor without loading another bundle', async () => {
            const stableOnLCP = vi.fn()
            const softOnLCP = vi.fn()
            const loadExternalDependency = vi.fn()
            assignableWindow.__PosthogExtensions__ = {
                postHogWebVitalsCallbacksByFlavor: {
                    'web-vitals': {
                        onLCP: stableOnLCP,
                        onCLS: vi.fn(),
                        onFCP: vi.fn(),
                        onINP: vi.fn(),
                    },
                    'web-vitals-soft-navs': {
                        onLCP: softOnLCP,
                        onCLS: vi.fn(),
                        onFCP: vi.fn(),
                        onINP: vi.fn(),
                    },
                },
                loadExternalDependency,
            }

            posthog = await createPosthogInstance(uuidv7(), {
                capture_performance: {
                    web_vitals: true,
                    __preview_web_vitals_soft_navs: true,
                    web_vitals_attribution: false,
                },
                capture_pageview: false,
            })

            expect(loadExternalDependency).not.toHaveBeenCalled()
            expect(softOnLCP).toHaveBeenCalledWith(expect.any(Function), { reportSoftNavs: true })
            expect(stableOnLCP).not.toHaveBeenCalled()
        })
    })

    describe('onRemoteConfig empty config handling', () => {
        beforeEach(async () => {
            beforeSendMock = vi.fn()
            posthog = await createPosthogInstance(uuidv7(), {
                before_send: beforeSendMock,
            })
        })

        it('does not overwrite persistence when called with empty config', () => {
            // Set up existing persisted values
            posthog.persistence!.register({
                [WEB_VITALS_ENABLED_SERVER_SIDE]: true,
                [WEB_VITALS_ALLOWED_METRICS]: ['LCP', 'FCP'],
            })

            // Call with empty config (server returned no setting for this feature)
            posthog.webVitalsAutocapture!.onRemoteConfig({ ok: true, config: {} as RemoteConfig })

            // Should NOT have overwritten the existing values
            expect(posthog.persistence!.props[WEB_VITALS_ENABLED_SERVER_SIDE]).toBe(true)
            expect(posthog.persistence!.props[WEB_VITALS_ALLOWED_METRICS]).toEqual(['LCP', 'FCP'])
        })

        it('updates persistence when capturePerformance key is present', () => {
            posthog.persistence!.register({
                [WEB_VITALS_ENABLED_SERVER_SIDE]: true,
                [WEB_VITALS_ALLOWED_METRICS]: ['LCP', 'FCP'],
            })

            posthog.webVitalsAutocapture!.onRemoteConfig({
                ok: true,
                config: {
                    capturePerformance: { web_vitals: false, web_vitals_allowed_metrics: ['CLS'] },
                } as RemoteConfig,
            })

            expect(posthog.persistence!.props[WEB_VITALS_ENABLED_SERVER_SIDE]).toBe(false)
            expect(posthog.persistence!.props[WEB_VITALS_ALLOWED_METRICS]).toEqual(['CLS'])
        })
    })

    describe('afterFlagsResponse()', () => {
        beforeEach(async () => {
            // we need a set of fake web vitals handlers, so we can manually trigger the events
            assignableWindow.__PosthogExtensions__ = {}
            assignableWindow.__PosthogExtensions__.postHogWebVitalsCallbacks = {
                onLCP: (cb: any) => {
                    onLCPCallback = cb
                },
                onCLS: (cb: any) => {
                    onCLSCallback = cb
                },
                onFCP: (cb: any) => {
                    onFCPCallback = cb
                },
                onINP: (cb: any) => {
                    onINPCallback = cb
                },
            }

            beforeSendMock = vi.fn()
            posthog = await createPosthogInstance(uuidv7(), {
                before_send: beforeSendMock,
            })
        })

        it('should not be enabled before the flags response', () => {
            expect(posthog.webVitalsAutocapture!.isEnabled).toBe(false)
        })

        it('should be enabled if client config option is enabled', () => {
            posthog.config.capture_performance = { web_vitals: true }
            expect(posthog.webVitalsAutocapture!.isEnabled).toBe(true)
        })

        it.each([
            // Client not defined
            [undefined, false, false],
            [undefined, true, true],
            [undefined, false, false],
            // Client false
            [false, false, false],
            [false, true, false],

            // Client true
            [true, false, true],
            [true, true, true],
        ])(
            'when client side config is %p and remote opt in is %p - web vitals enabled should be %p',
            (clientSideOptIn, serverSideOptIn, expected) => {
                posthog.config.capture_performance = { web_vitals: clientSideOptIn }
                posthog.webVitalsAutocapture!.onRemoteConfig({
                    ok: true,
                    config: {
                        capturePerformance: { web_vitals: serverSideOptIn },
                    } as FlagsResponse,
                })
                expect(posthog.webVitalsAutocapture!.isEnabled).toBe(expected)
            }
        )
    })

    it('should be disabled if capture_performance is set to false', async () => {
        posthog = await createPosthogInstance(uuidv7(), {
            before_send: beforeSendMock,
            capture_performance: false,
        })

        expect(posthog.webVitalsAutocapture!.isEnabled).toBe(false)
    })

    it('should be disabled if capture_performance is set to false even if enabled server-side', async () => {
        posthog = await createPosthogInstance(uuidv7(), {
            before_send: beforeSendMock,
            capture_performance: false,
        })

        posthog.webVitalsAutocapture!.onRemoteConfig({
            ok: true,
            config: {
                capturePerformance: {
                    web_vitals: true,
                },
            } as RemoteConfig,
        })

        expect(posthog.webVitalsAutocapture!.isEnabled).toBe(false)
    })
    describe('soft-navigation metric attribution', () => {
        const initializeWebVitals = async () => {
            beforeSendMock = vi.fn().mockImplementation((event) => event)
            assignableWindow.__PosthogExtensions__ = {
                postHogWebVitalsCallbacksByFlavor: {
                    'web-vitals-soft-navs': {
                        onLCP: (callback) => {
                            onLCPCallback = callback
                        },
                        onCLS: (callback) => {
                            onCLSCallback = callback
                        },
                        onFCP: vi.fn(),
                        onINP: vi.fn(),
                    },
                },
            }
            posthog = await createPosthogInstance(uuidv7(), {
                before_send: beforeSendMock,
                capture_performance: {
                    web_vitals: true,
                    web_vitals_allowed_metrics: ['LCP', 'CLS'],
                    __preview_web_vitals_soft_navs: true,
                    web_vitals_attribution: false,
                },
                capture_pageview: false,
                mask_personal_data_properties: true,
            })
        }

        it('attributes a delayed metric to its masked navigation URL after the live URL changes', async () => {
            mockLocation.mockReturnValue({
                protocol: 'http:',
                host: 'localhost',
                pathname: '/new',
                search: '',
                hash: '',
                href: 'http://localhost/new',
            })
            await initializeWebVitals()

            onLCPCallback?.({
                name: 'LCP',
                value: 123.45,
                navigationId: 1,
                navigationURL: 'http://localhost/old?gclid=secret',
            })
            onCLSCallback?.({
                name: 'CLS',
                value: 0.1,
                navigationId: 2,
                navigationURL: 'http://localhost/new?gclid=secret',
            })
            vi.advanceTimersByTime(DEFAULT_FLUSH_TO_CAPTURE_TIMEOUT_MILLISECONDS + 1)

            expect(beforeSendMock).toHaveBeenCalledTimes(2)
            expect(beforeSendMock.mock.calls[0][0]).toMatchObject({
                event: '$web_vitals',
                properties: {
                    $current_url: 'http://localhost/old?gclid=<masked>',
                    $web_vitals_LCP_event: {
                        $current_url: 'http://localhost/old?gclid=<masked>',
                        navigationURL: 'http://localhost/old?gclid=<masked>',
                        navigationId: 1,
                    },
                },
            })
            expect(beforeSendMock.mock.calls[1][0]).toMatchObject({
                event: '$web_vitals',
                properties: {
                    $current_url: 'http://localhost/new?gclid=<masked>',
                    $web_vitals_CLS_event: {
                        $current_url: 'http://localhost/new?gclid=<masked>',
                        navigationURL: 'http://localhost/new?gclid=<masked>',
                        navigationId: 2,
                    },
                },
            })
        })

        it('separates buffers by navigation identity even when the navigation URL is unchanged', async () => {
            await initializeWebVitals()

            onLCPCallback?.({
                name: 'LCP',
                value: 100,
                navigationId: 'soft-navigation-10',
                navigationURL: 'http://localhost/route',
            })
            onCLSCallback?.({
                name: 'CLS',
                value: 0.1,
                navigationId: 'soft-navigation-11',
                navigationURL: 'http://localhost/route',
            })
            vi.advanceTimersByTime(DEFAULT_FLUSH_TO_CAPTURE_TIMEOUT_MILLISECONDS + 1)

            expect(beforeSendMock).toHaveBeenCalledTimes(2)
            expect(beforeSendMock.mock.calls[0][0].properties.$web_vitals_LCP_event.navigationId).toBe(
                'soft-navigation-10'
            )
            expect(beforeSendMock.mock.calls[1][0].properties.$web_vitals_CLS_event.navigationId).toBe(
                'soft-navigation-11'
            )
        })
    })

    describe.each([
        [false, undefined, 'http://localhost/?gclid=12345&other=true'],
        [true, undefined, 'http://localhost/?gclid=<masked>&other=true'],
        [true, ['other'], 'http://localhost/?gclid=<masked>&other=<masked>'],
    ])(
        'the behaviour when mask_personal_data_properties is %s and custom_personal_data_properties is %s',
        (
            maskPersonalDataProperties: boolean,
            customPersonalDataProperties: undefined | string[],
            maskedUrl: string
        ) => {
            beforeEach(async () => {
                mockLocation.mockReturnValue({
                    protocol: 'http:',
                    host: 'localhost',
                    pathname: '/',
                    search: '?gclid=12345&other=true',
                    hash: '',
                    href: `http://localhost/?gclid=12345&other=true`,
                })

                beforeSendMock.mockClear()
                posthog = await createPosthogInstance(uuidv7(), {
                    before_send: beforeSendMock,
                    capture_performance: { web_vitals: true },
                    // sometimes pageviews sneak in and make asserting on mock capture tricky
                    capture_pageview: false,
                    mask_personal_data_properties: maskPersonalDataProperties,
                    custom_personal_data_properties: customPersonalDataProperties,
                })

                loadScriptMock.mockImplementation((_ph, kind, callback) => {
                    // we need a set of fake web vitals handlers, so we can manually trigger the events
                    assignableWindow.__PosthogExtensions__ = {}
                    assignableWindow.__PosthogExtensions__.postHogWebVitalsCallbacksByFlavor = {
                        [kind]: {
                            onLCP: (cb: any) => {
                                onLCPCallback = cb
                            },
                            onCLS: (cb: any) => {
                                onCLSCallback = cb
                            },
                            onFCP: (cb: any) => {
                                onFCPCallback = cb
                            },
                            onINP: (cb: any) => {
                                onINPCallback = cb
                            },
                        },
                    }
                    callback()
                })

                assignableWindow.__PosthogExtensions__ = {}
                assignableWindow.__PosthogExtensions__.loadExternalDependency = loadScriptMock

                // need to force this to get the web vitals script loaded
                posthog.webVitalsAutocapture!.onRemoteConfig({
                    ok: true,
                    config: {
                        capturePerformance: { web_vitals: true },
                    } as unknown as FlagsResponse,
                })
            })

            it('masks properties accordingly', async () => {
                emitAllMetrics()

                expect(beforeSendMock).toBeCalledTimes(1)

                expect(beforeSendMock.mock.lastCall).toMatchObject([
                    {
                        event: '$web_vitals',
                        properties: {
                            $current_url: maskedUrl,
                            $session_entry_url: maskedUrl,
                            $web_vitals_LCP_event: { $current_url: maskedUrl },
                            $web_vitals_CLS_event: { $current_url: maskedUrl },
                            $web_vitals_FCP_event: { $current_url: maskedUrl },
                            $web_vitals_INP_event: { $current_url: maskedUrl },
                        },
                    },
                ])
            })
        }
    )
})
