import { expect, test, WindowWithPostHog } from '../utils/posthog-playwright-test-base'
import { start } from '../utils/setup'
import { trackRecordingRequests } from '../utils/recording-requests'
import { BrowserContext, Page } from '@playwright/test'
import { PostHogConfig } from '@/types'
import { assertThatRecordingStarted, pollUntilEventCaptured } from '../utils/event-capture-utils'

async function startWith(config: Partial<PostHogConfig>, page: Page, context: BrowserContext) {
    // there will be a flags call
    const flagsResponse = page.waitForResponse('**/flags/*')

    await start(
        {
            options: config,
            flagsResponseOverrides: {
                sessionRecording: {
                    endpoint: '/ses/',
                    networkPayloadCapture: { recordBody: true, recordHeaders: true },
                },
                capturePerformance: true,
                autocapture_opt_out: true,
            },
            url: './playground/cypress/index.html',
        },
        page,
        context
    )

    // there will be a flags call
    await flagsResponse
}

test.describe('Session Recording - opting out', () => {
    test('does not capture events when config opts out by default', async ({ page, context }) => {
        const recordingRequests = trackRecordingRequests(page)
        await startWith({ opt_out_capturing_by_default: true }, page, context)

        await page.locator('[data-cy-input]').type('hello posthog!')
        await page.waitForTimeout(250) // short delay since there's no snapshot to wait for
        await page.expectCapturedEventsToBe([])
        expect(recordingRequests).toEqual([])
    })

    test('does not capture recordings when config disables session recording', async ({ page, context }) => {
        const recordingRequests = trackRecordingRequests(page)
        await startWith({ disable_session_recording: true }, page, context)

        await page.locator('[data-cy-input]').type('hello posthog!')
        await page.waitForTimeout(250) // short delay since there's no snapshot to wait for
        await page.expectCapturedEventsToBe(['$pageview'])
        expect(recordingRequests).toEqual([])
    })

    test('can start recording after starting opted out', async ({ page, context }) => {
        await startWith({ opt_out_capturing_by_default: true }, page, context)

        await page.waitingForNetworkCausedBy({
            urlPatternsToWaitFor: ['**/*recorder.js*'],
            action: async () => {
                await page.evaluate(() => {
                    const ph = (window as WindowWithPostHog).posthog
                    ph?.opt_in_capturing()
                    ph?.startSessionRecording()
                })
            },
        })

        await page.expectCapturedEventsToBe(['$opt_in', '$pageview'])

        await page.resetCapturedEvents()

        await page.locator('[data-cy-input]').type('hello posthog!')
        await pollUntilEventCaptured(page, '$snapshot')
        await assertThatRecordingStarted(page)
    })

    test('can start recording when starting disabled', async ({ page, context }) => {
        await startWith({ disable_session_recording: true }, page, context)

        await page.waitingForNetworkCausedBy({
            urlPatternsToWaitFor: ['**/*recorder.js*'],
            action: async () => {
                await page.resetCapturedEvents()
                await page.evaluate(() => {
                    const ph = (window as WindowWithPostHog).posthog
                    ph?.startSessionRecording()
                })
            },
        })

        await page.locator('[data-cy-input]').type('hello posthog!')
        await pollUntilEventCaptured(page, '$snapshot')
        await assertThatRecordingStarted(page)
    })

    test('does not capture session recordings when flags is disabled', async ({ page, context }) => {
        const recordingRequests = trackRecordingRequests(page)
        await start(
            { options: { advanced_disable_flags: true, autocapture: false }, waitForFlags: false },
            page,
            context
        )

        await pollUntilEventCaptured(page, '$pageview')
        await page.locator('[data-cy-custom-event-button]').click()
        await page.locator('[data-cy-input]').type('hello posthog!')
        await page.waitForTimeout(200)

        const capturedEvents = await page.capturedEvents()
        // no snapshot events sent
        expect(capturedEvents.map((x) => x.event)).toEqual(['$pageview', 'custom-event'])
        expect(recordingRequests).toEqual([])
    })

    test('uploads page changes made before an opt-out and never those made while opted out', async ({
        page,
        context,
    }) => {
        await startWith({ session_recording: { compress_events: false } }, page, context)
        await page.locator('[data-cy-input]').type('hello posthog!')
        await pollUntilEventCaptured(page, '$snapshot')

        const snapshotText = async () =>
            JSON.stringify(
                (await page.capturedEvents())
                    .filter((event) => event.event === '$snapshot')
                    .map((event) => event.properties.$snapshot_data)
            )
        const addText = (text: string) =>
            page.evaluate((value) => {
                const element = document.createElement('div')
                element.className = 'opt-out-marker'
                element.textContent = value
                document.body.appendChild(element)
            }, text)

        await addText('shown-before-opt-out')
        // older cores don't hand replay data over at the opt-out; the recorder then keeps it until an opt-in
        const handsOverAtOptOut = await page.evaluate(
            () => !!(window as any).posthog?.sessionRecording?.stopBeforeOptOut
        )
        await page.evaluate(() => (window as WindowWithPostHog).posthog?.opt_out_capturing())
        if (handsOverAtOptOut) {
            await expect.poll(snapshotText).toContain('shown-before-opt-out')
        }
        await addText('shown-while-opted-out')
        await page.mouse.move(50, 50)
        // both gone before the visitor opts back in, so only data recorded earlier can hold either
        await page.evaluate(() => document.querySelectorAll('.opt-out-marker').forEach((element) => element.remove()))
        await page.evaluate(() => (window as WindowWithPostHog).posthog?.opt_in_capturing({ captureEventName: false }))
        await page.mouse.move(100, 100)
        await addText('shown-after-opt-in')

        await expect.poll(snapshotText, { timeout: 10000 }).toContain('shown-after-opt-in')
        expect(await snapshotText()).not.toContain('shown-while-opted-out')
        expect(await snapshotText()).toContain('shown-before-opt-out')
    })
})
