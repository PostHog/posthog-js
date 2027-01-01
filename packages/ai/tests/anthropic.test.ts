import { PostHog } from 'posthog-node'
import PostHogAnthropic, { WrappedMessages } from '../src/anthropic'
import { wrapAnthropic } from '../src/anthropic/wrap'
import { resetDeprecationWarnings } from '../src/deprecation'
import { isInstrumented } from '../src/instrument'
import AnthropicOriginal from '@anthropic-ai/sdk'
import { Stream as AnthropicStream } from '@anthropic-ai/sdk/streaming'
import { version } from '../package.json'
import {
  EVENT_OPTION_CASES,
  USER_EVENT_OPTIONS,
  asPostHogNodeMajor,
  capturedEvents,
  collectUnhandledRejections,
  expectUserEventOptions,
} from './test-utils'

// Type definitions
interface MockAnthropicResponseOptions {
  content?: string
  tools?: Array<{
    id: string
    name: string
    input: Record<string, any>
  }>
  usage?: {
    input_tokens: number
    output_tokens: number
    output_tokens_details?: { thinking_tokens: number } | null
    cache_creation_input_tokens?: number
    cache_read_input_tokens?: number
    cache_creation?: {
      ephemeral_5m_input_tokens: number
      ephemeral_1h_input_tokens: number
    }
    server_tool_use?: {
      web_search_requests?: number
    }
  }
  model?: string
  id?: string
  stopReason?: string
}

interface MockStreamChunk {
  type: string
  content_block?: AnthropicOriginal.Messages.ContentBlock
  delta?: {
    type: string
    text?: string
    partial_json?: string
    stop_reason?: string
  }
  index?: number
  message?: Partial<AnthropicOriginal.Messages.Message>
  usage?: Partial<AnthropicOriginal.Messages.Usage> & {
    server_tool_use?: {
      web_search_requests?: number
    }
  }
}

interface CaptureExpectations {
  distinctId?: string
  event?: string
  provider?: string
  model?: string
  inputTokens?: number
  outputTokens?: number
  cacheReadInputTokens?: number
  cacheCreationInputTokens?: number
  webSearchCount?: number
  httpStatus?: number
  hasInput?: boolean
  hasOutput?: boolean
  properties?: Record<string, any>
  groups?: Record<string, any>
}

interface MockAsyncIterator<T> {
  [Symbol.asyncIterator](): AsyncIterator<T>
}

vi.mock('posthog-node', () => {
  return {
    PostHog: vi.fn().mockImplementation(() => {
      return {
        capture: vi.fn(),
        captureImmediate: vi.fn(),
        privacy_mode: false, // Note: This is the correct property name per PostHog Node SDK
      }
    }),
  }
})

vi.mock('@anthropic-ai/sdk', () => {
  // Mock Messages class
  class MockMessages {
    _client: unknown
    constructor(client?: unknown) {
      this._client = client
    }
    create(..._args: any[]): any {
      /* will be stubbed in tests */
      return undefined
    }
  }

  // Mock Anthropic class
  class MockAnthropic {
    baseURL: string
    messages: any
    constructor(options: { baseURL?: string } = {}) {
      this.baseURL = options.baseURL ?? 'https://api.anthropic.com'
      this.messages = new MockMessages(this)
    }
    static Messages = MockMessages
  }

  return {
    __esModule: true,
    default: MockAnthropic,
  }
})

const ENTRIES = ['class', 'wrap'] as const

const createClient = (entry: (typeof ENTRIES)[number], posthog: PostHog, options: { baseURL?: string } = {}) => {
  const apiKey = process.env.ANTHROPIC_API_KEY || 'test-api-key'
  return entry === 'class'
    ? new PostHogAnthropic({ apiKey, posthog, ...options })
    : wrapAnthropic(new AnthropicOriginal({ apiKey, ...options }), { posthog })
}

/**
 * Creates a mock Anthropic message response for testing
 * @param options - Configuration for the mock response including content, tools, usage, etc.
 * @returns A fully formed mock Message object
 */
const createMockResponse = (options: MockAnthropicResponseOptions = {}): AnthropicOriginal.Messages.Message => {
  const content: AnthropicOriginal.Messages.ContentBlock[] = []

  if (options.content) {
    content.push({ type: 'text', text: options.content } as AnthropicOriginal.Messages.TextBlock)
  }

  if (options.tools) {
    content.push(
      ...options.tools.map(
        (tool) =>
          ({
            type: 'tool_use',
            id: tool.id,
            name: tool.name,
            input: tool.input,
          }) as AnthropicOriginal.Messages.ToolUseBlock
      )
    )
  }

  return {
    id: options.id || 'msg_test_123',
    type: 'message',
    role: 'assistant',
    model: options.model || 'claude-3-opus-20240229',
    content,
    stop_reason: options.stopReason || 'end_turn',
    stop_sequence: null,
    usage: options.usage || { input_tokens: 20, output_tokens: 10 },
  } as AnthropicOriginal.Messages.Message
}

/**
 * Creates mock stream chunks that simulate Anthropic's streaming response format
 * @param options - Configuration for the mock stream response
 * @returns Array of mock stream chunks in the order they would be received
 */
const createMockStreamChunks = (options: MockAnthropicResponseOptions = {}): MockStreamChunk[] => {
  const chunks: MockStreamChunk[] = []

  // Message start
  chunks.push({
    type: 'message_start',
    message: {
      id: options.id || 'msg_test_123',
      type: 'message',
      role: 'assistant',
      model: options.model || 'claude-3-opus-20240229',
      usage: {
        input_tokens: options.usage?.input_tokens || 20,
        cache_creation_input_tokens: options.usage?.cache_creation_input_tokens || 0,
        cache_read_input_tokens: options.usage?.cache_read_input_tokens || 0,
        ...(options.usage?.cache_creation ? { cache_creation: options.usage.cache_creation } : {}),
        output_tokens: 0,
        ...(options.usage?.server_tool_use?.web_search_requests
          ? {
              server_tool_use: { web_search_requests: options.usage.server_tool_use.web_search_requests },
            }
          : {}),
      } as any,
    },
  })

  // Add text content chunks
  if (options.content) {
    chunks.push(
      {
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'text', text: '' } as AnthropicOriginal.Messages.TextBlock,
      },
      ...options.content.split(' ').map((word, i, arr) => ({
        type: 'content_block_delta' as const,
        index: 0,
        delta: { type: 'text_delta', text: word + (i < arr.length - 1 ? ' ' : '') },
      })),
      { type: 'content_block_stop', index: 0 }
    )
  }

  // Add tool chunks
  if (options.tools) {
    options.tools.forEach((tool, toolIndex) => {
      const blockIndex = options.content ? 1 + toolIndex : toolIndex
      const inputString = JSON.stringify(tool.input)
      const chunkSize = Math.ceil(inputString.length / 3)

      chunks.push(
        {
          type: 'content_block_start',
          index: blockIndex,
          content_block: { type: 'tool_use', id: tool.id, name: tool.name } as AnthropicOriginal.Messages.ToolUseBlock,
        },
        ...Array.from({ length: Math.ceil(inputString.length / chunkSize) }, (_, i) => ({
          type: 'content_block_delta' as const,
          index: blockIndex,
          delta: { type: 'input_json_delta', partial_json: inputString.slice(i * chunkSize, (i + 1) * chunkSize) },
        })),
        { type: 'content_block_stop', index: blockIndex }
      )
    })
  }

  // Message end
  chunks.push(
    {
      type: 'message_delta',
      delta: {
        stop_reason: options.stopReason || 'end_turn',
        type: 'stop_reason',
      },
      usage: {
        output_tokens: options.usage?.output_tokens || 10,
        ...(options.usage?.output_tokens_details ? { output_tokens_details: options.usage.output_tokens_details } : {}),
      },
    },
    { type: 'message_stop' }
  )

  return chunks
}

