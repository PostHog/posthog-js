import assert from 'node:assert/strict'
import { getServerPostHog, registerPostHog, shutdownPostHog } from '@posthog/next/server'

assert.equal(typeof registerPostHog, 'function', '@posthog/next/server should export registerPostHog as a function')
assert.equal(typeof getServerPostHog, 'function', '@posthog/next/server should export getServerPostHog as a function')
assert.equal(typeof shutdownPostHog, 'function', '@posthog/next/server should export shutdownPostHog as a function')

// Execute safely in plain Node (without react-server) to verify no server-only or next/headers error is thrown.
// oxlint-disable-next-line no-console
const originalWarn = console.warn
const warnings = []
// oxlint-disable-next-line no-console
console.warn = (...args) => {
    warnings.push(args.map(String).join(' '))
}

try {
    await registerPostHog({
        projectToken: 'phc_smoke_test',
        serverOptions: { disabled: true, enableExceptionAutocapture: false },
    })
    const client = await getServerPostHog()
    assert.equal(typeof client.capture, 'function', 'getServerPostHog should return a PostHog client with capture()')
    assert.equal(typeof client.flush, 'function', 'getServerPostHog should return a PostHog client with flush()')

    // Calling shutdown() on the shared client proxy should be guarded and warn with guidance.
    await client.shutdown()
    assert.ok(
        warnings.some((warning) => warning.includes('shutdownPostHog()')),
        'client.shutdown() should warn and point callers to shutdownPostHog()'
    )

    await client.flush()
    await shutdownPostHog()
    await shutdownPostHog()
} finally {
    // oxlint-disable-next-line no-console
    console.warn = originalWarn
}
