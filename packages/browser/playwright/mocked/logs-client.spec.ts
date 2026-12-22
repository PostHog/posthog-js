/* oxlint-disable no-console */
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { gunzipSync } from 'node:zlib'
import { BrowserContext, Page, test as plainTest } from '@playwright/test'
import { expect, test } from './utils/posthog-playwright-test-base'
import { start } from './utils/setup'

const LOGS_CLIENT = /\/static\/logs-client\.js/

type Batch = { scope: string; bodies: string[]; urls: string[] }

const parseBatch = (raw: Buffer): Batch => {
    const { resourceLogs } = JSON.parse((raw[0] === 31 && raw[1] === 139 ? gunzipSync(raw) : raw).toString())
    const { scope, logRecords } = resourceLogs[0].scopeLogs[0]
    return {
        scope: scope.name,
        bodies: logRecords.map((record: any) => record.body.stringValue),
        urls: logRecords.map(
            (record: any) => record.attributes.find((a: any) => a.key === 'url.full')?.value.stringValue
        ),
    }
}

const collectLogs = async (context: BrowserContext) => {
    const batches: Batch[] = []
    await context.route('**/i/v1/logs*', async (route) => {
        batches.push(parseBatch(route.request().postDataBuffer()!))
        await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
    })
    return batches
}

// This page loads array.js. The full bundle on the default page includes logs-client.js.
const init = (page: Page, context: BrowserContext, options = {}) =>
    start(
        {
            options: { disable_compression: true, capture_pageview: false, ...options },
            url: '/playground/cypress/index.html',
        },
        page,
        context
    )

const bodies = (batches: { bodies: string[] }[]) => batches.flatMap((batch) => batch.bodies)

test.describe('lazily loaded logs queue', () => {
    test('requests logs-client.js on the first log only, and sends through it', async ({ page, context }) => {
        const batches = await collectLogs(context)
        const scripts: string[] = []
        page.on('request', (request) => {
            if (/\/static\/logs(-client)?\.js/.test(request.url())) scripts.push(request.url())
        })
        await init(page, context)
        expect(scripts).toEqual([])

        await page.evaluate(async () => {
            const posthog = (window as any).posthog
            posthog.captureLog({ body: 'first' })
            posthog.logger.warn('second')
            await posthog.logs.flush()
            posthog.captureLog({ body: 'third' })
            await posthog.logs.flush()
        })
        await expect.poll(() => bodies(batches)).toEqual(['first', 'second', 'third'])
        expect(scripts).toHaveLength(1)
        expect(scripts[0]).toMatch(LOGS_CLIENT)
    })

    test('still sends logs when logs-client.js is blocked', async ({ page, context }) => {
        const batches = await collectLogs(context)
        await context.route(LOGS_CLIENT, (route) => route.abort())
        await init(page, context, { logs: { flushIntervalMs: 200 } })
        await page.evaluate(async () => {
            const posthog = (window as any).posthog
            posthog.captureLog({ body: 'first' })
            await posthog.logs.flush()
            posthog.captureLog({ body: 'second' })
        })
        await expect.poll(() => bodies(batches)).toEqual(['first', 'second'])
    })

    for (const held of ['logs.js', 'logs-client.js']) {
        test(`keeps console calls in order while ${held} is the last to arrive (logs-client.js)`, async ({
            page,
            context,
        }) => {
            const batches = await collectLogs(context)
            await init(page, context)
            let release = () => {}
            const released = new Promise<void>((resolve) => (release = resolve))
            await context.route(new RegExp(`/static/${held.replace('.', '\\.')}`), async (route) => {
                await released
                await route.fallback()
            })
            await page.evaluate(() => {
                const result = { ok: true, config: { logs: { captureConsoleLogs: true } } }
                ;(window as any).posthog.logs.onRemoteConfig(result)
                console.log('ordered-1')
            })
            const loaded = held === 'logs.js' ? 'logsClient' : 'logs'
            await page.waitForFunction((name) => !!(window as any).__PosthogExtensions__?.[name], loaded)
            await page.evaluate(() => console.warn('ordered-2'))
            release()
            await page.waitForFunction(() => {
                const extensions = (window as any).__PosthogExtensions__
                return extensions?.logs && extensions?.logsClient
            })
            await page.evaluate(async () => {
                console.error('ordered-3')
                await (window as any).posthog.logs.flush()
            })
            await expect
                .poll(() => bodies(batches).filter((body) => body.includes('ordered-')))
                .toEqual(['"ordered-1"', '"ordered-2"', '"ordered-3"'])
        })
    }
})

// Uses a real server and no routes: Playwright can drop an intercepted beacon while the page goes away.
plainTest('delivers logs when the page navigates away before logs-client.js arrives', async ({ page }) => {
    const batches: Batch[] = []
    let clientRequests = 0
    const server = createServer((request, response) => {
        const chunks: Buffer[] = []
        request.on('data', (chunk) => chunks.push(chunk))
        request.on('end', () => {
            const url = request.url!
            if (url === '/start' || url === '/next') {
                response.setHeader('Content-Type', 'text/html')
                response.end(url === '/start' ? '<body><script src="/static/array.js"></script></body>' : 'next')
            } else if (url.includes('/logs-client.js')) {
                // Never answered.
                clientRequests++
            } else if (url === '/static/array.js') {
                response.setHeader('Content-Type', 'text/javascript')
                response.end(readFileSync('./dist/array.js'))
            } else {
                if (url.startsWith('/i/v1/logs')) batches.push(parseBatch(Buffer.concat(chunks)))
                response.end('{}')
            }
        })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    try {
        // What the snippet leaves behind for array.js.
        await page.addInitScript(() => {
            const posthog: any = ((window as any).posthog = [])
            posthog.__SV = 1
            posthog._i = [
                [
                    'phc_test',
                    {
                        api_host: location.origin,
                        advanced_disable_flags: true,
                        capture_pageview: false,
                        opt_out_useragent_filter: true,
                    },
                    'posthog',
                ],
            ]
        })
        await page.goto(`${origin}/start`)
        await page.evaluate(() => {
            const posthog = (window as any).posthog
            posthog.logger.error('failed, redirecting', { code: 'E1' })
            posthog.logs.captureConsoleLog({ body: 'from the console' })
        })
        await expect.poll(() => clientRequests).toBe(1)
        await page.goto(`${origin}/next`)

        await expect.poll(() => batches.length).toBe(2)
        // The two beacons can arrive in either order.
        expect(batches.sort((a, b) => b.scope.localeCompare(a.scope))).toEqual([
            { scope: 'web', bodies: ['failed, redirecting'], urls: [`${origin}/start`] },
            { scope: 'console', bodies: ['from the console'], urls: [`${origin}/start`] },
        ])
    } finally {
        server.closeAllConnections()
        server.close()
    }
})
