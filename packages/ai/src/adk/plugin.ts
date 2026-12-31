import { BasePlugin } from '@google/adk'
import type { BaseAgent, BaseTool, Context, InvocationContext, LlmRequest, LlmResponse } from '@google/adk'
import type { Content, Part } from '@google/genai'
import type { JsonType } from '@posthog/core'
import type { EventMessage, PostHog } from 'posthog-node'
import { v4 as uuidv4 } from 'uuid'
import { version } from '../../package.json'
import {
  formatInlineDataBlock,
  formatResponseGemini,
  isPrivacyModeEnabled,
  toContentString,
  withPrivacyMode,
} from '../utils'
import { sanitizeGemini } from '../sanitization'
import { captureAiGenerationAt } from '../captureAiGeneration'
import { captureAiEvent, captureAiEventImmediate, eventOptionFields, userDistinctId } from '../captureAiEvent'
import { formatAiError } from '../serializeError'
import type { FormattedContent, FormattedMessage } from '../types'
import { buildGeminiPartBlock } from '../gemini/partBlock'
import { mapGeminiUsage } from '../gemini/usage'
import {
  appendPartialText,
  appendStreamedParts,
  createStreamedModelResponse,
  expectsClosingResponse,
  holdModelFinish,
  mergeStreamedParts,
  recordModelMetadata,
  resolveModelFinish,
  type StreamedModelResponse,
} from './streamedModelResponse'

/**
 * Resolver for the PostHog distinct ID. Either a static string, or a function
 * that derives it from the ADK model callback context (e.g. from
 * `context.userId`). Return `null`/`undefined` to fall back to the ADK
 * `userId`, and finally to anonymous (personless) capture keyed by trace ID.
 */
export type DistinctIdResolver = string | ((context: Context) => string | null | undefined)

export interface PostHogADKPluginOptions {
  /** The PostHog client used to capture events. */
  client: PostHog
  /**
   * Distinct ID for the captured events. When omitted, the ADK
   * `callbackContext.userId` is used if present, otherwise events are captured
   * anonymously (personless) keyed by the trace ID.
   */
  distinctId?: DistinctIdResolver
  /**
   * Provider label recorded on `$ai_provider`. Defaults to `'gemini'` since ADK
   * defaults to Gemini models. Set this when routing ADK to another provider so
   * PostHog attributes cost to the right model catalog.
   */
  provider?: string
  /** Redacts captured input/output content when true. Defaults to false. */
  privacyMode?: boolean
  /** Group analytics mapping (group type -> group id) attached to every event. */
  groups?: Record<string, string | number>
  /** Extra properties merged into every captured AI event. */
  properties?: Record<string, unknown>
  /**
   * Per-event options for posthog-node, such as `{ process_person_profile: false }`, sent with
   * every event. An event with no distinct id always has person processing turned off.
   */
  options?: Record<string, JsonType>
  /** Awaits event delivery instead of batching. Useful in serverless environments. */
  captureImmediate?: boolean
  /** Invoked when the plugin fails to capture an event. Never throws into the model flow. */
  onError?: (error: unknown) => void
}

interface PendingModelCall {
  startTime: number
  context: Context
  firstTokenTime?: number
  spanId: string
  input: FormattedMessage[]
  model?: string
  modelParameters: Record<string, unknown>
  tools?: unknown[] | null
  streamed: StreamedModelResponse
  finishTime?: number
  flushTimer?: ReturnType<typeof setTimeout>
}

interface PendingTrace {
  startTime: number
  spanId: string
  name: string
  input?: Content
  distinctId?: string
  sessionId?: string
}

interface PendingToolCall {
  startTime: number
  spanId: string
  name: string
  input: Record<string, unknown>
}

interface PendingAgentCall {
  startTime: number
  spanId: string
  name: string
  input?: Content
}

/** Calls older than this are treated as abandoned rather than evicting live calls by count. */
const MAX_PENDING_AGE_MS = 60 * 60 * 1000

