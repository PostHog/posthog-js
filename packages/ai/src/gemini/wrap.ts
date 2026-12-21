import { instrument, type InterceptorTable } from '../instrument'
import type { WrapOptions } from '../wrapOptions'
import { readGeminiClientInternals } from './apiClient'
import { interactionsCreate } from './interactions'
import { modelsHandlers, type StreamShape } from './models'
import type { GoogleGenAILike, WrappedGoogleGenAI } from './types'

export function instrumentGoogleGenAI<T extends GoogleGenAILike, Result = WrappedGoogleGenAI<T>>(
  client: T,
  options: WrapOptions,
  { streamShape }: { streamShape: StreamShape }
): Result {
  return instrument<T, Result>(client, (target) => googleGenAITable(target, options, streamShape), options.posthog)
}

function googleGenAITable(client: GoogleGenAILike, options: WrapOptions, streamShape: StreamShape): InterceptorTable {
  return {
    ...modelsHandlers({ posthog: options.posthog }, streamShape),
    'interactions.create': interactionsCreate({
      posthog: options.posthog,
      internals: readGeminiClientInternals(client),
    }),
  }
}

/**
 * Instruments an existing `GoogleGenAI` client: `models.generateContent`, `models.generateContentStream`,
 * `models.embedContent` and, on SDKs that have it, `interactions.create` capture PostHog AI events.
 * `generateContentStream` keeps the SDK's `Promise<AsyncGenerator>` shape.
 */
export function wrapGoogleGenAI<T extends GoogleGenAILike>(client: T, options: WrapOptions): WrappedGoogleGenAI<T> {
  return instrumentGoogleGenAI(client, options, { streamShape: 'sdk' })
}
