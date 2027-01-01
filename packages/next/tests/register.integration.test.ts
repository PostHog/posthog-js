// @vitest-environment node
vi.mock('server-only', () => ({}))
vi.mock('next/headers.js', () => ({
    cookies: vi.fn(async () => ({ get: () => undefined })),
    headers: vi.fn(async () => new Headers()),
}))
vi.mock('../src/client/ClientPostHogProvider.js', () => ({
    PostHogClientBoundary: ({
        projectToken,
        clientOptions,
        children,
    }: {
        projectToken: string
        clientOptions: Record<string, unknown>
        children: unknown
    }) => ({ type: 'PostHogClientBoundary', props: { projectToken, clientOptions, children } }),
}))

import { isFunction } from '@posthog/core'
import { cookies } from 'next/headers.js'
import type { PostHog, PostHogOptions } from 'posthog-node'
import { PostHogProvider } from '../src/app/PostHogProvider'
import { clearNodeClientCache, getOrCreateNodeClient } from '../src/server/clientCache.node'
import { createPostHog } from '../src/server/createPostHog'
import { createOnRequestError, onRequestError } from '../src/server/onRequestError'
import { registerPostHog } from '../src/server/register'
import { getServerSidePostHog } from '../src/pages/getServerSidePostHog'

const CACHE_KEY = Symbol.for('posthog-nextjs.node-client-cache')
const AUTOCAPTURE_STATE_KEY = Symbol.for('posthog-node.exception-autocapture.v1')

const nodeCache = (
    globalThis as typeof globalThis & {
        [CACHE_KEY]?: Map<string, Promise<PostHog> | PostHog>
    }
)[CACHE_KEY]

type AutocaptureGlobalState = {
    listeners?: { remove: () => void }
}

function isPostHogErrorListener(listener: unknown): boolean {
    return isFunction(listener) && (listener as { _posthogErrorHandler?: boolean })._posthogErrorHandler === true
}

function resetExceptionAutocaptureState(): void {
    const holder = globalThis as typeof globalThis & {
        [AUTOCAPTURE_STATE_KEY]?: AutocaptureGlobalState
    }
    holder[AUTOCAPTURE_STATE_KEY]?.listeners?.remove()
    delete holder[AUTOCAPTURE_STATE_KEY]
}

function createRecordingFetch(): {
    fetch: NonNullable<PostHogOptions['fetch']>
    calls: Array<{ url: string; body?: string }>
} {
    const calls: Array<{ url: string; body?: string }> = []
    const fetch: NonNullable<PostHogOptions['fetch']> = async (url, options) => {
        calls.push({ url: String(url), body: typeof options?.body === 'string' ? options.body : undefined })
        return {
            status: 200,
            text: async () => '{"results":{}}',
            json: async () => ({ results: {} }),
        }
    }
    return { fetch, calls }
}

async function shutdownAndClearNodeCache(): Promise<void> {
    if (nodeCache) {
        const entries = Array.from(nodeCache.values())
        clearNodeClientCache()
        for (const entry of entries) {
            const client = await Promise.resolve(entry).catch(() => undefined)
            await client?.shutdown()
        }
    } else {
        clearNodeClientCache()
    }
    resetExceptionAutocaptureState()
}

