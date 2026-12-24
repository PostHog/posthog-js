import type { PostHog } from 'posthog-node'
import Anthropic from '@anthropic-ai/sdk'
import PostHogAnthropic from '../src/anthropic'
import { wrapAnthropic } from '../src/anthropic/wrap'
import PostHogOpenAI from '../src/openai'
import { PostHogAzureOpenAI } from '../src/openai/legacy'
import { wrapOpenAI } from '../src/openai/wrap'
import OpenAI, { AzureOpenAI, type ClientOptions } from 'openai'
import { flushPromises } from './test-utils'

const chatCompletion = {
  id: 'chatcmpl_provider_promise',
  object: 'chat.completion',
  created: 1,
  model: 'gpt-4o-mini',
  choices: [
    {
      index: 0,
      finish_reason: 'stop',
      logprobs: null,
      message: {
        role: 'assistant',
        content: '{"city":"Paris"}',
        refusal: null,
      },
    },
  ],
  usage: {
    prompt_tokens: 4,
    completion_tokens: 3,
    total_tokens: 7,
  },
}

const responsesResult = {
  id: 'resp_provider_promise',
  object: 'response',
  created_at: 1,
  status: 'completed',
  model: 'gpt-4o-mini',
  output: [
    {
      id: 'msg_provider_promise',
      type: 'message',
      status: 'completed',
      role: 'assistant',
      content: [
        {
          type: 'output_text',
          annotations: [],
          logprobs: [],
          text: '{"city":"Paris"}',
        },
      ],
    },
  ],
  usage: {
    input_tokens: 4,
    output_tokens: 3,
    total_tokens: 7,
    input_tokens_details: { cached_tokens: 0 },
    output_tokens_details: { reasoning_tokens: 0 },
  },
}

const anthropicMessage = {
  id: 'msg_provider_promise',
  type: 'message',
  role: 'assistant',
  model: 'claude-sonnet-4-20250514',
  content: [{ type: 'text', text: 'Hello' }],
  stop_reason: 'end_turn',
  stop_sequence: null,
  usage: { input_tokens: 4, output_tokens: 1 },
}

const posthogClient = (): PostHog =>
  ({
    capture: vi.fn(),
    captureImmediate: vi.fn(),
    privacy_mode: false,
  }) as unknown as PostHog

const privatePosthogClient = (): PostHog =>
  ({ capture: vi.fn(), captureImmediate: vi.fn(), privacy_mode: true }) as unknown as PostHog

const jsonResponse = (
  body: unknown,
  requestIDHeader = 'x-request-id',
  additionalHeaders: Record<string, string> = {}
): Response =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      'content-type': 'application/json',
      [requestIDHeader]: 'req_provider_promise',
      ...additionalHeaders,
    },
  })

const eventStreamResponse = (events: unknown[]): Response =>
  new Response(`${events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('')}data: [DONE]\n\n`, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  })

const namedEventStreamResponse = (events: { type: string }[]): Response =>
  new Response(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''), {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  })

const locationSchema = {
  type: 'object',
  properties: { city: { type: 'string' } },
  required: ['city'],
  additionalProperties: false,
}

const chatResponseFormat = {
  type: 'json_schema' as const,
  json_schema: {
    name: 'location',
    schema: locationSchema,
  },
}

const responsesFormat = {
  type: 'json_schema' as const,
  name: 'location',
  schema: locationSchema,
}

const requestURL = (request: RequestInfo | URL): string => (request instanceof Request ? request.url : String(request))

const ENTRIES = ['class', 'wrap'] as const
type Entry = (typeof ENTRIES)[number]
type Fetch = ClientOptions['fetch']

const openAIClient = (entry: Entry, posthog: PostHog, fetch: Fetch) =>
  entry === 'class'
    ? new PostHogOpenAI({ apiKey: 'test', posthog, fetch })
    : wrapOpenAI(new OpenAI({ apiKey: 'test', fetch }), { posthog })

const anthropicClient = (entry: Entry, posthog: PostHog, fetch: Fetch) =>
  entry === 'class'
    ? new PostHogAnthropic({ apiKey: 'test', posthog, fetch })
    : wrapAnthropic(new Anthropic({ apiKey: 'test', fetch }), { posthog })

const azureClient = (entry: Entry, posthog: PostHog, fetch: Fetch) => {
  const config = {
    apiKey: 'test',
    apiVersion: '2025-01-01-preview',
    baseURL: 'https://example.openai.azure.com/openai',
    fetch,
  }
  return entry === 'class'
    ? new PostHogAzureOpenAI({ ...config, posthog })
    : wrapOpenAI(new AzureOpenAI(config), { posthog })
}

