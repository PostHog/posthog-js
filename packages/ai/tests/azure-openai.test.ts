import { PostHog } from 'posthog-node'
import { PostHogAzureOpenAI } from '../src/openai/legacy'
import { wrapOpenAI } from '../src/openai/wrap'
import openaiModule, { AzureOpenAI } from 'openai'
import { Stream as OpenAIStream } from 'openai/streaming'
import { collectUnhandledRejections, flushPromises } from './test-utils'

let mockAzureEmbeddingResponse: any = {}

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

vi.mock('openai', () => {
  // Mock resources declare `create` on the prototype so that subclasses can
  // safely `super.create(...)` without it being shadowed by an instance field,
  // and so that stubbing the prototype reaches every client built from the mock.
  class MockResource {
    _client: unknown
    constructor(client?: unknown) {
      this._client = client
    }
  }

  class MockCompletions extends MockResource {
    create(..._args: any[]): any {
      /* will be stubbed in beforeEach */
      return undefined
    }
  }

  class MockChat extends MockResource {
    completions: any
    static Completions = MockCompletions
  }

  class MockResponses extends MockResource {
    create() {
      return Promise.resolve({})
    }
    parse() {
      return Promise.resolve({})
    }
  }

  class MockEmbeddings extends MockResource {
    create() {
      return Promise.resolve({})
    }
  }

  class MockTranscriptions extends MockResource {
    create() {
      return Promise.resolve({ text: 'transcribed' })
    }
  }

  class MockAudio extends MockResource {
    transcriptions: any
    static Transcriptions = MockTranscriptions
  }

  class MockAzureOpenAI {
    baseURL = 'https://example.openai.azure.com/openai'
    apiVersion = '2024-10-21'
    chat: any
    embeddings: any
    responses: any
    audio: any

    constructor() {
      this.chat = new MockChat(this)
      this.chat.completions = new MockCompletions(this)
      this.responses = new MockResponses(this)
      this.embeddings = new MockEmbeddings(this)
      this.audio = new MockAudio(this)
      this.audio.transcriptions = new MockTranscriptions(this)
    }

    static Chat = MockChat
    static Responses = MockResponses
    static Embeddings = MockEmbeddings
    static Audio = MockAudio
  }

  return {
    __esModule: true,
    default: MockAzureOpenAI,
    // The Wrapped* classes extend the resources of OpenAI, which AzureOpenAI extends in the real SDK.
    OpenAI: MockAzureOpenAI,
    AzureOpenAI: MockAzureOpenAI,
    Chat: MockChat,
    Responses: MockResponses,
    Embeddings: MockEmbeddings,
  }
})

const ENTRIES = ['class', 'wrap'] as const

const createClient = (entry: (typeof ENTRIES)[number], config: { apiKey: string; posthog: PostHog }) => {
  const { posthog, ...azureConfig } = config
  return entry === 'class' ? new PostHogAzureOpenAI(config) : wrapOpenAI(new AzureOpenAI(azureConfig), { posthog })
}

