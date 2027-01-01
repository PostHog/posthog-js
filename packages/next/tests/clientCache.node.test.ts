// @vitest-environment node
const { mockPostHogConstructor } = vi.hoisted(() => ({
    mockPostHogConstructor: vi.fn(),
}))

vi.mock('posthog-node', () => ({
    PostHog: mockPostHogConstructor,
}))

// Simulate separate Next.js webpack layers loading independent copies of clientCache.node
async function loadTwoNodeCacheModules() {
    vi.resetModules()
    const first = await import('../src/server/clientCache.node')
    vi.resetModules()
    const second = await import('../src/server/clientCache.node')
    return { first, second }
}

async function loadTwoEdgeCacheModules() {
    vi.resetModules()
    const first = await import('../src/server/clientCache.edge')
    vi.resetModules()
    const second = await import('../src/server/clientCache.edge')
    return { first, second }
}

describe('clientCache sharing, registration, and conflict diagnostics', () => {
    const NODE_CACHE_KEY = Symbol.for('posthog-nextjs.node-client-cache')
    const EDGE_CACHE_KEY = Symbol.for('posthog-nextjs.edge-client-cache')
    const originalEnv = process.env

    beforeEach(async () => {
        vi.clearAllMocks()
        process.env = { ...originalEnv }
        delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN
        delete process.env.NEXT_PUBLIC_POSTHOG_KEY
        delete process.env.NEXT_PUBLIC_POSTHOG_HOST
        const nodeMod = await import('../src/server/clientCache.node')
        const edgeMod = await import('../src/server/clientCache.edge')
        nodeMod.clearNodeClientCache()
        edgeMod.clearEdgeClientCache()
        mockPostHogConstructor.mockImplementation((token: string, options?: Record<string, unknown>) => ({
            token,
            options,
        }))
    })

    afterAll(() => {
        process.env = originalEnv
    })

    it('reuses the Node client across module copies via globalThis regardless of which copy created it', async () => {
        const { first, second } = await loadTwoNodeCacheModules()

        const a = await first.getOrCreateNodeClient('phc_shared_node_a', { host: 'https://shared.test' })
        const b = await second.getOrCreateNodeClient('phc_shared_node_a', { host: 'https://shared.test' })

        expect(b).toBe(a)
        expect(mockPostHogConstructor).toHaveBeenCalledTimes(1)

        const c = await second.getOrCreateNodeClient('phc_shared_node_b', { host: 'https://shared.test' })
        const d = await first.getOrCreateNodeClient('phc_shared_node_b', { host: 'https://shared.test' })

        expect(d).toBe(c)
        expect(mockPostHogConstructor).toHaveBeenCalledTimes(2)
    })

    it('reuses the Edge client across module copies via globalThis and keeps Node and Edge caches separate', async () => {
        const { first: edgeA, second: edgeB } = await loadTwoEdgeCacheModules()
        const { first: nodeA } = await loadTwoNodeCacheModules()

        const e1 = await edgeA.getOrCreateEdgeClient('phc_same_token', { host: 'https://edge.test' })
        const e2 = await edgeB.getOrCreateEdgeClient('phc_same_token')
        const n1 = await nodeA.getOrCreateNodeClient('phc_same_token', { host: 'https://node.test' })

        expect(e2).toBe(e1)
        expect(n1).not.toBe(e1)
        expect(mockPostHogConstructor).toHaveBeenCalledTimes(2)
    })

    it('deduplicates concurrent cold-start client creation for the same projectToken', async () => {
        const { getOrCreateNodeClient } = await import('../src/server/clientCache.node')

        const [first, second] = await Promise.all([
            getOrCreateNodeClient('phc_concurrent', { host: 'https://concurrent.test' }),
            getOrCreateNodeClient('phc_concurrent', { host: 'https://concurrent.test' }),
        ])

        expect(second).toBe(first)
        expect(mockPostHogConstructor).toHaveBeenCalledTimes(1)
    })

    it('evicts a rejected pending promise so retries succeed and retain registered startup options', async () => {
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
        const { registerNodeClientOptions, getOrCreateNodeClient } = await import('../src/server/clientCache.node')

        try {
            const beforeSend = vi.fn((event) => event)
            registerNodeClientOptions('phc_retry', {
                host: 'https://eu.i.posthog.com',
                beforeSend,
                flushAt: 1,
            })

            mockPostHogConstructor.mockImplementationOnce(() => {
                throw new Error('transient init failure')
            })

            await expect(getOrCreateNodeClient('phc_retry')).rejects.toThrow('transient init failure')

            // Subsequent bare retry reconstructs using retained registeredOptions.
            const recovered = await getOrCreateNodeClient('phc_retry')
            expect(recovered).toBeDefined()
            expect(mockPostHogConstructor).toHaveBeenCalledTimes(2)
            expect(mockPostHogConstructor).toHaveBeenLastCalledWith(
                'phc_retry',
                expect.objectContaining({
                    host: 'https://eu.i.posthog.com',
                    beforeSend,
                    flushAt: 1,
                })
            )
            expect(errorSpy).not.toHaveBeenCalled()
        } finally {
            errorSpy.mockRestore()
        }
    })

    it('emits zero diagnostics for concurrent cold-start callers with differing options when constructor throws', async () => {
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)

        try {
            const { getOrCreateNodeClient } = await import('../src/server/clientCache.node')
            mockPostHogConstructor.mockImplementationOnce(() => {
                throw new Error('cold start boom')
            })

            const results = await Promise.allSettled([
                getOrCreateNodeClient('phc_concurrent_fail', { flushAt: 1 }, { callerLabel: 'registerPostHog' }),
                getOrCreateNodeClient('phc_concurrent_fail', { flushAt: 5 }, { callerLabel: 'createPostHog' }),
            ])

            expect(results[0].status).toBe('rejected')
            expect(results[1].status).toBe('rejected')
            expect(errorSpy).not.toHaveBeenCalled()
        } finally {
            errorSpy.mockRestore()
        }
    })

    it('keys strictly on projectToken: inherits registered host when omitted, normalizes equivalent host spellings, and errors on explicit host mismatch', async () => {
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
        process.env.NEXT_PUBLIC_POSTHOG_HOST = 'https://us.i.posthog.com'

        try {
            const { registerNodeClientOptions, getOrCreateNodeClient } = await import('../src/server/clientCache.node')

            registerNodeClientOptions('phc_host_policy', { host: 'https://eu.i.posthog.com/' })
            const first = await getOrCreateNodeClient(
                'phc_host_policy',
                { host: 'https://eu.i.posthog.com/' },
                { callerLabel: 'registerPostHog' }
            )

            // Omitting host inherits EU cleanly even when NEXT_PUBLIC_POSTHOG_HOST is US.
            const omitted = await getOrCreateNodeClient('phc_host_policy', undefined, { callerLabel: 'createPostHog' })
            expect(omitted).toBe(first)
            expect(errorSpy).not.toHaveBeenCalled()

            // Equivalent host spelling (no trailing slash) matches without error.
            const equivalent = await getOrCreateNodeClient(
                'phc_host_policy',
                { host: 'https://eu.i.posthog.com' },
                { callerLabel: 'createPostHog' }
            )
            expect(equivalent).toBe(first)
            expect(errorSpy).not.toHaveBeenCalled()

            // Explicit different host reuses the live client and logs a deduplicated console.error.
            const mismatched = await getOrCreateNodeClient(
                'phc_host_policy',
                { host: 'https://us.i.posthog.com' },
                { callerLabel: 'createPostHog' }
            )
            expect(mismatched).toBe(first)
            expect(mockPostHogConstructor).toHaveBeenCalledTimes(1)
            expect(errorSpy).toHaveBeenCalledTimes(1)
            const msg = String(errorSpy.mock.calls[0]?.[0] ?? '')
            expect(msg).toContain('initialized by registerPostHog')
            expect(msg).toContain('from createPostHog')
            expect(msg).toContain('host')
            expect(msg).not.toContain('https://us.i.posthog.com')
        } finally {
            errorSpy.mockRestore()
        }
    })

    it('logs console.error once across module copies naming both callers and ignored keys without leaking option values', async () => {
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
        const { first, second } = await loadTwoNodeCacheModules()

        try {
            await first.getOrCreateNodeClient(
                'phc_warn_once',
                { host: 'https://warn.test', flushAt: 10 },
                { callerLabel: 'registerPostHog' }
            )
            await second.getOrCreateNodeClient(
                'phc_warn_once',
                { flushAt: 1, personalApiKey: 'phx_super_secret_value' },
                { callerLabel: 'createPostHog' }
            )
            // Repeat from same caller with same conflicting key set is deduplicated.
            await first.getOrCreateNodeClient(
                'phc_warn_once',
                { flushAt: 2, personalApiKey: 'phx_another_secret' },
                { callerLabel: 'createPostHog' }
            )

            expect(errorSpy).toHaveBeenCalledTimes(1)
            const message = String(errorSpy.mock.calls[0]?.[0] ?? '')
            expect(message).toContain('initialized by registerPostHog')
            expect(message).toContain('from createPostHog')
            expect(message).toContain('flushAt, personalApiKey')
            expect(message).not.toContain('phx_super_secret_value')
            expect(message).not.toContain('phx_another_secret')

            // Different caller label reports once for that caller too.
            await second.getOrCreateNodeClient('phc_warn_once', { flushAt: 3 }, { callerLabel: 'onRequestError' })
            expect(errorSpy).toHaveBeenCalledTimes(2)
            expect(String(errorSpy.mock.calls[1]?.[0] ?? '')).toContain('from onRequestError')
        } finally {
            errorSpy.mockRestore()
        }
    })

    it('does not log an error for equivalent options including structurally equal objects, arrays, and beforeSend/before_send alias', async () => {
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)

        try {
            const { getOrCreateNodeClient } = await import('../src/server/clientCache.node')
            const beforeSend = vi.fn((event) => event)

            await getOrCreateNodeClient('phc_equal_opts', {
                host: 'https://equal.test/',
                flushAt: 5,
                beforeSend,
                secretKey: 'phs_same_key',
                disableCaptureUrlHashes: true,
                evaluationEnvironments: ['prod', 'staging'],
                traces: { enabled: true },
            })
            await getOrCreateNodeClient('phc_equal_opts', {
                host: 'https://equal.test',
                flushAt: 5,
                before_send: beforeSend,
                personalApiKey: 'phs_same_key',
                disable_capture_url_hashes: true,
                enableExceptionAutocapture: false,
                evaluationEnvironments: ['prod', 'staging'],
                traces: { enabled: true },
            })

            expect(errorSpy).not.toHaveBeenCalled()

            // A different before_send function triggers console.error.
            await getOrCreateNodeClient(
                'phc_equal_opts',
                { before_send: vi.fn((event) => event) },
                { callerLabel: 'createPostHog' }
            )
            expect(errorSpy).toHaveBeenCalledTimes(1)
            expect(String(errorSpy.mock.calls[0]?.[0] ?? '')).toContain('before_send')
        } finally {
            errorSpy.mockRestore()
        }
    })

    it('keeps first explicit registration on conflicting repeats and preserves live client + registeredOptions', async () => {
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
        const { registerNodeClientOptions, getOrCreateNodeClient } = await import('../src/server/clientCache.node')

        try {
            expect(registerNodeClientOptions('phc_repeat', { flushAt: 1, host: 'https://eu.i.posthog.com' })).toBe(true)
            const first = await getOrCreateNodeClient(
                'phc_repeat',
                { flushAt: 1, host: 'https://eu.i.posthog.com' },
                { callerLabel: 'registerPostHog' }
            )

            // Equivalent repeat is a silent no-op.
            expect(registerNodeClientOptions('phc_repeat', { flushAt: 1, host: 'https://eu.i.posthog.com/' })).toBe(
                false
            )
            const same = await getOrCreateNodeClient(
                'phc_repeat',
                { flushAt: 1, host: 'https://eu.i.posthog.com/' },
                { callerLabel: 'registerPostHog' }
            )
            expect(same).toBe(first)
            expect(errorSpy).not.toHaveBeenCalled()

            // Conflicting repeat logs error and leaves both live client and registeredOptions untouched.
            expect(registerNodeClientOptions('phc_repeat', { flushAt: 99, host: 'https://us.i.posthog.com' })).toBe(
                false
            )
            const stillFirst = await getOrCreateNodeClient(
                'phc_repeat',
                { flushAt: 99, host: 'https://us.i.posthog.com' },
                { callerLabel: 'registerPostHog' }
            )
            expect(stillFirst).toBe(first)
            expect(errorSpy).toHaveBeenCalledTimes(1)
            expect(String(errorSpy.mock.calls[0]?.[0] ?? '')).toContain('flushAt, host')

            // Evicting the live client and recreating still uses the FIRST explicit registration.
            const nodeCache = (globalThis as Record<symbol, Map<string, unknown>>)[NODE_CACHE_KEY]
            nodeCache.delete('phc_repeat')
            await getOrCreateNodeClient('phc_repeat')
            expect(mockPostHogConstructor).toHaveBeenLastCalledWith(
                'phc_repeat',
                expect.objectContaining({ flushAt: 1, host: 'https://eu.i.posthog.com' })
            )
        } finally {
            errorSpy.mockRestore()
        }
    })

    it('handles late registration after lazy init: keeps live client, logs error, and retains registeredOptions for recreation', async () => {
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
        const { registerNodeClientOptions, getOrCreateNodeClient } = await import('../src/server/clientCache.node')

        try {
            const lazyClient = await getOrCreateNodeClient('phc_late', undefined, { callerLabel: 'createPostHog' })
            const beforeSend = vi.fn((event) => event)

            expect(registerNodeClientOptions('phc_late', { beforeSend, flushAt: 1 })).toBe(true)
            const afterLate = await getOrCreateNodeClient(
                'phc_late',
                { beforeSend, flushAt: 1 },
                { callerLabel: 'registerPostHog' }
            )

            expect(afterLate).toBe(lazyClient)
            expect(mockPostHogConstructor).toHaveBeenCalledTimes(1)
            expect(errorSpy).toHaveBeenCalledTimes(1)
            const msg = String(errorSpy.mock.calls[0]?.[0] ?? '')
            expect(msg).toContain('initialized by createPostHog')
            expect(msg).toContain('from registerPostHog')
            expect(msg).toContain('beforeSend, flushAt')

            // Once the live client is evicted, recreation uses the retained registeredOptions.
            const nodeCache = (globalThis as Record<symbol, Map<string, unknown>>)[NODE_CACHE_KEY]
            nodeCache.delete('phc_late')
            await getOrCreateNodeClient('phc_late')
            expect(mockPostHogConstructor).toHaveBeenCalledTimes(2)
            expect(mockPostHogConstructor).toHaveBeenLastCalledWith(
                'phc_late',
                expect.objectContaining({ beforeSend, flushAt: 1 })
            )
        } finally {
            errorSpy.mockRestore()
        }
    })

    it('resolves project token using explicit > env > sole registered project, and warns on ambiguous multiple projects', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const { registerNodeClientOptions, resolveNodeProjectToken } = await import('../src/server/clientCache.node')

        try {
            // No env, no registrations -> standard missing-token warning
            expect(resolveNodeProjectToken()).toBeUndefined()
            expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('projectToken is required'))
            warnSpy.mockClear()

            // Sole registered project -> returned without warning
            registerNodeClientOptions('phc_sole', { host: 'https://eu.i.posthog.com' })
            expect(resolveNodeProjectToken()).toBe('phc_sole')
            expect(warnSpy).not.toHaveBeenCalled()

            // Explicit overrides sole registered
            expect(resolveNodeProjectToken('phc_explicit')).toBe('phc_explicit')

            // Env var overrides sole registered
            process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = 'phc_env'
            expect(resolveNodeProjectToken()).toBe('phc_env')
            delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN

            // Multiple registered projects without env or explicit -> ambiguous warning
            registerNodeClientOptions('phc_second', { host: 'https://us.i.posthog.com' })
            expect(resolveNodeProjectToken()).toBeUndefined()
            expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Multiple PostHog projects are registered'))

            // Explicit still selects either project cleanly
            expect(resolveNodeProjectToken('phc_sole')).toBe('phc_sole')
            expect(resolveNodeProjectToken('phc_second')).toBe('phc_second')

            // Edge cache stays isolated from Node registrations
            const edgeCache = (globalThis as Record<symbol, Map<string, unknown>>)[EDGE_CACHE_KEY]
            expect(edgeCache.size).toBe(0)
        } finally {
            warnSpy.mockRestore()
        }
    })
})
