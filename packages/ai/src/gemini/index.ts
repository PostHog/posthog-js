import { isFullAiCaptureEnabled } from '../captureAiEvent'
import {
  GoogleGenAI,
  GenerateContentResponse as GeminiResponse,
  GenerateContentParameters,
  EmbedContentParameters,
  EmbedContentResponse,
  Part,
} from '@google/genai'
import type { GoogleGenAIOptions } from '@google/genai'
import { PostHog } from 'posthog-node'
import {
  AIEvent,
  MonitoringParams,
  extractAvailableToolCalls,
  formatResponseGemini,
  extractPosthogParams,
  toContentString,
  withPrivacyMode,
  truncate,
  utf8ByteLength,
  isPrivacyModeEnabled,
  buildInlineDataBlock,
  formatInlineDataBlock,
  getModelParams,
} from '../utils'
import { captureAiGeneration } from '../captureAiGeneration'
import { sanitizeGemini } from '../sanitization'
import type { TokenUsage, FormattedContent, FormattedContentItem, FormattedMessage } from '../types'
import { isObject, isString } from '../typeGuards'
import { formatToolResult } from '../toolResult'
import {
  detectGeminiRetrievalTools,
  geminiToolUseTokensBilled,
  mapGeminiUsage,
  emptyGeminiRetrievalTools,
} from './usage'
import { WrappedInteractions } from './interactions'

/** Append streamed text to the last block of the same type, or start a new one. */
function appendStreamedText(content: FormattedContent, type: 'text' | 'reasoning', text: string): void {
  for (let i = content.length - 1; i >= 0; i--) {
    const item = content[i]
    if (item.type === type) {
      item.text += text
      return
    }
  }
  content.push({ type, text })
}

/**
 * The chunk's text, read from the first candidate's parts as the SDK's `text` getter does,
 * because that getter calls console.warn for every chunk with a non-text part (a function
 * call, inline data) or more than one candidate. Chunks without candidates use `text`.
 */
function streamedChunkText(chunk: GeminiResponse): string | undefined {
  if (!chunk.candidates) {
    return chunk.text
  }
  const texts = (chunk.candidates[0]?.content?.parts ?? [])
    .filter((part) => typeof part.text === 'string' && part.thought !== true)
    .map((part) => part.text)
  return texts.length > 0 ? texts.join('') : undefined
}

interface MonitoringGeminiConfig extends GoogleGenAIOptions {
  posthog: PostHog
}

const TOOL_RESULT_MAX_BYTES = 5000

function geminiFunctionResponseContent(response: { response?: unknown; parts?: unknown }): unknown {
  return response.parts !== undefined
    ? { ...(response.response !== undefined && { response: response.response }), parts: response.parts }
    : (response.response ?? {})
}

interface FormattedGeminiFunctionResponse {
  type: 'tool_result'
  tool_use_id?: string
  content: unknown
}

export class PostHogGoogleGenAI {
  private readonly phClient: PostHog
  private readonly client: GoogleGenAI
  public models: WrappedModels
  public interactions: WrappedInteractions

  constructor(config: MonitoringGeminiConfig) {
    const { posthog, ...geminiConfig } = config
    this.phClient = posthog
    this.client = new GoogleGenAI(geminiConfig)
    this.models = new WrappedModels(this.client, this.phClient)
    this.interactions = new WrappedInteractions(this.client, this.phClient, geminiConfig.httpOptions?.timeout)
  }
}

export class WrappedModels {
  private readonly phClient: PostHog
  private readonly client: GoogleGenAI

  constructor(client: GoogleGenAI, phClient: PostHog) {
    this.client = client
    this.phClient = phClient
  }

  public async generateContent(params: GenerateContentParameters & MonitoringParams): Promise<GeminiResponse> {
    const { providerParams: geminiParams, posthogParams } = extractPosthogParams(params)
    const startTime = Date.now()

    try {
      const response = await this.client.models.generateContent(geminiParams as GenerateContentParameters)
      const latency = (Date.now() - startTime) / 1000

      const availableTools = extractAvailableToolCalls('gemini', geminiParams)

      const metadata = response.usageMetadata
      const finishReason = response.candidates?.[0]?.finishReason
      await captureAiGeneration(this.phClient, {
        ...posthogParams,
        model: geminiParams.model,
        provider: 'gemini',
        input: this.formatInputForPostHog(geminiParams, posthogParams.privacyMode),
        output: formatResponseGemini(response, this.phClient),
        latency,
        baseURL: 'https://generativelanguage.googleapis.com',
        modelParameters: getModelParams(params as GenerateContentParameters & MonitoringParams),
        httpStatus: 200,
        usage: mapGeminiUsage(
          metadata,
          { webSearchCount: calculateGoogleWebSearchCount(response) },
          { billToolUseTokens: geminiToolUseTokensBilled(detectGeminiRetrievalTools(response)) }
        ),
        stopReason: finishReason ?? undefined,
        tools: availableTools,
      })

      return response
    } catch (error: unknown) {
      const latency = (Date.now() - startTime) / 1000
      await captureAiGeneration(this.phClient, {
        ...posthogParams,
        model: geminiParams.model,
        provider: 'gemini',
        input: this.formatInputForPostHog(geminiParams, posthogParams.privacyMode),
        output: [],
        latency,
        baseURL: 'https://generativelanguage.googleapis.com',
        modelParameters: getModelParams(params as GenerateContentParameters & MonitoringParams),
        usage: {},
        error,
      })
      throw error
    }
  }

