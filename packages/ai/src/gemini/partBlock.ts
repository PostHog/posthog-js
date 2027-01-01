import type { Part } from '@google/genai'
import type { FullAiCaptureGate } from '../captureAiEvent'
import { sanitizeGemini } from '../sanitization'
import { isString } from '../typeGuards'
import type { FormattedGeminiPart } from '../types'

const MEDIA_KINDS = ['image', 'video', 'audio'] as const

export function buildGeminiPartBlock(part: Part): FormattedGeminiPart | undefined {
  const { fileData, executableCode, codeExecutionResult, toolCall, toolResponse } = part
  if (fileData) {
    const { mimeType, fileUri, displayName } = fileData
    const normalizedMime = isString(mimeType) ? mimeType.toLowerCase() : undefined
    return {
      type: MEDIA_KINDS.find((kind) => normalizedMime?.startsWith(`${kind}/`)) ?? 'file',
      file_data: {
        ...(mimeType != null ? { mime_type: mimeType } : {}),
        ...(fileUri != null ? { file_uri: fileUri } : {}),
        ...(displayName != null ? { display_name: displayName } : {}),
      },
    }
  }
  if (executableCode) {
    return { type: 'executable_code', executable_code: executableCode }
  }
  if (codeExecutionResult) {
    return { type: 'code_execution_result', code_execution_result: codeExecutionResult }
  }
  if (toolCall) {
    const { id, toolType, args } = toolCall
    return {
      type: 'tool_call',
      tool_call: {
        ...(id != null ? { id } : {}),
        ...(toolType != null ? { tool_type: toolType } : {}),
        ...(args != null ? { args } : {}),
      },
    }
  }
  if (toolResponse) {
    const { id, toolType, response } = toolResponse
    return {
      type: 'tool_response',
      tool_response: {
        ...(id != null ? { id } : {}),
        ...(toolType != null ? { tool_type: toolType } : {}),
        ...(response != null ? { response } : {}),
      },
    }
  }
  return undefined
}

export function formatGeminiPartBlock(part: Part, client?: FullAiCaptureGate): FormattedGeminiPart | undefined {
  return sanitizeGemini(buildGeminiPartBlock(part), client) as FormattedGeminiPart | undefined
}