describe.each(ENTRIES)('PostHogAzureOpenAI - Embeddings test suite (%s entry)', (entry) => {
  let mockPostHogClient: PostHog
  let client: ReturnType<typeof createClient>

  beforeEach(() => {
    vi.clearAllMocks()

    // Reset the default mocks
    mockPostHogClient = new (PostHog as any)()
    client = createClient(entry, {
      apiKey: 'mock-azure-key',
      posthog: mockPostHogClient as any,
    })

    // Default embeddings response
    mockAzureEmbeddingResponse = {
      object: 'list',
      data: [
        {
          object: 'embedding',
          embedding: new Array(1536).fill(0).map(() => Math.random()),
          index: 0,
        },
      ],
      model: 'text-embedding-3-small',
      usage: {
        prompt_tokens: 5,
        total_tokens: 5,
      },
    }

    // Mock the Embeddings class
    const EmbeddingsMock: any = openaiModule.Embeddings || class MockEmbeddings {}
    EmbeddingsMock.prototype.create = vi.fn().mockResolvedValue(mockAzureEmbeddingResponse)
  })

  test('basic completion', async () => {
    // Set up mock response for chat completions
    const mockAzureChatResponse = {
      id: 'chatcmpl-test-response-id',
      model: 'gpt-4',
      object: 'chat.completion',
      created: Date.now() / 1000,
      system_fingerprint: 'fp_test123',
      // `_request_id` is attached by the OpenAI SDK from the `x-request-id` header.
      _request_id: 'req_test-request-id',
      choices: [
        {
          index: 0,
          finish_reason: 'stop',
          message: {
            role: 'assistant',
            content: 'Hello from Azure OpenAI!',
            refusal: null,
            annotations: [{ type: 'url_citation', url: 'https://example.com' }],
          },
          logprobs: null,
        },
      ],
      usage: {
        prompt_tokens: 20,
        completion_tokens: 10,
        total_tokens: 30,
        prompt_tokens_details: { cached_tokens: 4, cache_write_tokens: 2 },
        completion_tokens_details: { reasoning_tokens: 3 },
      },
    }
    const availableTools = [
      {
        type: 'function' as const,
        function: {
          name: 'lookup_weather',
          description: 'Look up weather',
          parameters: { type: 'object', properties: {} },
        },
      },
    ]

    const ChatMock: any = openaiModule.Chat
    ;(ChatMock.Completions as any).prototype.create = vi.fn().mockResolvedValue(mockAzureChatResponse)

    const response = await client.chat.completions.create({
      model: 'gpt-4',
      messages: [{ role: 'user', content: 'Hello' }],
      tools: availableTools,
      posthogDistinctId: 'test-id',
      posthogProperties: { foo: 'bar' },
    })

    expect(response).toEqual(mockAzureChatResponse)
    expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)

    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    const { distinctId, event, properties } = captureArgs[0]

    expect(distinctId).toBe('test-id')
    expect(event).toBe('$ai_generation')
    expect(properties['$ai_provider']).toBe('azure')
    expect(properties['$ai_model']).toBe('gpt-4')
    expect(properties['$ai_input']).toEqual([{ role: 'user', content: 'Hello' }])
    expect(properties['$ai_output_choices']).toEqual([
      {
        role: 'assistant',
        content: [
          {
            type: 'text',
            text: 'Hello from Azure OpenAI!',
          },
        ],
      },
    ])
    expect(properties['$ai_input_tokens']).toBe(20)
    expect(properties['$ai_output_tokens']).toBe(10)
    expect(properties['$ai_reasoning_tokens']).toBe(3)
    expect(properties['$ai_cache_read_input_tokens']).toBe(4)
    expect(properties['$ai_cache_creation_input_tokens']).toBe(2)
    expect(properties['$ai_web_search_count']).toBe(1)
    expect(properties['$ai_usage']).toBe(mockAzureChatResponse.usage)
    expect(properties['$ai_stop_reason']).toBe('stop')
    expect(properties['$ai_tools']).toEqual(availableTools)
    expect(properties['$ai_http_status']).toBe(200)
    expect(properties['foo']).toBe('bar')
    expect(typeof properties['$ai_latency']).toBe('number')
    expect(properties['$ai_completion_id']).toBe('chatcmpl-test-response-id')
    expect(properties['$ai_provider_metadata']).toEqual({
      system_fingerprint: 'fp_test123',
      request_id: 'req_test-request-id',
    })
  })

  test('responses create is wrapped and captures a generation', async () => {
    // Regression test for #2946: PostHogAzureOpenAI must wrap `responses` so that
    // responses.create(...) is tracked, like the non-Azure PostHogOpenAI client.
    const mockAzureResponsesResult = {
      id: 'resp_test-response-id',
      _request_id: 'req_test-responses-create',
      output: [
        {
          type: 'message',
          role: 'assistant',
          content: [{ type: 'text', text: 'Hello from Azure Responses!' }],
        },
      ],
      usage: {
        input_tokens: 20,
        output_tokens: 10,
        total_tokens: 30,
      },
    }

    const ResponsesMock: any = openaiModule.Responses
    ResponsesMock.prototype.create = vi.fn().mockResolvedValue(mockAzureResponsesResult)

    await client.responses.create({
      model: 'gpt-4',
      input: 'Hello',
      posthogDistinctId: 'test-id',
      posthogProperties: { foo: 'bar' },
    } as any)

    expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)

    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    const { distinctId, event, properties } = captureArgs[0]

    expect(distinctId).toBe('test-id')
    expect(event).toBe('$ai_generation')
    expect(properties['$ai_provider']).toBe('azure')
    expect(properties['$ai_model']).toBe('gpt-4')
    expect(properties['$ai_completion_id']).toBe('resp_test-response-id')
    expect(properties['$ai_input']).toEqual([{ role: 'user', content: 'Hello' }])
    expect(properties['$ai_output_choices']).toEqual([
      {
        role: 'assistant',
        content: [{ type: 'text', text: 'Hello from Azure Responses!' }],
      },
    ])
    expect(properties['$ai_input_tokens']).toBe(20)
    expect(properties['$ai_output_tokens']).toBe(10)
    expect(properties['$ai_http_status']).toBe(200)
    expect(typeof properties['$ai_latency']).toBe('number')
    expect(properties['foo']).toBe('bar')
  })

  test('redacts chat and Responses input/output without changing Azure payloads', async () => {
    const binary = 'A'.repeat(80)
    const chatResponse = {
      id: 'chatcmpl-binary',
      model: 'gpt-4o-audio-preview',
      choices: [
        {
          index: 0,
          finish_reason: 'stop',
          message: {
            role: 'assistant',
            content: null,
            audio: { id: 'audio-1', data: binary, transcript: 'hello', expires_at: 0 },
          },
        },
      ],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    }
    const ChatMock: any = openaiModule.Chat
    ;(ChatMock.Completions as any).prototype.create = vi.fn().mockResolvedValue(chatResponse)
    const chatRequest = {
      model: 'gpt-4o-audio-preview',
      messages: [
        {
          role: 'user' as const,
          content: [{ type: 'input_audio' as const, input_audio: { data: binary, format: 'wav' as const } }],
        },
      ],
    }

    await client.chat.completions.create(chatRequest)

    expect((ChatMock.Completions as any).prototype.create).toHaveBeenCalledWith(chatRequest, undefined)
    const chatProperties = (mockPostHogClient.capture as vi.Mock).mock.calls[0][0].properties
    expect(JSON.stringify(chatProperties['$ai_input'])).not.toContain(binary)
    expect(JSON.stringify(chatProperties['$ai_output_choices'])).not.toContain(binary)
    expect(JSON.stringify(chatProperties)).toContain('[base64 audio/wav redacted]')
    expect(JSON.stringify(chatProperties)).toContain('[base64 audio redacted]')

    vi.clearAllMocks()
    const responsesResult = {
      id: 'resp-binary',
      model: 'gpt-4o',
      output: [{ type: 'image_generation_call', id: 'image-1', status: 'completed', result: binary }],
      usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
    }
    const ResponsesMock: any = openaiModule.Responses
    ResponsesMock.prototype.create = vi.fn().mockResolvedValue(responsesResult)
    const responsesRequest = {
      model: 'gpt-4o',
      input: [
        {
          role: 'user' as const,
          content: [{ type: 'input_image' as const, image_url: `data:image/png;base64,${binary}` }],
        },
      ],
    }

    const response = await client.responses.create(responsesRequest as any)

    expect(response.output[0]).toMatchObject({ result: binary })
    expect(ResponsesMock.prototype.create).toHaveBeenCalledWith(responsesRequest, undefined)
    const responsesProperties = (mockPostHogClient.capture as vi.Mock).mock.calls[0][0].properties
    expect(JSON.stringify(responsesProperties['$ai_input'])).not.toContain(binary)
    expect(JSON.stringify(responsesProperties['$ai_output_choices'])).not.toContain(binary)
    expect(JSON.stringify(responsesProperties)).toContain('[base64 image/png redacted]')
    expect(JSON.stringify(responsesProperties)).toContain('[base64 image redacted]')
  })

  test('groups', async () => {
    const mockAzureChatResponse = {
      id: 'test-response-id',
      model: 'gpt-4',
      object: 'chat.completion',
      created: Date.now() / 1000,
      choices: [
        {
          index: 0,
          finish_reason: 'stop',
          message: {
            role: 'assistant',
            content: 'Hello!',
            refusal: null,
          },
          logprobs: null,
        },
      ],
      usage: {
        prompt_tokens: 20,
        completion_tokens: 10,
        total_tokens: 30,
      },
    }

    const ChatMock: any = openaiModule.Chat
    ;(ChatMock.Completions as any).prototype.create = vi.fn().mockResolvedValue(mockAzureChatResponse)

    await client.chat.completions.create({
      model: 'gpt-4',
      messages: [{ role: 'user', content: 'Hello' }],
      posthogDistinctId: 'test-id',
      posthogGroups: { company: 'test_company' },
    })

    expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    const { groups } = captureArgs[0]
    expect(groups).toEqual({ company: 'test_company' })
  })

  test('privacy mode local', async () => {
    const mockAzureChatResponse = {
      id: 'test-response-id',
      model: 'gpt-4',
      object: 'chat.completion',
      created: Date.now() / 1000,
      choices: [
        {
          index: 0,
          finish_reason: 'stop',
          message: {
            role: 'assistant',
            content: 'Hello!',
            refusal: null,
          },
          logprobs: null,
        },
      ],
      usage: {
        prompt_tokens: 20,
        completion_tokens: 10,
        total_tokens: 30,
      },
    }

    const ChatMock: any = openaiModule.Chat
    ;(ChatMock.Completions as any).prototype.create = vi.fn().mockResolvedValue(mockAzureChatResponse)

    await client.chat.completions.create({
      model: 'gpt-4',
      messages: [{ role: 'user', content: 'Hello' }],
      posthogDistinctId: 'test-id',
      posthogPrivacyMode: true,
    })

    expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    const { properties } = captureArgs[0]
    expect(properties['$ai_input']).toBeNull()
    expect(properties['$ai_output_choices']).toBeNull()
  })

  test('privacy mode global', async () => {
    // override mock to appear globally in privacy mode
    ;(mockPostHogClient as any).privacy_mode = true

    const mockAzureChatResponse = {
      id: 'test-response-id',
      model: 'gpt-4',
      object: 'chat.completion',
      created: Date.now() / 1000,
      choices: [
        {
          index: 0,
          finish_reason: 'stop',
          message: {
            role: 'assistant',
            content: 'Hello!',
            refusal: null,
          },
          logprobs: null,
        },
      ],
      usage: {
        prompt_tokens: 20,
        completion_tokens: 10,
        total_tokens: 30,
      },
    }

    const ChatMock: any = openaiModule.Chat
    ;(ChatMock.Completions as any).prototype.create = vi.fn().mockResolvedValue(mockAzureChatResponse)

    await client.chat.completions.create({
      model: 'gpt-4',
      messages: [{ role: 'user', content: 'Hello' }],
      posthogDistinctId: 'test-id',
      // we attempt to override locally, but it should still be null if global is true
      posthogPrivacyMode: false,
    })

    expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    const { properties } = captureArgs[0]
    expect(properties['$ai_input']).toBeNull()
    expect(properties['$ai_output_choices']).toBeNull()
  })

  test('captureImmediate flag', async () => {
    const mockAzureChatResponse = {
      id: 'test-response-id',
      model: 'gpt-4',
      object: 'chat.completion',
      created: Date.now() / 1000,
      choices: [
        {
          index: 0,
          finish_reason: 'stop',
          message: {
            role: 'assistant',
            content: 'Hello!',
            refusal: null,
          },
          logprobs: null,
        },
      ],
      usage: {
        prompt_tokens: 20,
        completion_tokens: 10,
        total_tokens: 30,
      },
    }

    const ChatMock: any = openaiModule.Chat
    ;(ChatMock.Completions as any).prototype.create = vi.fn().mockResolvedValue(mockAzureChatResponse)

    await client.chat.completions.create({
      model: 'gpt-4',
      messages: [{ role: 'user', content: 'Hello' }],
      posthogDistinctId: 'test-id',
      posthogCaptureImmediate: true,
    })

    // captureImmediate should be called once, and capture should not be called
    expect(mockPostHogClient.captureImmediate).toHaveBeenCalledTimes(1)
    expect(mockPostHogClient.capture).toHaveBeenCalledTimes(0)
  })

  test('anonymous user - $process_person_profile set to false', async () => {
    const mockAzureChatResponse = {
      id: 'test-response-id',
      model: 'gpt-4',
      object: 'chat.completion',
      created: Date.now() / 1000,
      choices: [
        {
          index: 0,
          finish_reason: 'stop',
          message: {
            role: 'assistant',
            content: 'Hello!',
            refusal: null,
          },
          logprobs: null,
        },
      ],
      usage: {
        prompt_tokens: 20,
        completion_tokens: 10,
        total_tokens: 30,
      },
    }

    const ChatMock: any = openaiModule.Chat
    ;(ChatMock.Completions as any).prototype.create = vi.fn().mockResolvedValue(mockAzureChatResponse)

    await client.chat.completions.create({
      model: 'gpt-4',
      messages: [{ role: 'user', content: 'Hello' }],
      posthogTraceId: 'trace-123',
    })

    expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    const { distinctId, properties } = captureArgs[0]

    expect(distinctId).toBe('trace-123')
    expect(properties['$process_person_profile']).toBe(false)
  })

  test('identified user - $process_person_profile not set', async () => {
    const mockAzureChatResponse = {
      id: 'test-response-id',
      model: 'gpt-4',
      object: 'chat.completion',
      created: Date.now() / 1000,
      choices: [
        {
          index: 0,
          finish_reason: 'stop',
          message: {
            role: 'assistant',
            content: 'Hello!',
            refusal: null,
          },
          logprobs: null,
        },
      ],
      usage: {
        prompt_tokens: 20,
        completion_tokens: 10,
        total_tokens: 30,
      },
    }

    const ChatMock: any = openaiModule.Chat
    ;(ChatMock.Completions as any).prototype.create = vi.fn().mockResolvedValue(mockAzureChatResponse)

    await client.chat.completions.create({
      model: 'gpt-4',
      messages: [{ role: 'user', content: 'Hello' }],
      posthogDistinctId: 'user-456',
      posthogTraceId: 'trace-123',
    })

    expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    const { distinctId, properties } = captureArgs[0]

    expect(distinctId).toBe('user-456')
    expect(properties['$process_person_profile']).toBeUndefined()
  })

  test('system prompt handling', async () => {
    const mockAzureChatResponse = {
      id: 'test-response-id',
      model: 'gpt-4',
      object: 'chat.completion',
      created: Date.now() / 1000,
      choices: [
        {
          index: 0,
          finish_reason: 'stop',
          message: {
            role: 'assistant',
            content: 'Paris is the capital of France.',
            refusal: null,
          },
          logprobs: null,
        },
      ],
      usage: {
        prompt_tokens: 25,
        completion_tokens: 8,
        total_tokens: 33,
      },
    }

    const ChatMock: any = openaiModule.Chat
    ;(ChatMock.Completions as any).prototype.create = vi.fn().mockResolvedValue(mockAzureChatResponse)

    await client.chat.completions.create({
      model: 'gpt-4',
      messages: [
        { role: 'system', content: 'You are a helpful geography assistant.' },
        { role: 'user', content: 'What is the capital of France?' },
      ],
      posthogDistinctId: 'test-system-prompt',
    })

    expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    const { distinctId, properties } = captureArgs[0]

    expect(distinctId).toBe('test-system-prompt')
    expect(properties['$ai_input']).toEqual([
      { role: 'system', content: 'You are a helpful geography assistant.' },
      { role: 'user', content: 'What is the capital of France?' },
    ])
    expect(properties['$ai_provider']).toBe('azure')
    expect(properties['$ai_model']).toBe('gpt-4')
  })

  describe('Embeddings', () => {
    test('basic embeddings', async () => {
      const response = await client.embeddings.create({
        model: 'text-embedding-3-small',
        input: 'Hello world',
        posthogDistinctId: 'test-id',
        posthogProperties: { test: 'embeddings' },
      })

      expect(response).toEqual(mockAzureEmbeddingResponse)
      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)

      const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
      const { distinctId, event, properties } = captureArgs[0]

      expect(distinctId).toBe('test-id')
      expect(event).toBe('$ai_embedding')
      expect(properties['$ai_provider']).toBe('azure')
      expect(properties['$ai_model']).toBe('text-embedding-3-small')
      expect(properties['$ai_input']).toBe('Hello world')
      expect(properties['$ai_output_choices']).toBeNull() // Embeddings don't have output
      expect(properties['$ai_input_tokens']).toBe(5)
      expect(properties['$ai_usage']).toBe(mockAzureEmbeddingResponse.usage)
      expect(properties['$ai_output_tokens']).toBeUndefined() // Embeddings don't send output tokens
      expect(properties['$ai_http_status']).toBe(200)
      expect(properties['test']).toBe('embeddings')
      expect(typeof properties['$ai_latency']).toBe('number')
    })

    test('embeddings with array input', async () => {
      const arrayInput = ['Hello', 'World', 'Test']
      mockAzureEmbeddingResponse = {
        object: 'list',
        data: [
          {
            object: 'embedding',
            embedding: new Array(1536).fill(0).map(() => Math.random()),
            index: 0,
          },
          {
            object: 'embedding',
            embedding: new Array(1536).fill(0).map(() => Math.random()),
            index: 1,
          },
          {
            object: 'embedding',
            embedding: new Array(1536).fill(0).map(() => Math.random()),
            index: 2,
          },
        ],
        model: 'text-embedding-3-small',
        usage: {
          prompt_tokens: 8,
          total_tokens: 8,
        },
      }

      const EmbeddingsMock: any = openaiModule.Embeddings || class MockEmbeddings {}
      EmbeddingsMock.prototype.create = vi.fn().mockResolvedValue(mockAzureEmbeddingResponse)

      const response = await client.embeddings.create({
        model: 'text-embedding-3-small',
        input: arrayInput,
        posthogDistinctId: 'test-array-id',
      })

      expect(response).toEqual(mockAzureEmbeddingResponse)
      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)

      const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
      const { properties } = captureArgs[0]

      expect(properties['$ai_input']).toEqual(arrayInput)
      expect(properties['$ai_output_choices']).toBeNull() // Embeddings don't have output
      expect(properties['$ai_input_tokens']).toBe(8)
      expect(properties['$ai_output_tokens']).toBeUndefined() // Embeddings don't send output tokens
    })

    test('embeddings privacy mode', async () => {
      await client.embeddings.create({
        model: 'text-embedding-3-small',
        input: 'Sensitive data',
        posthogDistinctId: 'test-id',
        posthogPrivacyMode: true,
      })

      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
      const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
      const { properties } = captureArgs[0]

      expect(properties['$ai_input']).toBeNull()
      expect(properties['$ai_output_choices']).toBeNull()
    })

    test('streaming chat completions capture an error event when the request fails before the stream opens', async () => {
      const ChatMock: any = openaiModule.Chat
      const providerError = Object.assign(new Error('Access denied'), { status: 401 })
      ;(ChatMock.Completions as any).prototype.create = vi.fn().mockRejectedValue(providerError)

      await expect(
        client.chat.completions.create({
          model: 'gpt-4',
          messages: [{ role: 'user', content: 'Hello' }],
          stream: true,
          posthogDistinctId: 'stream-user',
        })
      ).rejects.toBe(providerError)

      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
      const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
      const { properties } = captureArgs[0]
      expect(properties['$ai_http_status']).toBe(401)
      expect(properties['$ai_is_error']).toBe(true)
    })

    test('embeddings error handling', async () => {
      const EmbeddingsMock: any = openaiModule.Embeddings || class MockEmbeddings {}
      const testError = new Error('API Error') as Error & { status: number }
      testError.status = 400
      EmbeddingsMock.prototype.create = vi.fn().mockRejectedValue(testError)

      await expect(
        client.embeddings.create({
          model: 'text-embedding-3-small',
          input: 'Test input',
          posthogDistinctId: 'error-user',
        })
      ).rejects.toThrow('API Error')

      // Verify error was captured
      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
      const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
      const { properties } = captureArgs[0]

      expect(properties['$ai_http_status']).toBe(400)
      expect(properties['$ai_is_error']).toBe(true)
      expect(properties['$ai_error']).toContain('400')
    })

    test('embeddings captureImmediate flag', async () => {
      await client.embeddings.create({
        model: 'text-embedding-3-small',
        input: 'Test input',
        posthogDistinctId: 'test-id',
        posthogCaptureImmediate: true,
      })

      // captureImmediate should be called once, and capture should not be called
      expect(mockPostHogClient.captureImmediate).toHaveBeenCalledTimes(1)
      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(0)
    })

    test('embeddings with default trace ID', async () => {
      await client.embeddings.create({
        model: 'text-embedding-3-small',
        input: 'Test input',
        posthogDistinctId: 'test-id',
      })

      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
      const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
      const { properties } = captureArgs[0]

      // Should have a generated trace ID
      expect(typeof properties['$ai_trace_id']).toBe('string')
      expect(properties['$ai_trace_id']).toHaveLength(36) // UUID v4 length
    })

    test('embeddings with custom trace ID', async () => {
      const customTraceId = 'custom-trace-123'

      await client.embeddings.create({
        model: 'text-embedding-3-small',
        input: 'Test input',
        posthogDistinctId: 'test-id',
        posthogTraceId: customTraceId,
      })

      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
      const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
      const { properties } = captureArgs[0]

      expect(properties['$ai_trace_id']).toBe(customTraceId)
    })

    test('embeddings with groups', async () => {
      const testGroups = { company: 'acme', team: 'engineering' }

      await client.embeddings.create({
        model: 'text-embedding-3-small',
        input: 'Test input',
        posthogDistinctId: 'test-id',
        posthogGroups: testGroups,
      })

      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
      const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
      const { groups } = captureArgs[0]

      expect(groups).toEqual(testGroups)
    })
  })

  test('posthogProperties are not sent to Azure OpenAI', async () => {
    const ChatMock: any = openaiModule.Chat
    const mockCreate = vi.fn().mockResolvedValue({})
    const originalCreate = (ChatMock.Completions as any).prototype.create
    ;(ChatMock.Completions as any).prototype.create = mockCreate

    await client.chat.completions.create({
      model: 'gpt-4',
      messages: [],
      posthogDistinctId: 'test-id',
      posthogProperties: { key: 'value' },
      posthogGroups: { team: 'test' },
      posthogPrivacyMode: true,
      posthogCaptureImmediate: true,
      posthogTraceId: 'trace-123',
    })

    const [actualParams] = mockCreate.mock.calls[0]
    const posthogParams = Object.keys(actualParams).filter((key) => key.startsWith('posthog'))
    expect(posthogParams).toEqual([])
    ;(ChatMock.Completions as any).prototype.create = originalCreate
  })
})

