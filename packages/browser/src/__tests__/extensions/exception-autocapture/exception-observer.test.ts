import type { SpyInstance as VitestSpyInstance } from 'vitest'
import { PostHog } from '../../../posthog-core'
import { FlagsResponse } from '../../../types'
import { ExceptionObserver } from '../../../extensions/exception-autocapture'
import { window } from '@posthog/browser-common/utils/globals'
import { assignableWindow } from '../../../utils/globals'
import { createPosthogInstance } from '../../helpers/posthog-instance'
import { uuidv7 } from '@posthog/browser-common/utils/uuidv7'

import { afterEach } from 'vitest'

/** help out jsdom */
export type PromiseRejectionEventTypes = 'rejectionhandled' | 'unhandledrejection'

export type PromiseRejectionEventInit = {
    promise: Promise<any>
    reason: any
}

export class PromiseRejectionEvent extends Event {
    public readonly promise: Promise<any>
    public readonly reason: any

    public constructor(type: PromiseRejectionEventTypes, options: PromiseRejectionEventInit) {
        super(type)

        this.promise = options.promise
        this.reason = options.reason
    }
}

/* finished helping js-dom */

describe('Exception Observer', () => {
    let exceptionObserver: ExceptionObserver
    let posthog: PostHog
    let sendRequestSpy: VitestSpyInstance
    const beforeSendMock = vi.fn().mockImplementation((e) => e)
    const loadScriptMock = vi.fn()

    const expectNoHandlers = () => {
        expect((window?.console?.error as any)?.__POSTHOG_INSTRUMENTED__).toBeUndefined()
        expect((window?.onerror as any)?.__POSTHOG_INSTRUMENTED__).toBeUndefined()
        expect((window?.onunhandledrejection as any)?.__POSTHOG_INSTRUMENTED__).toBeUndefined()
    }

    beforeEach(async () => {
        posthog = await createPosthogInstance(uuidv7(), { before_send: beforeSendMock, capture_exceptions: false })
        posthog.config.capture_exceptions = undefined
        assignableWindow.__PosthogExtensions__ = {
            loadExternalDependency: loadScriptMock,
        }

        sendRequestSpy = vi.spyOn(posthog, '_send_retriable_request')

        exceptionObserver = new ExceptionObserver(posthog)
    })

    afterEach(() => {
        exceptionObserver['_stopCapturing']()
    })

    describe('when enabled remotely', () => {
        beforeEach(() => {
            exceptionObserver.onRemoteConfig({ ok: true, config: { autocaptureExceptions: true } as FlagsResponse })
        })

        it('should instrument enabled handlers only when started', () => {
            expect(exceptionObserver.isEnabled).toBe(true)

            expect((window?.console?.error as any).__POSTHOG_INSTRUMENTED__).toBeUndefined()
            expect((window?.onerror as any).__POSTHOG_INSTRUMENTED__).toBe(true)
            expect((window?.onunhandledrejection as any).__POSTHOG_INSTRUMENTED__).toBe(true)
        })

        it('does not load an external dependency when started', () => {
            exceptionObserver.startIfEnabledOrStop()

            expect(loadScriptMock).not.toHaveBeenCalled()
        })

        it('should remove instrument handlers when stopped', () => {
            exceptionObserver['_stopCapturing']()
            expectNoHandlers()
        })

        it('captures an event when an error is thrown', () => {
            const error = new Error('test error')
            window!.onerror?.call(window, 'message', 'source', 0, 0, error)

            const captureCalls = beforeSendMock.mock.calls
            expect(captureCalls.length).toBe(1)
            const singleCall = captureCalls[0]
            expect(singleCall[0]).toMatchObject({
                event: '$exception',
                properties: {
                    $exception_list: [
                        {
                            type: 'Error',
                            value: 'test error',
                            stacktrace: { frames: expect.any(Array) },
                            mechanism: { synthetic: false, handled: false },
                        },
                    ],
                },
            })
        })

        it('captures an event when an unhandled rejection occurs', () => {
            const error = new Error('test error')
            // PromiseRejectionEvent does not exists in node, it is treated as an event here
            // See e2e tests
            const promiseRejectionEvent = new PromiseRejectionEvent('unhandledrejection', {
                // this is a test not a browser, so we don't care there's no Promise in IE11

                promise: Promise.resolve(),
                reason: error,
            })
            window!.onunhandledrejection?.call(window!, promiseRejectionEvent)

            const captureCalls = beforeSendMock.mock.calls
            expect(captureCalls.length).toBe(1)
            const singleCall = captureCalls[0]
            expect(singleCall[0]).toMatchObject({
                event: '$exception',
                properties: {
                    $exception_list: [
                        {
                            type: 'PromiseRejectionEvent',
                            value: 'PromiseRejectionEvent captured as exception with keys: isTrusted, promise, reason',
                            mechanism: { synthetic: true, handled: false },
                        },
                    ],
                },
            })
        })

        it('sends captured events to the right URL', () => {
            const error = new Error('test error')
            window!.onerror?.call(window, 'message', 'source', 0, 0, error)

            expect(sendRequestSpy).toHaveBeenCalled()
            const request = sendRequestSpy.mock.calls[0][0]
            expect(request.url).toBe('http://localhost/e/')
            expect(request.data).toMatchObject({
                event: '$exception',
                properties: {
                    $exception_list: [
                        {
                            type: 'Error',
                            value: 'test error',
                            stacktrace: { frames: expect.any(Array) },
                            mechanism: { synthetic: false, handled: false },
                        },
                    ],
                },
            })
            expect(request.batchKey).toBe('exceptionEvent')
        })

        it('does not start if disabled locally', () => {
            exceptionObserver['_stopCapturing']()
            expectNoHandlers()
            posthog.config.capture_exceptions = false
            exceptionObserver = new ExceptionObserver(posthog)
            exceptionObserver.startIfEnabledOrStop()
            expect(exceptionObserver.isEnabled).toBe(false)
            expectNoHandlers()
        })
    })

    describe('when console error capturing is enabled', () => {
        it('captures an event when console.error is called', () => {
            // setup.js makes console.error throw, so we need to replace it
            const originalConsoleError = window!.console.error
            window!.console.error = vi.fn()

            posthog.config.capture_exceptions = {
                capture_console_errors: true,
                capture_unhandled_errors: false,
                capture_unhandled_rejections: false,
            }
            const observer = new ExceptionObserver(posthog)

            window!.console.error('console error test')
            observer['_stopCapturing']()
            window!.console.error = originalConsoleError

            const captureCall = beforeSendMock.mock.calls.find(
                (call: any) => call[0]?.properties?.$exception_list?.[0]?.value === 'console error test'
            )
            expect(captureCall).toBeDefined()
            expect(captureCall[0]).toMatchObject({
                event: '$exception',
                properties: {
                    $exception_list: [
                        {
                            type: 'Error',
                            value: 'console error test',
                            stacktrace: { frames: expect.any(Array) },
                            mechanism: { handled: true, type: 'onconsole', synthetic: true },
                        },
                    ],
                },
            })
        })

        describe('when the SDK is served from the PostHog CDN', () => {
            const cdnBundle = 'https://us-assets.i.posthog.com/static/array.js'
            const isSdkSource = (file: string) =>
                /\/packages\/(browser|browser-common|core)\/src\//.test(file) && !file.includes('__tests__')
            let originalPrepareStackTrace: typeof Error.prepareStackTrace
            let originalConsoleError: typeof console.error
            let observer: ExceptionObserver

            beforeEach(() => {
                // Report the SDK's own source frames as the CDN bundle, as a browser does for the snippet.
                originalPrepareStackTrace = Error.prepareStackTrace
                Error.prepareStackTrace = (error, callSites) =>
                    [
                        String(error),
                        ...callSites.map((site) => {
                            const file = site.getFileName() ?? ''
                            const location = `${isSdkSource(file) ? cdnBundle : file}:${site.getLineNumber()}:${site.getColumnNumber()}`
                            const name = site.getFunctionName()
                            return name ? `    at ${name} (${location})` : `    at ${location}`
                        }),
                    ].join('\n')

                // setup.js makes console.error throw, so we need to replace it
                originalConsoleError = window!.console.error
                window!.console.error = vi.fn()

                posthog.config.capture_exceptions = {
                    capture_console_errors: true,
                    capture_unhandled_errors: false,
                    capture_unhandled_rejections: false,
                }
                observer = new ExceptionObserver(posthog)
            })

            afterEach(() => {
                observer['_stopCapturing']()
                window!.console.error = originalConsoleError
                Error.prepareStackTrace = originalPrepareStackTrace
            })

            it('captures console.error of a non-Error value', () => {
                window!.console.error('console error from the app')

                const captureCall = beforeSendMock.mock.calls.find(
                    (call: any) => call[0]?.properties?.$exception_list?.[0]?.value === 'console error from the app'
                )
                expect(captureCall).toBeDefined()
                const frames = captureCall[0].properties.$exception_list[0].stacktrace.frames
                expect(frames[frames.length - 1].filename).toContain('posthog.com/static')
            })

            it('still drops a console error whose own stack ends in the SDK', () => {
                observer.captureException(
                    {
                        $exception_list: [
                            {
                                type: 'Error',
                                value: 'thrown by the SDK',
                                mechanism: { handled: true, type: 'onconsole', synthetic: false },
                                stacktrace: {
                                    type: 'raw',
                                    frames: [{ filename: cdnBundle, platform: 'javascript:web' }],
                                },
                            },
                        ],
                    } as any,
                    'capture_console_errors'
                )

                expect(beforeSendMock).not.toHaveBeenCalled()
            })
        })
    })

    it('preserves console provenance through reinstalls and stops capturing when disabled', () => {
        const originalConsoleError = window!.console.error
        const nativeConsoleError = vi.fn()
        window!.console.error = nativeConsoleError
        posthog.config.capture_exceptions = { capture_console_errors: true }
        exceptionObserver.onConfigChange()

        try {
            for (let i = 0; i < 3; i++) {
                exceptionObserver.startIfEnabledOrStop()
                try {
                    throw new Error(`caught error ${i}`)
                } catch (error) {
                    window!.console.error('caught', error)
                }
            }

            expect(nativeConsoleError).toHaveBeenCalledTimes(3)
            expect(beforeSendMock).toHaveBeenCalledTimes(3)
            for (const [event] of beforeSendMock.mock.calls) {
                expect(event.properties.$exception_list[0].mechanism).toEqual({
                    exception_id: 0,
                    handled: true,
                    type: 'onconsole',
                    synthetic: false,
                })
            }

            posthog.config.capture_exceptions = false
            exceptionObserver.onConfigChange()
            exceptionObserver.startIfEnabledOrStop()
            expect(window!.console.error).toBe(nativeConsoleError)
            window!.console.error('disabled console capture')
            expect(nativeConsoleError).toHaveBeenCalledTimes(4)
            expect(beforeSendMock).toHaveBeenCalledTimes(3)

            posthog.captureException(new Error('manually reported'))
            expect(beforeSendMock).toHaveBeenCalledTimes(4)
            expect(beforeSendMock.mock.calls[3][0].properties.$exception_list[0].mechanism).toEqual({
                exception_id: 0,
                handled: true,
                type: 'generic',
                synthetic: false,
            })
        } finally {
            exceptionObserver['_stopCapturing']()
            window!.console.error = originalConsoleError
        }
    })

    describe('when there are handlers already present', () => {
        const originalOnError = vi.fn()
        const originalOnUnhandledRejection = vi.fn()

        beforeEach(() => {
            exceptionObserver['_stopCapturing']()
            vi.clearAllMocks()
            window!.onerror = originalOnError
            window!.onunhandledrejection = originalOnUnhandledRejection
            exceptionObserver.startIfEnabledOrStop()

            exceptionObserver.onRemoteConfig({ ok: true, config: { autocaptureExceptions: true } as FlagsResponse })
        })

        it('should wrap original onerror handler if one was present when wrapped', () => {
            expect(window!.onerror).toBeDefined()
            expect(window!.onerror).not.toBe(originalOnError)
        })

        it('should wrap original onunhandledrejection handler if one was present when wrapped', () => {
            expect(window!.onunhandledrejection).toBeDefined()
            expect(window!.onunhandledrejection).not.toBe(originalOnUnhandledRejection)
        })

        it('should call original onerror handler if one was present when wrapped', () => {
            // throw an error so that it will be caught by window.onerror
            const error = new Error('test error')
            window!.onerror?.call(window, 'message', 'source', 0, 0, error)

            expect(originalOnError).toHaveBeenCalledWith('message', 'source', 0, 0, error)
        })

        it('should call original onunhandledrejection handler if one was present when wrapped', () => {
            // throw an error so that it will be caught by window.onunhandledrejection
            const error = new Error('test error')
            const promiseRejectionEvent = new PromiseRejectionEvent('unhandledrejection', {
                // this is a test not a browser, so we don't care there's no Promise in IE11

                promise: Promise.resolve(),
                reason: error,
            })
            window!.onunhandledrejection?.call(window!, promiseRejectionEvent)

            expect(originalOnUnhandledRejection).toHaveBeenCalledWith(promiseRejectionEvent)
        })

        it('should reinstate original onerror handler if one was present when wrapped', () => {
            exceptionObserver['_stopCapturing']()

            expect(window!.onerror).toBe(originalOnError)
        })

        it('should reinstate original onunhandledrejection handler if one was present when wrapped', () => {
            exceptionObserver['_stopCapturing']()

            expect(window!.onunhandledrejection).toBe(originalOnUnhandledRejection)
        })
    })

    describe('when no flags response', () => {
        it('installs handlers but buffers captures', () => {
            expect(exceptionObserver.isEnabled).toBe(true)
            expect((window!.onerror as any).__POSTHOG_INSTRUMENTED__).toBe(true)
            window!.onerror?.call(window, 'startup error', 'app.js', 1, 1, new Error('startup error'))
            expect(beforeSendMock).not.toHaveBeenCalled()
        })
    })

    describe('when disabled', () => {
        beforeEach(() => {
            exceptionObserver.onRemoteConfig({ ok: true, config: { autocaptureExceptions: false } as FlagsResponse })
        })

        it('cannot be started', () => {
            expect(exceptionObserver.isEnabled).toBe(false)
            expectNoHandlers()
            exceptionObserver['_startCapturing']()
            expectNoHandlers()
        })
    })
})
