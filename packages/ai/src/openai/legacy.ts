/**
 * The deprecated `@posthog/ai/openai` surface kept from 8.25.3: `PostHogOpenAI`, `PostHogAzureOpenAI` and the
 * `Wrapped*` resource classes. All of it goes away in the next major; `wrapOpenAI` replaces it.
 *
 * Remove these internal bridges with it:
 * - `markInstrumented` and its `raw` argument, in src/instrument.ts
 * - `createForwarder` and the `RAW_RESOURCE` unwrap, in src/instrument.ts
 * - the `variant` argument of `instrument`, in src/instrument.ts (shared with src/gemini/legacy.ts)
 * - the `responses.parse` reentrancy flag (`PARSE_STARTING` and its helpers), in src/openai/handlers/responses.ts
 * - the `{ provider, audio }` overrides of `instrumentOpenAI` and `overridesVariant`, in src/openai/wrap.ts
 * - `warnDeprecatedOnce`, in src/deprecation.ts (shared with src/anthropic/legacy.ts and src/gemini/legacy.ts)
 */
import { AzureOpenAI, OpenAI as OpenAIOriginal, type ClientOptions } from 'openai'
import type { APIPromise } from 'openai'
import type { AzureClientOptions } from 'openai/azure'
import type { ExtractParsedContentFromParams, ResponseCreateParamsWithTools } from 'openai/lib/ResponsesParser'
import type {
  ParsedResponse,
  ResponseRetrieveParamsBase,
  ResponseRetrieveParamsNonStreaming,
  ResponseRetrieveParamsStreaming,
} from 'openai/resources/responses/responses'
import type { Stream } from 'openai/streaming'
import type { PostHog } from 'posthog-node'
import { warnDeprecatedOnce } from '../deprecation'
import { createForwarder, markInstrumented, posthogFromOptions } from '../instrument'
import type { MonitoringParams } from '../utils'
import type {
  InstrumentedChatCompletions,
  InstrumentedEmbeddings,
  InstrumentedResponses,
  InstrumentedTranscriptions,
  RequestOptions,
} from './types'
import type { Base64EmbeddingResponse } from './utils'
import { instrumentOpenAI, wrapOpenAI, type OpenAIInstrumentationOverrides } from './wrap'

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

// On 8.25.3 these classes always reported `openai` and captured transcriptions, whatever client they were given.
const SHIM_INSTRUMENTATION: OpenAIInstrumentationOverrides = { provider: 'openai', audio: true }

const completionsTargets = createForwarder<WrappedCompletions, InstrumentedChatCompletions>()
const responsesTargets = createForwarder<WrappedResponses, InstrumentedResponses>()
const embeddingsTargets = createForwarder<WrappedEmbeddings, InstrumentedEmbeddings>()
const transcriptionsTargets = createForwarder<WrappedTranscriptions, InstrumentedTranscriptions>()

/** @deprecated Use wrapOpenAI(new OpenAI(options), { posthog }).chat. */
export class WrappedChat extends OpenAIOriginal.Chat {
  declare completions: WrappedCompletions

  constructor(parentClient: OpenAIOriginal, phClient: PostHog) {
    super(parentClient)
    this.completions = new WrappedCompletions(parentClient, phClient)
  }
}

