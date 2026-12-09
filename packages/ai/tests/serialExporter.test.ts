import { SerialSpanExporter } from '../src/otel/serialExporter'

describe('SerialSpanExporter', () => {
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
    const exporter = new SerialSpanExporter(inner as any)
    const first = vi.fn()
    const second = vi.fn()

    exporter.export([], first)
    exporter.export([], second)
    await exporter.forceFlush()

    expect(first).toHaveBeenCalledWith({ code: 1, error })
    expect(second).toHaveBeenCalledWith({ code: 0 })
    expect(inner.forceFlush).toHaveBeenCalledTimes(1)
  })
})
