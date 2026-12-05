import type { LanguageModelV2, LanguageModelV3 } from '@ai-sdk/provider'
import type { PostHog } from 'posthog-node'
import { withTracing } from '../src/index'

declare const client: PostHog
declare const v2: LanguageModelV2
declare const v3: LanguageModelV3

// withTracing is typed with a local structural model, so it must keep accepting and returning the AI SDK's own types.
const tracedV2: LanguageModelV2 = withTracing(v2, client, {})
const tracedV3: LanguageModelV3 = withTracing(v3, client, {})

// @ts-expect-error A value that isn't a language model is rejected.
withTracing({ modelId: 'gpt-4o' }, client, {})

void tracedV2
void tracedV3
