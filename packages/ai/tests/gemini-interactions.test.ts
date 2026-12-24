import { GoogleGenAI } from '@google/genai'
import { PostHog } from 'posthog-node'
import { PostHogGoogleGenAI, wrapGoogleGenAI } from '../src/gemini'

const provider = vi.hoisted(() => ({
  create: vi.fn(),
  generateContent: vi.fn(),
}))

vi.mock('posthog-node', () => ({
  PostHog: vi.fn().mockImplementation(() => ({
    capture: vi.fn(),
    captureImmediate: vi.fn(),
    privacyMode: false,
  })),
}))

vi.mock('@google/genai', () => ({
  ContinuationInterruptedError: class extends Error {},
  GoogleGenAI: class {
    apiClient = { clientOptions: { httpOptions: {} } }
    interactions = { create: provider.create }
    models = { generateContent: provider.generateContent }
  },
}))

const textInteraction = {
  id: 'v1_text',
  model: 'gemini-3.8-flash',
  status: 'completed',
  output_text: 'Hello!',
  steps: [{ type: 'model_output', content: [{ type: 'text', text: 'Hello!' }] }],
  usage: {
    total_input_tokens: 12,
    total_output_tokens: 5,
    total_cached_tokens: 4,
    total_thought_tokens: 2,
    total_tokens: 17,
  },
}

function captured(client: PostHog) {
  expect(client.capture).toHaveBeenCalledTimes(1)
  return (client.capture as vi.Mock).mock.calls[0][0]
}

const ENTRIES = ['class', 'wrap'] as const

function setup(entry: (typeof ENTRIES)[number]) {
  const posthog = new PostHog('test-key')
  const gemini: any =
    entry === 'class'
      ? new PostHogGoogleGenAI({ apiKey: 'test-api-key', posthog })
      : wrapGoogleGenAI(new GoogleGenAI({ apiKey: 'test-api-key' }), { posthog })
  return { posthog, gemini }
}

