/**
 * @vitest-environment node
 */

import { posthog as posthogJs } from 'posthog-js'
import { captureGlobalError } from '../src/client/captureGlobalError'

vi.mock('posthog-js', () => {
    const posthog = {
        __loaded: false,
        init: vi.fn(),
        captureException: vi.fn(),
    }

    return {
        __esModule: true,
        default: { default: posthog, posthog },
        posthog,
    }
})

const mockPostHogJs = posthogJs as vi.Mocked<typeof posthogJs> & { __loaded: boolean }

describe('captureGlobalError (SSR / non-browser runtime)', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockPostHogJs.__loaded = false
    })

    it('is a safe no-op when window is undefined', () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation()

        try {
            expect(typeof window).toBe('undefined')
            expect(() =>
                captureGlobalError(new Error('SSR failure'), {
                    projectToken: 'phc_test123',
                    properties: { source: 'ssr' },
                })
            ).not.toThrow()

            expect(mockPostHogJs.init).not.toHaveBeenCalled()
            expect(mockPostHogJs.captureException).not.toHaveBeenCalled()
            expect(warnSpy).not.toHaveBeenCalled()
        } finally {
            warnSpy.mockRestore()
        }
    })

    it('is still a no-op on SSR even if posthog-js reports __loaded = true', () => {
        mockPostHogJs.__loaded = true

        captureGlobalError(new Error('SSR already loaded'))

        expect(mockPostHogJs.init).not.toHaveBeenCalled()
        expect(mockPostHogJs.captureException).not.toHaveBeenCalled()
    })
})