/**
 * Asserts that PostHog capture was called with expected parameters
 * @param mockClient - The mocked PostHog client
 * @param expectations - Object containing expected values for the capture call
 */
const assertPostHogCapture = (mockClient: PostHog, expectations: CaptureExpectations): void => {
  const captureMock = mockClient.capture as vi.Mock
  expect(captureMock).toHaveBeenCalledTimes(1)

  const [captureArgs] = captureMock.mock.calls
  const { distinctId, event, properties, groups } = captureArgs[0]

  // Map of expectation keys to property keys
  const propertyMap: Record<string, string> = {
    provider: '$ai_provider',
    model: '$ai_model',
    inputTokens: '$ai_input_tokens',
    outputTokens: '$ai_output_tokens',
    cacheReadInputTokens: '$ai_cache_read_input_tokens',
    cacheCreationInputTokens: '$ai_cache_creation_input_tokens',
    webSearchCount: '$ai_web_search_count',
    httpStatus: '$ai_http_status',
  }

  // Check simple expectations
  if (expectations.distinctId !== undefined) expect(distinctId).toBe(expectations.distinctId)
  if (expectations.event !== undefined) expect(event).toBe(expectations.event)
  if (expectations.groups !== undefined) expect(groups).toEqual(expectations.groups)

  // Check mapped properties
  Object.entries(propertyMap).forEach(([key, propKey]) => {
    if (expectations[key as keyof CaptureExpectations] !== undefined) {
      expect(properties[propKey]).toBe(expectations[key as keyof CaptureExpectations])
    }
  })

  // Check input/output presence
  if (expectations.hasInput !== undefined) {
    if (expectations.hasInput) {
      expect(properties['$ai_input']).toBeDefined()
      expect(properties['$ai_input']).not.toBeNull()
    } else {
      expect(properties['$ai_input']).toBeNull()
    }
  }

  if (expectations.hasOutput !== undefined) {
    if (expectations.hasOutput) {
      expect(properties['$ai_output_choices']).toBeDefined()
      expect(properties['$ai_output_choices']).not.toBeNull()
    } else {
      expect(properties['$ai_output_choices']).toBeNull()
    }
  }

  // Check custom properties
  if (expectations.properties) {
    Object.entries(expectations.properties).forEach(([key, value]) => {
      expect(properties[key]).toBe(value)
    })
  }

  // Always check that latency is a number
  expect(typeof properties['$ai_latency']).toBe('number')

  // Always check $ai_lib and $ai_lib_version
  expect(properties['$ai_lib']).toBe('posthog-ai')
  expect(properties['$ai_lib_version']).toBe(version)
}

