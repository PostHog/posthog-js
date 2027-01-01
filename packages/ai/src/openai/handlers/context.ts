import type { PostHog } from 'posthog-node'
import type { OpenAICompatibleProvider } from '../telemetry'

export interface OpenAIHandlerContext {
  posthog: PostHog
  provider: OpenAICompatibleProvider
  baseURL: () => string
}
