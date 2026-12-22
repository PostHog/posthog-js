/**
 * The deprecated `@posthog/ai/gemini` surface kept from 8.25.3: `PostHogGoogleGenAI` and `WrappedModels`, with the
 * generator returned by `models.generateContentStream` and the `interactions` stub for SDKs without Interactions.
 * All of it goes away in the next major; `wrapGoogleGenAI` replaces it.
 *
 * Remove these internal bridges with it:
 * - `markInstrumented` and its `raw` argument, in src/instrument.ts
 * - `createForwarder` and the `RAW_RESOURCE` unwrap, in src/instrument.ts
 * - the `variant` argument of `instrument`, in src/instrument.ts (shared with src/openai/legacy.ts)
 * - the `'generator'` stream shape (`StreamShape` and its branch in `modelsHandlers`), in src/gemini/models.ts
 * - the `streamShape` option of `instrumentGoogleGenAI`, in src/gemini/wrap.ts
 * - `warnDeprecatedOnce`, in src/deprecation.ts (shared with src/openai/legacy.ts and src/anthropic/legacy.ts)
 */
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
import type { InstrumentedInteractions, InstrumentedModels } from './types'
import { instrumentGoogleGenAI } from './wrap'

interface MonitoringGeminiConfig extends GoogleGenAIOptions {
  posthog: PostHog
}

interface LegacyInstrumentedModels extends Omit<InstrumentedModels, 'generateContentStream'> {
  generateContentStream(
    params: GenerateContentParameters & MonitoringParams
  ): AsyncGenerator<GenerateContentResponse, void, unknown>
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
    markInstrumented(this, posthog, client, 'generator')
  }
}

async function requireInteractionsSdk(): Promise<never> {
  throw new Error('Gemini Interactions requires @google/genai 2.18.0 or newer')
}

/** @deprecated Use wrapGoogleGenAI(new GoogleGenAI(options), { posthog }).models. */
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
