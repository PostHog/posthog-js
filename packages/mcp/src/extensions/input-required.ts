import type { CompatibleRequestHandlerExtra, JsonRecord, MCPRequestLike } from '../types'
import { limitEntries, MAX_BREADTH } from './truncation'

/**
 * `input_required` rounds from the 2026-07-28 revision. A tool that needs more
 * input, such as a confirmation form, answers `tools/call` with an
 * `input_required` result and runs when the client retries with the answers. The
 * round is not a tool call: it is `$mcp_input_required`, and the retry that
 * completes the call is the one `$mcp_tool_call`.
 *
 * Everything here reads values a server, a client, or a host handed over, so
 * none of it throws: what cannot be read is left out.
 */

export const INPUT_REQUIRED_ERROR_TYPE = 'input_required'
export const LEGACY_INPUT_REQUIRED_MESSAGE =
  'The tool asked for more input, which a client on a protocol revision before 2026-07-28 cannot receive'

function isRecord(value: unknown): value is JsonRecord {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function isInputRequiredResult(result: unknown): boolean {
  try {
    return isRecord(result) && result.resultType === 'input_required'
  } catch {
    return false
  }
}

/**
 * What an `input_required` round asks for, or `undefined` when `result` is not a
 * round. Empty when the round has only `requestState`, which is never read.
 */
export function readInputRequests(result: unknown): JsonRecord | undefined {
  if (!isInputRequiredResult(result)) {
    return undefined
  }
  try {
    return normalizeInputRequests((result as JsonRecord).inputRequests)
  } catch {
    return {}
  }
}

/**
 * A round's `inputRequests` under their keys, in key order: each request's
 * `method` and `params` as the client receives them, without `_meta` or `task`.
 * Strings stay whole, because redaction has to see past a string's cut.
 */
export function normalizeInputRequests(requests: unknown): JsonRecord {
  return mapEntries(requests, (request) => {
    if (!isRecord(request)) {
      return {}
    }
    const kept: JsonRecord = {}
    if (typeof request.method === 'string') {
      kept.method = request.method
    }
    if (isRecord(request.params)) {
      const { _meta, task: _task, ...params } = request.params
      kept.params = params
    }
    return limitEntries(kept) as JsonRecord
  })
}

/** The method of each request, in key order with duplicates kept. */
export function inputRequestMethods(requests: JsonRecord): string[] {
  return Object.keys(requests)
    .sort()
    .map((key) => (requests[key] as JsonRecord).method)
    .filter((method): method is string => typeof method === 'string')
}

/**
 * What the user chose for each of a retry's `inputResponses`, in key order, or
 * `undefined` when there are none. Only an elicitation's `action` is kept: a
 * form's `content`, the client's roots, or a sampled message is what the user
 * typed or the client holds, and no redaction pass can make that safe.
 */
export function normalizeInputResponses(responses: unknown): JsonRecord | undefined {
  const choices = mapEntries(responses, (response) =>
    isRecord(response) && typeof response.action === 'string' ? { action: response.action } : {}
  )
  return Object.keys(choices).length > 0 ? choices : undefined
}

/**
 * The choices a `tools/call` request carries. MCP SDK v2 moves `inputResponses`
 * off the params onto the context, and lists the keys of the answers it refused
 * separately; the client sent those too.
 */
export function readInputResponses(
  request: MCPRequestLike,
  extra: CompatibleRequestHandlerExtra | undefined
): JsonRecord | undefined {
  try {
    const { inputResponses, droppedInputResponseKeys } = extra?.mcpReq ?? {}
    if (!isRecord(inputResponses)) {
      return normalizeInputResponses(request.params?.inputResponses)
    }
    const refused = Array.isArray(droppedInputResponseKeys) ? droppedInputResponseKeys : []
    return normalizeInputResponses({ ...Object.fromEntries(refused.map((key) => [key, null])), ...inputResponses })
  } catch {
    return undefined
  }
}

function mapEntries(value: unknown, read: (entry: unknown) => JsonRecord): JsonRecord {
  try {
    if (!isRecord(value)) {
      return {}
    }
    const keys = Object.keys(value).sort().slice(0, MAX_BREADTH)
    return Object.fromEntries(keys.map((key) => [key, readEntry(value, key, read)]))
  } catch {
    return {}
  }
}

function readEntry(value: JsonRecord, key: string, read: (entry: unknown) => JsonRecord): JsonRecord {
  try {
    return read(value[key])
  } catch {
    return {}
  }
}