describe.each(ENTRIES)('OpenAI provider promise compatibility with real SDK resources (%s entry)', (entry) => {
  test('OpenAI chat.completions.parse composes through the wrapped create promise', async () => {
    const fetch = vi.fn(async () => jsonResponse(chatCompletion))
    const posthog = posthogClient()
    const client = openAIClient(entry, posthog, fetch)

    const promise = client.chat.completions.parse({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'Where?' }],
      response_format: chatResponseFormat,
      posthogDistinctId: 'test-id',
    })

    expect(typeof promise.asResponse).toBe('function')
    expect(typeof promise.withResponse).toBe('function')
    const { data, request_id } = await promise.withResponse()

    expect(data.choices[0]?.message.parsed).toEqual({ city: 'Paris' })
    expect((data as { _request_id?: string })._request_id).toBe('req_provider_promise')
    expect(Object.keys(data)).not.toContain('_request_id')
    expect(request_id).toBe('req_provider_promise')
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(posthog.capture).toHaveBeenCalledTimes(1)
  })

  test('OpenAI responses.stream routes through the wrapped create method', async () => {
    let providerBody: Record<string, unknown> | undefined
    const fetch = vi.fn(async (request: RequestInfo | URL, init?: RequestInit) => {
      const body = request instanceof Request ? await request.clone().text() : String(init?.body)
      providerBody = JSON.parse(body)
      return eventStreamResponse([
        {
          type: 'response.created',
          sequence_number: 0,
          response: { ...responsesResult, status: 'in_progress', output: [], usage: null },
        },
        {
          type: 'response.completed',
          sequence_number: 1,
          response: responsesResult,
        },
      ])
    })
    const posthog = posthogClient()
    const client = openAIClient(entry, posthog, fetch)

    const stream = client.responses.stream({
      model: 'gpt-4o-mini',
      input: 'Where?',
      posthogDistinctId: 'stream-user',
      posthogTraceId: 'stream-trace',
    })

    expect(typeof stream.finalResponse).toBe('function')
    const events = []
    for await (const event of stream) {
      events.push(event.type)
    }
    expect((await stream.finalResponse()).id).toBe(responsesResult.id)
    await flushPromises()

    expect(events).toEqual(['response.created', 'response.completed'])
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(providerBody).toMatchObject({ model: 'gpt-4o-mini', input: 'Where?', stream: true })
    expect(providerBody).not.toHaveProperty('posthogDistinctId')
    expect(providerBody).not.toHaveProperty('posthogTraceId')
    expect(posthog.capture).toHaveBeenCalledTimes(1)
    expect((posthog.capture as vi.Mock).mock.calls[0][0]).toMatchObject({
      distinctId: 'stream-user',
      event: '$ai_generation',
      properties: {
        $ai_trace_id: 'stream-trace',
        $ai_completion_id: responsesResult.id,
      },
    })
  })

  test('OpenAI responses.parse captures one event', async () => {
    const fetch = vi.fn(async () => jsonResponse(responsesResult))
    const posthog = posthogClient()
    const client = openAIClient(entry, posthog, fetch)

    const response = await client.responses.parse({
      model: 'gpt-4o-mini',
      input: 'Where?',
      text: { format: responsesFormat },
      posthogDistinctId: 'parse-user',
    })

    expect(response.output_parsed).toEqual({ city: 'Paris' })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(posthog.capture).toHaveBeenCalledTimes(1)
    expect(vi.mocked(posthog.capture).mock.calls[0][0].distinctId).toBe('parse-user')
  })

  test('OpenAI chat.completions.stream captures one event', async () => {
    let providerBody: Record<string, unknown> | undefined
    const chunk = { id: chatCompletion.id, object: 'chat.completion.chunk', created: 1, model: 'gpt-4o-mini' }
    const fetch = vi.fn(async (request: RequestInfo | URL, init?: RequestInit) => {
      const body = request instanceof Request ? await request.clone().text() : String(init?.body)
      providerBody = JSON.parse(body)
      return eventStreamResponse([
        { ...chunk, choices: [{ index: 0, delta: { role: 'assistant', content: 'Hi' }, finish_reason: null }] },
        { ...chunk, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
        { ...chunk, choices: [], usage: chatCompletion.usage },
      ])
    })
    const posthog = posthogClient()
    const client = openAIClient(entry, posthog, fetch)

    const stream = client.chat.completions.stream({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'Hi' }],
      posthogDistinctId: 'stream-user',
    })
    expect((await stream.finalChatCompletion()).choices[0]?.message.content).toBe('Hi')
    await flushPromises()

    expect(fetch).toHaveBeenCalledTimes(1)
    expect(providerBody).toMatchObject({ model: 'gpt-4o-mini', stream: true })
    expect(providerBody).not.toHaveProperty('posthogDistinctId')
    expect(posthog.capture).toHaveBeenCalledTimes(1)
    expect(vi.mocked(posthog.capture).mock.calls[0][0].distinctId).toBe('stream-user')
  })

  test('OpenAI chat.completions.runTools captures one event per completion of a tool round', async () => {
    const toolCall = {
      ...chatCompletion,
      id: 'chatcmpl_tool_call',
      choices: [
        {
          index: 0,
          finish_reason: 'tool_calls',
          logprobs: null,
          message: {
            role: 'assistant',
            content: null,
            refusal: null,
            tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'getCity', arguments: '{}' } }],
          },
        },
      ],
    }
    const providerBodies: Record<string, unknown>[] = []
    const fetch = vi.fn(async (request: RequestInfo | URL, init?: RequestInit) => {
      const body = request instanceof Request ? await request.clone().text() : String(init?.body)
      providerBodies.push(JSON.parse(body))
      return jsonResponse(providerBodies.length === 1 ? toolCall : chatCompletion)
    })
    const posthog = posthogClient()
    const client = openAIClient(entry, posthog, fetch)
    const getCity = vi.fn(() => 'Paris')

    const runner = client.chat.completions.runTools({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'Where?' }],
      tools: [
        {
          type: 'function',
          function: { name: 'getCity', parameters: { type: 'object', properties: {} }, function: getCity },
        },
      ],
      posthogDistinctId: 'tools-user',
    })
    expect(await runner.finalContent()).toBe('{"city":"Paris"}')
    await flushPromises()

    expect(getCity).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(providerBodies.flatMap((body) => Object.keys(body).filter((key) => key.startsWith('posthog')))).toEqual([])
    expect(posthog.capture).toHaveBeenCalledTimes(2)
    expect(vi.mocked(posthog.capture).mock.calls.map(([event]) => event.distinctId)).toEqual([
      'tools-user',
      'tools-user',
    ])
  })

  test('Azure chat and responses parse compose through wrapped provider promises', async () => {
    const fetch = vi.fn(async (request: RequestInfo | URL) =>
      jsonResponse(requestURL(request).includes('/responses') ? responsesResult : chatCompletion)
    )
    const posthog = posthogClient()
    const client = azureClient(entry, posthog, fetch)

    const chatPromise = client.chat.completions.parse({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'Where?' }],
      response_format: chatResponseFormat,
      posthogDistinctId: 'test-id',
    })
    expect(Object.prototype.hasOwnProperty.call(client.responses, 'create')).toBe(false)
    const responsePromise = client.responses.parse({
      model: 'gpt-4o-mini',
      input: 'Where?',
      text: { format: responsesFormat },
      posthogDistinctId: 'test-id',
    })
    expect(Object.prototype.hasOwnProperty.call(client.responses, 'create')).toBe(false)

    expect(typeof chatPromise.withResponse).toBe('function')
    expect(typeof responsePromise.asResponse).toBe('function')
    const [{ data: chat }, { data: response }] = await Promise.all([
      chatPromise.withResponse(),
      responsePromise.withResponse(),
    ])

    expect(chat.choices[0]?.message.parsed).toEqual({ city: 'Paris' })
    expect((chat as { _request_id?: string })._request_id).toBe('req_provider_promise')
    expect(Object.keys(chat)).not.toContain('_request_id')
    expect(response.output_parsed).toEqual({ city: 'Paris' })
    expect((response as { _request_id?: string })._request_id).toBe('req_provider_promise')
    expect(Object.keys(response)).not.toContain('_request_id')
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(posthog.capture).toHaveBeenCalledTimes(2)
  })

  test('Azure create promises retain raw-response helpers and transformed data', async () => {
    const fetch = vi.fn(async (request: RequestInfo | URL) =>
      jsonResponse(requestURL(request).includes('/responses') ? responsesResult : chatCompletion)
    )
    const client = azureClient(entry, posthogClient(), fetch)

    const chatPromise = client.chat.completions.create({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'Hello' }],
    })
    const responsePromise = client.responses.create({ model: 'gpt-4o-mini', input: 'Hello' })

    expect(typeof chatPromise.asResponse).toBe('function')
    expect(typeof responsePromise.withResponse).toBe('function')
    const statusPromise = chatPromise._thenUnwrap((_data, props) => props.response.status)
    expect((await chatPromise.withResponse()).data.id).toBe(chatCompletion.id)
    expect((await responsePromise.withResponse()).data.id).toBe(responsesResult.id)
    expect(await statusPromise).toBe(200)
  })
})

