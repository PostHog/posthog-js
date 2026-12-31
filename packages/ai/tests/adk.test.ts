// The real @google/adk package pulls in the full agent runtime (and ESM-only
// dependencies that the test runner does not transform), so stub the BasePlugin base class the adapter
// extends. This mirrors how processor.test.ts mocks its heavy OpenTelemetry
// deps, and keeps the test focused on the adapter's capture behavior.
vi.mock('@google/adk', () => ({
  BasePlugin: class {
    public readonly name: string
    constructor(name: string) {
      this.name = name
    }
  },
}))

import { PostHogADKPlugin } from '../src/adk'
import {
  EVENT_OPTION_CASES,
  USER_EVENT_OPTIONS,
  asPostHogNodeMajor,
  capturedEvents,
  expectUserEventOptions,
} from './test-utils'

// Minimal mocks of the @google/adk callback payloads. The plugin only reads a
// handful of fields off each, so plain objects cast to the callback shapes are
// enough to exercise the full capture path through the shared
// captureAiGeneration primitive.
function createMockClient() {
  return {
    capture: vi.fn(),
    captureImmediate: vi.fn().mockResolvedValue(undefined),
    flush: vi.fn().mockResolvedValue(undefined),
  } as any
}

function createContext(overrides: Record<string, any> = {}): any {
  return {
    invocationId: 'inv_123',
    sessionId: 'sess_123',
    userId: 'user_123',
    agentName: 'assistant',
    invocationContext: {},
    eventActions: {},
    ...overrides,
  }
}

function createInvocationContext(overrides: Record<string, any> = {}): any {
  return {
    invocationId: 'inv_123',
    userId: 'user_123',
    userContent: { role: 'user', parts: [{ text: 'Hello there' }] },
    session: { id: 'sess_123', userId: 'user_123' },
    agent: { name: 'assistant' },
    ...overrides,
  }
}

function createRequest(overrides: Record<string, any> = {}): any {
  return {
    model: 'gemini-2.0-flash',
    contents: [{ role: 'user', parts: [{ text: 'Hello there' }] }],
    config: {
      systemInstruction: 'You are a helpful assistant',
      temperature: 0.7,
      maxOutputTokens: 256,
      tools: [{ functionDeclarations: [{ name: 'get_weather' }] }],
    },
    ...overrides,
  }
}

function createResponse(overrides: Record<string, any> = {}): any {
  return {
    content: { role: 'model', parts: [{ text: 'Hi, how can I help?' }] },
    modelVersion: 'gemini-2.0-flash-001',
    finishReason: 'STOP',
    usageMetadata: {
      promptTokenCount: 12,
      candidatesTokenCount: 8,
      thoughtsTokenCount: 3,
      cachedContentTokenCount: 4,
      totalTokenCount: 27,
    },
    ...overrides,
  }
}

function capturedEvent(client: ReturnType<typeof createMockClient>, index = 0): any {
  return client.capture.mock.calls[index][0]
}

