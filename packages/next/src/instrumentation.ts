export { captureRequestError, createOnRequestError, onRequestError, withPostHogProxy } from './server/onRequestError.js'
export { createRegister, register, registerPostHog } from './server/register.js'
export type {
    NextOnRequestError,
    NextRequestError,
    NextRequestErrorContext,
    NextRequestErrorRequest,
    OnRequestErrorBeforeCaptureContext,
    OnRequestErrorOptions,
} from './server/onRequestError.js'
export type { NextProxyHandler } from './server/withPostHogProxy.js'
export type { NextRegister, RegisterOptions } from './server/register.js'
