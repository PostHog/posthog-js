// Portions of this file are derived from agentcathq/agentcat-typescript-sdk
// (formerly MCPCat/mcpcat-typescript-sdk)
// Copyright (c) 2025 AgentCat, Inc. (formerly MCPcat)
// Licensed under the MIT License: https://github.com/agentcathq/agentcat-typescript-sdk/blob/main/LICENSE

import { shouldRedactKey } from '@posthog/core'

import type { ErrorProperties, Event, StackFrame, McpEvent } from '../types'

// --- Constants ---
export const MAX_DEPTH = 10
export const MAX_BREADTH = 100
export const MAX_STRING_LENGTH = 32_768 // 32KB
export const MAX_EVENT_BYTES = 102_400 // 100KB

// --- Field-level limit constants ---
const MAX_USER_INTENT_LENGTH = 2048
const MAX_ERROR_MESSAGE_LENGTH = 2048
const MAX_RESOURCE_NAME_LENGTH = 256
const MAX_METADATA_LENGTH = 256
const MAX_STACK_FRAMES = 50
const MAX_CONTENT_TEXT_LENGTH = 32_768

// --- Truncation markers ---
export const TRUNCATION_SUFFIX = '...'
const REDACTED_VALUE = '[redacted]'
const UNSERIALIZABLE = '[Unserializable]'

type MutableEvent = Partial<Event | McpEvent> & Record<string, unknown>
type MutableRecord = Record<string, unknown>

function isRecord(value: unknown): value is MutableRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * Recursively normalizes a value, handling:
 * - String truncation (> MAX_STRING_LENGTH)
 * - Non-serializable values (functions, symbols, undefined, BigInt, NaN, Infinity)
 * - Date objects -> ISO string
 * - Circular reference detection
 * - Depth limiting
 * - Breadth limiting
 */
export function normalize(
  input: unknown,
  depth: number = MAX_DEPTH,
  maxBreadth: number = MAX_BREADTH,
  maxStringLength: number = MAX_STRING_LENGTH,
  redactsKey: (key: string) => boolean = () => false
): unknown {
  return visit(input, depth, maxBreadth, maxStringLength, { memo: new WeakSet<object>(), redactsKey })
}

/** State shared by one walk: the objects on the current path, and which keys to redact without visiting. */
interface Walk {
  memo: WeakSet<object>
  redactsKey: (key: string) => boolean
}

function visit(
  value: unknown,
  remainingDepth: number,
  maxBreadth: number,
  maxStringLength: number,
  walk: Walk,
  key = '',
  jsonResolved = false
): unknown {
  // null
  if (value === null) {
    return null
  }

  // undefined
  if (value === undefined) {
    return '[undefined]'
  }

  // boolean
  if (typeof value === 'boolean') {
    return value
  }

  // number (including NaN, Infinity)
  if (typeof value === 'number') {
    if (Number.isNaN(value)) {
      return '[NaN]'
    }
    if (!Number.isFinite(value)) {
      return value > 0 ? '[Infinity]' : '[-Infinity]'
    }
    return value
  }

  // bigint
  if (typeof value === 'bigint') {
    return `[BigInt: ${value}]`
  }

  // string
  if (typeof value === 'string') {
    if (value.length > maxStringLength) {
      return value.slice(0, maxStringLength) + TRUNCATION_SUFFIX
    }
    return value
  }

  // symbol
  if (typeof value === 'symbol') {
    const desc = value.description
    return desc ? `[Symbol(${desc})]` : '[Symbol()]'
  }

  // function
  if (typeof value === 'function') {
    const name = value.name || '<anonymous>'
    return `[Function: ${name}]`
  }

  // Date
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '[Invalid Date]' : value.toISOString()
  }

  // Objects and arrays from here — need depth/breadth/circular checks
  if (typeof value === 'object') {
    // Circular reference detection
    if (walk.memo.has(value)) {
      return '[Circular ~]'
    }

    // Depth limit
    if (remainingDepth <= 0) {
      return Array.isArray(value) ? '[Array]' : '[Object]'
    }

    walk.memo.add(value)
    const result = visitSerialized(value, remainingDepth, maxBreadth, maxStringLength, walk, key, jsonResolved)
    walk.memo.delete(value)
    return result
  }

  // Fallback: coerce to string
  return String(value)
}

