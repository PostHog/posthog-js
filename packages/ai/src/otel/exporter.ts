import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'
import type { ReadableSpan } from './types'

import { redactSpan } from './redact'
import { stripContent } from './privacy'
import { isAISpan } from './spans'
import { warnIfPostHogAiGatewayOtelAttributes } from '../gatewayWarning'
import { MAX_SPANS_PER_REQUEST } from './constants'

const DEFAULT_OTEL_HOST = 'https://us.i.posthog.com'
// OpenTelemetry's ExportResultCode.SUCCESS is 0. Keep this local so loading the
// published subpath does not require the exporter package's transitive dependencies.
const EXPORT_SUCCESS = 0
const EXPORT_FAILED = 1

type ExportResultCallback = (result: { code: number; error?: Error }) => void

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
    const shareable = this.privacyMode ? aiSpans.map(stripContent) : aiSpans
    this.exportInChunks(shareable.map(redactSpan), resultCallback)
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

  // Sends chunks one after another and stops at the first failure, so the callback runs once.
  private exportInChunks(spans: ReadableSpan[], resultCallback: ExportResultCallback): void {
    let markDone!: () => void
    const pending = new Promise<void>((resolve) => (markDone = resolve))
    this.pendingExports.add(pending)
    const finish: ExportResultCallback = (result) => {
      this.pendingExports.delete(pending)
      markDone()
      resultCallback(result)
    }

    const sendChunk = (start: number): void => {
      const end = start + MAX_SPANS_PER_REQUEST
      const chunk = spans.slice(start, end)
      if (end >= spans.length) {
        super.export(chunk, finish)
        return
      }
      super.export(chunk, (result) => {
        if (result.code !== EXPORT_SUCCESS) {
          finish(result)
          return
        }
        try {
          sendChunk(end)
        } catch (error) {
          finish({ code: EXPORT_FAILED, error: error as Error })
        }
      })
    }

    try {
      sendChunk(0)
    } catch (error) {
      this.pendingExports.delete(pending)
      markDone()
      throw error
    }
  }
}
