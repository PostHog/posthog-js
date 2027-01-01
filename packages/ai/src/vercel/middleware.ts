import type {
  LanguageModelV2,
  LanguageModelV2CallOptions,
  LanguageModelV2Content,
  LanguageModelV2Prompt,
  LanguageModelV2StreamPart,
  LanguageModelV3,
  LanguageModelV3CallOptions,
  LanguageModelV3Content,
  LanguageModelV3Prompt,
  LanguageModelV3StreamPart,
} from '@ai-sdk/provider'
import type { JsonType } from '@posthog/core'
import { v4 as uuidv4 } from 'uuid'
import { PostHog } from 'posthog-node'
import {
  CostOverride,
  truncate,
  MAX_OUTPUT_SIZE,
  utf8ByteLength,
  extractAvailableToolCalls,
  toContentString,
  calculateWebSearchCount,
  getModelParams,
  isPrivacyModeEnabled,
  uint8ArrayToBase64,
} from '../utils'
import type { TokenUsage } from '../types'
import { captureAiGeneration } from '../captureAiGeneration'
import { redactBase64DataUrl, sanitizeVercel } from '../sanitization'
import { formatToolResult } from '../toolResult'
import { isObject, isString } from '../typeGuards'
import {
  isFullAiCaptureEnabled,
  isPostHogNode6,
  type AiLaneCapableClient,
  type FullAiCaptureGate,
} from '../captureAiEvent'

// Union types for dual version support
type LanguageModel = LanguageModelV2 | LanguageModelV3

// Structural subset of LanguageModelV2 | LanguageModelV3, so the root `@posthog/ai` types don't require `@ai-sdk/provider`.
interface VercelLanguageModel {
  readonly specificationVersion: 'v2' | 'v3'
  readonly provider: string
  readonly modelId: string
  doGenerate(options: never): PromiseLike<{ usage: object }>
  doStream(options: never): PromiseLike<{ stream: ReadableStream<unknown> }>
}
type LanguageModelCallOptions = LanguageModelV2CallOptions | LanguageModelV3CallOptions
type LanguageModelPrompt = LanguageModelV2Prompt | LanguageModelV3Prompt
type LanguageModelContent = LanguageModelV2Content | LanguageModelV3Content
type LanguageModelStreamPart = LanguageModelV2StreamPart | LanguageModelV3StreamPart
type ToolResultPart = Extract<LanguageModelStreamPart, { type: 'tool-result' }>
type ToolResultClient = Pick<AiLaneCapableClient, 'enableFullAiCapture' | 'registerOptions'>

// Type guards
function isV3Model(model: LanguageModel): model is LanguageModelV3 {
  return model.specificationVersion === 'v3'
}

function getSpecificationVersion(model: unknown): unknown {
  if (typeof model === 'object' && model !== null && 'specificationVersion' in model) {
    return model.specificationVersion
  }
  return undefined
}

interface ClientOptions {
  posthogDistinctId?: string
  posthogTraceId?: string
  posthogProperties?: Record<string, any>
  posthogPrivacyMode?: boolean
  posthogGroups?: Record<string, any>
  posthogModelOverride?: string
  posthogProviderOverride?: string
  posthogCostOverride?: CostOverride
  posthogCaptureImmediate?: boolean
  /**
   * Per-event options for posthog-node, such as `{ process_person_profile: false }`. An event with
   * no `posthogDistinctId` always has person processing turned off.
   */
  posthogOptions?: Record<string, JsonType>
}

interface PostHogInput {
  role: string
  type?: string
  content?:
    | string
    | {
        [key: string]: any
      }
}

// Content types for the output array
type OutputContentItem =
  | { type: 'text'; text: string }
  | { type: 'reasoning'; text: string }
  | { type: 'tool-call'; id: string; function: { name: string; arguments: string } }
  | { type: 'tool-result'; toolCallId: string; toolName: string; output: unknown; isError?: boolean }
  | { type: 'file'; name: string; mediaType: string; data: string }
  | { type: 'source'; sourceType: string; id: string; url: string; title: string }

type TextItem = Extract<OutputContentItem, { type: 'text' | 'reasoning' }>
type ToolCallItem = Extract<OutputContentItem, { type: 'tool-call' }>
type ToolResultItem = Extract<OutputContentItem, { type: 'tool-result' }>
type StreamedItem = TextItem | ToolCallItem | ToolResultItem

// Ingestion offloads only data URLs with a concrete type/subtype, so `image/*` or `audio/L16;rate=24000` would stay inline.
const dataUrlMediaType = (mediaType?: string): string =>
  mediaType && /^[\w.+-]+\/[\w.+-]+$/.test(mediaType) ? mediaType : 'application/octet-stream'

