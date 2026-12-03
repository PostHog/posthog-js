import { isArray, isFunction } from '@posthog/core'
import type { CaptureResult, PostHog } from 'posthog-js'
import type { MockInstance } from 'vitest'

function clearAllCookies(): void {
    const cookies = document.cookie ? document.cookie.split(';') : []
    for (const cookie of cookies) {
        const eqIdx = cookie.indexOf('=')
        const name = (eqIdx >= 0 ? cookie.slice(0, eqIdx) : cookie).trim()
        if (name) {
            document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`
        }
    }
}

describe('captureGlobalError (real posthog-js integration)', () => {
    const originalEnv = process.env
    let activePostHog: PostHog | undefined
    let fetchSpy: MockInstance<Parameters<typeof globalThis.fetch>, ReturnType<typeof globalThis.fetch>> | undefined
    let xhrSendSpy: MockInstance<Parameters<XMLHttpRequest['send']>, ReturnType<XMLHttpRequest['send']>> | undefined

    beforeEach(() => {
        vi.resetModules()
        activePostHog = undefined
        clearAllCookies()
        window.localStorage.clear()
        window.sessionStorage.clear()
        window.history.replaceState({}, '', 'http://localhost/')
        process.env = { ...originalEnv }
        delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN
        delete process.env.NEXT_PUBLIC_POSTHOG_KEY
        delete process.env.NEXT_PUBLIC_POSTHOG_HOST
        if (isFunction(globalThis.fetch)) {
            fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
                throw new Error('Unexpected fetch call in integration test')
            })
        }
        xhrSendSpy = vi.spyOn(XMLHttpRequest.prototype, 'send').mockImplementation(() => {
            throw new Error('Unexpected XMLHttpRequest.send call in integration test')
        })
    })

    afterEach(async () => {
        try {
            await activePostHog?.shutdown()
            if (fetchSpy) {
                expect(fetchSpy).not.toHaveBeenCalled()
            }
            if (xhrSendSpy) {
                expect(xhrSendSpy).not.toHaveBeenCalled()
            }
        } finally {
            fetchSpy?.mockRestore()
            xhrSendSpy?.mockRestore()
            fetchSpy = undefined
            xhrSendSpy = undefined
            activePostHog = undefined
            clearAllCookies()
            window.localStorage.clear()
            window.sessionStorage.clear()
            window.history.replaceState({}, '', 'http://localhost/')
        }
    })

    afterAll(() => {
        process.env = originalEnv
    })

    it('cold-initializes posthog-js and synchronously emits $exception with digest and hash-stripped $current_url', async () => {
        const token = 'phc_integration_cold_hash'
        const captured: CaptureResult[] = []

        window.history.replaceState({}, '', 'http://localhost/dashboard?tab=overview#secret-token')

        const [{ posthog }, { captureGlobalError }] = await Promise.all([
            import('posthog-js'),
            import('../src/client/captureGlobalError'),
        ])
        activePostHog = posthog

        expect(posthog.__loaded).toBe(false)

        const error = Object.assign(new Error('Root layout exploded'), { digest: 'NEXT_DIGEST_42' })

        captureGlobalError(error, {
            projectToken: token,
            clientOptions: {
                disable_external_dependency_loading: true,
                advanced_disable_feature_flags: true,
                advanced_disable_flags: true,
                before_send: (event) => {
                    if (event) {
                        captured.push(event)
                    }
                    return null
                },
            },
        })

        expect(posthog.__loaded).toBe(true)
        expect(captured).toHaveLength(1)

        const event = captured[0]
        expect(event.event).toBe('$exception')
        expect(isArray(event.properties?.$exception_list)).toBe(true)
        expect((event.properties?.$exception_list as unknown[]).length).toBeGreaterThan(0)
        expect(event.properties?.nextjs_error_digest).toBe('NEXT_DIGEST_42')
        expect(event.properties?.$current_url).toBe('http://localhost/dashboard?tab=overview')
        expect(String(event.properties?.$current_url)).not.toContain('#secret-token')
    })

    it('emits 0 events and writes no identity cookie when opt_out_capturing_by_default is true', async () => {
        const token = 'phc_integration_opt_out_default'
        const captured: CaptureResult[] = []

        const [{ posthog }, { captureGlobalError }] = await Promise.all([
            import('posthog-js'),
            import('../src/client/captureGlobalError'),
        ])
        activePostHog = posthog

        captureGlobalError(new Error('Consent gated crash'), {
            projectToken: token,
            clientOptions: {
                opt_out_capturing_by_default: true,
                disable_external_dependency_loading: true,
                advanced_disable_feature_flags: true,
                advanced_disable_flags: true,
                before_send: (event) => {
                    if (event) {
                        captured.push(event)
                    }
                    return null
                },
            },
        })

        expect(posthog.__loaded).toBe(true)
        expect(captured).toHaveLength(0)
        expect(document.cookie).not.toContain(`ph_${token}_posthog=`)
        expect(window.localStorage.length).toBe(0)
    })

    it('emits 0 events and writes no identity cookie when a pre-existing opt-out cookie is present', async () => {
        const token = 'phc_integration_opt_out_cookie'
        const captured: CaptureResult[] = []

        document.cookie = `__ph_opt_in_out_${token}=0; path=/`

        const [{ posthog }, { captureGlobalError }] = await Promise.all([
            import('posthog-js'),
            import('../src/client/captureGlobalError'),
        ])
        activePostHog = posthog

        captureGlobalError(new Error('Previously opted-out crash'), {
            projectToken: token,
            clientOptions: {
                disable_external_dependency_loading: true,
                advanced_disable_feature_flags: true,
                advanced_disable_flags: true,
                before_send: (event) => {
                    if (event) {
                        captured.push(event)
                    }
                    return null
                },
            },
        })

        expect(posthog.__loaded).toBe(true)
        expect(captured).toHaveLength(0)
        expect(document.cookie).not.toContain(`ph_${token}_posthog=`)
        expect(window.localStorage.length).toBe(0)
    })
})
