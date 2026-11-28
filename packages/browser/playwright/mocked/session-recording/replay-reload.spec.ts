import { createServer, type IncomingMessage } from 'node:http'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { expect, test } from '@playwright/test'
import type { WindowWithPostHog } from '../utils/posthog-playwright-test-base'
import { waitForSessionRecordingToStart } from '../utils/setup'

for (const scenario of ['same session', 'beacon accepted', 'logout', 'logout with pageleave']) {
    const reset = scenario.startsWith('logout')
    const capturePageleave = scenario === 'logout with pageleave'
    test(
        reset
            ? 'keeps the pre-logout page under its original identity on reload: ' + scenario
            : 'recovers the failed full snapshot after a same-tab reload: ' + scenario,
        async ({ page }) => {
            await page.goto('/')
            test.skip(!(await page.evaluate(() => 'onpageswap' in window)), 'Browser does not signal same-tab reloads')
            const sdkURL = new URL('/dist/array.full.js', page.url()).href
            await page.addInitScript(() => {
                // Mobile browsers can reload without notifying beforeunload listeners.
                window.onbeforeunload = (event) => {
                    event.stopImmediatePropagation()
                }
            })

            let documentNumber = 0
            let originalUuid: string | undefined
            const recovered: string[] = []
            const unloadBeacons: string[] = []
            const firstPageIdentities: string[] = []
            let secondPageIdentity: string | undefined
            let unavailable = true
            let closing = false
            const decodeErrors: string[] = []
            async function receive(request: IncomingMessage) {
                request.setEncoding('utf8')
                let raw = ''
                for await (const part of request) raw += part
                const url = new URL(request.url!, 'http://localhost')
                const isBeacon = url.searchParams.get('compression') === 'base64'
                if (isBeacon) {
                    const encoded = raw.startsWith('data=') ? new URLSearchParams(raw).get('data') : raw
                    raw = Buffer.from(encoded ?? '', 'base64').toString('utf8')
                }
                const events = JSON.parse(raw) as {
                    uuid: string
                    properties: { distinct_id: string; $snapshot_data: { type: number; data: unknown }[] }
                }[]
                for (const event of events) {
                    for (const snapshot of event.properties.$snapshot_data) {
                        if (snapshot.type !== 2) continue
                        const dom = JSON.stringify(snapshot.data)
                        if (dom.includes('document-1')) {
                            firstPageIdentities.push(event.properties.distinct_id)
                            if (isBeacon) unloadBeacons.push(event.uuid)
                            else if (unavailable) originalUuid ??= event.uuid
                            else recovered.push(event.uuid)
                        }
                        if (!unavailable && dom.includes('document-2'))
                            secondPageIdentity = event.properties.distinct_id
                    }
                }
                if (isBeacon) return scenario === 'beacon accepted' ? 200 : 503
                return unavailable ? 503 : 200
            }
            // WebKit can omit beacon bodies from intercepted requests. Read the bytes delivered on the wire.
            const server = createServer((request, response) => {
                if (request.url === '/replay-fixture') {
                    response.setHeader('content-type', 'text/html')
                    response.end(`<button>document-${++documentNumber}</button><script src="${sdkURL}"></script>
                        <script>posthog.init('test token', {
                            api_host: location.origin,
                            opt_out_useragent_filter: true,
                            capture_pageleave: ${capturePageleave},
                            disable_compression: true,
                            session_recording: { compress_events: false }
                        })</script>`)
                } else if (request.url?.startsWith('/array/')) {
                    response.setHeader('content-type', 'application/json')
                    response.end(JSON.stringify({ sessionRecording: { endpoint: '/replay-upload/' } }))
                } else if (request.url?.startsWith('/replay-upload/')) {
                    void receive(request)
                        .then((status) => response.writeHead(status).end('{}'))
                        .catch((error) => {
                            if (closing) return
                            decodeErrors.push(String(error))
                            response.writeHead(400).end()
                        })
                } else {
                    response.end('{}')
                }
            })
            server.listen(0, '127.0.0.1')
            await once(server, 'listening')
            try {
                const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port

                await page.goto(origin + '/replay-fixture')
                await waitForSessionRecordingToStart(page)
                const rejected = page.waitForResponse(
                    (response) =>
                        response.url().includes('/replay-upload/') && response.status() === 503 && !!originalUuid
                )
                await page.getByRole('button').click()
                await (await rejected).finished()
                const identities = await page.evaluate((reset) => {
                    const ph = (window as WindowWithPostHog).posthog!
                    const before = ph.get_distinct_id()
                    if (reset) {
                        ph.onSessionId(() => {
                            sessionStorage.setItem('fixture-session-change', 'yes')
                        })
                        ph.reset()
                        sessionStorage.removeItem('fixture-session-change')
                    }
                    return { before, after: ph.get_distinct_id() }
                }, reset)
                await page.reload()
                unavailable = false
                await waitForSessionRecordingToStart(page)
                await page.getByRole('button').click()
                await expect.poll(() => secondPageIdentity, { timeout: 15000 }).toBe(identities.after)
                if (reset) {
                    expect(identities.after).not.toBe(identities.before)
                    // An explicitly enabled $pageleave is a new capture after reset and can start a session.
                    if (!capturePageleave) {
                        expect(await page.evaluate(() => sessionStorage.getItem('fixture-session-change'))).toBeNull()
                    }
                } else {
                    await expect.poll(() => unloadBeacons).toContain(originalUuid)
                    await expect.poll(() => recovered, { timeout: 15000 }).toEqual([originalUuid])
                }
                expect(new Set(firstPageIdentities)).toEqual(new Set([identities.before]))
                expect(decodeErrors).toEqual([])
            } finally {
                closing = true
                const closed = once(server, 'close')
                server.close()
                server.closeAllConnections()
                await closed
            }
        }
    )
}