// posthog-node drops an AI event over 8 MiB whole, tokens and cost included, so the files in one event share this
// budget and the overflow gets the placeholder. The headroom is for the rest of the event.
const MAX_EVENT_FILE_BYTES = 7.5 * 1024 * 1024

type FileBudget = { remaining: number }

const newFileBudget = (): FileBudget => ({ remaining: MAX_EVENT_FILE_BYTES })

const fitsBudget = (length: number, budget: FileBudget): boolean => {
  if (length > budget.remaining) {
    return false
  }
  budget.remaining -= length
  return true
}

// The redactor reads the original value, so an over-budget file gets the same placeholder however it arrived.
const fullCaptureDataUrl = (dataUrl: string, original: unknown, budget: FileBudget, mediaType?: string): string =>
  fitsBudget(dataUrl.length, budget) ? dataUrl : String(redactBase64DataUrl(original, mediaType))

const redactFileData = (
  data: unknown,
  mediaType: string | undefined,
  client: FullAiCaptureGate | undefined,
  budget: FileBudget
): string | undefined => {
  if (data instanceof Uint8Array) {
    if (!isFullAiCaptureEnabled(client)) {
      return String(redactBase64DataUrl(data, mediaType))
    }
    const prefix = `data:${dataUrlMediaType(mediaType)};base64,`
    if (!fitsBudget(prefix.length + Math.ceil(data.length / 3) * 4, budget)) {
      return String(redactBase64DataUrl(data, mediaType))
    }
    return prefix + uint8ArrayToBase64(data)
  }
  if (data instanceof URL) {
    return isFullAiCaptureEnabled(client)
      ? fullCaptureDataUrl(data.toString(), data.toString(), budget, mediaType)
      : redactBase64DataUrl(data.toString(), data.protocol === 'data:' ? mediaType : undefined)
  }
  if (isString(data)) {
    if (!isFullAiCaptureEnabled(client)) {
      return redactBase64DataUrl(data, mediaType)
    }
    // The AI SDK strips data URLs down to bare base64, which ingestion can't type. Anything else, such as an
    // OpenAI file ID, passes through as it is.
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data)) {
      return fullCaptureDataUrl(data, data, budget, mediaType)
    }
    return fullCaptureDataUrl(`data:${dataUrlMediaType(mediaType)};base64,${data}`, data, budget, mediaType)
  }
  return undefined
}

const mapOutputFile = (
  item: { data: unknown; mediaType: string },
  client: FullAiCaptureGate | undefined,
  budget: FileBudget
): OutputContentItem => {
  // Handle files similar to input mapping - avoid large base64 data
  let fileData = redactFileData(item.data, item.mediaType, client, budget) ?? `[binary ${item.mediaType} file]`

  // Skipped under full AI capture: media stays untouched, so no placeholder swap either.
  if (
    !isFullAiCaptureEnabled(client) &&
    typeof item.data === 'string' &&
    fileData === item.data &&
    item.data.length > 1000
  ) {
    fileData = `[${item.mediaType} file - ${item.data.length} bytes]`
  }

  return { type: 'file', name: 'generated_file', mediaType: item.mediaType, data: fileData }
}

const mapVercelParams = (params: any): Record<string, any> => {
  return {
    temperature: params.temperature,
    max_output_tokens: params.maxOutputTokens,
    top_p: params.topP,
    frequency_penalty: params.frequencyPenalty,
    presence_penalty: params.presencePenalty,
    stop: params.stopSequences,
    stream: params.stream,
  }
}

