import { expect, test, WindowWithPostHog } from '../utils/posthog-playwright-test-base'
import {
    decodeMutationEventText,
    expectMetaThenFullSnapshot,
    expireSession,
    extractSnapshotEvents,
    getSessionAndWindowId,
    startWithRecording,
    typeAndWaitForSnapshots,
} from './helpers'

test.describe('Session rotation edge cases (replay)', () => {
    test('24-hour max-length rotation on a continuously active session with compress_events: true links sessions and emits Meta+FullSnapshot', async ({
        page,
        context,
    }) => {
        await startWithRecording(page, context, { options: { session_recording: { compress_events: true } } })
        await page.resetCapturedEvents()
        await typeAndWaitForSnapshots(page, 'active before 24h cap')

        const initial = await getSessionAndWindowId(page)
        await page.resetCapturedEvents()
        await expireSession(page, 'maxLength')
        await typeAndWaitForSnapshots(page, 'crosses 24h cap')

        const rotated = await getSessionAndWindowId(page)
        expect(rotated.sessionId).not.toBe(initial.sessionId)
        expect(rotated.windowId).not.toBe(initial.windowId)

        const captured = await page.capturedEvents()
        const oldEvents = extractSnapshotEvents(captured, initial.sessionId)
        const newEvents = extractSnapshotEvents(captured, rotated.sessionId)

        expect(oldEvents.some((e) => e.tag === '$session_ending')).toBe(true)
        expectMetaThenFullSnapshot(newEvents)
        expect(newEvents.find((e) => e.tag === '$session_id_change')?.data?.payload?.changeReason).toEqual({
            noSessionId: false,
            activityTimeout: false,
            sessionPastMaximumLength: true,
            crossTabAdoption: false,
        })
        expect(newEvents.some((e) => e.tag === '$session_starting')).toBe(true)
    })

    test('rotation-born held epoch reports hold reason, does not ship on unload, and releases on markUserActivity', async ({
        page,
        context,
    }) => {
        await startWithRecording(page, context)
        await page.resetCapturedEvents()
        const initial = await getSessionAndWindowId(page)

        await expireSession(page, 'idle')
        await page.evaluate(() => (window as WindowWithPostHog).posthog!.capture('background_event'))

        const rotated = await getSessionAndWindowId(page)
        expect(rotated.sessionId).not.toBe(initial.sessionId)
        expect(
            await page.evaluate(() => (window as WindowWithPostHog).posthog?.sessionRecording?.sdkDebugProperties)
        ).toMatchObject({
            $recording_status: 'active',
            $sdk_debug_replay_flush_hold_reason: 'no_interaction_since_session_rotated',
        })

        // Unload events must NOT ship a rotation-born held epoch
        await page.evaluate(() => {
            window.dispatchEvent(new Event('beforeunload'))
            window.dispatchEvent(new Event('pagehide'))
        })
        await page.waitForTimeout(2500)
        expect(extractSnapshotEvents(await page.capturedEvents(), rotated.sessionId)).toHaveLength(0)

        await page.waitingForNetworkCausedBy({
            urlPatternsToWaitFor: ['**/ses/*'],
            action: () => page.evaluate(() => (window as WindowWithPostHog).posthog!.markUserActivity('voice_turn')),
        })

        const releasedEvents = extractSnapshotEvents(await page.capturedEvents(), rotated.sessionId)
        expectMetaThenFullSnapshot(releasedEvents)
        expect(releasedEvents.some((e) => e.tag === '$user_activity')).toBe(true)
        expect(
            await page.evaluate(
                () =>
                    (window as WindowWithPostHog).posthog?.sessionRecording?.sdkDebugProperties
                        .$sdk_debug_replay_flush_hold_reason
            )
        ).toBeUndefined()
    })

    test('activity-timeout rotation under active DOM churn with compress_events: true keeps event attribution clean', async ({
        page,
        context,
    }) => {
        await startWithRecording(page, context, { options: { session_recording: { compress_events: true } } })
        await page.resetCapturedEvents()
        await typeAndWaitForSnapshots(page, 'churn baseline')

        const initial = await getSessionAndWindowId(page)
        await page.resetCapturedEvents()

        await page.evaluate(() => {
            const container = document.createElement('div')
            container.id = 'churn-root'
            document.body.appendChild(container)
            let i = 0
            ;(window as any).__churnInterval = window.setInterval(() => {
                const el = document.createElement('p')
                el.textContent = `PRE_ROT_CHURN_${i++}_${Math.random().toString(36).repeat(80)}`
                container.appendChild(el)
                if (container.children.length > 25) {
                    container.firstChild?.remove()
                }
            }, 15)
        })

        await page.waitForTimeout(200)
        await page.evaluate(() => clearInterval((window as any).__churnInterval))
        await expireSession(page, 'idle')
        await typeAndWaitForSnapshots(page, 'rotate under churn')

        await page.evaluate(() => {
            const container = document.getElementById('churn-root')!
            for (let i = 0; i < 5; i++) {
                const el = document.createElement('p')
                el.textContent = `POST_ROT_CHURN_${i}_${Math.random().toString(36).repeat(80)}`
                container.appendChild(el)
            }
        })

        const rotated = await getSessionAndWindowId(page)
        expect(rotated.sessionId).not.toBe(initial.sessionId)
        await page.waitForTimeout(2500)

        const captured = await page.capturedEvents()
        const oldEvents = extractSnapshotEvents(captured, initial.sessionId)
        const newEvents = extractSnapshotEvents(captured, rotated.sessionId)

        expect(oldEvents.some((e) => e.tag === '$session_ending')).toBe(true)
        expectMetaThenFullSnapshot(newEvents)
        expect(newEvents.some((e) => e.tag === '$session_id_change')).toBe(true)
        expect(newEvents.some((e) => e.tag === '$session_starting')).toBe(true)

        const oldMutationText = oldEvents.map(decodeMutationEventText).join('\n')
        const newMutationText = newEvents.map(decodeMutationEventText).join('\n')
        expect(oldMutationText).toContain('PRE_ROT_CHURN_')
        expect(oldMutationText).not.toContain('POST_ROT_CHURN_')
        expect(newMutationText).toContain('POST_ROT_CHURN_')
        expect(newMutationText).not.toContain('PRE_ROT_CHURN_')
    })

    test('URL triggers reset on session rotation and re-evaluate for the new session', async ({ page, context }) => {
        await startWithRecording(page, context, {
            url: '/playground/cypress/index.html?trigger=yes',
            flagsResponseOverrides: {
                sessionRecording: {
                    endpoint: '/ses/',
                    urlTriggers: [{ url: 'trigger=yes', matching: 'regex' }],
                },
            },
        })
        await typeAndWaitForSnapshots(page, 'matched url trigger')
        const initial = await getSessionAndWindowId(page)
        await page.resetCapturedEvents()

        await page.evaluate(() => window.history.pushState({}, '', '/playground/cypress/index.html?trigger=no'))
        await expireSession(page, 'idle')
        await page.locator('[data-cy-input]').type('non-matching url in new session')

        const rotated = await getSessionAndWindowId(page)
        expect(rotated.sessionId).not.toBe(initial.sessionId)
        expect(await page.evaluate(() => (window as WindowWithPostHog).posthog!.sessionRecording!.status)).toBe(
            'buffering'
        )

        await page.waitForTimeout(2500)
        expect(extractSnapshotEvents(await page.capturedEvents(), rotated.sessionId)).toHaveLength(0)

        await page.evaluate(() => window.history.pushState({}, '', '/playground/cypress/index.html?trigger=yes'))
        await typeAndWaitForSnapshots(page, 'trigger matched again')
        expectMetaThenFullSnapshot(extractSnapshotEvents(await page.capturedEvents(), rotated.sessionId))
    })
})
