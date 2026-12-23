import type { PostHog } from 'posthog-node'
import { instrument, type InterceptorTable } from '../instrument'
import type { WrapOptions } from '../wrapOptions'
import { chatCompletionsCreate } from './handlers/chat'
import type { OpenAIHandlerContext } from './handlers/context'
import { embeddingsCreate } from './handlers/embeddings'
import { responsesHandlers } from './handlers/responses'
import { transcriptionsCreate } from './handlers/transcriptions'
import type { OpenAICompatibleProvider } from './telemetry'
import type { OpenAILike, WrappedOpenAI } from './types'

// Exists for src/openai/legacy.ts; remove with it.
export interface OpenAIInstrumentationOverrides {
  provider?: OpenAICompatibleProvider
  audio?: boolean
}

/** Instrumentations with different overrides capture differently, so each set of overrides is its own variant. */
function overridesVariant({ provider, audio }: OpenAIInstrumentationOverrides): string | undefined {
  return provider === undefined && audio === undefined ? undefined : `provider=${provider},audio=${audio}`
}

function openAITable(
  client: OpenAILike,
  posthog: PostHog,
  { provider, audio }: OpenAIInstrumentationOverrides
): InterceptorTable {
  const context: OpenAIHandlerContext = {
    posthog,
    provider: provider ?? ('apiVersion' in client ? 'azure' : 'openai'),
    baseURL: () => client.baseURL,
  }
  // Azure is not covered for transcriptions: adding it would start billing existing users for new events.
  const capturesAudio = audio ?? context.provider === 'openai'
  return {
    'chat.completions.create': chatCompletionsCreate(context),
    ...responsesHandlers(context),
    'embeddings.create': embeddingsCreate(context),
    ...(capturesAudio ? { 'audio.transcriptions.create': transcriptionsCreate(context) } : {}),
  }
}

export function instrumentOpenAI<T extends OpenAILike>(
  client: T,
  { posthog }: WrapOptions,
  { provider, audio }: OpenAIInstrumentationOverrides = {}
): WrappedOpenAI<T> {
  const overrides: OpenAIInstrumentationOverrides = { provider, audio }
  return instrument<T, WrappedOpenAI<T>>(
    client,
    (target) => openAITable(target, posthog, overrides),
    posthog,
    overridesVariant(overrides)
  )
}

/**
 * Instruments an existing `OpenAI` or `AzureOpenAI` client: chat completions, responses, embeddings and (OpenAI only)
 * audio transcriptions capture PostHog AI events. Clients from `withOptions()` stay instrumented.
 */
export function wrapOpenAI<T extends OpenAILike>(client: T, options: WrapOptions): WrappedOpenAI<T> {
  return instrumentOpenAI(client, options)
}
