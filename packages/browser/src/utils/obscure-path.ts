import { hash } from 'fast-sha256'

/**
 * Randomize the pathname for a proxy that decodes this format. The host is public,
 * so this provides no confidentiality or authentication. The proxy must forward
 * the query string separately. Static assets keep their cache keys by default.
 *
 * @example posthog.init(token, { rewriteRequestPath: obscurePath })
 */
export function obscurePath(url: URL, options?: { obscureStatic?: boolean }): URL {
    // The opt-in rewriteRequestPath hook already requires a URL instance.
    // oxlint-disable-next-line compat/compat
    const result = new URL(url.href)
    if (!options?.obscureStatic && (url.pathname === '/static' || url.pathname.indexOf('/static/') === 0)) {
        return result
    }

    const encoder = new TextEncoder()
    const plaintext = encoder.encode(url.pathname + '\0\0\0\0')
    // A one-byte counter addresses 256 SHA-256 blocks. Leave longer paths intact.
    if (plaintext.length > 256 * 32) {
        return result
    }

    const nonce = crypto.getRandomValues(new Uint8Array(8))
    const host = encoder.encode(url.protocol + '//' + url.hostname)
    const input = new Uint8Array(nonce.length + host.length + 1)
    input.set(nonce)
    input.set(host, nonce.length)

    const output = new Uint8Array(nonce.length + plaintext.length)
    output.set(nonce)
    for (let offset = 0; offset < plaintext.length; offset += 32) {
        input[input.length - 1] = offset / 32
        const block = hash(input)
        for (let i = 0; i < block.length && offset + i < plaintext.length; i++) {
            output[nonce.length + offset + i] = plaintext[offset + i] ^ block[i]
        }
    }

    let binary = ''
    for (let i = 0; i < output.length; i++) {
        binary += String.fromCharCode(output[i])
    }
    result.pathname = '/' + btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    return result
}
