import { PostHog } from 'posthog-node'
import { withTracing } from '../src/index'
import type {
  LanguageModelV2,
  LanguageModelV2CallOptions,
  LanguageModelV2StreamPart,
  LanguageModelV3,
  LanguageModelV3CallOptions,
  LanguageModelV3StreamPart,
} from '@ai-sdk/provider'
import {
  EVENT_OPTION_CASES,
  USER_EVENT_OPTIONS,
  asPostHogNodeMajor,
  capturedEvents,
  expectUserEventOptions,
  flushPromises,
} from './test-utils'
import { version } from '../package.json'

// Mock PostHog
vi.mock('posthog-node', () => {
  return {
    PostHog: vi.fn().mockImplementation(() => {
      return {
        capture: vi.fn(),
        captureImmediate: vi.fn(),
        privacy_mode: false,
      }
    }),
  }
})

// Extract prompt text from message content (handles both string and array formats)
const getPromptText = (content: any): string => {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    const textPart = content.find((c: any) => c.type === 'text')
    return textPart?.text || ''
  }
  return ''
}

// Helper to create V3-style token usage object
const v3TokenUsage = (input: number, output: number, reasoning?: number) => ({
  inputTokens: { total: input, noCache: input, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: output, text: output - (reasoning ?? 0), reasoning: reasoning },
})

const settlePromptly = async <T>(promise: Promise<T>): Promise<T> => {
  let timeoutId: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error('Operation did not settle promptly')), 250)
  })

  try {
    return await Promise.race([promise, timeout])
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId)
    }
  }
}

// Create a mock V3 model (AI SDK 6)
const createMockV3Model = (modelId: string): LanguageModelV3 => {
  const mockResponses = {
    'What is 9 + 10?': { text: '19', usage: v3TokenUsage(10, 2) },
    'What is 10 + 11?': { text: '21', usage: v3TokenUsage(10, 2) },
    'What is 12 + 13?': { text: '25', usage: v3TokenUsage(10, 2) },
  }

  return {
    specificationVersion: 'v3' as const,
    provider: 'openai',
    modelId: modelId,
    supportedUrls: {},
    doGenerate: vi.fn().mockImplementation(async (params: LanguageModelV3CallOptions) => {
      const userMessage = params.prompt.find((m: any) => m.role === 'user')
      const promptText = getPromptText(userMessage?.content)
      const response = mockResponses[promptText as keyof typeof mockResponses] || {
        text: 'Unknown',
        usage: v3TokenUsage(5, 1),
      }

      return {
        text: response.text,
        usage: response.usage,
        content: [{ type: 'text', text: response.text }],
        response: { modelId: modelId },
        providerMetadata: {},
        finishReason: { unified: 'stop' as const, raw: undefined },
        warnings: [],
      }
    }),
    doStream: vi.fn(),
  } as LanguageModelV3
}

// Create a mock V2 model (AI SDK 5)
const createMockV2Model = (modelId: string): LanguageModelV2 => {
  const mockResponses = {
    'What is 9 + 10?': { text: '19', usage: { inputTokens: 10, outputTokens: 2 } },
    'What is 10 + 11?': { text: '21', usage: { inputTokens: 10, outputTokens: 2 } },
    'What is 12 + 13?': { text: '25', usage: { inputTokens: 10, outputTokens: 2 } },
  }

  return {
    specificationVersion: 'v2' as const,
    provider: 'openai',
    modelId: modelId,
    supportedUrls: {},
    doGenerate: vi.fn().mockImplementation(async (params: LanguageModelV2CallOptions) => {
      const userMessage = params.prompt.find((m: any) => m.role === 'user')
      const promptText = getPromptText(userMessage?.content)
      const response = mockResponses[promptText as keyof typeof mockResponses] || {
        text: 'Unknown',
        usage: { inputTokens: 5, outputTokens: 1 },
      }

      return {
        text: response.text,
        usage: response.usage,
        content: [{ type: 'text', text: response.text }],
        response: { modelId: modelId },
        providerMetadata: {},
        finishReason: 'stop' as const,
        warnings: [],
      }
    }),
    doStream: vi.fn(),
  } as LanguageModelV2
}

// Helper to extract numeric token value from V2 (number) or V3 (object with .total) formats
const extractTokenValue = (value: unknown): number => {
  if (typeof value === 'number') return value
  if (
    value &&
    typeof value === 'object' &&
    'total' in value &&
    typeof (value as { total: unknown }).total === 'number'
  ) {
    return (value as { total: number }).total
  }
  return 0
}

// Simulate what generateText does - works with both V2 and V3
const simulateGenerateText = async ({ model, prompt }: { model: any; prompt: string }) => {
  const messages = [{ role: 'user' as const, content: [{ type: 'text' as const, text: prompt }] }]
  const result = await model.doGenerate({ prompt: messages })

  const promptTokens = extractTokenValue(result.usage.inputTokens)
  const completionTokens = extractTokenValue(result.usage.outputTokens)

  return {
    text: result.content[0]?.text || result.text,
    usage: {
      promptTokens,
      completionTokens,
      totalTokens: promptTokens + completionTokens,
    },
  }
}

// Helper to create streaming model for both versions
const createMockStreamingModel = <T extends 'v2' | 'v3'>(
  version: T,
  streamParts: T extends 'v3' ? LanguageModelV3StreamPart[] : LanguageModelV2StreamPart[]
): T extends 'v3' ? LanguageModelV3 : LanguageModelV2 => {
  const baseModel = {
    specificationVersion: version as any,
    provider: 'test-provider',
    modelId: 'test-streaming-model',
    supportedUrls: {},
    doGenerate: vi.fn(),
    doStream: vi.fn().mockImplementation(async () => {
      const stream = new ReadableStream({
        async start(controller) {
          for (const part of streamParts) {
            controller.enqueue(part)
          }
          controller.close()
        },
      })

      return {
        stream,
        response: { modelId: 'test-streaming-model' },
      }
    }),
  }

  return baseModel as any
}

