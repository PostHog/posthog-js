import { OpenAI as OpenAIOriginal } from 'openai'
import type { APIPromise } from 'openai'
import type { ExtractParsedContentFromParams, ResponseCreateParamsWithTools } from 'openai/lib/ResponsesParser'
import type {
  ParsedResponse,
  ResponseRetrieveParamsBase,
  ResponseRetrieveParamsNonStreaming,
  ResponseRetrieveParamsStreaming,
} from 'openai/resources/responses/responses'
import type { Stream } from 'openai/streaming'
import type { PostHog } from 'posthog-node'
import { createForwarder } from '../instrument'
import type { MonitoringParams } from '../utils'
import type {
  InstrumentedChatCompletions,
  InstrumentedEmbeddings,
  InstrumentedResponses,
  InstrumentedTranscriptions,
  RequestOptions,
} from './types'
import type { Base64EmbeddingResponse } from './utils'
import { wrapOpenAI } from './wrap'

type ChatCompletion = OpenAIOriginal.ChatCompletion
type ChatCompletionChunk = OpenAIOriginal.ChatCompletionChunk
type ChatCompletionCreateParams = OpenAIOriginal.Chat.Completions.ChatCompletionCreateParams
type ChatCompletionCreateParamsNonStreaming = OpenAIOriginal.Chat.Completions.ChatCompletionCreateParamsNonStreaming
type ChatCompletionCreateParamsStreaming = OpenAIOriginal.Chat.Completions.ChatCompletionCreateParamsStreaming
type Response = OpenAIOriginal.Responses.Response
type ResponseStreamEvent = OpenAIOriginal.Responses.ResponseStreamEvent
type ResponseCreateParams = OpenAIOriginal.Responses.ResponseCreateParams
type ResponseCreateParamsNonStreaming = OpenAIOriginal.Responses.ResponseCreateParamsNonStreaming
type ResponseCreateParamsStreaming = OpenAIOriginal.Responses.ResponseCreateParamsStreaming
type EmbeddingCreateParams = OpenAIOriginal.EmbeddingCreateParams
type CreateEmbeddingResponse = OpenAIOriginal.CreateEmbeddingResponse
type TranscriptionCreateParams<Format extends OpenAIOriginal.Audio.AudioResponseFormat | undefined> =
  OpenAIOriginal.Audio.Transcriptions.TranscriptionCreateParamsNonStreaming<Format>
type TranscriptionCreateParamsStreaming = OpenAIOriginal.Audio.Transcriptions.TranscriptionCreateParamsStreaming
type TranscriptionCreateResult = APIPromise<
  | OpenAIOriginal.Audio.Transcriptions.TranscriptionCreateResponse
  | string
  | Stream<OpenAIOriginal.Audio.Transcriptions.TranscriptionStreamEvent>
>

const completionsTargets = createForwarder<WrappedCompletions, InstrumentedChatCompletions>()
const responsesTargets = createForwarder<WrappedResponses, InstrumentedResponses>()
const embeddingsTargets = createForwarder<WrappedEmbeddings, InstrumentedEmbeddings>()
const transcriptionsTargets = createForwarder<WrappedTranscriptions, InstrumentedTranscriptions>()

/** @deprecated Use wrapOpenAI(client, { posthog }).chat. */
export class WrappedChat extends OpenAIOriginal.Chat {
  declare completions: WrappedCompletions

  constructor(parentClient: OpenAIOriginal, phClient: PostHog) {
    super(parentClient)
    this.completions = new WrappedCompletions(parentClient, phClient)
  }
}

/** @deprecated Use wrapOpenAI(client, { posthog }).chat.completions. */
export class WrappedCompletions extends OpenAIOriginal.Chat.Completions {
  constructor(client: OpenAIOriginal, phClient: PostHog) {
    super(client)
    completionsTargets.register(this, wrapOpenAI(client, { posthog: phClient }).chat.completions)
  }

