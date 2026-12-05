export {
    captureRequestError,
    createOnRequestError,
    createRegister,
    onRequestError,
    register,
    registerPostHog,
    withPostHogProxy,
} from './server.edge.js'
export type {
    NextOnRequestError,
    NextRegister,
    NextRequestError,
    NextRequestErrorContext,
    NextRequestErrorRequest,
    OnRequestErrorBeforeCaptureContext,
    OnRequestErrorOptions,
    RegisterOptions,
} from './server.edge.js'
export type { NextProxyHandler } from './server/withPostHogProxy.js'