describe.each(ENTRIES)('PostHogAnthropic (%s entry)', (entry) => {
  let mockPostHogClient: PostHog
  let client: ReturnType<typeof createClient>
  let mockResponse: AnthropicOriginal.Messages.Message
  let mockStreamChunks: MockStreamChunk[]

  // Helper to wait for async operations to complete
  const waitForAsyncCapture = () => new Promise(process.nextTick)

  // Helper to create async iterator from chunks
  const createMockAsyncIterator = <T>(chunks: T[]): MockAsyncIterator<T> => {
    let index = 0
    return {
      async *[Symbol.asyncIterator]() {
        while (index < chunks.length) {
          yield chunks[index++]
        }
      },
    }
  }

  beforeAll(() => {
    if (!process.env.ANTHROPIC_API_KEY) {
      console.warn('⚠️ Skipping Anthropic tests: No ANTHROPIC_API_KEY environment variable set')
    }
  })

  beforeEach(() => {
    vi.clearAllMocks()

    // Reset the default mocks
    mockPostHogClient = new (PostHog as any)()
    client = createClient(entry, mockPostHogClient)

    // Set up default mock response
    mockResponse = createMockResponse({
      content: 'Hello from Claude!',
    })

    // Set up default mock stream chunks
    mockStreamChunks = createMockStreamChunks({
      content: 'Hello from Claude!',
    })

    // Mock the create method
    const MessagesMock = AnthropicOriginal.Messages as vi.MockedClass<typeof AnthropicOriginal.Messages>
    ;(MessagesMock.prototype.create as unknown as vi.Mock) = vi.fn().mockImplementation((params: any) => {
      if (params.stream) {
        const mockStream = createMockAsyncIterator(mockStreamChunks)
        return Promise.resolve(mockStream)
      }
      return Promise.resolve(mockResponse)
    })
  })

  // Wrap each test with conditional skip
  const conditionalTest = process.env.ANTHROPIC_API_KEY ? test : test.skip

  describe('Message Creation', () => {
    conditionalTest('should handle non-streaming message creation', async () => {
      const response = await client.messages.create({
        model: 'claude-3-opus-20240229',
        messages: [{ role: 'user', content: 'Hello Claude' }],
        max_tokens: 100,
        posthogDistinctId: 'test-user-123',
        posthogProperties: { custom_prop: 'test_value' },
      })

      expect(response).toEqual(mockResponse)

      assertPostHogCapture(mockPostHogClient, {
        distinctId: 'test-user-123',
        event: '$ai_generation',
        provider: 'anthropic',
        model: 'claude-3-opus-20240229',
        inputTokens: 20,
        outputTokens: 10,
        httpStatus: 200,
        hasInput: true,
        hasOutput: true,
        properties: { custom_prop: 'test_value' },
      })

      const captureMock = mockPostHogClient.capture as vi.Mock
      const [captureArgs] = captureMock.mock.calls
      const { properties } = captureArgs[0]
      expect(properties['$ai_usage']).toBeDefined()
      expect(properties['$ai_tokens_source']).toBe('sdk')
    })

    conditionalTest('preserves images when the client enables multimodal capture', async () => {
      Object.assign(mockPostHogClient, { enableFullAiCapture: true })
      const dataUrl = 'a'.repeat(80)

      await client.messages.create({
        model: 'claude-3-opus-20240229',
        messages: [
          {
            role: 'user',
            content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: dataUrl } }],
          } as any,
        ],
        max_tokens: 100,
        posthogDistinctId: 'test-user-123',
      })

      const captureMock = mockPostHogClient.capture as vi.Mock
      const [captureArgs] = captureMock.mock.calls
      expect(JSON.stringify(captureArgs[0].properties['$ai_input'])).toContain(dataUrl)
    })

    conditionalTest('redacts images when the client does not enable multimodal capture', async () => {
      const dataUrl = 'a'.repeat(80)

      await client.messages.create({
        model: 'claude-3-opus-20240229',
        messages: [
          {
            role: 'user',
            content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: dataUrl } }],
          } as any,
        ],
        max_tokens: 100,
        posthogDistinctId: 'test-user-123',
      })

      const captureMock = mockPostHogClient.capture as vi.Mock
      const [captureArgs] = captureMock.mock.calls
      expect(JSON.stringify(captureArgs[0].properties['$ai_input'])).toContain('redacted')
    })

    conditionalTest('should set tokens_source to passthrough when token properties are overridden', async () => {
      const response = await client.messages.create({
        model: 'claude-3-opus-20240229',
        messages: [{ role: 'user', content: 'Hello Claude' }],
        max_tokens: 100,
        posthogDistinctId: 'test-user-123',
        posthogProperties: { $ai_input_tokens: 99999 },
      })

      expect(response).toEqual(mockResponse)

      const captureMock = mockPostHogClient.capture as vi.Mock
      const [captureArgs] = captureMock.mock.calls
      const { properties } = captureArgs[0]
      expect(properties['$ai_tokens_source']).toBe('passthrough')
      expect(properties['$ai_input_tokens']).toBe(99999)
    })

    conditionalTest('should handle system prompts correctly', async () => {
      mockResponse = createMockResponse({
        content: 'I am a helpful assistant.',
      })

      await client.messages.create({
        model: 'claude-3-opus-20240229',
        system: 'You are a helpful assistant.',
        messages: [{ role: 'user', content: 'Who are you?' }],
        max_tokens: 100,
        posthogDistinctId: 'test-user-123',
      })

      const captureMock = mockPostHogClient.capture as vi.Mock
      const [captureArgs] = captureMock.mock.calls
      const { properties } = captureArgs[0]

      // Check that system prompt is included in input
      expect(properties['$ai_input']).toEqual([
        { role: 'system', content: 'You are a helpful assistant.' },
        { role: 'user', content: 'Who are you?' },
      ])
    })

    conditionalTest('should handle multi-turn conversations', async () => {
      const messages = [
        { role: 'user' as const, content: 'Hello' },
        { role: 'assistant' as const, content: 'Hi there!' },
        { role: 'user' as const, content: 'How are you?' },
      ]

      await client.messages.create({
        model: 'claude-3-opus-20240229',
        messages,
        max_tokens: 100,
        posthogDistinctId: 'test-user-123',
      })

      const captureMock = mockPostHogClient.capture as vi.Mock
      const [captureArgs] = captureMock.mock.calls
      const { properties } = captureArgs[0]

      expect(properties['$ai_input']).toEqual(messages)
    })
  })

  describe('Streaming Responses', () => {
    conditionalTest('should handle streaming responses', async () => {
      const stream = await client.messages.create({
        model: 'claude-3-opus-20240229',
        messages: [{ role: 'user', content: 'Hello' }],
        max_tokens: 100,
        stream: true,
        posthogDistinctId: 'test-user-123',
      })

      // Consume the stream
      const chunks = []
      for await (const chunk of stream) {
        chunks.push(chunk)
      }

      // Allow async capture to complete
      await waitForAsyncCapture()

      assertPostHogCapture(mockPostHogClient, {
        distinctId: 'test-user-123',
        event: '$ai_generation',
        provider: 'anthropic',
        model: 'claude-3-opus-20240229',
        inputTokens: 20,
        outputTokens: 10,
        httpStatus: 200,
        hasInput: true,
        hasOutput: true,
      })
    })

    conditionalTest('should track time to first token in streaming', async () => {
      mockStreamChunks = createMockStreamChunks({
        content: 'Hello from Claude!',
      })

      const stream = await client.messages.create({
        model: 'claude-3-opus-20240229',
        messages: [{ role: 'user', content: 'Say hello' }],
        max_tokens: 100,
        stream: true,
        posthogDistinctId: 'test-ttft-user',
      })

      // Consume the stream
      for await (const _chunk of stream) {
        // Just consume
      }

      // Allow async capture to complete
      await waitForAsyncCapture()

      const captureMock = mockPostHogClient.capture as vi.Mock
      expect(captureMock).toHaveBeenCalledTimes(1)

      const [captureArgs] = captureMock.mock.calls
      const { properties } = captureArgs[0]

      // Time to first token should be present and be a number
      expect(typeof properties['$ai_time_to_first_token']).toBe('number')
      expect(properties['$ai_time_to_first_token']).toBeGreaterThanOrEqual(0)
      // Time to first token should be less than or equal to total latency
      expect(properties['$ai_time_to_first_token']).toBeLessThanOrEqual(properties['$ai_latency'])
    })

    conditionalTest('should handle streaming with tool calls', async () => {
      mockStreamChunks = createMockStreamChunks({
        content: 'I will check the weather for you.',
        tools: [
          {
            id: 'tool_123',
            name: 'get_weather',
            input: { location: 'San Francisco', units: 'celsius' },
          },
        ],
      })

      const stream = await client.messages.create({
        model: 'claude-3-opus-20240229',
        messages: [{ role: 'user', content: 'What is the weather?' }],
        tools: [
          {
            name: 'get_weather',
            description: 'Get the weather',
            input_schema: {
              type: 'object',
              properties: {
                location: { type: 'string' },
                units: { type: 'string' },
              },
            },
          },
        ] as AnthropicOriginal.Tool[],
        max_tokens: 100,
        stream: true,
        posthogDistinctId: 'test-user-123',
      })

      // Consume the stream
      for await (const _chunk of stream) {
        // Just consume
      }

      // Allow async capture to complete
      await waitForAsyncCapture()

      const captureMock = mockPostHogClient.capture as vi.Mock
      const [captureArgs] = captureMock.mock.calls
      const { properties } = captureArgs[0]

      // Check that tools are captured
      expect(properties['$ai_tools']).toBeDefined()
      expect(properties['$ai_output_choices']).toEqual([
        {
          role: 'assistant',
          content: [
            { type: 'text', text: 'I will check the weather for you.' },
            {
              type: 'function',
              id: 'tool_123',
              function: {
                name: 'get_weather',
                arguments: { location: 'San Francisco', units: 'celsius' },
              },
            },
          ],
        },
      ])
    })

    it('should capture tool call arguments that follow a thinking block', async () => {
      mockStreamChunks = [
        {
          type: 'message_start',
          message: { id: 'msg_test_123', type: 'message', role: 'assistant', usage: { input_tokens: 20 } as any },
        },
        { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } as any },
        { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'Use the tool.' } as any },
        { type: 'content_block_stop', index: 0 },
        { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } as any },
        { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Checking.' } },
        { type: 'content_block_stop', index: 1 },
        {
          type: 'content_block_start',
          index: 2,
          content_block: { type: 'tool_use', id: 'tool_123', name: 'get_weather' } as any,
        },
        { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"location":' } },
        { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '"Paris"}' } },
        { type: 'content_block_stop', index: 2 },
        {
          type: 'message_delta',
          delta: { type: 'stop_reason', stop_reason: 'tool_use' },
          usage: { output_tokens: 10 },
        },
        { type: 'message_stop' },
      ]

      const stream = await client.messages.create({
        model: 'claude-sonnet-4-5',
        messages: [{ role: 'user', content: 'What is the weather?' }],
        max_tokens: 2048,
        thinking: { type: 'enabled', budget_tokens: 1024 },
        stream: true,
        posthogDistinctId: 'test-user-123',
      })

      for await (const _chunk of stream) {
        // Consume the stream so the monitoring branch sees every block.
      }
      await waitForAsyncCapture()

      const captureMock = mockPostHogClient.capture as vi.Mock
      const [captureArgs] = captureMock.mock.calls

      expect(captureArgs[0].properties['$ai_output_choices']).toEqual([
        {
          role: 'assistant',
          content: [
            { type: 'reasoning', text: 'Use the tool.' },
            { type: 'text', text: 'Checking.' },
            {
              type: 'function',
              id: 'tool_123',
              function: { name: 'get_weather', arguments: { location: 'Paris' } },
            },
          ],
        },
      ])
    })

    it('should not log a parse error for a streamed tool call with no arguments', async () => {
      mockStreamChunks = [
        {
          type: 'message_start',
          message: { id: 'msg_test_123', type: 'message', role: 'assistant', usage: { input_tokens: 20 } as any },
        },
        {
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'tool_use', id: 'tool_123', name: 'get_time' } as any,
        },
        { type: 'content_block_stop', index: 0 },
        {
          type: 'message_delta',
          delta: { type: 'stop_reason', stop_reason: 'tool_use' },
          usage: { output_tokens: 10 },
        },
        { type: 'message_stop' },
      ]
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

      const stream = await client.messages.create({
        model: 'claude-sonnet-4-5',
        messages: [{ role: 'user', content: 'What time is it?' }],
        max_tokens: 2048,
        stream: true,
        posthogDistinctId: 'test-user-123',
      })

      for await (const _chunk of stream) {
        // Consume the stream so the monitoring branch sees every block.
      }
      await waitForAsyncCapture()

      expect(errorSpy).not.toHaveBeenCalled()
      errorSpy.mockRestore()
    })

    it('should capture streamed thinking as reasoning and time the first token from it', async () => {
      const chunks: MockStreamChunk[] = [
        {
          type: 'message_start',
          message: { id: 'msg_test_123', type: 'message', role: 'assistant', usage: { input_tokens: 20 } as any },
        },
        { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } as any },
        { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'The user ' } as any },
        {
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'thinking_delta', thinking: 'wants a greeting.' } as any,
        },
        { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig' } as any },
        { type: 'content_block_stop', index: 0 },
        { type: 'content_block_start', index: 1, content_block: { type: 'redacted_thinking', data: 'enc' } as any },
        { type: 'content_block_stop', index: 1 },
        // display: 'omitted' streams only a signature
        { type: 'content_block_start', index: 2, content_block: { type: 'thinking', thinking: '' } as any },
        { type: 'content_block_delta', index: 2, delta: { type: 'signature_delta', signature: 'sig' } as any },
        { type: 'content_block_stop', index: 2 },
        { type: 'content_block_start', index: 3, content_block: { type: 'text', text: '' } as any },
        { type: 'content_block_delta', index: 3, delta: { type: 'text_delta', text: 'Hello!' } },
        { type: 'content_block_stop', index: 3 },
        {
          type: 'message_delta',
          delta: { type: 'stop_reason', stop_reason: 'end_turn' },
          usage: { output_tokens: 10 },
        },
        { type: 'message_stop' },
      ]
      vi.useFakeTimers({ toFake: ['Date'] })
      try {
        ;(AnthropicOriginal.Messages.prototype.create as unknown as vi.Mock).mockImplementation(() =>
          Promise.resolve({
            async *[Symbol.asyncIterator]() {
              for (const chunk of chunks) {
                // The answer starts 5s after thinking does
                if (chunk.type === 'content_block_start' && chunk.index === 3) {
                  vi.setSystemTime(Date.now() + 5000)
                }
                yield chunk
              }
            },
          })
        )

        const stream = await client.messages.create({
          model: 'claude-sonnet-4-5',
          messages: [{ role: 'user', content: 'Say hello' }],
          max_tokens: 2048,
          thinking: { type: 'enabled', budget_tokens: 1024 },
          stream: true,
          posthogDistinctId: 'test-user-123',
        })

        for await (const _chunk of stream) {
          // Consume the stream so the monitoring branch sees every block.
        }
        await waitForAsyncCapture()
      } finally {
        vi.useRealTimers()
      }

      const [captureArgs] = (mockPostHogClient.capture as vi.Mock).mock.calls
      const { properties } = captureArgs[0]
      expect(properties['$ai_output_choices']).toEqual([
        {
          role: 'assistant',
          content: [
            { type: 'reasoning', text: 'The user wants a greeting.' },
            { type: 'text', text: 'Hello!' },
          ],
        },
      ])
      expect(properties['$ai_time_to_first_token']).toBeLessThan(5)
    })
  })

  describe('Tool Usage', () => {
    conditionalTest('should handle tool calls in non-streaming mode', async () => {
      mockResponse = createMockResponse({
        content: 'I will search for that information.',
        tools: [
          {
            id: 'tool_456',
            name: 'search',
            input: { query: 'PostHog features' },
          },
        ],
      })

      await client.messages.create({
        model: 'claude-3-opus-20240229',
        messages: [{ role: 'user', content: 'Tell me about PostHog' }],
        tools: [
          {
            name: 'search',
            description: 'Search for information',
            input_schema: {
              type: 'object',
              properties: {
                query: { type: 'string' },
              },
            },
          },
        ] as AnthropicOriginal.Tool[],
        max_tokens: 100,
        posthogDistinctId: 'test-user-123',
      })

      const captureMock = mockPostHogClient.capture as vi.Mock
      const [captureArgs] = captureMock.mock.calls
      const { properties } = captureArgs[0]

      expect(properties['$ai_tools']).toBeDefined()
      expect(properties['$ai_output_choices']).toEqual([
        {
          role: 'assistant',
          content: [
            { type: 'text', text: 'I will search for that information.' },
            {
              type: 'function',
              id: 'tool_456',
              function: {
                name: 'search',
                arguments: { query: 'PostHog features' },
              },
            },
          ],
        },
      ])
    })

    conditionalTest('should handle multiple tool calls', async () => {
      mockResponse = createMockResponse({
        content: 'Let me check both of those for you.',
        tools: [
          {
            id: 'tool_1',
            name: 'get_weather',
            input: { location: 'New York' },
          },
          {
            id: 'tool_2',
            name: 'get_weather',
            input: { location: 'London' },
          },
        ],
      })

      await client.messages.create({
        model: 'claude-3-opus-20240229',
        messages: [{ role: 'user', content: 'Weather in New York and London?' }],
        tools: [
          {
            name: 'get_weather',
            description: 'Get weather',
            input_schema: {
              type: 'object',
              properties: {
                location: { type: 'string' },
              },
            },
          },
        ] as AnthropicOriginal.Tool[],
        max_tokens: 100,
        posthogDistinctId: 'test-user-123',
      })

      const captureMock = mockPostHogClient.capture as vi.Mock
      const [captureArgs] = captureMock.mock.calls
      const { properties } = captureArgs[0]

      const outputChoices = properties['$ai_output_choices'][0]
      expect(outputChoices.content).toHaveLength(3) // 1 text + 2 tool calls
      expect(outputChoices.content.filter((c: any) => c.type === 'function')).toHaveLength(2)
    })
  })

  describe('Privacy Mode', () => {
    conditionalTest('should respect local privacy mode', async () => {
      await client.messages.create({
        model: 'claude-3-opus-20240229',
        messages: [{ role: 'user', content: 'Sensitive information' }],
        max_tokens: 100,
        posthogDistinctId: 'test-user-123',
        posthogPrivacyMode: true,
      })

      assertPostHogCapture(mockPostHogClient, {
        hasInput: false,
        hasOutput: false,
      })
    })

    conditionalTest('should respect global privacy mode', async () => {
      // Set global privacy mode
      ;(mockPostHogClient as any).privacy_mode = true

      await client.messages.create({
        model: 'claude-3-opus-20240229',
        messages: [{ role: 'user', content: 'Sensitive information' }],
        max_tokens: 100,
        posthogDistinctId: 'test-user-123',
        posthogPrivacyMode: false, // Try to override, but global should take precedence
      })

      assertPostHogCapture(mockPostHogClient, {
        hasInput: false,
        hasOutput: false,
      })
    })
  })

  describe('Token Tracking', () => {
    conditionalTest('should track standard token usage', async () => {
      mockResponse = createMockResponse({
        content: 'Response',
        usage: {
          input_tokens: 50,
          output_tokens: 25,
        },
      })

      await client.messages.create({
        model: 'claude-3-opus-20240229',
        messages: [{ role: 'user', content: 'Hello' }],
        max_tokens: 100,
        posthogDistinctId: 'test-user-123',
      })

      assertPostHogCapture(mockPostHogClient, {
        inputTokens: 50,
        outputTokens: 25,
      })
    })

    it('should track thinking tokens as reasoning tokens', async () => {
      mockResponse = createMockResponse({
        content: 'Response',
        usage: { input_tokens: 20, output_tokens: 600, output_tokens_details: { thinking_tokens: 512 } },
      })

      await client.messages.create({
        model: 'claude-3-opus-20240229',
        messages: [{ role: 'user', content: 'Hello' }],
        max_tokens: 1000,
        posthogDistinctId: 'test-user-123',
      })

      const [captureArgs] = (mockPostHogClient.capture as any).mock.calls
      expect(captureArgs[0].properties['$ai_output_tokens']).toBe(600)
      expect(captureArgs[0].properties['$ai_reasoning_tokens']).toBe(512)
    })

    it('should track thinking tokens in streaming mode', async () => {
      mockStreamChunks = createMockStreamChunks({
        content: 'Streaming response',
        usage: { input_tokens: 20, output_tokens: 600, output_tokens_details: { thinking_tokens: 512 } },
      })

      const stream = await client.messages.create({
        model: 'claude-3-opus-20240229',
        messages: [{ role: 'user', content: 'Hello' }],
        max_tokens: 1000,
        stream: true,
        posthogDistinctId: 'test-user-123',
      })
      for await (const _chunk of stream) {
        // consume
      }
      await waitForAsyncCapture()

      const [captureArgs] = (mockPostHogClient.capture as any).mock.calls
      expect(captureArgs[0].properties['$ai_output_tokens']).toBe(600)
      expect(captureArgs[0].properties['$ai_reasoning_tokens']).toBe(512)
    })

    it('should omit reasoning tokens when output_tokens_details is null', async () => {
      mockResponse = createMockResponse({
        content: 'Response',
        usage: { input_tokens: 20, output_tokens: 30, output_tokens_details: null },
      })

      await client.messages.create({
        model: 'claude-3-opus-20240229',
        messages: [{ role: 'user', content: 'Hello' }],
        max_tokens: 100,
        posthogDistinctId: 'test-user-123',
      })

      const [captureArgs] = (mockPostHogClient.capture as any).mock.calls
      expect(captureArgs[0].properties).not.toHaveProperty('$ai_reasoning_tokens')
    })

    conditionalTest('should track cache tokens', async () => {
      mockResponse = createMockResponse({
        content: 'Response',
        usage: {
          input_tokens: 100,
          output_tokens: 30,
          cache_creation_input_tokens: 20,
          cache_read_input_tokens: 15,
        },
      })

      await client.messages.create({
        model: 'claude-3-opus-20240229',
        messages: [{ role: 'user', content: 'Hello' }],
        max_tokens: 100,
        posthogDistinctId: 'test-user-123',
      })

      assertPostHogCapture(mockPostHogClient, {
        inputTokens: 100,
        outputTokens: 30,
        cacheCreationInputTokens: 20,
        cacheReadInputTokens: 15,
      })
    })

    conditionalTest('should track tokens in streaming mode', async () => {
      mockStreamChunks = createMockStreamChunks({
        content: 'Streaming response',
        usage: {
          input_tokens: 75,
          output_tokens: 40,
          cache_creation_input_tokens: 10,
          cache_read_input_tokens: 5,
        },
      })

      const stream = await client.messages.create({
        model: 'claude-3-opus-20240229',
        messages: [{ role: 'user', content: 'Hello' }],
        max_tokens: 100,
        stream: true,
        posthogDistinctId: 'test-user-123',
      })

      // Consume the stream
      for await (const _chunk of stream) {
        // Just consume
      }

      // Allow async capture to complete
      await waitForAsyncCapture()

      assertPostHogCapture(mockPostHogClient, {
        inputTokens: 75,
        outputTokens: 40,
        cacheCreationInputTokens: 10,
        cacheReadInputTokens: 5,
      })
    })

    it('should retain cache creation TTL usage after the final streaming delta', async () => {
      mockStreamChunks = createMockStreamChunks({
        content: 'Streaming response',
        usage: {
          input_tokens: 75,
          output_tokens: 40,
          cache_creation_input_tokens: 30,
          cache_read_input_tokens: 5,
          cache_creation: {
            ephemeral_5m_input_tokens: 10,
            ephemeral_1h_input_tokens: 20,
          },
        },
      })

      const stream = await client.messages.create({
        model: 'claude-3-opus-20240229',
        messages: [{ role: 'user', content: 'Hello' }],
        max_tokens: 100,
        stream: true,
        posthogDistinctId: 'test-user-123',
      })

      for await (const _chunk of stream) {
        // Consume the stream so the monitoring branch reaches message_delta.
      }
      await waitForAsyncCapture()

      const captureMock = mockPostHogClient.capture as vi.Mock
      const [captureArgs] = captureMock.mock.calls

      expect(captureArgs[0].properties['$ai_usage']).toEqual({
        input_tokens: 75,
        output_tokens: 40,
        cache_creation_input_tokens: 30,
        cache_read_input_tokens: 5,
        cache_creation: {
          ephemeral_5m_input_tokens: 10,
          ephemeral_1h_input_tokens: 20,
        },
      })
      expect(captureArgs[0].properties['$ai_cache_creation_input_tokens']).toBe(30)
      expect(captureArgs[0].properties['$ai_output_tokens']).toBe(40)
    })
  })

  describe('Telemetry failure isolation', () => {
    test('preserves the provider result when captureImmediate rejects', async () => {
      ;(mockPostHogClient.captureImmediate as vi.Mock).mockRejectedValue(new Error('telemetry failed'))

      const response = await client.messages.create({
        model: 'claude-3-opus-20240229',
        messages: [{ role: 'user', content: 'Hello' }],
        max_tokens: 100,
        posthogCaptureImmediate: true,
      })

      expect(response).toBe(mockResponse)
      expect(mockPostHogClient.captureImmediate).toHaveBeenCalledTimes(1)
    })

    test('preserves the provider error when captureImmediate rejects', async () => {
      const providerError = new Error('provider failed')
      const MessagesMock = AnthropicOriginal.Messages as vi.MockedClass<typeof AnthropicOriginal.Messages>
      ;(MessagesMock.prototype.create as unknown as vi.Mock) = vi.fn().mockRejectedValue(providerError)
      ;(mockPostHogClient.captureImmediate as vi.Mock).mockRejectedValue(new Error('telemetry failed'))

      const rejection = await client.messages
        .create({
          model: 'claude-3-opus-20240229',
          messages: [{ role: 'user', content: 'Hello' }],
          max_tokens: 100,
          posthogCaptureImmediate: true,
        })
        .catch((error: unknown) => error)

      expect(rejection).toBe(providerError)
      expect(mockPostHogClient.captureImmediate).toHaveBeenCalledTimes(1)
    })
  })

  describe('Error Handling', () => {
    test('streaming requests capture an error event when the request fails before the stream opens', async () => {
      const apiError = new Error('Invalid API key') as Error & { status: number }
      apiError.status = 401

      const MessagesMock = AnthropicOriginal.Messages as vi.MockedClass<typeof AnthropicOriginal.Messages>
      ;(MessagesMock.prototype.create as unknown as vi.Mock) = vi.fn().mockRejectedValue(apiError)

      await expect(
        client.messages.create({
          model: 'claude-3-opus-20240229',
          messages: [{ role: 'user', content: 'Hello' }],
          max_tokens: 100,
          stream: true,
          posthogDistinctId: 'test-user-123',
        })
      ).rejects.toBe(apiError)

      const captureMock = mockPostHogClient.capture as vi.Mock
      expect(captureMock).toHaveBeenCalledTimes(1)
      const { properties } = captureMock.mock.calls[0][0]
      expect(properties['$ai_http_status']).toBe(401)
      expect(properties['$ai_is_error']).toBe(true)
    })

    conditionalTest('should handle API errors', async () => {
      const apiError = new Error('API Error') as Error & { status: number }
      apiError.status = 429

      const MessagesMock = AnthropicOriginal.Messages as vi.MockedClass<typeof AnthropicOriginal.Messages>
      ;(MessagesMock.prototype.create as unknown as vi.Mock) = vi.fn().mockRejectedValue(apiError)

      await expect(
        client.messages.create({
          model: 'claude-3-opus-20240229',
          messages: [{ role: 'user', content: 'Hello' }],
          max_tokens: 100,
          posthogDistinctId: 'test-user-123',
        })
      ).rejects.toThrow('API Error')

      assertPostHogCapture(mockPostHogClient, {
        httpStatus: 429,
      })

      const captureMock = mockPostHogClient.capture as vi.Mock
      const [captureArgs] = captureMock.mock.calls
      const { properties } = captureArgs[0]

      expect(properties['$ai_error']).toBeDefined()
      expect(properties['$ai_input_tokens']).toBeUndefined()
      expect(properties['$ai_output_tokens']).toBeUndefined()
    })

    conditionalTest('should handle streaming errors', async () => {
      const streamError = new Error('Stream Error') as Error & { status: number }
      streamError.status = 500

      // Create a mock stream that throws an error
      const errorStream = {
        async *[Symbol.asyncIterator]() {
          throw streamError
          yield
        },
      }

      const MessagesMock = AnthropicOriginal.Messages as vi.MockedClass<typeof AnthropicOriginal.Messages>
      ;(MessagesMock.prototype.create as unknown as vi.Mock) = vi.fn().mockResolvedValue(errorStream)

      const stream = await client.messages.create({
        model: 'claude-3-opus-20240229',
        messages: [{ role: 'user', content: 'Hello' }],
        max_tokens: 100,
        stream: true,
        posthogDistinctId: 'test-user-123',
      })

      // Try to consume the stream (it should throw)
      await expect(async () => {
        for await (const _chunk of stream) {
          // Should throw before getting here
        }
      }).rejects.toThrow('Stream Error')

      // Allow async error capture to complete
      await new Promise(process.nextTick)

      assertPostHogCapture(mockPostHogClient, {
        httpStatus: 500,
      })

      const [errorCall] = (mockPostHogClient.capture as vi.Mock).mock.calls
      expect(errorCall[0].properties['$ai_input_tokens']).toBeUndefined()
      expect(errorCall[0].properties['$ai_output_tokens']).toBeUndefined()
      // Died before message_start, so there is no raw usage to report either.
      expect(errorCall[0].properties['$ai_usage']).toBeUndefined()
    })
  })

  describe('Additional Features', () => {
    conditionalTest('should handle groups', async () => {
      await client.messages.create({
        model: 'claude-3-opus-20240229',
        messages: [{ role: 'user', content: 'Hello' }],
        max_tokens: 100,
        posthogDistinctId: 'test-user-123',
        posthogGroups: { company: 'acme-corp', team: 'engineering' },
      })

      assertPostHogCapture(mockPostHogClient, {
        groups: { company: 'acme-corp', team: 'engineering' },
      })
    })

    conditionalTest('should use captureImmediate when flag is set', async () => {
      await client.messages.create({
        model: 'claude-3-opus-20240229',
        messages: [{ role: 'user', content: 'Hello' }],
        max_tokens: 100,
        posthogDistinctId: 'test-user-123',
        posthogCaptureImmediate: true,
      })

      const captureImmediateMock = mockPostHogClient.captureImmediate as vi.Mock
      expect(captureImmediateMock).toHaveBeenCalledTimes(1)
      expect(mockPostHogClient.capture).toHaveBeenCalledTimes(0)
    })

    conditionalTest('should track model parameters', async () => {
      await client.messages.create({
        model: 'claude-3-opus-20240229',
        messages: [{ role: 'user', content: 'Hello' }],
        max_tokens: 100,
        temperature: 0.7,
        top_p: 0.9,
        posthogDistinctId: 'test-user-123',
      })

      const captureMock = mockPostHogClient.capture as vi.Mock
      const [captureArgs] = captureMock.mock.calls
      const { properties } = captureArgs[0]

      expect(properties['$ai_model_parameters']).toEqual({
        max_tokens: 100,
        temperature: 0.7,
        top_p: 0.9,
      })
    })

    conditionalTest('should handle anonymous users with trace ID', async () => {
      await client.messages.create({
        model: 'claude-3-opus-20240229',
        messages: [{ role: 'user', content: 'Hello' }],
        max_tokens: 100,
        posthogTraceId: 'trace-789',
      })

      const captureMock = mockPostHogClient.capture as vi.Mock
      const [captureArgs] = captureMock.mock.calls
      const { distinctId, properties } = captureArgs[0]

      expect(distinctId).toBe('trace-789')
      expect(properties['$process_person_profile']).toBe(false)
    })

    conditionalTest('should handle identified users without setting $process_person_profile', async () => {
      await client.messages.create({
        model: 'claude-3-opus-20240229',
        messages: [{ role: 'user', content: 'Hello' }],
        max_tokens: 100,
        posthogDistinctId: 'user-456',
        posthogTraceId: 'trace-789',
      })

      const captureMock = mockPostHogClient.capture as vi.Mock
      const [captureArgs] = captureMock.mock.calls
      const { distinctId, properties } = captureArgs[0]

      expect(distinctId).toBe('user-456')
      expect(properties['$process_person_profile']).toBeUndefined()
    })

    test.each(EVENT_OPTION_CASES)(
      'sends posthogOptions on posthog-node $major without handing them to Anthropic (personless: $personless)',
      async ({ major, personless }) => {
        asPostHogNodeMajor(mockPostHogClient, major)

        await client.messages.create({
          model: 'claude-3-opus-20240229',
          messages: [{ role: 'user', content: 'Hello' }],
          max_tokens: 100,
          posthogDistinctId: personless ? undefined : 'user-456',
          posthogOptions: USER_EVENT_OPTIONS,
        })

        expect(AnthropicOriginal.Messages.prototype.create).toHaveBeenCalledWith(
          { model: 'claude-3-opus-20240229', messages: [{ role: 'user', content: 'Hello' }], max_tokens: 100 },
          undefined
        )
        const events = capturedEvents(mockPostHogClient)
        expect(events).toHaveLength(1)
        expectUserEventOptions(events[0], major, personless)
      }
    )
  })

  describe('Web Search Tracking', () => {
    conditionalTest('should track web search count in non-streaming mode', async () => {
      mockResponse = createMockResponse({
        content: 'Based on my search, PostHog is a product analytics platform.',
        usage: {
          input_tokens: 50,
          output_tokens: 30,
          server_tool_use: {
            web_search_requests: 3,
          },
        },
      })

      await client.messages.create({
        model: 'claude-3-opus-20240229',
        messages: [{ role: 'user', content: 'What is PostHog?' }],
        max_tokens: 100,
        posthogDistinctId: 'test-user-123',
      })

      assertPostHogCapture(mockPostHogClient, {
        distinctId: 'test-user-123',
        event: '$ai_generation',
        provider: 'anthropic',
        model: 'claude-3-opus-20240229',
        inputTokens: 50,
        outputTokens: 30,
        webSearchCount: 3,
        httpStatus: 200,
        hasInput: true,
        hasOutput: true,
      })
    })

    conditionalTest('should track web search count in streaming mode', async () => {
      mockStreamChunks = createMockStreamChunks({
        content: 'Based on my search results, here is what I found.',
        usage: {
          input_tokens: 60,
          output_tokens: 35,
          server_tool_use: {
            web_search_requests: 2,
          },
        },
      })

      const stream = await client.messages.create({
        model: 'claude-3-opus-20240229',
        messages: [{ role: 'user', content: 'Search for information about AI' }],
        max_tokens: 100,
        stream: true,
        posthogDistinctId: 'test-user-123',
      })

      // Consume the stream
      for await (const _chunk of stream) {
        // Just consume
      }

      // Allow async capture to complete
      await waitForAsyncCapture()

      assertPostHogCapture(mockPostHogClient, {
        distinctId: 'test-user-123',
        event: '$ai_generation',
        provider: 'anthropic',
        model: 'claude-3-opus-20240229',
        inputTokens: 60,
        outputTokens: 35,
        webSearchCount: 2,
        httpStatus: 200,
        hasInput: true,
        hasOutput: true,
      })
    })

    conditionalTest('should not include web search count when not present', async () => {
      mockResponse = createMockResponse({
        content: 'Regular response without web search',
        usage: {
          input_tokens: 40,
          output_tokens: 20,
        },
      })

      await client.messages.create({
        model: 'claude-3-opus-20240229',
        messages: [{ role: 'user', content: 'Hello' }],
        max_tokens: 100,
        posthogDistinctId: 'test-user-123',
      })

      const captureMock = mockPostHogClient.capture as vi.Mock
      const [captureArgs] = captureMock.mock.calls
      const { properties } = captureArgs[0]

      // Should not have web search count property when it's 0 or undefined
      expect(properties['$ai_web_search_count']).toBeUndefined()
    })

    conditionalTest('should track web search in message_delta event during streaming', async () => {
      // Create custom stream chunks with web search in delta event
      const customChunks: MockStreamChunk[] = [
        {
          type: 'message_start',
          message: {
            id: 'msg_test_123',
            type: 'message',
            role: 'assistant',
            model: 'claude-3-opus-20240229',
            usage: {
              input_tokens: 50,
              cache_creation_input_tokens: 0,
              cache_read_input_tokens: 0,
              output_tokens: 0,
            } as AnthropicOriginal.Messages.Usage,
          },
        },
        {
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'text', text: '' } as AnthropicOriginal.Messages.TextBlock,
        },
        {
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'text_delta', text: 'Search result' },
        },
        {
          type: 'content_block_stop',
          index: 0,
        },
        {
          type: 'message_delta',
          delta: {
            stop_reason: 'end_turn',
            type: 'stop_reason',
          },
          usage: {
            output_tokens: 25,
            server_tool_use: { web_search_requests: 4 },
          } as any,
        },
        { type: 'message_stop' },
      ]

      mockStreamChunks = customChunks

      const stream = await client.messages.create({
        model: 'claude-3-opus-20240229',
        messages: [{ role: 'user', content: 'Search query' }],
        max_tokens: 100,
        stream: true,
        posthogDistinctId: 'test-user-123',
      })

      // Consume the stream
      for await (const _chunk of stream) {
        // Just consume
      }

      // Allow async capture to complete
      await waitForAsyncCapture()

      assertPostHogCapture(mockPostHogClient, {
        webSearchCount: 4,
      })
    })
  })
})

