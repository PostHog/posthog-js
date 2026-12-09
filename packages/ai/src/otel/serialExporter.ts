import type { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'
import type { ReadableSpan } from './types'

const EXPORT_FAILED = 1
// Same as BatchSpanProcessor's default maxQueueSize, so a slow backend can't grow memory without limit.
const MAX_QUEUED_SPANS = 2048

type ExportResultCallback = (result: { code: number; error?: Error }) => void

// BatchSpanProcessor.forceFlush starts every queued batch at once, and the OTLP exporter drops
// exports past 30 in flight. Sending one batch at a time keeps any queue size under that limit.
export class SerialSpanExporter {
  private tail: Promise<void> = Promise.resolve()
  private inFlight = 0
  private queuedSpans = 0

  constructor(private readonly inner: OTLPTraceExporter) {}

  export(spans: ReadableSpan[], resultCallback: ExportResultCallback): void {
    if (this.queuedSpans + spans.length > MAX_QUEUED_SPANS) {
      resultCallback({ code: EXPORT_FAILED, error: new Error('PostHog span export queue is full, dropping spans') })
      return
    }
    this.queuedSpans += spans.length
    const send = (): Promise<void> =>
      new Promise<void>((resolve) => {
        const done = (result: { code: number; error?: Error }): void => {
          this.inFlight--
          this.queuedSpans -= spans.length
          resolve()
          resultCallback(result)
        }
        try {
          this.inner.export(spans, done)
        } catch (error) {
          done({ code: EXPORT_FAILED, error: error as Error })
        }
      })
    // Send right away when idle, so the export runs in the caller's context like a plain exporter.
    this.tail = this.inFlight++ === 0 ? send() : this.tail.then(send)
  }

  async forceFlush(): Promise<void> {
    await this.tail
    await this.inner.forceFlush()
  }

  async shutdown(): Promise<void> {
    await this.tail
    await this.inner.shutdown()
  }
}
