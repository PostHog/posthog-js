export {
    captureRequestError,
    createOnRequestError,
    onRequestError,
    registerPostHog,
    withPostHogProxy,
} from './server.edge.js'
export type {
    NextOnRequestError,
    NextRequestError,
    NextRequestErrorContext,
    NextRequestErrorRequest,
    OnRequestErrorBeforeCaptureContext,
    OnRequestErrorOptions,
    RegisterOptions,
} from './server.edge.js'
export type { NextProxyHandler } from './server/withPostHogProxy.js'
