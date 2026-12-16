import { PostHogTraceExporter } from '../src/otel'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'
import type { ReadableSpan } from '@opentelemetry/sdk-trace-base'

vi.mock('@opentelemetry/exporter-trace-otlp-http', () => {
  const MockExporter = vi.fn()
  MockExporter.prototype.export = vi.fn()
  MockExporter.prototype.shutdown = vi.fn().mockResolvedValue(undefined)
  MockExporter.prototype.forceFlush = vi.fn().mockResolvedValue(undefined)
  return { OTLPTraceExporter: MockExporter }
})

const DEFAULT_TOKEN = 'phc_test'
const OTEL_IMAGE_BASE64 = 'A'.repeat(2000)
const OTEL_IMAGE_MESSAGES = JSON.stringify([
  { role: 'user', parts: [{ type: 'blob', modality: 'image', mime_type: 'image/png', content: OTEL_IMAGE_BASE64 }] },
])

function blobContent(span: ReadableSpan): unknown {
  return JSON.parse(span.attributes['gen_ai.input.messages'] as string)[0].parts[0].content
}

function makeSpan(name: string, attributes: Record<string, unknown> = {}): ReadableSpan {
  return { name, attributes } as unknown as ReadableSpan
}

function getSuperExport(): vi.Mock {
  return OTLPTraceExporter.prototype.export as vi.Mock
}

function getSuperShutdown(): vi.Mock {
  return OTLPTraceExporter.prototype.shutdown as vi.Mock
}

function getSuperForceFlush(): vi.Mock {
  return OTLPTraceExporter.prototype.forceFlush as vi.Mock
}

describe('PostHogTraceExporter', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it.each([
    {
      name: 'default host',
      projectToken: 'phc_test123',
      host: undefined,
      expectedUrl: 'https://us.i.posthog.com/i/v0/ai/otel',
      expectedToken: 'phc_test123',
    },
    {
      name: 'custom host',
      projectToken: 'phc_test456',
      host: 'https://eu.i.posthog.com',
      expectedUrl: 'https://eu.i.posthog.com/i/v0/ai/otel',
      expectedToken: 'phc_test456',
    },
    {
      name: 'trailing slash',
      projectToken: 'phc_test789',
      host: 'https://custom.posthog.com/',
      expectedUrl: 'https://custom.posthog.com/i/v0/ai/otel',
      expectedToken: 'phc_test789',
    },
    {
      name: 'multiple trailing slashes',
      projectToken: 'phc_test000',
      host: 'https://custom.posthog.com///',
      expectedUrl: 'https://custom.posthog.com/i/v0/ai/otel',
      expectedToken: 'phc_test000',
    },
    {
      name: 'trimmed whitespace-sensitive values',
      projectToken: '  phc_test999\t ',
      host: '  https://custom.posthog.com/\n',
      expectedUrl: 'https://custom.posthog.com/i/v0/ai/otel',
      expectedToken: 'phc_test999',
    },
  ])('configures the OTLP exporter correctly with $name', ({ projectToken, host, expectedUrl, expectedToken }) => {
    new PostHogTraceExporter({ projectToken, host })

    expect(OTLPTraceExporter).toHaveBeenCalledWith({
      url: expectedUrl,
      headers: {
        Authorization: `Bearer ${expectedToken}`,
      },
    })
  })

  it.each([
    ['missing', {}],
    ['empty', { projectToken: '' }],
    ['blank', { projectToken: '  \n\t ' }],
  ])('disables and no-ops when projectToken is %s', (_case, options) => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const exporter = new PostHogTraceExporter(options as any)
    const callback = vi.fn()

    exporter.export([makeSpan('gen_ai.chat')], callback)

    expect(getSuperExport()).not.toHaveBeenCalled()
    expect(callback).toHaveBeenCalledWith({ code: 0 })
    expect(warnSpy).toHaveBeenCalledWith(
      '[PostHogTraceExporter] projectToken is missing or blank; the exporter will be disabled.'
    )
    warnSpy.mockRestore()
  })

  it('does not validate host when disabled by missing projectToken', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    expect(() => new PostHogTraceExporter({ projectToken: '', host: 'not a url' })).not.toThrow()

    expect(warnSpy).toHaveBeenCalledWith(
      '[PostHogTraceExporter] projectToken is missing or blank; the exporter will be disabled.'
    )
    warnSpy.mockRestore()
  })

  it('inherits shutdown from OTLPTraceExporter', async () => {
    const exporter = new PostHogTraceExporter({ projectToken: DEFAULT_TOKEN })
    await exporter.shutdown()
    expect(getSuperShutdown()).toHaveBeenCalled()
  })

  it('inherits forceFlush from OTLPTraceExporter', async () => {
    const exporter = new PostHogTraceExporter({ projectToken: DEFAULT_TOKEN })
    await exporter.forceFlush()
    expect(getSuperForceFlush()).toHaveBeenCalled()
  })
})

