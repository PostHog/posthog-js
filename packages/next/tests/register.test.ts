// @vitest-environment node
vi.mock('server-only', () => ({}))

const { mockGetOrCreateNodeClient } = vi.hoisted(() => ({
    mockGetOrCreateNodeClient: vi.fn(),
}))

vi.mock('../src/server/clientCache.node', () => ({
    getOrCreateNodeClient: (...args: unknown[]) => mockGetOrCreateNodeClient(...args),
}))

import { createRegister, register, registerPostHog } from '../src/server/register'
import type { NextRegister, RegisterOptions } from '../src/server/register'
import { isNodeRuntime } from '../src/server/runtime'

describe('Next.js register / createRegister', () => {
    const originalEnv = process.env

    beforeEach(() => {
        vi.clearAllMocks()
        process.env = { ...originalEnv }
        process.env.NEXT_RUNTIME = 'nodejs'
        process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = 'phc_test123'
        delete process.env.NEXT_PUBLIC_POSTHOG_KEY
        delete process.env.NEXT_PUBLIC_POSTHOG_HOST
        mockGetOrCreateNodeClient.mockResolvedValue({ options: { enableExceptionAutocapture: true } })
    })

    afterAll(() => {
        process.env = originalEnv
    })

    const registerCacheOptions = { ignoredMismatchKeys: ['enableExceptionAutocapture'] }

    it('initializes the Node client with enableExceptionAutocapture: true by default', async () => {
        const hook: NextRegister = register
        await hook()

        expect(mockGetOrCreateNodeClient).toHaveBeenCalledTimes(1)
        expect(mockGetOrCreateNodeClient).toHaveBeenCalledWith(
            'phc_test123',
            {
                host: 'https://us.i.posthog.com',
                enableExceptionAutocapture: true,
            },
            registerCacheOptions
        )
    })

    it('initializes when NEXT_RUNTIME is unset', async () => {
        delete process.env.NEXT_RUNTIME

        await register()

        expect(mockGetOrCreateNodeClient).toHaveBeenCalledWith(
            'phc_test123',
            {
                host: 'https://us.i.posthog.com',
                enableExceptionAutocapture: true,
            },
            registerCacheOptions
        )
    })

    it('uses NEXT_PUBLIC_POSTHOG_HOST when configured', async () => {
        process.env.NEXT_PUBLIC_POSTHOG_HOST = 'https://eu.i.posthog.com'

        await register()

        expect(mockGetOrCreateNodeClient).toHaveBeenCalledWith(
            'phc_test123',
            {
                host: 'https://eu.i.posthog.com',
                enableExceptionAutocapture: true,
            },
            registerCacheOptions
        )
    })

    it('falls back to legacy NEXT_PUBLIC_POSTHOG_KEY when NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN is unset', async () => {
        delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN
        process.env.NEXT_PUBLIC_POSTHOG_KEY = 'phc_legacy_env'

        await register()

        expect(mockGetOrCreateNodeClient).toHaveBeenCalledWith(
            'phc_legacy_env',
            {
                host: 'https://us.i.posthog.com',
                enableExceptionAutocapture: true,
            },
            registerCacheOptions
        )
    })

    it.each([
        ['explicit projectToken', { projectToken: 'phc_custom' }, 'phc_custom'],
        ['deprecated apiKey', { apiKey: 'phc_legacy' }, 'phc_legacy'],
        ['projectToken over apiKey', { projectToken: 'phc_custom', apiKey: 'phc_legacy' }, 'phc_custom'],
    ] as Array<[string, RegisterOptions, string]>)(
        'createRegister accepts %s',
        async (_label, options, expectedToken) => {
            await createRegister(options)()

            expect(mockGetOrCreateNodeClient).toHaveBeenCalledWith(
                expectedToken,
                {
                    host: 'https://us.i.posthog.com',
                    enableExceptionAutocapture: true,
                },
                registerCacheOptions
            )
        }
    )

    it('supports explicit host, serverOptions.host fallback, and forwarded serverOptions', async () => {
        await createRegister({
            projectToken: 'phc_custom',
            host: 'https://custom.posthog.com',
            serverOptions: {
                host: 'https://ignored.posthog.com',
                flushAt: 5,
                flushInterval: 1000,
            },
        })()

        expect(mockGetOrCreateNodeClient).toHaveBeenCalledWith(
            'phc_custom',
            {
                host: 'https://custom.posthog.com',
                flushAt: 5,
                flushInterval: 1000,
                enableExceptionAutocapture: true,
            },
            registerCacheOptions
        )

        mockGetOrCreateNodeClient.mockClear()

        await createRegister({
            host: '   ',
            serverOptions: {
                host: 'https://server-options.posthog.com',
                requestTimeout: 5000,
            },
        })()

        expect(mockGetOrCreateNodeClient).toHaveBeenCalledWith(
            'phc_test123',
            {
                host: 'https://server-options.posthog.com',
                requestTimeout: 5000,
                enableExceptionAutocapture: true,
            },
            registerCacheOptions
        )
    })

    it('respects explicit serverOptions.enableExceptionAutocapture: false override', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        mockGetOrCreateNodeClient.mockResolvedValueOnce({ options: { enableExceptionAutocapture: false } })

        try {
            await createRegister({
                serverOptions: { enableExceptionAutocapture: false },
            })()

            expect(mockGetOrCreateNodeClient).toHaveBeenCalledWith('phc_test123', {
                host: 'https://us.i.posthog.com',
                enableExceptionAutocapture: false,
            })
            expect(warnSpy).not.toHaveBeenCalled()
        } finally {
            warnSpy.mockRestore()
        }
    })

    it.each(['edge', 'experimental-edge'])(
        'is a silent no-op when NEXT_RUNTIME is %s (even if token is missing)',
        async (runtime) => {
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
            process.env.NEXT_RUNTIME = runtime
            delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN

            try {
                await register()
                await createRegister({ projectToken: 'phc_ignored' })()

                expect(mockGetOrCreateNodeClient).not.toHaveBeenCalled()
                expect(warnSpy).not.toHaveBeenCalled()
            } finally {
                warnSpy.mockRestore()
            }
        }
    )

    it('is a silent no-op when disabled is true (even if token is missing)', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN

        try {
            await createRegister({ disabled: true })()

            expect(mockGetOrCreateNodeClient).not.toHaveBeenCalled()
            expect(warnSpy).not.toHaveBeenCalled()
        } finally {
            warnSpy.mockRestore()
        }
    })

    it('warns and no-ops when project token is missing', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN
        delete process.env.NEXT_PUBLIC_POSTHOG_KEY

        try {
            await register()

            expect(mockGetOrCreateNodeClient).not.toHaveBeenCalled()
            expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('projectToken is required'))
        } finally {
            warnSpy.mockRestore()
        }
    })

    it('never throws when client initialization fails', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const initError = new Error('client init boom')
        mockGetOrCreateNodeClient.mockRejectedValueOnce(initError)

        try {
            await expect(register()).resolves.toBeUndefined()
            expect(warnSpy).toHaveBeenCalledWith(
                '[PostHog Next.js] Failed to initialize PostHog in register():',
                initError
            )
        } finally {
            warnSpy.mockRestore()
        }
    })

    it('warns if a cached client was already initialized without enableExceptionAutocapture', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        mockGetOrCreateNodeClient.mockResolvedValueOnce({ options: { enableExceptionAutocapture: false } })

        try {
            await register()

            expect(warnSpy).toHaveBeenCalledWith(
                expect.stringContaining('already initialized without enableExceptionAutocapture')
            )
        } finally {
            warnSpy.mockRestore()
        }
    })

    it('is a silent no-op when global process is undefined', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        vi.stubGlobal('process', undefined)

        try {
            expect(isNodeRuntime()).toBe(false)
            await register()
            await createRegister({ projectToken: 'phc_ignored' })()

            expect(mockGetOrCreateNodeClient).not.toHaveBeenCalled()
            expect(warnSpy).not.toHaveBeenCalled()
        } finally {
            vi.unstubAllGlobals()
            warnSpy.mockRestore()
        }
    })

    it('treats missing process.env as Node runtime without throwing TypeError', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        vi.stubGlobal('process', {})

        try {
            expect(isNodeRuntime()).toBe(true)
            await expect(
                createRegister({
                    projectToken: 'phc_custom',
                    host: 'https://us.i.posthog.com',
                })()
            ).resolves.toBeUndefined()

            expect(mockGetOrCreateNodeClient).toHaveBeenCalledWith(
                'phc_custom',
                {
                    host: 'https://us.i.posthog.com',
                    enableExceptionAutocapture: true,
                },
                registerCacheOptions
            )
            expect(warnSpy).not.toHaveBeenCalled()

            mockGetOrCreateNodeClient.mockClear()

            await expect(register()).resolves.toBeUndefined()
            expect(mockGetOrCreateNodeClient).not.toHaveBeenCalled()
            expect(warnSpy).toHaveBeenCalledWith(
                '[PostHog Next.js] Failed to initialize PostHog in register():',
                expect.any(TypeError)
            )
        } finally {
            vi.unstubAllGlobals()
            warnSpy.mockRestore()
        }
    })

    it('exports registerPostHog for composing inside an existing register() function', async () => {
        await registerPostHog({
            projectToken: 'phc_composed',
            host: 'https://eu.i.posthog.com',
            serverOptions: { privacyMode: true },
        })

        expect(mockGetOrCreateNodeClient).toHaveBeenCalledTimes(1)
        expect(mockGetOrCreateNodeClient).toHaveBeenCalledWith(
            'phc_composed',
            {
                host: 'https://eu.i.posthog.com',
                privacyMode: true,
                enableExceptionAutocapture: true,
            },
            registerCacheOptions
        )
    })

    it('registerPostHog is a silent no-op in Edge runtime and when disabled', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN

        try {
            process.env.NEXT_RUNTIME = 'edge'
            await registerPostHog({ projectToken: 'phc_ignored' })

            process.env.NEXT_RUNTIME = 'nodejs'
            await registerPostHog({ disabled: true })

            expect(mockGetOrCreateNodeClient).not.toHaveBeenCalled()
            expect(warnSpy).not.toHaveBeenCalled()
        } finally {
            warnSpy.mockRestore()
        }
    })
})
