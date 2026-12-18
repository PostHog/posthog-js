import { expect, test, type Page } from '@playwright/test'

const IDLE_TIMEOUT_MS = 30 * 60 * 1000
const MAX_SESSION_LENGTH_MS = 24 * 60 * 60 * 1000
const STATE_KEY = 'ph_ph_browser_next_playwright_posthog_browser_v2'

const storedSessionOf = (page: Page) =>
    page.evaluate((key) => {
        const raw = localStorage.getItem(key)
        return raw
            ? (JSON.parse(raw).session as { sessionId?: string; lastActivityTimestamp?: number } | undefined)
            : undefined
    }, STATE_KEY)

interface DeliveredBatchEvent {
    event?: string
    session_id?: string
    window_id?: string
    properties?: Record<string, unknown>
}

const sessionOf = (page: Page) => page.evaluate(() => window.consentHarness.session())
const sessionChangesOf = (page: Page) => page.evaluate(() => window.consentHarness.sessionChanges())

const captureAndFlush = (page: Page, event: string, atTimestamp?: number) =>
    page.evaluate(
        async ({ event, atTimestamp }) => {
            if (atTimestamp !== undefined) Date.now = () => atTimestamp
            await window.consentHarness.capture(event)
            await window.consentHarness.flush()
        },
        { event, atTimestamp }
    )

const latestEvent = (page: Page): Promise<DeliveredBatchEvent | undefined> =>
    page.evaluate(() => {
        const body = window.consentHarness.delivered()
        return body ? JSON.parse(body).batch.at(-1) : undefined
    })

