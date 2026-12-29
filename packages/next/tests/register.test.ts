// @vitest-environment node
vi.mock('server-only', () => ({}))

const { mockGetOrCreateNodeClient, mockRegisterNodeClientOptions, mockReportNodeCacheErrorOnce } = vi.hoisted(() => ({
    mockGetOrCreateNodeClient: vi.fn(),
    mockRegisterNodeClientOptions: vi.fn(),
    mockReportNodeCacheErrorOnce: vi.fn(),
}))

vi.mock('../src/server/clientCache.node', () => ({
    getOrCreateNodeClient: (...args: unknown[]) => mockGetOrCreateNodeClient(...args),
    registerNodeClientOptions: (...args: unknown[]) => mockRegisterNodeClientOptions(...args),
    reportNodeCacheErrorOnce: (...args: unknown[]) => mockReportNodeCacheErrorOnce(...args),
}))

import { registerPostHog } from '../src/server/register'
import type { RegisterOptions } from '../src/server/register'
import { isNodeRuntime } from '../src/server/runtime'

describe('Next.js registerPostHog', () => {
    const originalEnv = process.env

    beforeEach(() => {
        vi.clearAllMocks()
        process.env = { ...originalEnv }
        process.env.NEXT_RUNTIME = 'nodejs'
        process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = 'phc_test123'
        delete process.env.NEXT_PUBLIC_POSTHOG_KEY
        delete process.env.NEXT_PUBLIC_POSTHOG_HOST
        mockRegisterNodeClientOptions.mockReturnValue(true)
        mockGetOrCreateNodeClient.mockResolvedValue({ options: { enableExceptionAutocapture: true } })
    })

    afterAll(() => {
        process.env = originalEnv
    })

    const registerCacheOptions = {
        callerLabel: 'registerPostHog',
        ignoredMismatchKeys: ['enableExceptionAutocapture'],
    }

    it('initializes the Node client with enableExceptionAutocapture: true by default and records options synchronously', async () => {
        await registerPostHog()

        expect(mockRegisterNodeClientOptions).toHaveBeenCalledWith('phc_test123', {
            enableExceptionAutocapture: true,
        })
        expect(mockGetOrCreateNodeClient).toHaveBeenCalledTimes(1)
        expect(mockGetOrCreateNodeClient).toHaveBeenCalledWith(
            'phc_test123',
            {
                enableExceptionAutocapture: true,
            },
            registerCacheOptions
        )
    })

    it('initializes when NEXT_RUNTIME is unset', async () => {
        delete process.env.NEXT_RUNTIME

        await registerPostHog()

        expect(mockRegisterNodeClientOptions).toHaveBeenCalledWith('phc_test123', {
            enableExceptionAutocapture: true,
        })
        expect(mockGetOrCreateNodeClient).toHaveBeenCalledWith(
            'phc_test123',
            {
                enableExceptionAutocapture: true,
            },
            registerCacheOptions
        )
    })

    it('falls back to legacy NEXT_PUBLIC_POSTHOG_KEY when NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN is unset', async () => {
        delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN
        process.env.NEXT_PUBLIC_POSTHOG_KEY = 'phc_legacy_env'

        await registerPostHog()

        expect(mockRegisterNodeClientOptions).toHaveBeenCalledWith('phc_legacy_env', {
            enableExceptionAutocapture: true,
        })
        expect(mockGetOrCreateNodeClient).toHaveBeenCalledWith(
            'phc_legacy_env',
            {
                enableExceptionAutocapture: true,
            },
            registerCacheOptions
        )
    })

    it.each([
        ['explicit projectToken', { projectToken: 'phc_custom' }, 'phc_custom'],
        ['deprecated apiKey', { apiKey: 'phc_legacy' }, 'phc_legacy'],
        ['projectToken over apiKey', { projectToken: 'phc_custom', apiKey: 'phc_legacy' }, 'phc_custom'],
    ] as Array<[string, RegisterOptions, string]>)('accepts %s', async (_label, options, expectedToken) => {
        await registerPostHog(options)

        expect(mockRegisterNodeClientOptions).toHaveBeenCalledWith(expectedToken, {
            enableExceptionAutocapture: true,
        })
        expect(mockGetOrCreateNodeClient).toHaveBeenCalledWith(
            expectedToken,
            {
                enableExceptionAutocapture: true,
            },
            registerCacheOptions
        )
    })

    it('supports explicit host, serverOptions.host fallback, and forwarded serverOptions', async () => {
        await registerPostHog({
            projectToken: 'phc_custom',
            host: 'https://custom.posthog.com',
            serverOptions: {
                host: 'https://ignored.posthog.com',
                flushAt: 5,
                flushInterval: 1000,
            },
        })

        expect(mockRegisterNodeClientOptions).toHaveBeenCalledWith('phc_custom', {
            host: 'https://custom.posthog.com',
            flushAt: 5,
            flushInterval: 1000,
            enableExceptionAutocapture: true,
        })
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

        mockRegisterNodeClientOptions.mockClear()
        mockGetOrCreateNodeClient.mockClear()

        await registerPostHog({
            host: '   ',
            serverOptions: {
                host: 'https://server-options.posthog.com',
                requestTimeout: 5000,
            },
        })

        expect(mockRegisterNodeClientOptions).toHaveBeenCalledWith('phc_test123', {
            host: 'https://server-options.posthog.com',
            requestTimeout: 5000,
            enableExceptionAutocapture: true,
        })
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
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
        mockGetOrCreateNodeClient.mockResolvedValueOnce({ options: { enableExceptionAutocapture: false } })

        try {
            await registerPostHog({
                serverOptions: { enableExceptionAutocapture: false },
            })

            expect(mockGetOrCreateNodeClient).toHaveBeenCalledWith(
                'phc_test123',
                {
                    enableExceptionAutocapture: false,
                },
                { callerLabel: 'registerPostHog' }
            )
            expect(errorSpy).not.toHaveBeenCalled()
        } finally {
            errorSpy.mockRestore()
        }
    })

    it.each(['edge', 'experimental-edge'])(
        'Node registerPostHog is a silent no-op when NEXT_RUNTIME is %s (even if token is missing)',
        async (runtime) => {
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
            process.env.NEXT_RUNTIME = runtime
            delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN

            try {
                await registerPostHog()
                await registerPostHog({ projectToken: 'phc_ignored' })

                expect(mockRegisterNodeClientOptions).not.toHaveBeenCalled()
                expect(mockGetOrCreateNodeClient).not.toHaveBeenCalled()
                expect(warnSpy).not.toHaveBeenCalled()
            } finally {
                warnSpy.mockRestore()
            }
        }
    )

    it('is a silent no-op when disabled is true (even if token is missing) and does not record options', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN

        try {
            await registerPostHog({ disabled: true, serverOptions: { privacyMode: true } })

            expect(mockRegisterNodeClientOptions).not.toHaveBeenCalled()
            expect(mockGetOrCreateNodeClient).not.toHaveBeenCalled()
            expect(warnSpy).not.toHaveBeenCalled()
        } finally {
            warnSpy.mockRestore()
        }
    })

    it('warns and no-ops when project token is missing without recording options', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN
        delete process.env.NEXT_PUBLIC_POSTHOG_KEY

        try {
            await registerPostHog()

            expect(mockRegisterNodeClientOptions).not.toHaveBeenCalled()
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
            await expect(registerPostHog()).resolves.toBeUndefined()
            expect(warnSpy).toHaveBeenCalledWith(
                '[PostHog Next.js] Failed to initialize PostHog in registerPostHog():',
                initError
            )
        } finally {
            warnSpy.mockRestore()
        }
    })

    it('logs deduplicated console.error if a cached client was already initialized without enableExceptionAutocapture', async () => {
        mockGetOrCreateNodeClient.mockResolvedValueOnce({ options: { enableExceptionAutocapture: false } })

        await registerPostHog()

        expect(mockReportNodeCacheErrorOnce).toHaveBeenCalledWith(
            'phc_test123',
            'registerPostHog:missing-exception-autocapture',
            expect.stringContaining('already initialized without enableExceptionAutocapture')
        )
    })

    it('is a silent no-op when global process is undefined', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        vi.stubGlobal('process', undefined)

        try {
            expect(isNodeRuntime()).toBe(false)
            await registerPostHog()
            await registerPostHog({ projectToken: 'phc_ignored' })

            expect(mockRegisterNodeClientOptions).not.toHaveBeenCalled()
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
                registerPostHog({
                    projectToken: 'phc_custom',
                    host: 'https://us.i.posthog.com',
                })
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

            await expect(registerPostHog()).resolves.toBeUndefined()
            expect(mockGetOrCreateNodeClient).not.toHaveBeenCalled()
            expect(warnSpy).toHaveBeenCalledWith(
                '[PostHog Next.js] projectToken is required — set NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN or pass projectToken. PostHog will not be initialized'
            )
        } finally {
            vi.unstubAllGlobals()
            warnSpy.mockRestore()
        }
    })
})
