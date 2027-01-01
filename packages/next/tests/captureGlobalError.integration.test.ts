import React from 'react'
import { render } from '@testing-library/react'
import { isArray, isFunction } from '@posthog/core'
import type { CaptureResult, PostHog } from 'posthog-js'
import type { MockInstance } from 'vitest'

const COLD_PATH_INSTANCE_PREFIX = '__posthog_next_global_error_'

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

async function shutdownAllInstances(primary: PostHog | undefined): Promise<void> {
    if (!primary) {
        return
    }
    const record = primary as unknown as Record<string, unknown>
    for (const key of Object.keys(record)) {
        if (!key.startsWith(COLD_PATH_INSTANCE_PREFIX)) {
            continue
        }
        const named = record[key] as PostHog | undefined
        if (named?.__loaded && isFunction(named.shutdown)) {
            await named.shutdown()
        }
    }
    if (primary.__loaded) {
        await primary.shutdown()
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
            await shutdownAllInstances(activePostHog)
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

    it('cold-initializes an isolated named instance and synchronously emits $exception without loading the primary singleton or mutating storage', async () => {
        const token = 'phc_integration_cold_hash'
        const captured: CaptureResult[] = []
        const sessionPropsKey = `ph_${token}_session_registered_properties`
        window.sessionStorage.setItem(sessionPropsKey, JSON.stringify(['existing_prop']))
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
                before_send: (event) => {
                    if (event) {
                        captured.push(event)
                    }
                    return null
                },
            },
        })

        expect(posthog.__loaded).toBe(false)
        expect(document.cookie).toBe('')
        expect(window.localStorage.length).toBe(0)
        expect(window.sessionStorage.getItem(sessionPropsKey)).toBe(JSON.stringify(['existing_prop']))
        expect(captured).toHaveLength(1)

        const event = captured[0]
        expect(event.event).toBe('$exception')
        expect(isArray(event.properties?.$exception_list)).toBe(true)
        expect((event.properties?.$exception_list as unknown[]).length).toBeGreaterThan(0)
        expect(event.properties?.nextjs_error_digest).toBe('NEXT_DIGEST_42')
        expect(event.properties?.$current_url).toBe('http://localhost/dashboard?tab=overview')
        expect(String(event.properties?.$current_url)).not.toContain('#secret-token')
    })

    it('allows ClientPostHogProvider to initialize the primary singleton normally after a cold-path error and reset()', async () => {
        const coldToken = 'phc_integration_fallback_tenant'
        const appToken = 'phc_integration_app_tenant'
        const coldCaptured: CaptureResult[] = []
        const primaryCaptured: CaptureResult[] = []

        const [{ posthog }, { captureGlobalError }, { ClientPostHogProvider }] = await Promise.all([
            import('posthog-js'),
            import('../src/client/captureGlobalError'),
            import('../src/client/ClientPostHogProvider'),
        ])
        activePostHog = posthog

        captureGlobalError(new Error('Cold root layout crash'), {
            projectToken: coldToken,
            clientOptions: {
                before_send: (event) => {
                    if (event) {
                        coldCaptured.push(event)
                    }
                    return null
                },
            },
        })

        expect(posthog.__loaded).toBe(false)
        expect(coldCaptured).toHaveLength(1)
        expect(document.cookie).toBe('')
        expect(window.localStorage.length).toBe(0)

        // Simulate reset() re-rendering the root layout with <ClientPostHogProvider>
        render(
            React.createElement(
                ClientPostHogProvider,
                {
                    projectToken: appToken,
                    clientOptions: {
                        api_host: '/ingest',
                        opt_out_capturing_by_default: true,
                        opt_out_capturing_persistence_type: 'cookie',
                        opt_out_persistence_by_default: true,
                        disable_external_dependency_loading: true,
                        advanced_disable_feature_flags: true,
                        advanced_disable_flags: true,
                        before_send: (event) => {
                            if (event) {
                                primaryCaptured.push(event)
                            }
                            return null
                        },
                    },
                },
                React.createElement('div', null, 'Recovered app')
            )
        )

        expect(posthog.__loaded).toBe(true)
        expect(posthog.config.token).toBe(appToken)
        expect(posthog.config.api_host).toBe('/ingest')
        expect(posthog.config.opt_out_capturing_by_default).toBe(true)
        expect(posthog.has_opted_out_capturing()).toBe(true)

        // Subsequent captureGlobalError takes the warm primary path and respects its consent config
        captureGlobalError(new Error('Post-reset crash while opted out'))
        expect(coldCaptured).toHaveLength(1)
        expect(primaryCaptured).toHaveLength(0)
        expect(document.cookie).not.toContain(`ph_${appToken}_posthog=`)
        expect(window.localStorage.length).toBe(0)

        // Once the user opts in, warm captureGlobalError sends to the app's primary singleton
        posthog.opt_in_capturing()
        captureGlobalError(new Error('Post-reset crash after opt-in'))
        expect(coldCaptured).toHaveLength(1)
        expect(primaryCaptured.filter((e) => e.event === '$exception')).toHaveLength(1)
    })

    it('preserves returning-user storage and isolates history/loaded/tracing when sharing PostHogProvider clientOptions for the same project', async () => {
        const token = 'phc_integration_shared_opts'
        const storageKey = `ph_${token}_posthog`
        const sessionPropsKey = `ph_${token}_session_registered_properties`
        const existingIdentity = JSON.stringify({ distinct_id: 'user-existing-123', $device_id: 'device-123' })
        const existingSessionProps = JSON.stringify(['session_prop'])
        document.cookie = `${storageKey}=${encodeURIComponent(existingIdentity)}; path=/`
        window.localStorage.setItem(storageKey, existingIdentity)
        window.sessionStorage.setItem(sessionPropsKey, existingSessionProps)

        const coldCaptured: CaptureResult[] = []
        const primaryCaptured: CaptureResult[] = []
        const loadedSpy = vi.fn()
        const createElementSpy = vi.spyOn(document, 'createElement')
        const originalPushState = window.history.pushState
        const originalReplaceState = window.history.replaceState

        try {
            const [{ posthog }, { captureGlobalError }, { ClientPostHogProvider }] = await Promise.all([
                import('posthog-js'),
                import('../src/client/captureGlobalError'),
                import('../src/client/ClientPostHogProvider'),
            ])
            activePostHog = posthog

            const sharedClientOptions = {
                api_host: '/ingest',
                persistence: 'localStorage+cookie' as const,
                persistence_name: `${token}_posthog`,
                capture_pageview: 'history_change' as const,
                autocapture: true,
                tracing_headers: ['localhost'],
                loaded: loadedSpy,
                disable_session_recording: false,
                disable_surveys: false,
                before_send: (event: CaptureResult | null) => {
                    if (event) {
                        coldCaptured.push(event)
                    }
                    return null
                },
            }

            captureGlobalError(new Error('Cold crash with shared clientOptions'), {
                projectToken: token,
                clientOptions: sharedClientOptions,
            })

            expect(posthog.__loaded).toBe(false)
            expect(coldCaptured).toHaveLength(1)
            expect(loadedSpy).not.toHaveBeenCalled()
            expect(
                (window.history.pushState as unknown as { __posthog_wrapped__?: boolean }).__posthog_wrapped__
            ).toBeUndefined()
            expect(
                createElementSpy.mock.calls.filter(([tagName]) => String(tagName).toLowerCase() === 'script')
            ).toHaveLength(0)
            expect(window.localStorage.getItem(storageKey)).toBe(existingIdentity)
            expect(window.sessionStorage.getItem(sessionPropsKey)).toBe(existingSessionProps)
            expect(document.cookie).toContain(`${storageKey}=${encodeURIComponent(existingIdentity)}`)

            // After reset(), <ClientPostHogProvider> mounts with the same project token and shared options
            render(
                React.createElement(
                    ClientPostHogProvider,
                    {
                        projectToken: token,
                        clientOptions: {
                            ...sharedClientOptions,
                            disable_external_dependency_loading: true,
                            advanced_disable_feature_flags: true,
                            advanced_disable_flags: true,
                            before_send: (event: CaptureResult | null) => {
                                if (event) {
                                    primaryCaptured.push(event)
                                }
                                return null
                            },
                        },
                    },
                    React.createElement('div', null, 'Recovered same-project app')
                )
            )

            expect(posthog.__loaded).toBe(true)
            expect(posthog.config.token).toBe(token)
            expect(posthog.config.api_host).toBe('/ingest')
            expect(posthog.get_distinct_id()).toBe('user-existing-123')
            expect(loadedSpy).toHaveBeenCalledTimes(1)
            expect(loadedSpy).toHaveBeenCalledWith(posthog)
            expect((window.history.pushState as unknown as { __posthog_wrapped__?: boolean }).__posthog_wrapped__).toBe(
                true
            )

            // Flush posthog-js's 1ms initial-pageview timer before test teardown so it cannot leak into later tests
            await new Promise((resolve) => setTimeout(resolve, 10))

            captureGlobalError(new Error('Warm crash after same-project recovery'))
            expect(coldCaptured).toHaveLength(1)
            expect(primaryCaptured.filter((e) => e.event === '$exception')).toHaveLength(1)
        } finally {
            createElementSpy.mockRestore()
            window.history.pushState = originalPushState
            window.history.replaceState = originalReplaceState
        }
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
                before_send: (event) => {
                    if (event) {
                        captured.push(event)
                    }
                    return null
                },
            },
        })

        expect(posthog.__loaded).toBe(false)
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
                before_send: (event) => {
                    if (event) {
                        captured.push(event)
                    }
                    return null
                },
            },
        })

        expect(posthog.__loaded).toBe(false)
        expect(captured).toHaveLength(0)
        expect(document.cookie).not.toContain(`ph_${token}_posthog=`)
        expect(window.localStorage.length).toBe(0)
    })

    it('handles repeated cold-path calls with the same token and with a different explicit projectToken cleanly', async () => {
        const tokenA = 'phc_integration_repeat_a'
        const tokenB = 'phc_integration_repeat_b'
        const capturedA: CaptureResult[] = []
        const capturedB: CaptureResult[] = []
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

        try {
            const [{ posthog }, { captureGlobalError }] = await Promise.all([
                import('posthog-js'),
                import('../src/client/captureGlobalError'),
            ])
            activePostHog = posthog

            captureGlobalError(new Error('First tenant A error'), {
                projectToken: tokenA,
                clientOptions: {
                    before_send: (event) => {
                        if (event) {
                            capturedA.push(event)
                        }
                        return null
                    },
                },
            })

            captureGlobalError(new Error('Second tenant A error'), {
                projectToken: tokenA,
            })

            captureGlobalError(new Error('Tenant B error'), {
                projectToken: tokenB,
                clientOptions: {
                    before_send: (event) => {
                        if (event) {
                            capturedB.push(event)
                        }
                        return null
                    },
                },
            })

            expect(posthog.__loaded).toBe(false)
            expect(capturedA).toHaveLength(2)
            expect(capturedB).toHaveLength(1)
            expect(capturedA.every((e) => e.event === '$exception')).toBe(true)
            expect(capturedB[0].event).toBe('$exception')
            expect(warnSpy).not.toHaveBeenCalled()
            expect(document.cookie).toBe('')
            expect(window.localStorage.length).toBe(0)
        } finally {
            warnSpy.mockRestore()
        }
    })

    it('attributes cold-path $exception to existing cookie user, active UUIDv7 session, and $exception_source without leaking under cookieless_mode: always', async () => {
        const { uuidv7 } = await import('@posthog/core')
        const now = Date.now()
        const activeSessionId = uuidv7()
        const expiredSessionId = uuidv7()
        const token = 'phc_integration_cookie_id'
        const expiredToken = 'phc_integration_expired_sess'
        const cookielessToken = 'phc_integration_cookieless'

        document.cookie = `ph_${token}_posthog=${encodeURIComponent(
            JSON.stringify({
                distinct_id: 'user-existing-123',
                $device_id: 'device-123',
                $user_state: 'identified',
                $sesid: [now - 60_000, activeSessionId, now - 120_000],
            })
        )}; path=/`
        document.cookie = `ph_${expiredToken}_posthog=${encodeURIComponent(
            JSON.stringify({
                distinct_id: 'user-expired-sess',
                $device_id: 'device-expired',
                $user_state: 'identified',
                $sesid: [now - 45 * 60 * 1000, expiredSessionId, now - 60 * 60 * 1000],
            })
        )}; path=/`
        document.cookie = `ph_${cookielessToken}_posthog=${encodeURIComponent(
            JSON.stringify({
                distinct_id: 'user-should-not-leak',
                $device_id: 'device-should-not-leak',
                $user_state: 'identified',
                $sesid: [now - 10_000, activeSessionId, now - 20_000],
            })
        )}; path=/`

        const capturedActive: CaptureResult[] = []
        const capturedExpired: CaptureResult[] = []
        const capturedCookieless: CaptureResult[] = []

        const [{ posthog }, { captureGlobalError }] = await Promise.all([
            import('posthog-js'),
            import('../src/client/captureGlobalError'),
        ])
        activePostHog = posthog

        captureGlobalError(new Error('Returning user cold crash'), {
            projectToken: token,
            clientOptions: {
                before_send: (event) => {
                    if (event) {
                        capturedActive.push(event)
                    }
                    return null
                },
            },
        })

        captureGlobalError(new Error('Expired session cold crash'), {
            projectToken: expiredToken,
            clientOptions: {
                before_send: (event) => {
                    if (event) {
                        capturedExpired.push(event)
                    }
                    return null
                },
            },
        })

        captureGlobalError(new Error('Cookieless cold crash'), {
            projectToken: cookielessToken,
            clientOptions: {
                cookieless_mode: 'always',
                before_send: (event) => {
                    if (event) {
                        capturedCookieless.push(event)
                    }
                    return null
                },
            },
        })

        expect(capturedActive).toHaveLength(1)
        expect(capturedActive[0].properties?.distinct_id).toBe('user-existing-123')
        expect(capturedActive[0].properties?.$session_id).toBe(activeSessionId)
        expect(capturedActive[0].properties?.$exception_source).toBe('nextjs.global_error')

        expect(capturedExpired).toHaveLength(1)
        expect(capturedExpired[0].properties?.distinct_id).toBe('user-expired-sess')
        expect(capturedExpired[0].properties?.$session_id).not.toBe(expiredSessionId)

        expect(capturedCookieless).toHaveLength(1)
        expect(capturedCookieless[0].properties?.$cookieless_mode).toBe(true)
        expect(capturedCookieless[0].properties?.distinct_id).not.toBe('user-should-not-leak')
    })

    it('routes warm-path captureGlobalError with a different explicit projectToken to an isolated named instance', async () => {
        const tokenA = 'phc_integration_warm_a'
        const tokenB = 'phc_integration_warm_b'
        const capturedA: CaptureResult[] = []
        const capturedB: CaptureResult[] = []

        const [{ posthog }, { captureGlobalError }] = await Promise.all([
            import('posthog-js'),
            import('../src/client/captureGlobalError'),
        ])
        activePostHog = posthog

        posthog.init(tokenA, {
            persistence: 'memory',
            disable_external_dependency_loading: true,
            advanced_disable_feature_flags: true,
            advanced_disable_flags: true,
            before_send: (event) => {
                if (event) {
                    capturedA.push(event)
                }
                return null
            },
        })

        captureGlobalError(new Error('Warm project B crash'), {
            projectToken: tokenB,
            clientOptions: {
                before_send: (event) => {
                    if (event) {
                        capturedB.push(event)
                    }
                    return null
                },
            },
        })

        expect(capturedA.filter((e) => e.event === '$exception')).toHaveLength(0)
        expect(capturedB.filter((e) => e.event === '$exception')).toHaveLength(1)
        expect(capturedB[0].properties?.$exception_source).toBe('nextjs.global_error')
    })
})