/** ADK before 2.5.0 runs no callback once an app stops reading, so a finished call is not held for longer. */
const MAX_FINISH_HOLD_MS = 5 * 60 * 1000

/**
 * A Google ADK (`@google/adk`) `BasePlugin` that captures PostHog AI traces,
 * agent and tool spans, and a full `$ai_generation` event for every model call.
 *
 * Run, agent, and tool callbacks build the trace hierarchy. Model callbacks
 * record input, output, model, token usage, latency, and finish reason through
 * the shared `captureAiGeneration` primitive so PostHog derives cost from
 * the model and tokens (never hardcoded here).
 *
 * ADK already emits OpenTelemetry `gen_ai.*` spans; this plugin is the
 * complement for users who capture LLM analytics through the PostHog SDK rather
 * than an OTEL exporter.
 *
 * @example
 * ```typescript
 * import { PostHogADKPlugin } from '@posthog/ai/adk'
 * import { Runner } from '@google/adk'
 * import { PostHog } from 'posthog-node'
 *
 * const phClient = new PostHog('<POSTHOG_API_KEY>')
 *
 * const runner = new Runner({
 *   appName: 'my-app',
 *   agent,
 *   sessionService,
 *   plugins: [new PostHogADKPlugin({ client: phClient, distinctId: 'user@example.com' })],
 * })
 * ```
 */
export class PostHogADKPlugin extends BasePlugin {
  private readonly _client: PostHog
  private readonly _distinctId?: DistinctIdResolver
  private readonly _provider: string
  private readonly _privacyMode: boolean
  private readonly _groups?: Record<string, string | number>
  private readonly _properties: Record<string, unknown>
  private readonly _eventOptions?: Record<string, JsonType>
  private readonly _captureImmediate: boolean
  private readonly _onError?: (error: unknown) => void

  /** FIFO of in-flight model calls for each invocation branch and agent. */
  private readonly _pending: Map<string, PendingModelCall[]> = new Map()
  private readonly _finishedCalls: WeakSet<Context['eventActions']> = new WeakSet()
  private readonly _traces: Map<string, PendingTrace> = new Map()
  private readonly _pendingAgents: Map<string, PendingAgentCall[]> = new Map()
  private readonly _pendingTools: Map<string, PendingToolCall[]> = new Map()

  constructor(options: PostHogADKPluginOptions) {
    super('posthog')
    this._client = options.client
    this._distinctId = options.distinctId
    this._provider = options.provider ?? 'gemini'
    this._privacyMode = options.privacyMode ?? false
    this._groups = options.groups
    this._properties = options.properties ?? {}
    this._eventOptions = options.options
    this._captureImmediate = options.captureImmediate ?? false
    this._onError = options.onError
  }

  override async beforeRunCallback({
    invocationContext,
  }: {
    invocationContext: InvocationContext
  }): Promise<Content | undefined> {
    try {
      await this._evictStalePending()
      this._traces.set(invocationContext.invocationId, {
        startTime: Date.now(),
        spanId: invocationContext.invocationId,
        name: invocationContext.agent?.name ?? 'ADK invocation',
        input: invocationContext.userContent,
        distinctId: this._resolveInvocationDistinctId(invocationContext),
        sessionId: invocationContext.session?.id,
      })
    } catch (error) {
      this._handleError(error)
    }
    return undefined
  }

  override async afterRunCallback({ invocationContext }: { invocationContext: InvocationContext }): Promise<void> {
    try {
      const trace = this._traces.get(invocationContext.invocationId)
      await this._clearPendingInvocation(invocationContext.invocationId)
      if (!trace) {
        return
      }

      await this._captureLifecycleEvent('$ai_trace', trace.distinctId, {
        $ai_trace_id: invocationContext.invocationId,
        $ai_span_id: trace.spanId,
        $ai_span_name: trace.name,
        $ai_input_state: withPrivacyMode(this._client, this._privacyMode, trace.input),
        $ai_latency: (Date.now() - trace.startTime) / 1000,
        ...(trace.sessionId ? { $ai_session_id: trace.sessionId } : {}),
      })
    } catch (error) {
      this._handleError(error)
    }
  }