  public async *generateContentStream(
    params: GenerateContentParameters & MonitoringParams
  ): AsyncGenerator<GeminiResponse, void, unknown> {
    const { providerParams: geminiParams, posthogParams } = extractPosthogParams(params)
    const startTime = Date.now()
    const accumulatedContent: FormattedContent = []
    let firstTokenTime: number | undefined
    let stopReason: string | undefined
    let webSearchCount = 0
    // Grounding, URL context and code execution can arrive on a different chunk
    // than the final usageMetadata, so remember them across the stream and map
    // the usage only when the event is captured.
    const retrievalTools = emptyGeminiRetrievalTools()
    let lastUsageMetadata: GeminiResponse['usageMetadata']
    const buildUsage = (): TokenUsage =>
      lastUsageMetadata
        ? mapGeminiUsage(
            lastUsageMetadata,
            { webSearchCount },
            { billToolUseTokens: geminiToolUseTokensBilled(retrievalTools) }
          )
        : { webSearchCount, rawUsage: undefined }
    let errored = false

    try {
      const stream = await this.client.models.generateContentStream(geminiParams as GenerateContentParameters)

      for await (const chunk of stream) {
        const chunkText = streamedChunkText(chunk)
        // Track first token time when we get text content
        if (firstTokenTime === undefined && chunkText) {
          firstTokenTime = Date.now()
        }
        detectGeminiRetrievalTools(chunk, retrievalTools)
        const chunkWebSearchCount = calculateGoogleWebSearchCount(chunk)
        if (chunkWebSearchCount > webSearchCount) {
          webSearchCount = chunkWebSearchCount
        }

        // chunkText skips thought parts, so read thought summaries from the
        // first candidate's parts (the candidate chunkText reads). Gemini
        // streams thoughts before the answer, so record them first. The first
        // thought starts the time to first token, as reasoning does elsewhere.
        for (const part of chunk.candidates?.[0]?.content?.parts ?? []) {
          if (part.thought === true && part.text) {
            if (firstTokenTime === undefined) {
              firstTokenTime = Date.now()
            }
            appendStreamedText(accumulatedContent, 'reasoning', part.text)
          }
        }

        // Handle text content
        if (chunkText) {
          appendStreamedText(accumulatedContent, 'text', chunkText)
        }

        // Track finish reason from candidates
        if (chunk.candidates?.[0]?.finishReason) {
          stopReason = chunk.candidates[0].finishReason
        }

        // Handle function calls from candidates
        if (chunk.candidates && Array.isArray(chunk.candidates)) {
          for (const candidate of chunk.candidates) {
            if (candidate.content && candidate.content.parts) {
              for (const part of candidate.content.parts) {
                // Type-safe check for functionCall
                if ('functionCall' in part) {
                  if (firstTokenTime === undefined) {
                    firstTokenTime = Date.now()
                  }
                  const funcCall = (part as Part & { functionCall?: { id?: string; name?: string; args?: unknown } })
                    .functionCall
                  if (funcCall?.name) {
                    accumulatedContent.push({
                      type: 'function',
                      ...(funcCall.id != null ? { id: funcCall.id } : {}),
                      function: {
                        name: funcCall.name,
                        arguments: funcCall.args || {},
                      },
                    })
                  }
                } else if (part.inlineData) {
                  // Image (or other binary) output, formatted and redacted as
                  // formatResponseGemini does for generateContent.
                  if (firstTokenTime === undefined) {
                    firstTokenTime = Date.now()
                  }
                  accumulatedContent.push(formatInlineDataBlock(part.inlineData, this.phClient))
                }
              }
            }
          }
        }

        // Update usage metadata - handle both old and new field names
        if (chunk.usageMetadata) {
          lastUsageMetadata = chunk.usageMetadata
        }
        yield chunk
      }
    } catch (error: unknown) {
      errored = true
      const latency = (Date.now() - startTime) / 1000
      await captureAiGeneration(this.phClient, {
        ...posthogParams,
        model: geminiParams.model,
        provider: 'gemini',
        input: this.formatInputForPostHog(geminiParams, posthogParams.privacyMode),
        output: [],
        latency,
        baseURL: 'https://generativelanguage.googleapis.com',
        modelParameters: getModelParams(params as GenerateContentParameters & MonitoringParams),
        usage: buildUsage(),
        error,
      })
      throw error
    } finally {
      // A consumer that stops iterating resumes the pending yield as a return,
      // skipping both the loop tail and the catch. Only a finally runs then, so
      // the success capture lives here to cover completion and cancellation.
      if (!errored) {
        const latency = (Date.now() - startTime) / 1000
        const timeToFirstToken = firstTokenTime !== undefined ? (firstTokenTime - startTime) / 1000 : undefined

        const availableTools = extractAvailableToolCalls('gemini', geminiParams)

        // Format output similar to formatResponseGemini
        const output = accumulatedContent.length > 0 ? [{ role: 'assistant', content: accumulatedContent }] : []

        await captureAiGeneration(this.phClient, {
          ...posthogParams,
          model: geminiParams.model,
          provider: 'gemini',
          input: this.formatInputForPostHog(geminiParams, posthogParams.privacyMode),
          output,
          latency,
          timeToFirstToken,
          baseURL: 'https://generativelanguage.googleapis.com',
          modelParameters: getModelParams(params as GenerateContentParameters & MonitoringParams),
          httpStatus: 200,
          usage: buildUsage(),
          stopReason,
          tools: availableTools,
        })
      }
    }
  }

