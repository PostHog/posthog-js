import { GoogleGenAI, type GenerateContentResponse } from '@google/genai'
import type { PostHog } from 'posthog-node'
import { PostHogGoogleGenAI, WrappedModels, wrapGoogleGenAI } from '../src/gemini'

declare const posthog: PostHog

type Equal<A, B> = (<V>() => V extends A ? 1 : 2) extends <V>() => V extends B ? 1 : 2 ? true : false

const model = 'gemini-2.5-flash'
const contents = 'Hello'

// The wrapped client stays usable wherever the SDK client is expected.
const c: GoogleGenAI = wrapGoogleGenAI(new GoogleGenAI({ apiKey: 'x' }), { posthog })
const wrapped = wrapGoogleGenAI(new GoogleGenAI({ apiKey: 'x' }), { posthog })

const trackedStream = wrapped.models.generateContentStream({ model, contents, posthogDistinctId: 'u' })
const trackedStreamIsPromise: Equal<
  typeof trackedStream,
  Promise<AsyncGenerator<GenerateContentResponse, void, unknown>>
> = true

const trackedInteraction = wrapped.interactions.create({ model, input: contents, posthogTraceId: 't' })
const trackedInteractionHasId: Promise<{ id: string }> = trackedInteraction

const chatsUntouched: Equal<typeof wrapped.chats, GoogleGenAI['chats']> = true

async function legacyStream() {
  const legacy = new PostHogGoogleGenAI({ apiKey: 'x', posthog })
  for await (const _ of legacy.models.generateContentStream({ model, contents, posthogDistinctId: 'u' })) {
    // The deprecated class keeps returning the generator itself.
  }
}

// A subclass can override a covered method and call the instrumented one through `super`, as with the old class.
export class LoggedModels extends WrappedModels {
  override generateContent(params: Parameters<WrappedModels['generateContent']>[0]) {
    return super.generateContent(params)
  }
}

void c
void trackedStreamIsPromise
void trackedInteractionHasId
void chatsUntouched
void legacyStream
