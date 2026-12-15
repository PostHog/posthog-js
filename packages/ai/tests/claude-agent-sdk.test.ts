// The real @anthropic-ai/claude-agent-sdk spawns the Claude Code CLI, so stub
// the `query()` entry point with a scripted message stream. This mirrors how
// adk.test.ts stubs @google/adk and keeps the test on the capture behavior.
const queryMock = vi.fn()

vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: (params: any) => queryMock(params),
  SYSTEM_PROMPT_DYNAMIC_BOUNDARY: '__SYSTEM_PROMPT_DYNAMIC_BOUNDARY__',
}))

import { instrument, PostHogClaudeAgentProcessor, query } from '../src/claude-agent-sdk'
import {
  EVENT_OPTION_CASES,
  USER_EVENT_OPTIONS,
  asPostHogNodeMajor,
  capturedEvents as allCapturedEvents,
  expectUserEventOptions,
} from './test-utils'

function createMockClient() {
  return {
    capture: vi.fn(),
    captureImmediate: vi.fn().mockResolvedValue(undefined),
    captureException: vi.fn(),
    flush: vi.fn().mockResolvedValue(undefined),
  } as any
}

/** Build a Query-shaped async generator over a scripted message list. */
function scriptedQuery(messages: any[], options: { control?: Record<string, any>; failure?: unknown } = {}): any {
  const generator = (async function* () {
    for (const message of messages) {
      yield message
    }
    if (options.failure) {
      throw options.failure
    }
  })()
  return Object.assign(generator, options.control ?? {})
}

function messageStart(overrides: Record<string, any> = {}): any {
  return {
    type: 'stream_event',
    session_id: 'sess_123',
    event: {
      type: 'message_start',
      message: {
        model: 'claude-sonnet-4-5',
        usage: {
          input_tokens: 100,
          output_tokens: 1,
          cache_read_input_tokens: 20,
          cache_creation_input_tokens: 5,
          ...overrides,
        },
      },
    },
  }
}

function messageDelta(overrides: Record<string, any> = {}): any {
  return {
    type: 'stream_event',
    session_id: 'sess_123',
    event: {
      type: 'message_delta',
      delta: { stop_reason: 'tool_use' },
      usage: { output_tokens: 42 },
      ...overrides,
    },
  }
}

function messageStop(): any {
  return { type: 'stream_event', session_id: 'sess_123', event: { type: 'message_stop' } }
}

function contentBlockStart(index: number, content_block: Record<string, any>): any {
  return { type: 'stream_event', session_id: 'sess_123', event: { type: 'content_block_start', index, content_block } }
}

function contentBlockDelta(index: number, delta: Record<string, any>): any {
  return { type: 'stream_event', session_id: 'sess_123', event: { type: 'content_block_delta', index, delta } }
}

function assistantMessage(content: any[]): any {
  return {
    type: 'assistant',
    session_id: 'sess_123',
    message: { model: 'claude-sonnet-4-5', content },
  }
}

function toolResultMessage(content: string | any[]): any {
  return { type: 'user', session_id: 'sess_123', message: { role: 'user', content } }
}

function resultMessage(overrides: Record<string, any> = {}): any {
  return {
    type: 'result',
    subtype: 'success',
    session_id: 'sess_123',
    duration_ms: 4000,
    duration_api_ms: 2500,
    is_error: false,
    num_turns: 1,
    result: 'Done',
    stop_reason: 'end_turn',
    total_cost_usd: 0.0123,
    usage: { input_tokens: 100, output_tokens: 42 },
    ...overrides,
  }
}

function capturedEvents(client: any, event: string): any[] {
  return client.capture.mock.calls.map((call: any[]) => call[0]).filter((message: any) => message.event === event)
}

async function drain(iterable: AsyncIterable<any>): Promise<any[]> {
  const messages: any[] = []
  for await (const message of iterable) {
    messages.push(message)
  }
  return messages
}

