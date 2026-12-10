import * as genai from '@google/genai'
import type { GoogleGenAI } from '@google/genai'
import type { PostHog } from 'posthog-node'
import { captureAiGeneration } from '../captureAiGeneration'
import { sanitizeGemini } from '../sanitization'
import type { FormattedMessage, TokenUsage } from '../types'
import { extractPosthogParams, withPrivacyMode, type MonitoringParams } from '../utils'

type Create = GoogleGenAI['interactions']['create']
type CreateParams = Parameters<Create>[0]
type ForegroundParams = CreateParams & { model: string; agent?: never; background?: false }
type CreateOptions = Parameters<Create>[1]
type CreateResult = Awaited<ReturnType<Create>>
type Interaction = Exclude<CreateResult, AsyncIterable<unknown>>
type InteractionStream = Extract<CreateResult, AsyncIterable<unknown>>
type InteractionEvent = InteractionStream extends AsyncIterable<infer Event> ? Event : never

type RecordValue = Record<string, unknown>

function record(value: unknown): RecordValue | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as RecordValue) : undefined
}

function string(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function number(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function isStream(value: unknown): value is AsyncIterable<InteractionEvent> {
  return value !== null && typeof value === 'object' && Symbol.asyncIterator in value
}

function usageFromInteraction(value: unknown, model?: string): TokenUsage {
  const usage = record(value)
  if (!usage) return {}

  const cached = number(usage.total_cached_tokens)
  const toolUse = number(usage.total_tool_use_tokens)

  const searches = Array.isArray(usage.grounding_tool_count)
    ? usage.grounding_tool_count.reduce((total, entry) => {
        const grounding = record(entry)
        return total + (grounding?.type === 'google_search' ? (number(grounding.count) ?? 0) : 0)
      }, 0)
    : undefined
  const modelMajor = /^(?:models\/)?gemini-(\d+)/.exec(model ?? '')?.[1]
  const webSearchCount = modelMajor === undefined ? undefined : Number(modelMajor) >= 3 ? searches : searches ? 1 : 0
  return {
    // Tool-use tokens are billed as input but reported outside total_input_tokens.
    inputTokens:
      toolUse === undefined ? number(usage.total_input_tokens) : (number(usage.total_input_tokens) ?? 0) + toolUse,
    outputTokens: number(usage.total_output_tokens),
    reasoningTokens: number(usage.total_thought_tokens),
    cacheReadInputTokens: cached,
    ...(cached !== undefined ? { cacheReportingExclusive: false } : {}),
    webSearchCount,
    rawUsage: usage,
  }
}

function functionArguments(value: unknown): string | RecordValue {
  if (typeof value !== 'string') return record(value) ?? {}
  try {
    return record(JSON.parse(value)) ?? value
  } catch {
    return value
  }
}

function outputFromSteps(steps: unknown, fallbackText?: string): FormattedMessage[] {
  const content: unknown[] = []
  if (Array.isArray(steps)) {
    for (const rawStep of steps) {
      const step = record(rawStep)
      if (step?.type === 'thought' && Array.isArray(step.summary)) {
        // Thought summaries are captured as reasoning, like thought parts in generateContent.
        const text = step.summary
          .map((part) => {
            const summary = record(part)
            return summary?.type === 'text' ? (string(summary.text) ?? '') : ''
          })
          .join('')
        if (text) content.push({ type: 'reasoning', text })
      } else if (step?.type === 'model_output' && Array.isArray(step.content)) {
        content.push(...step.content)
      } else if (step?.type === 'function_call' && string(step.name)) {
        content.push({
          type: 'function',
          id: string(step.id),
          function: { name: step.name, arguments: functionArguments(step.arguments) },
        })
      }
    }
  }
  if (content.length === 0 && fallbackText) content.push({ type: 'text', text: fallbackText })
  return content.length ? [{ role: 'assistant', content }] : []
}

function inputFromRequest(input: unknown, systemInstruction?: unknown): FormattedMessage[] {
  const messages: FormattedMessage[] = []
  if (typeof systemInstruction === 'string') messages.push({ role: 'system', content: systemInstruction })

  let userContent: unknown[] = []
  const flushUserContent = () => {
    if (userContent.length) messages.push({ role: 'user', content: userContent })
    userContent = []
  }

  for (const part of Array.isArray(input) ? input : [input]) {
    const step = record(part)
    if (
      step?.type === 'text' ||
      step?.type === 'image' ||
      step?.type === 'audio' ||
      step?.type === 'video' ||
      step?.type === 'document'
    ) {
      userContent.push(part)
      continue
    }
    flushUserContent()
    if (step?.type === 'function_result') {
      messages.push({
        role: 'tool',
        content: [
          {
            type: 'tool_result',
            tool_use_id: step.call_id,
            content: step.result,
          },
        ],
      })
    } else if (step?.type === 'user_input') {
      messages.push({ role: 'user', content: step.content ?? [part] })
    } else if (step?.type === 'model_output') {
      messages.push({ role: 'assistant', content: step.content ?? [part] })
    } else if (step?.type === 'function_call') {
      const output = outputFromSteps([part])
      messages.push(...(output.length ? output : [{ role: 'assistant', content: [part] }]))
    } else {
      messages.push({ role: 'user', content: part })
    }
  }
  flushUserContent()
  return messages
}

function safeTools(tools: unknown): unknown[] | undefined {
  if (!Array.isArray(tools)) return undefined
  return tools.map((tool) => ({ type: string(record(tool)?.type), name: string(record(tool)?.name) }))
}

// Interactions usage lists merge by these keys when continuation hops are summed.
const USAGE_LIST_KEYS: Record<string, [string, string]> = {
  cached_tokens_by_modality: ['modality', 'tokens'],
  input_tokens_by_modality: ['modality', 'tokens'],
  output_tokens_by_modality: ['modality', 'tokens'],
  tool_use_tokens_by_modality: ['modality', 'tokens'],
  grounding_tool_count: ['type', 'count'],
}

// Each automatic-continuation hop is billed separately, so sum hops like the SDK does for unary calls.
function mergeHopUsage(usages: RecordValue[]): RecordValue | undefined {
  if (usages.length <= 1) return usages[0]
  const merged: RecordValue = { ...usages[usages.length - 1] }
  for (const name of new Set(usages.flatMap((usage) => Object.keys(usage)))) {
    const values = usages.map((usage) => usage[name]).filter((value) => value !== undefined && value !== null)
    if (values.every((value) => number(value) !== undefined)) {
      merged[name] = values.reduce((total: number, value) => total + (value as number), 0)
    } else if (USAGE_LIST_KEYS[name] && values.every(Array.isArray)) {
      const [keyName, valueName] = USAGE_LIST_KEYS[name]
      const entries = new Map<unknown, RecordValue>()
      for (const entry of (values as unknown[][]).flat()) {
        const item = record(entry)
        if (!item) continue
        const existing = entries.get(item[keyName])
        const total = number(existing?.[valueName])
        const value = number(item[valueName])
        entries.set(
          item[keyName],
          existing && total !== undefined && value !== undefined
            ? { ...existing, [valueName]: total + value }
            : (existing ?? item)
        )
      }
      merged[name] = [...entries.values()]
    }
  }
  const initialInputTokens = usages[0].initial_input_tokens ?? usages[0].total_input_tokens
  if (initialInputTokens !== undefined) merged.initial_input_tokens = initialInputTokens
  return merged
}

function positive(value: unknown): number | undefined {
  const result = number(value)
  return result !== undefined && result > 0 ? result : undefined
}

interface StreamAbort {
  options: CreateOptions
  abort: () => void
  resumeHopTimer: () => void
  pauseHopTimer: () => void
  resetHopTimer: () => void
}

function createStreamAbort(options: CreateOptions, clientTimeout?: number): StreamAbort | undefined {
  const requestOptions = record(options) ?? {}
  const fetchOptions = record(requestOptions.fetch_options) ?? record(requestOptions.fetchOptions)
  const callerSignal = requestOptions.signal ?? fetchOptions?.signal
  if (callerSignal !== undefined && callerSignal !== null && !(callerSignal instanceof AbortSignal)) return undefined

  const cancellation = new AbortController()
  const signals: AbortSignal[] = [cancellation.signal]
  if (callerSignal) signals.push(callerSignal)
  // The SDK drops its HTTP timeouts when a request carries a signal, so the wrapper enforces them instead.
  // A request timeout bounds the whole call, matching the SDK's continuation deadline.
  const requestTimeout = callerSignal
    ? undefined
    : (positive(requestOptions.timeout_ms) ?? positive(requestOptions.timeout))
  if (requestTimeout !== undefined) signals.push(AbortSignal.timeout(requestTimeout))
  // The client timeout applies to each continuation hop, so it restarts at every hop boundary.
  // Unlike the SDK, retries within one hop share that hop's budget.
  const hopTimeout = callerSignal || requestTimeout !== undefined ? undefined : positive(clientTimeout)
  const hopTimer = hopTimeout === undefined ? undefined : new AbortController()
  if (hopTimer) signals.push(hopTimer.signal)

  // The hop budget only runs while the wrapper waits on the provider, so a slow reader cannot exhaust it.
  let timer: ReturnType<typeof setTimeout> | undefined
  let remaining = hopTimeout ?? 0
  let resumedAt = 0
  const pauseHopTimer = () => {
    if (timer === undefined) return
    clearTimeout(timer)
    timer = undefined
    remaining = Math.max(0, remaining - (Date.now() - resumedAt))
  }
  const resumeHopTimer = () => {
    if (!hopTimer || hopTimer.signal.aborted || timer !== undefined) return
    resumedAt = Date.now()
    timer = setTimeout(
      () => hopTimer.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError')),
      remaining
    )
    // Like AbortSignal.timeout, an abandoned stream's timer must not keep the process alive.
    if (typeof timer === 'object') timer.unref?.()
  }
  const resetHopTimer = () => {
    pauseHopTimer()
    remaining = hopTimeout ?? 0
  }
  resumeHopTimer()

  const signal = signals.length === 1 ? cancellation.signal : AbortSignal.any(signals)
  const providerOptions: CreateOptions = { ...requestOptions, signal }
  return {
    options: providerOptions,
    abort: () => cancellation.abort(),
    resumeHopTimer,
    pauseHopTimer,
    resetHopTimer,
  }
}

// @google/genai 2.32 added automatic continuation (and this export). Its streams queue cancellation behind a
// pending network read, so only they need a request abort signal. Older SDKs keep their own timeout behaviour.
const needsRequestAbort = 'ContinuationInterruptedError' in genai

function isFailure(status: unknown): boolean {
  return status === 'failed' || status === 'cancelled' || status === 'incomplete' || status === 'budget_exceeded'
}

interface StreamStep {
  type?: unknown
  id?: unknown
  name?: unknown
  content?: unknown[]
  summary?: unknown[]
  arguments?: unknown
  argumentChunks?: string
}

export class WrappedInteractions {
  constructor(
    private readonly client: GoogleGenAI,
    private readonly phClient: PostHog,
    private readonly clientTimeout?: number
  ) {}

  public create(
    params: ForegroundParams & MonitoringParams & { stream: true },
    options?: CreateOptions
  ): Promise<ReadableStream<InteractionEvent> & AsyncIterable<InteractionEvent>>
  public create(
    params: ForegroundParams & MonitoringParams & { stream?: false },
    options?: CreateOptions
  ): Promise<Interaction>
  public create(
    params: ForegroundParams & MonitoringParams,
    options?: CreateOptions
  ): Promise<Interaction | (ReadableStream<InteractionEvent> & AsyncIterable<InteractionEvent>)>
  public async create(
    params: ForegroundParams & MonitoringParams,
    options?: CreateOptions
  ): Promise<Interaction | (ReadableStream<InteractionEvent> & AsyncIterable<InteractionEvent>)> {
    const { providerParams, posthogParams } = extractPosthogParams(params)
    const request = providerParams as CreateParams
    const requestData = record(request) ?? {}
    if (requestData.background === true || typeof requestData.model !== 'string' || requestData.agent !== undefined) {
      throw new Error('Gemini Interactions tracing supports foreground model calls only')
    }
    const startTime = Date.now()

    const capture = async (
      interaction?: RecordValue,
      error?: unknown,
      output?: FormattedMessage[],
      firstTokenTime?: number
    ) => {
      try {
        const privateCapture = withPrivacyMode(this.phClient, posthogParams.privacyMode, false) === null
        const model = string(interaction?.model) ?? string(requestData.model)
        const generationConfig = record(requestData.generation_config)
        const modelParameters = privateCapture
          ? {}
          : {
              ...(number(generationConfig?.max_output_tokens) !== undefined
                ? { max_tokens: generationConfig?.max_output_tokens }
                : {}),
              ...(string(generationConfig?.thinking_level) !== undefined
                ? { thinking_level: generationConfig?.thinking_level }
                : {}),
            }
        await captureAiGeneration(this.phClient, {
          ...posthogParams,
          model,
          provider: 'gemini',
          input: privateCapture
            ? null
            : inputFromRequest(
                sanitizeGemini(requestData.input, this.phClient),
                sanitizeGemini(requestData.system_instruction, this.phClient)
              ),
          output: privateCapture
            ? null
            : sanitizeGemini(
                output ?? outputFromSteps(interaction?.steps, string(interaction?.output_text)),
                this.phClient
              ),
          latency: (Date.now() - startTime) / 1000,
          timeToFirstToken: firstTokenTime === undefined ? undefined : (firstTokenTime - startTime) / 1000,
          baseURL: 'https://generativelanguage.googleapis.com',
          modelParameters,
          completionId: string(interaction?.id),
          stopReason: string(interaction?.status),
          servedServiceTier: string(interaction?.service_tier),
          usage: usageFromInteraction(interaction?.usage, model),
          tools: privateCapture ? undefined : safeTools(requestData.tools),
          error: privateCapture && error ? new Error('Gemini interaction failed') : error,
        })
      } catch {
        // Telemetry preparation is best effort, including getters, redaction, and capture.
        // Never replace a provider result/error or expose content in diagnostics.
      }
    }

    let streamAbort: StreamAbort | undefined
    try {
      if (!this.client.interactions?.create) {
        throw new Error('Gemini Interactions requires @google/genai 2.18.0 or newer')
      }

      streamAbort =
        needsRequestAbort && requestData.stream === true && typeof AbortSignal.any === 'function'
          ? createStreamAbort(options, this.clientTimeout)
          : undefined
      const providerOptions = streamAbort ? streamAbort.options : options
      const result = await (providerOptions === undefined
        ? this.client.interactions.create(request)
        : this.client.interactions.create(request, providerOptions))
      if (requestData.stream === true) {
        if (!isStream(result)) throw new Error('Gemini Interactions did not return a stream')
        streamAbort?.pauseHopTimer()
        return this.wrapStream(result, capture, streamAbort)
      }
      if (isStream(result)) throw new Error('Gemini Interactions returned an unexpected stream')

      const interaction = record(result)
      let unsupportedSchema = false
      try {
        unsupportedSchema = Array.isArray(interaction?.outputs) && !Array.isArray(interaction?.steps)
      } catch {
        // Incidental observation failures must not reject a successful provider result.
        return result as Interaction
      }
      if (unsupportedSchema) {
        throw new Error('Gemini Interactions GA schema requires @google/genai 2.18.0 or newer')
      }
      try {
        const status = interaction?.status
        if (status !== 'queued' && status !== 'in_progress') {
          await capture(interaction, isFailure(status) ? new Error(`Gemini interaction ${status}`) : undefined)
        }
      } catch {
        // Reading a provider's status is telemetry preparation too.
      }
      return result as Interaction
    } catch (error) {
      streamAbort?.pauseHopTimer()
      let partialInteraction: RecordValue | undefined
      try {
        // @google/genai 2.32 reports the completed, billed hops of an interrupted unary continuation.
        partialInteraction = record(record(error)?.partialInteraction)
      } catch {
        // Reading the error is telemetry preparation and must not replace it.
      }
      await capture(partialInteraction, error)
      throw error
    }
  }

  private wrapStream(
    stream: AsyncIterable<InteractionEvent>,
    capture: (
      interaction?: RecordValue,
      error?: unknown,
      output?: FormattedMessage[],
      firstTokenTime?: number
    ) => Promise<void>,
    streamAbort: StreamAbort | undefined
  ): ReadableStream<InteractionEvent> & AsyncIterable<InteractionEvent> {
    // Use the SDK stream's reader: an async generator would queue cancellation behind its next().
    const reader =
      'getReader' in stream && typeof stream.getReader === 'function'
        ? (stream as ReadableStream<InteractionEvent> & AsyncIterable<InteractionEvent>).getReader()
        : undefined
    const iterator = reader ? undefined : stream[Symbol.asyncIterator]()
    let readerReleased = false
    let errorIterator: AsyncIterator<InteractionEvent> | undefined
    let readError: unknown
    const next = async () => {
      if (!reader) return iterator!.next()
      try {
        return await reader.read()
      } catch (providerError) {
        if (closed) throw providerError
        readError = providerError
        release()
        try {
          errorIterator = stream[Symbol.asyncIterator]()
        } catch {
          throw providerError
        }
        try {
          // The SDK normalizes errors in its iterator, but not in getReader().
          // An errored stream retains its error: this read performs no provider I/O.
          await errorIterator.next()
        } finally {
          try {
            await errorIterator.return?.()
          } catch {
            // Cleanup cannot replace the error from the read.
          }
        }
        throw providerError
      }
    }
    const cancelSource = async (reason?: unknown) => {
      if (reader && !readerReleased) await reader.cancel(reason)
      else if (reader) {
        // A failed read already released the reader for SDK error normalization.
        // Its iterator owns the lock now; never cancel through the stale reader.
        try {
          await errorIterator?.return?.()
        } catch {
          // The provider stream has already failed; its read error remains authoritative.
        }
        throw readError
      } else await iterator?.return?.()
    }
    const release = () => {
      if (readerReleased) return
      try {
        reader?.releaseLock()
        readerReleased = true
      } catch {
        // Cleanup must not replace the provider outcome.
      }
    }

    let interaction: RecordValue | undefined
    let latestUsage: RecordValue | undefined
    let finalUsage: RecordValue | undefined
    const previousHopUsages: RecordValue[] = []
    let stepOffset = 0
    let hops = 1
    let hopBoundary = false
    let error: unknown
    let firstTokenTime: number | undefined
    const steps = new Map<number, StreamStep>()
    let completed = false
    let closed = false
    let cancelled = false
    let captured = false

    const stepIndex = (value: unknown) => {
      const index = number(value)
      return index === undefined ? undefined : index + stepOffset
    }

    const observe = (event: InteractionEvent) => {
      let schemaError: Error | undefined
      try {
        const item = record(event)
        const eventType = item?.event_type
        if (
          eventType === 'interaction.start' ||
          eventType === 'interaction.complete' ||
          eventType === 'interaction.delta' ||
          (typeof eventType === 'string' && eventType.startsWith('content.'))
        ) {
          schemaError = new Error('Gemini Interactions GA schema requires @google/genai 2.18.0 or newer')
        } else {
          // These are cumulative interaction snapshots, not per-step increments.
          // step_usage is deliberately excluded: it is not a request-wide total.
          const usage =
            record(record(item?.metadata)?.total_usage) ?? (eventType === 'step.stop' ? record(item?.usage) : undefined)
          if (usage) latestUsage = { ...usage }

          if (eventType === 'interaction.created') {
            if (interaction?.status === 'requires_continuation') {
              // Automatic continuation streams every hop; each hop restarts its step indices and usage.
              hops++
              if (finalUsage) previousHopUsages.push(finalUsage)
              finalUsage = undefined
              latestUsage = undefined
              stepOffset = steps.size === 0 ? 0 : Math.max(...steps.keys()) + 1
              completed = false
              error = undefined
            }
            interaction = { ...record(item?.interaction) }
            const initialUsage = record(interaction.usage)
            if (initialUsage) latestUsage = { ...initialUsage }
          } else if (eventType === 'step.start') {
            const index = stepIndex(item?.index)
            const step = record(item?.step)
            if (index !== undefined)
              steps.set(index, {
                ...step,
                content: Array.isArray(step?.content) ? step.content.map((item) => ({ ...record(item) })) : [],
                summary: Array.isArray(step?.summary) ? step.summary.map((item) => ({ ...record(item) })) : [],
              })
          } else if (eventType === 'step.delta') {
            const index = stepIndex(item?.index)
            const delta = record(item?.delta)
            const step = index === undefined ? undefined : steps.get(index)
            if (step && delta?.type === 'text' && typeof delta.text === 'string') {
              const last = step.content?.at(-1)
              const text = record(last)
              if (text?.type === 'text') text.text = `${text.text ?? ''}${delta.text}`
              else step.content?.push({ type: 'text', text: delta.text })
              firstTokenTime ??= Date.now()
            } else if (
              step &&
              (delta?.type === 'image' ||
                delta?.type === 'audio' ||
                delta?.type === 'video' ||
                delta?.type === 'document')
            ) {
              step.content?.push({ ...delta })
              firstTokenTime ??= Date.now()
            } else if (step && delta?.type === 'arguments_delta' && typeof delta.arguments === 'string') {
              step.argumentChunks = `${step.argumentChunks ?? ''}${delta.arguments}`
              firstTokenTime ??= Date.now()
            } else if (step && delta?.type === 'thought_summary' && record(delta.content)) {
              // Thinking starts the time to first token, as it does for generateContent.
              const part = record(delta.content)!
              const last = record(step.summary?.at(-1))
              if (part.type === 'text' && last?.type === 'text' && typeof part.text === 'string') {
                last.text = `${last.text ?? ''}${part.text}`
              } else step.summary?.push({ ...part })
              firstTokenTime ??= Date.now()
            }
          } else if (eventType === 'interaction.completed') {
            const result = record(item?.interaction)
            interaction = { ...interaction, ...result }
            completed = interaction.status !== 'queued' && interaction.status !== 'in_progress'
            const reportedUsage = record(result?.usage)
            if (reportedUsage) {
              latestUsage = { ...reportedUsage }
              if (completed) finalUsage = latestUsage
            }
            if (isFailure(interaction.status)) error = new Error(`Gemini interaction ${interaction.status}`)
            if (!completed) error = new Error('Gemini interaction stream ended without a terminal result')
            hopBoundary = interaction.status === 'requires_continuation'
          } else if (eventType === 'error') {
            error = new Error('Gemini interaction stream failed')
          }
        }
      } catch {
        // Observing an event must not prevent the caller from receiving it.
      }
      // Unsupported provider schemas are intentional API errors, not telemetry failures.
      if (schemaError) throw schemaError
    }

    const finish = async (status: 'incomplete' | 'cancelled' | 'failed', providerError?: unknown) => {
      if (captured) return
      captured = true
      streamAbort?.pauseHopTimer()
      try {
        const streamedSteps = [...steps.entries()]
          .sort(([left], [right]) => left - right)
          .map(([, step]) => ({
            ...step,
            arguments: step.argumentChunks === undefined ? step.arguments : functionArguments(step.argumentChunks),
          }))
        const output = outputFromSteps(
          hops === 1 && Array.isArray(interaction?.steps) && interaction.steps.length > 0
            ? interaction.steps
            : streamedSteps
        )
        const hopUsage = finalUsage ?? latestUsage
        await capture(
          {
            ...interaction,
            usage: mergeHopUsage(hopUsage ? [...previousHopUsages, hopUsage] : previousHopUsages),
            ...(completed ? {} : { status }),
          },
          providerError ??
            error ??
            (!completed && status === 'incomplete'
              ? new Error('Gemini interaction stream ended without completion')
              : undefined),
          output,
          firstTokenTime
        )
      } catch {
        // Final telemetry preparation must not replace an error, completion, or cancellation.
      }
    }

    return new ReadableStream<InteractionEvent>({
      async pull(controller) {
        try {
          if (hopBoundary) {
            // The SDK opens the next continuation hop during this read, with a fresh client timeout.
            hopBoundary = false
            streamAbort?.resetHopTimer()
          }
          streamAbort?.resumeHopTimer()
          let result: IteratorResult<InteractionEvent>
          try {
            result = await next()
          } finally {
            streamAbort?.pauseHopTimer()
          }
          if (closed) return
          if (result.done) {
            closed = true
            await finish('incomplete')
            release()
            if (!cancelled) controller.close()
          } else {
            observe(result.value)
            controller.enqueue(result.value)
          }
        } catch (providerError) {
          if (closed) return
          closed = true
          try {
            await cancelSource(providerError)
          } catch {
            // Preserve the original provider/schema error if cleanup also fails.
          }
          await finish('failed', providerError)
          release()
          if (!cancelled) controller.error(providerError)
        }
      },
      async cancel(reason) {
        cancelled = true
        if (closed) return
        closed = true
        let cancellationError: unknown
        try {
          const cancelling = cancelSource(reason)
          streamAbort?.abort()
          await cancelling
        } catch (providerError) {
          cancellationError = providerError
          throw providerError
        } finally {
          await finish('cancelled', cancellationError)
          release()
        }
      },
    }) as ReadableStream<InteractionEvent> & AsyncIterable<InteractionEvent>
  }
}