describe('PostHogTraceExporter AI span filtering', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('exports only AI spans', () => {
    const exporter = new PostHogTraceExporter({ projectToken: DEFAULT_TOKEN })
    const callback = vi.fn()

    exporter.export([makeSpan('gen_ai.chat'), makeSpan('http.request'), makeSpan('llm.completion')], callback)

    expect(getSuperExport()).toHaveBeenCalledWith(
      [expect.objectContaining({ name: 'gen_ai.chat' }), expect.objectContaining({ name: 'llm.completion' })],
      expect.any(Function)
    )
  })

  it('calls back with success immediately when no AI spans are present', () => {
    const exporter = new PostHogTraceExporter({ projectToken: DEFAULT_TOKEN })
    const callback = vi.fn()

    exporter.export([makeSpan('http.request'), makeSpan('db.query')], callback)

    expect(getSuperExport()).not.toHaveBeenCalled()
    expect(callback).toHaveBeenCalledWith({ code: 0 })
  })

  it('detects AI spans by attribute keys', () => {
    const exporter = new PostHogTraceExporter({ projectToken: DEFAULT_TOKEN })
    const callback = vi.fn()

    exporter.export([makeSpan('some.operation', { 'gen_ai.model': 'gpt-4' }), makeSpan('other.operation')], callback)

    expect(getSuperExport()).toHaveBeenCalledWith(
      [expect.objectContaining({ name: 'some.operation' })],
      expect.any(Function)
    )
  })

  it('redacts multimodal content before exporting', () => {
    const exporter = new PostHogTraceExporter({ projectToken: DEFAULT_TOKEN })
    const callback = vi.fn()

    exporter.export([makeSpan('gen_ai.chat', { 'gen_ai.prompt': 'data:image/png;base64,iVBORw0KGgo' })], callback)

    const exported = getSuperExport().mock.calls[0][0] as ReadableSpan[]
    expect(exported[0].attributes['gen_ai.prompt']).toBe('[base64 image/png redacted]')
  })

  it.each([
    ['drops', true],
    ['keeps', false],
  ])('%s content attributes and events when privacyMode is %s', (_verb, privacyMode) => {
    const exporter = new PostHogTraceExporter({ projectToken: DEFAULT_TOKEN, privacyMode })
    const content = Object.fromEntries(
      [
        'ai.prompt',
        'ai.response.toolCalls',
        'ai.toolCall.args',
        'ai.documents',
        'ai.request.text',
        'ai.decision.state',
        'ai.decision.questions',
        'ai.decision.answers',
        'gen_ai.output.messages',
        'gen_ai.system_instructions',
        'gen_ai.completion.0.content',
        'gen_ai.prompt.variable.city',
        'gen_ai.retrieval.documents',
        'gen_ai.retrieval.query.text',
        'gen_ai.memory.query.text',
        'gen_ai.memory.records',
        'gen_ai.evaluation.explanation',
        'gen_ai.task.input',
        'gen_ai.task.output',
        'gen_ai.guardrail.input',
        'gen_ai.guardrail.output',
        'gen_ai.guardrail.error.message',
        'gen_ai.response.revised_prompt',
        'mcp.response.value',
        'traceloop.entity.input',
        'traceloop.prompt.template',
        'traceloop.prompt.template_variables.city',
        'db.marqo.search.query',
        'db.chroma.query.where_document',
        'llm.prompts',
        'llm.input_messages',
        'llm.input_messages.0.message.content',
        'llm.choices.0.completion.text',
        'llm.function_call',
        'llm.prompt_template.variables',
        'llm.invocation_parameters',
        'embedding.embeddings.0.embedding.text',
        'embedding.embeddings.0.embedding.vector',
        'retrieval.documents.0.document.content',
        'retrieval.documents.0.document.metadata',
        'reranker.query',
        'reranker.input_documents.0.document.content',
        'reranker.output_documents.0.document.content',
        'input.images.0.image.url',
        'model_request_parameters',
        'inputs',
        'prompt',
        'langfuse.trace.input',
        'langfuse.trace.output',
        'langfuse.observation.input',
        'langfuse.observation.output',
        'langfuse.observation.status_message',
        'langfuse.experiment.item.expected_output',
        'mastra.agent_run.input',
        'mastra.tool_call.output',
        'exception.message',
      ].map((key) => [key, 'CANARY_7f3a'])
    )
    const functionTool = { type: 'function', name: 'lookup' }
    const mcpTool = { type: 'mcp', server_url: 'https://mcp.example.com', authorization: 'CANARY_7f3a' }
    const googleMcpServerTool = {
      type: 'mcp_server',
      name: 'docs',
      url: 'https://mcp.example.com',
      headers: { 'x-api-key': 'CANARY_7f3a' },
    }
    const vercelMcpTool = {
      type: 'provider',
      id: 'openai.mcp',
      name: 'mcp',
      args: { serverUrl: 'https://mcp.example.com', headers: { Authorization: 'CANARY_7f3a' } },
    }
    const toolDefinitions = (mcp: object, googleMcp: object, vercelMcp: object): Record<string, unknown> => ({
      'gen_ai.tool.definitions': JSON.stringify([functionTool, mcp, googleMcp]),
      'ai.prompt.tools': [JSON.stringify(functionTool), JSON.stringify(vercelMcp), JSON.stringify(googleMcp)],
      'llm.tools.0.tool.json_schema': JSON.stringify(mcp),
      'llm.tools.2.tool.json_schema': JSON.stringify(googleMcp),
    })
    const metadata = {
      'gen_ai.prompt.name': 'support-reply',
      'gen_ai.prompt.version': '3',
      'gen_ai.usage.output_tokens': 7,
    }
    const unparseableTool = { 'llm.tools.1.tool.json_schema': 'lookup(q: string)' }
    const tools = { ...toolDefinitions(mcpTool, googleMcpServerTool, vercelMcpTool), ...unparseableTool }
    const redactedTools = toolDefinitions(
      { ...mcpTool, authorization: '[REDACTED]' },
      { ...googleMcpServerTool, headers: '[REDACTED]' },
      { ...vercelMcpTool, args: { ...vercelMcpTool.args, headers: '[REDACTED]' } }
    )
    const providerMetadata = JSON.stringify({
      gateway: { cost: '0.0012' },
      google: { groundingMetadata: { webSearchQueries: ['CANARY_7f3a'] } },
    })
    const exceptionEvent = {
      name: 'exception',
      attributes: { 'exception.type': 'AI_APICallError', 'exception.message': 'CANARY_7f3a' },
      time: [0, 0],
    }
    const events = [
      exceptionEvent,
      { name: 'gen_ai.user.message', attributes: { content: 'CANARY_7f3a' }, time: [0, 0] },
      { name: 'db.query.result', attributes: { 'db.query.result.document': 'CANARY_7f3a' }, time: [0, 0] },
      { name: 'qdrant.search.result.0', attributes: { 'qdrant.search.result.0.payload': 'CANARY_7f3a' }, time: [0, 0] },
    ]

    exporter.export(
      [
        {
          ...makeSpan('ai.streamText.doStream', {
            ...content,
            ...metadata,
            ...tools,
            'ai.response.providerMetadata': providerMetadata,
          }),
          events,
        } as unknown as ReadableSpan,
      ],
      vi.fn()
    )

    const exported = getSuperExport().mock.calls[0][0] as ReadableSpan[]
    expect(exported[0].attributes).toEqual(
      privacyMode
        ? {
            ...metadata,
            ...redactedTools,
            'ai.response.providerMetadata': JSON.stringify({ gateway: { cost: '0.0012' } }),
          }
        : {
            ...content,
            ...metadata,
            ...redactedTools,
            ...unparseableTool,
            'ai.response.providerMetadata': providerMetadata,
          }
    )
    expect(exported[0].events).toEqual(
      privacyMode ? [{ ...exceptionEvent, attributes: { 'exception.type': 'AI_APICallError' } }] : events
    )
  })
})

