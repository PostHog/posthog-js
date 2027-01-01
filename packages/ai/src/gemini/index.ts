import { PostHogGoogleGenAI } from './legacy'

export { PostHogGoogleGenAI, WrappedModels } from './legacy'
export { wrapGoogleGenAI } from './wrap'
export type { WrapOptions, WrappedGoogleGenAI, GoogleGenAILike } from './types'

/** @deprecated Use wrapGoogleGenAI(new GoogleGenAI(options), { posthog }). */
export default PostHogGoogleGenAI

/** @deprecated Use wrapGoogleGenAI(new GoogleGenAI(options), { posthog }). */
export { PostHogGoogleGenAI as Gemini } from './legacy'
/** @deprecated Use wrapGoogleGenAI(new GoogleGenAI(options), { posthog }). */
export { PostHogGoogleGenAI as GoogleGenAI } from './legacy'
