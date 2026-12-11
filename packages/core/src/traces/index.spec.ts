import { PostHogTraces } from './index'
import { SyncSpanContextManager } from './context'
import { NOOP_SPAN, inertSpan } from './span'
import type {
  OtlpSpan,
  OtlpTracesPayload,
  ResolvedTracesConfig,
  SendTracesBatchOutcome,
  SpanRecord,
  TraceSdkContext,
} from './types'
import type { Logger } from '../types'
import type { Span } from '@posthog/types'
import { createMockLogger } from '@/testing'

const TRACE_ID = '4bf92f3577b34da6a3ce929d0e0e4736'
const REMOTE_SPAN_ID = '00f067aa0ba902b7'
const DUPLICATED_HEADERS = [`00-${TRACE_ID}-${REMOTE_SPAN_ID}-01`, `00-${TRACE_ID}-${REMOTE_SPAN_ID}-00`]

const resolveForTest = (partial?: Partial<ResolvedTracesConfig>): ResolvedTracesConfig => ({
  flushIntervalMs: 5000,
  maxExportBatchSize: 512,
  maxQueueSize: 2048,
  beforeSpanSend: [],
  maxAttributesPerSpan: 128,
  maxEventsPerSpan: 128,
  maxAttributesPerEvent: 128,
  maxAttributeValueLength: 8192,
  maxLiveSpans: 10000,
  maxSpanAgeMs: 3600000,
  ...partial,
})

const createMockInstance = (overrides: Record<string, any> = {}): any => ({
  isDisabled: false,
  optedOut: false,
  getLibraryId: vi.fn(() => 'posthog-core-tests'),
  getLibraryVersion: vi.fn(() => '0.0.0-test'),
  _sendTracesBatch: vi.fn((): Promise<SendTracesBatchOutcome> => Promise.resolve({ kind: 'ok' })),
  ...overrides,
})

