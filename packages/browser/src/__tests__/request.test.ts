/// <reference lib="dom" />
import type { Mock as VitestMock, Mocked as VitestMocked, SpyInstance as VitestSpyInstance } from 'vitest'

import { gunzipSync } from 'node:zlib'
import { runInNewContext } from 'node:vm'
import { createPosthogInstance } from './helpers/posthog-instance'
import * as fflate from 'fflate'
import { extendURLParams, isPostHogXHR, request } from '../request'
import { Compression, RequestWithOptions } from '../types'
import { logger } from '@posthog/browser-common/utils/logger'

const mockLocation = vi.hoisted(() => ({ override: undefined as Pick<Location, 'origin'> | undefined }))

vi.mock('@posthog/browser-common/utils/globals', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@posthog/browser-common/utils/globals')>()),
    get location() {
        return mockLocation.override ?? window.location
    },
    fetch: vi.fn(),
    XMLHttpRequest: vi.fn(),
    navigator: {
        sendBeacon: vi.fn(),
    },
    AbortController: globalThis.AbortController,
    CompressionStream: undefined,
}))

import { fetch, XMLHttpRequest, navigator } from '@posthog/browser-common/utils/globals'
import { uuidv7 } from '@posthog/browser-common/utils/uuidv7'

vi.mock('../config', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../config')>()),
    DEBUG: false,
    LIB_VERSION: '1.23.45',
    LIB_NAME: 'web',
}))

const flushPromises = async () => {
    vi.useRealTimers()
    await new Promise((res) => setTimeout(res, 0))
    vi.useRealTimers()
}

const readBlobAsText = (blob: Blob): Promise<string> => {
    vi.useRealTimers()
    return new Promise((resolve) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result as string)
        reader.readAsText(blob)
    })
}

const requireStringBody = (body: unknown): string => {
    if (typeof body !== 'string') throw new Error('Expected a JSON string body')
    return body
}

const invalidGzipBody = () => new Uint8Array([0, 1, 2]).buffer
const bodyData = () => ({ key: uuidv7() })
const arrayOfBodyData = (n: number) => {
    const arr = []
    for (let i = 0; i < n; i++) {
        arr.push(bodyData())
    }
    return arr
}
const veryLargeBodyData = arrayOfBodyData(8024)

