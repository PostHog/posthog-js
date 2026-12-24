import { Anthropic as PostHogAnthropic, wrapAnthropic } from '@posthog/ai/anthropic'
import Anthropic from '@anthropic-ai/sdk'
import type { PostHog } from 'posthog-node'

declare const posthog: PostHog
const client = new PostHogAnthropic({ apiKey: 'consumer-fixture', posthog })
const wrapped = wrapAnthropic(new Anthropic({ apiKey: 'consumer-fixture' }), { posthog })
const typed: Anthropic = wrapped

async function calls() {
  const message: Anthropic.Message = await wrapped.messages.create({
    model: 'claude-synthetic',
    max_tokens: 16,
    messages: [{ role: 'user', content: 'Hello' }],
    posthogDistinctId: 'consumer',
  })
  const stream = await wrapped.messages.create({
    model: 'claude-synthetic',
    max_tokens: 16,
    messages: [{ role: 'user', content: 'Hello' }],
    stream: true,
    posthogTraceId: 'trace',
  })
  for await (const event of stream) {
    const type: string = event.type
    void type
  }
  const classMessage: Anthropic.Message = await client.messages.create({
    model: 'claude-synthetic',
    max_tokens: 16,
    messages: [{ role: 'user', content: 'Hello' }],
    posthogPrivacyMode: true,
  })
  return [message, classMessage, typed]
}
void calls
