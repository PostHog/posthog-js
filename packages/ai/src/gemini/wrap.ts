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
  if (streamShape === 'generator' && !('interactions' in client)) {
    // The deprecated class creates this client itself and its type promises interactions, so older SDKs get a create
    // that fails with the version it needs and records the failed call.
    Object.assign(client, { interactions: { create: requireInteractionsSdk } })
  }
  return instrument<T, Result>(client, (target) => googleGenAITable(target, options, streamShape))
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

async function requireInteractionsSdk(): Promise<never> {
  throw new Error('Gemini Interactions requires @google/genai 2.18.0 or newer')
}

export function wrapGoogleGenAI<T extends GoogleGenAILike>(client: T, options: WrapOptions): WrappedGoogleGenAI<T> {
  return instrumentGoogleGenAI(client, options, { streamShape: 'sdk' })
}
