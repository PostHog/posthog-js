import { createRequire } from 'node:module'
import { BasicTracerProvider, InMemorySpanExporter, SimpleSpanProcessor } from '@opentelemetry/sdk-trace-base'
import type { ReadableSpan } from '@opentelemetry/sdk-trace-base'
import { diag, DiagLogLevel, SpanStatusCode, type Attributes, type Link, type Tracer } from '@opentelemetry/api'

import { exportSequentially } from '../src/otel/export'
import { fitSpan, packSpans, resourceBytes, spanBytes } from '../src/otel/size'

// Loaded from the packages that use them, so the test measures what the exporter really sends.
const requireFrom = (dependent: string): NodeRequire => createRequire(createRequire(import.meta.url).resolve(dependent))
const { JsonTraceSerializer } = requireFrom('@opentelemetry/exporter-trace-otlp-http')(
  '@opentelemetry/otlp-transformer'
)
const { resourceFromAttributes } = requireFrom('@opentelemetry/sdk-trace-base')('@opentelemetry/resources')

const SUCCESS = { code: 0 }
const FAILURE = { code: 1, error: new Error('refused') }

function makeSpan(attributes: Attributes = {}, name = 'gen_ai.chat'): ReadableSpan {
  return {
    name,
    attributes,
    events: [],
    spanContext: () => ({ traceId: 't', spanId: name, traceFlags: 1 }),
  } as unknown as ReadableSpan
}

const metadata = { 'gen_ai.request.model': 'claude-sonnet-4-6', 'gen_ai.usage.input_tokens': 1240 }

function spanWithMessages(messages: string, name?: string): ReadableSpan {
  return makeSpan({ ...metadata, 'gen_ai.input.messages': messages }, name)
}

describe('fitSpan', () => {
  it('leaves a span that fits one request untouched', () => {
    const span = spanWithMessages('A'.repeat(1_000_000))

    expect(fitSpan(span)).toBe(span)
  })

  it('removes the content of a span too large for one request and keeps its metadata', () => {
    const span = spanWithMessages('A'.repeat(4_000_000))

    const out = fitSpan(span)

    expect(out?.attributes['gen_ai.input.messages']).toBeUndefined()
    expect(out?.attributes['gen_ai.request.model']).toBe('claude-sonnet-4-6')
    expect(out?.attributes['gen_ai.usage.input_tokens']).toBe(1240)
    expect(out?.attributes['$ai_content_removal_reason']).toBe('event_too_large')
    expect(out?.attributes['$ai_event_bytes_before_removal']).toBe(spanBytes(span))
  })

  it('drops a span that is still too large once its content is removed', () => {
    const span = makeSpan({ ...metadata, 'custom.attribute': 'A'.repeat(5_000_000) })

    expect(fitSpan(span)).toBeUndefined()
  })

  it('removes content carried in span events', () => {
    const span = {
      ...spanWithMessages('hi'),
      events: [{ name: 'gen_ai.content.prompt', attributes: { 'gen_ai.prompt': 'lorem ipsum '.repeat(350_000) } }],
    } as unknown as ReadableSpan

    const out = fitSpan(span)

    expect(out?.attributes['$ai_content_removal_reason']).toBe('event_too_large')
    expect(out?.events).toEqual([])
  })

  it('counts the OTLP encoding around each attribute and array element', () => {
    const attributes = Object.fromEntries(Array.from({ length: 1_000 }, (_, i) => [`k${i}`, ['a', 'b']]))

    expect(spanBytes(makeSpan(attributes))).toBeGreaterThanOrEqual(1_000 * (40 + 2 * 20))
  })

  it('counts the OTLP encoding of each span event', () => {
    const span = { ...makeSpan(), events: Array.from({ length: 128 }, () => ({ name: 'log', time: [0, 0] })) }

    expect(spanBytes(span as unknown as ReadableSpan)).toBeGreaterThanOrEqual(128 * 100)
  })

  it('counts the resource the span is sent with', () => {
    const span = {
      ...spanWithMessages('A'.repeat(3_700_000)),
      resource: { attributes: { 'service.instance.metadata': 'B'.repeat(400_000) } },
    } as unknown as ReadableSpan

    expect(fitSpan(span)?.attributes['$ai_content_removal_reason']).toBe('event_too_large')
  })

  it('removes tool definitions along with the content', () => {
    const tools = JSON.stringify([{ type: 'function', name: 'lookup', description: 'A'.repeat(4_500_000) }])
    const span = makeSpan({ ...metadata, 'gen_ai.tool.definitions': tools })

    const out = fitSpan(span)

    expect(out?.attributes['gen_ai.tool.definitions']).toBeUndefined()
    expect(out?.attributes['gen_ai.request.model']).toBe('claude-sonnet-4-6')
    expect(out?.attributes['$ai_content_removal_reason']).toBe('event_too_large')
  })

  it('counts multi-byte text in UTF-8 bytes', () => {
    const out = fitSpan(spanWithMessages('表'.repeat(1_400_000)))

    expect(out?.attributes['$ai_content_removal_reason']).toBe('event_too_large')
  })

  it('counts the escaping JSON export adds to quote-heavy content', () => {
    const out = fitSpan(spanWithMessages('"'.repeat(2_000_000)))

    expect(out?.attributes['$ai_content_removal_reason']).toBe('event_too_large')
  })

  it('leaves the resource out while its async attributes are pending', () => {
    const errors = vi.fn()
    diag.setLogger(
      { error: errors, warn: vi.fn(), info: vi.fn(), debug: vi.fn(), verbose: vi.fn() },
      DiagLogLevel.ERROR
    )
    const span = {
      ...spanWithMessages('hi'),
      resource: resourceFromAttributes({ 'service.name': new Promise<string>(() => {}) }),
    } as unknown as ReadableSpan

    const out = fitSpan(span)

    diag.disable()
    expect(out).toBe(span)
    expect(errors).not.toHaveBeenCalled()
  })
})

