import { GoogleGenAI } from '@google/genai'
import type {
  EmbedContentParameters,
  EmbedContentResponse,
  GenerateContentParameters,
  GenerateContentResponse,
  GoogleGenAIOptions,
} from '@google/genai'
import type { PostHog } from 'posthog-node'
import { warnDeprecatedOnce } from '../deprecation'
import { markInstrumented } from '../instrument'
import type { MonitoringParams } from '../utils'
import type { InstrumentedInteractions, LegacyInstrumentedModels } from './types'
import { instrumentGoogleGenAI } from './wrap'

interface MonitoringGeminiConfig extends GoogleGenAIOptions {
  posthog: PostHog
}

interface LegacyInstrumentedGoogleGenAI {
  models: LegacyInstrumentedModels
  interactions: InstrumentedInteractions
}

/** @deprecated Use wrapGoogleGenAI(new GoogleGenAI(options), { posthog }). */
export class PostHogGoogleGenAI {
  declare models: LegacyInstrumentedModels
  declare interactions: InstrumentedInteractions

  constructor(config: MonitoringGeminiConfig) {
    const { posthog, ...geminiConfig } = config
    const client = new GoogleGenAI(geminiConfig)
    warnDeprecatedOnce('PostHogGoogleGenAI', 'wrapGoogleGenAI(new GoogleGenAI(options), { posthog })')
    if (!('interactions' in client)) {
      // This class's type promises interactions, so older SDKs get a create that fails with the version it needs and
      // records the failed call.
      Object.assign(client, { interactions: { create: requireInteractionsSdk } })
    }
    const wrapped = instrumentGoogleGenAI<GoogleGenAI, LegacyInstrumentedGoogleGenAI>(
      client,
      { posthog },
      { streamShape: 'generator' }
    )
    this.models = wrapped.models
    this.interactions = wrapped.interactions
    markInstrumented(this, posthog, client)
  }
}

async function requireInteractionsSdk(): Promise<never> {
  throw new Error('Gemini Interactions requires @google/genai 2.18.0 or newer')
}

/** @deprecated Use wrapGoogleGenAI(client, { posthog }).models. */
export class WrappedModels {
  readonly #instrumented: LegacyInstrumentedModels

  constructor(client: GoogleGenAI, phClient: PostHog) {
    this.#instrumented = instrumentGoogleGenAI<GoogleGenAI, Pick<LegacyInstrumentedGoogleGenAI, 'models'>>(
      client,
      { posthog: phClient },
      { streamShape: 'generator' }
    ).models
  }

  generateContent(params: GenerateContentParameters & MonitoringParams): Promise<GenerateContentResponse> {
    return this.#instrumented.generateContent(params)
  }

  generateContentStream(
    params: GenerateContentParameters & MonitoringParams
  ): AsyncGenerator<GenerateContentResponse, void, unknown> {
    return this.#instrumented.generateContentStream(params)
  }

  embedContent(params: EmbedContentParameters & MonitoringParams): Promise<EmbedContentResponse> {
    return this.#instrumented.embedContent(params)
  }
}

/** @deprecated Use WrappedGoogleGenAI<GoogleGenAI>['interactions'] from wrapGoogleGenAI. */
export type WrappedInteractions = InstrumentedInteractions

export { wrapGoogleGenAI } from './wrap'
export type { WrapOptions, WrappedGoogleGenAI, GoogleGenAILike } from './types'

/** @deprecated Use wrapGoogleGenAI(new GoogleGenAI(options), { posthog }). */
export default PostHogGoogleGenAI

/** @deprecated Use wrapGoogleGenAI(new GoogleGenAI(options), { posthog }). */
export { PostHogGoogleGenAI as Gemini }
/** @deprecated Use wrapGoogleGenAI(new GoogleGenAI(options), { posthog }). */
export { PostHogGoogleGenAI as GoogleGenAI }
