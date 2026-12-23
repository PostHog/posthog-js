import { jsonByteSize } from './truncation'

/**
 * The UTF-8 bytes of a tool result's `content` and `structuredContent` as compact JSON
 * (`$mcp_response_bytes`). The rest of the result is left out because MCP SDKs add different
 * defaults there, which would give the same tool different sizes. `undefined` when there is
 * nothing to measure or it does not serialize, never 0.
 */
export function toolResultBytes(result: unknown): number | undefined {
  try {
    const { content, structuredContent } = (result ?? {}) as { content?: unknown; structuredContent?: unknown }
    const measured = {
      content: Array.isArray(content) ? content : undefined,
      structuredContent: structuredContent ?? undefined,
    }
    return measured.content || measured.structuredContent !== undefined ? jsonByteSize(measured) : undefined
  } catch {
    return undefined
  }
}
