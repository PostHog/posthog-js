import { Page } from '@playwright/test'

import { expect, test, WindowWithPostHog } from '../utils/posthog-playwright-test-base'
import { start, waitForSessionRecordingToStart } from '../utils/setup'

const startOptions = {
    options: {
        session_recording: {
            compress_events: false,
        },
    },
    flagsResponseOverrides: {
        sessionRecording: {
            endpoint: '/ses/',
        },
        capturePerformance: true,
        autocapture_opt_out: true,
    },
    url: './playground/cypress/index.html',
}

const LEGACY_RECORDER_PROJECT = 'chromium-legacy-replay-recorder'

const markUserActivity = (page: Page) =>
    page.evaluate(() => (window as WindowWithPostHog).posthog!.markUserActivity('voice_turn'))

const skipWithoutMarkUserActivity = async (page: Page) => {
    const published = await page.evaluate(
        () => typeof (window as WindowWithPostHog).posthog!.markUserActivity !== 'function'
    )
    test.skip(published, 'the published core that the compat project loads predates markUserActivity')
}

test.describe('Session recording - held epoch', () => {
    test.beforeEach(async ({ page, context }) => {
        await page.waitingForNetworkCausedBy({
            urlPatternsToWaitFor: ['**/*recorder.js*'],
            action: async () => {
                await start(startOptions, page, context)
            },
        })
        await waitForSessionRecordingToStart(page)
        await page.expectCapturedEventsToBe(['$pageview'])
        await page.resetCapturedEvents()
    })

    const debugProperties = (page: Page) =>
        page.evaluate(() => (window as WindowWithPostHog).posthog?.sessionRecording?.sdkDebugProperties)

    for (const { by, release } of [
        { by: 'interaction', release: (page: Page) => page.locator('[data-cy-input]').type('hello posthog!') },
        { by: 'an app activity mark', release: markUserActivity },
    ]) {
        test(`reports the hold in debug properties while nothing is uploaded, and clears it after ${by}`, async ({
            page,
        }, testInfo) => {
            if (release === markUserActivity) {
                test.skip(testInfo.project.name === LEGACY_RECORDER_PROJECT, 'an older recorder ignores the mark')
                await skipWithoutMarkUserActivity(page)
            }

            const heldEvents = await page.capturedEvents()
            expect(heldEvents.filter((e) => e.event === '$snapshot')).toHaveLength(0)
            const held = await debugProperties(page)
            expect(held?.$recording_status).toEqual('active')
            expect(held?.$sdk_debug_replay_flush_hold_reason).toEqual('no_interaction_since_recording_started')

            await page.resetCapturedEvents()
            await page.waitingForNetworkCausedBy({
                urlPatternsToWaitFor: ['**/ses/*'],
                action: async () => {
                    await release(page)
                },
            })

            const shippedSnapshots = (await page.capturedEvents()).filter((e) => e.event === '$snapshot')
            expect(shippedSnapshots.length).toBeGreaterThan(0)
            const shipped = await debugProperties(page)
            expect(shipped?.$recording_status).toEqual('active')
            expect(shipped?.$sdk_debug_replay_flush_hold_reason).toBeUndefined()
            const customTags = shippedSnapshots
                .flatMap((e) => e.properties.$snapshot_data)
                .filter((s: any) => s.type === 5)
                .map((s: any) => s.data?.tag)
            expect(customTags.includes('$user_activity')).toBe(release === markUserActivity)
        })
    }

    test('a cached older recorder keeps holding after an app activity mark', async ({ page }, testInfo) => {
        test.skip(testInfo.project.name !== LEGACY_RECORDER_PROJECT, 'only an older recorder ignores the mark')
        await skipWithoutMarkUserActivity(page)

        await markUserActivity(page)

        const afterMark = await debugProperties(page)
        expect(afterMark?.$recording_status).toEqual('active')
        expect(afterMark?.$sdk_debug_replay_flush_hold_reason).toEqual('no_interaction_since_recording_started')
    })
})