  public async embedContent(params: EmbedContentParameters & MonitoringParams): Promise<EmbedContentResponse> {
    const { providerParams: geminiParams, posthogParams } = extractPosthogParams(params)
    const startTime = Date.now()

    try {
      const response = await this.client.models.embedContent(geminiParams as EmbedContentParameters)
      const latency = (Date.now() - startTime) / 1000

      const inputTokens = extractEmbeddingTokenCount(response)

      await captureAiGeneration(this.phClient, {
        ...posthogParams,
        eventType: AIEvent.Embedding,
        model: geminiParams.model,
        provider: 'gemini',
        input: withPrivacyMode(this.phClient, posthogParams.privacyMode ?? false, geminiParams.contents),
        output: null,
        latency,
        baseURL: 'https://generativelanguage.googleapis.com',
        modelParameters: getModelParams(params as EmbedContentParameters & MonitoringParams),
        httpStatus: 200,
        usage: {
          inputTokens,
        },
      })

      return response
    } catch (error: unknown) {
      const latency = (Date.now() - startTime) / 1000
      await captureAiGeneration(this.phClient, {
        ...posthogParams,
        eventType: AIEvent.Embedding,
        model: geminiParams.model,
        provider: 'gemini',
        input: withPrivacyMode(this.phClient, posthogParams.privacyMode ?? false, geminiParams.contents),
        output: null,
        latency,
        baseURL: 'https://generativelanguage.googleapis.com',
        modelParameters: getModelParams(params as EmbedContentParameters & MonitoringParams),
        usage: {},
        error,
      })
      throw error
    }
  }

  private formatPartsAsContentBlocks(parts: unknown[]): Array<FormattedContentItem | FormattedGeminiFunctionResponse> {
    const blocks: Array<FormattedContentItem | FormattedGeminiFunctionResponse> = []

    for (const part of parts) {
      // Thought summaries (thinkingConfig.includeThoughts) replayed from a prior model turn
      if (
        part &&
        typeof part === 'object' &&
        'thought' in part &&
        part.thought === true &&
        'text' in part &&
        part.text
      ) {
        blocks.push({ type: 'reasoning', text: String(part.text) })
      }
      // Handle dict/object with text field
      else if (part && typeof part === 'object' && 'text' in part && part.text) {
        blocks.push({ type: 'text', text: String(part.text) })
      }
      // Handle string parts
      else if (typeof part === 'string') {
        blocks.push({ type: 'text', text: part })
      }
      // Handle inlineData (images, audio, PDFs)
      else if (part && typeof part === 'object' && 'inlineData' in part) {
        const inlineData = (part as any).inlineData
        const mimeType = inlineData.mimeType || inlineData.mime_type || 'application/octet-stream'
        blocks.push(buildInlineDataBlock(mimeType, inlineData.data))
      } else if (part && typeof part === 'object' && 'functionCall' in part) {
        const functionCall = (part as Part).functionCall
        if (functionCall?.name) {
          blocks.push({
            type: 'function',
            ...(functionCall.id != null && { id: functionCall.id }),
            function: { name: functionCall.name, arguments: functionCall.args ?? {} },
          })
        }
      } else if (part && typeof part === 'object' && 'functionResponse' in part) {
        const functionResponse = (part as Part).functionResponse
        if (functionResponse?.name) {
          const content = geminiFunctionResponseContent(functionResponse)
          blocks.push({
            type: 'tool_result',
            ...(functionResponse.id != null && { tool_use_id: functionResponse.id }),
            content,
          })
        }
      }
    }

    return blocks
  }

