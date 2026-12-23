import { afterEach, describe, expect, it, vi } from 'vitest'
import { sendRequest, withOriginReferrer, type RequestRuntime } from '../src/platform/request'
import { createPostHog } from '../src/composition/npm/core'
import type { BrowserFetch } from '../src/core/types'

const runtime = (fetch: BrowserFetch): RequestRuntime => [
    {
        api: 'https://api.example.com/posthog',
        flags: 'https://flags.example.com/proxy',
        assets: 'https://assets.example.com/static-proxy',
        ui: 'https://example.com',
    },
    'ph_test',
    fetch,
    undefined,
    { remaining: 52_428 },
]

const abortableFetch = () =>
    vi.fn<Parameters<BrowserFetch>, ReturnType<BrowserFetch>>(async (_, init) => {
        const signal = init?.signal
        return new Promise<Response>((_, reject) => {
            if (signal?.aborted) {
                reject(signal.reason)
            } else {
                // oxlint-disable-next-line posthog-js/no-add-event-listener
                signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
            }
        })
    })

afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
})

describe('request referrers', () => {
    const send = (
        location: { origin: string } | undefined,
        origin: string | undefined,
        init?: RequestInit,
        document?: { domain: string }
    ) => {
        vi.stubGlobal('location', location)
        vi.stubGlobal('origin', origin)
        vi.stubGlobal('document', document)
        const fetch = vi.fn<Parameters<BrowserFetch>, ReturnType<BrowserFetch>>(async () => new Response('{}'))
        void withOriginReferrer(fetch)('https://api.example.com', init)
        return fetch.mock.calls[0]![1]
    }

    it('sends only the page origin and leaves the policy to the page', () => {
        const page = 'https://example.com'
        expect(send({ origin: page }, page, { method: 'POST' }, { domain: 'example.com' })).toEqual({
            method: 'POST',
            referrer: `${page}/`,
        })
    })

    it('still sends the page origin when a document shadows globalThis.origin', () => {
        const page = 'https://example.com'
        expect(send({ origin: page }, 'LHR', undefined, { domain: 'example.com' })).toEqual({
            referrer: `${page}/`,
        })
    })

    it.each([
        ['a srcdoc frame', { origin: 'null' }, 'https://example.com', { domain: 'example.com' }],
        ['a sandboxed frame', { origin: 'https://example.com' }, 'null', { domain: '' }],
        ['a sandboxed worker-like context', { origin: 'https://example.com' }, 'null', undefined],
        ['a data: document', { origin: 'null' }, 'null', { domain: '' }],
        ['no document', undefined, undefined, undefined],
    ])('suppresses the referrer for %s', (_, location, origin, document) => {
        expect(send(location, origin, undefined, document)).toEqual({ referrer: '' })
    })

    it('falls back to an empty referrer when reading location throws', () => {
        vi.stubGlobal('location', {
            get origin() {
                throw new Error('blocked')
            },
        })
        const fetch = vi.fn<Parameters<BrowserFetch>, ReturnType<BrowserFetch>>(async () => new Response('{}'))
        void withOriginReferrer(fetch)('https://api.example.com', { method: 'POST' })
        expect(fetch.mock.calls[0]![1]).toEqual({ method: 'POST', referrer: '' })
    })

    it('applies to a custom fetch passed to the client', async () => {
        vi.stubGlobal('location', { origin: 'https://example.com' })
        vi.stubGlobal('origin', 'https://example.com')
        const fetch = vi.fn<Parameters<BrowserFetch>, ReturnType<BrowserFetch>>(async () => new Response('{}'))
        const posthog = await createPostHog({
            projectToken: 'ph_test',
            storage: false,
            navigator: false,
            capturePageview: false,
            fetch,
        })
        try {
            posthog.capture('event')
            await posthog.flush()
            expect(fetch).toHaveBeenCalled()
            for (const [, init] of fetch.mock.calls) expect(init).toMatchObject({ referrer: 'https://example.com/' })
        } finally {
            await posthog.dispose()
        }
    })
})

