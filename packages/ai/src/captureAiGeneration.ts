import { EventMessage, PostHog } from 'posthog-node'
import { v4 as uuidv4 } from 'uuid'
import { uuidv7, ErrorTracking as CoreErrorTracking, toJsonSafeValue, type JsonType } from '@posthog/core'
import { version } from '../package.json'
import type { TokenUsage } from './types'
import { formatAiError } from './serializeError'
import { AIEvent, CostOverride, getTokensSource, hasTokenOverrides, isPrivacyModeEnabled } from './utils'
import { redactMcpToolCredentials } from './mcpCredentials'
import { warnIfPostHogAiGateway } from './gatewayWarning'
import {
  captureAiEvent,
  captureAiEventImmediate,
  eventOptionFields,
  isPostHogNode6,
  userDistinctId,
} from './captureAiEvent'

/**
 * Options for `captureAiGeneration`. Mirrors the `$ai_generation` event shape
 * directly so that any caller — first-party SDK wrappers and external code
 * alike — produces an identical event.
 */
export interface CaptureAiGenerationOptions {
  distinctId?: string
  /** Auto-generated when omitted. */
  traceId?: string
  /** Defaults to `$ai_generation`. */
  eventType?: AIEvent

  /** Required for the event to be useful, but accepted as optional so SDK wrappers can pass through whatever they detect. */
  model?: string
  provider: string
  input: unknown
  output: unknown

  /** Maps to `$ai_model_parameters` (temperature, max_tokens, top_p, …). */
  modelParameters?: Record<string, unknown>
  /** The service tier the provider reported serving the request on. Response-derived only:
   * this becomes $ai_service_tier, the explicit served-tier signal cost processing prices from. */
  servedServiceTier?: string | null

  /**
   * `null` explicitly signals no base URL and omits `$ai_base_url` from the event.
   * `undefined`/omitted keeps the existing `''` default for backward compatibility.
   */
  baseURL?: string | null
  httpStatus?: number
  /** Wall-clock latency in seconds. */
  latency?: number
  /** Time from request start to the first streamed token, in seconds. */
  timeToFirstToken?: number

  usage?: TokenUsage

  /** Extra event properties merged into the captured event. */
  properties?: Record<string, unknown>
  /** Mapping of group type to group id, matching `EventMessage.groups`. */
  groups?: Record<string, string | number>
  /**
   * Per-event options for posthog-node, such as `{ process_person_profile: false }`. An event with
   * no `distinctId` always has person processing turned off.
   */
  options?: Record<string, JsonType>
  privacyMode?: boolean

  /**
   * For SDK wrappers: overrides the auto-detected model. External callers
   * should pass `model` directly instead.
   */
  modelOverride?: string
  /**
   * For SDK wrappers: overrides the auto-detected provider. External callers
   * should pass `provider` directly instead.
   */
  providerOverride?: string
  costOverride?: CostOverride

  tools?: unknown[] | null
  stopReason?: string

  /**
   * Provider-assigned ID for the generation (e.g. OpenAI's `chatcmpl-…` /
   * `resp_…`). Maps to `$ai_completion_id`. Response IDs generalize across
   * providers, so this lives in the shared schema rather than under
   * `providerMetadata`.
   */
  completionId?: string
  /**
   * Provider-specific response metadata that has no place in the shared,
   * provider-agnostic `$ai_*` schema (e.g. OpenAI's `system_fingerprint` and
   * `request_id`). Maps to `$ai_provider_metadata`; omitted when empty.
   */
  providerMetadata?: Record<string, unknown>

  /** When set, the event is captured as an error. */
  error?: unknown

  /** Awaits delivery instead of batching. Useful in serverless environments. */
  captureImmediate?: boolean
  /** Invoked when generation telemetry cannot be captured. Errors thrown by this callback are ignored. */
  onError?: (error: unknown) => void
}

/**
 * posthog-node 6 takes an options object; 5.x, which has no `registerOptions`, takes positional
 * arguments. The 6.x positional fallback works too, but logs a deprecation error in the app.
 */