describe.each(ENTRIES)('Gemini Interactions API (%s entry)', (entry) => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  test('passes the exact provider request, omits monitoring fields, and captures one unary turn', async () => {
    const { posthog, gemini } = setup(entry)
    provider.create.mockResolvedValue(textInteraction)
    const request = {
      model: 'gemini-3.8-flash',
      input: 'Say hello',
      store: false,
      previous_interaction_id: 'v1_previous',
      posthogDistinctId: 'user-1',
      posthogProperties: { source: 'interaction-test' },
    }

    const result = await (gemini as any).interactions.create(request)

    expect(result).toBe(textInteraction)
    expect(provider.create).toHaveBeenCalledTimes(1)
    expect(provider.create).toHaveBeenCalledWith({
      model: 'gemini-3.8-flash',
      input: 'Say hello',
      store: false,
      previous_interaction_id: 'v1_previous',
    })
    const event = captured(posthog)
    expect(event.event).toBe('$ai_generation')
    expect(event.distinctId).toBe('user-1')
    expect(event.properties).toMatchObject({
      $ai_provider: 'gemini',
      $ai_model: 'gemini-3.8-flash',
      $ai_completion_id: 'v1_text',
      $ai_input_tokens: 12,
      $ai_output_tokens: 5,
      $ai_cache_read_input_tokens: 4,
      $ai_cache_reporting_exclusive: false,
      $ai_reasoning_tokens: 2,
      $ai_usage: textInteraction.usage,
      source: 'interaction-test',
    })
    expect(event.properties.$ai_input).toEqual([{ role: 'user', content: 'Say hello' }])
    expect(event.properties.$ai_output_choices).toEqual([
      { role: 'assistant', content: [{ type: 'text', text: 'Hello!' }] },
    ])
  })

  test('passes SDK request options as the second provider argument', async () => {
    const { gemini } = setup(entry)
    provider.create.mockResolvedValue(textInteraction)
    const options = { timeout: 1000, maxRetries: 0 }

    await (gemini as any).interactions.create({ model: 'gemini-3.8-flash', input: 'Hello' }, options)

    expect(provider.create).toHaveBeenCalledTimes(1)
    expect(provider.create).toHaveBeenCalledWith({ model: 'gemini-3.8-flash', input: 'Hello' }, options)
  })

  test('passes Interactions modality usage and aggregate token totals to the captured event', async () => {
    const { posthog, gemini } = setup(entry)
    const usage = {
      total_input_tokens: 15,
      total_output_tokens: 11,
      total_cached_tokens: 2,
      input_tokens_by_modality: [
        { modality: 'text', tokens: 10 },
        { modality: 'image', tokens: 5 },
      ],
      output_tokens_by_modality: [
        { modality: 'text', tokens: 3 },
        { modality: 'image', tokens: 8 },
      ],
      cached_tokens_by_modality: [{ modality: 'text', tokens: 2 }],
    }
    provider.create.mockResolvedValue({ ...textInteraction, usage })

    await gemini.interactions.create({ model: 'gemini-3.8-flash', input: 'Describe an image' })

    expect(captured(posthog).properties).toMatchObject({
      $ai_input_tokens: 15,
      $ai_output_tokens: 11,
      $ai_cache_read_input_tokens: 2,
      $ai_usage: usage,
    })
  })

  test('counts tool-use tokens as input tokens', async () => {
    const { posthog, gemini } = setup(entry)
    const usage = {
      total_input_tokens: 20,
      total_output_tokens: 195,
      total_tool_use_tokens: 2014,
      total_tokens: 2229,
    }
    provider.create.mockResolvedValue({ ...textInteraction, usage })

    await gemini.interactions.create({ model: 'gemini-3.8-flash', input: 'Summarize this page' })

    expect(captured(posthog).properties).toMatchObject({
      $ai_input_tokens: 2034,
      $ai_output_tokens: 195,
      $ai_usage: usage,
    })
  })
  test('counts tool-use tokens as input tokens in a stream', async () => {
    const { posthog, gemini } = setup(entry)
    const usage = {
      total_input_tokens: 20,
      total_output_tokens: 195,
      total_tool_use_tokens: 2014,
      total_tokens: 2229,
    }
    const events = [
      {
        event_type: 'interaction.created',
        interaction: { id: 'v1_tool_stream', model: 'gemini-3.8-flash', status: 'in_progress' },
      },
      { event_type: 'step.start', index: 0, step: { type: 'model_output' } },
      { event_type: 'step.delta', index: 0, delta: { type: 'text', text: 'PostHog is an analytics tool.' } },
      { event_type: 'step.stop', index: 0 },
      {
        event_type: 'interaction.completed',
        interaction: { id: 'v1_tool_stream', model: 'gemini-3.8-flash', status: 'completed', usage },
      },
    ]
    provider.create.mockResolvedValue(
      (async function* () {
        yield* events
      })()
    )

    const stream = await gemini.interactions.create({
      model: 'gemini-3.8-flash',
      input: 'Summarize this page',
      stream: true,
    })
    const received = []
    for await (const event of stream) received.push(event)

    expect(captured(posthog).properties).toMatchObject({
      $ai_input_tokens: 2034,
      $ai_output_tokens: 195,
      $ai_usage: usage,
    })
  })

  test('does not invent a completion id for a stateless provider response', async () => {
    const { posthog, gemini } = setup(entry)
    provider.create.mockResolvedValue({
      model: 'gemini-3.1-flash-lite',
      status: 'completed',
      steps: [{ type: 'model_output', content: [{ type: 'text', text: 'Hello' }] }],
      usage: { total_input_tokens: 4, total_output_tokens: 2 },
    })

    await gemini.interactions.create({ model: 'gemini-3.1-flash-lite', input: 'Hello', store: false })

    expect(captured(posthog).properties.$ai_completion_id).toBeUndefined()
    expect((posthog.capture as vi.Mock).mock.calls[0][0].properties.$ai_input_tokens).toBe(4)
  })

  test('captures thought summaries as reasoning', async () => {
    const { posthog, gemini } = setup(entry)
    provider.create.mockResolvedValue({
      ...textInteraction,
      steps: [
        {
          type: 'thought',
          signature: 'c2ln',
          summary: [
            { type: 'text', text: 'Rayleigh scattering. ' },
            { type: 'text', text: 'Shorter wavelengths scatter more.' },
          ],
        },
        { type: 'thought', signature: 'c2ln' },
        { type: 'model_output', content: [{ type: 'text', text: 'Because of Rayleigh scattering.' }] },
      ],
    })

    await gemini.interactions.create({
      model: 'gemini-3.8-flash',
      input: 'Why is the sky blue?',
      generation_config: { thinking_level: 'high', thinking_summaries: 'auto' },
    })

    expect(captured(posthog).properties.$ai_output_choices).toEqual([
      {
        role: 'assistant',
        content: [
          { type: 'reasoning', text: 'Rayleigh scattering. Shorter wavelengths scatter more.' },
          { type: 'text', text: 'Because of Rayleigh scattering.' },
        ],
      },
    ])
  })

  test('captures streamed thought summaries and starts the time to first token at the first one', async () => {
    const { posthog, gemini } = setup(entry)
    let now = 1_000
    const dateNow = vi.spyOn(Date, 'now').mockImplementation(() => now)
    try {
      provider.create.mockResolvedValue(
        (async function* () {
          yield {
            event_type: 'interaction.created',
            interaction: { id: 'v1_thought_stream', model: 'gemini-3.8-flash', status: 'in_progress' },
          }
          yield { event_type: 'step.start', index: 0, step: { type: 'thought' } }
          now = 1_200
          yield {
            event_type: 'step.delta',
            index: 0,
            delta: { type: 'thought_summary', content: { type: 'text', text: 'Rayleigh ' } },
          }
          now = 3_000
          yield {
            event_type: 'step.delta',
            index: 0,
            delta: { type: 'thought_summary', content: { type: 'text', text: 'scattering.' } },
          }
          yield { event_type: 'step.delta', index: 0, delta: { type: 'thought_signature', signature: 'c2ln' } }
          yield { event_type: 'step.stop', index: 0 }
          yield { event_type: 'step.start', index: 1, step: { type: 'model_output' } }
          now = 6_000
          yield { event_type: 'step.delta', index: 1, delta: { type: 'text', text: 'Because of scattering.' } }
          yield { event_type: 'step.stop', index: 1 }
          now = 7_000
          yield {
            event_type: 'interaction.completed',
            interaction: { id: 'v1_thought_stream', model: 'gemini-3.8-flash', status: 'completed' },
          }
        })()
      )

      const stream = await gemini.interactions.create({
        model: 'gemini-3.8-flash',
        input: 'Why is the sky blue?',
        stream: true,
        generation_config: { thinking_level: 'high', thinking_summaries: 'auto' },
      })
      for await (const _event of stream) {
        // drain
      }
    } finally {
      dateNow.mockRestore()
    }

    const { properties } = captured(posthog)
    expect(properties.$ai_output_choices).toEqual([
      {
        role: 'assistant',
        content: [
          { type: 'reasoning', text: 'Rayleigh scattering.' },
          { type: 'text', text: 'Because of scattering.' },
        ],
      },
    ])
    expect(properties.$ai_time_to_first_token).toBe(0.2)
    expect(properties.$ai_latency).toBe(6)
  })

  test('records the actual Interactions generation settings', async () => {
    const { posthog, gemini } = setup(entry)
    provider.create.mockResolvedValue(textInteraction)

    await gemini.interactions.create({
      model: 'gemini-3.8-flash',
      input: 'Hello',
      generation_config: { max_output_tokens: 128, thinking_level: 'LOW' },
    })

    expect(captured(posthog).properties.$ai_model_parameters).toEqual({ max_tokens: 128, thinking_level: 'LOW' })
  })

  test.each([
    { model: 'gemini-3.8-flash', input: 'Hello', background: true },
    { agent: 'my-agent', input: 'Hello' },
  ])('passes unsupported lifecycle modes to the provider without capturing', async (request) => {
    const { posthog, gemini } = setup(entry)
    const queued = { id: 'v1_untraced', status: 'in_progress' }
    provider.create.mockResolvedValue(queued)
    const options = { timeout: 1000 }

    const result = await gemini.interactions.create({ ...request, posthogDistinctId: 'user-1' }, options)

    expect(result).toBe(queued)
    expect(provider.create).toHaveBeenCalledTimes(1)
    expect(provider.create).toHaveBeenCalledWith(request, options)
    expect(posthog.capture).not.toHaveBeenCalled()
  })

  test('returns the provider promise itself for calls it does not trace', () => {
    const { gemini } = setup(entry)
    const providerPromise = { then: vi.fn(), withResponse: vi.fn() }
    provider.create.mockReturnValue(providerPromise)

    expect(gemini.interactions.create({ model: 'gemini-3.8-flash', input: 'Hello', background: true })).toBe(
      providerPromise
    )
  })

  test('does not report a queued response as a completed generation', async () => {
    const { posthog, gemini } = setup(entry)
    const queued = { id: 'v1_queued', model: 'gemini-3.8-flash', status: 'queued' }
    provider.create.mockResolvedValue(queued)

    expect(await gemini.interactions.create({ model: 'gemini-3.8-flash', input: 'Hello' })).toBe(queued)
    expect(posthog.capture).not.toHaveBeenCalled()
  })

  test.each([
    ['gemini-2.5-flash', 1],
    ['gemini-3.8-flash', 3],
    ['models/gemini-2.5-flash', 1],
    ['models/gemini-3.8-flash', 3],
  ])('prices %s grounding according to its billing unit', async (model, expected) => {
    const { posthog, gemini } = setup(entry)
    provider.create.mockResolvedValue({
      ...textInteraction,
      model,
      usage: { ...textInteraction.usage, grounding_tool_count: [{ type: 'google_search', count: 3 }] },
    })

    await gemini.interactions.create({ model, input: 'Search' })

    expect(captured(posthog).properties.$ai_web_search_count).toBe(expected)
  })

  test('never sends MCP server credentials or URLs to PostHog', async () => {
    const { posthog, gemini } = setup(entry)
    provider.create.mockResolvedValue(textInteraction)
    const tool = {
      type: 'mcp_server' as const,
      name: 'private-tools',
      url: 'https://example.com/mcp?key=secret-in-url',
      headers: { Authorization: 'Bearer secret-in-header' },
    }

    await gemini.interactions.create({ model: 'gemini-3.8-flash', input: 'Hello', tools: [tool] })

    expect(provider.create).toHaveBeenCalledWith({ model: 'gemini-3.8-flash', input: 'Hello', tools: [tool] })
    expect(captured(posthog).properties.$ai_tools).toEqual([{ type: 'mcp_server', name: 'private-tools' }])
    expect(JSON.stringify((posthog.capture as vi.Mock).mock.calls)).not.toContain('secret-in-')
  })

  test('never sends retrieval tool API keys or custom configuration to PostHog', async () => {
    const { posthog, gemini } = setup(entry)
    provider.create.mockResolvedValue(textInteraction)
    const tool = {
      type: 'retrieval' as const,
      exa_ai_search_config: { api_key: 'exa-secret', custom_config: { token: 'custom-secret' } },
      parallel_ai_search_config: { api_key: 'parallel-secret' },
    }

    await gemini.interactions.create({ model: 'gemini-3.8-flash', input: 'Hello', tools: [tool] })

    expect(provider.create).toHaveBeenCalledWith({ model: 'gemini-3.8-flash', input: 'Hello', tools: [tool] })
    expect(captured(posthog).properties.$ai_tools).toEqual([{ type: 'retrieval' }])
    expect(JSON.stringify((posthog.capture as vi.Mock).mock.calls)).not.toContain('secret')
  })

  test('records client-side tool calls and result inputs with their matching call id', async () => {
    const { posthog, gemini } = setup(entry)
    const functionCall = {
      id: 'call_weather',
      type: 'function_call',
      name: 'get_weather',
      arguments: { city: 'Paris' },
    }
    provider.create.mockResolvedValue({
      id: 'v1_tool',
      model: 'gemini-3.8-flash',
      status: 'requires_action',
      steps: [functionCall],
      usage: { total_input_tokens: 20, total_output_tokens: 4 },
    })

    await (gemini as any).interactions.create({
      model: 'gemini-3.8-flash',
      input: [
        {
          type: 'function_result',
          name: 'previous_tool',
          call_id: 'call_previous',
          result: [{ type: 'text', text: 'done' }],
        },
      ],
      tools: [{ type: 'function', name: 'get_weather', parameters: { type: 'object' } }],
      posthogDistinctId: 'user-1',
    })

    const properties = captured(posthog).properties
    expect(properties.$ai_completion_id).toBe('v1_tool')
    expect(properties.$ai_stop_reason).toBe('requires_action')
    expect(properties.$ai_input).toEqual([
      {
        role: 'tool',
        content: [
          {
            type: 'tool_result',
            tool_use_id: 'call_previous',
            content: [{ type: 'text', text: 'done' }],
          },
        ],
      },
    ])
    expect(properties.$ai_output_choices).toEqual([
      {
        role: 'assistant',
        content: [
          { type: 'function', id: 'call_weather', function: { name: 'get_weather', arguments: { city: 'Paris' } } },
        ],
      },
    ])
    expect(properties.$ai_tools).toEqual([{ type: 'function', name: 'get_weather' }])
  })

  test('keeps object tool results structured and linked to their call', async () => {
    const { posthog, gemini } = setup(entry)
    const input = [{ type: 'function_result', name: 'get_weather', call_id: 'call_weather', result: { degrees_c: 18 } }]
    provider.create.mockResolvedValue(textInteraction)

    await gemini.interactions.create({ model: 'gemini-3.8-flash', input } as any)

    expect(provider.create.mock.calls[0][0].input).toBe(input)
    expect(captured(posthog).properties.$ai_input).toEqual([
      {
        role: 'tool',
        content: [{ type: 'tool_result', tool_use_id: 'call_weather', content: { degrees_c: 18 } }],
      },
    ])
  })

  test.each([false, true])(
    'keeps media tool results linked and applies full capture (enabled=%s)',
    async (fullCapture) => {
      const { posthog, gemini } = setup(entry)
      ;(posthog as PostHog & { enableFullAiCapture?: boolean }).enableFullAiCapture = fullCapture
      const imageData = 'A'.repeat(80)
      const input = [
        {
          type: 'function_result',
          name: 'take_screenshot',
          call_id: 'call_screenshot',
          result: [{ type: 'image', data: imageData, mime_type: 'image/png' }],
        },
      ]
      provider.create.mockResolvedValue(textInteraction)

      await gemini.interactions.create({ model: 'gemini-3.8-flash', input } as any)

      expect(provider.create.mock.calls[0][0].input).toBe(input)
      expect(captured(posthog).properties.$ai_input).toEqual([
        {
          role: 'tool',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'call_screenshot',
              content: [
                {
                  type: 'image',
                  data: fullCapture ? imageData : '[base64 image/png redacted]',
                  mime_type: 'image/png',
                },
              ],
            },
          ],
        },
      ])
      if (!fullCapture) expect(JSON.stringify(captured(posthog).properties.$ai_input)).not.toContain(imageData)
    }
  )

  test.each([false, true])(
    'keeps direct text and image input blocks together without changing the provider request (full capture=%s)',
    async (fullCapture) => {
      const { posthog, gemini } = setup(entry)
      ;(posthog as PostHog & { enableFullAiCapture?: boolean }).enableFullAiCapture = fullCapture
      const imageData = 'A'.repeat(80)
      const input = [
        { type: 'text', text: 'What is in this picture?' },
        { type: 'image', data: imageData, mime_type: 'image/png' },
      ]
      provider.create.mockResolvedValue(textInteraction)

      await gemini.interactions.create({ model: 'gemini-3.8-flash', input } as any)

      expect(provider.create.mock.calls[0][0].input).toBe(input)
      expect(captured(posthog).properties.$ai_input).toEqual([
        {
          role: 'user',
          content: [
            { type: 'text', text: 'What is in this picture?' },
            { type: 'image', data: fullCapture ? imageData : '[base64 image/png redacted]', mime_type: 'image/png' },
          ],
        },
      ])
      if (!fullCapture) expect(JSON.stringify(captured(posthog).properties.$ai_input)).not.toContain(imageData)
    }
  )

  test.each([
    { type: 'audio', mime_type: 'audio/wav' },
    { type: 'video', mime_type: 'video/mp4' },
    { type: 'document', mime_type: 'application/pdf' },
  ])('keeps direct text and $type input in one user message', async ({ type, mime_type }) => {
    const { posthog, gemini } = setup(entry)
    const mediaData = 'A'.repeat(80)
    const input = [
      { type: 'text', text: 'Describe this file' },
      { type, data: mediaData, mime_type },
    ]
    provider.create.mockResolvedValue(textInteraction)

    await gemini.interactions.create({ model: 'gemini-3.8-flash', input } as any)

    expect(provider.create.mock.calls[0][0].input).toBe(input)
    expect(captured(posthog).properties.$ai_input).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Describe this file' },
          { type, data: `[base64 ${mime_type} redacted]`, mime_type },
        ],
      },
    ])
    expect(JSON.stringify(captured(posthog).properties.$ai_input)).not.toContain(mediaData)
  })

  test.each([
    { privacy: false, fullCapture: false },
    { privacy: false, fullCapture: true },
    { privacy: true, fullCapture: true },
  ])(
    'assembles image stream deltas without changing provider events (privacy=$privacy, full capture=$fullCapture)',
    async ({ privacy, fullCapture }) => {
      const { posthog, gemini } = setup(entry)
      ;(posthog as PostHog & { enableFullAiCapture?: boolean }).enableFullAiCapture = fullCapture
      const imageData = 'A'.repeat(80)
      const events = [
        { event_type: 'interaction.created', interaction: { id: 'v1_image_stream', model: 'gemini-3.8-flash' } },
        { event_type: 'step.start', index: 0, step: { type: 'model_output' } },
        { event_type: 'step.delta', index: 0, delta: { type: 'text', text: 'Here is the image.' } },
        { event_type: 'step.delta', index: 0, delta: { type: 'image', data: imageData, mime_type: 'image/png' } },
        {
          event_type: 'interaction.completed',
          interaction: {
            id: 'v1_image_stream',
            model: 'gemini-3.8-flash',
            status: 'completed',
            usage: { total_input_tokens: 3, total_output_tokens: 5 },
          },
        },
      ]
      provider.create.mockResolvedValue(
        (async function* () {
          yield* events
        })()
      )

      const stream = await gemini.interactions.create({
        model: 'gemini-3.8-flash',
        input: 'Draw an image',
        stream: true,
        posthogPrivacyMode: privacy,
      } as any)
      const received = []
      for await (const event of stream) received.push(event)

      expect(received).toEqual(events)
      expect(received[3]).toBe(events[3])
      expect(events[3].delta.data).toBe(imageData)
      const properties = captured(posthog).properties
      expect(properties.$ai_output_choices).toEqual(
        privacy
          ? null
          : [
              {
                role: 'assistant',
                content: [
                  { type: 'text', text: 'Here is the image.' },
                  {
                    type: 'image',
                    data: fullCapture ? imageData : '[base64 image/png redacted]',
                    mime_type: 'image/png',
                  },
                ],
              },
            ]
      )
      if (privacy || !fullCapture) expect(JSON.stringify(properties)).not.toContain(imageData)
    }
  )

  test('keeps an image-only partial stream when the provider ends before completion', async () => {
    const { posthog, gemini } = setup(entry)
    const imageData = 'A'.repeat(80)
    const events = [
      { event_type: 'interaction.created', interaction: { id: 'v1_partial_image', model: 'gemini-3.8-flash' } },
      { event_type: 'step.start', index: 0, step: { type: 'model_output' } },
      { event_type: 'step.delta', index: 0, delta: { type: 'image', data: imageData, mime_type: 'image/png' } },
    ]
    provider.create.mockResolvedValue(
      (async function* () {
        yield* events
      })()
    )

    const stream = await gemini.interactions.create({ model: 'gemini-3.8-flash', input: 'Draw', stream: true })
    const received = []
    for await (const event of stream) received.push(event)

    expect(received).toEqual(events)
    expect(received[2]).toBe(events[2])
    const properties = captured(posthog).properties
    expect(properties.$ai_stop_reason).toBe('incomplete')
    expect(properties.$ai_is_error).toBe(true)
    expect(properties.$ai_output_choices).toEqual([
      {
        role: 'assistant',
        content: [{ type: 'image', data: '[base64 image/png redacted]', mime_type: 'image/png' }],
      },
    ])
    expect(JSON.stringify(properties)).not.toContain(imageData)
  })

  test.each([
    { privacy: false, fullCapture: false },
    { privacy: false, fullCapture: true },
    { privacy: true, fullCapture: true },
  ])(
    'keeps streamed audio chunks in capture without changing caller events (privacy=$privacy, full capture=$fullCapture)',
    async ({ privacy, fullCapture }) => {
      const { posthog, gemini } = setup(entry)
      ;(posthog as PostHog & { enableFullAiCapture?: boolean }).enableFullAiCapture = fullCapture
      const chunks = ['A'.repeat(80), 'B'.repeat(80)]
      const model = 'gemini-3.8-flash-tts'
      const events = [
        { event_type: 'interaction.created', interaction: { id: 'v1_audio_stream', model } },
        { event_type: 'step.start', index: 0, step: { type: 'model_output' } },
        ...chunks.map((data) => ({
          event_type: 'step.delta',
          index: 0,
          delta: { type: 'audio', data, mime_type: 'audio/l16', sample_rate: 24000, channels: 1 },
        })),
        { event_type: 'interaction.completed', interaction: { id: 'v1_audio_stream', model, status: 'completed' } },
      ]
      provider.create.mockResolvedValue(
        (async function* () {
          yield* events
        })()
      )

      const request = {
        model,
        input: 'Have a wonderful day!',
        response_format: { type: 'audio' },
        stream: true,
        posthogPrivacyMode: privacy,
      }
      const stream = await gemini.interactions.create(request as any)
      const received = []
      for await (const event of stream) received.push(event)

      expect(provider.create).toHaveBeenCalledWith(
        {
          model,
          input: request.input,
          response_format: request.response_format,
          stream: true,
        },
        { signal: expect.any(AbortSignal) }
      )
      expect(received).toEqual(events)
      expect(received[2]).toBe(events[2])
      expect(received[3]).toBe(events[3])
      const properties = captured(posthog).properties
      expect(properties.$ai_output_choices).toEqual(
        privacy
          ? null
          : [
              {
                role: 'assistant',
                content: chunks.map((data) => ({
                  type: 'audio',
                  data: fullCapture ? data : '[base64 audio/l16 redacted]',
                  mime_type: 'audio/l16',
                  sample_rate: 24000,
                  channels: 1,
                })),
              },
            ]
      )
      if (privacy || !fullCapture) {
        expect(JSON.stringify(properties)).not.toContain(chunks[0])
        expect(JSON.stringify(properties)).not.toContain(chunks[1])
      }
    }
  )

  test.each([
    { type: 'video', mime_type: 'video/mp4' },
    { type: 'document', mime_type: 'application/pdf' },
  ])('keeps a typed $type delta in partial-stream capture', async ({ type, mime_type }) => {
    const { posthog, gemini } = setup(entry)
    const data = 'A'.repeat(80)
    const events = [
      { event_type: 'interaction.created', interaction: { id: 'v1_media_stream', model: 'gemini-3.8-flash' } },
      { event_type: 'step.start', index: 0, step: { type: 'model_output' } },
      { event_type: 'step.delta', index: 0, delta: { type, data, mime_type } },
    ]
    provider.create.mockResolvedValue(
      (async function* () {
        yield* events
      })()
    )

    const stream = await gemini.interactions.create({ model: 'gemini-3.8-flash', input: 'Hello', stream: true })
    const received = []
    for await (const event of stream) received.push(event)

    expect(received).toEqual(events)
    expect(received[2]).toBe(events[2])
    const properties = captured(posthog).properties
    expect(properties.$ai_stop_reason).toBe('incomplete')
    expect(properties.$ai_output_choices).toEqual([
      { role: 'assistant', content: [{ type, data: `[base64 ${mime_type} redacted]`, mime_type }] },
    ])
    expect(JSON.stringify(properties)).not.toContain(data)
  })

  test.each([
    { privacy: false, fullCapture: false, expected: '[base64 audio redacted]' },
    { privacy: false, fullCapture: true, expected: 'AAAA' },
    { privacy: true, fullCapture: true, expected: null },
  ])(
    'handles short MIME-less audio chunks (privacy=$privacy, full capture=$fullCapture)',
    async ({ privacy, fullCapture, expected }) => {
      const { posthog, gemini } = setup(entry)
      ;(posthog as PostHog & { enableFullAiCapture?: boolean }).enableFullAiCapture = fullCapture
      const events = [
        { event_type: 'interaction.created', interaction: { id: 'v1_short_audio', model: 'gemini-3.8-flash-tts' } },
        { event_type: 'step.start', index: 0, step: { type: 'model_output' } },
        { event_type: 'step.delta', index: 0, delta: { type: 'audio', data: 'AAAA' } },
      ]
      provider.create.mockResolvedValue(
        (async function* () {
          yield* events
        })()
      )

      const stream = await gemini.interactions.create({
        model: 'gemini-3.8-flash-tts',
        input: 'Hello',
        stream: true,
        posthogPrivacyMode: privacy,
      } as any)
      const received = []
      for await (const event of stream) received.push(event)

      expect(received).toEqual(events)
      expect(received[2]).toBe(events[2])
      const properties = captured(posthog).properties
      expect(properties.$ai_output_choices).toEqual(
        expected === null ? null : [{ role: 'assistant', content: [{ type: 'audio', data: expected }] }]
      )
      if (privacy || !fullCapture) expect(JSON.stringify(properties)).not.toContain('AAAA')
    }
  )

  test('preserves stream events and assembles text and split tool arguments without summing interim usage', async () => {
    const { posthog, gemini } = setup(entry)
    const events = [
      {
        event_type: 'interaction.created',
        interaction: { id: 'v1_stream', model: 'gemini-3.8-flash', status: 'in_progress' },
      },
      { event_type: 'step.start', index: 0, step: { type: 'model_output' } },
      { event_type: 'step.delta', index: 0, delta: { type: 'text', text: 'Hel' } },
      { event_type: 'step.delta', index: 0, delta: { type: 'text', text: 'lo!' } },
      { event_type: 'step.stop', index: 0, usage: { total_input_tokens: 12, total_output_tokens: 2 } },
      {
        event_type: 'step.start',
        index: 1,
        step: { type: 'function_call', id: 'call_weather', name: 'get_weather', arguments: {} },
      },
      { event_type: 'step.delta', index: 1, delta: { type: 'arguments_delta', arguments: '{"city":' } },
      { event_type: 'step.delta', index: 1, delta: { type: 'arguments_delta', arguments: '"Paris"}' } },
      { event_type: 'step.stop', index: 1, usage: { total_input_tokens: 12, total_output_tokens: 3 } },
      {
        event_type: 'interaction.completed',
        interaction: {
          id: 'v1_stream',
          model: 'gemini-3.8-flash',
          status: 'requires_action',
          usage: { total_input_tokens: 12, total_output_tokens: 5, total_cached_tokens: 4 },
        },
      },
    ]
    provider.create.mockResolvedValue(
      (async function* () {
        yield* events
      })()
    )

    const stream = await (gemini as any).interactions.create({
      model: 'gemini-3.8-flash',
      input: 'Weather?',
      stream: true,
      posthogDistinctId: 'user-1',
    })
    const received = []
    for await (const event of stream) received.push(event)

    expect(received).toEqual(events)
    expect(provider.create).toHaveBeenCalledTimes(1)
    expect(provider.create).toHaveBeenCalledWith(
      { model: 'gemini-3.8-flash', input: 'Weather?', stream: true },
      { signal: expect.any(AbortSignal) }
    )
    const properties = captured(posthog).properties
    expect(properties.$ai_completion_id).toBe('v1_stream')
    expect(properties.$ai_input_tokens).toBe(12)
    expect(properties.$ai_output_tokens).toBe(5)
    expect(properties.$ai_cache_read_input_tokens).toBe(4)
    expect(properties.$ai_output_choices).toEqual([
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Hello!' },
          { type: 'function', id: 'call_weather', function: { name: 'get_weather', arguments: { city: 'Paris' } } },
        ],
      },
    ])
  })

  test('preserves the SDK readable-stream API and does not mutate received events', async () => {
    const { posthog, gemini } = setup(entry)
    const start = {
      event_type: 'step.start',
      index: 0,
      step: { type: 'model_output', content: [{ type: 'text', text: 'A' }] },
    }
    provider.create.mockResolvedValue(
      (async function* () {
        yield { event_type: 'interaction.created', interaction: { id: 'v1_reader', model: 'gemini-3.8-flash' } }
        yield start
        yield { event_type: 'step.delta', index: 0, delta: { type: 'text', text: 'B' } }
        yield {
          event_type: 'interaction.completed',
          interaction: {
            id: 'v1_reader',
            model: 'gemini-3.8-flash',
            status: 'completed',
            usage: { total_input_tokens: 2 },
          },
        }
      })()
    )

    const stream = await gemini.interactions.create({ model: 'gemini-3.8-flash', input: 'Hello', stream: true })
    expect(typeof stream.getReader).toBe('function')
    expect(typeof stream.tee).toBe('function')
    expect(typeof stream.cancel).toBe('function')
    const reader = stream.getReader()
    const received = []
    while (true) {
      const item = await reader.read()
      if (item.done) break
      received.push(item.value)
    }

    expect(received).toContain(start)
    expect(start.step.content).toEqual([{ type: 'text', text: 'A' }])
    expect(captured(posthog).properties.$ai_output_choices).toEqual([
      { role: 'assistant', content: [{ type: 'text', text: 'AB' }] },
    ])
  })

  test('supports tee without duplicating telemetry', async () => {
    const { posthog, gemini } = setup(entry)
    const events = [
      { event_type: 'interaction.created', interaction: { model: 'gemini-3.1-flash-lite' } },
      {
        event_type: 'interaction.completed',
        interaction: { model: 'gemini-3.1-flash-lite', status: 'completed', usage: { total_input_tokens: 2 } },
      },
    ]
    provider.create.mockResolvedValue(
      (async function* () {
        yield* events
      })()
    )

    const stream = await gemini.interactions.create({ model: 'gemini-3.1-flash-lite', input: 'Hello', stream: true })
    const [left, right] = stream.tee()
    const [receivedLeft, receivedRight] = await Promise.all([
      (async () => {
        const received = []
        for await (const event of left) received.push(event)
        return received
      })(),
      (async () => {
        const received = []
        for await (const event of right) received.push(event)
        return received
      })(),
    ])

    expect(receivedLeft).toEqual(events)
    expect(receivedRight).toEqual(events)
    expect(posthog.capture).toHaveBeenCalledTimes(1)
  })

  test('supports cancellation without reporting incomplete usage as complete', async () => {
    const { posthog, gemini } = setup(entry)
    provider.create.mockResolvedValue(
      (async function* () {
        yield { event_type: 'interaction.created', interaction: { model: 'gemini-3.1-flash-lite' } }
        yield { event_type: 'step.start', index: 0, step: { type: 'model_output' } }
        yield {
          event_type: 'interaction.completed',
          interaction: { status: 'completed', usage: { total_input_tokens: 2 } },
        }
      })()
    )

    const stream = await gemini.interactions.create({ model: 'gemini-3.1-flash-lite', input: 'Hello', stream: true })
    const reader = stream.getReader()
    expect((await reader.read()).value?.event_type).toBe('interaction.created')
    await reader.cancel()

    expect(captured(posthog).properties.$ai_input_tokens).toBeUndefined()
    expect((posthog.capture as vi.Mock).mock.calls[0][0].properties.$ai_stop_reason).toBe('cancelled')
  })

  test('redacts telemetry only, without changing the provider request or result', async () => {
    const { posthog, gemini } = setup(entry)
    provider.create.mockResolvedValue(textInteraction)
    const result = await (gemini as any).interactions.create({
      model: 'gemini-3.8-flash',
      input: 'secret prompt',
      posthogPrivacyMode: true,
    })

    expect(result).toBe(textInteraction)
    expect(provider.create).toHaveBeenCalledTimes(1)
    expect(provider.create).toHaveBeenCalledWith({ model: 'gemini-3.8-flash', input: 'secret prompt' })
    const properties = captured(posthog).properties
    expect(properties.$ai_input).toBeNull()
    expect(properties.$ai_output_choices).toBeNull()
    expect(properties.$ai_input_tokens).toBe(12)
    expect(properties.$ai_output_tokens).toBe(5)
  })

  test('applies default binary redaction to system instructions too', async () => {
    const { posthog, gemini } = setup(entry)
    provider.create.mockResolvedValue(textInteraction)
    const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUA'

    await gemini.interactions.create({ model: 'gemini-3.8-flash', input: 'Hello', system_instruction: image })

    expect(provider.create).toHaveBeenCalledWith({
      model: 'gemini-3.8-flash',
      input: 'Hello',
      system_instruction: image,
    })
    expect(JSON.stringify(captured(posthog).properties.$ai_input)).not.toContain(image)
  })

  test('redacts streamed output and tool arguments without changing the events', async () => {
    const { posthog, gemini } = setup(entry)
    const events = [
      {
        event_type: 'interaction.created',
        interaction: { id: 'v1_private', model: 'gemini-3.8-flash', status: 'in_progress' },
      },
      {
        event_type: 'step.start',
        index: 0,
        step: { type: 'function_call', id: 'call_secret', name: 'lookup', arguments: {} },
      },
      { event_type: 'step.delta', index: 0, delta: { type: 'arguments_delta', arguments: '{"secret":"private"}' } },
      { event_type: 'step.stop', index: 0 },
      {
        event_type: 'interaction.completed',
        interaction: {
          id: 'v1_private',
          model: 'gemini-3.8-flash',
          status: 'requires_action',
          usage: { total_input_tokens: 7 },
        },
      },
    ]
    provider.create.mockResolvedValue(
      (async function* () {
        yield* events
      })()
    )

    const stream = await (gemini as any).interactions.create({
      model: 'gemini-3.8-flash',
      input: 'secret prompt',
      stream: true,
      posthogPrivacyMode: true,
    })
    const received = []
    for await (const event of stream) received.push(event)

    expect(received).toEqual(events)
    const properties = captured(posthog).properties
    expect(properties.$ai_input).toBeNull()
    expect(properties.$ai_output_choices).toBeNull()
    expect(JSON.stringify(properties)).not.toContain('secret prompt')
    expect(JSON.stringify(properties)).not.toContain('"secret":"private"')
    expect(properties.$ai_input_tokens).toBe(7)
  })

  test('captures thrown provider errors once and rethrows the same error', async () => {
    const { posthog, gemini } = setup(entry)
    const error = Object.assign(new Error('provider failed'), { status: 429 })
    provider.create.mockRejectedValue(error)

    await expect((gemini as any).interactions.create({ model: 'gemini-3.8-flash', input: 'Hello' })).rejects.toBe(error)

    const properties = captured(posthog).properties
    expect(properties.$ai_is_error).toBe(true)
    expect(properties.$ai_http_status).toBe(429)
    expect(properties.$ai_input_tokens).toBeUndefined()
  })

  test('captures an in-band stream error once without misreporting it as a success', async () => {
    const { posthog, gemini } = setup(entry)
    const events = [
      {
        event_type: 'interaction.created',
        interaction: { id: 'v1_error', model: 'gemini-3.8-flash', status: 'in_progress' },
      },
      { event_type: 'error', error: { code: 'gateway_timeout', message: 'Deadline expired' } },
    ]
    provider.create.mockResolvedValue(
      (async function* () {
        yield* events
      })()
    )

    const stream = await (gemini as any).interactions.create({
      model: 'gemini-3.8-flash',
      input: 'Hello',
      stream: true,
    })
    const received = []
    for await (const event of stream) received.push(event)

    expect(received).toEqual(events)
    const properties = captured(posthog).properties
    expect(properties.$ai_completion_id).toBe('v1_error')
    expect(properties.$ai_is_error).toBe(true)
    expect(properties.$ai_input_tokens).toBeUndefined()
  })

  test('does not copy sensitive error details into telemetry in privacy mode', async () => {
    const { posthog, gemini } = setup(entry)
    provider.create.mockResolvedValue(
      (async function* () {
        yield {
          event_type: 'interaction.created',
          interaction: { id: 'v1_private_error', model: 'gemini-3.8-flash', status: 'in_progress' },
        }
        yield { event_type: 'error', error: { code: 'invalid_request', message: 'secret prompt was rejected' } }
      })()
    )

    const stream = await (gemini as any).interactions.create({
      model: 'gemini-3.8-flash',
      input: 'secret prompt',
      stream: true,
      posthogPrivacyMode: true,
    })
    for await (const _event of stream) {
      // The caller still receives the unmodified provider events.
    }

    const properties = captured(posthog).properties
    expect(properties.$ai_is_error).toBe(true)
    expect(JSON.stringify(properties)).not.toContain('secret prompt')
  })

  test('captures a provider stream exception once and rethrows the original error', async () => {
    const { posthog, gemini } = setup(entry)
    const error = new Error('stream disconnected')
    provider.create.mockResolvedValue(
      (async function* () {
        yield {
          event_type: 'interaction.created',
          interaction: { id: 'v1_disconnected', model: 'gemini-3.8-flash', status: 'in_progress' },
        }
        throw error
      })()
    )

    const stream = await (gemini as any).interactions.create({
      model: 'gemini-3.8-flash',
      input: 'Hello',
      stream: true,
    })
    const consume = async () => {
      for await (const _event of stream) {
        // Advance to the provider exception.
      }
    }
    await expect(consume()).rejects.toBe(error)

    const properties = captured(posthog).properties
    expect(properties.$ai_completion_id).toBe('v1_disconnected')
    expect(properties.$ai_is_error).toBe(true)
    expect(properties.$ai_input_tokens).toBeUndefined()
  })

  test.each(['failed', 'cancelled'])('does not count a terminal %s status as success', async (status) => {
    const { posthog, gemini } = setup(entry)
    provider.create.mockResolvedValue(
      (async function* () {
        yield {
          event_type: 'interaction.created',
          interaction: { id: 'v1_terminal', model: 'gemini-3.8-flash', status: 'in_progress' },
        }
        yield {
          event_type: 'interaction.completed',
          interaction: {
            id: 'v1_terminal',
            model: 'gemini-3.8-flash',
            status,
            usage: { total_input_tokens: 6, total_output_tokens: 1 },
          },
        }
      })()
    )

    const stream = await (gemini as any).interactions.create({
      model: 'gemini-3.8-flash',
      input: 'Hello',
      stream: true,
    })
    for await (const _event of stream) {
      // Consume the provider stream as an application would.
    }

    const properties = captured(posthog).properties
    expect(properties.$ai_completion_id).toBe('v1_terminal')
    expect(properties.$ai_is_error).toBe(true)
    expect(properties.$ai_stop_reason).toBe(status)
    expect(properties.$ai_input_tokens).toBe(6)
    expect(properties.$ai_output_tokens).toBe(1)
  })

  test('captures once when a caller stops consuming the stream early', async () => {
    const { posthog, gemini } = setup(entry)
    provider.create.mockResolvedValue(
      (async function* () {
        yield {
          event_type: 'interaction.created',
          interaction: { id: 'v1_cancel', model: 'gemini-3.8-flash', status: 'in_progress' },
        }
        yield { event_type: 'step.start', index: 0, step: { type: 'model_output' } }
        yield { event_type: 'step.delta', index: 0, delta: { type: 'text', text: 'partial' } }
        yield { event_type: 'interaction.completed', interaction: { ...textInteraction, id: 'v1_cancel' } }
      })()
    )

    const stream = await (gemini as any).interactions.create({
      model: 'gemini-3.8-flash',
      input: 'Hello',
      stream: true,
    })
    for await (const event of stream) {
      if (event.event_type === 'step.delta') break
    }

    const properties = captured(posthog).properties
    expect(properties.$ai_completion_id).toBe('v1_cancel')
    expect(properties.$ai_output_choices).toEqual([{ role: 'assistant', content: [{ type: 'text', text: 'partial' }] }])
    expect(properties.$ai_input_tokens).toBeUndefined()
    expect(properties.$ai_output_tokens).toBeUndefined()
  })

  test('returns the experimental SDK 1.x unary response without capturing empty output', async () => {
    const { posthog, gemini } = setup(entry)
    const oldInteraction = { id: 'old_interaction', outputs: [{ text: 'Old shape' }] }
    provider.create.mockResolvedValue(oldInteraction)

    const result = await gemini.interactions.create({
      model: 'gemini-2.5-flash',
      input: 'Hello',
      posthogDistinctId: 'user-1',
    })

    expect(result).toBe(oldInteraction)
    expect(provider.create).toHaveBeenCalledWith({ model: 'gemini-2.5-flash', input: 'Hello' })
    expect(posthog.capture).not.toHaveBeenCalled()
  })

  test('streams the experimental SDK 1.x events without capturing', async () => {
    const { posthog, gemini } = setup(entry)
    const oldEvents = [
      { event_type: 'interaction.start', interaction: { id: 'old_interaction' } },
      { event_type: 'content.delta', delta: { text: 'Old shape' } },
    ]
    provider.create.mockResolvedValue(
      (async function* () {
        yield* oldEvents
      })()
    )

    const stream = await gemini.interactions.create({
      model: 'gemini-2.5-flash',
      input: 'Hello',
      stream: true,
      posthogDistinctId: 'user-1',
    })
    const received: unknown[] = []
    for await (const event of stream) received.push(event)

    expect(received).toEqual(oldEvents)
    expect(provider.create.mock.calls[0][0]).toEqual({ model: 'gemini-2.5-flash', input: 'Hello', stream: true })
    expect(posthog.capture).not.toHaveBeenCalled()
  })

  test('keeps the request timeout and caller signal when adding stream cancellation', async () => {
    const { gemini } = setup(entry)
    provider.create.mockResolvedValue((async function* () {})())
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    const caller = new AbortController()

    await gemini.interactions.create(
      { model: 'gemini-3.8-flash', input: 'Hello', stream: true },
      { timeout: 1234, maxRetries: 0 }
    )
    await gemini.interactions.create(
      { model: 'gemini-3.8-flash', input: 'Hello', stream: true },
      { signal: caller.signal }
    )

    expect(timeout).toHaveBeenCalledTimes(1)
    expect(timeout).toHaveBeenCalledWith(1234)
    expect(provider.create.mock.calls[0][1]).toMatchObject({ timeout: 1234, maxRetries: 0 })
    const signal = provider.create.mock.calls[1][1].signal as AbortSignal
    expect(signal).not.toBe(caller.signal)
    caller.abort('caller stopped')
    expect(signal.aborted).toBe(true)
    timeout.mockRestore()
  })

  test('leaves stream request options untouched on SDKs without automatic continuation', async () => {
    vi.resetModules()
    vi.doMock('@google/genai', () => ({
      GoogleGenAI: class {
        interactions = { create: provider.create }
      },
    }))
    try {
      const { PostHogGoogleGenAI: LegacyGemini, wrapGoogleGenAI: wrapLegacy } = await import('../src/gemini')
      const { GoogleGenAI: LegacyGoogleGenAI } = await import('@google/genai')
      const posthog = new PostHog('test-key')
      const gemini: any =
        entry === 'class'
          ? new LegacyGemini({ apiKey: 'test-api-key', posthog })
          : wrapLegacy(new LegacyGoogleGenAI({ apiKey: 'test-api-key' }), { posthog })
      provider.create.mockResolvedValue((async function* () {})())

      await gemini.interactions.create({ model: 'gemini-3.8-flash', input: 'Hello', stream: true })
      await gemini.interactions.create({ model: 'gemini-3.8-flash', input: 'Hello', stream: true }, { timeout: 50 })

      expect(provider.create.mock.calls[0]).toEqual([{ model: 'gemini-3.8-flash', input: 'Hello', stream: true }])
      expect(provider.create.mock.calls[1]).toEqual([
        { model: 'gemini-3.8-flash', input: 'Hello', stream: true },
        { timeout: 50 },
      ])
    } finally {
      vi.doUnmock('@google/genai')
      vi.resetModules()
    }
  })

  test('sums usage and keeps every hop output from an automatically continued stream', async () => {
    const { posthog, gemini } = setup(entry)
    const hopUsage = (input: number, output: number) => ({
      total_input_tokens: input,
      total_output_tokens: output,
      total_tokens: input + output,
      input_tokens_by_modality: [{ modality: 'text', tokens: input }],
    })
    provider.create.mockResolvedValue(
      (async function* () {
        yield { event_type: 'interaction.created', interaction: { id: 'hop_1', status: 'in_progress' } }
        yield { event_type: 'step.start', index: 0, step: { type: 'model_output' } }
        yield { event_type: 'step.delta', index: 0, delta: { type: 'text', text: 'Hello ' } }
        yield {
          event_type: 'interaction.completed',
          interaction: { id: 'hop_1', status: 'requires_continuation', usage: hopUsage(10, 4) },
        }
        yield { event_type: 'interaction.created', interaction: { id: 'hop_2', status: 'in_progress' } }
        yield { event_type: 'step.start', index: 0, step: { type: 'model_output' } }
        yield { event_type: 'step.delta', index: 0, delta: { type: 'text', text: 'world' } }
        yield {
          event_type: 'interaction.completed',
          interaction: { id: 'hop_2', status: 'completed', usage: hopUsage(15, 3) },
        }
      })()
    )

    const stream = await gemini.interactions.create({ model: 'gemini-3.8-flash', input: 'Hello', stream: true })
    for await (const _event of stream) {
      // Drain every hop.
    }

    const properties = captured(posthog).properties
    expect(properties.$ai_is_error).toBeUndefined()
    expect(properties.$ai_completion_id).toBe('hop_2')
    expect(properties.$ai_stop_reason).toBe('completed')
    expect(properties.$ai_input_tokens).toBe(25)
    expect(properties.$ai_output_tokens).toBe(7)
    expect(properties.$ai_usage).toEqual({
      ...hopUsage(25, 7),
      initial_input_tokens: 10,
    })
    expect(properties.$ai_output_choices).toEqual([
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Hello ' },
          { type: 'text', text: 'world' },
        ],
      },
    ])
  })

  test('keeps the legacy models path working alongside interactions', async () => {
    const { posthog, gemini } = setup(entry)
    provider.generateContent.mockResolvedValue({
      candidates: [{ content: { parts: [{ text: 'Legacy works' }] } }],
      usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2 },
    })

    await gemini.models.generateContent({ model: 'gemini-2.5-flash', contents: 'Hello' })

    expect(provider.generateContent).toHaveBeenCalledOnce()
    expect(captured(posthog).properties.$ai_output_choices).toEqual([
      { role: 'assistant', content: [{ type: 'text', text: 'Legacy works' }] },
    ])
  })

  test('preserves assistant history and matching function-call IDs in telemetry without changing the request', async () => {
    const { posthog, gemini } = setup(entry)
    const input = [
      { type: 'user_input', content: [{ type: 'text', text: 'Weather in Paris?' }] },
      { type: 'model_output', content: [{ type: 'text', text: 'I will check.' }] },
      { type: 'function_call', id: 'call_history', name: 'weather', arguments: { city: 'Paris' } },
      { type: 'function_result', name: 'weather', call_id: 'call_history', result: 'Sunny' },
    ]
    provider.create.mockResolvedValue(textInteraction)

    expect(await gemini.interactions.create({ model: 'gemini-3.8-flash', input } as any)).toBe(textInteraction)

    expect(provider.create).toHaveBeenCalledTimes(1)
    expect(provider.create).toHaveBeenCalledWith({ model: 'gemini-3.8-flash', input })
    expect(provider.create.mock.calls[0][0].input).toBe(input)
    expect(captured(posthog).properties.$ai_input).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'Weather in Paris?' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'I will check.' }] },
      {
        role: 'assistant',
        content: [
          { type: 'function', id: 'call_history', function: { name: 'weather', arguments: { city: 'Paris' } } },
        ],
      },
      { role: 'tool', content: [{ type: 'tool_result', tool_use_id: 'call_history', content: 'Sunny' }] },
    ])
  })

  test.each(['early return', 'provider error', 'end of stream'])(
    'retains the latest cumulative step-stop usage after %s without counting per-step usage twice',
    async (ending) => {
      const { posthog, gemini } = setup(entry)
      const error = new Error('connection interrupted')
      const usage = { total_input_tokens: 12, total_output_tokens: 5, total_cached_tokens: 3, total_thought_tokens: 2 }
      provider.create.mockResolvedValue(
        (async function* () {
          yield { event_type: 'interaction.created', interaction: { id: 'v1_partial_usage', status: 'in_progress' } }
          yield { event_type: 'step.start', index: 0, step: { type: 'model_output' } }
          yield { event_type: 'step.delta', index: 0, delta: { type: 'text', text: 'Partial' } }
          yield { event_type: 'step.stop', index: 0, usage: { ...usage, total_output_tokens: 2 } }
          yield { event_type: 'step.start', index: 1, step: { type: 'model_output' } }
          yield {
            event_type: 'step.stop',
            index: 1,
            usage,
            step_usage: { total_input_tokens: 99, total_output_tokens: 99 },
          }
          if (ending === 'provider error') throw error
        })()
      )
      const stream = await gemini.interactions.create({ model: 'gemini-3.8-flash', input: 'Hello', stream: true })
      const consume = async () => {
        for await (const event of stream) {
          if (ending === 'early return' && (event as any).index === 1 && event.event_type === 'step.stop') break
        }
      }
      if (ending === 'provider error') await expect(consume()).rejects.toBe(error)
      else await consume()

      const properties = captured(posthog).properties
      expect(properties).toMatchObject({
        $ai_completion_id: 'v1_partial_usage',
        $ai_input_tokens: 12,
        $ai_output_tokens: 5,
        $ai_cache_read_input_tokens: 3,
        $ai_reasoning_tokens: 2,
        $ai_usage: usage,
      })
      expect(properties.$ai_stop_reason).not.toBe('completed')
      if (ending !== 'early return') expect(properties.$ai_is_error).toBe(true)
    }
  )

  test('does not invent cumulative usage from step_usage on an interrupted stream', async () => {
    const { posthog, gemini } = setup(entry)
    provider.create.mockResolvedValue(
      (async function* () {
        yield { event_type: 'interaction.created', interaction: { id: 'v1_step_usage' } }
        yield { event_type: 'step.stop', index: 0, step_usage: { total_input_tokens: 12, total_output_tokens: 5 } }
      })()
    )
    const stream = await gemini.interactions.create({ model: 'gemini-3.8-flash', input: 'Hello', stream: true })
    for await (const _event of stream) {
      /* consume the interrupted stream */
    }
    const properties = captured(posthog).properties
    expect(properties.$ai_input_tokens).toBeUndefined()
    expect(properties.$ai_output_tokens).toBeUndefined()
    expect(properties.$ai_stop_reason).toBe('incomplete')
  })

  test.each(['success', 'error'])('preserves the exact provider %s when input sanitization throws', async (outcome) => {
    const { posthog, gemini } = setup(entry)
    const telemetryError = new Error('sanitizer cannot read content')
    const input = {
      get content() {
        throw telemetryError
      },
    }
    const error = new Error('original provider failure')
    if (outcome === 'success') provider.create.mockResolvedValue(textInteraction)
    else provider.create.mockRejectedValue(error)

    const result = gemini.interactions.create({ model: 'gemini-3.8-flash', input } as any)
    if (outcome === 'success') await expect(result).resolves.toBe(textInteraction)
    else await expect(result).rejects.toBe(error)
    expect(provider.create).toHaveBeenCalledTimes(1)
    expect(provider.create.mock.calls[0][0].input).toBe(input)
    expect(posthog.capture).not.toHaveBeenCalled()
  })

  test.each(['success', 'error'])(
    'preserves streamed events and the original %s when final telemetry preparation throws',
    async (outcome) => {
      const { gemini } = setup(entry)
      const input = {
        get content() {
          throw new Error('sanitizer cannot read content')
        },
      }
      const originalError = new Error('original stream error')
      const events = [
        { event_type: 'interaction.created', interaction: { id: 'v1_telemetry_error' } },
        { event_type: 'interaction.completed', interaction: textInteraction },
      ]
      provider.create.mockResolvedValue(
        (async function* () {
          yield* events
          if (outcome === 'error') throw originalError
        })()
      )
      const stream = await gemini.interactions.create({ model: 'gemini-3.8-flash', input, stream: true } as any)
      const received = []
      const consume = async () => {
        for await (const event of stream) received.push(event)
      }
      if (outcome === 'success') await expect(consume()).resolves.toBeUndefined()
      else await expect(consume()).rejects.toBe(originalError)
      expect(received).toEqual(events)
      expect(received[0]).toBe(events[0])
      expect(received[1]).toBe(events[1])
    }
  )

  test('keeps stream telemetry accumulation failures from replacing caller events', async () => {
    const { gemini } = setup(entry)
    const malformed = {
      event_type: 'step.start',
      index: 0,
      step: {
        type: 'model_output',
        get content() {
          throw new Error('telemetry-only getter')
        },
      },
    }
    const terminal = { event_type: 'interaction.completed', interaction: textInteraction }
    provider.create.mockResolvedValue(
      (async function* () {
        yield malformed
        yield terminal
      })()
    )
    const stream = await gemini.interactions.create({ model: 'gemini-3.8-flash', input: 'Hello', stream: true })
    const received = []
    for await (const event of stream) received.push(event)
    expect(received[0]).toBe(malformed)
    expect(received[1]).toBe(terminal)
  })

  test.each([false, true])(
    'retains newer delta cumulative usage when terminal usage is missing (completed=%s)',
    async (completed) => {
      const { posthog, gemini } = setup(entry)
      const latestUsage = { total_input_tokens: 12, total_output_tokens: 6, total_cached_tokens: 3 }
      provider.create.mockResolvedValue(
        (async function* () {
          yield { event_type: 'interaction.created', interaction: { id: 'v1_delta_usage' } }
          yield { event_type: 'step.stop', index: 0, usage: { total_input_tokens: 12, total_output_tokens: 2 } }
          yield { event_type: 'step.start', index: 1, step: { type: 'model_output' } }
          yield {
            event_type: 'step.delta',
            index: 1,
            delta: { type: 'text', text: 'Later' },
            metadata: { total_usage: latestUsage },
          }
          if (completed)
            yield { event_type: 'interaction.completed', interaction: { id: 'v1_delta_usage', status: 'completed' } }
        })()
      )
      const stream = await gemini.interactions.create({ model: 'gemini-3.8-flash', input: 'Hello', stream: true })
      for await (const _event of stream) {
        /* consume all available usage snapshots */
      }
      const properties = captured(posthog).properties
      expect(properties).toMatchObject({
        $ai_input_tokens: 12,
        $ai_output_tokens: 6,
        $ai_cache_read_input_tokens: 3,
        $ai_usage: latestUsage,
      })
      expect(properties.$ai_stop_reason).toBe(completed ? 'completed' : 'incomplete')
    }
  )

  test('prefers terminal usage over earlier cumulative snapshots instead of summing them', async () => {
    const { posthog, gemini } = setup(entry)
    provider.create.mockResolvedValue(
      (async function* () {
        yield { event_type: 'interaction.created', interaction: { id: 'v1_final_usage' } }
        yield { event_type: 'step.stop', index: 0, usage: { total_input_tokens: 12, total_output_tokens: 2 } }
        yield {
          event_type: 'step.delta',
          index: 1,
          delta: { type: 'text', text: 'Later' },
          metadata: { total_usage: { total_input_tokens: 12, total_output_tokens: 6 } },
        }
        yield { event_type: 'interaction.completed', interaction: textInteraction }
      })()
    )
    const stream = await gemini.interactions.create({ model: 'gemini-3.8-flash', input: 'Hello', stream: true })
    for await (const _event of stream) {
      /* terminal response is authoritative */
    }
    const properties = captured(posthog).properties
    expect(properties).toMatchObject({ $ai_input_tokens: 12, $ai_output_tokens: 5, $ai_usage: textInteraction.usage })
  })

  test('forwards the cancellation reason during a pending provider reader read and releases its lock', async () => {
    const { posthog, gemini } = setup(entry)
    let finishPull!: () => void
    const cancel = vi.fn(() => finishPull())
    const source = new ReadableStream({
      start(controller) {
        controller.enqueue({ event_type: 'interaction.created', interaction: { id: 'v1_pending_read' } })
      },
      pull() {
        return new Promise<void>((resolve) => {
          finishPull = resolve
        })
      },
      cancel,
    })
    provider.create.mockResolvedValue(source)
    const stream = await gemini.interactions.create({ model: 'gemini-3.8-flash', input: 'Hello', stream: true })
    const reader = stream.getReader()
    await reader.read()
    const pending = reader.read()
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    const reason = new Error('caller cancelled')
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const result = await Promise.race([
        reader.cancel(reason).then(() => 'cancelled'),
        new Promise<string>((resolve) => {
          timer = setTimeout(() => resolve('timed out'), 300)
        }),
      ])
      expect(result).toBe('cancelled')
      expect(await pending).toEqual({ done: true, value: undefined })
      expect(cancel).toHaveBeenCalledTimes(1)
      expect(cancel).toHaveBeenCalledWith(reason)
      expect(source.locked).toBe(false)
      expect(captured(posthog).properties.$ai_stop_reason).toBe('cancelled')
    } finally {
      clearTimeout(timer)
      finishPull()
    }
  })

  test('does not close or enqueue after cancellation while immediate telemetry is still pending', async () => {
    const { posthog, gemini } = setup(entry)
    let finishCapture!: () => void
    ;(posthog.captureImmediate as vi.Mock).mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishCapture = resolve
        })
    )
    provider.create.mockResolvedValue(
      (async function* () {
        yield { event_type: 'interaction.completed', interaction: textInteraction }
      })()
    )
    const stream = await gemini.interactions.create({
      model: 'gemini-3.8-flash',
      input: 'Hello',
      stream: true,
      posthogCaptureImmediate: true,
    })
    const reader = stream.getReader()
    await reader.read()
    const pending = reader.read()
    await vi.waitFor(() => expect(posthog.captureImmediate).toHaveBeenCalledTimes(1))
    const cancelled = reader.cancel('stop while telemetry awaits')
    finishCapture()
    await cancelled
    expect(await pending).toEqual({ done: true, value: undefined })
    expect(posthog.captureImmediate).toHaveBeenCalledTimes(1)
    expect(posthog.capture).not.toHaveBeenCalled()
  })

  test('preserves an SDK async iterator error mapping after its direct reader rejects', async () => {
    const { posthog, gemini } = setup(entry)
    const rawError = new Error('raw transport error')
    const sdkError = new Error('SDK normalized error')
    const source = new ReadableStream({
      start(controller) {
        controller.error(rawError)
      },
    })
    const mappedIterator = vi.fn(() => ({
      next: async () => {
        throw sdkError
      },
      return: async () => ({ done: true, value: undefined }),
    }))
    const sdkStream = new Proxy(source, {
      get(target, key) {
        if (key === Symbol.asyncIterator) return mappedIterator
        const value = Reflect.get(target, key, target)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
    provider.create.mockResolvedValue(sdkStream)
    const stream = await gemini.interactions.create({ model: 'gemini-3.8-flash', input: 'Hello', stream: true })
    await expect(stream.getReader().read()).rejects.toBe(sdkError)
    expect(mappedIterator).toHaveBeenCalledTimes(1)
    expect(source.locked).toBe(false)
    expect(captured(posthog).properties.$ai_is_error).toBe(true)
  })

  test('preserves a provider cancellation failure and still releases its lock and captures once', async () => {
    const { posthog, gemini } = setup(entry)
    const cancelError = new Error('provider cancellation failed')
    const cancel = vi.fn(() => {
      throw cancelError
    })
    const source = new ReadableStream({
      start(controller) {
        controller.enqueue({ event_type: 'interaction.created', interaction: { id: 'cancel_failure' } })
      },
      cancel,
    })
    provider.create.mockResolvedValue(source)
    const stream = await gemini.interactions.create({ model: 'gemini-3.8-flash', input: 'Hello', stream: true })
    const reader = stream.getReader()
    await reader.read()
    await expect(reader.cancel('stop')).rejects.toBe(cancelError)
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(source.locked).toBe(false)
    expect(captured(posthog).properties.$ai_stop_reason).toBe('cancelled')
  })

  test.each(['status', 'steps'])(
    'preserves unary result identity when telemetry reads a throwing %s getter',
    async (key) => {
      const { gemini } = setup(entry)
      const result = { ...textInteraction }
      Object.defineProperty(result, key, {
        get() {
          throw new Error('telemetry-only getter')
        },
      })
      provider.create.mockResolvedValue(result)
      await expect(gemini.interactions.create({ model: 'gemini-3.8-flash', input: 'Hello' })).resolves.toBe(result)
      expect(provider.create).toHaveBeenCalledTimes(1)
    }
  )

  test.each([2, 3, 4, 5, 6, 7])(
    'never cancels a detached reader during SDK error normalization after %s microtasks',
    async (ticks) => {
      const { posthog, gemini } = setup(entry)
      const rawError = new Error('original transport error')
      const mappedError = new Error('SDK error')
      let controller!: ReadableStreamDefaultController<any>
      const source = new ReadableStream({
        start(value) {
          controller = value
        },
      })
      const sdkStream = new Proxy(source, {
        get(target, key) {
          if (key === Symbol.asyncIterator)
            return () => {
              const iterator = target[Symbol.asyncIterator]()
              return {
                async next() {
                  try {
                    return await iterator.next()
                  } catch {
                    throw mappedError
                  }
                },
                async return() {
                  return await iterator.return?.()
                },
              }
            }
          const value = Reflect.get(target, key, target)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
      provider.create.mockResolvedValue(sdkStream)
      const stream = await gemini.interactions.create({ model: 'gemini-3.8-flash', input: 'Hello', stream: true })
      const reader = stream.getReader()
      const pending = reader.read().catch((error) => error)
      controller.error(rawError)
      for (let tick = 0; tick < ticks; tick++) await Promise.resolve()
      const cancelError = await reader.cancel('stop').catch((error) => error)
      expect([rawError, mappedError]).toContain(cancelError)
      await pending
      await vi.waitFor(() => expect(posthog.capture).toHaveBeenCalledTimes(1))
      expect(source.locked).toBe(false)
    }
  )
})
