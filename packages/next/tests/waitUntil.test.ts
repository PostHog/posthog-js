vi.mock('server-only', () => ({}))

const { mockVercelWaitUntil, mockPostHogConstructor } = vi.hoisted(() => ({
    mockVercelWaitUntil: vi.fn(),
    mockPostHogConstructor: vi.fn(),
}))

vi.mock('@vercel/functions', () => ({
    waitUntil: mockVercelWaitUntil,
}))

vi.mock('posthog-node', () => ({
    PostHog: mockPostHogConstructor,
}))

describe('clientCache.node waitUntil auto-detection', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        vi.resetModules()
    })

    it('auto-detects @vercel/functions waitUntil and applies to new clients', async () => {
        const { getOrCreateNodeClient } = await import('../src/server/clientCache.node')

        await getOrCreateNodeClient('phc_test', { host: 'https://test.com' })

        expect(mockPostHogConstructor).toHaveBeenCalledWith(
            'phc_test',
            expect.objectContaining({ waitUntil: mockVercelWaitUntil })
        )
    })

    it('explicit options.waitUntil takes priority over auto-detected', async () => {
        const { getOrCreateNodeClient } = await import('../src/server/clientCache.node')

        const explicitWaitUntil = vi.fn()
        await getOrCreateNodeClient('phc_test3', { host: 'https://test3.com', waitUntil: explicitWaitUntil })

        expect(mockPostHogConstructor).toHaveBeenCalledWith(
            'phc_test3',
            expect.objectContaining({ waitUntil: explicitWaitUntil })
        )
    })

    it('does not warn when a second caller passes the same auto-detected waitUntil, and warns when it differs', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

        try {
            const { getOrCreateNodeClient } = await import('../src/server/clientCache.node')

            await getOrCreateNodeClient('phc_test_waituntil_match', { host: 'https://test-match.com' })
            await getOrCreateNodeClient('phc_test_waituntil_match', {
                host: 'https://test-match.com',
                waitUntil: mockVercelWaitUntil,
            })

            expect(warnSpy).not.toHaveBeenCalled()

            const customWaitUntil = vi.fn()
            await getOrCreateNodeClient('phc_test_waituntil_match', {
                host: 'https://test-match.com',
                waitUntil: customWaitUntil,
            })

            expect(warnSpy).toHaveBeenCalledTimes(1)
            expect(String(warnSpy.mock.calls[0]?.[0] ?? '')).toContain('waitUntil')
        } finally {
            warnSpy.mockRestore()
        }
    })

    it('compares concurrent cold-start callers against the merged auto-detected waitUntil', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

        try {
            const { getOrCreateNodeClient } = await import('../src/server/clientCache.node')

            await Promise.all([
                getOrCreateNodeClient('phc_test_waituntil_concurrent', { host: 'https://test-concurrent.com' }),
                getOrCreateNodeClient('phc_test_waituntil_concurrent', {
                    host: 'https://test-concurrent.com',
                    waitUntil: mockVercelWaitUntil,
                }),
            ])

            expect(warnSpy).not.toHaveBeenCalled()
        } finally {
            warnSpy.mockRestore()
        }
    })
})