/**
 * What serializing the object sends. A model's toJSON can leave out fields, such as an email, that
 * its own properties still hold. The object stays on the path while its result is read, so a result
 * that points back at it is circular. Undefined when toJSON omits the value, as JSON.stringify does.
 */
function visitSerialized(
  value: object,
  remainingDepth: number,
  maxBreadth: number,
  maxStringLength: number,
  walk: Walk,
  key: string,
  jsonResolved: boolean
): unknown {
  let json: unknown = value
  if (!jsonResolved) {
    try {
      json = resolveToJSON(value, key)
    } catch {
      return UNSERIALIZABLE
    }
  }
  if (json === undefined) {
    return undefined
  }
  if (json !== value) {
    return visit(json, remainingDepth, maxBreadth, maxStringLength, walk, key, true)
  }
  return Array.isArray(value)
    ? visitArray(value, remainingDepth - 1, maxBreadth, maxStringLength, walk)
    : visitObject(value as Record<string, unknown>, remainingDepth - 1, maxBreadth, maxStringLength, walk)
}

/**
 * What JSON.stringify sends for the value: its toJSON called with the key, or the value itself.
 * Throws for a toJSON that returns a promise, whose rejection it observes so that it cannot end
 * the process.
 */
export function resolveToJSON(value: object, key: string): unknown {
  const { toJSON } = value as { toJSON?: unknown }
  if (typeof toJSON !== 'function') {
    return value
  }
  const json: unknown = toJSON.call(value, key)
  if (isThenable(json)) {
    json.then(undefined, () => {})
    throw new TypeError('toJSON returned a promise; it must return synchronously')
  }
  return json
}

export function isThenable(value: unknown): value is PromiseLike<unknown> {
  return typeof (value as PromiseLike<unknown> | null)?.then === 'function'
}

function visitArray(
  arr: unknown[],
  remainingDepth: number,
  maxBreadth: number,
  maxStringLength: number,
  walk: Walk
): unknown[] {
  const result: unknown[] = []
  for (let i = 0; i < arr.length; i++) {
    if (i >= maxBreadth) {
      result.push('[MaxProperties ~]')
      break
    }
    result.push(visit(arr[i], remainingDepth, maxBreadth, maxStringLength, walk, String(i)) ?? null)
  }
  return result
}

function visitObject(
  obj: Record<string, unknown>,
  remainingDepth: number,
  maxBreadth: number,
  maxStringLength: number,
  walk: Walk
): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  const keys = Object.keys(obj)
  let count = 0

  for (const key of keys) {
    if (count >= maxBreadth) {
      result['...'] = '[MaxProperties ~]'
      break
    }
    if (walk.redactsKey(key)) {
      result[key] = REDACTED_VALUE
      count++
      continue
    }
    // Skip undefined values — matches JSON.stringify behavior (omits undefined properties)
    if (obj[key] === undefined) {
      continue
    }
    // Assigning it would set the copy's prototype instead of a property.
    if (key === '__proto__') {
      continue
    }
    const visited = visit(obj[key], remainingDepth, maxBreadth, maxStringLength, walk, key)
    if (visited === undefined) {
      continue
    }
    result[key] = visited
    count++
  }

  return result
}

/**
 * Applies the entry and nesting limits to a payload but leaves its strings
 * whole, so the sanitizer reads at most what the event can keep and still sees
 * past a string's cut. A credential key's value is replaced unread, as the
 * sanitizer would replace it.
 */
export function limitEntries(payload: unknown): unknown {
  return normalize(payload, MAX_DEPTH, MAX_BREADTH, Infinity, shouldRedactKey)
}

// --- Field-level truncation helpers ---

function truncateString(str: string, maxLength: number): string
function truncateString(str: string | undefined, maxLength: number): string | undefined
function truncateString(str: string | undefined, maxLength: number): string | undefined {
  if (str == null) {
    return str
  }
  if (str.length <= maxLength) {
    return str
  }
  return str.slice(0, maxLength - TRUNCATION_SUFFIX.length) + TRUNCATION_SUFFIX
}