const mapVercelPrompt = (
  messages: LanguageModelPrompt,
  client?: FullAiCaptureGate,
  budget: FileBudget = newFileBudget()
): PostHogInput[] => {
  // Map and truncate individual content
  const inputs: PostHogInput[] = messages.map((message) => {
    let content: any

    // Handle system role which has string content
    if (message.role === 'system') {
      content = [
        {
          type: 'text',
          text: truncate(toContentString(message.content), client),
        },
      ]
    } else {
      // Handle other roles which have array content
      if (Array.isArray(message.content)) {
        content = message.content.map((c: any) => {
          if (c.type === 'text') {
            return {
              type: 'text',
              text: truncate(c.text, client),
            }
          } else if (c.type === 'file') {
            // Redact base64 data URLs and raw base64 to prevent oversized events
            const fileData = redactFileData(c.data, c.mediaType, client, budget) ?? 'raw files not supported'

            return {
              type: 'file',
              file: fileData,
              mediaType: c.mediaType,
            }
          } else if (c.type === 'reasoning') {
            return {
              type: 'reasoning',
              text: truncate(c.text, client),
            }
          } else if (c.type === 'tool-call') {
            return {
              type: 'tool-call',
              toolCallId: c.toolCallId,
              toolName: c.toolName,
              input: c.input,
            }
          } else if (c.type === 'tool-result') {
            return {
              type: 'tool-result',
              toolCallId: c.toolCallId,
              toolName: c.toolName,
              output: sanitizeVercel(c.output, client),
              isError: c.isError,
            }
          }
          return {
            type: 'text',
            text: '',
          }
        })
      } else {
        // Fallback for non-array content
        content = [
          {
            type: 'text',
            text: truncate(toContentString(message.content), client),
          },
        ]
      }
    }

    return {
      role: message.role,
      content,
    }
  })

  // Full AI capture means no truncation of any kind; the aggregate trim below exists
  // only to keep the default-mode payload under MAX_OUTPUT_SIZE.
  if (isFullAiCaptureEnabled(client)) {
    return inputs
  }

  try {
    // Trim the inputs array until its serialized JSON size fits within MAX_OUTPUT_SIZE.
    // Pre-compute each message's byte size once so we can shift by accumulated budget
    // in a single linear pass, instead of re-stringifying the whole array per iteration.
    const messageSizes = inputs.map((m) => utf8ByteLength(JSON.stringify(m)))
    // Account for the surrounding `[` `]` plus a comma between each pair of elements.
    let totalBytes = 2 + Math.max(0, messageSizes.length - 1)
    for (const size of messageSizes) {
      totalBytes += size
    }
    let removedCount = 0
    while (totalBytes > MAX_OUTPUT_SIZE && removedCount < messageSizes.length) {
      totalBytes -= messageSizes[removedCount]
      // Each removed message past the first also drops the comma that joined it.
      if (removedCount < messageSizes.length - 1) {
        totalBytes -= 1
      }
      removedCount++
    }
    if (removedCount > 0) {
      inputs.splice(0, removedCount)
      // Add one placeholder to indicate how many were removed
      inputs.unshift({
        role: 'posthog',
        content: `[${removedCount} message${removedCount === 1 ? '' : 's'} removed due to size limit]`,
      })
    }
  } catch (error) {
    console.error('Error stringifying inputs', error)
    return [{ role: 'posthog', content: 'An error occurred while processing your request. Please try again.' }]
  }
  return inputs
}

const mapSource = (source: Extract<LanguageModelStreamPart, { type: 'source' }>): OutputContentItem => ({
  type: 'source',
  sourceType: source.sourceType,
  id: source.id,
  url: ('url' in source && source.url) || '',
  title: source.title || '',
})

const serializedBytes = (value: unknown): number => utf8ByteLength(JSON.stringify(value) ?? '')

const capToolResult = (result: unknown): unknown => {
  const redacted = formatToolResult(result, undefined, Infinity)
  return serializedBytes(redacted) > MAX_OUTPUT_SIZE ? truncate(redacted) : redacted
}

// Full capture keeps the raw result, since `fitToolResult` can only redact the original value.
const mapToolResult = (part: ToolResultPart, client: ToolResultClient): ToolResultItem => ({
  type: 'tool-result',
  toolCallId: part.toolCallId,
  toolName: part.toolName,
  output: isFullAiCaptureEnabled(client) ? part.result : capToolResult(part.result),
  isError: part.isError,
})

const fitToolResult = (item: ToolResultItem, client: ToolResultClient, budget: FileBudget): ToolResultItem => {
  let output = item.output
  if (isFullAiCaptureEnabled(client)) {
    const full = formatToolResult(output, client)
    // posthog-node 6 removes the content of an oversized AI event and keeps its tokens and cost.
    if (isPostHogNode6(client) || fitsBudget(serializedBytes(full), budget)) {
      return { ...item, output: full }
    }
    output = capToolResult(output)
  }
  return { ...item, output: fitsBudget(serializedBytes(output), budget) ? output : '[Truncated]' }
}

const mapStreamedItems = (
  items: Iterable<StreamedItem>,
  client: ToolResultClient,
  budget: FileBudget
): OutputContentItem[] => {
  const content: StreamedItem[] = []
  for (const item of items) {
    if (item.type === 'tool-result') {
      content.push(fitToolResult(item, client, budget))
    } else if (item.type === 'tool-call') {
      if (item.function.name) {
        content.push(item)
      }
    } else if (item.text) {
      const previous = content[content.length - 1]
      if (previous?.type === item.type) {
        previous.text += item.text
      } else {
        content.push({ ...item })
      }
    }
  }
  return content.map((item) => ('text' in item ? { ...item, text: truncate(item.text, client) } : item))
}