// No API key: drive the wrapper with a fake parent to assert $ai_base_url carries its base URL.
describe.each(ENTRIES)('PostHogAnthropic - $ai_base_url (%s entry)', (entry) => {
  it('emits the wrapped client base URL', async () => {
    const ph = new (PostHog as any)()
    ;(AnthropicOriginal.Messages.prototype.create as unknown as vi.Mock) = vi
      .fn()
      .mockResolvedValue(createMockResponse({ content: 'hi' }))

    const client = createClient(entry, ph, { baseURL: 'https://gateway.posthog.com/anthropic' })
    await client.messages.create({
      model: 'claude-3-opus-20240229',
      max_tokens: 16,
      messages: [{ role: 'user', content: 'hi' }],
    })

    const { properties } = (ph.capture as vi.Mock).mock.calls[0][0]
    expect(properties['$ai_base_url']).toBe('https://gateway.posthog.com/anthropic')
  })
})

describe.each(ENTRIES)('PostHogAnthropic - streaming error safety (%s entry)', (entry) => {
  let safetyMockPostHogClient: PostHog
  let safetyClient: ReturnType<typeof createClient>

  beforeEach(() => {
    vi.clearAllMocks()
    safetyMockPostHogClient = new (PostHog as any)()
    safetyClient = createClient(entry, safetyMockPostHogClient)
  })

  test('break after first chunk cancels the real Anthropic stream and captures only partial output', async () => {
    const sourceController = new AbortController()
    let pulls = 0
    let sourceReturned = false
    const messageStart = {
      type: 'message_start',
      message: { usage: { input_tokens: 42 } },
    } as unknown as AnthropicOriginal.Messages.RawMessageStreamEvent
    const firstChunk = {
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'text_delta', text: 'partial' },
    } as AnthropicOriginal.Messages.RawMessageStreamEvent
    const source = new AnthropicStream<AnthropicOriginal.Messages.RawMessageStreamEvent>(() => {
      const iterator = (async function* () {
        try {
          pulls += 1
          yield messageStart
          pulls += 1
          yield firstChunk
          pulls += 1
          yield {
            ...firstChunk,
            delta: { type: 'text_delta', text: 'unobserved' },
          } as AnthropicOriginal.Messages.RawMessageStreamEvent
        } finally {
          sourceReturned = true
          sourceController.abort()
        }
      })()
      return iterator
    }, sourceController)

    const MessagesMock = AnthropicOriginal.Messages as vi.MockedClass<typeof AnthropicOriginal.Messages>
    ;(MessagesMock.prototype.create as unknown as vi.Mock) = vi.fn().mockResolvedValue(source)
    const stream = await safetyClient.messages.create({
      model: 'claude-3-5-sonnet-20240620',
      max_tokens: 100,
      messages: [{ role: 'user', content: 'Stop early' }],
      stream: true,
      posthogDistinctId: 'anthropic-break-user',
    } as any)

    expect(stream).toBeInstanceOf(AnthropicStream)
    expect(pulls).toBe(0)
    let consumed = 0
    for await (const _chunk of stream as unknown as AsyncIterable<AnthropicOriginal.Messages.RawMessageStreamEvent>) {
      consumed += 1
      if (consumed === 2) {
        break
      }
    }
    await new Promise(process.nextTick)

    expect(pulls).toBe(2)
    expect(sourceReturned).toBe(true)
    expect(sourceController.signal.aborted).toBe(true)
    expect(safetyMockPostHogClient.capture).toHaveBeenCalledTimes(1)
    const properties = (safetyMockPostHogClient.capture as vi.Mock).mock.calls[0][0].properties
    expect(properties['$ai_output_choices'][0].content[0].text).toBe('partial')
    expect(properties['$ai_input_tokens']).toBe(42)
    expect(properties['$ai_output_tokens']).toBeUndefined()
  })

  test('messages stream error is not rethrown unhandled', async () => {
    const streamError = new Error('provider error injected into SSE stream')
    const createErroringIterator = (): { [Symbol.asyncIterator](): AsyncIterator<unknown> } => ({
      async *[Symbol.asyncIterator]() {
        yield { type: 'message_start', message: { usage: { input_tokens: 42 } } }
        yield { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'partial' } }
        throw streamError
      },
    })

    const MessagesMock = AnthropicOriginal.Messages as vi.MockedClass<typeof AnthropicOriginal.Messages>
    ;(MessagesMock.prototype.create as unknown as vi.Mock) = vi
      .fn()
      .mockImplementation(() => Promise.resolve(createErroringIterator()))

    const unhandledRejections = await collectUnhandledRejections(async () => {
      const stream = await safetyClient.messages.create({
        model: 'claude-3-5-sonnet-20240620',
        max_tokens: 100,
        messages: [{ role: 'user', content: 'Tell me about streaming' }],
        stream: true,
        posthogDistinctId: 'test-stream-error-user',
      } as any)

      // The caller's copy of the stream must still surface the error
      await expect(async () => {
        for await (const _chunk of stream as unknown as AsyncIterable<unknown>) {
          // consume until the error
        }
      }).rejects.toThrow(streamError)
    })

    // The analytics error event is still captured, with the usage the stream
    // reported before it died
    expect(safetyMockPostHogClient.capture).toHaveBeenCalledTimes(1)
    const errorProperties = (safetyMockPostHogClient.capture as vi.Mock).mock.calls[0][0].properties
    expect(errorProperties['$ai_input_tokens']).toBe(42)
    expect(errorProperties['$ai_output_tokens']).toBeUndefined()
    expect(errorProperties['$ai_usage']).toEqual({ input_tokens: 42 })

    // The detached analytics consumer must not crash the host process
    expect(unhandledRejections).toEqual([])
  })
})

