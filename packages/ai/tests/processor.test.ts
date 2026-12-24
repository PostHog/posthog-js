import type { SpanProcessor, ReadableSpan, Span } from '@opentelemetry/sdk-trace-base'
import type { Context } from '@opentelemetry/api'
import { PostHogSpanProcessor } from '../src/otel'
import { MAX_PENDING_EXPORT_BYTES } from '../src/otel/constants'
import { spanBytes } from '../src/otel/size'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'

vi.mock('@opentelemetry/exporter-trace-otlp-http', () => ({
  OTLPTraceExporter: vi.fn(),
}))

const OTEL_IMAGE_BASE64 = 'A'.repeat(2000)
const OTEL_IMAGE_MESSAGES = JSON.stringify([
  { role: 'user', parts: [{ type: 'blob', modality: 'image', mime_type: 'image/png', content: OTEL_IMAGE_BASE64 }] },
])

function blobContent(span: ReadableSpan): unknown {
  return JSON.parse(span.attributes['gen_ai.input.messages'] as string)[0].parts[0].content
}

type ExportCallback = (result: { code: number; error?: Error }) => void

function mockExporter(code = 0): { export: vi.Mock; shutdown: vi.Mock; forceFlush: vi.Mock } {
  const exporter = {
    export: vi.fn((_spans: ReadableSpan[], callback: ExportCallback) => callback({ code })),
    shutdown: vi.fn().mockResolvedValue(undefined),
    forceFlush: vi.fn().mockResolvedValue(undefined),
  }
  vi.mocked(OTLPTraceExporter).mockImplementation(function () {
    return exporter
  } as any)
  return exporter
}

function mockProcessor(): SpanProcessor & { onStart: vi.Mock; onEnd: vi.Mock } {
  return {
    onStart: vi.fn(),
    onEnd: vi.fn(),
    shutdown: vi.fn().mockResolvedValue(undefined),
    forceFlush: vi.fn().mockResolvedValue(undefined),
  }
}

function makeSpan(name: string, attributes: Record<string, unknown> = {}): ReadableSpan {
  return {
    name,
    attributes,
    spanContext: () => ({ traceFlags: 1 }),
    resource: { asyncAttributesPending: false },
  } as unknown as ReadableSpan
}

function unsampled(span: ReadableSpan): ReadableSpan {
  return { ...span, spanContext: () => ({ traceFlags: 0 }) } as unknown as ReadableSpan
}

async function flushWhileAnsweringExports(
  processor: PostHogSpanProcessor,
  pending: ExportCallback[]
): Promise<unknown> {
  let error: unknown
  const flush = processor.forceFlush().catch((e) => {
    error = e
  })
  while (pending.length) {
    pending.shift()!({ code: 0 })
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  await flush
  return error
}

describe('PostHogSpanProcessor', () => {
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
      name: 'trimmed whitespace-sensitive values',
      projectToken: '  phc_test999\t ',
      host: '  https://custom.posthog.com/\n',
      expectedUrl: 'https://custom.posthog.com/i/v0/ai/otel',
      expectedToken: 'phc_test999',
    },
  ])('configures the OTLP exporter correctly with $name', ({ projectToken, host, expectedUrl, expectedToken }) => {
    new PostHogSpanProcessor({ projectToken, host })

    expect(OTLPTraceExporter).toHaveBeenCalledWith({
      url: expectedUrl,
      headers: { Authorization: `Bearer ${expectedToken}` },
    })
  })

  it.each([
    ['missing', {}],
    ['empty', { projectToken: '' }],
    ['blank', { projectToken: '  \n\t ' }],
  ])('disables and no-ops when projectToken is %s', async (_case, options) => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const processor = new PostHogSpanProcessor(options as any)

    processor.onStart({} as Span, {} as Context)
    processor.onEnd(makeSpan('gen_ai.chat'))
    await expect(processor.shutdown()).resolves.toBeUndefined()
    await expect(processor.forceFlush()).resolves.toBeUndefined()

    expect(OTLPTraceExporter).not.toHaveBeenCalled()
    expect(warnSpy).toHaveBeenCalledWith(
      '[PostHogSpanProcessor] projectToken is missing or blank; the processor will be disabled.'
    )
    warnSpy.mockRestore()
  })

  it('delegates onStart to the inner processor', () => {
    const inner = mockProcessor()
    const processor = new PostHogSpanProcessor({ projectToken: 'phc_test', _spanProcessor: inner })

    const span = {} as Span
    const ctx = {} as Context
    processor.onStart(span, ctx)

    expect(inner.onStart).toHaveBeenCalledWith(span, ctx)
  })

  it('delegates shutdown', async () => {
    const inner = mockProcessor()
    const processor = new PostHogSpanProcessor({ projectToken: 'phc_test', _spanProcessor: inner })

    await processor.shutdown()
    expect(inner.shutdown).toHaveBeenCalled()
  })

  it('delegates forceFlush', async () => {
    const inner = mockProcessor()
    const processor = new PostHogSpanProcessor({ projectToken: 'phc_test', _spanProcessor: inner })

    await processor.forceFlush()
    expect(inner.forceFlush).toHaveBeenCalled()
  })
})