  // ADK 2.5.0 and later call this instead of afterRunCallback when a run fails; earlier versions have no such hook.
  async onRunErrorCallback({
    invocationContext,
  }: {
    invocationContext: InvocationContext
    error: Error
  }): Promise<void> {
    try {
      await this._clearPendingInvocation(invocationContext.invocationId)
    } catch (error) {
      this._handleError(error)
    }
  }

  override async beforeAgentCallback({
    agent,
    callbackContext,
  }: {
    agent: BaseAgent
    callbackContext: Context
  }): Promise<Content | undefined> {
    try {
      await this._evictStalePending()
      this._rememberContext(callbackContext)
      const key = this._pendingKey(callbackContext)
      const pending: PendingAgentCall = {
        startTime: Date.now(),
        spanId: uuidv4(),
        name: agent.name,
        input: callbackContext.userContent,
      }
      const queue = this._pendingAgents.get(key)
      if (queue) {
        queue.push(pending)
      } else {
        this._pendingAgents.set(key, [pending])
      }
    } catch (error) {
      this._handleError(error)
    }
    return undefined
  }

  override async afterAgentCallback({
    callbackContext,
  }: {
    agent: BaseAgent
    callbackContext: Context
  }): Promise<Content | undefined> {
    try {
      const key = this._pendingKey(callbackContext)
      await this._flushFinishedCalls(key)
      const pending = this._takePendingAgent(key)
      if (pending) {
        await this._captureLifecycleEvent('$ai_span', this._resolveDistinctId(callbackContext), {
          $ai_trace_id: callbackContext.invocationId,
          $ai_span_id: pending.spanId,
          ...(this._traces.get(callbackContext.invocationId)?.spanId
            ? { $ai_parent_id: this._traces.get(callbackContext.invocationId)?.spanId }
            : {}),
          $ai_span_name: pending.name,
          $ai_input_state: withPrivacyMode(this._client, this._privacyMode, pending.input),
          $ai_latency: (Date.now() - pending.startTime) / 1000,
          ...(callbackContext.sessionId ? { $ai_session_id: callbackContext.sessionId } : {}),
          ...(callbackContext.agentName ? { $ai_agent_name: callbackContext.agentName } : {}),
        })
      }
    } catch (error) {
      this._handleError(error)
    }
    return undefined
  }

  override async beforeModelCallback({
    callbackContext,
    llmRequest,
  }: {
    callbackContext: Context
    llmRequest: LlmRequest
  }): Promise<LlmResponse | undefined> {
    try {
      const key = this._pendingKey(callbackContext)
      await this._flushFinishedCalls(key)
      this._finishedCalls.delete(callbackContext.eventActions)
      await this._evictStalePending()
      this._rememberContext(callbackContext)
      const pending = this._createPendingCall(callbackContext, llmRequest)
      const queue = this._pending.get(key)
      if (queue) {
        queue.push(pending)
      } else {
        this._pending.set(key, [pending])
      }
    } catch (error) {
      this._handleError(error)
    }
    return undefined
  }

