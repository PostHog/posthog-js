import { createLogger } from '../../src/utils/logger'

afterEach(() => vi.unstubAllGlobals())

describe('logger capability lookup', () => {
    it('resolves the browser console when logging, not when constructing a logger', () => {
        vi.stubGlobal('window', undefined)
        const logger = createLogger('[test]', { debugEnabled: true })
        expect(() => logger.info('server')).not.toThrow()
        const log = vi.fn()
        vi.stubGlobal('window', { console: { log } })
        logger.info('browser')
        expect(log).toHaveBeenCalledWith('[PostHog.js] [test]', 'browser')
    })
})

describe('uninitializedWarning', () => {
    // These tests stub window so logger.error staying silent is because debug is off,
    // not because the default node environment has no window.
    let errorSpy: ReturnType<typeof vi.spyOn>
    let windowError: ReturnType<typeof vi.fn>

    beforeEach(() => {
        errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
        windowError = vi.fn()
        vi.stubGlobal('window', { console: { error: windowError, warn: vi.fn(), log: vi.fn(), debug: vi.fn() } })
    })

    afterEach(() => {
        errorSpy.mockRestore()
    })

    it('logs even when debug mode is off', () => {
        const logger = createLogger('[Test]')

        logger.error('a normal error')
        expect(errorSpy).not.toHaveBeenCalled()
        expect(windowError).not.toHaveBeenCalled()

        logger.uninitializedWarning('posthog.capture')
        expect(errorSpy).toHaveBeenCalledWith(
            '[PostHog.js] [Test]',
            'You must initialize PostHog before calling posthog.capture'
        )
    })

    it('logs only once per method', () => {
        const logger = createLogger('[Test]')

        logger.uninitializedWarning('posthog.capture')
        logger.uninitializedWarning('posthog.capture')
        logger.uninitializedWarning('posthog.identify')

        expect(errorSpy).toHaveBeenCalledTimes(2)
    })
})
