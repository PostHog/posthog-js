export { PostHogProvider } from './pages/PostHogProvider.js'
export { createPostHog } from './pages/createPostHog.js'
export { postHogMiddleware } from './middleware/postHogMiddleware.js'
export { PostHogPageView } from './pages/PostHogPageView.js'
export { DEFAULT_INGEST_PATH } from './shared/constants.js'
export { PostHogErrorBoundary } from './client/PostHogErrorBoundary.js'
export type { PagesPostHogProviderProps } from './pages/PostHogProvider.js'
export type { PostHogPageViewProps } from './pages/PostHogPageView.js'
export type { PostHogErrorBoundaryProps, PostHogErrorBoundaryFallbackProps } from './client/PostHogErrorBoundary.js'
export type {
    CreatePostHogConfig,
    PagesCreatePostHogResult,
    PagesPostHogContext,
    PostHogDistinctIdResolver,
} from './pages/createPostHog.js'
export type { ConsentConfig } from './shared/cookie.js'
export type { PostHogMiddlewareOptions, PostHogProxyOptions } from './middleware/postHogMiddleware.js'