  override async afterModelCallback({
    callbackContext,
    llmResponse,
  }: {
    callbackContext: Context
    llmResponse: LlmResponse
  }): Promise<LlmResponse | undefined> {
    try {
      // ADK can send one more response for a stream that already reported its finish.
      if (this._finishedCalls.has(callbackContext.eventActions)) {
        return undefined
      }

      const pending = this._peekPending(callbackContext)
      const streamed = pending?.streamed ?? createStreamedModelResponse(false)
      recordModelMetadata(streamed, llmResponse)

      if (llmResponse.partial) {
        this._markFirstToken(pending, llmResponse)
        appendPartialText(streamed, llmResponse)
        if (pending && llmResponse.finishReason) {
          this._holdFinishedCall(pending, llmResponse)
        }
        return undefined
      }

      if (this._isNonTerminalStreamResponse(llmResponse)) {
        this._markFirstToken(pending, llmResponse)
        appendStreamedParts(streamed, llmResponse)
        return undefined
      }

      if (pending && expectsClosingResponse(streamed, llmResponse)) {
        this._markFirstToken(pending, llmResponse)
        this._holdFinishedCall(pending, llmResponse)
        return undefined
      }

      this._removePending(pending)
      if (pending && streamed.finish?.partial) {
        pending.finishTime = undefined
      }
      await this._captureModelResponse(callbackContext, pending, streamed, llmResponse)
    } catch (error) {
      this._handleError(error)
    }
    return undefined
  }

  override async onModelErrorCallback({
    callbackContext,
    llmRequest,
    error,
  }: {
    callbackContext: Context
    llmRequest: LlmRequest
    error: Error
  }): Promise<LlmResponse | undefined> {
    try {
      const interrupted = this._peekPending(callbackContext)
      if (interrupted?.streamed.finish) {
        this._releaseFinish(interrupted)
      }
      await this._flushFinishedCalls(this._pendingKey(callbackContext))
      this._finishedCalls.delete(callbackContext.eventActions)
      const pending = this._peekPending(callbackContext)
      this._removePending(pending)
      await this._capture(callbackContext, {
        pending: pending ?? this._createPendingCall(callbackContext, llmRequest),
        output: [],
        model: llmRequest.model,
        usage: pending?.streamed.usage,
        error,
      })
    } catch (captureError) {
      this._handleError(captureError)
    }
    return undefined
  }

  override async beforeToolCallback({
    tool,
    toolArgs,
    toolContext,
  }: {
    tool: BaseTool
    toolArgs: Record<string, unknown>
    toolContext: Context
  }): Promise<Record<string, unknown> | undefined> {
    try {
      await this._evictStalePending()
      this._rememberContext(toolContext)
      const key = this._toolKey(toolContext, tool.name)
      const pending: PendingToolCall = {
        startTime: Date.now(),
        spanId: toolContext.functionCallId ?? uuidv4(),
        name: tool.name,
        input: toolArgs,
      }
      const queue = this._pendingTools.get(key)
      if (queue) {
        queue.push(pending)
      } else {
        this._pendingTools.set(key, [pending])
      }
    } catch (error) {
      this._handleError(error)
    }
    return undefined
  }

  override async afterToolCallback({
    tool,
    toolContext,
    result,
  }: {
    tool: BaseTool
    toolArgs: Record<string, unknown>
    toolContext: Context
    result: Record<string, unknown>
  }): Promise<Record<string, unknown> | undefined> {
    try {
      const pending = this._takePendingTool(this._toolKey(toolContext, tool.name))
      if (pending) {
        await this._captureToolSpan(toolContext, pending, result)
      }
    } catch (error) {
      this._handleError(error)
    }
    return undefined
  }

  override async onToolErrorCallback({
    tool,
    toolContext,
    error,
  }: {
    tool: BaseTool
    toolArgs: Record<string, unknown>
    toolContext: Context
    error: Error
  }): Promise<Record<string, unknown> | undefined> {
    try {
      const pending = this._takePendingTool(this._toolKey(toolContext, tool.name))
      if (pending) {
        await this._captureToolSpan(toolContext, pending, undefined, error)
      }
    } catch (captureError) {
      this._handleError(captureError)
    }
    return undefined
  }

  private _createPendingCall(context: Context, llmRequest: LlmRequest): PendingModelCall {
    const streamingMode = context.invocationContext?.runConfig?.streamingMode
    return {
      startTime: Date.now(),
      context,
      spanId: uuidv4(),
      input: this._formatInput(llmRequest),
      model: llmRequest.model,
      modelParameters: extractModelParameters(llmRequest.config),
      tools: extractTools(llmRequest),
      streamed: createStreamedModelResponse(
        streamingMode == null ? undefined : String(streamingMode) === 'sse',
        llmRequest.model
      ),
    }
  }