  private formatInput(contents: unknown): FormattedMessage[] {
    if (typeof contents === 'string') {
      return [{ role: 'user', content: contents }]
    }

    if (Array.isArray(contents)) {
      return contents.map((item) => {
        if (typeof item === 'string') {
          return { role: 'user', content: item }
        }

        if (item && typeof item === 'object') {
          const obj = item as Record<string, unknown>
          if ('text' in obj && obj.text) {
            return { role: isString(obj.role) ? obj.role : 'user', content: obj.text }
          }

          if ('content' in obj && obj.content) {
            // If content is a list, format it as content blocks
            if (Array.isArray(obj.content)) {
              const contentBlocks = this.formatPartsAsContentBlocks(obj.content)
              return { role: isString(obj.role) ? obj.role : 'user', content: contentBlocks }
            }
            return { role: isString(obj.role) ? obj.role : 'user', content: obj.content }
          }

          if ('parts' in obj && Array.isArray(obj.parts)) {
            const contentBlocks = this.formatPartsAsContentBlocks(obj.parts)
            return {
              role: isString(obj.role) ? obj.role : 'user',
              content: contentBlocks,
            }
          }
        }

        return { role: 'user', content: toContentString(item) }
      })
    }

    if (contents && typeof contents === 'object') {
      const obj = contents as Record<string, unknown>
      if ('text' in obj && obj.text) {
        return [{ role: 'user', content: obj.text }]
      }

      if ('content' in obj && obj.content) {
        return [{ role: 'user', content: obj.content }]
      }
    }

    return [{ role: 'user', content: toContentString(contents) }]
  }

  private extractSystemInstruction(params: GenerateContentParameters): string | null {
    if (!params || typeof params !== 'object' || !params.config) {
      return null
    }
    const config = params.config as any
    if (!('systemInstruction' in config)) {
      return null
    }
    const systemInstruction = config.systemInstruction
    if (typeof systemInstruction === 'string') {
      return systemInstruction
    }
    if (systemInstruction && typeof systemInstruction === 'object' && 'text' in systemInstruction) {
      return systemInstruction.text
    }
    if (
      systemInstruction &&
      typeof systemInstruction === 'object' &&
      'parts' in systemInstruction &&
      Array.isArray(systemInstruction.parts)
    ) {
      for (const part of systemInstruction.parts) {
        if (part && typeof part === 'object' && 'text' in part && typeof part.text === 'string') {
          return part.text
        }
      }
    }
    if (Array.isArray(systemInstruction)) {
      for (const part of systemInstruction) {
        if (typeof part === 'string') {
          return part
        }
        if (part && typeof part === 'object' && 'text' in part && typeof part.text === 'string') {
          return part.text
        }
      }
    }
    return null
  }

  private boundToolResult(content: unknown): unknown {
    const normalized = formatToolResult(content, this.phClient, Infinity)
    if (isFullAiCaptureEnabled(this.phClient)) return normalized
    const serialized = JSON.stringify(normalized)
    return serialized !== undefined && utf8ByteLength(serialized) > TOOL_RESULT_MAX_BYTES
      ? truncate(serialized, undefined, TOOL_RESULT_MAX_BYTES)
      : normalized
  }