describe('Vercel AI SDK - Dual Version Support', () => {
  let mockPostHogClient: PostHog

  beforeEach(async () => {
    vi.clearAllMocks()
    mockPostHogClient = new (PostHog as any)()
  })

  afterEach(() => {
    vi.clearAllMocks()
    if (vi.isMockFunction(console.warn)) {
      console.warn.mockRestore()
    }
  })

  it('rejects AI SDK v7 models and points callers to the OpenTelemetry integration', () => {
    const v4Model = {
      specificationVersion: 'v4',
      provider: 'openai',
      modelId: 'gpt-test',
    }

    expect(() => Reflect.apply(withTracing, undefined, [v4Model, mockPostHogClient, {}])).toThrow(
      'withTracing supports Vercel AI SDK v5 and v6 models only. Use @ai-sdk/otel with @posthog/ai/otel for AI SDK v7 models.'
    )
  })

  it.each(EVENT_OPTION_CASES)(
    'sends posthogOptions for generate and stream calls on posthog-node $major (personless: $personless)',
    async ({ major, personless }) => {
      const client = asPostHogNodeMajor(mockPostHogClient, major)
      const prompt = [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'What is 9 + 10?' }] }]
      const options = { posthogDistinctId: personless ? undefined : 'test-user', posthogOptions: USER_EVENT_OPTIONS }
      const generateModel = createMockV3Model('gpt-4')
      const streamModel = createMockStreamingModel('v3', [
        { type: 'text-delta', id: 'text-1', delta: '19' },
        { type: 'finish', usage: v3TokenUsage(10, 2), finishReason: { unified: 'stop' as const, raw: undefined } },
      ])

      await withTracing(generateModel, client, options).doGenerate({ prompt })
      const { stream } = await withTracing(streamModel, client, options).doStream({ prompt })
      const reader = stream.getReader()
      while (!(await reader.read()).done) {
        // Consume stream
      }
      await flushPromises()

      expect(generateModel.doGenerate).toHaveBeenCalledWith({ prompt })
      expect(streamModel.doStream).toHaveBeenCalledWith({ prompt })
      const events = capturedEvents(client)
      expect(events).toHaveLength(2)
      for (const event of events) {
        expect(event.properties.$ai_model_parameters).not.toHaveProperty('posthogOptions')
        expectUserEventOptions(event, major, personless)
      }
    }
  )

  describe('V3 Model (AI SDK 6)', () => {
    it('should wrap a V3 model and track generation', async () => {
      const baseModel = createMockV3Model('gpt-4')
      const model = withTracing(baseModel, mockPostHogClient, {
        posthogDistinctId: 'test-user',
        posthogTraceId: 'test123',
        posthogProperties: { test: 'test' },
        posthogGroups: { company: 'test-company' },
      })

      // Verify the wrapped model preserves V3 type
      expect(model.specificationVersion).toBe('v3')

      const result = await simulateGenerateText({
        model: model,
        prompt: 'What is 9 + 10?',
      })

      expect(result.text).toBe('19')
      expect(result.usage).toEqual({
        promptTokens: 10,
        completionTokens: 2,
        totalTokens: 12,
      })

      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
      const [captureCall] = (mockPostHogClient.capture as vi.Mock).mock.calls

      expect(captureCall[0].properties['$ai_lib']).toBe('posthog-ai')
      expect(captureCall[0].properties['$ai_lib_version']).toBe(version)
      expect(captureCall[0].properties['$ai_framework']).toBe('vercel')
      expect(captureCall[0].properties['$ai_model']).toBe('gpt-4')
      expect(captureCall[0].properties['$ai_provider']).toBe('openai')
      // Verify raw usage metadata is passed for server-side extraction
      expect(captureCall[0].properties['$ai_usage']).toBeDefined()
      expect(captureCall[0].properties['$ai_usage'].usage).toBeDefined()
      expect(captureCall[0].properties['$ai_usage'].providerMetadata).toBeDefined()
    })

    it('redacts short explicit-MIME files without changing Vercel provider payloads', async () => {
      const binary = 'U0hPUlQgQklOQVJZ'
      const providerResult = {
        content: [{ type: 'file', data: binary, mediaType: 'image/png' }],
        usage: v3TokenUsage(1, 1),
        response: { modelId: 'image-model' },
        providerMetadata: {},
        finishReason: { unified: 'stop', raw: undefined },
        warnings: [],
      }
      const baseModel = {
        ...createMockV3Model('image-model'),
        doGenerate: vi.fn().mockResolvedValue(providerResult),
      } as LanguageModelV3
      const model = withTracing(baseModel, mockPostHogClient, { posthogDistinctId: 'test-user' })
      const params = {
        prompt: [
          {
            role: 'user',
            content: [{ type: 'file', data: binary, mediaType: 'audio/wav' }],
          },
        ],
      } as any

      const result = await model.doGenerate(params)

      expect(result).toBe(providerResult)
      expect(baseModel.doGenerate).toHaveBeenCalledWith(params)
      const properties = (mockPostHogClient.capture as vi.Mock).mock.calls[0][0].properties
      expect(JSON.stringify(properties['$ai_input'])).not.toContain(binary)
      expect(JSON.stringify(properties['$ai_output_choices'])).not.toContain(binary)
      expect(JSON.stringify(properties)).toContain('[base64 audio/wav redacted]')
      expect(JSON.stringify(properties)).toContain('[base64 image/png redacted]')
    })

    it('redacts binary content nested in tool results without changing Vercel provider payloads', async () => {
      const binary = 'U0hPUlQgVE9PTCBSRVNVTFQ='
      const baseModel = createMockV3Model('tool-model')
      const model = withTracing(baseModel, mockPostHogClient, { posthogDistinctId: 'test-user' })
      const params = {
        prompt: [
          {
            role: 'tool',
            content: [
              {
                type: 'tool-result',
                toolCallId: 'tool-call-id',
                toolName: 'read-file',
                output: {
                  type: 'content',
                  value: [{ type: 'media', data: binary, mediaType: 'image/png' }],
                },
              },
            ],
          },
        ],
      } as any

      await model.doGenerate(params)

      expect(baseModel.doGenerate).toHaveBeenCalledWith(params)
      const input = JSON.stringify((mockPostHogClient.capture as vi.Mock).mock.calls[0][0].properties['$ai_input'])
      expect(input).not.toContain(binary)
      expect(input).toContain('[base64 image/png redacted]')
    })

    it('preserves binary content nested in tool results when the client enables multimodal capture', async () => {
      const binary = 'U0hPUlQgVE9PTCBSRVNVTFQ='
      const clientWithMultimodal = mockPostHogClient as PostHog & { enableFullAiCapture?: boolean }
      clientWithMultimodal.enableFullAiCapture = true
      const baseModel = createMockV3Model('tool-model')
      const model = withTracing(baseModel, clientWithMultimodal, { posthogDistinctId: 'test-user' })
      const params = {
        prompt: [
          {
            role: 'tool',
            content: [
              {
                type: 'tool-result',
                toolCallId: 'tool-call-id',
                toolName: 'read-file',
                output: {
                  type: 'content',
                  value: [{ type: 'media', data: binary, mediaType: 'image/png' }],
                },
              },
            ],
          },
        ],
      } as any

      await model.doGenerate(params)

      expect(baseModel.doGenerate).toHaveBeenCalledWith(params)
      const input = JSON.stringify((mockPostHogClient.capture as vi.Mock).mock.calls[0][0].properties['$ai_input'])
      expect(input).toContain(binary)
      expect(input).not.toContain('redacted')
    })

    const bytes = new Uint8Array([0x50, 0x4e, 0x47])
    const oversizedBytes = new Uint8Array(6 * 1024 * 1024)
    it.each([
      {
        name: 'bytes, redacted',
        fullCapture: false,
        data: bytes,
        mediaType: 'image/png',
        expected: '[base64 image/png redacted]',
      },
      { name: 'bytes', fullCapture: true, data: bytes, mediaType: 'image/png', expected: 'data:image/png;base64,UE5H' },
      {
        name: 'bare base64',
        fullCapture: true,
        data: 'UE5H',
        mediaType: 'image/png',
        expected: 'data:image/png;base64,UE5H',
      },
      {
        name: 'wildcard type',
        fullCapture: true,
        data: bytes,
        mediaType: 'image/*',
        expected: 'data:application/octet-stream;base64,UE5H',
      },
      {
        name: 'type params',
        fullCapture: true,
        data: 'UE5H',
        mediaType: 'audio/L16;rate=24000',
        expected: 'data:application/octet-stream;base64,UE5H',
      },
      {
        name: 'oversized bytes',
        fullCapture: true,
        data: oversizedBytes,
        mediaType: 'image/png',
        expected: '[base64 image/png redacted]',
      },
      {
        name: 'oversized bytes with a wildcard type',
        fullCapture: true,
        data: oversizedBytes,
        mediaType: 'image/*',
        expected: '[base64 image/* redacted]',
      },
      {
        name: 'oversized base64 with a wildcard type',
        fullCapture: true,
        data: Buffer.from(oversizedBytes).toString('base64'),
        mediaType: 'image/*',
        expected: '[base64 image/* redacted]',
      },
      {
        name: 'file ID',
        fullCapture: true,
        data: 'file-abc123',
        mediaType: 'application/pdf',
        expected: 'file-abc123',
      },
    ])('records file $name, full capture $fullCapture', async ({ fullCapture, data, mediaType, expected }) => {
      const client = mockPostHogClient as PostHog & { enableFullAiCapture?: boolean }
      client.enableFullAiCapture = fullCapture
      const baseModel = {
        ...createMockV3Model('image-model'),
        doGenerate: vi.fn().mockResolvedValue({
          content: [{ type: 'file', data, mediaType }],
          usage: v3TokenUsage(1, 1),
          response: { modelId: 'image-model' },
          providerMetadata: {},
          finishReason: { unified: 'stop', raw: undefined },
          warnings: [],
        }),
      } as LanguageModelV3
      const model = withTracing(baseModel, client, { posthogDistinctId: 'test-user' })

      await model.doGenerate({
        prompt: [{ role: 'user', content: [{ type: 'file', data, mediaType }] }],
      } as any)

      const properties = (mockPostHogClient.capture as vi.Mock).mock.calls[0][0].properties
      expect(properties['$ai_input'][0].content[0].file).toBe(expected)
      expect(properties['$ai_output_choices'][0].content[0].data).toBe(expected)
    })

    it.each(['generate', 'stream'])('shares one file budget between input and output in %s', async (mode) => {
      const client = mockPostHogClient as PostHog & { enableFullAiCapture?: boolean }
      client.enableFullAiCapture = true
      const outputFile = new Uint8Array(1024 * 1024)
      const baseModel = {
        ...createMockStreamingModel('v3', [
          { type: 'file', mediaType: 'image/png', data: outputFile },
          { type: 'finish', usage: v3TokenUsage(1, 1), finishReason: { unified: 'stop' as const, raw: undefined } },
        ]),
        doGenerate: vi.fn().mockResolvedValue({
          content: [{ type: 'file', data: outputFile, mediaType: 'image/png' }],
          usage: v3TokenUsage(1, 1),
          finishReason: { unified: 'stop', raw: undefined },
          warnings: [],
        }),
      } as LanguageModelV3
      const model = withTracing(baseModel, client, { posthogDistinctId: 'test-user' })
      const params = {
        prompt: [
          { role: 'user', content: [{ type: 'file', data: new Uint8Array(5 * 1024 * 1024), mediaType: 'image/png' }] },
        ],
      } as any

      if (mode === 'generate') {
        await model.doGenerate(params)
      } else {
        const reader = (await model.doStream(params)).stream.getReader()
        while (!(await reader.read()).done) {
          // Consume stream
        }
        await flushPromises()
      }

      const properties = (mockPostHogClient.capture as vi.Mock).mock.calls[0][0].properties
      expect(properties['$ai_output_choices'][0].content[0].data.startsWith('data:image/png;base64,')).toBe(true)
      expect(properties['$ai_input'][0].content[0].file).toBe('[base64 image/png redacted]')
    })

    it('redacts data URL objects from input while preserving HTTP URL objects', async () => {
      const binary = 'SU5QVVQgVVJMIERBVEE='
      const dataUrl = new URL(`data:audio/wav;base64,${binary}`)
      const httpUrl = new URL('https://example.com/input.wav')
      const baseModel = createMockV3Model('audio-model')
      const model = withTracing(baseModel, mockPostHogClient, { posthogDistinctId: 'test-user' })
      const params = {
        prompt: [
          {
            role: 'user',
            content: [
              { type: 'file', data: dataUrl, mediaType: 'audio/wav' },
              { type: 'file', data: httpUrl, mediaType: 'audio/wav' },
            ],
          },
        ],
      } as any

      await model.doGenerate(params)

      expect(baseModel.doGenerate).toHaveBeenCalledWith(params)
      const input = JSON.stringify((mockPostHogClient.capture as vi.Mock).mock.calls[0][0].properties['$ai_input'])
      expect(input).not.toContain(binary)
      expect(input).toContain('[base64 audio/wav redacted]')
      expect(input).toContain(httpUrl.toString())
    })

    it('redacts data URL objects from output while preserving HTTP URL objects', async () => {
      const binary = 'T1VUUFVUIFVSTCBEQVRB'
      const dataUrl = new URL(`data:image/png;base64,${binary}`)
      const httpUrl = new URL('https://example.com/output.png')
      const providerResult = {
        content: [
          { type: 'file', data: dataUrl, mediaType: 'image/png' },
          { type: 'file', data: httpUrl, mediaType: 'image/png' },
        ],
        usage: v3TokenUsage(1, 1),
        response: { modelId: 'image-model' },
        providerMetadata: {},
        finishReason: { unified: 'stop', raw: undefined },
        warnings: [],
      }
      const baseModel = {
        ...createMockV3Model('image-model'),
        doGenerate: vi.fn().mockResolvedValue(providerResult),
      } as LanguageModelV3
      const model = withTracing(baseModel, mockPostHogClient, { posthogDistinctId: 'test-user' })

      const result = await model.doGenerate({ prompt: [] })

      expect(result).toBe(providerResult)
      const output = JSON.stringify(
        (mockPostHogClient.capture as vi.Mock).mock.calls[0][0].properties['$ai_output_choices']
      )
      expect(output).not.toContain(binary)
      expect(output).toContain('[base64 image/png redacted]')
      expect(output).toContain(httpUrl.toString())
    })

    it('should handle undefined content in tool-call-only responses', async () => {
      const baseModel: LanguageModelV3 = {
        specificationVersion: 'v3' as const,
        provider: 'openai',
        modelId: 'gpt-4o',
        supportedUrls: {},
        doGenerate: vi.fn().mockResolvedValue({
          content: undefined,
          text: '',
          usage: v3TokenUsage(10, 5),
          response: { modelId: 'gpt-4o' },
          providerMetadata: {},
          finishReason: { unified: 'stop' as const, raw: undefined },
          warnings: [],
        }),
        doStream: vi.fn(),
      }

      const model = withTracing(baseModel, mockPostHogClient, {
        posthogDistinctId: 'test-user',
      })

      await expect(model.doGenerate({ prompt: [] } as any)).resolves.not.toThrow()
      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
    })

    it('should track time to first token in V3 streaming', async () => {
      const streamParts: LanguageModelV3StreamPart[] = [
        { type: 'text-delta', id: 'text-1', delta: 'Hello ' },
        { type: 'text-delta', id: 'text-1', delta: 'world!' },
        {
          type: 'finish',
          usage: v3TokenUsage(10, 5),
          finishReason: { unified: 'stop' as const, raw: undefined },
        },
      ]

      const baseModel = createMockStreamingModel('v3', streamParts)
      const model = withTracing(baseModel, mockPostHogClient, {
        posthogDistinctId: 'test-user',
        posthogTraceId: 'test-v3-ttft',
      })

      const result = await model.doStream({
        prompt: [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'Hello' }] }],
      })

      const reader = result.stream.getReader()
      while (!(await reader.read()).done) {
        // Consume stream
      }

      await flushPromises()

      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
      const [captureCall] = (mockPostHogClient.capture as vi.Mock).mock.calls

      // Time to first token should be present and be a number
      expect(typeof captureCall[0].properties['$ai_time_to_first_token']).toBe('number')
      expect(captureCall[0].properties['$ai_time_to_first_token']).toBeGreaterThanOrEqual(0)
      // Time to first token should be less than or equal to total latency
      expect(captureCall[0].properties['$ai_time_to_first_token']).toBeLessThanOrEqual(
        captureCall[0].properties['$ai_latency']
      )
    })

    it('records files from a stream in the output', async () => {
      const client = mockPostHogClient as PostHog & { enableFullAiCapture?: boolean }
      client.enableFullAiCapture = true
      const streamParts: LanguageModelV3StreamPart[] = [
        { type: 'file', mediaType: 'image/png', data: 'UE5H' },
        { type: 'finish', usage: v3TokenUsage(1, 1), finishReason: { unified: 'stop' as const, raw: undefined } },
      ]
      const model = withTracing(createMockStreamingModel('v3', streamParts), client, { posthogDistinctId: 'test-user' })

      const result = await model.doStream({ prompt: [] } as any)
      const reader = result.stream.getReader()
      while (!(await reader.read()).done) {
        // Consume stream
      }
      await flushPromises()

      const output = (mockPostHogClient.capture as vi.Mock).mock.calls[0][0].properties['$ai_output_choices']
      expect(output[0].content).toEqual([
        { type: 'file', name: 'generated_file', mediaType: 'image/png', data: 'data:image/png;base64,UE5H' },
      ])
    })

    it('should track time to first token in V2 streaming', async () => {
      const streamParts: LanguageModelV2StreamPart[] = [
        { type: 'text-delta', id: 'text-1', delta: 'Hello ' },
        { type: 'text-delta', id: 'text-1', delta: 'world!' },
        {
          type: 'finish',
          usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
          finishReason: 'stop' as const,
        },
      ]

      const baseModel = createMockStreamingModel('v2', streamParts)
      const model = withTracing(baseModel, mockPostHogClient, {
        posthogDistinctId: 'test-user',
        posthogTraceId: 'test-v2-ttft',
      })

      const result = await model.doStream({
        prompt: [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'Hello' }] }],
      })

      const reader = result.stream.getReader()
      while (!(await reader.read()).done) {
        // Consume stream
      }

      await flushPromises()

      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
      const [captureCall] = (mockPostHogClient.capture as vi.Mock).mock.calls

      // Time to first token should be present and be a number
      expect(typeof captureCall[0].properties['$ai_time_to_first_token']).toBe('number')
      expect(captureCall[0].properties['$ai_time_to_first_token']).toBeGreaterThanOrEqual(0)
      // Time to first token should be less than or equal to total latency
      expect(captureCall[0].properties['$ai_time_to_first_token']).toBeLessThanOrEqual(
        captureCall[0].properties['$ai_latency']
      )
    })

    it('should handle V3 streaming with tool calls', async () => {
      const streamParts: LanguageModelV3StreamPart[] = [
        { type: 'text-delta', id: 'text-1', delta: 'Let me check ' },
        { type: 'tool-input-start', id: 'tc-1', toolName: 'get_weather' },
        { type: 'tool-input-delta', id: 'tc-1', delta: '{"location":"NYC"}' },
        { type: 'tool-input-end', id: 'tc-1' },
        {
          type: 'finish',
          usage: v3TokenUsage(20, 15),
          finishReason: { unified: 'stop' as const, raw: undefined },
        },
      ]

      const baseModel = createMockStreamingModel('v3', streamParts)
      const model = withTracing(baseModel, mockPostHogClient, {
        posthogDistinctId: 'test-user',
        posthogTraceId: 'test-v3-stream',
      })

      const result = await model.doStream({
        prompt: [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'Weather?' }] }],
      })

      const reader = result.stream.getReader()
      while (!(await reader.read()).done) {
        // Consume stream
      }

      await flushPromises()

      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
      const [captureCall] = (mockPostHogClient.capture as vi.Mock).mock.calls

      expect(captureCall[0].properties.$ai_output_choices).toEqual([
        {
          role: 'assistant',
          content: [
            { type: 'text', text: 'Let me check ' },
            {
              type: 'tool-call',
              id: 'tc-1',
              function: { name: 'get_weather', arguments: '{"location":"NYC"}' },
            },
          ],
        },
      ])
    })

    it.each<[string, { input?: unknown; args?: unknown; arguments?: unknown }]>([
      ['input as string (AI SDK v6 spec)', { input: '{"message":"hello world"}' }],
      ['input as object (defensive)', { input: { message: 'hello world' } }],
      ['args fallback (legacy SDK)', { args: '{"message":"hello world"}' }],
      ['arguments fallback (legacy SDK)', { arguments: { message: 'hello world' } }],
    ])('should handle non-streaming tool calls with %s', async (_label, extraFields) => {
      const baseModel: LanguageModelV3 = {
        specificationVersion: 'v3' as const,
        provider: 'openai',
        modelId: 'gpt-4o',
        supportedUrls: {},
        doGenerate: vi.fn().mockResolvedValue({
          content: [
            {
              type: 'tool-call',
              toolCallId: 'call_123',
              toolName: 'myTool',
              ...extraFields,
            },
          ],
          usage: v3TokenUsage(10, 5),
          response: { modelId: 'gpt-4o' },
          providerMetadata: {},
          finishReason: { unified: 'tool-calls' as const, raw: undefined },
          warnings: [],
        }),
        doStream: vi.fn(),
      }

      const model = withTracing(baseModel, mockPostHogClient, {
        posthogDistinctId: 'test-user',
        posthogTraceId: 'test-v3-tool-input',
      })

      const callOptions: LanguageModelV3CallOptions = {
        prompt: [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'Call myTool' }] }],
      }
      await model.doGenerate(callOptions)

      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
      const [captureCall] = (mockPostHogClient.capture as vi.Mock).mock.calls

      expect(captureCall[0].properties.$ai_output_choices).toEqual([
        {
          role: 'assistant',
          content: [
            {
              type: 'tool-call',
              id: 'call_123',
              function: { name: 'myTool', arguments: '{"message":"hello world"}' },
            },
          ],
        },
      ])
    })
  })

  describe('V2 Model (AI SDK 5)', () => {
    it('should wrap a V2 model and track generation', async () => {
      const baseModel = createMockV2Model('gpt-4')
      const model = withTracing(baseModel, mockPostHogClient, {
        posthogDistinctId: 'test-user',
        posthogTraceId: 'test456',
        posthogProperties: { test: 'v2-test' },
        posthogGroups: { company: 'test-company-v2' },
      })

      // Verify the wrapped model preserves V2 type
      expect(model.specificationVersion).toBe('v2')

      const result = await simulateGenerateText({
        model: model,
        prompt: 'What is 9 + 10?',
      })

      expect(result.text).toBe('19')
      expect(result.usage).toEqual({
        promptTokens: 10,
        completionTokens: 2,
        totalTokens: 12,
      })

      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
      const [captureCall] = (mockPostHogClient.capture as vi.Mock).mock.calls

      expect(captureCall[0].properties['$ai_lib']).toBe('posthog-ai')
      expect(captureCall[0].properties['$ai_lib_version']).toBe(version)
      expect(captureCall[0].properties['$ai_framework']).toBe('vercel')
      expect(captureCall[0].properties['$ai_model']).toBe('gpt-4')
      expect(captureCall[0].properties['$ai_provider']).toBe('openai')
    })

    it('should handle V2 streaming with tool calls', async () => {
      const streamParts: LanguageModelV2StreamPart[] = [
        { type: 'text-delta', id: 'text-1', delta: 'Processing ' },
        { type: 'tool-input-start', id: 'tc-1', toolName: 'calculate' },
        { type: 'tool-input-delta', id: 'tc-1', delta: '{"a":5,"b":3}' },
        { type: 'tool-input-end', id: 'tc-1' },
        {
          type: 'finish',
          usage: { inputTokens: 15, outputTokens: 10, totalTokens: 25 },
          finishReason: 'stop' as const,
        },
      ]

      const baseModel = createMockStreamingModel('v2', streamParts)
      const model = withTracing(baseModel, mockPostHogClient, {
        posthogDistinctId: 'test-user',
        posthogTraceId: 'test-v2-stream',
      })

      const result = await model.doStream({
        prompt: [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'Calculate' }] }],
      })

      const reader = result.stream.getReader()
      while (!(await reader.read()).done) {
        // Consume stream
      }

      await flushPromises()

      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
      const [captureCall] = (mockPostHogClient.capture as vi.Mock).mock.calls

      expect(captureCall[0].properties.$ai_output_choices).toEqual([
        {
          role: 'assistant',
          content: [
            { type: 'text', text: 'Processing ' },
            {
              type: 'tool-call',
              id: 'tc-1',
              function: { name: 'calculate', arguments: '{"a":5,"b":3}' },
            },
          ],
        },
      ])
    })
  })

  describe('Shared behavior (both versions)', () => {
    it.each([
      ['v2', createMockV2Model],
      ['v3', createMockV3Model],
    ])('preserves the provider result when captureImmediate rejects in %s models', async (_version, createModel) => {
      const baseModel = createModel('gpt-4')
      const providerResult = await (baseModel.doGenerate as any)({ prompt: [] })
      baseModel.doGenerate = vi.fn().mockResolvedValue(providerResult) as any
      ;(mockPostHogClient.captureImmediate as vi.Mock).mockRejectedValue(new Error('telemetry failed'))

      const model = withTracing(baseModel, mockPostHogClient, {
        posthogDistinctId: 'test-user',
        posthogCaptureImmediate: true,
      })
      const result = await (model.doGenerate as any)({ prompt: [] })

      expect(result).toBe(providerResult)
      expect(mockPostHogClient.captureImmediate).toHaveBeenCalledTimes(1)
    })

    it.each([
      ['v2', createMockV2Model],
      ['v3', createMockV3Model],
    ])('preserves the provider error when captureImmediate rejects in %s models', async (_version, createModel) => {
      const providerError = new Error('provider failed')
      const baseModel = createModel('gpt-4')
      baseModel.doGenerate = vi.fn().mockRejectedValue(providerError) as any
      ;(mockPostHogClient.captureImmediate as vi.Mock).mockRejectedValue(new Error('telemetry failed'))

      const model = withTracing(baseModel, mockPostHogClient, {
        posthogDistinctId: 'test-user',
        posthogCaptureImmediate: true,
      })
      const rejection = await (model.doGenerate as any)({ prompt: [] }).catch((error: unknown) => error)

      expect(rejection).toBe(providerError)
      expect(mockPostHogClient.captureImmediate).toHaveBeenCalledTimes(1)
    })

    it.each([
      ['v2', createMockV2Model],
      ['v3', createMockV3Model],
    ])('should handle errors in %s models', async (_version, createModel) => {
      const baseModel = createModel('gpt-4')
      baseModel.doGenerate = vi.fn().mockRejectedValue(new Error('API Error'))

      const model = withTracing(baseModel, mockPostHogClient, {
        posthogDistinctId: 'test-user',
        posthogTraceId: 'test-error',
      })

      await expect(
        simulateGenerateText({
          model: model,
          prompt: 'What is 9 + 10?',
        })
      ).rejects.toThrow('API Error')

      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
      const [captureCall] = (mockPostHogClient.capture as vi.Mock).mock.calls

      expect(captureCall[0].properties).toEqual(
        expect.objectContaining({
          $ai_trace_id: 'test-error',
          $ai_error: expect.any(String),
          $ai_is_error: true,
          $ai_model: 'gpt-4',
          $ai_provider: 'openai',
        })
      )
    })

    it.each([
      ['v2', createMockV2Model],
      ['v3', createMockV3Model],
    ])(
      'should report the same provider for failed and successful calls in %s models',
      async (_version, createModel) => {
        // Real AI SDK providers namespace the provider id by API, e.g. `openai.chat` or
        // `anthropic.messages`. Successful calls report the leading segment.
        const baseModel = createModel('gpt-4')
        ;(baseModel as { provider: string }).provider = 'openai.chat'
        const model = withTracing(baseModel, mockPostHogClient, {
          posthogDistinctId: 'test-user',
        })

        await simulateGenerateText({ model, prompt: 'What is 9 + 10?' })

        baseModel.doGenerate = vi.fn().mockRejectedValue(new Error('API Error'))
        await expect(simulateGenerateText({ model, prompt: 'What is 9 + 10?' })).rejects.toThrow('API Error')

        const calls = (mockPostHogClient.capture as vi.Mock).mock.calls
        expect(calls).toHaveLength(2)
        expect(calls[0][0].properties.$ai_is_error).toBeUndefined()
        expect(calls[0][0].properties.$ai_provider).toBe('openai')
        expect(calls[1][0].properties.$ai_is_error).toBe(true)
        expect(calls[1][0].properties.$ai_provider).toBe('openai')
      }
    )

    it.each(['v2', 'v3'] as const)(
      'should capture in-band error chunks with partial output in %s streams',
      async (version) => {
        const streamError = new Error('provider error chunk')
        const streamParts = [
          { type: 'text-delta' as const, id: 'text-1', delta: 'partial response' },
          { type: 'error' as const, error: streamError },
        ]
        const baseModel = createMockStreamingModel(version, streamParts as any)
        const model = withTracing(baseModel, mockPostHogClient, {
          posthogDistinctId: 'test-user',
          posthogTraceId: `test-${version}-error-chunk`,
        })

        const result = await model.doStream({ prompt: [] })
        const receivedParts: unknown[] = []
        const reader = result.stream.getReader()
        for (;;) {
          const readResult = await reader.read()
          if (readResult.done) {
            break
          }
          receivedParts.push(readResult.value)
        }

        expect(receivedParts).toEqual(streamParts)
        expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
        const [captureCall] = (mockPostHogClient.capture as vi.Mock).mock.calls
        expect(captureCall[0].properties).toEqual(
          expect.objectContaining({
            $ai_is_error: true,
            $ai_error: expect.stringContaining('provider error chunk'),
            $ai_output_choices: [{ role: 'assistant', content: 'partial response' }],
          })
        )
      }
    )

    it.each(['v2', 'v3'] as const)(
      'should capture error finish reasons with partial output in %s streams',
      async (version) => {
        const finishPart =
          version === 'v2'
            ? {
                type: 'finish' as const,
                usage: { inputTokens: 4, outputTokens: 2, totalTokens: 6 },
                finishReason: 'error' as const,
              }
            : {
                type: 'finish' as const,
                usage: v3TokenUsage(4, 2),
                finishReason: { unified: 'error' as const, raw: 'provider_error' },
              }
        const streamParts = [{ type: 'text-delta' as const, id: 'text-1', delta: 'partial response' }, finishPart]
        const baseModel = createMockStreamingModel(version, streamParts as any)
        const model = withTracing(baseModel, mockPostHogClient, {
          posthogDistinctId: 'test-user',
          posthogTraceId: `test-${version}-error-finish`,
        })

        const result = await model.doStream({ prompt: [] })
        const receivedParts: unknown[] = []
        const reader = result.stream.getReader()
        for (;;) {
          const readResult = await reader.read()
          if (readResult.done) {
            break
          }
          receivedParts.push(readResult.value)
        }

        expect(receivedParts).toEqual(streamParts)
        expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
        const [captureCall] = (mockPostHogClient.capture as vi.Mock).mock.calls
        expect(captureCall[0].properties).toEqual(
          expect.objectContaining({
            $ai_is_error: true,
            $ai_error: expect.stringContaining('stream finished with an error'),
            $ai_stop_reason: 'error',
            $ai_output_choices: [{ role: 'assistant', content: 'partial response' }],
          })
        )
      }
    )

    it.each(['v2', 'v3'] as const)('should capture source parts in %s streams like generate does', async (version) => {
      const urlSource = { type: 'source' as const, sourceType: 'url' as const, id: 'src-1', url: 'https://posthog.com' }
      const documentSource = {
        type: 'source' as const,
        sourceType: 'document' as const,
        id: 'src-2',
        mediaType: 'application/pdf',
        title: 'Handbook',
      }
      const text = { type: 'text', text: 'answer' }
      const mappedUrlSource = { type: 'source', sourceType: 'url', id: 'src-1', url: 'https://posthog.com', title: '' }
      const mappedDocumentSource = { type: 'source', sourceType: 'document', id: 'src-2', url: '', title: 'Handbook' }

      const streamModel = createMockStreamingModel(version, [
        urlSource,
        { type: 'text-delta' as const, id: 'text-1', delta: 'answer' },
        documentSource,
      ] as any)
      const result = await withTracing(streamModel, mockPostHogClient, { posthogDistinctId: 'test-user' }).doStream({
        prompt: [],
      })
      const reader = result.stream.getReader()
      while (!(await reader.read()).done) {}

      const generateModel = createMockStreamingModel(version, [])
      generateModel.doGenerate = vi.fn().mockResolvedValue({
        content: [urlSource, text, documentSource],
        usage: version === 'v2' ? { inputTokens: 1, outputTokens: 1 } : v3TokenUsage(1, 1),
        finishReason: version === 'v2' ? 'stop' : { unified: 'stop', raw: undefined },
        warnings: [],
      }) as any
      await (withTracing(generateModel, mockPostHogClient, { posthogDistinctId: 'test-user' }).doGenerate as any)({
        prompt: [],
      })

      const calls = (mockPostHogClient.capture as vi.Mock).mock.calls
      expect(calls).toHaveLength(2)
      expect(calls[0][0].properties.$ai_output_choices).toEqual([
        { role: 'assistant', content: [text, mappedUrlSource, mappedDocumentSource] },
      ])
      expect(calls[1][0].properties.$ai_output_choices).toEqual([
        { role: 'assistant', content: [mappedUrlSource, text, mappedDocumentSource] },
      ])
    })

    it.each(['v2', 'v3'] as const)(
      'should capture the model named by a %s stream response-metadata part, as doGenerate does',
      async (version) => {
        const streamModel = createMockStreamingModel(version, [
          { type: 'response-metadata' as const, modelId: 'gpt-4o-2024-08-06' },
          { type: 'text-delta' as const, id: 'text-1', delta: 'hi' },
        ] as any)
        const result = await withTracing(streamModel, mockPostHogClient, { posthogDistinctId: 'test-user' }).doStream({
          prompt: [],
        })
        const reader = result.stream.getReader()
        while (!(await reader.read()).done) {}
        await flushPromises()

        const calls = (mockPostHogClient.capture as vi.Mock).mock.calls
        expect(calls).toHaveLength(1)
        expect(calls[0][0].properties.$ai_model).toBe('gpt-4o-2024-08-06')
      }
    )

    it.each(['v2', 'v3'] as const)(
      'should keep the requested model when a %s stream response-metadata part names none',
      async (version) => {
        const streamModel = createMockStreamingModel(version, [
          { type: 'response-metadata' as const, modelId: '' },
          { type: 'text-delta' as const, id: 'text-1', delta: 'hi' },
        ] as any)
        const result = await withTracing(streamModel, mockPostHogClient, { posthogDistinctId: 'test-user' }).doStream({
          prompt: [],
        })
        const reader = result.stream.getReader()
        while (!(await reader.read()).done) {}
        await flushPromises()

        const calls = (mockPostHogClient.capture as vi.Mock).mock.calls
        expect(calls).toHaveLength(1)
        expect(calls[0][0].properties.$ai_model).toBe(streamModel.modelId)
      }
    )

    it.each(['v2', 'v3'] as const)(
      'should prefer posthogModelOverride over a %s stream response-metadata model',
      async (version) => {
        const streamModel = createMockStreamingModel(version, [
          { type: 'response-metadata' as const, modelId: 'gpt-4o-2024-08-06' },
          { type: 'text-delta' as const, id: 'text-1', delta: 'hi' },
        ] as any)
        const result = await withTracing(streamModel, mockPostHogClient, {
          posthogDistinctId: 'test-user',
          posthogModelOverride: 'override-model',
        }).doStream({
          prompt: [],
        })
        const reader = result.stream.getReader()
        while (!(await reader.read()).done) {}
        await flushPromises()

        const calls = (mockPostHogClient.capture as vi.Mock).mock.calls
        expect(calls).toHaveLength(1)
        expect(calls[0][0].properties.$ai_model).toBe('override-model')
      }
    )

    it.each(['v2', 'v3'] as const)('should capture a %s stream that only emits sources', async (version) => {
      const streamModel = createMockStreamingModel(version, [
        { type: 'source' as const, sourceType: 'url' as const, id: 'src-1', url: 'https://a.dev', title: 'A' },
        { type: 'source' as const, sourceType: 'url' as const, id: 'src-2', url: 'https://b.dev', title: 'B' },
      ] as any)
      const result = await withTracing(streamModel, mockPostHogClient, { posthogDistinctId: 'test-user' }).doStream({
        prompt: [],
      })
      const reader = result.stream.getReader()
      while (!(await reader.read()).done) {}

      const [captureCall] = (mockPostHogClient.capture as vi.Mock).mock.calls
      expect(captureCall[0].properties.$ai_output_choices).toEqual([
        {
          role: 'assistant',
          content: [
            { type: 'source', sourceType: 'url', id: 'src-1', url: 'https://a.dev', title: 'A' },
            { type: 'source', sourceType: 'url', id: 'src-2', url: 'https://b.dev', title: 'B' },
          ],
        },
      ])
    })

    it.each(['v2', 'v3'] as const)(
      'should preserve source errors and capture partial output once in %s streams',
      async (version) => {
        const sourceError = new Error('source stream failed')
        let pullCount = 0
        const sourceStream = new ReadableStream({
          pull(controller) {
            if (pullCount++ === 0) {
              controller.enqueue({ type: 'text-delta', id: 'text-1', delta: 'partial response' })
            } else {
              controller.error(sourceError)
            }
          },
        })
        const baseModel = createMockStreamingModel(version, [] as any) as any
        baseModel.doStream = vi.fn().mockResolvedValue({ stream: sourceStream })
        const model = withTracing(baseModel, mockPostHogClient, {
          posthogDistinctId: 'test-user',
          posthogTraceId: `test-${version}-source-error`,
        })

        const result = await model.doStream({ prompt: [] })
        const reader = result.stream.getReader()
        expect(await reader.read()).toEqual({
          done: false,
          value: { type: 'text-delta', id: 'text-1', delta: 'partial response' },
        })
        await expect(reader.read()).rejects.toBe(sourceError)

        expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
        const [captureCall] = (mockPostHogClient.capture as vi.Mock).mock.calls
        expect(captureCall[0].properties).toEqual(
          expect.objectContaining({
            $ai_is_error: true,
            $ai_error: expect.stringContaining('source stream failed'),
            $ai_output_choices: [{ role: 'assistant', content: 'partial response' }],
          })
        )
      }
    )

    it.each(['v2', 'v3'] as const)(
      'should propagate cancellation and capture partial output once in %s streams',
      async (version) => {
        const cancelSource = vi.fn()
        const sourceStream = new ReadableStream({
          start(controller) {
            controller.enqueue({ type: 'text-delta', id: 'text-1', delta: 'partial response' })
          },
          cancel: cancelSource,
        })
        const baseModel = createMockStreamingModel(version, [] as any) as any
        baseModel.doStream = vi.fn().mockResolvedValue({ stream: sourceStream })
        const model = withTracing(baseModel, mockPostHogClient, {
          posthogDistinctId: 'test-user',
          posthogTraceId: `test-${version}-cancel`,
        })
        const cancelReason = new Error('consumer cancelled')

        const result = await model.doStream({ prompt: [] })
        const reader = result.stream.getReader()
        expect((await reader.read()).done).toBe(false)
        await reader.cancel(cancelReason)

        expect(cancelSource).toHaveBeenCalledTimes(1)
        expect(cancelSource).toHaveBeenCalledWith(cancelReason)
        expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
        const [captureCall] = (mockPostHogClient.capture as vi.Mock).mock.calls
        expect(captureCall[0].properties).toEqual(
          expect.objectContaining({
            $ai_is_error: true,
            $ai_error: expect.stringContaining('consumer cancelled'),
            $ai_output_choices: [{ role: 'assistant', content: 'partial response' }],
          })
        )
      }
    )

    it.each(['v2', 'v3'] as const)(
      'should close promptly when immediate telemetry never settles in %s streams',
      async (version) => {
        const streamParts = [{ type: 'text-delta' as const, id: 'text-1', delta: 'complete response' }]
        const baseModel = createMockStreamingModel(version, streamParts as any)
        ;(mockPostHogClient.captureImmediate as vi.Mock).mockReturnValue(new Promise<void>(() => undefined))
        const model = withTracing(baseModel, mockPostHogClient, {
          posthogDistinctId: 'test-user',
          posthogTraceId: `test-${version}-nonblocking-completion`,
          posthogCaptureImmediate: true,
        })

        const result = await model.doStream({ prompt: [] })
        const reader = (
          result.stream as ReadableStream<LanguageModelV2StreamPart | LanguageModelV3StreamPart>
        ).getReader()
        await expect(reader.read()).resolves.toEqual({ done: false, value: streamParts[0] })
        await expect(settlePromptly(reader.read())).resolves.toEqual({ done: true, value: undefined })
        await flushPromises()

        expect(mockPostHogClient.captureImmediate).toHaveBeenCalledTimes(1)
        expect(mockPostHogClient.capture).not.toHaveBeenCalled()
      }
    )

    it.each(['v2', 'v3'] as const)(
      'should reject reads promptly when immediate telemetry never settles in %s streams',
      async (version) => {
        const sourceError = new Error('source stream failed')
        const sourceStream = new ReadableStream({
          pull(controller) {
            controller.error(sourceError)
          },
        })
        const baseModel = createMockStreamingModel(version, [] as any) as any
        baseModel.doStream = vi.fn().mockResolvedValue({ stream: sourceStream })
        ;(mockPostHogClient.captureImmediate as vi.Mock).mockReturnValue(new Promise<void>(() => undefined))
        const model = withTracing(baseModel, mockPostHogClient, {
          posthogDistinctId: 'test-user',
          posthogTraceId: `test-${version}-nonblocking-source-error`,
          posthogCaptureImmediate: true,
        })

        const result = await model.doStream({ prompt: [] })
        const reader = result.stream.getReader()
        await expect(settlePromptly(reader.read())).rejects.toBe(sourceError)
        await flushPromises()

        expect(mockPostHogClient.captureImmediate).toHaveBeenCalledTimes(1)
        expect(mockPostHogClient.capture).not.toHaveBeenCalled()
      }
    )

    it.each(['v2', 'v3'] as const)(
      'should cancel promptly when immediate telemetry never settles in %s streams',
      async (version) => {
        const cancelSource = vi.fn()
        const sourceStream = new ReadableStream({
          start(controller) {
            controller.enqueue({ type: 'text-delta', id: 'text-1', delta: 'partial response' })
          },
          cancel: cancelSource,
        })
        const baseModel = createMockStreamingModel(version, [] as any) as any
        baseModel.doStream = vi.fn().mockResolvedValue({ stream: sourceStream })
        ;(mockPostHogClient.captureImmediate as vi.Mock).mockReturnValue(new Promise<void>(() => undefined))
        const model = withTracing(baseModel, mockPostHogClient, {
          posthogDistinctId: 'test-user',
          posthogTraceId: `test-${version}-nonblocking-cancel`,
          posthogCaptureImmediate: true,
        })
        const cancelReason = new Error('consumer cancelled')

        const result = await model.doStream({ prompt: [] })
        const reader = result.stream.getReader()
        expect((await reader.read()).done).toBe(false)
        await expect(settlePromptly(reader.cancel(cancelReason))).resolves.toBeUndefined()
        await flushPromises()

        expect(cancelSource).toHaveBeenCalledTimes(1)
        expect(cancelSource).toHaveBeenCalledWith(cancelReason)
        expect(mockPostHogClient.captureImmediate).toHaveBeenCalledTimes(1)
        expect(mockPostHogClient.capture).not.toHaveBeenCalled()
      }
    )

    it.each(['v2', 'v3'] as const)('should not fail %s streams when immediate telemetry rejects', async (version) => {
      const telemetryError = new Error('telemetry delivery failed')
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined as never)
      ;(mockPostHogClient.captureImmediate as vi.Mock).mockRejectedValue(telemetryError)
      const streamParts = [{ type: 'text-delta' as const, id: 'text-1', delta: 'unchanged' }]
      const baseModel = createMockStreamingModel(version, streamParts as any)
      const model = withTracing(baseModel, mockPostHogClient, {
        posthogDistinctId: 'test-user',
        posthogTraceId: `test-${version}-telemetry-error`,
        posthogCaptureImmediate: true,
      })

      const result = await model.doStream({ prompt: [] })
      const reader = result.stream.getReader()
      await expect(reader.read()).resolves.toEqual({ done: false, value: streamParts[0] })
      await expect(reader.read()).resolves.toEqual({ done: true, value: undefined })
      await flushPromises()

      expect(mockPostHogClient.captureImmediate).toHaveBeenCalledTimes(1)
      expect(mockPostHogClient.capture).not.toHaveBeenCalled()
      expect(warnSpy).toHaveBeenCalledWith('[PostHog AI] Failed to capture generation telemetry:', telemetryError)
    })

    it.each([
      ['v2', createMockV2Model],
      ['v3', createMockV3Model],
    ])('should handle multiple sequential calls in %s models', async (_version, createModel) => {
      const baseModel = createModel('gpt-4.1')
      const model = withTracing(baseModel, mockPostHogClient, {
        posthogDistinctId: 'test-user',
        posthogTraceId: 'test-sequential',
      })

      const { text: text1 } = await simulateGenerateText({ model, prompt: 'What is 9 + 10?' })
      const { text: text2 } = await simulateGenerateText({ model, prompt: 'What is 10 + 11?' })
      const { text: text3 } = await simulateGenerateText({ model, prompt: 'What is 12 + 13?' })

      expect(text1).toBe('19')
      expect(text2).toBe('21')
      expect(text3).toBe('25')

      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(3)

      const calls = (mockPostHogClient.capture as vi.Mock).mock.calls
      calls.forEach((call) => {
        expect(call[0].properties.$ai_trace_id).toBe('test-sequential')
        expect(call[0].properties['$ai_lib']).toBe('posthog-ai')
      })
    })

    it.each([
      ['v2', createMockV2Model, { inputTokens: 15, outputTokens: 5 }, 'stop' as const],
      ['v3', createMockV3Model, v3TokenUsage(15, 5), { unified: 'stop' as const, raw: undefined }],
    ])('should track tools in %s models when provided', async (_version, createModel, usageFormat, finishReason) => {
      const baseModel = createModel('gpt-4')
      baseModel.doGenerate = vi.fn().mockImplementation(async () => ({
        text: 'Using tool',
        usage: usageFormat,
        content: [{ type: 'text', text: 'Using tool' }],
        response: { modelId: 'gpt-4' },
        providerMetadata: {},
        finishReason,
        warnings: [],
      }))

      const model = withTracing(baseModel, mockPostHogClient, {
        posthogDistinctId: 'test-user',
        posthogTraceId: 'test-tools',
      })

      const tools = [
        {
          name: 'get_weather',
          description: 'Get weather',
          parameters: { type: 'object' as const, properties: { location: { type: 'string' as const } } },
        },
      ]

      await model.doGenerate({
        prompt: [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'Weather?' }] }],
        tools: tools as any,
      } as any)

      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
      const [captureCall] = (mockPostHogClient.capture as vi.Mock).mock.calls

      expect(captureCall[0].properties.$ai_tools).toEqual(tools)
    })

    it.each([
      ['v2', createMockV2Model],
      ['v3', createMockV3Model],
    ])('should respect privacy mode in %s models', async (_version, createModel) => {
      const baseModel = createModel('gpt-4')
      const model = withTracing(baseModel, mockPostHogClient, {
        posthogDistinctId: 'test-user',
        posthogTraceId: 'test-privacy',
        posthogPrivacyMode: true,
      })

      await simulateGenerateText({ model, prompt: 'What is 9 + 10?' })

      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
      const [captureCall] = (mockPostHogClient.capture as vi.Mock).mock.calls

      // Input should be null in privacy mode (withPrivacyMode returns null)
      expect(captureCall[0].properties.$ai_input).toBeNull()
    })

    it.each([
      ['v2', createMockV2Model],
      ['v3', createMockV3Model],
    ])(
      'should trim oversized prompts and prepend a removal placeholder in %s models',
      async (_version, createModel) => {
        const baseModel = createModel('gpt-4')
        const model = withTracing(baseModel, mockPostHogClient, {
          posthogDistinctId: 'test-user',
          posthogTraceId: 'test-trim',
        })

        // Build a prompt whose serialized JSON well exceeds MAX_OUTPUT_SIZE (200kb).
        // Each message is ~15kb of text, totaling ~1.5MB serialized.
        const oversizedPrompt = Array.from({ length: 100 }, (_, i) => ({
          role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
          content: [{ type: 'text' as const, text: 'x'.repeat(15_000) }],
        }))

        await model.doGenerate({ prompt: oversizedPrompt as any })

        expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
        const [captureCall] = (mockPostHogClient.capture as vi.Mock).mock.calls

        const input = captureCall[0].properties.$ai_input as Array<{ role: string; content: unknown }>
        expect(input.length).toBeGreaterThan(0)
        expect(input[0].role).toBe('posthog')
        expect(input[0].content).toMatch(/^\[\d+ messages? removed due to size limit\]$/)
        // Trimmed payload sits just above the 200kb cap because the placeholder
        // (~100 bytes) is unshifted after the byte-budget loop runs.
        expect(JSON.stringify(input).length).toBeLessThan(210_000)
      }
    )

    it('skips the oversized-prompt aggregate trim entirely when the client enables multimodal capture', async () => {
      const clientWithMultimodal = mockPostHogClient as PostHog & { enableFullAiCapture?: boolean }
      clientWithMultimodal.enableFullAiCapture = true
      const baseModel = createMockV3Model('gpt-4')
      const model = withTracing(baseModel, clientWithMultimodal, {
        posthogDistinctId: 'test-user',
        posthogTraceId: 'test-trim-bypass',
      })

      // Same oversized prompt as the default-mode trim test above: well past MAX_OUTPUT_SIZE (200kb).
      const oversizedPrompt = Array.from({ length: 100 }, (_, i) => ({
        role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
        content: [{ type: 'text' as const, text: 'x'.repeat(15_000) }],
      }))

      await model.doGenerate({ prompt: oversizedPrompt as any })

      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
      const [captureCall] = (mockPostHogClient.capture as vi.Mock).mock.calls

      const input = captureCall[0].properties.$ai_input as Array<{ role: string; content: unknown }>
      expect(input).toHaveLength(oversizedPrompt.length)
      expect(input.some((message) => message.role === 'posthog')).toBe(false)
      expect(JSON.stringify(input).length).toBeGreaterThan(1_000_000)
    })

    it('skips truncation of oversized output when the client enables multimodal capture', async () => {
      const oversizedText = 'y'.repeat(250_000)
      const baseModel: LanguageModelV3 = {
        specificationVersion: 'v3',
        provider: 'openai',
        modelId: 'gpt-4',
        supportedUrls: {},
        doGenerate: vi.fn().mockResolvedValue({
          content: [{ type: 'text', text: oversizedText }],
          usage: { inputTokens: 1, outputTokens: 1 },
          finishReason: { unified: 'stop' as const, raw: undefined },
          warnings: [],
        }),
        doStream: vi.fn(),
      }

      const clientWithMultimodal = mockPostHogClient as PostHog & { enableFullAiCapture?: boolean }
      clientWithMultimodal.enableFullAiCapture = true
      const model = withTracing(baseModel, clientWithMultimodal, {
        posthogDistinctId: 'test-user',
        posthogTraceId: 'test-truncation-skip',
      })

      await model.doGenerate({
        prompt: [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'hi' }] }],
      } as any)

      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
      const [captureCall] = (mockPostHogClient.capture as vi.Mock).mock.calls
      const output = captureCall[0].properties.$ai_output_choices[0].content
      expect(output).toBe(oversizedText)
      expect(output).not.toContain('[truncated]')
    })

    it('truncates oversized output when the client does not enable multimodal capture', async () => {
      const oversizedText = 'y'.repeat(250_000)
      const baseModel: LanguageModelV3 = {
        specificationVersion: 'v3',
        provider: 'openai',
        modelId: 'gpt-4',
        supportedUrls: {},
        doGenerate: vi.fn().mockResolvedValue({
          content: [{ type: 'text', text: oversizedText }],
          usage: { inputTokens: 1, outputTokens: 1 },
          finishReason: { unified: 'stop' as const, raw: undefined },
          warnings: [],
        }),
        doStream: vi.fn(),
      }

      const model = withTracing(baseModel, mockPostHogClient, {
        posthogDistinctId: 'test-user',
        posthogTraceId: 'test-truncation',
      })

      await model.doGenerate({
        prompt: [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'hi' }] }],
      } as any)

      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
      const [captureCall] = (mockPostHogClient.capture as vi.Mock).mock.calls
      const output = captureCall[0].properties.$ai_output_choices[0].content
      expect(output.length).toBeLessThan(oversizedText.length)
      expect(output).toContain('... [truncated]')
    })

    it('preserves input and output file part base64 data when the client enables multimodal capture', async () => {
      const base64Data = `data:image/png;base64,${'A'.repeat(2000)}`
      const baseModel: LanguageModelV3 = {
        specificationVersion: 'v3',
        provider: 'openai',
        modelId: 'gpt-4',
        supportedUrls: {},
        doGenerate: vi.fn().mockResolvedValue({
          content: [{ type: 'file', data: base64Data, mediaType: 'image/png' }],
          usage: { inputTokens: 1, outputTokens: 1 },
          finishReason: { unified: 'stop' as const, raw: undefined },
          warnings: [],
        }),
        doStream: vi.fn(),
      }

      const clientWithMultimodal = mockPostHogClient as PostHog & { enableFullAiCapture?: boolean }
      clientWithMultimodal.enableFullAiCapture = true
      const model = withTracing(baseModel, clientWithMultimodal, {
        posthogDistinctId: 'test-user',
        posthogTraceId: 'test-multimodal-passthrough',
      })

      await model.doGenerate({
        prompt: [
          {
            role: 'user' as const,
            content: [{ type: 'file' as const, data: base64Data, mediaType: 'image/png' }],
          },
        ],
      } as any)

      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
      const [captureCall] = (mockPostHogClient.capture as vi.Mock).mock.calls
      const inputFile = captureCall[0].properties.$ai_input[0].content[0]
      const outputFile = captureCall[0].properties.$ai_output_choices[0].content[0]

      expect(inputFile.file).toBe(base64Data)
      expect(outputFile.data).toBe(base64Data)
    })

    it('redacts input and output file part base64 data when the client does not enable multimodal capture', async () => {
      const base64Data = `data:image/png;base64,${'A'.repeat(2000)}`
      const baseModel: LanguageModelV3 = {
        specificationVersion: 'v3',
        provider: 'openai',
        modelId: 'gpt-4',
        supportedUrls: {},
        doGenerate: vi.fn().mockResolvedValue({
          content: [{ type: 'file', data: base64Data, mediaType: 'image/png' }],
          usage: { inputTokens: 1, outputTokens: 1 },
          finishReason: { unified: 'stop' as const, raw: undefined },
          warnings: [],
        }),
        doStream: vi.fn(),
      }

      const model = withTracing(baseModel, mockPostHogClient, {
        posthogDistinctId: 'test-user',
        posthogTraceId: 'test-multimodal-redacted',
      })

      await model.doGenerate({
        prompt: [
          {
            role: 'user' as const,
            content: [{ type: 'file' as const, data: base64Data, mediaType: 'image/png' }],
          },
        ],
      } as any)

      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
      const [captureCall] = (mockPostHogClient.capture as vi.Mock).mock.calls
      const inputFile = captureCall[0].properties.$ai_input[0].content[0]
      const outputFile = captureCall[0].properties.$ai_output_choices[0].content[0]

      expect(inputFile.file).not.toBe(base64Data)
      expect(inputFile.file).toContain('redacted')
      expect(outputFile.data).not.toBe(base64Data)
      expect(outputFile.data).toContain('redacted')
    })
  })

  describe('Anthropic V3 cache token handling', () => {
    // Helper to create V3 token usage with cache tokens
    const v3TokenUsageWithCache = (total: number, output: number, cacheRead?: number, cacheWrite?: number) => ({
      inputTokens: {
        total,
        noCache: total - (cacheRead ?? 0) - (cacheWrite ?? 0),
        cacheRead: cacheRead,
        cacheWrite: cacheWrite,
      },
      outputTokens: { total: output, text: output, reasoning: undefined },
    })

    // Create a mock Anthropic V3 model with cache tokens
    const createMockAnthropicV3Model = (modelId: string, cacheRead: number, cacheWrite: number): LanguageModelV3 => {
      // Total = uncached(100) + cacheRead + cacheWrite
      const total = 100 + cacheRead + cacheWrite

      return {
        specificationVersion: 'v3' as const,
        provider: 'anthropic',
        modelId: modelId,
        supportedUrls: {},
        doGenerate: vi.fn().mockImplementation(async () => {
          return {
            text: 'Cached response',
            usage: v3TokenUsageWithCache(total, 50, cacheRead, cacheWrite),
            content: [{ type: 'text', text: 'Cached response' }],
            response: { modelId: modelId },
            providerMetadata: {
              anthropic: {
                cacheCreationInputTokens: cacheWrite,
              },
            },
            finishReason: { unified: 'stop' as const, raw: undefined },
            warnings: [],
          }
        }),
        doStream: vi.fn(),
      } as LanguageModelV3
    }

    // Create a mock Anthropic V2 model with cache tokens
    const createMockAnthropicV2Model = (modelId: string, inputTokens: number, cacheRead: number): LanguageModelV2 => {
      return {
        specificationVersion: 'v2' as const,
        provider: 'anthropic',
        modelId: modelId,
        supportedUrls: {},
        doGenerate: vi.fn().mockImplementation(async () => {
          return {
            text: 'Cached response',
            // V2 style: inputTokens is already separate from cache (for Anthropic native)
            usage: { inputTokens, outputTokens: 50, cachedInputTokens: cacheRead },
            content: [{ type: 'text', text: 'Cached response' }],
            response: { modelId: modelId },
            providerMetadata: {},
            finishReason: 'stop' as const,
            warnings: [],
          }
        }),
        doStream: vi.fn(),
      } as LanguageModelV2
    }

    it('should subtract cache tokens from input tokens for Anthropic V3', async () => {
      // V3 Anthropic model with cache: total=1120, cacheRead=1000, cacheWrite=20
      // This means uncached tokens should be 1120 - 1000 - 20 = 100
      const baseModel = createMockAnthropicV3Model('claude-3-sonnet', 1000, 20)
      const model = withTracing(baseModel, mockPostHogClient, {
        posthogDistinctId: 'test-user',
        posthogTraceId: 'test-anthropic-cache',
      })

      await simulateGenerateText({
        model: model,
        prompt: 'Test with cache',
      })

      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
      const [captureCall] = (mockPostHogClient.capture as vi.Mock).mock.calls

      // inputTokens should be adjusted: 1120 - 1000 - 20 = 100
      expect(captureCall[0].properties['$ai_input_tokens']).toBe(100)
      expect(captureCall[0].properties['$ai_cache_read_input_tokens']).toBe(1000)
      expect(captureCall[0].properties['$ai_cache_creation_input_tokens']).toBe(20)
      expect(captureCall[0].properties['$ai_output_tokens']).toBe(50)
    })

    it('should not subtract cache tokens for non-Anthropic V3 providers', async () => {
      // Create an OpenAI V3 model with cache tokens
      const baseModel: LanguageModelV3 = {
        specificationVersion: 'v3' as const,
        provider: 'openai',
        modelId: 'gpt-4',
        supportedUrls: {},
        doGenerate: vi.fn().mockImplementation(async () => {
          return {
            text: 'Cached response',
            // For OpenAI, inputTokens already excludes cache in the SDK
            usage: {
              inputTokens: { total: 100, noCache: 60, cacheRead: 40 },
              outputTokens: { total: 50, text: 50 },
            },
            content: [{ type: 'text', text: 'Cached response' }],
            response: { modelId: 'gpt-4' },
            providerMetadata: {},
            finishReason: { unified: 'stop' as const, raw: undefined },
            warnings: [],
          }
        }),
        doStream: vi.fn(),
      }

      const model = withTracing(baseModel, mockPostHogClient, {
        posthogDistinctId: 'test-user',
        posthogTraceId: 'test-openai-cache',
      })

      await simulateGenerateText({
        model: model,
        prompt: 'Test with cache',
      })

      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
      const [captureCall] = (mockPostHogClient.capture as vi.Mock).mock.calls

      // inputTokens should NOT be adjusted for OpenAI - stays at 100 (the total)
      expect(captureCall[0].properties['$ai_input_tokens']).toBe(100)
      expect(captureCall[0].properties['$ai_cache_read_input_tokens']).toBe(40)
    })

    it.each([undefined, 'custom'])(
      'marks OpenRouter V2 cache reads as inclusive with provider override %s',
      async (override) => {
        const modelId = 'anthropic/claude-sonnet-4'
        const baseModel = {
          ...createMockAnthropicV2Model(modelId, 1100, 1000),
          provider: 'openrouter',
          doStream: createMockStreamingModel('v2', [
            {
              type: 'finish',
              usage: { inputTokens: 1100, cachedInputTokens: 1000, outputTokens: 50 },
              finishReason: 'stop',
            },
          ]).doStream,
        }
        const model = withTracing(baseModel, mockPostHogClient, {
          posthogDistinctId: 'test-user',
          posthogProviderOverride: override,
        })
        const prompt: LanguageModelV2CallOptions['prompt'] = [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }]

        await model.doGenerate({ prompt })
        const { stream } = await model.doStream({ prompt })
        const reader = stream.getReader()
        while (!(await reader.read()).done) {
          // Consume stream
        }
        await flushPromises()

        const events = capturedEvents(mockPostHogClient)
        expect(events).toHaveLength(2)
        for (const event of events) {
          expect(event.properties).toMatchObject({
            $ai_provider: override ?? 'openrouter',
            $ai_input_tokens: 1100,
            $ai_cache_read_input_tokens: 1000,
            $ai_cache_reporting_exclusive: false,
          })
        }
      }
    )

    it('should not subtract cache tokens for Anthropic V2', async () => {
      // V2 Anthropic model: inputTokens is already the uncached value
      const baseModel = createMockAnthropicV2Model('claude-3-sonnet', 100, 1000)
      const model = withTracing(baseModel, mockPostHogClient, {
        posthogDistinctId: 'test-user',
        posthogTraceId: 'test-anthropic-v2-cache',
      })

      await simulateGenerateText({
        model: model,
        prompt: 'Test with cache',
      })

      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
      const [captureCall] = (mockPostHogClient.capture as vi.Mock).mock.calls

      // V2 inputTokens should NOT be adjusted - stays at 100
      expect(captureCall[0].properties['$ai_input_tokens']).toBe(100)
      expect(captureCall[0].properties['$ai_cache_read_input_tokens']).toBe(1000)
      expect(captureCall[0].properties).not.toHaveProperty('$ai_cache_reporting_exclusive')
    })

    it('should handle Anthropic V3 streaming with cache tokens', async () => {
      // Total = uncached(100) + cacheRead(1000) + cacheWrite(20) = 1120
      const streamParts: LanguageModelV3StreamPart[] = [
        { type: 'text-delta', id: 'text-1', delta: 'Cached streaming response' },
        {
          type: 'finish',
          usage: {
            inputTokens: { total: 1120, noCache: 100, cacheRead: 1000, cacheWrite: 20 },
            outputTokens: { total: 50, text: 50, reasoning: undefined },
          },
          finishReason: { unified: 'stop' as const, raw: undefined },
          providerMetadata: {
            anthropic: {
              cacheCreationInputTokens: 20,
            },
          },
        },
      ]

      const baseModel: LanguageModelV3 = {
        specificationVersion: 'v3' as const,
        provider: 'anthropic',
        modelId: 'claude-3-sonnet',
        supportedUrls: {},
        doGenerate: vi.fn(),
        doStream: vi.fn().mockImplementation(async () => {
          const stream = new ReadableStream({
            async start(controller) {
              for (const part of streamParts) {
                controller.enqueue(part)
              }
              controller.close()
            },
          })
          return {
            stream,
            response: { modelId: 'claude-3-sonnet' },
          }
        }),
      }

      const model = withTracing(baseModel, mockPostHogClient, {
        posthogDistinctId: 'test-user',
        posthogTraceId: 'test-anthropic-v3-stream-cache',
      })

      const result = await model.doStream({
        prompt: [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'Cached?' }] }],
      })

      const reader = result.stream.getReader()
      while (!(await reader.read()).done) {
        // Consume stream
      }

      await flushPromises()

      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
      const [captureCall] = (mockPostHogClient.capture as vi.Mock).mock.calls

      // inputTokens should be adjusted: 1120 - 1000 - 20 = 100
      expect(captureCall[0].properties['$ai_input_tokens']).toBe(100)
      expect(captureCall[0].properties['$ai_cache_read_input_tokens']).toBe(1000)
      expect(captureCall[0].properties['$ai_cache_creation_input_tokens']).toBe(20)
    })

    // Covers Claude hosted by providers whose name doesn't contain "anthropic". Server-side
    // exclusive cache accounting triggers on "claude" in the model id, so the client must
    // recognise the same signal and subtract cache tokens from inputTokens before sending.
    //
    // Vertex row exercises the `|anthropic` arm of the regex: `claude-sonnet-4-5@20250929`
    // has no "anthropic" substring.
    it.each([
      {
        name: 'Bedrock Claude, cacheRead only — omits $ai_cache_creation_input_tokens when cacheWrite is 0',
        provider: 'amazon-bedrock',
        modelId: 'global.anthropic.claude-opus-4-6-v1',
        inputTokens: { total: 22145, noCache: 740, cacheRead: 21405, cacheWrite: 0 },
        outputTokens: { total: 50, text: 50, reasoning: undefined },
        expectedInputTokens: 740,
        expectedCacheRead: 21405,
        expectedCacheCreation: undefined,
        expectedOutputTokens: 50,
      },
      {
        name: 'Bedrock Claude, cacheRead + cacheWrite via V3 standardized location',
        provider: 'amazon-bedrock',
        modelId: 'anthropic.claude-sonnet-4-5-v1',
        inputTokens: { total: 21561, noCache: 5, cacheRead: 17399, cacheWrite: 4157 },
        outputTokens: { total: 139, text: 139, reasoning: undefined },
        expectedInputTokens: 5,
        expectedCacheRead: 17399,
        expectedCacheCreation: 4157,
        expectedOutputTokens: 139,
      },
      {
        name: 'Vertex Claude (modelId carries "claude" without "anthropic")',
        provider: 'google-vertex',
        modelId: 'claude-sonnet-4-5@20250929',
        inputTokens: { total: 1000, noCache: 100, cacheRead: 800, cacheWrite: 100 },
        outputTokens: { total: 50, text: 50, reasoning: undefined },
        expectedInputTokens: 100,
        expectedCacheRead: 800,
        expectedCacheCreation: 100,
        expectedOutputTokens: 50,
      },
    ])(
      'adjusts V3 cache tokens for $name',
      async ({
        provider,
        modelId,
        inputTokens,
        outputTokens,
        expectedInputTokens,
        expectedCacheRead,
        expectedCacheCreation,
        expectedOutputTokens,
      }) => {
        const baseModel: LanguageModelV3 = {
          specificationVersion: 'v3' as const,
          provider,
          modelId,
          supportedUrls: {},
          doGenerate: vi.fn().mockImplementation(async () => ({
            text: 'Cached response',
            usage: { inputTokens, outputTokens },
            content: [{ type: 'text', text: 'Cached response' }],
            response: { modelId },
            providerMetadata: {},
            finishReason: { unified: 'stop' as const, raw: undefined },
            warnings: [],
          })),
          doStream: vi.fn(),
        }

        const model = withTracing(baseModel, mockPostHogClient, {
          posthogDistinctId: 'test-user',
          posthogTraceId: `test-${provider}-${modelId}`,
        })

        await simulateGenerateText({ model, prompt: 'Test non-anthropic-provider Claude cache' })

        expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
        const [captureCall] = (mockPostHogClient.capture as vi.Mock).mock.calls
        const properties = captureCall[0].properties

        expect(properties['$ai_input_tokens']).toBe(expectedInputTokens)
        expect(properties['$ai_cache_read_input_tokens']).toBe(expectedCacheRead)
        expect(properties['$ai_output_tokens']).toBe(expectedOutputTokens)
        if (expectedCacheCreation === undefined) {
          expect(properties['$ai_cache_creation_input_tokens']).toBeUndefined()
        } else {
          expect(properties['$ai_cache_creation_input_tokens']).toBe(expectedCacheCreation)
        }
      }
    )

    it('should handle Bedrock Claude V3 streaming with cache tokens', async () => {
      const streamParts: LanguageModelV3StreamPart[] = [
        { type: 'text-delta', id: 'text-1', delta: 'Cached streaming response' },
        {
          type: 'finish',
          usage: {
            inputTokens: { total: 1120, noCache: 100, cacheRead: 1000, cacheWrite: 20 },
            outputTokens: { total: 50, text: 50, reasoning: undefined },
          },
          finishReason: { unified: 'stop' as const, raw: undefined },
          providerMetadata: {},
        },
      ]

      const baseModel: LanguageModelV3 = {
        specificationVersion: 'v3' as const,
        provider: 'amazon-bedrock',
        modelId: 'global.anthropic.claude-opus-4-6-v1',
        supportedUrls: {},
        doGenerate: vi.fn(),
        doStream: vi.fn().mockImplementation(async () => {
          const stream = new ReadableStream({
            async start(controller) {
              for (const part of streamParts) {
                controller.enqueue(part)
              }
              controller.close()
            },
          })
          return {
            stream,
            response: { modelId: 'global.anthropic.claude-opus-4-6-v1' },
          }
        }),
      }

      const model = withTracing(baseModel, mockPostHogClient, {
        posthogDistinctId: 'test-user',
        posthogTraceId: 'test-bedrock-claude-v3-stream-cache',
      })

      const result = await model.doStream({
        prompt: [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'Cached?' }] }],
      })

      const reader = result.stream.getReader()
      while (!(await reader.read()).done) {
        // Consume stream
      }

      await flushPromises()

      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
      const [captureCall] = (mockPostHogClient.capture as vi.Mock).mock.calls

      // 1120 - 1000 - 20 = 100
      expect(captureCall[0].properties['$ai_input_tokens']).toBe(100)
      expect(captureCall[0].properties['$ai_cache_read_input_tokens']).toBe(1000)
      expect(captureCall[0].properties['$ai_cache_creation_input_tokens']).toBe(20)
    })
  })

  describe('Mixed reasoning and text content', () => {
    it.each([
      ['v2', { inputTokens: 10, outputTokens: 8, totalTokens: 18, reasoningTokens: 5 }, 'stop' as const],
      ['v3', v3TokenUsage(10, 8, 5), { unified: 'stop' as const, raw: undefined }],
    ] as const)('should handle reasoning in %s streaming', async (version, usageFormat, finishReason) => {
      const streamParts = [
        { type: 'reasoning-delta' as const, id: 'r-1', delta: 'Thinking about ' },
        { type: 'reasoning-delta' as const, id: 'r-1', delta: 'the answer.' },
        { type: 'text-delta' as const, id: 't-1', delta: 'The answer is 19.' },
        {
          type: 'finish' as const,
          usage: usageFormat,
          finishReason,
        },
      ]

      const baseModel = createMockStreamingModel(version, streamParts as any)
      const model = withTracing(baseModel, mockPostHogClient, {
        posthogDistinctId: 'test-user',
        posthogTraceId: 'test-reasoning',
      })

      const result = await model.doStream({
        prompt: [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'Think' }] }],
      })

      const reader = result.stream.getReader()
      while (!(await reader.read()).done) {
        // Consume
      }

      await flushPromises()

      const [captureCall] = (mockPostHogClient.capture as vi.Mock).mock.calls
      expect(captureCall[0].properties.$ai_output_choices).toEqual([
        {
          role: 'assistant',
          content: [
            { type: 'reasoning', text: 'Thinking about the answer.' },
            { type: 'text', text: 'The answer is 19.' },
          ],
        },
      ])
      expect(captureCall[0].properties.$ai_reasoning_tokens).toBe(5)
    })

    // Agentic loops replay the previous assistant turn — reasoning included — as the
    // next step's prompt, so the input mapper has to carry the thinking text too.
    it.each(['v2', 'v3'] as const)(
      'should map the reasoning text of an assistant turn in %s input',
      async (version) => {
        const baseModel = version === 'v3' ? createMockV3Model('test-model') : createMockV2Model('test-model')
        const model = withTracing(baseModel, mockPostHogClient, { posthogDistinctId: 'test-user' })

        await model.doGenerate({
          prompt: [
            { role: 'user', content: [{ type: 'text', text: 'What is 9 + 10?' }] },
            {
              role: 'assistant',
              content: [
                { type: 'reasoning', text: 'The user wants a sum: 9 + 10 = 19.' },
                { type: 'text', text: '19' },
              ],
            },
            { role: 'user', content: [{ type: 'text', text: 'And plus one?' }] },
          ],
        } as any)

        const properties = (mockPostHogClient.capture as vi.Mock).mock.calls[0][0].properties
        expect(properties.$ai_input[1]).toEqual({
          role: 'assistant',
          content: [
            { type: 'reasoning', text: 'The user wants a sum: 9 + 10 = 19.' },
            { type: 'text', text: '19' },
          ],
        })
      }
    )
  })

  describe.each(['v2', 'v3'] as const)('Provider executed tool results on %s models', (version) => {
    const toolCall = {
      type: 'tool-call',
      toolCallId: 'call-1',
      toolName: 'web_search',
      input: '{}',
      providerExecuted: true,
    }
    const toolResult = (result: unknown, extra: object = {}) => ({
      type: 'tool-result',
      toolCallId: 'call-1',
      toolName: 'web_search',
      result,
      ...extra,
    })
    const recordedResult = (output: unknown, extra: object = {}) => ({
      type: 'tool-result',
      toolCallId: 'call-1',
      toolName: 'web_search',
      output,
      ...extra,
    })
    const recordedCall = { type: 'tool-call', id: 'call-1', function: { name: 'web_search', arguments: '{}' } }
    const usage = version === 'v3' ? v3TokenUsage(1, 1) : { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
    const finishReason = version === 'v3' ? { unified: 'stop', raw: undefined } : 'stop'

    const toStreamParts = (part: any): unknown[] =>
      part.type === 'text' || part.type === 'reasoning'
        ? [
            { type: `${part.type}-start`, id: 'part-1' },
            { type: `${part.type}-delta`, id: 'part-1', delta: part.text },
            { type: `${part.type}-end`, id: 'part-1' },
          ]
        : [part]

    const captureOutput = async (
      method: 'generate' | 'stream',
      content: object[],
      { client = {}, options = {} }: { client?: object; options?: object } = {}
    ): Promise<any> => {
      const baseModel = createMockStreamingModel(version, [
        ...content.flatMap(toStreamParts),
        { type: 'finish', usage, finishReason },
      ] as any)
      baseModel.doGenerate = vi.fn().mockResolvedValue({ content, usage, finishReason, warnings: [] })
      Object.assign(mockPostHogClient, client)
      const model = withTracing(baseModel as LanguageModelV3, mockPostHogClient, {
        posthogDistinctId: 'test-user',
        ...options,
      })

      if (method === 'generate') {
        await model.doGenerate({ prompt: [] })
      } else {
        const { stream } = await model.doStream({ prompt: [] })
        const reader = stream.getReader()
        while (!(await reader.read()).done) {
          // drain
        }
        await flushPromises()
      }
      return (mockPostHogClient.capture as vi.Mock).mock.calls[0][0].properties.$ai_output_choices
    }

    describe.each(['generate', 'stream'] as const)('%s', (method) => {
      const base64 = Buffer.alloc(3000, 7).toString('base64')
      const pages = [{ url: 'https://example.com', title: 'Example' }]

      it.each([
        {
          name: 'a successful result',
          content: [toolCall, toolResult(pages)],
          expected: [recordedCall, recordedResult(pages)],
        },
        {
          name: 'an error result',
          content: [toolCall, toolResult({ errorCode: 'max_uses_exceeded' }, { isError: true })],
          expected: [recordedCall, recordedResult({ errorCode: 'max_uses_exceeded' }, { isError: true })],
        },
        {
          name: 'a result whose call came in an earlier step',
          content: [toolResult('done')],
          expected: [recordedResult('done')],
        },
        {
          name: 'only the final result after preliminary ones',
          content: [
            toolCall,
            toolResult({ result: 'partial' }, { preliminary: true }),
            toolResult({ result: 'final' }),
            toolResult('other', { toolCallId: 'call-2' }),
          ],
          expected: [
            recordedCall,
            recordedResult({ result: 'final' }),
            recordedResult('other', { toolCallId: 'call-2' }),
          ],
        },
        {
          name: 'base64 media as a placeholder',
          content: [toolCall, toolResult({ result: base64 })],
          expected: [recordedCall, recordedResult({ result: '[base64 redacted]' })],
        },
        { name: 'text on its own', content: [{ type: 'text', text: 'Hi' }], expected: 'Hi' },
        {
          name: 'a result before the text that follows it',
          content: [toolResult(pages), { type: 'text', text: 'Final answer.' }],
          expected: [recordedResult(pages), { type: 'text', text: 'Final answer.' }],
        },
        {
          name: 'every part in the order it was produced',
          content: [
            { type: 'reasoning', text: 'Search first.' },
            { type: 'text', text: 'Looking it up.' },
            toolCall,
            toolResult(pages),
            { type: 'reasoning', text: 'Found it.' },
            { ...toolCall, toolCallId: 'call-2' },
            toolResult('more', { toolCallId: 'call-2' }),
            { type: 'text', text: 'Final answer.' },
          ],
          expected: [
            { type: 'reasoning', text: 'Search first.' },
            { type: 'text', text: 'Looking it up.' },
            recordedCall,
            recordedResult(pages),
            { type: 'reasoning', text: 'Found it.' },
            { ...recordedCall, id: 'call-2' },
            recordedResult('more', { toolCallId: 'call-2' }),
            { type: 'text', text: 'Final answer.' },
          ],
        },
        {
          name: 'a final result in the place of its preview',
          content: [
            toolCall,
            toolResult('partial', { preliminary: true }),
            { type: 'text', text: 'Drawing.' },
            toolResult('final'),
          ],
          expected: [recordedCall, recordedResult('final'), { type: 'text', text: 'Drawing.' }],
        },
      ])('records $name', async ({ content, expected }) => {
        expect(await captureOutput(method, content)).toEqual([{ role: 'assistant', content: expected }])
      })

      it('caps a result with many long strings', async () => {
        const result = Array.from({ length: 10 }, () => ({ page: 'word '.repeat(20_000) }))

        const [message] = await captureOutput(method, [toolCall, toolResult(result)])

        expect(message.content[1].output).toMatch(/^\[\{"page":"word .*\.\.\. \[truncated\]$/)
        expect(message.content[1].output.length).toBeLessThan(200_100)
      })

      it.each([
        {
          name: 'a three byte character',
          result: '€'.repeat(66_667),
          expected: `${'€'.repeat(66_666)}... [truncated]`,
        },
        {
          name: 'a four byte character',
          result: `a${'😀'.repeat(60_000)}`,
          expected: `a${'😀'.repeat(49_999)}... [truncated]`,
        },
        {
          name: 'a character inside a list',
          result: [`a${'😀'.repeat(60_000)}`],
          expected: `["a${'😀'.repeat(49_999)}... [truncated]`,
        },
      ])('truncates once when the limit splits $name', async ({ result, expected }) => {
        const [message] = await captureOutput(method, [toolResult(result)])

        expect(message.content[0].output === expected).toBe(true)
      })

      it('keeps results within the event size budget', async () => {
        const results = Array.from({ length: 60 }, (_, index) =>
          toolResult('word '.repeat(40_000), { toolCallId: `call-${index}` })
        )

        const [message] = await captureOutput(method, results)

        expect(JSON.stringify(message).length).toBeLessThan(8 * 1024 * 1024)
        expect(message.content).toHaveLength(60)
        expect(message.content[59].output).toBe('[Truncated]')
      })

      it('keeps media under full capture until the event size budget is spent', async () => {
        const large = 'A'.repeat(5 * 1024 * 1024)
        const content = [
          toolResult({ result: large }, { preliminary: true }),
          toolResult({ result: large }),
          toolResult({ result: large }, { toolCallId: 'call-2' }),
        ]

        const [message] = await captureOutput(method, content, { client: { enableFullAiCapture: true } })

        expect(message.content[0].output.result === large).toBe(true)
        expect(message.content[1].output).toEqual({ result: '[base64 redacted]' })
      })

      it('keeps every result whole under full capture on posthog-node 6', async () => {
        const large = 'A'.repeat(4.5 * 1024 * 1024)
        const content = [toolResult({ result: large }), toolResult({ result: large }, { toolCallId: 'call-2' })]

        const [message] = await captureOutput(method, content, {
          client: asPostHogNodeMajor({ enableFullAiCapture: true }, 6),
        })

        expect(message.content[0].output.result === large).toBe(true)
        expect(message.content[1].output.result === large).toBe(true)
      })

      it('keeps the event size budget on posthog-node 6 without full capture', async () => {
        const results = Array.from({ length: 60 }, (_, index) =>
          toolResult('word '.repeat(40_000), { toolCallId: `call-${index}` })
        )

        const [message] = await captureOutput(method, results, { client: asPostHogNodeMajor({}, 6) })

        expect(message.content[59].output).toBe('[Truncated]')
      })

      it('records nothing in privacy mode', async () => {
        const output = await captureOutput(method, [toolCall, toolResult(pages)], {
          options: { posthogPrivacyMode: true },
        })

        expect(output).toBeNull()
      })
    })

    describe('stream parts', () => {
      const delta = (type: 'text' | 'reasoning', id: string, text: string) => ({
        type: `${type}-delta`,
        id,
        delta: text,
      })
      const text = (value: string) => ({ type: 'text', text: value })
      const reasoning = (value: string) => ({ type: 'reasoning', text: value })
      const preview = toolResult('partial', { preliminary: true })
      const finish = { type: 'finish', usage, finishReason }

      const openStream = async (parts: object[], end: 'close' | 'error' = 'close') => {
        const baseModel = createMockStreamingModel(version, [])
        const pending = [...parts]
        baseModel.doStream = vi.fn().mockResolvedValue({
          stream: new ReadableStream({
            pull(controller) {
              if (pending.length > 0) {
                controller.enqueue(pending.shift())
              } else if (end === 'error') {
                controller.error(new Error('connection lost'))
              } else {
                controller.close()
              }
            },
          }),
        }) as any
        const model = withTracing(baseModel as LanguageModelV3, mockPostHogClient, { posthogDistinctId: 'test-user' })
        const { stream } = await model.doStream({ prompt: [] })
        return stream.getReader()
      }

      const drain = async (reader: ReadableStreamDefaultReader<unknown>): Promise<unknown[]> => {
        const received: unknown[] = []
        for (let next = await reader.read(); !next.done; next = await reader.read()) {
          received.push(next.value)
        }
        await flushPromises()
        return received
      }

      const capturedProperties = () => (mockPostHogClient.capture as vi.Mock).mock.calls[0][0].properties

      it.each([
        {
          name: 'interleaved blocks by id',
          parts: [
            { type: 'reasoning-start', id: 'a' },
            { type: 'text-start', id: 'b' },
            delta('text', 'b', 'Hel'),
            delta('reasoning', 'a', 'Think'),
            delta('text', 'b', 'lo'),
            delta('reasoning', 'a', 'ing'),
          ],
          expected: [reasoning('Thinking'), text('Hello')],
        },
        {
          name: 'text and reasoning blocks that share an id',
          parts: [delta('reasoning', '0', 'Think'), delta('text', '0', 'Hi'), delta('reasoning', '0', 'ing')],
          expected: [reasoning('Thinking'), text('Hi')],
        },
        {
          name: 'adjacent text blocks as one',
          parts: [
            { type: 'text-start', id: 'a' },
            { type: 'text-start', id: 'b' },
            delta('text', 'b', 'world'),
            delta('text', 'a', 'Hello '),
          ],
          expected: 'Hello world',
        },
        {
          name: 'a block id used again after a tool result',
          parts: [
            delta('text', '0', 'Before'),
            { type: 'text-end', id: '0' },
            toolResult('done'),
            delta('text', '0', 'After'),
          ],
          expected: [text('Before'), recordedResult('done'), text('After')],
        },
        {
          name: 'nothing for an empty block',
          parts: [
            delta('text', 'a', 'Hel'),
            { type: 'reasoning-start', id: 'b' },
            { type: 'reasoning-end', id: 'b' },
            { type: 'text-start', id: 'c' },
            delta('text', 'c', 'lo'),
          ],
          expected: 'Hello',
        },
        {
          name: 'parallel tool calls where their input started',
          parts: [
            { type: 'tool-input-start', id: 'call-1', toolName: 'web_search' },
            { type: 'tool-input-start', id: 'call-2', toolName: 'web_search' },
            { type: 'tool-input-delta', id: 'call-2', delta: '{"q":' },
            { type: 'tool-input-delta', id: 'call-1', delta: '{}' },
            { type: 'tool-input-delta', id: 'call-2', delta: '2}' },
            toolResult('second', { toolCallId: 'call-2' }),
            toolCall,
            toolResult('first'),
            delta('text', 'a', 'Done'),
          ],
          expected: [
            recordedCall,
            { type: 'tool-call', id: 'call-2', function: { name: 'web_search', arguments: '{"q":2}' } },
            recordedResult('second', { toolCallId: 'call-2' }),
            recordedResult('first'),
            text('Done'),
          ],
        },
      ])('records $name', async ({ parts, expected }) => {
        const sent = [...parts, finish]

        expect(await drain(await openStream(sent))).toEqual(sent)

        expect(capturedProperties().$ai_output_choices).toEqual([{ role: 'assistant', content: expected }])
      })

      it('records no output for an empty stream', async () => {
        await drain(await openStream([finish]))

        expect(capturedProperties().$ai_output_choices).toEqual([])
      })

      it.each(['error', 'cancel'] as const)('records what arrived before a stream %s', async (end) => {
        const parts = [toolCall, preview, delta('text', 'a', 'Par')]
        const reader = await openStream(parts, end === 'error' ? 'error' : 'close')

        for (const part of parts) {
          expect((await reader.read()).value).toEqual(part)
        }
        if (end === 'error') {
          await expect(reader.read()).rejects.toThrow('connection lost')
        } else {
          await reader.cancel()
        }
        await flushPromises()

        expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
        expect(capturedProperties()).toMatchObject({
          $ai_is_error: true,
          $ai_output_choices: [{ role: 'assistant', content: [recordedCall, recordedResult('partial'), text('Par')] }],
        })
      })

      it('redacts a result when it arrives and leaves the part it passes on alone', async () => {
        const base64 = Buffer.alloc(3000, 7).toString('base64')
        const reader = await openStream([toolResult({ result: base64 }), finish])

        const { value } = (await reader.read()) as { value: any }
        expect(value.result).toEqual({ result: base64 })
        value.result.result = 'changed by the caller'
        await drain(reader)

        expect(capturedProperties().$ai_output_choices).toEqual([
          { role: 'assistant', content: [recordedResult({ result: '[base64 redacted]' })] },
        ])
      })
    })
  })

  describe('Prototype getter preservation', () => {
    it('should preserve getter properties from the prototype chain', async () => {
      class ModelWithGetters {
        specificationVersion = 'v3' as const
        modelId = 'test-model'
        provider = 'test-provider'

        get supportedUrls() {
          return {
            'image/*': ['http', 'https', 'data'],
            'application/pdf': ['http', 'https', 'data'],
          }
        }

        get customGetter() {
          return 'custom-value'
        }

        doGenerate = vi.fn().mockResolvedValue({
          text: 'test',
          usage: { inputTokens: { total: 5 }, outputTokens: { total: 2 } },
          content: [{ type: 'text', text: 'test' }],
          response: { modelId: 'test-model' },
          providerMetadata: {},
          finishReason: 'stop',
          warnings: [],
        })

        doStream = vi.fn()
      }

      const baseModel = new ModelWithGetters() as any
      const wrappedModel = withTracing(baseModel, mockPostHogClient, {
        posthogDistinctId: 'test-user',
        posthogTraceId: 'test-getters',
      })

      // Verify the wrapped model preserves prototype getters
      expect(wrappedModel.supportedUrls).toEqual({
        'image/*': ['http', 'https', 'data'],
        'application/pdf': ['http', 'https', 'data'],
      })
      expect(wrappedModel.customGetter).toBe('custom-value')

      // Verify the model still works
      await wrappedModel.doGenerate({
        prompt: [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'Test' }] }],
      })

      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
    })
  })

  describe('base URL extraction ($ai_base_url)', () => {
    const runGenerate = async (config: unknown): Promise<Record<string, any>> => {
      const baseModel = {
        specificationVersion: 'v2' as const,
        provider: 'openai',
        modelId: 'gpt-4o',
        supportedUrls: {},
        config,
        doGenerate: vi.fn().mockResolvedValue({
          content: [{ type: 'text', text: 'hi' }],
          usage: { inputTokens: 1, outputTokens: 1 },
          response: { modelId: 'gpt-4o' },
          providerMetadata: {},
          finishReason: 'stop' as const,
          warnings: [],
        }),
        doStream: vi.fn(),
      } as any

      const model = withTracing(baseModel, mockPostHogClient, { posthogDistinctId: 'test-user' })
      await model.doGenerate({ prompt: [] } as any)
      const [captureCall] = (mockPostHogClient.capture as vi.Mock).mock.calls
      return captureCall[0].properties
    }

    it('recovers the base URL from a config.url closure (@ai-sdk/openai style)', async () => {
      const props = await runGenerate({ url: ({ path }: { path: string }) => `https://gateway.posthog.com/v1${path}` })
      expect(props['$ai_base_url']).toBe('https://gateway.posthog.com/v1')
    })

    it('recovers the base URL from a config.baseURL string (@ai-sdk/anthropic style)', async () => {
      const props = await runGenerate({ baseURL: 'https://gateway.posthog.com/anthropic' })
      expect(props['$ai_base_url']).toBe('https://gateway.posthog.com/anthropic')
    })

    it('falls back to an empty string when config is absent', async () => {
      expect((await runGenerate(undefined))['$ai_base_url']).toBe('')
    })

    it('falls back to an empty string when config shape is unrecognized', async () => {
      expect((await runGenerate({ somethingElse: true }))['$ai_base_url']).toBe('')
    })

    it('falls back to an empty string when config.url throws', async () => {
      const props = await runGenerate({
        url: () => {
          throw new Error('internal shape changed')
        },
      })
      expect(props['$ai_base_url']).toBe('')
    })

    it('recovers the base URL on the streaming path too', async () => {
      const streamParts: LanguageModelV3StreamPart[] = [
        { type: 'text-delta', id: 'text-1', delta: 'hi' },
        { type: 'finish', usage: v3TokenUsage(1, 1), finishReason: { unified: 'stop' as const, raw: undefined } },
      ]
      const baseModel = createMockStreamingModel('v3', streamParts) as any
      baseModel.config = { baseURL: 'https://gateway.posthog.com/v1' }

      const model = withTracing(baseModel, mockPostHogClient, { posthogDistinctId: 'test-user' })
      const result = await model.doStream({
        prompt: [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'hi' }] }],
      })
      const reader = result.stream.getReader()
      while (!(await reader.read()).done) {
        // drain
      }
      await flushPromises()

      const [captureCall] = (mockPostHogClient.capture as vi.Mock).mock.calls
      expect(captureCall[0].properties['$ai_base_url']).toBe('https://gateway.posthog.com/v1')
    })
  })

  describe('doStream raw usage preservation', () => {
    it('preserves raw chunk.usage in $ai_usage during doStream', async () => {
      const rawUsage = {
        inputTokens: { total: 100, noCache: 60, cacheRead: 30, cacheWrite: 10 },
        outputTokens: { total: 50, text: 40, reasoning: 10 },
        raw: { prompt_tokens: 100, completion_tokens: 50 },
      }
      const providerMetadata = { openai: { reasoningTokens: 10 } }
      const streamParts: LanguageModelV3StreamPart[] = [
        { type: 'text-delta', id: 'text-1', delta: 'hello' },
        {
          type: 'finish',
          usage: rawUsage as any,
          finishReason: { unified: 'stop' as const, raw: undefined },
          providerMetadata,
        },
      ]
      const baseModel = createMockStreamingModel('v3', streamParts)
      const model = withTracing(baseModel, mockPostHogClient, { posthogDistinctId: 'test-user' })

      const result = await model.doStream({
        prompt: [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'hi' }] }],
      })
      const reader = result.stream.getReader()
      while (!(await reader.read()).done) {
        // drain
      }
      await flushPromises()

      const [captureCall] = (mockPostHogClient.capture as vi.Mock).mock.calls
      expect(captureCall[0].properties['$ai_usage']).toEqual({
        usage: rawUsage,
        providerMetadata,
      })
    })

    it('preserves raw chunk.usage without providerMetadata in privacy mode during doStream', async () => {
      const rawUsage = {
        inputTokens: { total: 20, noCache: 20, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 10, text: 10, reasoning: 0 },
      }
      const streamParts: LanguageModelV3StreamPart[] = [
        { type: 'text-delta', id: 'text-1', delta: 'secret' },
        {
          type: 'finish',
          usage: rawUsage as any,
          finishReason: { unified: 'stop' as const, raw: undefined },
          providerMetadata: { google: { groundingMetadata: { webSearchQueries: ['secret query'] } } },
        },
      ]
      const baseModel = createMockStreamingModel('v3', streamParts)
      const model = withTracing(baseModel, mockPostHogClient, {
        posthogDistinctId: 'test-user',
        posthogPrivacyMode: true,
      })

      const result = await model.doStream({
        prompt: [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'hi' }] }],
      })
      const reader = result.stream.getReader()
      while (!(await reader.read()).done) {
        // drain
      }
      await flushPromises()

      const [captureCall] = (mockPostHogClient.capture as vi.Mock).mock.calls
      expect(captureCall[0].properties['$ai_usage']).toEqual({
        usage: rawUsage,
      })
    })
  })
})
