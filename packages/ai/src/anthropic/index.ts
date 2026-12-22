import { PostHogAnthropic } from './legacy'

export { PostHogAnthropic, WrappedMessages } from './legacy'
export { wrapAnthropic } from './wrap'
export type { WrapOptions, WrappedAnthropic, AnthropicLike } from './types'

/** @deprecated Use wrapAnthropic(new Anthropic(options), { posthog }). */
export default PostHogAnthropic

/** @deprecated Use wrapAnthropic(new Anthropic(options), { posthog }). */
export { PostHogAnthropic as Anthropic } from './legacy'
