import { jsonByteSize } from './truncation'

/** Step the size is rounded up to when responses are not captured. */
const ROUNDED_BYTES = 1024

/** What `{}` takes: neither `content` nor `structuredContent` was serialized. */
const NOTHING_MEASURED = 2

/**
 * The UTF-8 bytes of a tool result's `content` and `structuredContent` as compact JSON
 * (`$mcp_response_bytes`). The rest of the result is left out because MCP SDKs add different
 * defaults there, which would give the same tool different sizes. `undefined` when there is
 * nothing to measure or it does not serialize, never 0.
 */
export function toolResultBytes(result: unknown): number | undefined {
  try {
    const { content, structuredContent } = (result ?? {}) as { content?: unknown; structuredContent?: unknown }
    const bytes = jsonByteSize({
      content: Array.isArray(content) ? content : undefined,
      structuredContent: structuredContent ?? undefined,
    })
    return bytes > NOTHING_MEASURED ? bytes : undefined
  } catch {
    return undefined
  }
}

/**
 * `toolResultBytes` rounded up to the next KiB, for a server that does not capture responses.
 * The exact size can give a short answer away: `true` and `false` differ by one byte.
 */
export function roundedToolResultBytes(result: unknown): number | undefined {
  const bytes = toolResultBytes(result)
  return bytes === undefined ? undefined : Math.ceil(bytes / ROUNDED_BYTES) * ROUNDED_BYTES
}