describe.each(ENTRIES)('PostHogAnthropic - streaming usage (%s entry)', (entry) => {
  let usageMockPostHogClient: PostHog
  let usageClient: ReturnType<typeof createClient>

  beforeEach(() => {
    vi.clearAllMocks()
    usageMockPostHogClient = new (PostHog as any)()
    usageClient = createClient(entry, usageMockPostHogClient)
  })

  const captureStreamUsage = async (deltaUsage: Record<string, number>): Promise<Record<string, unknown>> => {
    const events = [
      {
        type: 'message_start',
        message: {
          usage: { input_tokens: 50, cache_creation_input_tokens: 10, cache_read_input_tokens: 20, output_tokens: 1 },
        },
      },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: deltaUsage },
      { type: 'message_stop' },
    ]
    const MessagesMock = AnthropicOriginal.Messages as vi.MockedClass<typeof AnthropicOriginal.Messages>
    ;(MessagesMock.prototype.create as unknown as vi.Mock) = vi.fn().mockResolvedValue({
      async *[Symbol.asyncIterator]() {
        yield* events
      },
    })

    const stream = await usageClient.messages.create({
      model: 'claude-3-5-sonnet-20240620',
      max_tokens: 100,
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
      posthogDistinctId: 'anthropic-usage-user',
    } as any)
    for await (const _chunk of stream as unknown as AsyncIterable<unknown>) {
      // consume
    }
    await new Promise(process.nextTick)

    expect(usageMockPostHogClient.capture).toHaveBeenCalledTimes(1)
    return (usageMockPostHogClient.capture as vi.Mock).mock.calls[0][0].properties
  }

  test('uses the cumulative input and cache tokens from message_delta when they grow (server tools)', async () => {
    const properties = await captureStreamUsage({
      input_tokens: 120,
      cache_creation_input_tokens: 30,
      cache_read_input_tokens: 70,
      output_tokens: 25,
    })

    expect(properties['$ai_input_tokens']).toBe(120)
    expect(properties['$ai_cache_creation_input_tokens']).toBe(30)
    expect(properties['$ai_cache_read_input_tokens']).toBe(70)
    expect(properties['$ai_output_tokens']).toBe(25)
  })

  test('keeps the message_start input and cache tokens when message_delta omits them or reports less', async () => {
    const properties = await captureStreamUsage({ input_tokens: 5, output_tokens: 25 })

    expect(properties['$ai_input_tokens']).toBe(50)
    expect(properties['$ai_cache_creation_input_tokens']).toBe(10)
    expect(properties['$ai_cache_read_input_tokens']).toBe(20)
    expect(properties['$ai_output_tokens']).toBe(25)
  })
})

