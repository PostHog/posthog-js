import { expect, test } from '../utils/posthog-playwright-test-base'
import { start, waitForSessionRecordingToStart } from '../utils/setup'

const IFRAME_ORIGIN = 'https://iframe.example.com'
const IFRAME_URL = `${IFRAME_ORIGIN}/widget.html`
// WebKit reports the start of the message, 'Blocked a frame with origin "<origin>', truncated
const BLOCKED_FRAME_MESSAGE = /from accessing a frame with origin/

const findSerializedIframe = (node: any): any => {
    if (node?.tagName === 'iframe' && node.attributes?.rr_src === IFRAME_URL) return node
    for (const child of node?.childNodes ?? []) {
        const found = findSerializedIframe(child)
        if (found) return found
    }
    return undefined
}

// Safari logs a security error for every contentDocument read on a cross-origin iframe
test('does not log cross-origin frame access errors while recording a page with a cross-origin iframe', async ({
    page,
    context,
}) => {
    const blockedFrameMessages: string[] = []
    page.on('console', (message) => {
        if (BLOCKED_FRAME_MESSAGE.test(message.text())) blockedFrameMessages.push(message.text())
    })
    page.on('pageerror', (error) => {
        if (BLOCKED_FRAME_MESSAGE.test(error.message)) blockedFrameMessages.push(error.message)
    })

    await context.route(IFRAME_URL, (route) =>
        route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><p>third-party widget</p>' })
    )

    await start(
        {
            url: '/playground/cypress/index.html',
            options: { session_recording: { compress_events: false } },
            flagsResponseOverrides: {
                sessionRecording: { endpoint: '/ses/' },
                autocapture_opt_out: true,
            },
        },
        page,
        context
    )
    await waitForSessionRecordingToStart(page)

    await page.evaluate(
        (src) =>
            new Promise<void>((resolve) => {
                const iframe = document.createElement('iframe')
                // oxlint-disable-next-line posthog-js/no-add-event-listener -- Serialized browser code cannot import helpers.
                iframe.addEventListener('load', () => resolve(), { once: true })
                iframe.src = src
                document.body.appendChild(iframe)
            }),
        IFRAME_URL
    )
    await page.evaluate(() => (window as any).__PosthogExtensions__.rrweb.record.takeFullSnapshot())
    await page.locator('[data-cy-input]').fill('activity')

    await expect
        .poll(
            async () =>
                (await page.capturedEvents())
                    .filter((event) => event.event === '$snapshot')
                    .flatMap((event) => event.properties.$snapshot_data)
                    .some((event) => event.type === 2 && findSerializedIframe(event.data.node)),
            { timeout: 10000 }
        )
        .toBe(true)

    expect(blockedFrameMessages).toEqual([])
})
