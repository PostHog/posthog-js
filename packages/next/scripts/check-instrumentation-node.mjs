import assert from 'node:assert/strict'
import {
    captureRequestError,
    createOnRequestError,
    createRegister,
    onRequestError,
    register,
    registerPostHog,
    withPostHogProxy,
} from '@posthog/next/instrumentation'

for (const [name, value] of Object.entries({
    register,
    createRegister,
    registerPostHog,
    onRequestError,
    createOnRequestError,
    captureRequestError,
    withPostHogProxy,
})) {
    assert.equal(typeof value, 'function', `@posthog/next/instrumentation should export ${name} as a function`)
}

// Execute safely in plain Node (without react-server) to verify no server-only error is thrown.
await registerPostHog({ disabled: true })
await createRegister({ disabled: true })()
