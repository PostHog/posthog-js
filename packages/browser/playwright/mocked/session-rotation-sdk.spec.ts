import { Page, Request } from '@playwright/test'
import { expect, test, WindowWithPostHog } from './utils/posthog-playwright-test-base'
import { start } from './utils/setup'

const TEST_TIMEOUT_SECONDS = 60 // clamped minimum in SessionIdManager
const IDLE_ADVANCE_MS = (TEST_TIMEOUT_SECONDS + 5) * 1000
const MAX_SESSION_LENGTH_MS = 24 * 60 * 60 * 1000

const baseStartOptions = {
    waitForFlags: true,
    options: {
        session_idle_timeout_seconds: TEST_TIMEOUT_SECONDS,
        disable_session_recording: true,
    },
    flagsResponseOverrides: {
        sessionRecording: undefined,
        capturePerformance: true,
        autocapture_opt_out: true,
    },
    url: '/playground/cypress/index.html',
}

async function getSessionAndWindowId(page: Page): Promise<{ sessionId: string; windowId: string }> {
    return page.evaluate(() => {
        const ph = (window as WindowWithPostHog).posthog!
        const { sessionId, windowId } = ph.sessionManager!.checkAndGetSessionAndWindowId(true)
        return { sessionId, windowId }
    })
}

async function expireSessionByIdle(page: Page): Promise<void> {
    await page.evaluate((idleMs: number) => {
        const ph = (window as WindowWithPostHog).posthog!
        const persistence = ph.persistence as any
        const sessionManager = ph.sessionManager as any
        const [, sessionId, startTimestamp] = persistence.props['$sesid']
        const staleActivity = Date.now() - idleMs
        persistence.register({ $sesid: [staleActivity, sessionId, startTimestamp] })
        persistence.flush?.()
        sessionManager._sessionActivityTimestamp = staleActivity
    }, IDLE_ADVANCE_MS)
}

async function expireSessionByMaxLength(page: Page): Promise<void> {
    await page.evaluate((maxLengthMs: number) => {
        const ph = (window as WindowWithPostHog).posthog!
        const persistence = ph.persistence as any
        const sessionManager = ph.sessionManager as any
        const [, sessionId] = persistence.props['$sesid']
        const now = Date.now()
        // Keep activity recent so activityTimeout stays false while startTimestamp exceeds 24h
        const oldStart = now - maxLengthMs - 5_000
        persistence.register({ $sesid: [now, sessionId, oldStart] })
        persistence.flush?.()
        sessionManager._sessionActivityTimestamp = now
        sessionManager._sessionStartTimestamp = oldStart
    }, MAX_SESSION_LENGTH_MS)
}

