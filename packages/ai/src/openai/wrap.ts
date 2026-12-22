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

const overrideKeys = new WeakMap<object, Map<string, symbol>>()

/** Instrumentations with different overrides capture differently, so they never share a proxy. */
function instrumentationKey(posthog: object, { provider, audio }: OpenAIInstrumentationOverrides): object | symbol {
  if (provider === undefined && audio === undefined) {
    return posthog
  }
  let keys = overrideKeys.get(posthog)
  if (keys === undefined) {
    keys = new Map()
    overrideKeys.set(posthog, keys)
  }
  const name = `${provider}:${audio}`
  let key = keys.get(name)
  if (key === undefined) {
    key = Symbol(`openai ${name}`)
    keys.set(name, key)
  }
  return key
}

function openAITable(
  client: OpenAILike,
  options: WrapOptions,
  overrides: OpenAIInstrumentationOverrides
): InterceptorTable {
  const context: OpenAIHandlerContext = {
    posthog: options.posthog,
    provider: overrides.provider ?? ('apiVersion' in client ? 'azure' : 'openai'),
    baseURL: () => client.baseURL,
  }
  // Azure is not covered for transcriptions: adding it would start billing existing users for new events.
  const audio = overrides.audio ?? context.provider === 'openai'
  return {
    'chat.completions.create': chatCompletionsCreate(context),
    ...responsesHandlers(context),
    'embeddings.create': embeddingsCreate(context),
    ...(audio ? { 'audio.transcriptions.create': transcriptionsCreate(context) } : {}),
  }
}

export function instrumentOpenAI<T extends OpenAILike>(
  client: T,
  options: WrapOptions,
  overrides: OpenAIInstrumentationOverrides = {}
): WrappedOpenAI<T> {
  return instrument<T, WrappedOpenAI<T>>(
    client,
    (target) => openAITable(target, options, overrides),
    instrumentationKey(options.posthog, overrides)
  )
}

/**
 * Instruments an existing `OpenAI` or `AzureOpenAI` client: chat completions, responses, embeddings and (OpenAI only)
 * audio transcriptions capture PostHog AI events. Clients from `withOptions()` stay instrumented.
 */
export function wrapOpenAI<T extends OpenAILike>(client: T, options: WrapOptions): WrappedOpenAI<T> {
  return instrumentOpenAI(client, options)
}
