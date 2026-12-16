import { createPosthogInstance } from './helpers/posthog-instance'
import { uuidv7 } from '@posthog/browser-common/utils/uuidv7'
import { PostHog } from '../posthog-core'
import { request } from '../request'

vi.mock('../request', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../request')>()),
    request: vi.fn(),
}))

// Guards the `fireCallbackOnDrop` opt-in on `_send_request`. The two early
// returns (client not loaded, server rate limit) drop a request without ever
// calling its callback. The logs pipeline opts in so a drop surfaces as a
// retry instead of a stalled flush; every other caller must keep the existing
// silent-drop behavior.
describe('_send_request fireCallbackOnDrop', () => {
    let posthog: PostHog

    beforeEach(async () => {
        // No initial pageview: it is captured on a timer, and the "client not loaded" case below
        // would then make that deferred capture warn about an uninitialized client.
        posthog = await createPosthogInstance(uuidv7(), { capture_pageview: false })
    })

    describe('server rate limited', () => {
        beforeEach(() => {
            posthog.rateLimiter.serverLimits = { logs: new Date().getTime() + 60_000 }
        })

        it('does NOT call the callback for callers that did not opt in', () => {
            const callback = vi.fn()

            posthog._send_request({ url: 'https://example.com', batchKey: 'logs', callback })

            expect(callback).not.toHaveBeenCalled()
        })

        it('calls the callback with a 429 when the caller opted in', () => {
            const callback = vi.fn()

            posthog._send_request({ url: 'https://example.com', batchKey: 'logs', fireCallbackOnDrop: true, callback })

            expect(callback).toHaveBeenCalledTimes(1)
            expect(callback).toHaveBeenCalledWith({ statusCode: 429 })
        })
    })

    describe('client not loaded', () => {
        beforeEach(() => {
            ;(posthog as any).__loaded = false
        })

        it('does NOT call the callback for callers that did not opt in', () => {
            const callback = vi.fn()

            posthog._send_request({ url: 'https://example.com', batchKey: 'logs', callback })

            expect(callback).not.toHaveBeenCalled()
        })

        it('calls the callback with a 0 when the caller opted in', () => {
            const callback = vi.fn()

            posthog._send_request({ url: 'https://example.com', batchKey: 'logs', fireCallbackOnDrop: true, callback })

            expect(callback).toHaveBeenCalledTimes(1)
            expect(callback).toHaveBeenCalledWith({ statusCode: 0 })
        })
    })
})

describe('_send_request onDispatch', () => {
    let posthog: PostHog

    beforeEach(async () => {
        posthog = await createPosthogInstance(uuidv7(), { capture_pageview: false })
        vi.mocked(request).mockClear()
    })

    it('calls onDispatch once, before the transport sends the request', () => {
        const onDispatch = vi.fn()

        posthog._send_request({ url: 'https://example.com', onDispatch })

        expect(onDispatch).toHaveBeenCalledTimes(1)
        expect(request).toHaveBeenCalledTimes(1)
        expect(onDispatch.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(request).mock.invocationCallOrder[0])
    })

    it.each([
        [
            'the client is not loaded',
            (posthog: PostHog) => {
                ;(posthog as any).__loaded = false
            },
        ],
        [
            'the server rate limits the request',
            (posthog: PostHog) => {
                posthog.rateLimiter.serverLimits = { events: new Date().getTime() + 60_000 }
            },
        ],
    ])('does not call onDispatch when %s', (_name, drop) => {
        drop(posthog)
        const onDispatch = vi.fn()
        const callback = vi.fn()

        posthog._send_request({ url: 'https://example.com', fireCallbackOnDrop: true, onDispatch, callback })

        expect(callback).toHaveBeenCalledTimes(1)
        expect(onDispatch).not.toHaveBeenCalled()
        expect(request).not.toHaveBeenCalled()
    })
})

describe('_send_request on_request_error', () => {
    let posthog: PostHog
    let onRequestError: ReturnType<typeof vi.fn>

    const respondWith = (response: { statusCode: number; text?: string; error?: unknown }) =>
        vi.mocked(request).mockImplementation(((_options: any, callback: any) => callback(response)) as any)

    beforeEach(async () => {
        posthog = await createPosthogInstance(uuidv7(), { capture_pageview: false })
        onRequestError = vi.fn()
        posthog.config.on_request_error = onRequestError
        vi.mocked(request).mockReset()
    })

    it('is called when the request gets no HTTP response, such as an ad blocker or network failure', () => {
        const error = new TypeError('Failed to fetch')
        respondWith({ statusCode: 0, error })
        const callback = vi.fn()

        posthog._send_request({ url: 'https://example.com/flags/', callback })

        expect(onRequestError).toHaveBeenCalledTimes(1)
        expect(onRequestError).toHaveBeenCalledWith({ statusCode: 0, error })
        expect(callback).toHaveBeenCalledWith({ statusCode: 0, error })
    })

    it('is called once for each failed attempt', () => {
        respondWith({ statusCode: 0, error: new TypeError('Failed to fetch') })

        posthog._send_request({ url: 'https://example.com/flags/' })
        posthog._send_request({ url: 'https://example.com/flags/' })

        expect(onRequestError).toHaveBeenCalledTimes(2)
    })

    it('is still called for HTTP errors', () => {
        respondWith({ statusCode: 500, text: 'oops' })

        posthog._send_request({ url: 'https://example.com/flags/' })

        expect(onRequestError).toHaveBeenCalledWith({ statusCode: 500, text: 'oops' })
    })

    it('is not called for a successful request', () => {
        respondWith({ statusCode: 200, text: '{}' })

        posthog._send_request({ url: 'https://example.com/flags/' })

        expect(onRequestError).not.toHaveBeenCalled()
    })

    it('is not called when a request is dropped before it is sent', () => {
        ;(posthog as any).__loaded = false
        const callback = vi.fn()

        posthog._send_request({ url: 'https://example.com/flags/', fireCallbackOnDrop: true, callback })

        expect(callback).toHaveBeenCalledWith({ statusCode: 0 })
        expect(onRequestError).not.toHaveBeenCalled()
    })
})
