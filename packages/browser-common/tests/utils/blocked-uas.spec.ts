import * as core from '@posthog/core'
import { isLikelyBot, type NavigatorUAData } from '../../src/utils/blocked-uas'

vi.mock('@posthog/core', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@posthog/core')>()
    return {
        ...actual,
        isBlockedUA: vi.fn(actual.isBlockedUA),
    }
})

describe('isLikelyBot caching', () => {
    const normalUA =
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/127.0.0.0 Safari/537.36'
    const botUA =
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/122.0.0.0 Safari/537.36'

    beforeEach(() => {
        vi.mocked(core.isBlockedUA).mockClear()
    })

    it('caches results across repeated calls with identical inputs and freshly-created equivalent custom arrays', () => {
        const nav = {
            userAgent: normalUA,
            webdriver: false,
            userAgentData: {
                brands: [
                    { brand: 'Google Chrome', version: '127' },
                    { brand: 'Chromium', version: '127' },
                ],
            },
        } as unknown as Navigator

        // Force a fresh slot before asserting counts
        isLikelyBot({ userAgent: 'warmup-ua' } as Navigator, [])
        vi.mocked(core.isBlockedUA).mockClear()

        const custom = ['custom-bot']
        expect(isLikelyBot(nav, custom)).toBe(false)
        const initialCalls = vi.mocked(core.isBlockedUA).mock.calls.length
        expect(initialCalls).toBe(3) // 1 for UA + 2 for brands

        // Repeated call with same array reference
        expect(isLikelyBot(nav, custom)).toBe(false)
        // Repeated call with freshly created identical array
        expect(isLikelyBot(nav, ['custom-bot'])).toBe(false)
        expect(vi.mocked(core.isBlockedUA)).toHaveBeenCalledTimes(initialCalls)
    })

    it('invalidates when UA, webdriver, userAgentData.brands, or customBlockedUserAgents change', () => {
        const brands = [{ brand: 'Google Chrome', version: '127' }]
        const nav: { userAgent: string; webdriver: boolean; userAgentData: NavigatorUAData } = {
            userAgent: normalUA,
            webdriver: false,
            userAgentData: { brands },
        }
        const custom: string[] = ['unrelated']

        expect(isLikelyBot(nav as unknown as Navigator, custom)).toBe(false)

        // In-place mutation of customBlockedUserAgents (push)
        custom.push('chrome/127')
        expect(isLikelyBot(nav as unknown as Navigator, custom)).toBe(true)

        // In-place mutation of customBlockedUserAgents (element replacement)
        custom[1] = 'other'
        expect(isLikelyBot(nav as unknown as Navigator, custom)).toBe(false)

        // In-place mutation of userAgentData.brands (push)
        brands.push({ brand: 'HeadlessChrome', version: '127' })
        expect(isLikelyBot(nav as unknown as Navigator, custom)).toBe(true)

        // In-place mutation of brand property on existing entry
        brands[1].brand = 'Chromium'
        expect(isLikelyBot(nav as unknown as Navigator, custom)).toBe(false)

        // webdriver change
        nav.webdriver = true
        expect(isLikelyBot(nav as unknown as Navigator, custom)).toBe(true)
        nav.webdriver = false
        expect(isLikelyBot(nav as unknown as Navigator, custom)).toBe(false)

        // UA change
        nav.userAgent = botUA
        expect(isLikelyBot(nav as unknown as Navigator, custom)).toBe(true)
    })

    it('bypasses cache for non-array customBlockedUserAgents values without aliasing []', () => {
        const scannerNav1 = {
            userAgent: 'Mozilla/5.0 (compatible; my-custom-scanner/1.0)',
            webdriver: false,
        } as unknown as Navigator
        const scannerNav2 = {
            userAgent: 'Mozilla/5.0 (compatible; my-other-scanner/1.0)',
            webdriver: false,
        } as unknown as Navigator

        // Non-array string followed by [] must not leak the string result into []
        expect(isLikelyBot(scannerNav1, 'my-custom-scanner' as unknown as string[])).toBe(true)
        expect(isLikelyBot(scannerNav1, [])).toBe(false)

        // [] followed by non-array string must not return the cached [] result
        expect(isLikelyBot(scannerNav2, [])).toBe(false)
        expect(isLikelyBot(scannerNav2, 'my-other-scanner' as unknown as string[])).toBe(true)
    })

    it('does not throw when accessing experimental userAgentData throws or has unexpected shapes', () => {
        const throwingNav = {
            userAgent: normalUA,
            webdriver: false,
            get userAgentData(): NavigatorUAData {
                throw new Error('blocked by policy')
            },
        } as unknown as Navigator

        expect(isLikelyBot(throwingNav, [])).toBe(false)
        expect(
            isLikelyBot(
                {
                    userAgent: botUA,
                    get userAgentData() {
                        throw new Error('blocked')
                    },
                } as unknown as Navigator,
                []
            )
        ).toBe(true)
        expect(isLikelyBot({ userAgentData: { brands: () => ['HeadlessChrome'] } } as unknown as Navigator, [])).toBe(
            false
        )
    })
})