  private _holdFinishedCall(pending: PendingModelCall, llmResponse: LlmResponse): void {
    holdModelFinish(pending.streamed, llmResponse)
    pending.finishTime = Date.now()
    clearTimeout(pending.flushTimer)
    pending.flushTimer = setTimeout(() => void this._captureFinishedCall(pending), MAX_FINISH_HOLD_MS)
    if (typeof pending.flushTimer === 'object') {
      pending.flushTimer.unref?.()
    }
  }

  private _releaseFinish(pending: PendingModelCall): void {
    clearTimeout(pending.flushTimer)
    pending.streamed.finish = undefined
    pending.finishTime = undefined
  }

  private async _flushFinishedCalls(key: string): Promise<void> {
    const finished = (this._pending.get(key) ?? []).filter((pending) => pending.streamed.finish)
    for (const pending of finished) {
      await this._captureFinishedCall(pending)
    }
  }

  private async _captureFinishedCall(pending: PendingModelCall): Promise<void> {
    if (!this._removePending(pending)) {
      return
    }
    try {
      await this._captureModelResponse(pending.context, pending, pending.streamed, pending.streamed.finish ?? {})
    } catch (error) {
      this._handleError(error)
    }
  }

  private async _captureModelResponse(
    context: Context,
    pending: PendingModelCall | undefined,
    streamed: StreamedModelResponse,
    llmResponse: LlmResponse
  ): Promise<void> {
    const { finishReason, errorCode, errorMessage } = resolveModelFinish(streamed, llmResponse)
    if ((finishReason || errorCode) && hasEventActions(context)) {
      this._finishedCalls.add(context.eventActions)
    }

    const output = this._formatOutput(mergeStreamedParts(streamed, llmResponse))
    const isFailure = !!errorCode && (errorCode !== finishReason || output.length === 0)
    const error = isFailure ? new Error(errorMessage ?? String(errorCode)) : undefined

    await this._capture(context, {
      pending,
      output: error ? [] : output,
      model: streamed.modelVersion ?? pending?.model,
      usage: streamed.usage,
      stopReason: finishReason ? String(finishReason) : undefined,
      error,
    })
  }

  private async _capture(
    callbackContext: Context,
    args: {
      pending?: PendingModelCall
      output: unknown
      model?: string
      usage?: LlmResponse['usageMetadata']
      stopReason?: string
      error?: unknown
    }
  ): Promise<void> {
    const { pending, output, model, usage, stopReason, error } = args
    const latency = pending ? ((pending.finishTime ?? Date.now()) - pending.startTime) / 1000 : undefined
    const timeToFirstToken =
      pending?.firstTokenTime !== undefined ? (pending.firstTokenTime - pending.startTime) / 1000 : undefined

    const finishedAt = pending?.finishTime !== undefined ? new Date(pending.finishTime) : undefined

    await captureAiGenerationAt(this._client, finishedAt, {
      distinctId: this._resolveDistinctId(callbackContext),
      traceId: callbackContext.invocationId,
      model,
      provider: this._provider,
      baseURL: null,
      input: pending?.input ?? [],
      output,
      latency,
      timeToFirstToken,
      modelParameters: pending?.modelParameters,
      usage: mapGeminiUsage(usage),
      stopReason,
      tools: pending?.tools,
      groups: this._groups,
      options: this._eventOptions,
      privacyMode: this._privacyMode,
      captureImmediate: this._captureImmediate,
      onError: this._onError,
      properties: {
        $ai_framework: 'google-adk',
        $ai_span_id: pending?.spanId ?? uuidv4(),
        ...(this._parentSpanId(callbackContext) ? { $ai_parent_id: this._parentSpanId(callbackContext) } : {}),
        ...(callbackContext.sessionId ? { $ai_session_id: callbackContext.sessionId } : {}),
        ...(callbackContext.agentName
          ? { $ai_agent_name: callbackContext.agentName, $ai_span_name: callbackContext.agentName }
          : {}),
        ...this._properties,
      },
      error,
    })
  }