describe('PostHogTraces', () => {
  let mockInstance: any
  let logger: Logger
  let context: TraceSdkContext

  const createTraces = (config?: Partial<ResolvedTracesConfig>, instance?: any): PostHogTraces =>
    new PostHogTraces(
      instance ?? mockInstance,
      resolveForTest(config),
      logger,
      () => context,
      new SyncSpanContextManager()
    )

  const flushMicrotasks = async (): Promise<void> => {
    for (let i = 0; i < 5; i++) {
      await Promise.resolve()
    }
  }

  const sentPayloads = (instance?: any): OtlpTracesPayload[] =>
    (instance ?? mockInstance)._sendTracesBatch.mock.calls.map((c: any[]) => c[0])

  const sentSpans = (instance?: any): OtlpSpan[] =>
    sentPayloads(instance).flatMap((p) => p.resourceSpans[0].scopeSpans[0].spans)

  beforeEach(() => {
    mockInstance = createMockInstance()
    logger = createMockLogger()
    context = {}
    // Retry delays carry jitter; pinned to its midpoint so every timing
    // assertion here measures the backoff itself and cannot flake.
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
  })

  afterEach(() => {
    // Retry timers from earlier tracers must not run during later tests.
    vi.clearAllTimers()
  })

  describe('startSpan', () => {
    it('enqueues exactly one record per span', async () => {
      const traces = createTraces()
      traces.startSpan('checkout').end()
      await traces.flush()

      expect(sentSpans()).toHaveLength(1)
      expect(sentSpans()[0].name).toBe('checkout')
    })

    it('gives a root span a fresh trace id and no parent', async () => {
      const traces = createTraces()
      traces.startSpan('root').end()
      await traces.flush()

      const [span] = sentSpans()
      expect(span.traceId).toMatch(/^[0-9a-f]{32}$/)
      expect(span.spanId).toMatch(/^[0-9a-f]{16}$/)
      expect(span.parentSpanId).toBeUndefined()
    })

    it('does not activate the span it returns', () => {
      const traces = createTraces()
      const manual = traces.startSpan('manual')
      expect(traces.getActiveSpan()).toBeNull()
      manual.end()
    })

    it('parents a child to an explicit span handle', async () => {
      const traces = createTraces()
      const parent = traces.startSpan('parent')
      const child = traces.startSpan('child', { parent })
      child.end()
      parent.end()
      await traces.flush()

      const [childSpan, parentSpan] = sentSpans()
      expect(childSpan.traceId).toBe(parentSpan.traceId)
      expect(childSpan.parentSpanId).toBe(parentSpan.spanId)
    })

    it('defaults kind to internal and honours an explicit kind', async () => {
      const traces = createTraces()
      traces.startSpan('a').end()
      traces.startSpan('b', { kind: 'server' }).end()
      await traces.flush()

      expect(sentSpans().map((s) => s.kind)).toEqual([1, 2])
    })

    it('returns an inert handle when the SDK is disabled', async () => {
      const traces = createTraces({}, createMockInstance({ isDisabled: true }))
      const span = traces.startSpan('checkout')
      span.end()

      expect(span).toBe(NOOP_SPAN)
      expect(span.traceparent()).toBeNull()
    })

    it('returns an inert handle when the user has opted out', () => {
      const traces = createTraces({}, createMockInstance({ optedOut: true }))
      expect(traces.startSpan('checkout')).toBe(NOOP_SPAN)
    })

    it('makes a child of a no-op handle a no-op rather than an orphan', () => {
      const traces = createTraces()
      expect(traces.startSpan('child', { parent: NOOP_SPAN })).toBe(NOOP_SPAN)
    })
  })

  describe('startTime', () => {
    it('backdates the span to a supplied start', async () => {
      const traces = createTraces()
      const start = Date.now() - 60_000
      traces.startSpan('backdated', { startTime: start }).end()
      await traces.flush()

      expect(sentSpans()[0].startTimeUnixNano).toBe(`${start}000000`)
    })

    it('accepts a Date', async () => {
      const traces = createTraces()
      const start = new Date(Date.now() - 5_000)
      traces.startSpan('backdated', { startTime: start }).end()
      await traces.flush()

      expect(sentSpans()[0].startTimeUnixNano).toBe(`${start.getTime()}000000`)
    })

    it('falls back to now for an unusable start, keeping the record well formed', async () => {
      const traces = createTraces()
      traces.startSpan('bad', { startTime: Number.NaN }).end()
      await traces.flush()

      const [span] = sentSpans()
      expect(span.startTimeUnixNano).toMatch(/^\d+$/)
      expect(Number(span.endTimeUnixNano)).toBeGreaterThanOrEqual(Number(span.startTimeUnixNano))
    })

    it('warns when a start is old enough for the server to clamp it', async () => {
      const traces = createTraces()
      traces.startSpan('stale', { startTime: Date.now() - 48 * 60 * 60 * 1000 }).end()
      await traces.flush()

      expect(logger.debug).toHaveBeenCalledWith(expect.stringContaining('24 hours'))
      expect(sentSpans()).toHaveLength(1)
    })

    it('warns when a start is in the future, which costs the span its duration', async () => {
      const traces = createTraces()
      traces.startSpan('ahead', { startTime: Date.now() + 60 * 60 * 1000 }).end()
      await traces.flush()

      expect(logger.debug).toHaveBeenCalledWith(expect.stringContaining('in the future'))
      const [span] = sentSpans()
      expect(span.endTimeUnixNano).toBe(span.startTimeUnixNano)
    })
  })

  describe('clock basis', () => {
    const setClocks = (wall: number, mono: number): void => {
      vi.spyOn(Date, 'now').mockReturnValue(wall)
      vi.spyOn(performance, 'now').mockReturnValue(mono)
    }

    const expectWithin = (inner: OtlpSpan, outer: OtlpSpan): void => {
      expect(BigInt(inner.startTimeUnixNano)).toBeGreaterThanOrEqual(BigInt(outer.startTimeUnixNano))
      expect(BigInt(inner.endTimeUnixNano)).toBeLessThanOrEqual(BigInt(outer.endTimeUnixNano))
    }

    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('keeps a child inside its parent when the wall clock truncates sub-millisecond starts', async () => {
      const traces = createTraces()
      setClocks(1_700_000_001_000, 0.9)
      const parent = traces.startSpan('POST /checkout')
      setClocks(1_700_000_001_001, 1)
      const child = traces.startSpan('http.post payments', { parent })
      setClocks(1_700_000_001_005, 5)
      child.end()
      setClocks(1_700_000_001_005, 5.05)
      parent.end()
      await traces.flush()

      const [childSpan, parentSpan] = sentSpans()
      expectWithin(childSpan, parentSpan)
    })

    it('keeps nested active spans inside their parents across a wall-clock step', async () => {
      const traces = createTraces()
      setClocks(1_700_000_001_000, 100)
      traces.withSpan('root', () => {
        setClocks(1_700_000_000_510, 110)
        traces.withSpan('child', () => {
          setClocks(1_700_000_000_515, 115)
          traces.withSpan('grandchild', () => {
            setClocks(1_700_000_000_520, 120)
          })
          setClocks(1_700_000_000_525, 125)
        })
        setClocks(1_700_000_000_530, 130)
      })
      await traces.flush()

      const [grandchild, child, root] = sentSpans()
      expectWithin(child, root)
      expectWithin(grandchild, child)
    })

    it('keeps its own clock under a remote or backdated parent, or when backdated itself', async () => {
      const traces = createTraces()
      setClocks(1_700_000_001_000, 100)
      const parent = traces.startSpan('parent')
      const backdatedParent = traces.startSpan('backdated parent', { startTime: 1_700_000_000_000 })
      setClocks(1_700_000_000_500, 110)
      traces.startSpan('remote child', { parent: `00-${TRACE_ID}-${REMOTE_SPAN_ID}-01` }).end()
      traces.startSpan('child of backdated', { parent: backdatedParent }).end()
      traces.startSpan('backdated child', { parent, startTime: 1_700_000_000_200 }).end()
      await traces.flush()

      expect(sentSpans().map((span) => span.startTimeUnixNano)).toEqual([
        '1700000000500000000',
        '1700000000500000000',
        '1700000000200000000',
      ])
    })

    it('keeps an explicit startTime that equals the current time', async () => {
      const traces = createTraces()
      setClocks(1_700_000_001_000, 100)
      const parent = traces.startSpan('parent')
      setClocks(1_700_000_000_500, 110)
      traces.startSpan('child', { parent, startTime: Date.now() }).end()
      await traces.flush()

      expect(sentSpans()[0].startTimeUnixNano).toBe('1700000000500000000')
    })
  })

  describe('trace continuation', () => {
    it('continues a remote trace from a traceparent string', async () => {
      const traces = createTraces()
      traces.startSpan('handler', { parent: `00-${TRACE_ID}-${REMOTE_SPAN_ID}-01` }).end()
      await traces.flush()

      const [span] = sentSpans()
      expect(span.traceId).toBe(TRACE_ID)
      expect(span.parentSpanId).toBe(REMOTE_SPAN_ID)
    })

    it('continues a trace the caller sampled out', async () => {
      const traces = createTraces()
      traces.startSpan('handler', { parent: `00-${TRACE_ID}-${REMOTE_SPAN_ID}-00` }).end()
      await traces.flush()

      expect(sentSpans()[0].traceId).toBe(TRACE_ID)
    })

    it('propagates the sampled-out flag onward rather than upgrading it to 01', async () => {
      // A downstream parent-based sampler would otherwise record a trace its own
      // head sampler had already rejected.
      const traces = createTraces()
      const span = traces.startSpan('handler', { parent: `00-${TRACE_ID}-${REMOTE_SPAN_ID}-00` })
      const child = traces.startSpan('inner', { parent: span })

      expect(span.traceparent()!.startsWith(`00-${TRACE_ID}-`)).toBe(true)
      expect(span.traceparent()!.endsWith('-00')).toBe(true)
      // The whole chain agrees, not just the span that read the header.
      expect(child.traceparent()!.endsWith('-00')).toBe(true)

      child.end()
      span.end()
      await traces.flush()

      // Recorded and exported all the same, with the wire agreeing with the header.
      const byName = Object.fromEntries(sentSpans().map((sent) => [sent.name, sent.flags]))
      expect(byName).toEqual({ handler: 0x300, inner: 0x100 })
    })

    it('marks a header parent remote and a handle parent local', async () => {
      const traces = createTraces()
      const remote = traces.startSpan('handler', { parent: `00-${TRACE_ID}-${REMOTE_SPAN_ID}-01` })
      const local = traces.startSpan('inner', { parent: remote })

      local.end()
      remote.end()
      await traces.flush()

      const byName = Object.fromEntries(sentSpans().map((span) => [span.name, span.flags]))
      expect(byName).toEqual({ handler: 0x301, inner: 0x101 })
    })

    it('preserves tracestate opaquely and passes it to children', async () => {
      const traces = createTraces()
      const parent = traces.startSpan('handler', {
        parent: `00-${TRACE_ID}-${REMOTE_SPAN_ID}-01`,
        tracestate: 'vendor=abc',
      })
      const child = traces.startSpan('inner', { parent })
      expect(parent.tracestate()).toBe('vendor=abc')

      child.end()
      parent.end()
      await traces.flush()

      expect(sentSpans().map((s) => s.traceState)).toEqual(['vendor=abc', 'vendor=abc'])
    })

    it('starts a fresh root on a malformed traceparent without throwing', async () => {
      const traces = createTraces()
      expect(() => traces.startSpan('handler', { parent: 'garbage' }).end()).not.toThrow()
      await traces.flush()

      const [span] = sentSpans()
      expect(span.traceId).not.toBe(TRACE_ID)
      expect(span.parentSpanId).toBeUndefined()
    })

    it('continues the trace when the header arrives as a one-element array', async () => {
      // What `headersDistinct.traceparent` hands over for a single inbound header.
      const traces = createTraces()
      traces.startSpan('handler', { parent: [`00-${TRACE_ID}-${REMOTE_SPAN_ID}-01`] as unknown as string }).end()
      await traces.flush()

      const [span] = sentSpans()
      expect(span.traceId).toBe(TRACE_ID)
      expect(span.parentSpanId).toBe(REMOTE_SPAN_ID)
    })

    it('starts a fresh root when the parent is not a span, as two inbound headers are', async () => {
      const traces = createTraces()
      traces.startSpan('handler', { parent: DUPLICATED_HEADERS as unknown as string }).end()
      await traces.flush()

      const [span] = sentSpans()
      expect(span.traceId).not.toBe(TRACE_ID)
      expect(span.parentSpanId).toBeUndefined()
    })

    it('ignores a span from another tracer, which reports through spanContext', async () => {
      // OTel's shape: no `traceparent()` to read, so it parents to the active
      // span rather than continuing a trace the SDK cannot read the ids of.
      const otelSpan = {
        spanContext: () => ({ traceId: TRACE_ID, spanId: REMOTE_SPAN_ID, traceFlags: 1 }),
      }

      const traces = createTraces()
      traces.withSpan('handler', () => {
        traces.startSpan('child', { parent: otelSpan as unknown as Span }).end()
      })
      await traces.flush()

      const child = sentSpans().find((s) => s.name === 'child')!
      const handler = sentSpans().find((s) => s.name === 'handler')!
      expect(child.traceId).toBe(handler.traceId)
      expect(child.traceId).not.toBe(TRACE_ID)
      expect(child.parentSpanId).toBe(handler.spanId)
    })

    it('parents to the active span when the parent is not a span', async () => {
      const traces = createTraces()
      traces.withSpan('handler', () => {
        traces.startSpan('child', { parent: DUPLICATED_HEADERS as unknown as string }).end()
      })
      await traces.flush()

      const child = sentSpans().find((s) => s.name === 'child')!
      const handler = sentSpans().find((s) => s.name === 'handler')!
      expect(child.traceId).toBe(handler.traceId)
      expect(child.parentSpanId).toBe(handler.spanId)
    })
  })

  describe('withSpan', () => {
    it('ends the span and returns the callback result', async () => {
      const traces = createTraces()
      const result = traces.withSpan('job', () => 'value')
      await traces.flush()

      expect(result).toBe('value')
      expect(sentSpans()).toHaveLength(1)
      expect(sentSpans()[0].status).toBeUndefined()
    })

    it('accepts options before the callback', async () => {
      const traces = createTraces()
      traces.withSpan('job', { kind: 'server', attributes: { plan: 'pro' } }, () => undefined)
      await traces.flush()

      const [span] = sentSpans()
      expect(span.kind).toBe(2)
      expect(span.attributes).toContainEqual({ key: 'plan', value: { stringValue: 'pro' } })
    })

    it('runs the callback when an attribute getter throws', async () => {
      const traces = createTraces()
      const attributes: any = { ok: 1 }
      Object.defineProperty(attributes, 'boom', {
        enumerable: true,
        get() {
          throw new Error('getter exploded')
        },
      })

      expect(traces.withSpan('job', { attributes }, () => 'value')).toBe('value')
      await traces.flush()

      expect(sentSpans().map((s) => s.name)).toEqual(['job'])
    })

    it('makes the span active for the callback', () => {
      const traces = createTraces()
      traces.withSpan('outer', (span) => {
        expect(traces.getActiveSpan()).toBe(span)
      })
      expect(traces.getActiveSpan()).toBeNull()
    })

    it('nests spans started inside the callback', async () => {
      const traces = createTraces()
      traces.withSpan('outer', () => {
        traces.withSpan('inner', () => undefined)
      })
      await traces.flush()

      const inner = sentSpans().find((s) => s.name === 'inner')!
      const outer = sentSpans().find((s) => s.name === 'outer')!
      expect(inner.traceId).toBe(outer.traceId)
      expect(inner.parentSpanId).toBe(outer.spanId)
    })

    it('lets an explicit parent override the active span', async () => {
      const traces = createTraces()
      const detached = traces.startSpan('detached')
      traces.withSpan('outer', () => {
        traces.withSpan('inner', { parent: detached }, () => undefined)
      })
      detached.end()
      await traces.flush()

      const inner = sentSpans().find((s) => s.name === 'inner')!
      const detachedSpan = sentSpans().find((s) => s.name === 'detached')!
      expect(inner.parentSpanId).toBe(detachedSpan.spanId)
    })

    it('records a thrown error and rethrows it unmodified', async () => {
      const traces = createTraces()
      const thrown = new TypeError('boom')

      expect(() =>
        traces.withSpan('job', () => {
          throw thrown
        })
      ).toThrow(thrown)

      await traces.flush()
      const [span] = sentSpans()
      expect(span.status).toEqual({ code: 2, message: 'boom' })
      expect(span.events?.[0]).toMatchObject({
        name: 'exception',
        attributes: [
          { key: 'exception.type', value: { stringValue: 'TypeError' } },
          { key: 'exception.message', value: { stringValue: 'boom' } },
          { key: 'exception.stacktrace', value: { stringValue: expect.stringContaining('TypeError: boom') } },
        ],
      })
    })

    it('ends an async callback at settle, not when it returns its promise', async () => {
      const traces = createTraces({ maxExportBatchSize: 1 })
      let finishWork!: () => void
      const work = new Promise<void>((resolve) => {
        finishWork = resolve
      })

      const pending = traces.withSpan('job', () => work)

      await Promise.resolve()
      expect(mockInstance._sendTracesBatch).not.toHaveBeenCalled()

      finishWork()
      await pending
      await traces.flush()

      expect(sentSpans()).toHaveLength(1)
    })

    it('covers the awaited duration', async () => {
      const traces = createTraces()
      const pending = traces.withSpan('job', async () => {
        await new Promise((resolve) => setTimeout(resolve, 80))
      })
      await vi.advanceTimersByTimeAsync(80)
      await pending
      await traces.flush()

      const [span] = sentSpans()
      expect(Number(span.endTimeUnixNano)).toBeGreaterThan(Number(span.startTimeUnixNano))
    })

    it('records a rejection and rethrows it unmodified', async () => {
      const traces = createTraces()
      const thrown = new Error('async boom')

      await expect(traces.withSpan('job', async () => Promise.reject(thrown))).rejects.toBe(thrown)

      await traces.flush()
      expect(sentSpans()[0].status).toEqual({ code: 2, message: 'async boom' })
    })

    it('treats an explicit ok status as final when the callback throws', async () => {
      const traces = createTraces()
      expect(() =>
        traces.withSpan('job', (span) => {
          span.setStatus('ok')
          throw new Error('boom')
        })
      ).toThrow('boom')

      await traces.flush()
      const [span] = sentSpans()
      expect(span.status).toEqual({ code: 1 })
      // The exception event is still attached — only the status is protected.
      expect(span.events?.[0].name).toBe('exception')
    })

    it('runs the callback once with an inert handle when tracing cannot run', async () => {
      const traces = createTraces({}, createMockInstance({ optedOut: true }))
      const fn = vi.fn(() => 'value')

      expect(traces.withSpan('job', fn)).toBe('value')
      expect(fn).toHaveBeenCalledTimes(1)
      expect(fn).toHaveBeenCalledWith(NOOP_SPAN)
      expect(traces.getActiveSpan()).toBeNull()
      await traces.flush()
      expect(sentSpans()).toHaveLength(0)
    })
  })

  // A service in the middle of a traced chain must not sever it just because it
  // has no tracing of its own — OTel requires the API to carry the parent
  // context through when no SDK is recording.
  describe('trace context pass-through when tracing is off', () => {
    const INBOUND_UNSAMPLED = `00-${TRACE_ID}-${REMOTE_SPAN_ID}-00`

    it('echoes an inbound traceparent, flags included, when the SDK is disabled', async () => {
      const instance = createMockInstance({ isDisabled: true })
      const traces = createTraces({}, instance)

      const span = traces.startSpan('proxied', { parent: INBOUND_UNSAMPLED, tracestate: 'vendor=abc' })
      span.end()
      await traces.flush()

      expect(span.traceparent()).toBe(INBOUND_UNSAMPLED)
      expect(span.tracestate()).toBe('vendor=abc')
      expect(sentSpans(instance)).toHaveLength(0)
    })

    it('echoes an inbound traceparent when the user has opted out', () => {
      const traces = createTraces({}, createMockInstance({ optedOut: true }))
      const span = traces.startSpan('proxied', { parent: `00-${TRACE_ID}-${REMOTE_SPAN_ID}-01` })

      expect(span.traceparent()).toBe(`00-${TRACE_ID}-${REMOTE_SPAN_ID}-01`)
    })

    it('activates the pass-through handle so getActiveSpan can propagate it', () => {
      const traces = createTraces({}, createMockInstance({ optedOut: true }))

      const propagated = traces.withSpan('proxied', { parent: INBOUND_UNSAMPLED }, () =>
        traces.getActiveSpan()?.traceparent()
      )

      expect(propagated).toBe(INBOUND_UNSAMPLED)
      expect(traces.getActiveSpan()).toBeNull()
    })

    it('passes the inbound context through when the live-span limit refuses the span', () => {
      const traces = createTraces({ maxLiveSpans: 1 })
      traces.startSpan('holds-the-only-slot')

      const refused = traces.startSpan('refused', { parent: INBOUND_UNSAMPLED })

      expect(refused.traceparent()).toBe(INBOUND_UNSAMPLED)
    })

    it('has nothing to propagate without a usable parent', () => {
      const traces = createTraces({}, createMockInstance({ optedOut: true }))

      expect(traces.startSpan('no-parent')).toBe(NOOP_SPAN)
      expect(traces.startSpan('bad-parent', { parent: 'not-a-traceparent' })).toBe(NOOP_SPAN)
    })

    it('keeps the inbound context in a nested span that names no parent', () => {
      const traces = createTraces({}, createMockInstance({ optedOut: true }))

      const propagated = traces.withSpan('outer', { parent: INBOUND_UNSAMPLED }, () =>
        traces.withSpan('inner', (span) => span.traceparent())
      )

      expect(propagated).toBe(INBOUND_UNSAMPLED)
    })

    it('parents a recorded span to an active pass-through handle', async () => {
      // Tracing is on, but the span that received the header was inert, so its
      // child is the first recorded span of the inbound trace.
      const foreign = { traceparent: () => INBOUND_UNSAMPLED, tracestate: () => 'vendor=abc' }
      const traces = createTraces()

      traces.withSpan('proxied', { parent: foreign as unknown as Span }, () => {
        traces.startSpan('child').end()
      })
      await traces.flush()

      const child = sentSpans().find((span) => span.name === 'child')!
      expect(child.traceId).toBe(TRACE_ID)
      expect(child.parentSpanId).toBe(REMOTE_SPAN_ID)
      expect(child.traceState).toBe('vendor=abc')
    })

    it('keeps the inbound context when a pass-through handle is used as a parent', () => {
      // The child is inert either way; what it must not do is drop the context
      // and leave everything downstream of it on a fresh trace.
      const traces = createTraces({}, createMockInstance({ optedOut: true }))
      const parent = traces.startSpan('proxied', { parent: INBOUND_UNSAMPLED, tracestate: 'vendor=abc' })

      const child = traces.startSpan('child', { parent })

      expect(child.traceparent()).toBe(INBOUND_UNSAMPLED)
      expect(child.tracestate()).toBe('vendor=abc')
      expect(sentSpans()).toHaveLength(0)
    })

    it('records nothing for a child of a pass-through once tracing is back on', async () => {
      // Spec: a child of an inert handle is inert, so this must propagate without
      // enqueueing a span, even though this instance is recording.
      const traces = createTraces()
      const parent = inertSpan({ parent: INBOUND_UNSAMPLED })

      const child = traces.startSpan('child', { parent })
      child.end()
      await traces.flush()

      expect(child.traceparent()).toBe(INBOUND_UNSAMPLED)
      expect(sentSpans()).toHaveLength(0)
    })

    it('yields a no-op for a child of a no-op', () => {
      const traces = createTraces()
      expect(traces.startSpan('child', { parent: NOOP_SPAN })).toBe(NOOP_SPAN)
    })

    it('survives a parent whose traceparent throws', () => {
      const traces = createTraces()
      const hostile = {
        traceparent: () => {
          throw new Error('nope')
        },
      }

      expect(traces.startSpan('child', { parent: hostile as never })).toBe(NOOP_SPAN)
    })
  })

  describe('auto-context', () => {
    it('attaches the distinct id and session id as the product join keys', async () => {
      context = { distinctId: 'user-123', sessionId: 'session-123' }
      const traces = createTraces()
      traces.startSpan('checkout').end()
      await traces.flush()

      expect(sentSpans()[0].attributes).toEqual(
        expect.arrayContaining([
          { key: 'posthogDistinctId', value: { stringValue: 'user-123' } },
          { key: 'sessionId', value: { stringValue: 'session-123' } },
        ])
      )
    })

    it('omits keys with no value', async () => {
      context = { distinctId: 'user-123' }
      const traces = createTraces()
      traces.startSpan('checkout').end()
      await traces.flush()

      expect(sentSpans()[0].attributes?.map((a) => a.key)).toEqual(['posthogDistinctId'])
    })

    it('freezes the snapshot at span start', async () => {
      context = { distinctId: 'a' }
      const traces = createTraces()
      const span = traces.startSpan('checkout')
      context = { distinctId: 'b' }
      span.end()
      await traces.flush()

      expect(sentSpans()[0].attributes).toContainEqual({
        key: 'posthogDistinctId',
        value: { stringValue: 'a' },
      })
    })

    it('lets user attributes win on collision', async () => {
      context = { distinctId: 'a' }
      const traces = createTraces()
      traces.startSpan('checkout', { attributes: { posthogDistinctId: 'override' } }).end()
      await traces.flush()

      expect(sentSpans()[0].attributes).toContainEqual({
        key: 'posthogDistinctId',
        value: { stringValue: 'override' },
      })
    })

    it('maps the client-platform navigation keys', async () => {
      context = { currentUrl: 'https://example.com/cart', screenName: 'Cart', appState: 'foreground' }
      const traces = createTraces()
      traces.startSpan('checkout').end()
      await traces.flush()

      const attributes = sentSpans()[0].attributes ?? []
      expect(attributes).toEqual(
        expect.arrayContaining([
          { key: 'url.full', value: { stringValue: 'https://example.com/cart' } },
          { key: 'screen.name', value: { stringValue: 'Cart' } },
          { key: 'app.state', value: { stringValue: 'foreground' } },
        ])
      )
    })

    it('still records the span when reading context throws', async () => {
      const traces = new PostHogTraces(
        mockInstance,
        resolveForTest(),
        logger,
        () => {
          throw new Error('no context')
        },
        new SyncSpanContextManager()
      )
      traces.startSpan('checkout').end()
      await traces.flush()

      expect(sentSpans()).toHaveLength(1)
    })
  })

  describe('gating', () => {
    it('drops a span whose user opted out mid-trace, without throwing', async () => {
      const instance = createMockInstance()
      const traces = createTraces({}, instance)
      const span = traces.startSpan('checkout')

      instance.optedOut = true
      expect(() => span.end()).not.toThrow()

      await traces.flush()
      expect(instance._sendTracesBatch).not.toHaveBeenCalled()
    })

    it('counts a span dropped at the end-time gate', async () => {
      const instance = createMockInstance()
      const traces = createTraces({}, instance)
      const span = traces.startSpan('checkout')

      instance.optedOut = true
      span.end()
      await traces.flush()

      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('the user has opted out'))
    })
  })

  describe('reset', () => {
    it('says so when it discards queued spans', async () => {
      // Terminal loss: there is no next flush to retry on, and the export
      // failure the caller already saw promises one.
      const instance = createMockInstance({
        _sendTracesBatch: vi.fn(() => Promise.resolve({ kind: 'retry-later' as const, error: new Error('down') })),
      })
      const traces = createTraces({}, instance)
      traces.startSpan('a').end()
      traces.startSpan('b').end()
      await traces.flush()

      traces.reset()

      expect(logger.critical).toHaveBeenCalledWith(expect.stringContaining('Discarding 2 span(s)'))
    })

    it('stays quiet when nothing was queued', () => {
      const traces = createTraces()

      traces.reset()

      expect(logger.critical).not.toHaveBeenCalled()
    })
  })

  describe('flush reentrancy', () => {
    it('does not re-send the head batch when a span ends during the flush prefix', async () => {
      // `_flushInner` runs synchronously as far as its first await, and it reads
      // the resource attributes in that window. A getter there that ends a span
      // used to re-enter the flush with no pass yet recorded, and the same head
      // batch went out again on every pass — thousands of times, unbounded.
      const resourceAttributes: Record<string, unknown> = {}
      Object.defineProperty(resourceAttributes, 'tenant', {
        enumerable: true,
        // Reads `traces` only when a flush runs, which is after it is assigned.
        get: () => {
          traces.startSpan('late').end()
          return 'acme'
        },
      })
      const instance = createMockInstance()
      const traces = createTraces({ maxExportBatchSize: 2, resourceAttributes }, instance)

      traces.startSpan('a').end()
      traces.startSpan('b').end()
      await traces.flush()
      await traces.flush()

      expect(sentPayloads(instance)).toHaveLength(2)
      expect(sentSpans(instance).map((s) => s.name)).toEqual(['a', 'b', 'late'])
    })
  })

  describe('beforeSpanSend', () => {
    const endOneSpan = (beforeSpanSend: any): PostHogTraces => {
      const traces = createTraces({ beforeSpanSend: [beforeSpanSend].flat() })
      traces.startSpan('checkout', { attributes: { userId: 42 } }).end()
      return traces
    }

    it('drops a span when the hook returns null', async () => {
      await endOneSpan(() => null).flush()
      expect(sentSpans()).toHaveLength(0)
    })

    it('drops the span when the hook throws', async () => {
      await endOneSpan(() => {
        throw new Error('scrubber broke')
      }).flush()

      expect(sentSpans()).toHaveLength(0)
      expect(logger.debug).toHaveBeenCalledWith(expect.stringContaining('beforeSpanSend failed'), expect.anything())
    })

    it('counts a span the hook dropped', async () => {
      await endOneSpan(() => null).flush()
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('beforeSpanSend dropped it'))
    })

    it('counts a span dropped because the hook threw', async () => {
      // A permanently broken scrubber otherwise drops every span with the drop
      // counter reading zero.
      await endOneSpan(() => {
        throw new Error('scrubber broke')
      }).flush()

      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('beforeSpanSend failed'))
    })

    it('hands the hook plain values, not the OTLP encoding', () => {
      const seen: unknown[] = []
      endOneSpan((span: SpanRecord) => {
        seen.push(span.attributes.userId)
        return span
      })

      expect(seen).toEqual([42])
    })

    it('keeps the original ids when a hook rewrites them', async () => {
      const traces = createTraces({
        beforeSpanSend: [
          (span: any) => {
            span.traceId = '0'.repeat(32)
            span.spanId = '1'.repeat(16)
            return span
          },
        ],
      })
      const started = traces.startSpan('checkout')
      const originalTraceId = started.traceparent()!.split('-')[1]
      started.end()
      await traces.flush()

      const [span] = sentSpans()
      expect(span.traceId).toBe(originalTraceId)
      expect(logger.debug).toHaveBeenCalledWith(expect.stringContaining('identity field'))
    })

    it('exports a span whose record the hook froze', async () => {
      // A defensive hook may freeze what it returns. Assigning to a frozen
      // property throws even when the value is the one already there, so the
      // post-hook pass works on a copy — otherwise every span the hook saw is
      // dropped by the fail-closed branch, with only a debug line to say so.
      const traces = createTraces({
        beforeSpanSend: [(span: SpanRecord) => Object.freeze({ ...span, attributes: { route: '/checkout' } })],
      })
      const span = traces.startSpan('checkout')

      expect(() => span.end()).not.toThrow()
      await traces.flush()

      const [sent] = sentSpans()
      expect(sent.attributes!.map((attribute) => attribute.key)).toEqual(['route'])
    })

    it('exports a span whose attributes the hook froze', async () => {
      const traces = createTraces({
        maxAttributesPerSpan: 1,
        beforeSpanSend: [
          (span: SpanRecord) => ({ ...span, attributes: Object.freeze({ route: '/checkout', extra: 1 }) as never }),
        ],
      })
      traces.startSpan('checkout').end()
      await traces.flush()

      const [sent] = sentSpans()
      expect(sent.attributes!.map((attribute) => attribute.key)).toEqual(['route'])
      expect(sent.droppedAttributesCount).toBe(1)
    })

    it('reports every limit drop once per span, hook drops included', () => {
      const traces = createTraces({
        maxAttributesPerSpan: 1,
        maxEventsPerSpan: 1,
        beforeSpanSend: [
          (span: SpanRecord) => ({ ...span, attributes: { ...span.attributes, added: 1, alsoAdded: 2 } }),
        ],
      })

      const span = traces.startSpan('checkout', { attributes: { route: '/checkout' } })
      span.addEvent('first', { a: 1 })
      span.addEvent('second')
      span.end()

      const messages = logger.debug.mock.calls.map(([message]) => String(message))
      expect(messages.filter((message) => message.includes('Span limits discarded'))).toEqual([
        'Span limits discarded data from "checkout": 2 attributes, 1 events, 0 event attributes',
      ])
    })

    it('stays quiet for a span that lost nothing', () => {
      const traces = createTraces()
      traces.startSpan('checkout', { attributes: { route: '/checkout' } }).end()

      const messages = logger.debug.mock.calls.map(([message]) => String(message))
      expect(messages.some((message) => message.includes('Span limits discarded'))).toBe(false)
    })

    it('rejects a timestamp the server could not decode', async () => {
      const instance = createMockInstance()
      const traces = createTraces(
        { beforeSpanSend: [(span: SpanRecord) => ({ ...span, startTime: span.startTime * 1e6 })] },
        instance
      )
      traces.startSpan('poison').end()
      await traces.flush()

      const [span] = sentSpans(instance)
      expect(span.startTimeUnixNano.length).toBeLessThanOrEqual(19)
    })

    it('keeps tracestate a rebuilding hook would have dropped', async () => {
      const instance = createMockInstance()
      const traces = createTraces(
        { beforeSpanSend: [(span: SpanRecord) => ({ ...span, traceState: undefined }) as SpanRecord] },
        instance
      )
      traces.startSpan('child', { parent: `00-${TRACE_ID}-${REMOTE_SPAN_ID}-01`, tracestate: 'vendor=abc' }).end()
      await traces.flush()

      expect(sentSpans(instance)[0].traceState).toBe('vendor=abc')
    })

    it('keeps the trace flags and parent remoteness a rebuilding hook would have dropped', async () => {
      const instance = createMockInstance()
      const traces = createTraces({ beforeSpanSend: [(span: SpanRecord) => ({ ...span }) as SpanRecord] }, instance)
      traces.startSpan('child', { parent: `00-${TRACE_ID}-${REMOTE_SPAN_ID}-00` }).end()
      await traces.flush()

      // Sampled-out inbound flag, plus both remoteness bits for a header parent.
      expect(sentSpans(instance)[0].flags).toBe(0x300)
    })

    it('keeps them when the hook builds its record from the fields it can see', async () => {
      // Spreading carries the propagation fields through even though no public
      // type declares them; naming the public fields is what drops them.
      const instance = createMockInstance()
      const traces = createTraces(
        {
          beforeSpanSend: [
            (span: SpanRecord) =>
              ({
                traceId: span.traceId,
                spanId: span.spanId,
                parentSpanId: span.parentSpanId,
                name: span.name,
                kind: span.kind,
                status: span.status,
                attributes: span.attributes,
                events: span.events,
                startTime: span.startTime,
                endTime: span.endTime,
              }) as SpanRecord,
          ],
        },
        instance
      )
      traces.startSpan('child', { parent: `00-${TRACE_ID}-${REMOTE_SPAN_ID}-00` }).end()
      await traces.flush()

      expect(sentSpans(instance)[0].flags).toBe(0x300)
    })

    it('keeps them when the rebuilding hook also freezes what it returns', async () => {
      // Restoring these onto the returned record would throw here, and a throwing
      // hook drops the span.
      const instance = createMockInstance()
      const traces = createTraces(
        { beforeSpanSend: [(span: SpanRecord) => Object.freeze({ ...span }) as SpanRecord] },
        instance
      )
      traces.startSpan('child', { parent: `00-${TRACE_ID}-${REMOTE_SPAN_ID}-00` }).end()
      await traces.flush()

      expect(sentSpans(instance).map((s) => s.flags)).toEqual([0x300])
    })

    it('does not resurrect a prototype-named attribute the hook removed', async () => {
      // `key in attributes` walks the prototype chain, so a deleted `constructor`
      // read back as the inherited function and shipped as [Function].
      const instance = createMockInstance()
      const traces = createTraces(
        {
          beforeSpanSend: [
            (span: SpanRecord) => {
              delete (span.attributes as Record<string, unknown>).constructor
              return span
            },
          ],
        },
        instance
      )
      const span = traces.startSpan('ghost')
      span.setAttribute('constructor', 'user-value')
      span.setAttribute('safe', 'ok')
      span.end()
      await traces.flush()

      expect(sentSpans(instance)[0].attributes.map((a) => a.key)).toEqual(['safe'])
    })

    it('does not let prototype-named ghosts evict what the hook kept', async () => {
      // Worse than resurrection: at the cap the ghosts won the slots and the
      // attribute the hook deliberately kept was the one dropped.
      const instance = createMockInstance()
      const traces = createTraces(
        {
          maxAttributesPerSpan: 2,
          beforeSpanSend: [(span: SpanRecord) => ({ ...span, attributes: { onlyThis: 'yes' } }) as SpanRecord],
        },
        instance
      )
      const span = traces.startSpan('ghosts')
      span.setAttribute('toString', 1)
      span.setAttribute('valueOf', 2)
      span.end()
      await traces.flush()

      expect(sentSpans(instance)[0].attributes.map((a) => a.key)).toEqual(['onlyThis'])
    })

    it('keeps the earliest-set attributes when the hook adds an integer-like key', async () => {
      // Object.keys hoists integer-like keys whatever the write order, so a key
      // the hook added last outranked one the caller set before it ran.
      const instance = createMockInstance()
      const traces = createTraces(
        {
          maxAttributesPerSpan: 3,
          beforeSpanSend: [
            (span: SpanRecord) => {
              span.attributes['0'] = 'added-last'
              return span
            },
          ],
        },
        instance
      )
      const span = traces.startSpan('ordered')
      span.setAttribute('alpha', 1)
      span.setAttribute('beta', 2)
      span.setAttribute('gamma', 3)
      span.end()
      await traces.flush()

      expect(sentSpans(instance)[0].attributes.map((a) => a.key)).toEqual(['alpha', 'beta', 'gamma'])
    })

    it('ignores a forged identity from a frozen hook rather than dropping the span', async () => {
      // Writing the id back onto a frozen return throws, and a throwing hook
      // drops the span, so forging plus freezing used to lose every span.
      const instance = createMockInstance()
      const traces = createTraces(
        { beforeSpanSend: [(span: SpanRecord) => Object.freeze({ ...span, traceId: '0'.repeat(32) }) as SpanRecord] },
        instance
      )
      traces.startSpan('forged').end()
      await traces.flush()

      expect(sentSpans(instance)).toHaveLength(1)
      expect(sentSpans(instance)[0].traceId).not.toBe('0'.repeat(32))
      expect(logger.debug).toHaveBeenCalledWith(expect.stringContaining('keeping the original ids'))
    })

    it('exports a child span whose record a frozen hook rebuilt without the parent id', async () => {
      // The shape that loses children but keeps roots: a rebuilt record has no
      // parentSpanId to match, so restoring it wrote to a frozen object.
      const instance = createMockInstance()
      const traces = createTraces(
        {
          beforeSpanSend: [
            (span: SpanRecord) =>
              Object.freeze({
                traceId: span.traceId,
                spanId: span.spanId,
                name: span.name,
                kind: span.kind,
                attributes: span.attributes,
                events: span.events,
                startTime: span.startTime,
                endTime: span.endTime,
              }) as SpanRecord,
          ],
        },
        instance
      )
      const root = traces.startSpan('root')
      traces.startSpan('child', { parent: root }).end()
      root.end()
      await traces.flush()

      expect(
        sentSpans(instance)
          .map((s) => s.name)
          .sort()
      ).toEqual(['child', 'root'])
    })

    it('runs hooks left to right and stops at the first null', async () => {
      const order: string[] = []
      await endOneSpan([
        (span: SpanRecord) => {
          order.push('first')
          return span
        },
        () => {
          order.push('second')
          return null
        },
        (span: SpanRecord) => {
          order.push('third')
          return span
        },
      ]).flush()

      expect(order).toEqual(['first', 'second'])
      expect(sentSpans()).toHaveLength(0)
    })

    it('exports the edits a hook made', async () => {
      await endOneSpan((span: SpanRecord) => {
        delete span.attributes.userId
        span.name = 'redacted'
        return span
      }).flush()

      const [span] = sentSpans()
      expect(span.name).toBe('redacted')
      expect(span.attributes?.find((attribute) => attribute.key === 'userId')).toBeUndefined()
    })
  })

  describe('beforeSpanSend validity', () => {
    it('sanitises an event the hook pushed without a timestamp', async () => {
      const traces = createTraces({
        beforeSpanSend: [
          (span) => {
            span.events.push({ name: 'audited' } as never)
            return span
          },
        ],
      })
      traces.startSpan('checkout').end()
      await traces.flush()

      const [event] = sentSpans()[0].events!
      expect(event.name).toBe('audited')
      expect(event.timeUnixNano).toMatch(/^\d+$/)
    })

    it('clamps an out-of-range timestamp on a hook-supplied event', async () => {
      const traces = createTraces({
        beforeSpanSend: [
          (span) => {
            span.events.push({ name: 'audited', timestamp: -1 } as never)
            return span
          },
        ],
      })
      traces.startSpan('checkout').end()
      await traces.flush()

      expect(sentSpans()[0].events![0].timeUnixNano).toMatch(/^\d+$/)
    })

    it('bounds a status message the hook rewrote', async () => {
      const traces = createTraces({
        maxAttributeValueLength: 4,
        beforeSpanSend: [
          (span) => {
            span.status = { code: 'error', message: 'abcdefgh' }
            return span
          },
        ],
      })
      traces.startSpan('checkout').end()
      await traces.flush()

      expect(sentSpans()[0].status).toEqual({ code: 2, message: 'abcd' })
    })

    it('keeps the original status when the hook writes an unknown code', async () => {
      // An unknown code maps to nothing and encodes as an empty status object,
      // which silently loses an error the span really had.
      const traces = createTraces({
        beforeSpanSend: [(span) => ({ ...span, status: { code: 'ERROR' as never, message: 'boom' } })],
      })
      const span = traces.startSpan('checkout')
      span.setStatus('error', 'boom')
      span.end()
      await traces.flush()

      expect(sentSpans()[0].status).toEqual({ code: 2, message: 'boom' })
    })

    it('ignores a dropped count the hook invented', async () => {
      const traces = createTraces({
        beforeSpanSend: [(span) => ({ ...span, droppedAttributesCount: 'lots' as never })],
      })
      traces.startSpan('checkout').end()
      await traces.flush()

      expect(sentSpans()[0].droppedAttributesCount).toBeUndefined()
    })

    it('lets a hook scrub the auto-context keys', async () => {
      // The exemption is from the count cap only. A hook is the documented
      // scrubbing point, so it has to be able to remove the join keys as well.
      context = { distinctId: 'user-1', sessionId: 'session-1' }
      const traces = createTraces({
        beforeSpanSend: [
          (span) => {
            delete span.attributes.posthogDistinctId
            delete span.attributes.sessionId
            return span
          },
        ],
      })
      traces.startSpan('checkout').end()
      await traces.flush()

      expect(sentSpans()[0].attributes).toBeUndefined()
    })

    it('keeps the error status when the event cap costs the exception event', async () => {
      // The status is set independently of the event, so a span whose exception
      // event did not fit still exports as failed and still counts the loss.
      // That pair is what makes the case findable once traces is live.
      const traces = createTraces({
        maxEventsPerSpan: 1,
        beforeSpanSend: [
          (span) => {
            span.events.push({ name: 'audited', timestamp: Date.now() })
            return span
          },
        ],
      })
      const span = traces.startSpan('checkout')
      span.addEvent('step')
      span.recordException(new Error('boom'))
      span.end()
      await traces.flush()

      const [sent] = sentSpans()
      expect(sent.events!.map((event) => event.name)).toEqual(['step'])
      expect(sent.droppedEventsCount).toBe(2)
      expect(sent.status).toEqual({ code: 2, message: 'boom' })
    })

    it('keeps the original status when the hook mutates the code in place', async () => {
      // The hook is documented as editing the record in place, so snapshotting a
      // reference to `status` would restore the mutation onto itself.
      const traces = createTraces({
        beforeSpanSend: [
          (span) => {
            ;(span.status as { code: string }).code = 'ERROR'
            return span
          },
        ],
      })
      const span = traces.startSpan('checkout')
      span.setStatus('error', 'boom')
      span.end()
      await traces.flush()

      expect(sentSpans()[0].status).toEqual({ code: 2, message: 'boom' })
    })

    it('exports a span whose record is a class instance with prototype getters', async () => {
      // A spread copies own properties only, so `events` behind a prototype
      // getter arrived undefined and the fail-closed branch ate every span.
      class Wrapped {
        constructor(private readonly _inner: SpanRecord) {}
        get traceId(): string {
          return this._inner.traceId
        }
        get spanId(): string {
          return this._inner.spanId
        }
        get name(): string {
          return this._inner.name
        }
        get kind(): SpanRecord['kind'] {
          return this._inner.kind
        }
        get attributes(): SpanRecord['attributes'] {
          return this._inner.attributes
        }
        get events(): SpanRecord['events'] {
          return this._inner.events
        }
        get startTime(): number {
          return this._inner.startTime
        }
        get endTime(): number {
          return this._inner.endTime
        }
      }
      const traces = createTraces({
        beforeSpanSend: [(span: SpanRecord) => new Wrapped(span) as unknown as SpanRecord],
      })
      traces.startSpan('checkout').end()
      await traces.flush()

      expect(sentSpans().map((span) => span.name)).toEqual(['checkout'])
    })

    it('survives a hook that leaves a hole in the events array', async () => {
      const traces = createTraces({
        beforeSpanSend: [
          (span) => {
            span.events.length = 2
            return span
          },
        ],
      })
      const span = traces.startSpan('checkout')
      span.addEvent('step')
      span.end()
      await traces.flush()

      expect(sentSpans()[0].events!.map((event) => event.name)).toEqual(['step'])
    })

    it('keeps the span-side dropped count when the hook overwrites the counter', async () => {
      const traces = createTraces({
        maxEventsPerSpan: 1,
        beforeSpanSend: [
          (span) => {
            ;(span as unknown as { droppedEventsCount: unknown }).droppedEventsCount = 'lots'
            span.events.push({ name: 'audited', timestamp: Date.now() })
            return span
          },
        ],
      })
      const span = traces.startSpan('checkout')
      span.addEvent('step-0')
      span.addEvent('step-1')
      span.end()
      await traces.flush()

      // One dropped at the span, one by the post-hook re-apply.
      expect(sentSpans()[0].droppedEventsCount).toBe(2)
    })

    it('drops only the event the hook made unreadable', async () => {
      const traces = createTraces({
        beforeSpanSend: [
          (span) => {
            span.events = [span.events[0], null as never, span.events[1]]
            return span
          },
        ],
      })
      const span = traces.startSpan('checkout')
      span.addEvent('step-0')
      span.addEvent('step-1')
      span.end()
      await traces.flush()

      expect(sentSpans()[0].events!.map((event) => event.name)).toEqual(['step-0', 'step-1'])
    })

    it.each([
      ['attributes replaced with null', (span: SpanRecord) => ({ ...span, attributes: null as never })],
      ['attributes replaced with an array', (span: SpanRecord) => ({ ...span, attributes: ['a'] as never })],
      ['events replaced with null', (span: SpanRecord) => ({ ...span, events: null as never })],
      ['an async hook returning a promise', (span: SpanRecord) => Promise.resolve(span) as never],
      // Carrying both collections was the whole shape check, so these reached
      // the wire as a span named `unknown` at a fallback time with no join keys.
      ['only the two collections', () => ({ attributes: {}, events: [] }) as never],
      ['no name', (span: SpanRecord) => ({ ...span, name: undefined as never })],
      ['no kind', (span: SpanRecord) => ({ ...span, kind: undefined as never })],
      ['no start time', (span: SpanRecord) => ({ ...span, startTime: undefined as never })],
      ['no end time', (span: SpanRecord) => ({ ...span, endTime: undefined as never })],
    ])('drops the span when the hook returns %s', async (_label, beforeSpanSend) => {
      // Repairing these would export a nameless span carrying no join keys.
      const traces = createTraces({ beforeSpanSend: [beforeSpanSend] })
      traces.startSpan('checkout').end()
      await traces.flush()

      expect(sentSpans()).toHaveLength(0)
    })

    it('counts an incomplete hook result as a drop rather than losing it silently', async () => {
      const traces = createTraces({ beforeSpanSend: [() => ({ attributes: {}, events: [] }) as never] })
      traces.startSpan('checkout').end()
      await traces.flush()

      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('beforeSpanSend returned an unusable record'))
    })

    it('still exports a span whose required fields the hook left in place', async () => {
      // The shape check reads presence, so an ordinary scrub is untouched by it.
      const traces = createTraces({
        beforeSpanSend: [
          (span) => {
            delete span.attributes.secret
            return span
          },
        ],
      })
      traces.startSpan('checkout', { attributes: { secret: 'shh', keep: 1 } }).end()
      await traces.flush()

      expect(sentSpans()).toHaveLength(1)
      expect(sentSpans()[0].name).toBe('checkout')
      expect(sentSpans()[0].attributes!.map((a) => a.key)).toContain('keep')
      expect(sentSpans()[0].attributes!.map((a) => a.key)).not.toContain('secret')
    })

    it('gives a later hook the real identity after an earlier one froze a forged record', async () => {
      // The export reads the snapshot either way, but a hook that samples or
      // routes on an id must not see one an earlier hook invented.
      const seen: { traceId: string; spanId: string }[] = []
      const traces = createTraces({
        beforeSpanSend: [
          (span) => Object.freeze({ ...span, traceId: '0'.repeat(32), spanId: 'f'.repeat(16) }),
          (span) => {
            seen.push({ traceId: span.traceId, spanId: span.spanId })
            return span
          },
        ],
      })
      traces.startSpan('checkout').end()
      await traces.flush()

      expect(sentSpans()).toHaveLength(1)
      expect(seen[0].traceId).toBe(sentSpans()[0].traceId)
      expect(seen[0].spanId).toBe(sentSpans()[0].spanId)
      expect(seen[0].traceId).not.toBe('0'.repeat(32))
    })

    it('leaves the rest of a frozen forged record readable to the next hook', async () => {
      // The corrected view is built from the record's own descriptors, so a hook
      // reading anything but identity sees exactly what the previous one returned.
      let seen: SpanRecord | undefined
      const traces = createTraces({
        beforeSpanSend: [
          (span) => Object.freeze({ ...span, name: 'renamed', traceId: '0'.repeat(32) }),
          (span) => {
            seen = span
            return span
          },
        ],
      })
      traces.startSpan('checkout', { attributes: { keep: 1 } }).end()
      await traces.flush()

      expect(seen!.name).toBe('renamed')
      expect(seen!.attributes.keep).toBe(1)
      expect(Object.keys(seen!)).toContain('name')
      expect(sentSpans()[0].name).toBe('renamed')
    })

    it('applies the event cap to what a hook leaves behind', async () => {
      // A hook can append events or rewrite them, neither of which goes through
      // `addEvent`, so the cap has to be re-applied to whatever it returns.
      const traces = createTraces({
        maxEventsPerSpan: 1,
        beforeSpanSend: [
          (span) => {
            span.events.push({ name: 'exception', timestamp: Date.now() })
            span.events.push({ name: 'appended', timestamp: Date.now() })
            return span
          },
        ],
      })
      const span = traces.startSpan('checkout')
      span.addEvent('step-0')
      span.end()
      await traces.flush()

      expect(sentSpans()[0].events!.map((event) => event.name)).toEqual(['step-0'])
    })

    it('exports the span when the hook status message refuses to stringify', async () => {
      // The encoder downstream only marks the field, so coercing here must not
      // be the thing that costs the span.
      const traces = createTraces({
        maxAttributeValueLength: 4,
        beforeSpanSend: [
          (span) => {
            span.status = {
              code: 'error',
              message: {
                toString() {
                  throw new Error('nope')
                },
              } as never,
            }
            return span
          },
        ],
      })
      traces.startSpan('checkout').end()
      await traces.flush()

      expect(sentSpans()).toHaveLength(1)
      expect(sentSpans()[0].status?.code).toBe(2)
    })

    it('bounds a non-string status message the hook wrote', async () => {
      const traces = createTraces({
        maxAttributeValueLength: 4,
        beforeSpanSend: [
          (span) => {
            span.status = { code: 'error', message: { toString: () => 'abcdefgh' } as never }
            return span
          },
        ],
      })
      traces.startSpan('checkout').end()
      await traces.flush()

      expect(sentSpans()[0].status).toEqual({ code: 2, message: 'abcd' })
    })

    it('does not spend cap budget on a value the hook blanked', async () => {
      const traces = createTraces({
        maxAttributesPerSpan: 2,
        beforeSpanSend: [
          (span) => {
            span.attributes.secret = null
            span.attributes.scrubbed = true
            return span
          },
        ],
      })
      traces.startSpan('checkout', { attributes: { secret: 'sk-live', route: '/checkout' } }).end()
      await traces.flush()

      const [sent] = sentSpans()
      expect(sent.attributes!.map((attribute) => attribute.key)).toEqual(['route', 'scrubbed'])
      expect(sent.droppedAttributesCount).toBeUndefined()
    })
  })

  describe('span limits', () => {
    it('keeps the earliest attributes and counts the rest', async () => {
      const traces = createTraces({ maxAttributesPerSpan: 3 })
      const span = traces.startSpan('checkout')
      for (let i = 0; i < 5; i++) {
        span.setAttribute(`key-${i}`, i)
      }
      span.end()
      await traces.flush()

      const [sent] = sentSpans()
      expect(sent.attributes!.map((attribute) => attribute.key)).toEqual(['key-0', 'key-1', 'key-2'])
      expect(sent.droppedAttributesCount).toBe(2)
    })

    it('re-applies the attribute cap to what beforeSpanSend added', async () => {
      const traces = createTraces({
        maxAttributesPerSpan: 2,
        beforeSpanSend: [
          (span) => {
            for (let i = 0; i < 5; i++) {
              span.attributes[`added-${i}`] = i
            }
            return span
          },
        ],
      })
      traces.startSpan('checkout', { attributes: { kept: true } }).end()
      await traces.flush()

      const [sent] = sentSpans()
      expect(sent.attributes!.map((attribute) => attribute.key)).toEqual(['kept', 'added-0'])
      expect(sent.droppedAttributesCount).toBe(4)
    })

    it('re-applies the event cap to what beforeSpanSend added', async () => {
      const traces = createTraces({
        maxEventsPerSpan: 1,
        beforeSpanSend: [
          (span) => {
            span.events.push({ name: 'added', timestamp: span.startTime })
            return span
          },
        ],
      })
      const span = traces.startSpan('checkout')
      span.addEvent('original')
      span.end()
      await traces.flush()

      const [sent] = sentSpans()
      expect(sent.events!.map((event) => event.name)).toEqual(['original'])
      expect(sent.droppedEventsCount).toBe(1)
    })

    it('re-applies the event attribute cap to what beforeSpanSend widened', async () => {
      const traces = createTraces({
        maxAttributesPerEvent: 2,
        beforeSpanSend: [
          (span) => {
            span.events[0].attributes = { a: 1, b: 2, c: 3, d: 4 }
            return span
          },
        ],
      })
      const span = traces.startSpan('checkout')
      span.addEvent('query', { a: 1 })
      span.end()
      await traces.flush()

      const event = sentSpans()[0].events![0]
      expect(event.attributes!.map((attribute) => attribute.key)).toEqual(['a', 'b'])
      expect(event.droppedAttributesCount).toBe(2)
    })

    it('keeps the auto-context keys when beforeSpanSend pushes past the cap', async () => {
      context = { distinctId: 'alice', sessionId: 'session-1' }
      const traces = createTraces({
        maxAttributesPerSpan: 1,
        beforeSpanSend: [
          (span) => {
            span.attributes.late = true
            return span
          },
        ],
      })
      traces.startSpan('checkout', { attributes: { early: true } }).end()
      await traces.flush()

      const keys = sentSpans()[0].attributes!.map((attribute) => attribute.key)
      expect(keys).toEqual(expect.arrayContaining(['posthogDistinctId', 'sessionId', 'early']))
      expect(keys).not.toContain('late')
    })

    it('re-applies the value bound to what beforeSpanSend wrote', async () => {
      const traces = createTraces({
        maxAttributeValueLength: 8,
        beforeSpanSend: [
          (span) => {
            span.attributes.enriched = 'y'.repeat(5000)
            span.events.push({ name: 'added', timestamp: span.startTime, attributes: { blob: 'z'.repeat(5000) } })
            return span
          },
        ],
      })
      traces.startSpan('checkout').end()
      await traces.flush()

      const [sent] = sentSpans()
      expect(sent.attributes!.find((attribute) => attribute.key === 'enriched')!.value).toEqual({
        stringValue: 'yyyyyyyy',
      })
      expect(sent.events!.at(-1)!.attributes!.find((attribute) => attribute.key === 'blob')!.value).toEqual({
        stringValue: 'zzzzzzzz',
      })
    })

    it('does not invent a dropped count when beforeSpanSend only removes', async () => {
      const traces = createTraces({
        maxAttributesPerSpan: 5,
        beforeSpanSend: [
          (span) => {
            delete span.attributes.secret
            return span
          },
        ],
      })
      traces.startSpan('checkout', { attributes: { secret: 'x', kept: true } }).end()
      await traces.flush()

      const [sent] = sentSpans()
      expect(sent.attributes!.map((attribute) => attribute.key)).toEqual(['kept'])
      expect(sent.droppedAttributesCount).toBeUndefined()
    })

    it('never evicts the auto-context keys', async () => {
      context = { distinctId: 'alice', sessionId: 'session-1' }
      const traces = createTraces({ maxAttributesPerSpan: 1 })
      const span = traces.startSpan('checkout')
      for (let i = 0; i < 5; i++) {
        span.setAttribute(`key-${i}`, i)
      }
      span.end()
      await traces.flush()

      const keys = sentSpans()[0].attributes!.map((attribute) => attribute.key)
      expect(keys).toEqual(expect.arrayContaining(['posthogDistinctId', 'sessionId', 'key-0']))
      expect(keys).not.toContain('key-1')
    })

    it('caps events and counts the rest', async () => {
      const traces = createTraces({ maxEventsPerSpan: 2 })
      const span = traces.startSpan('checkout')
      for (let i = 0; i < 4; i++) {
        span.addEvent(`event-${i}`)
      }
      span.end()
      await traces.flush()

      const [sent] = sentSpans()
      expect(sent.events!.map((event) => event.name)).toEqual(['event-0', 'event-1'])
      expect(sent.droppedEventsCount).toBe(2)
    })

    it('lets a caller overwrite an attribute it already set while at the cap', async () => {
      const traces = createTraces({ maxAttributesPerSpan: 1 })
      const span = traces.startSpan('checkout')
      span.setAttribute('plan', 'free')
      span.setAttribute('plan', 'pro')
      span.end()
      await traces.flush()

      const [sent] = sentSpans()
      expect(sent.attributes).toEqual([{ key: 'plan', value: { stringValue: 'pro' } }])
      expect(sent.droppedAttributesCount).toBeUndefined()
    })

    it('omits the counters when nothing was dropped', async () => {
      const traces = createTraces()
      traces.startSpan('checkout', { attributes: { plan: 'pro' } }).end()
      await traces.flush()

      const [sent] = sentSpans()
      expect(sent).not.toHaveProperty('droppedAttributesCount')
      expect(sent).not.toHaveProperty('droppedEventsCount')
    })

    it('counts a parsed __proto__ key against the cap instead of smuggling it through', async () => {
      // JSON.parse produces an own `__proto__` key; a plain object store would
      // swap its prototype and leak every nested key past the cap.
      const traces = createTraces({ maxAttributesPerSpan: 2 })
      const parsed = JSON.parse('{"__proto__": {"leaked": 1}, "orderId": "abc"}')
      traces.startSpan('checkout', { attributes: parsed }).end()
      await traces.flush()

      const keys = sentSpans()[0].attributes!.map((attribute) => attribute.key)
      expect(keys).not.toContain('leaked')
      expect(keys).toContain('orderId')
    })

    it('does not let reserved property names bypass the cap', async () => {
      const traces = createTraces({ maxAttributesPerSpan: 1 })
      const span = traces.startSpan('checkout')
      span.setAttribute('kept', 1)
      span.setAttribute('toString', 'nope')
      span.setAttribute('constructor', 'nope')
      span.end()
      await traces.flush()

      const [sent] = sentSpans()
      expect(sent.attributes!.map((attribute) => attribute.key)).toEqual(['kept'])
      expect(sent.droppedAttributesCount).toBe(2)
    })

    it('does not spend cap budget on values that are dropped at encode time', async () => {
      const traces = createTraces({ maxAttributesPerSpan: 2 })
      const span = traces.startSpan('checkout')
      span.setAttribute('skipped-a', undefined)
      span.setAttribute('skipped-b', null)
      span.setAttribute('orderId', 'abc-123')
      span.end()
      await traces.flush()

      const [sent] = sentSpans()
      expect(sent.attributes!.map((attribute) => attribute.key)).toEqual(['orderId'])
      expect(sent.droppedAttributesCount).toBeUndefined()
    })

    it('still caps a key first seen with an optional value', async () => {
      const traces = createTraces({ maxAttributesPerSpan: 2 })
      const span = traces.startSpan('checkout')
      for (let i = 0; i < 5; i++) {
        span.setAttribute(`field-${i}`, undefined)
      }
      for (let i = 0; i < 5; i++) {
        span.setAttribute(`field-${i}`, i)
      }
      span.end()
      await traces.flush()

      const [sent] = sentSpans()
      expect(sent.attributes).toHaveLength(2)
      expect(sent.droppedAttributesCount).toBe(3)
    })

    it('clears a key that is set back to null', async () => {
      const traces = createTraces({ maxAttributesPerSpan: 2 })
      const span = traces.startSpan('checkout')
      span.setAttribute('orderId', 'abc-123')
      span.setAttribute('orderId', null)
      span.setAttribute('a', 1)
      span.setAttribute('b', 2)
      span.end()
      await traces.flush()

      const [sent] = sentSpans()
      expect(sent.attributes!.map((attribute) => attribute.key)).toEqual(['a', 'b'])
      expect(sent.droppedAttributesCount).toBeUndefined()
    })

    it('caps attributes supplied at start', async () => {
      const traces = createTraces({ maxAttributesPerSpan: 2 })
      traces.startSpan('checkout', { attributes: { a: 1, b: 2, c: 3 } }).end()
      await traces.flush()

      const [sent] = sentSpans()
      expect(sent.attributes!.map((attribute) => attribute.key)).toEqual(['a', 'b'])
      expect(sent.droppedAttributesCount).toBe(1)
    })
  })

  describe('export', () => {
    it('flushes when the queue reaches the batch size', async () => {
      const traces = createTraces({ maxExportBatchSize: 2 })
      traces.startSpan('a').end()
      expect(mockInstance._sendTracesBatch).not.toHaveBeenCalled()

      traces.startSpan('b').end()
      await flushMicrotasks()

      expect(sentSpans()).toHaveLength(2)
    })

    it('does not re-post on every span end while a flush is failing', async () => {
      mockInstance._sendTracesBatch.mockResolvedValue({ kind: 'retry-later', error: new Error('down') })
      const traces = createTraces({ maxExportBatchSize: 2, maxQueueSize: 10 })
      for (let i = 0; i < 10; i++) {
        traces.startSpan(`span-${i}`).end()
        await flushMicrotasks()
      }

      expect(mockInstance._sendTracesBatch).toHaveBeenCalledTimes(1)
    })

    it('flushes on the interval timer', async () => {
      const traces = createTraces({ flushIntervalMs: 1000 })
      traces.startSpan('a').end()
      expect(mockInstance._sendTracesBatch).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(1000)
      expect(sentSpans()).toHaveLength(1)
    })

    it('sends one resource and one scope per batch', async () => {
      const traces = createTraces({ serviceName: 'checkout-api' })
      traces.startSpan('a').end()
      traces.startSpan('b').end()
      await traces.flush()

      const [payload] = sentPayloads()
      expect(payload.resourceSpans).toHaveLength(1)
      expect(payload.resourceSpans[0].scopeSpans).toHaveLength(1)
      expect(payload.resourceSpans[0].scopeSpans[0].spans).toHaveLength(2)
      expect(payload.resourceSpans[0].resource.attributes).toContainEqual({
        key: 'service.name',
        value: { stringValue: 'checkout-api' },
      })
    })

    it('splits a backlog across batches', async () => {
      const traces = createTraces({ maxExportBatchSize: 2 })
      for (let i = 0; i < 5; i++) {
        traces.startSpan(`span-${i}`).end()
      }
      await traces.flush()

      expect(sentPayloads().length).toBeGreaterThanOrEqual(3)
      expect(sentSpans()).toHaveLength(5)
    })

    it('joins an in-flight flush rather than double-sending', async () => {
      const traces = createTraces()
      traces.startSpan('a').end()

      const [first, second] = [traces.flush(), traces.flush()]
      await Promise.all([first, second])

      expect(mockInstance._sendTracesBatch).toHaveBeenCalledTimes(1)
      expect(sentSpans()).toHaveLength(1)
    })

    it('drops the incoming span when the queue is full, keeping queued parents', async () => {
      // Queued spans are completed parents whose children may already have been
      // exported; evicting them would break assembled traces retroactively.
      const traces = createTraces({ maxQueueSize: 2, maxExportBatchSize: 100 })
      traces.startSpan('first').end()
      traces.startSpan('second').end()
      traces.startSpan('third').end()
      await traces.flush()

      expect(sentSpans().map((s) => s.name)).toEqual(['first', 'second'])
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('the queue is full'))
    })
  })

  describe('export failures', () => {
    it('halves the batch and resends the same spans on 413', async () => {
      const outcomes: SendTracesBatchOutcome[] = [{ kind: 'too-large' }, { kind: 'ok' }, { kind: 'ok' }]
      const instance = createMockInstance({
        _sendTracesBatch: vi.fn(() => Promise.resolve(outcomes.shift() ?? { kind: 'ok' })),
      })
      const traces = createTraces({ maxExportBatchSize: 4 }, instance)
      for (let i = 0; i < 4; i++) {
        traces.startSpan(`span-${i}`).end()
      }
      await traces.flush()

      const batchSizes = sentPayloads(instance).map((p) => p.resourceSpans[0].scopeSpans[0].spans.length)
      expect(batchSizes).toEqual([4, 2, 2])
      expect(sentSpans(instance)).toHaveLength(8)
    })

    it('shrinks below the queue depth on 413 rather than resending the same body', async () => {
      // The batch the server rejected is what has to get smaller. Halving the
      // configured maximum leaves `size` unchanged whenever the queue is
      // shallower than it — the ordinary timer-flush case.
      const instance = createMockInstance({
        _sendTracesBatch: vi.fn().mockResolvedValueOnce({ kind: 'too-large' }).mockResolvedValue({ kind: 'ok' }),
      })
      const traces = createTraces({ maxExportBatchSize: 512 }, instance)
      for (let i = 0; i < 3; i++) {
        traces.startSpan(`span-${i}`).end()
      }
      await traces.flush()

      const batchSizes = sentPayloads(instance).map((p) => p.resourceSpans[0].scopeSpans[0].spans.length)
      expect(batchSizes).toEqual([3, 1, 2])
    })

    it('splits a locally measured batch without shrinking the next drain', async () => {
      // The SDK measured this body itself, so it knows the oversized span is gone
      // once the batch is isolated. The next drain starts at full size instead of
      // ramping back one healthy batch at a time.
      const instance = createMockInstance({
        _sendTracesBatch: vi
          .fn()
          .mockResolvedValueOnce({ kind: 'too-large', measuredLocally: true })
          .mockResolvedValue({ kind: 'ok' }),
      })
      const traces = createTraces({ maxExportBatchSize: 512 }, instance)
      for (let i = 0; i < 8; i++) {
        traces.startSpan(`span-${i}`).end()
      }
      await traces.flush()
      expect(sentPayloads(instance).map((p) => p.resourceSpans[0].scopeSpans[0].spans.length)).toEqual([8, 4, 4])

      instance._sendTracesBatch.mockClear()
      for (let i = 0; i < 8; i++) {
        traces.startSpan(`later-${i}`).end()
      }
      await traces.flush()

      // One batch, not the 6-then-2 that a persistent shrink plus its +1 ramp gives.
      expect(sentPayloads(instance).map((p) => p.resourceSpans[0].scopeSpans[0].spans.length)).toEqual([8])
    })

    it('ramps the batch size back up after a 413 shrink', async () => {
      // A one-off oversized payload shouldn't permanently halve throughput.
      const instance = createMockInstance({
        _sendTracesBatch: vi.fn().mockResolvedValueOnce({ kind: 'too-large' }).mockResolvedValue({ kind: 'ok' }),
      })
      const traces = createTraces({ maxExportBatchSize: 4 }, instance)
      for (let i = 0; i < 4; i++) {
        traces.startSpan(`span-${i}`).end()
      }
      await traces.flush()

      // Shrunk to 2, then +1 per healthy send across the two batches that drained it.
      instance._sendTracesBatch.mockClear()
      for (let i = 0; i < 4; i++) {
        traces.startSpan(`later-${i}`).end()
      }
      await traces.flush()

      expect(sentPayloads(instance)[0].resourceSpans[0].scopeSpans[0].spans.length).toBeGreaterThan(2)
    })

    it('drops a single span the server rejects as too large', async () => {
      const instance = createMockInstance({
        _sendTracesBatch: vi.fn(() => Promise.resolve({ kind: 'too-large' as const })),
      })
      const traces = createTraces({ maxExportBatchSize: 1 }, instance)
      traces.startSpan('huge').end()
      await traces.flush()

      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('too large'))

      // The span must actually leave the queue, or it is re-POSTed on every
      // flush for the life of the process.
      instance._sendTracesBatch.mockResolvedValue({ kind: 'ok' })
      traces.startSpan('later').end()
      await traces.flush()
      expect(sentSpans(instance).map((s) => s.name)).toEqual(['huge', 'later'])
    })

    it('names the reason for each kind of drop', async () => {
      const instance = createMockInstance({
        _sendTracesBatch: vi.fn(() => Promise.resolve({ kind: 'fatal' as const, error: new Error('400') })),
      })
      const traces = createTraces({ maxExportBatchSize: 1 }, instance)
      traces.startSpan('poison').end()
      await traces.flush()

      // A poison batch is not a full queue; telling an operator to reduce span
      // volume would send them after the wrong problem.
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('rejected the batch'))
      expect(logger.warn).not.toHaveBeenCalledWith(expect.stringContaining('queue is full'))
    })

    it('warns again about drops on a later flush', async () => {
      // Warning once per process would leave the SDK silent about every
      // subsequent drop for the life of the app.
      const instance = createMockInstance({
        _sendTracesBatch: vi.fn(() => Promise.resolve({ kind: 'fatal' as const, error: new Error('400') })),
      })
      const traces = createTraces({ maxExportBatchSize: 1 }, instance)

      traces.startSpan('a').end()
      await traces.flush()
      traces.startSpan('b').end()
      await traces.flush()

      expect((logger.warn as vi.Mock).mock.calls.length).toBeGreaterThan(1)
    })

    it('keeps spans queued on a retriable failure', async () => {
      const instance = createMockInstance({
        _sendTracesBatch: vi
          .fn()
          .mockResolvedValueOnce({ kind: 'retry-later', error: new Error('network') })
          .mockResolvedValue({ kind: 'ok' }),
      })
      const traces = createTraces({}, instance)
      traces.startSpan('a').end()

      await traces.flush()
      expect(sentSpans(instance)).toHaveLength(1)

      await traces.flush()
      expect(sentSpans(instance)).toHaveLength(2)
      expect(sentSpans(instance)[1].name).toBe('a')
    })

    it('backs off exponentially while sends keep failing', async () => {
      const instance = createMockInstance({
        _sendTracesBatch: vi.fn(() => Promise.resolve({ kind: 'retry-later' as const, error: new Error('network') })),
      })
      const traces = createTraces({ flushIntervalMs: 5000 }, instance)
      traces.startSpan('a').end()

      const sendsPerWindow: number[] = []
      for (let i = 0; i < 8; i++) {
        await vi.advanceTimersByTimeAsync(5000)
        sendsPerWindow.push(instance._sendTracesBatch.mock.calls.length)
      }

      expect(sendsPerWindow).toEqual([1, 2, 2, 3, 3, 3, 3, 4])
    })

    it('returns to the base interval after a send succeeds', async () => {
      const instance = createMockInstance({
        _sendTracesBatch: vi
          .fn()
          .mockResolvedValueOnce({ kind: 'retry-later', error: new Error('network') })
          .mockResolvedValueOnce({ kind: 'retry-later', error: new Error('network') })
          .mockResolvedValue({ kind: 'ok' }),
      })
      const traces = createTraces({ flushIntervalMs: 5000 }, instance)
      traces.startSpan('a').end()

      await vi.advanceTimersByTimeAsync(5000)
      await vi.advanceTimersByTimeAsync(5000)
      await vi.advanceTimersByTimeAsync(10000)
      expect(instance._sendTracesBatch).toHaveBeenCalledTimes(3)

      traces.startSpan('b').end()
      await vi.advanceTimersByTimeAsync(5000)
      expect(instance._sendTracesBatch).toHaveBeenCalledTimes(4)
    })

    it('drops a poison batch rather than wedging the queue', async () => {
      const instance = createMockInstance({
        _sendTracesBatch: vi
          .fn()
          .mockResolvedValueOnce({ kind: 'fatal', error: new Error('400') })
          .mockResolvedValue({ kind: 'ok' }),
      })
      const traces = createTraces({ maxExportBatchSize: 1 }, instance)
      traces.startSpan('poison').end()
      traces.startSpan('good').end()
      await traces.flush()

      expect(sentSpans(instance).map((s) => s.name)).toEqual(['poison', 'good'])

      instance._sendTracesBatch.mockClear()
      await traces.flush()
      expect(instance._sendTracesBatch).not.toHaveBeenCalled()
    })

    it('does not surface a transport failure through span.end()', async () => {
      // Ending a span is application control flow — it must never throw because
      // the exporter is broken.
      const instance = createMockInstance({
        _sendTracesBatch: vi.fn(() => Promise.reject(new Error('transport exploded'))),
      })
      const traces = createTraces({ maxExportBatchSize: 1 }, instance)

      expect(() => traces.startSpan('a').end()).not.toThrow()
      // Let the background flush settle; the rejection is swallowed there.
      await vi.advanceTimersByTimeAsync(0)
    })

    it('surfaces a transport failure through an explicit flush()', async () => {
      // flush() is the caller asking to be told, so it propagates — matching
      // how the logs and metrics pipelines behave.
      const instance = createMockInstance({
        _sendTracesBatch: vi.fn(() => Promise.reject(new Error('transport exploded'))),
      })
      const traces = createTraces({ maxExportBatchSize: 100 }, instance)
      traces.startSpan('a').end()

      await expect(traces.flush()).rejects.toThrow('transport exploded')
    })
  })

  describe('poison attributes', () => {
    it('encodes a circular attribute instead of blowing the stack', async () => {
      const traces = createTraces()
      const cyclic: any = { name: 'order' }
      cyclic.self = cyclic

      traces.startSpan('checkout', { attributes: { payload: cyclic } }).end()
      await traces.flush()

      expect(sentSpans()).toHaveLength(1)
      expect(JSON.stringify(sentPayloads()[0])).toContain('[Circular]')
    })

    it('treats a repeated sibling reference as duplication, not a cycle', async () => {
      const traces = createTraces()
      const shared = { id: 1 }

      traces.startSpan('checkout', { attributes: { a: shared, b: shared } as any }).end()
      await traces.flush()

      expect(JSON.stringify(sentPayloads()[0])).not.toContain('[Circular]')
    })

    it('keeps a span whose attribute getter throws, marking only that key', async () => {
      // The shared encoder contains a throwing getter at the key it belongs to,
      // so the span keeps its name, timing and every other attribute instead of
      // being dropped whole.
      const traces = createTraces({ maxExportBatchSize: 1 })
      const exploding = {
        ok: 1,
        get boom() {
          throw new Error('getter exploded')
        },
      }

      traces.startSpan('poison', { attributes: { payload: exploding as any } }).end()
      traces.startSpan('healthy').end()
      await traces.flush()

      expect(sentSpans().map((s) => s.name)).toEqual(['poison', 'healthy'])
      expect(JSON.stringify(sentPayloads()[0])).toContain('[Unserializable]')
      expect(JSON.stringify(sentPayloads()[0])).toContain('"intValue":"1"')
    })

    it('keeps a span whose top-level attribute getter throws, marking only that key', async () => {
      const traces = createTraces({ maxExportBatchSize: 1 })
      const attributes: any = { ok: 1 }
      Object.defineProperty(attributes, 'boom', {
        enumerable: true,
        get() {
          throw new Error('getter exploded')
        },
      })

      expect(() => traces.startSpan('poison', { attributes }).end()).not.toThrow()
      await traces.flush()

      expect(sentSpans().map((s) => s.name)).toEqual(['poison'])
      expect(JSON.stringify(sentPayloads()[0])).toContain('[Unserializable]')
      expect(JSON.stringify(sentPayloads()[0])).toContain('"intValue":"1"')
    })
  })

  describe('consent withdrawn after a span is queued', () => {
    it('does not export spans queued before optOut()', async () => {
      const instance = createMockInstance()
      const traces = createTraces({}, instance)
      context = { distinctId: 'alice', sessionId: 'session-1' }
      traces.startSpan('checkout').end()

      instance.optedOut = true
      await traces.flush()

      expect(instance._sendTracesBatch).not.toHaveBeenCalled()
    })

    it('does not export spans queued before the client is disabled', async () => {
      const instance = createMockInstance()
      const traces = createTraces({}, instance)
      traces.startSpan('checkout').end()

      instance.isDisabled = true
      await traces.flush()

      expect(instance._sendTracesBatch).not.toHaveBeenCalled()
    })

    it('counts spans discarded from the queue when consent is withdrawn', async () => {
      const instance = createMockInstance()
      const traces = createTraces({}, instance)
      traces.startSpan('a').end()
      traces.startSpan('b').end()

      instance.optedOut = true
      await traces.flush()

      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('2 span(s)'))
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('the user has opted out'))
    })

    it('stops draining a backlog when optOut() lands while a batch is in flight', async () => {
      const instance = createMockInstance()
      instance._sendTracesBatch = vi.fn(() =>
        Promise.resolve({ kind: 'retry-later' as const, error: new Error('down') })
      )
      const traces = createTraces({ maxExportBatchSize: 2 }, instance)
      context = { distinctId: 'alice', sessionId: 'session-1' }
      for (let i = 0; i < 6; i++) {
        traces.startSpan(`span-${i}`).end()
        await flushMicrotasks()
      }
      expect(instance._sendTracesBatch).toHaveBeenCalledTimes(1)

      instance._sendTracesBatch.mockImplementation(() =>
        Promise.resolve().then(() => {
          instance.optedOut = true
          return { kind: 'ok' as const }
        })
      )
      await traces.flush()

      expect(instance._sendTracesBatch).toHaveBeenCalledTimes(2)
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('4 span(s)'))
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('the user has opted out'))
    })

    it('stops draining a backlog when the client is disabled while a batch is in flight', async () => {
      const instance = createMockInstance()
      instance._sendTracesBatch = vi.fn(() =>
        Promise.resolve({ kind: 'retry-later' as const, error: new Error('down') })
      )
      const traces = createTraces({ maxExportBatchSize: 2 }, instance)
      for (let i = 0; i < 6; i++) {
        traces.startSpan(`span-${i}`).end()
        await flushMicrotasks()
      }

      instance._sendTracesBatch.mockImplementation(() =>
        Promise.resolve().then(() => {
          instance.isDisabled = true
          return { kind: 'ok' as const }
        })
      )
      await traces.flush()

      expect(instance._sendTracesBatch).toHaveBeenCalledTimes(2)
    })
  })

  describe('flush backoff', () => {
    it('resumes the depth trigger after a non-retriable drop clears the backlog', async () => {
      // A 503 burst raises the consecutive-failure count, which disables the
      // depth trigger. Dropping the poison batch is progress, so the count has to
      // clear with it or the queue stays on the slow timer while the endpoint is
      // healthy.
      mockInstance._sendTracesBatch
        .mockResolvedValueOnce({ kind: 'retry-later', error: new Error('503') })
        .mockResolvedValueOnce({ kind: 'fatal', error: new Error('400') })
        .mockResolvedValue({ kind: 'ok' })

      const traces = createTraces({ maxExportBatchSize: 1, flushIntervalMs: 10_000 })
      traces.startSpan('poison').end()
      await flushMicrotasks()
      await traces.flush()
      mockInstance._sendTracesBatch.mockClear()

      // Depth trigger only fires again if the failure count was cleared.
      traces.startSpan('after').end()
      await flushMicrotasks()

      expect(mockInstance._sendTracesBatch).toHaveBeenCalled()
    })

    it('resumes the depth trigger after a too-large single-span drop', async () => {
      mockInstance._sendTracesBatch
        .mockResolvedValueOnce({ kind: 'retry-later', error: new Error('503') })
        .mockResolvedValueOnce({ kind: 'too-large' })
        .mockResolvedValue({ kind: 'ok' })

      const traces = createTraces({ maxExportBatchSize: 1, flushIntervalMs: 10_000 })
      traces.startSpan('huge').end()
      await flushMicrotasks()
      await traces.flush()
      mockInstance._sendTracesBatch.mockClear()

      traces.startSpan('after').end()
      await flushMicrotasks()

      expect(mockInstance._sendTracesBatch).toHaveBeenCalled()
    })
  })

  describe('drop accounting', () => {
    it('still warns about queue-full drops while the endpoint is failing', async () => {
      mockInstance._sendTracesBatch.mockResolvedValue({ kind: 'retry-later', error: new Error('down') })
      const traces = createTraces({ maxExportBatchSize: 2, maxQueueSize: 2 })
      for (let i = 0; i < 10; i++) {
        traces.startSpan(`span-${i}`).end()
        await flushMicrotasks()
      }

      const warnings = logger.warn.mock.calls.map((call: any[]) => call[0])
      expect(warnings.join(' ')).toContain('queue is full')
    })

    it('rate-limits the warning instead of one per dropped span', async () => {
      mockInstance._sendTracesBatch.mockResolvedValue({ kind: 'retry-later', error: new Error('down') })
      const traces = createTraces({ maxExportBatchSize: 2, maxQueueSize: 2, flushIntervalMs: 10_000 })
      for (let i = 0; i < 30; i++) {
        traces.startSpan(`span-${i}`).end()
        await flushMicrotasks()
      }

      expect(logger.warn.mock.calls.length).toBeLessThanOrEqual(2)
    })

    it('surfaces queue-full drops even when every flush pass exits early', async () => {
      // The retriable branch returns before the drain loop ends, so only the
      // pass-level `finally` can emit this warning.
      mockInstance._sendTracesBatch.mockResolvedValue({ kind: 'retry-later', error: new Error('down') })
      const traces = createTraces({ maxExportBatchSize: 2, maxQueueSize: 2, flushIntervalMs: 1000 })
      traces.startSpan('queued-a').end()
      traces.startSpan('queued-b').end()
      await flushMicrotasks()

      // The first drop opens the rate-limit window itself.
      traces.startSpan('dropped-first').end()
      await flushMicrotasks()
      logger.warn.mockClear()

      // The second lands inside that window, so `_recordDrop` stays quiet and
      // only the flush pass's own `finally` can report it.
      traces.startSpan('dropped-second').end()
      await flushMicrotasks()
      expect(logger.warn).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(1000)

      expect(logger.warn.mock.calls.map((call: any[]) => call[0]).join(' ')).toContain('queue is full')
    })

    it('warns again once the flush interval has passed', async () => {
      mockInstance._sendTracesBatch.mockResolvedValue({ kind: 'retry-later', error: new Error('down') })
      const traces = createTraces({ maxExportBatchSize: 2, maxQueueSize: 2, flushIntervalMs: 1000 })
      for (let i = 0; i < 4; i++) {
        traces.startSpan(`first-${i}`).end()
        await flushMicrotasks()
      }
      const afterFirstWindow = logger.warn.mock.calls.length

      await vi.advanceTimersByTimeAsync(1000)
      traces.startSpan('later').end()
      await flushMicrotasks()

      expect(afterFirstWindow).toBe(1)
      expect(logger.warn.mock.calls.length).toBeGreaterThan(afterFirstWindow)
    })

    it('warns once per flush with the total, not the first drop', async () => {
      mockInstance._sendTracesBatch.mockResolvedValue({ kind: 'fatal', error: new Error('bad key') })
      const traces = createTraces({ maxExportBatchSize: 5, maxQueueSize: 5 })
      traces.startSpan('a').end()
      traces.startSpan('b').end()
      traces.startSpan('c').end()
      await traces.flush()

      const warnings = logger.warn.mock.calls.map((call: any[]) => call[0])
      expect(warnings).toHaveLength(1)
      expect(warnings[0]).toContain('3 span(s)')
      expect(warnings[0]).toContain('rejected the batch')
    })
  })

  describe('hostile input', () => {
    it('still exports when a resourceAttributes accessor throws', async () => {
      const hostile: Record<string, unknown> = {}
      Object.defineProperty(hostile, 'host.name', {
        enumerable: true,
        get() {
          throw new Error('accessor exploded')
        },
      })
      // This runs before the flush pass's own error handling, so an unguarded
      // read would rethrow on every flush and export nothing, ever.
      const traces = createTraces({ resourceAttributes: hostile as never })
      traces.startSpan('checkout').end()
      await traces.flush()

      expect(sentSpans().map((span) => span.name)).toEqual(['checkout'])
    })

    it('bounds a long resource attribute value', async () => {
      // Resource attributes are caller-supplied like span attributes, and they
      // ride on every batch rather than on one span.
      const traces = createTraces({
        maxAttributeValueLength: 4,
        resourceAttributes: { 'host.name': 'abcdefgh' } as never,
      })
      traces.startSpan('checkout').end()
      await traces.flush()

      const resource = sentPayloads()[0].resourceSpans[0].resource!.attributes
      expect(resource.find((attribute) => attribute.key === 'host.name')?.value).toEqual({ stringValue: 'abcd' })
    })

    it('sends service.name when a resource attribute exhausts the encoder budget', async () => {
      const traces = createTraces({
        serviceName: 'checkout-api',
        resourceAttributes: { payload: Array.from({ length: 10 }, () => Array(1000).fill(1)) } as never,
      })
      traces.startSpan('checkout').end()
      await traces.flush()

      const resource = sentPayloads()[0].resourceSpans[0].resource!.attributes
      expect(resource).toContainEqual({ key: 'service.name', value: { stringValue: 'checkout-api' } })
      expect(resource.map((attribute) => attribute.key)).toEqual(
        expect.arrayContaining(['telemetry.sdk.name', 'telemetry.sdk.version'])
      )
    })

    it('does not throw on a Date-like object with no Date slot', () => {
      const traces = createTraces()
      const fakeDate = Object.create(Date.prototype)

      expect(() => traces.startSpan('checkout', { startTime: fakeDate }).end(fakeDate)).not.toThrow()
    })

    it('does not throw when the parent has a throwing accessor', () => {
      const traces = createTraces()
      const hostile = {
        get traceparent() {
          throw new Error('accessor exploded')
        },
      }

      expect(() => traces.startSpan('checkout', { parent: hostile as any })).not.toThrow()
    })
  })

  describe('background flush triggers', () => {
    it('runs one background drain at a time while the queue stays saturated', async () => {
      const traces = createTraces({ maxExportBatchSize: 8, maxQueueSize: 64 })
      let live = 0
      let peak = 0
      const drain = traces.flush.bind(traces)
      vi.spyOn(traces, 'flush').mockImplementation(() => {
        live++
        peak = Math.max(peak, live)
        return drain().finally(() => {
          live--
        })
      })

      for (let i = 0; i < 500; i++) {
        traces.startSpan(`span-${i}`).end()
        if (i % 50 === 0) {
          await flushMicrotasks()
        }
      }

      // A drain per span end would stack a loop per span, each retaining frames.
      expect(peak).toBeLessThanOrEqual(2)
    })
  })

  describe('background flush re-arming', () => {
    it('leaves a timer behind for a span that ends as a drain finishes', async () => {
      const traces = createTraces({ maxExportBatchSize: 1, flushIntervalMs: 5000 })
      traces.startSpan('a').end()
      // Four microtasks in: the drain has returned but its finally has not run,
      // so the dedupe guard is still set and the queue was empty when it armed.
      let chain: Promise<void> = Promise.resolve()
      for (let hop = 0; hop < 4; hop++) {
        chain = chain.then(() => undefined)
      }
      await chain.then(() => {
        traces.startSpan('b').end()
      })
      await flushMicrotasks()
      await vi.advanceTimersByTimeAsync(5000)

      expect(sentSpans().map((span) => span.name)).toEqual(['a', 'b'])
    })
  })

  describe('retry backoff', () => {
    it('caps the retry delay while the endpoint keeps failing', async () => {
      mockInstance._sendTracesBatch.mockResolvedValue({ kind: 'retry-later', error: new Error('down') })
      const traces = createTraces({ flushIntervalMs: 1000, maxExportBatchSize: 1 })
      traces.startSpan('a').end()

      const delays: number[] = []
      // Seven retries: the eighth spends the batch's retry budget and drops it.
      for (let attempt = 0; attempt < 7; attempt++) {
        const before = mockInstance._sendTracesBatch.mock.calls.length
        let waited = 0
        while (mockInstance._sendTracesBatch.mock.calls.length === before && waited < 120_000) {
          await vi.advanceTimersByTimeAsync(1000)
          waited += 1000
        }
        delays.push(waited)
      }

      expect(Math.max(...delays)).toBeLessThanOrEqual(30_000)
      expect(delays.slice(-2)).toEqual([30_000, 30_000])
    })
  })

  describe('retry budget', () => {
    it('drops a batch the endpoint keeps refusing and moves to the next one', async () => {
      mockInstance._sendTracesBatch.mockResolvedValue({ kind: 'retry-later', error: new Error('down') })
      const traces = createTraces({ flushIntervalMs: 1000, maxExportBatchSize: 1 })
      traces.startSpan('stuck').end()
      traces.startSpan('fresher').end()

      // Eight retriable failures spend the head batch's budget.
      for (let attempt = 0; attempt < 12; attempt++) {
        await vi.advanceTimersByTimeAsync(30_000)
      }

      const attempted = mockInstance._sendTracesBatch.mock.calls.flatMap((call: any[]) =>
        call[0].resourceSpans[0].scopeSpans[0].spans.map((span: OtlpSpan) => span.name)
      )
      // The stuck span is given up on, and the one behind it gets its turn.
      expect(attempted).toContain('fresher')
      expect(logger.warn.mock.calls.map((call: any[]) => call[0]).join(' ')).toContain('8 times in a row')
    })

    it('does not charge fresh spans to a budget they never spent', async () => {
      mockInstance._sendTracesBatch.mockResolvedValue({ kind: 'retry-later', error: new Error('down') })
      const traces = createTraces({ flushIntervalMs: 1000, maxExportBatchSize: 512, maxQueueSize: 2048 })
      traces.startSpan('old').end()
      while (mockInstance._sendTracesBatch.mock.calls.length < 7) {
        await vi.advanceTimersByTimeAsync(30_000)
      }
      for (let i = 0; i < 20; i++) {
        traces.startSpan(`fresh-${i}`).end()
      }
      await vi.advanceTimersByTimeAsync(30_000)

      const eighth = mockInstance._sendTracesBatch.mock.calls[7][0] as OtlpTracesPayload
      // The head cannot grow to sweep in spans that have never been retried.
      expect(eighth.resourceSpans[0].scopeSpans[0].spans.map((span) => span.name)).toEqual(['old'])
    })

    it('gives the halved batch its own budget after a 413', async () => {
      let attempt = 0
      const attempted: string[][] = []
      mockInstance._sendTracesBatch.mockImplementation(async (payload: OtlpTracesPayload) => {
        attempted.push(payload.resourceSpans[0].scopeSpans[0].spans.map((span) => span.name))
        attempt++
        if (attempt <= 7) {
          return { kind: 'retry-later', error: new Error('down') }
        }
        // The 413 replaces the head batch, so its failure count must not carry over.
        return attempt === 8 ? { kind: 'too-large' } : { kind: 'retry-later', error: new Error('down') }
      })
      const traces = createTraces({ flushIntervalMs: 1000, maxExportBatchSize: 4, maxQueueSize: 32 })
      for (let i = 0; i < 8; i++) {
        traces.startSpan(`s${i}`).end()
      }
      for (let tick = 0; tick < 6; tick++) {
        await vi.advanceTimersByTimeAsync(30_000)
      }

      const halved = attempted.filter((names) => names.join() === 's0,s1')
      expect(halved.length).toBeGreaterThan(1)
      expect(logger.warn).not.toHaveBeenCalled()
    })

    it('gives a later batch its full budget after a success', async () => {
      let attempt = 0
      // Four failures, a success, then four more: seven consecutive failures
      // would spend the budget, but the success in between must reset it.
      const succeedsOn = [5, 10]
      mockInstance._sendTracesBatch.mockImplementation(async () => {
        attempt++
        return succeedsOn.includes(attempt) ? { kind: 'ok' } : { kind: 'retry-later', error: new Error('blip') }
      })
      const traces = createTraces({ flushIntervalMs: 1000, maxExportBatchSize: 1 })
      traces.startSpan('a').end()
      traces.startSpan('b').end()
      for (let tick = 0; tick < 12; tick++) {
        await vi.advanceTimersByTimeAsync(30_000)
      }

      expect([...new Set(sentSpans().map((span) => span.name))]).toEqual(['a', 'b'])
      expect(logger.warn).not.toHaveBeenCalled()
    })
  })

  describe('drain progress', () => {
    it('drains a span that arrives while a send is in flight', async () => {
      // Queue length can't measure progress: one span out and one in leaves it
      // unchanged, which would read as "no progress" and strand the new span —
      // and shutdown() then discards it.
      let onSend = (): void => {}
      const instance = createMockInstance({
        _sendTracesBatch: vi.fn(() => {
          onSend()
          onSend = (): void => {}
          return Promise.resolve({ kind: 'ok' as const })
        }),
      })
      const traces = createTraces({ maxExportBatchSize: 10 }, instance)
      onSend = (): void => traces.startSpan('arrived-mid-flight').end()

      traces.startSpan('first').end()
      await traces.flush()

      expect(sentSpans(instance).map((s) => s.name)).toEqual(['first', 'arrived-mid-flight'])
    })

    it('terminates rather than spinning when a batch size of zero slips through', async () => {
      // Core must not depend on every host clamping its config.
      const traces = createTraces({ maxExportBatchSize: 0 })
      traces.startSpan('a').end()

      await traces.flush()

      expect(sentSpans()).toHaveLength(1)
    })
  })

  describe('Retry-After', () => {
    it('waits at least as long as the endpoint asked', async () => {
      mockInstance._sendTracesBatch.mockResolvedValue({
        kind: 'retry-later',
        error: new Error('throttled'),
        retryAfterMs: 90_000,
      })
      const traces = createTraces({ flushIntervalMs: 1000, maxExportBatchSize: 1 })
      traces.startSpan('held').end()

      // One attempt, then a wait longer than the 30s exponential cap would give.
      while (mockInstance._sendTracesBatch.mock.calls.length < 1) {
        await vi.advanceTimersByTimeAsync(1000)
      }
      await vi.advanceTimersByTimeAsync(60_000)
      expect(mockInstance._sendTracesBatch).toHaveBeenCalledTimes(1)

      await vi.advanceTimersByTimeAsync(31_000)
      expect(mockInstance._sendTracesBatch).toHaveBeenCalledTimes(2)
    })

    it('keeps its own backoff when the endpoint asks for less', async () => {
      mockInstance._sendTracesBatch.mockResolvedValue({
        kind: 'retry-later',
        error: new Error('down'),
        retryAfterMs: 10,
      })
      const traces = createTraces({ flushIntervalMs: 5000, maxExportBatchSize: 1 })
      traces.startSpan('held').end()

      while (mockInstance._sendTracesBatch.mock.calls.length < 1) {
        await vi.advanceTimersByTimeAsync(1000)
      }
      // A 10ms Retry-After must not turn the retry loop into a hot loop: the
      // next attempt still waits out the queue's own backoff, not 10ms.
      await vi.advanceTimersByTimeAsync(1000)
      expect(mockInstance._sendTracesBatch).toHaveBeenCalledTimes(1)

      await vi.advanceTimersByTimeAsync(5000)
      expect(mockInstance._sendTracesBatch).toHaveBeenCalledTimes(2)
    })

    it('waits out Retry-After even when a span ends mid-flush', async () => {
      // The span that ends while the send is in flight arms a timer at the plain
      // interval; the 429 then asks for far longer. The earlier timer must not
      // fire first, or the SDK sends inside the window it was told to skip.
      mockInstance._sendTracesBatch.mockImplementation(() => {
        traces.startSpan('arrived mid-flush').end()
        return Promise.resolve({ kind: 'retry-later', error: new Error('429'), retryAfterMs: 300_000 })
      })
      const traces = createTraces({ flushIntervalMs: 1000 })
      traces.startSpan('first').end()

      await vi.advanceTimersByTimeAsync(1000)
      expect(mockInstance._sendTracesBatch).toHaveBeenCalledTimes(1)

      await vi.advanceTimersByTimeAsync(10_000)
      expect(mockInstance._sendTracesBatch).toHaveBeenCalledTimes(1)
    })

    it('clears Retry-After on an outcome that is not a retry', async () => {
      // Only a retriable outcome carries a wait. A stale one left set here would
      // pin every later flush at the server's old window.
      const outcomes: SendTracesBatchOutcome[] = [
        { kind: 'retry-later', error: new Error('throttled'), retryAfterMs: 300_000 },
        { kind: 'fatal', error: new Error('400') },
      ]
      mockInstance._sendTracesBatch.mockImplementation(() => Promise.resolve(outcomes.shift() ?? { kind: 'ok' }))
      const traces = createTraces({ flushIntervalMs: 1000, maxExportBatchSize: 1 })
      traces.startSpan('first').end()

      await vi.advanceTimersByTimeAsync(1000)
      expect(mockInstance._sendTracesBatch).toHaveBeenCalledTimes(1)

      // The wait elapses, the retry lands a 400, and that ends the wait.
      await vi.advanceTimersByTimeAsync(300_000)
      expect(mockInstance._sendTracesBatch).toHaveBeenCalledTimes(2)

      traces.startSpan('second').end()
      await vi.advanceTimersByTimeAsync(1000)
      expect(mockInstance._sendTracesBatch).toHaveBeenCalledTimes(3)
    })

    it('stops honouring a stale Retry-After after a success', async () => {
      let attempt = 0
      mockInstance._sendTracesBatch.mockImplementation(() => {
        attempt++
        return Promise.resolve(
          attempt === 1 ? { kind: 'retry-later', error: new Error('throttled'), retryAfterMs: 120_000 } : { kind: 'ok' }
        )
      })
      const traces = createTraces({ flushIntervalMs: 1000, maxExportBatchSize: 1 })
      traces.startSpan('first').end()
      await vi.advanceTimersByTimeAsync(200_000)

      traces.startSpan('second').end()
      await traces.flush()
      expect(sentSpans().map((s) => s.name)).toContain('second')

      // The wait is gone, so a later failure falls back to the plain interval.
      mockInstance._sendTracesBatch.mockResolvedValue({ kind: 'retry-later', error: new Error('down') })
      traces.startSpan('third').end()
      const before = mockInstance._sendTracesBatch.mock.calls.length
      await vi.advanceTimersByTimeAsync(2000)
      expect(mockInstance._sendTracesBatch.mock.calls.length).toBeGreaterThan(before)
    })

    it('still drains on an explicit flush inside the window', async () => {
      // An explicit flush is a lifecycle or teardown boundary with no later
      // attempt — on a serverless host the retry timer is unref'd and dies with
      // the isolate — so the window must not turn it into a no-op.
      const outcomes: SendTracesBatchOutcome[] = [
        { kind: 'retry-later', error: new Error('throttled'), retryAfterMs: 300_000 },
      ]
      mockInstance._sendTracesBatch.mockImplementation(() => Promise.resolve(outcomes.shift() ?? { kind: 'ok' }))
      const traces = createTraces({ flushIntervalMs: 10_000 })
      traces.startSpan('first').end()

      await traces.flush()
      expect(mockInstance._sendTracesBatch).toHaveBeenCalledTimes(1)

      // The endpoint has recovered, and the caller asked explicitly.
      await traces.flush()
      expect(mockInstance._sendTracesBatch).toHaveBeenCalledTimes(2)
      expect(sentSpans().map((s) => s.name)).toContain('first')
    })

    it('does not spend the head batch retry budget inside the window', async () => {
      // The batch is dropped after MAX_RETRIES_PER_BATCH consecutive failures.
      // At a host's flush cadence that budget would burn out long before the
      // window the endpoint asked for, losing the spans with it.
      mockInstance._sendTracesBatch.mockResolvedValue({
        kind: 'retry-later',
        error: new Error('throttled'),
        retryAfterMs: 300_000,
      })
      const traces = createTraces({ flushIntervalMs: 10_000 })
      traces.startSpan('first').end()

      for (let i = 0; i < 12; i++) {
        await traces.flush()
        await vi.advanceTimersByTimeAsync(10_000)
      }

      expect(logger.warn).not.toHaveBeenCalledWith(expect.stringContaining('Dropping'))
      expect(mockInstance._sendTracesBatch.mock.calls.length).toBeGreaterThan(1)

      // The budget is deferred, not disabled. Once the window elapses the batch
      // must retire — a deadline that slid forward on each refusal would keep
      // the window open forever and strand everything behind the head batch.
      for (let i = 0; i < 12; i++) {
        await vi.advanceTimersByTimeAsync(310_000)
        await traces.flush()
      }
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('failed 8 times in a row'))
    })

    it('does not charge the head batch for sends cancelled locally', async () => {
      mockInstance._sendTracesBatch.mockResolvedValue({
        kind: 'retry-later',
        error: new Error('cancelled'),
        cancelled: true,
      })
      const traces = createTraces({ flushIntervalMs: 1000 })
      traces.startSpan('first').end()

      for (let i = 0; i < 12; i++) {
        await traces.flush()
        await vi.advanceTimersByTimeAsync(310_000)
      }

      expect(logger.warn).not.toHaveBeenCalledWith(expect.stringContaining('times in a row'))
      expect((traces as any)._queue).toHaveLength(1)
    })

    it('charges the budget for a timer-path failure after the wait was served out', async () => {
      // The exemption is narrow: an attempt made *early*, inside a window that
      // has not elapsed. A retry the timer fired at the deadline has served the
      // wait, so it must count — otherwise the budget never advances and a
      // permanently refused head batch pins everything behind it.
      mockInstance._sendTracesBatch.mockResolvedValue({
        kind: 'retry-later',
        error: new Error('429'),
        retryAfterMs: 60_000,
      })
      const traces = createTraces({ flushIntervalMs: 1000 })
      traces.startSpan('first').end()

      for (let i = 0; i < 12; i++) {
        await vi.advanceTimersByTimeAsync(61_000)
      }

      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('failed 8 times in a row'))
    })

    it('does not let a host out-pacing the window stall the retry budget', async () => {
      // flush() more often than the window is long. Each refusal slides the
      // deadline, up to five minutes from where the window was installed; the
      // in-window sends are uncharged, so each window costs one charge and eight
      // of them retire the head batch rather than letting it hold the queue.
      mockInstance._sendTracesBatch.mockResolvedValue({
        kind: 'retry-later',
        error: new Error('429'),
        retryAfterMs: 30_000,
      })
      const traces = createTraces({ flushIntervalMs: 10_000, maxQueueSize: 5, maxExportBatchSize: 2 })

      for (let i = 0; i < 500; i++) {
        traces.startSpan(`span-${i}`).end()
        await traces.flush()
        await vi.advanceTimersByTimeAsync(5_000)
      }

      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('failed 8 times in a row'))
    })

    it('still charges the retry budget for failures outside any window', async () => {
      // The budget must keep working when the endpoint names no wait, or a
      // permanently failing head batch pins the queue forever. It takes the
      // eight backoff windows the timer would have waited — roughly three
      // minutes at this interval — however often the caller drains in between.
      mockInstance._sendTracesBatch.mockResolvedValue({ kind: 'retry-later', error: new Error('503') })
      const traces = createTraces({ flushIntervalMs: 10_000 })
      traces.startSpan('first').end()

      for (let i = 0; i < 25; i++) {
        await traces.flush()
        await vi.advanceTimersByTimeAsync(10_000)
      }

      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('Dropping'))
    })

    it('does not spend the retry budget on a caller draining faster than the backoff', async () => {
      // A serverless host calls `flush()` per invocation. Charging every refusal
      // retired the batch in eight calls and no elapsed time at all, so a blip
      // the timer would have ridden out cost the spans instead of a request.
      mockInstance._sendTracesBatch.mockResolvedValue({ kind: 'retry-later', error: new Error('503') })
      const traces = createTraces({ flushIntervalMs: 10_000 })
      traces.startSpan('first').end()

      for (let i = 0; i < 20; i++) {
        await traces.flush()
      }

      expect((traces as any)._queue).toHaveLength(1)
      expect(logger.warn).not.toHaveBeenCalledWith(expect.stringContaining('Dropping'))
    })

    it('does not charge a caller-driven flush inside a window a later refusal extended', async () => {
      // The charge point is set from the window as it stood at the first
      // refusal. An in-window refusal then extends the window past it, and a
      // flush between the two deadlines is still inside the endpoint's wait.
      mockInstance._sendTracesBatch.mockResolvedValue({
        kind: 'retry-later',
        error: new Error('429'),
        retryAfterMs: 60_000,
      })
      const traces = createTraces({ flushIntervalMs: 10_000 })
      traces.startSpan('first').end()

      await traces.flush()
      expect((traces as any)._headBatchFailures).toBe(1)

      await vi.advanceTimersByTimeAsync(50_000)
      await traces.flush()
      await vi.advanceTimersByTimeAsync(10_000)
      const sends = mockInstance._sendTracesBatch.mock.calls.length
      await traces.flush()

      expect(mockInstance._sendTracesBatch.mock.calls.length).toBe(sends + 1)
      expect((traces as any)._headBatchFailures).toBe(1)
    })

    it('charges once per window however many attempts share it', async () => {
      mockInstance._sendTracesBatch.mockResolvedValue({ kind: 'retry-later', error: new Error('503') })
      const traces = createTraces({ flushIntervalMs: 10_000 })
      traces.startSpan('first').end()

      await traces.flush()
      expect((traces as any)._headBatchFailures).toBe(1)

      await traces.flush()
      await traces.flush()
      expect((traces as any)._headBatchFailures).toBe(1)

      await vi.advanceTimersByTimeAsync(30_000)
      await traces.flush()
      expect((traces as any)._headBatchFailures).toBe(2)
    })

    it('gives a fresh batch a fresh budget after an opt-out cleared the queue', async () => {
      // The head batch leaves with the queue, so its budget must leave too:
      // otherwise the next batch inherits a spent retry count and a charge
      // deadline still in the future, and its first refusal goes uncharged.
      mockInstance._sendTracesBatch.mockResolvedValue({ kind: 'retry-later', error: new Error('503') })
      const traces = createTraces({ flushIntervalMs: 10_000, maxExportBatchSize: 1 })
      traces.startSpan('before').end()
      await traces.flush()
      expect((traces as any)._headBatchFailures).toBe(1)

      mockInstance.optedOut = true
      await traces.flush()

      // Asserted here rather than through a later refusal: the charge deadline
      // the first failure installed is still in the future either way, so the
      // next refusal is uncharged and the count reads 1 with or without the reset.
      expect((traces as any)._headBatchFailures).toBe(0)
      expect((traces as any)._headBatchChargeableAt).toBe(0)
    })

    it('gives a fresh batch a fresh window after the head is retired', async () => {
      // The deadline belongs to the batch, not the queue: a new head must be
      // chargeable straight away or it inherits the last one's served wait.
      mockInstance._sendTracesBatch.mockResolvedValue({ kind: 'fatal', error: new Error('400') })
      const traces = createTraces({ flushIntervalMs: 10_000, maxExportBatchSize: 1 })
      traces.startSpan('first').end()
      await traces.flush()

      mockInstance._sendTracesBatch.mockResolvedValue({ kind: 'retry-later', error: new Error('503') })
      traces.startSpan('second').end()
      await traces.flush()

      expect((traces as any)._headBatchFailures).toBe(1)
    })

    it('does not let a backward clock step hold the retry budget open', async () => {
      // The deadline is wall clock. An NTP correction or a resumed VM would
      // otherwise keep the window "open" for the size of the step — and with
      // in-window refusals uncharged, the head batch would never retire.
      mockInstance._sendTracesBatch.mockResolvedValue({
        kind: 'retry-later',
        error: new Error('429'),
        retryAfterMs: 60_000,
      })
      const traces = createTraces({ flushIntervalMs: 1000 })
      traces.startSpan('first').end()
      await traces.flush()

      // Step the clock back an hour and let simulated time run from there.
      vi.setSystemTime(Date.now() - 3_600_000)

      // Asserted on the queue, not the drop warning: `_recordDrop` paces that
      // warning off the same clock and would suppress it here.
      for (let i = 0; i < 12; i++) {
        await traces.flush()
        await vi.advanceTimersByTimeAsync(61_000)
      }
      expect((traces as any)._queue).toHaveLength(0)
    })

    it('keeps the Retry-After window when a batch is refused for size', async () => {
      // `too-large` is a verdict on the body's size — the SDK's own or a 413 —
      // so it says nothing about the endpoint's rate limit and must not end the
      // wait.
      let first = true
      mockInstance._sendTracesBatch.mockImplementation(() => {
        const outcome: SendTracesBatchOutcome = first
          ? { kind: 'retry-later', error: new Error('429'), retryAfterMs: 300_000 }
          : { kind: 'too-large' }
        first = false
        return Promise.resolve(outcome)
      })
      const traces = createTraces({ flushIntervalMs: 1000, maxExportBatchSize: 1 })
      traces.startSpan('first').end()
      await vi.advanceTimersByTimeAsync(1000)
      expect(mockInstance._sendTracesBatch).toHaveBeenCalledTimes(1)

      // Batches of one the endpoint cannot accept: the spans are dropped.
      traces.startSpan('second').end()
      await traces.flush()
      const sends = mockInstance._sendTracesBatch.mock.calls.length

      traces.startSpan('third').end()
      await vi.advanceTimersByTimeAsync(10_000)
      expect(mockInstance._sendTracesBatch).toHaveBeenCalledTimes(sends)
    })

    it('stops the drain when it retires a batch inside the window', async () => {
      // Retiring the head batch clears the failure counters, so the drain would
      // otherwise carry straight on to the next batch — inside the wait the very
      // refusal that retired it had just installed. One extra send still lands at
      // that instant: `flush()`'s outer loop is deliberately not window-aware.
      const sentAt: number[] = []
      mockInstance._sendTracesBatch.mockImplementation(() => {
        sentAt.push(Date.now())
        return Promise.resolve({ kind: 'retry-later', error: new Error('429'), retryAfterMs: 60_000 })
      })
      const traces = createTraces({ flushIntervalMs: 1000, maxExportBatchSize: 1 })
      for (let i = 0; i < 4; i++) {
        traces.startSpan(`span-${i}`).end()
      }

      // Every attempt lands after the previous window elapsed, so every refusal
      // is charged and the eighth retires the head batch.
      for (let i = 0; i < 12; i++) {
        await vi.advanceTimersByTimeAsync(61_000)
      }

      const perInstant = new Map<number, number>()
      for (const at of sentAt) {
        perInstant.set(at, (perInstant.get(at) ?? 0) + 1)
      }
      expect(Math.max(...perInstant.values())).toBe(2)
    })

    it('does not install a Retry-After that lands after reset', async () => {
      // The generation check must precede the window assignment, or a 429 that
      // settles after teardown pins a wait on the fresh client.
      let settle: ((outcome: SendTracesBatchOutcome) => void) | undefined
      mockInstance._sendTracesBatch.mockImplementation(
        () =>
          new Promise((resolve) => {
            settle = resolve
          })
      )
      const traces = createTraces({ flushIntervalMs: 1000 })
      traces.startSpan('before-reset').end()
      await vi.advanceTimersByTimeAsync(1000)
      expect(mockInstance._sendTracesBatch).toHaveBeenCalledTimes(1)

      traces.reset()
      traces.startSpan('after-reset').end()

      settle?.({ kind: 'retry-later', error: new Error('429'), retryAfterMs: 300_000 })
      await vi.advanceTimersByTimeAsync(0)

      await vi.advanceTimersByTimeAsync(1000)
      expect(mockInstance._sendTracesBatch).toHaveBeenCalledTimes(2)
    })

    it('drops a Retry-After wait on reset', async () => {
      const outcomes: SendTracesBatchOutcome[] = [
        { kind: 'retry-later', error: new Error('throttled'), retryAfterMs: 300_000 },
      ]
      mockInstance._sendTracesBatch.mockImplementation(() => Promise.resolve(outcomes.shift() ?? { kind: 'ok' }))
      const traces = createTraces({ flushIntervalMs: 1000 })
      traces.startSpan('first').end()
      await vi.advanceTimersByTimeAsync(1000)
      expect(mockInstance._sendTracesBatch).toHaveBeenCalledTimes(1)

      traces.reset()
      traces.startSpan('second').end()
      await vi.advanceTimersByTimeAsync(1000)
      expect(mockInstance._sendTracesBatch).toHaveBeenCalledTimes(2)
    })
  })

  describe('live span bounds', () => {
    it('returns an inert handle once maxLiveSpans spans are live', async () => {
      const traces = createTraces({ maxLiveSpans: 2 })

      traces.startSpan('live-a')
      traces.startSpan('live-b')
      const refused = traces.startSpan('refused')
      refused.end()
      await traces.flush()

      expect(sentSpans()).toHaveLength(0)
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('the live-span limit (2) was reached'))
    })

    it('frees the slot when a span ends', async () => {
      const traces = createTraces({ maxLiveSpans: 1 })

      traces.startSpan('first').end()
      traces.startSpan('second').end()
      await traces.flush()

      expect(sentSpans().map((s) => s.name)).toEqual(['first', 'second'])
    })

    it('never exports a span evicted for exceeding maxSpanAgeMs', async () => {
      const traces = createTraces({ maxLiveSpans: 1, maxSpanAgeMs: 60_000 })
      const leaked = traces.startSpan('leaked')

      await vi.advanceTimersByTimeAsync(61_000)
      // Eviction is lazy: the next startSpan at the bound sweeps.
      traces.startSpan('later').end()
      leaked.end()
      await traces.flush()

      expect(sentSpans().map((s) => s.name)).toEqual(['later'])
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('still live after 60000ms'))
    })

    it('exports a long span that ends while under the bound', async () => {
      const traces = createTraces({ maxSpanAgeMs: 60_000 })
      const longRunning = traces.startSpan('batch')

      await vi.advanceTimersByTimeAsync(61_000)
      traces.startSpan('probe').end()
      longRunning.end()
      await traces.flush()

      expect(sentSpans().map((s) => s.name)).toEqual(['probe', 'batch'])
    })

    it('returns the slot on age eviction so a leak cannot disable tracing', async () => {
      const traces = createTraces({ maxLiveSpans: 1, maxSpanAgeMs: 60_000 })
      traces.startSpan('leaked-forever')
      expect(traces.startSpan('refused')).toBe(NOOP_SPAN)

      await vi.advanceTimersByTimeAsync(61_000)
      traces.startSpan('after-the-leak').end()
      await traces.flush()

      expect(sentSpans().map((s) => s.name)).toEqual(['after-the-leak'])
    })

    it('ages from startSpan, not from a caller-supplied startTime', async () => {
      const traces = createTraces({ maxLiveSpans: 1, maxSpanAgeMs: 60_000 })
      // Backdated an hour: aging off the supplied time would evict it at the next sweep.
      const backdated = traces.startSpan('backdated', { startTime: Date.now() - 3_600_000 })

      expect(traces.startSpan('sweep-trigger')).toBe(NOOP_SPAN)
      backdated.end()
      await traces.flush()

      expect(sentSpans().map((s) => s.name)).toEqual(['backdated'])
    })
  })

  describe('reset', () => {
    it('abandons an in-flight pass instead of splicing spans it never sent', async () => {
      let release!: (outcome: SendTracesBatchOutcome) => void
      const instance = createMockInstance({
        _sendTracesBatch: vi.fn(
          () =>
            new Promise<SendTracesBatchOutcome>((resolve) => {
              release = resolve
            })
        ),
      })
      const traces = createTraces({ maxExportBatchSize: 10 }, instance)

      traces.startSpan('sent-a').end()
      traces.startSpan('sent-b').end()
      const inFlight = traces.flush()
      await Promise.resolve()

      // shutdown() lost the race and tore the pipeline down.
      traces.reset()
      traces.startSpan('after-reset').end()

      release({ kind: 'ok' })
      await inFlight

      expect((traces as any)._queue.map((r: any) => r.name)).toEqual(['after-reset'])
    })

    it('clears the queue', async () => {
      const traces = createTraces()
      traces.startSpan('a').end()
      traces.reset()
      await traces.flush()

      expect(mockInstance._sendTracesBatch).not.toHaveBeenCalled()
    })
  })
})