describe.each(ENTRIES)('PostHogAzureOpenAI - streaming error safety (%s entry)', (entry) => {
  let safetyMockPostHogClient: PostHog
  let safetyClient: ReturnType<typeof createClient>

  beforeEach(() => {
    vi.clearAllMocks()
    safetyMockPostHogClient = new (PostHog as any)()
    safetyClient = createClient(entry, {
      apiKey: 'test-api-key',
      posthog: safetyMockPostHogClient as any,
    } as any)
  })

  test('break after first chunk cancels the real Azure OpenAI stream and captures only partial output', async () => {
    const sourceController = new AbortController()
    let pulls = 0
    let sourceReturned = false
    const firstChunk = {
      id: 'chatcmpl-azure-partial',
      model: 'gpt-4',
      object: 'chat.completion.chunk',
      created: 1,
      choices: [{ index: 0, delta: { content: 'partial' }, finish_reason: null, logprobs: null }],
    }
    const source = new OpenAIStream<any>(() => {
      const iterator = (async function* () {
        try {
          pulls += 1
          yield firstChunk
          pulls += 1
          yield { ...firstChunk, choices: [{ ...firstChunk.choices[0], delta: { content: 'unobserved' } }] }
        } finally {
          sourceReturned = true
          sourceController.abort()
        }
      })()
      return iterator
    }, sourceController)

    ;((openaiModule as any).Chat.Completions as any).prototype.create = vi.fn().mockResolvedValue(source)
    const stream = await safetyClient.chat.completions.create({
      model: 'gpt-4',
      messages: [{ role: 'user', content: 'Stop early' }],
      stream: true,
      posthogDistinctId: 'azure-break-user',
    } as any)

    expect(stream).toBeInstanceOf(OpenAIStream)
    expect(pulls).toBe(0)
    for await (const _chunk of stream as unknown as AsyncIterable<unknown>) {
      break
    }
    await flushPromises()

    expect(pulls).toBe(1)
    expect(sourceReturned).toBe(true)
    expect(sourceController.signal.aborted).toBe(true)
    expect(safetyMockPostHogClient.capture).toHaveBeenCalledTimes(1)
    const properties = (safetyMockPostHogClient.capture as vi.Mock).mock.calls[0][0].properties
    expect(properties['$ai_output_choices'][0].content[0].text).toBe('partial')
  })

  const streamErrorCases: {
    name: string
    firstChunk: unknown
    stubCreate: (impl: vi.Mock) => void
    invoke: () => Promise<unknown>
  }[] = [
    {
      name: 'chat completions',
      firstChunk: {
        id: 'chatcmpl-test',
        model: 'gpt-4',
        object: 'chat.completion.chunk',
        created: 1,
        system_fingerprint: 'fp-partial',
        choices: [{ index: 0, delta: { content: 'partial' }, finish_reason: null, logprobs: null }],
      },
      stubCreate: (impl) => {
        ;((openaiModule as any).Chat.Completions as any).prototype.create = impl
      },
      invoke: () =>
        safetyClient.chat.completions.create({
          model: 'gpt-4',
          messages: [{ role: 'user', content: 'Tell me about streaming' }],
          stream: true,
          posthogDistinctId: 'test-stream-error-user',
        } as any),
    },
    {
      name: 'responses',
      firstChunk: {
        type: 'response.created',
        response: { id: 'resp-partial', model: 'gpt-4', status: 'in_progress', output: [] },
      },
      stubCreate: (impl) => {
        ;((openaiModule as any).Responses as any).prototype.create = impl
      },
      invoke: () =>
        safetyClient.responses.create({
          model: 'gpt-4',
          input: 'Tell me about streaming',
          stream: true,
          posthogDistinctId: 'test-stream-error-user',
        } as any),
    },
  ]

  test.each(streamErrorCases)('$name stream error is not rethrown unhandled', async (streamErrorCase) => {
    const streamError = new Error('provider error injected into SSE stream')
    const createErroringIterator = (): { [Symbol.asyncIterator](): AsyncIterator<unknown> } => ({
      async *[Symbol.asyncIterator]() {
        yield streamErrorCase.firstChunk
        throw streamError
      },
    })

    streamErrorCase.stubCreate(vi.fn().mockImplementation(() => Promise.resolve(createErroringIterator())))

    const unhandledRejections = await collectUnhandledRejections(async () => {
      const stream = await streamErrorCase.invoke()

      // The caller's copy of the stream must still surface the error
      await expect(async () => {
        for await (const _chunk of stream as AsyncIterable<unknown>) {
          // consume until the error
        }
      }).rejects.toThrow(streamError)
    })

    // The analytics error event retains metadata accumulated before the failure.
    expect(safetyMockPostHogClient.capture).toHaveBeenCalledTimes(1)
    const properties = (safetyMockPostHogClient.capture as vi.Mock).mock.calls[0][0].properties
    expect(properties['$ai_completion_id']).toBe(
      streamErrorCase.name === 'chat completions' ? 'chatcmpl-test' : 'resp-partial'
    )
    if (streamErrorCase.name === 'chat completions') {
      expect(properties['$ai_provider_metadata']).toEqual({ system_fingerprint: 'fp-partial' })
    }

    // The detached analytics consumer must not crash the host process
    expect(unhandledRejections).toEqual([])
  })
})