describe('PostHogTraceExporter request size limit', () => {
  afterEach(() => {
    getSuperExport().mockReset()
  })

  beforeEach(() => {
    vi.clearAllMocks()
  })

  function makeSpans(count: number): ReadableSpan[] {
    return Array.from({ length: count }, (_, i) => makeSpan(`gen_ai.chat.${i}`))
  }

  function chunkSizes(): number[] {
    return getSuperExport().mock.calls.map((call) => call[0].length)
  }

  it('sends at most 100 spans per request, in order, and reports success once', () => {
    getSuperExport().mockImplementation((_spans, callback) => callback({ code: 0 }))
    const exporter = new PostHogTraceExporter({ projectToken: DEFAULT_TOKEN })
    const callback = vi.fn()

    exporter.export(makeSpans(250), callback)

    expect(chunkSizes()).toEqual([100, 100, 50])
    const sentNames = getSuperExport()
      .mock.calls.flatMap((call) => call[0])
      .map((span: ReadableSpan) => span.name)
    expect(sentNames).toEqual(makeSpans(250).map((span) => span.name))
    expect(callback).toHaveBeenCalledTimes(1)
    expect(callback).toHaveBeenCalledWith({ code: 0 })
  })

  it('stops at the first failed chunk and reports that failure once', () => {
    const failure = { code: 1, error: new Error('rejected') }
    getSuperExport()
      .mockImplementationOnce((_spans, callback) => callback({ code: 0 }))
      .mockImplementationOnce((_spans, callback) => callback(failure))
    const exporter = new PostHogTraceExporter({ projectToken: DEFAULT_TOKEN })
    const callback = vi.fn()

    exporter.export(makeSpans(250), callback)

    expect(chunkSizes()).toEqual([100, 100])
    expect(callback).toHaveBeenCalledTimes(1)
    expect(callback).toHaveBeenCalledWith(failure)
  })

  it('waits for each chunk to finish before sending the next', () => {
    const pending: Array<(result: { code: number }) => void> = []
    getSuperExport().mockImplementation((_spans, callback) => pending.push(callback))
    const exporter = new PostHogTraceExporter({ projectToken: DEFAULT_TOKEN })
    const callback = vi.fn()

    exporter.export(makeSpans(150), callback)
    expect(chunkSizes()).toEqual([100])

    pending[0]({ code: 0 })
    expect(chunkSizes()).toEqual([100, 50])
    expect(callback).not.toHaveBeenCalled()

    pending[1]({ code: 0 })
    expect(callback).toHaveBeenCalledWith({ code: 0 })
  })

  it.each(['shutdown', 'forceFlush'] as const)('%s waits for every chunk of an in-flight export', async (method) => {
    const pending: Array<(result: { code: number }) => void> = []
    getSuperExport().mockImplementation((_spans, callback) => pending.push(callback))
    const exporter = new PostHogTraceExporter({ projectToken: DEFAULT_TOKEN })
    let settled = false
    exporter.export(makeSpans(250), vi.fn())

    const done = exporter[method]().then(() => (settled = true))
    for (let i = 0; i < 3; i++) {
      await Promise.resolve()
      expect(settled).toBe(false)
      pending[i]({ code: 0 })
    }
    await done

    expect(chunkSizes()).toEqual([100, 100, 50])
    expect(method === 'shutdown' ? getSuperShutdown() : getSuperForceFlush()).toHaveBeenCalledTimes(1)
  })

  it('fails exports once shutdown starts without sending them, and shares one shutdown', async () => {
    const pending: Array<(result: { code: number }) => void> = []
    getSuperExport().mockImplementation((_spans, callback) => pending.push(callback))
    const exporter = new PostHogTraceExporter({ projectToken: DEFAULT_TOKEN })
    exporter.export(makeSpans(100), vi.fn())

    const shutdown = exporter.shutdown()
    expect(exporter.shutdown()).toBe(shutdown)
    const late = vi.fn()
    exporter.export(makeSpans(101), late)
    expect(late).toHaveBeenCalledWith(expect.objectContaining({ code: 1 }))

    pending[0]({ code: 0 })
    await shutdown

    expect(chunkSizes()).toEqual([100])
    expect(getSuperShutdown()).toHaveBeenCalledTimes(1)
  })

  it('reports a failed export when sending a later chunk throws', async () => {
    const error = new Error('send failed')
    const pending: Array<(result: { code: number }) => void> = []
    getSuperExport()
      .mockImplementationOnce((_spans, callback) => pending.push(callback))
      .mockImplementationOnce(() => {
        throw error
      })
    const exporter = new PostHogTraceExporter({ projectToken: DEFAULT_TOKEN })
    const callback = vi.fn()

    exporter.export(makeSpans(250), callback)
    pending[0]({ code: 0 })

    expect(callback).toHaveBeenCalledTimes(1)
    expect(callback).toHaveBeenCalledWith({ code: 1, error })
    await exporter.shutdown()
  })

  it.each([
    [100, [100]],
    [101, [100, 1]],
    [200, [100, 100]],
  ])('splits %i spans into requests of %j', (count, expected) => {
    getSuperExport().mockImplementation((_spans, callback) => callback({ code: 0 }))
    const exporter = new PostHogTraceExporter({ projectToken: DEFAULT_TOKEN })
    const callback = vi.fn()

    exporter.export(makeSpans(count), callback)

    expect(chunkSizes()).toEqual(expected)
    expect(callback).toHaveBeenCalledTimes(1)
    expect(callback).toHaveBeenCalledWith({ code: 0 })
  })

  it('counts only the AI spans it sends toward the limit', () => {
    getSuperExport().mockImplementation((_spans, callback) => callback({ code: 0 }))
    const exporter = new PostHogTraceExporter({ projectToken: DEFAULT_TOKEN })
    const spans = makeSpans(150).flatMap((span, i) => (i < 60 ? [span, makeSpan(`http.request.${i}`)] : [span]))

    exporter.export(spans, vi.fn())

    expect(chunkSizes()).toEqual([100, 50])
  })

  it('splits spans into requests after privacy mode strips their content', () => {
    getSuperExport().mockImplementation((_spans, callback) => callback({ code: 0 }))
    const exporter = new PostHogTraceExporter({ projectToken: DEFAULT_TOKEN, privacyMode: true })
    const spans = Array.from({ length: 150 }, (_, i) => makeSpan(`gen_ai.chat.${i}`, { 'gen_ai.prompt': 'secret' }))

    exporter.export(spans, vi.fn())

    expect(chunkSizes()).toEqual([100, 50])
    const sent = getSuperExport().mock.calls.flatMap((call) => call[0])
    expect(sent.some((span: ReadableSpan) => 'gen_ai.prompt' in span.attributes)).toBe(false)
  })
})

