// @vitest-environment node
vi.mock('server-only', () => ({}))

import { gunzipSync } from 'node:zlib'
import { resetNodeClientCache } from '../src/server/clientCache.node'
import { getServerPostHog, registerPostHog, shutdownPostHog } from '../src/server-entry'

interface CapturedRequest {
    url: string
    body: Record<string, unknown>
}

function createFakeFetch() {
    const requests: CapturedRequest[] = []
    const fetchMock = vi.fn(async (url: string, init?: { body?: unknown; headers?: Record<string, string> }) => {
        let rawBody = ''
        if (typeof init?.body === 'string') {
            rawBody = init.body
        } else if (init?.body instanceof Uint8Array || Buffer.isBuffer(init?.body)) {
            const bytes = Buffer.from(init.body)
            const encoding = init.headers?.['Content-Encoding'] ?? init.headers?.['content-encoding']
            rawBody = encoding === 'gzip' ? gunzipSync(bytes).toString('utf8') : bytes.toString('utf8')
        }
        const parsed = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {}
        requests.push({ url, body: parsed })
        return {
            status: 200,
            text: async () => JSON.stringify({ status: 1 }),
            json: async () => ({ status: 1 }),
            headers: { get: () => null },
        }
    })
    return { fetchMock, requests }
}

describe('@posthog/next/server integration with real posthog-node', () => {
    const originalEnv = process.env

    beforeEach(async () => {
        await resetNodeClientCache()
        process.env = { ...originalEnv }
        process.env.NEXT_RUNTIME = 'nodejs'
        process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = 'phc_integration_token'
        delete process.env.NEXT_PUBLIC_POSTHOG_HOST
    })

    afterEach(async () => {
        await resetNodeClientCache()
    })

    afterAll(() => {
        process.env = originalEnv
    })

    it('captures and flushes real events, blocks client.shutdown(), drains via shutdownPostHog(), and retains registerPostHog options across recreation', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const { fetchMock, requests } = createFakeFetch()

        try {
            await registerPostHog({
                host: 'https://integration.test.posthog.com',
                serverOptions: {
                    fetch: fetchMock as never,
                    flushAt: 20,
                    flushInterval: 60_000,
                    enableExceptionAutocapture: false,
                },
            })

            const posthog = await getServerPostHog()

            // Guarded shutdown() on the client proxy must NOT shut down the real posthog-node client.
            await posthog.shutdown()
            expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('shutdownPostHog()'))

            posthog.capture({ distinctId: 'cron_user', event: 'cron_finished', properties: { ok: true } })
            await posthog.flush()

            expect(requests).toHaveLength(1)
            expect(requests[0].url).toContain('https://integration.test.posthog.com')
            const firstBatch = requests[0].body.batch as Array<{ event: string; distinct_id: string }>
            expect(firstBatch).toEqual(
                expect.arrayContaining([expect.objectContaining({ event: 'cron_finished', distinct_id: 'cron_user' })])
            )

            // Queue another event and drain it via shutdownPostHog().
            posthog.capture({ distinctId: 'cli_user', event: 'backfill_complete' })
            await shutdownPostHog()

            expect(requests).toHaveLength(2)
            const secondBatch = requests[1].body.batch as Array<{ event: string; distinct_id: string }>
            expect(secondBatch).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({ event: 'backfill_complete', distinct_id: 'cli_user' }),
                ])
            )

            // After shutdownPostHog(), a bare getServerPostHog() recreates a fresh client
            // using the retained registerPostHog options (same custom host and fetch).
            const freshClient = await getServerPostHog()
            freshClient.capture({ distinctId: 'fresh_user', event: 'after_recreate' })
            await freshClient.flush()

            expect(requests).toHaveLength(3)
            expect(requests[2].url).toContain('https://integration.test.posthog.com')
            const thirdBatch = requests[2].body.batch as Array<{ event: string; distinct_id: string }>
            expect(thirdBatch).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({ event: 'after_recreate', distinct_id: 'fresh_user' }),
                ])
            )
        } finally {
            warnSpy.mockRestore()
        }
    })

    it('inherits beforeSend and host from registerPostHog() when getServerPostHog() is called bare (including sole-project fallback)', async () => {
        delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN
        const { fetchMock, requests } = createFakeFetch()
        const scrubBeforeSend = vi.fn((event) => {
            if (event?.properties) {
                delete event.properties.secret
            }
            return event
        })

        await registerPostHog({
            projectToken: 'phc_sole_server_entry',
            host: 'https://register-share.test.posthog.com',
            serverOptions: {
                fetch: fetchMock as never,
                flushAt: 20,
                flushInterval: 60_000,
                enableExceptionAutocapture: false,
                beforeSend: scrubBeforeSend,
            },
        })

        const posthog = await getServerPostHog()
        posthog.capture({
            distinctId: 'worker_1',
            event: 'job_processed',
            properties: { secret: 'redact-me', publicFlag: true },
        })
        await posthog.flush()

        expect(scrubBeforeSend).toHaveBeenCalledTimes(1)
        expect(requests).toHaveLength(1)
        expect(requests[0].url).toContain('https://register-share.test.posthog.com')
        const batch = requests[0].body.batch as Array<{ event: string; properties: Record<string, unknown> }>
        expect(batch[0].event).toBe('job_processed')
        expect(batch[0].properties.publicFlag).toBe(true)
        expect(batch[0].properties.secret).toBeUndefined()
    })
})
