import { expect, test, type Page } from '@playwright/test'

const IDLE_TIMEOUT_MS = 30 * 60 * 1000
const MAX_SESSION_LENGTH_MS = 24 * 60 * 60 * 1000

interface DeliveredBatchEvent {
    event?: string
    session_id?: string
    window_id?: string
    properties?: Record<string, unknown>
}

const latestEvent = async (page: Page): Promise<DeliveredBatchEvent | undefined> =>
    page.evaluate(() => {
        const body = window.consentHarness.delivered()
        return body ? JSON.parse(body).batch.at(-1) : undefined
    })

const latestProperties = async (page: Page): Promise<Record<string, unknown> | undefined> =>
    (await latestEvent(page))?.properties

test.describe('browser-next session rotation', () => {
    test('rotates session and window ID on 30m idle timeout and notifies onNewSession', async ({ page }) => {
        await page.goto('/')
        await page.evaluate(async () => {
            await window.consentHarness.registerForSession({ flow: 'onboarding' })
            await window.consentHarness.capture('initial_event')
            await window.consentHarness.flush()
        })

        const initial = await page.evaluate(() => window.consentHarness.session())
        expect(initial?.sessionId).toBeTruthy()
        expect(initial?.windowId).toBeTruthy()
        const initialEvent = await latestEvent(page)
        expect(initialEvent?.session_id).toBe(initial!.sessionId)
        expect(initialEvent?.window_id).toBe(initial!.windowId)
        expect(initialEvent?.properties).toMatchObject({ flow: 'onboarding' })

        await page.evaluate(async (advanceMs: number) => {
            const nextNow = Date.now() + advanceMs
            Date.now = () => nextNow
            await window.consentHarness.capture('after_idle_timeout')
            await window.consentHarness.flush()
        }, IDLE_TIMEOUT_MS + 1_000)

        const rotated = await page.evaluate(() => window.consentHarness.session())
        expect(rotated?.sessionId).toBeTruthy()
        expect(rotated!.sessionId).not.toBe(initial!.sessionId)
        expect(rotated!.windowId).not.toBe(initial!.windowId)

        const rotatedEvent = await latestEvent(page)
        expect(rotatedEvent?.session_id).toBe(rotated!.sessionId)
        expect(rotatedEvent?.window_id).toBe(rotated!.windowId)
        expect(rotatedEvent?.properties).not.toHaveProperty('flow')
        expect(await page.evaluate(() => window.consentHarness.sessionChanges())).toEqual(['idleTimeout'])
    })

    test('rotates session and window ID at 24h max length even with recent activity', async ({ page }) => {
        await page.goto('/')
        await page.evaluate(async () => {
            await window.consentHarness.registerForSession({ flow: 'long_lived' })
            await window.consentHarness.capture('start')
            await window.consentHarness.flush()
        })

        const initial = await page.evaluate(() => window.consentHarness.session())
        expect(initial?.sessionId).toBeTruthy()

        // Step forward in 20-minute increments so the session never goes idle, crossing 24h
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

        const rotated = await page.evaluate(() => window.consentHarness.session())
        expect(rotated!.sessionId).not.toBe(initial!.sessionId)
        expect(rotated!.windowId).not.toBe(initial!.windowId)

        const rotatedEvent = await latestEvent(page)
        expect(rotatedEvent?.session_id).toBe(rotated!.sessionId)
        expect(rotatedEvent?.window_id).toBe(rotated!.windowId)
        expect(rotatedEvent?.properties).not.toHaveProperty('flow')
        expect(await page.evaluate(() => window.consentHarness.sessionChanges())).toEqual(['maxLength'])
    })

    test('reset() defers new session creation until the next capture and notifies with reset reason', async ({
        page,
    }) => {
        await page.goto('/')
        await page.evaluate(async () => {
            await window.consentHarness.registerForSession({ before_reset: true })
            await window.consentHarness.capture('before_reset')
            await window.consentHarness.flush()
        })
        const initial = await page.evaluate(() => window.consentHarness.session())
        expect(initial?.sessionId).toBeTruthy()

        await page.evaluate(async () => {
            await window.consentHarness.reset()
        })
        expect(await page.evaluate(() => window.consentHarness.session())).toBeUndefined()
        expect(await page.evaluate(() => window.consentHarness.sessionChanges())).toEqual([])

        await page.evaluate(async () => {
            await window.consentHarness.capture('after_reset')
            await window.consentHarness.flush()
        })
        const afterReset = await page.evaluate(() => window.consentHarness.session())
        expect(afterReset?.sessionId).toBeTruthy()
        expect(afterReset!.sessionId).not.toBe(initial!.sessionId)
        expect(afterReset!.windowId).not.toBe(initial!.windowId)
        expect(await latestProperties(page)).not.toHaveProperty('before_reset')
        expect(await page.evaluate(() => window.consentHarness.sessionChanges())).toEqual(['reset'])
    })

    test('cross-tab session sharing preserves session when sibling is active and adopts sibling reset', async ({
        page,
        context,
    }) => {
        const tabA = page
        await tabA.goto('/')
        await tabA.evaluate(async () => {
            await window.consentHarness.registerForSession({ tab_a_only: true })
            await window.consentHarness.capture('tab_a_start')
            await window.consentHarness.flush()
        })
        const initialA = await tabA.evaluate(() => window.consentHarness.session())
        expect(initialA?.sessionId).toBeTruthy()

        const tabB = await context.newPage()
        await tabB.goto('/')
        await tabB.evaluate(async () => {
            await window.consentHarness.capture('tab_b_join')
            await window.consentHarness.flush()
        })
        const initialB = await tabB.evaluate(() => window.consentHarness.session())
        expect(initialB!.sessionId).toBe(initialA!.sessionId)
        expect(initialB!.windowId).not.toBe(initialA!.windowId)

        // Sibling Tab B keeps the shared session alive at +20m; Tab A captures at +35m (past 30m from Tab A's start)
        const baseNow = await tabA.evaluate(() => Date.now())
        await tabB.evaluate(
            async (ts: number) => {
                Date.now = () => ts
                await window.consentHarness.capture('tab_b_keepalive')
                await window.consentHarness.flush()
            },
            baseNow + 20 * 60 * 1000
        )

        await tabA.evaluate(
            async (ts: number) => {
                Date.now = () => ts
                await window.consentHarness.capture('tab_a_still_same_session')
                await window.consentHarness.flush()
            },
            baseNow + 35 * 60 * 1000
        )

        const afterKeepAliveA = await tabA.evaluate(() => window.consentHarness.session())
        expect(afterKeepAliveA!.sessionId).toBe(initialA!.sessionId)
        expect(afterKeepAliveA!.windowId).toBe(initialA!.windowId)

        // Sibling Tab B resets and starts a new session; Tab A adopts it and clears Tab A's session props
        await tabB.evaluate(
            async (ts: number) => {
                Date.now = () => ts
                await window.consentHarness.reset()
                await window.consentHarness.capture('tab_b_new_session')
                await window.consentHarness.flush()
            },
            baseNow + 36 * 60 * 1000
        )
        const newB = await tabB.evaluate(() => window.consentHarness.session())
        expect(newB!.sessionId).not.toBe(initialA!.sessionId)

        await tabA.evaluate(
            async (ts: number) => {
                Date.now = () => ts
                await window.consentHarness.capture('tab_a_adopts')
                await window.consentHarness.flush()
            },
            baseNow + 37 * 60 * 1000
        )

        const adoptedA = await tabA.evaluate(() => window.consentHarness.session())
        expect(adoptedA!.sessionId).toBe(newB!.sessionId)
        expect(await latestProperties(tabA)).not.toHaveProperty('tab_a_only')
    })

    test('reload preserves session and window ID while window.open shares session ID with a new window ID', async ({
        page,
    }) => {
        await page.goto('/')
        await page.evaluate(async () => {
            await window.consentHarness.capture('before_reload')
            await window.consentHarness.flush()
        })
        const initial = await page.evaluate(() => window.consentHarness.session())
        expect(initial?.sessionId).toBeTruthy()
        expect(initial?.windowId).toBeTruthy()

        await page.reload()
        await page.evaluate(async () => {
            await window.consentHarness.capture('after_reload')
            await window.consentHarness.flush()
        })
        const reloaded = await page.evaluate(() => window.consentHarness.session())
        expect(reloaded!.sessionId).toBe(initial!.sessionId)
        expect(reloaded!.windowId).toBe(initial!.windowId)

        const popupPromise = page.waitForEvent('popup')
        await page.evaluate(() => window.open('/', '_blank'))
        const popup = await popupPromise
        await popup.waitForLoadState()
        await popup.evaluate(async () => {
            await window.consentHarness.capture('in_popup')
            await window.consentHarness.flush()
        })
        const opened = await popup.evaluate(() => window.consentHarness.session())
        expect(opened!.sessionId).toBe(initial!.sessionId)
        expect(opened!.windowId).not.toBe(initial!.windowId)
    })
})