const captureAiException = (
  client: PostHog,
  error: unknown,
  properties: Record<string, unknown>,
  uuid: string
): void => {
  if (isPostHogNode6(client)) {
    client.captureException(error, { properties, uuid })
    return
  }
  const captureLegacy = client.captureException as (
    error: unknown,
    distinctId?: string,
    properties?: Record<string, unknown>,
    uuid?: string
  ) => void
  captureLegacy.call(client, error, undefined, properties, uuid)
}

/**
 * Capture an `$ai_generation` (or `$ai_embedding`) event to PostHog.
 *
 * This is the canonical primitive that every `@posthog/ai` wrapper
 * (`withTracing`, `OpenAI`, `Anthropic`, `GoogleGenAI`, …) funnels through, so
 * external code can use it directly to instrument LLM calls made through
 * arbitrary clients (Cloudflare Workers AI, custom HTTP, etc.) and get the
 * same events the SDK wrappers produce.
 *
 * When `error` is set, the event is captured as an error. If the error is an
 * object, it is mutated in place to set `__posthog_previously_captured_error`
 * so callers can re-throw the original error reference safely.
 */
export const captureAiGeneration = (client: PostHog, options: CaptureAiGenerationOptions): Promise<void> =>
  captureAiGenerationAt(client, undefined, options)