  private async _captureToolSpan(
    context: Context,
    pending: PendingToolCall,
    result?: Record<string, unknown>,
    error?: Error
  ): Promise<void> {
    await this._captureLifecycleEvent('$ai_span', this._resolveDistinctId(context), {
      $ai_trace_id: context.invocationId,
      $ai_span_id: pending.spanId,
      ...(this._parentSpanId(context) ? { $ai_parent_id: this._parentSpanId(context) } : {}),
      $ai_span_name: pending.name,
      $ai_input_state: withPrivacyMode(this._client, this._privacyMode, pending.input),
      ...(result !== undefined ? { $ai_output_state: withPrivacyMode(this._client, this._privacyMode, result) } : {}),
      $ai_latency: (Date.now() - pending.startTime) / 1000,
      ...(context.sessionId ? { $ai_session_id: context.sessionId } : {}),
      ...(context.agentName ? { $ai_agent_name: context.agentName } : {}),
      ...(error
        ? {
            $ai_is_error: true,
            $ai_error: formatAiError(error, isPrivacyModeEnabled(this._client, this._privacyMode)),
          }
        : {}),
    })
  }

  private async _captureLifecycleEvent(
    event: '$ai_trace' | '$ai_span',
    distinctId: string | undefined,
    properties: Record<string, unknown>
  ): Promise<void> {
    const eventProperties = {
      $ai_lib: 'posthog-ai',
      $ai_lib_version: version,
      $ai_framework: 'google-adk',
      ...properties,
      ...this._properties,
    }
    const message: EventMessage = {
      distinctId: distinctId ?? String(properties.$ai_trace_id),
      event,
      ...eventOptionFields(this._client, eventProperties, this._eventOptions, !distinctId),
      groups: this._groups,
    }

    if (this._captureImmediate) {
      await captureAiEventImmediate(this._client, message)
    } else {
      captureAiEvent(this._client, message)
    }
  }

  private _resolveDistinctId(context: Context): string | undefined {
    const configured = typeof this._distinctId === 'function' ? this._distinctId(context) : this._distinctId
    return userDistinctId(configured) ?? userDistinctId(context.userId)
  }

  private _resolveInvocationDistinctId(context: InvocationContext): string | undefined {
    const configured = typeof this._distinctId === 'string' ? this._distinctId : undefined
    return userDistinctId(configured) ?? userDistinctId(context.userId)
  }

  private _rememberContext(context: Context): void {
    const trace = this._traces.get(context.invocationId)
    if (trace) {
      trace.distinctId = this._resolveDistinctId(context)
      trace.sessionId = context.sessionId || trace.sessionId
    }
  }

  private _parentSpanId(context: Context): string | undefined {
    return (
      this._pendingAgents.get(this._pendingKey(context))?.[0]?.spanId ?? this._traces.get(context.invocationId)?.spanId
    )
  }

  private _pendingKey(context: Context): string {
    return [context.invocationId, context.invocationContext?.branch ?? '', context.agentName].join('\0')
  }

  private _toolKey(context: Context, toolName: string): string {
    return [this._pendingKey(context), context.functionCallId ?? '', toolName].join('\0')
  }

  private _peekPending(context: Context): PendingModelCall | undefined {
    const queue = this._pending.get(this._pendingKey(context))
    return hasEventActions(context)
      ? queue?.find((pending) => pending.context.eventActions === context.eventActions)
      : queue?.[0]
  }

