import type OpenAI from 'openai'
import type { APIPromise } from 'openai'
import type { Stream } from 'openai/streaming'
import type {
  ParsedResponse,
  ResponseRetrieveParamsBase,
  ResponseRetrieveParamsNonStreaming,
  ResponseRetrieveParamsStreaming,
} from 'openai/resources/responses/responses'
import type { ResponseCreateParamsWithTools, ExtractParsedContentFromParams } from 'openai/lib/ResponsesParser'
import type { MonitoringParams } from '../utils'
import type { Base64EmbeddingResponse } from './utils'

export type { WrapOptions } from '../wrapOptions'

// `object`, not a record type, so options typed with an interface compile, as they did on the 8.25.3 Azure class.
export type RequestOptions = object

type ChatCompletion = OpenAI.ChatCompletion
type ChatCompletionChunk = OpenAI.ChatCompletionChunk
type ChatCompletionCreateParamsBase = OpenAI.Chat.Completions.ChatCompletionCreateParams
type ChatCompletionCreateParamsNonStreaming = OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming
type ChatCompletionCreateParamsStreaming = OpenAI.Chat.Completions.ChatCompletionCreateParamsStreaming
type ResponsesCreateParamsBase = OpenAI.Responses.ResponseCreateParams
type ResponsesCreateParamsNonStreaming = OpenAI.Responses.ResponseCreateParamsNonStreaming
type ResponsesCreateParamsStreaming = OpenAI.Responses.ResponseCreateParamsStreaming
type CreateEmbeddingResponse = OpenAI.CreateEmbeddingResponse
type EmbeddingCreateParams = OpenAI.EmbeddingCreateParams

/** The members `wrapOpenAI` needs, so forks and compatible clients type-check. */
export interface OpenAILike {
  chat: { completions: { create: (...args: never[]) => unknown } }
  responses: { create: (...args: never[]) => unknown }
  embeddings: { create: (...args: never[]) => unknown }
  baseURL: string
}

export interface InstrumentedChatCompletions {
  create(
    body: ChatCompletionCreateParamsNonStreaming & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<ChatCompletion>
  create(
    body: ChatCompletionCreateParamsStreaming & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<Stream<ChatCompletionChunk>>
  create(
    body: ChatCompletionCreateParamsBase & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<ChatCompletion | Stream<ChatCompletionChunk>>
}

export interface InstrumentedResponses {
  create(
    body: ResponsesCreateParamsNonStreaming & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<OpenAI.Responses.Response>
  create(
    body: ResponsesCreateParamsStreaming & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<Stream<OpenAI.Responses.ResponseStreamEvent>>
  create(
    body: ResponsesCreateParamsBase & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<OpenAI.Responses.Response | Stream<OpenAI.Responses.ResponseStreamEvent>>

  retrieve(
    responseID: string,
    query?: ResponseRetrieveParamsNonStreaming,
    options?: RequestOptions
  ): APIPromise<OpenAI.Responses.Response>
  retrieve(
    responseID: string,
    query: ResponseRetrieveParamsStreaming,
    options?: RequestOptions
  ): APIPromise<Stream<OpenAI.Responses.ResponseStreamEvent>>
  retrieve(
    responseID: string,
    query?: ResponseRetrieveParamsBase,
    options?: RequestOptions
  ): APIPromise<OpenAI.Responses.Response | Stream<OpenAI.Responses.ResponseStreamEvent>>

  cancel(responseID: string, options?: RequestOptions): APIPromise<OpenAI.Responses.Response>

  parse<Params extends ResponseCreateParamsWithTools, ParsedT = ExtractParsedContentFromParams<Params>>(
    body: Params & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<ParsedResponse<ParsedT>>
}

export interface InstrumentedEmbeddings {
  // openai 7.5+ types base64 embeddings as strings
  create(
    body: EmbeddingCreateParams & { encoding_format: 'base64' } & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<Base64EmbeddingResponse>
  create(body: EmbeddingCreateParams & MonitoringParams, options?: RequestOptions): APIPromise<CreateEmbeddingResponse>
}

export interface InstrumentedTranscriptions {
  create(
    body: OpenAI.Audio.Transcriptions.TranscriptionCreateParamsNonStreaming<'json' | undefined> & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<OpenAI.Audio.Transcriptions.Transcription>
  create(
    body: OpenAI.Audio.Transcriptions.TranscriptionCreateParamsNonStreaming<'verbose_json'> & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<OpenAI.Audio.Transcriptions.TranscriptionVerbose>
  create(
    body: OpenAI.Audio.Transcriptions.TranscriptionCreateParamsNonStreaming<'srt' | 'vtt' | 'text'> & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<string>
  create(
    body: OpenAI.Audio.Transcriptions.TranscriptionCreateParamsNonStreaming,
    options?: RequestOptions
  ): APIPromise<OpenAI.Audio.Transcriptions.Transcription>
  create(
    body: OpenAI.Audio.Transcriptions.TranscriptionCreateParamsStreaming & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<Stream<OpenAI.Audio.Transcriptions.TranscriptionStreamEvent>>
  create(
    body: OpenAI.Audio.Transcriptions.TranscriptionCreateParamsStreaming & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<
    | OpenAI.Audio.Transcriptions.TranscriptionCreateResponse
    | string
    | Stream<OpenAI.Audio.Transcriptions.TranscriptionStreamEvent>
  >
  create(
    body: OpenAI.Audio.Transcriptions.TranscriptionCreateParams & MonitoringParams,
    options?: RequestOptions
  ): APIPromise<
    | OpenAI.Audio.Transcriptions.TranscriptionCreateResponse
    | string
    | Stream<OpenAI.Audio.Transcriptions.TranscriptionStreamEvent>
  >
}

// Instrumented members come first so their overloads resolve before the SDK's, which some of them correct (e.g. base64 embeddings on openai 6).
/**
 * The client type `wrapOpenAI` returns: `T` with `posthog*` fields accepted on the instrumented methods. Azure clients
 * have no instrumented `audio`.
 */
export type WrappedOpenAI<T> = {
  chat: { completions: InstrumentedChatCompletions }
  responses: InstrumentedResponses
  embeddings: InstrumentedEmbeddings
} & ('apiVersion' extends keyof T ? unknown : { audio: { transcriptions: InstrumentedTranscriptions } }) &
  T
