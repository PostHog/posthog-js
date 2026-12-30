import OpenAI, { AzureOpenAI } from 'openai'
import type { APIPromise } from 'openai'
import type { Stream } from 'openai/streaming'
import type { ChatCompletion, ChatCompletionChunk } from 'openai/resources/chat/completions'
import type { PostHog } from 'posthog-node'
import type { Base64EmbeddingResponse } from '../src/openai/utils'
import { wrapOpenAI } from '../src/openai/wrap'
import {
  WrappedAudio,
  WrappedChat,
  WrappedCompletions,
  WrappedEmbeddings,
  WrappedResponses,
  WrappedTranscriptions,
} from '../src/openai'
import type { MonitoringParams } from '../src/utils'

declare const posthog: PostHog
declare const transcriptionParams: OpenAI.Audio.TranscriptionCreateParamsNonStreaming<'json'>

type Equal<A, B> = (<V>() => V extends A ? 1 : 2) extends <V>() => V extends B ? 1 : 2 ? true : false

const sdk = new OpenAI({ apiKey: 'x' })
const wrapped = wrapOpenAI(new OpenAI({ apiKey: 'x' }), { posthog })
const model = 'gpt-4o'
const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [{ role: 'user', content: 'Hi' }]

// The wrapped client stays usable wherever the SDK client is expected.
const asSdk: OpenAI = wrapped

const tracked = wrapped.chat.completions.create({ model, messages, posthogDistinctId: 'u' })
const trackedIsCompletion: Equal<typeof tracked, APIPromise<ChatCompletion>> = true

const trackedStream = wrapped.chat.completions.create({ model, messages, stream: true, posthogDistinctId: 'u' })
const trackedStreamIsStream: Equal<typeof trackedStream, APIPromise<Stream<ChatCompletionChunk>>> = true

// Calls without PostHog fields keep the SDK's own overloads and return types.
const plain = wrapped.chat.completions.create({ model, messages })
const sdkPlain = sdk.chat.completions.create({ model, messages })
const plainMatchesSdk: Equal<typeof plain, typeof sdkPlain> = true

const base64: APIPromise<Base64EmbeddingResponse> = wrapped.embeddings.create({
  model: 'text-embedding-3-small',
  input: 'Hi',
  encoding_format: 'base64',
})

const transcription = wrapped.audio.transcriptions.create({ ...transcriptionParams, posthogTraceId: 't' })

const azure = wrapOpenAI(new AzureOpenAI({ apiKey: 'x', apiVersion: '2024-10-21', endpoint: 'https://example.com' }), {
  posthog,
})
// @ts-expect-error Azure transcriptions are not instrumented, so PostHog fields are rejected.
azure.audio.transcriptions.create({ ...transcriptionParams, posthogTraceId: 't' })

// The wrapped resources fit the deprecated resource types, so code typed against those keeps compiling.
const asWrappedChat: WrappedChat = wrapped.chat
const asWrappedCompletions: WrappedCompletions = wrapped.chat.completions
const asWrappedResponses: WrappedResponses = wrapped.responses
const asWrappedEmbeddings: WrappedEmbeddings = wrapped.embeddings
const asWrappedAudio: WrappedAudio = wrapped.audio
const asWrappedTranscriptions: WrappedTranscriptions = wrapped.audio.transcriptions

// Request options declared with an interface, which has no index signature.
interface MyOptions {
  timeout: number
}
const myOptions: MyOptions = { timeout: 1 }
const trackedWithOptions = wrapped.chat.completions.create({ model, messages, posthogDistinctId: 'u' }, myOptions)
const shimWithOptions = new WrappedCompletions(sdk, posthog).create(
  { model, messages, posthogDistinctId: 'u' },
  myOptions
)

const filesUntouched: Equal<typeof wrapped.files, OpenAI['files']> = true

const deprecatedClassKeepsSdkMembers: Equal<WrappedCompletions['runTools'], OpenAI['chat']['completions']['runTools']> =
  true

// A subclass can override a covered method and call the instrumented one through `super`, as with the old classes.
export class LoggedCompletions extends WrappedCompletions {
  override create(
    body: OpenAI.Chat.ChatCompletionCreateParamsNonStreaming & MonitoringParams
  ): APIPromise<ChatCompletion>
  override create(
    body: OpenAI.Chat.ChatCompletionCreateParamsStreaming & MonitoringParams
  ): APIPromise<Stream<ChatCompletionChunk>>
  override create(
    body: OpenAI.Chat.ChatCompletionCreateParams & MonitoringParams
  ): APIPromise<ChatCompletion | Stream<ChatCompletionChunk>>
  override create(body: OpenAI.Chat.ChatCompletionCreateParams & MonitoringParams) {
    return super.create(body)
  }
}

void asSdk
void deprecatedClassKeepsSdkMembers
void trackedIsCompletion
void trackedStreamIsStream
void plainMatchesSdk
void base64
void transcription
void filesUntouched
void [asWrappedChat, asWrappedCompletions, asWrappedResponses, asWrappedEmbeddings, asWrappedAudio]
void [asWrappedTranscriptions, trackedWithOptions, shimWithOptions]