describe('resourceBytes', () => {
  it('counts a resource once its async attributes settle', async () => {
    const resource = resourceFromAttributes({ 'service.name': Promise.resolve('B'.repeat(1_000)) })
    const span = { ...spanWithMessages('hi'), resource } as unknown as ReadableSpan

    expect(resourceBytes(span)).toBe(0)
    await resource.waitForAsyncAttributes?.()

    expect(resourceBytes(span)).toBeGreaterThan(1_000)
  })
})

describe('request size estimate', () => {
  const quoted = (text: string, times: number): string => `${text} "quoted" \\ \n`.repeat(times)
  const errorText = JSON.stringify({
    error: { type: 'invalid_request_error', message: 'messages.0: "content" is required', details: [] },
    request: { messages: Array.from({ length: 2_000 }, (_, i) => ({ role: 'user', content: `turn "${i}"\n` })) },
  })
  const link = (attributes: Attributes): Link => ({
    context: { traceId: 'a'.repeat(32), spanId: 'b'.repeat(16), traceFlags: 1 },
    attributes,
  })

  function endedSpans(count: number, build: (tracer: Tracer) => void): ReadableSpan[] {
    const exporter = new InMemorySpanExporter()
    const provider = new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] })
    const tracer = provider.getTracer('posthog-ai-test', '1.0.0')
    for (let i = 0; i < count; i++) {
      build(tracer)
    }
    return exporter.getFinishedSpans()
  }

  it.each([
    [
      'plain chat spans',
      (tracer) => tracer.startSpan('gen_ai.chat', { attributes: { ...metadata, 'gen_ai.input.messages': 'hi' } }).end(),
    ],
    [
      'JSON error text in the status message',
      (tracer) => {
        const span = tracer.startSpan('gen_ai.chat', { attributes: metadata })
        span.setStatus({ code: SpanStatusCode.ERROR, message: errorText })
        span.end()
      },
    ],
    ['an escaped span name', (tracer) => tracer.startSpan(`gen_ai.chat ${quoted('name', 500)}`).end()],
    [
      'escaped event names and attributes',
      (tracer) => {
        const span = tracer.startSpan('gen_ai.chat')
        for (let i = 0; i < 20; i++) {
          span.addEvent(quoted('event', 50), { 'gen_ai.prompt': quoted('prompt', 50) })
        }
        span.end()
      },
    ],
    [
      'links with attributes',
      (tracer) =>
        tracer
          .startSpan('gen_ai.chat', {
            links: Array.from({ length: 20 }, () => link({ 'link.note': quoted('link', 50), 'link.index': 1 })),
          })
          .end(),
    ],
    [
      'every attribute type',
      (tracer) =>
        tracer
          .startSpan('gen_ai.chat', {
            attributes: {
              'gen_ai.input.messages': quoted('表 🙂 message', 500),
              'gen_ai.usage.input_tokens': 1240,
              'gen_ai.request.temperature': 0.7,
              'gen_ai.request.stream': true,
              'gen_ai.response.finish_reasons': ['stop', quoted('reason', 10)],
              'gen_ai.request.stop_sequences': [1, 2, 3],
            },
          })
          .end(),
    ],
  ] satisfies [string, (tracer: Tracer) => void][])(
    'never estimates fewer bytes than the OTLP JSON request for %s',
    (_shape, build) => {
      const spans = endedSpans(20, build)

      const estimate = spans.reduce((bytes, span) => bytes + spanBytes(span), resourceBytes(spans[0]))

      expect(estimate).toBeGreaterThanOrEqual(JsonTraceSerializer.serializeRequest(spans).byteLength)
    }
  )
})

