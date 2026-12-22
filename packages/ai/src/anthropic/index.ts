import AnthropicOriginal, { ClientOptions } from '@anthropic-ai/sdk'
import type { APIPromise } from '@anthropic-ai/sdk'
import type { Stream } from '@anthropic-ai/sdk/streaming'
import { PostHog } from 'posthog-node'
import { warnDeprecatedOnce } from '../deprecation'
import { createForwarder, markInstrumented } from '../instrument'
import type { MonitoringParams } from '../utils'
import type { InstrumentedMessages, RequestOptions } from './types'
import { wrapAnthropic } from './wrap'

type Message = AnthropicOriginal.Messages.Message
type MessageCreateParams = AnthropicOriginal.Messages.MessageCreateParams
type RawMessageStreamEvent = AnthropicOriginal.Messages.RawMessageStreamEvent

interface MonitoringAnthropicConfig extends ClientOptions {
  apiKey: string
  posthog: PostHog
}

const messagesTargets = createForwarder<WrappedMessages, InstrumentedMessages>()

/** @deprecated Use wrapAnthropic(new Anthropic(options), { posthog }). */
export class PostHogAnthropic extends AnthropicOriginal {
  declare messages: WrappedMessages
  readonly #posthog: PostHog

  constructor(config: MonitoringAnthropicConfig) {
    const { posthog, ...anthropicConfig } = config
    super(anthropicConfig)
    warnDeprecatedOnce('PostHogAnthropic', 'wrapAnthropic(new Anthropic(options), { posthog })')
    // Built before the instance is marked, so it instruments the SDK resource it replaces.
    this.messages = new WrappedMessages(this, posthog)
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
  constructor(parentClient: AnthropicOriginal, phClient: PostHog) {
    super(parentClient)
    messagesTargets.register(this, wrapAnthropic(parentClient, { posthog: phClient }).messages)
  }

  override create(
    body: AnthropicOriginal.Messages.MessageCreateParamsNonStreaming & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<Message>
  override create(
    body: AnthropicOriginal.Messages.MessageCreateParamsStreaming & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<Stream<RawMessageStreamEvent>>
  override create(
    body: MessageCreateParams & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<Stream<RawMessageStreamEvent> | Message>
  override create(
    body: MessageCreateParams & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<Stream<RawMessageStreamEvent> | Message> {
    return messagesTargets.target(this).create(body, options)
  }
}

export { wrapAnthropic } from './wrap'
export type { WrapOptions, WrappedAnthropic, AnthropicLike } from './types'

/** @deprecated Use wrapAnthropic(new Anthropic(options), { posthog }). */
export default PostHogAnthropic

/** @deprecated Use wrapAnthropic(new Anthropic(options), { posthog }). */
export { PostHogAnthropic as Anthropic }
