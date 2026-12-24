import { PostHogOpenAI } from './legacy'

export {
  PostHogOpenAI,
  WrappedAudio,
  WrappedChat,
  WrappedCompletions,
  WrappedEmbeddings,
  WrappedResponses,
  WrappedTranscriptions,
} from './legacy'
export { wrapOpenAI } from './wrap'
export type { WrapOptions, WrappedOpenAI, OpenAILike } from './types'

/** @deprecated Use wrapOpenAI(new OpenAI(options), { posthog }). */
export default PostHogOpenAI

/** @deprecated Use wrapOpenAI(new OpenAI(options), { posthog }). */
export { PostHogOpenAI as OpenAI } from './legacy'
/** @deprecated Use wrapOpenAI(new AzureOpenAI(options), { posthog }). */
export { PostHogAzureOpenAI as AzureOpenAI } from './legacy'