/** @deprecated Use wrapOpenAI(new OpenAI(options), { posthog }).chat.completions. */
export class WrappedCompletions extends OpenAIOriginal.Chat.Completions {
  constructor(client: OpenAIOriginal, phClient: PostHog) {
    super(client)
    completionsTargets.register(
      this,
      instrumentOpenAI(client, { posthog: phClient }, SHIM_INSTRUMENTATION).chat.completions
    )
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

/** @deprecated Use wrapOpenAI(new OpenAI(options), { posthog }).responses. */
export class WrappedResponses extends OpenAIOriginal.Responses {
  constructor(client: OpenAIOriginal, phClient: PostHog) {
    super(client)
    responsesTargets.register(this, instrumentOpenAI(client, { posthog: phClient }, SHIM_INSTRUMENTATION).responses)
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

/** @deprecated Use wrapOpenAI(new OpenAI(options), { posthog }).embeddings. */
export class WrappedEmbeddings extends OpenAIOriginal.Embeddings {
  constructor(client: OpenAIOriginal, phClient: PostHog) {
    super(client)
    embeddingsTargets.register(this, instrumentOpenAI(client, { posthog: phClient }, SHIM_INSTRUMENTATION).embeddings)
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

/** @deprecated Use wrapOpenAI(new OpenAI(options), { posthog }).audio. */
export class WrappedAudio extends OpenAIOriginal.Audio {
  declare transcriptions: WrappedTranscriptions

  constructor(parentClient: OpenAIOriginal, phClient: PostHog) {
    super(parentClient)
    this.transcriptions = new WrappedTranscriptions(parentClient, phClient)
  }
}

/** @deprecated Use wrapOpenAI(new OpenAI(options), { posthog }).audio.transcriptions. */
export class WrappedTranscriptions extends OpenAIOriginal.Audio.Transcriptions {
  constructor(client: OpenAIOriginal, phClient: PostHog) {
    super(client)
    transcriptionsTargets.register(
      this,
      instrumentOpenAI(client, { posthog: phClient }, SHIM_INSTRUMENTATION).audio.transcriptions
    )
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

interface MonitoringOpenAIConfig extends ClientOptions {
  apiKey: string
  posthog: PostHog
  baseURL?: string
}

/** @deprecated Use wrapOpenAI(new OpenAI(options), { posthog }). */
export class PostHogOpenAI extends OpenAIOriginal {
  declare chat: WrappedChat
  declare responses: WrappedResponses
  declare embeddings: WrappedEmbeddings
  declare audio: WrappedAudio
  readonly #posthog: PostHog

  constructor(config: MonitoringOpenAIConfig) {
    const { posthog, ...openAIConfig } = config
    super(openAIConfig)
    warnDeprecatedOnce('PostHogOpenAI', 'wrapOpenAI(new OpenAI(options), { posthog })')
    // Built before the instance is marked, so each one instruments the SDK resource it replaces.
    this.chat = new WrappedChat(this, posthog)
    this.responses = new WrappedResponses(this, posthog)
    this.embeddings = new WrappedEmbeddings(this, posthog)
    this.audio = new WrappedAudio(this, posthog)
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

interface MonitoringAzureOpenAIConfig extends AzureClientOptions {
  apiKey: string
  posthog: PostHog
}

/** @deprecated Use wrapOpenAI(new AzureOpenAI(options), { posthog }). */
export class PostHogAzureOpenAI extends AzureOpenAI {
  declare chat: WrappedChat
  declare responses: WrappedResponses
  declare embeddings: WrappedEmbeddings
  readonly #posthog: PostHog

  constructor(config: MonitoringAzureOpenAIConfig) {
    const { posthog, ...openAIConfig } = config
    super(openAIConfig)
    warnDeprecatedOnce('PostHogAzureOpenAI', 'wrapOpenAI(new AzureOpenAI(options), { posthog })')
    // The wrapper's resources rather than the Wrapped* classes, so events keep reporting `azure` and transcriptions
    // stay uncaptured, as on 8.25.3.
    const wrapped = wrapOpenAI(this, { posthog })
    this.chat = wrapped.chat
    this.responses = wrapped.responses
    this.embeddings = wrapped.embeddings
    markInstrumented(this, posthog)
    this.#posthog = posthog
  }

  override withOptions(options: Partial<AzureClientOptions>): this {
    // The caller's client wins, as on 8.25.3 where `withOptions` carried it; the SDK passes these options to our constructor.
    const withPosthog: Partial<AzureClientOptions> & { posthog: PostHog } = {
      ...options,
      posthog: posthogFromOptions(options) ?? this.#posthog,
    }
    return super.withOptions(withPosthog)
  }
}