const mapVercelOutput = (
  result: LanguageModelContent[],
  client: ToolResultClient,
  budget: FileBudget
): PostHogInput[] => {
  const recorded = new Map<string | number, LanguageModelContent>()
  result.forEach((item, index) => recorded.set(item.type === 'tool-result' ? item.toolCallId : index, item))

  const content: OutputContentItem[] = [...recorded.values()].map((item) => {
    if (item.type === 'text') {
      return { type: 'text', text: truncate(item.text, client) }
    }
    if (item.type === 'tool-call') {
      const toolCall = item as { input?: unknown; args?: unknown; arguments?: unknown }
      const rawArgs = toolCall.input ?? toolCall.args ?? toolCall.arguments ?? {}
      return {
        type: 'tool-call',
        id: item.toolCallId,
        function: {
          name: item.toolName,
          arguments: toContentString(rawArgs),
        },
      }
    }
    if (item.type === 'reasoning') {
      return { type: 'reasoning', text: truncate(item.text, client) }
    }
    if (item.type === 'file') {
      return mapOutputFile(item, client, budget)
    }
    if (item.type === 'source') {
      return mapSource(item)
    }
    if (item.type === 'tool-result') {
      return fitToolResult(mapToolResult(item, client), client, budget)
    }
    // Fallback for unknown types - try to extract text if possible
    return { type: 'text', text: truncate(JSON.stringify(item), client) }
  })

  if (content.length > 0) {
    return [
      {
        role: 'assistant',
        content: content.length === 1 && content[0].type === 'text' ? content[0].text : content,
      },
    ]
  }
  // otherwise stringify and truncate
  try {
    const jsonOutput = JSON.stringify(result)
    return [{ content: truncate(jsonOutput, client), role: 'assistant' }]
  } catch {
    console.error('Error stringifying output')
    return []
  }
}

const extractProvider = (model: LanguageModel): string => {
  const provider = model.provider.toLowerCase()
  const providerName = provider.split('.')[0]
  return providerName
}

/**
 * Recover the base URL so gateway calls self-identify via `$ai_base_url` (dedup
 * keys on it). The spec exposes none, so we read the off-spec provider `config`:
 * `@ai-sdk/anthropic` keeps a `config.baseURL` string; `@ai-sdk/openai`/
 * `openai-compatible` bury it in a `config.url({ path })` closure. Unknown shapes
 * degrade to `''` — those providers (or a custom `fetch`) stay invisible to dedup.
 */
const extractBaseURL = (model: LanguageModel): string => {
  try {
    const config = (model as { config?: unknown }).config
    if (!isObject(config)) {
      return ''
    }
    if (isString(config.baseURL)) {
      return config.baseURL
    }
    const urlFn = config.url
    if (typeof urlFn === 'function') {
      const url = urlFn({ path: '', modelId: model.modelId })
      return isString(url) ? url : ''
    }
  } catch {
    // Unknown config shape or url() threw.
  }
  return ''
}

// Extract web search count from provider metadata (works for both V2 and V3)
const extractWebSearchCount = (providerMetadata: unknown, usage: any): number => {
  // Try Anthropic-specific extraction
  if (
    providerMetadata &&
    typeof providerMetadata === 'object' &&
    'anthropic' in providerMetadata &&
    providerMetadata.anthropic &&
    typeof providerMetadata.anthropic === 'object' &&
    'server_tool_use' in providerMetadata.anthropic
  ) {
    const serverToolUse = providerMetadata.anthropic.server_tool_use
    if (
      serverToolUse &&
      typeof serverToolUse === 'object' &&
      'web_search_requests' in serverToolUse &&
      typeof serverToolUse.web_search_requests === 'number'
    ) {
      return serverToolUse.web_search_requests
    }
  }

  // Fall back to generic calculation
  return calculateWebSearchCount({
    usage,
    providerMetadata,
  })
}

// Helper to extract numeric token value from V2 (number) or V3 (object with .total) usage formats
const extractTokenCount = (value: unknown): number | undefined => {
  if (typeof value === 'number') {
    return value
  }
  if (
    value &&
    typeof value === 'object' &&
    'total' in value &&
    typeof (value as { total: unknown }).total === 'number'
  ) {
    return (value as { total: number }).total
  }
  return undefined
}

const extractUsageToken = (
  usage: Record<string, unknown>,
  topLevelKey: string,
  nestedObjectKey: string,
  nestedValueKey: string
): unknown => {
  if (topLevelKey in usage) {
    return usage[topLevelKey]
  }
  const nestedTokens = usage[nestedObjectKey]
  if (nestedTokens && typeof nestedTokens === 'object' && nestedValueKey in nestedTokens) {
    return (nestedTokens as Record<string, unknown>)[nestedValueKey]
  }
  return undefined
}

// Helper to extract reasoning tokens from V2 (usage.reasoningTokens) or V3 (usage.outputTokens.reasoning)
const extractReasoningTokens = (usage: Record<string, unknown>): unknown =>
  extractUsageToken(usage, 'reasoningTokens', 'outputTokens', 'reasoning')

// Helper to extract cached input tokens from V2 (usage.cachedInputTokens) or V3 (usage.inputTokens.cacheRead)
const extractCacheReadTokens = (usage: Record<string, unknown>): unknown =>
  extractUsageToken(usage, 'cachedInputTokens', 'inputTokens', 'cacheRead')

