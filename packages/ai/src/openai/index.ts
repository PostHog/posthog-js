import { OpenAI as OpenAIOriginal, ClientOptions } from 'openai'
import { PostHog } from 'posthog-node'
import { warnDeprecatedOnce } from '../deprecation'
import { markInstrumented } from '../instrument'
import { WrappedAudio, WrappedChat, WrappedEmbeddings, WrappedResponses } from './wrapped'

interface MonitoringOpenAIConfig extends ClientOptions {
  apiKey: string
  posthog: PostHog
  baseURL?: string
}

/** @deprecated Use wrapOpenAI(new OpenAI(options), { posthog }). */
export class PostHogOpenAI extends OpenAIOriginal {
  declare chat: WrappedChat
  declare responses: WrappedResponses
  declare embeddings: WrappedEmbeddings
  declare audio: WrappedAudio
  readonly #posthog: PostHog

  constructor(config: MonitoringOpenAIConfig) {
    const { posthog, ...openAIConfig } = config
    super(openAIConfig)
    warnDeprecatedOnce('PostHogOpenAI', 'wrapOpenAI(new OpenAI(options), { posthog })')
    // Built before the instance is marked, so each one instruments the SDK resource it replaces.
    this.chat = new WrappedChat(this, posthog)
    this.responses = new WrappedResponses(this, posthog)
    this.embeddings = new WrappedEmbeddings(this, posthog)
    this.audio = new WrappedAudio(this, posthog)
    markInstrumented(this, posthog)
    this.#posthog = posthog
  }

  override withOptions(options: Partial<ClientOptions>): this {
    // The SDK builds the clone with `new this.constructor(...)` from these options, so `posthog` reaches our constructor.
    const withPosthog: Partial<ClientOptions> & { posthog: PostHog } = { ...options, posthog: this.#posthog }
    return super.withOptions(withPosthog)
  }
}

export {
  WrappedAudio,
  WrappedChat,
  WrappedCompletions,
  WrappedEmbeddings,
  WrappedResponses,
  WrappedTranscriptions,
} from './wrapped'
export { wrapOpenAI } from './wrap'
export type { WrapOptions, WrappedOpenAI, OpenAILike } from './types'

/** @deprecated Use wrapOpenAI(new OpenAI(options), { posthog }). */
export default PostHogOpenAI

/** @deprecated Use wrapOpenAI(new OpenAI(options), { posthog }). */
export { PostHogOpenAI as OpenAI }
/** @deprecated Use wrapOpenAI(new AzureOpenAI(options), { posthog }). */
export { default as AzureOpenAI } from './azure'
