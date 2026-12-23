/**
 * The deprecated `@posthog/ai/anthropic` surface kept from 8.25.3: `PostHogAnthropic` and `WrappedMessages`. All of it
 * goes away in the next major; `wrapAnthropic` replaces it.
 *
 * Remove these internal bridges with it:
 * - `markInstrumented` and its `raw` argument, in src/instrument.ts
 * - `createForwarder` and the `RAW_RESOURCE` unwrap, in src/instrument.ts
 * - `warnDeprecatedOnce`, in src/deprecation.ts (shared with src/openai/legacy.ts and src/gemini/legacy.ts)
 */
import AnthropicOriginal, { ClientOptions } from '@anthropic-ai/sdk'
import type { APIPromise } from '@anthropic-ai/sdk'
import type { Stream } from '@anthropic-ai/sdk/streaming'
import { PostHog } from 'posthog-node'
import { warnDeprecatedOnce } from '../deprecation'
import { createForwarder, markInstrumented, posthogFromOptions } from '../instrument'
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
    // The caller's client wins, as on 8.25.3 where `withOptions` carried it; the SDK passes these options to our constructor.
    const withPosthog: Partial<ClientOptions> & { posthog: PostHog } = {
      ...options,
      posthog: posthogFromOptions(options) ?? this.#posthog,
    }
    return super.withOptions(withPosthog)
  }
}

/** @deprecated Use wrapAnthropic(new Anthropic(options), { posthog }).messages. */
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
