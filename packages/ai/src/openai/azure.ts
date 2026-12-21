import { AzureOpenAI } from 'openai'
import type { AzureClientOptions } from 'openai/azure'
import { PostHog } from 'posthog-node'
import { warnDeprecatedOnce } from '../deprecation'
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

  constructor(config: MonitoringOpenAIConfig) {
    const { posthog, ...openAIConfig } = config
    super(openAIConfig)
    warnDeprecatedOnce('PostHogAzureOpenAI', 'wrapOpenAI(new AzureOpenAI(options), { posthog })')
    // Returning the instrumented client keeps `new PostHogAzureOpenAI()` handing out the same object wrapOpenAI would.
    return wrapOpenAI(this, { posthog })
  }
}

/** @deprecated Use wrapOpenAI(new AzureOpenAI(options), { posthog }). */
export default PostHogAzureOpenAI

/** @deprecated Use wrapOpenAI(new AzureOpenAI(options), { posthog }). */
export { PostHogAzureOpenAI as OpenAI }