test.describe('SDK-wide session rotation', () => {
    test.describe('register_for_session properties', () => {
        test('clears session-registered properties on idle timeout, 24h max length, and reset, but preserves them on reload', async ({
            page,
            context,
        }) => {
            await start(baseStartOptions, page, context)
            await page.expectCapturedEventsToBe(['$pageview'])
            await page.resetCapturedEvents()

            // Register session properties and verify they survive reload
            const initial = await getSessionAndWindowId(page)
            await page.evaluate(() => {
                const ph = (window as WindowWithPostHog).posthog!
                ph.register_for_session({ flow: 'checkout', step: 1 })
                ph.capture('before_reload')
            })
            let events = await page.capturedEvents()
            expect(events[0].properties).toMatchObject({
                $session_id: initial.sessionId,
                $window_id: initial.windowId,
                flow: 'checkout',
                step: 1,
            })

            await start({ ...baseStartOptions, type: 'reload' }, page, context)
            await page.resetCapturedEvents()
            await page.evaluate(() => {
                ;(window as WindowWithPostHog).posthog!.capture('after_reload')
            })
            events = await page.capturedEvents()
            expect(events[0].properties).toMatchObject({
                $session_id: initial.sessionId,
                $window_id: initial.windowId,
                flow: 'checkout',
                step: 1,
            })

            // 1. Idle timeout clears session-registered properties
            await page.resetCapturedEvents()
            await expireSessionByIdle(page)
            await page.evaluate(() => {
                ;(window as WindowWithPostHog).posthog!.capture('after_idle_rotation')
            })
            events = await page.capturedEvents()
            const afterIdleSessionId = events[0].properties.$session_id
            expect(afterIdleSessionId).not.toBe(initial.sessionId)
            expect(events[0].properties.flow).toBeUndefined()
            expect(events[0].properties.step).toBeUndefined()

            // 2. 24h max-length rotation clears session-registered properties
            await page.resetCapturedEvents()
            await page.evaluate(() => {
                ;(window as WindowWithPostHog).posthog!.register_for_session({ flow: 'long_session' })
            })
            await expireSessionByMaxLength(page)
            await page.evaluate(() => {
                ;(window as WindowWithPostHog).posthog!.capture('after_24h_rotation')
            })
            events = await page.capturedEvents()
            const after24hSessionId = events[0].properties.$session_id
            expect(after24hSessionId).not.toBe(afterIdleSessionId)
            expect(events[0].properties.flow).toBeUndefined()

            // 3. posthog.reset() clears session-registered properties
            await page.resetCapturedEvents()
            await page.evaluate(() => {
                const ph = (window as WindowWithPostHog).posthog!
                ph.register_for_session({ flow: 'before_reset' })
                ph.reset()
                ph.capture('after_reset')
            })
            events = await page.capturedEvents()
            expect(events[0].properties.$session_id).not.toBe(after24hSessionId)
            expect(events[0].properties.flow).toBeUndefined()
        })

        test('clears session-registered properties on cross-tab session adoption while keeping tab window ID', async ({
            page,
            context,
        }) => {
            const crossTabOptions = {
                ...baseStartOptions,
                options: {
                    ...baseStartOptions.options,
                    // Cross-tab per-key SESSION_ID refresh hardening (ships with defaults >= 2026-05-30)
                    persistence_save_debounce_ms: 250,
                },
            }
            await page.clock.install()
            await start(crossTabOptions, page, context)
            const tabA = page
            const tabAInitial = await getSessionAndWindowId(tabA)
            const baseNow = await tabA.evaluate(() => Date.now())

            await tabA.evaluate(() => {
                const ph = (window as WindowWithPostHog).posthog!
                ph.register_for_session({ tab_a_prop: 'stale' })
                ph.persistence?.flush?.()
            })

            // Open Tab B in the same context (shared localStorage, distinct sessionStorage/windowId)
            const tabB = await context.newPage()
            await tabB.clock.install({ time: baseNow })
            await start(crossTabOptions, tabB, context)
            const tabBInitial = await getSessionAndWindowId(tabB)
            expect(tabBInitial.sessionId).toBe(tabAInitial.sessionId)
            expect(tabBInitial.windowId).not.toBe(tabAInitial.windowId)

            // Tab B rotates the session naturally via idle timeout and writes the new active session to storage
            const tabBRotateTime = baseNow + IDLE_ADVANCE_MS
            await tabB.clock.setSystemTime(tabBRotateTime)
            await tabB.evaluate(() => {
                const ph = (window as WindowWithPostHog).posthog!
                ph.capture('tab_b_new_session')
                ph.persistence?.flush?.()
            })
            const tabBNew = await getSessionAndWindowId(tabB)
            expect(tabBNew.sessionId).not.toBe(tabAInitial.sessionId)

            // Tab A jumps past its own idle timeout (10s after Tab B rotated), refreshes from storage,
            // and naturally adopts Tab B's fresh session with crossTabAdoption: true
            await tabA.resetCapturedEvents()
            await tabA.clock.setSystemTime(tabBRotateTime + 10_000)
            await tabA.evaluate(() => {
                const ph = (window as WindowWithPostHog).posthog!
                ;(window as any).__sessionChanges = []
                ph.onSessionId((sessionId, windowId, changeReason) => {
                    if (changeReason) {
                        ;(window as any).__sessionChanges.push({ sessionId, windowId, changeReason })
                    }
                })
                ph.capture('tab_a_after_adoption')
            })

            const tabAEvents = await tabA.capturedEvents()
            const adoptedChanges = await tabA.evaluate(() => (window as any).__sessionChanges)

            expect(adoptedChanges).toEqual([
                {
                    sessionId: tabBNew.sessionId,
                    windowId: tabAInitial.windowId,
                    changeReason: {
                        noSessionId: false,
                        activityTimeout: false,
                        sessionPastMaximumLength: false,
                        crossTabAdoption: true,
                    },
                },
            ])
            expect(tabAEvents[0].properties.$session_id).toBe(tabBNew.sessionId)
            expect(tabAEvents[0].properties.$window_id).toBe(tabAInitial.windowId)
            expect(tabAEvents[0].properties.tab_a_prop).toBeUndefined()
        })
    })

    test.describe('SessionPropsManager ($session_entry_* properties)', () => {
        test('preserves entry props within a session and regenerates them on idle timeout, 24h cap, and reset', async ({
            page,
            context,
        }) => {
            await start(
                {
                    ...baseStartOptions,
                    url: '/playground/cypress/index.html?utm_source=initial_src',
                },
                page,
                context
            )

            const initialEvents = await page.capturedEvents()
            expect(initialEvents[0].event).toBe('$pageview')
            const initialSessionId = initialEvents[0].properties.$session_id
            expect(initialEvents[0].properties.$session_entry_utm_source).toBe('initial_src')
            expect(initialEvents[0].properties.$session_entry_url).toContain('utm_source=initial_src')

            // SPA navigation within the same session keeps the original entry props
            await page.resetCapturedEvents()
            await page.evaluate(() => {
                window.history.pushState({}, '', '/playground/cypress/index.html?utm_source=mid_session_src')
                ;(window as WindowWithPostHog).posthog!.capture('mid_session')
            })
            let events = await page.capturedEvents()
            expect(events[0].properties.$session_id).toBe(initialSessionId)
            expect(events[0].properties.$session_entry_utm_source).toBe('initial_src')

            // Idle rotation regenerates entry props from the current URL
            await page.resetCapturedEvents()
            await expireSessionByIdle(page)
            await page.evaluate(() => {
                window.history.pushState({}, '', '/playground/cypress/index.html?utm_source=after_idle_src')
                ;(window as WindowWithPostHog).posthog!.capture('after_idle')
            })
            events = await page.capturedEvents()
            const idleSessionId = events[0].properties.$session_id
            expect(idleSessionId).not.toBe(initialSessionId)
            expect(events[0].properties.$session_entry_utm_source).toBe('after_idle_src')
            expect(events[0].properties.$session_entry_url).toContain('utm_source=after_idle_src')

            // 24h max-length rotation regenerates entry props
            await page.resetCapturedEvents()
            await expireSessionByMaxLength(page)
            await page.evaluate(() => {
                window.history.pushState({}, '', '/playground/cypress/index.html?utm_source=after_24h_src')
                ;(window as WindowWithPostHog).posthog!.capture('after_24h')
            })
            events = await page.capturedEvents()
            const maxLenSessionId = events[0].properties.$session_id
            expect(maxLenSessionId).not.toBe(idleSessionId)
            expect(events[0].properties.$session_entry_utm_source).toBe('after_24h_src')

            // posthog.reset() regenerates entry props on the next event
            await page.resetCapturedEvents()
            await page.evaluate(() => {
                window.history.pushState({}, '', '/playground/cypress/index.html?utm_source=after_reset_src')
                const ph = (window as WindowWithPostHog).posthog!
                ph.reset()
                ph.capture('after_reset')
            })
            events = await page.capturedEvents()
            expect(events[0].properties.$session_id).not.toBe(maxLenSessionId)
            expect(events[0].properties.$session_entry_utm_source).toBe('after_reset_src')
        })
    })

    test.describe('PageViewManager ($prev_pageview_* state)', () => {
        // FIXME: Real bug in posthog-core.ts — PageViewManager is constructed in PostHog.constructor()
        // (before SessionIdManager is created in _init()), so PageViewManager._setupSessionRotationHandler()
        // sees sessionManager === undefined and never subscribes to onSessionId on normal init.
        test.fixme('resets previous pageview context across idle rotation, 24h cap, and reset', async ({
            page,
            context,
        }) => {
            await start(baseStartOptions, page, context)

            const initialEvents = await page.capturedEvents()
            expect(initialEvents[0].event).toBe('$pageview')
            const pv1Id = initialEvents[0].properties.$pageview_id
            expect(pv1Id).toBeTruthy()

            // Second $pageview in same session links back to pv1
            await page.resetCapturedEvents()
            await page.evaluate(() => {
                window.history.pushState({}, '', '/playground/cypress/index.html?page=2')
                ;(window as WindowWithPostHog).posthog!.capture('$pageview')
            })
            let events = await page.capturedEvents()
            expect(events[0].properties.$prev_pageview_id).toBe(pv1Id)

            // Idle rotation clears pageview state so the next $pageview has no $prev_pageview_id
            await page.resetCapturedEvents()
            await expireSessionByIdle(page)
            await page.evaluate(() => {
                window.history.pushState({}, '', '/playground/cypress/index.html?page=3')
                ;(window as WindowWithPostHog).posthog!.capture('$pageview')
            })
            events = await page.capturedEvents()
            expect(events[0].properties.$prev_pageview_id).toBeUndefined()
            expect(events[0].properties.$prev_pageview_pathname).toBeUndefined()
            const pv3Id = events[0].properties.$pageview_id
            expect(pv3Id).toBeTruthy()

            // 24h max-length rotation also clears pageview state
            await page.resetCapturedEvents()
            await expireSessionByMaxLength(page)
            await page.evaluate(() => {
                window.history.pushState({}, '', '/playground/cypress/index.html?page=4')
                ;(window as WindowWithPostHog).posthog!.capture('$pageview')
            })
            events = await page.capturedEvents()
            expect(events[0].properties.$prev_pageview_id).toBeUndefined()

            // posthog.reset() also clears pageview state
            await page.resetCapturedEvents()
            await page.evaluate(() => {
                const ph = (window as WindowWithPostHog).posthog!
                ph.reset()
                ph.capture('$pageview')
            })
            events = await page.capturedEvents()
            expect(events[0].properties.$prev_pageview_id).toBeUndefined()
        })
    })

    test.describe('onSessionId callbacks and deferred bootstrap sessionID', () => {
        test('fires onSessionId with exact changeReason flags across rotation types and deferred bootstrap reset', async ({
            page,
            context,
        }) => {
            await start(baseStartOptions, page, context)

            await page.evaluate(() => {
                const ph = (window as WindowWithPostHog).posthog!
                ;(window as any).__sessionLog = []
                ph.onSessionId((sessionId, windowId, changeReason) => {
                    ;(window as any).__sessionLog.push({ sessionId, windowId, changeReason })
                })
            })

            // Initial registration immediately invokes callback with undefined changeReason
            let log = await page.evaluate(() => (window as any).__sessionLog)
            expect(log).toHaveLength(1)
            expect(log[0].changeReason).toBeUndefined()
            const initialWindowId = log[0].windowId

            // 1. Idle timeout
            await expireSessionByIdle(page)
            await page.evaluate(() => (window as WindowWithPostHog).posthog!.capture('e1'))
            log = await page.evaluate(() => (window as any).__sessionLog)
            expect(log).toHaveLength(2)
            expect(log[1].changeReason).toEqual({
                noSessionId: false,
                activityTimeout: true,
                sessionPastMaximumLength: false,
                crossTabAdoption: false,
            })

            // 2. 24h max length
            await expireSessionByMaxLength(page)
            await page.evaluate(() => (window as WindowWithPostHog).posthog!.capture('e2'))
            log = await page.evaluate(() => (window as any).__sessionLog)
            expect(log).toHaveLength(3)
            expect(log[2].changeReason).toEqual({
                noSessionId: false,
                activityTimeout: false,
                sessionPastMaximumLength: true,
                crossTabAdoption: false,
            })

            // 3. reset() with deferred bootstrap sessionID
            // Build a valid UUIDv7 for current timestamp
            const bootstrapSessionId = await page.evaluate(() => {
                const nowMs = Date.now()
                const hexTs = nowMs.toString(16).padStart(12, '0')
                return `${hexTs.slice(0, 8)}-${hexTs.slice(8, 12)}-7000-8000-000000000001`
            })

            await page.evaluate((sid: string) => {
                ;(window as WindowWithPostHog).posthog!.reset({ bootstrap: { sessionID: sid } })
            }, bootstrapSessionId)

            // Deferred: callback has NOT fired yet before the next event
            log = await page.evaluate(() => (window as any).__sessionLog)
            expect(log).toHaveLength(3)

            // Next capture applies the bootstrapped sessionID and rotates windowId
            await page.evaluate(() => (window as WindowWithPostHog).posthog!.capture('e3'))
            log = await page.evaluate(() => (window as any).__sessionLog)
            expect(log).toHaveLength(4)
            expect(log[3].sessionId).toBe(bootstrapSessionId)
            expect(log[3].windowId).not.toBe(initialWindowId)
            expect(log[3].changeReason).toEqual({
                noSessionId: true,
                activityTimeout: false,
                sessionPastMaximumLength: false,
                crossTabAdoption: false,
            })
        })
    })

    test.describe('Tracing headers across session rotation', () => {
        test('does not rotate an idle session on fetch (readOnly) and updates headers once a real event rotates', async ({
            page,
            context,
        }) => {
            const domain = 'tracing-rotation.example.com'
            const observedHeaders: Record<string, string>[] = []

            page.on('request', (request: Request) => {
                let hostname: string | undefined
                try {
                    hostname = new URL(request.url()).hostname
                } catch {
                    // ignore non-URL requests
                }
                if (hostname === domain) {
                    observedHeaders.push(request.headers())
                }
            })
            await context.route(`**/${domain}/**`, (route) => {
                route.fulfill({ status: 200, contentType: 'text/plain', body: 'ok' })
            })

            await start(
                {
                    ...baseStartOptions,
                    options: {
                        ...baseStartOptions.options,
                        tracing_headers: [domain],
                    },
                },
                page,
                context
            )

            await page.waitForFunction(() => {
                const win = window as any
                return win.__PosthogExtensions__?.tracingHeadersPatchFns && win.posthog
            })

            const initial = await getSessionAndWindowId(page)

            // Fetch before rotation carries initial session/window IDs
            await page.evaluate(async (d) => {
                await fetch(`https://${d}/api/1`)
            }, domain)
            expect(observedHeaders).toHaveLength(1)
            expect(observedHeaders[0]['x-posthog-session-id']).toBe(initial.sessionId)
            expect(observedHeaders[0]['x-posthog-window-id']).toBe(initial.windowId)

            // Expire session by idle — fetch uses readOnly=true so it must NOT rotate or extend the session
            await expireSessionByIdle(page)
            await page.evaluate(async (d) => {
                await fetch(`https://${d}/api/2`)
            }, domain)
            expect(observedHeaders).toHaveLength(2)
            expect(observedHeaders[1]['x-posthog-session-id']).toBe(initial.sessionId)

            // Real capture rotates the idle session; subsequent fetch carries the new IDs
            await page.evaluate(() => (window as WindowWithPostHog).posthog!.capture('rotate_now'))
            const rotated = await getSessionAndWindowId(page)
            expect(rotated.sessionId).not.toBe(initial.sessionId)
            expect(rotated.windowId).not.toBe(initial.windowId)

            await page.evaluate(async (d) => {
                await fetch(`https://${d}/api/3`)
            }, domain)
            expect(observedHeaders).toHaveLength(3)
            expect(observedHeaders[2]['x-posthog-session-id']).toBe(rotated.sessionId)
            expect(observedHeaders[2]['x-posthog-window-id']).toBe(rotated.windowId)
        })
    })

    test.describe('Window duplication via window.open', () => {
        test('shares session ID with opener but mints a distinct window ID', async ({ page, context }) => {
            await start(baseStartOptions, page, context)
            const opener = await getSessionAndWindowId(page)

            const popupPromise = page.waitForEvent('popup')
            await page.evaluate(() => {
                window.open('/playground/cypress/index.html', '_blank')
            })
            const popup = await popupPromise
            await popup.waitForLoadState()
            await start({ ...baseStartOptions, type: 'reload' }, popup, context)

            const opened = await getSessionAndWindowId(popup)
            expect(opened.sessionId).toBe(opener.sessionId)
            expect(opened.windowId).not.toBe(opener.windowId)
        })
    })
})
