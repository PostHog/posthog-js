import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'
import { TraceFlags, type Context } from '@opentelemetry/api'
import type { SpanProcessor, ReadableSpan, Span } from './types'
import { BatchSpanProcessor } from '@opentelemetry/sdk-trace-base'

import { prepareSpan } from './prepare'
import { isFullAiCaptureEnabled, type FullAiCaptureGate } from '../captureAiEvent'
import { isPrivacyModeEnabled, type PrivacyModeGate } from '../privacyMode'
import { captureContext, withRequestContext, type CapturedContext, type PostHogContextSource } from './requestContext'
import { isAISpan } from './spans'
import { warnIfPostHogAiGatewayOtelAttributes } from '../gatewayWarning'
import { MAX_SPANS_PER_REQUEST } from './constants'
import { SerialSpanExporter } from './serialExporter'
import { PendingExportBudget } from './exportBudget'
import { spanBytes } from './size'

const DEFAULT_OTEL_HOST = 'https://us.i.posthog.com'
const DEFAULT_MAX_QUEUE_SIZE = 2048
const DEFAULT_EXPORT_TIMEOUT_MILLIS = 30000

function positiveIntFromEnv(name: string): number | undefined {
  const value = Math.floor(Number(typeof process !== 'undefined' ? process.env?.[name] : undefined))
  return value >= 1 ? value : undefined
}

// Honors OTEL_BSP_MAX_EXPORT_BATCH_SIZE, but never past what /i/v0/ai/otel accepts per request.
function maxExportBatchSize(): number {
  return Math.min(positiveIntFromEnv('OTEL_BSP_MAX_EXPORT_BATCH_SIZE') ?? MAX_SPANS_PER_REQUEST, MAX_SPANS_PER_REQUEST)
}

function exportTimeoutMillis(): number {
  return positiveIntFromEnv('OTEL_BSP_EXPORT_TIMEOUT') ?? DEFAULT_EXPORT_TIMEOUT_MILLIS
}

// Same resolution as BatchSpanProcessor's default, made explicit so SerialSpanExporter can size its cap to it.
function maxQueueSize(): number {
  return positiveIntFromEnv('OTEL_BSP_MAX_QUEUE_SIZE') ?? DEFAULT_MAX_QUEUE_SIZE
}

