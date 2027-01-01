// Browser-safe exports. PostHogProvider (a server component) is excluded
// because it imports posthog-node which uses Node.js APIs.
export { PostHogPageView } from './client/PostHogPageView.js'
export { getClientPostHog } from './client/getClientPostHog.js'
export { captureGlobalError } from './client/captureGlobalError.js'
export { PostHogErrorBoundary } from './client/PostHogErrorBoundary.js'
export { DEFAULT_INGEST_PATH } from './shared/constants.js'
export { usePostHog, useFeatureFlag, useActiveFeatureFlags, PostHogFeature } from './client/hooks.js'

// Re-export types (type-only, erased at build time)
export type { ClientPostHog } from './client/getClientPostHog.js'
export type { PostHogClientConfig } from './shared/config.js'
export type { PostHogErrorBoundaryProps, PostHogErrorBoundaryFallbackProps } from './client/PostHogErrorBoundary.js'
export type { PostHogProviderProps, BootstrapFlagsConfig } from './app/PostHogProvider.js'
export type { PostHogPageViewProps } from './client/PostHogPageView.js'
export type { CaptureGlobalErrorOptions } from './client/captureGlobalError.js'
export type { ConsentConfig } from './shared/cookie.js'
export type { PostHogMiddlewareOptions, PostHogProxyOptions } from './middleware/postHogMiddleware.js'
