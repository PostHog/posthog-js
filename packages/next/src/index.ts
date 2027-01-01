import 'server-only'

export { PostHogProvider } from './app/PostHogProvider.js'
export { createPostHog } from './server/createPostHog.js'
export { captureRequestError, createOnRequestError, onRequestError, withPostHogProxy } from './server/onRequestError.js'
export { postHogMiddleware } from './middleware/postHogMiddleware.js'
export { PostHogPageView } from './client/PostHogPageView.js'
export { getClientPostHog } from './server/getClientPostHog.server.js'
export { captureGlobalError } from './client/captureGlobalError.js'
export { PostHogErrorBoundary } from './client/PostHogErrorBoundary.js'
export { DEFAULT_INGEST_PATH } from './shared/constants.js'
export { usePostHog, useFeatureFlag, useActiveFeatureFlags, PostHogFeature } from './client/hooks.js'
export type { ClientPostHog } from './client/getClientPostHog.js'
export type { PostHogClientConfig } from './shared/config.js'
export type { PostHogErrorBoundaryProps, PostHogErrorBoundaryFallbackProps } from './client/PostHogErrorBoundary.js'
export type { PostHogProviderProps, BootstrapFlagsConfig } from './app/PostHogProvider.js'
export type { PostHogPageViewProps } from './client/PostHogPageView.js'
export type { CaptureGlobalErrorOptions } from './client/captureGlobalError.js'
export type { CreatePostHogConfig, CreatePostHogResult } from './server/createPostHog.js'
export type { ConsentConfig } from './shared/cookie.js'
export type { PostHogDistinctIdResolver } from './shared/identity.js'
export type { PostHogMiddlewareOptions, PostHogProxyOptions } from './middleware/postHogMiddleware.js'
export type {
    NextOnRequestError,
    NextRequestError,
    NextRequestErrorContext,
    NextRequestErrorRequest,
    OnRequestErrorBeforeCaptureContext,
    OnRequestErrorOptions,
} from './server/onRequestError.js'
