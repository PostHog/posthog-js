import { AzureOpenAI } from 'openai'
import type { AzureClientOptions } from 'openai/azure'
import { PostHog } from 'posthog-node'
import { warnDeprecatedOnce } from '../deprecation'
import { markInstrumented } from '../instrument'
import type { WrappedOpenAI } from './types'
import { wrapOpenAI } from './wrap'

interface MonitoringOpenAIConfig extends AzureClientOptions {
  apiKey: string
  posthog: PostHog
}

/** @deprecated Use wrapOpenAI(new AzureOpenAI(options), { posthog }). */
export class PostHogAzureOpenAI extends AzureOpenAI {
  declare chat: WrappedOpenAI<AzureOpenAI>['chat']
  declare responses: WrappedOpenAI<AzureOpenAI>['responses']
  declare embeddings: WrappedOpenAI<AzureOpenAI>['embeddings']
  readonly #posthog: PostHog

  constructor(config: MonitoringOpenAIConfig) {
    const { posthog, ...openAIConfig } = config
    super(openAIConfig)
    warnDeprecatedOnce('PostHogAzureOpenAI', 'wrapOpenAI(new AzureOpenAI(options), { posthog })')
    const wrapped = wrapOpenAI(this, { posthog })
    this.chat = wrapped.chat
    this.responses = wrapped.responses
    this.embeddings = wrapped.embeddings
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