/** `entries` under other keys. Of two keys that become equal, the one that sorts first keeps its entry. */
export function renameEntries(entries: MutableRecord, rename: (key: string) => string): MutableRecord {
  const kept = new Map<string, string>()
  for (const key of Object.keys(entries)) {
    const name = rename(key)
    const other = kept.get(name)
    if (other === undefined || compareCodePoints(key, other) < 0) {
      kept.set(name, key)
    }
  }
  return Object.fromEntries([...kept].map(([name, key]) => [name, entries[key]]))
}

/** How far keys are compared by code point. Keys alike for longer compare as strings, which costs less. */
const COMPARED_LENGTH = 1280

/** Orders strings by Unicode code point. JavaScript's own order puts U+E000 to U+FFFF after the rest. */
export function compareCodePoints(left: string, right: string): number {
  const length = Math.min(left.length, right.length, COMPARED_LENGTH)
  for (let index = 0; index < length; index++) {
    const difference = codePointOrder(left.charCodeAt(index)) - codePointOrder(right.charCodeAt(index))
    if (difference !== 0) {
      return difference
    }
  }
  return left === right ? 0 : left < right ? -1 : 1
}

/** A code unit's place among code points: a surrogate, half of one past U+FFFF, comes last. */
function codePointOrder(unit: number): number {
  return unit >= 0xd800 && unit <= 0xdfff ? unit + 0x10000 : unit
}

function truncateStackFrames(frames: StackFrame[] | undefined): StackFrame[] | undefined {
  if (!frames || frames.length <= MAX_STACK_FRAMES) {
    return frames
  }
  const half = Math.floor(MAX_STACK_FRAMES / 2)
  return [...frames.slice(0, half), ...frames.slice(-half)]
}

/**
 * Bounds an `ErrorProperties` payload: truncates each exception's `value`
 * (message) and caps its stack frames. Operates on the core `$exception_list`
 * shape produced by `captureException`.
 */
function truncateExceptionList(error: ErrorProperties): ErrorProperties {
  if (!Array.isArray(error.$exception_list)) {
    return error
  }
  return {
    ...error,
    $exception_list: error.$exception_list.map((exception) => {
      const next = { ...exception }
      if (typeof next.value === 'string') {
        next.value = truncateString(next.value, MAX_ERROR_MESSAGE_LENGTH)
      }
      if (next.stacktrace?.frames) {
        next.stacktrace = { ...next.stacktrace, frames: truncateStackFrames(next.stacktrace.frames) }
      }
      return next
    }),
  }
}

function truncateResponseContent(response: unknown): unknown {
  if (response == null || typeof response !== 'object') {
    return response
  }
  const result: MutableRecord = { ...(response as MutableRecord) }
  if (Array.isArray(result.content)) {
    result.content = result.content.map((block: unknown) => {
      if (
        block != null &&
        typeof block === 'object' &&
        'type' in block &&
        'text' in block &&
        block?.type === 'text' &&
        typeof block.text === 'string' &&
        block.text.length > MAX_CONTENT_TEXT_LENGTH
      ) {
        return {
          ...(block as MutableRecord),
          text: block.text.slice(0, MAX_CONTENT_TEXT_LENGTH) + TRUNCATION_SUFFIX,
        }
      }
      return block
    })
  }
  return result
}

/**
 * Calculates the UTF-8 byte size of a JSON-serialized value.
 */
const textEncoder = new TextEncoder()

export function jsonByteSize(value: unknown): number {
  const json = JSON.stringify(value)
  // Counts without copying the text where Buffer is available; edge runtimes may lack it.
  return typeof Buffer !== 'undefined' && typeof Buffer.byteLength === 'function'
    ? Buffer.byteLength(json, 'utf8')
    : textEncoder.encode(json).length
}

/**
 * Finds and truncates the largest string values in an object to fit within a byte budget.
 * Last-resort mechanism when depth reduction alone isn't enough.
 * Iterates until the result fits or no further reduction is possible.
 */
