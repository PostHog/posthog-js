import { Page, Request } from '@playwright/test'
import { expect, test, WindowWithPostHog } from '../utils/posthog-playwright-test-base'
import { start } from '../utils/setup'
import {
    BASE_ROTATION_START_OPTIONS,
    captureAndReadLastEvent,
    expireSession,
    getSessionAndWindowId,
    IDLE_ADVANCE_MS,
} from './helpers'

const ROTATION_TRIGGERS = [
    {
        name: 'idle timeout',
        trigger: (page: Page) => expireSession(page, 'idle'),
        expectedReason: {
            noSessionId: false,
            activityTimeout: true,
            sessionPastMaximumLength: false,
            crossTabAdoption: false,
        },
    },
    {
        name: '24h max length',
        trigger: (page: Page) => expireSession(page, 'maxLength'),
        expectedReason: {
            noSessionId: false,
            activityTimeout: false,
            sessionPastMaximumLength: true,
            crossTabAdoption: false,
        },
    },
    {
        name: 'reset()',
        trigger: (page: Page) => page.evaluate(() => (window as WindowWithPostHog).posthog!.reset()),
        expectedReason: {
            noSessionId: true,
            activityTimeout: false,
            sessionPastMaximumLength: false,
            crossTabAdoption: false,
        },
    },
] as const

