import { assignableWindow } from '../../utils/globals'
import { RequestRouter } from '../../utils/request-router'
import { webcrypto } from 'node:crypto'
import { obscurePath } from '../../utils/obscure-path'

describe('obscurePath', () => {
    it('passes through when randomness is unavailable', () => {
        const url = new URL('https://proxy.example.com/i/v0/e/')
        const rng = vi.spyOn(crypto, 'getRandomValues').mockImplementationOnce(() => {
            throw new Error('OperationError')
        })
        try {
            expect(obscurePath(url).href).toBe(url.href)
        } finally {
            rng.mockRestore()
        }
    })

    const router = (api_host: string, rewriteRequestPath = obscurePath) =>
        new RequestRouter({ config: { api_host, rewriteRequestPath } } as any)

    it('ignores a named element shadowing the replay exclusion set', () => {
        const original = assignableWindow.posthogSharedReplayExclusions
        delete assignableWindow.posthogSharedReplayExclusions
        const element = document.createElement('div')
        element.id = 'posthogSharedReplayExclusions'
        document.body.appendChild(element)
        try {
            const client = router('https://proxy.example.com')
            expect(client.isIngestionEndpoint('https://example.com/other')).toBe(false)
            expect(client.isIngestionEndpoint(client.endpointFor('api', '/i/v0/e/'))).toBe(true)
        } finally {
            element.remove()
            assignableWindow.posthogSharedReplayExclusions = original
        }
    })

    it.each(['/ingest', 'https://proxy.example.com/ingest/'])('preserves the mount point for %s', (host) => {
        const client = router(host)
        const endpoint = () => client.endpointFor('api', '/i/v0/e/')
        const first = endpoint()
        expect(new URL(first).pathname).toMatch(/^\/ingest\/[\w-]+$/)
        expect(new Set(Array.from({ length: 500 }, endpoint))).toEqual(new Set([first]))
        expect(client.endpointFor('assets', '/static/a.js')).toContain('/ingest/static/a.js')
        const assets = router(host, (url) => obscurePath(url, { obscureStatic: true }))
        const script = () => assets.endpointFor('assets', '/static/a.js')
        expect(script()).not.toContain('/static/')
        expect(script()).toBe(script())
    })

    it.each(['/', ''])('keeps root mount "%s" on nested pages across cloned URLs and SDK copies', async (host) => {
        const previous = window.location.href
        window.history.replaceState(null, '', '/account/settings')
        try {
            const client = router(host, (url) => obscurePath(new URL(url.href)))
            const poll = () => client.endpointFor('api', '/i/v0/e/')
            const first = poll()
            expect(new URL(first).pathname).toMatch(/^\/[\w-]+$/)
            expect(poll()).toBe(first)
            vi.resetModules()
            const { RequestRouter: SeparateRouter } = await import('../../utils/request-router')
            const recorder = new SeparateRouter({ config: { api_host: 'https://other.example.com' } } as any)
            expect(recorder.isIngestionEndpoint(first)).toBe(true)
        } finally {
            window.history.replaceState(null, '', previous)
        }
    })

    it('keeps replay exclusions when a hook edits the host or replaces the mounted path', () => {
        const client = router('https://shop.example.com/ingest', (url) => {
            url.host = 'support.example.com'
            return obscurePath(url)
        })
        const path = '/i/v0/e/?v=1'
        const mounted = client.endpointFor('api', path)
        expect(mounted).toMatch(/^https:\/\/support\.example\.com\/ingest\/[\w-]+\?v=1$/)
        client.instance.config.rewriteRequestPath = (url) => {
            url.pathname = '/ingest-other/tickets'
            return obscurePath(url)
        }
        const replaced = client.endpointFor('api', path)
        expect(new URL(replaced).pathname).toMatch(/^\/[\w-]+$/)
        const observer = router('https://other.example.com')
        expect(observer.isIngestionEndpoint(mounted)).toBe(true)
        expect(observer.isIngestionEndpoint(replaced)).toBe(true)
    })

    it.each(['https://proxy.example.com', 'https://proxy.example.com/ingest'])(
        'keeps widget requests recognizable to older replay filters at %s',
        (host) => {
            const client = router(host, (url) => obscurePath(new URL(url.href), { obscureStatic: true }))
            const path = '/api/conversations/v1/widget/tickets?identity_hash=signed'
            const baseline = new RequestRouter({ config: { api_host: host } } as any)
            expect(client.endpointFor('api', path)).toBe(baseline.endpointFor('api', path))
            expect(obscurePath(new URL(host + path)).pathname).not.toContain('/widget/')
        }
    )

    it('excludes signed widget URLs across instances and callback changes', () => {
        const host = 'https://proxy.example.com'
        const client = router(host)
        const old = client.endpointFor('api', '/api/conversations/v1/widget/poll?identity_hash=secret')
        client.instance.config.rewriteRequestPath = (url) => obscurePath(url)
        client.endpointFor('api', '/i/v0/e/')
        expect(client.isIngestionEndpoint(old)).toBe(true)
        expect(router('https://other.example.com').isIngestionEndpoint(old)).toBe(true)
        expect(client.isIngestionEndpoint(old.replace('proxy.', 'unrelated.'))).toBe(false)
    })

    it('preserves replay retry destinations across page reloads', async () => {
        const host = 'https://proxy.example.com'
        const client = router(host)
        const replay = client.endpointFor('api', '/s/')
        vi.resetModules()
        const fresh = router(host, (await import('../../utils/obscure-path')).obscurePath)
        expect(fresh.endpointFor('api', '/s/')).toBe(replay)
        expect(fresh.endpointFor('api', '/i/v0/e/')).not.toBe(client.endpointFor('api', '/i/v0/e/'))
    })

    it.each(['/i/v0/e', '/staticity', '/café/' + 'a'.repeat(80), '/' + 'a'.repeat(8187)])(
        'round trips pathname %# through a Web Crypto proxy',
        async (path) => {
            const url = new URL('https://i.example.com:8443' + path + '?sig=abc==#fragment')
            const original = url.href
            const result = obscurePath(url)
            expect(url.href).toBe(original)
            expect(result.origin).toBe(url.origin)
            expect(result.search).toBe(url.search)
            expect(result.hash).toBe(url.hash)
            expect(result.pathname).toMatch(/^\/[a-zA-Z0-9_-]+$/)
            expect(obscurePath(url).pathname).not.toBe(result.pathname)

            const bytes = Buffer.from(result.pathname.slice(1), 'base64url')
            const nonce = bytes.subarray(0, 8)
            const decoded = bytes.subarray(8)
            for (let offset = 0; offset < decoded.length; offset += 32) {
                const input = new Uint8Array([
                    ...Array.from(nonce),
                    ...Array.from(new TextEncoder().encode('https://i.example.com')),
                    offset / 32,
                ])
                const block = new Uint8Array(await webcrypto.subtle.digest('SHA-256', input))
                for (let i = 0; i < Math.min(32, decoded.length - offset); i++) {
                    decoded[offset + i] ^= block[i]
                }
            }
            expect(decoded.toString()).toBe(url.pathname + '\0\0\0\0')
        }
    )

    it.each(['/static', '/static/', '/static/array.js'])('only obscures %s on opt-in', (path) => {
        const url = new URL(path, 'https://i.example.com')
        const result = obscurePath(url)
        expect(result).not.toBe(url)
        expect(result.href).toBe(url.href)
        expect(obscurePath(url, { obscureStatic: true }).pathname).not.toBe(path)
    })

    it('leaves paths intact when the counter would wrap', () => {
        const url = new URL('https://i.example.com/' + 'a'.repeat(8188))
        expect(obscurePath(url).href).toBe(url.href)
    })
})
