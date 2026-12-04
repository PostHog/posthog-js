// @vitest-environment node
vi.mock('server-only', () => ({}))
vi.mock('next/headers.js', () => ({
    cookies: vi.fn(async () => ({ get: () => undefined })),
    headers: vi.fn(async () => new Headers()),
}))

import { isFunction } from '@posthog/core'
import type { PostHog, PostHogOptions } from 'posthog-node'
import { getOrCreateNodeClient } from '../src/server/clientCache.node'
import { createPostHog } from '../src/server/createPostHog'
import { createOnRequestError } from '../src/server/onRequestError'
import { createRegister, register, registerPostHog } from '../src/server/register'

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

function createMockFetch(): NonNullable<PostHogOptions['fetch']> {
    return async () => ({
        status: 200,
        text: async () => '{"results":{}}',
        json: async () => ({ results: {} }),
    })
}

async function cleanupCachedClient(projectToken: string, host: string): Promise<void> {
    const baseKey = `${projectToken}:${host}`
    if (nodeCache) {
        const matchingKeys = Array.from(nodeCache.keys()).filter(
            (key) => key === baseKey || key.startsWith(`${baseKey}\0`)
        )
        for (const key of matchingKeys) {
            const cached = nodeCache.get(key)
            nodeCache.delete(key)
            if (cached) {
                const client = await Promise.resolve(cached).catch(() => undefined)
                await client?.shutdown()
            }
        }
    }
    resetExceptionAutocaptureState()
}