  override create(
    body: ChatCompletionCreateParamsNonStreaming & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<ChatCompletion>
  override create(
    body: ChatCompletionCreateParamsStreaming & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<Stream<ChatCompletionChunk>>
  override create(
    body: ChatCompletionCreateParams & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<ChatCompletion | Stream<ChatCompletionChunk>>
  override create(
    body: ChatCompletionCreateParams & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<ChatCompletion | Stream<ChatCompletionChunk>> {
    return completionsTargets.target(this).create(body, options)
  }
}

/** @deprecated Use wrapOpenAI(client, { posthog }).responses. */
export class WrappedResponses extends OpenAIOriginal.Responses {
  constructor(client: OpenAIOriginal, phClient: PostHog) {
    super(client)
    responsesTargets.register(this, wrapOpenAI(client, { posthog: phClient }).responses)
  }

  override create(
    body: ResponseCreateParamsNonStreaming & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<Response>
  override create(
    body: ResponseCreateParamsStreaming & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<Stream<ResponseStreamEvent>>
  override create(
    body: ResponseCreateParams & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<Response | Stream<ResponseStreamEvent>>
  override create(
    body: ResponseCreateParams & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<Response | Stream<ResponseStreamEvent>> {
    return responsesTargets.target(this).create(body, options)
  }

  override retrieve(
    responseID: string,
    query?: ResponseRetrieveParamsNonStreaming,
    options?: RequestOptions
  ): APIPromise<Response>
  override retrieve(
    responseID: string,
    query: ResponseRetrieveParamsStreaming,
    options?: RequestOptions
  ): APIPromise<Stream<ResponseStreamEvent>>
  override retrieve(
    responseID: string,
    query?: ResponseRetrieveParamsBase,
    options?: RequestOptions
  ): APIPromise<Response | Stream<ResponseStreamEvent>>
  override retrieve(
    responseID: string,
    query?: ResponseRetrieveParamsBase,
    options?: RequestOptions
  ): APIPromise<Response | Stream<ResponseStreamEvent>> {
    return responsesTargets.target(this).retrieve(responseID, query, options)
  }

  override cancel(responseID: string, options?: RequestOptions): APIPromise<Response> {
    return responsesTargets.target(this).cancel(responseID, options)
  }

  override parse<Params extends ResponseCreateParamsWithTools, ParsedT = ExtractParsedContentFromParams<Params>>(
    body: Params & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<ParsedResponse<ParsedT>> {
    return responsesTargets.target(this).parse<Params, ParsedT>(body, options)
  }
}

/** @deprecated Use wrapOpenAI(client, { posthog }).embeddings. */
export class WrappedEmbeddings extends OpenAIOriginal.Embeddings {
  constructor(client: OpenAIOriginal, phClient: PostHog) {
    super(client)
    embeddingsTargets.register(this, wrapOpenAI(client, { posthog: phClient }).embeddings)
  }

  override create(
    body: EmbeddingCreateParams & { encoding_format: 'base64' } & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<Base64EmbeddingResponse>
  override create(
    body: EmbeddingCreateParams & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<CreateEmbeddingResponse>
  override create(
    body: EmbeddingCreateParams & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<CreateEmbeddingResponse | Base64EmbeddingResponse> {
    return embeddingsTargets.target(this).create(body, options)
  }
}

/** @deprecated Use wrapOpenAI(client, { posthog }).audio. */
export class WrappedAudio extends OpenAIOriginal.Audio {
  declare transcriptions: WrappedTranscriptions

  constructor(parentClient: OpenAIOriginal, phClient: PostHog) {
    super(parentClient)
    this.transcriptions = new WrappedTranscriptions(parentClient, phClient)
  }
}

/** @deprecated Use wrapOpenAI(client, { posthog }).audio.transcriptions. */
export class WrappedTranscriptions extends OpenAIOriginal.Audio.Transcriptions {
  constructor(client: OpenAIOriginal, phClient: PostHog) {
    super(client)
    transcriptionsTargets.register(this, wrapOpenAI(client, { posthog: phClient }).audio.transcriptions)
  }

  override create(
    body: TranscriptionCreateParams<'json' | undefined> & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<OpenAIOriginal.Audio.Transcriptions.Transcription>
  override create(
    body: TranscriptionCreateParams<'verbose_json'> & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<OpenAIOriginal.Audio.Transcriptions.TranscriptionVerbose>
  override create(
    body: TranscriptionCreateParams<'srt' | 'vtt' | 'text'> & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<string>
  override create(
    body: OpenAIOriginal.Audio.Transcriptions.TranscriptionCreateParamsNonStreaming,
    options?: RequestOptions
  ): APIPromise<OpenAIOriginal.Audio.Transcriptions.Transcription>
  override create(
    body: TranscriptionCreateParamsStreaming & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<Stream<OpenAIOriginal.Audio.Transcriptions.TranscriptionStreamEvent>>
  override create(
    body: TranscriptionCreateParamsStreaming & MonitoringParams,
    options?: RequestOptions
  ): TranscriptionCreateResult
  override create(
    body: OpenAIOriginal.Audio.Transcriptions.TranscriptionCreateParams & MonitoringParams,
    options?: RequestOptions
  ): TranscriptionCreateResult
  override create(
    body: OpenAIOriginal.Audio.Transcriptions.TranscriptionCreateParams & MonitoringParams,
    options?: RequestOptions
  ): TranscriptionCreateResult {
    return transcriptionsTargets.target(this).create(body, options)
  }
}
