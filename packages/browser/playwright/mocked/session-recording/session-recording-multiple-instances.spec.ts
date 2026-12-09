import { expect, test, WindowWithPostHog } from '../utils/posthog-playwright-test-base'
import { start } from '../utils/setup'
import { pollUntilEventCaptured } from '../utils/event-capture-utils'

type WindowWithSecondInstance = WindowWithPostHog & { secondInstanceEvents?: any[] }

test.describe('Session recording - two named instances on one page', () => {
    test('records typed input only into the instance that started recording first', async ({ page, context }) => {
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

        // the second instance warns once it has its config and declines to record
        const secondDeclined = page.waitForEvent('console', {
            predicate: (message) =>
                message.text().includes('another PostHog instance on this page is using the session recorder'),
        })
        await page.evaluate(() => {
            const win = window as WindowWithSecondInstance
            win.secondInstanceEvents = []
            win.posthog?.init(
                'second token',
                {
                    api_host: 'https://localhost:1234',
                    opt_out_useragent_filter: true,
                    session_recording: { compress_events: false, maskAllInputs: true },
                    before_send: (event) => {
                        if (event) {
                            win.secondInstanceEvents!.push(event)
                        }
                        return null
                    },
                },
                'second'
            )
        })
        await secondDeclined

        await page.mouse.move(40, 40)
        await page.locator('[data-cy-input]').fill('')
        await page.locator('[data-cy-input]').type('fresh-typed-value')

        const snapshotText = async () =>
            page.evaluate(() => {
                const win = window as WindowWithSecondInstance
                const text = (events: any[] | undefined) =>
                    JSON.stringify(
                        (events || []).filter((e) => e.event === '$snapshot').map((e) => e.properties.$snapshot_data)
                    )
                return { first: text(win.capturedEvents), second: text(win.secondInstanceEvents) }
            })
        await expect.poll(async () => (await snapshotText()).first, { timeout: 10000 }).toContain('fresh-typed-value')

        const { second } = await snapshotText()
        expect(second).not.toContain('fresh-typed-value')
        expect(second).toBe('[]')
        expect(await page.evaluate(() => (window as any).posthog.second.sessionRecordingStarted())).toBe(false)
    })

    test('records into the second instance when the first one is sampled out', async ({ page, context }) => {
        await start(
            {
                options: { session_recording: { compress_events: false, sampleRate: 0 } },
                flagsResponseOverrides: { sessionRecording: { endpoint: '/ses/' }, autocapture_opt_out: true },
                url: './playground/cypress/index.html',
            },
            page,
            context
        )
        // a sampled-out instance still starts its recorder
        await expect
            .poll(() => page.evaluate(() => (window as WindowWithPostHog).posthog?.sessionRecordingStarted()))
            .toBe(true)

        await page.evaluate(() => {
            const win = window as WindowWithSecondInstance
            win.secondInstanceEvents = []
            win.posthog?.init(
                'second token',
                {
                    api_host: 'https://localhost:1234',
                    opt_out_useragent_filter: true,
                    session_recording: { compress_events: false, maskAllInputs: false },
                    before_send: (event) => {
                        if (event) {
                            win.secondInstanceEvents!.push(event)
                        }
                        return null
                    },
                },
                'second'
            )
        })
        await expect
            .poll(() => page.evaluate(() => (window as any).posthog.second.sessionRecordingStarted()))
            .toBe(true)

        await page.mouse.move(40, 40)
        await page.locator('[data-cy-input]').type('typed-after-handover')

        const secondSnapshotText = () =>
            page.evaluate(() =>
                JSON.stringify(
                    ((window as WindowWithSecondInstance).secondInstanceEvents || [])
                        .filter((e) => e.event === '$snapshot')
                        .map((e) => e.properties.$snapshot_data)
                )
            )
        await expect.poll(secondSnapshotText, { timeout: 10000 }).toContain('typed-after-handover')

        expect(await page.evaluate(() => (window as WindowWithPostHog).posthog?.sessionRecordingStarted())).toBe(false)
        const firstSnapshots = await page.evaluate(() =>
            ((window as WindowWithPostHog).capturedEvents || []).filter((e) => e.event === '$snapshot')
        )
        expect(firstSnapshots).toEqual([])
    })
})
