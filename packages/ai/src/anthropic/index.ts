import AnthropicOriginal, { ClientOptions } from '@anthropic-ai/sdk'
import { PostHog } from 'posthog-node'
import { warnDeprecatedOnce } from '../deprecation'
import type { WrappedAnthropic } from './types'
import { wrapAnthropic } from './wrap'

interface MonitoringAnthropicConfig extends ClientOptions {
  apiKey: string
  posthog: PostHog
}

/** @deprecated Use wrapAnthropic(new Anthropic(options), { posthog }). */
export class PostHogAnthropic extends AnthropicOriginal {
  declare messages: WrappedAnthropic<AnthropicOriginal>['messages']

  constructor(config: MonitoringAnthropicConfig) {
    const { posthog, ...anthropicConfig } = config
    super(anthropicConfig)
    warnDeprecatedOnce('PostHogAnthropic', 'wrapAnthropic(new Anthropic(options), { posthog })')
    // Returning the instrumented client keeps `new PostHogAnthropic()` handing out the same object wrapAnthropic would.
    return wrapAnthropic(this, { posthog })
  }
}

/** @deprecated Use WrappedAnthropic<Anthropic>['messages'] from wrapAnthropic. */
export type WrappedMessages = WrappedAnthropic<AnthropicOriginal>['messages']

export { wrapAnthropic } from './wrap'
export type { WrapOptions, WrappedAnthropic, AnthropicLike } from './types'

/** @deprecated Use wrapAnthropic(new Anthropic(options), { posthog }). */
export default PostHogAnthropic

/** @deprecated Use wrapAnthropic(new Anthropic(options), { posthog }). */
export { PostHogAnthropic as Anthropic }
