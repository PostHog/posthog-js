import type { PostHog } from 'posthog-node'

/** Options for `wrapOpenAI`, `wrapAnthropic` and `wrapGoogleGenAI`. `posthog` is the client events are captured to. */
export interface WrapOptions {
  posthog: PostHog
}
