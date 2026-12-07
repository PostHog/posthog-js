import { GoogleGenAI } from '@google/genai'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { PostHog } from 'posthog-node'
import { afterEach, expect, it, vi } from 'vitest'
import { PostHogGoogleGenAI } from '@posthog/ai/gemini'
import { geminiClientOptions } from './gemini-scenarios.mjs'

type Handler = (request: IncomingMessage, body: Record<string, unknown>, response: ServerResponse) => Promise<void>

const frame = (event: { event_type: string; [key: string]: unknown }) =>
  `event: ${event.event_type}\ndata: ${JSON.stringify(event)}\n\n`
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
const servers: Array<() => Promise<void>> = []

afterEach(async () => {
  await Promise.all(servers.splice(0).map((close) => close()))
})

async function startProvider(handler: Handler) {
  const bodies: Array<Record<string, unknown>> = []
  const server = createServer(async (request, response) => {
    let text = ''
    for await (const chunk of request) text += chunk
    const body = JSON.parse(text || '{}')
    bodies.push(body)
    await handler(request, body, response)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing local provider address')
  servers.push(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })
  return { url: `http://127.0.0.1:${address.port}`, bodies }
}

function wrapped(url: string, timeout: number) {
  const capture = vi.fn()
  const posthog = { capture, captureImmediate: vi.fn(), privacy_mode: false } as unknown as PostHog
  return {
    capture,
    client: new PostHogGoogleGenAI({ ...geminiClientOptions(url, 'local-test-key', timeout), posthog }),
  }
}

async function drain(stream: AsyncIterable<{ event_type: string }>) {
  const received: string[] = []
  try {
    for await (const event of stream) received.push(event.event_type)
    return { received, error: undefined }
  } catch (error) {
    return { received, error: error as Error }
  }
}

const usage = { total_input_tokens: 10, total_output_tokens: 2, total_tokens: 12 }

// Each hop takes ~750 ms: below the client timeout on its own, above it in total.
const slowTwoHopStream: Handler = async (_request, body, response) => {
  const hop = body.continuation_token ? 2 : 1
  const id = `hop_${hop}`
  response.writeHead(200, { 'content-type': 'text/event-stream' })
  for (const event of [
    { event_type: 'interaction.created', interaction: { id, status: 'in_progress' } },
    { event_type: 'step.start', index: 0, step: { type: 'model_output' } },
    { event_type: 'step.delta', index: 0, delta: { type: 'text', text: `part ${hop}` } },
    { event_type: 'step.stop', index: 0 },
    {
      event_type: 'interaction.completed',
      interaction: {
        id,
        status: hop === 1 ? 'requires_continuation' : 'completed',
        ...(hop === 1 ? { continuation_token: 'tok_1' } : {}),
        usage,
      },
    },
  ]) {
    if (response.destroyed) return
    response.write(frame(event))
    await sleep(150)
  }
  response.end('event: done\ndata: [DONE]\n\n')
}

it('applies the client timeout to each automatic continuation hop like the SDK', async () => {
  const provider = await startProvider(slowTwoHopStream)
  const native = await drain(
    await new GoogleGenAI(geminiClientOptions(provider.url, 'local-test-key', 1000)).interactions.create({
      model: 'gemini-synthetic',
      input: 'Hello',
      stream: true,
    })
  )
  expect(native.error).toBeUndefined()

  const { client, capture } = wrapped(provider.url, 1000)
  const result = await drain(
    await client.interactions.create({ model: 'gemini-synthetic', input: 'Hello', stream: true })
  )

  expect(result.error).toBeUndefined()
  expect(result.received.filter((type) => type === 'interaction.completed')).toHaveLength(2)
  expect(capture).toHaveBeenCalledTimes(1)
  expect(capture.mock.calls[0][0].properties.$ai_is_error).toBeUndefined()
  expect(capture.mock.calls[0][0].properties.$ai_input_tokens).toBe(20)
})

it('does not count time spent by a slow reader against the continuation hop timeout', async () => {
  const provider = await startProvider(async (_request, body, response) => {
    const hop = body.continuation_token ? 2 : 1
    const id = `hop_${hop}`
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    for (const event of [
      { event_type: 'interaction.created', interaction: { id, status: 'in_progress' } },
      { event_type: 'step.start', index: 0, step: { type: 'model_output' } },
      { event_type: 'step.delta', index: 0, delta: { type: 'text', text: `part ${hop}` } },
      { event_type: 'step.stop', index: 0 },
      {
        event_type: 'interaction.completed',
        interaction: {
          id,
          status: hop === 1 ? 'requires_continuation' : 'completed',
          ...(hop === 1 ? { continuation_token: 'tok_1' } : {}),
          usage,
        },
      },
    ]) {
      response.write(frame(event))
    }
    response.end('event: done\ndata: [DONE]\n\n')
  })
  const { client, capture } = wrapped(provider.url, 1000)
  const received: string[] = []
  let error: unknown

  try {
    const stream = await client.interactions.create(
      { model: 'gemini-synthetic', input: 'Hello', stream: true },
      { maxRetries: 0 }
    )
    for await (const event of stream) {
      received.push(event.event_type)
      await sleep(300)
    }
  } catch (caught) {
    error = caught
  }

  expect(error).toBeUndefined()
  expect(received.filter((type) => type === 'interaction.completed')).toHaveLength(2)
  expect(capture).toHaveBeenCalledTimes(1)
  expect(capture.mock.calls[0][0].properties.$ai_is_error).toBeUndefined()
  expect(capture.mock.calls[0][0].properties.$ai_input_tokens).toBe(20)
})

it('still enforces the client timeout on a stalled continuation hop', async () => {
  const provider = await startProvider(async (_request, body, response) => {
    if (body.continuation_token) {
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.write(frame({ event_type: 'interaction.created', interaction: { id: 'hop_2', status: 'in_progress' } }))
      // Deliberately stall the second hop.
      return
    }
    await slowTwoHopStream(_request, body, response)
  })
  const { client, capture } = wrapped(provider.url, 1000)
  const started = Date.now()

  const result = await drain(
    await client.interactions.create({ model: 'gemini-synthetic', input: 'Hello', stream: true }, { maxRetries: 0 })
  )

  expect(result.error).toBeDefined()
  expect(Date.now() - started).toBeLessThan(5000)
  expect(capture).toHaveBeenCalledTimes(1)
  expect(capture.mock.calls[0][0].properties.$ai_is_error).toBe(true)
})

it('captures billed usage from a partially continued unary interaction', async () => {
  const provider = await startProvider(async (_request, body, response) => {
    if (body.continuation_token) {
      response.writeHead(500, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ error: { code: 500, message: 'hop failed', status: 'INTERNAL' } }))
      return
    }
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(
      JSON.stringify({
        id: 'hop_1',
        model: 'gemini-synthetic',
        status: 'requires_continuation',
        continuation_token: 'tok_1',
        steps: [{ type: 'model_output', content: [{ type: 'text', text: 'Partial' }] }],
        usage: { total_input_tokens: 10, total_output_tokens: 4, total_tokens: 14 },
      })
    )
  })
  const { client, capture } = wrapped(provider.url, 10000)

  const error = await client.interactions.create({ model: 'gemini-synthetic', input: 'Hi' }, { maxRetries: 0 }).then(
    () => undefined,
    (caught: unknown) => caught as Error
  )

  expect(error?.name).toBe('ContinuationInterruptedError')
  expect(capture).toHaveBeenCalledTimes(1)
  const properties = capture.mock.calls[0][0].properties
  expect(properties.$ai_is_error).toBe(true)
  expect(properties.$ai_input_tokens).toBe(10)
  expect(properties.$ai_output_tokens).toBe(4)
  expect(properties.$ai_completion_id).toBe('hop_1')
})
