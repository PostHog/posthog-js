import type { ReadableSpan } from '@opentelemetry/sdk-trace-base'
import type { Attributes } from '@opentelemetry/api'

import { exportSequentially } from '../src/otel/export'
import { fitSpan, packSpans, spanBytes } from '../src/otel/size'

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