test.describe('browser-next session rotation', () => {
    test('rotates session and window ID on 30m idle timeout and notifies onNewSession', async ({ page }) => {
        await page.goto('/')
        await page.evaluate(() => window.consentHarness.registerForSession({ flow: 'onboarding' }))
        await captureAndFlush(page, 'initial_event')

        const initial = (await sessionOf(page))!
        expect(await latestEvent(page)).toMatchObject({
            session_id: initial.sessionId,
            window_id: initial.windowId,
            properties: { flow: 'onboarding' },
        })

        const base = await page.evaluate(() => Date.now())
        await captureAndFlush(page, 'after_idle_timeout', base + IDLE_TIMEOUT_MS + 1_000)

        const rotated = (await sessionOf(page))!
        expect(rotated.sessionId).not.toBe(initial.sessionId)
        expect(rotated.windowId).not.toBe(initial.windowId)
        const ev = await latestEvent(page)
        expect(ev).toMatchObject({ session_id: rotated.sessionId, window_id: rotated.windowId })
        expect(ev?.properties).not.toHaveProperty('flow')
        expect(await sessionChangesOf(page)).toEqual(['idleTimeout'])
    })

    test('rotates session and window ID at 24h max length even with recent activity', async ({ page }) => {
        await page.goto('/')
        await page.evaluate(() => window.consentHarness.registerForSession({ flow: 'long_lived' }))
        await captureAndFlush(page, 'start')
        const initial = (await sessionOf(page))!

        await page.evaluate(async (maxLenMs: number) => {
            const base = Date.now()
            const step = 20 * 60 * 1000
            for (let elapsed = step; elapsed <= maxLenMs - step; elapsed += step) {
                const t = base + elapsed
                Date.now = () => t
                await window.consentHarness.capture(`heartbeat_${elapsed}`)
            }
            const pastMax = base + maxLenMs + 1_000
            Date.now = () => pastMax
            await window.consentHarness.capture('past_24h')
            await window.consentHarness.flush()
        }, MAX_SESSION_LENGTH_MS)

        const rotated = (await sessionOf(page))!
        expect(rotated.sessionId).not.toBe(initial.sessionId)
        expect(rotated.windowId).not.toBe(initial.windowId)
        const ev = await latestEvent(page)
        expect(ev).toMatchObject({ session_id: rotated.sessionId, window_id: rotated.windowId })
        expect(ev?.properties).not.toHaveProperty('flow')
        expect(await sessionChangesOf(page)).toEqual(['maxLength'])
    })

    test('reset() defers new session creation until the next capture and notifies with reset reason', async ({
        page,
    }) => {
        await page.goto('/')
        await page.evaluate(() => window.consentHarness.registerForSession({ before_reset: true }))
        await captureAndFlush(page, 'before_reset')
        const initial = (await sessionOf(page))!

        await page.evaluate(() => window.consentHarness.reset())
        expect(await sessionOf(page)).toBeUndefined()
        expect(await sessionChangesOf(page)).toEqual([])

        await captureAndFlush(page, 'after_reset')
        const afterReset = (await sessionOf(page))!
        expect(afterReset.sessionId).not.toBe(initial.sessionId)
        expect(afterReset.windowId).not.toBe(initial.windowId)
        expect((await latestEvent(page))?.properties).not.toHaveProperty('before_reset')
        expect(await sessionChangesOf(page)).toEqual(['reset'])
    })

    test('cross-tab session sharing preserves session when sibling is active and adopts sibling reset', async ({
        page,
        context,
    }) => {
        await page.goto('/')
        await page.evaluate(() => window.consentHarness.registerForSession({ tab_a_only: true }))
        await captureAndFlush(page, 'tab_a_start')
        const initialA = (await sessionOf(page))!

        const tabB = await context.newPage()
        await tabB.goto('/')
        await captureAndFlush(tabB, 'tab_b_join')
        const initialB = (await sessionOf(tabB))!
        expect(initialB.sessionId).toBe(initialA.sessionId)
        expect(initialB.windowId).not.toBe(initialA.windowId)

        // Sibling keeps shared session alive at +20m; Tab A captures at +35m without rotating
        const baseNow = await page.evaluate(() => Date.now())
        await captureAndFlush(tabB, 'tab_b_keepalive', baseNow + 20 * 60 * 1000)
        await expect
            .poll(async () => (await storedSessionOf(page))?.lastActivityTimestamp ?? 0)
            .toBeGreaterThanOrEqual(baseNow + 20 * 60 * 1000)
        await captureAndFlush(page, 'tab_a_still_same_session', baseNow + 35 * 60 * 1000)
        expect(await sessionOf(page)).toMatchObject({
            sessionId: initialA.sessionId,
            windowId: initialA.windowId,
        })

        // Sibling resets; Tab A adopts the new session and clears Tab A's session props
        await tabB.evaluate(
            async (ts: number) => {
                Date.now = () => ts
                await window.consentHarness.reset()
            },
            baseNow + 36 * 60 * 1000
        )
        await captureAndFlush(tabB, 'tab_b_new_session', baseNow + 36 * 60 * 1000)
        const newB = (await sessionOf(tabB))!
        expect(newB.sessionId).not.toBe(initialA.sessionId)

        await expect.poll(async () => (await storedSessionOf(page))?.sessionId).toBe(newB.sessionId)
        await captureAndFlush(page, 'tab_a_adopts', baseNow + 37 * 60 * 1000)
        expect((await sessionOf(page))?.sessionId).toBe(newB.sessionId)
        expect((await latestEvent(page))?.properties).not.toHaveProperty('tab_a_only')
    })

    test('reload preserves session and window ID while window.open shares session ID with a new window ID', async ({
        page,
    }) => {
        await page.goto('/')
        await captureAndFlush(page, 'before_reload')
        const initial = (await sessionOf(page))!

        await page.reload()
        await captureAndFlush(page, 'after_reload')
        expect(await sessionOf(page)).toMatchObject({ sessionId: initial.sessionId, windowId: initial.windowId })

        const popupPromise = page.waitForEvent('popup')
        await page.evaluate(() => window.open('/', '_blank'))
        const popup = await popupPromise
        await popup.waitForLoadState()
        await captureAndFlush(popup, 'in_popup')
        const opened = (await sessionOf(popup))!
        expect(opened.sessionId).toBe(initial.sessionId)
        expect(opened.windowId).not.toBe(initial.windowId)
    })
})