test.describe('SDK-wide session rotation', () => {
    test('register_for_session survives reload and clears on every rotation trigger', async ({ page, context }) => {
        await start(BASE_ROTATION_START_OPTIONS, page, context)
        const initial = await getSessionAndWindowId(page)

        await page.evaluate(() => (window as WindowWithPostHog).posthog!.register_for_session({ flow: 'checkout' }))
        expect((await captureAndReadLastEvent(page, 'before_reload')).properties).toMatchObject({
            $session_id: initial.sessionId,
            $window_id: initial.windowId,
            flow: 'checkout',
        })

        await start({ ...BASE_ROTATION_START_OPTIONS, type: 'reload' }, page, context)
        expect((await captureAndReadLastEvent(page, 'after_reload')).properties).toMatchObject({
            $session_id: initial.sessionId,
            flow: 'checkout',
        })

        let prevSessionId = initial.sessionId
        for (const { name, trigger } of ROTATION_TRIGGERS) {
            await page.evaluate(
                (tag) => (window as WindowWithPostHog).posthog!.register_for_session({ flow: tag }),
                name
            )
            await trigger(page)
            const ev = await captureAndReadLastEvent(page, `after_${name}`)
            expect(ev.properties.$session_id).not.toBe(prevSessionId)
            expect(ev.properties.flow).toBeUndefined()
            prevSessionId = ev.properties.$session_id
        }
    })

    test('register_for_session clears on cross-tab session adoption while keeping tab window ID', async ({
        page,
        context,
    }) => {
        const crossTabOptions = {
            ...BASE_ROTATION_START_OPTIONS,
            options: {
                ...BASE_ROTATION_START_OPTIONS.options,
                // Cross-tab per-key SESSION_ID refresh hardening (ships with defaults >= 2026-05-30)
                persistence_save_debounce_ms: 250,
            },
        }
        await page.clock.install()
        await start(crossTabOptions, page, context)
        const tabAInitial = await getSessionAndWindowId(page)
        const baseNow = await page.evaluate(() => Date.now())

        await page.evaluate(() => {
            const ph = (window as WindowWithPostHog).posthog!
            ph.register_for_session({ tab_a_prop: 'stale' })
            ph.persistence?.flush?.()
        })

        const tabB = await context.newPage()
        await tabB.clock.install({ time: baseNow })
        await start(crossTabOptions, tabB, context)
        const tabBInitial = await getSessionAndWindowId(tabB)
        expect(tabBInitial.sessionId).toBe(tabAInitial.sessionId)
        expect(tabBInitial.windowId).not.toBe(tabAInitial.windowId)

        const tabBRotateTime = baseNow + IDLE_ADVANCE_MS
        await tabB.clock.setSystemTime(tabBRotateTime)
        await tabB.evaluate(() => {
            const ph = (window as WindowWithPostHog).posthog!
            ph.capture('tab_b_new_session')
            ph.persistence?.flush?.()
        })
        const tabBNew = await getSessionAndWindowId(tabB)
        expect(tabBNew.sessionId).not.toBe(tabAInitial.sessionId)

        await page.clock.setSystemTime(tabBRotateTime + 10_000)
        await page.evaluate(() => {
            ;(window as any).__sessionChanges = []
            ;(window as WindowWithPostHog).posthog!.onSessionId((sessionId, windowId, changeReason) => {
                if (changeReason) {
                    ;(window as any).__sessionChanges.push({ sessionId, windowId, changeReason })
                }
            })
        })
        const ev = await captureAndReadLastEvent(page, 'tab_a_after_adoption')

        expect(await page.evaluate(() => (window as any).__sessionChanges)).toEqual([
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
        expect(ev.properties.$session_id).toBe(tabBNew.sessionId)
        expect(ev.properties.$window_id).toBe(tabAInitial.windowId)
        expect(ev.properties.tab_a_prop).toBeUndefined()
    })

    test('SessionPropsManager preserves entry props within a session and regenerates them on rotation', async ({
        page,
        context,
    }) => {
        await start(
            { ...BASE_ROTATION_START_OPTIONS, url: '/playground/cypress/index.html?utm_source=initial_src' },
            page,
            context
        )
        const initialEvent = (await page.capturedEvents())[0]
        expect(initialEvent.properties.$session_entry_utm_source).toBe('initial_src')

        // SPA navigation within the same session keeps the original entry props
        await page.evaluate(() => window.history.pushState({}, '', '/playground/cypress/index.html?utm_source=mid_src'))
        const midEvent = await captureAndReadLastEvent(page, 'mid_session')
        expect(midEvent.properties.$session_id).toBe(initialEvent.properties.$session_id)
        expect(midEvent.properties.$session_entry_utm_source).toBe('initial_src')

        let prevSessionId = initialEvent.properties.$session_id
        for (const { name, trigger } of ROTATION_TRIGGERS) {
            const utm = `after_${name.replace(/[^a-z0-9]/gi, '_')}`
            await page.evaluate(
                (u) => window.history.pushState({}, '', `/playground/cypress/index.html?utm_source=${u}`),
                utm
            )
            await trigger(page)
            const ev = await captureAndReadLastEvent(page, `event_${utm}`)
            expect(ev.properties.$session_id).not.toBe(prevSessionId)
            expect(ev.properties.$session_entry_utm_source).toBe(utm)
            expect(ev.properties.$session_entry_url).toContain(`utm_source=${utm}`)
            prevSessionId = ev.properties.$session_id
        }
    })

    test('PageViewManager resets previous pageview context across every rotation trigger', async ({
        page,
        context,
    }) => {
        await start(BASE_ROTATION_START_OPTIONS, page, context)
        const pv1Id = (await page.capturedEvents())[0].properties.$pageview_id
        expect(pv1Id).toBeTruthy()

        // Second $pageview in same session links back to pv1
        await page.evaluate(() => window.history.pushState({}, '', '/playground/cypress/index.html?page=2'))
        expect((await captureAndReadLastEvent(page, '$pageview')).properties.$prev_pageview_id).toBe(pv1Id)

        for (const { name, trigger } of ROTATION_TRIGGERS) {
            await trigger(page)
            await page.evaluate(
                (p) => window.history.pushState({}, '', `/playground/cypress/index.html?page=${encodeURIComponent(p)}`),
                name
            )
            const pv = await captureAndReadLastEvent(page, '$pageview')
            expect(pv.properties.$prev_pageview_id).toBeUndefined()
            expect(pv.properties.$prev_pageview_pathname).toBeUndefined()
        }
    })

    test('PageViewManager clears previous pageview context on reset() immediately after reload', async ({
        page,
        context,
    }) => {
        await start(BASE_ROTATION_START_OPTIONS, page, context)
        const initial = await getSessionAndWindowId(page)

        await start({ ...BASE_ROTATION_START_OPTIONS, type: 'reload' }, page, context)
        const reloadedPv = (await page.capturedEvents()).at(-1)
        expect(reloadedPv.properties.$session_id).toBe(initial.sessionId)
        expect(reloadedPv.properties.$pageview_id).toBeTruthy()

        await page.evaluate(() => (window as WindowWithPostHog).posthog!.reset())
        await page.evaluate(() =>
            window.history.pushState({}, '', '/playground/cypress/index.html?page=after-reload-reset')
        )
        const afterResetPv = await captureAndReadLastEvent(page, '$pageview')
        expect(afterResetPv.properties.$session_id).not.toBe(initial.sessionId)
        expect(afterResetPv.properties.$prev_pageview_id).toBeUndefined()
        expect(afterResetPv.properties.$prev_pageview_pathname).toBeUndefined()
    })

    test('onSessionId reports exact changeReason flags and supports deferred bootstrap sessionID on reset', async ({
        page,
        context,
    }) => {
        await start(BASE_ROTATION_START_OPTIONS, page, context)
        await page.evaluate(() => {
            ;(window as any).__sessionLog = []
            ;(window as WindowWithPostHog).posthog!.onSessionId((sessionId, windowId, changeReason) => {
                ;(window as any).__sessionLog.push({ sessionId, windowId, changeReason })
            })
        })

        let log = await page.evaluate(() => (window as any).__sessionLog)
        expect(log).toHaveLength(1)
        expect(log[0].changeReason).toBeUndefined()

        for (const { name, trigger, expectedReason } of ROTATION_TRIGGERS.slice(0, 2)) {
            await trigger(page)
            await captureAndReadLastEvent(page, `e_${name}`)
            log = await page.evaluate(() => (window as any).__sessionLog)
            expect(log.at(-1).changeReason).toEqual(expectedReason)
        }

        const bootstrapSessionId = await page.evaluate(() => {
            const hexTs = Date.now().toString(16).padStart(12, '0')
            return `${hexTs.slice(0, 8)}-${hexTs.slice(8, 12)}-7000-8000-000000000001`
        })
        await page.evaluate(
            (sid) => (window as WindowWithPostHog).posthog!.reset({ bootstrap: { sessionID: sid } }),
            bootstrapSessionId
        )
        expect(await page.evaluate(() => (window as any).__sessionLog)).toHaveLength(3)

        await captureAndReadLastEvent(page, 'e_bootstrap')
        log = await page.evaluate(() => (window as any).__sessionLog)
        expect(log).toHaveLength(4)
        expect(log[3]).toMatchObject({
            sessionId: bootstrapSessionId,
            changeReason: ROTATION_TRIGGERS[2].expectedReason,
        })
        expect(log[3].windowId).not.toBe(log[2].windowId)
    })

    test('tracing headers stay readOnly when idle and update after a real event rotates the session', async ({
        page,
        context,
    }) => {
        const domain = 'tracing-rotation.example.com'
        const observedHeaders: Record<string, string>[] = []
        page.on('request', (request: Request) => {
            try {
                if (new URL(request.url()).hostname === domain) {
                    observedHeaders.push(request.headers())
                }
            } catch {
                // ignore non-URL requests
            }
        })
        await context.route(`**/${domain}/**`, (route) => route.fulfill({ status: 200, body: 'ok' }))

        await start(
            {
                ...BASE_ROTATION_START_OPTIONS,
                options: { ...BASE_ROTATION_START_OPTIONS.options, tracing_headers: [domain] },
            },
            page,
            context
        )
        await page.waitForFunction(() => Boolean((window as any).__PosthogExtensions__?.tracingHeadersPatchFns))

        const initial = await getSessionAndWindowId(page)
        await page.evaluate((d) => fetch(`https://${d}/api/1`), domain)
        expect(observedHeaders[0]).toMatchObject({
            'x-posthog-session-id': initial.sessionId,
            'x-posthog-window-id': initial.windowId,
        })

        // Idle fetch is readOnly — must not rotate
        await expireSession(page, 'idle')
        await page.evaluate((d) => fetch(`https://${d}/api/2`), domain)
        expect(observedHeaders[1]['x-posthog-session-id']).toBe(initial.sessionId)

        // Real capture rotates; subsequent fetch carries the new IDs
        await captureAndReadLastEvent(page, 'rotate_now')
        const rotated = await getSessionAndWindowId(page)
        expect(rotated.sessionId).not.toBe(initial.sessionId)
        expect(rotated.windowId).not.toBe(initial.windowId)

        await page.evaluate((d) => fetch(`https://${d}/api/3`), domain)
        expect(observedHeaders[2]).toMatchObject({
            'x-posthog-session-id': rotated.sessionId,
            'x-posthog-window-id': rotated.windowId,
        })
    })

    test('window.open shares session ID with opener but mints a distinct window ID', async ({ page, context }) => {
        await start(BASE_ROTATION_START_OPTIONS, page, context)
        const opener = await getSessionAndWindowId(page)

        const popupPromise = page.waitForEvent('popup')
        await page.evaluate(() => window.open('/playground/cypress/index.html', '_blank'))
        const popup = await popupPromise
        await popup.waitForLoadState()
        await start(BASE_ROTATION_START_OPTIONS, popup, context)

        const opened = await getSessionAndWindowId(popup)
        expect(opened.sessionId).toBe(opener.sessionId)
        expect(opened.windowId).not.toBe(opener.windowId)
    })
})