// Helper to extract cache write tokens from V3 (usage.inputTokens.cacheWrite). Providers like
// Amazon Bedrock populate this standardized field instead of providerMetadata.anthropic.
const extractCacheWriteTokens = (usage: Record<string, unknown>): unknown => {
  if (
    'inputTokens' in usage &&
    usage.inputTokens &&
    typeof usage.inputTokens === 'object' &&
    'cacheWrite' in usage.inputTokens
  ) {
    return (usage.inputTokens as { cacheWrite: unknown }).cacheWrite
  }
  return undefined
}

// Extract additional token values from provider metadata, with a V3 standardized fallback
// (e.g. Amazon Bedrock exposes cache write tokens via usage.inputTokens.cacheWrite rather
// than providerMetadata.anthropic.cacheCreationInputTokens). A cacheWrite of 0 is treated
// as absent so we preserve the pre-fallback event shape on providers that simply omit the
// field — consumers downstream saw `$ai_cache_creation_input_tokens` missing, not 0.
const extractAdditionalTokenValues = (providerMetadata: unknown, usage: unknown): Record<string, any> => {
  if (
    providerMetadata &&
    typeof providerMetadata === 'object' &&
    'anthropic' in providerMetadata &&
    providerMetadata.anthropic &&
    typeof providerMetadata.anthropic === 'object' &&
    'cacheCreationInputTokens' in providerMetadata.anthropic
  ) {
    return {
      cacheCreationInputTokens: providerMetadata.anthropic.cacheCreationInputTokens,
    }
  }
  if (usage && typeof usage === 'object') {
    const cacheWrite = extractCacheWriteTokens(usage as Record<string, unknown>)
    if (typeof cacheWrite === 'number' && cacheWrite > 0) {
      return { cacheCreationInputTokens: cacheWrite }
    }
  }
  return {}
}

// Detects Anthropic Claude regardless of host (direct Anthropic, Amazon Bedrock, Google Vertex, etc.).
// The server applies exclusive cache token accounting based on the model name, so any Claude model
// needs its V3 input tokens adjusted to exclude cache tokens — not just those routed through a
// provider whose name contains "anthropic". Accepts the resolved modelId string (not the raw model)
// so it sees the same id the server does after posthogModelOverride / response.modelId fallbacks.
const isAnthropicClaudeModel = (modelId: string, provider: string): boolean => {
  if (provider.toLowerCase().includes('anthropic')) {
    return true
  }
  return /claude|anthropic/i.test(modelId)
}

const applyCacheAccounting = (model: LanguageModel, modelId: string, provider: string, usage: TokenUsage): void => {
  // OpenRouter V2 reports prompt_tokens including cache reads, even for Claude.
  // Use the underlying provider because a display override doesn't change the usage format.
  if (model.specificationVersion === 'v2' && extractProvider(model) === 'openrouter') {
    usage.cacheReportingExclusive = false
    return
  }

  // Anthropic V3 totals include cache reads and writes. Ingestion expects the uncached portion.
  if (isV3Model(model) && isAnthropicClaudeModel(modelId, provider)) {
    const cacheReadTokens = (usage.cacheReadInputTokens as number) || 0
    const cacheWriteTokens = (usage.cacheCreationInputTokens as number) || 0
    const cacheTokens = cacheReadTokens + cacheWriteTokens
    if (usage.inputTokens && cacheTokens > 0) {
      usage.inputTokens = Math.max(usage.inputTokens - cacheTokens, 0)
    }
  }
}

/**
 * Wraps a Vercel AI SDK language model (V2 or V3) with PostHog tracing.
 * Automatically detects the model version and applies appropriate instrumentation.
 */