describe.each([
  { name: 'OpenAI', build: openAIClient, DeprecatedClass: PostHogOpenAI },
  { name: 'Azure OpenAI', build: azureClient, DeprecatedClass: PostHogAzureOpenAI },
] as const)('$name withOptions with the real SDK', ({ build, DeprecatedClass }) => {
  test.each(ENTRIES)('%s entry returns an instrumented working client that reports its own base URL', async (entry) => {
    const fetch = vi.fn(async () => jsonResponse(chatCompletion))
    const posthog = posthogClient()

    const derived = build(entry, posthog, fetch).withOptions({ baseURL: 'https://b.example/v1' })
    const completion = await derived.chat.completions.create({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'Hello' }],
      posthogDistinctId: 'derived-user',
    })

    expect(completion.id).toBe(chatCompletion.id)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(String(fetch.mock.calls[0][0])).toContain('https://b.example/v1')
    expect(posthog.capture).toHaveBeenCalledTimes(1)
    expect(vi.mocked(posthog.capture).mock.calls[0][0].properties?.$ai_base_url).toBe('https://b.example/v1')
    if (entry === 'class') {
      expect(derived).toBeInstanceOf(DeprecatedClass)
    }
  })
})

describe.each(ENTRIES)('Anthropic withOptions with the real SDK (%s entry)', (entry) => {
  test('returns an instrumented working client that reports its own base URL', async () => {
    const fetch = vi.fn(async () => jsonResponse(anthropicMessage, 'request-id'))
    const posthog = posthogClient()

    const derived = anthropicClient(entry, posthog, fetch).withOptions({ baseURL: 'https://b.example' })
    const message = await derived.messages.create({
      model: 'claude-sonnet-4-20250514',
      messages: [{ role: 'user', content: 'Hello' }],
      max_tokens: 32,
      posthogDistinctId: 'derived-user',
    })

    expect(message.id).toBe(anthropicMessage.id)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(String(fetch.mock.calls[0][0])).toContain('https://b.example')
    expect(posthog.capture).toHaveBeenCalledTimes(1)
    expect(vi.mocked(posthog.capture).mock.calls[0][0].properties?.$ai_base_url).toBe('https://b.example')
    if (entry === 'class') {
      expect(derived).toBeInstanceOf(PostHogAnthropic)
    }
  })
})

