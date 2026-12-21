import AnthropicOriginal, { ClientOptions } from '@anthropic-ai/sdk'
import { PostHog } from 'posthog-node'
import { warnDeprecatedOnce } from '../deprecation'
import { markInstrumented } from '../instrument'
import type { InstrumentedMessages, WrappedAnthropic } from './types'
import { wrapAnthropic } from './wrap'

interface MonitoringAnthropicConfig extends ClientOptions {
  apiKey: string
  posthog: PostHog
}

/** @deprecated Use wrapAnthropic(new Anthropic(options), { posthog }). */
export class PostHogAnthropic extends AnthropicOriginal {
  declare messages: WrappedAnthropic<AnthropicOriginal>['messages']
  readonly #posthog: PostHog

  constructor(config: MonitoringAnthropicConfig) {
    const { posthog, ...anthropicConfig } = config
    super(anthropicConfig)
    warnDeprecatedOnce('PostHogAnthropic', 'wrapAnthropic(new Anthropic(options), { posthog })')
    this.messages = wrapAnthropic(this, { posthog }).messages
    markInstrumented(this, posthog)
    this.#posthog = posthog
  }

  override withOptions(options: Partial<ClientOptions>): this {
    // The SDK builds the clone with `new this.constructor(...)` from these options, so `posthog` reaches our constructor.
    const withPosthog: Partial<ClientOptions> & { posthog: PostHog } = { ...options, posthog: this.#posthog }
    return super.withOptions(withPosthog)
  }
}

/** @deprecated Use wrapAnthropic(client, { posthog }).messages. */
export class WrappedMessages extends AnthropicOriginal.Messages {
  declare create: InstrumentedMessages['create']

  constructor(parentClient: AnthropicOriginal, phClient: PostHog) {
    super(parentClient)
    this.create = wrapAnthropic(parentClient, { posthog: phClient }).messages.create
  }
}

export { wrapAnthropic } from './wrap'
export type { WrapOptions, WrappedAnthropic, AnthropicLike } from './types'

/** @deprecated Use wrapAnthropic(new Anthropic(options), { posthog }). */
export default PostHogAnthropic

/** @deprecated Use wrapAnthropic(new Anthropic(options), { posthog }). */
export { PostHogAnthropic as Anthropic }
