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
import { createForwarder, markInstrumented } from '../instrument'
import type { MonitoringParams } from '../utils'
import type { InstrumentedInteractions, LegacyInstrumentedModels } from './types'
import { geminiKey, instrumentGoogleGenAI } from './wrap'

interface MonitoringGeminiConfig extends GoogleGenAIOptions {
  posthog: PostHog
}

interface LegacyInstrumentedGoogleGenAI {
  models: LegacyInstrumentedModels
  interactions: InstrumentedInteractions
}

const modelsTargets = createForwarder<WrappedModels, LegacyInstrumentedModels>()

/** @deprecated Use wrapGoogleGenAI(new GoogleGenAI(options), { posthog }). */
export class PostHogGoogleGenAI {
  declare models: WrappedModels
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
    this.models = new WrappedModels(client, posthog)
    this.interactions = instrumentGoogleGenAI<GoogleGenAI, Pick<LegacyInstrumentedGoogleGenAI, 'interactions'>>(
      client,
      { posthog },
      { streamShape: 'generator' }
    ).interactions
    markInstrumented(this, geminiKey(posthog, 'generator'), client)
  }
}

async function requireInteractionsSdk(): Promise<never> {
  throw new Error('Gemini Interactions requires @google/genai 2.18.0 or newer')
}

/** @deprecated Use wrapGoogleGenAI(client, { posthog }).models. */
export class WrappedModels {
  constructor(client: GoogleGenAI, phClient: PostHog) {
    modelsTargets.register(
      this,
      instrumentGoogleGenAI<GoogleGenAI, Pick<LegacyInstrumentedGoogleGenAI, 'models'>>(
        client,
        { posthog: phClient },
        { streamShape: 'generator' }
      ).models
    )
  }

  generateContent(params: GenerateContentParameters & MonitoringParams): Promise<GenerateContentResponse> {
    return modelsTargets.target(this).generateContent(params)
  }

  generateContentStream(
    params: GenerateContentParameters & MonitoringParams
  ): AsyncGenerator<GenerateContentResponse, void, unknown> {
    return modelsTargets.target(this).generateContentStream(params)
  }

  embedContent(params: EmbedContentParameters & MonitoringParams): Promise<EmbedContentResponse> {
    return modelsTargets.target(this).embedContent(params)
  }
}

export { wrapGoogleGenAI } from './wrap'
export type { WrapOptions, WrappedGoogleGenAI, GoogleGenAILike } from './types'

/** @deprecated Use wrapGoogleGenAI(new GoogleGenAI(options), { posthog }). */
export default PostHogGoogleGenAI

/** @deprecated Use wrapGoogleGenAI(new GoogleGenAI(options), { posthog }). */
export { PostHogGoogleGenAI as Gemini }
/** @deprecated Use wrapGoogleGenAI(new GoogleGenAI(options), { posthog }). */
export { PostHogGoogleGenAI as GoogleGenAI }
