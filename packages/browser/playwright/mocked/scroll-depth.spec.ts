import type { BrowserContext, Page } from '@playwright/test'
import type { PostHogConfig } from '../../src/types'
import { expect, test, type WindowWithPostHog } from './utils/posthog-playwright-test-base'
import { start } from './utils/setup'

const PAGE_URL = '/scroll-depth-test-page'
const VIEWPORT_HEIGHT = 720

const contentOfHeight = (height: number) => `<div id="content" style="height: ${height}px"></div>`

// The doctype matters: heights are measured differently in quirks mode
const servePage = (context: BrowserContext, url: string, bodyHtml: string, doctype = '<!doctype html>') =>
    context.route(url, (route) =>
        route.fulfill({
            contentType: 'text/html',
            body: `${doctype}<html><head><script src="/dist/array.js"></script></head><body style="margin: 0">${bodyHtml}</body></html>`,
        })
    )

const setContentHeight = (page: Page, height: number) =>
    page.evaluate((px) => {
        document.getElementById('content')!.style.height = `${px}px`
    }, height)

// What the SDK would report if the visitor left now. Capturing $pageleave does not measure or reset anything.
const pageleaveProperties = (page: Page) =>
    page.evaluate(() => {
        const posthog = (window as WindowWithPostHog).posthog!
        return posthog.capture('$pageleave')!.properties
    })

const reportedPageHeight = async (page: Page) => {
    const properties = await pageleaveProperties(page)
    return Math.round(properties.$prev_pageview_max_content / properties.$prev_pageview_max_content_percentage)
}

const expectReportedPageHeight = (page: Page, height: number) =>
    expect.poll(() => reportedPageHeight(page)).toBe(height)

// Lets the SDK record the current page, so that only a later change can be what it reacts to
const settle = (page: Page) => page.waitForTimeout(300)

const startOnPage = async (
    page: Page,
    context: BrowserContext,
    bodyHtml: string,
    options: Partial<PostHogConfig> = {},
    doctype?: string
) => {
    await page.setViewportSize({ width: 1280, height: VIEWPORT_HEIGHT })
    await servePage(context, PAGE_URL, bodyHtml, doctype)
    await start(
        {
            url: PAGE_URL,
            options: { capture_pageview: 'history_change', ...options },
        },
        page,
        context
    )
}