describe.each(ENTRIES)('Anthropic provider promise compatibility with real SDK resources (%s entry)', (entry) => {
  test('Anthropic create promises retain raw-response helpers and transformed data', async () => {
    const fetch = vi.fn(async () =>
      jsonResponse(anthropicMessage, 'request-id', { 'anthropic-workspace-id': 'wrkspc_provider_promise' })
    )
    const client = anthropicClient(entry, posthogClient(), fetch)

    const promise = client.messages.create({
      model: 'claude-sonnet-4-20250514',
      messages: [{ role: 'user', content: 'Hello' }],
      max_tokens: 32,
    })
    const transformedPromise = promise._thenUnwrap(() => ({ transformed: true }))

    expect(typeof promise.asResponse).toBe('function')
    expect(typeof promise.withResponse).toBe('function')
    const rawResponse = await promise.asResponse()
    const { data, request_id, workspace_id } = await promise.withResponse()
    const transformed = await transformedPromise

    expect(rawResponse.status).toBe(200)
    expect(rawResponse.headers.get('request-id')).toBe('req_provider_promise')
    expect(rawResponse.bodyUsed).toBe(true)
    await expect(rawResponse.json()).rejects.toThrow()
    expect(data.id).toBe(anthropicMessage.id)
    expect((data as typeof data & { _workspace_id?: string })._workspace_id).toBe('wrkspc_provider_promise')
    expect(Object.keys(data)).not.toContain('_workspace_id')
    expect(request_id).toBe('req_provider_promise')
    expect(workspace_id).toBe('wrkspc_provider_promise')
    expect(transformed._workspace_id).toBe('wrkspc_provider_promise')
    expect(Object.keys(transformed)).not.toContain('_workspace_id')
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  test('Anthropic messages.parse captures one event', async () => {
    const fetch = vi.fn(async () => jsonResponse(anthropicMessage, 'request-id'))
    const posthog = posthogClient()
    const client = anthropicClient(entry, posthog, fetch)

    const message = await client.messages.parse({
      model: 'claude-sonnet-4-20250514',
      messages: [{ role: 'user', content: 'Hello' }],
      max_tokens: 32,
      posthogDistinctId: 'parse-user',
    })

    expect(message.id).toBe(anthropicMessage.id)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(posthog.capture).toHaveBeenCalledTimes(1)
    expect(vi.mocked(posthog.capture).mock.calls[0][0].distinctId).toBe('parse-user')
  })

  test('Anthropic messages.stream routes through the wrapped create method', async () => {
    let providerBody: Record<string, unknown> | undefined
    const fetch = vi.fn(async (request: RequestInfo | URL, init?: RequestInit) => {
      const body = request instanceof Request ? await request.clone().text() : String(init?.body)
      providerBody = JSON.parse(body)
      return namedEventStreamResponse([
        {
          type: 'message_start',
          message: { ...anthropicMessage, content: [], usage: { input_tokens: 4, output_tokens: 0 } },
        },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hello' } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } },
        { type: 'message_stop' },
      ])
    })
    const posthog = posthogClient()
    const client = anthropicClient(entry, posthog, fetch)

    const stream = client.messages.stream({
      model: 'claude-sonnet-4-20250514',
      messages: [{ role: 'user', content: 'Hello' }],
      max_tokens: 32,
    })

    expect((await stream.finalMessage()).id).toBe(anthropicMessage.id)
    await flushPromises()

    expect(fetch).toHaveBeenCalledTimes(1)
    expect(providerBody).toMatchObject({ model: 'claude-sonnet-4-20250514', stream: true })
    expect(posthog.capture).toHaveBeenCalledTimes(1)
    expect((posthog.capture as vi.Mock).mock.calls[0][0]).toMatchObject({
      event: '$ai_generation',
      properties: { $ai_model: 'claude-sonnet-4-20250514', $ai_output_tokens: 1 },
    })
  })
})

describe('withOptions lets the caller pass its own posthog client', () => {
  const completionParams = {
    model: 'gpt-4o-mini',
    messages: [{ role: 'user' as const, content: 'Hello secret' }],
    posthogDistinctId: 'derived-user',
  }
  const messageParams = {
    model: 'claude-sonnet-4-20250514',
    messages: [{ role: 'user' as const, content: 'Hello secret' }],
    max_tokens: 32,
    posthogDistinctId: 'derived-user',
  }

  const cases = [
    {
      name: 'PostHogOpenAI',
      run: async (override: (phA: PostHog) => { posthog?: PostHog } | undefined, phA: PostHog) => {
        const fetch = vi.fn(async () => jsonResponse(chatCompletion))
        const derived = new PostHogOpenAI({ apiKey: 'test', posthog: phA, fetch }).withOptions(
          override(phA) as Partial<ClientOptions>
        )
        await derived.chat.completions.create(completionParams)
      },
    },
    {
      name: 'PostHogAzureOpenAI',
      run: async (override: (phA: PostHog) => { posthog?: PostHog } | undefined, phA: PostHog) => {
        const fetch = vi.fn(async () => jsonResponse(chatCompletion))
        const derived = azureClient('class', phA, fetch).withOptions(override(phA) as Partial<ClientOptions>)
        await derived.chat.completions.create(completionParams)
      },
    },
    {
      name: 'PostHogAnthropic',
      run: async (override: (phA: PostHog) => { posthog?: PostHog } | undefined, phA: PostHog) => {
        const fetch = vi.fn(async () => jsonResponse(anthropicMessage, 'request-id'))
        const derived = new PostHogAnthropic({ apiKey: 'test', posthog: phA, fetch }).withOptions(
          override(phA) as Partial<ClientOptions>
        )
        await derived.messages.create(messageParams)
      },
    },
  ]

  describe.each(cases)('$name', ({ run }) => {
    test("captures to the caller's client, redacted by that client's privacy mode", async () => {
      const phA = posthogClient()
      const phB = privatePosthogClient()

      await run(() => ({ posthog: phB }), phA)

      expect(phA.capture).not.toHaveBeenCalled()
      expect(phB.capture).toHaveBeenCalledTimes(1)
      expect(JSON.stringify(vi.mocked(phB.capture).mock.calls[0][0].properties)).not.toContain('Hello secret')
    })

    test.each([
      ['an explicit undefined posthog', () => ({ posthog: undefined })],
      ['no posthog', () => ({})],
    ])('falls back to the parent client with %s', async (_label, override) => {
      const phA = posthogClient()

      await run(override, phA)

      expect(phA.capture).toHaveBeenCalledTimes(1)
    })
  })
})
