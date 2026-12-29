// @vitest-environment jsdom
import { isUndefined } from '@posthog/core'
import * as core from '@posthog/core'
import * as globals from '../../src/utils/globals'
import { getEventProperties } from '../../src/utils/event-utils'

vi.mock('@posthog/core', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@posthog/core')>()
    return {
        ...actual,
        detectOS: vi.fn(actual.detectOS),
        detectWebviewApp: vi.fn(actual.detectWebviewApp),
        detectBrowser: vi.fn(actual.detectBrowser),
        detectBrowserVersion: vi.fn(actual.detectBrowserVersion),
        detectDevice: vi.fn(actual.detectDevice),
        detectDeviceType: vi.fn(actual.detectDeviceType),
    }
})

describe('getEventProperties caching', () => {
    const chromeMacUA =
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
    const androidGsaUA =
        'Mozilla/5.0 (Linux; Android 13; Pixel 7; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.6099.230 Mobile Safari/537.36 GSA/315.0.1'
    const linuxDesktopUA =
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36'

    const originalVendor = Object.getOwnPropertyDescriptor(window.navigator, 'vendor')
    const originalBrave = Object.getOwnPropertyDescriptor(window.navigator, 'brave')
    const originalUserAgentData = Object.getOwnPropertyDescriptor(window.navigator, 'userAgentData')
    const originalMaxTouchPoints = Object.getOwnPropertyDescriptor(window.navigator, 'maxTouchPoints')
    const originalScreenWidth = Object.getOwnPropertyDescriptor(window.screen, 'width')
    const originalScreenHeight = Object.getOwnPropertyDescriptor(window.screen, 'height')
    const originalDevicePixelRatio = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio')

    function restoreDescriptor(target: object, prop: string, descriptor: PropertyDescriptor | undefined) {
        if (descriptor) {
            Object.defineProperty(target, prop, descriptor)
        } else {
            delete (target as Record<string, unknown>)[prop]
        }
    }

    function clearDetectorMocks() {
        vi.mocked(core.detectOS).mockClear()
        vi.mocked(core.detectWebviewApp).mockClear()
        vi.mocked(core.detectBrowser).mockClear()
        vi.mocked(core.detectBrowserVersion).mockClear()
        vi.mocked(core.detectDevice).mockClear()
        vi.mocked(core.detectDeviceType).mockClear()
    }

    beforeEach(() => {
        vi.spyOn(globals, 'userAgent', 'get').mockReturnValue(chromeMacUA)
        Object.defineProperty(window.screen, 'width', { value: 1280, configurable: true })
        Object.defineProperty(window.screen, 'height', { value: 800, configurable: true })
        Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true })
        delete (window.navigator as Record<string, unknown>).brave
        delete (window.navigator as Record<string, unknown>).userAgentData
        Object.defineProperty(window.navigator, 'maxTouchPoints', { value: 0, configurable: true })
        Object.defineProperty(window.navigator, 'vendor', { value: 'Google Inc.', configurable: true })
    })

    afterEach(() => {
        vi.restoreAllMocks()
        restoreDescriptor(window.navigator, 'vendor', originalVendor)
        restoreDescriptor(window.navigator, 'brave', originalBrave)
        restoreDescriptor(window.navigator, 'userAgentData', originalUserAgentData)
        restoreDescriptor(window.navigator, 'maxTouchPoints', originalMaxTouchPoints)
        restoreDescriptor(window.screen, 'width', originalScreenWidth)
        restoreDescriptor(window.screen, 'height', originalScreenHeight)
        restoreDescriptor(window, 'devicePixelRatio', originalDevicePixelRatio)
    })

    it('caches static UA/device properties across repeated calls while computing dynamic fields fresh', () => {
        // Warm cache with a different UA so the test starts from a guaranteed miss
        vi.spyOn(globals, 'userAgent', 'get').mockReturnValue(linuxDesktopUA)
        getEventProperties()

        vi.spyOn(globals, 'userAgent', 'get').mockReturnValue(chromeMacUA)
        clearDetectorMocks()

        const first = getEventProperties()
        const second = getEventProperties()

        expect(core.detectOS).toHaveBeenCalledTimes(1)
        expect(core.detectWebviewApp).toHaveBeenCalledTimes(1)
        expect(core.detectBrowser).toHaveBeenCalledTimes(1)
        expect(core.detectBrowserVersion).toHaveBeenCalledTimes(1)
        expect(core.detectDevice).toHaveBeenCalledTimes(1)
        expect(core.detectDeviceType).toHaveBeenCalledTimes(1)

        expect(second.$os).toBe(first.$os)
        expect(second.$os_version).toBe(first.$os_version)
        expect(second.$browser).toBe('Chrome')
        expect(second.$browser_version).toBe(120)
        expect(second.$device_type).toBe('Desktop')
        expect(second.$raw_user_agent).toBe(chromeMacUA)
        expect(second.$insert_id).not.toBe(first.$insert_id)
    })

    it('returns a fresh object so mutating the result does not corrupt the cache', () => {
        const first = getEventProperties()
        first.$browser = 'Mutated'
        delete first.$os
        first.$extra = 'leaked'

        const second = getEventProperties()
        expect(second.$browser).toBe('Chrome')
        expect(second.$os).toBe('Mac OS X')
        expect(isUndefined(second.$extra)).toBe(true)
    })

    it('invalidates when userAgent, vendor, brave hint, or detectGoogleSearchApp changes', () => {
        vi.spyOn(globals, 'userAgent', 'get').mockReturnValue(androidGsaUA)
        expect(getEventProperties(false, undefined, false).$browser).toBe('Chrome')
        expect(getEventProperties(false, undefined, true).$browser).toBe('Google Search App')

        vi.spyOn(globals, 'userAgent', 'get').mockReturnValue(chromeMacUA)
        expect(getEventProperties().$browser).toBe('Chrome')
        expect(getEventProperties().$browser_version).toBe(120)

        Object.defineProperty(window.navigator, 'brave', { value: {}, configurable: true })
        const braveProps = getEventProperties()
        expect(braveProps.$browser).toBe('Brave')
        expect(braveProps.$browser_version).toBeNull()

        delete (window.navigator as Record<string, unknown>).brave
        expect(getEventProperties().$browser).toBe('Chrome')

        // Vendor change invalidates cache (Apple vendor flips generic UA to Safari)
        vi.spyOn(globals, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')
        Object.defineProperty(window.navigator, 'vendor', { value: '', configurable: true })
        expect(getEventProperties().$browser).toBeUndefined()
        Object.defineProperty(window.navigator, 'vendor', { value: 'Apple Computer, Inc.', configurable: true })
        expect(getEventProperties().$browser).toBe('Safari')
    })

    it('invalidates when device hints, screen dimensions, or devicePixelRatio change', () => {
        vi.spyOn(globals, 'userAgent', 'get').mockReturnValue(linuxDesktopUA)
        Object.defineProperty(window.navigator, 'userAgentData', {
            value: { platform: 'Android' },
            configurable: true,
        })
        Object.defineProperty(window.navigator, 'maxTouchPoints', { value: 5, configurable: true })
        Object.defineProperty(window.screen, 'width', { value: 1280, configurable: true })
        Object.defineProperty(window.screen, 'height', { value: 800, configurable: true })
        Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true })

        expect(getEventProperties().$device_type).toBe('Tablet')

        // Changing DPR shifts shortSideDp from 800dp to 400dp -> Mobile
        Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true })
        expect(getEventProperties().$device_type).toBe('Mobile')

        // Changing screen dimensions back to wide dp -> Tablet
        Object.defineProperty(window.screen, 'width', { value: 2560, configurable: true })
        Object.defineProperty(window.screen, 'height', { value: 1600, configurable: true })
        expect(getEventProperties().$device_type).toBe('Tablet')

        // Changing maxTouchPoints to 0 -> Desktop
        Object.defineProperty(window.navigator, 'maxTouchPoints', { value: 0, configurable: true })
        expect(getEventProperties().$device_type).toBe('Desktop')

        // Changing userAgentData.platform -> Tablet vs Desktop
        Object.defineProperty(window.navigator, 'maxTouchPoints', { value: 5, configurable: true })
        expect(getEventProperties().$device_type).toBe('Tablet')
        Object.defineProperty(window.navigator, 'userAgentData', {
            value: { platform: 'Linux' },
            configurable: true,
        })
        expect(getEventProperties().$device_type).toBe('Desktop')
    })

    it('omits empty $timezone and NaN $timezone_offset while preserving UTC offset 0', () => {
        vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
            timeZone: '',
        } as Intl.ResolvedDateTimeFormatOptions)
        vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(NaN)

        const emptyProps = getEventProperties()
        expect(emptyProps).not.toHaveProperty('$timezone')
        expect(emptyProps).not.toHaveProperty('$timezone_offset')

        vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(0)
        const utcProps = getEventProperties()
        expect(utcProps).not.toHaveProperty('$timezone')
        expect(utcProps.$timezone_offset).toBe(0)
    })
})