describe('packSpans', () => {
  const sizes = (chunks: ReadableSpan[][]): number[] => chunks.map((chunk) => chunk.length)

  it('caps a request at 100 spans', () => {
    const spans = Array.from({ length: 250 }, (_, i) => spanWithMessages('hi', `s${i}`))

    expect(sizes(packSpans(spans))).toEqual([100, 100, 50])
  })

  it('starts a new request before the byte budget is exceeded', () => {
    const spans = [1, 2, 3].map((i) => spanWithMessages('A'.repeat(1_500_000), `s${i}`))

    expect(sizes(packSpans(spans))).toEqual([2, 1])
  })

  it('counts a resource once per request', () => {
    const resource = { attributes: { 'service.instance.metadata': 'B'.repeat(1_000_000) } }
    const spans = [1, 2].map(
      (i) => ({ ...spanWithMessages('A'.repeat(1_600_000), `s${i}`), resource }) as unknown as ReadableSpan
    )

    expect(sizes(packSpans(spans))).toEqual([1, 1])
  })

  it('counts a resource already in the previous request again in the next one', () => {
    const resource = { attributes: { 'service.instance.metadata': 'B'.repeat(1_000_000) } }
    const spans = [1, 2, 3, 4, 5].map(
      (i) => ({ ...spanWithMessages('A'.repeat(1_000_000), `s${i}`), resource }) as unknown as ReadableSpan
    )

    expect(sizes(packSpans(spans))).toEqual([2, 2, 1])
  })

  it('sends a span over the budget alone and keeps the order', () => {
    const before = spanWithMessages('hi', 'before')
    const oversized = makeSpan({ 'custom.attribute': 'A'.repeat(5_000_000) }, 'oversized')
    const after = spanWithMessages('hi', 'after')

    expect(packSpans([before, oversized, after])).toEqual([[before], [oversized], [after]])
  })
})

describe('exportSequentially', () => {
  const chunks = [[makeSpan({}, 'a')], [makeSpan({}, 'b')], [makeSpan({}, 'c')]]

  it('sends every chunk in order and reports success once', () => {
    const sent: ReadableSpan[][] = []
    const done = vi.fn()

    exportSequentially(
      chunks,
      (chunk, callback) => {
        sent.push(chunk)
        callback(SUCCESS)
      },
      done
    )

    expect(sent).toEqual(chunks)
    expect(done).toHaveBeenCalledTimes(1)
    expect(done).toHaveBeenCalledWith(SUCCESS)
  })

  it('stops at the first failed chunk and reports that failure once', () => {
    const sent: ReadableSpan[][] = []
    const done = vi.fn()

    exportSequentially(
      chunks,
      (chunk, callback) => {
        sent.push(chunk)
        callback(sent.length === 2 ? FAILURE : SUCCESS)
      },
      done
    )

    expect(sent).toEqual(chunks.slice(0, 2))
    expect(done).toHaveBeenCalledTimes(1)
    expect(done).toHaveBeenCalledWith(FAILURE)
  })

  it('reports a chunk whose send throws as a failure, once', () => {
    const done = vi.fn()
    const error = new Error('serialization failed')

    exportSequentially(
      chunks,
      () => {
        throw error
      },
      done
    )

    expect(done).toHaveBeenCalledTimes(1)
    expect(done).toHaveBeenCalledWith({ code: 1, error })
  })

  it('calls done once when done itself throws', () => {
    const done = vi.fn(() => {
      throw new Error('callback failed')
    })

    exportSequentially(chunks, (_chunk, callback) => callback(SUCCESS), done)

    expect(done).toHaveBeenCalledTimes(1)
  })
})
