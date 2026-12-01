import { expect, test } from './utils/posthog-playwright-test-base'
import { start } from './utils/setup'
import { pollUntilEventCaptured } from './utils/event-capture-utils'

const startOptions = {
    options: {
        capture_heatmaps: {
            flush_interval_milliseconds: 1000, // Short interval for testing
        },
    },
    url: '/playground/cypress/index.html',
}

test.describe('Heatmaps', () => {
    test('captures click and mousemove events', async ({ page, context }) => {
        await start(startOptions, page, context)

        // Reset to clear any initial events
        await page.resetCapturedEvents()

        // Perform a click
        await page.locator('[data-cy-custom-event-button]').click()

        // Perform a mousemove
        await page.mouse.move(100, 100)

        // Wait for the heatmap event to be flushed
        await pollUntilEventCaptured(page, '$$heatmap')

        const heatmapEvents = (await page.capturedEvents()).filter((event) => event.event === '$$heatmap')
        expect(heatmapEvents.length).toBeGreaterThanOrEqual(1)

        const heatmapEvent = heatmapEvents[0]
        expect(heatmapEvent.properties.$heatmap_data).toBeDefined()

        // $heatmap_data is an object keyed by URL
        const heatmapData = heatmapEvent.properties.$heatmap_data
        expect(typeof heatmapData).toBe('object')

        // Get the events for the current URL
        const urls = Object.keys(heatmapData)
        expect(urls.length).toBeGreaterThan(0)

        const eventData = heatmapData[urls[0]]
        expect(Array.isArray(eventData)).toBe(true)
        expect(eventData.length).toBeGreaterThan(0)

        // Verify event structure
        const firstEvent = eventData[0]
        expect(firstEvent).toHaveProperty('x')
        expect(firstEvent).toHaveProperty('y')
        expect(firstEvent).toHaveProperty('target_fixed')
        expect(firstEvent).toHaveProperty('type')
        expect(typeof firstEvent.x).toBe('number')
        expect(typeof firstEvent.y).toBe('number')
        expect(typeof firstEvent.target_fixed).toBe('boolean')
        expect(['click', 'mousemove', 'rageclick', 'deadclick']).toContain(firstEvent.type)
        await expect
            .poll(async () =>
                (await page.capturedEvents())
                    .filter((event) => event.event === '$$heatmap')
                    .flatMap((event) => event.properties.$heatmap_data[page.url()] || [])
            )
            .toEqual(
                expect.arrayContaining([
                    expect.objectContaining({ type: 'click' }),
                    expect.objectContaining({ type: 'mousemove', x: 100, y: 100 }),
                ])
            )
    })

    test('captures rageclick events', async ({ page, context }) => {
        await start(startOptions, page, context)

        await page.resetCapturedEvents()

        // Perform multiple rapid clicks in the same location to trigger a rageclick
        const locator = page.locator('[data-cy-custom-event-button]')
        const boundingBox = await locator.boundingBox()
        if (!boundingBox) {
            throw new Error('must get a bounding box')
        }

        const x = boundingBox.x + boundingBox.width / 2
        const y = boundingBox.y + boundingBox.height / 2

        // Click 5 times rapidly in the same spot
        for (let i = 0; i < 5; i++) {
            await page.mouse.click(x, y)
            await page.waitForTimeout(50) // Small delay between clicks
        }

        // Wait for the heatmap event to be flushed
        await pollUntilEventCaptured(page, '$$heatmap')

        const heatmapEvents = (await page.capturedEvents()).filter((event) => event.event === '$$heatmap')
        expect(heatmapEvents.length).toBeGreaterThanOrEqual(1)

        const heatmapEvent = heatmapEvents[0]
        const heatmapData = heatmapEvent.properties.$heatmap_data
        const urls = Object.keys(heatmapData)
        const eventData = heatmapData[urls[0]]

        // Check if we captured a rageclick
        const rageclickEvents = eventData.filter((e: any) => e.type === 'rageclick')
        expect(rageclickEvents.length).toBeGreaterThan(0)
    })

    test('does not crash when getComputedStyle throws for the event target', async ({ page, context }) => {
        await start(startOptions, page, context)

        await page.resetCapturedEvents()

        const pageErrors: string[] = []
        page.on('pageerror', (error) => pageErrors.push(error.message))

        await page.evaluate(() => {
            const el = document.createElement('div')
            el.id = 'cross-realm-target'
            document.body.appendChild(el)

            const original = window.getComputedStyle.bind(window)
            window.getComputedStyle = ((element: Element, pseudoElt?: string | null) => {
                if (element === el) {
                    throw new TypeError(
                        "Argument 1 ('element') to Window.getComputedStyle must be an instance of Element"
                    )
                }
                return original(element, pseudoElt)
            }) as typeof window.getComputedStyle

            el.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 5, clientY: 5 }))
            el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 5, clientY: 5 }))
        })

        await pollUntilEventCaptured(page, '$$heatmap')

        expect(pageErrors).toEqual([])

        const heatmapEvents = (await page.capturedEvents()).filter((event) => event.event === '$$heatmap')
        expect(heatmapEvents.length).toBeGreaterThanOrEqual(1)
    })

    test('does not capture events when heatmaps are disabled', async ({ page, context }) => {
        await start(
            {
                options: {
                    capture_heatmaps: false,
                },
                url: '/playground/cypress/index.html',
            },
            page,
            context
        )

        await page.resetCapturedEvents()

        // Perform a click
        await page.locator('[data-cy-custom-event-button]').click()

        // Perform a mousemove
        await page.mouse.move(100, 100)

        // Exceed the default 5000ms flush used if the disabled option is ignored.
        await page.waitForTimeout(6000)

        // Should not have captured any heatmap events
        const heatmapEvents = (await page.capturedEvents()).filter((event) => event.event === '$$heatmap')
        expect(heatmapEvents.length).toBe(0)
    })

    test.describe('capture url allowlist', () => {
        const startWithAllowlist = (urlAllowlist: string[]) => ({
            ...startOptions,
            flagsResponseOverrides: {
                heatmaps: { captureMode: 'url_allowlist' as const, urlAllowlist, urlAllowlistEnforced: true },
            },
        })

        test('captures events on a url in the enforced allowlist', async ({ page, context }) => {
            await start(startWithAllowlist(['http://localhost:2345/playground/cypress/*']), page, context)

            await page.resetCapturedEvents()
            await page.locator('[data-cy-custom-event-button]').click()

            await pollUntilEventCaptured(page, '$$heatmap')

            const heatmapEvents = (await page.capturedEvents()).filter((event) => event.event === '$$heatmap')
            expect(Object.keys(heatmapEvents[0].properties.$heatmap_data)).toEqual([
                'http://localhost:2345/playground/cypress/index.html',
            ])
        })

        test('does not capture events on a url outside the enforced allowlist', async ({ page, context }) => {
            await start(startWithAllowlist(['http://localhost:2345/pricing']), page, context)

            await page.resetCapturedEvents()
            await page.locator('[data-cy-custom-event-button]').click()
            await page.mouse.move(100, 100)

            await page.waitForTimeout(2000)

            const heatmapEvents = (await page.capturedEvents()).filter((event) => event.event === '$$heatmap')
            expect(heatmapEvents.length).toBe(0)
        })
    })
})