export const captureAiGenerationAt = async (
  client: PostHog,
  timestamp: Date | undefined,
  options: CaptureAiGenerationOptions
): Promise<void> => {
  try {
    if (!client.capture) {
      return
    }

    warnIfPostHogAiGateway(options.baseURL)

    const traceId = options.traceId ?? uuidv4()
    const eventType = options.eventType ?? AIEvent.Generation
    const privacyMode = options.privacyMode ?? false
    const usage = options.usage ?? {}

    // Check privacy before reading or traversing input/output. Besides avoiding
    // needless work, this ensures hostile getters/proxies cannot observe a value
    // that the caller explicitly requested us to redact.
    const shouldRedact = isPrivacyModeEnabled(client, privacyMode)
    const safeInput = shouldRedact ? null : toJsonSafeValue(options.input)
    const safeOutput = shouldRedact ? null : toJsonSafeValue(options.output)

    let httpStatus = options.httpStatus
    let errorData: Record<string, unknown> = {}
    if (options.error) {
      if (httpStatus === undefined) {
        if (
          typeof options.error === 'object' &&
          'status' in options.error &&
          typeof options.error.status === 'number'
        ) {
          httpStatus = options.error.status
        } else if (
          typeof options.error === 'object' &&
          'statusCode' in options.error &&
          typeof options.error.statusCode === 'number'
        ) {
          httpStatus = options.error.statusCode
        } else {
          httpStatus = 500
        }
      }

      let exceptionId: string | undefined
      if (client.options?.enableExceptionAutocapture) {
        // The exception's message and stack can echo the prompt. The wrapper rethrows, so the
        // app's own error handling still sees the error. The marker still applies under privacy
        // so the global and framework handlers skip the rethrown error too.
        if (!shouldRedact) {
          exceptionId = uuidv7()
          captureAiException(client, options.error, { $ai_trace_id: traceId }, exceptionId)
        }
        if (typeof options.error === 'object') {
          ;(options.error as CoreErrorTracking.PreviouslyCapturedError).__posthog_previously_captured_error = true
        }
      }

      errorData = {
        $ai_is_error: true,
        $ai_error: formatAiError(options.error, shouldRedact),
        $exception_event_id: exceptionId,
      }
    }
    httpStatus = httpStatus ?? 200

    // A configured price applies only to a count the provider reported, so a call with no
    // reported usage sends no cost instead of asserting $0. $ai_total_cost_usd sums the sides
    // that were priced, which makes it the cost of the known side alone when the other side
    // went unreported: a lower bound on the true total, not an assertion of it.
    const costOverrideData: Record<string, number> = {}
    if (options.costOverride) {
      if (usage.inputTokens !== undefined) {
        costOverrideData.$ai_input_cost_usd = (options.costOverride.inputCost ?? 0) * usage.inputTokens
      }
      if (usage.outputTokens !== undefined) {
        costOverrideData.$ai_output_cost_usd = (options.costOverride.outputCost ?? 0) * usage.outputTokens
      }
      if (Object.keys(costOverrideData).length > 0) {
        costOverrideData.$ai_total_cost_usd =
          (costOverrideData.$ai_input_cost_usd ?? 0) + (costOverrideData.$ai_output_cost_usd ?? 0)
      }
    }

    // The caller's own token counts override the SDK-derived ones further down, via the
    // `options.properties` spread.
    const tokensOverridden = hasTokenOverrides(options.properties)

    const additionalTokenValues = {
      ...(usage.reasoningTokens ? { $ai_reasoning_tokens: usage.reasoningTokens } : {}),
      ...(usage.cacheReadInputTokens ? { $ai_cache_read_input_tokens: usage.cacheReadInputTokens } : {}),
      ...(usage.cacheCreationInputTokens ? { $ai_cache_creation_input_tokens: usage.cacheCreationInputTokens } : {}),
      // Checked against undefined rather than truthiness, because false is the meaningful
      // value here and a truthiness guard would drop it.
      //
      // Dropped entirely when the caller overrides the token counts: the flag describes how
      // the SDK-derived counts relate to each other, so against passthrough counts it can be
      // wrong in the expensive direction. Declaring inclusive over counts that are actually
      // exclusive makes ingestion subtract the cache pool that was never in the input. A
      // caller who knows their own accounting model can still pass
      // `$ai_cache_reporting_exclusive` themselves, and that value wins.
      ...(usage.cacheReportingExclusive !== undefined && !tokensOverridden
        ? { $ai_cache_reporting_exclusive: usage.cacheReportingExclusive }
        : {}),
      ...(usage.webSearchCount ? { $ai_web_search_count: usage.webSearchCount } : {}),
      ...(usage.rawUsage ? { $ai_usage: usage.rawUsage } : {}),
    }

    const distinctId = userDistinctId(options.distinctId)

    const properties: Record<string, unknown> = {
      $ai_lib: 'posthog-ai',
      $ai_lib_version: version,
      $ai_provider: options.providerOverride ?? options.provider,
      $ai_model: options.modelOverride ?? options.model,
      $ai_model_parameters: options.modelParameters ?? {},
      ...(options.servedServiceTier != null ? { $ai_service_tier: options.servedServiceTier } : {}),
      $ai_input: safeInput,
      $ai_output_choices: safeOutput,
      $ai_http_status: httpStatus,
      ...(usage.inputTokens !== undefined ? { $ai_input_tokens: usage.inputTokens } : {}),
      ...(usage.outputTokens !== undefined ? { $ai_output_tokens: usage.outputTokens } : {}),
      ...additionalTokenValues,
      ...(options.latency !== undefined ? { $ai_latency: options.latency } : {}),
      ...(options.timeToFirstToken !== undefined ? { $ai_time_to_first_token: options.timeToFirstToken } : {}),
      $ai_trace_id: traceId,
      ...(options.baseURL === null ? {} : { $ai_base_url: options.baseURL ?? '' }),
      ...options.properties,
      $ai_tokens_source: getTokensSource(options.properties),
      ...(options.stopReason ? { $ai_stop_reason: options.stopReason } : {}),
      ...(options.tools ? { $ai_tools: redactMcpToolCredentials(options.tools) } : {}),
      ...(options.completionId ? { $ai_completion_id: options.completionId } : {}),
      ...(options.providerMetadata && Object.keys(options.providerMetadata).length > 0
        ? { $ai_provider_metadata: options.providerMetadata }
        : {}),
      ...errorData,
      ...costOverrideData,
    }

    const event: EventMessage = {
      distinctId: distinctId ?? traceId,
      event: eventType,
      ...eventOptionFields(client, properties, options.options, !distinctId),
      groups: options.groups,
      ...(timestamp ? { timestamp } : {}),
    }

    if (options.captureImmediate) {
      await captureAiEventImmediate(client, event)
    } else {
      captureAiEvent(client, event)
    }
  } catch (error) {
    // Telemetry failures must never affect the instrumented provider call.
    try {
      options.onError?.(error)
    } catch {
      // Error reporting must not affect the instrumented provider call either.
    }
    console.warn('[PostHog AI] Failed to capture generation telemetry:', error)
  }
}
