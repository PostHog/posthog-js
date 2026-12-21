import { instrument, type InterceptorTable } from '../instrument'
import type { WrapOptions } from '../wrapOptions'
import { messagesCreate } from './messages'
import type { AnthropicLike, WrappedAnthropic } from './types'

function anthropicTable(client: AnthropicLike, options: WrapOptions): InterceptorTable {
  return { 'messages.create': messagesCreate({ posthog: options.posthog, baseURL: () => client.baseURL }) }
}

export function wrapAnthropic<T extends AnthropicLike>(client: T, options: WrapOptions): WrappedAnthropic<T> {
  return instrument<T, WrappedAnthropic<T>>(client, (target) => anthropicTable(target, options))
}