test.describe('scroll depth', () => {
    test('does not cause ResizeObserver errors when a sticky bar changes the page height', async ({
        page,
        context,
    }) => {
        await startOnPage(
            page,
            context,
            `<div id="bar" style="position: sticky; top: 0; height: 50px"></div>${contentOfHeight(3000)}`,
            { capture_exceptions: true }
        )
        await expectReportedPageHeight(page, 3050)
        await page.waitForFunction(() => (window.onerror as any)?.__POSTHOG_INSTRUMENTED__)

        await page.evaluate(() => {
            const win = window as any
            win.errorMessages = []
            // oxlint-disable-next-line posthog-js/no-add-event-listener -- Serialized browser code cannot import the SDK helper.
            window.addEventListener('error', (event) => win.errorMessages.push(event.message))
            const bar = document.getElementById('bar')!
            new ResizeObserver(() => {
                document.body.style.paddingTop = `${bar.offsetHeight}px`
            }).observe(bar)
        })
        await expectReportedPageHeight(page, 3100)

        await page.evaluate(() => {
            document.getElementById('bar')!.style.height = '80px'
        })
        await expectReportedPageHeight(page, 3160)

        // Errors are captured in order, so a captured control proves that an earlier error would have been captured too
        await page.evaluate(() => {
            setTimeout(() => {
                throw new Error('control')
            })
        })
        const exceptionMessages = async () =>
            (await page.capturedEvents())
                .filter(({ event }) => event === '$exception')
                .map(({ properties }) => properties.$exception_list[0].value)
        await expect.poll(async () => (await exceptionMessages()).join()).toContain('control')

        expect(await exceptionMessages()).toEqual([expect.stringContaining('control')])
        expect(await page.evaluate(() => (window as any).errorMessages)).toEqual([expect.stringContaining('control')])
    })

    for (const renderDelay of [0, 200, 1500]) {
        test(`reports the height of a short page rendered ${renderDelay}ms after pushState`, async ({
            page,
            context,
        }) => {
            await startOnPage(page, context, contentOfHeight(3000))
            await expectReportedPageHeight(page, 3000)

            await page.evaluate((delay) => {
                history.pushState({}, '', '/short-page')
                setTimeout(() => {
                    document.getElementById('content')!.style.height = '300px'
                }, delay)
            }, renderDelay)

            await expectReportedPageHeight(page, VIEWPORT_HEIGHT)
        })
    }

    test('reports the final height when a loading placeholder is replaced by the full content', async ({
        page,
        context,
    }) => {
        await startOnPage(page, context, contentOfHeight(3000))
        await expectReportedPageHeight(page, 3000)

        await page.evaluate(() => history.pushState({}, '', '/loading-page'))
        await setContentHeight(page, 200)
        await expectReportedPageHeight(page, VIEWPORT_HEIGHT)

        await setContentHeight(page, 2500)
        await expectReportedPageHeight(page, 2500)
    })

    for (const [name, css] of [
        ['has a max-height', '#root { overflow: auto; max-height: 600px }'],
        ['has a fixed height', '#root { overflow: auto; height: 600px }'],
        ['is clipped by its container', '#container { height: 0; overflow: hidden }'],
    ]) {
        test(`follows the content height of a custom scroll root that ${name}`, async ({ page, context }) => {
            await startOnPage(
                page,
                context,
                `<style>${css}</style><div id="container"><div id="root">${contentOfHeight(3000)}</div></div>`,
                { scroll_root_selector: '#root' }
            )
            await expectReportedPageHeight(page, 3000)

            await page.evaluate(() => history.pushState({}, '', '/next-page'))
            await settle(page)
            await setContentHeight(page, 1000)
            await expectReportedPageHeight(page, 1000)

            await setContentHeight(page, 5000)
            await expectReportedPageHeight(page, 5000)
        })
    }

    test('follows a custom scroll root that is out of the flow of a page in quirks mode', async ({ page, context }) => {
        await startOnPage(
            page,
            context,
            `<style>html, body { height: 0 } #root { position: fixed; width: 100%; max-height: 600px; overflow: auto }</style><div id="root">${contentOfHeight(3000)}</div>`,
            { scroll_root_selector: '#root' },
            ''
        )
        await expectReportedPageHeight(page, 3000)

        await page.evaluate(() => history.pushState({}, '', '/next-page'))
        await settle(page)
        await setContentHeight(page, 300)
        await expectReportedPageHeight(page, 300)
    })

    test('keeps the page height while its iframe is hidden', async ({ page, context }) => {
        await servePage(context, '/scroll-depth-test-iframe', contentOfHeight(3000))
        await servePage(context, PAGE_URL, '<iframe src="/scroll-depth-test-iframe" style="height: 600px"></iframe>')
        await start({ url: PAGE_URL, initPosthog: false, waitForFlags: false }, page, context)
        const iframe = (await (await page.waitForSelector('iframe')).contentFrame())!
        await iframe.evaluate(() => {
            ;(window as WindowWithPostHog).posthog!.init('test token', {
                api_host: 'https://localhost:1234',
                opt_out_useragent_filter: true,
            })
        })
        const maxContent = () =>
            iframe.evaluate(
                () =>
                    (window as WindowWithPostHog).posthog!.capture('$pageleave')!.properties.$prev_pageview_max_content
            )
        await expect.poll(maxContent).toBe(600)

        await page.evaluate(() => {
            document.querySelector('iframe')!.style.display = 'none'
        })
        await settle(page)
        expect(await maxContent()).toBe(600)
    })

    test('does not cause ResizeObserver errors when a root is replaced by a resize callback', async ({
        page,
        context,
    }) => {
        await startOnPage(page, context, `<div id="bar"></div><div id="root">${contentOfHeight(3000)}</div>`, {
            scroll_root_selector: '#root',
        })
        await expectReportedPageHeight(page, 3000)

        const errors = await page.evaluate(async () => {
            const messages: string[] = []
            // oxlint-disable-next-line posthog-js/no-add-event-listener -- Serialized browser code cannot import the SDK helper.
            window.addEventListener('error', (event) => messages.push(event.message))
            const bar = document.getElementById('bar')!
            new ResizeObserver(() => {
                const root = document.getElementById('root')!
                const replacement = root.cloneNode(true) as HTMLElement
                replacement.querySelector<HTMLElement>('#content')!.style.height = `${4000 + bar.offsetHeight}px`
                root.replaceWith(replacement)
            }).observe(bar)
            for (let height = 10; height <= 50; height += 10) {
                bar.style.height = `${height}px`
                await new Promise((resolve) => setTimeout(resolve, 50))
            }
            return messages
        })
        expect(errors).toEqual([])
        await expectReportedPageHeight(page, 4050)
    })
})