describe.each(ENTRIES)('PostHogAzureOpenAI - cache token reporting convention (%s entry)', (entry) => {
  // Everything is mocked so this contract always runs without Azure credentials.
  test.each([
    { behavior: 'declares inclusive reporting by default', posthogProperties: undefined, expectedFlag: false },
    {
      behavior: 'lets user-provided posthogProperties override the declaration',
      posthogProperties: { $ai_cache_reporting_exclusive: true },
      expectedFlag: true,
    },
  ])('$behavior', async ({ posthogProperties, expectedFlag }) => {
    const mockPostHogClient = new (PostHog as any)()
    const client = createClient(entry, {
      apiKey: 'mock-azure-key',
      posthog: mockPostHogClient as any,
    })

    const ChatMock: any = openaiModule.Chat
    const originalCreate = (ChatMock.Completions as any).prototype.create
    ;(ChatMock.Completions as any).prototype.create = vi.fn().mockResolvedValue({
      id: 'chatcmpl-cache-convention',
      model: 'gpt-4',
      object: 'chat.completion',
      created: 1234567890,
      choices: [
        {
          index: 0,
          finish_reason: 'stop',
          message: {
            role: 'assistant',
            content: 'Hello!',
            refusal: null,
          },
          logprobs: null,
        },
      ],
      usage: {
        prompt_tokens: 32611,
        completion_tokens: 561,
        total_tokens: 33172,
        prompt_tokens_details: {
          cached_tokens: 27929,
        },
      },
    })

    await client.chat.completions.create({
      model: 'gpt-4',
      messages: [{ role: 'user', content: 'Hello' }],
      posthogDistinctId: 'test-id',
      posthogProperties,
    })

    expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    const { properties } = captureArgs[0]

    expect(properties['$ai_provider']).toBe('azure')
    expect(properties['$ai_input_tokens']).toBe(32611)
    expect(properties['$ai_cache_read_input_tokens']).toBe(27929)
    expect(properties['$ai_cache_reporting_exclusive']).toBe(expectedFlag)
    ;(ChatMock.Completions as any).prototype.create = originalCreate
  })

  test('captures cache creation tokens for chat completions', async () => {
    const mockPostHogClient = new (PostHog as any)()
    const client = createClient(entry, {
      apiKey: 'mock-azure-key',
      posthog: mockPostHogClient as any,
    })

    const ChatMock: any = openaiModule.Chat
    const originalCreate = (ChatMock.Completions as any).prototype.create
    ;(ChatMock.Completions as any).prototype.create = vi.fn().mockResolvedValue({
      id: 'chatcmpl-cache-write',
      model: 'gpt-4',
      object: 'chat.completion',
      created: 1234567890,
      choices: [
        {
          index: 0,
          finish_reason: 'stop',
          message: { role: 'assistant', content: 'Hello!', refusal: null },
          logprobs: null,
        },
      ],
      usage: {
        prompt_tokens: 33400,
        completion_tokens: 572,
        total_tokens: 33972,
        prompt_tokens_details: { cached_tokens: 29580, cache_write_tokens: 3820 },
      },
    })

    await client.chat.completions.create({
      model: 'gpt-4',
      messages: [{ role: 'user', content: 'Hello' }],
      posthogDistinctId: 'test-id',
    })

    const { properties } = (mockPostHogClient.capture as vi.Mock).mock.calls[0][0]
    expect(properties['$ai_cache_read_input_tokens']).toBe(29580)
    expect(properties['$ai_cache_creation_input_tokens']).toBe(3820)
    ;(ChatMock.Completions as any).prototype.create = originalCreate
  })

  test('captures cache creation tokens for responses create', async () => {
    const mockPostHogClient = new (PostHog as any)()
    const client = createClient(entry, {
      apiKey: 'mock-azure-key',
      posthog: mockPostHogClient as any,
    })

    const ResponsesMock: any = openaiModule.Responses
    const originalCreate = ResponsesMock.prototype.create
    ResponsesMock.prototype.create = vi.fn().mockResolvedValue({
      id: 'resp-cache-write',
      output: [{ type: 'message', role: 'assistant', content: [{ type: 'text', text: 'Hello!' }] }],
      usage: {
        input_tokens: 33400,
        output_tokens: 572,
        total_tokens: 33972,
        input_tokens_details: { cached_tokens: 29580, cache_write_tokens: 3820 },
      },
    })

    await client.responses.create({ model: 'gpt-4', input: 'Hello', posthogDistinctId: 'test-id' } as any)

    const { properties } = (mockPostHogClient.capture as vi.Mock).mock.calls[0][0]
    expect(properties['$ai_cache_read_input_tokens']).toBe(29580)
    expect(properties['$ai_cache_creation_input_tokens']).toBe(3820)
    ResponsesMock.prototype.create = originalCreate
  })
})

