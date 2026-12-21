import { OpenAI as OpenAIOriginal, ClientOptions } from 'openai'
import { PostHog } from 'posthog-node'
import { warnDeprecatedOnce } from '../deprecation'
import type { WrappedOpenAI } from './types'
import { wrapOpenAI } from './wrap'

interface MonitoringOpenAIConfig extends ClientOptions {
  apiKey: string
  posthog: PostHog
  baseURL?: string
}

/** @deprecated Use wrapOpenAI(new OpenAI(options), { posthog }). */
export class PostHogOpenAI extends OpenAIOriginal {
  declare chat: WrappedOpenAI<OpenAIOriginal>['chat']
  declare responses: WrappedOpenAI<OpenAIOriginal>['responses']
  declare embeddings: WrappedOpenAI<OpenAIOriginal>['embeddings']
  declare audio: WrappedOpenAI<OpenAIOriginal>['audio']

  constructor(config: MonitoringOpenAIConfig) {
    const { posthog, ...openAIConfig } = config
    super(openAIConfig)
    warnDeprecatedOnce('PostHogOpenAI', 'wrapOpenAI(new OpenAI(options), { posthog })')
    // Returning the instrumented client keeps `new PostHogOpenAI()` handing out the same object wrapOpenAI would.
    return wrapOpenAI(this, { posthog })
  }
}

/** @deprecated Use WrappedOpenAI<OpenAI>['chat'] from wrapOpenAI. */
export type WrappedChat = WrappedOpenAI<OpenAIOriginal>['chat']
/** @deprecated Use WrappedOpenAI<OpenAI>['chat']['completions'] from wrapOpenAI. */
export type WrappedCompletions = WrappedOpenAI<OpenAIOriginal>['chat']['completions']
/** @deprecated Use WrappedOpenAI<OpenAI>['responses'] from wrapOpenAI. */
export type WrappedResponses = WrappedOpenAI<OpenAIOriginal>['responses']
/** @deprecated Use WrappedOpenAI<OpenAI>['embeddings'] from wrapOpenAI. */
export type WrappedEmbeddings = WrappedOpenAI<OpenAIOriginal>['embeddings']
/** @deprecated Use WrappedOpenAI<OpenAI>['audio'] from wrapOpenAI. */
export type WrappedAudio = WrappedOpenAI<OpenAIOriginal>['audio']
/** @deprecated Use WrappedOpenAI<OpenAI>['audio']['transcriptions'] from wrapOpenAI. */
export type WrappedTranscriptions = WrappedOpenAI<OpenAIOriginal>['audio']['transcriptions']

export { wrapOpenAI } from './wrap'
export type { WrapOptions, WrappedOpenAI, OpenAILike } from './types'

/** @deprecated Use wrapOpenAI(new OpenAI(options), { posthog }). */
export default PostHogOpenAI

/** @deprecated Use wrapOpenAI(new OpenAI(options), { posthog }). */
export { PostHogOpenAI as OpenAI }
/** @deprecated Use wrapOpenAI(new AzureOpenAI(options), { posthog }). */
export { default as AzureOpenAI } from './azure'
