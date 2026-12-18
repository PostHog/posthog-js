import { gunzipSync } from 'node:zlib'
import { BrowserContext, Page } from '@playwright/test'
import { expect, test, WindowWithPostHog } from '../utils/posthog-playwright-test-base'
import { start, waitForSessionRecordingToStart } from '../utils/setup'

const TEST_TIMEOUT_SECONDS = 60 // clamped minimum in SessionIdManager
const MAX_SESSION_LENGTH_MS = 24 * 60 * 60 * 1000

const baseRecordingOptions = {
    options: {
        session_idle_timeout_seconds: TEST_TIMEOUT_SECONDS,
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
    url: '/playground/cypress/index.html',
}

async function startWithRecording(
    page: Page,
    context: BrowserContext,
    overrides: Partial<typeof baseRecordingOptions> = {}
) {
    const opts = {
        ...baseRecordingOptions,
        ...overrides,
        options: {
            ...baseRecordingOptions.options,
            ...overrides.options,
            session_recording: {
                ...baseRecordingOptions.options.session_recording,
                ...overrides.options?.session_recording,
            },
        },
        flagsResponseOverrides: {
            ...baseRecordingOptions.flagsResponseOverrides,
            ...overrides.flagsResponseOverrides,
        },
    }

    await page.waitingForNetworkCausedBy({
        urlPatternsToWaitFor: ['**/*recorder.js*'],
        action: async () => {
            await start(opts, page, context)
        },
    })
    await waitForSessionRecordingToStart(page)
}

async function getSessionAndWindowId(page: Page): Promise<{ sessionId: string; windowId: string }> {
    return page.evaluate(() => {
        const ph = (window as WindowWithPostHog).posthog!
        const { sessionId, windowId } = ph.sessionManager!.checkAndGetSessionAndWindowId(true)
        return { sessionId, windowId }
    })
}

async function expireSessionByIdleInStorage(page: Page, ageMs = (TEST_TIMEOUT_SECONDS + 15) * 1000): Promise<void> {
    await page.evaluate((ms: number) => {
        const ph = (window as WindowWithPostHog).posthog!
        const persistence = ph.persistence as any
        const sessionManager = ph.sessionManager as any
        const [, sessionId, startTimestamp] = persistence.props['$sesid']
        const stale = Date.now() - ms
        persistence.register({ $sesid: [stale, sessionId, startTimestamp] })
        persistence.flush?.()
        sessionManager._sessionActivityTimestamp = null
    }, ageMs)
}

function extractSnapshotEvents(
    events: any[],
    sessionId: string
): { type: number; tag: string | null; data: any; cv?: string }[] {
    return events
        .filter((e) => e.event === '$snapshot' && e.properties.$session_id === sessionId)
        .flatMap((e) => e.properties.$snapshot_data || [])
        .map((ev: any) => ({
            type: ev.type,
            tag: ev.data?.tag || null,
            data: ev.data,
            cv: ev.cv,
        }))
}

function decodeMutationEventText(ev: { type: number; data: any; cv?: string }): string {
    if (ev.type !== 3 || ev.data?.source !== 0) {
        return ''
    }
    const parts: string[] = []
    for (const field of ['adds', 'texts', 'attributes', 'removes'] as const) {
        const value = ev.data?.[field]
        if (typeof value === 'string' && ev.cv) {
            parts.push(gunzipSync(Buffer.from(value, 'latin1')).toString('utf8'))
        } else if (value !== undefined) {
            parts.push(JSON.stringify(value))
        }
    }
    return parts.join('\n')
}

test.describe('Session rotation edge cases (replay & cross-tab)', () => {
    test('cross-tab session adoption restarts active recorder cleanly without linking markers', async ({
        page,
        context,
    }) => {
        await page.clock.install()
        const tabA = page
        await startWithRecording(tabA, context)
        await tabA.resetCapturedEvents()

        await tabA.waitingForNetworkCausedBy({
            urlPatternsToWaitFor: ['**/ses/*'],
            action: async () => {
                await tabA.locator('[data-cy-input]').type('tab a baseline')
                await tabA.clock.runFor(2500)
            },
        })
        const tabAInitial = await getSessionAndWindowId(tabA)
        const baseNow = await tabA.evaluate(() => Date.now())
        await tabA.resetCapturedEvents()

        // Open Tab B sharing localStorage at the same clock time
        const tabB = await context.newPage()
        await tabB.clock.install({ time: baseNow })
        await start(
            {
                ...baseRecordingOptions,
                options: { ...baseRecordingOptions.options, disable_session_recording: true },
            },
            tabB,
            context
        )

        // Tab B rotates the session naturally via idle timeout and writes the new active session to storage
        const tabBRotateTime = baseNow + (TEST_TIMEOUT_SECONDS + 15) * 1000
        await tabB.clock.setSystemTime(tabBRotateTime)
        await tabB.evaluate(() => {
            const ph = (window as WindowWithPostHog).posthog!
            ph.capture('tab_b_started_new_session')
            ph.persistence?.flush?.()
        })
        const tabBNew = await getSessionAndWindowId(tabB)
        expect(tabBNew.sessionId).not.toBe(tabAInitial.sessionId)

        // Tab A wakes 10s after Tab B rotated: its local view is past idle, so it refreshes from
        // storage and adopts Tab B's fresh session with crossTabAdoption: true
        await tabA.clock.setSystemTime(tabBRotateTime + 10_000)

        await tabA.waitingForNetworkCausedBy({
            urlPatternsToWaitFor: ['**/ses/*'],
            action: async () => {
                await tabA.locator('[data-cy-input]').type('tab a adopts')
                await tabA.clock.runFor(2500)
            },
        })

        const tabAAfter = await getSessionAndWindowId(tabA)
        expect(tabAAfter.sessionId).toBe(tabBNew.sessionId)
        // Cross-tab adoption keeps this tab's own windowId
        expect(tabAAfter.windowId).toBe(tabAInitial.windowId)

        const captured = await tabA.capturedEvents()
        const newSessionEvents = extractSnapshotEvents(captured, tabBNew.sessionId)
        const nonIncremental = newSessionEvents.filter((e) => e.type !== 3)

        // New adopted session must open with Meta (4) + FullSnapshot (2)
        const metaIdx = nonIncremental.findIndex((e) => e.type === 4)
        const fullIdx = nonIncremental.findIndex((e) => e.type === 2)
        expect(metaIdx).toBeGreaterThanOrEqual(0)
        expect(fullIdx).toBeGreaterThan(metaIdx)

        // $session_id_change must report crossTabAdoption: true, and NO linking markers ($session_ending / $session_starting)
        const changeEvent = newSessionEvents.find((e) => e.tag === '$session_id_change')
        expect(changeEvent?.data?.payload?.changeReason).toEqual({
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
        const tabA = page
        await startWithRecording(tabA, context)

        await tabA.waitingForNetworkCausedBy({
            urlPatternsToWaitFor: ['**/ses/*'],
            action: async () => {
                await tabA.locator('[data-cy-input]').type('active in tab a')
            },
        })
        const initial = await getSessionAndWindowId(tabA)

        // Open Tab B sharing localStorage
        const tabB = await context.newPage()
        await tabB.clock.install()
        await start(
            {
                ...baseRecordingOptions,
                options: { ...baseRecordingOptions.options, disable_session_recording: true },
            },
            tabB,
            context
        )

        // Tab B writes fresh activity 45s into the 60s timeout window
        const baseNow = await tabA.evaluate(() => Date.now())
        await tabB.evaluate((ts: number) => {
            const ph = (window as WindowWithPostHog).posthog!
            ph.sessionManager!.checkAndGetSessionAndWindowId(false, ts)
            ph.persistence?.flush?.()
        }, baseNow + 45_000)

        // Advance Tab A past its 1.1x proactive idle timer (66s) — sibling activity is only 22s old (< 60s)
        await tabA.clock.fastForward(67_000)

        // Tab A must NOT have stopped recording or reset the session
        const stillRecording = await tabA.evaluate(
            () => (window as WindowWithPostHog).posthog!.sessionRecording!.started
        )
        expect(stillRecording).toBe(true)
        expect((await getSessionAndWindowId(tabA)).sessionId).toBe(initial.sessionId)

        // Now both tabs go silent: advance Tab A another 70s so the re-armed timer fires with all tabs idle > 60s
        await tabA.clock.fastForward(70_000)

        const stoppedAfterAllIdle = await tabA.evaluate(
            () => (window as WindowWithPostHog).posthog!.sessionRecording!.started
        )
        expect(stoppedAfterAllIdle).toBe(false)
    })

    test('24-hour max-length rotation on a continuously active session with compress_events: true links sessions and emits Meta+FullSnapshot', async ({
        page,
        context,
    }) => {
        await startWithRecording(page, context, {
            options: {
                session_recording: {
                    compress_events: true,
                },
            },
        })
        await page.resetCapturedEvents()

        await page.waitingForNetworkCausedBy({
            urlPatternsToWaitFor: ['**/ses/*'],
            action: async () => {
                await page.locator('[data-cy-input]').type('active before 24h cap')
            },
        })
        const initial = await getSessionAndWindowId(page)
        await page.resetCapturedEvents()

        // Shift startTimestamp past 24h while keeping lastActivityTimestamp fresh (activityTimeout = false)
        await page.evaluate((maxLengthMs: number) => {
            const ph = (window as WindowWithPostHog).posthog!
            const persistence = ph.persistence as any
            const sessionManager = ph.sessionManager as any
            const [, sessionId] = persistence.props['$sesid']
            const now = Date.now()
            const oldStart = now - maxLengthMs - 5_000
            persistence.register({ $sesid: [now, sessionId, oldStart] })
            persistence.flush?.()
            sessionManager._sessionActivityTimestamp = now
            sessionManager._sessionStartTimestamp = oldStart
        }, MAX_SESSION_LENGTH_MS)

        await page.waitingForNetworkCausedBy({
            urlPatternsToWaitFor: ['**/ses/*'],
            action: async () => {
                await page.locator('[data-cy-input]').type('crosses 24h cap')
            },
        })

        const rotated = await getSessionAndWindowId(page)
        expect(rotated.sessionId).not.toBe(initial.sessionId)
        expect(rotated.windowId).not.toBe(initial.windowId)

        const captured = await page.capturedEvents()
        const oldEvents = extractSnapshotEvents(captured, initial.sessionId)
        const newEvents = extractSnapshotEvents(captured, rotated.sessionId)

        // Old session receives $session_ending
        expect(oldEvents.some((e) => e.tag === '$session_ending')).toBe(true)

        // New session opens with Meta (4) then FullSnapshot (2), plus $session_id_change and $session_starting
        const metaIdx = newEvents.findIndex((e) => e.type === 4)
        const fullIdx = newEvents.findIndex((e) => e.type === 2)
        expect(metaIdx).toBeGreaterThanOrEqual(0)
        expect(fullIdx).toBeGreaterThan(metaIdx)

        const changeEvent = newEvents.find((e) => e.tag === '$session_id_change')
        expect(changeEvent?.data?.payload?.changeReason).toEqual({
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

        // Rotate via background analytics event with NO prior user interaction
        await expireSessionByIdleInStorage(page)
        await page.evaluate(() => {
            ;(window as WindowWithPostHog).posthog!.capture('background_event')
        })

        const rotated = await getSessionAndWindowId(page)
        expect(rotated.sessionId).not.toBe(initial.sessionId)

        // Debug properties on the recorder must report the rotation hold reason
        const afterHoldEvents = await page.capturedEvents()
        const bgEvent = afterHoldEvents.find((e) => e.event === 'background_event')
        expect(bgEvent?.properties.$session_id).toBe(rotated.sessionId)

        const debugProps = await page.evaluate(
            () => (window as WindowWithPostHog).posthog?.sessionRecording?.sdkDebugProperties
        )
        expect(debugProps?.$recording_status).toBe('active')
        expect(debugProps?.$sdk_debug_replay_flush_hold_reason).toBe('no_interaction_since_session_rotated')

        // Unload events (beforeunload + pagehide) must NOT ship a rotation-born held epoch
        await page.evaluate(() => {
            window.dispatchEvent(new Event('beforeunload'))
            window.dispatchEvent(new Event('pagehide'))
        })
        await page.waitForTimeout(2500)
        const snapshotsBeforeRelease = (await page.capturedEvents()).filter(
            (e) => e.event === '$snapshot' && e.properties.$session_id === rotated.sessionId
        )
        expect(snapshotsBeforeRelease).toHaveLength(0)

        // markUserActivity() releases the rotation-born hold and ships a playable recording
        await page.waitingForNetworkCausedBy({
            urlPatternsToWaitFor: ['**/ses/*'],
            action: async () => {
                await page.evaluate(() => {
                    ;(window as WindowWithPostHog).posthog!.markUserActivity('voice_turn')
                })
            },
        })

        const releasedEvents = extractSnapshotEvents(await page.capturedEvents(), rotated.sessionId)
        const metaIdx = releasedEvents.findIndex((e) => e.type === 4)
        const fullIdx = releasedEvents.findIndex((e) => e.type === 2)
        expect(metaIdx).toBeGreaterThanOrEqual(0)
        expect(fullIdx).toBeGreaterThan(metaIdx)
        expect(releasedEvents.some((e) => e.tag === '$user_activity')).toBe(true)

        const clearedDebugProps = await page.evaluate(
            () => (window as WindowWithPostHog).posthog?.sessionRecording?.sdkDebugProperties
        )
        expect(clearedDebugProps?.$sdk_debug_replay_flush_hold_reason).toBeUndefined()
    })

    test('activity-timeout rotation under active DOM churn with compress_events: true keeps event attribution clean', async ({
        page,
        context,
    }) => {
        await startWithRecording(page, context, {
            options: {
                session_recording: {
                    compress_events: true,
                },
            },
        })
        await page.resetCapturedEvents()

        await page.waitingForNetworkCausedBy({
            urlPatternsToWaitFor: ['**/ses/*'],
            action: async () => {
                await page.locator('[data-cy-input]').type('churn baseline')
            },
        })
        const initial = await getSessionAndWindowId(page)
        await page.resetCapturedEvents()

        // Start rapid DOM churn with a pre-rotation marker to keep async gzip compression busy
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
        // Stop generating new pre-rotation mutations right before rotation while compression is still in flight
        await page.evaluate(() => {
            clearInterval((window as any).__churnInterval)
        })
        await expireSessionByIdleInStorage(page)

        await page.waitingForNetworkCausedBy({
            urlPatternsToWaitFor: ['**/ses/*'],
            action: async () => {
                await page.locator('[data-cy-input]').type('rotate under churn')
            },
        })

        // Emit distinct post-rotation DOM mutations so we can assert ownership on both sides of the boundary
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

        // Wait for one flush cycle so any post-rotation compressed events settle
        await page.waitForTimeout(2500)
        const captured = await page.capturedEvents()
        const oldEvents = extractSnapshotEvents(captured, initial.sessionId)
        const newEvents = extractSnapshotEvents(captured, rotated.sessionId)

        expect(oldEvents.some((e) => e.tag === '$session_ending')).toBe(true)
        const metaIdx = newEvents.findIndex((e) => e.type === 4)
        const fullIdx = newEvents.findIndex((e) => e.type === 2)
        expect(metaIdx).toBeGreaterThanOrEqual(0)
        expect(fullIdx).toBeGreaterThan(metaIdx)
        expect(newEvents.some((e) => e.tag === '$session_id_change')).toBe(true)
        expect(newEvents.some((e) => e.tag === '$session_starting')).toBe(true)

        // Decode compressed incremental mutations and verify strict session ownership across the rotation boundary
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

        await page.waitingForNetworkCausedBy({
            urlPatternsToWaitFor: ['**/ses/*'],
            action: async () => {
                await page.locator('[data-cy-input]').type('matched url trigger')
            },
        })
        const initial = await getSessionAndWindowId(page)
        await page.resetCapturedEvents()

        // Navigate away from the triggered URL and rotate the session
        await page.evaluate(() => {
            window.history.pushState({}, '', '/playground/cypress/index.html?trigger=no')
        })
        await expireSessionByIdleInStorage(page)
        await page.locator('[data-cy-input]').type('non-matching url in new session')

        const rotated = await getSessionAndWindowId(page)
        expect(rotated.sessionId).not.toBe(initial.sessionId)

        // New session must have cleared the old URL trigger activation and be buffering
        const statusAfterRotation = await page.evaluate(
            () => (window as WindowWithPostHog).posthog!.sessionRecording!.status
        )
        expect(statusAfterRotation).toBe('buffering')

        await page.waitForTimeout(2500)
        const bufferedSnapshots = (await page.capturedEvents()).filter(
            (e) => e.event === '$snapshot' && e.properties.$session_id === rotated.sessionId
        )
        expect(bufferedSnapshots).toHaveLength(0)

        // Returning to a matching URL activates recording for the new session and ships snapshots
        await page.waitingForNetworkCausedBy({
            urlPatternsToWaitFor: ['**/ses/*'],
            action: async () => {
                await page.evaluate(() => {
                    window.history.pushState({}, '', '/playground/cypress/index.html?trigger=yes')
                })
                await page.locator('[data-cy-input]').type('trigger matched again')
            },
        })

        const newEvents = extractSnapshotEvents(await page.capturedEvents(), rotated.sessionId)
        expect(newEvents.some((e) => e.type === 4)).toBe(true)
        expect(newEvents.some((e) => e.type === 2)).toBe(true)
    })
})
