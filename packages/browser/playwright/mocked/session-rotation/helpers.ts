import { gunzipSync } from 'node:zlib'
import { BrowserContext, Page } from '@playwright/test'
import { expect, WindowWithPostHog } from '../utils/posthog-playwright-test-base'
import { start, StartOptions, waitForSessionRecordingToStart } from '../utils/setup'

export const TEST_TIMEOUT_SECONDS = 60 // clamped minimum in SessionIdManager
export const IDLE_ADVANCE_MS = (TEST_TIMEOUT_SECONDS + 15) * 1000
export const MAX_SESSION_LENGTH_MS = 24 * 60 * 60 * 1000

export const BASE_ROTATION_START_OPTIONS: StartOptions = {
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

export const BASE_RECORDING_START_OPTIONS: StartOptions = {
    options: {
        session_idle_timeout_seconds: TEST_TIMEOUT_SECONDS,
        session_recording: { compress_events: false },
    },
    flagsResponseOverrides: {
        sessionRecording: { endpoint: '/ses/' },
        capturePerformance: true,
        autocapture_opt_out: true,
    },
    url: '/playground/cypress/index.html',
}

export async function startWithRecording(
    page: Page,
    context: BrowserContext,
    overrides: Partial<StartOptions> = {}
): Promise<void> {
    const opts: StartOptions = {
        ...BASE_RECORDING_START_OPTIONS,
        ...overrides,
        options: {
            ...BASE_RECORDING_START_OPTIONS.options,
            ...overrides.options,
            session_recording: {
                ...BASE_RECORDING_START_OPTIONS.options?.session_recording,
                ...overrides.options?.session_recording,
            },
        },
        flagsResponseOverrides: {
            ...BASE_RECORDING_START_OPTIONS.flagsResponseOverrides,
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

export async function getSessionId(page: Page): Promise<string> {
    const id = await page.evaluate(() => (window as WindowWithPostHog).posthog?.get_session_id())
    expect(id).toBeDefined()
    return id!
}

export async function getSessionAndWindowId(page: Page): Promise<{ sessionId: string; windowId: string }> {
    return page.evaluate(() => {
        const ph = (window as WindowWithPostHog).posthog!
        const { sessionId, windowId } = ph.sessionManager!.checkAndGetSessionAndWindowId(true)
        return { sessionId, windowId }
    })
}

export async function expireSession(page: Page, mode: 'idle' | 'maxLength', idleMs = IDLE_ADVANCE_MS): Promise<void> {
    await page.evaluate(
        ({ mode, idleMs, maxLenMs }) => {
            const ph = (window as WindowWithPostHog).posthog!
            const persistence = ph.persistence as any
            const sessionManager = ph.sessionManager as any
            const [, sessionId, startTimestamp] = persistence.props['$sesid']
            const now = Date.now()

            if (mode === 'idle') {
                const stale = now - idleMs
                persistence.register({ $sesid: [stale, sessionId, startTimestamp] })
                persistence.flush?.()
                sessionManager._sessionActivityTimestamp = null
            } else {
                // Keep activity recent so activityTimeout stays false while startTimestamp exceeds 24h
                const oldStart = now - maxLenMs - 5_000
                persistence.register({ $sesid: [now, sessionId, oldStart] })
                persistence.flush?.()
                sessionManager._sessionActivityTimestamp = now
                sessionManager._sessionStartTimestamp = oldStart
            }
        },
        { mode, idleMs, maxLenMs: MAX_SESSION_LENGTH_MS }
    )
}

export async function triggerForcedIdleTimeout(page: Page, advanceMs = 35 * 60 * 1000): Promise<void> {
    await page.clock.fastForward(advanceMs)
}

export async function openNonRecordingSiblingTab(
    context: BrowserContext,
    startOptions: StartOptions = BASE_ROTATION_START_OPTIONS,
    time?: number
): Promise<Page> {
    const tab = await context.newPage()
    await tab.clock.install(time !== undefined ? { time } : undefined)
    await start(startOptions, tab, context)
    return tab
}

export async function captureAndReadLastEvent(page: Page, eventName: string): Promise<any> {
    await page.resetCapturedEvents()
    await page.evaluate((name) => {
        ;(window as WindowWithPostHog).posthog!.capture(name)
    }, eventName)
    const events = await page.capturedEvents()
    return events[events.length - 1]
}

export async function typeAndWaitForSnapshots(page: Page, text: string, clockRunMs?: number): Promise<void> {
    await page.waitingForNetworkCausedBy({
        urlPatternsToWaitFor: ['**/ses/*'],
        action: async () => {
            await page.locator('[data-cy-input]').type(text)
            if (clockRunMs) {
                await page.clock.runFor(clockRunMs)
            }
        },
    })
}

export interface SummarisedSnapshotEvent {
    type: number
    tag: string | null
    data: any
    cv?: string
}

export function extractSnapshotEvents(events: any[], sessionId: string): SummarisedSnapshotEvent[] {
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

export function expectMetaThenFullSnapshot(events: SummarisedSnapshotEvent[]): void {
    const metaIdx = events.findIndex((e) => e.type === 4)
    const fullIdx = events.findIndex((e) => e.type === 2)
    expect(metaIdx).toBeGreaterThanOrEqual(0)
    expect(fullIdx).toBeGreaterThan(metaIdx)
}

export function decodeMutationEventText(ev: SummarisedSnapshotEvent): string {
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
