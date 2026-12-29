import type { LlmResponse } from '@google/adk'
import type { Part } from '@google/genai'

type ModelFinish = Pick<LlmResponse, 'finishReason' | 'errorCode' | 'errorMessage' | 'partial'>

export interface StreamedModelResponse {
  requestModel?: string
  isStreaming?: boolean
  parts: Part[]
  partialText: Part[]
  repeatableText: Part[]
  usage?: LlmResponse['usageMetadata']
  modelVersion?: string
  finish?: ModelFinish
}

export function createStreamedModelResponse(isStreaming?: boolean, requestModel?: string): StreamedModelResponse {
  return { isStreaming, requestModel, parts: [], partialText: [], repeatableText: [] }
}

export function recordModelMetadata(streamed: StreamedModelResponse, llmResponse: LlmResponse): void {
  if (llmResponse.partial !== undefined) {
    streamed.isStreaming ??= true
  }
  streamed.usage = llmResponse.usageMetadata ?? streamed.usage
  streamed.modelVersion = llmResponse.modelVersion ?? streamed.modelVersion
}

export function appendPartialText(streamed: StreamedModelResponse, llmResponse: LlmResponse): void {
  const { partialText } = streamed
  for (const { text, thought } of llmResponse.content?.parts ?? []) {
    if (!text) {
      continue
    }
    const last = partialText[partialText.length - 1]
    if (last && !!last.thought === !!thought) {
      last.text += text
    } else {
      partialText.push({ text, thought })
    }
  }
}

export function appendStreamedParts(streamed: StreamedModelResponse, llmResponse: LlmResponse): void {
  const parts = llmResponse.content?.parts ?? []
  streamed.parts.push(...parts)
  if (parts.some((part) => part.text)) {
    streamed.partialText = []
  }
}

// Text with a finish reason only comes from ADK's close(), so nothing follows it; other finishes may precede close().
export function expectsClosingResponse(streamed: StreamedModelResponse, llmResponse: LlmResponse): boolean {
  const parts = llmResponse.content?.parts ?? []
  const hasStreamedParts = streamed.partialText.length > 0 || streamed.parts.length > 0
  return (
    !!streamed.isStreaming &&
    (!streamed.finish || (!!streamed.finish.partial && hasStreamedParts)) &&
    !!llmResponse.finishReason &&
    !llmResponse.turnComplete &&
    (parts.length > 0 || (!!llmResponse.errorCode && llmResponse.partial === undefined)) &&
    !parts.some((part) => part.text)
  )
}

export function holdModelFinish(streamed: StreamedModelResponse, llmResponse: LlmResponse): void {
  const { finishReason, errorCode, errorMessage, partial } = llmResponse
  streamed.finish = { finishReason, errorCode, errorMessage, partial }

  if (!partial && llmResponse.content?.parts?.length) {
    streamed.parts = mergeStreamedParts(streamed, llmResponse)
    streamed.repeatableText = streamed.partialText
    streamed.partialText = []
  }
}

export function resolveModelFinish(streamed: StreamedModelResponse, llmResponse: LlmResponse): ModelFinish {
  return llmResponse.finishReason || llmResponse.errorCode ? llmResponse : (streamed.finish ?? llmResponse)
}

export function mergeStreamedParts(streamed: StreamedModelResponse, llmResponse: LlmResponse): Part[] {
  const parts = llmResponse.content?.parts ?? []
  // A completed turn repeats every part already streamed, so merging would duplicate them.
  if (llmResponse.turnComplete && parts.length > 0) {
    return parts
  }
  return [
    ...streamed.parts,
    ...findUnrepeatedText(streamed, parts),
    ...removeRepeatedText(parts, streamed.repeatableText),
  ]
}

function findUnrepeatedText({ partialText, requestModel }: StreamedModelResponse, parts: Part[]): Part[] {
  if (parts.some((part) => part.text)) {
    return []
  }
  // ADK replaces the text of a Gemma 3 model with the one function call parsed from it.
  if (requestModel?.startsWith('gemma-3') && parts.length === 1 && parts[0].functionCall) {
    return partialText.filter((part) => part.thought)
  }
  return partialText
}

function removeRepeatedText(parts: Part[], repeatableText: Part[]): Part[] {
  const join = (isThought: boolean) =>
    repeatableText
      .filter((part) => !!part.thought === isThought)
      .map((part) => part.text)
      .join('')
  const repeated = { thought: join(true), answer: join(false) }

  return parts.flatMap((part) => {
    const kind = part.thought ? 'thought' : 'answer'
    const text = part.text
    if (!text || !repeated[kind]) {
      return [part]
    }
    if (repeated[kind].startsWith(text)) {
      repeated[kind] = repeated[kind].slice(text.length)
      return []
    }
    const remaining = text.startsWith(repeated[kind]) ? text.slice(repeated[kind].length) : text
    repeated[kind] = ''
    return [{ ...part, text: remaining }]
  })
}
