import { SerialSpanExporter } from '../src/otel/serialExporter'

describe('SerialSpanExporter', () => {
  it('rejects exports past the queued span limit while a slow export is in flight', () => {
    const inner = {
      export: vi.fn(),
      forceFlush: vi.fn().mockResolvedValue(undefined),
      shutdown: vi.fn().mockResolvedValue(undefined),
    }
    const exporter = new SerialSpanExporter(inner as any, 2048)
    const batch = Array.from({ length: 10 }, () => ({}) as any)
    const results: { code: number }[] = []

    for (let i = 0; i < 300; i++) {
      exporter.export(batch, (result) => results.push(result))
    }

    expect(results).toHaveLength(96)
    expect(results.every((result) => result.code === 1)).toBe(true)
    expect(inner.export).toHaveBeenCalledTimes(1)
  })

  it('reports a throwing export as failed and still sends the next one', async () => {
    const error = new Error('boom')
    const inner = {
      export: vi
        .fn()
        .mockImplementationOnce(() => {
          throw error
        })
        .mockImplementationOnce((_spans: unknown, callback: (result: { code: number }) => void) =>
          callback({ code: 0 })
        ),
      forceFlush: vi.fn().mockResolvedValue(undefined),
      shutdown: vi.fn().mockResolvedValue(undefined),
    }
    const exporter = new SerialSpanExporter(inner as any, 2048)
    const first = vi.fn()
    const second = vi.fn()

    exporter.export([{} as any], first)
    exporter.export([{} as any], second)
    await exporter.forceFlush()

    expect(first).toHaveBeenCalledWith({ code: 1, error })
    expect(second).toHaveBeenCalledWith({ code: 0 })
    expect(inner.forceFlush).toHaveBeenCalledTimes(1)
  })

  it('fails exports once shutdown starts and shares one shutdown', async () => {
    const pending: Array<(result: { code: number }) => void> = []
    const inner = {
      export: vi.fn((_spans: unknown, callback: (result: { code: number }) => void) => pending.push(callback)),
      forceFlush: vi.fn().mockResolvedValue(undefined),
      shutdown: vi.fn().mockResolvedValue(undefined),
    }
    const exporter = new SerialSpanExporter(inner as any, 2048)
    const first = vi.fn()
    const late = vi.fn()

    exporter.export([{} as any], first)
    const shutdown = exporter.shutdown()
    expect(exporter.shutdown()).toBe(shutdown)
    exporter.export([{} as any], late)

    expect(late).toHaveBeenCalledWith(expect.objectContaining({ code: 1 }))
    pending[0]({ code: 0 })
    await shutdown

    expect(first).toHaveBeenCalledWith({ code: 0 })
    expect(inner.export).toHaveBeenCalledTimes(1)
    expect(inner.shutdown).toHaveBeenCalledTimes(1)
  })

  it('splits a batch into requests that fit the byte budget and reports once', () => {
    const inner = {
      export: vi.fn((_spans: unknown, callback: (result: { code: number }) => void) => callback({ code: 0 })),
      forceFlush: vi.fn().mockResolvedValue(undefined),
      shutdown: vi.fn().mockResolvedValue(undefined),
    }
    const exporter = new SerialSpanExporter(inner as any, 2048)
    const batch = [1, 2, 3].map(
      (i) => ({ name: `s${i}`, attributes: { 'gen_ai.input.messages': 'A'.repeat(1_500_000) } }) as any
    )
    const callback = vi.fn()

    exporter.export(batch, callback)

    expect(inner.export.mock.calls.map((call) => (call[0] as unknown[]).length)).toEqual([2, 1])
    expect(callback).toHaveBeenCalledTimes(1)
    expect(callback).toHaveBeenCalledWith({ code: 0 })
  })

  it('fits spans again with their settled resource before sending', () => {
    const inner = {
      export: vi.fn((_spans: unknown, callback: (result: { code: number }) => void) => callback({ code: 0 })),
      forceFlush: vi.fn().mockResolvedValue(undefined),
      shutdown: vi.fn().mockResolvedValue(undefined),
    }
    const exporter = new SerialSpanExporter(inner as any, 2048)
    const span = {
      name: 'gen_ai.chat',
      attributes: { 'gen_ai.input.messages': 'A'.repeat(3_700_000) },
      events: [],
      resource: { asyncAttributesPending: false, attributes: { 'service.metadata': 'B'.repeat(700_000) } },
      spanContext: () => ({ traceId: 't', spanId: 's', traceFlags: 1 }),
    } as any

    exporter.export([span], vi.fn())

    const sent = (inner.export.mock.calls[0][0] as any[])[0]
    expect(sent.attributes['$ai_content_removal_reason']).toBe('event_too_large')
  })
})
