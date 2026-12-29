import { webcrypto } from 'node:crypto'
import { obscurePath } from '../../utils/obscure-path'

describe('obscurePath', () => {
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
