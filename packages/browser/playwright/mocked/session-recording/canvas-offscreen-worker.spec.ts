import { expect, test, WindowWithPostHog } from '../utils/posthog-playwright-test-base'
import { start, waitForSessionRecordingToStart } from '../utils/setup'
import { BrowserContext, Page } from '@playwright/test'

// In Firefox, reading a canvas that a worker renders to (after transferControlToOffscreen) can
// freeze the page for about 10 seconds, so the recorder skips those canvases there. Other
// browsers read them safely and keep recording them. The two canvases have distinct display
// widths so each recorded frame can be attributed to one of them.
const PLAIN_WIDTH = 200
const WORKER_WIDTH = 320

function recordedDisplayWidths(events: any[]): number[] {
    const widths: number[] = []
    for (const e of events.filter((ev) => ev.event === '$snapshot')) {
        for (const snap of e.properties?.$snapshot_data || []) {
            // rrweb IncrementalSnapshot (3) with CanvasMutation source (9)
            if (snap.type !== 3 || snap.data?.source !== 9) {
                continue
            }
            const drawImage = (snap.data.commands || []).find((c: any) => c.property === 'drawImage')
            if (drawImage) {
                // drawImage args: [serializedImage, dx, dy, dWidth, dHeight]
                widths.push(drawImage.args[3])
            }
        }
    }
    return widths
}

async function recordBothCanvases(
    page: Page,
    context: BrowserContext
): Promise<{ widths: number[]; workerCanvasTag: string | undefined }> {
    await page.waitingForNetworkCausedBy({
        urlPatternsToWaitFor: ['**/*recorder.js*'],
        action: async () => {
            await start(
                {
                    options: {
                        session_recording: {
                            compress_events: false,
                            captureCanvas: { recordCanvas: true, canvasFps: 8, canvasQuality: '0.6' },
                        },
                    },
                    flagsResponseOverrides: {
                        sessionRecording: { endpoint: '/ses/' },
                        capturePerformance: true,
                        autocapture_opt_out: true,
                    },
                    url: './playground/cypress/index.html',
                },
                page,
                context
            )
        },
    })
    await waitForSessionRecordingToStart(page)

    // both canvases are created after recording starts, so the recorder sees the transfer
    const workerCanvasTag = await page.evaluate(
        ({ plainWidth, workerWidth }) => {
            const plain = document.createElement('canvas')
            plain.width = plainWidth
            plain.height = 100
            plain.style.width = `${plainWidth}px`
            plain.style.height = '100px'
            document.body.appendChild(plain)
            const ctx = plain.getContext('2d')!
            let f = 0
            setInterval(() => {
                f++
                ctx.fillStyle = `hsl(${(f * 37) % 360},80%,50%)`
                ctx.fillRect(0, 0, plainWidth, 100)
            }, 50)

            const onWorker = document.createElement('canvas')
            onWorker.width = workerWidth
            onWorker.height = 160
            onWorker.style.width = `${workerWidth}px`
            onWorker.style.height = '160px'
            document.body.appendChild(onWorker)
            // the worker keeps drawing changing colours, so every frame differs from the last
            const workerSource = `onmessage = (e) => {
                const canvas = e.data.canvas
                const c = canvas.getContext('2d')
                let f = 0
                const draw = () => {
                    f++
                    c.fillStyle = 'hsl(' + ((f * 53) % 360) + ',80%,50%)'
                    c.fillRect(0, 0, canvas.width, canvas.height)
                    requestAnimationFrame(draw)
                }
                draw()
            }`
            const worker = new Worker(URL.createObjectURL(new Blob([workerSource])))
            const offscreen = onWorker.transferControlToOffscreen()
            worker.postMessage({ canvas: offscreen }, [offscreen])
            return (onWorker as HTMLCanvasElement & { __context?: string }).__context
        },
        { plainWidth: PLAIN_WIDTH, workerWidth: WORKER_WIDTH }
    )

    await page.resetCapturedEvents()
    for (let i = 0; i < 3; i++) {
        await page.locator('[data-cy-input]').type('x')
        await page.waitForTimeout(1000)
    }
    await page.evaluate(() => (window as WindowWithPostHog).posthog?.capture('flush'))
    await page.waitForTimeout(800)

    return { widths: recordedDisplayWidths((await page.capturedEvents()) || []), workerCanvasTag }
}

test.describe('canvas rendered by a worker', () => {
    test('is skipped in Firefox and recorded elsewhere, while other canvases keep recording', async ({
        page,
        context,
        browserName,
    }: {
        page: Page
        context: BrowserContext
        browserName: string
    }) => {
        // canvas FPS capture produces no frames under Playwright WebKit (see canvas-resolution.spec.ts)
        test.skip(browserName === 'webkit', 'canvas FPS capture produces no frames under Playwright WebKit')

        const { widths, workerCanvasTag } = await recordBothCanvases(page, context)

        expect(widths).toContain(PLAIN_WIDTH)
        if (browserName === 'firefox') {
            expect(workerCanvasTag).toBe('offscreen')
            expect(widths).not.toContain(WORKER_WIDTH)
        } else {
            expect(workerCanvasTag).toBeUndefined()
            expect(widths).toContain(WORKER_WIDTH)
        }
    })
})
