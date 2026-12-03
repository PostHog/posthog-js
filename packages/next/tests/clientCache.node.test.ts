vi.mock('server-only', () => ({}))

const { mockPostHogConstructor } = vi.hoisted(() => ({
    mockPostHogConstructor: vi.fn(() => ({})),
}))

vi.mock('posthog-node', () => ({
    PostHog: mockPostHogConstructor,
}))

async function loadTwoModuleCopies() {
    vi.resetModules()
    const first = await import('../src/server/clientCache.node')
    vi.resetModules()
    const second = await import('../src/server/clientCache.node')
    return { first, second }
}

describe('clientCache.node cache sharing', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        vi.resetModules()
    })

    // With default Next.js bundling, instrumentation and App Router handlers load
    // their own copy of this module (separate webpack layers). Without a shared
    // cache, each copy creates its own PostHog client for the same key, so the
    // OTel span processor (reading one client's context) and withPostHogContext
    // (writing another's) can disagree about the current request context.
    it.each([
        ['the first copy created the client', 'first', 'second', 'phc_test_a'],
        ['the second copy created the client', 'second', 'first', 'phc_test_b'],
    ] as const)('reuses the client across module copies when %s', async (_, creator, reader, projectToken) => {
        const copies = await loadTwoModuleCopies()
        expect(copies.second).not.toBe(copies.first)

        const created = await copies[creator].getOrCreateNodeClient(projectToken, { host: 'https://test.com' })
        const read = await copies[reader].getOrCreateNodeClient(projectToken, { host: 'https://test.com' })

        expect(read).toBe(created)
        expect(mockPostHogConstructor).toHaveBeenCalledTimes(1)
    })

    it('deduplicates concurrent cold-start client creation for the same key', async () => {
        const { getOrCreateNodeClient } = await import('../src/server/clientCache.node')
        const clients = await Promise.all(
            Array.from({ length: 10 }, () =>
                getOrCreateNodeClient('phc_concurrent_key', { host: 'https://concurrent.test.com' })
            )
        )

        expect(mockPostHogConstructor).toHaveBeenCalledTimes(1)
        for (const client of clients) {
            expect(client).toBe(clients[0])
        }
    })

    it('evicts a rejected pending promise so subsequent callers can retry and succeed', async () => {
        const { getOrCreateNodeClient } = await import('../src/server/clientCache.node')
        const initError = new Error('constructor failed')
        mockPostHogConstructor.mockImplementationOnce(() => {
            throw initError
        })

        const results = await Promise.allSettled([
            getOrCreateNodeClient('phc_retry_key', { host: 'https://retry.test.com' }),
            getOrCreateNodeClient('phc_retry_key', { host: 'https://retry.test.com' }),
        ])

        expect(results).toEqual([
            { status: 'rejected', reason: initError },
            { status: 'rejected', reason: initError },
        ])
        expect(mockPostHogConstructor).toHaveBeenCalledTimes(1)

        const recovered = { id: 'recovered' }
        mockPostHogConstructor.mockImplementationOnce(() => recovered)

        const client = await getOrCreateNodeClient('phc_retry_key', { host: 'https://retry.test.com' })
        expect(client).toBe(recovered)
        expect(mockPostHogConstructor).toHaveBeenCalledTimes(2)
    })

    it('emits zero warnings for concurrent cold-start callers with differing options when constructor throws', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const initError = new Error('cold-start constructor failed')
        mockPostHogConstructor.mockImplementationOnce(() => {
            throw initError
        })

        try {
            const { getOrCreateNodeClient } = await import('../src/server/clientCache.node')

            const results = await Promise.allSettled([
                getOrCreateNodeClient('phc_concurrent_fail_key', { host: 'https://fail.test.com', flushAt: 1 }),
                getOrCreateNodeClient('phc_concurrent_fail_key', { host: 'https://fail.test.com', flushAt: 5 }),
            ])

            expect(results).toEqual([
                { status: 'rejected', reason: initError },
                { status: 'rejected', reason: initError },
            ])
            expect(warnSpy).not.toHaveBeenCalled()
        } finally {
            warnSpy.mockRestore()
        }
    })

    it('warns on enableExceptionAutocapture mismatch for direct getOrCreateNodeClient callers', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

        try {
            const { getOrCreateNodeClient } = await import('../src/server/clientCache.node')

            await getOrCreateNodeClient('phc_autocapture_mismatch', {
                host: 'https://autocapture.test.com',
                enableExceptionAutocapture: true,
            })

            await getOrCreateNodeClient('phc_autocapture_mismatch', {
                host: 'https://autocapture.test.com',
                enableExceptionAutocapture: false,
            })

            expect(warnSpy).toHaveBeenCalledTimes(1)
            expect(String(warnSpy.mock.calls[0]?.[0] ?? '')).toContain('enableExceptionAutocapture')
        } finally {
            warnSpy.mockRestore()
        }
    })

    it('warns once across module copies with ignored option names and never logs option values', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const secretValue = 'phs_super_secret_value_12345'
        const beforeSend = vi.fn((event) => event)

        try {
            const { first, second } = await loadTwoModuleCopies()
            await first.getOrCreateNodeClient('phc_warn_options', {
                host: 'https://warn.test.com',
                enableExceptionAutocapture: true,
            })

            await second.getOrCreateNodeClient('phc_warn_options', {
                host: 'https://warn.test.com',
                secretKey: secretValue,
                beforeSend,
                privacyMode: true,
            })

            // Repeated call with the same mismatched option keys deduplicates the warning.
            await second.getOrCreateNodeClient('phc_warn_options', {
                host: 'https://warn.test.com',
                secretKey: secretValue,
                beforeSend,
                privacyMode: true,
            })

            expect(warnSpy).toHaveBeenCalledTimes(1)
            const message = String(warnSpy.mock.calls[0]?.[0] ?? '')
            expect(message).toContain('beforeSend, privacyMode, secretKey')
            expect(message).toContain('createRegister({ serverOptions })')
            expect(message).not.toContain(secretValue)
        } finally {
            warnSpy.mockRestore()
        }
    })

    it('does not warn for equivalent options including structurally equal objects and arrays', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const beforeSend = vi.fn((event) => event)

        try {
            const { getOrCreateNodeClient } = await import('../src/server/clientCache.node')
            await getOrCreateNodeClient('phc_equal_options', {
                host: 'https://equal.test.com',
                flushAt: 10,
                privacyMode: true,
                beforeSend,
                customHeaders: { 'X-App': 'web', 'X-Env': 'prod' },
                enableExceptionAutocapture: true,
            })

            await getOrCreateNodeClient('phc_equal_options', {
                host: 'https://equal.test.com',
                flushAt: 10,
                privacyMode: true,
                beforeSend,
                customHeaders: { 'X-Env': 'prod', 'X-App': 'web' },
            })

            await getOrCreateNodeClient('phc_equal_options', {
                host: 'https://equal.test.com',
            })

            expect(warnSpy).not.toHaveBeenCalled()
        } finally {
            warnSpy.mockRestore()
        }
    })

    it('skips warning when cache entry was populated externally without initialOptions metadata', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const { getOrCreatePostHogClient } = await import('../src/server/clientCache')

        try {
            const manualClient = { id: 'manual' }
            const customCache = new Map<string, Promise<typeof manualClient> | typeof manualClient>([
                ['phc_manual:https://manual.test.com', manualClient],
            ])

            const result = await getOrCreatePostHogClient(
                customCache,
                mockPostHogConstructor as unknown as new (
                    projectToken: string,
                    options?: { host?: string; flushAt?: number }
                ) => typeof manualClient,
                'phc_manual',
                { host: 'https://manual.test.com', flushAt: 5 }
            )

            expect(result).toBe(manualClient)
            expect(warnSpy).not.toHaveBeenCalled()
        } finally {
            warnSpy.mockRestore()
        }
    })

    it('warns again if a cache key is evicted and re-created', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const { getOrCreatePostHogClient } = await import('../src/server/clientCache')

        try {
            type FakeClient = { id: string }
            const customCache = new Map<string, Promise<FakeClient> | FakeClient>()
            const FakeCtor = vi.fn(() => ({ id: 'client' })) as unknown as new (
                projectToken: string,
                options?: { host?: string; flushAt?: number }
            ) => FakeClient

            await getOrCreatePostHogClient(customCache, FakeCtor, 'phc_evict', { host: 'https://evict.test.com' })
            await getOrCreatePostHogClient(customCache, FakeCtor, 'phc_evict', {
                host: 'https://evict.test.com',
                flushAt: 5,
            })
            expect(warnSpy).toHaveBeenCalledTimes(1)

            customCache.delete('phc_evict:https://evict.test.com')
            await getOrCreatePostHogClient(customCache, FakeCtor, 'phc_evict', { host: 'https://evict.test.com' })
            await getOrCreatePostHogClient(customCache, FakeCtor, 'phc_evict', {
                host: 'https://evict.test.com',
                flushAt: 5,
            })
            expect(warnSpy).toHaveBeenCalledTimes(2)
        } finally {
            warnSpy.mockRestore()
        }
    })
})
