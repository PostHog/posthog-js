// Server component exports (only available in react-server context)
export { PostHogProvider } from './app/PostHogProvider.js'
export type { PostHogProviderProps, BootstrapFlagsConfig } from './app/PostHogProvider.js'
export type { PostHogPageViewProps } from './client/PostHogPageView.js'
export type { ClientPostHog } from './client/getClientPostHog.js'
export type { PostHogClientConfig } from './shared/config.js'
export type { CaptureGlobalErrorOptions } from './client/captureGlobalError.js'

// Client-safe exports (re-exported so server components can also import them)
export { PostHogPageView } from './client/PostHogPageView.js'
export { getClientPostHog } from './server/getClientPostHog.server.js'
export { captureGlobalError } from './client/captureGlobalError.js'
export { PostHogErrorBoundary } from './client/PostHogErrorBoundary.js'
export { usePostHog, useFeatureFlag, useActiveFeatureFlags, PostHogFeature } from './client/hooks.js'
export type { PostHogErrorBoundaryProps, PostHogErrorBoundaryFallbackProps } from './client/PostHogErrorBoundary.js'