describe.each(ENTRIES)('PostHogAzureOpenAI - full AI capture (%s entry)', (entry) => {
  // This is mocked so the full-capture contract always runs without Azure credentials.
  test('preserves binary audio content in chat completions input/output when enabled', async () => {
    const binary = 'A'.repeat(80)
    const mockPostHogClient = new (PostHog as any)()
    ;(mockPostHogClient as any).enableFullAiCapture = true
    const client = createClient(entry, {
      apiKey: 'mock-azure-key',
      posthog: mockPostHogClient as any,
    })

    const chatResponse = {
      id: 'chatcmpl-full-capture',
      model: 'gpt-4o-audio-preview',
      choices: [
        {
          index: 0,
          finish_reason: 'stop',
          message: {
            role: 'assistant',
            content: null,
            audio: { id: 'audio-1', data: binary, transcript: 'hello', expires_at: 0 },
          },
        },
      ],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    }
    const ChatMock: any = openaiModule.Chat
    ;(ChatMock.Completions as any).prototype.create = vi.fn().mockResolvedValue(chatResponse)

    await client.chat.completions.create({
      model: 'gpt-4o-audio-preview',
      messages: [
        {
          role: 'user' as const,
          content: [{ type: 'input_audio' as const, input_audio: { data: binary, format: 'wav' as const } }],
        },
      ],
      posthogDistinctId: 'test-id',
    })

    expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
    const { properties } = (mockPostHogClient.capture as vi.Mock).mock.calls[0][0]
    expect(JSON.stringify(properties['$ai_input'])).toContain(binary)
    expect(JSON.stringify(properties['$ai_output_choices'])).toContain(binary)
    expect(JSON.stringify(properties)).not.toContain('redacted')
  })
})