describe('PostHogSpanProcessor batching', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })

  it('exports queued AI spans in one batch on forceFlush', async () => {
    const exporter = mockExporter()
    const processor = new PostHogSpanProcessor({ projectToken: 'phc_test' })

    processor.onEnd(makeSpan('gen_ai.chat'))
    processor.onEnd(makeSpan('http.request'))
    processor.onEnd(makeSpan('gen_ai.embeddings'))
    expect(exporter.export).not.toHaveBeenCalled()

    await processor.forceFlush()

    expect(exporter.export).toHaveBeenCalledTimes(1)
    expect(exporter.export.mock.calls[0][0].map((span: ReadableSpan) => span.name)).toEqual([
      'gen_ai.chat',
      'gen_ai.embeddings',
    ])
  })

  it('exports queued spans after the scheduled delay', async () => {
    vi.useFakeTimers()
    const exporter = mockExporter()
    const processor = new PostHogSpanProcessor({ projectToken: 'phc_test' })

    processor.onEnd(makeSpan('gen_ai.chat'))
    await vi.advanceTimersByTimeAsync(4999)
    expect(exporter.export).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(exporter.export).toHaveBeenCalledTimes(1)
  })

  it('exports a full batch without waiting for the scheduled delay', () => {
    const exporter = mockExporter()
    const processor = new PostHogSpanProcessor({ projectToken: 'phc_test' })

    for (let i = 0; i < 100; i++) {
      processor.onEnd(makeSpan('gen_ai.chat'))
    }

    expect(exporter.export).toHaveBeenCalledTimes(1)
    expect(exporter.export.mock.calls[0][0]).toHaveLength(100)
  })

  it('keeps each export within the 100-span endpoint limit', async () => {
    const exporter = mockExporter()
    const processor = new PostHogSpanProcessor({ projectToken: 'phc_test' })

    for (let i = 0; i < 150; i++) {
      processor.onEnd(makeSpan(`gen_ai.chat.${i}`))
    }
    await processor.forceFlush()

    const batches: ReadableSpan[][] = exporter.export.mock.calls.map((call) => call[0])
    expect(batches.map((batch) => batch.length)).toEqual([100, 50])
    expect(batches.flat().map((span) => span.name)).toEqual(Array.from({ length: 150 }, (_, i) => `gen_ai.chat.${i}`))
  })

  it('waits on forceFlush for a full batch that was exported automatically', async () => {
    const exporter = mockExporter()
    let release!: () => void
    const sent = new Promise<void>((resolve) => (release = resolve))
    exporter.export.mockImplementation((_spans: ReadableSpan[], callback: ExportCallback) => {
      void sent.then(() => callback({ code: 0 }))
    })
    exporter.forceFlush.mockImplementation(() => sent)
    const processor = new PostHogSpanProcessor({ projectToken: 'phc_test' })

    for (let i = 0; i < 100; i++) {
      processor.onEnd(makeSpan('gen_ai.chat'))
    }
    expect(exporter.export).toHaveBeenCalledTimes(1)

    let flushed = false
    const flush = processor.forceFlush().then(() => {
      flushed = true
    })
    for (let i = 0; i < 10; i++) {
      await Promise.resolve()
    }
    expect(flushed).toBe(false)

    release()
    await flush
    expect(flushed).toBe(true)
  })

  it('sends one batch at a time so flushes stay under the concurrent export limit', async () => {
    const exporter = mockExporter()
    let inFlight = 0
    let maxInFlight = 0
    exporter.export.mockImplementation((_spans: ReadableSpan[], callback: ExportCallback) => {
      inFlight++
      maxInFlight = Math.max(maxInFlight, inFlight)
      queueMicrotask(() => {
        inFlight--
        callback({ code: 0 })
      })
    })
    const processor = new PostHogSpanProcessor({ projectToken: 'phc_test' })

    for (let i = 0; i < 350; i++) {
      processor.onEnd(makeSpan(`gen_ai.chat.${i}`))
    }
    await processor.forceFlush()

    expect(maxInFlight).toBe(1)
    const batches: ReadableSpan[][] = exporter.export.mock.calls.map((call) => call[0])
    expect(batches.map((batch) => batch.length)).toEqual([100, 100, 100, 50])
    expect(batches.flat().map((span) => span.name)).toEqual(Array.from({ length: 350 }, (_, i) => `gen_ai.chat.${i}`))
  })

  it('honors a smaller OTEL_BSP_MAX_EXPORT_BATCH_SIZE', async () => {
    vi.stubEnv('OTEL_BSP_MAX_EXPORT_BATCH_SIZE', '2')
    const exporter = mockExporter()
    const processor = new PostHogSpanProcessor({ projectToken: 'phc_test' })

    for (let i = 0; i < 5; i++) {
      processor.onEnd(makeSpan(`gen_ai.chat.${i}`))
    }
    await processor.forceFlush()

    expect(exporter.export.mock.calls.map((call) => call[0].length)).toEqual([2, 2, 1])
    vi.unstubAllEnvs()
  })

  it('caps a larger OTEL_BSP_MAX_EXPORT_BATCH_SIZE at the 100-span endpoint limit', async () => {
    vi.stubEnv('OTEL_BSP_MAX_EXPORT_BATCH_SIZE', '512')
    const exporter = mockExporter()
    const processor = new PostHogSpanProcessor({ projectToken: 'phc_test' })

    for (let i = 0; i < 150; i++) {
      processor.onEnd(makeSpan(`gen_ai.chat.${i}`))
    }
    await processor.forceFlush()

    expect(exporter.export.mock.calls.map((call) => call[0].length)).toEqual([100, 50])
    vi.unstubAllEnvs()
  })

  it('sends a full default-size flush while a batch is already in flight', async () => {
    const exporter = mockExporter()
    const pending: ExportCallback[] = []
    exporter.export.mockImplementation((_spans: ReadableSpan[], callback: ExportCallback) => pending.push(callback))
    const processor = new PostHogSpanProcessor({ projectToken: 'phc_test' })

    for (let i = 0; i < 100 + 2048; i++) {
      processor.onEnd(makeSpan('gen_ai.chat'))
    }
    const error = await flushWhileAnsweringExports(processor, pending)

    expect(error).toBeUndefined()
    expect(exporter.export.mock.calls.reduce((sum, call) => sum + call[0].length, 0)).toBe(2148)
  })

  it('sizes the queue from OTEL_BSP_MAX_QUEUE_SIZE and sends a full flush of it', async () => {
    vi.stubEnv('OTEL_BSP_MAX_QUEUE_SIZE', '4096')
    const exporter = mockExporter()
    const pending: ExportCallback[] = []
    exporter.export.mockImplementation((_spans: ReadableSpan[], callback: ExportCallback) => pending.push(callback))
    const processor = new PostHogSpanProcessor({ projectToken: 'phc_test' })

    for (let i = 0; i < 100 + 4096; i++) {
      processor.onEnd(makeSpan('gen_ai.chat'))
    }
    const error = await flushWhileAnsweringExports(processor, pending)

    expect(error).toBeUndefined()
    expect(exporter.export.mock.calls.reduce((sum, call) => sum + call[0].length, 0)).toBe(4196)
  })

  it('settles forceFlush only after every batch is sent, even past the per-batch timeout', async () => {
    vi.useFakeTimers()
    const exporter = mockExporter()
    let sent = 0
    exporter.export.mockImplementation((spans: ReadableSpan[], callback: ExportCallback) => {
      sent += spans.length
      setTimeout(() => callback({ code: 0 }), 2000)
    })
    const processor = new PostHogSpanProcessor({ projectToken: 'phc_test' })

    for (let i = 0; i < 2000; i++) {
      processor.onEnd(makeSpan('gen_ai.chat'))
    }
    let sentAtSettle = -1
    const recordSettle = (): void => {
      sentAtSettle = sent
    }
    void processor.forceFlush().then(recordSettle, recordSettle)
    await vi.advanceTimersByTimeAsync(60000)

    expect(sentAtSettle).toBe(2000)
  })

  it('resolves shutdown only after every batch is sent and the exporter is shut down', async () => {
    vi.useFakeTimers()
    const exporter = mockExporter()
    let sent = 0
    exporter.export.mockImplementation((spans: ReadableSpan[], callback: ExportCallback) => {
      sent += spans.length
      setTimeout(() => callback({ code: 0 }), 2000)
    })
    const processor = new PostHogSpanProcessor({ projectToken: 'phc_test' })

    for (let i = 0; i < 2000; i++) {
      processor.onEnd(makeSpan('gen_ai.chat'))
    }
    let settled = { outcome: '', sent: -1, shutdownCalls: -1 }
    const record = (outcome: string) => (): void => {
      settled = { outcome, sent, shutdownCalls: exporter.shutdown.mock.calls.length }
    }
    void processor.shutdown().then(record('resolved'), record('rejected'))
    await vi.advanceTimersByTimeAsync(60000)

    expect(settled).toEqual({ outcome: 'resolved', sent: 2000, shutdownCalls: 1 })
  })

  it('scales the per-batch timeout from OTEL_BSP_EXPORT_TIMEOUT', async () => {
    vi.stubEnv('OTEL_BSP_EXPORT_TIMEOUT', '100')
    vi.useFakeTimers()
    const exporter = mockExporter()
    exporter.export.mockImplementation((_spans: ReadableSpan[], callback: ExportCallback) => {
      setTimeout(() => callback({ code: 0 }), 5000)
    })
    const processor = new PostHogSpanProcessor({ projectToken: 'phc_test' })
    processor.onEnd(makeSpan('gen_ai.chat'))

    let outcome = ''
    void processor.forceFlush().then(
      () => (outcome = 'resolved'),
      () => (outcome = 'rejected')
    )
    await vi.advanceTimersByTimeAsync(6000)

    expect(outcome).toBe('rejected')
    vi.unstubAllEnvs()
  })

  it('shuts the exporter down even when a batch fails during shutdown', async () => {
    const exporter = mockExporter(1)
    const processor = new PostHogSpanProcessor({ projectToken: 'phc_test' })
    processor.onEnd(makeSpan('gen_ai.chat'))

    await expect(processor.shutdown()).rejects.toBeDefined()
    expect(exporter.shutdown).toHaveBeenCalledTimes(1)
  })

  it('rejects forceFlush when the export fails', async () => {
    mockExporter(1)
    const processor = new PostHogSpanProcessor({ projectToken: 'phc_test' })

    processor.onEnd(makeSpan('gen_ai.chat'))

    await expect(processor.forceFlush()).rejects.toThrow('span export failed')
  })

  it('flushes and shuts down the exporter once, then ignores new spans', async () => {
    const exporter = mockExporter()
    const processor = new PostHogSpanProcessor({ projectToken: 'phc_test' })

    processor.onEnd(makeSpan('gen_ai.chat'))
    await Promise.all([processor.shutdown(), processor.shutdown()])
    processor.onEnd(makeSpan('gen_ai.chat'))
    await processor.forceFlush()

    expect(exporter.export).toHaveBeenCalledTimes(1)
    expect(exporter.shutdown).toHaveBeenCalledTimes(1)
  })
})

