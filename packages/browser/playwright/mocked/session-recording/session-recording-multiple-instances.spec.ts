import { expect, test, WindowWithPostHog } from '../utils/posthog-playwright-test-base'
import { start } from '../utils/setup'
import { pollUntilEventCaptured } from '../utils/event-capture-utils'
import { Page } from '@playwright/test'

type WindowWithSecondInstance = WindowWithPostHog & { secondInstanceEvents?: any[] }

const initSecondInstance = (page: Page, sessionRecording: Record<string, any>): Promise<void> =>
    page.evaluate((sessionRecording) => {
        const win = window as WindowWithSecondInstance
        win.secondInstanceEvents = []
        win.posthog?.init(
            'second token',
            {
                api_host: 'https://localhost:1234',
                opt_out_useragent_filter: true,
                session_recording: sessionRecording,
                before_send: (event) => {
                    if (event) {
                        win.secondInstanceEvents!.push(event)
                    }
                    return null
                },
            },
            'second'
        )
    }, sessionRecording)

const snapshotText = (page: Page): Promise<{ first: string; second: string }> =>
    page.evaluate(() => {
        const win = window as WindowWithSecondInstance
        const text = (events: any[] | undefined) =>
            JSON.stringify(
                (events || []).filter((e) => e.event === '$snapshot').map((e) => e.properties.$snapshot_data)
            )
        return { first: text(win.capturedEvents), second: text(win.secondInstanceEvents) }
    })

const started = (page: Page): Promise<{ first: boolean; second: boolean }> =>
    page.evaluate(() => ({
        first: (window as any).posthog.sessionRecordingStarted(),
        second: (window as any).posthog.second.sessionRecordingStarted(),
    }))

test.describe('Session recording - two named instances on one page', () => {
    test('records typed input only into the instance that started last, with its masking', async ({
        page,
        context,
    }) => {
        // the first instance records inputs unmasked, the second masks every input
        await start(
            {
                options: { session_recording: { compress_events: false, maskAllInputs: false } },
                flagsResponseOverrides: { sessionRecording: { endpoint: '/ses/' }, autocapture_opt_out: true },
                url: './playground/cypress/index.html',
            },
            page,
            context
        )
        await page.locator('[data-cy-input]').type('hello')
        await pollUntilEventCaptured(page, '$snapshot')

        await initSecondInstance(page, { compress_events: false, maskAllInputs: true })
        await expect.poll(() => started(page)).toEqual({ first: false, second: true })
        const firstBeforeTyping = (await snapshotText(page)).first

        await page.mouse.move(40, 40)
        await page.locator('[data-cy-input]').fill('')
        await page.locator('[data-cy-input]').type('fresh-typed-value')

        // the second instance records the input, masked as its own settings say
        await expect
            .poll(async () => (await snapshotText(page)).second, { timeout: 10000 })
            .toContain('*'.repeat('fresh-typed-value'.length))
        const { first, second } = await snapshotText(page)
        expect(second).not.toContain('fresh-typed-value')
        // the first instance receives nothing that happened after it stopped
        expect(first).not.toContain('fresh-typed-value')
        expect(first).toBe(firstBeforeTyping)
        // neither instance restarted its recorder by itself
        expect(first + second).not.toContain('$replay_recorder_restarted')
        expect(await started(page)).toEqual({ first: false, second: true })
    })

    test('leaves the page with the first instance when the second one is sampled out', async ({ page, context }) => {
        await start(
            {
                options: { session_recording: { compress_events: false, maskAllInputs: false } },
                flagsResponseOverrides: { sessionRecording: { endpoint: '/ses/' }, autocapture_opt_out: true },
                url: './playground/cypress/index.html',
            },
            page,
            context
        )
        await page.locator('[data-cy-input]').type('hello')
        await pollUntilEventCaptured(page, '$snapshot')

        const secondDeclined = page.waitForEvent('console', {
            predicate: (message) => message.text().includes('this instance sends no recording for this session'),
        })
        await initSecondInstance(page, { compress_events: false, sampleRate: 0 })
        await secondDeclined

        await page.mouse.move(40, 40)
        await page.locator('[data-cy-input]').fill('')
        await page.locator('[data-cy-input]').type('fresh-typed-value')

        await expect
            .poll(async () => (await snapshotText(page)).first, { timeout: 10000 })
            .toContain('fresh-typed-value')
        expect((await snapshotText(page)).second).toBe('[]')
        expect(await started(page)).toEqual({ first: true, second: false })
    })
})
