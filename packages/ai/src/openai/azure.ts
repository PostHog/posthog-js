import { AzureOpenAI } from 'openai'
import type { AzureClientOptions } from 'openai/azure'
import { PostHog } from 'posthog-node'
import { warnDeprecatedOnce } from '../deprecation'
import { markInstrumented } from '../instrument'
import { WrappedChat, WrappedEmbeddings, WrappedResponses } from './wrapped'

interface MonitoringOpenAIConfig extends AzureClientOptions {
  apiKey: string
  posthog: PostHog
}

/** @deprecated Use wrapOpenAI(new AzureOpenAI(options), { posthog }). */
export class PostHogAzureOpenAI extends AzureOpenAI {
  declare chat: WrappedChat
  declare responses: WrappedResponses
  declare embeddings: WrappedEmbeddings
  readonly #posthog: PostHog

  constructor(config: MonitoringOpenAIConfig) {
    const { posthog, ...openAIConfig } = config
    super(openAIConfig)
    warnDeprecatedOnce('PostHogAzureOpenAI', 'wrapOpenAI(new AzureOpenAI(options), { posthog })')
    // Built before the instance is marked, so each one instruments the SDK resource it replaces.
    this.chat = new WrappedChat(this, posthog)
    this.responses = new WrappedResponses(this, posthog)
    this.embeddings = new WrappedEmbeddings(this, posthog)
    markInstrumented(this, posthog)
    this.#posthog = posthog
  }

  override withOptions(options: Partial<AzureClientOptions>): this {
    // The SDK builds the clone with `new this.constructor(...)` from these options, so `posthog` reaches our constructor.
    const withPosthog: Partial<AzureClientOptions> & { posthog: PostHog } = { ...options, posthog: this.#posthog }
    return super.withOptions(withPosthog)
  }
}

/** @deprecated Use wrapOpenAI(new AzureOpenAI(options), { posthog }). */
export default PostHogAzureOpenAI

/** @deprecated Use wrapOpenAI(new AzureOpenAI(options), { posthog }). */
export { PostHogAzureOpenAI as OpenAI }
