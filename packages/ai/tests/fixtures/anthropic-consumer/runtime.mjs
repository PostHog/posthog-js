import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import AnthropicEsm from '@anthropic-ai/sdk'

const require = createRequire(import.meta.url)
const requests = []
const message = {
  id: 'msg_consumer',
  type: 'message',
  role: 'assistant',
  model: 'claude-synthetic',
  content: [{ type: 'text', text: 'Hello' }],
  stop_reason: 'end_turn',
  stop_sequence: null,
  usage: { input_tokens: 7, output_tokens: 2 },
}
const streamEvents = [
  {
    type: 'message_start',
    message: { ...message, content: [], stop_reason: null, usage: { input_tokens: 7, output_tokens: 0 } },
  },
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hel' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'lo' } },
  { type: 'content_block_stop', index: 0 },
  { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 2 } },
  { type: 'message_stop' },
]

const server = createServer(async (request, res) => {
  let body = ''
  for await (const part of request) body += part
  const parsed = JSON.parse(body)
  requests.push(parsed)
  assert.equal(
    Object.keys(parsed).some((key) => key.startsWith('posthog')),
    false
  )
  if (request.method === 'POST' && request.url.split('?')[0] === '/v1/messages') {
    if (parsed.stream) {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.end(streamEvents.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''))
    } else {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(message))
    }
    return
  }
  res.writeHead(404, { 'content-type': 'application/json' })
  res.end('{}')
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const baseURL = `http://127.0.0.1:${server.address().port}`

async function waitForEvents(events, count) {
  for (let attempt = 0; attempt < 100 && events.length < count; attempt++)
    await new Promise((resolve) => setTimeout(resolve, 10))
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(events.length, count)
}

function collector() {
  const events = []
  const posthog = {
    capture: (event) => events.push(event),
    captureImmediate: async (event) => events.push(event),
    privacy_mode: false,
  }
  return { events, posthog }
}

const privatePrompt = 'Private prompt'
const privateMessage = {
  model: 'claude-synthetic',
  max_tokens: 16,
  messages: [{ role: 'user', content: privatePrompt }],
  posthogPrivacyMode: true,
}

function assertRedacted(event) {
  assert.equal(event.properties.$ai_input, null)
  assert.equal(event.properties.$ai_output_choices, null)
  assert.equal(JSON.stringify(event.properties).includes(privatePrompt), false)
}

async function scenario(client) {
  const result = await client.messages.create({
    model: 'claude-synthetic',
    max_tokens: 16,
    messages: [{ role: 'user', content: 'Hello' }],
    posthogDistinctId: 'consumer',
  })
  assert.equal(result.content[0].text, 'Hello')

  const stream = await client.messages.create({
    model: 'claude-synthetic',
    max_tokens: 16,
    messages: [{ role: 'user', content: 'Hello' }],
    stream: true,
  })
  let streamed = ''
  for await (const event of stream) if (event.type === 'content_block_delta') streamed += event.delta.text
  assert.equal(streamed, 'Hello')
}

const options = { apiKey: 'local-test-key', baseURL, maxRetries: 0, timeout: 2000 }
const esm = await import('@posthog/ai/anthropic')
const cjs = require('@posthog/ai/anthropic')
const summaries = []
try {
  for (const [module, SdkAnthropic] of [
    [esm, AnthropicEsm],
    [cjs, require('@anthropic-ai/sdk')],
  ]) {
    for (const entry of ['class', 'wrapAnthropic']) {
      const { events, posthog } = collector()
      const client =
        entry === 'class'
          ? new module.Anthropic({ ...options, posthog })
          : module.wrapAnthropic(new SdkAnthropic(options), { posthog })
      await scenario(client)

      await waitForEvents(events, 2)
      assert.deepEqual(
        events.map((event) => event.event),
        ['$ai_generation', '$ai_generation']
      )
      for (const event of events) {
        assert.equal(event.properties.$ai_input_tokens, 7)
        assert.equal(event.properties.$ai_output_tokens, 2)
      }
      assert.equal(events[0].distinctId, 'consumer')
      summaries.push(
        events.map((event) => [event.event, event.properties.$ai_input_tokens, event.properties.$ai_output_tokens])
      )
    }
  }
  for (const summary of summaries) assert.deepEqual(summary, summaries[0])

  // An app can load both builds, and each carries its own copy of the instrumentation.
  {
    const { events, posthog } = collector()
    const wrapped = esm.wrapAnthropic(new AnthropicEsm(options), { posthog })
    const client = cjs.wrapAnthropic(wrapped, { posthog })
    assert.equal(client, wrapped)
    await client.messages.create(privateMessage)
    await waitForEvents(events, 1)
    assertRedacted(events[0])
  }
  {
    const original = collector()
    const current = collector()
    const client = esm.wrapAnthropic(new cjs.Anthropic({ ...options, posthog: original.posthog }), {
      posthog: current.posthog,
    })
    await client.messages.create(privateMessage)
    await waitForEvents(current.events, 1)
    assert.equal(original.events.length, 0)
    assertRedacted(current.events[0])
  }

  process.stdout.write(
    `anthropic ${process.argv[2]} ESM/CJS class, wrapAnthropic and cross-build installed consumer passed (${requests.length} local requests)\n`
  )
} finally {
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
}