function normalizeToken(value?: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function normalizeHost(value?: unknown): string {
  const normalizedValue = typeof value === 'string' ? value.trim() : ''
  return normalizedValue || DEFAULT_OTEL_HOST
}

type ProcessorClient = PostHogContextSource & PrivacyModeGate & FullAiCaptureGate & { readonly apiKey?: string }

export interface PostHogSpanProcessorOptions {
  /**
   * Your PostHog project token (the `phc_...` key). Required; a blank token disables the
   * processor as a defensive no-op.
   */
  projectToken: string

  /**
   * PostHog host URL. Defaults to `https://us.i.posthog.com`.
   */
  host?: string

  /**
   * Your posthog-node client. When set, each AI span this processor exports gets the distinct ID,
   * session ID (as `$session_id`) and properties from the context entered with `client.withContext()`.
   * Other processors on the provider don't see them.
   * Attributes already on the span win over properties, which win over the context's IDs.
   * The context is captured when a span starts, but its properties are read when the span ends,
   * so mutating a context object while a span is open shows up in the export.
   * Must be the same posthog-node instance you call `withContext` on.
   * Its `enableFullAiCapture` option also applies here when the client is for this processor's project
   * (same project token): exported spans then keep base64 media.
   */
  client?: ProcessorClient

  /**
   * Drop prompts, outputs, tool arguments and results, and error messages from exported spans.
   * Also on when the `client` was created with `privacyMode: true`. Defaults to false.
   */
  privacyMode?: boolean

  /**
   * @internal Injected processor for testing — bypasses exporter creation.
   */
  _spanProcessor?: SpanProcessor
}

class NoopSpanProcessor implements SpanProcessor {
  onStart(_span: Span, _parentContext: Context): void {
    return
  }
  onEnd(_span: ReadableSpan): void {
    return
  }
  shutdown(): Promise<void> {
    return Promise.resolve()
  }
  forceFlush(): Promise<void> {
    return Promise.resolve()
  }
}

/**
 * An OpenTelemetry `SpanProcessor` that sends AI traces to PostHog.
 *
 * `projectToken` is required; a blank token disables the processor as a defensive no-op.
 *
 * Internally batches spans and exports them to PostHog's OTLP ingestion
 * endpoint. Only AI-related spans (those whose name or attribute keys
 * start with `gen_ai.`, `llm.`, `ai.`, or `traceloop.`) are exported;
 * all other spans are silently dropped.
 *
 * Request-scoped and serverless runtimes should keep a reference to this
 * processor and await {@link PostHogSpanProcessor.forceFlush} before the request
 * lifecycle ends. This waits for queued exports without sending one request per span.
 *
 * This is the recommended integration point when your setup accepts a
 * `SpanProcessor`. If you need a `TraceExporter` instead (e.g. for
 * Vercel's `registerOTel`), use {@link PostHogTraceExporter}.
 *
 * @example
 * ```ts
 * import { PostHogSpanProcessor } from '@posthog/ai/otel'
 * import { NodeSDK } from '@opentelemetry/sdk-node'
 *
 * const processor = new PostHogSpanProcessor({ projectToken: 'phc_...' })
 * const sdk = new NodeSDK({ spanProcessors: [processor] })
 * sdk.start()
 *
 * // In request-scoped runtimes, wait for queued exports before returning.
 * await processor.forceFlush()
 * ```
 *
 * @example
 * ```ts
 * // Per request: pass your posthog-node client, then wrap the work in a context.
 * const processor = new PostHogSpanProcessor({ projectToken: 'phc_...', client: posthog })
 * await posthog.withContext({ distinctId: user.id, properties: { plan: 'pro' } }, () => handleRequest())
 * ```
 */
export class PostHogSpanProcessor implements SpanProcessor {
  private readonly inner: SpanProcessor
  private readonly exporter?: SerialSpanExporter
  private readonly client?: ProcessorClient
  private readonly token: string = ''
  private readonly budget?: PendingExportBudget
  private readonly privacyMode: boolean = false
  private readonly capturedContexts = new WeakMap<ReadableSpan, CapturedContext>()

  constructor(options: PostHogSpanProcessorOptions) {
    const token = normalizeToken(options.projectToken)
    if (!token) {
      console.warn('[PostHogSpanProcessor] projectToken is missing or blank; the processor will be disabled.')
      this.inner = new NoopSpanProcessor()
      return
    }
    this.token = token
    this.client = options.client
    this.privacyMode = options.privacyMode === true

    if (options._spanProcessor) {
      this.inner = options._spanProcessor
    } else {
      const host = new URL(normalizeHost(options.host)).origin
      const queueSize = maxQueueSize()
      const batchSize = maxExportBatchSize()
      this.exporter = new SerialSpanExporter(
        new OTLPTraceExporter({
          url: `${host}/i/v0/ai/otel`,
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }),
        queueSize + batchSize
      )
      // BatchSpanProcessor starts every batch's export timer when it hands the batch over, but
      // SerialSpanExporter sends them one at a time, so the timer covers every batch that can be queued.
      const queuedBatches = Math.ceil((queueSize + batchSize) / batchSize)
      const exporter = this.exporter
      const budget = new PendingExportBudget(queueSize)
      this.budget = budget
      this.inner = new BatchSpanProcessor(
        {
          export: (spans, resultCallback) => {
            budget.handedOver(spans)
            exporter.export(spans, (result) => {
              budget.settled(spans)
              resultCallback(result)
            })
          },
          shutdown: () => exporter.shutdown(),
          forceFlush: () => exporter.forceFlush(),
        },
        {
          maxQueueSize: queueSize,
          maxExportBatchSize: batchSize,
          exportTimeoutMillis: queuedBatches * exportTimeoutMillis(),
        }
      )
    }
  }

  // Media is the client's call only for its own project: a client for another project could otherwise
  // turn on raw media for this processor's destination.
  private fullAiCaptureEnabled(): boolean {
    return isFullAiCaptureEnabled(this.client) && normalizeToken(this.client?.apiKey) === this.token
  }

  // BatchSpanProcessor queues only sampled spans, so only those are counted against the budget.
  // The prepared copy keeps the span with its request context alive through its prototype, so that size is charged.
  private admit(prepared: ReadableSpan, retained: ReadableSpan): boolean {
    if (!this.budget || (prepared.spanContext().traceFlags & TraceFlags.SAMPLED) === 0) {
      return true
    }
    return this.budget.admit(prepared, spanBytes(retained))
  }

  onStart(span: Span, parentContext: Context): void {
    const captured = this.client && captureContext(this.client)
    if (captured) {
      this.capturedContexts.set(span, captured)
    }
    // Forwarded unconditionally — filtering happens in onEnd. We can't filter
    // here because the span hasn't finished yet and may not have AI attributes
    // set. BatchSpanProcessor.onStart is a no-op so this is safe.
    this.inner.onStart(span, parentContext)
  }

  onEnd(span: ReadableSpan): void {
    const captured = this.capturedContexts.get(span)
    this.capturedContexts.delete(span)
    if (isAISpan(span)) {
      warnIfPostHogAiGatewayOtelAttributes(span.attributes)
      const contextual = captured ? withRequestContext(span, captured) : span
      const prepared = prepareSpan(contextual, {
        privacyMode: isPrivacyModeEnabled(this.client, this.privacyMode),
        fullAiCapture: this.fullAiCaptureEnabled(),
      })
      if (prepared && this.admit(prepared, contextual)) {
        this.inner.onEnd(prepared)
      }
    }
  }

  // BatchSpanProcessor skips exporter.shutdown() when its final flush rejects.
  async shutdown(): Promise<void> {
    try {
      await this.inner.shutdown()
    } finally {
      await this.exporter?.shutdown()
    }
  }

  // BatchSpanProcessor.forceFlush only drains its queue; a full batch it already exported on its own
  // may still be in flight or queued in the exporter, so wait for the exporter too, even when the
  // flush rejects (a failed batch or its per-batch timeout) while later batches are still queued.
  async forceFlush(): Promise<void> {
    try {
      await this.inner.forceFlush()
    } finally {
      await this.exporter?.forceFlush()
    }
  }
}
