import { PostHog } from 'posthog-node'
import PostHogGemini from '../src/gemini'
import { version } from '../package.json'
import {
  EVENT_OPTION_CASES,
  USER_EVENT_OPTIONS,
  asPostHogNodeMajor,
  capturedEvents,
  expectUserEventOptions,
} from './test-utils'

let mockGeminiResponse: any = {}
let mockGeminiStreamResponse: any = {}

vi.mock('posthog-node', () => {
  return {
    PostHog: vi.fn().mockImplementation(() => {
      return {
        capture: vi.fn(),
        captureImmediate: vi.fn(),
        privacyMode: false,
      }
    }),
  }
})

vi.mock('@google/genai', () => {
  class MockGoogleGenAI {
    models: any
    constructor() {
      this.models = {
        generateContent: vi.fn(),
        generateContentStream: vi.fn(),
        embedContent: vi.fn(),
      }
    }
  }

  return {
    GoogleGenAI: MockGoogleGenAI,
  }
})

// Helper function to mock generateContentStream with provided chunks
const mockGenerateContentStream = (chunks: any[]) => {
  return vi.fn().mockImplementation(() => {
    return (async function* () {
      for (const chunk of chunks) {
        yield chunk
      }
    })()
  })
}

describe('PostHogGemini - Jest test suite', () => {
  let mockPostHogClient: PostHog
  let client: PostHogGemini

  beforeEach(() => {
    vi.clearAllMocks()

    // Reset the default mocks
    mockPostHogClient = new (PostHog as any)()
    client = new PostHogGemini({
      apiKey: 'test-api-key',
      posthog: mockPostHogClient as any,
    })

    // Some default generate content mock
    mockGeminiResponse = {
      text: 'Hello from Gemini!',
      candidates: [
        {
          content: {
            parts: [
              {
                text: 'Hello from Gemini!',
              },
            ],
          },
          finishReason: 'STOP',
        },
      ],
      usageMetadata: {
        promptTokenCount: 15,
        candidatesTokenCount: 8,
        totalTokenCount: 23,
      },
    }

    // Mock streaming response
    mockGeminiStreamResponse = [
      {
        text: 'Hello ',
        candidates: [
          {
            content: {
              parts: [{ text: 'Hello ' }],
            },
          },
        ],
        usageMetadata: {
          promptTokenCount: 15,
          candidatesTokenCount: 2,
        },
      },
      {
        text: 'from ',
        candidates: [
          {
            content: {
              parts: [{ text: 'from ' }],
            },
          },
        ],
        usageMetadata: {
          promptTokenCount: 15,
          candidatesTokenCount: 4,
        },
      },
      {
        text: 'Gemini!',
        candidates: [
          {
            content: {
              parts: [{ text: 'Gemini!' }],
            },
          },
        ],
        usageMetadata: {
          promptTokenCount: 15,
          candidatesTokenCount: 8,
        },
      },
    ]

    // Mock the generateContent method
    ;(client as any).client.models.generateContent = vi.fn().mockResolvedValue(mockGeminiResponse)

    // Mock the generateContentStream method
    ;(client as any).client.models.generateContentStream = mockGenerateContentStream(mockGeminiStreamResponse)
  })

  test('basic content generation', async () => {
    const response = await client.models.generateContent({
      model: 'gemini-2.0-flash-001',
      contents: 'Hello',
      posthogDistinctId: 'test-id',
      posthogProperties: { foo: 'bar' },
    })

    expect(response).toEqual(mockGeminiResponse)
    // We expect 1 capture call
    expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
    // Check the capture arguments
    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    const { distinctId, event, properties } = captureArgs[0]

    expect(distinctId).toBe('test-id')
    expect(event).toBe('$ai_generation')
    expect(properties['$ai_lib']).toBe('posthog-ai')
    expect(properties['$ai_lib_version']).toBe(version)
    expect(properties['$ai_provider']).toBe('gemini')
    expect(properties['$ai_model']).toBe('gemini-2.0-flash-001')
    expect(properties['$ai_input']).toEqual([{ role: 'user', content: 'Hello' }])
    expect(properties['$ai_output_choices']).toEqual([
      {
        role: 'assistant',
        content: [{ type: 'text', text: 'Hello from Gemini!' }],
      },
    ])
    expect(properties['$ai_input_tokens']).toBe(15)
    expect(properties['$ai_output_tokens']).toBe(8)
    expect(properties['$ai_http_status']).toBe(200)
    expect(properties['foo']).toBe('bar')
    expect(typeof properties['$ai_latency']).toBe('number')
    // Verify raw usage metadata is passed for server-side extraction
    expect(properties['$ai_usage']).toEqual({
      promptTokenCount: 15,
      candidatesTokenCount: 8,
      totalTokenCount: 23,
    })
  })

  test('redacts short explicit-MIME inline data without changing the Gemini request or response', async () => {
    const binary = 'U0hPUlQgQklOQVJZ'
    mockGeminiResponse = {
      candidates: [
        {
          content: { parts: [{ inlineData: { mimeType: 'image/png', data: binary } }] },
          finishReason: 'STOP',
        },
      ],
      usageMetadata: {},
    }
    ;(client as any).client.models.generateContent = vi.fn().mockResolvedValue(mockGeminiResponse)
    const request = {
      model: 'gemini-2.0-flash-001',
      contents: [
        {
          role: 'user',
          parts: [{ inlineData: { mimeType: 'audio/wav', data: binary } }],
        },
      ],
    }

    const response = await client.models.generateContent(request)

    expect(response).toBe(mockGeminiResponse)
    expect((client as any).client.models.generateContent).toHaveBeenCalledWith(request)
    const properties = (mockPostHogClient.capture as vi.Mock).mock.calls[0][0].properties
    expect(JSON.stringify(properties['$ai_input'])).not.toContain(binary)
    expect(JSON.stringify(properties['$ai_output_choices'])).not.toContain(binary)
    expect(JSON.stringify(properties)).toContain('[base64 audio/wav redacted]')
    expect(JSON.stringify(properties)).toContain('[base64 image/png redacted]')
  })

  test('streaming content generation', async () => {
    const stream = client.models.generateContentStream({
      model: 'gemini-2.0-flash-001',
      contents: 'Write a short poem',
      posthogDistinctId: 'test-id',
      posthogProperties: { foo: 'bar' },
    })

    let accumulatedText = ''
    for await (const chunk of stream) {
      if (chunk.text) {
        accumulatedText += chunk.text
      }
    }

    expect(accumulatedText).toBe('Hello from Gemini!')
    // We expect 1 capture call after streaming completes
    expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)

    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    const { distinctId, event, properties } = captureArgs[0]

    expect(distinctId).toBe('test-id')
    expect(event).toBe('$ai_generation')
    expect(properties['$ai_lib']).toBe('posthog-ai')
    expect(properties['$ai_lib_version']).toBe(version)
    expect(properties['$ai_provider']).toBe('gemini')
    expect(properties['$ai_model']).toBe('gemini-2.0-flash-001')
    expect(properties['$ai_input']).toEqual([{ role: 'user', content: 'Write a short poem' }])
    expect(properties['$ai_output_choices']).toEqual([
      {
        role: 'assistant',
        content: [{ type: 'text', text: 'Hello from Gemini!' }],
      },
    ])
    expect(properties['$ai_input_tokens']).toBe(15)
    expect(properties['$ai_output_tokens']).toBe(8)
    expect(properties['$ai_http_status']).toBe(200)
    expect(properties['foo']).toBe('bar')
    expect(typeof properties['$ai_latency']).toBe('number')
    // Verify raw usage metadata is passed for server-side extraction (streaming)
    expect(properties['$ai_usage']).toEqual({
      promptTokenCount: 15,
      candidatesTokenCount: 8,
    })
  })

  test('captures accumulated usage when the consumer stops reading the stream', async () => {
    const stream = client.models.generateContentStream({
      model: 'gemini-2.0-flash-001',
      contents: 'Write a short poem',
      posthogDistinctId: 'test-id',
    })

    for await (const chunk of stream) {
      void chunk
      break
    }

    // Breaking out of the loop returns the generator, which must still capture
    // what the stream reported before the consumer walked away.
    expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
    const properties = (mockPostHogClient.capture as vi.Mock).mock.calls[0][0].properties
    expect(properties['$ai_input_tokens']).toBe(15)
    expect(properties['$ai_output_tokens']).toBe(2)
    expect(properties['$ai_is_error']).toBeUndefined()
  })

  test('groups', async () => {
    await client.models.generateContent({
      model: 'gemini-2.0-flash-001',
      contents: 'Hello',
      posthogDistinctId: 'test-id',
      posthogGroups: { team: 'ai-team' },
    })

    expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    const { groups } = captureArgs[0]

    expect(groups).toEqual({ team: 'ai-team' })
  })

  test('privacy mode', async () => {
    await client.models.generateContent({
      model: 'gemini-2.0-flash-001',
      contents: 'Sensitive information',
      posthogDistinctId: 'test-id',
      posthogPrivacyMode: true,
    })

    expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    const { properties } = captureArgs[0]

    expect(properties['$ai_input']).toBeNull()
    expect(properties['$ai_output_choices']).toBeNull()
  })

  test('preserves the provider result when captureImmediate rejects', async () => {
    ;(mockPostHogClient.captureImmediate as vi.Mock).mockRejectedValue(new Error('telemetry failed'))

    const response = await client.models.generateContent({
      model: 'gemini-2.0-flash-001',
      contents: 'Hello',
      posthogCaptureImmediate: true,
    })

    expect(response).toBe(mockGeminiResponse)
    expect(mockPostHogClient.captureImmediate).toHaveBeenCalledTimes(1)
  })

  test('preserves the provider error when captureImmediate rejects', async () => {
    const providerError = new Error('provider failed')
    ;(client as any).client.models.generateContent = vi.fn().mockRejectedValue(providerError)
    ;(mockPostHogClient.captureImmediate as vi.Mock).mockRejectedValue(new Error('telemetry failed'))

    const rejection = await client.models
      .generateContent({
        model: 'gemini-2.0-flash-001',
        contents: 'Hello',
        posthogCaptureImmediate: true,
      })
      .catch((error: unknown) => error)

    expect(rejection).toBe(providerError)
    expect(mockPostHogClient.captureImmediate).toHaveBeenCalledTimes(1)
  })

  test('counts tool-use prompt tokens as input tokens', async () => {
    ;(client as any).client.models.generateContent = vi.fn().mockResolvedValue({
      candidates: [{ content: { parts: [{ text: 'Answer' }] }, finishReason: 'STOP' }],
      usageMetadata: {
        promptTokenCount: 15,
        candidatesTokenCount: 8,
        toolUsePromptTokenCount: 40,
        totalTokenCount: 63,
      },
    })

    await client.models.generateContent({
      model: 'gemini-2.0-flash-001',
      contents: 'Search the web',
      posthogDistinctId: 'test-id',
    })

    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    expect(captureArgs[0].properties['$ai_input_tokens']).toBe(55)
    expect(captureArgs[0].properties['$ai_output_tokens']).toBe(8)
  })

  test('counts tool-use prompt tokens as input tokens when streaming', async () => {
    ;(client as any).client.models.generateContentStream = mockGenerateContentStream([
      {
        text: 'Answer',
        candidates: [{ content: { parts: [{ text: 'Answer' }] }, finishReason: 'STOP' }],
        usageMetadata: {
          promptTokenCount: 15,
          candidatesTokenCount: 8,
          toolUsePromptTokenCount: 40,
          totalTokenCount: 63,
        },
      },
    ])

    const stream = await client.models.generateContentStream({
      model: 'gemini-2.0-flash-001',
      contents: 'Search the web',
      posthogDistinctId: 'test-id',
    })
    for await (const _ of stream) {
      // drain
    }

    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    expect(captureArgs[0].properties['$ai_input_tokens']).toBe(55)
  })

  test('does not count Google Search retrieval tokens as input tokens', async () => {
    ;(client as any).client.models.generateContent = vi.fn().mockResolvedValue({
      candidates: [
        {
          content: { parts: [{ text: 'Answer' }] },
          finishReason: 'STOP',
          groundingMetadata: { webSearchQueries: ['posthog llm analytics'] },
        },
      ],
      usageMetadata: {
        promptTokenCount: 15,
        candidatesTokenCount: 8,
        toolUsePromptTokenCount: 40,
        totalTokenCount: 63,
      },
    })

    await client.models.generateContent({
      model: 'gemini-2.0-flash-001',
      contents: 'Search the web',
      posthogDistinctId: 'test-id',
    })

    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    expect(captureArgs[0].properties['$ai_input_tokens']).toBe(15)
    expect(captureArgs[0].properties['$ai_web_search_count']).toBe(1)
    expect(captureArgs[0].properties['$ai_usage'].toolUsePromptTokenCount).toBe(40)
  })

  test('counts URL context tokens as input tokens when Google Search also ran', async () => {
    ;(client as any).client.models.generateContent = vi.fn().mockResolvedValue({
      candidates: [
        {
          content: { parts: [{ text: 'Answer' }] },
          finishReason: 'STOP',
          groundingMetadata: { webSearchQueries: ['posthog llm analytics'] },
          urlContextMetadata: {
            urlMetadata: [{ retrievedUrl: 'https://posthog.com', urlRetrievalStatus: 'URL_RETRIEVAL_STATUS_SUCCESS' }],
          },
        },
      ],
      usageMetadata: {
        promptTokenCount: 15,
        candidatesTokenCount: 8,
        toolUsePromptTokenCount: 40,
        totalTokenCount: 63,
      },
    })

    await client.models.generateContent({
      model: 'gemini-2.0-flash-001',
      contents: 'Read https://posthog.com and search the web',
      posthogDistinctId: 'test-id',
    })

    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    expect(captureArgs[0].properties['$ai_input_tokens']).toBe(55)
  })

  test('does not count Google Search retrieval tokens when grounding arrives after usage in a stream', async () => {
    ;(client as any).client.models.generateContentStream = mockGenerateContentStream([
      {
        text: 'Answer',
        candidates: [{ content: { parts: [{ text: 'Answer' }] } }],
        usageMetadata: {
          promptTokenCount: 15,
          candidatesTokenCount: 8,
          toolUsePromptTokenCount: 40,
          totalTokenCount: 63,
        },
      },
      {
        candidates: [
          {
            content: { parts: [] },
            finishReason: 'STOP',
            groundingMetadata: { webSearchQueries: ['posthog llm analytics'] },
          },
        ],
      },
    ])

    const stream = await client.models.generateContentStream({
      model: 'gemini-2.0-flash-001',
      contents: 'Search the web',
      posthogDistinctId: 'test-id',
    })
    for await (const _ of stream) {
      // drain
    }

    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    expect(captureArgs[0].properties['$ai_input_tokens']).toBe(15)
  })

  test.each([
    ['web groundingChunks', { groundingChunks: [{ web: { uri: 'https://example.com', title: 'Example' } }] }],
    ['imageSearchQueries', { imageSearchQueries: ['red fox'] }],
    [
      'image groundingChunks',
      {
        groundingChunks: [
          {
            image: {
              sourceUri: 'https://example.com',
              imageUri: 'https://example.com/a.jpg',
              title: 'Fox',
              domain: 'example.com',
            },
          },
        ],
      },
    ],
  ])('does not count Google Search retrieval tokens when Search shows up only as %s', async (_, groundingMetadata) => {
    ;(client as any).client.models.generateContent = vi.fn().mockResolvedValue({
      candidates: [{ content: { parts: [{ text: 'Answer' }] }, finishReason: 'STOP', groundingMetadata }],
      usageMetadata: {
        promptTokenCount: 15,
        candidatesTokenCount: 8,
        toolUsePromptTokenCount: 40,
        totalTokenCount: 63,
      },
    })

    await client.models.generateContent({ model: 'gemini-2.5-flash', contents: 'Search', posthogDistinctId: 'test-id' })

    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    expect(captureArgs[0].properties['$ai_input_tokens']).toBe(15)
  })

  test('still counts File Search retrievedContext tool-use tokens as input tokens', async () => {
    ;(client as any).client.models.generateContent = vi.fn().mockResolvedValue({
      candidates: [
        {
          content: { parts: [{ text: 'Answer' }] },
          finishReason: 'STOP',
          groundingMetadata: {
            groundingChunks: [{ retrievedContext: { uri: 'fileSearchStores/1', title: 'doc.pdf', text: 'excerpt' } }],
          },
        },
      ],
      usageMetadata: {
        promptTokenCount: 15,
        candidatesTokenCount: 8,
        toolUsePromptTokenCount: 40,
        totalTokenCount: 63,
      },
    })

    await client.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: 'Search files',
      posthogDistinctId: 'test-id',
    })

    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    expect(captureArgs[0].properties['$ai_input_tokens']).toBe(55)
  })

  test('counts tool-use prompt tokens as input tokens when Google Search and Code Execution both ran', async () => {
    ;(client as any).client.models.generateContent = vi.fn().mockResolvedValue({
      candidates: [
        {
          content: {
            parts: [
              { executableCode: { language: 'PYTHON', code: 'print(2 + 2)' } },
              { codeExecutionResult: { outcome: 'OUTCOME_OK', output: '4\n' } },
              { text: '4' },
            ],
          },
          finishReason: 'STOP',
          groundingMetadata: { webSearchQueries: ['current exchange rate'] },
        },
      ],
      usageMetadata: {
        promptTokenCount: 15,
        candidatesTokenCount: 8,
        toolUsePromptTokenCount: 40,
        totalTokenCount: 63,
      },
    })

    await client.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: 'Look up the rate and calculate',
      posthogDistinctId: 'test-id',
    })

    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    expect(captureArgs[0].properties['$ai_input_tokens']).toBe(55)
  })

  test('uses grounding metadata from a late chunk when a stream errors', async () => {
    ;(client as any).client.models.generateContentStream = vi.fn().mockImplementation(() => {
      return (async function* () {
        yield {
          text: 'Answer',
          candidates: [{ content: { parts: [{ text: 'Answer' }] } }],
          usageMetadata: {
            promptTokenCount: 15,
            candidatesTokenCount: 8,
            toolUsePromptTokenCount: 40,
            totalTokenCount: 63,
          },
        }
        yield {
          candidates: [{ content: { parts: [] }, groundingMetadata: { webSearchQueries: ['posthog llm analytics'] } }],
        }
        throw new Error('stream failed')
      })()
    })

    const stream = await client.models.generateContentStream({
      model: 'gemini-2.0-flash-001',
      contents: 'Search the web',
      posthogDistinctId: 'test-id',
    })
    await expect(
      (async () => {
        for await (const _ of stream) {
          // drain
        }
      })()
    ).rejects.toThrow('stream failed')

    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    expect(captureArgs[0].properties['$ai_input_tokens']).toBe(15)
    expect(captureArgs[0].properties['$ai_web_search_count']).toBe(1)
    expect(captureArgs[0].properties['$ai_is_error']).toBe(true)
  })

  describe('streamed inline data output', () => {
    const imageChunk = (data: string) => ({
      candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data } }] } }],
    })
    const textChunk = (text: string) => ({
      text,
      candidates: [{ content: { parts: [{ text }] } }],
    })
    const finalChunk = {
      candidates: [{ content: { parts: [] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 3, totalTokenCount: 8 },
    }

    const streamProperties = async (chunks: any[]) => {
      ;(client as any).client.models.generateContentStream = mockGenerateContentStream(chunks)
      for await (const _chunk of client.models.generateContentStream({
        model: 'gemini-2.5-flash-image',
        contents: 'Draw a small red square',
        posthogDistinctId: 'test-id',
      })) {
        // consume
      }
      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
      return (mockPostHogClient.capture as vi.Mock).mock.calls[0][0].properties
    }

    test('an image-only stream captures the image and a time to first token', async () => {
      const base64Data = 'A'.repeat(2000)
      const properties = await streamProperties([imageChunk(base64Data), finalChunk])

      const content = properties['$ai_output_choices'][0].content
      expect(content).toHaveLength(1)
      expect(content[0].type).toBe('image')
      expect(content[0].inline_data.mime_type).toBe('image/png')
      expect(content[0].inline_data.data).not.toBe(base64Data)
      expect(typeof properties['$ai_time_to_first_token']).toBe('number')
    })

    test('a text and image stream keeps both blocks in order', async () => {
      const properties = await streamProperties([textChunk('Here it is'), imageChunk('A'.repeat(2000)), finalChunk])

      const content = properties['$ai_output_choices'][0].content
      expect(content.map((block: any) => block.type)).toEqual(['text', 'image'])
      expect(content[0].text).toBe('Here it is')
    })

    test('the time to first token starts at an image chunk that comes before any text', async () => {
      let now = 1_000
      const dateNow = vi.spyOn(Date, 'now').mockImplementation(() => now)
      try {
        ;(client as any).client.models.generateContentStream = vi.fn().mockImplementation(() =>
          (async function* () {
            now = 1_500
            yield imageChunk('A'.repeat(2000))
            now = 3_000
            yield textChunk('caption')
            yield finalChunk
          })()
        )
        for await (const _chunk of client.models.generateContentStream({
          model: 'gemini-2.5-flash-image',
          contents: 'Draw a small red square',
          posthogDistinctId: 'test-id',
        })) {
          // consume
        }
      } finally {
        dateNow.mockRestore()
      }
      const properties = (mockPostHogClient.capture as vi.Mock).mock.calls[0][0].properties
      expect(properties['$ai_time_to_first_token']).toBe(0.5)
    })

    test('preserves streamed inline data when the client enables multimodal capture', async () => {
      const base64Data = 'A'.repeat(2000)
      ;(mockPostHogClient as PostHog & { enableFullAiCapture?: boolean }).enableFullAiCapture = true
      const properties = await streamProperties([imageChunk(base64Data), finalChunk])

      expect(properties['$ai_output_choices'][0].content[0].inline_data.data).toBe(base64Data)
    })
  })

  describe('streamed SDK chunks', () => {
    // Chunks built from the SDK class, whose `text` getter calls console.warn
    // for non-text parts and for more than one candidate.
    const sdkChunk = async (candidates: any[]) => {
      const { GenerateContentResponse } = await vi.importActual<typeof import('@google/genai')>('@google/genai')
      return Object.assign(new GenerateContentResponse(), {
        candidates,
        usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 3, totalTokenCount: 8 },
      })
    }

    test.each([
      {
        name: 'text and a function call',
        candidates: [
          {
            content: {
              role: 'model',
              parts: [{ text: 'Checking.' }, { functionCall: { name: 'getWeather', args: { city: 'Paris' } } }],
            },
          },
        ],
        text: 'Checking.',
      },
      {
        name: 'text and inline data',
        candidates: [
          {
            content: {
              role: 'model',
              parts: [{ text: 'Here it is.' }, { inlineData: { mimeType: 'image/png', data: 'AAAA' } }],
            },
          },
        ],
        text: 'Here it is.',
      },
      {
        name: 'two candidates',
        candidates: [
          { content: { role: 'model', parts: [{ text: 'First.' }] } },
          { content: { role: 'model', parts: [{ text: 'Second.' }] } },
        ],
        text: 'First.',
      },
    ])('a chunk with $name is captured without a console warning', async ({ candidates, text }) => {
      const chunks = [
        await sdkChunk(candidates),
        await sdkChunk([{ content: { role: 'model', parts: [] }, finishReason: 'STOP' }]),
      ]
      ;(client as any).client.models.generateContentStream = mockGenerateContentStream(chunks)
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        for await (const _chunk of client.models.generateContentStream({
          model: 'gemini-2.5-flash',
          contents: 'What is the weather in Paris?',
          posthogDistinctId: 'test-id',
        })) {
          // consume
        }
        expect(warn).not.toHaveBeenCalled()
      } finally {
        warn.mockRestore()
      }

      const properties = (mockPostHogClient.capture as vi.Mock).mock.calls[0][0].properties
      const content = properties['$ai_output_choices'][0].content
      expect(content.find((block: any) => block.type === 'text')?.text).toBe(text)
    })
  })

  test('preserves output inline data when the client enables multimodal capture', async () => {
    const base64Data = 'A'.repeat(2000)
    ;(client as any).client.models.generateContent = vi.fn().mockResolvedValue({
      candidates: [
        {
          content: {
            parts: [{ inlineData: { mimeType: 'image/png', data: base64Data } }],
          },
          finishReason: 'STOP',
        },
      ],
      usageMetadata: { promptTokenCount: 15, candidatesTokenCount: 8, totalTokenCount: 23 },
    })
    ;(mockPostHogClient as PostHog & { enableFullAiCapture?: boolean }).enableFullAiCapture = true

    await client.models.generateContent({
      model: 'gemini-2.0-flash-001',
      contents: 'Describe this image',
      posthogDistinctId: 'test-id',
    })

    expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    const { properties } = captureArgs[0]

    const imageBlock = properties['$ai_output_choices'][0].content[0]
    expect(imageBlock.inline_data.data).toBe(base64Data)
  })

  test('redacts output inline data when the client does not enable multimodal capture', async () => {
    const base64Data = 'A'.repeat(2000)
    ;(client as any).client.models.generateContent = vi.fn().mockResolvedValue({
      candidates: [
        {
          content: {
            parts: [{ inlineData: { mimeType: 'image/png', data: base64Data } }],
          },
          finishReason: 'STOP',
        },
      ],
      usageMetadata: { promptTokenCount: 15, candidatesTokenCount: 8, totalTokenCount: 23 },
    })

    await client.models.generateContent({
      model: 'gemini-2.0-flash-001',
      contents: 'Describe this image',
      posthogDistinctId: 'test-id',
    })

    expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    const { properties } = captureArgs[0]

    const imageBlock = properties['$ai_output_choices'][0].content[0]
    expect(imageBlock.inline_data.data).not.toBe(base64Data)
    expect(imageBlock.inline_data.data).toContain('redacted')
  })

  test('error handling', async () => {
    const error = new Error('API Error')
    ;(error as any).status = 400
    ;(client as any).client.models.generateContent = vi.fn().mockRejectedValue(error)

    await expect(
      client.models.generateContent({
        model: 'gemini-2.0-flash-001',
        contents: 'Hello',
        posthogDistinctId: 'test-id',
      })
    ).rejects.toThrow('API Error')

    expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    const { properties } = captureArgs[0]

    expect(properties['$ai_is_error']).toBe(true)
    expect(properties['$ai_http_status']).toBe(400)
    expect(properties['$ai_input_tokens']).toBeUndefined()
    expect(properties['$ai_output_tokens']).toBeUndefined()
  })

  test('array contents input', async () => {
    await client.models.generateContent({
      model: 'gemini-2.0-flash-001',
      contents: ['Hello', 'How are you?'],
      posthogDistinctId: 'test-id',
    })

    expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    const { properties } = captureArgs[0]

    expect(properties['$ai_input']).toEqual([
      { role: 'user', content: 'Hello' },
      { role: 'user', content: 'How are you?' },
    ])
  })

  describe('tool history input', () => {
    test.each(['generateContent', 'generateContentStream'] as const)(
      '%s captures the call and matching result without changing the Gemini request',
      async (method) => {
        const contents = [
          { role: 'user', parts: [{ text: 'Describe a blue triangle.' }] },
          {
            role: 'model',
            parts: [
              { text: 'Checking the shape.' },
              { functionCall: { id: 'call_649034', name: 'describe_shape', args: { color: 'blue', sides: 3 } } },
            ],
          },
          {
            role: 'user',
            parts: [
              {
                functionResponse: {
                  id: 'call_649034',
                  name: 'describe_shape',
                  response: { description: 'blue triangle' },
                },
              },
              { text: 'Now summarize it.' },
            ],
          },
        ]
        const originalContents = structuredClone(contents)
        const params = { model: 'gemini-3.1-flash-lite-preview', contents, posthogDistinctId: 'test-id' }

        if (method === 'generateContent') {
          await client.models.generateContent(params)
        } else {
          for await (const _chunk of client.models.generateContentStream(params)) {
            // Consume the stream so its generation event is captured.
          }
        }

        expect((client as any).client.models[method]).toHaveBeenCalledWith({ model: params.model, contents })
        expect(contents).toEqual(originalContents)
        expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
        const { properties } = (mockPostHogClient.capture as vi.Mock).mock.calls[0][0]
        expect(properties['$ai_input']).toEqual([
          { role: 'user', content: [{ type: 'text', text: 'Describe a blue triangle.' }] },
          {
            role: 'model',
            content: [
              { type: 'text', text: 'Checking the shape.' },
              {
                type: 'function',
                id: 'call_649034',
                function: { name: 'describe_shape', arguments: { color: 'blue', sides: 3 } },
              },
            ],
          },
          {
            role: 'user',
            content: [
              {
                type: 'tool_result',
                tool_use_id: 'call_649034',
                content: { description: 'blue triangle' },
              },
              { type: 'text', text: 'Now summarize it.' },
            ],
          },
        ])
      }
    )

    test.each(['generateContent', 'generateContentStream'] as const)(
      '%s retains legacy tool history without inventing an ID',
      async (method) => {
        const contents = [
          { role: 'model', parts: [{ functionCall: { name: 'get_weather', args: { city: 'Paris' } } }] },
          {
            role: 'user',
            parts: [{ functionResponse: { name: 'get_weather', response: { temperature: 21 } } }],
          },
        ]
        const params = { model: 'gemini-2.0-flash-001', contents, posthogDistinctId: 'test-id' }

        if (method === 'generateContent') {
          await client.models.generateContent(params)
        } else {
          for await (const _chunk of client.models.generateContentStream(params)) {
            // Consume the stream so its generation event is captured.
          }
        }

        const { properties } = (mockPostHogClient.capture as vi.Mock).mock.calls[0][0]
        expect(properties['$ai_input']).toEqual([
          {
            role: 'model',
            content: [{ type: 'function', function: { name: 'get_weather', arguments: { city: 'Paris' } } }],
          },
          {
            role: 'user',
            content: [{ type: 'tool_result', content: { temperature: 21 } }],
          },
        ])
      }
    )

    test.each(['generateContent', 'generateContentStream'] as const)(
      '%s redacts binary data inside tool results by default',
      async (method) => {
        const binary = 'U0hPUlQgQklOQVJZ'
        const contents = [
          {
            role: 'user',
            parts: [
              {
                functionResponse: {
                  id: 'call_1',
                  name: 'read_image',
                  response: { image: { mimeType: 'image/png', data: binary } },
                  parts: [{ inlineData: { mimeType: 'image/png', data: binary } }],
                },
              },
            ],
          },
        ]
        const params = { model: 'gemini-3.1-flash-lite-preview', contents, posthogDistinctId: 'test-id' }

        if (method === 'generateContent') {
          await client.models.generateContent(params)
        } else {
          for await (const _chunk of client.models.generateContentStream(params)) {
            // Consume the stream so its generation event is captured.
          }
        }

        expect(contents[0].parts[0].functionResponse.response.image.data).toBe(binary)
        const { properties } = (mockPostHogClient.capture as vi.Mock).mock.calls[0][0]
        expect(properties['$ai_input']).toEqual([
          {
            role: 'user',
            content: [
              {
                type: 'tool_result',
                tool_use_id: 'call_1',
                content: {
                  response: { image: { mimeType: 'image/png', data: '[base64 image/png redacted]' } },
                  parts: [{ inlineData: { mimeType: 'image/png', data: '[base64 image/png redacted]' } }],
                },
              },
            ],
          },
        ])
      }
    )

    test.each(['generateContent', 'generateContentStream'] as const)(
      '%s retains function response parts when there is no JSON response',
      async (method) => {
        const contents = [
          {
            role: 'user',
            parts: [
              {
                functionResponse: {
                  id: 'call_2',
                  name: 'read_image',
                  parts: [{ inlineData: { mimeType: 'image/png', data: 'U0hPUlQgQklOQVJZ' } }],
                },
              },
            ],
          },
        ]
        const params = { model: 'gemini-3.1-flash-lite-preview', contents, posthogDistinctId: 'test-id' }

        if (method === 'generateContent') {
          await client.models.generateContent(params)
        } else {
          for await (const _chunk of client.models.generateContentStream(params)) {
            // Consume the stream so its generation event is captured.
          }
        }

        const { properties } = (mockPostHogClient.capture as vi.Mock).mock.calls[0][0]
        expect(properties['$ai_input']).toEqual([
          {
            role: 'user',
            content: [
              {
                type: 'tool_result',
                tool_use_id: 'call_2',
                content: { parts: [{ inlineData: { mimeType: 'image/png', data: '[base64 image/png redacted]' } }] },
              },
            ],
          },
        ])
      }
    )

    test.each([
      ['generateContent', false],
      ['generateContentStream', false],
      ['generateContent', true],
      ['generateContentStream', true],
    ] as const)(
      '%s retains the aggregate tool-result ceiling unless full capture is enabled (full=%s)',
      async (method, full) => {
        const large = { text: '!'.repeat(4990) + '😀' + 'x'.repeat(100) }
        const manyFields = Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`field_${i}`, 'value']))
        const small = { answer: 42 }
        const contents = [
          {
            role: 'user',
            parts: [
              {
                functionResponse: {
                  id: 'call_3',
                  name: 'read_document',
                  response: large,
                },
              },
              { functionResponse: { id: 'call_4', name: 'read_fields', response: manyFields } },
              { functionResponse: { id: 'call_5', name: 'read_answer', response: small } },
            ],
          },
        ]
        const params = { model: 'gemini-3.1-flash-lite-preview', contents, posthogDistinctId: 'test-id' }
        Object.assign(mockPostHogClient, { enableFullAiCapture: full })

        if (method === 'generateContent') {
          await client.models.generateContent(params)
        } else {
          for await (const _chunk of client.models.generateContentStream(params)) {
            // Consume the stream so its generation event is captured.
          }
        }

        expect((client as any).client.models[method]).toHaveBeenCalledWith({ model: params.model, contents })
        expect(contents[0].parts[0].functionResponse.response).toEqual(large)
        const { properties } = (mockPostHogClient.capture as vi.Mock).mock.calls[0][0]
        const captured = properties['$ai_input'][0].content
        expect(captured[0]).toEqual({
          type: 'tool_result',
          tool_use_id: 'call_3',
          content: full ? large : JSON.stringify(large).slice(0, 4999) + '... [truncated]',
        })
        expect(captured[1]).toMatchObject({ type: 'tool_result', tool_use_id: 'call_4' })
        expect(captured[1].content).toEqual(
          full ? manyFields : JSON.stringify(manyFields).slice(0, 5000) + '... [truncated]'
        )
        expect(captured[2]).toEqual({ type: 'tool_result', tool_use_id: 'call_5', content: small })
      }
    )

    test.each([
      ['generateContent', false],
      ['generateContentStream', false],
      ['generateContent', true],
      ['generateContentStream', true],
    ] as const)('%s keeps tool history private when privacy mode is enabled (full=%s)', async (method, full) => {
      Object.assign(mockPostHogClient, { enableFullAiCapture: full })
      const params = {
        model: 'gemini-3.1-flash-lite-preview',
        contents: [
          { role: 'model', parts: [{ functionCall: { id: 'call_1', name: 'lookup', args: { query: 'secret' } } }] },
          {
            role: 'user',
            parts: [{ functionResponse: { id: 'call_1', name: 'lookup', response: { result: 'secret' } } }],
          },
        ],
        posthogPrivacyMode: true,
      }

      if (method === 'generateContent') {
        await client.models.generateContent(params)
      } else {
        for await (const _chunk of client.models.generateContentStream(params)) {
          // Consume the stream so its generation event is captured.
        }
      }

      const { properties } = (mockPostHogClient.capture as vi.Mock).mock.calls[0][0]
      expect(properties['$ai_input']).toBeNull()
      expect(properties['$ai_output_choices']).toBeNull()
    })
  })

  test('object contents input', async () => {
    await client.models.generateContent({
      model: 'gemini-2.0-flash-001',
      contents: { text: 'Hello world' },
      posthogDistinctId: 'test-id',
    })

    expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    const { properties } = captureArgs[0]

    expect(properties['$ai_input']).toEqual([{ role: 'user', content: 'Hello world' }])
  })

  test('capture immediate', async () => {
    await client.models.generateContent({
      model: 'gemini-2.0-flash-001',
      contents: 'Hello',
      posthogDistinctId: 'test-id',
      posthogCaptureImmediate: true,
    })

    expect(mockPostHogClient.captureImmediate).toHaveBeenCalledTimes(1)
    expect(mockPostHogClient.capture).toHaveBeenCalledTimes(0)
  })

  test('vertex ai configuration', () => {
    const vertexClient = new PostHogGemini({
      vertexai: true,
      project: 'test-project',
      location: 'us-central1',
      posthog: mockPostHogClient as any,
    })

    expect(vertexClient).toBeInstanceOf(PostHogGemini)
    expect(vertexClient.models).toBeDefined()
  })

  test('streaming tracks time to first token', async () => {
    const stream = client.models.generateContentStream({
      model: 'gemini-2.0-flash-001',
      contents: 'Write a short poem',
      posthogDistinctId: 'test-ttft-user',
    })

    for await (const _chunk of stream) {
      // Just consume the stream
    }

    expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    const { properties } = captureArgs[0]

    // Time to first token should be present and be a number
    expect(typeof properties['$ai_time_to_first_token']).toBe('number')
    expect(properties['$ai_time_to_first_token']).toBeGreaterThanOrEqual(0)
    // Time to first token should be less than or equal to total latency
    expect(properties['$ai_time_to_first_token']).toBeLessThanOrEqual(properties['$ai_latency'])
  })

  test('streaming with function calls', async () => {
    // Mock streaming response with function calls
    const mockStreamWithFunctions = [
      {
        text: 'I can help with that. ',
        candidates: [
          {
            content: {
              parts: [{ text: 'I can help with that. ' }],
            },
          },
        ],
        usageMetadata: {
          promptTokenCount: 20,
          candidatesTokenCount: 5,
        },
      },
      {
        candidates: [
          {
            content: {
              parts: [
                {
                  functionCall: {
                    name: 'searchWeather',
                    args: { location: 'New York', units: 'celsius' },
                  },
                },
              ],
            },
          },
        ],
        usageMetadata: {
          promptTokenCount: 20,
          candidatesTokenCount: 10,
        },
      },
      {
        text: 'The weather is sunny.',
        candidates: [
          {
            content: {
              parts: [{ text: 'The weather is sunny.' }],
            },
          },
        ],
        usageMetadata: {
          promptTokenCount: 20,
          candidatesTokenCount: 15,
        },
      },
    ]

    // Update mock to use function call stream
    ;(client as any).client.models.generateContentStream = mockGenerateContentStream(mockStreamWithFunctions)

    const stream = client.models.generateContentStream({
      model: 'gemini-2.0-flash-001',
      contents: 'What is the weather?',
      posthogDistinctId: 'test-id',
    })

    let accumulatedText = ''
    const functionCalls: any[] = []

    for await (const chunk of stream) {
      if (chunk.text) {
        accumulatedText += chunk.text
      }
      if (chunk.candidates) {
        for (const candidate of chunk.candidates) {
          if (candidate.content?.parts) {
            for (const part of candidate.content.parts) {
              if ('functionCall' in part) {
                functionCalls.push(part.functionCall)
              }
            }
          }
        }
      }
    }

    expect(accumulatedText).toBe('I can help with that. The weather is sunny.')
    expect(functionCalls).toHaveLength(1)
    expect(functionCalls[0]).toEqual({
      name: 'searchWeather',
      args: { location: 'New York', units: 'celsius' },
    })

    // Check PostHog capture
    expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    const { properties } = captureArgs[0]

    expect(properties['$ai_output_choices']).toEqual([
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'I can help with that. The weather is sunny.' },
          {
            type: 'function',
            function: {
              name: 'searchWeather',
              arguments: { location: 'New York', units: 'celsius' },
            },
          },
        ],
      },
    ])
    expect(properties['$ai_input_tokens']).toBe(20)
    expect(properties['$ai_output_tokens']).toBe(15)
  })

  test('streaming with multiple text chunks accumulation', async () => {
    // Mock streaming response with multiple text chunks
    const mockMultipleTextChunks = [
      {
        text: 'The ',
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 1 },
      },
      {
        text: 'quick ',
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2 },
      },
      {
        text: 'brown ',
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 3 },
      },
      {
        text: 'fox.',
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 4 },
      },
    ]

    // Update mock
    ;(client as any).client.models.generateContentStream = mockGenerateContentStream(mockMultipleTextChunks)

    const stream = client.models.generateContentStream({
      model: 'gemini-2.0-flash-001',
      contents: 'Tell me a story',
      posthogDistinctId: 'test-id',
    })

    let accumulatedText = ''
    for await (const chunk of stream) {
      if (chunk.text) {
        accumulatedText += chunk.text
      }
    }

    expect(accumulatedText).toBe('The quick brown fox.')

    // Check PostHog capture for proper text accumulation
    expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    const { properties } = captureArgs[0]

    // Should have a single text item with all accumulated text
    expect(properties['$ai_output_choices']).toEqual([
      {
        role: 'assistant',
        content: [{ type: 'text', text: 'The quick brown fox.' }],
      },
    ])
    expect(properties['$ai_output_tokens']).toBe(4)
  })

  test('captures thought parts as reasoning in the output and in a replayed model turn', async () => {
    mockGeminiResponse = {
      text: 'No, 391 = 17 × 23.',
      candidates: [
        {
          content: {
            role: 'model',
            parts: [{ text: 'Try small primes: 391 / 17 = 23.', thought: true }, { text: 'No, 391 = 17 × 23.' }],
          },
          finishReason: 'STOP',
        },
      ],
      usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 9, thoughtsTokenCount: 30 },
    }
    ;(client as any).client.models.generateContent = vi.fn().mockResolvedValue(mockGeminiResponse)

    await client.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [
        { role: 'user', parts: [{ text: 'Is 91 prime?' }] },
        {
          role: 'model',
          parts: [{ text: '91 = 7 × 13.', thought: true, thoughtSignature: 'c2ln' }, { text: 'No.' }],
        },
        { role: 'user', parts: [{ text: 'Is 391 prime?' }] },
      ],
      config: { thinkingConfig: { includeThoughts: true } },
      posthogDistinctId: 'test-id',
    })

    const { properties } = (mockPostHogClient.capture as vi.Mock).mock.calls[0][0]
    expect(properties['$ai_output_choices']).toEqual([
      {
        role: 'assistant',
        content: [
          { type: 'reasoning', text: 'Try small primes: 391 / 17 = 23.' },
          { type: 'text', text: 'No, 391 = 17 × 23.' },
        ],
      },
    ])
    expect(properties['$ai_input'][1]).toEqual({
      role: 'model',
      content: [
        { type: 'reasoning', text: '91 = 7 × 13.' },
        { type: 'text', text: 'No.' },
      ],
    })
  })

  test('streaming captures thought parts as reasoning', async () => {
    // Like the SDK's text getter, `text` is undefined on chunks that only carry thoughts
    const thoughtChunks = [
      { text: undefined, candidates: [{ content: { role: 'model', parts: [{ text: 'Try 17: ', thought: true }] } }] },
      {
        text: undefined,
        candidates: [{ content: { role: 'model', parts: [{ text: '391 / 17 = 23.', thought: true }] } }],
      },
      {
        text: 'No, 391 = 17 × 23.',
        candidates: [{ content: { role: 'model', parts: [{ text: 'No, 391 = 17 × 23.' }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 9, thoughtsTokenCount: 30 },
      },
    ]
    ;(client as any).client.models.generateContentStream = mockGenerateContentStream(thoughtChunks)

    const stream = client.models.generateContentStream({
      model: 'gemini-2.5-flash',
      contents: 'Is 391 prime?',
      config: { thinkingConfig: { includeThoughts: true } },
      posthogDistinctId: 'test-id',
    })
    for await (const _chunk of stream) {
      // drain
    }

    const { properties } = (mockPostHogClient.capture as vi.Mock).mock.calls[0][0]
    expect(properties['$ai_output_choices']).toEqual([
      {
        role: 'assistant',
        content: [
          { type: 'reasoning', text: 'Try 17: 391 / 17 = 23.' },
          { type: 'text', text: 'No, 391 = 17 × 23.' },
        ],
      },
    ])
    expect(properties['$ai_reasoning_tokens']).toBe(30)
  })

  test('streaming starts the time to first token at the first thought part', async () => {
    let now = 1_000
    const dateNow = vi.spyOn(Date, 'now').mockImplementation(() => now)
    try {
      ;(client as any).client.models.generateContentStream = vi.fn().mockImplementation(() =>
        (async function* () {
          now = 1_200
          yield {
            text: undefined,
            candidates: [{ content: { role: 'model', parts: [{ text: 'Hmm', thought: true }] } }],
          }
          now = 5_000
          yield {
            text: undefined,
            candidates: [{ content: { role: 'model', parts: [{ text: ' more', thought: true }] } }],
          }
          now = 9_000
          yield {
            text: 'Answer',
            candidates: [{ content: { role: 'model', parts: [{ text: 'Answer' }] }, finishReason: 'STOP' }],
          }
        })()
      )
      for await (const _chunk of client.models.generateContentStream({
        model: 'gemini-2.5-flash',
        contents: 'Is 391 prime?',
        config: { thinkingConfig: { includeThoughts: true } },
        posthogDistinctId: 'test-id',
      })) {
        // drain
      }
    } finally {
      dateNow.mockRestore()
    }

    const { properties } = (mockPostHogClient.capture as vi.Mock).mock.calls[0][0]
    expect(properties['$ai_time_to_first_token']).toBe(0.2)
    expect(properties['$ai_latency']).toBe(8)
  })

  test('anonymous user - $process_person_profile set to false', async () => {
    await client.models.generateContent({
      model: 'gemini-2.0-flash-001',
      contents: 'Hello',
      posthogTraceId: 'trace-123',
    })

    expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    const { distinctId, properties } = captureArgs[0]

    expect(distinctId).toBe('trace-123')
    expect(properties['$process_person_profile']).toBe(false)
  })

  test('identified user - $process_person_profile not set', async () => {
    await client.models.generateContent({
      model: 'gemini-2.0-flash-001',
      contents: 'Hello',
      posthogDistinctId: 'user-456',
      posthogTraceId: 'trace-123',
    })

    expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    const { distinctId, properties } = captureArgs[0]

    expect(distinctId).toBe('user-456')
    expect(properties['$process_person_profile']).toBeUndefined()
  })

  test.each(EVENT_OPTION_CASES)(
    'sends posthogOptions on posthog-node $major without handing them to Gemini (personless: $personless)',
    async ({ major, personless }) => {
      asPostHogNodeMajor(mockPostHogClient, major)

      await client.models.generateContent({
        model: 'gemini-2.0-flash-001',
        contents: 'Hello',
        posthogDistinctId: personless ? undefined : 'user-456',
        posthogOptions: USER_EVENT_OPTIONS,
      })

      expect((client as any).client.models.generateContent).toHaveBeenCalledWith({
        model: 'gemini-2.0-flash-001',
        contents: 'Hello',
      })
      const events = capturedEvents(mockPostHogClient)
      expect(events).toHaveLength(1)
      expectUserEventOptions(events[0], major, personless)
    }
  )

  test('systemInstruction parameter as string', async () => {
    await client.models.generateContent({
      model: 'gemini-2.0-flash-001',
      contents: 'What is the weather?',
      config: { systemInstruction: 'You are a helpful weather assistant.' },
      posthogDistinctId: 'test-system-instruction',
    })

    expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    const { distinctId, properties } = captureArgs[0]

    expect(distinctId).toBe('test-system-instruction')
    expect(properties['$ai_input']).toEqual([
      { role: 'system', content: 'You are a helpful weather assistant.' },
      { role: 'user', content: 'What is the weather?' },
    ])
  })

  test('systemInstruction parameter as ContentUnion', async () => {
    await client.models.generateContent({
      model: 'gemini-2.0-flash-001',
      contents: 'What is the capital of France?',
      config: { systemInstruction: { parts: [{ text: 'You are a geography expert.' }] } },
      posthogDistinctId: 'test-systemInstruction',
    })

    expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    const { distinctId, properties } = captureArgs[0]

    expect(distinctId).toBe('test-systemInstruction')
    expect(properties['$ai_input']).toEqual([
      { role: 'system', content: 'You are a geography expert.' },
      { role: 'user', content: 'What is the capital of France?' },
    ])
  })

  test('streaming with systemInstruction parameter', async () => {
    const stream = client.models.generateContentStream({
      model: 'gemini-2.0-flash-001',
      contents: 'Tell me about AI',
      config: { systemInstruction: 'You are an AI expert.' },
      posthogDistinctId: 'test-stream-system',
    })

    for await (const _chunk of stream) {
      // Just consume the stream
    }

    expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    const { distinctId, properties } = captureArgs[0]

    expect(distinctId).toBe('test-stream-system')
    expect(properties['$ai_input']).toEqual([
      { role: 'system', content: 'You are an AI expert.' },
      { role: 'user', content: 'Tell me about AI' },
    ])
  })

  describe('Cache reporting', () => {
    test('declares inclusive cache reporting when cached tokens are present', async () => {
      mockGeminiResponse = {
        text: 'Cached answer',
        candidates: [{ content: { parts: [{ text: 'Cached answer' }] }, finishReason: 'STOP' }],
        usageMetadata: {
          promptTokenCount: 23000,
          candidatesTokenCount: 8,
          cachedContentTokenCount: 25000,
        },
      }
      ;(client as any).client.models.generateContent = vi.fn().mockResolvedValue(mockGeminiResponse)

      await client.models.generateContent({
        model: 'gemini-2.0-flash-001',
        contents: 'Test',
        posthogDistinctId: 'test-id',
      })

      const { properties } = (mockPostHogClient.capture as vi.Mock).mock.calls[0][0]
      expect(properties['$ai_cache_read_input_tokens']).toBe(25000)
      expect(properties['$ai_cache_reporting_exclusive']).toBe(false)
    })

    test('drops the cache reporting flag when the caller overrides token counts', async () => {
      mockGeminiResponse = {
        text: 'Cached answer',
        candidates: [{ content: { parts: [{ text: 'Cached answer' }] }, finishReason: 'STOP' }],
        usageMetadata: {
          promptTokenCount: 23000,
          candidatesTokenCount: 8,
          cachedContentTokenCount: 25000,
        },
      }
      ;(client as any).client.models.generateContent = vi.fn().mockResolvedValue(mockGeminiResponse)

      await client.models.generateContent({
        model: 'gemini-2.0-flash-001',
        contents: 'Test',
        posthogDistinctId: 'test-id',
        posthogProperties: { $ai_input_tokens: 400, $ai_cache_read_input_tokens: 25000 },
      })

      const { properties } = (mockPostHogClient.capture as vi.Mock).mock.calls[0][0]
      expect(properties['$ai_tokens_source']).toBe('passthrough')
      expect(properties['$ai_input_tokens']).toBe(400)
      expect(properties).not.toHaveProperty('$ai_cache_reporting_exclusive')
    })

    test('keeps an explicit cache reporting flag from the caller', async () => {
      mockGeminiResponse = {
        text: 'Cached answer',
        candidates: [{ content: { parts: [{ text: 'Cached answer' }] }, finishReason: 'STOP' }],
        usageMetadata: {
          promptTokenCount: 23000,
          candidatesTokenCount: 8,
          cachedContentTokenCount: 25000,
        },
      }
      ;(client as any).client.models.generateContent = vi.fn().mockResolvedValue(mockGeminiResponse)

      await client.models.generateContent({
        model: 'gemini-2.0-flash-001',
        contents: 'Test',
        posthogDistinctId: 'test-id',
        posthogProperties: {
          $ai_input_tokens: 400,
          $ai_cache_read_input_tokens: 25000,
          $ai_cache_reporting_exclusive: true,
        },
      })

      const { properties } = (mockPostHogClient.capture as vi.Mock).mock.calls[0][0]
      expect(properties['$ai_cache_reporting_exclusive']).toBe(true)
    })

    test('omits the cache reporting flag when no tokens were cached', async () => {
      ;(client as any).client.models.generateContent = vi.fn().mockResolvedValue(mockGeminiResponse)

      await client.models.generateContent({
        model: 'gemini-2.0-flash-001',
        contents: 'Test',
        posthogDistinctId: 'test-id',
      })

      const { properties } = (mockPostHogClient.capture as vi.Mock).mock.calls[0][0]
      expect(properties).not.toHaveProperty('$ai_cache_reporting_exclusive')
    })
  })

  describe('Web Search Tracking', () => {
    test('should detect grounding metadata (binary detection)', async () => {
      mockGeminiResponse = {
        text: 'Based on search results, here is what I found.',
        candidates: [
          {
            content: {
              parts: [{ text: 'Based on search results, here is what I found.' }],
              role: 'model',
            },
            finishReason: 'STOP',
            index: 0,
            safetyRatings: [],
            groundingMetadata: {
              webSearchQueries: ['PostHog features'],
              groundingChunks: [
                {
                  web: {
                    uri: 'https://posthog.com',
                    title: 'PostHog',
                  },
                },
              ],
            },
          },
        ],
        usageMetadata: {
          promptTokenCount: 25,
          candidatesTokenCount: 18,
          totalTokenCount: 43,
        },
      } as any

      // Update the mock to use the new response
      ;(client as any).client.models.generateContent = vi.fn().mockResolvedValue(mockGeminiResponse)

      await client.models.generateContent({
        model: 'gemini-2.0-flash-001',
        contents: 'What is PostHog?',
        posthogDistinctId: 'test-user',
      })

      const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
      const { properties } = captureArgs[0]

      // Gemini uses binary detection (1 or 0)
      expect(properties['$ai_web_search_count']).toBe(1)
    })

    test('should detect grounding in streaming', async () => {
      // Create mock stream with grounding metadata
      mockGeminiStreamResponse = [
        {
          text: 'Search result',
          candidates: [
            {
              content: {
                parts: [{ text: 'Search result' }],
                role: 'model',
              },
              groundingMetadata: {
                groundingChunks: [
                  {
                    web: {
                      uri: 'https://example.com',
                      title: 'Example',
                    },
                  },
                ],
              },
            },
          ],
          usageMetadata: {
            promptTokenCount: 20,
            candidatesTokenCount: 10,
            totalTokenCount: 30,
          },
        },
      ] as any

      // Re-mock the generateContentStream method with new chunks
      ;(client as any).client.models.generateContentStream = mockGenerateContentStream(mockGeminiStreamResponse)

      const stream = client.models.generateContentStream({
        model: 'gemini-2.0-flash-001',
        contents: 'Search query',
        posthogDistinctId: 'test-user',
      })

      for await (const _chunk of stream) {
        // Just consume
      }

      const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
      const { properties } = captureArgs[0]

      expect(properties['$ai_web_search_count']).toBe(1)
    })

    test('should return 0 for empty grounding metadata', async () => {
      mockGeminiResponse = {
        text: 'Regular response',
        candidates: [
          {
            content: {
              parts: [{ text: 'Regular response' }],
              role: 'model',
            },
            finishReason: 'STOP',
            index: 0,
            safetyRatings: [],
            groundingMetadata: null, // Explicitly null
          },
        ],
        usageMetadata: {
          promptTokenCount: 15,
          candidatesTokenCount: 8,
          totalTokenCount: 23,
        },
      } as any

      await client.models.generateContent({
        model: 'gemini-2.0-flash-001',
        contents: 'Hello',
        posthogDistinctId: 'test-user',
      })

      const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
      const { properties } = captureArgs[0]

      // Should not include web search count when grounding not present
      expect(properties['$ai_web_search_count']).toBeUndefined()
    })

    test('should return 0 for empty grounding arrays', async () => {
      mockGeminiResponse = {
        text: 'Regular response',
        candidates: [
          {
            content: {
              parts: [{ text: 'Regular response' }],
              role: 'model',
            },
            finishReason: 'STOP',
            index: 0,
            safetyRatings: [],
            groundingMetadata: {
              webSearchQueries: [], // Empty array
              groundingChunks: [], // Empty array
            },
          },
        ],
        usageMetadata: {
          promptTokenCount: 12,
          candidatesTokenCount: 6,
          totalTokenCount: 18,
        },
      } as any

      await client.models.generateContent({
        model: 'gemini-2.0-flash-001',
        contents: 'Test',
        posthogDistinctId: 'test-user',
      })

      const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
      const { properties } = captureArgs[0]

      // Empty arrays should not trigger web search count
      expect(properties['$ai_web_search_count']).toBeUndefined()
    })

    test('should return 0 for empty grounding metadata object', async () => {
      mockGeminiResponse = {
        text: 'Hello! How can I help you today?',
        candidates: [
          {
            content: {
              parts: [{ text: 'Hello! How can I help you today?' }],
              role: 'model',
            },
            finishReason: 'STOP',
            groundingMetadata: {}, // Empty object - this was the bug!
            index: 0,
          },
        ],
        usageMetadata: {
          promptTokenCount: 2,
          candidatesTokenCount: 9,
          totalTokenCount: 43,
        },
      } as any

      await client.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: 'hi',
        posthogDistinctId: 'test-user',
      })

      const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
      const { properties } = captureArgs[0]

      // Empty groundingMetadata object should not trigger web search count
      expect(properties['$ai_web_search_count']).toBeUndefined()
    })

    test('should detect google_search function call', async () => {
      mockGeminiResponse = {
        text: '',
        candidates: [
          {
            content: {
              parts: [
                {
                  functionCall: {
                    name: 'google_search',
                    args: { query: 'PostHog documentation' },
                  },
                },
              ],
              role: 'model',
            },
            finishReason: 'STOP',
            index: 0,
            safetyRatings: [],
          },
        ],
        usageMetadata: {
          promptTokenCount: 30,
          candidatesTokenCount: 15,
          totalTokenCount: 45,
        },
      } as any

      // Update the mock to use the new response
      ;(client as any).client.models.generateContent = vi.fn().mockResolvedValue(mockGeminiResponse)

      await client.models.generateContent({
        model: 'gemini-2.0-flash-001',
        contents: 'Search for PostHog',
        posthogDistinctId: 'test-user',
      })

      const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
      const { properties } = captureArgs[0]

      // Function call with google_search should trigger web search count
      expect(properties['$ai_web_search_count']).toBe(1)
    })
  })

  describe('TTS Support', () => {
    test('should support responseModalities and speechConfig in config', async () => {
      mockGeminiResponse = {
        candidates: [
          {
            content: {
              parts: [
                {
                  inlineData: {
                    mimeType: 'audio/wav',
                    data: Buffer.from('fake audio data').toString('base64'),
                  },
                },
              ],
              role: 'model',
            },
            finishReason: 'STOP',
            index: 0,
            safetyRatings: [],
          },
        ],
        usageMetadata: {
          promptTokenCount: 10,
          candidatesTokenCount: 0,
          totalTokenCount: 10,
        },
      } as any
      ;(client as any).client.models.generateContent = vi.fn().mockResolvedValue(mockGeminiResponse)

      await client.models.generateContent({
        model: 'gemini-2.5-flash-preview-tts',
        contents: [{ role: 'user', parts: [{ text: 'Say hello' }] }],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: 'Kore',
              },
            },
          },
        },
        posthogDistinctId: 'test-tts-user',
      })

      expect(mockPostHogClient.capture).toHaveBeenCalled()
      const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
      const { distinctId, properties } = captureArgs[0]

      expect(distinctId).toBe('test-tts-user')
      expect(properties['$ai_model']).toBe('gemini-2.5-flash-preview-tts')
      expect(properties['$ai_input']).toEqual([{ role: 'user', content: [{ type: 'text', text: 'Say hello' }] }])

      const generateContentCall = ((client as any).client.models.generateContent as vi.Mock).mock.calls[0][0]
      expect(generateContentCall.config.responseModalities).toEqual(['AUDIO'])
      expect(generateContentCall.config.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe('Kore')
    })
  })

  describe('embedContent', () => {
    const mockEmbedResponse = {
      embeddings: [{ values: [0.1, 0.2, 0.3], statistics: null }],
    }

    const mockEmbedResponseWithStats = {
      embeddings: [
        { values: [0.1, 0.2, 0.3], statistics: { tokenCount: 5 } },
        { values: [0.4, 0.5, 0.6], statistics: { tokenCount: 8 } },
      ],
    }

    test('basic embedding', async () => {
      ;(client as any).client.models.embedContent = vi.fn().mockResolvedValue(mockEmbedResponse)

      const response = await client.models.embedContent({
        model: 'gemini-embedding-001',
        contents: 'Hello world',
        posthogDistinctId: 'test-id',
        posthogProperties: { foo: 'bar' },
      })

      expect(response).toEqual(mockEmbedResponse)
      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)

      const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
      const { distinctId, event, properties } = captureArgs[0]

      expect(distinctId).toBe('test-id')
      expect(event).toBe('$ai_embedding')
      expect(properties['$ai_provider']).toBe('gemini')
      expect(properties['$ai_model']).toBe('gemini-embedding-001')
      expect(properties['$ai_input']).toBe('Hello world')
      expect(properties['$ai_output_choices']).toBeNull()
      expect(properties['$ai_http_status']).toBe(200)
      expect(properties['$ai_latency']).toBeGreaterThanOrEqual(0)
      expect(properties['$ai_trace_id']).toBeDefined()
      expect(properties['$ai_base_url']).toBe('https://generativelanguage.googleapis.com')
      expect(properties['foo']).toBe('bar')

      const embedCall = ((client as any).client.models.embedContent as vi.Mock).mock.calls[0][0]
      expect(embedCall.model).toBe('gemini-embedding-001')
      expect(embedCall.contents).toBe('Hello world')
    })

    test('extracts token counts from Vertex AI statistics', async () => {
      ;(client as any).client.models.embedContent = vi.fn().mockResolvedValue(mockEmbedResponseWithStats)

      await client.models.embedContent({
        model: 'gemini-embedding-001',
        contents: ['Hello', 'World'],
        posthogDistinctId: 'test-id',
      })

      const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
      expect(captureArgs[0].properties['$ai_input_tokens']).toBe(13) // 5 + 8
    })

    test('returns 0 tokens when no statistics available', async () => {
      ;(client as any).client.models.embedContent = vi.fn().mockResolvedValue(mockEmbedResponse)

      await client.models.embedContent({
        model: 'gemini-embedding-001',
        contents: 'Hello',
        posthogDistinctId: 'test-id',
      })

      const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
      expect(captureArgs[0].properties['$ai_input_tokens']).toBe(0)
    })

    test('privacy mode redacts input', async () => {
      ;(client as any).client.models.embedContent = vi.fn().mockResolvedValue(mockEmbedResponse)

      await client.models.embedContent({
        model: 'gemini-embedding-001',
        contents: 'Secret text',
        posthogDistinctId: 'test-id',
        posthogPrivacyMode: true,
      })

      const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
      expect(captureArgs[0].properties['$ai_input']).toBeNull()
    })

    test('error handling captures event and rethrows', async () => {
      const mockError = new Error('API error')
      ;(client as any).client.models.embedContent = vi.fn().mockRejectedValue(mockError)

      await expect(
        client.models.embedContent({
          model: 'gemini-embedding-001',
          contents: 'Hello',
          posthogDistinctId: 'test-id',
        })
      ).rejects.toThrow()

      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
      const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
      expect(captureArgs[0].event).toBe('$ai_embedding')
      expect(captureArgs[0].properties['$ai_is_error']).toBe(true)
      expect(captureArgs[0].properties['$ai_input_tokens']).toBeUndefined()
    })

    test('passes config through to underlying call', async () => {
      ;(client as any).client.models.embedContent = vi.fn().mockResolvedValue(mockEmbedResponse)

      await client.models.embedContent({
        model: 'gemini-embedding-001',
        contents: 'Hello',
        posthogDistinctId: 'test-id',
        config: { outputDimensionality: 64 },
      })

      const embedCall = ((client as any).client.models.embedContent as vi.Mock).mock.calls[0][0]
      expect(embedCall.config).toEqual({ outputDimensionality: 64 })
    })

    test('no distinct id sets $process_person_profile to false', async () => {
      ;(client as any).client.models.embedContent = vi.fn().mockResolvedValue(mockEmbedResponse)

      await client.models.embedContent({
        model: 'gemini-embedding-001',
        contents: 'Hello',
      })

      const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
      expect(captureArgs[0].properties['$process_person_profile']).toBe(false)
      // distinctId should fall back to traceId
      expect(captureArgs[0].distinctId).toBe(captureArgs[0].properties['$ai_trace_id'])
    })
  })

  test('bounds the combined functionResponse response and parts while preserving the provider request', async () => {
    const response = { summary: 'small response' }
    const parts = Array.from({ length: 100 }, () => ({ text: '!'.repeat(100) }))
    const functionResponse = { id: 'combined_call', name: 'lookup', response, parts }
    const contents = [{ role: 'user', parts: [{ functionResponse }] }]
    await client.models.generateContent({ model: 'gemini-synthetic', contents: contents as any })
    const input = (mockPostHogClient.capture as vi.Mock).mock.calls[0][0].properties.$ai_input
    const combined = JSON.stringify({ response, parts })
    expect(input[0].content[0]).toEqual({
      type: 'tool_result',
      tool_use_id: 'combined_call',
      content: combined.slice(0, 5000) + '... [truncated]',
    })
    expect((client as any).client.models.generateContent).toHaveBeenCalledWith({ model: 'gemini-synthetic', contents })
    expect(functionResponse.parts).toBe(parts)
    expect(functionResponse.response).toBe(response)
  })

  test.each(['single content', 'single part', 'part array'])(
    'preserves binary redaction and tool-result policy for %s input',
    async (shape) => {
      const response = { body: '!'.repeat(6000), summary: 'later field' }
      const part = { functionResponse: { id: 'fallback_call', name: 'lookup', response } }
      const contents =
        shape === 'single content' ? { role: 'user', parts: [part] } : shape === 'single part' ? part : [part]
      await client.models.generateContent({ model: 'gemini-synthetic', contents: contents as any })
      const input = (mockPostHogClient.capture as vi.Mock).mock.calls[0][0].properties.$ai_input
      expect(input[0].role).toBe('user')
      expect(typeof input[0].content).toBe('string')
      const parsed = JSON.parse(input[0].content)
      const result = shape === 'single content' ? parsed.parts[0].functionResponse : parsed.functionResponse
      expect(result).toEqual({
        id: 'fallback_call',
        name: 'lookup',
        response: JSON.stringify(response).slice(0, 5000) + '... [truncated]',
      })
      expect(response.body.length).toBe(6000)
    }
  )

  test.each(['single content', 'single part', 'part array'])(
    'redacts short MIME-qualified binary in serialized %s input',
    async (shape) => {
      const part = { inlineData: { mimeType: 'image/png', data: 'U0hPUlQ=' } }
      const contents =
        shape === 'single content' ? { role: 'user', parts: [part] } : shape === 'single part' ? part : [part]
      await client.models.generateContent({ model: 'gemini-synthetic', contents: contents as any })
      const input = (mockPostHogClient.capture as vi.Mock).mock.calls[0][0].properties.$ai_input
      const parsed = JSON.parse(input[0].content)
      const capturedPart = shape === 'single content' ? parsed.parts[0] : parsed
      expect(capturedPart.inlineData).toEqual({ mimeType: 'image/png', data: '[base64 image/png redacted]' })
      expect(part.inlineData.data).toBe('U0hPUlQ=')
    }
  )
})
