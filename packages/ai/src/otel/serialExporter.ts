import type { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'
import type { ReadableSpan } from './types'

import { EXPORT_FAILED, exportSequentially, type ExportResultCallback } from './export'
import { fitSpan, packSpans } from './size'

// BatchSpanProcessor.forceFlush starts every queued batch at once, and the OTLP exporter drops
// exports past 30 in flight. Sending one batch at a time keeps any queue size under that limit.
export class SerialSpanExporter {
  private tail: Promise<void> = Promise.resolve()
  private inFlight = 0
  private queuedSpans = 0
  private shutdownPromise?: Promise<void>

  // maxQueuedSpans bounds memory when the backend is slow; it must fit a full flush of the
  // processor's queue on top of a batch already in flight.
  constructor(
    private readonly inner: OTLPTraceExporter,
    private readonly maxQueuedSpans: number
  ) {}

  export(spans: ReadableSpan[], resultCallback: ExportResultCallback): void {
    if (this.shutdownPromise) {
      resultCallback({ code: EXPORT_FAILED, error: new Error('PostHog span exporter is shut down') })
      return
    }
    if (this.queuedSpans + spans.length > this.maxQueuedSpans) {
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
        // A resource's async attributes are settled by now, so spans are fitted again with its real size.
        const fitted = spans.flatMap((span) => fitSpan(span) ?? [])
        exportSequentially(packSpans(fitted), (chunk, chunkDone) => this.inner.export(chunk, chunkDone), done)
      })
    // Send right away when idle, so the export runs in the caller's context like a plain exporter.
    this.tail = this.inFlight++ === 0 ? send() : this.tail.then(send)
  }

  async forceFlush(): Promise<void> {
    await this.tail
    await this.inner.forceFlush()
  }

  shutdown(): Promise<void> {
    this.shutdownPromise ??= this.tail.then(() => this.inner.shutdown())
    return this.shutdownPromise
  }
}
