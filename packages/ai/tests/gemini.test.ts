import { GoogleGenAI } from '@google/genai'
import { PostHog } from 'posthog-node'
import PostHogGemini, { WrappedModels, wrapGoogleGenAI } from '../src/gemini'
import { resetDeprecationWarnings } from '../src/deprecation'
import { isInstrumented } from '../src/instrument'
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

const genai = vi.hoisted(() => ({ lastClient: undefined as any }))

vi.mock('@google/genai', () => {
  class MockGoogleGenAI {
    models: any
    apiClient = { clientOptions: { httpOptions: {} } }
    constructor() {
      this.models = {
        generateContent: vi.fn(),
        generateContentStream: vi.fn(),
        embedContent: vi.fn(),
      }
      genai.lastClient = this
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

const ENTRIES = ['class', 'wrap'] as const

const createClient = (entry: (typeof ENTRIES)[number], posthog: PostHog, options: Record<string, unknown> = {}) => {
  if (entry === 'class') {
    const client: any = new PostHogGemini({ apiKey: 'test-api-key', ...options, posthog })
    return { client, raw: genai.lastClient }
  }
  const raw: any = new GoogleGenAI({ apiKey: 'test-api-key', ...options })
  return { client: wrapGoogleGenAI(raw, { posthog }) as any, raw }
}

describe.each(ENTRIES)('PostHogGemini (%s entry)', (entry) => {
  let mockPostHogClient: PostHog
  let client: any
  let raw: any

  async function* streamChunks(params: any): AsyncGenerator<any> {
    if (entry === 'class') {
      yield* client.models.generateContentStream(params)
    } else {
      yield* await client.models.generateContentStream(params)
    }
  }

  beforeEach(() => {
    vi.clearAllMocks()

    // Reset the default mocks
    mockPostHogClient = new (PostHog as any)()
    ;({ client, raw } = createClient(entry, mockPostHogClient))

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
    raw.models.generateContent = vi.fn().mockResolvedValue(mockGeminiResponse)

    // Mock the generateContentStream method
    raw.models.generateContentStream = mockGenerateContentStream(mockGeminiStreamResponse)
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
    raw.models.generateContent = vi.fn().mockResolvedValue(mockGeminiResponse)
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
    expect(raw.models.generateContent).toHaveBeenCalledWith(request)
    const properties = (mockPostHogClient.capture as vi.Mock).mock.calls[0][0].properties
    expect(JSON.stringify(properties['$ai_input'])).not.toContain(binary)
    expect(JSON.stringify(properties['$ai_output_choices'])).not.toContain(binary)
    expect(JSON.stringify(properties)).toContain('[base64 audio/wav redacted]')
    expect(JSON.stringify(properties)).toContain('[base64 image/png redacted]')
  })

  test('streaming content generation', async () => {
    const stream = streamChunks({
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
    const stream = streamChunks({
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
    raw.models.generateContent = vi.fn().mockRejectedValue(providerError)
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
    raw.models.generateContent = vi.fn().mockResolvedValue({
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
    raw.models.generateContentStream = mockGenerateContentStream([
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

    const stream = streamChunks({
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
    raw.models.generateContent = vi.fn().mockResolvedValue({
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
    raw.models.generateContent = vi.fn().mockResolvedValue({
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
    raw.models.generateContentStream = mockGenerateContentStream([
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
    raw.models.generateContent = vi.fn().mockResolvedValue({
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
    raw.models.generateContent = vi.fn().mockResolvedValue({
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
    raw.models.generateContent = vi.fn().mockResolvedValue({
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
    raw.models.generateContentStream = vi.fn().mockImplementation(() => {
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
      raw.models.generateContentStream = mockGenerateContentStream(chunks)
      for await (const _chunk of streamChunks({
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
        raw.models.generateContentStream = vi.fn().mockImplementation(() =>
          (async function* () {
            now = 1_500
            yield imageChunk('A'.repeat(2000))
            now = 3_000
            yield textChunk('caption')
            yield finalChunk
          })()
        )
        for await (const _chunk of streamChunks({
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

  describe('file, code execution and server-side tool parts', () => {
    const dataUrl = `data:image/png;base64,${'A'.repeat(2000)}`
    const partCases = [
      {
        name: 'a video file',
        part: { fileData: { fileUri: 'https://files.example/abc', mimeType: 'video/mp4' } },
        block: { type: 'video', file_data: { file_uri: 'https://files.example/abc', mime_type: 'video/mp4' } },
      },
      {
        name: 'an audio file',
        part: { fileData: { fileUri: 'https://files.example/abc', mimeType: 'audio/mp3' } },
        block: { type: 'audio', file_data: { file_uri: 'https://files.example/abc', mime_type: 'audio/mp3' } },
      },
      {
        name: 'an image file with an uppercase MIME type',
        part: { fileData: { fileUri: 'https://files.example/abc', mimeType: 'IMAGE/PNG' } },
        block: { type: 'image', file_data: { file_uri: 'https://files.example/abc', mime_type: 'IMAGE/PNG' } },
      },
      {
        name: 'a file with a non-string MIME type',
        part: { fileData: { fileUri: 'https://files.example/abc', mimeType: 123 } },
        block: { type: 'file', file_data: { file_uri: 'https://files.example/abc', mime_type: 123 } },
      },
      {
        name: 'a named PDF file',
        part: { fileData: { fileUri: 'gs://bucket/report.pdf', mimeType: 'application/pdf', displayName: 'report' } },
        block: {
          type: 'file',
          file_data: { file_uri: 'gs://bucket/report.pdf', mime_type: 'application/pdf', display_name: 'report' },
        },
      },
      {
        name: 'a file without a MIME type',
        part: { fileData: { fileUri: 'https://www.youtube.com/watch?v=abc' } },
        block: { type: 'file', file_data: { file_uri: 'https://www.youtube.com/watch?v=abc' } },
      },
      {
        name: 'executable code',
        part: { executableCode: { id: 'code_1', language: 'PYTHON', code: 'print(1 + 1)' } },
        block: {
          type: 'executable_code',
          executable_code: { id: 'code_1', language: 'PYTHON', code: 'print(1 + 1)' },
        },
      },
      {
        name: 'a code execution result',
        part: { codeExecutionResult: { id: 'code_1', outcome: 'OUTCOME_OK', output: '2\n' } },
        block: {
          type: 'code_execution_result',
          code_execution_result: { id: 'code_1', outcome: 'OUTCOME_OK', output: '2\n' },
        },
      },
      {
        name: 'a server-side tool call',
        part: { toolCall: { id: 'tool_1', toolType: 'GOOGLE_SEARCH_WEB', args: { maxResults: 3 } } },
        block: {
          type: 'tool_call',
          tool_call: { id: 'tool_1', tool_type: 'GOOGLE_SEARCH_WEB', args: { maxResults: 3 } },
        },
      },
      {
        name: 'a server-side tool response',
        part: { toolResponse: { id: 'tool_1', toolType: 'GOOGLE_SEARCH_WEB', response: { pageTitle: 'PostHog' } } },
        block: {
          type: 'tool_response',
          tool_response: { id: 'tool_1', tool_type: 'GOOGLE_SEARCH_WEB', response: { pageTitle: 'PostHog' } },
        },
      },
      {
        name: 'a server-side tool call with only a type',
        part: { toolCall: { toolType: 'URL_CONTEXT' } },
        block: { type: 'tool_call', tool_call: { tool_type: 'URL_CONTEXT' } },
      },
      {
        name: 'a server-side tool response with only a type',
        part: { toolResponse: { toolType: 'URL_CONTEXT' } },
        block: { type: 'tool_response', tool_response: { tool_type: 'URL_CONTEXT' } },
      },
      {
        name: 'executable code next to undefined part kinds',
        part: {
          inlineData: undefined,
          functionCall: undefined,
          functionResponse: undefined,
          executableCode: { language: 'PYTHON', code: 'print(2)' },
        },
        block: { type: 'executable_code', executable_code: { language: 'PYTHON', code: 'print(2)' } },
      },
    ]

    const captureParts = async (method: 'generateContent' | 'generateContentStream', parts: any[], options = {}) => {
      const response = { candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }], usageMetadata: {} }
      raw.models.generateContent = vi.fn().mockResolvedValue(response)
      raw.models.generateContentStream = mockGenerateContentStream([response])
      const params = {
        model: 'gemini-2.5-flash',
        contents: [{ role: 'user', parts }],
        posthogDistinctId: 'test-id',
        ...options,
      } as any
      if (method === 'generateContent') {
        await client.models.generateContent(params)
      } else {
        for await (const _chunk of streamChunks(params)) {
          // consume
        }
      }
      return (mockPostHogClient.capture as vi.Mock).mock.calls[0][0].properties
    }

    describe.each(['generateContent', 'generateContentStream'] as const)('%s', (method) => {
      test.each(partCases)('captures $name in the input and the output', async ({ part, block }) => {
        const original = structuredClone(part)
        const properties = await captureParts(method, [part])

        expect(properties['$ai_input']).toStrictEqual([{ role: 'user', content: [block] }])
        expect(properties['$ai_output_choices']).toStrictEqual([{ role: 'assistant', content: [block] }])
        expect(part).toEqual(original)
      })

      test('redacts base64 media in code output unless full capture is on', async () => {
        const parts = [{ codeExecutionResult: { outcome: 'OUTCOME_OK', output: dataUrl } }]
        const redacted = await captureParts(method, parts)
        expect(JSON.stringify(redacted)).not.toContain(dataUrl)
        expect(JSON.stringify(redacted['$ai_output_choices'])).toContain('[base64 image/png redacted]')

        ;(mockPostHogClient.capture as vi.Mock).mockClear()
        ;(mockPostHogClient as PostHog & { enableFullAiCapture?: boolean }).enableFullAiCapture = true
        const full = await captureParts(method, parts)
        expect(full['$ai_input'][0].content[0].code_execution_result.output).toBe(dataUrl)
        expect(full['$ai_output_choices'][0].content[0].code_execution_result.output).toBe(dataUrl)
      })

      test('captures none of the parts in privacy mode', async () => {
        const properties = await captureParts(
          method,
          partCases.map(({ part }) => part),
          { posthogPrivacyMode: true }
        )
        expect(properties['$ai_input']).toBeNull()
        expect(properties['$ai_output_choices']).toBeNull()
      })
    })

    describe('streamed part order', () => {
      const code = { executableCode: { language: 'PYTHON', code: 'print(2+2)' } }
      const result = { codeExecutionResult: { outcome: 'OUTCOME_OK', output: '4\n' } }
      const codeBlock = { type: 'executable_code', executable_code: code.executableCode }
      const resultBlock = { type: 'code_execution_result', code_execution_result: result.codeExecutionResult }

      test.each([
        {
          name: 'text around code execution in separate chunks',
          chunks: [
            [{ text: 'Compu' }],
            [{ text: 'ting...' }],
            [code],
            [result],
            [{ text: 'Answer ' }],
            [{ text: 'is 4.' }],
          ],
          content: [
            { type: 'text', text: 'Computing...' },
            codeBlock,
            resultBlock,
            { type: 'text', text: 'Answer is 4.' },
          ],
        },
        {
          name: 'text after code in one chunk',
          chunks: [[code, result, { text: 'Answer is 4.' }]],
          content: [codeBlock, resultBlock, { type: 'text', text: 'Answer is 4.' }],
        },
        {
          name: 'thoughts around code and text',
          chunks: [
            [{ text: 'Run it.', thought: true }, code],
            [result, { text: 'Check.', thought: true }, { text: '4' }],
          ],
          content: [
            { type: 'reasoning', text: 'Run it.' },
            codeBlock,
            resultBlock,
            { type: 'reasoning', text: 'Check.' },
            { type: 'text', text: '4' },
          ],
        },
      ])('keeps $name in order', async ({ chunks, content }) => {
        raw.models.generateContentStream = mockGenerateContentStream(
          chunks.map((parts) => ({ candidates: [{ content: { role: 'model', parts } }] }))
        )
        for await (const _chunk of streamChunks({
          model: 'gemini-2.5-flash',
          contents: 'What is 2+2?',
          posthogDistinctId: 'test-id',
        })) {
          // consume
        }
        const { properties } = (mockPostHogClient.capture as vi.Mock).mock.calls[0][0]
        expect(properties['$ai_output_choices']).toEqual([{ role: 'assistant', content }])
      })
    })

    test('a stream that only runs code has a time to first token', async () => {
      const properties = await captureParts('generateContentStream', [{ executableCode: { code: 'print(2)' } }])
      expect(typeof properties['$ai_time_to_first_token']).toBe('number')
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
      raw.models.generateContentStream = mockGenerateContentStream(chunks)
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        for await (const _chunk of streamChunks({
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
    raw.models.generateContent = vi.fn().mockResolvedValue({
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
    raw.models.generateContent = vi.fn().mockResolvedValue({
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
    raw.models.generateContent = vi.fn().mockRejectedValue(error)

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
          for await (const _chunk of streamChunks(params)) {
            // Consume the stream so its generation event is captured.
          }
        }

        expect(raw.models[method]).toHaveBeenCalledWith({ model: params.model, contents })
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
          for await (const _chunk of streamChunks(params)) {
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
          for await (const _chunk of streamChunks(params)) {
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
          for await (const _chunk of streamChunks(params)) {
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
          for await (const _chunk of streamChunks(params)) {
            // Consume the stream so its generation event is captured.
          }
        }

        expect(raw.models[method]).toHaveBeenCalledWith({ model: params.model, contents })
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
        for await (const _chunk of streamChunks(params)) {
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
    const { client: vertexClient } = createClient(entry, mockPostHogClient, {
      vertexai: true,
      project: 'test-project',
      location: 'us-central1',
    })

    expect(isInstrumented(vertexClient)).toBe(true)
    expect(vertexClient.models).toBeDefined()
  })

  test('generateContentStream keeps the stream shape of the entry', async () => {
    const result = client.models.generateContentStream({ model: 'gemini-2.0-flash-001', contents: 'Hello' })

    if (entry === 'class') {
      expect(result).not.toBeInstanceOf(Promise)
      expect(typeof result[Symbol.asyncIterator]).toBe('function')
    } else {
      expect(result).toBeInstanceOf(Promise)
      expect(typeof (await result)[Symbol.asyncIterator]).toBe('function')
    }
  })

  test('streaming tracks time to first token', async () => {
    const stream = streamChunks({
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
    raw.models.generateContentStream = mockGenerateContentStream(mockStreamWithFunctions)

    const stream = streamChunks({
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
          { type: 'text', text: 'I can help with that. ' },
          {
            type: 'function',
            function: {
              name: 'searchWeather',
              arguments: { location: 'New York', units: 'celsius' },
            },
          },
          { type: 'text', text: 'The weather is sunny.' },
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
    raw.models.generateContentStream = mockGenerateContentStream(mockMultipleTextChunks)

    const stream = streamChunks({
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
    raw.models.generateContent = vi.fn().mockResolvedValue(mockGeminiResponse)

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
    raw.models.generateContentStream = mockGenerateContentStream(thoughtChunks)

    const stream = streamChunks({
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
      raw.models.generateContentStream = vi.fn().mockImplementation(() =>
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
      for await (const _chunk of streamChunks({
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

      expect(raw.models.generateContent).toHaveBeenCalledWith({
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

  test.each([
    {
      shape: 'a Content with several parts',
      systemInstruction: { parts: [{ text: 'You are a geography expert. ' }, { text: 'Answer in French.' }] },
    },
    {
      shape: 'an array of parts',
      systemInstruction: [{ text: 'You are a geography expert. ' }, { text: 'Answer in French.' }],
    },
    {
      shape: 'an array of strings and parts',
      systemInstruction: ['You are a geography expert. ', { text: 'Answer in French.' }],
    },
  ])('captures every part of a systemInstruction given as $shape', async ({ systemInstruction }) => {
    await client.models.generateContent({
      model: 'gemini-2.0-flash-001',
      contents: 'What is the capital of France?',
      config: { systemInstruction },
      posthogDistinctId: 'test-system-instruction-parts',
    })

    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    expect(captureArgs[0].properties['$ai_input']).toEqual([
      { role: 'system', content: 'You are a geography expert. Answer in French.' },
      { role: 'user', content: 'What is the capital of France?' },
    ])
  })

  test.each([
    {
      shape: 'a leading empty text part',
      systemInstruction: { parts: [{ text: '' }, { text: 'Answer in French.' }] },
      expectedSystem: 'Answer in French.',
    },
    {
      shape: 'mixed inlineData and text parts',
      systemInstruction: {
        parts: [
          { inlineData: { mimeType: 'image/png', data: 'iVBORw0KGgo=' } },
          { text: 'First. ' },
          { text: 'Second.' },
        ],
      },
      expectedSystem: 'First. Second.',
    },
  ])('extracts text parts from a systemInstruction with $shape', async ({ systemInstruction, expectedSystem }) => {
    await client.models.generateContent({
      model: 'gemini-2.0-flash-001',
      contents: 'What is the capital of France?',
      config: { systemInstruction },
      posthogDistinctId: 'test-system-instruction-boundaries',
    })

    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    expect(captureArgs[0].properties['$ai_input']).toEqual([
      { role: 'system', content: expectedSystem },
      { role: 'user', content: 'What is the capital of France?' },
    ])
  })

  test.each([
    { shape: 'empty parts', systemInstruction: { parts: [] } },
    {
      shape: 'non-text-only parts',
      systemInstruction: { parts: [{ inlineData: { mimeType: 'image/png', data: 'iVBORw0KGgo=' } }] },
    },
  ])('omits system message when systemInstruction has $shape', async ({ systemInstruction }) => {
    await client.models.generateContent({
      model: 'gemini-2.0-flash-001',
      contents: 'What is the capital of France?',
      config: { systemInstruction },
      posthogDistinctId: 'test-system-instruction-empty',
    })

    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    expect(captureArgs[0].properties['$ai_input']).toEqual([
      { role: 'user', content: 'What is the capital of France?' },
    ])
  })

  test('streaming with systemInstruction parameter', async () => {
    const stream = streamChunks({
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
      raw.models.generateContent = vi.fn().mockResolvedValue(mockGeminiResponse)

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
      raw.models.generateContent = vi.fn().mockResolvedValue(mockGeminiResponse)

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
      raw.models.generateContent = vi.fn().mockResolvedValue(mockGeminiResponse)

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
      raw.models.generateContent = vi.fn().mockResolvedValue(mockGeminiResponse)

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
      raw.models.generateContent = vi.fn().mockResolvedValue(mockGeminiResponse)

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
      raw.models.generateContentStream = mockGenerateContentStream(mockGeminiStreamResponse)

      const stream = streamChunks({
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
      raw.models.generateContent = vi.fn().mockResolvedValue(mockGeminiResponse)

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
      raw.models.generateContent = vi.fn().mockResolvedValue(mockGeminiResponse)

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

      const generateContentCall = (raw.models.generateContent as vi.Mock).mock.calls[0][0]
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
      raw.models.embedContent = vi.fn().mockResolvedValue(mockEmbedResponse)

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

      const embedCall = (raw.models.embedContent as vi.Mock).mock.calls[0][0]
      expect(embedCall.model).toBe('gemini-embedding-001')
      expect(embedCall.contents).toBe('Hello world')
    })

    test('extracts token counts from Vertex AI statistics', async () => {
      raw.models.embedContent = vi.fn().mockResolvedValue(mockEmbedResponseWithStats)

      await client.models.embedContent({
        model: 'gemini-embedding-001',
        contents: ['Hello', 'World'],
        posthogDistinctId: 'test-id',
      })

      const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
      expect(captureArgs[0].properties['$ai_input_tokens']).toBe(13) // 5 + 8
    })

    test('returns 0 tokens when no statistics available', async () => {
      raw.models.embedContent = vi.fn().mockResolvedValue(mockEmbedResponse)

      await client.models.embedContent({
        model: 'gemini-embedding-001',
        contents: 'Hello',
        posthogDistinctId: 'test-id',
      })

      const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
      expect(captureArgs[0].properties['$ai_input_tokens']).toBe(0)
    })

    test('privacy mode redacts input', async () => {
      raw.models.embedContent = vi.fn().mockResolvedValue(mockEmbedResponse)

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
      raw.models.embedContent = vi.fn().mockRejectedValue(mockError)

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
      raw.models.embedContent = vi.fn().mockResolvedValue(mockEmbedResponse)

      await client.models.embedContent({
        model: 'gemini-embedding-001',
        contents: 'Hello',
        posthogDistinctId: 'test-id',
        config: { outputDimensionality: 64 },
      })

      const embedCall = (raw.models.embedContent as vi.Mock).mock.calls[0][0]
      expect(embedCall.config).toEqual({ outputDimensionality: 64 })
    })

    test('no distinct id sets $process_person_profile to false', async () => {
      raw.models.embedContent = vi.fn().mockResolvedValue(mockEmbedResponse)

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
    expect(raw.models.generateContent).toHaveBeenCalledWith({ model: 'gemini-synthetic', contents })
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

describe('PostHogGemini - wrapGoogleGenAI', () => {
  beforeEach(() => vi.clearAllMocks())

  test('wraps a client without interactions', async () => {
    const posthog = new (PostHog as any)()
    const raw: any = new GoogleGenAI({ apiKey: 'test-api-key' })
    raw.models.generateContent = vi.fn().mockResolvedValue({
      candidates: [{ content: { parts: [{ text: 'Hi' }] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1 },
    })
    const wrapped: any = wrapGoogleGenAI(raw, { posthog })

    expect(wrapped.interactions).toBeUndefined()
    await wrapped.models.generateContent({ model: 'gemini-2.0-flash-001', contents: 'Hello', posthogDistinctId: 'u' })

    expect(posthog.capture).toHaveBeenCalledTimes(1)
    expect(posthog.capture.mock.calls[0][0].properties['$ai_output_choices']).toEqual([
      { role: 'assistant', content: [{ type: 'text', text: 'Hi' }] },
    ])
  })
})

describe('PostHogGemini - deprecated class', () => {
  beforeEach(() => resetDeprecationWarnings())

  const response = {
    text: 'Hi',
    candidates: [{ content: { parts: [{ text: 'Hi' }] }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1 },
  }
  const params = { model: 'gemini-2.0-flash-001', contents: 'Hello' }

  test('returns an instrumented PostHogGoogleGenAI instance', () => {
    const client = new PostHogGemini({ apiKey: 'test-api-key', posthog: new (PostHog as any)() })

    expect(client instanceof PostHogGemini).toBe(true)
    expect(isInstrumented(client)).toBe(true)
  })

  test('keeps a subclass with private fields working and captures once', async () => {
    class Mine extends PostHogGemini {
      #secret = 1
      helper() {
        return this.#secret
      }
      ask() {
        return this.models.generateContent({ ...params, posthogDistinctId: 'u' })
      }
    }
    const posthog = new (PostHog as any)()
    const client = new Mine({ apiKey: 'test-api-key', posthog })
    const generateContent = vi.mocked(genai.lastClient.models.generateContent).mockResolvedValue(response)

    expect(client.helper()).toBe(1)
    expect(client instanceof Mine).toBe(true)
    await client.ask()

    expect(posthog.capture).toHaveBeenCalledTimes(1)
    expect(Object.keys(generateContent.mock.calls[0][0]).filter((key) => key.startsWith('posthog'))).toEqual([])
  })

  test('wrapGoogleGenAI returns an SDK-shaped proxy over the raw client for its own posthog client', async () => {
    const posthog = new (PostHog as any)()
    const client = new PostHogGemini({ apiKey: 'test-api-key', posthog })
    const sdkClient = genai.lastClient
    sdkClient.models.generateContent.mockResolvedValue(response)
    sdkClient.models.generateContentStream.mockResolvedValue((async function* () {})())

    const wrapped: any = wrapGoogleGenAI(client, { posthog })

    expect(wrapped).not.toBe(client)
    expect(wrapped.apiClient).toBe(sdkClient.apiClient)
    expect(wrapGoogleGenAI(wrapped, { posthog })).toBe(wrapped)
    expect(wrapped.models.generateContentStream(params)).toBeInstanceOf(Promise)
    await wrapped.models.generateContent(params)
    expect(sdkClient.models.generateContent).toHaveBeenCalledTimes(1)
    expect(posthog.capture).toHaveBeenCalledTimes(1)
  })

  test('wrapGoogleGenAI captures to another posthog client only', async () => {
    const posthog = new (PostHog as any)()
    const other = new (PostHog as any)()
    const client = new PostHogGemini({ apiKey: 'test-api-key', posthog })
    genai.lastClient.models.generateContent.mockResolvedValue(response)

    await wrapGoogleGenAI(client, { posthog: other }).models.generateContent(params)

    expect(posthog.capture).not.toHaveBeenCalled()
    expect(other.capture).toHaveBeenCalledTimes(1)
  })

  test('wrapGoogleGenAI with another posthog client instruments the SDK client the class created', async () => {
    const posthog = new (PostHog as any)()
    const other = new (PostHog as any)()
    const client = new PostHogGemini({ apiKey: 'test-api-key', posthog })
    const sdkClient = genai.lastClient
    sdkClient.apiClient.clientOptions.httpOptions.timeout = 1234
    sdkClient.models.generateContent.mockResolvedValue(response)

    const rewrapped: any = wrapGoogleGenAI(client, { posthog: other })

    expect(rewrapped.apiClient.clientOptions.httpOptions.timeout).toBe(1234)
    await rewrapped.models.generateContent(params)
    expect(sdkClient.models.generateContent).toHaveBeenCalledTimes(1)
    expect(posthog.capture).not.toHaveBeenCalled()
    expect(other.capture).toHaveBeenCalledTimes(1)
  })

  test('reports the SDK version Interactions needs when the client has none', async () => {
    const posthog = new (PostHog as any)()
    const client: any = new PostHogGemini({ apiKey: 'test-api-key', posthog })

    await expect(
      client.interactions.create({ model: 'gemini-2.5-flash', input: 'Hello', posthogDistinctId: 'u' })
    ).rejects.toThrow('Gemini Interactions requires @google/genai 2.18.0 or newer')

    expect(posthog.capture).toHaveBeenCalledTimes(1)
    expect(posthog.capture.mock.calls[0][0].properties).toMatchObject({
      $ai_model: 'gemini-2.5-flash',
      $ai_is_error: true,
    })
  })

  test('warns once per class', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const posthog = new (PostHog as any)()
    new PostHogGemini({ apiKey: 'test-api-key', posthog })
    new PostHogGemini({ apiKey: 'test-api-key', posthog })
    wrapGoogleGenAI(new GoogleGenAI({ apiKey: 'test-api-key' }), { posthog })

    expect(warn.mock.calls).toEqual([
      [
        '[PostHog AI] PostHogGoogleGenAI is deprecated and will be removed in the next major version. Wrap your own client instead: wrapGoogleGenAI(new GoogleGenAI(options), { posthog }).',
      ],
    ])
    warn.mockRestore()
  })
})

describe('WrappedModels - deprecated class', () => {
  const response = {
    text: 'Hi',
    candidates: [{ content: { parts: [{ text: 'Hi' }] }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1 },
  }

  test('captures the covered methods of the client it was given', async () => {
    const posthog = new (PostHog as any)()
    const client = new GoogleGenAI({ apiKey: 'test-api-key' })
    vi.mocked(client.models.generateContent).mockResolvedValue(response as any)
    const models = new WrappedModels(client, posthog)

    expect(models instanceof WrappedModels).toBe(true)
    await models.generateContent({ model: 'gemini-2.0-flash-001', contents: 'Hello', posthogDistinctId: 'u' })

    expect(posthog.capture).toHaveBeenCalledTimes(1)
  })

  test('keeps the methods of a subclass', async () => {
    class MyModels extends WrappedModels {
      ask() {
        return this.generateContent({ model: 'gemini-2.0-flash-001', contents: 'Hello' })
      }
    }
    const posthog = new (PostHog as any)()
    const client = new GoogleGenAI({ apiKey: 'test-api-key' })
    vi.mocked(client.models.generateContent).mockResolvedValue(response as any)

    await new MyModels(client, posthog).ask()

    expect(posthog.capture).toHaveBeenCalledTimes(1)
  })

  test('lets a subclass override generateContent and reach the instrumented one through super', async () => {
    class Marked extends WrappedModels {
      async generateContent(params: any): Promise<any> {
        return { marker: true, result: await super.generateContent(params) }
      }
    }
    const posthog = new (PostHog as any)()
    const client = new GoogleGenAI({ apiKey: 'test-api-key' })
    vi.mocked(client.models.generateContent).mockResolvedValue(response as any)

    const result = await new Marked(client, posthog).generateContent({
      model: 'gemini-2.0-flash-001',
      contents: 'Hello',
    })

    expect(result.marker).toBe(true)
    expect(result.result.text).toBe('Hi')
    expect(posthog.capture).toHaveBeenCalledTimes(1)
  })
})