describe.each(ENTRIES)('PostHogAzureOpenAI - Responses terminal statuses (%s entry)', (entry) => {
  let mockPostHogClient: PostHog
  let client: ReturnType<typeof createClient>

  const terminalStatuses = ['completed', 'failed', 'incomplete', 'cancelled'] as const

  const createMockAsyncIterator = <T>(chunks: T[]): { [Symbol.asyncIterator](): AsyncIterator<T> } => ({
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) {
        yield chunk
      }
    },
  })

  const terminalResponse = (status: (typeof terminalStatuses)[number]) => ({
    id: `resp_${status}`,
    _request_id: `req_${status}`,
    model: 'gpt-4',
    object: 'response',
    created_at: 1234567890,
    status,
    output: [
      {
        id: `msg_${status}`,
        type: 'message',
        role: 'assistant',
        status: status === 'completed' ? 'completed' : 'incomplete',
        content: [{ type: 'output_text', text: `${status} output`, annotations: [] }],
      },
    ],
    usage: {
      input_tokens: 11,
      output_tokens: 7,
      total_tokens: 18,
      input_tokens_details: { cached_tokens: 2 },
      output_tokens_details: { reasoning_tokens: 3 },
    },
    service_tier: 'default',
    error: status === 'failed' ? { code: 'server_error', message: 'provider response failed' } : null,
    incomplete_details: status === 'incomplete' || status === 'cancelled' ? { reason: 'max_output_tokens' } : null,
  })

  beforeEach(() => {
    vi.clearAllMocks()
    mockPostHogClient = new (PostHog as any)()
    client = createClient(entry, {
      apiKey: 'mock-azure-key',
      posthog: mockPostHogClient as any,
    })
  })

  test.each(terminalStatuses)('non-streaming %s response preserves terminal data', async (status) => {
    const response = terminalResponse(status)
    const ResponsesMock: any = openaiModule.Responses
    ResponsesMock.prototype.create = vi.fn().mockResolvedValue(response)

    await client.responses.create({
      model: 'gpt-4',
      input: 'Hello',
      posthogDistinctId: 'test-id',
    })

    expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
    const properties = (mockPostHogClient.capture as vi.Mock).mock.calls[0][0].properties
    expect(properties['$ai_stop_reason']).toBe(status === 'incomplete' ? 'max_output_tokens' : status)
    expect(properties['$ai_input_tokens']).toBe(11)
    expect(properties['$ai_output_tokens']).toBe(7)
    expect(properties['$ai_output_choices']).toEqual([
      {
        role: 'assistant',
        content: [{ type: 'text', text: `${status} output` }],
      },
    ])
    expect(properties['$ai_is_error']).toBe(status === 'failed' ? true : undefined)
    if (status === 'failed') {
      expect(properties['$ai_error']).toContain('provider response failed')
    }
    expect(properties['$ai_provider_metadata']).toEqual({
      request_id: `req_${status}`,
      ...(status === 'incomplete' || status === 'cancelled'
        ? { incomplete_details: { reason: 'max_output_tokens' } }
        : {}),
    })
  })

  test.each(terminalStatuses)('streaming %s response preserves terminal data', async (status) => {
    const baseResponse = terminalResponse(status)
    const response = { ...baseResponse, output: status === 'cancelled' ? undefined : baseResponse.output }
    const terminalEventType =
      status === 'failed' ? 'response.failed' : status === 'completed' ? 'response.completed' : 'response.incomplete'
    const chunks = [{ type: terminalEventType, sequence_number: 0, response }]
    const ResponsesMock: any = openaiModule.Responses
    ResponsesMock.prototype.create = vi.fn().mockResolvedValue(createMockAsyncIterator(chunks))

    const stream = await client.responses.create({
      model: 'gpt-4',
      input: 'Hello',
      stream: true,
      posthogDistinctId: 'test-id',
    })
    for await (const _chunk of stream) {
      // consume the returned stream while analytics consumes its monitored copy
    }
    await flushPromises()

    expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
    const properties = (mockPostHogClient.capture as vi.Mock).mock.calls[0][0].properties
    expect(properties['$ai_stop_reason']).toBe(status === 'incomplete' ? 'max_output_tokens' : status)
    expect(properties['$ai_input_tokens']).toBe(11)
    expect(properties['$ai_output_tokens']).toBe(7)
    expect(properties['$ai_output_choices']).toEqual(response.output ?? [])
    expect(properties['$ai_is_error']).toBe(status === 'failed' ? true : undefined)
    if (status === 'failed') {
      expect(properties['$ai_error']).toContain('provider response failed')
    }
    expect(properties['$ai_provider_metadata']).toEqual(
      status === 'incomplete' || status === 'cancelled'
        ? { incomplete_details: { reason: 'max_output_tokens' } }
        : undefined
    )
  })

  test('parse failed response preserves terminal data', async () => {
    const response = terminalResponse('failed')
    const ResponsesMock: any = openaiModule.Responses
    ResponsesMock.prototype.parse = vi.fn().mockResolvedValue(response)

    await client.responses.parse({
      model: 'gpt-4',
      input: 'Hello',
      posthogDistinctId: 'test-id',
    } as any)

    expect(mockPostHogClient.capture).toHaveBeenCalledTimes(1)
    const properties = (mockPostHogClient.capture as vi.Mock).mock.calls[0][0].properties
    expect(properties['$ai_stop_reason']).toBe('failed')
    expect(properties['$ai_is_error']).toBe(true)
    expect(properties['$ai_error']).toContain('provider response failed')
    expect(properties['$ai_provider_metadata']).toEqual({ request_id: 'req_failed' })
  })
})