export const wrapVercelLanguageModel = <T extends VercelLanguageModel>(
  modelArg: T,
  phClient: PostHog,
  options: ClientOptions
): T => {
  const model = modelArg as unknown as LanguageModel
  const specificationVersion = getSpecificationVersion(model)
  if (specificationVersion !== 'v2' && specificationVersion !== 'v3') {
    throw new Error(
      `[PostHog AI] withTracing supports Vercel AI SDK v5 and v6 models only. ` +
        `Use @ai-sdk/otel with @posthog/ai/otel for AI SDK v7 models.`
    )
  }

  const traceId = options.posthogTraceId ?? uuidv4()
  const mergedOptions = {
    ...options,
    posthogTraceId: traceId,
    posthogDistinctId: options.posthogDistinctId,
    posthogProperties: {
      ...options.posthogProperties,
      $ai_framework: 'vercel',
      $ai_framework_version: model.specificationVersion === 'v3' ? '6' : '5',
    },
  }

  const privacyMode = isPrivacyModeEnabled(phClient, mergedOptions.posthogPrivacyMode)

  // Shared `captureAiGeneration` options for every call site in this wrapper.
  const baseOptions = {
    distinctId: mergedOptions.posthogDistinctId,
    traceId,
    properties: mergedOptions.posthogProperties,
    groups: mergedOptions.posthogGroups,
    options: mergedOptions.posthogOptions,
    privacyMode,
    modelOverride: mergedOptions.posthogModelOverride,
    providerOverride: mergedOptions.posthogProviderOverride,
    costOverride: mergedOptions.posthogCostOverride,
    captureImmediate: mergedOptions.posthogCaptureImmediate,
  }

  // Create wrapped model using Object.create to preserve the prototype chain
  // This automatically inherits all properties (including getters) from the model
  const wrappedModel = Object.create(model, {
    doGenerate: {
      value: async (params: LanguageModelCallOptions) => {
        const startTime = Date.now()
        const mergedParams = {
          ...mergedOptions,
          ...mapVercelParams(params),
        }
        const availableTools = extractAvailableToolCalls('vercel', params)
        const baseURL = extractBaseURL(model)

        try {
          const result = await model.doGenerate(params as any)
          const modelId =
            mergedOptions.posthogModelOverride ?? (result.response?.modelId ? result.response.modelId : model.modelId)
          const provider = mergedOptions.posthogProviderOverride ?? extractProvider(model)
          const fileBudget = newFileBudget()
          // Privacy mode drops the output, so skip encoding its files.
          // result.content is undefined when the model returns only tool calls with no text output
          const content = privacyMode
            ? []
            : mapVercelOutput((result.content ?? []) as LanguageModelContent[], phClient, fileBudget)
          const latency = (Date.now() - startTime) / 1000
          const providerMetadata = result.providerMetadata
          const additionalTokenValues = extractAdditionalTokenValues(providerMetadata, result.usage)

          const webSearchCount = extractWebSearchCount(providerMetadata, result.usage)

          // V2 usage has simple numbers, V3 has objects with .total - normalize both
          const usageObj = result.usage as Record<string, unknown>

          // Extract raw response for providers that include detailed usage metadata
          // For Gemini, candidatesTokensDetails is in result.response.body.usageMetadata
          // Provider metadata can carry content, such as Google grounding search queries.
          const rawUsageData: Record<string, unknown> = {
            usage: result.usage,
            ...(privacyMode ? {} : { providerMetadata }),
          }

          // Include response body usageMetadata if it contains detailed token breakdown (e.g., candidatesTokensDetails)
          if (result.response && typeof result.response === 'object') {
            const responseBody = result.response.body
            if (responseBody && typeof responseBody === 'object' && 'usageMetadata' in responseBody) {
              rawUsageData.rawResponse = {
                usageMetadata: responseBody.usageMetadata,
              }
            }
          }

          const usage = {
            inputTokens: extractTokenCount(result.usage.inputTokens),
            outputTokens: extractTokenCount(result.usage.outputTokens),
            reasoningTokens: extractReasoningTokens(usageObj),
            cacheReadInputTokens: extractCacheReadTokens(usageObj),
            webSearchCount,
            ...additionalTokenValues,
            rawUsage: rawUsageData,
          }

          applyCacheAccounting(model, modelId, provider, usage)

          // Extract finish reason - V2 returns a string, V3 returns an object with .unified
          const rawFinishReason = result.finishReason
          const finishReasonStr =
            typeof rawFinishReason === 'string'
              ? rawFinishReason
              : rawFinishReason && typeof rawFinishReason === 'object' && 'unified' in rawFinishReason
                ? String(rawFinishReason.unified)
                : undefined

          await captureAiGeneration(phClient, {
            ...baseOptions,
            model: modelId,
            provider: provider,
            input: privacyMode ? '' : mapVercelPrompt(params.prompt as LanguageModelPrompt, phClient, fileBudget),
            output: content,
            latency,
            baseURL,
            modelParameters: getModelParams(mergedParams as any),
            httpStatus: 200,
            usage,
            stopReason: finishReasonStr,
            tools: availableTools,
          })

          return result
        } catch (error: unknown) {
          const modelId = model.modelId
          await captureAiGeneration(phClient, {
            ...baseOptions,
            model: modelId,
            provider: extractProvider(model),
            input: privacyMode ? '' : mapVercelPrompt(params.prompt as LanguageModelPrompt, phClient),
            output: [],
            latency: (Date.now() - startTime) / 1000,
            baseURL,
            modelParameters: getModelParams(mergedParams as any),
            usage: {},
            error: error,
            tools: availableTools,
          })
          throw error
        }
      },
      writable: true,
      configurable: true,
      enumerable: false,
    },
    doStream: {
      value: async (params: LanguageModelCallOptions) => {
        const startTime = Date.now()
        let firstTokenTime: number | undefined
        let stopReason: string | undefined
        let usage: {
          inputTokens?: number
          outputTokens?: number
          reasoningTokens?: any
          cacheReadInputTokens?: any
          cacheCreationInputTokens?: any
        } = {}
        let rawChunkUsage: unknown = undefined
        let providerMetadata: unknown = undefined
        const mergedParams = {
          ...mergedOptions,
          ...mapVercelParams(params),
        }

        // A router or gateway reports the model that served the call in a response-metadata part, the
        // way doGenerate reports it in result.response.modelId.
        let responseModelId: string | undefined
        const provider = mergedOptions.posthogProviderOverride ?? extractProvider(model)
        const availableTools = extractAvailableToolCalls('vercel', params)
        const baseURL = extractBaseURL(model)

        const fileBudget = newFileBudget()
        const generatedFiles: OutputContentItem[] = []
        const generatedSources: OutputContentItem[] = []
        const streamedItems = new Map<string | TextItem, StreamedItem>()
        const openBlocks = new Map<string, TextItem>()

        const openBlock = (type: TextItem['type'], id: string): TextItem => {
          const block: TextItem = { type, text: '' }
          openBlocks.set(`${type}:${id}`, block)
          streamedItems.set(block, block)
          return block
        }

        const appendDelta = (type: TextItem['type'], id: string, delta: string): void => {
          const block = openBlocks.get(`${type}:${id}`) ?? openBlock(type, id)
          block.text += delta
        }

        const setToolCall = (id: string, name: string, input: string): void => {
          streamedItems.set(`tool-call:${id}`, { type: 'tool-call', id, function: { name, arguments: input } })
        }

        const captureStreamGeneration = async (
          captureOptions: Parameters<typeof captureAiGeneration>[1]
        ): Promise<void> => {
          try {
            await captureAiGeneration(phClient, captureOptions)
          } catch (error: unknown) {
            // Telemetry must never change the provider stream's behavior.
            console.warn('[PostHog AI] Failed to capture Vercel stream telemetry:', error)
          }
        }

        try {
          const { stream, ...rest } = await model.doStream(params as any)
          const reader = stream.getReader()
          let inBandError: unknown
          let hasInBandError = false
          let finalizationPromise: Promise<void> | undefined

          const observeChunk = (chunk: LanguageModelStreamPart): void => {
            // Handle streaming patterns - compatible with both V2 and V3
            if (chunk.type === 'text-start') {
              openBlock('text', chunk.id)
            }
            if (chunk.type === 'reasoning-start') {
              openBlock('reasoning', chunk.id)
            }
            if (chunk.type === 'text-end') {
              openBlocks.delete(`text:${chunk.id}`)
            }
            if (chunk.type === 'reasoning-end') {
              openBlocks.delete(`reasoning:${chunk.id}`)
            }
            if (chunk.type === 'text-delta') {
              if (firstTokenTime === undefined) {
                firstTokenTime = Date.now()
              }
              appendDelta('text', chunk.id, chunk.delta)
            }
            if (chunk.type === 'reasoning-delta') {
              if (firstTokenTime === undefined) {
                firstTokenTime = Date.now()
              }
              appendDelta('reasoning', chunk.id, chunk.delta)
            }

            // Handle tool call chunks
            if (chunk.type === 'tool-input-start') {
              if (firstTokenTime === undefined) {
                firstTokenTime = Date.now()
              }
              setToolCall(chunk.id, chunk.toolName, '')
            }
            if (chunk.type === 'tool-input-delta') {
              const toolCall = streamedItems.get(`tool-call:${chunk.id}`)
              if (toolCall?.type === 'tool-call') {
                toolCall.function.arguments += chunk.delta
              }
            }
            if (chunk.type === 'tool-call') {
              if (firstTokenTime === undefined) {
                firstTokenTime = Date.now()
              }
              setToolCall(chunk.toolCallId, chunk.toolName, chunk.input)
            }

            if (chunk.type === 'file') {
              if (firstTokenTime === undefined) {
                firstTokenTime = Date.now()
              }
              // Mapped now so the stream never holds a raw payload that capture would redact or drop.
              if (!privacyMode) {
                generatedFiles.push(mapOutputFile(chunk, phClient, fileBudget))
              }
            }

            if (chunk.type === 'tool-result' && !privacyMode) {
              streamedItems.set(`tool-result:${chunk.toolCallId}`, mapToolResult(chunk, phClient))
            }

            if (chunk.type === 'source') {
              generatedSources.push(mapSource(chunk))
            }

            if (chunk.type === 'response-metadata' && chunk.modelId) {
              responseModelId = chunk.modelId
            }

            if (chunk.type === 'error') {
              hasInBandError = true
              inBandError = chunk.error
            }

            if (chunk.type === 'finish') {
              providerMetadata = chunk.providerMetadata
              rawChunkUsage = chunk.usage
              const chunkUsage = (chunk.usage as Record<string, unknown>) || {}
              const additionalTokenValues = extractAdditionalTokenValues(providerMetadata, chunkUsage)
              usage = {
                inputTokens: extractTokenCount(chunk.usage?.inputTokens),
                outputTokens: extractTokenCount(chunk.usage?.outputTokens),
                reasoningTokens: extractReasoningTokens(chunkUsage),
                cacheReadInputTokens: extractCacheReadTokens(chunkUsage),
                ...additionalTokenValues,
              }

              // Extract finish reason - V2 returns a string, V3 returns an object with .unified
              const rawFinishReason = chunk.finishReason
              if (typeof rawFinishReason === 'string') {
                stopReason = rawFinishReason
              } else if (rawFinishReason && typeof rawFinishReason === 'object' && 'unified' in rawFinishReason) {
                stopReason = String(rawFinishReason.unified)
              }
            }
          }

          const finalize = (terminalError?: unknown, isError = false): Promise<void> => {
            if (finalizationPromise) {
              return finalizationPromise
            }

            finalizationPromise = (async () => {
              const modelId = mergedOptions.posthogModelOverride ?? responseModelId ?? model.modelId
              const latency = (Date.now() - startTime) / 1000
              const timeToFirstToken = firstTokenTime !== undefined ? (firstTokenTime - startTime) / 1000 : undefined
              const content = [
                ...mapStreamedItems(streamedItems.values(), phClient, fileBudget),
                ...generatedFiles,
                ...generatedSources,
              ]

              const output =
                content.length > 0
                  ? [
                      {
                        role: 'assistant',
                        content: content.length === 1 && content[0].type === 'text' ? content[0].text : content,
                      },
                    ]
                  : []

              const webSearchCount = extractWebSearchCount(providerMetadata, rawChunkUsage)
              const finalUsage = {
                ...usage,
                webSearchCount,
                rawUsage: privacyMode ? { usage: rawChunkUsage } : { usage: rawChunkUsage, providerMetadata },
              }
              applyCacheAccounting(model, modelId, provider, finalUsage)

              const finishError =
                stopReason === 'error' ? new Error('Vercel AI SDK stream finished with an error') : undefined
              const error = isError
                ? (terminalError ?? new Error('Vercel AI SDK stream failed'))
                : hasInBandError
                  ? (inBandError ?? new Error('Vercel AI SDK stream emitted an error chunk'))
                  : finishError

              await captureStreamGeneration({
                ...baseOptions,
                model: modelId,
                provider: provider,
                input: privacyMode ? '' : mapVercelPrompt(params.prompt as LanguageModelPrompt, phClient, fileBudget),
                output,
                latency,
                timeToFirstToken,
                baseURL,
                modelParameters: getModelParams(mergedParams as any),
                httpStatus: error ? undefined : 200,
                usage: finalUsage,
                stopReason,
                error,
                tools: availableTools,
              })
            })().catch((error: unknown) => {
              // Building telemetry must not change the provider stream's behavior.
              console.warn('[PostHog AI] Failed to capture Vercel stream telemetry:', error)
            })

            return finalizationPromise
          }

          const instrumentedStream = new ReadableStream<LanguageModelStreamPart>(
            {
              async pull(controller) {
                let result: ReadableStreamReadResult<LanguageModelStreamPart>
                try {
                  result = await reader.read()
                } catch (error: unknown) {
                  void finalize(error, true)
                  controller.error(error)
                  return
                }

                if (result.done) {
                  controller.close()
                  void finalize()
                  return
                }

                try {
                  observeChunk(result.value)
                } catch {
                  // Instrumentation must not alter or suppress provider chunks.
                }
                controller.enqueue(result.value)
              },
              cancel(reason) {
                void finalize(reason ?? new Error('Vercel AI SDK stream was cancelled'), true)
                return reader.cancel(reason)
              },
            },
            { highWaterMark: 0 }
          )

          return {
            stream: instrumentedStream,
            ...rest,
          }
        } catch (error: unknown) {
          await captureStreamGeneration({
            ...baseOptions,
            model: mergedOptions.posthogModelOverride ?? model.modelId,
            provider: provider,
            input: privacyMode ? '' : mapVercelPrompt(params.prompt as LanguageModelPrompt, phClient),
            output: [],
            latency: (Date.now() - startTime) / 1000,
            baseURL,
            modelParameters: getModelParams(mergedParams as any),
            usage: {},
            error: error,
            tools: availableTools,
          })
          throw error
        }
      },
      writable: true,
      configurable: true,
      enumerable: false,
    },
  }) as T

  return wrappedModel
}

export type { ClientOptions }