  private _removePending(pending: PendingModelCall | undefined): boolean {
    if (!pending) {
      return false
    }
    clearTimeout(pending.flushTimer)
    const key = this._pendingKey(pending.context)
    const queue = this._pending.get(key)
    const index = queue?.indexOf(pending) ?? -1
    if (!queue || index === -1) {
      return false
    }
    queue.splice(index, 1)
    if (queue.length === 0) {
      this._pending.delete(key)
    }
    return true
  }

  private _takePendingAgent(key: string): PendingAgentCall | undefined {
    const queue = this._pendingAgents.get(key)
    if (!queue || queue.length === 0) {
      return undefined
    }
    const pending = queue.shift()
    if (queue.length === 0) {
      this._pendingAgents.delete(key)
    }
    return pending
  }

  private _takePendingTool(key: string): PendingToolCall | undefined {
    const queue = this._pendingTools.get(key)
    if (!queue || queue.length === 0) {
      return undefined
    }
    const pending = queue.shift()
    if (queue.length === 0) {
      this._pendingTools.delete(key)
    }
    return pending
  }

  private _markFirstToken(pending: PendingModelCall | undefined, llmResponse: LlmResponse): void {
    if (!pending || pending.firstTokenTime !== undefined) {
      return
    }
    const hasOutput = llmResponse.content?.parts?.some(
      (part) => !!part.text || !!part.functionCall || !!part.inlineData || !!buildGeminiPartBlock(part)
    )
    if (hasOutput) {
      pending.firstTokenTime = Date.now()
    }
  }

  private _isNonTerminalStreamResponse(llmResponse: LlmResponse): boolean {
    if (llmResponse.turnComplete === false) {
      return true
    }
    return (
      llmResponse.partial === false &&
      llmResponse.turnComplete !== true &&
      llmResponse.content !== undefined &&
      llmResponse.finishReason === undefined &&
      llmResponse.errorCode === undefined
    )
  }

  private async _evictStalePending(): Promise<void> {
    const cutoff = Date.now() - MAX_PENDING_AGE_MS
    const discarded = this._discardPendingCalls((pending) => pending.startTime < cutoff)
    this._evictStaleQueueEntries(this._pendingAgents, cutoff)
    this._evictStaleQueueEntries(this._pendingTools, cutoff)
    for (const [invocationId, trace] of this._traces) {
      if (trace.startTime < cutoff) {
        this._traces.delete(invocationId)
      }
    }
    await discarded
  }

  // Runs synchronously up to the captures, so callers can drop the parent spans before awaiting it.
  private async _discardPendingCalls(isDiscarded: (pending: PendingModelCall) => boolean): Promise<void> {
    const discarded = [...this._pending.values()].flat().filter(isDiscarded)
    await Promise.all(
      discarded.map((pending) =>
        pending.streamed.finish ? this._captureFinishedCall(pending) : this._removePending(pending)
      )
    )
  }

  private _evictStaleQueueEntries<T extends { startTime: number }>(queues: Map<string, T[]>, cutoff: number): void {
    for (const [key, queue] of queues) {
      const active = queue.filter((entry) => entry.startTime >= cutoff)
      if (active.length > 0) {
        queues.set(key, active)
      } else {
        queues.delete(key)
      }
    }
  }

  private async _clearPendingInvocation(invocationId: string): Promise<void> {
    const prefix = `${invocationId}\0`
    const discarded = this._discardPendingCalls(({ context }) => context.invocationId === invocationId)
    for (const key of this._pendingAgents.keys()) {
      if (key.startsWith(prefix)) {
        this._pendingAgents.delete(key)
      }
    }
    for (const key of this._pendingTools.keys()) {
      if (key.startsWith(prefix)) {
        this._pendingTools.delete(key)
      }
    }
    this._traces.delete(invocationId)
    await discarded
  }

  private _formatInput(llmRequest: LlmRequest): FormattedMessage[] {
    const contents = (sanitizeGemini(llmRequest.contents, this._client) as Content[]) ?? []
    const messages = Array.isArray(contents) ? contents.map((content) => formatContent(content, this._client)) : []

    const systemInstruction = extractSystemInstruction(llmRequest)
    if (systemInstruction && !messages.some((message) => message.role === 'system')) {
      return [{ role: 'system', content: systemInstruction }, ...messages]
    }
    return messages
  }

