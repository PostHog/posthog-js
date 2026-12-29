import { hash } from 'fast-sha256'
import { assignableWindow } from './globals'

let pageSeed: Uint8Array | undefined

/**
 * Randomize the pathname for a proxy that decodes this format. The host is public,
 * so this provides no confidentiality or authentication. The proxy must forward
 * the query string separately. Static assets keep their cache keys by default.
 *
 * Direct calls use fresh nonces. The SDK keeps routes stable per page for batching
 * and script deduplication, and across reloads for replay retries. The SDK leaves
 * Conversations widget paths unchanged. Older recorders with a different proxy mount
 * may still capture signed widget requests. Upgrade all recorders on the page.
 * Mounted proxies must strip their prefix before decoding. Unsupported runtimes pass through unchanged.
 *
 * @example
 * import { obscurePath } from 'posthog-js/customizations'
 * posthog.init(token, { api_host: 'https://proxy.example.com', rewriteRequestPath: obscurePath })
 */
export function obscurePath(url: URL, options?: { obscureStatic?: boolean }): URL {
    // The opt-in rewriteRequestPath hook already requires a URL instance.
    // oxlint-disable-next-line compat/compat
    const result = new URL(url.href)
    const route = assignableWindow.posthogActiveRoute
    // Older SDK copies on the same page can only recognize the original widget path.
    if (route?.widget) {
        route.shareExclusion = true
        return result
    }
    // A hook can change the origin or replace the path before delegating here.
    const prefix =
        route && (url.pathname === route.prefix || url.pathname.indexOf(route.prefix + '/') === 0) ? route.prefix : ''
    const path = url.pathname.slice(prefix.length) || '/'
    if (!options?.obscureStatic && /^\/static(\/|$)/.test(path)) {
        return result
    }

    try {
        const encoded = encodePath(path, url, !!route)
        if (encoded) {
            result.pathname = prefix + '/' + encoded
            if (route) {
                route.shareExclusion = true
            }
        }
    } catch {
        // Restricted browsers can lack Web APIs or throw when requesting random bytes.
    }
    return result
}

function encodePath(path: string, url: URL, routed: boolean): string | undefined {
    const encoder = new TextEncoder()
    const plaintext = encoder.encode(path + '\0\0\0\0')
    if (plaintext.length > 256 * 32) {
        return undefined
    }

    const host = encoder.encode(url.protocol + '//' + url.hostname)
    let nonce: Uint8Array
    if (routed) {
        // Replay handoff compares the destination across reloads. Other routes rotate per page.
        const seed = path === '/s/' ? new Uint8Array(0) : (pageSeed ||= crypto.getRandomValues(new Uint8Array(16)))
        const key = encoder.encode(url.origin + url.pathname)
        const material = new Uint8Array(seed.length + key.length)
        material.set(seed)
        material.set(key, seed.length)
        nonce = hash(material).subarray(0, 8)
    } else {
        nonce = crypto.getRandomValues(new Uint8Array(8))
    }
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
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