const anthropicParams = {
  model: 'claude-3-opus-20240229',
  max_tokens: 32,
  messages: [{ role: 'user' as const, content: 'hi' }],
}

const stubMessagesCreate = () => {
  const create = vi.fn().mockResolvedValue({
    id: 'msg_x',
    type: 'message',
    role: 'assistant',
    model: 'claude-3-opus-20240229',
    content: [{ type: 'text', text: 'hi' }],
    stop_reason: 'end_turn',
    usage: { input_tokens: 1, output_tokens: 1 },
  })
  ;(AnthropicOriginal as any).Messages.prototype.create = create
  return create
}

describe('PostHogAnthropic - deprecated class', () => {
  beforeEach(() => {
    resetDeprecationWarnings()
    vi.clearAllMocks()
  })

  it('returns an instrumented Anthropic instance', () => {
    const client = new PostHogAnthropic({ apiKey: 'test-api-key', posthog: new (PostHog as any)() })
    expect(client instanceof AnthropicOriginal).toBe(true)
    expect(client instanceof PostHogAnthropic).toBe(true)
    expect(isInstrumented(client)).toBe(true)
  })

  it('keeps a subclass with private fields working and captures once', async () => {
    class Mine extends PostHogAnthropic {
      #secret = 1
      helper() {
        return this.#secret
      }
      ask() {
        return this.messages.create({ ...anthropicParams, posthogDistinctId: 'u' })
      }
    }
    const create = stubMessagesCreate()
    const posthog = new (PostHog as any)()
    const client = new Mine({ apiKey: 'test-api-key', posthog })

    expect(client.helper()).toBe(1)
    expect(client instanceof Mine).toBe(true)
    await client.ask()

    expect(posthog.capture).toHaveBeenCalledTimes(1)
    expect(Object.keys(create.mock.calls[0][0]).filter((key) => key.startsWith('posthog'))).toEqual([])
  })

  it('wrapAnthropic returns the instance for its own posthog client and captures to another one only', async () => {
    stubMessagesCreate()
    const posthog = new (PostHog as any)()
    const other = new (PostHog as any)()
    const client = new PostHogAnthropic({ apiKey: 'test-api-key', posthog })

    expect(wrapAnthropic(client, { posthog })).toBe(client)
    await wrapAnthropic(client, { posthog: other }).messages.create(anthropicParams)

    expect(posthog.capture).not.toHaveBeenCalled()
    expect(other.capture).toHaveBeenCalledTimes(1)
  })

  it('warns once per class', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const posthog = new (PostHog as any)()
    new PostHogAnthropic({ apiKey: 'test-api-key', posthog })
    new PostHogAnthropic({ apiKey: 'test-api-key', posthog })
    wrapAnthropic(new AnthropicOriginal({ apiKey: 'test-api-key' }), { posthog })

    expect(warn.mock.calls).toEqual([
      [
        '[PostHog AI] PostHogAnthropic is deprecated and will be removed in the next major version. Wrap your own client instead: wrapAnthropic(new Anthropic(options), { posthog }).',
      ],
    ])
    warn.mockRestore()
  })
})