describe('PostHogTraceExporter media and size', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getSuperExport().mockImplementation((_spans, callback) => callback({ code: 0 }))
  })

  afterEach(() => {
    getSuperExport().mockReset()
  })

  function exportedSpans(): ReadableSpan[] {
    return getSuperExport().mock.calls.flatMap((call) => call[0])
  }

  it.each([
    ['unset', undefined, '[base64 image/png redacted]'],
    ['off', false, '[base64 image/png redacted]'],
    ['on', true, OTEL_IMAGE_BASE64],
  ])('exports media as expected with enableFullAiCapture %s', (_case, enableFullAiCapture, expected) => {
    const exporter = new PostHogTraceExporter({ projectToken: DEFAULT_TOKEN, enableFullAiCapture })

    exporter.export([makeSpan('gen_ai.chat', { 'gen_ai.input.messages': OTEL_IMAGE_MESSAGES })], vi.fn())

    expect(blobContent(exportedSpans()[0])).toBe(expected)
  })

  it('replaces media outside the privacy list when privacy mode and full AI capture are both on', () => {
    const exporter = new PostHogTraceExporter({
      projectToken: DEFAULT_TOKEN,
      privacyMode: true,
      enableFullAiCapture: true,
    })

    exporter.export([makeSpan('gen_ai.chat', { 'custom.avatar': 'data:image/png;base64,iVBORw0KGgo' })], vi.fn())

    expect(exportedSpans()[0].attributes['custom.avatar']).toBe('[base64 image/png redacted]')
  })

  it('strips everything in privacy mode without marking the span as too large', () => {
    const exporter = new PostHogTraceExporter({
      projectToken: DEFAULT_TOKEN,
      privacyMode: true,
      enableFullAiCapture: true,
    })

    exporter.export([makeSpan('gen_ai.chat', { 'gen_ai.input.messages': 'A'.repeat(4_000_000) })], vi.fn())

    const exported = exportedSpans()[0]
    expect(exported.attributes['gen_ai.input.messages']).toBeUndefined()
    expect(exported.attributes['$ai_content_removal_reason']).toBeUndefined()
  })

  it('removes the content of a span too large for one request', () => {
    const exporter = new PostHogTraceExporter({ projectToken: DEFAULT_TOKEN, enableFullAiCapture: true })

    exporter.export([makeSpan('gen_ai.chat', { 'gen_ai.input.messages': 'A'.repeat(4_000_000) })], vi.fn())

    expect(exportedSpans()[0].attributes['$ai_content_removal_reason']).toBe('event_too_large')
  })

  it('packs requests by bytes', () => {
    const exporter = new PostHogTraceExporter({ projectToken: DEFAULT_TOKEN, enableFullAiCapture: true })
    const callback = vi.fn()

    exporter.export(
      [1, 2, 3].map((i) => makeSpan(`gen_ai.chat.${i}`, { 'gen_ai.input.messages': 'A'.repeat(1_500_000) })),
      callback
    )

    expect(getSuperExport().mock.calls.map((call) => call[0].length)).toEqual([2, 1])
    expect(callback).toHaveBeenCalledTimes(1)
    expect(callback).toHaveBeenCalledWith({ code: 0 })
  })

  it('drops a span still too large without its content and sends the others', () => {
    const exporter = new PostHogTraceExporter({ projectToken: DEFAULT_TOKEN })
    const callback = vi.fn()
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    exporter.export(
      [
        makeSpan('gen_ai.before', { 'gen_ai.input.messages': 'hi' }),
        makeSpan('gen_ai.oversized', { 'custom.attribute': 'lorem ipsum '.repeat(450_000) }),
        makeSpan('gen_ai.after', { 'gen_ai.input.messages': 'hi' }),
      ],
      callback
    )

    expect(exportedSpans().map((span) => span.name)).toEqual(['gen_ai.before', 'gen_ai.after'])
    expect(callback).toHaveBeenCalledWith({ code: 0 })
    warnSpy.mockRestore()
  })
})