describe('PostHogSpanProcessor AI span filtering', () => {
  it('forwards spans with AI name prefixes', () => {
    const inner = mockProcessor()
    const processor = new PostHogSpanProcessor({ projectToken: 'phc_test', _spanProcessor: inner })

    processor.onEnd(makeSpan('gen_ai.chat'))
    processor.onEnd(makeSpan('llm.completion'))
    processor.onEnd(makeSpan('ai.invoke'))
    processor.onEnd(makeSpan('traceloop.workflow'))

    expect(inner.onEnd).toHaveBeenCalledTimes(4)
  })

  it('drops non-AI spans', () => {
    const inner = mockProcessor()
    const processor = new PostHogSpanProcessor({ projectToken: 'phc_test', _spanProcessor: inner })

    processor.onEnd(makeSpan('http.request'))
    processor.onEnd(makeSpan('db.query'))
    processor.onEnd(makeSpan('custom.operation'))

    expect(inner.onEnd).not.toHaveBeenCalled()
  })

  it('detects AI spans by attribute keys', () => {
    const inner = mockProcessor()
    const processor = new PostHogSpanProcessor({ projectToken: 'phc_test', _spanProcessor: inner })

    processor.onEnd(makeSpan('some.operation', { 'gen_ai.model': 'gpt-4' }))
    processor.onEnd(makeSpan('other.operation', { 'http.method': 'GET' }))

    expect(inner.onEnd).toHaveBeenCalledTimes(1)
  })

  it('redacts multimodal content before forwarding', () => {
    const inner = mockProcessor()
    const processor = new PostHogSpanProcessor({ projectToken: 'phc_test', _spanProcessor: inner })

    processor.onEnd(makeSpan('gen_ai.chat', { 'gen_ai.prompt': 'data:image/png;base64,iVBORw0KGgo' }))

    const forwarded = inner.onEnd.mock.calls[0][0] as ReadableSpan
    expect(forwarded.attributes['gen_ai.prompt']).toBe('[base64 image/png redacted]')
  })
})