describe.each(ENTRIES)('PostHogAzureOpenAI - response service tier (%s entry)', (entry) => {
  let mockPostHogClient: PostHog
  let client: ReturnType<typeof createClient>

  const createMockAsyncIterator = <T>(chunks: T[]): { [Symbol.asyncIterator](): AsyncIterator<T> } => ({
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) {
        yield chunk
      }
    },
  })

  const responsesUsage = {
    input_tokens: 20,
    output_tokens: 10,
    total_tokens: 30,
    input_tokens_details: { cached_tokens: 4 },
    output_tokens_details: { reasoning_tokens: 3 },
  }

  const mockResponsesResult = (serviceTier: 'default' | 'flex') => ({
    id: 'resp-service-tier',
    model: 'gpt-4',
    object: 'response',
    created_at: 1234567890,
    status: 'completed',
    output: [],
    usage: responsesUsage,
    service_tier: serviceTier,
  })

  const capturedServiceTier = (): string => {
    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    return captureArgs[0].properties['$ai_model_parameters'].service_tier
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockPostHogClient = new (PostHog as any)()
    client = createClient(entry, {
      apiKey: 'mock-azure-key',
      posthog: mockPostHogClient as any,
    })
  })

  test('prefers the response tier for non-streaming chat completions', async () => {
    const ChatMock: any = openaiModule.Chat
    ;(ChatMock.Completions as any).prototype.create = vi.fn().mockResolvedValue({
      id: 'chatcmpl-service-tier',
      model: 'gpt-4',
      object: 'chat.completion',
      created: 1234567890,
      choices: [],
      service_tier: 'flex',
    })

    await client.chat.completions.create({
      model: 'gpt-4',
      messages: [{ role: 'user', content: 'Hello' }],
      service_tier: 'auto',
      posthogDistinctId: 'test-id',
    })

    expect(capturedServiceTier()).toBe('flex')
    // The explicit signal cost processing prices from, next to the telemetry copy.
    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    expect(captureArgs[0].properties['$ai_service_tier']).toBe('flex')
  })

  test('prefers the final response tier for streaming chat completions', async () => {
    const chunks = [
      {
        id: 'chatcmpl-service-tier',
        model: 'gpt-4',
        object: 'chat.completion.chunk',
        created: 1234567890,
        choices: [],
        service_tier: 'default',
      },
      {
        id: 'chatcmpl-service-tier',
        model: 'gpt-4',
        object: 'chat.completion.chunk',
        created: 1234567890,
        choices: [],
        service_tier: 'flex',
      },
    ]
    const ChatMock: any = openaiModule.Chat
    ;(ChatMock.Completions as any).prototype.create = vi.fn().mockResolvedValue(createMockAsyncIterator(chunks))

    const stream = await client.chat.completions.create({
      model: 'gpt-4',
      messages: [{ role: 'user', content: 'Hello' }],
      service_tier: 'auto',
      stream: true,
      posthogDistinctId: 'test-id',
    })
    for await (const _chunk of stream) {
      // consume the stream so the analytics copy reaches the final chunk
    }
    await flushPromises()

    expect(capturedServiceTier()).toBe('flex')
  })

  test.each([
    {
      api: 'responses.create',
      method: 'create',
      invoke: () =>
        client.responses.create({
          model: 'gpt-4',
          input: 'Hello',
          service_tier: 'auto',
          posthogDistinctId: 'test-id',
        }),
    },
    {
      api: 'responses.parse',
      method: 'parse',
      invoke: () =>
        client.responses.parse({
          model: 'gpt-4',
          input: 'Hello',
          service_tier: 'auto',
          posthogDistinctId: 'test-id',
        } as any),
    },
  ])('prefers the response tier for non-streaming $api', async ({ method, invoke }) => {
    const ResponsesMock: any = openaiModule.Responses
    ResponsesMock.prototype[method] = vi.fn().mockResolvedValue(mockResponsesResult('flex'))

    await invoke()

    expect(capturedServiceTier()).toBe('flex')
    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    expect(captureArgs[0].properties).toMatchObject({
      $ai_usage: responsesUsage,
      $ai_stop_reason: 'completed',
    })
  })

  test('prefers the final response tier for streaming responses', async () => {
    const chunks = [
      { type: 'response.created', response: mockResponsesResult('default') },
      { type: 'response.completed', response: mockResponsesResult('flex') },
    ]
    const ResponsesMock: any = openaiModule.Responses
    ResponsesMock.prototype.create = vi.fn().mockResolvedValue(createMockAsyncIterator(chunks))

    const stream = await client.responses.create({
      model: 'gpt-4',
      input: 'Hello',
      service_tier: 'auto',
      stream: true,
      posthogDistinctId: 'test-id',
    })
    for await (const _chunk of stream) {
      // consume the stream so the analytics copy reaches the final chunk
    }
    await flushPromises()

    expect(capturedServiceTier()).toBe('flex')
  })

  test('captures usage from the final streaming response', async () => {
    const completedResponse = {
      ...mockResponsesResult('default'),
      usage: {
        input_tokens: 20,
        output_tokens: 10,
        total_tokens: 30,
        input_tokens_details: { cached_tokens: 4 },
        output_tokens_details: { reasoning_tokens: 3 },
      },
    }
    const ResponsesMock: any = openaiModule.Responses
    ResponsesMock.prototype.create = vi
      .fn()
      .mockResolvedValue(createMockAsyncIterator([{ type: 'response.completed', response: completedResponse }]))

    const stream = await client.responses.create({
      model: 'gpt-4',
      input: 'Hello',
      stream: true,
      posthogDistinctId: 'test-id',
    })
    for await (const _chunk of stream) {
      // consume the stream so the analytics copy reaches the final chunk
    }
    await flushPromises()

    const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
    const properties = captureArgs[0].properties
    expect(properties['$ai_input_tokens']).toBe(20)
    expect(properties['$ai_output_tokens']).toBe(10)
    expect(properties['$ai_reasoning_tokens']).toBe(3)
    expect(properties['$ai_cache_read_input_tokens']).toBe(4)
  })
})