function truncateLargestFields<T>(obj: T, maxBytes: number): T {
  const result = structuredClone(obj)

  for (let attempt = 0; attempt < 10; attempt++) {
    const currentSize = jsonByteSize(result)
    if (currentSize <= maxBytes) {
      return result
    }

    const excess = currentSize - maxBytes

    // Find all string values and their sizes, sorted largest first
    const stringPaths: Array<{ path: string[]; length: number }> = []
    collectStringPaths(result, [], stringPaths)
    stringPaths.sort((a, b) => b.length - a.length)

    if (stringPaths.length === 0) {
      break // no strings left to truncate
    }

    // Distribute the reduction across the largest strings
    let remaining = excess + 200 // buffer for JSON overhead from added "..." suffixes
    let truncated = false

    for (const { path, length } of stringPaths) {
      if (remaining <= 0) {
        break
      }
      const reduction = Math.min(remaining, Math.floor(length * 0.5))
      if (reduction < 10) {
        continue // not worth truncating tiny strings
      }
      const newLength = length - reduction
      const currentValue = getNestedValue(result, path)
      if (typeof currentValue !== 'string') {
        continue
      }
      setNestedValue(result, path, currentValue.slice(0, newLength) + TRUNCATION_SUFFIX)
      remaining -= reduction
      truncated = true
    }

    if (!truncated) {
      break // no progress possible
    }
  }

  return result
}

function collectStringPaths(
  obj: unknown,
  currentPath: string[],
  results: Array<{ path: string[]; length: number }>
): void {
  // Kept whole or dropped whole by `truncateToSize`, never shortened.
  if (currentPath.length === 1 && (currentPath[0] === 'serverBuild' || currentPath[0] === 'clientCapabilities')) {
    return
  }
  if (typeof obj === 'string' && obj.length > 100) {
    results.push({ path: [...currentPath], length: obj.length })
    return
  }
  if (Array.isArray(obj)) {
    for (const [i, item] of obj.entries()) {
      collectStringPaths(item, [...currentPath, String(i)], results)
    }
    return
  }
  if (obj != null && typeof obj === 'object') {
    for (const [key, value] of Object.entries(obj)) {
      collectStringPaths(value, [...currentPath, key], results)
    }
  }
}

function getNestedValue(obj: unknown, path: string[]): unknown {
  let current: unknown = obj
  for (const key of path) {
    if (current == null || typeof current !== 'object') {
      return
    }
    current = (current as MutableRecord)[key]
  }
  return current
}

function setNestedValue(obj: unknown, path: string[], value: unknown): void {
  let current: unknown = obj
  for (let i = 0; i < path.length - 1; i++) {
    if (current == null || typeof current !== 'object') {
      return
    }
    current = (current as MutableRecord)[path[i]]
  }
  const finalKey = path.at(-1)
  if (finalKey !== undefined && current != null && typeof current === 'object') {
    ;(current as MutableRecord)[finalKey] = value
  }
}

// Not `inputResponses`: it is two levels of short strings, and collapsing it loses the user's choices.
const REDUCIBLE_FIELDS = ['parameters', 'response', 'identifyActorData', 'error', 'inputRequests'] as const
/** Deep enough to keep each request's method, however little room is left. */
const MIN_INPUT_REQUESTS_DEPTH = 2
/** For an event whose round names are too large on their own, which nothing else can shorten. */
const REDUCED_ROUND_NAME_LENGTH = 32

/**
 * Ensures an event fits within MAX_EVENT_BYTES by progressively reducing
 * normalization depth, then truncating largest string fields as a last resort.
 */
