import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'
import type { ReadableSpan } from './types'

import { prepareSpan } from './prepare'
import { EXPORT_FAILED, EXPORT_SUCCESS, exportSequentially, type ExportResultCallback } from './export'
import { packSpans } from './size'
import { isAISpan } from './spans'
import { warnIfPostHogAiGatewayOtelAttributes } from '../gatewayWarning'

const DEFAULT_OTEL_HOST = 'https://us.i.posthog.com'

function normalizeToken(value?: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function normalizeHost(value?: unknown): string {
  const normalizedValue = typeof value === 'string' ? value.trim() : ''
  return normalizedValue || DEFAULT_OTEL_HOST
}

/**
 * Options for the PostHogTraceExporter. `projectToken` is required; a blank token disables the
 * exporter as a defensive no-op. You can also optionally override the `host` URL. `host` defaults to `https://us.i.posthog.com`.
 *
 * @example
 * ```ts
 * import { PostHogTraceExporter } from '@posthog/ai/otel'
 *
 * new PostHogTraceExporter({ projectToken: 'phc_...' })
 * ```
 *
 * @example
 * ```ts
 * import { PostHogTraceExporter } from '@posthog/ai/otel'
 *
 * new PostHogTraceExporter({ projectToken: 'phc_...', host: 'https://eu.i.posthog.com' })
 * ```
 */
export type PostHogTraceExporterOptions = {
  projectToken: string
  host?: string
  /** Drop prompts, outputs, tool arguments and results, and error messages from exported spans. Defaults to false. */
  privacyMode?: boolean
  /** Keep base64 media in exported spans instead of replacing it with placeholders. Defaults to false. */
  enableFullAiCapture?: boolean
}

/**
 * An OpenTelemetry `TraceExporter` that sends AI traces to PostHog's OTLP
 * ingestion endpoint. PostHog converts `gen_ai.*` spans into
 * `$ai_generation` events server-side.
 *
 * Only AI-related spans (those whose name or attribute keys start with
 * `gen_ai.`, `llm.`, `ai.`, or `traceloop.`) are exported; all other
 * spans are silently dropped.
 *
 * Use this when the API you're integrating with only accepts a
 * `TraceExporter` (e.g. Vercel's `registerOTel`) or when you need to
 * plug PostHog into an existing processor chain. Otherwise prefer
 * {@link PostHogSpanProcessor}, which is self-contained.
 *
 * `projectToken` is required; a blank token disables the exporter as a defensive no-op.
 * You can also optionally override the `host` URL.
 *
 * Exporters only see finished spans, so they can't add per-request PostHog context;
 * use {@link PostHogSpanProcessor} with `client` for that.
 *
 * @example
 * ```ts
 * import { PostHogTraceExporter } from '@posthog/ai/otel'
 * import { registerOTel } from '@vercel/otel'
 *
 * registerOTel({
 *   serviceName: 'my-app',
 *   traceExporter: new PostHogTraceExporter({ projectToken: 'phc_...' }),
 * })
 * ```
 */
export class PostHogTraceExporter extends OTLPTraceExporter {
  private readonly disabled: boolean
  private readonly privacyMode: boolean
  private readonly fullAiCapture: boolean
  private readonly pendingExports = new Set<Promise<void>>()
  private shutdownPromise?: Promise<void>

  constructor(options: PostHogTraceExporterOptions) {
    const token = normalizeToken(options.projectToken)
    const disabled = !token
    const host = token ? new URL(normalizeHost(options.host)).origin : DEFAULT_OTEL_HOST
    super({
      url: `${host}/i/v0/ai/otel`,
      headers: token
        ? {
            Authorization: `Bearer ${token}`,
          }
        : {},
    })

    this.disabled = disabled
    this.privacyMode = options.privacyMode === true
    this.fullAiCapture = options.enableFullAiCapture === true
    if (this.disabled) {
      console.warn('[PostHogTraceExporter] projectToken is missing or blank; the exporter will be disabled.')
    }
  }

  override export(spans: ReadableSpan[], resultCallback: ExportResultCallback): void {
    if (this.shutdownPromise) {
      resultCallback({ code: EXPORT_FAILED, error: new Error('PostHog trace exporter is shut down') })
      return
    }
    if (this.disabled) {
      // Intentionally report success: missing or blank tokens disable exporting as a compatibility no-op.
      // Reporting failure would make OpenTelemetry treat every span as an export error.
      resultCallback({ code: EXPORT_SUCCESS })
      return
    }

    const aiSpans = spans.filter(isAISpan)
    if (aiSpans.length === 0) {
      resultCallback({ code: EXPORT_SUCCESS })
      return
    }
    for (const span of aiSpans) {
      warnIfPostHogAiGatewayOtelAttributes(span.attributes)
    }
    const prepared = aiSpans.flatMap(
      (span) => prepareSpan(span, { privacyMode: this.privacyMode, fullAiCapture: this.fullAiCapture }) ?? []
    )
    this.exportInChunks(prepared, resultCallback)
  }

  // The base exporter only awaits requests already in flight, so shutdown and forceFlush
  // first wait for chunks that are not sent yet.
  override shutdown(): Promise<void> {
    this.shutdownPromise ??= Promise.all(this.pendingExports).then(() => super.shutdown())
    return this.shutdownPromise
  }

  override async forceFlush(): Promise<void> {
    await Promise.all(this.pendingExports)
    await super.forceFlush()
  }

  // Sends requests that fit capture's limits one after another; the callback runs once.
  private exportInChunks(spans: ReadableSpan[], resultCallback: ExportResultCallback): void {
    let markDone!: () => void
    const pending = new Promise<void>((resolve) => (markDone = resolve))
    this.pendingExports.add(pending)
    exportSequentially(
      packSpans(spans),
      (chunk, done) => super.export(chunk, done),
      (result) => {
        this.pendingExports.delete(pending)
        markDone()
        resultCallback(result)
      }
    )
  }
}
