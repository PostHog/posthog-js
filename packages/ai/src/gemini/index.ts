import { GoogleGenAI } from '@google/genai'
import type { GoogleGenAIOptions } from '@google/genai'
import type { PostHog } from 'posthog-node'
import { warnDeprecatedOnce } from '../deprecation'
import type { InstrumentedInteractions, LegacyInstrumentedModels } from './types'
import { instrumentGoogleGenAI } from './wrap'

interface MonitoringGeminiConfig extends GoogleGenAIOptions {
  posthog: PostHog
}

/** @deprecated Use wrapGoogleGenAI(new GoogleGenAI(options), { posthog }). */
export class PostHogGoogleGenAI {
  declare models: LegacyInstrumentedModels
  declare interactions: InstrumentedInteractions

  constructor(config: MonitoringGeminiConfig) {
    const { posthog, ...geminiConfig } = config
    const client = new GoogleGenAI(geminiConfig)
    warnDeprecatedOnce('PostHogGoogleGenAI', 'wrapGoogleGenAI(new GoogleGenAI(options), { posthog })')
    // Returning from the constructor hands out the instrumented SDK client itself, so its other members stay reachable.
    return instrumentGoogleGenAI<GoogleGenAI, PostHogGoogleGenAI>(client, { posthog }, { streamShape: 'generator' })
  }
}

/** @deprecated Use WrappedGoogleGenAI<GoogleGenAI>['models'] from wrapGoogleGenAI. */
export type WrappedModels = LegacyInstrumentedModels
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
