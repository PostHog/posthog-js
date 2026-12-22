import { expect, test } from '@playwright/test'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const TOKEN = 'referrer-test'
const SDK_PAGE = `<!doctype html><html><body><script src="/sdk.js"></script><script>
    posthog.init('${TOKEN}', {
        api_host: location.origin,
        opt_out_useragent_filter: true,
        capture_pageview: false,
        capture_pageleave: false,
        autocapture: false,
        disable_session_recording: true,
        disable_external_dependency_loading: true,
        request_batching: false,
        persistence: 'memory',
    })
    posthog.capture('referrer-test')
</script></body></html>`

const requestKind = (pathname: string): string | undefined => {
    if (pathname === `/array/${TOKEN}/config`) {
        return 'config'
    }
    if (pathname.startsWith('/flags')) {
        return 'flags'
    }
    return pathname.startsWith('/e/') || pathname.startsWith('/i/') ? 'capture' : undefined
}

// The browser combines `referrer`, the page's policy and the document's origin into the header, so only a real server
// sees the result. The collector shares the page's host because browsers trim cross-origin referrers by default.
const cases: {
    name: string
    referrerPolicy?: string
    pagePath?: string
    allowed: (origin: string) => (string | undefined)[]
}[] = [
    { name: 'a no-referrer page sends no Referer', referrerPolicy: 'no-referrer', allowed: () => [undefined] },
    { name: 'a page with the default policy sends only its origin', allowed: (origin) => [`${origin}/`] },
    {
        // Browsers differ on whether a sandboxed frame sends its origin or nothing.
        name: 'a sandboxed frame never sends its path or query',
        pagePath: '/sandbox',
        allowed: (origin) => [undefined, `${origin}/`],
    },
]

for (const { name, referrerPolicy, pagePath = '/private/page?token=secret', allowed } of cases) {
    test(name, async ({ page }) => {
        const received: { kind: string; referer: string | undefined }[] = []
        const server = createServer((req, res) => {
            req.resume()
            const { pathname } = new URL(req.url!, 'http://localhost')
            const kind = requestKind(pathname)
            if (kind && req.method !== 'OPTIONS') {
                received.push({ kind, referer: req.headers.referer })
            }
            // Requests from the sandboxed frame are cross-origin.
            res.setHeader('Access-Control-Allow-Origin', req.headers.origin ?? '*')
            res.setHeader('Access-Control-Allow-Credentials', 'true')
            res.setHeader('Access-Control-Allow-Headers', 'content-type')
            if (pathname === '/sdk.js') {
                res.setHeader('Content-Type', 'application/javascript')
                res.end(readFileSync(path.resolve(__dirname, '../../dist/array.js')))
            } else if (pathname === '/private/page' || pathname === '/sandbox') {
                res.setHeader('Content-Type', 'text/html')
                if (referrerPolicy) {
                    res.setHeader('Referrer-Policy', referrerPolicy)
                }
                res.end(
                    pathname === '/sandbox'
                        ? '<iframe sandbox="allow-scripts" src="/private/page?token=secret"></iframe>'
                        : SDK_PAGE
                )
            } else {
                res.setHeader('Content-Type', 'application/json')
                res.end('{}')
            }
        })
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
        const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`
        try {
            await page.goto(`${origin}${pagePath}`)
            await expect
                .poll(() => [...new Set(received.map(({ kind }) => kind))].sort())
                .toEqual(['capture', 'config', 'flags'])
            const allowedReferers = allowed(origin)
            expect(received.filter(({ referer }) => !allowedReferers.includes(referer))).toEqual([])
        } finally {
            await page.close()
            server.closeAllConnections()
            await new Promise<void>((resolve) => server.close(() => resolve()))
        }
    })
}
