import { Page } from '@playwright/test'
import { expect, test, WindowWithPostHog } from '../utils/posthog-playwright-test-base'
import { start } from '../utils/setup'
import {
    BASE_ROTATION_START_OPTIONS,
    expectMetaThenFullSnapshot,
    extractSnapshotEvents,
    getSessionAndWindowId,
    getSessionId,
    IDLE_ADVANCE_MS,
    openNonRecordingSiblingTab,
    startWithRecording,
    TEST_TIMEOUT_SECONDS,
    typeAndWaitForSnapshots,
} from './helpers'

const TIMEOUT_MS = TEST_TIMEOUT_SECONDS * 1000

async function writeActivityAt(page: Page, timestampMs: number): Promise<void> {
    await page.evaluate((ts: number) => {
        const ph = (window as WindowWithPostHog).posthog!
        ph.sessionManager?.checkAndGetSessionAndWindowId(false, ts)
        ph.persistence?.flush?.()
    }, timestampMs)
}

async function triggerNextEventCheck(page: Page, timestampMs: number): Promise<string | null | undefined> {
    return page.evaluate((ts: number) => {
        return (window as WindowWithPostHog).posthog?.sessionManager?.checkAndGetSessionAndWindowId(false, ts).sessionId
    }, timestampMs)
}

test.describe('cross-tab session lifecycle', () => {
    for (const { label, siblingKeepsAlive } of [
        {
            label: 'idle sibling tab does not rotate while another tab keeps the session alive',
            siblingKeepsAlive: true,
        },
        { label: 'session rotates when all tabs have been idle past the timeout', siblingKeepsAlive: false },
    ]) {
        test(label, async ({ page, context }) => {
            await start(BASE_ROTATION_START_OPTIONS, page, context)
            const otherTab = await openNonRecordingSiblingTab(context, BASE_ROTATION_START_OPTIONS)

            const sharedSessionId = await getSessionId(page)
            expect(await getSessionId(otherTab)).toBe(sharedSessionId)

            const baseTime = await otherTab.evaluate(() => Date.now())
            if (siblingKeepsAlive) {
                await writeActivityAt(otherTab, baseTime + TIMEOUT_MS / 6)
            }

            const sessionAfterCheck = await triggerNextEventCheck(page, baseTime + TIMEOUT_MS + 5_000)
            if (siblingKeepsAlive) {
                expect(sessionAfterCheck).toBe(sharedSessionId)
                expect(await getSessionId(page)).toBe(sharedSessionId)
            } else {
                expect(sessionAfterCheck).toBeTruthy()
                expect(sessionAfterCheck).not.toBe(sharedSessionId)
            }
        })
    }

    test('cross-tab session adoption restarts active recorder cleanly without linking markers', async ({
        page,
        context,
    }) => {
        await page.clock.install()
        await startWithRecording(page, context)
        await page.resetCapturedEvents()
        await typeAndWaitForSnapshots(page, 'tab a baseline', 2500)

        const tabAInitial = await getSessionAndWindowId(page)
        const baseNow = await page.evaluate(() => Date.now())
        await page.resetCapturedEvents()

        const tabB = await openNonRecordingSiblingTab(context, BASE_ROTATION_START_OPTIONS, baseNow)
        const tabBRotateTime = baseNow + IDLE_ADVANCE_MS
        await tabB.clock.setSystemTime(tabBRotateTime)
        await tabB.evaluate(() => {
            const ph = (window as WindowWithPostHog).posthog!
            ph.capture('tab_b_started_new_session')
            ph.persistence?.flush?.()
        })
        const tabBNew = await getSessionAndWindowId(tabB)
        expect(tabBNew.sessionId).not.toBe(tabAInitial.sessionId)

        await page.clock.setSystemTime(tabBRotateTime + 10_000)
        await typeAndWaitForSnapshots(page, 'tab a adopts', 2500)

        const tabAAfter = await getSessionAndWindowId(page)
        expect(tabAAfter.sessionId).toBe(tabBNew.sessionId)
        expect(tabAAfter.windowId).toBe(tabAInitial.windowId)

        const captured = await page.capturedEvents()
        const newSessionEvents = extractSnapshotEvents(captured, tabBNew.sessionId)
        expectMetaThenFullSnapshot(newSessionEvents)
        expect(newSessionEvents.find((e) => e.tag === '$session_id_change')?.data?.payload?.changeReason).toEqual({
            noSessionId: false,
            activityTimeout: false,
            sessionPastMaximumLength: false,
            crossTabAdoption: true,
        })
        const allTags = captured
            .filter((e) => e.event === '$snapshot')
            .flatMap((e) => (e.properties.$snapshot_data || []).map((ev: any) => ev.data?.tag))
        expect(allTags).not.toContain('$session_ending')
        expect(allTags).not.toContain('$session_starting')
    })

    test('real forcedIdleReset timer re-arms when sibling tab stays active, then stops recording once all tabs are idle', async ({
        page,
        context,
    }) => {
        await page.clock.install()
        await startWithRecording(page, context)
        await typeAndWaitForSnapshots(page, 'active in tab a')
        const initial = await getSessionAndWindowId(page)

        const tabB = await openNonRecordingSiblingTab(context, BASE_ROTATION_START_OPTIONS)
        const baseNow = await page.evaluate(() => Date.now())
        await writeActivityAt(tabB, baseNow + 45_000)

        // Past Tab A's 1.1x proactive idle timer (66s), but sibling activity is only 22s old (< 60s)
        await page.clock.fastForward(67_000)
        expect(await page.evaluate(() => (window as WindowWithPostHog).posthog!.sessionRecording!.started)).toBe(true)
        expect((await getSessionAndWindowId(page)).sessionId).toBe(initial.sessionId)

        // All tabs now silent past the re-armed timer
        await page.clock.fastForward(70_000)
        expect(await page.evaluate(() => (window as WindowWithPostHog).posthog!.sessionRecording!.started)).toBe(false)
    })
})
