import type AnthropicOriginal from '@anthropic-ai/sdk'
import type { APIPromise } from '@anthropic-ai/sdk'
import type { Stream } from '@anthropic-ai/sdk/streaming'
import type { MonitoringParams } from '../utils'

export type { WrapOptions } from '../wrapOptions'

export type RequestOptions = AnthropicOriginal.RequestOptions

type MessageCreateParamsNonStreaming = AnthropicOriginal.Messages.MessageCreateParamsNonStreaming
type MessageCreateParamsStreaming = AnthropicOriginal.Messages.MessageCreateParamsStreaming
type MessageCreateParamsBase = AnthropicOriginal.Messages.MessageCreateParams
type Message = AnthropicOriginal.Messages.Message
type RawMessageStreamEvent = AnthropicOriginal.Messages.RawMessageStreamEvent

/** The members `wrapAnthropic` needs, so forks and compatible clients type-check. */
export interface AnthropicLike {
  messages: { create: (...args: never[]) => unknown }
  baseURL: string
}

export interface InstrumentedMessages {
  create(body: MessageCreateParamsNonStreaming & MonitoringParams, options?: RequestOptions): APIPromise<Message>
  create(
    body: MessageCreateParamsStreaming & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<Stream<RawMessageStreamEvent>>
  create(
    body: MessageCreateParamsBase & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<Stream<RawMessageStreamEvent> | Message>
}

/** The client type `wrapAnthropic` returns: `T` with `posthog*` fields accepted on `messages.create`. */
export type WrappedAnthropic<T> = { messages: InstrumentedMessages } & T