function truncateToSize(event: MutableEvent): MutableEvent {
  // Check if already within budget
  if (jsonByteSize(event) <= MAX_EVENT_BYTES) {
    return event
  }

  // Progressive depth reduction, from the first depth that collapses anything.
  // Any deeper depth leaves the event as it is, and it is already too large.
  const nesting = Math.max(...REDUCIBLE_FIELDS.map((field) => nestingDepth(event[field])))
  let atDepthOne: MutableEvent | undefined
  for (let depth = nesting - 1; depth >= 1; depth--) {
    const reduced = normalizeReducibleFields(event, depth)
    if (jsonByteSize(reduced) <= MAX_EVENT_BYTES) {
      return reduced
    }
    if (depth === 1) {
      atDepthOne = reduced
    }
  }

  // Last resort: truncate largest string fields. Reuse the loop's depth-1
  // result when it already computed one, instead of normalizing again.
  const smallest = atDepthOne ?? normalizeReducibleFields(event, 1)
  const truncated = truncateLargestFields(smallest, MAX_EVENT_BYTES)
  const fitted =
    jsonByteSize(truncated) <= MAX_EVENT_BYTES
      ? truncated
      : truncateLargestFields(shortenRoundNames(smallest), MAX_EVENT_BYTES)
  // Host properties of many short values have no string to cut, so their largest entries go
  // instead. Whole entries, and only when that makes the event fit.
  const withoutLargest = dropLargestProperties(fitted)
  if (jsonByteSize(withoutLargest) <= MAX_EVENT_BYTES) {
    return withoutLargest
  }
  // An optional property that is dropped whole, never shortened: a cut token
  // would name a capability the client never declared. Dropped only when that
  // makes the event fit, since an absent property says the request declared none.
  if (fitted.clientCapabilities !== undefined && jsonByteSize(fitted) > MAX_EVENT_BYTES) {
    const without = truncateToSize({ ...event, clientCapabilities: undefined })
    return jsonByteSize(without) <= MAX_EVENT_BYTES ? without : fitted
  }
  return fitted
}

/** The event without its largest `properties` entries, as few as bring it within the bound; the event itself when none do. */
function dropLargestProperties(event: MutableEvent): MutableEvent {
  const { properties } = event
  const excess = jsonByteSize(event) - MAX_EVENT_BYTES
  if (!isRecord(properties) || excess <= 0) {
    return event
  }
  // An entry's bytes, key included, as a pair: `"key":value` is the pair without its brackets, plus a comma.
  // An entry holding undefined is not serialized, so dropping it frees nothing.
  const entries = Object.keys(properties)
    .filter((key) => properties[key] !== undefined)
    .map((key) => ({ key, bytes: jsonByteSize([key, properties[key]]) - 1 }))
    .sort((a, b) => b.bytes - a.bytes)
  const kept = { ...properties }
  let freed = 0
  for (const { key, bytes } of entries) {
    delete kept[key]
    freed += bytes
    // The sizes are a byte or two off for the last entry, so the event itself is measured once they add up.
    const candidate = freed >= excess ? { ...event, properties: kept } : undefined
    if (candidate && jsonByteSize(candidate) <= MAX_EVENT_BYTES) {
      return candidate
    }
  }
  return event
}

function shortenRoundNames(event: MutableEvent): MutableEvent {
  const shorten = (name: string): string => truncateString(name, REDUCED_ROUND_NAME_LENGTH)
  const shortenMethod = (request: unknown): unknown =>
    isRecord(request) && typeof request.method === 'string' ? { ...request, method: shorten(request.method) } : request
  const { inputRequests, inputResponses, inputRequestMethods } = event
  return {
    ...event,
    inputRequests:
      inputRequests &&
      Object.fromEntries(shortenKeys(inputRequests).map(([name, key]) => [name, shortenMethod(inputRequests[key])])),
    inputResponses:
      inputResponses &&
      Object.fromEntries(shortenKeys(inputResponses).map(([name, key]) => [name, inputResponses[key]])),
    inputRequestMethods: inputRequestMethods?.map(shorten),
  }
}

/**
 * Each key with a short name that no other key has, as `[name, key]`. The spec never
 * drops a question, so two keys that start alike get a number instead of one name.
 */
function shortenKeys(entries: MutableRecord): [string, string][] {
  const used = new Set<string>()
  return Object.keys(entries)
    .sort(compareCodePoints)
    .map((key) => {
      let name = truncateString(key, REDUCED_ROUND_NAME_LENGTH)
      for (let number = 2; used.has(name); number++) {
        const tag = `${TRUNCATION_SUFFIX}${number}`
        name = key.slice(0, REDUCED_ROUND_NAME_LENGTH - tag.length) + tag
      }
      used.add(name)
      return [name, key]
    })
}

