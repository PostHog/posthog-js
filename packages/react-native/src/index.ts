import { PostHog } from './posthog-rn'

export default PostHog
export * from './posthog-rn'
export * from './hooks/useNavigationTracker'
export * from './hooks/useFeatureFlagEnabled'
export * from './hooks/useFeatureFlagVariantKey'
export * from './hooks/useFeatureFlagPayload'
export * from './hooks/useActiveFeatureFlags'
export * from './hooks/useFeatureFlagResult'
export * from './hooks/usePostHog'
export * from './PostHogMaskView'
export * from './PostHogProvider'
export * from './PostHogErrorBoundary'
export * from './types'
export * from './surveys'

// The error `posthog.on('error')` receives for events not delivered, so a handler can narrow it with `instanceof`.
export { CaptureError } from '@posthog/core/capture-v1'
export type { CaptureDroppedEvent, CaptureEndpoint, CaptureErrorParams } from '@posthog/core/capture-v1'

// Re-export logs public types so consumers can type their own wrappers
// (e.g. hooks, HOCs, custom loggers) without pulling in @posthog/core.
export type {
  BeforeSendLogFn,
  CaptureLogOptions,
  CaptureLogger,
  LogAttributes,
  LogAttributeValue,
  LogSeverityLevel,
  PostHogLogsConfig,
} from '@posthog/core'
