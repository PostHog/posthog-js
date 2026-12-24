import type { Part } from '@google/genai'
import type { FullAiCaptureGate } from '../captureAiEvent'
import { sanitizeGemini } from '../sanitization'
import type { FormattedGeminiPart } from '../types'

const MEDIA_KINDS = ['image', 'video', 'audio'] as const

export function buildGeminiPartBlock(part: Part): FormattedGeminiPart | undefined {
  const { fileData, executableCode, codeExecutionResult, toolCall, toolResponse } = part
  if (fileData) {
    const { mimeType, fileUri, displayName } = fileData
    return {
      type: MEDIA_KINDS.find((kind) => mimeType?.startsWith(`${kind}/`)) ?? 'file',
      file_data: { mime_type: mimeType, file_uri: fileUri, display_name: displayName },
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
    return { type: 'tool_call', tool_call: { id, tool_type: toolType, args } }
  }
  if (toolResponse) {
    const { id, toolType, response } = toolResponse
    return { type: 'tool_response', tool_response: { id, tool_type: toolType, response } }
  }
  return undefined
}

export function formatGeminiPartBlock(part: Part, client?: FullAiCaptureGate): FormattedGeminiPart | undefined {
  return sanitizeGemini(buildGeminiPartBlock(part), client) as FormattedGeminiPart | undefined
}
