import type { PostHog } from 'posthog-node'
import { instrument, type InterceptorTable } from '../instrument'
import type { WrapOptions } from '../wrapOptions'
import { readGeminiClientInternals } from './apiClient'
import { interactionsCreate } from './interactions'
import { modelsHandlers, type StreamShape } from './models'
import type { GoogleGenAILike, WrappedGoogleGenAI } from './types'

/**
 * The stream shape is the instrumentation's variant, so the deprecated generator shape and the SDK's promise shape
 * never share a proxy. The `streamShape` option exists for src/gemini/legacy.ts; remove it with it.
 */
export function instrumentGoogleGenAI<T extends GoogleGenAILike, Result = WrappedGoogleGenAI<T>>(
  client: T,
  { posthog }: WrapOptions,
  { streamShape }: { streamShape: StreamShape }
): Result {
  return instrument<T, Result>(client, (target) => googleGenAITable(target, posthog, streamShape), posthog, streamShape)
}

function googleGenAITable(client: GoogleGenAILike, posthog: PostHog, streamShape: StreamShape): InterceptorTable {
  return {
    ...modelsHandlers({ posthog }, streamShape),
    'interactions.create': interactionsCreate({ posthog, internals: readGeminiClientInternals(client) }),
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
