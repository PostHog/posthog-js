import { OpenAI as OpenAIOriginal, ClientOptions } from 'openai'
import { PostHog } from 'posthog-node'
import { warnDeprecatedOnce } from '../deprecation'
import { markInstrumented } from '../instrument'
import type {
  InstrumentedChatCompletions,
  InstrumentedEmbeddings,
  InstrumentedResponses,
  InstrumentedTranscriptions,
  WrappedOpenAI,
} from './types'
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
  readonly #posthog: PostHog

  constructor(config: MonitoringOpenAIConfig) {
    const { posthog, ...openAIConfig } = config
    super(openAIConfig)
    warnDeprecatedOnce('PostHogOpenAI', 'wrapOpenAI(new OpenAI(options), { posthog })')
    const wrapped = wrapOpenAI(this, { posthog })
    this.chat = wrapped.chat
    this.responses = wrapped.responses
    this.embeddings = wrapped.embeddings
    this.audio = wrapped.audio
    markInstrumented(this, posthog)
    this.#posthog = posthog
  }

  override withOptions(options: Partial<ClientOptions>): this {
    // The SDK builds the clone with `new this.constructor(...)` from these options, so `posthog` reaches our constructor.
    const withPosthog: Partial<ClientOptions> & { posthog: PostHog } = { ...options, posthog: this.#posthog }
    return super.withOptions(withPosthog)
  }
}

/** @deprecated Use wrapOpenAI(client, { posthog }).chat. */
export class WrappedChat extends OpenAIOriginal.Chat {
  declare completions: WrappedCompletions

  constructor(parentClient: OpenAIOriginal, phClient: PostHog) {
    super(parentClient)
    this.completions = new WrappedCompletions(parentClient, phClient)
  }
}

/** @deprecated Use wrapOpenAI(client, { posthog }).chat.completions. */
export class WrappedCompletions extends OpenAIOriginal.Chat.Completions {
  declare create: InstrumentedChatCompletions['create']

  constructor(client: OpenAIOriginal, phClient: PostHog) {
    super(client)
    this.create = wrapOpenAI(client, { posthog: phClient }).chat.completions.create
  }
}

/** @deprecated Use wrapOpenAI(client, { posthog }).responses. */
export class WrappedResponses extends OpenAIOriginal.Responses {
  declare create: InstrumentedResponses['create']
  declare retrieve: InstrumentedResponses['retrieve']
  declare cancel: InstrumentedResponses['cancel']
  declare parse: InstrumentedResponses['parse']

  constructor(client: OpenAIOriginal, phClient: PostHog) {
    super(client)
    const instrumented = wrapOpenAI(client, { posthog: phClient }).responses
    this.create = instrumented.create
    this.retrieve = instrumented.retrieve
    this.cancel = instrumented.cancel
    this.parse = instrumented.parse
  }
}

/** @deprecated Use wrapOpenAI(client, { posthog }).embeddings. */
export class WrappedEmbeddings extends OpenAIOriginal.Embeddings {
  declare create: InstrumentedEmbeddings['create']

  constructor(client: OpenAIOriginal, phClient: PostHog) {
    super(client)
    this.create = wrapOpenAI(client, { posthog: phClient }).embeddings.create
  }
}

/** @deprecated Use wrapOpenAI(client, { posthog }).audio. */
export class WrappedAudio extends OpenAIOriginal.Audio {
  declare transcriptions: WrappedTranscriptions

  constructor(parentClient: OpenAIOriginal, phClient: PostHog) {
    super(parentClient)
    this.transcriptions = new WrappedTranscriptions(parentClient, phClient)
  }
}

/** @deprecated Use wrapOpenAI(client, { posthog }).audio.transcriptions. */
export class WrappedTranscriptions extends OpenAIOriginal.Audio.Transcriptions {
  declare create: InstrumentedTranscriptions['create']

  constructor(client: OpenAIOriginal, phClient: PostHog) {
    super(client)
    this.create = wrapOpenAI(client, { posthog: phClient }).audio.transcriptions.create
  }
}

export { wrapOpenAI } from './wrap'
export type { WrapOptions, WrappedOpenAI, OpenAILike } from './types'

/** @deprecated Use wrapOpenAI(new OpenAI(options), { posthog }). */
export default PostHogOpenAI

/** @deprecated Use wrapOpenAI(new OpenAI(options), { posthog }). */
export { PostHogOpenAI as OpenAI }
/** @deprecated Use wrapOpenAI(new AzureOpenAI(options), { posthog }). */
export { default as AzureOpenAI } from './azure'