describe('control-plane requests', () => {
    it.each([
        [undefined, 'https://api.example.com/posthog'],
        ['api', 'https://api.example.com/posthog'],
        ['flags', 'https://flags.example.com/proxy'],
        ['assets', 'https://assets.example.com/static-proxy'],
    ] as const)('preserves the base path for target %s', async (target, host) => {
        const fetch = vi.fn<Parameters<BrowserFetch>, ReturnType<BrowserFetch>>(async () => new Response('{}'))
        await sendRequest(runtime(fetch), '/endpoint', target ? { target } : {})
        expect(String(fetch.mock.calls[0]?.[0])).toBe(`${host}/endpoint?token=ph_test`)
    })

    it.each([false, true])('times out with an external signal: %s', async (external) => {
        vi.useFakeTimers()
        const controller = new AbortController()
        const fetch = abortableFetch()
        const result = sendRequest(
            runtime(fetch),
            '/endpoint',
            { timeoutMs: 5 },
            undefined,
            external ? controller.signal : undefined
        )
        await vi.advanceTimersByTimeAsync(5)
        await expect(result).resolves.toMatchObject({ statusCode: 0 })
        expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
        expect(controller.signal.aborted).toBe(false)
        expect(vi.getTimerCount()).toBe(0)
    })

    it.each([false, true])('honors an external signal already aborted: %s', async (alreadyAborted) => {
        vi.useFakeTimers()
        const controller = new AbortController()
        const reason = new Error('cancelled')
        if (alreadyAborted) controller.abort(reason)
        const fetch = abortableFetch()
        const remove = vi.spyOn(controller.signal, 'removeEventListener')
        const result = sendRequest(runtime(fetch), '/endpoint', { timeoutMs: 100 }, undefined, controller.signal)
        if (!alreadyAborted) controller.abort(reason)
        await expect(result).resolves.toMatchObject({ statusCode: 0, error: reason })
        expect(remove).toHaveBeenCalledWith('abort', expect.any(Function))
        expect(vi.getTimerCount()).toBe(0)
    })

    it.each([undefined, 0])('does not schedule a timeout for %s', async (timeoutMs) => {
        vi.useFakeTimers()
        const controller = new AbortController()
        const result = sendRequest(
            runtime(abortableFetch()),
            '/endpoint',
            timeoutMs === undefined ? {} : { timeoutMs },
            undefined,
            controller.signal
        )
        expect(vi.getTimerCount()).toBe(0)
        controller.abort()
        await expect(result).resolves.toMatchObject({ statusCode: 0 })
    })

    it.each([false, true])('cleans up after fetch failure: %s', async (fails) => {
        vi.useFakeTimers()
        const controller = new AbortController()
        const remove = vi.spyOn(controller.signal, 'removeEventListener')
        const fetch = vi.fn<Parameters<BrowserFetch>, ReturnType<BrowserFetch>>(async () => {
            if (fails) throw new Error('network error')
            return new Response('{}')
        })
        await sendRequest(runtime(fetch), '/endpoint', { timeoutMs: 100 }, undefined, controller.signal)
        expect(remove).toHaveBeenCalledWith('abort', expect.any(Function))
        expect(vi.getTimerCount()).toBe(0)
        controller.abort()
        expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(false)
    })

    it('retains external cancellation when AbortController is unavailable', async () => {
        const controller = new AbortController()
        vi.stubGlobal('AbortController', undefined)
        const fetch = abortableFetch()
        const result = sendRequest(runtime(fetch), '/endpoint', { timeoutMs: 5 }, undefined, controller.signal)
        controller.abort()
        await expect(result).resolves.toMatchObject({ statusCode: 0 })
        expect(fetch.mock.calls[0]?.[1]?.signal).toBe(controller.signal)
    })
})
