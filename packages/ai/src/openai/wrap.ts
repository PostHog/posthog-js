import { instrument, type InterceptorTable } from '../instrument'
import type { WrapOptions } from '../wrapOptions'
import { chatCompletionsCreate } from './handlers/chat'
import type { OpenAIHandlerContext } from './handlers/context'
import { embeddingsCreate } from './handlers/embeddings'
import { responsesHandlers } from './handlers/responses'
import { transcriptionsCreate } from './handlers/transcriptions'
import type { OpenAILike, WrappedOpenAI } from './types'

function openAITable(client: OpenAILike, options: WrapOptions): InterceptorTable {
  const context: OpenAIHandlerContext = {
    posthog: options.posthog,
    provider: 'apiVersion' in client ? 'azure' : 'openai',
    baseURL: () => client.baseURL,
  }
  return {
    'chat.completions.create': chatCompletionsCreate(context),
    ...responsesHandlers(context),
    'embeddings.create': embeddingsCreate(context),
    // Azure is not covered for transcriptions: adding it would start billing existing users for new events.
    ...(context.provider === 'openai' ? { 'audio.transcriptions.create': transcriptionsCreate(context) } : {}),
  }
}

export function wrapOpenAI<T extends OpenAILike>(client: T, options: WrapOptions): WrappedOpenAI<T> {
  return instrument<T, WrappedOpenAI<T>>(client, (target) => openAITable(target, options))
}