describe('PostHogAzureOpenAI - wrapOpenAI', () => {
  it('passes audio transcriptions through without capturing', async () => {
    const posthog = new (PostHog as any)()
    const client = wrapOpenAI(new AzureOpenAI({ apiKey: 'test-api-key' }), { posthog })

    const transcription = await client.audio.transcriptions.create({
      file: new File(['audio'], 'speech.mp3'),
      model: 'whisper-1',
    })

    expect(transcription).toEqual({ text: 'transcribed' })
    expect(posthog.capture).not.toHaveBeenCalled()
    expect(posthog.captureImmediate).not.toHaveBeenCalled()
  })
})

describe('PostHogAzureOpenAI - deprecated class', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ;(openaiModule as any).Chat.Completions.prototype.create = vi.fn().mockResolvedValue({
      id: 'chatcmpl-x',
      model: 'gpt-4',
      object: 'chat.completion',
      created: 0,
      choices: [
        {
          index: 0,
          finish_reason: 'stop',
          message: { role: 'assistant', content: 'hi', refusal: null },
          logprobs: null,
        },
      ],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    })
  })

  it('keeps instanceof PostHogAzureOpenAI', () => {
    const client = new PostHogAzureOpenAI({ apiKey: 'test-api-key', posthog: new (PostHog as any)() })
    expect(client instanceof PostHogAzureOpenAI).toBe(true)
  })

  it('wrapOpenAI returns the instance for its own posthog client and captures to another one only', async () => {
    const params = { model: 'gpt-4', messages: [{ role: 'user' as const, content: 'hi' }] }
    const posthog = new (PostHog as any)()
    const other = new (PostHog as any)()
    const client = new PostHogAzureOpenAI({ apiKey: 'test-api-key', posthog })

    const same = wrapOpenAI(client, { posthog })
    expect(same).toBe(client)
    await same.chat.completions.create(params)
    expect(posthog.capture).toHaveBeenCalledTimes(1)

    await wrapOpenAI(client, { posthog: other }).chat.completions.create(params)
    expect(posthog.capture).toHaveBeenCalledTimes(1)
    expect(other.capture).toHaveBeenCalledTimes(1)
  })

  it('keeps a subclass with private fields working and captures once', async () => {
    class Mine extends PostHogAzureOpenAI {
      #secret = 1
      helper() {
        return this.#secret
      }
      ask() {
        return this.chat.completions.create({
          model: 'gpt-4',
          messages: [{ role: 'user', content: 'hi' }],
          posthogDistinctId: 'u',
        })
      }
    }
    const posthog = new (PostHog as any)()
    const client = new Mine({ apiKey: 'test-api-key', posthog })

    expect(client.helper()).toBe(1)
    expect(client instanceof Mine).toBe(true)
    await client.ask()

    expect(posthog.capture).toHaveBeenCalledTimes(1)
    const [providerParams] = (openaiModule as any).Chat.Completions.prototype.create.mock.calls[0]
    expect(Object.keys(providerParams).filter((key) => key.startsWith('posthog'))).toEqual([])
  })
})