describe('PostHogSpanProcessor media', () => {
  it.each([
    ['without a client', undefined, '[base64 image/png redacted]'],
    ['with full AI capture off', { enableFullAiCapture: false }, '[base64 image/png redacted]'],
    ['with full AI capture on for this project', { enableFullAiCapture: true, apiKey: 'phc_test' }, OTEL_IMAGE_BASE64],
    [
      'with full AI capture on for another project',
      { enableFullAiCapture: true, apiKey: 'phc_other' },
      '[base64 image/png redacted]',
    ],
    ['with full AI capture on and no project token', { enableFullAiCapture: true }, '[base64 image/png redacted]'],
  ])('forwards media as expected %s', (_case, client, expected) => {
    const inner = mockProcessor()
    const processor = new PostHogSpanProcessor({
      projectToken: 'phc_test',
      _spanProcessor: inner,
      client: client as any,
    })

    processor.onEnd(makeSpan('gen_ai.chat', { 'gen_ai.input.messages': OTEL_IMAGE_MESSAGES }))

    expect(blobContent(inner.onEnd.mock.calls[0][0] as ReadableSpan)).toBe(expected)
  })

  it('removes the content of a span too large for one request', () => {
    const inner = mockProcessor()
    const processor = new PostHogSpanProcessor({ projectToken: 'phc_test', _spanProcessor: inner })

    processor.onEnd(makeSpan('gen_ai.chat', { 'gen_ai.input.messages': 'lorem ipsum '.repeat(350_000) }))

    const forwarded = inner.onEnd.mock.calls[0][0] as ReadableSpan
    expect(forwarded.attributes['$ai_content_removal_reason']).toBe('event_too_large')
  })

  it('drops a span still too large without its content', () => {
    const inner = mockProcessor()
    const processor = new PostHogSpanProcessor({ projectToken: 'phc_test', _spanProcessor: inner })
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    processor.onEnd(makeSpan('gen_ai.chat', { 'custom.attribute': 'lorem ipsum '.repeat(450_000) }))

    expect(inner.onEnd).not.toHaveBeenCalled()
    warnSpy.mockRestore()
  })
})