describe('Claude Agent SDK integration', () => {
  beforeEach(() => {
    queryMock.mockReset()
  })

  it('preserves prototype methods and getters on the SDK Query', async () => {
    class SDKQuery {
      #value = 'ready'
      get status() {
        return this.#value
      }
      interrupt() {
        return this.#value
      }
      async *[Symbol.asyncIterator]() {
        yield resultMessage()
      }
    }
    const inner = new SDKQuery()
    queryMock.mockReturnValue(inner)
    const running = instrument({ client: createMockClient() }).query({ prompt: 'Hello' })

    expect(running.constructor).toBe(SDKQuery)
    expect((running as any).status).toBe('ready')
    const interrupt = running.interrupt
    expect(interrupt()).toBe('ready')
    expect(await drain(running)).toHaveLength(1)
  })

  it('keeps generated identity when caller properties contain reserved IDs', async () => {
    const client = createMockClient()
    queryMock.mockReturnValue(
      scriptedQuery([
        messageStart(),
        assistantMessage([{ type: 'tool_use', id: 'tool_1', name: 'Read', input: {} }]),
        messageStop(),
        resultMessage(),
      ])
    )
    await drain(
      instrument({
        client,
        traceId: 'trace_1',
        properties: {
          $ai_trace_id: 'wrong',
          $ai_span_id: 'wrong',
          $ai_parent_id: 'wrong',
          environment: 'test',
        },
      }).query({ prompt: 'Hello' })
    )

    const generation = capturedEvents(client, '$ai_generation')[0].properties
    const tool = capturedEvents(client, '$ai_span')[0].properties
    for (const [event] of client.capture.mock.calls) {
      expect(event.properties.$ai_trace_id).toBe('trace_1')
      expect(event.properties.environment).toBe('test')
      expect(event.properties.$ai_span_id).not.toBe('wrong')
      expect(event.properties.$ai_parent_id).not.toBe('wrong')
    }
    expect(tool.$ai_span_id).toBe('tool_1')
    expect(tool.$ai_parent_id).toBe(generation.$ai_span_id)
  })

  it.each([false, true])('keeps retry attempts separate (retry notification=%s)', async (notification) => {
    const client = createMockClient()
    queryMock.mockReturnValue(
      scriptedQuery([
        messageStart(),
        assistantMessage([{ type: 'text', text: 'Interrupted' }]),
        ...(notification ? [{ type: 'system', subtype: 'api_retry', error: 'server_error', error_status: 500 }] : []),
        messageStart(),
        assistantMessage([{ type: 'text', text: 'Done' }]),
        messageStop(),
        resultMessage(),
      ])
    )
    await drain(instrument({ client }).query({ prompt: 'Hello' }))

    const generations = capturedEvents(client, '$ai_generation')
    expect(generations).toHaveLength(2)
    expect(generations.map(({ properties }) => properties.$ai_input)).toEqual([
      [{ role: 'user', content: 'Hello' }],
      [{ role: 'user', content: 'Hello' }],
    ])
    expect(generations.map(({ properties }) => properties.$ai_output_choices[0].content)).toEqual([
      [{ type: 'text', text: 'Interrupted' }],
      [{ type: 'text', text: 'Done' }],
    ])
    expect(generations[0].properties.$ai_is_error).toBe(true)
    expect(generations[1].properties.$ai_is_error).toBeUndefined()
  })

  it.each([false, true])('captures tool duration, output and resolved identity (error=%s)', async (is_error) => {
    vi.useFakeTimers({ toFake: ['performance'] })
    try {
      const client = createMockClient()
      const distinctId = vi.fn(() => 'person_1')
      queryMock.mockImplementation(() =>
        (async function* () {
          yield messageStart()
          yield assistantMessage([{ type: 'tool_use', id: 'tool_1', name: 'Bash', input: { command: 'true' } }])
          yield messageStop()
          vi.advanceTimersByTime(40000)
          yield toolResultMessage([{ type: 'tool_result', tool_use_id: 'tool_1', content: 'Finished', is_error }])
          yield resultMessage()
        })()
      )
      await drain(instrument({ client, distinctId }).query({ prompt: 'Run' }))

      const spans = capturedEvents(client, '$ai_span')
      expect(spans).toHaveLength(1)
      expect(spans[0].properties.$ai_latency).toBe(40)
      expect(spans[0].properties.$ai_output_state).toBe('Finished')
      expect(spans[0].properties.$ai_is_error).toBe(is_error)
      for (const [event] of client.capture.mock.calls) expect(event.distinctId).toBe('person_1')
      expect(distinctId).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })

  it('maps output_tokens_details.thinking_tokens to $ai_reasoning_tokens', async () => {
    const client = createMockClient()
    queryMock.mockReturnValue(
      scriptedQuery([
        messageStart(),
        assistantMessage([{ type: 'text', text: 'done' }]),
        messageDelta({ usage: { output_tokens: 600, output_tokens_details: { thinking_tokens: 512 } } }),
        messageStop(),
        resultMessage(),
      ])
    )

    const processor = new PostHogClaudeAgentProcessor({ client, distinctId: 'user_123' })
    await drain(processor.query({ prompt: 'think' }))

    const generation = capturedEvents(client, '$ai_generation')[0].properties
    expect(generation.$ai_output_tokens).toBe(600)
    expect(generation.$ai_reasoning_tokens).toBe(512)
  })

  it('captures a generation, a tool span, and a trace for one turn', async () => {
    const client = createMockClient()
    queryMock.mockReturnValue(
      scriptedQuery([
        messageStart(),
        assistantMessage([
          { type: 'text', text: 'Reading the file' },
          { type: 'tool_use', id: 'toolu_1', name: 'Read', input: { file_path: '/tmp/a.ts' } },
        ]),
        toolResultMessage([{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'file body' }]),
        messageDelta(),
        messageStop(),
        resultMessage(),
      ])
    )

    const processor = new PostHogClaudeAgentProcessor({ client, distinctId: 'user_123' })
    await drain(processor.query({ prompt: 'Explain this repo' }))

    const generations = capturedEvents(client, '$ai_generation')
    expect(generations).toHaveLength(1)
    const generation = generations[0].properties
    expect(generations[0].distinctId).toBe('user_123')
    expect(generation.$ai_provider).toBe('anthropic')
    expect(generation.$ai_framework).toBe('claude-agent-sdk')
    expect(generation.$ai_model).toBe('claude-sonnet-4-5')
    expect(generation.$ai_span_name).toBe('generation_1')
    expect(generation.$ai_session_id).toBe('sess_123')
    expect(generation.$ai_input_tokens).toBe(100)
    expect(generation.$ai_output_tokens).toBe(42)
    expect(generation.$ai_cache_read_input_tokens).toBe(20)
    expect(generation.$ai_cache_creation_input_tokens).toBe(5)
    expect(generation.$ai_stop_reason).toBe('tool_use')
    expect(generation.$ai_input).toEqual([{ role: 'user', content: 'Explain this repo' }])
    expect(generation.$ai_output_choices).toEqual([
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Reading the file' },
          { type: 'function', id: 'toolu_1', function: { name: 'Read', arguments: { file_path: '/tmp/a.ts' } } },
        ],
      },
    ])

    const spans = capturedEvents(client, '$ai_span')
    expect(spans).toHaveLength(1)
    expect(spans[0].properties.$ai_span_name).toBe('Read')
    expect(spans[0].properties.$ai_span_type).toBe('tool')
    expect(spans[0].properties.$ai_input_state).toEqual({ file_path: '/tmp/a.ts' })
    // The tool call is parented to the generation that asked for it.
    expect(spans[0].properties.$ai_parent_id).toBe(generation.$ai_span_id)
    expect(spans[0].properties.$ai_trace_id).toBe(generation.$ai_trace_id)

    const traces = capturedEvents(client, '$ai_trace')
    expect(traces).toHaveLength(1)
    expect(traces[0].properties.$ai_trace_name).toBe('claude_agent_sdk_query')
    expect(traces[0].properties.$ai_trace_id).toBe(generation.$ai_trace_id)
    expect(traces[0].properties.$ai_latency).toBe(4)
    expect(traces[0].properties.$ai_total_cost_usd).toBe(0.0123)
    expect(traces[0].properties.$ai_is_error).toBeUndefined()
  })

  it('yields every message unchanged and hides the stream events the caller did not request', async () => {
    const client = createMockClient()
    const messages = [messageStart(), assistantMessage([{ type: 'text', text: 'Hi' }]), messageStop(), resultMessage()]
    queryMock.mockReturnValue(scriptedQuery(messages))

    const yielded = await drain(instrument({ client }).query({ prompt: 'Hello' }))

    expect(yielded).toEqual([messages[1], messages[3]])
    expect(queryMock).toHaveBeenCalledWith({
      prompt: 'Hello',
      options: { includePartialMessages: true },
    })
  })

  it('forwards stream events when the caller asked for partial messages', async () => {
    const client = createMockClient()
    const messages = [messageStart(), messageStop(), resultMessage()]
    queryMock.mockReturnValue(scriptedQuery(messages))

    const yielded = await drain(
      instrument({ client }).query({ prompt: 'Hello', options: { includePartialMessages: true } })
    )

    expect(yielded).toEqual(messages)
  })

  it.each([true, false])('promotes every tool result to the next generation (is_error=%s)', async (is_error) => {
    const client = createMockClient()
    queryMock.mockReturnValue(
      scriptedQuery([
        messageStart(),
        assistantMessage([{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls' } }]),
        toolResultMessage([{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'a.ts' }]),
        toolResultMessage([{ type: 'tool_result', tool_use_id: 'toolu_2', content: 'b.ts', is_error }]),
        messageStop(),
        messageStart(),
        assistantMessage([{ type: 'text', text: 'One file' }]),
        messageStop(),
        resultMessage({ num_turns: 2 }),
      ])
    )

    await drain(instrument({ client, distinctId: 'user_123' }).query({ prompt: 'List the files' }))

    const generations = capturedEvents(client, '$ai_generation')
    expect(generations).toHaveLength(2)
    expect(generations[0].properties.$ai_span_name).toBe('generation_1')
    expect(generations[0].properties.$ai_input).toEqual([{ role: 'user', content: 'List the files' }])
    expect(generations[1].properties.$ai_span_name).toBe('generation_2')
    expect(generations[1].properties.$ai_input).toEqual([
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'a.ts' }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_2', content: 'b.ts', is_error }] },
    ])
  })

  it('promotes tool results that arrive after the turn closed', async () => {
    // The CLI can deliver the tool result either side of `message_stop`, so
    // both orderings must reach the next generation.
    const client = createMockClient()
    queryMock.mockReturnValue(
      scriptedQuery([
        messageStart(),
        assistantMessage([{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls' } }]),
        messageStop(),
        toolResultMessage([{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'a.ts' }]),
        messageStart(),
        assistantMessage([{ type: 'text', text: 'One file' }]),
        messageStop(),
        resultMessage({ num_turns: 2 }),
      ])
    )

    await drain(instrument({ client }).query({ prompt: 'List the files' }))

    const generations = capturedEvents(client, '$ai_generation')
    expect(generations).toHaveLength(2)
    expect(generations[0].properties.$ai_input).toEqual([{ role: 'user', content: 'List the files' }])
    expect(generations[1].properties.$ai_input).toEqual([
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'a.ts' }] },
    ])
  })

  it('joins the assistant messages of one model call into a single output', async () => {
    const client = createMockClient()
    queryMock.mockReturnValue(
      scriptedQuery([
        messageStart(),
        assistantMessage([{ type: 'text', text: 'Let me look' }]),
        assistantMessage([{ type: 'tool_use', id: 'toolu_1', name: 'Read', input: {} }]),
        messageStop(),
        resultMessage(),
      ])
    )

    await drain(instrument({ client }).query({ prompt: 'Hello' }))

    expect(capturedEvents(client, '$ai_generation')[0].properties.$ai_output_choices).toEqual([
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Let me look' },
          { type: 'function', id: 'toolu_1', function: { name: 'Read', arguments: {} } },
        ],
      },
    ])
  })

  it.each([
    'You are terse',
    ['You are ', '__SYSTEM_PROMPT_DYNAMIC_BOUNDARY__', 'terse'],
    { type: 'preset', preset: 'claude_code', append: 'You are terse' },
  ])('records the supplied system prompt text as the first input message (%j)', async (systemPrompt) => {
    const client = createMockClient()
    queryMock.mockReturnValue(scriptedQuery([messageStart(), messageStop(), resultMessage()]))

    await drain(instrument({ client }).query({ prompt: 'Hello', options: { systemPrompt } as any }))

    expect(capturedEvents(client, '$ai_generation')[0].properties.$ai_input).toEqual([
      { role: 'system', content: 'You are terse' },
      { role: 'user', content: 'Hello' },
    ])
  })

  it('records thinking blocks as reasoning content', async () => {
    const client = createMockClient()
    queryMock.mockReturnValue(
      scriptedQuery([
        messageStart(),
        assistantMessage([
          { type: 'thinking', thinking: 'Let me check', signature: 'sig' },
          { type: 'text', text: 'Checked' },
        ]),
        messageStop(),
        resultMessage(),
      ])
    )

    await drain(instrument({ client }).query({ prompt: 'Think' }))

    expect(capturedEvents(client, '$ai_generation')[0].properties.$ai_output_choices).toEqual([
      {
        role: 'assistant',
        content: [
          { type: 'reasoning', text: 'Let me check' },
          { type: 'text', text: 'Checked' },
        ],
      },
    ])
  })

  it('leaves redacted thinking blocks out of the output', async () => {
    const client = createMockClient()
    queryMock.mockReturnValue(
      scriptedQuery([
        assistantMessage([
          { type: 'redacted_thinking', data: 'EqQBCkYIBRgCIkB' },
          { type: 'text', text: 'Hi' },
        ]),
        resultMessage(),
      ])
    )

    await drain(instrument({ client }).query({ prompt: 'Hi' }))

    const generations = capturedEvents(client, '$ai_generation')
    expect(generations).toHaveLength(1)
    expect(generations[0].properties.$ai_output_choices).toEqual([
      { role: 'assistant', content: [{ type: 'text', text: 'Hi' }] },
    ])
  })

  it('still records a generation when a cut-short turn only held a redacted thinking block', async () => {
    const client = createMockClient()
    queryMock.mockReturnValue(
      scriptedQuery([assistantMessage([{ type: 'redacted_thinking', data: 'EqQBCkYIBRgCIkB' }])])
    )

    await drain(instrument({ client }).query({ prompt: 'Hi' }))

    expect(capturedEvents(client, '$ai_generation')).toHaveLength(1)
  })

  it.each([false, true])(
    'leaves streamed redacted thinking blocks out of the output (completed=%s)',
    async (completed) => {
      const client = createMockClient()
      queryMock.mockReturnValue(
        scriptedQuery([
          messageStart(),
          contentBlockStart(0, { type: 'redacted_thinking', data: 'EqQBCkYIBRgCIkB' }),
          assistantMessage([{ type: 'redacted_thinking', data: 'EqQBCkYIBRgCIkB' }]),
          contentBlockStart(1, { type: 'text', text: '' }),
          contentBlockDelta(1, { type: 'text_delta', text: 'Hi' }),
          assistantMessage([{ type: 'text', text: 'Hi' }]),
          contentBlockStart(2, { type: 'text', text: '' }),
          contentBlockDelta(2, { type: 'text_delta', text: 'there' }),
          ...(completed ? [assistantMessage([{ type: 'text', text: 'there' }]), messageStop(), resultMessage()] : []),
        ])
      )

      await drain(instrument({ client }).query({ prompt: 'Hi' }))

      expect(capturedEvents(client, '$ai_generation')[0].properties.$ai_output_choices).toEqual([
        {
          role: 'assistant',
          content: [
            { type: 'text', text: 'Hi' },
            { type: 'text', text: 'there' },
          ],
        },
      ])
    }
  )

  it('falls back to the result aggregate when no stream events arrive', async () => {
    const client = createMockClient()
    queryMock.mockReturnValue(
      scriptedQuery([assistantMessage([{ type: 'text', text: 'Done' }]), resultMessage({ is_error: true })])
    )

    await drain(instrument({ client }).query({ prompt: 'Hello' }))

    const generations = capturedEvents(client, '$ai_generation')
    expect(generations).toHaveLength(1)
    expect(generations[0].properties.$ai_model).toBe('claude-sonnet-4-5')
    expect(generations[0].properties.$ai_input_tokens).toBe(100)
    expect(generations[0].properties.$ai_output_tokens).toBe(42)
    expect(generations[0].properties.$ai_latency).toBe(2.5)
    expect(generations[0].properties.$ai_total_cost_usd).toBe(0.0123)
    expect(generations[0].properties.$ai_is_error).toBe(true)
    expect(capturedEvents(client, '$ai_trace')[0].properties.$ai_is_error).toBe(true)
  })

  it('gives each turn of a streaming-input session its own trace, unless a trace ID is pinned', async () => {
    const client = createMockClient()
    const turns = [messageStart(), messageStop(), resultMessage(), messageStart(), messageStop(), resultMessage()]

    queryMock.mockReturnValue(scriptedQuery(turns))
    await drain(instrument({ client }).query({ prompt: 'Hello' }))
    const traceIds = capturedEvents(client, '$ai_trace').map((event) => event.properties.$ai_trace_id)
    expect(traceIds).toHaveLength(2)
    expect(traceIds[0]).not.toBe(traceIds[1])

    const pinnedClient = createMockClient()
    queryMock.mockReturnValue(scriptedQuery(turns))
    await drain(instrument({ client: pinnedClient, traceId: 'trace_pinned' }).query({ prompt: 'Hello' }))
    expect(capturedEvents(pinnedClient, '$ai_trace').map((event) => event.properties.$ai_trace_id)).toEqual([
      'trace_pinned',
      'trace_pinned',
    ])
  })

  it('closes the trace when the query fails, and rethrows the failure', async () => {
    const client = createMockClient()
    const failure = new Error('CLI exited')
    queryMock.mockReturnValue(scriptedQuery([messageStart(), messageStop()], { failure }))

    await expect(drain(instrument({ client }).query({ prompt: 'Hello' }))).rejects.toThrow('CLI exited')

    const traces = capturedEvents(client, '$ai_trace')
    expect(traces).toHaveLength(1)
    expect(traces[0].properties.$ai_is_error).toBe(true)
    expect(traces[0].properties.$ai_error).toContain('CLI exited')
    expect(capturedEvents(client, '$ai_generation')).toHaveLength(1)
  })

  it.each(['break', 'resolver-break', 'failure', 'return', 'throw', 'close', 'dispose'])(
    'finalizes an unfinished generation on %s',
    async (ending) => {
      const client = createMockClient()
      const failure = new Error('CLI exited')
      const messages = [messageStart(), assistantMessage([{ type: 'text', text: 'Partial answer' }])]
      const stream = scriptedQuery(messages, { failure: ending === 'failure' ? failure : undefined })
      const close = vi.fn()
      const dispose = vi.fn().mockResolvedValue(undefined)
      queryMock.mockReturnValue(Object.assign(stream, { close, [Symbol.asyncDispose]: dispose }))
      const distinctId = ending === 'resolver-break' ? vi.fn(() => 'person_1') : undefined
      const running = instrument({ client, distinctId }).query({ prompt: 'Hello' })

      if (ending === 'break' || ending === 'resolver-break') {
        for await (const _message of running) break
      } else if (ending === 'failure') {
        await expect(drain(running)).rejects.toThrow(failure)
      } else {
        await running.next()
        if (ending === 'return') await running.return()
        if (ending === 'throw') await expect(running.throw(failure)).rejects.toThrow(failure)
        if (ending === 'close') {
          running.close()
          await vi.waitFor(() => expect(capturedEvents(client, '$ai_trace')).toHaveLength(1))
          expect(close).toHaveBeenCalledOnce()
        }
        if (ending === 'dispose') {
          await (running as any)[Symbol.asyncDispose]()
          expect(dispose).toHaveBeenCalledOnce()
        }
      }

      const traces = capturedEvents(client, '$ai_trace')
      expect(traces).toHaveLength(1)
      expect(traces[0].properties.$ai_is_error).toBe(ending === 'failure' || ending === 'throw' ? true : undefined)
      const generations = capturedEvents(client, '$ai_generation')
      expect(generations).toHaveLength(1)
      if (distinctId) {
        expect(distinctId).not.toHaveBeenCalled()
        expect(generations[0].properties.$process_person_profile).toBe(false)
        expect(generations[0].distinctId).toBe(traces[0].distinctId)
      }
      expect(generations[0].properties.$ai_input_tokens).toBe(100)
      expect(generations[0].properties.$ai_output_choices).toEqual([
        { role: 'assistant', content: [{ type: 'text', text: 'Partial answer' }] },
      ])
    }
  )

  it.each(['break', 'return', 'failure', 'hidden-partials'])('retains streamed text on %s', async (ending) => {
    const client = createMockClient()
    const failure = new Error('Stream interrupted')
    const shouldFail = ending === 'failure' || ending === 'hidden-partials'
    queryMock.mockReturnValue(
      scriptedQuery(
        [
          messageStart(),
          contentBlockStart(0, { type: 'text', text: '' }),
          contentBlockDelta(0, { type: 'text_delta', text: 'Already ' }),
          contentBlockDelta(0, { type: 'text_delta', text: 'delivered' }),
        ],
        { failure: shouldFail ? failure : undefined }
      )
    )
    const running = instrument({ client }).query({
      prompt: 'Hello',
      options: { includePartialMessages: ending !== 'hidden-partials' },
    })

    if (shouldFail) {
      await expect(drain(running)).rejects.toThrow(failure)
    } else {
      let deltas = 0
      for await (const message of running) {
        if (message.type === 'stream_event' && message.event.type === 'content_block_delta' && ++deltas === 2) {
          if (ending === 'return') await running.return()
          break
        }
      }
    }

    const generations = capturedEvents(client, '$ai_generation')
    expect(generations).toHaveLength(1)
    expect(generations[0].properties.$ai_output_choices).toEqual([
      { role: 'assistant', content: [{ type: 'text', text: 'Already delivered' }] },
    ])
    expect(generations[0].properties.$ai_is_error).toBe(shouldFail ? true : undefined)
    expect(capturedEvents(client, '$ai_trace')).toHaveLength(1)
  })

  it.each([false, true])(
    'replaces streamed blocks with complete assistant blocks (completed=%s)',
    async (completed) => {
      const client = createMockClient()
      queryMock.mockReturnValue(
        scriptedQuery([
          messageStart(),
          contentBlockStart(0, { type: 'text', text: '' }),
          contentBlockDelta(0, { type: 'text_delta', text: 'Draft' }),
          assistantMessage([{ type: 'text', text: 'Final text' }]),
          contentBlockStart(1, { type: 'thinking', thinking: '', signature: '' }),
          contentBlockDelta(1, { type: 'thinking_delta', thinking: 'Let me ' }),
          contentBlockDelta(1, { type: 'thinking_delta', thinking: 'check' }),
          ...(completed
            ? [
                assistantMessage([{ type: 'thinking', thinking: 'Let me check', signature: 'sig' }]),
                messageStop(),
                resultMessage(),
                messageStart(),
                messageStop(),
                resultMessage(),
              ]
            : []),
        ])
      )

      await drain(instrument({ client }).query({ prompt: 'Think' }))

      const generations = capturedEvents(client, '$ai_generation')
      expect(generations).toHaveLength(completed ? 2 : 1)
      expect(generations[0].properties.$ai_output_choices).toEqual([
        {
          role: 'assistant',
          content: [
            { type: 'text', text: 'Final text' },
            { type: 'reasoning', text: 'Let me check' },
          ],
        },
      ])
      if (completed) expect(generations[1].properties.$ai_output_choices).toEqual([])
    }
  )

  it.each([false, true])('retains partial tool arguments and respects privacy (privacy=%s)', async (privacyMode) => {
    const client = createMockClient()
    queryMock.mockReturnValue(
      scriptedQuery([
        messageStart(),
        contentBlockStart(0, { type: 'tool_use', id: 'tool_1', name: 'Read', input: {} }),
        contentBlockDelta(0, { type: 'input_json_delta', partial_json: '{"file_path":' }),
        contentBlockDelta(0, { type: 'input_json_delta', partial_json: '"/tmp' }),
      ])
    )

    await drain(instrument({ client, privacyMode }).query({ prompt: 'Read a file' }))

    expect(capturedEvents(client, '$ai_generation')[0].properties.$ai_output_choices).toEqual(
      privacyMode
        ? null
        : [
            {
              role: 'assistant',
              content: [
                { type: 'function', id: 'tool_1', function: { name: 'Read', arguments: '{"file_path":"/tmp' } },
              ],
            },
          ]
    )
    expect(capturedEvents(client, '$ai_span')).toHaveLength(0)
  })

  it.each(['return', 'throw'])('calls SDK cleanup on %s before the first next', async (ending) => {
    const client = createMockClient()
    const failure = new Error('Cancelled')
    const cleanup = vi.fn(async () => {
      if (ending === 'throw') throw failure
      return { done: true, value: undefined }
    })
    queryMock.mockReturnValue(scriptedQuery([], { control: { [ending]: cleanup } }))

    const running = instrument({ client }).query({ prompt: 'Hello' })
    if (ending === 'throw') await expect(running.throw(failure)).rejects.toThrow(failure)
    else await running.return()

    expect(cleanup).toHaveBeenCalledOnce()
    expect(client.capture).not.toHaveBeenCalled()
  })

  it('keeps the control methods of the underlying query', async () => {
    const client = createMockClient()
    const interrupt = vi.fn().mockResolvedValue(undefined)
    const received: any[] = []
    const streamInput = vi.fn(async (stream: AsyncIterable<any>) => {
      received.push(...(await drain(stream)))
    })
    queryMock.mockReturnValue(
      scriptedQuery([resultMessage(), resultMessage()], { control: { interrupt, streamInput } })
    )

    const running = instrument({ client }).query({ prompt: 'Hello' })
    await running.interrupt()
    await running.next()
    const followup = toolResultMessage('Follow-up')
    await running.streamInput(
      (async function* () {
        yield followup
      })()
    )

    expect(interrupt).toHaveBeenCalled()
    expect(received).toEqual([followup])
    await drain(running)
    expect(capturedEvents(client, '$ai_generation').map((event) => event.properties.$ai_input)).toEqual([
      [{ role: 'user', content: 'Hello' }],
      [{ role: 'user', content: 'Follow-up' }],
    ])
  })

  it.each([
    [true, false],
    [false, true],
    [true, undefined],
  ])('keeps privacy across per-query overrides (%s, %s)', async (privacyMode, queryPrivacyMode) => {
    const client = createMockClient()
    queryMock.mockReturnValue(
      scriptedQuery([
        messageStart(),
        assistantMessage([{ type: 'tool_use', id: 'toolu_1', name: 'Read', input: { file_path: '/tmp/a.ts' } }]),
        messageStop(),
        resultMessage(),
      ])
    )

    await drain(
      instrument({ client, privacyMode }).query({ prompt: 'Secret', posthog: { privacyMode: queryPrivacyMode } })
    )

    const generation = capturedEvents(client, '$ai_generation')[0]
    expect(generation.properties.$ai_input).toBeNull()
    expect(generation.properties.$ai_output_choices).toBeNull()
    expect(generation.properties.$process_person_profile).toBe(false)
    expect(generation.distinctId).toBe(generation.properties.$ai_trace_id)
    expect(capturedEvents(client, '$ai_span')[0].properties.$ai_input_state).toBeNull()
  })

  it('resolves the distinct ID from the result message and merges extra properties and groups', async () => {
    const client = createMockClient()
    queryMock.mockReturnValue(scriptedQuery([messageStart(), messageStop(), resultMessage()]))

    await drain(
      query({
        prompt: 'Hello',
        posthog: {
          client,
          distinctId: (result: any) => result.session_id,
          properties: { environment: 'production' },
          groups: { organization: 'org_1' },
        },
      })
    )

    const trace = capturedEvents(client, '$ai_trace')[0]
    expect(trace.distinctId).toBe('sess_123')
    expect(trace.properties.environment).toBe('production')
    expect(trace.groups).toEqual({ organization: 'org_1' })
    const generation = capturedEvents(client, '$ai_generation')[0]
    expect(generation.distinctId).toBe('sess_123')
    expect(generation.properties.$process_person_profile).toBeUndefined()
    expect(generation.options).toBeUndefined()
    expect(trace.options).toBeUndefined()
    expect(generation.properties.environment).toBe('production')
  })

  it.each([undefined, '', '  '])('captures personless events when the distinct ID is %j', async (distinctId) => {
    const client = createMockClient()
    queryMock.mockReturnValue(scriptedQuery([messageStart(), messageStop(), resultMessage()]))

    await drain(query({ prompt: 'Hello', posthog: { client, distinctId } }))

    for (const event of [capturedEvents(client, '$ai_trace')[0], capturedEvents(client, '$ai_generation')[0]]) {
      expect(event.distinctId).toBe(event.properties.$ai_trace_id)
      expect(event.properties.$process_person_profile).toBe(false)
      expect(event.options).toBeUndefined()
    }
  })

  describe('posthog-node event options', () => {
    const toolTurn = (): any =>
      scriptedQuery([
        messageStart(),
        assistantMessage([{ type: 'tool_use', id: 'toolu_1', name: 'Read', input: { file_path: '/tmp/a.ts' } }]),
        messageStop(),
        toolResultMessage([{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'contents' }]),
        resultMessage(),
      ])

    it.each(EVENT_OPTION_CASES)(
      'sends the processor options on posthog-node $major (personless: $personless)',
      async ({ major, personless }) => {
        const client = asPostHogNodeMajor(createMockClient(), major)
        queryMock.mockReturnValue(toolTurn())

        await drain(
          instrument({ client, distinctId: personless ? undefined : 'user-1', options: USER_EVENT_OPTIONS }).query({
            prompt: 'Hello',
          })
        )

        const events = allCapturedEvents(client)
        expect(events.map((event) => event.event).sort()).toEqual(['$ai_generation', '$ai_span', '$ai_trace'])
        for (const event of events) {
          expectUserEventOptions(event, major, personless)
        }
      }
    )

    it('merges per-query options over the processor options key by key', async () => {
      const client = asPostHogNodeMajor(createMockClient(), 6)
      queryMock.mockReturnValue(toolTurn())

      await drain(
        instrument({
          client,
          distinctId: 'user-1',
          options: { process_person_profile: true, cookieless_mode: true },
        }).query({ prompt: 'Hello', posthog: { options: { process_person_profile: false } } })
      )

      const events = allCapturedEvents(client)
      expect(events).toHaveLength(3)
      for (const event of events) {
        expect(event.options).toEqual({ process_person_profile: false, cookieless_mode: true })
      }
    })

    it('ignores per-query options that are not an object and keeps the processor options', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      const client = asPostHogNodeMajor(createMockClient(), 6)
      queryMock.mockReturnValue(toolTurn())

      await drain(
        instrument({ client, distinctId: 'user-1', options: { cookieless_mode: true } }).query({
          prompt: 'Hello',
          posthog: { options: 'cookieless' as any },
        })
      )
      expect(warn).toHaveBeenCalledWith('[PostHog AI] options must be an object, got string; ignoring them')
      warn.mockRestore()

      const events = allCapturedEvents(client)
      expect(events).toHaveLength(3)
      for (const event of events) {
        expect(event.options).toEqual({ cookieless_mode: true })
      }
    })
  })

  it('rotates turn state when result processing fails before trace capture', async () => {
    const client = createMockClient()
    const brokenResult = resultMessage()
    Object.defineProperty(brokenResult, 'usage', {
      get() {
        throw new Error('Unreadable usage')
      },
    })
    queryMock.mockReturnValue(
      scriptedQuery([
        assistantMessage([{ type: 'text', text: 'First' }]),
        brokenResult,
        toolResultMessage('Next'),
        assistantMessage([{ type: 'text', text: 'Second' }]),
        resultMessage(),
      ])
    )
    const onError = vi.fn()
    await drain(instrument({ client, onError }).query({ prompt: 'Hello' }))

    const traces = capturedEvents(client, '$ai_trace')
    expect(traces).toHaveLength(2)
    expect(traces[1].properties.$ai_trace_id).not.toBe(traces[0].properties.$ai_trace_id)
    expect(capturedEvents(client, '$ai_generation')[0].properties.$ai_output_choices).toEqual([
      { role: 'assistant', content: [{ type: 'text', text: 'Second' }] },
    ])
    expect(onError).toHaveBeenCalledOnce()
  })

  it('flushes anonymously after a resolver error and resolves the next turn independently', async () => {
    const client = createMockClient()
    const distinctId = vi
      .fn()
      .mockImplementationOnce(() => {
        throw new Error('Resolver failed')
      })
      .mockReturnValue('person_2')
    const onError = vi.fn()
    queryMock.mockReturnValue(
      scriptedQuery([messageStart(), messageStop(), resultMessage(), messageStart(), messageStop(), resultMessage()])
    )
    await drain(instrument({ client, distinctId, onError }).query({ prompt: 'Hello' }))
    const generations = capturedEvents(client, '$ai_generation')
    expect(generations).toHaveLength(2)
    expect(generations[0].properties.$process_person_profile).toBe(false)
    expect(generations[1].distinctId).toBe('person_2')
    expect(capturedEvents(client, '$ai_trace')[1].distinctId).toBe('person_2')
    expect(distinctId).toHaveBeenCalledTimes(2)
    expect(onError).toHaveBeenCalledOnce()
  })

  it.each([undefined, 'cancelled'])(
    'does not guess input for an unmatched queued reply (%s)',
    async (user_message_uuid) => {
      const client = createMockClient()
      const prompts = [
        { ...toolResultMessage('Older prompt'), uuid: 'old' },
        { ...toolResultMessage('Urgent prompt'), uuid: 'urgent', priority: 'now' },
      ]
      queryMock.mockImplementation(({ prompt }) =>
        (async function* () {
          await drain(prompt)
          yield { ...messageStart(), user_message_uuid }
          yield messageStop()
          yield resultMessage()
          yield { ...messageStart(), user_message_uuid: 'urgent' }
          yield messageStop()
          yield resultMessage({ queued_turn_count: 0 })
        })()
      )
      await drain(
        instrument({ client }).query({
          prompt: (async function* () {
            yield* prompts
          })(),
        })
      )
      const inputs = capturedEvents(client, '$ai_generation').map(({ properties }) => properties.$ai_input)
      expect(inputs).toEqual([[], [{ role: 'user', content: 'Urgent prompt' }]])
    }
  )

  it.each([
    { enableFullAiCapture: false, privacyMode: false },
    { enableFullAiCapture: true, privacyMode: false },
    { enableFullAiCapture: true, privacyMode: true },
  ])('preserves multimodal prompts using the capture policy (%j)', async ({ enableFullAiCapture, privacyMode }) => {
    const client = createMockClient()
    client.enableFullAiCapture = enableFullAiCapture
    const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } }
    const document = {
      type: 'document',
      source: { type: 'text', media_type: 'text/plain', data: 'Quarterly revenue: 123' },
    }
    const content = [{ type: 'text', text: 'Summarize these' }, image, document]
    const prompt = toolResultMessage(content)
    const received: any[] = []
    queryMock.mockImplementation(({ prompt: stream }) =>
      (async function* () {
        received.push(...(await drain(stream)))
        yield messageStart()
        yield messageStop()
        yield resultMessage()
      })()
    )

    await drain(
      instrument({ client, privacyMode }).query({
        prompt: (async function* () {
          yield prompt
        })(),
      })
    )

    expect(received).toEqual([prompt])
    expect(received[0]).toBe(prompt)
    expect(image.source.data).toBe('iVBORw0KGgo=')
    expect(capturedEvents(client, '$ai_generation')[0].properties.$ai_input).toEqual(
      privacyMode
        ? null
        : [
            {
              role: 'user',
              content: [
                content[0],
                enableFullAiCapture
                  ? image
                  : { ...image, source: { ...image.source, data: '[base64 image/png redacted]' } },
                document,
              ],
            },
          ]
    )
  })

  it.each([
    ['a file line\n'.repeat(900), `${'a file line\n'.repeat(900).slice(0, 5000)}... [truncated]`],
    ['!'.repeat(4999) + '😀', `${'!'.repeat(4999)}... [truncated]`],
  ])('truncates long tool results safely', async (content, expected) => {
    const client = createMockClient()
    queryMock.mockReturnValue(
      scriptedQuery([
        messageStart(),
        assistantMessage([{ type: 'tool_use', id: 'toolu_1', name: 'Read', input: {} }]),
        toolResultMessage([{ type: 'tool_result', tool_use_id: 'toolu_1', content }]),
        messageStop(),
        messageStart(),
        messageStop(),
        resultMessage(),
      ])
    )

    await drain(instrument({ client }).query({ prompt: 'Read it' }))

    const input = capturedEvents(client, '$ai_generation')[1].properties.$ai_input
    expect(input[0].content[0].content).toBe(expected)
  })

  it.each([false, true])('bounds deep content and applies argument capture policy (full=%s)', async (full) => {
    const client = createMockClient()
    client.enableFullAiCapture = full
    let nested: any = 'leaf'
    for (let depth = 0; depth < 4000; depth++) nested = { nested }
    const input = {
      body: 'some file content\n'.repeat(20000),
      nested,
      image: { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } },
    }
    queryMock.mockReturnValue(
      scriptedQuery([
        messageStart(),
        assistantMessage([{ type: 'tool_use', id: 'tool_1', name: 'Write', input }]),
        messageStop(),
        toolResultMessage([{ type: 'tool_result', tool_use_id: 'tool_1', content: nested }]),
        messageStart(),
        messageStop(),
        resultMessage(),
      ])
    )
    const onError = vi.fn()
    await drain(instrument({ client, onError }).query({ prompt: 'Write' }))
    const generations = capturedEvents(client, '$ai_generation')
    const args = generations[0].properties.$ai_output_choices[0].content[0].function.arguments
    expect(args.body.length).toBe(full ? input.body.length : 200000 + '... [truncated]'.length)
    expect(args.image.source.data).toBe(full ? input.image.source.data : '[base64 image/png redacted]')
    expect(JSON.stringify(args.nested)).toContain('[Truncated]')
    expect(JSON.stringify(generations[1].properties.$ai_input)).toContain('[Truncated]')
    expect(onError).not.toHaveBeenCalled()
  })

  it.each([false, true])(
    'keeps original tool-span output at 200000 bytes and history at 5000 bytes (full=%s)',
    async (full) => {
      const client = createMockClient()
      client.enableFullAiCapture = full
      const content = { body: '!'.repeat(200001), summary: '42 rows matched' }
      queryMock.mockReturnValue(
        scriptedQuery([
          messageStart(),
          assistantMessage([{ type: 'tool_use', id: 'tool_span_limits', name: 'Read', input: {} }]),
          messageStop(),
          toolResultMessage([{ type: 'tool_result', tool_use_id: 'tool_span_limits', content, is_error: true }]),
          messageStart(),
          messageStop(),
          resultMessage(),
        ])
      )
      await drain(instrument({ client }).query({ prompt: 'Read' }))
      const span = capturedEvents(client, '$ai_span').find(
        (event) => event.properties.$ai_span_id === 'tool_span_limits'
      )
      const generations = capturedEvents(client, '$ai_generation')
      expect(span.properties.$ai_output_state).toEqual({
        body: full ? content.body : '!'.repeat(200000) + '... [truncated]',
        summary: content.summary,
      })
      const history = generations[1].properties.$ai_input[0].content[0]
      expect(history).toEqual({
        type: 'tool_result',
        tool_use_id: 'tool_span_limits',
        is_error: true,
        content: { body: full ? content.body : '!'.repeat(5000) + '... [truncated]', summary: content.summary },
      })
      expect(span.properties.$ai_parent_id).toBe(generations[0].properties.$ai_span_id)
      expect(span.properties.$ai_trace_id).toBe(generations[0].properties.$ai_trace_id)
      expect(content.body.length).toBe(200001)
    }
  )

  it.each(['client', 'query'])(
    'does not traverse private tool results with full capture enabled (privacy=%s)',
    async (source) => {
      const client = createMockClient()
      client.enableFullAiCapture = true
      if (source === 'client') client.privacy_mode = true
      let reads = 0
      const content = {
        get secret() {
          reads++
          throw new Error('must not inspect private data')
        },
      }
      queryMock.mockReturnValue(
        scriptedQuery([
          messageStart(),
          assistantMessage([{ type: 'tool_use', id: 'private_tool', name: 'Read', input: {} }]),
          messageStop(),
          toolResultMessage([{ type: 'tool_result', tool_use_id: 'private_tool', content }]),
          messageStart(),
          messageStop(),
          resultMessage(),
        ])
      )
      await drain(instrument({ client, privacyMode: source === 'query' }).query({ prompt: 'Read' }))
      expect(reads).toBe(0)
      const span = capturedEvents(client, '$ai_span')[0]
      expect(span.properties.$ai_output_state).toBeNull()
      for (const generation of capturedEvents(client, '$ai_generation')) {
        expect(generation.properties.$ai_input).toBeNull()
        expect(generation.properties.$ai_output_choices).toBeNull()
      }
    }
  )

  it('reports instrumentation failures through onError without breaking the query', async () => {
    const client = createMockClient()
    client.capture.mockImplementation(() => {
      throw new Error('capture failed')
    })
    const onError = vi.fn()
    queryMock.mockReturnValue(
      scriptedQuery([
        messageStart(),
        assistantMessage([{ type: 'tool_use', id: 'toolu_1', name: 'Read', input: {} }]),
        messageStop(),
        resultMessage(),
      ])
    )

    const yielded = await drain(instrument({ client, onError }).query({ prompt: 'Hello' }))

    expect(yielded).toHaveLength(2)
    expect(onError).toHaveBeenCalled()
  })

  it('awaits delivery when captureImmediate is set', async () => {
    const client = createMockClient()
    queryMock.mockReturnValue(scriptedQuery([messageStart(), messageStop(), resultMessage()]))

    await drain(instrument({ client, captureImmediate: true }).query({ prompt: 'Hello' }))

    expect(client.capture).not.toHaveBeenCalled()
    expect(client.captureImmediate).toHaveBeenCalled()
  })

  it.each([true, false])('records per-turn costs from cumulative totals (streaming=%s)', async (streaming) => {
    const client = createMockClient()
    queryMock.mockReturnValue(
      scriptedQuery(
        [0.1, 0.3, 0.05, 0.4].flatMap((total_cost_usd, index) => [
          ...(index === 3 ? [{ type: 'conversation_reset', new_conversation_id: 'new_session' }] : []),
          ...(streaming ? [messageStart(), messageStop()] : []),
          resultMessage({ total_cost_usd }),
        ])
      )
    )

    await drain(instrument({ client }).query({ prompt: 'Hello' }))

    for (const event of streaming ? ['$ai_trace'] : ['$ai_trace', '$ai_generation']) {
      const costs = capturedEvents(client, event).map((capture) => capture.properties.$ai_total_cost_usd)
      expect(costs).toHaveLength(4)
      expect(costs[0]).toBeCloseTo(0.1)
      expect(costs[1]).toBeCloseTo(0.2)
      expect(costs[2]).toBeCloseTo(0.05)
      expect(costs[3]).toBeCloseTo(0.4)
    }
  })

  it.each([false, true])('keeps output within its turn (streamed first turn=%s)', async (streaming) => {
    const client = createMockClient()
    queryMock.mockReturnValue(
      scriptedQuery([
        ...(streaming ? [messageStart(), messageStop()] : []),
        assistantMessage([{ type: 'text', text: 'First turn' }]),
        resultMessage(),
        assistantMessage([{ type: 'text', text: 'Second turn' }]),
        resultMessage(),
      ])
    )

    await drain(instrument({ client }).query({ prompt: 'Hello' }))

    const generations = capturedEvents(client, '$ai_generation')
    expect(generations).toHaveLength(2)
    expect(generations[1].properties.$ai_output_choices).toEqual([
      { role: 'assistant', content: [{ type: 'text', text: 'Second turn' }] },
    ])
    expect(generations[1].properties.$ai_input).toEqual([])
  })

  it('keeps subagent content separate and parents nested tools to the agent tool', async () => {
    const client = createMockClient()
    queryMock.mockReturnValue(
      scriptedQuery([
        messageStart(),
        assistantMessage([{ type: 'tool_use', id: 'agent_1', name: 'Agent', input: {} }]),
        messageStop(),
        {
          ...assistantMessage([{ type: 'tool_use', id: 'nested_1', name: 'Read', input: {} }]),
          parent_tool_use_id: 'agent_1',
        },
        {
          ...toolResultMessage([{ type: 'tool_result', tool_use_id: 'nested_1', content: 'Child data' }]),
          parent_tool_use_id: 'agent_1',
        },
        { ...assistantMessage([{ type: 'text', text: 'Child answer' }]), parent_tool_use_id: 'agent_1' },
        toolResultMessage([{ type: 'tool_result', tool_use_id: 'agent_1', content: 'Summary' }]),
        messageStart(),
        assistantMessage([{ type: 'text', text: 'Main answer' }]),
        messageStop(),
        resultMessage(),
      ])
    )

    await drain(instrument({ client }).query({ prompt: 'Delegate' }))

    const nested = capturedEvents(client, '$ai_span').find(({ properties }) => properties.$ai_span_id === 'nested_1')
    expect(nested.properties.$ai_parent_id).toBe('agent_1')
    expect(nested.properties.$ai_output_state).toBe('Child data')
    const generation = capturedEvents(client, '$ai_generation')[1].properties
    expect(generation.$ai_input).toEqual([
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'agent_1', content: 'Summary' }] },
    ])
    expect(generation.$ai_output_choices).toEqual([
      { role: 'assistant', content: [{ type: 'text', text: 'Main answer' }] },
    ])
  })

  it.each([false, true])(
    'keeps capture failures from corrupting later events (immediate=%s)',
    async (captureImmediate) => {
      const client = createMockClient()
      const onError = vi.fn()
      const capture = captureImmediate ? client.captureImmediate : client.capture
      let failedTrace = false
      capture.mockImplementation((event: any) => {
        if (event.event === '$ai_span' || (event.event === '$ai_trace' && !failedTrace)) {
          if (event.event === '$ai_trace') failedTrace = true
          if (captureImmediate) return Promise.reject(new Error('capture failed'))
          throw new Error('capture failed')
        }
        return captureImmediate ? Promise.resolve() : undefined
      })
      queryMock.mockReturnValue(
        scriptedQuery(
          [0.1, 0.3].flatMap((total_cost_usd) => [
            messageStart(),
            assistantMessage([
              { type: 'text', text: 'Reading' },
              { type: 'tool_use', id: 'tool_1', name: 'Read', input: {} },
              { type: 'tool_use', id: 'tool_2', name: 'Read', input: {} },
            ]),
            messageStop(),
            resultMessage({ total_cost_usd }),
          ])
        )
      )

      await drain(instrument({ client, captureImmediate, onError }).query({ prompt: 'Hello' }))

      const events = capture.mock.calls.map(([event]: any[]) => event)
      const generations = events.filter((event: any) => event.event === '$ai_generation')
      const traces = events.filter((event: any) => event.event === '$ai_trace')
      expect(traces).toHaveLength(2)
      expect(traces[1].properties.$ai_trace_id).not.toBe(traces[0].properties.$ai_trace_id)
      expect(traces[1].properties.$ai_total_cost_usd).toBeCloseTo(0.2)
      expect(generations.map((event: any) => event.properties.$ai_span_name)).toEqual(['generation_1', 'generation_1'])
      expect(generations[0].properties.$ai_output_choices[0].content).toHaveLength(3)
      expect(events.filter((event: any) => event.event === '$ai_span')).toHaveLength(4)
      expect(onError).toHaveBeenCalledTimes(5)
    }
  )

  it.each(
    [false, true].flatMap((captureImmediate) =>
      [undefined, 'fixed-trace'].map((traceId) => ({ captureImmediate, traceId }))
    )
  )(
    'does not duplicate a completed error trace when the SDK then throws (%j)',
    async ({ captureImmediate, traceId }) => {
      const client = createMockClient()
      const failure = new Error('Claude Code returned an error result: Credit balance is too low')
      queryMock.mockReturnValue(
        scriptedQuery([resultMessage({ is_error: true, result: 'Credit balance is too low', api_error_status: 400 })], {
          failure,
        })
      )

      await expect(drain(instrument({ client, captureImmediate, traceId }).query({ prompt: 'Hello' }))).rejects.toBe(
        failure
      )

      const capture = captureImmediate ? client.captureImmediate : client.capture
      const events = capture.mock.calls.map(([event]: any[]) => event)
      const traces = events.filter((event: any) => event.event === '$ai_trace')
      expect(traces).toHaveLength(1)
      expect(events.filter((event: any) => event.event === '$ai_generation')).toHaveLength(1)
      expect(traces[0].properties).toMatchObject({
        $ai_is_error: true,
        $ai_http_status: 400,
        $ai_error: JSON.stringify('Credit balance is too low'),
        $ai_latency: 4,
      })
      if (traceId) expect(traces[0].properties.$ai_trace_id).toBe(traceId)
    }
  )

  it.each([false, true])('captures failures outside a completed turn (previous result=%s)', async (previousResult) => {
    const client = createMockClient()
    const failure = new Error('Transport failed')
    queryMock.mockReturnValue(scriptedQuery(previousResult ? [resultMessage(), messageStart()] : [], { failure }))

    await expect(drain(instrument({ client }).query({ prompt: 'Hello' }))).rejects.toBe(failure)

    const traces = capturedEvents(client, '$ai_trace')
    expect(traces).toHaveLength(previousResult ? 2 : 1)
    expect(traces[traces.length - 1].properties).toMatchObject({
      $ai_is_error: true,
      $ai_error: JSON.stringify({ name: 'Error', message: 'Transport failed', stack: failure.stack }),
    })
  })

  it.each([
    { subtype: 'error_during_execution', errors: ['CLI failed', 'Try again'] },
    { subtype: 'success', result: 'The request was rejected' },
  ])('captures error result details (%j)', async (errorResult) => {
    const client = createMockClient()
    client.options = { enableExceptionAutocapture: true }
    queryMock.mockReturnValue(scriptedQuery([resultMessage({ ...errorResult, is_error: true })]))

    await drain(instrument({ client }).query({ prompt: 'Hello' }))

    for (const event of ['$ai_generation', '$ai_trace']) {
      const properties = capturedEvents(client, event)[0].properties
      expect(properties.$ai_is_error).toBe(true)
      expect(properties.$ai_error).toContain(errorResult.errors?.[0] ?? errorResult.result)
    }
    const generation = capturedEvents(client, '$ai_generation')[0].properties
    expect(generation.$ai_error).toBe(capturedEvents(client, '$ai_trace')[0].properties.$ai_error)
    expect(generation.$ai_http_status).toBe(500)
    expect(generation.$exception_event_id).toBe(client.captureException.mock.calls[0][3])
  })

  it.each(
    ['fallback', 'unfinished', 'completed'].flatMap((mode) =>
      [429, 500, null, undefined].map((status) => ({ mode, status }))
    )
  )('captures reported API status without relabeling completed generations (%j)', async ({ mode, status }) => {
    const client = createMockClient()
    queryMock.mockReturnValue(
      scriptedQuery([
        ...(mode !== 'fallback' ? [messageStart()] : []),
        ...(mode === 'completed' ? [messageStop()] : []),
        resultMessage({ is_error: true, result: 'Request failed', api_error_status: status }),
      ])
    )

    await drain(instrument({ client }).query({ prompt: 'Hello' }))

    const generation = capturedEvents(client, '$ai_generation')[0].properties
    const trace = capturedEvents(client, '$ai_trace')[0].properties
    expect(generation.$ai_http_status).toBe(mode === 'completed' ? 200 : (status ?? 500))
    expect(trace.$ai_http_status).toBe(status ?? undefined)
    expect(trace.$ai_is_error).toBe(true)
    expect(trace.$ai_error).toBe(JSON.stringify('Request failed'))
  })

  it('includes SDK time to first token in generation latency', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'performance'] })
    try {
      const client = createMockClient()
      queryMock.mockReturnValue(
        (async function* () {
          yield { ...messageStart(), ttft_ms: 1200 }
          vi.advanceTimersByTime(200)
          vi.setSystemTime(Date.now() - 5000)
          yield messageStop()
          yield resultMessage()
        })()
      )

      await drain(instrument({ client }).query({ prompt: 'Hello' }))

      const generation = capturedEvents(client, '$ai_generation')[0].properties
      expect(generation.$ai_latency).toBeCloseTo(1.4)
      expect(generation.$ai_time_to_first_token).toBe(1.2)
    } finally {
      vi.useRealTimers()
    }
  })

  it.each([false, true])(
    'captures queued input per turn and preserves reply correlation (partials=%s)',
    async (includePartialMessages) => {
      const client = createMockClient()
      const prompts = [
        { ...toolResultMessage('Context'), shouldQuery: false },
        { ...toolResultMessage('First prompt'), uuid: 'prompt_1' },
        { ...toolResultMessage('Second prompt'), uuid: 'prompt_2' },
      ]
      const received: any[] = []
      const replies = [
        assistantMessage([{ type: 'text', text: 'First answer' }]),
        assistantMessage([{ type: 'text', text: 'Second answer' }]),
      ]
      queryMock.mockImplementation(({ prompt }) =>
        (async function* () {
          for await (const message of prompt) received.push(message)
          for (const index of [0, 1]) {
            yield { ...prompts[index + 1], isReplay: true }
            yield { ...messageStart(), user_message_uuid: `prompt_${index + 1}` }
            yield replies[index]
            yield messageStop()
            yield resultMessage()
          }
        })()
      )
      const prompt = (async function* () {
        yield* prompts
      })()

      const yielded = await drain(
        instrument({ client }).query({ prompt, options: { includePartialMessages, systemPrompt: 'System' } })
      )

      expect(received).toEqual(prompts)
      received.forEach((message, index) => expect(message).toBe(prompts[index]))
      const generations = capturedEvents(client, '$ai_generation')
      expect(generations[0].properties.$ai_input).toEqual([
        { role: 'system', content: 'System' },
        { role: 'user', content: 'Context' },
        { role: 'user', content: 'First prompt' },
      ])
      expect(generations[1].properties.$ai_input).toEqual([
        { role: 'system', content: 'System' },
        { role: 'user', content: 'Second prompt' },
      ])
      expect(
        yielded.filter((message) => message.type === 'assistant').map((message) => message.user_message_uuid)
      ).toEqual(includePartialMessages ? [undefined, undefined] : ['prompt_1', 'prompt_2'])
      expect(replies[0].user_message_uuid).toBeUndefined()
    }
  )
})
