// Code written against the @posthog/ai 8.25.3 `openai`, `anthropic` and `gemini` entry points. It must keep compiling.
import Anthropic, { type APIPromise as AnthropicPromise } from '@anthropic-ai/sdk'
import type { Stream as AnthropicStream } from '@anthropic-ai/sdk/streaming'
import type { Message, MessageParam, RawMessageStreamEvent } from '@anthropic-ai/sdk/resources/messages'
import { GoogleGenAI, type GenerateContentResponse, type EmbedContentResponse } from '@google/genai'
import OpenAI, { type APIPromise } from 'openai'
import type { ParsedResponse } from 'openai/resources/responses/responses'
import type { Stream } from 'openai/streaming'
import type { PostHog } from 'posthog-node'
import PostHogAnthropicDefault, {
  Anthropic as AnthropicAlias,
  PostHogAnthropic,
  WrappedMessages,
} from '../src/anthropic'
import PostHogGeminiDefault, {
  Gemini as GeminiAlias,
  GoogleGenAI as GoogleGenAIAlias,
  PostHogGoogleGenAI,
  WrappedModels,
} from '../src/gemini'
import PostHogOpenAIDefault, {
  AzureOpenAI as PostHogAzureOpenAI,
  OpenAI as OpenAIAlias,
  PostHogOpenAI,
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

type ChatCompletion = OpenAI.ChatCompletion
type ChatCompletionChunk = OpenAI.ChatCompletionChunk
type ChatParams = OpenAI.Chat.ChatCompletionCreateParams
type ResponsesParams = OpenAI.Responses.ResponseCreateParams
type RequestOptions = Record<string, unknown>
type Base64EmbeddingResponse = Omit<OpenAI.CreateEmbeddingResponse, 'data'> & {
  data: Array<Omit<OpenAI.Embedding, 'embedding'> & { embedding: string }>
}

const model = 'gpt-4o-mini'
const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [{ role: 'user', content: 'Hi' }]

// openai: every value export, built with its 8.25.3 constructor signature and used as a type.
const openai: PostHogOpenAI = new PostHogOpenAI({ apiKey: 'x', posthog })
const openaiAlias: OpenAIAlias = new OpenAIAlias({ apiKey: 'x', posthog, baseURL: 'https://a.example/v1' })
const openaiDefault: PostHogOpenAIDefault = new PostHogOpenAIDefault({ apiKey: 'x', posthog })
const azure: PostHogAzureOpenAI = new PostHogAzureOpenAI({
  apiKey: 'x',
  posthog,
  apiVersion: '2024-10-21',
  endpoint: 'https://example.com',
})
const sdkOpenAI = new OpenAI({ apiKey: 'x' })
const standaloneChat: WrappedChat = new WrappedChat(openai, posthog)
const standaloneCompletions: WrappedCompletions = new WrappedCompletions(sdkOpenAI, posthog)
const standaloneResponses: WrappedResponses = new WrappedResponses(sdkOpenAI, posthog)
const standaloneEmbeddings: WrappedEmbeddings = new WrappedEmbeddings(azure, posthog)
const standaloneAudio: WrappedAudio = new WrappedAudio(openai, posthog)
const standaloneTranscriptions: WrappedTranscriptions = new WrappedTranscriptions(sdkOpenAI, posthog)

// The deprecated client's resources keep their 8.25.3 declared types.
const chat: WrappedChat = openai.chat
const completions: WrappedCompletions = openai.chat.completions
const responses: WrappedResponses = openai.responses
const embeddings: WrappedEmbeddings = openai.embeddings
const audio: WrappedAudio = openai.audio
const transcriptions: WrappedTranscriptions = openai.audio.transcriptions
const asSdkOpenAI: OpenAI = openai

const tracked: APIPromise<ChatCompletion> = openai.chat.completions.create({ model, messages, posthogDistinctId: 'u' })
const plain: APIPromise<ChatCompletion> = openaiAlias.chat.completions.create({ model, messages })
const trackedStream: APIPromise<Stream<ChatCompletionChunk>> = openaiDefault.chat.completions.create({
  model,
  messages,
  stream: true,
  posthogTraceId: 't',
})
const azureTracked: APIPromise<ChatCompletion> = azure.chat.completions.create({
  model,
  messages,
  posthogDistinctId: 'u',
})
const response: APIPromise<OpenAI.Responses.Response> = openai.responses.create({
  model,
  input: 'Hi',
  posthogProperties: { a: 1 },
})
const azureResponse: APIPromise<OpenAI.Responses.Response> = azure.responses.create({ model, input: 'Hi' })
const retrieved: APIPromise<OpenAI.Responses.Response> = openai.responses.retrieve('resp_1')
const cancelled: APIPromise<OpenAI.Responses.Response> = openai.responses.cancel('resp_1')
const embedding: APIPromise<OpenAI.CreateEmbeddingResponse> = openai.embeddings.create({
  model: 'text-embedding-3-small',
  input: 'Hi',
  posthogDistinctId: 'u',
})
const azureEmbedding: APIPromise<OpenAI.CreateEmbeddingResponse> = azure.embeddings.create({
  model: 'text-embedding-3-small',
  input: 'Hi',
})
const transcription: APIPromise<OpenAI.Audio.Transcriptions.Transcription> = openai.audio.transcriptions.create({
  ...transcriptionParams,
  posthogDistinctId: 'u',
})
const plainTranscription: APIPromise<OpenAI.Audio.Transcriptions.Transcription> =
  standaloneTranscriptions.create(transcriptionParams)

const parsed: APIPromise<ParsedResponse<null>> = openai.responses.parse({
  model,
  input: 'Hi',
  posthogDistinctId: 'u',
})
const retrievedStream: APIPromise<Stream<OpenAI.Responses.ResponseStreamEvent>> = openai.responses.retrieve('resp_1', {
  stream: true,
})
const base64Embedding: APIPromise<Base64EmbeddingResponse> = openai.embeddings.create({
  model: 'text-embedding-3-small',
  input: 'Hi',
  encoding_format: 'base64',
  posthogDistinctId: 'u',
})
const verboseTranscription: APIPromise<OpenAI.Audio.Transcriptions.TranscriptionVerbose> =
  openai.audio.transcriptions.create({
    file: transcriptionParams.file,
    model: 'whisper-1',
    response_format: 'verbose_json',
    posthogDistinctId: 'u',
  })
const textTranscription: APIPromise<string> = openai.audio.transcriptions.create({
  file: transcriptionParams.file,
  model: 'whisper-1',
  response_format: 'text',
  posthogDistinctId: 'u',
})

// Request options declared with an interface, which has no index signature.
interface MyOptions {
  timeout: number
}
const myOptions: MyOptions = { timeout: 1 }
const azureWithOptions: APIPromise<ChatCompletion> = azure.chat.completions.create(
  { model, messages, posthogDistinctId: 'u' },
  myOptions
)

class MyOpenAI extends PostHogOpenAI {
  #calls = 0
  ask(): APIPromise<ChatCompletion> {
    this.#calls += 1
    return this.chat.completions.create({ model, messages, posthogDistinctId: 'u' })
  }
  get calls(): number {
    return this.#calls
  }
  override withOptions(options: Parameters<OpenAI['withOptions']>[0]): this {
    return super.withOptions(options)
  }
}
const mine: MyOpenAI = new MyOpenAI({ apiKey: 'x', posthog }).withOptions({ baseURL: 'https://b.example/v1' })
const openaiClone: PostHogOpenAI = openai.withOptions({ timeout: 1 })

class MyAzureOpenAI extends PostHogAzureOpenAI {
  #deployment = 'gpt'
  deployment(): string {
    return this.#deployment
  }
  override withOptions(options: Parameters<PostHogAzureOpenAI['withOptions']>[0]): this {
    return super.withOptions(options)
  }
}
const mineAzure: MyAzureOpenAI = new MyAzureOpenAI({ apiKey: 'x', posthog, apiVersion: '2024-10-21' }).withOptions({})

class LoggedChat extends WrappedChat {
  #label = 'chat'
  label(): string {
    return this.#label
  }
}

class LoggedCompletions extends WrappedCompletions {
  #count = 0
  count(): number {
    return this.#count
  }
  override create(
    body: OpenAI.Chat.ChatCompletionCreateParamsNonStreaming & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<ChatCompletion>
  override create(
    body: OpenAI.Chat.ChatCompletionCreateParamsStreaming & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<Stream<ChatCompletionChunk>>
  override create(
    body: ChatParams & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<ChatCompletion | Stream<ChatCompletionChunk>>
  override create(
    body: ChatParams & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<ChatCompletion | Stream<ChatCompletionChunk>> {
    this.#count += 1
    return super.create(body, options)
  }
}

class LoggedResponses extends WrappedResponses {
  #count = 0
  count(): number {
    return this.#count
  }
  override create(
    body: OpenAI.Responses.ResponseCreateParamsNonStreaming & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<OpenAI.Responses.Response>
  override create(
    body: OpenAI.Responses.ResponseCreateParamsStreaming & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<Stream<OpenAI.Responses.ResponseStreamEvent>>
  override create(
    body: ResponsesParams & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<OpenAI.Responses.Response | Stream<OpenAI.Responses.ResponseStreamEvent>>
  override create(
    body: ResponsesParams & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<OpenAI.Responses.Response | Stream<OpenAI.Responses.ResponseStreamEvent>> {
    this.#count += 1
    return super.create(body, options)
  }
}

class LoggedEmbeddings extends WrappedEmbeddings {
  #count = 0
  count(): number {
    return this.#count
  }
  override create(
    body: OpenAI.EmbeddingCreateParams & { encoding_format: 'base64' } & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<Base64EmbeddingResponse>
  override create(
    body: OpenAI.EmbeddingCreateParams & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<OpenAI.CreateEmbeddingResponse>
  override create(
    body: OpenAI.EmbeddingCreateParams & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<Base64EmbeddingResponse | OpenAI.CreateEmbeddingResponse> {
    this.#count += 1
    return super.create(body, options)
  }
}

class LoggedAudio extends WrappedAudio {
  #label = 'audio'
  label(): string {
    return this.#label
  }
}

type TranscriptionResult = APIPromise<
  | OpenAI.Audio.Transcriptions.TranscriptionCreateResponse
  | string
  | Stream<OpenAI.Audio.Transcriptions.TranscriptionStreamEvent>
>

class LoggedTranscriptions extends WrappedTranscriptions {
  #count = 0
  count(): number {
    return this.#count
  }
  override create(
    body: OpenAI.Audio.Transcriptions.TranscriptionCreateParamsNonStreaming<'json' | undefined> & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<OpenAI.Audio.Transcriptions.Transcription>
  override create(
    body: OpenAI.Audio.Transcriptions.TranscriptionCreateParamsNonStreaming<'verbose_json'> & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<OpenAI.Audio.Transcriptions.TranscriptionVerbose>
  override create(
    body: OpenAI.Audio.Transcriptions.TranscriptionCreateParamsNonStreaming<'srt' | 'vtt' | 'text'> & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<string>
  override create(
    body: OpenAI.Audio.Transcriptions.TranscriptionCreateParamsNonStreaming,
    options?: RequestOptions
  ): APIPromise<OpenAI.Audio.Transcriptions.Transcription>
  override create(
    body: OpenAI.Audio.Transcriptions.TranscriptionCreateParamsStreaming & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<Stream<OpenAI.Audio.Transcriptions.TranscriptionStreamEvent>>
  override create(
    body: OpenAI.Audio.Transcriptions.TranscriptionCreateParamsStreaming & MonitoringParams,
    options?: RequestOptions
  ): TranscriptionResult
  override create(
    body: OpenAI.Audio.Transcriptions.TranscriptionCreateParams & MonitoringParams,
    options?: RequestOptions
  ): TranscriptionResult
  override create(
    body: OpenAI.Audio.Transcriptions.TranscriptionCreateParams & MonitoringParams,
    options?: RequestOptions
  ): TranscriptionResult {
    this.#count += 1
    return super.create(body, options)
  }
}

const openaiSubclasses = [
  new LoggedChat(openai, posthog).label(),
  new LoggedCompletions(openai, posthog).count(),
  new LoggedResponses(openai, posthog).count(),
  new LoggedEmbeddings(openai, posthog).count(),
  new LoggedAudio(openai, posthog).label(),
  new LoggedTranscriptions(openai, posthog).count(),
  mine.calls,
  mineAzure.deployment(),
]

function narrowOpenAI(value: unknown): number {
  let matches = 0
  for (const Class of [
    PostHogOpenAI,
    OpenAIAlias,
    PostHogOpenAIDefault,
    PostHogAzureOpenAI,
    WrappedChat,
    WrappedCompletions,
    WrappedResponses,
    WrappedEmbeddings,
    WrappedAudio,
    WrappedTranscriptions,
  ]) {
    if (value instanceof Class) {
      matches += 1
    }
  }
  if (value instanceof WrappedCompletions) {
    void value.create({ model, messages })
  }
  return matches
}

// anthropic
const anthropic: PostHogAnthropic = new PostHogAnthropic({ apiKey: 'x', posthog })
const anthropicAlias: AnthropicAlias = new AnthropicAlias({ apiKey: 'x', posthog, baseURL: 'https://a.example' })
const anthropicDefault: PostHogAnthropicDefault = new PostHogAnthropicDefault({ apiKey: 'x', posthog })
const standaloneMessages: WrappedMessages = new WrappedMessages(anthropic, posthog)
const anthropicMessages: WrappedMessages = anthropic.messages
const asSdkAnthropic: Anthropic = anthropicAlias

const anthropicParams = {
  model: 'claude-sonnet-4-20250514',
  max_tokens: 16,
  messages: [{ role: 'user', content: 'Hi' }] satisfies MessageParam[],
}
type AnyMessage = AnthropicPromise<AnthropicStream<RawMessageStreamEvent> | Message>
const anthropicPlain: AnthropicPromise<Message> = anthropic.messages.create(anthropicParams)
const anthropicTracked: AnyMessage = anthropicDefault.messages.create({ ...anthropicParams, posthogDistinctId: 'u' })
const anthropicStream: AnthropicPromise<AnthropicStream<RawMessageStreamEvent>> = standaloneMessages.create({
  ...anthropicParams,
  stream: true,
  posthogTraceId: 't',
})

class MyAnthropic extends PostHogAnthropic {
  #calls = 0
  ask(): AnyMessage {
    this.#calls += 1
    return this.messages.create({ ...anthropicParams, posthogDistinctId: 'u' })
  }
  get calls(): number {
    return this.#calls
  }
  override withOptions(options: Parameters<Anthropic['withOptions']>[0]): this {
    return super.withOptions(options)
  }
}
const mineAnthropic: MyAnthropic = new MyAnthropic({ apiKey: 'x', posthog }).withOptions({ baseURL: 'https://b' })
const anthropicClone: PostHogAnthropic = anthropic.withOptions({ timeout: 1 })

class LoggedMessages extends WrappedMessages {
  #count = 0
  count(): number {
    return this.#count
  }
  override create(
    body: Anthropic.Messages.MessageCreateParamsNonStreaming,
    options?: Anthropic.RequestOptions
  ): AnthropicPromise<Message>
  override create(
    body: Anthropic.Messages.MessageCreateParamsStreaming & MonitoringParams,
    options?: Anthropic.RequestOptions
  ): AnthropicPromise<AnthropicStream<RawMessageStreamEvent>>
  override create(
    body: Anthropic.Messages.MessageCreateParams & MonitoringParams,
    options?: Anthropic.RequestOptions
  ): AnyMessage
  override create(
    body: Anthropic.Messages.MessageCreateParams & MonitoringParams,
    options?: Anthropic.RequestOptions
  ): AnyMessage {
    this.#count += 1
    return super.create(body, options)
  }
}

function narrowAnthropic(value: unknown): number {
  let matches = 0
  for (const Class of [PostHogAnthropic, AnthropicAlias, PostHogAnthropicDefault, WrappedMessages]) {
    if (value instanceof Class) {
      matches += 1
    }
  }
  return matches
}

// gemini
const gemini: PostHogGoogleGenAI = new PostHogGoogleGenAI({ apiKey: 'x', posthog })
const geminiAlias: GeminiAlias = new GeminiAlias({ apiKey: 'x', posthog })
const genAIAlias: GoogleGenAIAlias = new GoogleGenAIAlias({ vertexai: true, project: 'p', location: 'l', posthog })
const geminiDefault: PostHogGeminiDefault = new PostHogGeminiDefault({ apiKey: 'x', posthog })
const standaloneModels: WrappedModels = new WrappedModels(new GoogleGenAI({ apiKey: 'x' }), posthog)
const geminiModels: WrappedModels = gemini.models

const geminiParams = { model: 'gemini-2.5-flash', contents: 'Hi' }
const generated: Promise<GenerateContentResponse> = geminiAlias.models.generateContent({
  ...geminiParams,
  posthogDistinctId: 'u',
})
const generatedPlain: Promise<GenerateContentResponse> = genAIAlias.models.generateContent(geminiParams)
const embedded: Promise<EmbedContentResponse> = geminiDefault.models.embedContent({
  model: 'text-embedding-004',
  contents: 'Hi',
})
const interaction: Promise<{ id: string }> = gemini.interactions.create({
  model: 'gemini-2.5-flash',
  input: 'Hi',
  posthogDistinctId: 'u',
})

const interactionStream: Promise<AsyncIterable<{ event_type: string }>> = gemini.interactions.create({
  model: 'gemini-2.5-flash',
  input: 'Hi',
  stream: true,
  posthogDistinctId: 'u',
})

async function geminiStreams(): Promise<number> {
  let chunks = 0
  for await (const chunk of gemini.models.generateContentStream({ ...geminiParams, posthogDistinctId: 'u' })) {
    chunks += chunk.text?.length ?? 0
  }
  for await (const chunk of standaloneModels.generateContentStream(geminiParams)) {
    chunks += chunk.text?.length ?? 0
  }
  const stream: AsyncGenerator<GenerateContentResponse, void, unknown> =
    geminiModels.generateContentStream(geminiParams)
  void stream
  return chunks
}

class MyGemini extends PostHogGoogleGenAI {
  #calls = 0
  ask(): Promise<GenerateContentResponse> {
    this.#calls += 1
    return this.models.generateContent({ ...geminiParams, posthogDistinctId: 'u' })
  }
  get calls(): number {
    return this.#calls
  }
}

class LoggedModels extends WrappedModels {
  #count = 0
  count(): number {
    return this.#count
  }
  override generateContent(params: Parameters<WrappedModels['generateContent']>[0]): Promise<GenerateContentResponse> {
    this.#count += 1
    return super.generateContent(params)
  }
  override generateContentStream(
    params: Parameters<WrappedModels['generateContentStream']>[0]
  ): AsyncGenerator<GenerateContentResponse, void, unknown> {
    this.#count += 1
    return super.generateContentStream(params)
  }
}

function narrowGemini(value: unknown): number {
  let matches = 0
  for (const Class of [PostHogGoogleGenAI, GeminiAlias, GoogleGenAIAlias, PostHogGeminiDefault, WrappedModels]) {
    if (value instanceof Class) {
      matches += 1
    }
  }
  return matches
}

void [chat, completions, responses, embeddings, audio, transcriptions, asSdkOpenAI, openaiClone]
void [standaloneChat, standaloneCompletions, standaloneResponses, standaloneEmbeddings, standaloneAudio]
void [tracked, plain, trackedStream, azureTracked, response, azureResponse, retrieved, cancelled]
void [embedding, azureEmbedding, transcription, plainTranscription, openaiSubclasses, narrowOpenAI]
void [anthropicMessages, asSdkAnthropic, anthropicPlain, anthropicTracked, anthropicStream, anthropicClone]
void [mineAnthropic.ask(), mineAnthropic.calls, new LoggedMessages(anthropic, posthog).count(), narrowAnthropic]
void [generated, generatedPlain, embedded, interaction, geminiStreams, new MyGemini({ apiKey: 'x', posthog }).calls]
void [new LoggedModels(new GoogleGenAI({ apiKey: 'x' }), posthog).count(), narrowGemini]
void [parsed, retrievedStream, base64Embedding, verboseTranscription, textTranscription, azureWithOptions]
void interactionStream