describe('PostHogSpanProcessor pending export bytes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  const largeSpan = (i: number): ReadableSpan =>
    makeSpan(`gen_ai.chat.${i}`, { 'gen_ai.input.messages': 'lorem ipsum '.repeat(300_000) })

  it.each([false, true])(
    'drops spans past the pending byte limit, counted as they ended, and warns once (privacy mode %s)',
    async (privacyMode) => {
      const exporter = mockExporter()
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const processor = new PostHogSpanProcessor({ projectToken: 'phc_test', privacyMode })

      for (let i = 0; i < 40; i++) {
        processor.onEnd(largeSpan(i))
      }
      await processor.forceFlush()

      const exported = exporter.export.mock.calls.flatMap((call) => call[0])
      expect(exported).toHaveLength(Math.floor(MAX_PENDING_EXPORT_BYTES / spanBytes(largeSpan(0))))
      expect(warnSpy).toHaveBeenCalledTimes(1)
      warnSpy.mockRestore()
    }
  )

  it('counts the properties added from the request context', async () => {
    const exporter = mockExporter()
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const client = { getContext: () => ({ properties: { transcript: 'lorem ipsum '.repeat(250_000) } }) }
    const processor = new PostHogSpanProcessor({ projectToken: 'phc_test', client: client as any })

    for (let i = 0; i < 40; i++) {
      const span = makeSpan(`gen_ai.chat.${i}`)
      processor.onStart(span as any, {} as any)
      processor.onEnd(span)
    }
    await processor.forceFlush()

    expect(exporter.export.mock.calls.flatMap((call) => call[0]).length).toBeLessThan(40)
    warnSpy.mockRestore()
  })

  it('does not count unsampled spans, which are never exported', async () => {
    const exporter = mockExporter()
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const processor = new PostHogSpanProcessor({ projectToken: 'phc_test' })

    for (let i = 0; i < 40; i++) {
      processor.onEnd(unsampled(largeSpan(i)))
    }
    processor.onEnd(largeSpan(40))
    await processor.forceFlush()

    expect(exporter.export.mock.calls.flatMap((call) => call[0]).map((span) => span.name)).toEqual(['gen_ai.chat.40'])
    warnSpy.mockRestore()
  })

  it('does not count spans past the batch queue, which the batch processor drops', async () => {
    vi.stubEnv('OTEL_BSP_MAX_QUEUE_SIZE', '2')
    vi.stubEnv('OTEL_BSP_MAX_EXPORT_BATCH_SIZE', '2')
    const exporter = mockExporter()
    const pending: ExportCallback[] = []
    exporter.export.mockImplementation((_spans: ReadableSpan[], callback: ExportCallback) => pending.push(callback))
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const processor = new PostHogSpanProcessor({ projectToken: 'phc_test' })
    for (let i = 0; i < 4; i++) {
      processor.onEnd(makeSpan(`gen_ai.chat.small.${i}`))
    }
    for (let i = 0; i < 30; i++) {
      processor.onEnd(largeSpan(i))
    }
    await flushWhileAnsweringExports(processor, pending)
    exporter.export.mockImplementation((_spans: ReadableSpan[], callback: ExportCallback) => callback({ code: 0 }))

    processor.onEnd(largeSpan(30))
    await processor.forceFlush()

    expect(exporter.export.mock.calls.at(-1)?.[0].map((span: ReadableSpan) => span.name)).toEqual(['gen_ai.chat.30'])
    warnSpy.mockRestore()
  })

  it('admits spans again once their export settles', async () => {
    const exporter = mockExporter()
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const processor = new PostHogSpanProcessor({ projectToken: 'phc_test' })
    for (let i = 0; i < 40; i++) {
      processor.onEnd(largeSpan(i))
    }
    await processor.forceFlush()
    const before = exporter.export.mock.calls.flatMap((call) => call[0]).length

    processor.onEnd(largeSpan(40))
    await processor.forceFlush()

    expect(exporter.export.mock.calls.flatMap((call) => call[0])).toHaveLength(before + 1)
    warnSpy.mockRestore()
  })
})
