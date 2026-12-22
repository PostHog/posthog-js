import type { PostHog } from 'posthog-node'
import { instrument, type InterceptorTable } from '../instrument'
import type { WrapOptions } from '../wrapOptions'
import { messagesCreate } from './messages'
import type { AnthropicLike, WrappedAnthropic } from './types'

function anthropicTable(client: AnthropicLike, posthog: PostHog): InterceptorTable {
  return { 'messages.create': messagesCreate({ posthog, baseURL: () => client.baseURL }) }
}

/**
 * Instruments an existing `Anthropic` client: `messages.create`, and the SDK helpers built on it, capture PostHog AI
 * events. Clients from `withOptions()` stay instrumented.
 */
export function wrapAnthropic<T extends AnthropicLike>(client: T, { posthog }: WrapOptions): WrappedAnthropic<T> {
  return instrument<T, WrappedAnthropic<T>>(client, (target) => anthropicTable(target, posthog), posthog)
}