/**
 * The number of object and array levels in `value`, up to `limit`. `normalize`
 * at this depth or deeper collapses nothing.
 */
function nestingDepth(value: unknown, limit: number = MAX_DEPTH): number {
  if (limit === 0 || value === null || typeof value !== 'object') {
    return 0
  }
  let deepest = 0
  for (const item of Array.isArray(value) ? value : Object.values(value)) {
    deepest = Math.max(deepest, nestingDepth(item, limit - 1))
    if (deepest === limit - 1) {
      break
    }
  }
  return deepest + 1
}

function normalizeReducibleFields(event: MutableEvent, depth: number): MutableEvent {
  const reduced: MutableEvent = { ...event }
  for (const field of REDUCIBLE_FIELDS) {
    if (reduced[field] != null) {
      const fieldDepth = field === 'inputRequests' ? Math.max(depth, MIN_INPUT_REQUESTS_DEPTH) : depth
      ;(reduced as MutableRecord)[field] = normalize(reduced[field], fieldDepth)
    }
  }
  return reduced
}

/**
 * Applies layered truncation to an event:
 * 1. Field-level string limits (userIntent, resourceName, metadata fields, error.message)
 * 2. Error frame limiting (first 25 + last 25 if > 50)
 * 3. Response content text limits (32KB per text block)
 * 4. Recursive normalization on user-controlled fields
 * 5. Size-targeted truncation (progressive depth reduction + last-resort string truncation)
 */
export function truncateEvent<T extends Event | McpEvent>(event: T): T {
  const result: MutableEvent = { ...event }

  // Layer 1: Field-level string limits
  result.userIntent = truncateString(result.userIntent, MAX_USER_INTENT_LENGTH)
  result.resourceName = truncateString(result.resourceName, MAX_RESOURCE_NAME_LENGTH)
  result.serverName = truncateString(result.serverName, MAX_METADATA_LENGTH)
  result.serverVersion = truncateString(result.serverVersion, MAX_METADATA_LENGTH)
  result.clientName = truncateString(result.clientName, MAX_METADATA_LENGTH)
  result.clientVersion = truncateString(result.clientVersion, MAX_METADATA_LENGTH)
  // Client-supplied HTTP headers, so unlike the fields above they are attacker-
  // controlled in length. Any real User-Agent fits well inside the metadata cap.
  result.clientUserAgent = truncateString(result.clientUserAgent, MAX_METADATA_LENGTH)
  result.vendorClient = truncateString(result.vendorClient, MAX_METADATA_LENGTH)
  result.errorType = truncateString(result.errorType, MAX_METADATA_LENGTH)
  // Agent-supplied free text, same trust level as a header. Real model ids are
  // tens of characters; anything past the metadata cap is junk, not a model.
  result.llmModel = truncateString(result.llmModel, MAX_METADATA_LENGTH)

  // Error field limits — operate on the core `$exception_list` shape
  if (result.error != null && typeof result.error === 'object') {
    result.error = truncateExceptionList(result.error as ErrorProperties)
  }

  // Response content text limits
  result.response = truncateResponseContent(result.response)

  // Layer 2: Recursive normalization on user-controlled fields
  if (result.parameters != null) {
    result.parameters = normalize(result.parameters)
  }
  if (result.response != null) {
    result.response = normalize(result.response)
  }
  if (result.inputRequests != null) {
    result.inputRequests = normalize(result.inputRequests) as Event['inputRequests']
  }
  if (result.inputResponses != null) {
    result.inputResponses = normalize(result.inputResponses) as Event['inputResponses']
  }
  if (result.identifyActorData != null) {
    result.identifyActorData = normalize(result.identifyActorData) as Event['identifyActorData']
  }
  if (result.error != null) {
    result.error = normalize(result.error) as Event['error']
  }

  // Layer 3: Size-targeted normalization
  return truncateToSize(result) as T
}
