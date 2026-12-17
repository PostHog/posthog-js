import type { ReadableSpan } from './types'

import { MAX_PENDING_EXPORT_BYTES } from './constants'

/**
 * Admits spans into the export pipeline while the bytes waiting to be exported stay under
 * MAX_PENDING_EXPORT_BYTES. A span is pending from admission until its export settles.
 */
export class PendingExportBudget {
  private queuedSpans = 0
  private pendingBytes = 0
  private warned = false
  private readonly queued = new WeakSet<ReadableSpan>()
  private readonly sizes = new WeakMap<ReadableSpan, number>()

  // maxQueuedSpans must match the batch processor's queue: a span it drops for a full queue never
  // reaches the exporter, so it would never be released here.
  constructor(private readonly maxQueuedSpans: number) {}

  admit(span: ReadableSpan, bytes: number): boolean {
    // A span over the limit on its own still goes out when nothing else waits, stripped by fitSpan.
    const overBytes = this.pendingBytes > 0 && this.pendingBytes + bytes > MAX_PENDING_EXPORT_BYTES
    if (this.queuedSpans >= this.maxQueuedSpans || overBytes) {
      if (!this.warned) {
        this.warned = true
        console.warn(
          `[PostHogSpanProcessor] Dropping AI spans: the spans waiting to be exported reached ${MAX_PENDING_EXPORT_BYTES} bytes or ${this.maxQueuedSpans} spans.`
        )
      }
      return false
    }
    this.queuedSpans++
    this.pendingBytes += bytes
    this.queued.add(span)
    this.sizes.set(span, bytes)
    return true
  }

  handedOver(spans: ReadableSpan[]): void {
    for (const span of spans) {
      if (this.queued.delete(span)) {
        this.queuedSpans--
      }
    }
  }

  settled(spans: ReadableSpan[]): void {
    for (const span of spans) {
      const bytes = this.sizes.get(span)
      if (bytes !== undefined) {
        this.pendingBytes -= bytes
        this.sizes.delete(span)
      }
    }
  }
}
