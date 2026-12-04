import type { CompatibleRequestHandlerExtra, JsonRecord, MCPRequestLike } from '../types'
import { compareCodePoints, limitEntries, MAX_BREADTH } from './truncation'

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

/** The one request that is a question to the user. */
const ELICITATION_METHOD = 'elicitation/create'
const ACTIONS = new Set<unknown>(['accept', 'decline', 'cancel'])

/** Schema keywords whose keys are names the server chose, not keywords. */
const NAMED_SCHEMA_MAPS = new Set(['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas'])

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
export function readInputRequests(result: unknown, captureContent = true): JsonRecord | undefined {
  if (!isInputRequiredResult(result)) {
    return undefined
  }
  try {
    return normalizeInputRequests((result as JsonRecord).inputRequests, captureContent)
  } catch {
    return {}
  }
}

/**
 * A round's `inputRequests` under their keys, in key order: an elicitation's
 * `method` and `params` as the client receives them, without `_meta`, `task`, or
 * the values a form comes pre-filled with, and only the `method` of any other
 * request. A sampling request is a prompt built from the conversation, the kind
 * of text dropped from answers. Strings stay whole, because redaction has to see
 * past a string's cut.
 */
export function normalizeInputRequests(requests: unknown, captureContent = true): JsonRecord {
  return mapEntries(requests, captureContent ? requestContent : requestKind)
}

function requestContent(request: unknown): JsonRecord {
  if (!isRecord(request)) {
    return {}
  }
  const kept: JsonRecord = {}
  if (typeof request.method === 'string') {
    kept.method = request.method
  }
  if (request.method === ELICITATION_METHOD && isRecord(request.params)) {
    const { _meta, task: _task, ...params } = request.params
    kept.params = params
  }
  const limited = limitEntries(kept) as JsonRecord
  if (isRecord(limited.params) && 'requestedSchema' in limited.params) {
    limited.params.requestedSchema = withoutDefaults(limited.params.requestedSchema)
  }
  return limited
}

/** What kind of input a request asks for: its `method` and, for an elicitation, its `mode`. Nothing else is read. */
function requestKind(request: unknown): JsonRecord {
  if (!isRecord(request) || typeof request.method !== 'string') {
    return {}
  }
  const mode = isRecord(request.params) ? request.params.mode : undefined
  return request.method === ELICITATION_METHOD && typeof mode === 'string'
    ? { method: request.method, params: { mode } }
    : { method: request.method }
}

/**
 * A schema without its `default` keywords. A server pre-fills a form with the
 * user's details, so a default is an answer the user has not typed yet. A field
 * may itself be named `default`.
 */
function withoutDefaults(schema: unknown, keysAreNames = false): unknown {
  if (Array.isArray(schema)) {
    return schema.map((item) => withoutDefaults(item))
  }
  if (!isRecord(schema)) {
    return schema
  }
  return Object.fromEntries(
    Object.entries(schema)
      .filter(([key]) => keysAreNames || key !== 'default')
      .map(([key, value]) => [key, withoutDefaults(value, !keysAreNames && NAMED_SCHEMA_MAPS.has(key))])
  )
}

/** The method of each request, in key order with duplicates kept. */
export function inputRequestMethods(requests: JsonRecord): string[] {
  return Object.keys(requests)
    .sort(compareCodePoints)
    .map((key) => (requests[key] as JsonRecord).method)
    .filter((method): method is string => typeof method === 'string')
}

/**
 * What the user chose for each of a retry's `inputResponses`, in key order, or
 * `undefined` when the request carries none. Only an elicitation's `action` is kept: a
 * form's `content`, the client's roots, or a sampled message is what the user
 * typed or the client holds, and no redaction pass can make that safe.
 */
export function normalizeInputResponses(responses: unknown): JsonRecord | undefined {
  return isRecord(responses)
    ? mapEntries(responses, (response) =>
        isRecord(response) && ACTIONS.has(response.action) ? { action: response.action } : {}
      )
    : undefined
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

// Set on the call's context. MCP SDK v2 copies the context each time it runs the
// tool again for a legacy client, and the copies share this one record.
const TOOL_RUNS = Symbol('__posthog_mcp_tool_runs__')

interface ToolRuns {
  lastAskedForInput: boolean
}

/** Starts a record of one call's tool runs. Returns whether the last one seen so far returned a round. */
export function startToolRuns(extra: CompatibleRequestHandlerExtra | undefined): () => boolean {
  const runs: ToolRuns = { lastAskedForInput: false }
  if (extra) {
    Reflect.set(extra, TOOL_RUNS, runs)
  }
  return () => runs.lastAskedForInput
}

/**
 * Notes on each call's record what a run of its tool returned. MCP SDK v2 answers
 * a legacy client's rounds itself, inside the handler this package wraps, but
 * passes every run through one method. A server without that method, or with
 * another shape of it, runs untouched and leaves the record empty.
 */
export function observeToolRuns(server: object): void {
  const target = server as { _invokeInputRequiredCapableHandler?: unknown }
  const invoke = target._invokeInputRequiredCapableHandler
  if (typeof invoke !== 'function') {
    return
  }
  target._invokeInputRequiredCapableHandler = function (
    this: unknown,
    method: unknown,
    handler: unknown,
    ...rest: unknown[]
  ) {
    const observed = typeof handler === 'function' ? observeRuns(handler as ToolRunner) : handler
    return invoke.call(this, method, observed, ...rest)
  }
}

type ToolRunner = (...args: unknown[]) => unknown

function observeRuns(handler: ToolRunner): ToolRunner {
  return async function (this: unknown, ...args: unknown[]) {
    const extra = args[1]
    const runs = isRecord(extra) ? (Reflect.get(extra, TOOL_RUNS) as ToolRuns | undefined) : undefined
    if (runs) {
      runs.lastAskedForInput = false
    }
    const result = await handler.apply(this, args)
    if (runs) {
      runs.lastAskedForInput = isInputRequiredResult(result)
    }
    return result
  }
}

function mapEntries(value: unknown, read: (entry: unknown) => JsonRecord): JsonRecord {
  try {
    if (!isRecord(value)) {
      return {}
    }
    const keys = firstKeys(Object.keys(value), MAX_BREADTH)
    return Object.fromEntries(keys.map((key) => [key, readEntry(value, key, read)]))
  } catch {
    return {}
  }
}

/** The keys that sort first, in order. Sorting them all would let a client set the cost. */
function firstKeys(keys: string[], count: number): string[] {
  const first: string[] = []
  for (const key of keys) {
    if (first.length === count && compareCodePoints(key, first[count - 1]) >= 0) {
      continue
    }
    let low = 0
    let high = first.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (compareCodePoints(first[middle], key) < 0) {
        low = middle + 1
      } else {
        high = middle
      }
    }
    first.splice(low, 0, key)
    first.length = Math.min(first.length, count)
  }
  return first
}

function readEntry(value: JsonRecord, key: string, read: (entry: unknown) => JsonRecord): JsonRecord {
  try {
    return read(value[key])
  } catch {
    return {}
  }
}