  private _formatOutput(parts: Part[]): FormattedMessage[] {
    // Reuse the Gemini response formatter (text/functionCall/inlineData +
    // base64 redaction) by adapting the ADK response into a candidates shape.
    return formatResponseGemini({ candidates: [{ content: { parts } }] }, this._client)
  }

  private _handleError(error: unknown): void {
    try {
      this._onError?.(error)
    } catch {
      // The plugin must never throw into the ADK model flow.
    }
  }
}

function hasEventActions({ eventActions }: Context): boolean {
  return typeof eventActions === 'object' && eventActions !== null
}

/** Map a genai content role to PostHog's convention (`model` -> `assistant`). */
function mapRole(role: string | undefined): string {
  if (role === 'model') {
    return 'assistant'
  }
  return role ?? 'user'
}

function formatContent(content: Content, client: PostHog): FormattedMessage {
  const parts = Array.isArray(content?.parts) ? content.parts : []
  const blocks: FormattedContent = []

  for (const part of parts as Array<Record<string, any>>) {
    if (part == null) {
      continue
    }
    if (part.thought === true && part.text) {
      blocks.push({ type: 'reasoning', text: String(part.text) })
    } else if (part.text) {
      blocks.push({ type: 'text', text: String(part.text) })
    } else if (part.functionCall) {
      blocks.push({
        type: 'function',
        id: part.functionCall.id,
        function: {
          name: part.functionCall.name,
          arguments: part.functionCall.args ?? {},
        },
      })
    } else if (part.functionResponse) {
      blocks.push({ type: 'text', text: toContentString(part.functionResponse.response ?? part.functionResponse) })
    } else if (part.inlineData) {
      blocks.push(formatInlineDataBlock(part.inlineData, client))
    } else {
      const block = buildGeminiPartBlock(part)
      if (block) {
        blocks.push(block)
      }
    }
  }

  return { role: mapRole(content?.role), content: blocks }
}

/** Extract the system instruction text from an LlmRequest's config, if any. */
function extractSystemInstruction(llmRequest: LlmRequest): string | null {
  const systemInstruction = (llmRequest.config as { systemInstruction?: unknown } | undefined)?.systemInstruction
  if (!systemInstruction) {
    return null
  }
  if (typeof systemInstruction === 'string') {
    return systemInstruction
  }
  const asObject = systemInstruction as { text?: unknown; parts?: unknown }
  if (typeof asObject.text === 'string') {
    return asObject.text
  }
  const parts = Array.isArray(asObject.parts)
    ? asObject.parts
    : Array.isArray(systemInstruction)
      ? systemInstruction
      : []
  const textParts = parts.flatMap((part: unknown) => {
    if (typeof part === 'string') {
      return [part]
    }
    if (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string') {
      return [(part as { text: string }).text]
    }
    return []
  })
  return textParts.length > 0 ? textParts.join('') : null
}

const MODEL_PARAM_KEYS = [
  'temperature',
  'topP',
  'topK',
  'maxOutputTokens',
  'candidateCount',
  'stopSequences',
  'presencePenalty',
  'frequencyPenalty',
  'seed',
] as const

function extractModelParameters(config: LlmRequest['config']): Record<string, unknown> {
  const params: Record<string, unknown> = {}
  if (!config || typeof config !== 'object') {
    return params
  }
  const source = config as Record<string, unknown>
  for (const key of MODEL_PARAM_KEYS) {
    if (source[key] !== undefined) {
      params[key] = source[key]
    }
  }
  return params
}

function extractTools(llmRequest: LlmRequest): unknown[] | null {
  const tools = (llmRequest.config as { tools?: unknown } | undefined)?.tools
  return Array.isArray(tools) && tools.length > 0 ? tools : null
}
