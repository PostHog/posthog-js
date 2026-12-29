import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { GoogleGenAI as GoogleGenAIEsm } from '@google/genai'

const require = createRequire(import.meta.url)
const modern = process.argv[2] !== '1.52.0'
const requests = []
const interaction = {
  id: 'consumer_interaction',
  model: 'gemini-synthetic',
  status: 'completed',
  steps: [{ type: 'model_output', content: [{ type: 'text', text: 'Hello' }] }],
  usage: { total_input_tokens: 7, total_output_tokens: 2 },
}
const generated = {
  candidates: [{ content: { role: 'model', parts: [{ text: 'Hello' }] }, finishReason: 'STOP' }],
  usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 2 },
}
const eventFrame = (event) => `event: ${event.event_type}\ndata: ${JSON.stringify(event)}\n\n`
const server = createServer(async (request, response) => {
  let body = ''
  for await (const chunk of request) body += chunk
  const parsed = JSON.parse(body)
  requests.push(parsed)
  assert.equal(
    Object.keys(parsed).some((key) => key.startsWith('posthog')),
    false
  )
  if (request.url.startsWith('/v1beta/interactions')) {
    if (modern && parsed.stream) {
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.end(
        eventFrame({
          event_type: 'interaction.created',
          interaction: { id: interaction.id, status: 'in_progress' },
        }) +
          eventFrame({ event_type: 'interaction.completed', interaction }) +
          'event: done\ndata: [DONE]\n\n'
      )
    } else {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(
        JSON.stringify(modern ? interaction : { id: 'old_schema', outputs: [{ type: 'text', text: 'Old' }] })
      )
    }
  } else if (request.url.includes('streamGenerateContent')) {
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    response.end(`data: ${JSON.stringify(generated)}\n\n`)
  } else {
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(
      JSON.stringify(
        request.url.includes('batchEmbedContents')
          ? { embeddings: [{ values: [0.25, 0.5] }] }
          : request.url.includes(':embedContent')
            ? { embedding: { values: [0.25, 0.5] } }
            : generated
      )
    )
  }
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const baseUrl = `http://127.0.0.1:${server.address().port}`
async function waitForEvents(events, count) {
  for (let attempt = 0; attempt < 100 && events.length < count; attempt++)
    await new Promise((resolve) => setTimeout(resolve, 10))
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(events.length, count)
}

function collector() {
  const events = []
  return { events, posthog: { capture: (event) => events.push(event), privacy_mode: false } }
}

const privatePrompt = 'Private prompt'
const privateGeneration = { model: 'gemini-synthetic', contents: privatePrompt, posthogPrivacyMode: true }

function assertRedacted(event) {
  assert.equal(event.properties.$ai_input, null)
  assert.equal(event.properties.$ai_output_choices, null)
  assert.equal(JSON.stringify(event.properties).includes(privatePrompt), false)
}

async function scenario(client, events) {
  assert.equal(
    (
      await client.models.generateContent({
        model: 'gemini-synthetic',
        contents: 'Hello',
        posthogDistinctId: 'consumer',
      })
    ).text,
    'Hello'
  )
  const chunks = []
  for await (const chunk of await client.models.generateContentStream({ model: 'gemini-synthetic', contents: 'Hello' }))
    chunks.push(chunk.text)
  assert.deepEqual(chunks, ['Hello'])
  assert.deepEqual(
    (await client.models.embedContent({ model: 'gemini-synthetic', contents: 'Hello' })).embeddings[0].values,
    [0.25, 0.5]
  )
  if (modern) {
    const result = await client.interactions.create({ model: 'gemini-synthetic', input: 'Hello' })
    assert.equal(result.id, interaction.id)
    assert.equal(result.usage.total_input_tokens, interaction.usage.total_input_tokens)
    assert.equal(result.usage.total_output_tokens, interaction.usage.total_output_tokens)
    const stream = await client.interactions.create({ model: 'gemini-synthetic', input: 'Hello', stream: true })
    assert.equal(typeof stream.getReader, 'function')
    const received = []
    for await (const event of stream) received.push(event.event_type)
    assert.deepEqual(received, ['interaction.created', 'interaction.completed'])
    assert.equal(events.length, 5)
    assert.equal(events.at(-1).properties.$ai_input_tokens, 7)
    assert.equal(events.at(-1).properties.$ai_output_tokens, 2)
  } else {
    const result = await client.interactions.create({ model: 'gemini-synthetic', input: 'Hello' })
    assert.equal(result.id, 'old_schema')
    assert.equal(events.length, 3)
  }
}

const options = {
  apiKey: 'local-test-key',
  vertexai: false,
  httpOptions: { baseUrl, apiVersion: 'v1beta', timeout: 2000, retryOptions: { attempts: 1 } },
}
const esm = await import('@posthog/ai/gemini')
const cjs = require('@posthog/ai/gemini')
const summaries = []
try {
  for (const [module, SdkGoogleGenAI] of [
    [esm, GoogleGenAIEsm],
    [cjs, require('@google/genai').GoogleGenAI],
  ]) {
    for (const entry of ['class', 'wrapGoogleGenAI']) {
      const { events, posthog } = collector()
      const client =
        entry === 'class'
          ? new module.default({ ...options, posthog })
          : module.wrapGoogleGenAI(new SdkGoogleGenAI(options), { posthog })
      await scenario(client, events)
      summaries.push(
        events.map((event) => [event.event, event.properties.$ai_input_tokens, event.properties.$ai_output_tokens])
      )
    }
  }
  for (const summary of summaries) assert.deepEqual(summary, summaries[0])

  // An app can load both builds, and each carries its own copy of the instrumentation.
  {
    const { events, posthog } = collector()
    const wrapped = esm.wrapGoogleGenAI(new GoogleGenAIEsm(options), { posthog })
    const client = cjs.wrapGoogleGenAI(wrapped, { posthog })
    assert.equal(client, wrapped)
    await client.models.generateContent(privateGeneration)
    await waitForEvents(events, 1)
    assertRedacted(events[0])
  }
  {
    const original = collector()
    const current = collector()
    const client = esm.wrapGoogleGenAI(new cjs.default({ ...options, posthog: original.posthog }), {
      posthog: current.posthog,
    })
    await client.models.generateContent(privateGeneration)
    await waitForEvents(current.events, 1)
    assert.equal(original.events.length, 0)
    assertRedacted(current.events[0])
  }
  {
    const { events, posthog } = collector()
    const legacy = new cjs.PostHogGoogleGenAI({ ...options, posthog })
    const client = esm.wrapGoogleGenAI(legacy, { posthog })
    assert.notEqual(client, legacy)
    const pending = client.models.generateContentStream({ model: 'gemini-synthetic', contents: 'Hello' })
    assert.ok(pending instanceof Promise)
    for await (const chunk of await pending) assert.equal(chunk.text, 'Hello')
    await waitForEvents(events, 1)
  }

  process.stdout.write(
    `SDK ${process.argv[2]} ESM/CJS class, wrapGoogleGenAI and cross-build installed consumer passed (${requests.length} local requests)\n`
  )
} finally {
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
}