describe('PostHogADKPlugin', () => {
  let client: ReturnType<typeof createMockClient>
  let plugin: PostHogADKPlugin

  beforeEach(() => {
    client = createMockClient()
    plugin = new PostHogADKPlugin({ client, distinctId: 'user@example.com' })
  })

  it('has the plugin name "posthog"', () => {
    expect(plugin.name).toBe('posthog')
  })

  it('does not intercept the model call (callbacks return undefined)', async () => {
    await expect(
      plugin.beforeModelCallback({ callbackContext: createContext(), llmRequest: createRequest() })
    ).resolves.toBeUndefined()
    await expect(
      plugin.afterModelCallback({ callbackContext: createContext(), llmResponse: createResponse() })
    ).resolves.toBeUndefined()
  })

  it('captures a full $ai_generation with input, output, model, tokens and latency', async () => {
    const ctx = createContext()
    await plugin.beforeModelCallback({ callbackContext: ctx, llmRequest: createRequest() })
    await plugin.afterModelCallback({ callbackContext: ctx, llmResponse: createResponse() })

    expect(client.capture).toHaveBeenCalledTimes(1)
    const event = capturedEvent(client)
    expect(event.event).toBe('$ai_generation')
    expect(event.distinctId).toBe('user@example.com')

    const props = event.properties
    expect(props.$ai_provider).toBe('gemini')
    expect(props.$ai_framework).toBe('google-adk')
    expect(props.$ai_model).toBe('gemini-2.0-flash-001')
    expect(props.$ai_trace_id).toBe('inv_123')
    expect(props.$ai_session_id).toBe('sess_123')
    expect(props.$ai_agent_name).toBe('assistant')
    expect(props.$ai_span_name).toBe('assistant')
    expect(props.$ai_stop_reason).toBe('STOP')
    expect(typeof props.$ai_latency).toBe('number')
    expect(props.$ai_latency).toBeGreaterThanOrEqual(0)

    // Input includes the system instruction prepended, then the user message
    expect(props.$ai_input).toEqual([
      { role: 'system', content: 'You are a helpful assistant' },
      { role: 'user', content: [{ type: 'text', text: 'Hello there' }] },
    ])
    // Output is normalized to the assistant role with content blocks
    expect(props.$ai_output_choices).toEqual([
      { role: 'assistant', content: [{ type: 'text', text: 'Hi, how can I help?' }] },
    ])

    // Model parameters extracted from the genai config
    expect(props.$ai_model_parameters).toEqual({ temperature: 0.7, maxOutputTokens: 256 })
    // Tools passed through
    expect(props.$ai_tools).toEqual([{ functionDeclarations: [{ name: 'get_weather' }] }])
  })

  it('captures thought parts as reasoning in input and output', async () => {
    const ctx = createContext()
    await plugin.beforeModelCallback({
      callbackContext: ctx,
      llmRequest: createRequest({
        contents: [
          { role: 'user', parts: [{ text: 'Is 91 prime?' }] },
          { role: 'model', parts: [{ text: '91 = 7 × 13.', thought: true }, { text: 'No.' }] },
        ],
        config: {},
      }),
    })
    await plugin.afterModelCallback({
      callbackContext: ctx,
      llmResponse: createResponse({
        content: { role: 'model', parts: [{ text: 'Try 17.', thought: true }, { text: 'No, 391 = 17 × 23.' }] },
      }),
    })

    const props = capturedEvent(client).properties
    expect(props.$ai_input[1]).toEqual({
      role: 'assistant',
      content: [
        { type: 'reasoning', text: '91 = 7 × 13.' },
        { type: 'text', text: 'No.' },
      ],
    })
    expect(props.$ai_output_choices).toEqual([
      {
        role: 'assistant',
        content: [
          { type: 'reasoning', text: 'Try 17.' },
          { type: 'text', text: 'No, 391 = 17 × 23.' },
        ],
      },
    ])
  })
  it('maps ADK usageMetadata onto PostHog token fields', async () => {
    const ctx = createContext()
    await plugin.beforeModelCallback({ callbackContext: ctx, llmRequest: createRequest() })
    await plugin.afterModelCallback({ callbackContext: ctx, llmResponse: createResponse() })

    const props = capturedEvent(client).properties
    expect(props.$ai_input_tokens).toBe(12)
    expect(props.$ai_output_tokens).toBe(8)
    expect(props.$ai_reasoning_tokens).toBe(3)
    expect(props.$ai_cache_read_input_tokens).toBe(4)
    // cached tokens are reported inside prompt tokens, not exclusively
    expect(props.$ai_cache_reporting_exclusive).toBe(false)
    // never hardcode cost
    expect(props.$ai_total_cost_usd).toBeUndefined()
  })

  it('omits cache reporting flag when there are no cached tokens', async () => {
    const ctx = createContext()
    await plugin.beforeModelCallback({ callbackContext: ctx, llmRequest: createRequest() })
    await plugin.afterModelCallback({
      callbackContext: ctx,
      llmResponse: createResponse({
        usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 8, totalTokenCount: 20 },
      }),
    })

    const props = capturedEvent(client).properties
    expect(props.$ai_cache_reporting_exclusive).toBeUndefined()
    expect(props.$ai_reasoning_tokens).toBeUndefined()
  })

  it('skips partial (streaming) responses and captures only the terminal one', async () => {
    const ctx = createContext()
    await plugin.beforeModelCallback({ callbackContext: ctx, llmRequest: createRequest() })
    await plugin.afterModelCallback({
      callbackContext: ctx,
      llmResponse: createResponse({ partial: true, content: { role: 'model', parts: [{ text: 'Hi' }] } }),
    })
    expect(client.capture).not.toHaveBeenCalled()

    await plugin.afterModelCallback({ callbackContext: ctx, llmResponse: createResponse() })
    expect(client.capture).toHaveBeenCalledTimes(1)
    expect(capturedEvent(client).properties.$ai_output_choices).toEqual([
      { role: 'assistant', content: [{ type: 'text', text: 'Hi, how can I help?' }] },
    ])
  })

  describe('time to first token', () => {
    beforeEach(() => {
      vi.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00Z'))
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it.each([
      ['text', { text: 'Hi' }],
      ['thought', { text: 'Thinking…', thought: true }],
      ['function call', { functionCall: { name: 'get_weather', args: { city: 'SF' } } }],
      ['inline data', { inlineData: { mimeType: 'image/png', data: 'iVBORw0KGgo=' } }],
      ['executable code', { executableCode: { language: 'PYTHON', code: 'print(2)' } }],
    ])('starts at the first partial response with a %s part', async (_kind, part) => {
      const ctx = createContext()
      await plugin.beforeModelCallback({ callbackContext: ctx, llmRequest: createRequest() })
      vi.advanceTimersByTime(100)
      await plugin.afterModelCallback({
        callbackContext: ctx,
        llmResponse: createResponse({ partial: true, content: { role: 'model', parts: [{ text: '' }] } }),
      })
      vi.advanceTimersByTime(150)
      await plugin.afterModelCallback({
        callbackContext: ctx,
        llmResponse: createResponse({ partial: true, content: { role: 'model', parts: [part] } }),
      })
      vi.advanceTimersByTime(500)
      await plugin.afterModelCallback({
        callbackContext: ctx,
        llmResponse: createResponse({ partial: true, content: { role: 'model', parts: [{ text: ' there' }] } }),
      })
      vi.advanceTimersByTime(1250)
      await plugin.afterModelCallback({ callbackContext: ctx, llmResponse: createResponse() })

      const props = capturedEvent(client).properties
      expect(props.$ai_time_to_first_token).toBe(0.25)
      expect(props.$ai_latency).toBe(2)
    })

    it('starts at a non-terminal streamed response', async () => {
      const ctx = createContext()
      await plugin.beforeModelCallback({ callbackContext: ctx, llmRequest: createRequest() })
      vi.advanceTimersByTime(300)
      await plugin.afterModelCallback({
        callbackContext: ctx,
        llmResponse: createResponse({
          partial: false,
          content: { role: 'model', parts: [{ functionCall: { name: 'get_weather', args: { city: 'SF' } } }] },
          usageMetadata: undefined,
          finishReason: undefined,
        }),
      })
      vi.advanceTimersByTime(700)
      await plugin.afterModelCallback({
        callbackContext: ctx,
        llmResponse: createResponse({ content: undefined, partial: false }),
      })

      const props = capturedEvent(client).properties
      expect(props.$ai_time_to_first_token).toBe(0.3)
      expect(props.$ai_latency).toBe(1)
    })

    it('stays unset for a non-streamed response', async () => {
      const ctx = createContext()
      await plugin.beforeModelCallback({ callbackContext: ctx, llmRequest: createRequest() })
      vi.advanceTimersByTime(800)
      await plugin.afterModelCallback({ callbackContext: ctx, llmResponse: createResponse() })

      const props = capturedEvent(client).properties
      expect(props).not.toHaveProperty('$ai_time_to_first_token')
      expect(props.$ai_latency).toBe(0.8)
    })
  })

  it('captures multi-part system instructions without truncating them', async () => {
    const ctx = createContext()
    await plugin.beforeModelCallback({
      callbackContext: ctx,
      llmRequest: createRequest({
        config: {
          systemInstruction: { parts: [{ text: 'First instruction. ' }, { text: 'Second instruction.' }] },
        },
      }),
    })
    await plugin.afterModelCallback({ callbackContext: ctx, llmResponse: createResponse() })

    expect(capturedEvent(client).properties.$ai_input[0]).toEqual({
      role: 'system',
      content: 'First instruction. Second instruction.',
    })
  })

  it('base64-encodes binary inline input when full AI capture is enabled', async () => {
    ;(client as any).enableFullAiCapture = true
    const ctx = createContext()
    await plugin.beforeModelCallback({
      callbackContext: ctx,
      llmRequest: createRequest({
        contents: [
          { role: 'user', parts: [{ inlineData: { mimeType: 'image/png', data: new Uint8Array([137, 80]) } }] },
        ],
        config: {},
      }),
    })
    await plugin.afterModelCallback({ callbackContext: ctx, llmResponse: createResponse() })

    expect(capturedEvent(client).properties.$ai_input).toEqual([
      {
        role: 'user',
        content: [{ type: 'image', inline_data: { mime_type: 'image/png', data: 'iVA=' } }],
      },
    ])
  })

  it('captures function calls in both input and output', async () => {
    const ctx = createContext()
    await plugin.beforeModelCallback({
      callbackContext: ctx,
      llmRequest: createRequest({
        contents: [
          { role: 'user', parts: [{ text: "What's the weather?" }] },
          { role: 'model', parts: [{ functionCall: { id: 'call_1', name: 'get_weather', args: { city: 'SF' } } }] },
          {
            role: 'user',
            parts: [{ functionResponse: { id: 'call_1', name: 'get_weather', response: { temp: 21 } } }],
          },
        ],
        config: {},
      }),
    })
    await plugin.afterModelCallback({
      callbackContext: ctx,
      llmResponse: createResponse({
        content: { role: 'model', parts: [{ functionCall: { name: 'get_weather', args: { city: 'SF' } } }] },
      }),
    })

    const props = capturedEvent(client).properties
    expect(props.$ai_input).toEqual([
      { role: 'user', content: [{ type: 'text', text: "What's the weather?" }] },
      {
        role: 'assistant',
        content: [{ type: 'function', id: 'call_1', function: { name: 'get_weather', arguments: { city: 'SF' } } }],
      },
      { role: 'user', content: [{ type: 'text', text: JSON.stringify({ temp: 21 }) }] },
    ])
    expect(props.$ai_output_choices).toEqual([
      {
        role: 'assistant',
        content: [{ type: 'function', function: { name: 'get_weather', arguments: { city: 'SF' } } }],
      },
    ])
  })

  it('captures file, code execution and server-side tool parts in both input and output', async () => {
    const ctx = createContext()
    const executableCode = { language: 'PYTHON', code: 'print(2)' }
    const codeExecutionResult = { outcome: 'OUTCOME_OK', output: '2\n' }
    const parts = [
      { fileData: { fileUri: 'https://files.example/abc', mimeType: 'image/png' } },
      { fileData: { fileUri: 'https://files.example/def', mimeType: 'audio/mp3' } },
      { executableCode },
      { codeExecutionResult },
      { toolCall: { id: 'tool_1', toolType: 'GOOGLE_SEARCH_WEB', args: { maxResults: 3 } } },
      { toolResponse: { id: 'tool_1', toolType: 'GOOGLE_SEARCH_WEB', response: { pageTitle: 'PostHog' } } },
    ]
    const content = [
      { type: 'image', file_data: { file_uri: 'https://files.example/abc', mime_type: 'image/png' } },
      { type: 'audio', file_data: { file_uri: 'https://files.example/def', mime_type: 'audio/mp3' } },
      { type: 'executable_code', executable_code: executableCode },
      { type: 'code_execution_result', code_execution_result: codeExecutionResult },
      { type: 'tool_call', tool_call: { id: 'tool_1', tool_type: 'GOOGLE_SEARCH_WEB', args: { maxResults: 3 } } },
      {
        type: 'tool_response',
        tool_response: { id: 'tool_1', tool_type: 'GOOGLE_SEARCH_WEB', response: { pageTitle: 'PostHog' } },
      },
    ]
    await plugin.beforeModelCallback({
      callbackContext: ctx,
      llmRequest: createRequest({
        contents: [{ role: 'user', parts }],
        config: {},
      }),
    })
    await plugin.afterModelCallback({
      callbackContext: ctx,
      llmResponse: createResponse({ content: { role: 'model', parts } }),
    })

    const props = capturedEvent(client).properties
    expect(props.$ai_input).toEqual([{ role: 'user', content }])
    expect(props.$ai_output_choices).toEqual([{ role: 'assistant', content }])
  })

  it.each([false, true])('redacts base64 media in code output unless full capture is on (%s)', async (fullCapture) => {
    ;(client as any).enableFullAiCapture = fullCapture
    const ctx = createContext()
    const dataUrl = `data:image/png;base64,${'A'.repeat(2000)}`
    const parts = [{ codeExecutionResult: { outcome: 'OUTCOME_OK', output: dataUrl } }]
    await plugin.beforeModelCallback({
      callbackContext: ctx,
      llmRequest: createRequest({ contents: [{ role: 'user', parts }], config: {} }),
    })
    await plugin.afterModelCallback({
      callbackContext: ctx,
      llmResponse: createResponse({ content: { role: 'model', parts } }),
    })

    const props = capturedEvent(client).properties
    const output = fullCapture ? dataUrl : '[base64 image/png redacted]'
    expect(props.$ai_input[0].content[0].code_execution_result.output).toBe(output)
    expect(props.$ai_output_choices[0].content[0].code_execution_result.output).toBe(output)
  })

  it('correlates multiple sequential model calls within one invocation (FIFO)', async () => {
    const ctx = createContext()
    await plugin.beforeModelCallback({
      callbackContext: ctx,
      llmRequest: createRequest({ contents: [{ role: 'user', parts: [{ text: 'first' }] }], config: {} }),
    })
    await plugin.afterModelCallback({
      callbackContext: ctx,
      llmResponse: createResponse({ content: { role: 'model', parts: [{ text: 'first answer' }] } }),
    })
    await plugin.beforeModelCallback({
      callbackContext: ctx,
      llmRequest: createRequest({ contents: [{ role: 'user', parts: [{ text: 'second' }] }], config: {} }),
    })
    await plugin.afterModelCallback({
      callbackContext: ctx,
      llmResponse: createResponse({ content: { role: 'model', parts: [{ text: 'second answer' }] } }),
    })

    expect(client.capture).toHaveBeenCalledTimes(2)
    expect(capturedEvent(client, 0).properties.$ai_input).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'first' }] },
    ])
    expect(capturedEvent(client, 0).properties.$ai_output_choices).toEqual([
      { role: 'assistant', content: [{ type: 'text', text: 'first answer' }] },
    ])
    expect(capturedEvent(client, 1).properties.$ai_input).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'second' }] },
    ])
  })

  it('captures a root trace, parented generations, and tool spans', async () => {
    const invocationContext = createInvocationContext()
    const callbackContext = createContext({ functionCallId: 'call_1' })

    await plugin.beforeRunCallback({ invocationContext })
    await plugin.beforeAgentCallback({ agent: { name: 'assistant' } as any, callbackContext })
    await plugin.beforeModelCallback({ callbackContext, llmRequest: createRequest() })
    await plugin.afterModelCallback({ callbackContext, llmResponse: createResponse() })
    await plugin.beforeToolCallback({
      tool: { name: 'get_weather' } as any,
      toolArgs: { city: 'SF' },
      toolContext: callbackContext,
    })
    await plugin.afterToolCallback({
      tool: { name: 'get_weather' } as any,
      toolArgs: { city: 'SF' },
      toolContext: callbackContext,
      result: { temp: 21 },
    })
    await plugin.afterAgentCallback({ agent: { name: 'assistant' } as any, callbackContext })
    await plugin.afterRunCallback({ invocationContext })

    expect(client.capture).toHaveBeenCalledTimes(4)
    const generation = capturedEvent(client, 0)
    expect(generation.event).toBe('$ai_generation')
    expect(generation.properties).toMatchObject({
      $ai_trace_id: 'inv_123',
      $ai_span_name: 'assistant',
    })
    expect(generation.properties.$ai_span_id).toEqual(expect.any(String))
    expect(generation.properties.$ai_parent_id).toEqual(expect.any(String))

    const toolSpan = capturedEvent(client, 1)
    expect(toolSpan.event).toBe('$ai_span')
    expect(toolSpan.properties).toMatchObject({
      $ai_trace_id: 'inv_123',
      $ai_span_id: 'call_1',
      $ai_parent_id: generation.properties.$ai_parent_id,
      $ai_span_name: 'get_weather',
      $ai_input_state: { city: 'SF' },
      $ai_output_state: { temp: 21 },
    })

    const agentSpan = capturedEvent(client, 2)
    expect(agentSpan.event).toBe('$ai_span')
    expect(agentSpan.properties).toMatchObject({
      $ai_trace_id: 'inv_123',
      $ai_span_id: generation.properties.$ai_parent_id,
      $ai_parent_id: 'inv_123',
      $ai_span_name: 'assistant',
    })

    const trace = capturedEvent(client, 3)
    expect(trace.event).toBe('$ai_trace')
    expect(trace.properties).toMatchObject({
      $ai_trace_id: 'inv_123',
      $ai_span_id: 'inv_123',
      $ai_span_name: 'assistant',
    })
  })

  it('cleans up pending model calls when a run is cancelled', async () => {
    const invocationContext = createInvocationContext()
    await plugin.beforeRunCallback({ invocationContext })
    await plugin.beforeModelCallback({ callbackContext: createContext(), llmRequest: createRequest() })

    expect((plugin as any)._pending.size).toBe(1)
    await plugin.afterRunCallback({ invocationContext })
    expect((plugin as any)._pending.size).toBe(0)
  })

  it('evicts only model calls older than the maximum pending age', async () => {
    vi.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00Z'))
    try {
      await plugin.beforeModelCallback({
        callbackContext: createContext({ invocationId: 'stale' }),
        llmRequest: createRequest({ contents: [{ role: 'user', parts: [{ text: 'stale' }] }] }),
      })
      vi.advanceTimersByTime(60 * 60 * 1000 + 1)
      await plugin.beforeModelCallback({
        callbackContext: createContext({ invocationId: 'recent' }),
        llmRequest: createRequest({ contents: [{ role: 'user', parts: [{ text: 'recent' }] }] }),
      })

      expect([...((plugin as any)._pending as Map<string, unknown[]>).keys()]).toEqual([
        expect.stringContaining('recent'),
      ])
    } finally {
      vi.useRealTimers()
    }
  })

  it('captures when invocationContext is absent', async () => {
    const ctx = createContext({ invocationContext: undefined })
    await plugin.beforeModelCallback({ callbackContext: ctx, llmRequest: createRequest() })
    await plugin.afterModelCallback({ callbackContext: ctx, llmResponse: createResponse() })

    expect(client.capture).toHaveBeenCalledTimes(1)
    expect(capturedEvent(client).properties.$ai_input).toHaveLength(2)
  })

  it('captures an error event on onModelErrorCallback', async () => {
    const ctx = createContext()
    await plugin.beforeModelCallback({ callbackContext: ctx, llmRequest: createRequest() })
    await plugin.onModelErrorCallback({ callbackContext: ctx, llmRequest: createRequest(), error: new Error('boom') })

    expect(client.capture).toHaveBeenCalledTimes(1)
    const props = capturedEvent(client).properties
    expect(props.$ai_is_error).toBe(true)
    expect(props.$ai_error).toContain('boom')
    expect(props.$ai_output_choices).toEqual([])
    expect(props.$ai_trace_id).toBe('inv_123')
  })

  it('captures an error event when the response carries an errorCode', async () => {
    const ctx = createContext()
    await plugin.beforeModelCallback({ callbackContext: ctx, llmRequest: createRequest() })
    await plugin.afterModelCallback({
      callbackContext: ctx,
      llmResponse: { errorCode: 'SAFETY', errorMessage: 'blocked by safety filter' } as any,
    })

    const props = capturedEvent(client).properties
    expect(props.$ai_is_error).toBe(true)
    expect(props.$ai_error).toContain('blocked by safety filter')
  })

  describe('distinct id resolution', () => {
    it('accepts a resolver function using the callback context', async () => {
      plugin = new PostHogADKPlugin({ client, distinctId: (ctx) => ctx.userId })
      const ctx = createContext({ userId: 'resolver-user' })
      await plugin.beforeModelCallback({ callbackContext: ctx, llmRequest: createRequest() })
      await plugin.afterModelCallback({ callbackContext: ctx, llmResponse: createResponse() })
      expect(capturedEvent(client).distinctId).toBe('resolver-user')
    })

    it('falls back to the ADK userId when no distinctId option is given', async () => {
      plugin = new PostHogADKPlugin({ client })
      const ctx = createContext({ userId: 'adk-user' })
      await plugin.beforeModelCallback({ callbackContext: ctx, llmRequest: createRequest() })
      await plugin.afterModelCallback({ callbackContext: ctx, llmResponse: createResponse() })
      expect(capturedEvent(client).distinctId).toBe('adk-user')
    })

    it('falls back to the ADK userId when the distinctId option is only whitespace', async () => {
      plugin = new PostHogADKPlugin({ client, distinctId: '  ' })
      const ctx = createContext({ userId: 'adk-user' })
      await plugin.beforeModelCallback({ callbackContext: ctx, llmRequest: createRequest() })
      await plugin.afterModelCallback({ callbackContext: ctx, llmResponse: createResponse() })
      expect(capturedEvent(client).distinctId).toBe('adk-user')
      expect(capturedEvent(client).options).toBeUndefined()
    })

    it.each(['', '  '])(
      'captures anonymously (personless) when there is no distinctId and the userId is %j',
      async (userId) => {
        plugin = new PostHogADKPlugin({ client })
        const ctx = createContext({ userId })
        await plugin.beforeModelCallback({ callbackContext: ctx, llmRequest: createRequest() })
        await plugin.afterModelCallback({ callbackContext: ctx, llmResponse: createResponse() })
        const event = capturedEvent(client)
        expect(event.distinctId).toBe('inv_123')
        expect(event.properties.$process_person_profile).toBe(false)
        expect(event.options).toBeUndefined()
      }
    )
  })

  it.each(EVENT_OPTION_CASES)(
    'sends the plugin options on posthog-node $major (personless: $personless)',
    async ({ major, personless }) => {
      client = asPostHogNodeMajor(createMockClient(), major)
      plugin = new PostHogADKPlugin({ client, options: USER_EVENT_OPTIONS })
      const userId = personless ? '' : 'user_123'
      const invocationContext = createInvocationContext({ userId })
      const callbackContext = createContext({ userId, functionCallId: 'call_1' })
      const tool = { name: 'get_weather' } as any

      await plugin.beforeRunCallback({ invocationContext })
      await plugin.beforeModelCallback({ callbackContext, llmRequest: createRequest() })
      await plugin.afterModelCallback({ callbackContext, llmResponse: createResponse() })
      await plugin.beforeToolCallback({ tool, toolArgs: { city: 'SF' }, toolContext: callbackContext })
      await plugin.afterToolCallback({ tool, toolArgs: { city: 'SF' }, toolContext: callbackContext, result: {} })
      await plugin.afterRunCallback({ invocationContext })

      const events = capturedEvents(client)
      expect(events.map((event) => event.event)).toEqual(['$ai_generation', '$ai_span', '$ai_trace'])
      for (const event of events) {
        expectUserEventOptions(event, major, personless)
      }
    }
  )

  it('redacts input and output content in privacy mode', async () => {
    plugin = new PostHogADKPlugin({ client, distinctId: 'user@example.com', privacyMode: true })
    const ctx = createContext()
    await plugin.beforeModelCallback({ callbackContext: ctx, llmRequest: createRequest() })
    await plugin.afterModelCallback({ callbackContext: ctx, llmResponse: createResponse() })

    const props = capturedEvent(client).properties
    expect(props.$ai_input).toBeNull()
    expect(props.$ai_output_choices).toBeNull()
  })

  it('attaches groups and extra properties to the event', async () => {
    plugin = new PostHogADKPlugin({
      client,
      distinctId: 'user@example.com',
      groups: { organization: 'org_1' },
      properties: { environment: 'production' },
    })
    const ctx = createContext()
    await plugin.beforeModelCallback({ callbackContext: ctx, llmRequest: createRequest() })
    await plugin.afterModelCallback({ callbackContext: ctx, llmResponse: createResponse() })

    const event = capturedEvent(client)
    expect(event.groups).toEqual({ organization: 'org_1' })
    expect(event.properties.environment).toBe('production')
  })

  it('captures immediately when captureImmediate is set', async () => {
    plugin = new PostHogADKPlugin({ client, distinctId: 'user@example.com', captureImmediate: true })
    const ctx = createContext()
    await plugin.beforeModelCallback({ callbackContext: ctx, llmRequest: createRequest() })
    await plugin.afterModelCallback({ callbackContext: ctx, llmResponse: createResponse() })

    expect(client.captureImmediate).toHaveBeenCalledTimes(1)
    expect(client.capture).not.toHaveBeenCalled()
  })

  it('uses a configurable provider label', async () => {
    plugin = new PostHogADKPlugin({ client, distinctId: 'user@example.com', provider: 'anthropic' })
    const ctx = createContext()
    await plugin.beforeModelCallback({ callbackContext: ctx, llmRequest: createRequest({ model: 'claude-sonnet-4' }) })
    await plugin.afterModelCallback({
      callbackContext: ctx,
      llmResponse: createResponse({ modelVersion: undefined }),
    })
    const props = capturedEvent(client).properties
    expect(props.$ai_provider).toBe('anthropic')
    expect(props.$ai_model).toBe('claude-sonnet-4')
  })

  it('waits for the terminal response before capturing a streamed function call', async () => {
    const ctx = createContext()
    await plugin.beforeModelCallback({ callbackContext: ctx, llmRequest: createRequest() })

    await plugin.afterModelCallback({
      callbackContext: ctx,
      llmResponse: createResponse({
        partial: false,
        content: { role: 'model', parts: [{ functionCall: { name: 'get_weather', args: { city: 'SF' } } }] },
        usageMetadata: undefined,
        finishReason: undefined,
      }),
    })
    expect(client.capture).not.toHaveBeenCalled()

    await plugin.afterModelCallback({
      callbackContext: ctx,
      llmResponse: createResponse({ content: undefined, partial: false }),
    })

    expect(client.capture).toHaveBeenCalledTimes(1)
    const props = capturedEvent(client).properties
    expect(props.$ai_input).toEqual([
      { role: 'system', content: 'You are a helpful assistant' },
      { role: 'user', content: [{ type: 'text', text: 'Hello there' }] },
    ])
    expect(props.$ai_output_choices).toEqual([
      {
        role: 'assistant',
        content: [{ type: 'function', function: { name: 'get_weather', arguments: { city: 'SF' } } }],
      },
    ])
    expect(props.$ai_input_tokens).toBe(12)
    expect(props.$ai_output_tokens).toBe(8)
  })

  describe('streamed calls', () => {
    const text = { text: 'Here you go' }
    const functionCall = { functionCall: { name: 'get_weather', args: { city: 'SF' } } }
    const image = { inlineData: { mimeType: 'image/png', data: 'iVBORw0KGgo=' } }
    const code = { executableCode: { language: 'PYTHON', code: 'print(1)' } }

    const textBlock = { type: 'text', text: 'Here you go' }
    const functionBlock = { type: 'function', function: { name: 'get_weather', arguments: { city: 'SF' } } }
    const imageBlock = {
      type: 'image',
      inline_data: { mime_type: 'image/png', data: '[base64 image/png redacted]' },
    }

    const model = (...parts: object[]) => ({ role: 'model', parts })
    const partial = (...parts: object[]) =>
      createResponse({ partial: true, content: model(...parts), finishReason: undefined })
    const flushed = (...parts: object[]) =>
      createResponse({ partial: false, content: model(...parts), finishReason: undefined })
    const finished = (...parts: object[]) => createResponse({ partial: false, content: model(...parts) })
    const closed = (finishReason = 'STOP', ...parts: object[]) =>
      createResponse({
        partial: false,
        content: parts.length > 0 ? model(...parts) : undefined,
        finishReason,
        errorCode: finishReason === 'STOP' ? undefined : finishReason,
      })
    const emptyFinish = (finishReason: string) => ({ errorCode: finishReason, finishReason })

    async function stream(responses: object[], ctx = createContext(), llmRequest = createRequest()): Promise<void> {
      await plugin.beforeModelCallback({ callbackContext: ctx, llmRequest })
      for (const llmResponse of responses) {
        await plugin.afterModelCallback({ callbackContext: ctx, llmResponse: llmResponse as any })
      }
    }

    it.each([
      ['a function call with the finish reason', [finished(functionCall), closed()], [functionBlock]],
      [
        'text, then a function call with the finish reason',
        [partial(text), flushed(text), finished(functionCall), closed()],
        [textBlock, functionBlock],
      ],
      ['an image with the finish reason', [finished(image), closed()], [imageBlock]],
      [
        'text, then an image with the finish reason, with the text repeated at close',
        [partial({ text: 'Here ' }), partial({ text: 'you go' }), finished(image), closed('STOP', text)],
        [textBlock, imageBlock],
      ],
      [
        'text, then executable code with the finish reason',
        [partial(text), flushed(text), finished(code), closed()],
        [textBlock],
      ],
      [
        'a function call held until close',
        [partial(text), flushed(text), closed('STOP', functionCall)],
        [textBlock, functionBlock],
      ],
      [
        'text, then an image whose chunk also holds text that arrives at close',
        [partial({ text: 'Here ' }), finished(image), closed('STOP', text)],
        [{ type: 'text', text: 'Here ' }, imageBlock, { type: 'text', text: 'you go' }],
      ],
      [
        'an image with the finish reason, then text that arrives at close',
        [finished(image), closed('STOP', text)],
        [imageBlock, textBlock],
      ],
      [
        'thinking and text, then only a function call at close',
        [partial({ text: 'Hmm', thought: true }), partial(text), closed('STOP', functionCall)],
        [{ type: 'reasoning', text: 'Hmm' }, textBlock, functionBlock],
      ],
      ['text cut off by a safety filter', [partial(text), emptyFinish('SAFETY'), closed('SAFETY', text)], [textBlock]],
      [
        'an image, then text aggregated at close',
        [flushed(image), partial(text), closed('STOP', text)],
        [imageBlock, textBlock],
      ],
      [
        'plain text aggregated at close',
        [partial({ text: 'Here ' }), partial({ text: 'you go' }), closed('STOP', text)],
        [textBlock],
      ],
      [
        'text cut off by a content free finish',
        [partial(text), emptyFinish('MAX_TOKENS'), closed('MAX_TOKENS', text)],
        [textBlock],
      ],
      ['text cut off with the finish reason', [partial(text), closed('MAX_TOKENS', text)], [textBlock]],
      [
        'thinking cut off by a content free finish',
        [partial({ text: 'Hmm', thought: true }), emptyFinish('MAX_TOKENS')],
        [{ type: 'reasoning', text: 'Hmm' }],
      ],
      [
        'a completed interaction that repeats its parts twice',
        [
          { ...partial(text), turnComplete: false },
          { ...flushed(functionCall), turnComplete: false },
          { ...finished(text, functionCall), turnComplete: true },
          { ...finished(text, functionCall), turnComplete: true },
        ],
        [textBlock, functionBlock],
      ],
    ])('captures one complete generation for %s', async (_name, responses, content) => {
      await stream(responses)
      await plugin.afterRunCallback({ invocationContext: createInvocationContext() })

      expect(client.capture).toHaveBeenCalledTimes(1)
      const props = capturedEvent(client).properties
      expect(props.$ai_output_choices).toEqual([{ role: 'assistant', content }])
      expect(props.$ai_input).toHaveLength(2)
      expect(props.$ai_latency).toEqual(expect.any(Number))
      expect(props).not.toHaveProperty('$ai_is_error')
    })

    it('keeps only the function call that ADK parsed from the text of a Gemma 3 model', async () => {
      const thought = { text: 'Hmm', thought: true }
      await stream(
        [partial(thought), partial({ text: '{"name":"get_weather"}' }), closed('STOP', functionCall)],
        createContext(),
        createRequest({ model: 'gemma-3-27b-it' })
      )
      await plugin.afterRunCallback({ invocationContext: createInvocationContext() })

      expect(client.capture).toHaveBeenCalledTimes(1)
      expect(capturedEvent(client).properties.$ai_output_choices).toEqual([
        { role: 'assistant', content: [{ type: 'reasoning', text: 'Hmm' }, functionBlock] },
      ])
    })

    const unmetered = { usageMetadata: undefined, modelVersion: undefined }

    it.each([
      [
        'only earlier chunks carry them',
        [partial(text), emptyFinish('MAX_TOKENS'), { ...closed('MAX_TOKENS', text), ...unmetered }],
      ],
      ['only the response from close() carries them', [{ ...finished(functionCall), ...unmetered }, closed()]],
      [
        'close() updates them',
        [{ ...finished(image), usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1 } }, closed()],
      ],
    ])('keeps the final tokens and model version when %s', async (_name, responses) => {
      await stream(responses)

      expect(client.capture).toHaveBeenCalledTimes(1)
      const props = capturedEvent(client).properties
      expect(props.$ai_input_tokens).toBe(12)
      expect(props.$ai_output_tokens).toBe(8)
      expect(props.$ai_reasoning_tokens).toBe(3)
      expect(props.$ai_cache_read_input_tokens).toBe(4)
      expect(props.$ai_model).toBe('gemini-2.0-flash-001')
    })

    it('waits for close() when an SSE call starts with an empty error finish', async () => {
      const ctx = createContext({ invocationContext: { runConfig: { streamingMode: 'sse' } } })
      await stream([emptyFinish('SAFETY'), closed('SAFETY')], ctx)

      expect(client.capture).toHaveBeenCalledTimes(1)
      expect(capturedEvent(client).properties.$ai_is_error).toBe(true)
      expect(capturedEvent(client).properties.$ai_input_tokens).toBe(12)
    })

    describe('when close() has not arrived', () => {
      const invocationContext = createInvocationContext()
      const agent = { name: 'assistant' } as any
      const functionOutput = [{ role: 'assistant', content: [functionBlock] }]

      const boundaries: Array<[string, (ctx: any) => Promise<unknown>]> = [
        [
          'the next model call',
          () => plugin.beforeModelCallback({ callbackContext: createContext(), llmRequest: createRequest() }),
        ],
        ['the end of the agent', (ctx) => plugin.afterAgentCallback({ agent, callbackContext: ctx })],
        ['the end of the run', () => plugin.afterRunCallback({ invocationContext })],
        [
          'the failure of the run',
          () => plugin.onRunErrorCallback({ invocationContext, error: new Error('session store failed') }),
        ],
      ]

      it.each(boundaries)('captures the finished call once at %s', async (_name, reach) => {
        const ctx = createContext()
        await plugin.beforeRunCallback({ invocationContext })
        await plugin.beforeAgentCallback({ agent, callbackContext: ctx })
        await stream([finished(functionCall)], ctx)
        expect(client.capture).not.toHaveBeenCalled()

        await reach(ctx)
        await plugin.afterModelCallback({ callbackContext: ctx, llmResponse: closed() })
        await plugin.afterRunCallback({ invocationContext })

        const events = capturedEvents(client)
        const generations = events.filter(({ event }) => event === '$ai_generation')
        expect(events[0]).toBe(generations[0])
        expect(generations).toHaveLength(1)
        expect(generations[0].properties?.$ai_output_choices).toEqual(functionOutput)
        expect(generations[0].properties?.$ai_input_tokens).toBe(12)
        expect(generations[0].properties?.$ai_parent_id).not.toBe('inv_123')
      })

      it('leaves no timer or run state behind when the run fails', async () => {
        vi.useFakeTimers()
        try {
          await plugin.beforeRunCallback({ invocationContext })
          await stream([finished(functionCall)])
          await plugin.onRunErrorCallback({ invocationContext, error: new Error('session store failed') })
          expect(vi.getTimerCount()).toBe(0)
        } finally {
          vi.useRealTimers()
        }

        expect(client.capture).toHaveBeenCalledTimes(1)
        expect((plugin as any)._traces.size).toBe(0)
      })

      it('captures the finished call after a while when no callback follows', async () => {
        vi.useFakeTimers()
        try {
          const ctx = createContext()
          await stream([finished(functionCall)], ctx)
          await vi.runAllTimersAsync()
          await plugin.afterModelCallback({ callbackContext: ctx, llmResponse: closed() })
        } finally {
          vi.useRealTimers()
        }

        expect(client.capture).toHaveBeenCalledTimes(1)
        expect(capturedEvent(client).properties.$ai_output_choices).toEqual(functionOutput)
      })

      it('leaves tool time out of the latency and the timestamp', async () => {
        vi.useFakeTimers({ now: 1_000_000 })
        try {
          const ctx = createContext()
          const tool = { name: 'get_weather' } as any
          await plugin.beforeModelCallback({ callbackContext: ctx, llmRequest: createRequest() })
          vi.advanceTimersByTime(2_000)
          await plugin.afterModelCallback({
            callbackContext: ctx,
            llmResponse: { ...finished(functionCall), ...unmetered },
          })
          await plugin.beforeToolCallback({ tool, toolArgs: {}, toolContext: ctx })
          vi.advanceTimersByTime(30_000)
          await plugin.afterToolCallback({ tool, toolArgs: {}, toolContext: ctx, result: {} })
          await plugin.afterModelCallback({ callbackContext: ctx, llmResponse: closed() })
        } finally {
          vi.useRealTimers()
        }

        const generations = capturedEvents(client).filter(({ event }) => event === '$ai_generation')
        expect(generations).toHaveLength(1)
        expect(generations[0].properties?.$ai_latency).toBe(2)
        expect(generations[0].properties?.$ai_input_tokens).toBe(12)
        expect(generations[0].timestamp).toEqual(new Date(1_002_000))
      })

      it('captures text from close() at once, since an app may stop reading there', async () => {
        await stream([partial({ text: 'Here ' }), partial({ text: 'you go' }), closed('STOP', text)])

        expect(client.capture).toHaveBeenCalledTimes(1)
      })
    })

    it('counts the tokens of a finished stream once', async () => {
      await stream([finished(functionCall), closed()])

      const inputTokens = client.capture.mock.calls.map(([event]: any) => event.properties.$ai_input_tokens)
      expect(inputTokens).toEqual([12])
    })

    it.each([
      ['a safety block without content', [emptyFinish('SAFETY'), closed('SAFETY')], 'SAFETY'],
      ['a request failure', [{ errorCode: '500', errorMessage: 'Internal error' }], 'Internal error'],
      [
        'a request failure after text',
        [partial(text), { errorCode: '500', errorMessage: 'Internal error' }],
        'Internal error',
      ],
      [
        'a safety block with only a thought signature',
        [
          {
            content: model({ text: '', thoughtSignature: 'sig_123' }),
            finishReason: 'SAFETY',
            errorCode: 'SAFETY',
            errorMessage: 'Blocked by safety filter',
          },
        ],
        'Blocked by safety filter',
      ],
    ])('captures one error for %s', async (_name, responses, message) => {
      await stream(responses)

      expect(client.capture).toHaveBeenCalledTimes(1)
      const props = capturedEvent(client).properties
      expect(props.$ai_is_error).toBe(true)
      expect(props.$ai_error).toContain(message)
      expect(props.$ai_output_choices).toEqual([])
    })

    it('keeps interleaved parallel branches apart', async () => {
      const branches = ['first', 'second'].map((name) => ({
        ctx: createContext({ invocationContext: { branch: name }, eventActions: {} }),
        part: { text: name },
      }))
      for (const { ctx } of branches) {
        await plugin.beforeModelCallback({ callbackContext: ctx, llmRequest: createRequest() })
      }
      const steps = [(part: object) => partial(part), () => finished(image), (part: object) => closed('STOP', part)]
      for (const step of steps) {
        for (const { ctx, part } of branches) {
          await plugin.afterModelCallback({ callbackContext: ctx, llmResponse: step(part) })
        }
      }

      expect(client.capture.mock.calls.map(([event]: any) => event.properties.$ai_output_choices[0].content)).toEqual([
        [{ type: 'text', text: 'first' }, imageBlock],
        [{ type: 'text', text: 'second' }, imageBlock],
      ])
    })

    it('captures the next model call after a finished one', async () => {
      const ctx = createContext()
      await stream([finished(functionCall), closed()], ctx)
      await stream([closed('STOP', text)], ctx)

      expect(client.capture).toHaveBeenCalledTimes(2)
      expect(capturedEvent(client, 1).properties.$ai_output_choices).toEqual([
        { role: 'assistant', content: [textBlock] },
      ])
    })

    it('keeps a stream that never finished out of the next model call', async () => {
      const contents = [{ role: 'user', parts: [{ text: 'Second question' }] }]
      const next = createContext()
      await stream([partial({ text: 'Unfinished' }), flushed({ text: 'Unfinished' }, functionCall)])
      await plugin.beforeModelCallback({ callbackContext: next, llmRequest: createRequest({ contents }) })
      await plugin.afterModelCallback({ callbackContext: next, llmResponse: closed('STOP', text) })

      expect(client.capture).toHaveBeenCalledTimes(1)
      const props = capturedEvent(client).properties
      expect(props.$ai_output_choices).toEqual([{ role: 'assistant', content: [textBlock] }])
      expect(JSON.stringify(props.$ai_input)).toContain('Second question')
    })

    it('keeps an abandoned stream out of a response recovered after a model error', async () => {
      const request = (question: string) =>
        createRequest({ contents: [{ role: 'user', parts: [{ text: question }] }], config: {} })
      const next = createContext()
      await stream([flushed(functionCall)], createContext(), request('Abandoned question'))
      await plugin.beforeModelCallback({ callbackContext: next, llmRequest: request('Second question') })
      await plugin.onModelErrorCallback({
        callbackContext: next,
        llmRequest: request('Second question'),
        error: new Error('transient error'),
      })
      await plugin.afterModelCallback({ callbackContext: next, llmResponse: createResponse({ content: model(text) }) })

      expect(client.capture).toHaveBeenCalledTimes(2)
      const props = capturedEvent(client, 1).properties
      expect(props.$ai_output_choices).toEqual([{ role: 'assistant', content: [textBlock] }])
      expect(JSON.stringify(props.$ai_input)).not.toContain('Abandoned question')
    })

    it('captures a call whose context has no event actions', async () => {
      const onError = vi.fn()
      plugin = new PostHogADKPlugin({ client, distinctId: 'user@example.com', onError })
      await stream([createResponse()], createContext({ eventActions: undefined }))

      expect(client.capture).toHaveBeenCalledTimes(1)
      expect(capturedEvent(client).properties.$ai_input).toHaveLength(2)
      expect(onError).not.toHaveBeenCalled()
    })

    it('captures a response that has no pending call', async () => {
      await plugin.afterModelCallback({ callbackContext: createContext(), llmResponse: closed('STOP', text) })

      expect(client.capture).toHaveBeenCalledTimes(1)
    })

    it('captures live responses that carry no finish reason', async () => {
      const live = (value: string) => ({ content: model({ text: value }) })
      await stream([live('one'), live('two')])

      expect(client.capture).toHaveBeenCalledTimes(2)
    })

    it('captures a response recovered after a model error', async () => {
      const ctx = createContext()
      await stream([finished(functionCall)], ctx)
      await plugin.onModelErrorCallback({
        callbackContext: ctx,
        llmRequest: createRequest(),
        error: new Error('reset'),
      })
      await plugin.afterModelCallback({ callbackContext: ctx, llmResponse: createResponse() })

      const isError = capturedEvents(client).map(({ properties }) => properties?.$ai_is_error)
      expect(isError).toEqual([true, undefined])
    })

    it.each([
      ['a partial finish', [{ ...partial(text), finishReason: 'STOP' }]],
      ['an empty finish', [partial(text), emptyFinish('MAX_TOKENS')]],
      ['an image', [partial(text), finished(image)]],
      ['executable code', [partial(text), finished(code)]],
      ['a function call', [partial(text), finished(functionCall)]],
    ])(
      'captures one error with its original timing and tokens when a stream fails after %s',
      async (_name, responses) => {
        vi.useFakeTimers({ now: 1_000_000 })
        try {
          const ctx = createContext()
          const llmRequest = createRequest()
          await plugin.beforeModelCallback({ callbackContext: ctx, llmRequest })
          vi.advanceTimersByTime(1_000)
          for (const llmResponse of responses) {
            await plugin.afterModelCallback({ callbackContext: ctx, llmResponse: llmResponse as any })
          }
          vi.advanceTimersByTime(2_000)
          await plugin.onModelErrorCallback({ callbackContext: ctx, llmRequest, error: new Error('ECONNRESET') })
          expect(vi.getTimerCount()).toBe(0)
        } finally {
          vi.useRealTimers()
        }

        const events = capturedEvents(client)
        expect(events).toHaveLength(1)
        expect(events[0].properties?.$ai_is_error).toBe(true)
        expect(events[0].properties?.$ai_input_tokens).toBe(12)
        expect(events[0].properties?.$ai_latency).toBe(3)
        expect(events[0].properties?.$ai_time_to_first_token).toBe(1)
        expect(events[0]).not.toHaveProperty('timestamp')
      }
    )

    it('captures an earlier finished call when the next call fails after a partial finish', async () => {
      const next = createContext()
      await plugin.beforeModelCallback({ callbackContext: next, llmRequest: createRequest() })
      await stream([finished(functionCall)])
      await plugin.afterModelCallback({
        callbackContext: next,
        llmResponse: { ...partial(text), finishReason: 'STOP' },
      })
      await plugin.onModelErrorCallback({
        callbackContext: next,
        llmRequest: createRequest(),
        error: new Error('ECONNRESET'),
      })

      const isError = capturedEvents(client).map(({ properties }) => properties?.$ai_is_error)
      expect(isError).toEqual([undefined, true])
      expect(capturedEvent(client).properties.$ai_output_choices[0].content).toEqual([functionBlock])
    })

    it.each(['none', 'bidi'])('captures a finished function call at once when streamingMode is %s', async (mode) => {
      const ctx = createContext({ invocationContext: { runConfig: { streamingMode: mode } } })
      await stream([finished(functionCall)], ctx)

      expect(client.capture).toHaveBeenCalledTimes(1)
      expect(capturedEvent(client).properties.$ai_output_choices).toEqual([
        { role: 'assistant', content: [functionBlock] },
      ])
    })

    it.each([
      ['an empty finish', [emptyFinish('MAX_TOKENS'), closed('MAX_TOKENS', text)], [textBlock]],
      ['a function call', [flushed(text), finished(functionCall), closed('MAX_TOKENS')], [textBlock, functionBlock]],
    ])('waits for close() when text with a finish reason is followed by %s', async (_name, responses, content) => {
      const first = {
        ...partial(text),
        finishReason: 'MAX_TOKENS',
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
        modelVersion: undefined,
      }
      const early = responses.slice(0, -1).map((response) => ({ ...response, usageMetadata: undefined }))
      await stream([first, ...early, ...responses.slice(-1)])

      expect(client.capture).toHaveBeenCalledTimes(1)
      const props = capturedEvent(client).properties
      expect(props.$ai_output_choices).toEqual([{ role: 'assistant', content }])
      expect(props.$ai_input_tokens).toBe(12)
      expect(props.$ai_output_tokens).toBe(8)
      expect(props.$ai_model).toBe('gemini-2.0-flash-001')
    })

    it.each([
      ['a safety block', [], { text: '' }, closed('SAFETY')],
      ['a safety block after an image', [flushed(image)], { text: '' }, closed('SAFETY')],
      ['a function call', [], functionCall, closed('STOP', functionCall)],
    ])(
      'captures close() at once when %s was already streamed as a partial finish',
      async (_name, before, part, closing) => {
        await stream([...before, { ...partial(part), finishReason: closing.finishReason }, closing])

        expect(client.capture).toHaveBeenCalledTimes(1)
      }
    )

    it.each([
      ['an image', image],
      ['a function call', functionCall],
    ])('starts the time to first token at %s that carries the finish reason', async (_name, part) => {
      vi.useFakeTimers({ now: 1_000_000 })
      try {
        const ctx = createContext()
        await plugin.beforeModelCallback({ callbackContext: ctx, llmRequest: createRequest() })
        vi.advanceTimersByTime(400)
        await plugin.afterModelCallback({ callbackContext: ctx, llmResponse: finished(part) })
        vi.advanceTimersByTime(500)
        await plugin.afterModelCallback({ callbackContext: ctx, llmResponse: closed('STOP', text) })
      } finally {
        vi.useRealTimers()
      }

      expect(capturedEvent(client).properties.$ai_time_to_first_token).toBe(0.4)
    })

    it('captures a finished call that is evicted for its age and stops its timer', async () => {
      vi.useFakeTimers()
      try {
        const ctx = createContext({ invocationId: 'stale' })
        await plugin.beforeModelCallback({ callbackContext: ctx, llmRequest: createRequest() })
        vi.advanceTimersByTime(60 * 60 * 1000 + 1)
        await plugin.afterModelCallback({ callbackContext: ctx, llmResponse: finished(functionCall) })
        expect(vi.getTimerCount()).toBe(1)

        await plugin.beforeRunCallback({ invocationContext: createInvocationContext({ invocationId: 'recent' }) })
        expect(vi.getTimerCount()).toBe(0)
      } finally {
        vi.useRealTimers()
      }

      expect(client.capture).toHaveBeenCalledTimes(1)
      expect(capturedEvent(client).properties.$ai_trace_id).toBe('stale')
      expect(capturedEvent(client).properties.$ai_output_choices[0].content).toEqual([functionBlock])
    })

    it('captures a call that finishes while the run is ending and leaves no timer', async () => {
      vi.useFakeTimers()
      try {
        plugin = new PostHogADKPlugin({ client, distinctId: 'user@example.com', captureImmediate: true })
        const late = createContext({ invocationContext: { branch: 'late' } })
        await plugin.beforeModelCallback({ callbackContext: late, llmRequest: createRequest() })
        await stream([finished(functionCall)], createContext({ invocationContext: { branch: 'early' } }))
        client.captureImmediate.mockImplementationOnce(async () => {
          await plugin.afterModelCallback({ callbackContext: late, llmResponse: finished(image) })
        })
        await plugin.afterRunCallback({ invocationContext: createInvocationContext() })

        expect(vi.getTimerCount()).toBe(0)
      } finally {
        vi.useRealTimers()
      }

      const contents = client.captureImmediate.mock.calls.map(([event]: any) => event.properties.$ai_output_choices[0])
      expect(contents).toEqual([
        { role: 'assistant', content: [functionBlock] },
        { role: 'assistant', content: [imageBlock] },
      ])
    })

    it('captures a call whose event actions are not an object', async () => {
      const onError = vi.fn()
      plugin = new PostHogADKPlugin({ client, distinctId: 'user@example.com', onError })
      const contexts = ['ok', 'done'].map((eventActions) => createContext({ eventActions }))
      await plugin.beforeModelCallback({ callbackContext: contexts[0], llmRequest: createRequest() })
      await plugin.afterModelCallback({ callbackContext: contexts[1], llmResponse: createResponse() })

      expect(client.capture).toHaveBeenCalledTimes(1)
      expect(capturedEvent(client).properties.$ai_input).toHaveLength(2)
      expect(onError).not.toHaveBeenCalled()
    })
  })

  it('pairs out-of-order parallel responses with their own request', async () => {
    const firstContext = createContext({ agentName: 'worker', invocationContext: { branch: 'parallel.first' } })
    const secondContext = createContext({ agentName: 'worker', invocationContext: { branch: 'parallel.second' } })
    await plugin.beforeModelCallback({
      callbackContext: firstContext,
      llmRequest: createRequest({ contents: [{ role: 'user', parts: [{ text: 'first request' }] }], config: {} }),
    })
    await plugin.beforeModelCallback({
      callbackContext: secondContext,
      llmRequest: createRequest({ contents: [{ role: 'user', parts: [{ text: 'second request' }] }], config: {} }),
    })

    await plugin.afterModelCallback({
      callbackContext: secondContext,
      llmResponse: createResponse({ content: { role: 'model', parts: [{ text: 'second response' }] } }),
    })
    await plugin.afterModelCallback({
      callbackContext: firstContext,
      llmResponse: createResponse({ content: { role: 'model', parts: [{ text: 'first response' }] } }),
    })

    expect(capturedEvent(client, 0).properties.$ai_input).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'second request' }] },
    ])
    expect(capturedEvent(client, 1).properties.$ai_input).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'first request' }] },
    ])
  })

  it('invokes onError when event capture fails', async () => {
    const captureError = new Error('capture failed')
    client.capture.mockImplementation(() => {
      throw captureError
    })
    const onError = vi.fn()
    plugin = new PostHogADKPlugin({ client, onError })
    const ctx = createContext()
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    await plugin.beforeModelCallback({ callbackContext: ctx, llmRequest: createRequest() })
    await plugin.afterModelCallback({ callbackContext: ctx, llmResponse: createResponse() })

    expect(onError).toHaveBeenCalledWith(captureError)
    consoleWarn.mockRestore()
  })
})
