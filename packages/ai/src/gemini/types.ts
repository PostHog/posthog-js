import type {
  EmbedContentParameters,
  EmbedContentResponse,
  GenerateContentParameters,
  GenerateContentResponse,
  GoogleGenAI,
} from '@google/genai'
import type { MonitoringParams } from '../utils'

export type { WrapOptions } from '../wrapOptions'

type Create = GoogleGenAI['interactions']['create']
export type CreateParams = Parameters<Create>[0]
export type ForegroundParams = CreateParams & { model: string; agent?: never; background?: false }
export type CreateOptions = Parameters<Create>[1]
export type CreateResult = Awaited<ReturnType<Create>>
export type Interaction = Exclude<CreateResult, AsyncIterable<unknown>>
type InteractionStream = Extract<CreateResult, AsyncIterable<unknown>>
export type InteractionEvent = InteractionStream extends AsyncIterable<infer Event> ? Event : never
export type InstrumentedInteractionStream = ReadableStream<InteractionEvent> & AsyncIterable<InteractionEvent>

/** The members `wrapGoogleGenAI` needs, so forks and compatible clients type-check. */
export interface GoogleGenAILike {
  models: {
    generateContent: (...args: never[]) => unknown
    generateContentStream: (...args: never[]) => unknown
    embedContent: (...args: never[]) => unknown
  }
}

export interface InstrumentedModels {
  generateContent(params: GenerateContentParameters & MonitoringParams): Promise<GenerateContentResponse>
  generateContentStream(
    params: GenerateContentParameters & MonitoringParams
  ): Promise<AsyncGenerator<GenerateContentResponse, void, unknown>>
  embedContent(params: EmbedContentParameters & MonitoringParams): Promise<EmbedContentResponse>
}

export interface LegacyInstrumentedModels extends Omit<InstrumentedModels, 'generateContentStream'> {
  generateContentStream(
    params: GenerateContentParameters & MonitoringParams
  ): AsyncGenerator<GenerateContentResponse, void, unknown>
}

export interface InstrumentedInteractions {
  create(
    params: ForegroundParams & MonitoringParams & { stream: true },
    options?: CreateOptions
  ): Promise<InstrumentedInteractionStream>
  create(
    params: ForegroundParams & MonitoringParams & { stream?: false },
    options?: CreateOptions
  ): Promise<Interaction>
  create(
    params: ForegroundParams & MonitoringParams,
    options?: CreateOptions
  ): Promise<Interaction | InstrumentedInteractionStream>
}

/**
 * The client type `wrapGoogleGenAI` returns: `T` with `posthog*` fields accepted on the instrumented `models` methods
 * and, when `T` has it, `interactions.create`. `generateContentStream` returns `Promise<AsyncGenerator>`.
 */
export type WrappedGoogleGenAI<T> = { models: InstrumentedModels } & ('interactions' extends keyof T
  ? { interactions: InstrumentedInteractions }
  : unknown) &
  T