describe('Next.js registerPostHog integration with shared node client cache', () => {
    const originalEnv = process.env

    beforeEach(async () => {
        vi.clearAllMocks()
        await shutdownAndClearNodeCache()
        ;(cookies as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({ get: () => undefined })
        process.env = { ...originalEnv }
        process.env.NEXT_RUNTIME = 'nodejs'
        delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN
        delete process.env.NEXT_PUBLIC_POSTHOG_KEY
        delete process.env.NEXT_PUBLIC_POSTHOG_HOST
    })

    afterEach(async () => {
        await shutdownAndClearNodeCache()
    })

    afterAll(() => {
        process.env = originalEnv
    })

    it('shares the cached client initialized by registerPostHog with onRequestError and createPostHog', async () => {
        const projectToken = 'phc_register_shared_test'
        const host = 'https://register-shared.posthog.test'
        const { fetch } = createRecordingFetch()
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)

        try {
            await registerPostHog({
                projectToken,
                host,
                serverOptions: { fetch, disableCompression: true },
            })

            expect(process.listeners('uncaughtException').some(isPostHogErrorListener)).toBe(true)

            const cachedClient = await getOrCreateNodeClient(projectToken)
            expect(cachedClient.options.enableExceptionAutocapture).toBe(true)
            expect(errorSpy).not.toHaveBeenCalled()

            // Repeated equivalent registerPostHog reuses the same client without error.
            await registerPostHog({
                projectToken,
                host: `${host}/`,
                serverOptions: { fetch, disableCompression: true },
            })
            expect(errorSpy).not.toHaveBeenCalled()

            // onRequestError reuses the same cached client without error.
            const captureExceptionSpy = vi.spyOn(cachedClient, 'captureExceptionImmediate').mockResolvedValue(undefined)
            const errorHandler = createOnRequestError({ projectToken })
            await errorHandler(
                new Error('request failed'),
                { method: 'GET', path: '/test', headers: {} },
                { routeType: 'route' }
            )
            expect(captureExceptionSpy).toHaveBeenCalledTimes(1)
            expect(errorSpy).not.toHaveBeenCalled()

            // createPostHog().getPostHog() reuses the same cached client without error.
            const captureSpy = vi.spyOn(cachedClient, 'capture').mockImplementation(() => undefined)
            const { getPostHog } = createPostHog({ projectToken })
            const scoped = await getPostHog()
            scoped.capture({ event: 'server_event', distinctId: 'user_1' })
            expect(captureSpy).toHaveBeenCalledTimes(1)
            expect(errorSpy).not.toHaveBeenCalled()
        } finally {
            errorSpy.mockRestore()
        }

        await shutdownAndClearNodeCache()
        expect(process.listeners('uncaughtException').some(isPostHogErrorListener)).toBe(false)
    })

    it('installs _posthogErrorHandler listeners and captures unhandledRejection via mock fetch', async () => {
        const projectToken = 'phc_register_listener_test'
        const host = 'https://register-listener.posthog.test'
        const { fetch, calls: fetchCalls } = createRecordingFetch()

        const existingHostListeners = process
            .listeners('unhandledRejection')
            .filter((listener) => !isPostHogErrorListener(listener))
        const tempHostListener = (): void => undefined

        try {
            process.on('unhandledRejection', tempHostListener)
            for (const listener of existingHostListeners) {
                process.removeListener('unhandledRejection', listener)
            }

            await registerPostHog({
                projectToken,
                host,
                serverOptions: { fetch, disableCompression: true, flushAt: 1 },
            })

            const listeners = process.listeners('unhandledRejection').filter(isPostHogErrorListener)
            expect(listeners.length).toBeGreaterThanOrEqual(1)

            const unhandledError = new Error('unhandled background failure')
            process.emit('unhandledRejection', unhandledError, Promise.resolve())

            await vi.waitFor(() => {
                const batchBodies = fetchCalls
                    .filter(
                        (call) =>
                            (call.url.includes('/i/v1/analytics/events') || call.url.includes('/batch/')) && call.body
                    )
                    .map((call) => JSON.parse(call.body as string) as { batch?: Array<Record<string, unknown>> })
                const exceptionEvents = batchBodies.flatMap((payload) =>
                    (payload.batch ?? []).filter((event) => event.event === '$exception')
                )
                expect(exceptionEvents).toHaveLength(1)
                expect(JSON.stringify(exceptionEvents[0])).toContain('unhandled background failure')
            })
        } finally {
            process.removeListener('unhandledRejection', tempHostListener)
            for (const listener of existingHostListeners) {
                process.on('unhandledRejection', listener)
            }
        }
    })

    it('runs a registered beforeSend hook on real outbound payloads across createPostHog and onRequestError', async () => {
        const projectToken = 'phc_real_redaction'
        const host = 'https://redaction.posthog.test'
        const { fetch, calls } = createRecordingFetch()
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)

        const redactSecret = (event: { properties?: Record<string, unknown> } | null) => {
            if (!event) {
                return null
            }
            const nextProperties = { ...event.properties }
            delete nextProperties.secret
            return { ...event, properties: { ...nextProperties, redacted: true } }
        }

        try {
            await registerPostHog({
                projectToken,
                host,
                serverOptions: {
                    fetch,
                    disableCompression: true,
                    flushAt: 1,
                    beforeSend: redactSecret,
                    enableExceptionAutocapture: false,
                },
            })

            // App Router getter emits redacted payload through the single shared client.
            const { getPostHog } = createPostHog({ projectToken })
            const scoped = await getPostHog()
            await scoped.captureImmediate({
                event: 'checkout_completed',
                distinctId: 'user_redact',
                properties: { secret: 'top-secret-password', plan: 'pro' },
            })

            // Request error handler also runs the registered beforeSend on exception payloads.
            const errorHandler = createOnRequestError({ projectToken })
            await errorHandler(
                new Error('boom'),
                { method: 'POST', path: '/checkout', headers: {} },
                { routeType: 'route' }
            )

            expect(nodeCache?.size).toBe(1)
            expect(errorSpy).not.toHaveBeenCalled()

            const events = calls
                .filter((call) => call.body)
                .flatMap(
                    (call) =>
                        (
                            JSON.parse(call.body as string) as {
                                batch?: Array<{ event?: string; properties?: Record<string, unknown> }>
                            }
                        ).batch ?? []
                )
            const checkoutEvent = events.find((e) => e.event === 'checkout_completed')
            const exceptionEvent = events.find((e) => e.event === '$exception')

            expect(checkoutEvent).toBeDefined()
            expect(checkoutEvent?.properties?.redacted).toBe(true)
            expect(checkoutEvent?.properties?.plan).toBe('pro')
            expect(checkoutEvent?.properties).not.toHaveProperty('secret')

            expect(exceptionEvent).toBeDefined()
            expect(exceptionEvent?.properties?.redacted).toBe(true)
        } finally {
            errorSpy.mockRestore()
        }
    })

    it('routes all callers to the first client host regardless of trailing slash, omitted host, or conflicting explicit host', async () => {
        const projectToken = 'phc_host_routing'
        const euHost = 'https://eu.routing.posthog.test'
        const usHost = 'https://us.routing.posthog.test'
        const { fetch, calls } = createRecordingFetch()
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)

        try {
            await registerPostHog({
                projectToken,
                host: `${euHost}/`,
                serverOptions: { fetch, disableCompression: true, flushAt: 1, enableExceptionAutocapture: false },
            })

            // Bare caller (omits host) routes to EU without error.
            const bare = await createPostHog({ projectToken }).getPostHog()
            await bare.captureImmediate({ event: 'bare_event', distinctId: 'u1' })
            expect(errorSpy).not.toHaveBeenCalled()

            // Equivalent host spelling routes to EU without error.
            const equiv = await createPostHog({ projectToken, options: { host: euHost } }).getPostHog()
            await equiv.captureImmediate({ event: 'equiv_event', distinctId: 'u1' })
            expect(errorSpy).not.toHaveBeenCalled()

            // Conflicting explicit host reuses EU client and logs console.error.
            const conflict = await createPostHog({ projectToken, options: { host: usHost } }).getPostHog()
            await conflict.captureImmediate({ event: 'conflict_event', distinctId: 'u1' })

            expect(nodeCache?.size).toBe(1)
            expect(errorSpy).toHaveBeenCalledTimes(1)
            const msg = String(errorSpy.mock.calls[0]?.[0] ?? '')
            expect(msg).toContain('initialized by registerPostHog')
            expect(msg).toContain('from createPostHog')
            expect(msg).toContain('host')
            expect(calls.every((call) => call.url.startsWith(`${euHost}/`))).toBe(true)
            expect(calls.some((call) => call.url.startsWith(`${usHost}/`))).toBe(false)
        } finally {
            errorSpy.mockRestore()
        }
    })

    it('emits console.error naming both callers in the migration scenario (bare registerPostHog + downstream beforeSend)', async () => {
        const projectToken = 'phc_migration_diag'
        const host = 'https://migration.posthog.test'
        const { fetch, calls } = createRecordingFetch()
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)

        try {
            process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = projectToken
            process.env.NEXT_PUBLIC_POSTHOG_HOST = host

            await registerPostHog({
                serverOptions: { fetch, disableCompression: true, flushAt: 1, enableExceptionAutocapture: false },
            })

            const scrubCredentials = (event: { properties?: Record<string, unknown> } | null) => event
            const { getPostHog } = createPostHog({
                options: { beforeSend: scrubCredentials, personalApiKey: 'phx_must_not_log' },
            })
            const client = await getPostHog()
            await client.captureImmediate({ event: 'login_failed', distinctId: 'user_1' })

            expect(nodeCache?.size).toBe(1)
            expect(errorSpy).toHaveBeenCalledTimes(1)
            const msg = String(errorSpy.mock.calls[0]?.[0] ?? '')
            expect(msg).toContain('initialized by registerPostHog')
            expect(msg).toContain('from createPostHog')
            expect(msg).toContain('beforeSend, personalApiKey')
            expect(msg).not.toContain('phx_must_not_log')
            expect(calls.some((call) => (call.body ?? '').includes('login_failed'))).toBe(true)
        } finally {
            errorSpy.mockRestore()
        }
    })

    it('falls back to the sole registered project across createPostHog (with cookies), getServerSidePostHog, onRequestError, and PostHogProvider', async () => {
        const projectToken = 'phc_sole_registered_e2e'
        const host = 'https://sole.posthog.test'
        const { fetch, calls } = createRecordingFetch()
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

        try {
            // No env vars set; only registerPostHog supplies token and host.
            await registerPostHog({
                projectToken,
                host,
                serverOptions: {
                    fetch,
                    disableCompression: true,
                    flushAt: 1,
                    personalApiKey: 'phx_server_only_secret',
                    enableExceptionAutocapture: false,
                },
            })

            // Cookie lookup uses the sole registered project token.
            const cookieName = `ph_${projectToken}_posthog`
            const cookiePayload = JSON.stringify({ distinct_id: 'cookie_user_42' })
            ;(cookies as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
                get: (name: string) => (name === cookieName ? { value: cookiePayload } : undefined),
            })

            const appClient = await createPostHog().getPostHog()
            await appClient.captureImmediate({ event: 'sole_app_event' })
            expect(calls.some((c) => (c.body ?? '').includes('cookie_user_42'))).toBe(true)

            // Pages Router getter resolves the same sole registered client and cookie.
            const pagesClient = await getServerSidePostHog({
                req: { headers: { cookie: `${cookieName}=${encodeURIComponent(cookiePayload)}` } },
            } as never)
            await pagesClient.captureImmediate({ event: 'sole_pages_event' })
            expect(calls.some((c) => (c.body ?? '').includes('sole_pages_event'))).toBe(true)

            // Bare onRequestError resolves the sole registered client.
            await onRequestError(new Error('sole request error'), { method: 'GET', path: '/sole', headers: {} }, {})
            expect(calls.some((c) => (c.body ?? '').includes('sole request error'))).toBe(true)

            // PostHogProvider resolves the sole registered phc_ token and host without forwarding serverOptions.
            const rendered = (await PostHogProvider({ children: 'child' })) as unknown as {
                props: { projectToken: string; clientOptions: Record<string, unknown> }
            }
            expect(rendered.props.projectToken).toBe(projectToken)
            expect(rendered.props.clientOptions.api_host).toBe(host)
            expect(JSON.stringify(rendered.props.clientOptions)).not.toContain('phx_server_only_secret')

            // Explicit clientOptions.api_host still takes precedence over registered server host,
            // and ui_host derives from the registered server host when api_host is a relative proxy path.
            const proxied = (await PostHogProvider({
                children: 'child',
                clientOptions: { api_host: '/ingest' },
            })) as unknown as {
                props: { projectToken: string; clientOptions: Record<string, unknown> }
            }
            expect(proxied.props.projectToken).toBe(projectToken)
            expect(proxied.props.clientOptions.api_host).toBe('/ingest')
            expect(proxied.props.clientOptions.ui_host).toBe(host)

            expect(nodeCache?.size).toBe(1)
            expect(errorSpy).not.toHaveBeenCalled()
            expect(warnSpy).not.toHaveBeenCalled()
        } finally {
            errorSpy.mockRestore()
            warnSpy.mockRestore()
        }
    })

    it('keeps NEXT_PUBLIC_POSTHOG_HOST ahead of registered server host in PostHogProvider and falls back to registered host when unset or relative', async () => {
        const { fetch } = createRecordingFetch()
        process.env.NEXT_PUBLIC_POSTHOG_HOST = 'https://us.i.posthog.com'

        await registerPostHog({
            projectToken: 'phc_split_host',
            host: 'http://posthog.internal:8000',
            serverOptions: { fetch, enableExceptionAutocapture: false },
        })

        // Absolute NEXT_PUBLIC_POSTHOG_HOST stays ahead of a server-only registered host.
        const direct = (await PostHogProvider({
            projectToken: 'phc_split_host',
            children: 'child',
        })) as unknown as { props: { clientOptions: Record<string, unknown> } }
        expect(direct.props.clientOptions.api_host).toBe('https://us.i.posthog.com')

        // Reverse-proxy api_host derives ui_host from absolute NEXT_PUBLIC_POSTHOG_HOST instead of leaking the internal server host.
        const proxied = (await PostHogProvider({
            projectToken: 'phc_split_host',
            clientOptions: { api_host: '/ingest' },
            children: 'child',
        })) as unknown as { props: { clientOptions: Record<string, unknown> } }
        expect(proxied.props.clientOptions.api_host).toBe('/ingest')
        expect(proxied.props.clientOptions.ui_host).toBe('https://us.posthog.com')

        // Relative NEXT_PUBLIC_POSTHOG_HOST ('/ingest') keeps the proxy path and derives ui_host from the registered host.
        await registerPostHog({
            projectToken: 'phc_eu_proxy',
            host: 'https://eu.i.posthog.com',
            serverOptions: { fetch, enableExceptionAutocapture: false },
        })
        process.env.NEXT_PUBLIC_POSTHOG_HOST = '/ingest'
        const envProxied = (await PostHogProvider({
            projectToken: 'phc_eu_proxy',
            children: 'child',
        })) as unknown as { props: { clientOptions: Record<string, unknown> } }
        expect(envProxied.props.clientOptions.api_host).toBe('/ingest')
        expect(envProxied.props.clientOptions.ui_host).toBe('https://eu.posthog.com')

        // When NEXT_PUBLIC_POSTHOG_HOST is unset, PostHogProvider falls back to the registered host.
        delete process.env.NEXT_PUBLIC_POSTHOG_HOST
        const fallback = (await PostHogProvider({
            projectToken: 'phc_eu_proxy',
            children: 'child',
        })) as unknown as { props: { clientOptions: Record<string, unknown> } }
        expect(fallback.props.clientOptions.api_host).toBe('https://eu.i.posthog.com')
    })

    it('rejects credential-bearing registered server hosts from PostHogProvider browser props without logging credentials', async () => {
        const { fetch } = createRecordingFetch()
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const secretHost = 'https://svc_user:s3cr3t_pass@analytics.example.com'

        try {
            await registerPostHog({
                projectToken: 'phc_cred_host',
                host: secretHost,
                serverOptions: { fetch, enableExceptionAutocapture: false },
            })

            const rendered = (await PostHogProvider({
                projectToken: 'phc_cred_host',
                children: 'child',
            })) as unknown as { props: { clientOptions: Record<string, unknown> } }

            expect(rendered.props.clientOptions.api_host).toBe('https://us.i.posthog.com')
            expect(JSON.stringify(rendered.props.clientOptions)).not.toContain('svc_user')
            expect(JSON.stringify(rendered.props.clientOptions)).not.toContain('s3cr3t_pass')
            expect(warnSpy).toHaveBeenCalledTimes(1)
            expect(String(warnSpy.mock.calls[0][0])).not.toContain('svc_user')
            expect(String(warnSpy.mock.calls[0][0])).not.toContain('s3cr3t_pass')

            // When an explicit browser host or reverse proxy is set, no warning is logged and credentials stay out of ui_host.
            warnSpy.mockClear()
            const proxied = (await PostHogProvider({
                projectToken: 'phc_cred_host',
                clientOptions: { api_host: '/ingest' },
                children: 'child',
            })) as unknown as { props: { clientOptions: Record<string, unknown> } }

            expect(proxied.props.clientOptions.api_host).toBe('/ingest')
            expect(proxied.props.clientOptions.ui_host).toBeUndefined()
            expect(JSON.stringify(proxied.props.clientOptions)).not.toContain('s3cr3t_pass')
            expect(warnSpy).not.toHaveBeenCalled()
        } finally {
            warnSpy.mockRestore()
        }
    })

    it('strips URL hashes in bare onRequestError even when a lazy client with disableCaptureUrlHashes is still initializing', async () => {
        process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = 'phc_cold_start_hash_race'
        const { fetch, calls } = createRecordingFetch()

        const configuredHandler = createOnRequestError({
            serverOptions: {
                host: 'https://race.posthog.test',
                fetch,
                disableCompression: true,
                flushAt: 1,
                disableCaptureUrlHashes: true,
            },
        })

        await Promise.all([
            configuredHandler(
                new Error('err 1'),
                { method: 'GET', path: '/first?a=1#token1', headers: { host: 'app.example.com' } },
                { routeType: 'route' }
            ),
            onRequestError(
                new Error('err 2'),
                { method: 'GET', path: '/second?b=2#access_token=secret', headers: { host: 'app.example.com' } },
                { routeType: 'route' }
            ),
        ])

        const exceptionEvents = calls
            .filter((c) => c.body)
            .flatMap(
                (c) =>
                    (
                        JSON.parse(c.body as string) as {
                            batch?: Array<{ event?: string; properties?: Record<string, unknown> }>
                        }
                    ).batch ?? []
            )
            .filter((e) => e.event === '$exception')

        expect(exceptionEvents).toHaveLength(2)
        for (const event of exceptionEvents) {
            expect(String(event.properties?.$pathname ?? '')).not.toContain('#')
            expect(String(event.properties?.$current_url ?? '')).not.toContain('#')
        }
    })

    it('does not log a self-conflict error on initial registerPostHog when canonical and deprecated aliases both appear', async () => {
        const { fetch } = createRecordingFetch()
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)

        try {
            await registerPostHog({
                projectToken: 'phc_alias_self_check',
                host: 'https://alias.posthog.test',
                serverOptions: {
                    fetch,
                    enableExceptionAutocapture: false,
                    disableCaptureUrlHashes: false,
                    disable_capture_url_hashes: true,
                },
            })

            expect(errorSpy).not.toHaveBeenCalled()
        } finally {
            errorSpy.mockRestore()
        }
    })

    it('honors disableCaptureUrlHashes configured via registerPostHog in bare onRequestError and ignores conflicting downstream values', async () => {
        const projectToken = 'phc_hash_strip_registered'
        const host = 'https://hash-strip.posthog.test'
        const { fetch, calls } = createRecordingFetch()
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)

        try {
            await registerPostHog({
                projectToken,
                host,
                serverOptions: {
                    fetch,
                    disableCompression: true,
                    flushAt: 1,
                    enableExceptionAutocapture: false,
                    disableCaptureUrlHashes: true,
                },
            })

            await onRequestError(
                new Error('auth callback failed'),
                {
                    method: 'GET',
                    path: '/callback?code=1#access_token=secret123',
                    headers: { host: 'app.example.com' },
                },
                { routeType: 'route', routePath: '/callback' }
            )

            // Conflicting downstream disableCaptureUrlHashes: false is ignored and logged.
            const legacyHandler = createOnRequestError({
                projectToken,
                serverOptions: { disableCaptureUrlHashes: false },
            })
            await legacyHandler(
                new Error('second callback failed'),
                { method: 'GET', path: '/second?code=2#secret_fragment', headers: { host: 'app.example.com' } },
                { routeType: 'route', routePath: '/second' }
            )

            const exceptionEvents = calls
                .filter((c) => c.body)
                .flatMap(
                    (c) =>
                        (
                            JSON.parse(c.body as string) as {
                                batch?: Array<{ event?: string; properties?: Record<string, unknown> }>
                            }
                        ).batch ?? []
                )
                .filter((e) => e.event === '$exception')

            expect(exceptionEvents).toHaveLength(2)
            expect(exceptionEvents[0]?.properties?.$pathname).toBe('/callback')
            expect(exceptionEvents[0]?.properties?.$request_path).toBe('/callback')
            expect(exceptionEvents[0]?.properties?.$current_url).toBe('https://app.example.com/callback')
            expect(exceptionEvents[1]?.properties?.$pathname).toBe('/second')
            expect(exceptionEvents[1]?.properties?.$current_url).toBe('https://app.example.com/second')

            expect(errorSpy).toHaveBeenCalledTimes(1)
            expect(String(errorSpy.mock.calls[0]?.[0] ?? '')).toContain('disableCaptureUrlHashes')
        } finally {
            errorSpy.mockRestore()
        }
    })

    it('deduplicates the missing-enableExceptionAutocapture error on repeated late registerPostHog calls and does not error when late registerPostHog sets false', async () => {
        const { fetch } = createRecordingFetch()
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)

        try {
            // Case A: lazy client followed by late registerPostHog with enableExceptionAutocapture: false -> no error
            await getOrCreateNodeClient('phc_late_false', { fetch }, { callerLabel: 'createPostHog' })
            await registerPostHog({
                projectToken: 'phc_late_false',
                serverOptions: { fetch, enableExceptionAutocapture: false },
            })
            expect(errorSpy).not.toHaveBeenCalled()

            // Case B: lazy client followed by repeated late registerPostHog with default true -> logged once
            await getOrCreateNodeClient('phc_late_true', { fetch }, { callerLabel: 'createPostHog' })
            await registerPostHog({ projectToken: 'phc_late_true', serverOptions: { fetch } })
            await registerPostHog({ projectToken: 'phc_late_true', serverOptions: { fetch } })
            expect(errorSpy).toHaveBeenCalledTimes(1)
            expect(String(errorSpy.mock.calls[0]?.[0] ?? '')).toContain(
                'already initialized without enableExceptionAutocapture'
            )
        } finally {
            errorSpy.mockRestore()
        }
    })

    it('blocks a secret key registered on the server from being passed to the browser by PostHogProvider', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const { fetch } = createRecordingFetch()

        try {
            await registerPostHog({
                projectToken: 'phx_secret_not_for_browser',
                host: 'https://secret-guard.posthog.test',
                serverOptions: { fetch, enableExceptionAutocapture: false },
            })

            const rendered = (await PostHogProvider({ children: 'safe-children' })) as unknown as {
                props: { children: string }
            }
            expect(rendered.props.children).toBe('safe-children')
            expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('which is a secret key'))
        } finally {
            warnSpy.mockRestore()
        }
    })

    it('keeps distinct registered projects isolated and warns on bare lookup when multiple projects are registered', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const { fetch: fetchA, calls: callsA } = createRecordingFetch()
        const { fetch: fetchB, calls: callsB } = createRecordingFetch()

        try {
            await registerPostHog({
                projectToken: 'phc_project_a',
                host: 'https://a.posthog.test',
                serverOptions: {
                    fetch: fetchA,
                    disableCompression: true,
                    flushAt: 1,
                    enableExceptionAutocapture: false,
                },
            })
            await registerPostHog({
                projectToken: 'phc_project_b',
                host: 'https://b.posthog.test',
                serverOptions: {
                    fetch: fetchB,
                    disableCompression: true,
                    flushAt: 1,
                    enableExceptionAutocapture: false,
                },
            })

            const clientA = await createPostHog({ projectToken: 'phc_project_a' }).getPostHog()
            const clientB = await createPostHog({ projectToken: 'phc_project_b' }).getPostHog()
            await clientA.captureImmediate({ event: 'event_a', distinctId: 'user_a' })
            await clientB.captureImmediate({ event: 'event_b', distinctId: 'user_b' })

            expect(callsA.some((c) => (c.body ?? '').includes('event_a'))).toBe(true)
            expect(callsA.some((c) => (c.body ?? '').includes('event_b'))).toBe(false)
            expect(callsB.some((c) => (c.body ?? '').includes('event_b'))).toBe(true)
            expect(callsB.some((c) => (c.body ?? '').includes('event_a'))).toBe(false)

            // Bare lookup with multiple projects warns instead of picking arbitrarily.
            await onRequestError(new Error('ambiguous'), { headers: {} }, {})
            expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Multiple PostHog projects are registered'))
        } finally {
            warnSpy.mockRestore()
        }
    })
})