describe('Next.js register integration with shared node client cache', () => {
    const originalEnv = process.env

    beforeEach(() => {
        vi.clearAllMocks()
        process.env = { ...originalEnv }
        process.env.NEXT_RUNTIME = 'nodejs'
        delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN
        delete process.env.NEXT_PUBLIC_POSTHOG_KEY
        delete process.env.NEXT_PUBLIC_POSTHOG_HOST
    })

    afterEach(() => {
        resetExceptionAutocaptureState()
    })

    afterAll(() => {
        process.env = originalEnv
    })

    it('shares the cached client initialized by register() with onRequestError and createPostHog', async () => {
        const projectToken = 'phc_register_shared_test'
        const host = 'https://register-shared.posthog.test'
        const fetch = createMockFetch()
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

        try {
            const registerHook = createRegister({
                projectToken,
                host,
                serverOptions: { fetch, disableCompression: true },
            })
            await registerHook()

            expect(process.listeners('uncaughtException').some(isPostHogErrorListener)).toBe(true)

            const cachedClient = await getOrCreateNodeClient(projectToken, { host })
            expect(cachedClient.options.enableExceptionAutocapture).toBe(true)
            expect(warnSpy).not.toHaveBeenCalled()

            // Repeated register() reuses the same client without warning.
            await registerHook()
            expect(warnSpy).not.toHaveBeenCalled()

            // onRequestError reuses the same cached client without warning.
            const captureExceptionSpy = vi.spyOn(cachedClient, 'captureExceptionImmediate').mockResolvedValue(undefined)
            const onRequestError = createOnRequestError({ projectToken, host })
            const error = new Error('request failed')
            await onRequestError(error, { method: 'GET', path: '/test', headers: {} }, { routeType: 'route' })
            expect(captureExceptionSpy).toHaveBeenCalledTimes(1)
            expect(warnSpy).not.toHaveBeenCalled()

            // createPostHog().getPostHog() reuses the same cached client without warning.
            const captureSpy = vi.spyOn(cachedClient, 'capture').mockImplementation(() => undefined)
            const { getPostHog } = createPostHog({ projectToken, options: { host } })
            const scoped = await getPostHog()
            scoped.capture({ event: 'server_event', distinctId: 'user_1' })
            expect(captureSpy).toHaveBeenCalledTimes(1)
            expect(warnSpy).not.toHaveBeenCalled()
        } finally {
            warnSpy.mockRestore()
            await cleanupCachedClient(projectToken, host)
        }

        expect(process.listeners('uncaughtException').some(isPostHogErrorListener)).toBe(false)
    })

    it('installs _posthogErrorHandler listeners and captures unhandledRejection via mock fetch', async () => {
        const projectToken = 'phc_register_listener_test'
        const host = 'https://register-listener.posthog.test'
        const fetchCalls: Array<{ url: string; body?: string }> = []
        const fetch: NonNullable<PostHogOptions['fetch']> = async (url, options) => {
            fetchCalls.push({ url: String(url), body: typeof options?.body === 'string' ? options.body : undefined })
            return {
                status: 200,
                text: async () => '{"results":{}}',
                json: async () => ({ results: {} }),
            }
        }

        const existingHostListeners = process
            .listeners('unhandledRejection')
            .filter((listener) => !isPostHogErrorListener(listener))
        const tempHostListener = (): void => undefined

        try {
            process.on('unhandledRejection', tempHostListener)
            for (const listener of existingHostListeners) {
                process.removeListener('unhandledRejection', listener)
            }

            const registerHook = createRegister({
                projectToken,
                host,
                serverOptions: { fetch, disableCompression: true, flushAt: 1 },
            })
            await registerHook()

            expect(process.listeners('uncaughtException').some(isPostHogErrorListener)).toBe(true)
            expect(process.listeners('unhandledRejection').some(isPostHogErrorListener)).toBe(true)

            const unhandledError = new Error('unhandled rejection from register integration test')
            process.emit('unhandledRejection', unhandledError, Promise.resolve())

            // posthog-node defers non-fatal unhandledRejection capture to the end of the turn
            // and builds stack frames asynchronously before flushing to /batch/.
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
                expect(JSON.stringify(exceptionEvents[0])).toContain(
                    'unhandled rejection from register integration test'
                )
            })
        } finally {
            process.removeListener('unhandledRejection', tempHostListener)
            for (const listener of existingHostListeners) {
                process.on('unhandledRejection', listener)
            }
            await cleanupCachedClient(projectToken, host)
        }

        expect(process.listeners('uncaughtException').some(isPostHogErrorListener)).toBe(false)
    })

    it('warns once when register() initializes the client and createPostHog passes unapplied options without leaking secrets', async () => {
        const projectToken = 'phc_register_ignored_opts_test'
        const host = 'https://register-ignored-opts.posthog.test'
        const fetch = createMockFetch()
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const secretKey = 'phs_test_secret_do_not_log'
        const firstBeforeSend: NonNullable<PostHogOptions['beforeSend']> = (event) => event
        const secondBeforeSend: NonNullable<PostHogOptions['beforeSend']> = (event) => event

        try {
            await createRegister({
                projectToken,
                host,
                serverOptions: { fetch, disableCompression: true, beforeSend: firstBeforeSend },
            })()

            const { getPostHog } = createPostHog({
                projectToken,
                options: {
                    host,
                    secretKey,
                    beforeSend: secondBeforeSend,
                    flushAt: 5,
                },
            })

            await getPostHog()
            await getPostHog()

            expect(warnSpy).toHaveBeenCalledTimes(1)
            const message = String(warnSpy.mock.calls[0]?.[0] ?? '')
            expect(message).toContain('beforeSend, flushAt, secretKey')
            expect(message).not.toContain(secretKey)
        } finally {
            warnSpy.mockRestore()
            await cleanupCachedClient(projectToken, host)
        }
    })

    it('does not warn when createRegister({ serverOptions }) and createPostHog({ options }) share equivalent options', async () => {
        const projectToken = 'phc_register_shared_opts_test'
        const host = 'https://register-shared-opts.posthog.test'
        const fetch = createMockFetch()
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const beforeSend: NonNullable<PostHogOptions['beforeSend']> = (event) => event

        try {
            await createRegister({
                projectToken,
                host,
                serverOptions: {
                    fetch,
                    disableCompression: true,
                    privacyMode: true,
                    flushAt: 5,
                    beforeSend,
                    customHeaders: { 'X-App': 'web' },
                },
            })()

            const makeScoped = () =>
                createPostHog({
                    projectToken,
                    options: {
                        host,
                        fetch,
                        disableCompression: true,
                        privacyMode: true,
                        flushAt: 5,
                        beforeSend,
                        customHeaders: { 'X-App': 'web' },
                    },
                })

            await makeScoped().getPostHog()
            await makeScoped().getPostHog()

            expect(warnSpy).not.toHaveBeenCalled()
        } finally {
            warnSpy.mockRestore()
            await cleanupCachedClient(projectToken, host)
        }
    })

    it('warns when a cached client was already created without enableExceptionAutocapture', async () => {
        const projectToken = 'phc_register_preexisting_test'
        const host = 'https://register-preexisting.posthog.test'
        const fetch = createMockFetch()
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

        try {
            const existingClient = await getOrCreateNodeClient(projectToken, {
                host,
                fetch,
                disableCompression: true,
            })
            expect(existingClient.options.enableExceptionAutocapture).toBeUndefined()

            await createRegister({ projectToken, host })()

            expect(warnSpy).toHaveBeenCalledTimes(1)
            expect(warnSpy).toHaveBeenCalledWith(
                expect.stringContaining('already initialized without enableExceptionAutocapture')
            )
            // Cache still points to the existing client rather than replacing it.
            expect(await getOrCreateNodeClient(projectToken, { host })).toBe(existingClient)
        } finally {
            warnSpy.mockRestore()
            await cleanupCachedClient(projectToken, host)
        }
    })

    it('does not throw if PostHog constructor fails and evicts the failed cache entry', async () => {
        const projectToken = 'phc_register_invalid_secret_test'
        const host = 'https://register-invalid-secret.posthog.test'
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

        try {
            await expect(
                createRegister({
                    projectToken,
                    host,
                    serverOptions: { secretKey: 'phc_not_a_secret_key' },
                })()
            ).resolves.toBeUndefined()

            expect(warnSpy).toHaveBeenCalledWith(
                '[PostHog Next.js] Failed to initialize PostHog in register():',
                expect.any(Error)
            )
            expect(nodeCache?.has(`${projectToken}:${host}`)).toBe(false)
        } finally {
            warnSpy.mockRestore()
            await cleanupCachedClient(projectToken, host)
        }
    })

    describe('one-way privacy-aware client cache integration', () => {
        it('(a) Sentry style: createRegister({ serverOptions: { beforeSend, privacyMode } }) shares 1 client with bare createPostHog() and enforces protections', async () => {
            const projectToken = 'phc_privacy_int_sentry'
            const host = 'https://privacy-int-sentry.posthog.test'
            const fetch = createMockFetch()
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
            const beforeSend = vi.fn((event) => {
                if (event && event.properties) {
                    event.properties.redacted = true
                }
                return event
            })

            try {
                await createRegister({
                    projectToken,
                    host,
                    serverOptions: {
                        fetch,
                        disableCompression: true,
                        beforeSend,
                        privacyMode: true,
                    },
                })()

                const bootClient = await getOrCreateNodeClient(projectToken, { host })
                const { getPostHog } = createPostHog({ projectToken, options: { host } })
                const scoped = await getPostHog()
                await scoped.captureImmediate({ event: 'sentry_style_event', distinctId: 'user_1' })

                expect(bootClient.options.privacyMode).toBe(true)
                expect(beforeSend).toHaveBeenCalledTimes(1)
                expect(
                    Array.from(nodeCache?.keys() ?? []).filter(
                        (k) => k === `${projectToken}:${host}` || k.startsWith(`${projectToken}:${host}\0`)
                    )
                ).toHaveLength(1)
                expect(warnSpy).not.toHaveBeenCalled()
            } finally {
                warnSpy.mockRestore()
                await cleanupCachedClient(projectToken, host)
            }
        })

        it('(b) Shared config: createRegister({ beforeSend: fn1 }) and createPostHog({ beforeSend: fn2 }) share 1 client', async () => {
            const projectToken = 'phc_privacy_int_shared'
            const host = 'https://privacy-int-shared.posthog.test'
            const fetch = createMockFetch()
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
            const fn1 = vi.fn((event) => event)
            const fn2 = vi.fn((event) => event)

            try {
                await createRegister({
                    projectToken,
                    host,
                    serverOptions: { fetch, disableCompression: true, beforeSend: fn1 },
                })()

                const { getPostHog } = createPostHog({
                    projectToken,
                    options: { host, beforeSend: fn2 },
                })
                const scoped = await getPostHog()
                await scoped.captureImmediate({ event: 'shared_config_event', distinctId: 'user_1' })

                expect(fn1).toHaveBeenCalledTimes(1)
                expect(fn2).not.toHaveBeenCalled()
                expect(
                    Array.from(nodeCache?.keys() ?? []).filter(
                        (k) => k === `${projectToken}:${host}` || k.startsWith(`${projectToken}:${host}\0`)
                    )
                ).toHaveLength(1)
                expect(warnSpy).toHaveBeenCalledTimes(1)
            } finally {
                warnSpy.mockRestore()
                await cleanupCachedClient(projectToken, host)
            }
        })

        it('(c) Zero config: bare register() / registerPostHog() and bare createPostHog() share 1 client', async () => {
            const projectToken = 'phc_privacy_int_zero'
            const host = 'https://privacy-int-zero.posthog.test'
            process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = projectToken
            process.env.NEXT_PUBLIC_POSTHOG_HOST = host
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

            try {
                await register()
                await registerPostHog()

                const { getPostHog } = createPostHog()
                const scoped = await getPostHog()
                const cachedClient = await getOrCreateNodeClient(projectToken, { host })
                const captureSpy = vi.spyOn(cachedClient, 'capture').mockImplementation(() => undefined)
                scoped.capture({ event: 'zero_config_event', distinctId: 'user_1' })

                expect(captureSpy).toHaveBeenCalledTimes(1)
                expect(
                    Array.from(nodeCache?.keys() ?? []).filter(
                        (k) => k === `${projectToken}:${host}` || k.startsWith(`${projectToken}:${host}\0`)
                    )
                ).toHaveLength(1)
                expect(warnSpy).not.toHaveBeenCalled()
            } finally {
                warnSpy.mockRestore()
                await cleanupCachedClient(projectToken, host)
            }
        })

        it('(d) Accidental mismatch (fail-closed): bare register() followed by createPostHog({ beforeSend, privacyMode, disabled }) never silently drops protections', async () => {
            const projectToken = 'phc_privacy_int_fail_closed'
            const host = 'https://privacy-int-fail-closed.posthog.test'
            const fetchCalls: string[] = []
            const fetch: NonNullable<PostHogOptions['fetch']> = async (url) => {
                fetchCalls.push(String(url))
                return {
                    status: 200,
                    text: async () => '{"results":{}}',
                    json: async () => ({ results: {} }),
                }
            }
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

            try {
                await registerPostHog({
                    projectToken,
                    host,
                    serverOptions: { fetch, disableCompression: true },
                })

                // 1. beforeSend + privacyMode fail closed and actively run
                const beforeSend = vi.fn(() => null)
                const { getPostHog: getScrubbedPostHog } = createPostHog({
                    projectToken,
                    options: {
                        host,
                        fetch,
                        disableCompression: true,
                        flushAt: 1,
                        beforeSend,
                        privacyMode: true,
                    },
                })
                const scrubbedClient = await getScrubbedPostHog()
                await scrubbedClient.captureImmediate({
                    event: 'should_be_dropped_by_before_send',
                    distinctId: 'user_1',
                })
                expect(beforeSend).toHaveBeenCalledTimes(1)

                const strictCached = await getOrCreateNodeClient(projectToken, {
                    host,
                    beforeSend,
                    privacyMode: true,
                })
                expect(strictCached.options.privacyMode).toBe(true)

                // 2. disabled: true fails closed and drops all captures
                const { getPostHog: getDisabledPostHog } = createPostHog({
                    projectToken,
                    options: {
                        host,
                        fetch,
                        disableCompression: true,
                        flushAt: 1,
                        disabled: true,
                    },
                })
                const disabledClient = await getDisabledPostHog()
                disabledClient.capture({ event: 'should_be_dropped_by_disabled', distinctId: 'user_2' })
                await disabledClient.flush()

                const disabledCached = await getOrCreateNodeClient(projectToken, { host, disabled: true })
                expect(disabledCached.options.disabled).toBe(true)
                expect(fetchCalls).toHaveLength(0)
                expect(warnSpy).not.toHaveBeenCalled()
            } finally {
                warnSpy.mockRestore()
                await cleanupCachedClient(projectToken, host)
            }
        })
    })
})
