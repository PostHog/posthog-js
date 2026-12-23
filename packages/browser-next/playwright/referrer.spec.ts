import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { resolve } from 'node:path'

const fixture = resolve(__dirname, '../.playwright/fixture.js')
const PAGE = '/private/page?token=secret'

const requestKind = (pathname: string): string | undefined => {
    if (pathname.startsWith('/i/v1/analytics/events')) return 'capture'
    if (pathname.startsWith('/flags')) return 'flags'
    return /^\/array\/.*config/.test(pathname) ? 'config' : undefined
}

// The browser combines `referrer`, the page's policy and the document's origin into the header, so only a real server
// sees the result. The collector shares the page's host because browsers trim cross-origin referrers by default.
const cases: {
    name: string
    policy?: string
    path?: string
    allowed: (origin: string) => (string | undefined)[]
}[] = [
    { name: 'a no-referrer page sends no Referer', policy: 'no-referrer', allowed: () => [undefined] },
    { name: 'a page with the default policy sends only its origin', allowed: (origin) => [`${origin}/`] },
    {
        name: 'a page that shadows global origin still sends only its origin',
        path: '/shadowed-origin?token=secret',
        allowed: (origin) => [`${origin}/`],
    },
    {
        name: 'a sandboxed frame sends no Referer',
        path: '/sandbox',
        allowed: () => [undefined],
    },
    {
        name: 'a no-referrer sandboxed frame sends no Referer',
        policy: 'no-referrer',
        path: '/sandbox',
        allowed: () => [undefined],
    },
    {
        name: 'a srcdoc frame sends no Referer',
        path: '/srcdoc?token=secret',
        allowed: () => [undefined],
    },
    {
        name: 'a no-referrer srcdoc frame sends no Referer',
        policy: 'no-referrer',
        path: '/srcdoc',
        allowed: () => [undefined],
    },
    {
        name: 'a data: document delivers requests with no Referer',
        path: '/data',
        allowed: () => [undefined],
    },
]

const escapeAttr = (value: string) => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;')

for (const { name, policy, path = PAGE, allowed } of cases) {
    test(name, async ({ page }) => {
        const received: { kind: string; referer: string | undefined }[] = []
        let origin = ''
        const server = createServer((request, response) => {
            request.resume()
            const { pathname } = new URL(request.url!, 'http://localhost')
            const kind = requestKind(pathname)
            if (kind && request.method !== 'OPTIONS') received.push({ kind, referer: request.headers.referer })
            // Requests from sandboxed and data: frames are cross-origin.
            response.setHeader('Access-Control-Allow-Origin', '*')
            response.setHeader(
                'Access-Control-Allow-Headers',
                request.headers['access-control-request-headers'] ?? 'content-type'
            )
            if (pathname === '/fixture.js') {
                response.setHeader('Content-Type', 'text/javascript; charset=utf-8')
                response.end(readFileSync(fixture))
            } else if (
                pathname === '/private/page' ||
                pathname === '/shadowed-origin' ||
                pathname === '/sandbox' ||
                pathname === '/srcdoc' ||
                pathname === '/data'
            ) {
                response.setHeader('Content-Type', 'text/html; charset=utf-8')
                if (policy) response.setHeader('Referrer-Policy', policy)
                const frameDoc = `<!doctype html><script src="${origin}/fixture.js"></script><script>sendReferrerRequests(${JSON.stringify(origin)})</script>`
                if (pathname === '/sandbox') {
                    response.end(`<!doctype html><iframe sandbox="allow-scripts" src="${PAGE}"></iframe>`)
                } else if (pathname === '/srcdoc') {
                    response.end(`<!doctype html><iframe srcdoc="${escapeAttr(frameDoc)}"></iframe>`)
                } else if (pathname === '/data') {
                    const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(frameDoc)}`
                    response.end(`<!doctype html><iframe src="${escapeAttr(dataUrl)}"></iframe>`)
                } else if (pathname === '/shadowed-origin') {
                    response.end(
                        '<!doctype html><script>var origin = "LHR"</script><script src="/fixture.js"></script><script>sendReferrerRequests()</script>'
                    )
                } else {
                    response.end(
                        '<!doctype html><script src="/fixture.js"></script><script>sendReferrerRequests()</script>'
                    )
                }
            } else {
                response.setHeader('Content-Type', 'application/json')
                response.end('{}')
            }
        })
        await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
        origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
        try {
            await page.goto(`${origin}${path}`)
            // One capture request comes from the flush and one from pagehide.
            await expect
                .poll(() => received.map(({ kind }) => kind).filter((kind) => kind === 'capture').length)
                .toBeGreaterThanOrEqual(2)
            await expect
                .poll(() => [...new Set(received.map(({ kind }) => kind))].sort())
                .toEqual(['capture', 'config', 'flags'])
            const allowedReferers = allowed(origin)
            expect(received.filter(({ referer }) => !allowedReferers.includes(referer))).toEqual([])
        } finally {
            await page.close()
            server.closeAllConnections()
            await new Promise<void>((done) => server.close(() => done()))
        }
    })
}