describe('WrappedMessages - deprecated class', () => {
  beforeEach(() => vi.clearAllMocks())

  it('stays an SDK resource that captures and keeps subclass methods', async () => {
    class MyMessages extends WrappedMessages {
      ask() {
        return this.create(anthropicParams)
      }
    }
    stubMessagesCreate()
    const posthog = new (PostHog as any)()
    const messages = new MyMessages(new AnthropicOriginal({ apiKey: 'test-api-key' }), posthog)

    expect(messages instanceof WrappedMessages).toBe(true)
    expect(messages instanceof AnthropicOriginal.Messages).toBe(true)
    await messages.ask()

    expect(posthog.capture).toHaveBeenCalledTimes(1)
  })

  it('lets a subclass override create and reach the instrumented one through super', async () => {
    class Marked extends WrappedMessages {
      async create(body: any, options?: any): Promise<any> {
        return { marker: true, result: await super.create(body, options) }
      }
    }
    stubMessagesCreate()
    const posthog = new (PostHog as any)()

    const result = await new Marked(new AnthropicOriginal({ apiKey: 'test-api-key' }), posthog).create(anthropicParams)

    expect(result.marker).toBe(true)
    expect(result.result.id).toBe('msg_x')
    expect(posthog.capture).toHaveBeenCalledTimes(1)
  })
})