  private formatInputForPostHog(params: GenerateContentParameters, privacyMode: boolean): unknown {
    try {
      if (isPrivacyModeEnabled(this.phClient, privacyMode)) return null

      const preparePart = (part: unknown): unknown => {
        if (!isObject(part) || !Object.hasOwn(part, 'functionResponse') || !isObject(part.functionResponse)) return part
        const response = part.functionResponse
        const hasParts = response.parts !== undefined
        const hasResponse = Object.hasOwn(response, 'response')
        if (!hasParts && !hasResponse) return part
        const formatted = this.boundToolResult(geminiFunctionResponseContent(response))
        const prepared = { ...response }
        if (hasParts && isObject(formatted)) {
          if (hasResponse) prepared.response = formatted.response
          prepared.parts = formatted.parts
        } else {
          // An oversized combined payload can be a marked preview instead of
          // an object. Keep that marker as result content, never spread a string.
          prepared.response = formatted
          if (hasParts) delete prepared.parts
        }
        return { ...part, functionResponse: prepared }
      }
      const prepareContent = (content: unknown): unknown => {
        const part = preparePart(content)
        if (!isObject(part)) return part
        const originalParts = Object.hasOwn(part, 'parts') ? part.parts : undefined
        const originalContent = Object.hasOwn(part, 'content') ? part.content : undefined
        const parts = Array.isArray(originalParts) ? originalParts.map(preparePart) : undefined
        const blocks = Array.isArray(originalContent) ? originalContent.map(preparePart) : undefined
        const partsChanged = parts?.some((value, index) => value !== (originalParts as unknown[])[index])
        const contentChanged = blocks?.some((value, index) => value !== (originalContent as unknown[])[index])
        if (!partsChanged && !contentChanged) return part
        return {
          ...part,
          ...(partsChanged && { parts }),
          ...(contentChanged && { content: blocks }),
        }
      }
      const contents = Array.isArray(params.contents)
        ? params.contents.map(prepareContent)
        : prepareContent(params.contents)
      // Bound typed tool results before the existing whole-input redactor.
      // Keep redaction before fallback JSON serialization for single Content/Part inputs.
      const sanitized = sanitizeGemini(contents, this.phClient)
      const messages = this.formatInput(sanitized)
      const systemInstruction = this.extractSystemInstruction(params)
      if (systemInstruction && !messages.some((message) => message.role === 'system')) {
        return [{ role: 'system', content: systemInstruction }, ...messages]
      }
      return messages
    } catch {
      return '[Unserializable]'
    }
  }
}

/**
 * Extract total token count from a Gemini embed_content response.
 * Token counts are only available per-embedding via Vertex AI's statistics.tokenCount.
 * Returns 0 if no token counts are available.
 */
function extractEmbeddingTokenCount(response: EmbedContentResponse): number {
  let total = 0
  if (response.embeddings) {
    for (const embedding of response.embeddings) {
      if (embedding.statistics?.tokenCount != null) {
        total += embedding.statistics.tokenCount
      }
    }
  }
  return total
}

/**
 * Detect if Google Search grounding was used in the response.
 * Gemini bills per request that uses grounding, not per individual query.
 * Returns 1 if grounding was used, 0 otherwise.
 */
function calculateGoogleWebSearchCount(response: unknown): number {
  if (!response || typeof response !== 'object' || !('candidates' in response)) {
    return 0
  }

  const candidates = response.candidates

  if (!Array.isArray(candidates)) {
    return 0
  }

  const hasGrounding = candidates.some((candidate: unknown) => {
    if (!candidate || typeof candidate !== 'object') {
      return false
    }

    // Check for grounding metadata
    if ('groundingMetadata' in candidate && candidate.groundingMetadata) {
      const metadata = candidate.groundingMetadata as any

      if (typeof metadata === 'object') {
        // Check if web_search_queries exists and is non-empty
        if (
          'webSearchQueries' in metadata &&
          Array.isArray(metadata.webSearchQueries) &&
          metadata.webSearchQueries.length > 0
        ) {
          return true
        }

        // Check if grounding_chunks exists and is non-empty
        if (
          'groundingChunks' in metadata &&
          Array.isArray(metadata.groundingChunks) &&
          metadata.groundingChunks.length > 0
        ) {
          return true
        }
      }
    }

    // Check for google search in function calls
    if ('content' in candidate && candidate.content && typeof candidate.content === 'object') {
      const content = candidate.content

      if ('parts' in content && Array.isArray(content.parts)) {
        return content.parts.some((part: unknown) => {
          if (!part || typeof part !== 'object' || !('functionCall' in part)) {
            return false
          }

          const functionCall = part.functionCall

          if (
            functionCall &&
            typeof functionCall === 'object' &&
            'name' in functionCall &&
            typeof functionCall.name === 'string'
          ) {
            return functionCall.name.includes('google_search') || functionCall.name.includes('grounding')
          }

          return false
        })
      }
    }

    return false
  })

  return hasGrounding ? 1 : 0
}

export default PostHogGoogleGenAI
export { PostHogGoogleGenAI as Gemini }
export { PostHogGoogleGenAI as GoogleGenAI }
