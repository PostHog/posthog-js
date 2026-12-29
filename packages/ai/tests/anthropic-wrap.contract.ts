import Anthropic, { type APIPromise } from '@anthropic-ai/sdk'
import type { Stream } from '@anthropic-ai/sdk/streaming'
import type { Message, RawMessageStreamEvent, MessageParam } from '@anthropic-ai/sdk/resources/messages'
import type { PostHog } from 'posthog-node'
import { wrapAnthropic } from '../src/anthropic/wrap'
import { WrappedMessages } from '../src/anthropic'
import type { MonitoringParams } from '../src/utils'

declare const posthog: PostHog

type Equal<A, B> = (<V>() => V extends A ? 1 : 2) extends <V>() => V extends B ? 1 : 2 ? true : false

const sdk = new Anthropic({ apiKey: 'x' })
const wrapped = wrapAnthropic(new Anthropic({ apiKey: 'x' }), { posthog })
const model = 'claude-3-5-sonnet-20240620'
const max_tokens = 16
const messages: MessageParam[] = [{ role: 'user', content: 'Hi' }]

// The wrapped client stays usable wherever the SDK client is expected.
const asSdk: Anthropic = wrapped

const trackedParams = { model, max_tokens, messages, posthogDistinctId: 'u' }
const tracked = wrapped.messages.create(trackedParams)
const trackedIsMessage: Equal<typeof tracked, APIPromise<Message>> = true

const trackedLiteral = wrapped.messages.create({ model, max_tokens, messages, posthogDistinctId: 'u' })
const trackedLiteralIsMessage: Equal<typeof trackedLiteral, APIPromise<Message>> = true

const trackedStream = wrapped.messages.create({ model, max_tokens, messages, stream: true, posthogDistinctId: 'u' })
const trackedStreamIsStream: Equal<typeof trackedStream, APIPromise<Stream<RawMessageStreamEvent>>> = true

// Calls without PostHog fields keep the SDK's own overloads and return types.
const plain = wrapped.messages.create({ model, max_tokens, messages })
const sdkPlain = sdk.messages.create({ model, max_tokens, messages })
const plainMatchesSdk: Equal<typeof plain, typeof sdkPlain> = true

// @ts-expect-error Only PostHog's own fields are accepted beside the SDK's.
wrapped.messages.create({ model, max_tokens, messages, posthogUnknown: 'u' })

// The wrapped resource fits the deprecated resource type, so code typed against it keeps compiling.
const asWrappedMessages: WrappedMessages = wrapped.messages

const betaUntouched: Equal<typeof wrapped.beta, Anthropic['beta']> = true

const deprecatedClassKeepsSdkMembers: Equal<WrappedMessages['countTokens'], Anthropic['messages']['countTokens']> = true

// A subclass can override a covered method and call the instrumented one through `super`, as with the old classes.
export class LoggedMessages extends WrappedMessages {
  override create(body: Anthropic.MessageCreateParamsNonStreaming & MonitoringParams): APIPromise<Message>
  override create(
    body: Anthropic.MessageCreateParamsStreaming & MonitoringParams
  ): APIPromise<Stream<RawMessageStreamEvent>>
  override create(
    body: Anthropic.MessageCreateParams & MonitoringParams
  ): APIPromise<Stream<RawMessageStreamEvent> | Message>
  override create(body: Anthropic.MessageCreateParams & MonitoringParams) {
    return super.create(body)
  }
}

void asSdk
void deprecatedClassKeepsSdkMembers
void trackedIsMessage
void trackedLiteralIsMessage
void trackedStreamIsStream
void plainMatchesSdk
void betaUntouched
void asWrappedMessages