describe('request', () => {
    const mockedFetch = vi.mocked(fetch!)
    const mockedXMLHttpRequest = vi.mocked(XMLHttpRequest!)
    const mockedNavigator: VitestMocked<typeof navigator> = navigator as VitestMocked<typeof navigator>
    class MockXHR extends globalThis.XMLHttpRequest {
        private _responseStatus = 200
        private _responseBody = JSON.stringify('something here')
        override open = vi.fn<
            [method: string, url: string | URL, async?: boolean, username?: string, password?: string],
            void
        >()
        override setRequestHeader = vi.fn<Parameters<XMLHttpRequest['setRequestHeader']>, void>()
        override send = vi.fn<Parameters<XMLHttpRequest['send']>, void>()
        override get readyState() {
            return 4
        }
        override get status() {
            return this._responseStatus
        }
        set status(value: number) {
            this._responseStatus = value
        }
        override get responseText() {
            return this._responseBody
        }
        set responseText(value: string) {
            this._responseBody = value
        }
    }
    let mockedXHR = new MockXHR()

    const now = 1700000000000

    const mockCallback = vi.fn()
    let createRequest: (overrides?: Partial<RequestWithOptions>) => RequestWithOptions
    let transport: RequestWithOptions['transport']

    beforeEach(() => {
        mockedXHR = new MockXHR()
        mockedXMLHttpRequest.mockImplementation(() => mockedXHR)

        vi.useFakeTimers()
        vi.setSystemTime(now)

        createRequest = (overrides) => ({
            url: 'https://any.posthog-instance.com',
            data: undefined,
            headers: {},
            callback: mockCallback,
            transport,
            ...overrides,
        })
    })

    describe('xhr', () => {
        beforeEach(() => {
            transport = 'XHR'
        })
        it.each(['same-realm', 'cross-realm'])(
            'preserves %s Error properties in an ordinary capture request',
            async (realm) => {
                const instance = await createPosthogInstance(uuidv7(), {
                    api_transport: 'XHR',
                    disable_compression: true,
                    capture_pageview: false,
                    before_send: (event) => event,
                    properties_string_max_length: 20,
                })
                mockedXHR.send.mockClear()
                const cause =
                    realm === 'cross-realm'
                        ? (runInNewContext('new TypeError("a long root cause message to truncate")') as Error)
                        : new TypeError('a long root cause message to truncate')
                const error = Object.assign(
                    new AggregateError([cause, 'other reason'], 'aggregate', { cause: 'root reason' }),
                    { code: 'E_TEST' }
                )
                const expectedCause = {
                    name: cause.name,
                    message: cause.message.slice(0, 20),
                    stack: cause.stack?.slice(0, 20),
                }

                instance.capture('ordinary event', { nested: [{ error }] })

                expect(mockedXHR.send).toHaveBeenCalledTimes(1)
                const {
                    batch: [body],
                } = JSON.parse((mockedXHR.send.mock.calls[0] as unknown[])[0] as string)
                expect(body.event).toBe('ordinary event')
                expect(body.properties.nested).toEqual([
                    {
                        error: {
                            name: error.name,
                            message: error.message,
                            stack: error.stack?.slice(0, 20),
                            code: 'E_TEST',
                            cause: 'root reason',
                            errors: [expectedCause, 'other reason'],
                        },
                    },
                ])
                expect(cause.message).toBe('a long root cause message to truncate')
                expect(Object.keys(error)).toEqual(['code'])
            }
        )

        it('performs the request with default params', () => {
            request(
                createRequest({
                    url: 'https://any.posthog-instance.com/',
                    headers: {
                        'x-header': 'value',
                    },
                })
            )
            expect(mockedXHR.open).toHaveBeenCalledWith('GET', 'https://any.posthog-instance.com/', true)

            expect(mockedXHR.setRequestHeader).toHaveBeenCalledWith('x-header', 'value')
        })

        it('marks the XHR as its own so page-level observers can skip it', () => {
            request(createRequest({}))

            expect(isPostHogXHR(mockedXHR)).toBe(true)
            expect(isPostHogXHR({} as XMLHttpRequest)).toBe(false)
        })

        it('loads in a browser without WeakSet, such as IE11', async () => {
            vi.stubGlobal('WeakSet', undefined)
            vi.resetModules()
            try {
                await expect(import('../request')).resolves.toBeDefined()
            } finally {
                vi.unstubAllGlobals()
                vi.resetModules()
            }
        })

        it('passes the URL it opens to onSend before it sends the request', () => {
            const onSend = vi.fn()

            request(createRequest({ method: 'POST', data: bodyData(), compression: Compression.Base64, onSend }))

            expect(onSend).toHaveBeenCalledTimes(1)
            expect(onSend).toHaveBeenCalledWith(mockedXHR.open.mock.calls[0][1])
            expect(onSend.mock.invocationCallOrder[0]).toBeLessThan(mockedXHR.send.mock.invocationCallOrder[0])
        })

        describe('completion', () => {
            // The XHR spec fires `readystatechange` (readyState 4) first, then the outcome
            // event (`load`, `error` or `timeout`), then `loadend`.
            const settle = (outcome: 'onload' | 'onerror' | 'ontimeout') => {
                mockedXHR.onreadystatechange?.({} as Event)
                mockedXHR[outcome]?.({} as ProgressEvent)
                mockedXHR.onloadend?.({} as ProgressEvent)
            }

            it.each([200, 502])('completes once with malformed JSON at status %i', (statusCode) => {
                const parseError = vi.spyOn(logger, 'error').mockImplementation(() => {})
                try {
                    request(createRequest())
                    mockedXHR.status = statusCode
                    mockedXHR.responseText = '{wat'
                    settle('onload')
                    expect(mockCallback).toHaveBeenCalledWith({
                        statusCode,
                        json: undefined,
                        text: '{wat',
                    })
                    expect(mockCallback).toHaveBeenCalledTimes(1)
                } finally {
                    parseError.mockRestore()
                }
            })

            it('reports a timeout once as status 0 with an AbortError', () => {
                const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})
                try {
                    request(createRequest({ timeout: 1234 }))
                    mockedXHR.status = 0
                    mockedXHR.responseText = ''
                    settle('ontimeout')

                    expect(mockedXHR.timeout).toBe(1234)
                    expect(mockCallback).toHaveBeenCalledTimes(1)
                    const [response] = mockCallback.mock.calls[0]
                    expect(response).toEqual({ statusCode: 0, error: expect.any(Error) })
                    expect(response.error.name).toBe('AbortError')
                    expect(response.error.message).toBe('PostHog request timed out after 1234ms')
                    expect(warn).toHaveBeenCalledWith(response.error)
                } finally {
                    warn.mockRestore()
                }
            })

            it('reports a successful response once', () => {
                request(createRequest())
                settle('onload')

                expect(mockCallback).toHaveBeenCalledTimes(1)
                expect(mockCallback).toHaveBeenCalledWith({
                    statusCode: 200,
                    json: 'something here',
                    text: '"something here"',
                })
            })

            it('reports a network error once as status 0 without an error', () => {
                request(createRequest({ timeout: 1234 }))
                mockedXHR.status = 0
                mockedXHR.responseText = ''
                settle('onerror')

                expect(mockCallback).toHaveBeenCalledTimes(1)
                expect(mockCallback).toHaveBeenCalledWith({ statusCode: 0, text: '' })
            })
        })

        it('does not set XHR credentials', () => {
            request(createRequest())
            expect(mockedXHR.withCredentials).toBe(false)
        })

        it('reports JSON serialization failures through the callback instead of throwing', () => {
            const error = new RangeError('Invalid string length')
            const callback = vi.fn()
            const stringifySpy = vi.spyOn(JSON, 'stringify').mockImplementation(() => {
                throw error
            })

            try {
                expect(() =>
                    request(
                        createRequest({
                            method: 'POST',
                            data: { event: 'too-large' },
                            callback,
                        })
                    )
                ).not.toThrow()

                expect(callback).toHaveBeenCalledWith({ statusCode: 0, error })
                expect(mockedXMLHttpRequest).not.toHaveBeenCalled()
            } finally {
                stringifySpy.mockRestore()
            }
        })
    })

    describe('fetch', () => {
        beforeEach(() => {
            transport = 'fetch'
            mockedFetch.mockImplementation(() => {
                return Promise.resolve(new Response('{ "a": 1 }', { status: 200 }))
            })
        })

        it('performs the request with default params', () => {
            request(
                createRequest({
                    headers: {
                        'x-header': 'value',
                    },
                })
            )

            const headers = mockedFetch.mock.calls[0][1].headers as Headers
            expect(headers.get('x-header')).toEqual('value')
            expect(mockedFetch).toHaveBeenCalledWith(
                `https://any.posthog-instance.com`,
                expect.objectContaining({
                    body: undefined,
                    headers: new Headers(),
                    keepalive: false,
                    method: 'GET',
                    referrer: `${window.location.origin}/`,
                })
            )
        })

        it('passes the URL it fetches to onSend before it calls fetch', () => {
            const onSend = vi.fn()

            request(createRequest({ method: 'POST', data: bodyData(), compression: Compression.Base64, onSend }))

            expect(onSend).toHaveBeenCalledTimes(1)
            expect(onSend).toHaveBeenCalledWith(mockedFetch.mock.calls[0][0])
            expect(onSend.mock.invocationCallOrder[0]).toBeLessThan(mockedFetch.mock.invocationCallOrder[0])
        })

        it('uses the fetch captured at load, so a wrapper installed on window.fetch never sees it', () => {
            const windowFetch = vi.fn()
            vi.stubGlobal('fetch', windowFetch)

            request(createRequest({}))

            expect(mockedFetch).toHaveBeenCalledTimes(1)
            expect(windowFetch).not.toHaveBeenCalled()
            vi.unstubAllGlobals()
        })

        it('adds the cache-busting parameter only when requested', () => {
            request(
                createRequest({
                    url: 'https://any.posthog-instance.com/api/surveys/',
                    method: 'GET',
                    timestampMode: 'query',
                })
            )

            expect(mockedFetch.mock.calls[0][0]).toBe('https://any.posthog-instance.com/api/surveys/?_=1700000000000')
        })

        it.each([
            ['/e/', 'https://any.posthog-instance.com/e/'],
            ['/i/v0/e/', 'https://any.posthog-instance.com/i/v0/e/'],
            ['/batch/', 'https://any.posthog-instance.com/batch/'],
            ['/capture/', 'https://any.posthog-instance.com/capture/'],
            ['/track/', 'https://any.posthog-instance.com/track/'],
            ['/engage/', 'https://any.posthog-instance.com/engage/'],
        ])('adds sent_at to the capture body for analytics endpoint %s', (path, expectedUrl) => {
            const event = { event: 'test event', properties: { token: 'testtoken' } }
            request(
                createRequest({
                    url: `https://any.posthog-instance.com${path}`,
                    method: 'POST',
                    data: event,
                    timestampMode: 'capture-body',
                })
            )

            const [requestedUrl, requestOptions] = mockedFetch.mock.calls[0]
            expect(requestedUrl).toBe(expectedUrl)
            expect(requestedUrl).not.toContain('sent_at=')
            expect(requestedUrl).not.toContain('_=')
            expect(JSON.parse(requireStringBody(requestOptions.body))).toEqual({
                api_key: 'testtoken',
                batch: [event],
                sent_at: '2023-11-14T22:13:20.000Z',
            })
        })

        it('puts batched analytics events in one sent_at body envelope', () => {
            const events = [
                { event: 'first event', properties: { token: 'testtoken' } },
                { event: 'second event', properties: { token: 'testtoken' } },
            ]
            request(
                createRequest({
                    url: 'https://any.posthog-instance.com/e/',
                    method: 'POST',
                    data: events,
                    timestampMode: 'capture-body',
                })
            )

            expect(JSON.parse(requireStringBody(mockedFetch.mock.calls[0][1].body))).toEqual({
                api_key: 'testtoken',
                batch: events,
                sent_at: '2023-11-14T22:13:20.000Z',
            })
        })

        it('uses a top-level event token in the capture body envelope', () => {
            const event = { event: 'test event', token: 'testtoken' }
            request(
                createRequest({
                    url: 'https://any.posthog-instance.com/e/',
                    method: 'POST',
                    data: event,
                    timestampMode: 'capture-body',
                })
            )

            expect(JSON.parse(requireStringBody(mockedFetch.mock.calls[0][1].body))).toEqual({
                api_key: 'testtoken',
                batch: [event],
                sent_at: '2023-11-14T22:13:20.000Z',
            })
        })

        it('adds sent_at to an unbatched session recording body', () => {
            request(
                createRequest({
                    url: 'https://any.posthog-instance.com/ingest/s/',
                    method: 'POST',
                    data: { event: '$snapshot' },
                    timestampMode: 'body',
                })
            )

            const [requestedUrl, requestOptions] = mockedFetch.mock.calls[0]
            expect(requestedUrl).toBe('https://any.posthog-instance.com/ingest/s/')
            expect(JSON.parse(requireStringBody(requestOptions.body))).toEqual({
                event: '$snapshot',
                sent_at: '2023-11-14T22:13:20.000Z',
            })
        })

        it('adds the same sent_at to every recording in a batched session recording body', () => {
            const toISOString = vi
                .spyOn(Date.prototype, 'toISOString')
                .mockReturnValueOnce('2023-11-14T22:13:20.000Z')
                .mockReturnValue('2023-11-14T22:13:21.000Z')

            try {
                request(
                    createRequest({
                        url: 'https://any.posthog-instance.com/ingest/s/',
                        method: 'POST',
                        data: [{ event: '$snapshot' }, { event: '$snapshot' }],
                        timestampMode: 'body',
                    })
                )

                const [requestedUrl, requestOptions] = mockedFetch.mock.calls[0]
                expect(requestedUrl).toBe('https://any.posthog-instance.com/ingest/s/')
                expect(JSON.parse(requireStringBody(requestOptions.body))).toEqual([
                    { event: '$snapshot', sent_at: '2023-11-14T22:13:20.000Z' },
                    { event: '$snapshot', sent_at: '2023-11-14T22:13:20.000Z' },
                ])
                expect(toISOString).toHaveBeenCalledTimes(1)
            } finally {
                toISOString.mockRestore()
            }
        })

        it('preserves caller-provided query parameters', () => {
            request(
                createRequest({
                    url: 'https://any.posthog-instance.com/e/?ver=1.23.45&foo=bar',
                    method: 'POST',
                    data: { event: 'test event', properties: { token: 'testtoken' } },
                    timestampMode: 'capture-body',
                })
            )

            const requestedUrl = mockedFetch.mock.calls[0][0]
            expect(requestedUrl).toBe('https://any.posthog-instance.com/e/?ver=1.23.45&foo=bar')
        })

        it('adds sent_at to the body of POST feature flag requests', () => {
            request(
                createRequest({
                    url: 'https://any.posthog-instance.com/flags/?v=2',
                    method: 'POST',
                    data: { token: 'testtoken', distinct_id: 'user-1' },
                    timestampMode: 'body',
                })
            )

            const [requestedUrl, requestOptions] = mockedFetch.mock.calls[0]
            expect(requestedUrl).toBe('https://any.posthog-instance.com/flags/?v=2')
            expect(JSON.parse(requireStringBody(requestOptions.body))).toEqual({
                token: 'testtoken',
                distinct_id: 'user-1',
                sent_at: '2023-11-14T22:13:20.000Z',
            })
        })

        it('does not add sent_at to GET feature flag requests', () => {
            request(
                createRequest({
                    url: 'https://any.posthog-instance.com/flags/?v=2',
                    method: 'GET',
                })
            )

            expect(mockedFetch.mock.calls[0][0]).toBe('https://any.posthog-instance.com/flags/?v=2')
        })

        it.each([
            [
                'does not add a compression query param for gzip requests',
                'https://any.posthog-instance.com',
                'https://any.posthog-instance.com',
            ],
            [
                'removes an existing compression query param for gzip requests',
                'https://any.posthog-instance.com?compression=gzip-js',
                'https://any.posthog-instance.com',
            ],
        ])('%s', (_label, url, expectedUrl) => {
            request(
                createRequest({
                    url,
                    method: 'POST',
                    compression: Compression.GZipJS,
                    data: { foo: 'bar' },
                })
            )

            expect(mockedFetch.mock.calls[0][0]).toBe(expectedUrl)
        })

        it('calls the callback handler when successful', async () => {
            request(createRequest())
            await flushPromises()

            expect(mockedFetch).toHaveBeenCalledTimes(1)
            expect(mockCallback).toHaveBeenCalledWith({
                statusCode: 200,
                json: { a: 1 },
                text: '{ "a": 1 }',
            })
        })

        it.each([200, 502])('completes once with malformed JSON at status %i', async (statusCode) => {
            const parseError = vi.spyOn(logger, 'error').mockImplementation(() => {})
            try {
                mockedFetch.mockImplementation(() => Promise.resolve(new Response('oh no!', { status: statusCode })))

                request(createRequest())
                await flushPromises()

                //cannot use an auto-mock from vi as the code checks if onError is a Function
                expect(mockedFetch).toHaveBeenCalledTimes(1)

                expect(mockCallback).toHaveBeenCalledWith({
                    statusCode,
                    json: undefined,
                    text: 'oh no!',
                })
                expect(mockCallback).toHaveBeenCalledTimes(1)
            } finally {
                parseError.mockRestore()
            }
        })

        const invalidPreEncodedGzipRequest = (overrides?: Partial<RequestWithOptions>) =>
            createRequest({
                method: 'POST',
                compression: Compression.GZipJS,
                data: { foo: 'bar' },
                _encodedBody: {
                    contentType: 'text/plain',
                    body: invalidGzipBody(),
                    estimatedSize: 3,
                },
                ...overrides,
            } as any)

        it('falls back to JSON if gzip encoding throws before fetch send', async () => {
            const error = new Error('gzip failed')
            const gzipSpy = vi.spyOn(fflate, 'gzipSync').mockImplementation(() => {
                throw error
            })

            try {
                request(
                    createRequest({
                        method: 'POST',
                        compression: Compression.GZipJS,
                        data: { foo: 'bar' },
                    })
                )

                expect(mockedFetch).toHaveBeenCalledWith(
                    expect.not.stringContaining('compression=gzip-js'),
                    expect.objectContaining({
                        body: '{"foo":"bar"}',
                    })
                )
                expect((mockedFetch.mock.calls[0][1].headers as Headers).get('Content-Type')).toBe('application/json')
                expect(mockCallback).not.toHaveBeenCalledWith({ statusCode: 0, error })
            } finally {
                gzipSpy.mockRestore()
            }
        })

        it.each([
            [
                'fetch',
                { transport: 'fetch' as const },
                () => {
                    expect(mockedFetch.mock.calls[0][0]).not.toContain('compression=gzip-js')
                    expect(mockedFetch.mock.calls[0][1].body).toBe('{"foo":"bar"}')
                    expect((mockedFetch.mock.calls[0][1].headers as Headers).get('Content-Type')).toBe(
                        'application/json'
                    )
                },
            ],
            [
                'XHR',
                { transport: 'XHR' as const, url: 'https://any.posthog-instance.com/' },
                () => {
                    expect(mockedXHR.open.mock.calls[0][1]).not.toContain('compression=gzip-js')
                    expect(mockedXHR.send.mock.calls[0][0]).toBe('{"foo":"bar"}')
                    expect(mockedXHR.setRequestHeader).toHaveBeenCalledWith('Content-Type', 'application/json')
                },
            ],
            [
                // beacons cannot fall back to JSON: application/json requires a CORS
                // preflight, which never completes during page unload
                'sendBeacon',
                { transport: 'sendBeacon' as const, url: 'https://any.posthog-instance.com/' },
                async () => {
                    expect(mockedNavigator?.sendBeacon.mock.calls[0][0]).not.toContain('compression=gzip-js')
                    expect(mockedNavigator?.sendBeacon.mock.calls[0][0]).toContain('compression=base64')
                    const blob = mockedNavigator?.sendBeacon.mock.calls[0][1] as Blob
                    expect(blob.type).toBe('text/plain')
                    const result = await readBlobAsText(blob)
                    expect(result).toBe('eyJmb28iOiJiYXIifQ==')
                },
            ],
        ])(
            'falls back to a non-gzip encoding if a pre-encoded gzip body is not actually gzip before %s send',
            async (_name, overrides, assertTransport) => {
                request(invalidPreEncodedGzipRequest(overrides))
                await assertTransport()
            }
        )

        it('aborts with an identifiable reason on timeout and reports it via the callback', async () => {
            let capturedSignal: AbortSignal | undefined
            let capturedAbortReason: Error | undefined
            const originalAbort = globalThis.AbortController.prototype.abort
            const abortSpy = vi.spyOn(globalThis.AbortController.prototype, 'abort').mockImplementation(function (
                this: AbortController,
                reason?: unknown
            ) {
                capturedAbortReason = reason as Error
                return originalAbort.call(this, reason)
            })
            mockedFetch.mockImplementation((_url, opts) => {
                capturedSignal = opts.signal
                return new Promise((_resolve, reject) => {
                    // oxlint-disable-next-line posthog-js/no-add-event-listener
                    opts.signal?.addEventListener('abort', () => reject(capturedAbortReason))
                })
            })

            const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {})
            const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {})

            const callback = vi.fn()
            request(createRequest({ callback, timeout: 8000 }))

            vi.advanceTimersByTime(8000)
            await flushPromises()

            expect(capturedSignal?.aborted).toBe(true)

            const reason = capturedSignal?.reason ?? capturedAbortReason
            // keeps name AbortError so existing timeout handling (e.g. feature flag timeout detection) keeps working
            expect(reason.name).toBe('AbortError')
            // ...but with a descriptive message so it is never a reason-less "signal is aborted without reason"
            expect(reason.message).toBe('PostHog request timed out after 8000ms')
            expect(callback).toHaveBeenCalledTimes(1)
            const response = callback.mock.calls[0][0]
            expect(response.statusCode).toBe(0)
            expect(response.error.name).toBe('AbortError')
            expect(response.error.message).toBe('PostHog request timed out after 8000ms')

            // Our own timeout is expected (the queue retries), so it is logged at warn, not error -
            // which also keeps it out of error tracking's console-error capture.
            expect(warnSpy).toHaveBeenCalledWith(reason)
            expect(errorSpy).not.toHaveBeenCalled()

            warnSpy.mockRestore()
            errorSpy.mockRestore()
            abortSpy.mockRestore()
        })

        it('logs our own timeout at warn even when the browser does not propagate the abort reason', async () => {
            // Some browsers reject the fetch with a generic native `AbortError` DOMException instead
            // of the reason we passed to `controller.abort(...)`, so detection must not rely on the
            // reason reaching the rejection - only on `timedOut` + `name === 'AbortError'`.
            const nativeAbortError = new Error('The operation was aborted.')
            nativeAbortError.name = 'AbortError'
            mockedFetch.mockImplementation((_url, opts) => {
                return new Promise((_resolve, reject) => {
                    // oxlint-disable-next-line posthog-js/no-add-event-listener
                    opts.signal?.addEventListener('abort', () => reject(nativeAbortError))
                })
            })

            const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {})
            const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {})

            const callback = vi.fn()
            request(createRequest({ callback, timeout: 8000 }))

            vi.advanceTimersByTime(8000)
            await flushPromises()

            expect(warnSpy).toHaveBeenCalledWith(nativeAbortError)
            expect(errorSpy).not.toHaveBeenCalled()
            expect(callback).toHaveBeenCalledWith({ statusCode: 0, error: nativeAbortError })

            warnSpy.mockRestore()
            errorSpy.mockRestore()
        })

        it('logs a genuine abort/network error at error, not warn, when we did not time out', async () => {
            // An `AbortError` we did not cause (e.g. the host app aborted, or the page unloaded)
            // must still be logged at error - `timedOut` is false so it is not treated as our timeout.
            const foreignAbortError = new Error('The operation was aborted.')
            foreignAbortError.name = 'AbortError'
            mockedFetch.mockImplementation(() => Promise.reject(foreignAbortError))

            const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {})
            const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {})

            const callback = vi.fn()
            request(createRequest({ callback, timeout: 8000 }))

            await flushPromises()

            expect(errorSpy).toHaveBeenCalledWith(foreignAbortError)
            expect(warnSpy).not.toHaveBeenCalled()
            expect(callback).toHaveBeenCalledWith({ statusCode: 0, error: foreignAbortError })

            warnSpy.mockRestore()
            errorSpy.mockRestore()
        })

        it('contains a throw from a patched abort() instead of letting it escape our timer', async () => {
            // A third-party fetch wrapper can replace `AbortController.prototype.abort` and throw
            // out of it, which lands inside our timeout callback and would otherwise surface as an
            // uncaught error with a posthog-js frame on top. (An `abort` listener attached natively
            // to the signal we pass cannot produce this: `dispatchEvent` reports a listener's
            // exception to the global error handler instead of propagating it out of `abort()`, so
            // no guard of ours can contain that one.)
            const listenerError = new Error('signal is aborted without reason')
            listenerError.name = 'AbortError'
            const abortSpy = vi.spyOn(globalThis.AbortController.prototype, 'abort').mockImplementation(() => {
                throw listenerError
            })
            mockedFetch.mockImplementation(() => new Promise(() => {}))

            const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {})
            const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {})

            const callback = vi.fn()
            request(createRequest({ callback, timeout: 8000 }))

            expect(() => vi.advanceTimersByTime(8000)).not.toThrow()
            await flushPromises()

            expect(callback).toHaveBeenCalledTimes(1)
            expect(callback).toHaveBeenCalledWith({ statusCode: 0, error: listenerError })
            expect(warnSpy).toHaveBeenCalledWith(listenerError)
            expect(errorSpy).not.toHaveBeenCalled()

            warnSpy.mockRestore()
            errorSpy.mockRestore()
            abortSpy.mockRestore()
        })

        it('reports only once when a throwing patched abort() is followed by the fetch rejection', async () => {
            // The abort can take effect and the patched `abort()` still throw, so the fetch rejects
            // afterwards too. The request queue must see one failure, not two.
            const listenerError = new Error('signal is aborted without reason')
            listenerError.name = 'AbortError'
            const originalAbort = globalThis.AbortController.prototype.abort
            const abortSpy = vi.spyOn(globalThis.AbortController.prototype, 'abort').mockImplementation(function (
                this: AbortController,
                reason?: unknown
            ) {
                originalAbort.call(this, reason)
                throw listenerError
            })
            mockedFetch.mockImplementation((_url, opts) => {
                return new Promise((_resolve, reject) => {
                    // oxlint-disable-next-line posthog-js/no-add-event-listener
                    opts.signal?.addEventListener('abort', () => reject(new Error('aborted')))
                })
            })

            const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {})

            const callback = vi.fn()
            request(createRequest({ callback, timeout: 8000 }))

            vi.advanceTimersByTime(8000)
            await flushPromises()

            expect(callback).toHaveBeenCalledTimes(1)
            expect(callback).toHaveBeenCalledWith({ statusCode: 0, error: listenerError })

            warnSpy.mockRestore()
            abortSpy.mockRestore()
        })

        it('reports only once when a throwing patched abort() leaves the fetch alive to succeed', async () => {
            // A patched `abort()` can throw *before* it aborts the signal, which leaves the fetch
            // running after our timeout has already reported a failure. The late response must be
            // dropped: the request queue has queued a retry for that failure, and a success
            // callback on top of it would give one request two contradictory outcomes.
            const listenerError = new Error('signal is aborted without reason')
            listenerError.name = 'AbortError'
            const abortSpy = vi.spyOn(globalThis.AbortController.prototype, 'abort').mockImplementation(() => {
                throw listenerError
            })
            let resolveFetch: (response: Response) => void = () => {}
            mockedFetch.mockImplementation(() => new Promise((resolve) => (resolveFetch = resolve)))

            const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {})

            const callback = vi.fn()
            request(createRequest({ callback, timeout: 8000 }))

            vi.advanceTimersByTime(8000)
            await flushPromises()

            expect(callback).toHaveBeenCalledTimes(1)
            expect(callback).toHaveBeenCalledWith({ statusCode: 0, error: listenerError })

            resolveFetch(new Response('{ "a": 1 }', { status: 200 }))
            await flushPromises()

            expect(callback).toHaveBeenCalledTimes(1)

            warnSpy.mockRestore()
            abortSpy.mockRestore()
        })

        it.each([
            ['Failed to fetch', 'Failed to fetch'],
            ['Firefox NetworkError', 'NetworkError when attempting to fetch resource.'],
            ['Safari Load failed', 'Load failed'],
        ])('logs a benign network-level TypeError (%s) at warn, not error', async (_label, message) => {
            // A network-layer failure (ad blocker, dropped connection, CORS, page teardown)
            // rejects with a generic `TypeError`. The request queue retries it, so it is
            // expected noise and logs at `warn`, not `error`.
            const networkError = new TypeError(message)
            mockedFetch.mockImplementation(() => Promise.reject(networkError))

            const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {})
            const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {})

            const callback = vi.fn()
            request(createRequest({ callback }))

            await flushPromises()

            expect(warnSpy).toHaveBeenCalledWith(networkError)
            expect(errorSpy).not.toHaveBeenCalled()
            expect(callback).toHaveBeenCalledWith({ statusCode: 0, error: networkError })

            warnSpy.mockRestore()
            errorSpy.mockRestore()
        })

        it('logs a genuine unexpected error at error, not warn', async () => {
            // A `TypeError` whose message is not a known network-failure phrase, or any other
            // unexpected error, is a real bug and must stay on the error path.
            const genuineError = new TypeError("Cannot read properties of undefined (reading 'x')")
            mockedFetch.mockImplementation(() => Promise.reject(genuineError))

            const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {})
            const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {})

            const callback = vi.fn()
            request(createRequest({ callback }))

            await flushPromises()

            expect(errorSpy).toHaveBeenCalledWith(genuineError)
            expect(warnSpy).not.toHaveBeenCalled()
            expect(callback).toHaveBeenCalledWith({ statusCode: 0, error: genuineError })

            warnSpy.mockRestore()
            errorSpy.mockRestore()
        })

        it('does not let a synchronously-throwing monkey-patched fetch escape as an unhandled exception', () => {
            // Some third-party scripts (e.g. a Shopify storefront listener) wrap `window.fetch` in a
            // shim that throws *synchronously* instead of returning a rejected promise. Because we can
            // call `_fetch` synchronously inside the host app's stack (web experiments via
            // `onFeatureFlags`), that throw would otherwise propagate out of `request(...)` and get
            // captured by error tracking. It must be routed through the same handling as an async
            // rejection: classified as a benign network error, logged at warn, and reported via the
            // callback so the queue retries.
            const networkError = new TypeError('Failed to fetch')
            mockedFetch.mockImplementation(() => {
                throw networkError
            })

            const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {})
            const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {})

            const callback = vi.fn()
            expect(() => request(createRequest({ callback }))).not.toThrow()

            expect(warnSpy).toHaveBeenCalledWith(networkError)
            expect(errorSpy).not.toHaveBeenCalled()
            expect(callback).toHaveBeenCalledWith({ statusCode: 0, error: networkError })

            warnSpy.mockRestore()
            errorSpy.mockRestore()
        })

        it('routes a synchronous non-network throw through the error path without escaping', () => {
            const genuineError = new TypeError("Cannot read properties of undefined (reading 'x')")
            mockedFetch.mockImplementation(() => {
                throw genuineError
            })

            const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {})
            const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {})

            const callback = vi.fn()
            expect(() => request(createRequest({ callback }))).not.toThrow()

            expect(errorSpy).toHaveBeenCalledWith(genuineError)
            expect(warnSpy).not.toHaveBeenCalled()
            expect(callback).toHaveBeenCalledWith({ statusCode: 0, error: genuineError })

            warnSpy.mockRestore()
            errorSpy.mockRestore()
        })

        it('supports nextOptions parameter', async () => {
            request(
                createRequest({
                    fetchOptions: { cache: 'force-cache', next: { revalidate: 0, tags: ['test'] } },
                })
            )
            await flushPromises()

            expect(mockedFetch).toHaveBeenCalledWith(
                expect.anything(),
                expect.objectContaining({
                    cache: 'force-cache',
                    next: { revalidate: 0, tags: ['test'] },
                    referrer: `${window.location.origin}/`,
                })
            )
        })

        it('sends only the page origin as referrer and leaves the policy to the page', () => {
            window.history.pushState({}, '', '/private/path?token=secret')
            try {
                request(createRequest({}))
            } finally {
                window.history.pushState({}, '', '/')
            }

            const init = mockedFetch.mock.calls[0][1]
            expect(init.referrer).toBe(`${window.location.origin}/`)
            expect(init).not.toHaveProperty('referrerPolicy')
        })

        it('falls back to strict-origin when the document has no usable origin', () => {
            mockLocation.override = { origin: 'null' }
            try {
                request(createRequest({}))
            } finally {
                mockLocation.override = undefined
            }

            const init = mockedFetch.mock.calls[0][1]
            expect(init.referrerPolicy).toBe('strict-origin')
            expect(init).not.toHaveProperty('referrer')
        })

        it.each(['null', 'NYC', 'http://['])(
            'falls back to strict-origin when window.origin is %s and does not match the location',
            (windowOrigin) => {
                const original = Object.getOwnPropertyDescriptor(window, 'origin')!
                Object.defineProperty(window, 'origin', { configurable: true, value: windowOrigin })
                try {
                    request(createRequest({}))
                } finally {
                    Object.defineProperty(window, 'origin', original)
                }

                const init = mockedFetch.mock.calls[0][1]
                expect(init.referrerPolicy).toBe('strict-origin')
                expect(init).not.toHaveProperty('referrer')
            }
        )

        it('preserves runtime fetchOptions precedence over the default referrer policy', () => {
            // Extra runtime fields already pass through, even though referrerPolicy is not a public config option.
            const fetchOptions: RequestInit = { cache: 'no-store', referrerPolicy: 'no-referrer' }
            request(createRequest({ fetchOptions }))

            expect(mockedFetch.mock.calls[0][1]).toEqual(
                expect.objectContaining({ cache: 'no-store', referrerPolicy: 'no-referrer' })
            )
        })

        describe('keepalive with fetch and large bodies can cause some browsers to reject network calls', () => {
            it.each([
                ['always keepalive with small json POST', 'POST', 'small', undefined, true, ''],
                ['always keepalive with small gzip POST', 'POST', 'small', Compression.GZipJS, true, ''],
                [
                    'always keepalive with small base64 POST',
                    'POST',
                    'small',
                    Compression.Base64,
                    true,
                    '?compression=base64',
                ],
                ['never keepalive with GET', 'GET', undefined, Compression.GZipJS, false, ''],
                ['never keepalive with large JSON POST', 'POST', veryLargeBodyData, undefined, false, ''],
                ['never keepalive with large GZIP POST', 'POST', veryLargeBodyData, Compression.GZipJS, false, ''],
                [
                    'never keepalive with large base64 POST',
                    'POST',
                    veryLargeBodyData,
                    Compression.Base64,
                    false,
                    '?compression=base64',
                ],
            ])(
                `uses keep alive: %s`,
                (
                    _name: string,
                    method: 'POST' | 'GET',
                    body: any,
                    compression: Compression | undefined,
                    expectedKeepAlive: boolean,
                    expectedURLParams: string
                ) => {
                    request(
                        createRequest({
                            headers: {
                                'x-header': 'value',
                            },
                            method,
                            compression,
                            data: body,
                        })
                    )
                    expect(mockedFetch).toHaveBeenCalledWith(
                        `https://any.posthog-instance.com${expectedURLParams}`,
                        expect.objectContaining({
                            headers: new Headers(),
                            keepalive: expectedKeepAlive,
                            method,
                            referrer: `${window.location.origin}/`,
                        })
                    )
                }
            )

            it('is used as a fallback when the requested transport is disabled', async () => {
                request(
                    createRequest({
                        transport: 'sendBeacon',
                        disableTransport: ['sendBeacon'],
                    })
                )
                expect(mockedFetch).toHaveBeenCalledWith(
                    expect.anything(),
                    expect.objectContaining({ referrer: `${window.location.origin}/` })
                )
            })
        })

        describe('adding query params to posthog API calls', () => {
            const posthogURL = 'https://any.posthog-instance.com/my-url'

            it('extends params in a url', () => {
                const newUrl = extendURLParams(posthogURL, {
                    a: true,
                    b: 1,
                    c: 'encoded string 😘',
                })
                expect(newUrl).toEqual(posthogURL + '?a=true&b=1&c=encoded%20string%20%F0%9F%98%98')
            })

            it.each([
                [
                    'replaces existing params when replace=true (default)',
                    posthogURL + '?a=old&b=2',
                    { a: 'new', c: 3 },
                    true,
                    posthogURL + '?a=new&b=2&c=3',
                ],
                [
                    'preserves existing params when replace=false',
                    posthogURL + '?a=old&b=2',
                    { a: 'new', c: 'encoded string 😘' },
                    false,
                    posthogURL + '?a=old&b=2&c=encoded%20string%20%F0%9F%98%98',
                ],
                [
                    'replaces multiple existing params when replace=true',
                    posthogURL + '?retry_count=1&ver=old',
                    { retry_count: 2, ver: 'new' },
                    true,
                    posthogURL + '?retry_count=2&ver=new',
                ],
                [
                    'preserves multiple existing params when replace=false',
                    posthogURL + '?retry_count=1&ver=old',
                    { retry_count: 2, ver: 'new' },
                    false,
                    posthogURL + '?retry_count=1&ver=old',
                ],
                [
                    'does not re-encode already encoded params',
                    posthogURL + '?a=false&b=1&c=encoded%20string%20%F0%9F%98%98',
                    { retry_count: 2, ver: 'new' },
                    true,
                    posthogURL + '?a=false&b=1&c=encoded%20string%20%F0%9F%98%98&retry_count=2&ver=new',
                ],
                [
                    'keeps = characters inside existing values',
                    posthogURL + '?sig=abc==&ver=1',
                    { compression: 'gzip-js' },
                    true,
                    posthogURL + '?sig=abc==&ver=1&compression=gzip-js',
                ],
                [
                    'replaces a param whose old value contains =',
                    posthogURL + '?sig=abc==&ver=1',
                    { sig: 'new' },
                    true,
                    posthogURL + '?sig=new&ver=1',
                ],
                [
                    'keeps existing params that have no value',
                    posthogURL + '?debug&ver=1',
                    { retry_count: 1 },
                    true,
                    posthogURL + '?debug&ver=1&retry_count=1',
                ],
                [
                    'replaces an existing param that has no value',
                    posthogURL + '?retry_count&ver=1',
                    { retry_count: 1 },
                    true,
                    posthogURL + '?retry_count=1&ver=1',
                ],
                [
                    'drops empty query segments',
                    posthogURL + '?a=1&&b=2&',
                    { retry_count: 1 },
                    true,
                    posthogURL + '?a=1&b=2&retry_count=1',
                ],
                [
                    'treats a trailing ? as an empty query',
                    posthogURL + '?',
                    { retry_count: 1 },
                    true,
                    posthogURL + '?retry_count=1',
                ],
                [
                    'keeps the fragment after the query',
                    posthogURL + '?a=1#frag',
                    { retry_count: 1 },
                    true,
                    posthogURL + '?a=1&retry_count=1#frag',
                ],
                [
                    'adds a query before the fragment',
                    posthogURL + '#frag',
                    { retry_count: 1 },
                    true,
                    posthogURL + '?retry_count=1#frag',
                ],
                [
                    'returns the url unchanged when there is nothing to add',
                    posthogURL + '?a=1#frag',
                    {},
                    true,
                    posthogURL + '?a=1#frag',
                ],
                [
                    'does not add an undefined param',
                    posthogURL + '?a=1',
                    { compression: undefined },
                    true,
                    posthogURL + '?a=1',
                ],
            ])(
                '%s',
                (_name: string, url: string, params: Record<string, any>, replace: boolean, expectedUrl: string) => {
                    const newUrl = extendURLParams(url, params, replace)
                    expect(newUrl).toEqual(expectedUrl)
                }
            )
        })

        describe('body encoding', () => {
            beforeEach(() => {
                transport = 'XHR'
            })

            it('should send application/json if no compression is set', () => {
                request(
                    createRequest({
                        url: 'https://any.posthog-instance.com/',
                        method: 'POST',
                        data: { foo: 'bar' },
                    })
                )
                expect(mockedXHR.send.mock.calls[0][0]).toMatchInlineSnapshot(`"{"foo":"bar"}"`)
                expect(mockedXHR.setRequestHeader).toHaveBeenCalledWith('Content-Type', 'application/json')
            })

            it('should base64 compress data if set', () => {
                request(
                    createRequest({
                        url: 'https://any.posthog-instance.com/',
                        method: 'POST',
                        compression: Compression.Base64,
                        data: { foo: 'bar' },
                    })
                )
                expect(mockedXHR.send.mock.calls[0][0]).toMatchInlineSnapshot(`"data=eyJmb28iOiJiYXIifQ%3D%3D"`)
                expect(mockedXHR.setRequestHeader).toHaveBeenCalledWith(
                    'Content-Type',
                    'application/x-www-form-urlencoded'
                )
            })

            it('should gzip compress data if set', async () => {
                request(
                    createRequest({
                        url: 'https://any.posthog-instance.com/',
                        method: 'POST',
                        compression: Compression.GZipJS,
                        data: { foo: 'bar' },
                    })
                )
                expect(mockedXHR.send).toHaveBeenCalledTimes(1)
                expect(mockedXHR.send.mock.calls[0][0]).toBeInstanceOf(ArrayBuffer)
                const bytes = new Uint8Array(mockedXHR.send.mock.calls[0][0] as ArrayBuffer)
                expect(JSON.parse(gunzipSync(bytes).toString('utf8'))).toEqual({ foo: 'bar' })
                expect(mockedXHR.setRequestHeader).toHaveBeenCalledWith('Content-Type', 'text/plain')
            })

            it.each(['name', 'message', 'stack'] as const)(
                'sends the full batch when an additional Error has an unreadable %s',
                (detail) => {
                    const error = Object.assign(new Error('additional'), { code: 'E_TEST' })
                    error.stack = 'safe stack'
                    const expected: Record<string, unknown> = {
                        name: error.name,
                        message: error.message,
                        stack: error.stack,
                        code: error.code,
                    }
                    delete expected[detail]
                    Object.defineProperty(error, detail, {
                        enumerable: false,
                        get() {
                            throw new Error(`unreadable ${detail}`)
                        },
                    })

                    request(
                        createRequest({
                            method: 'POST',
                            data: [
                                { event: '$exception', properties: { error, kept: true } },
                                { event: 'sibling event', properties: { kept: true } },
                            ],
                        })
                    )

                    expect(mockedXHR.send).toHaveBeenCalledTimes(1)
                    expect(JSON.parse(requireStringBody(mockedXHR.send.mock.calls[0][0]))).toEqual([
                        { event: '$exception', properties: { error: expected, kept: true } },
                        { event: 'sibling event', properties: { kept: true } },
                    ])
                    expect(mockCallback).not.toHaveBeenCalled()
                }
            )

            it('sends sibling events when a circular Error uses the existing safe fallback', () => {
                const error = new Error('circular error')
                Object.assign(error, { self: error })

                request(
                    createRequest({
                        method: 'POST',
                        data: [{ event: '$exception', properties: { error } }, { event: 'sibling event' }],
                    })
                )

                expect(mockedXHR.send).toHaveBeenCalledTimes(1)
                expect(JSON.parse(requireStringBody(mockedXHR.send.mock.calls[0][0]))).toEqual([
                    {
                        event: '$exception',
                        properties: { error: { name: error.name, message: error.message, stack: error.stack } },
                    },
                    { event: 'sibling event' },
                ])
            })

            it('converts bigint properties to string without throwing', () => {
                request(
                    createRequest({
                        url: 'https://any.posthog-instance.com/',
                        method: 'POST',
                        compression: Compression.Base64,
                        data: { foo: BigInt('999999999999999999999') },
                    })
                )
                expect(mockedXHR.send.mock.calls[0][0]).toMatchInlineSnapshot(
                    `"data=eyJmb28iOiI5OTk5OTk5OTk5OTk5OTk5OTk5OTkifQ%3D%3D"`
                )
                expect(mockedXHR.setRequestHeader).toHaveBeenCalledWith(
                    'Content-Type',
                    'application/x-www-form-urlencoded'
                )
            })

            it('does not throw on circular references and serializes them as [Circular]', () => {
                const circular: any = { foo: 'bar' }
                circular.self = circular
                request(
                    createRequest({
                        url: 'https://any.posthog-instance.com/',
                        method: 'POST',
                        data: circular,
                    })
                )
                expect(mockedXHR.send.mock.calls[0][0]).toMatchInlineSnapshot(`"{"foo":"bar","self":"[Circular]"}"`)
            })

            it('does not throw when a property is a circular DOM node (e.g. a React fiber back-reference)', () => {
                // Mimics a DOM element that retains a React fiber which points back at the element —
                // exactly what makes plain JSON.stringify throw "Converting circular structure to JSON".
                const el: any = { tagName: 'A', nodeType: 1 }
                el.__reactFiber = { stateNode: el }
                expect(() =>
                    request(
                        createRequest({
                            url: 'https://any.posthog-instance.com/',
                            method: 'POST',
                            data: { $el: el },
                        })
                    )
                ).not.toThrow()
                expect(mockedXHR.send).toHaveBeenCalledTimes(1)
            })

            it('keeps shared-but-acyclic references while replacing only true cycles', () => {
                const shared = { n: 1 }
                const data: any = { a: shared, b: shared }
                data.self = data // the only real cycle
                request(
                    createRequest({
                        url: 'https://any.posthog-instance.com/',
                        method: 'POST',
                        data,
                    })
                )
                const body = JSON.parse(mockedXHR.send.mock.calls[0][0] as string)
                expect(body.a).toEqual({ n: 1 })
                expect(body.b).toEqual({ n: 1 })
                expect(body.self).toBe('[Circular]')
            })
        })

        describe('sendBeacon', () => {
            beforeEach(() => {
                transport = 'sendBeacon'
            })

            it('posts uncompressed data as bare base64 text/plain so the content type stays CORS-simple', async () => {
                request(
                    createRequest({
                        url: 'https://any.posthog-instance.com/',
                        method: 'POST',
                        data: [{ event: 'first' }, { event: 'second' }],
                        timestampMode: 'capture-body',
                    })
                )

                expect(mockedNavigator?.sendBeacon).toHaveBeenCalledWith(
                    'https://any.posthog-instance.com/?compression=base64',
                    expect.any(Blob)
                )
                const blob = mockedNavigator?.sendBeacon.mock.calls[0][1] as Blob
                expect(blob.type).toBe('text/plain')

                const result = await readBlobAsText(blob)

                expect(JSON.parse(Buffer.from(result, 'base64').toString())).toEqual({
                    api_key: undefined,
                    batch: [{ event: 'first' }, { event: 'second' }],
                    sent_at: '2023-11-14T22:13:20.000Z',
                })
            })

            it('should respect base64 compression', async () => {
                request(
                    createRequest({
                        url: 'https://any.posthog-instance.com/',
                        method: 'POST',
                        compression: Compression.Base64,
                        data: { foo: 'bar' },
                    })
                )

                expect(mockedNavigator?.sendBeacon).toHaveBeenCalledWith(
                    'https://any.posthog-instance.com/?compression=base64',
                    expect.any(Blob)
                )
                const blob = mockedNavigator?.sendBeacon.mock.calls[0][1] as Blob
                expect(blob.type).toBe('text/plain')

                const result = await readBlobAsText(blob)

                expect(result).toMatchInlineSnapshot(`"eyJmb28iOiJiYXIifQ=="`)
            })

            it('keeps the form-urlencoded shape for base64 requests on other transports', () => {
                request(
                    createRequest({
                        url: 'https://any.posthog-instance.com/',
                        method: 'POST',
                        transport: 'fetch',
                        compression: Compression.Base64,
                        data: { foo: 'bar' },
                    })
                )

                expect(mockedNavigator?.sendBeacon).not.toHaveBeenCalled()
                expect(mockedFetch).toHaveBeenCalledWith(
                    'https://any.posthog-instance.com/?compression=base64',
                    expect.objectContaining({ body: 'data=eyJmb28iOiJiYXIifQ%3D%3D' })
                )
                expect((mockedFetch.mock.calls[0][1].headers as Headers).get('Content-Type')).toBe(
                    'application/x-www-form-urlencoded'
                )
            })

            it('should respect gzip compression', async () => {
                request(
                    createRequest({
                        url: 'https://any.posthog-instance.com/',
                        method: 'POST',
                        compression: Compression.GZipJS,
                        data: { foo: 'bar' },
                    })
                )

                expect(mockedNavigator?.sendBeacon).toHaveBeenCalledWith(
                    'https://any.posthog-instance.com/',
                    expect.any(Blob)
                )
                const blob = mockedNavigator?.sendBeacon.mock.calls[0][1] as Blob
                expect(blob.type).toBe('text/plain')
                vi.useRealTimers()
                const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
                    const reader = new FileReader()
                    reader.onload = () => resolve(reader.result as ArrayBuffer)
                    reader.onerror = () => reject(reader.error)
                    reader.readAsArrayBuffer(blob)
                })
                expect(JSON.parse(gunzipSync(new Uint8Array(bytes)).toString('utf8'))).toEqual({ foo: 'bar' })
            })

            it('falls back to bare base64 text/plain if gzip encoding throws before the beacon send', async () => {
                const gzipSpy = vi.spyOn(fflate, 'gzipSync').mockImplementation(() => {
                    throw new Error('gzip failed')
                })

                try {
                    request(
                        createRequest({
                            url: 'https://any.posthog-instance.com/',
                            method: 'POST',
                            compression: Compression.GZipJS,
                            data: { foo: 'bar' },
                        })
                    )

                    expect(mockedNavigator?.sendBeacon).toHaveBeenCalledTimes(1)
                    expect(mockedNavigator?.sendBeacon.mock.calls[0][0]).toContain('compression=base64')
                    const blob = mockedNavigator?.sendBeacon.mock.calls[0][1] as Blob
                    expect(blob.type).toBe('text/plain')
                    expect(await readBlobAsText(blob)).toBe('eyJmb28iOiJiYXIifQ==')
                } finally {
                    gzipSpy.mockRestore()
                }
            })

            describe('quota rejection (sendBeacon returns false)', () => {
                const bigEvent = (i: number) => ({
                    event: 'big',
                    i,
                    payload: 'x'.repeat(8 * 1024),
                    properties: { token: 'testtoken' },
                })
                let warnSpy: VitestSpyInstance

                beforeEach(() => {
                    warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {})
                    mockedFetch.mockImplementation(() => Promise.resolve(new Response('{}', { status: 200 })))
                })

                afterEach(() => {
                    warnSpy.mockRestore()
                })

                it('splits a rejected sent_at body envelope in half and re-sends each piece', async () => {
                    mockedNavigator!.sendBeacon.mockReturnValueOnce(false).mockReturnValue(true)

                    request(
                        createRequest({
                            method: 'POST',
                            data: [bigEvent(1), bigEvent(2), bigEvent(3), bigEvent(4)],
                            timestampMode: 'capture-body',
                        })
                    )

                    expect(mockedNavigator?.sendBeacon).toHaveBeenCalledTimes(3)
                    const [full, firstHalf, secondHalf] = mockedNavigator!.sendBeacon.mock.calls.map(
                        (c) => (c[1] as Blob).size
                    )
                    expect(firstHalf).toBeLessThan(full)
                    expect(secondHalf).toBeLessThan(full)

                    const splitBodies = await Promise.all(
                        mockedNavigator!.sendBeacon.mock.calls.slice(1).map(async (call) => {
                            const text = await readBlobAsText(call[1] as Blob)
                            return JSON.parse(Buffer.from(text, 'base64').toString())
                        })
                    )
                    expect(splitBodies).toEqual([
                        {
                            api_key: 'testtoken',
                            batch: [bigEvent(1), bigEvent(2)],
                            sent_at: '2023-11-14T22:13:20.000Z',
                        },
                        {
                            api_key: 'testtoken',
                            batch: [bigEvent(3), bigEvent(4)],
                            sent_at: '2023-11-14T22:13:20.000Z',
                        },
                    ])
                    expect(mockedFetch).not.toHaveBeenCalled()
                })

                it('adds sent_at to each split recording request body', async () => {
                    mockedNavigator!.sendBeacon.mockReturnValueOnce(false).mockReturnValue(true)

                    request(
                        createRequest({
                            method: 'POST',
                            data: [bigEvent(1), bigEvent(2), bigEvent(3), bigEvent(4)],
                            timestampMode: 'body',
                        })
                    )

                    const splitBodies = await Promise.all(
                        mockedNavigator!.sendBeacon.mock.calls.slice(1).map(async (call) => {
                            const text = await readBlobAsText(call[1] as Blob)
                            return JSON.parse(Buffer.from(text, 'base64').toString())
                        })
                    )
                    expect(splitBodies).toEqual([
                        [
                            { ...bigEvent(1), sent_at: '2023-11-14T22:13:20.000Z' },
                            { ...bigEvent(2), sent_at: '2023-11-14T22:13:20.000Z' },
                        ],
                        [
                            { ...bigEvent(3), sent_at: '2023-11-14T22:13:20.000Z' },
                            { ...bigEvent(4), sent_at: '2023-11-14T22:13:20.000Z' },
                        ],
                    ])
                    expect(mockedFetch).not.toHaveBeenCalled()
                })

                it('splits recursively and falls back to fetch for single events that still do not fit', () => {
                    mockedNavigator!.sendBeacon.mockReturnValue(false)

                    request(
                        createRequest({
                            method: 'POST',
                            data: [bigEvent(1), bigEvent(2), bigEvent(3), bigEvent(4)],
                        })
                    )

                    // 1 full + 2 halves + 4 singles
                    expect(mockedNavigator?.sendBeacon).toHaveBeenCalledTimes(7)
                    expect(mockedFetch).toHaveBeenCalledTimes(4)
                    expect(warnSpy).toHaveBeenCalledTimes(4)
                    for (const call of mockedFetch.mock.calls) {
                        expect(call[1].keepalive).toBe(false)
                        expect(call[1].referrer).toBe(`${window.location.origin}/`)
                        expect(call[0]).toContain('compression=base64')
                        expect((call[1].headers as Headers).get('Content-Type')).toBe('text/plain')
                        expect(JSON.parse(Buffer.from(call[1].body as string, 'base64').toString())).toHaveLength(1)
                    }
                })

                it('does not split a rejected small batch, the quota is already exhausted', () => {
                    mockedNavigator!.sendBeacon.mockReturnValue(false)

                    request(
                        createRequest({
                            method: 'POST',
                            data: [
                                { event: 'small', i: 1 },
                                { event: 'small', i: 2 },
                            ],
                        })
                    )

                    expect(mockedNavigator?.sendBeacon).toHaveBeenCalledTimes(1)
                    expect(mockedFetch).toHaveBeenCalledTimes(1)
                    expect(mockedFetch.mock.calls[0][1].keepalive).toBe(false)
                    expect(mockedFetch.mock.calls[0][1].referrer).toBe(`${window.location.origin}/`)
                })
            })

            it('warns instead of throwing when the beacon call itself throws', () => {
                const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {})
                mockedNavigator!.sendBeacon.mockImplementation(() => {
                    throw new Error('boom')
                })

                try {
                    expect(() => request(createRequest({ method: 'POST', data: { foo: 'bar' } }))).not.toThrow()
                    expect(warnSpy).toHaveBeenCalledWith('Beacon send failed', expect.any(Error))
                } finally {
                    warnSpy.mockRestore()
                }
            })

            it('should not call sendBeacon when body is undefined', () => {
                request(
                    createRequest({
                        url: 'https://any.posthog-instance.com/',
                        method: 'POST',
                        data: undefined,
                    })
                )

                expect(mockedNavigator?.sendBeacon).not.toHaveBeenCalled()
            })

            it.each([
                // Every content type here must be CORS-simple: a preflight cannot complete while
                // the page unloads, so a preflighted beacon (e.g. application/json) is silently
                // dropped by the browser on cross-origin hosts and its events are lost.
                ['no compression', undefined, 'text/plain'],
                ['base64 compression', Compression.Base64, 'text/plain'],
                ['gzip compression', Compression.GZipJS, 'text/plain'],
            ])(
                'always sends a Blob with correct Content-Type for %s',
                (_name: string, compression: Compression | undefined, expectedContentType: string) => {
                    request(
                        createRequest({
                            url: 'https://any.posthog-instance.com/',
                            method: 'POST',
                            compression,
                            data: { event: 'test' },
                        })
                    )

                    expect(mockedNavigator?.sendBeacon).toHaveBeenCalledTimes(1)
                    const body = mockedNavigator?.sendBeacon.mock.calls[0][1]

                    // The body must always be a Blob so the browser sets the Content-Type header.
                    // Sending a raw ArrayBuffer (as happened before the fix in #3297) causes the
                    // browser to omit Content-Type, which breaks proxies/WAFs/CDNs that require it.
                    expect(body).toBeInstanceOf(Blob)
                    expect((body as Blob).type).toBe(expectedContentType)
                }
            )
        })
    })

    describe('native async gzip retry flow', () => {
        let isolatedRequestModule: any
        let isolatedCompression: typeof Compression
        let mockedIsolatedFetch: VitestMock
        let mockedIsolatedGzipCompress: VitestMock

        beforeEach(async () => {
            vi.resetModules()
            vi.clearAllMocks()
            vi.useFakeTimers()
            vi.setSystemTime(now)

            mockedIsolatedFetch = vi.fn(() =>
                Promise.resolve({
                    status: 200,
                    text: () => Promise.resolve('{ "a": 1 }'),
                })
            )
            mockedIsolatedGzipCompress = vi.fn()

            vi.doMock('@posthog/browser-common/utils/globals', async (importOriginal) => ({
                ...(await importOriginal<typeof import('@posthog/browser-common/utils/globals')>()),
                fetch: mockedIsolatedFetch,
                XMLHttpRequest: vi.fn(),
                navigator: {
                    sendBeacon: vi.fn(),
                },
                CompressionStream: vi.fn(),
            }))

            vi.doMock('@posthog/core', async (importOriginal) => ({
                ...(await importOriginal<typeof import('@posthog/core')>()),
                gzipCompress: mockedIsolatedGzipCompress,
                isNativeAsyncGzipError: (error: unknown) =>
                    error &&
                    typeof error === 'object' &&
                    'name' in error &&
                    (error.name === 'NotReadableError' || error.name === 'NativeGzipValidationError'),
            }))

            isolatedRequestModule = await import('../request')
            isolatedCompression = (await import('../types')).Compression
        })

        it.each([true, false, undefined])('respects preferSyncCompression: %p before starting fetch', async (sync) => {
            mockedIsolatedGzipCompress.mockReturnValue(new Promise(() => {}))
            const data = { event: 'test event', properties: { token: 'testtoken' } }

            isolatedRequestModule.request({
                url: 'https://any.posthog-instance.com/e/',
                data,
                method: 'POST',
                transport: 'fetch',
                compression: isolatedCompression.GZipJS,
                preferSyncCompression: sync,
            })

            if (sync) {
                expect(mockedIsolatedGzipCompress).not.toHaveBeenCalled()
                expect(mockedIsolatedFetch).toHaveBeenCalledTimes(1)
                const options = mockedIsolatedFetch.mock.calls[0][1]
                expect(options.keepalive).toBe(true)
                expect(options.headers.get('Content-Type')).toBe('text/plain')
                expect(JSON.parse(fflate.strFromU8(fflate.gunzipSync(new Uint8Array(options.body))))).toEqual(data)
            } else {
                expect(mockedIsolatedGzipCompress).toHaveBeenCalledTimes(1)
                expect(mockedIsolatedFetch).not.toHaveBeenCalled()
            }

            await flushPromises()
        })

        it.each([false, true])('reports transport errors with preferSyncCompression: %p', async (sync) => {
            // A patched global can throw before _fetch reaches its own try/catch.
            // Both compression paths must report the failure instead of throwing.
            const networkError = new TypeError('Failed to fetch')
            const OriginalHeaders = globalThis.Headers
            // @ts-expect-error simulating a third-party monkey-patch of the global constructor
            globalThis.Headers = function () {
                throw networkError
            }
            mockedIsolatedGzipCompress.mockResolvedValueOnce({
                arrayBuffer: () => Promise.resolve(new Uint8Array([0x1f, 0x8b]).buffer),
            })

            const unhandledRejections: unknown[] = []
            const onUnhandledRejection = (reason: unknown) => unhandledRejections.push(reason)
            process.on('unhandledRejection', onUnhandledRejection)

            const callback = vi.fn()
            try {
                isolatedRequestModule.request({
                    url: 'https://any.posthog-instance.com',
                    data: { foo: 'bar' },
                    headers: {},
                    callback,
                    transport: 'fetch',
                    method: 'POST',
                    compression: isolatedCompression.GZipJS,
                    preferSyncCompression: sync,
                })

                await flushPromises()
            } finally {
                process.off('unhandledRejection', onUnhandledRejection)
                globalThis.Headers = OriginalHeaders
            }

            expect(unhandledRejections).toEqual([])
            expect(mockedIsolatedFetch).not.toHaveBeenCalled()
            expect(callback).toHaveBeenCalledWith({ statusCode: 0, error: networkError })
        })

        it('retries uncompressed without dropping the capture envelope after NotReadableError', async () => {
            mockedIsolatedGzipCompress.mockRejectedValueOnce({ name: 'NotReadableError' })
            const event = { event: 'test event', properties: { token: 'testtoken' } }

            isolatedRequestModule.request({
                url: 'https://any.posthog-instance.com/e/',
                data: event,
                headers: {},
                callback: vi.fn(),
                transport: 'fetch',
                method: 'POST',
                compression: isolatedCompression.GZipJS,
                timestampMode: 'capture-body',
            })

            await flushPromises()

            expect(mockedIsolatedGzipCompress).toHaveBeenCalledTimes(1)
            expect(mockedIsolatedFetch).toHaveBeenCalledTimes(1)
            expect(mockedIsolatedFetch.mock.calls[0][0]).toBe('https://any.posthog-instance.com/e/')
            expect(JSON.parse(mockedIsolatedFetch.mock.calls[0][1].body)).toEqual({
                api_key: 'testtoken',
                batch: [event],
                sent_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
            })

            mockedIsolatedFetch.mockClear()

            isolatedRequestModule.request({
                url: 'https://any.posthog-instance.com',
                data: { foo: 'baz' },
                headers: {},
                callback: vi.fn(),
                transport: 'fetch',
                method: 'POST',
                compression: isolatedCompression.GZipJS,
            })

            await flushPromises()

            expect(mockedIsolatedGzipCompress).toHaveBeenCalledTimes(1)
            expect(mockedIsolatedFetch).toHaveBeenCalledTimes(1)
            expect(mockedIsolatedFetch.mock.calls[0][0]).toBe('https://any.posthog-instance.com')
            expect(mockedIsolatedFetch.mock.calls[0][1].body).toBeInstanceOf(ArrayBuffer)
            expect(
                JSON.parse(gunzipSync(new Uint8Array(mockedIsolatedFetch.mock.calls[0][1].body)).toString('utf8'))
            ).toEqual({ foo: 'baz' })
        })

        it('falls back to fflate and disables native async gzip after invalid native gzip output', async () => {
            mockedIsolatedGzipCompress.mockRejectedValueOnce({ name: 'NativeGzipValidationError' })

            isolatedRequestModule.request({
                url: 'https://any.posthog-instance.com',
                data: { foo: 'bar' },
                headers: {},
                callback: vi.fn(),
                transport: 'fetch',
                method: 'POST',
                compression: isolatedCompression.GZipJS,
            })

            await flushPromises()

            expect(mockedIsolatedGzipCompress).toHaveBeenCalledTimes(1)
            expect(mockedIsolatedFetch).toHaveBeenCalledTimes(1)
            expect(mockedIsolatedFetch.mock.calls[0][0]).toBe('https://any.posthog-instance.com')
            expect(mockedIsolatedFetch.mock.calls[0][1].body).toBeInstanceOf(ArrayBuffer)
            expect(
                JSON.parse(gunzipSync(new Uint8Array(mockedIsolatedFetch.mock.calls[0][1].body)).toString('utf8'))
            ).toEqual({ foo: 'bar' })

            mockedIsolatedFetch.mockClear()

            isolatedRequestModule.request({
                url: 'https://any.posthog-instance.com',
                data: { foo: 'baz' },
                headers: {},
                callback: vi.fn(),
                transport: 'fetch',
                method: 'POST',
                compression: isolatedCompression.GZipJS,
            })

            await flushPromises()

            expect(mockedIsolatedGzipCompress).toHaveBeenCalledTimes(1)
            expect(mockedIsolatedFetch).toHaveBeenCalledTimes(1)
            expect(mockedIsolatedFetch.mock.calls[0][0]).toBe('https://any.posthog-instance.com')
            expect(mockedIsolatedFetch.mock.calls[0][1].body).toBeInstanceOf(ArrayBuffer)
            expect(
                JSON.parse(gunzipSync(new Uint8Array(mockedIsolatedFetch.mock.calls[0][1].body)).toString('utf8'))
            ).toEqual({ foo: 'baz' })
        })

        it('falls back to JSON if native async gzip resolves a non-gzip body before sending', async () => {
            mockedIsolatedGzipCompress.mockResolvedValueOnce({
                arrayBuffer: () => Promise.resolve(invalidGzipBody()),
            })

            isolatedRequestModule.request({
                url: 'https://any.posthog-instance.com',
                data: { foo: 'bar' },
                headers: {},
                callback: vi.fn(),
                transport: 'fetch',
                method: 'POST',
                compression: isolatedCompression.GZipJS,
            })

            await flushPromises()

            expect(mockedIsolatedGzipCompress).toHaveBeenCalledTimes(1)
            expect(mockedIsolatedFetch).toHaveBeenCalledTimes(1)
            expect(mockedIsolatedFetch.mock.calls[0][0]).toBe('https://any.posthog-instance.com')
            expect(mockedIsolatedFetch.mock.calls[0][1].body).toBe('{"foo":"bar"}')
        })

        it('starts with native async gzip enabled in a fresh module instance', async () => {
            mockedIsolatedGzipCompress.mockResolvedValueOnce({
                arrayBuffer: () => Promise.resolve(new Uint8Array([0x1f, 0x8b]).buffer),
            })

            isolatedRequestModule.request({
                url: 'https://any.posthog-instance.com',
                data: { foo: 'baz' },
                headers: {},
                callback: vi.fn(),
                transport: 'fetch',
                method: 'POST',
                compression: isolatedCompression.GZipJS,
            })

            await flushPromises()

            expect(mockedIsolatedGzipCompress).toHaveBeenCalledTimes(1)
            expect(mockedIsolatedFetch).toHaveBeenCalledTimes(1)
            expect(mockedIsolatedFetch.mock.calls[0][0]).toBe('https://any.posthog-instance.com')
            expect(mockedIsolatedFetch.mock.calls[0][1].body).toBeInstanceOf(ArrayBuffer)
        })
    })
})
