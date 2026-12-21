import { instrument, type InterceptorTable } from '../instrument'
import type { WrapOptions } from '../wrapOptions'
import { messagesCreate } from './messages'
import type { AnthropicLike, WrappedAnthropic } from './types'

function anthropicTable(client: AnthropicLike, options: WrapOptions): InterceptorTable {
  return { 'messages.create': messagesCreate({ posthog: options.posthog, baseURL: () => client.baseURL }) }
}

/**
 * Instruments an existing `Anthropic` client: `messages.create`, and the SDK helpers built on it, capture PostHog AI
 * events. Clients from `withOptions()` stay instrumented.
 */
export function wrapAnthropic<T extends AnthropicLike>(client: T, options: WrapOptions): WrappedAnthropic<T> {
  return instrument<T, WrappedAnthropic<T>>(client, (target) => anthropicTable(target, options), options.posthog)
}
