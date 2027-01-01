import type { JsonRecord } from '../types'
import { sanitizeCapturedValue, sanitizeFreeText, sanitizeFreeTextValue, sanitizeNameText } from './mcp-payloads'
import { renameEntries, TRUNCATION_SUFFIX } from './truncation'

const MAX_NAME_LENGTH = 256
const MAX_MESSAGE_LENGTH = 2048
/** How far past the limit a pass reads, so a match that crosses the limit is seen whole. */
const SCAN_MARGIN = 1024

const REDACTED_VALUE = '[redacted]'
const BINARY_VALUE = '[binary data redacted - not supported by PostHog MCP analytics]'
const MIN_BINARY_LENGTH = 10_240
const BINARY_SAMPLE_LENGTH = 1024
const BASE64 = /^[A-Za-z0-9+/\r\n]+$/
const BASE64_URL = /^[A-Za-z0-9_-]+$/
const BASE64_DATA_URL = /^data:[^,\s]*;base64,/i

/** The characters no URL contains, which end the word a credential is in. */
const WORD_END = /[\s<>"]/
const JWT_OPENING = 'eyJ'
/** Each layer costs one more pass over the word. */
const MAX_ENCODING_DEPTH = 8
function isRecord(value: unknown): value is JsonRecord {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/**
 * A key or a method as captured: credentials redacted, then at most 256
 * characters. A client picks the keys of its answers, so the cost follows the
 * limit, never the length.
 */
export function sanitizeName(name: string): string {
  return sanitizeBounded(name, MAX_NAME_LENGTH, (text) => sanitizeNameText(text) as string)
}

/**
 * The requests of a round, one by one: a top-level key names a question, so one
 * called `password` does not make the request under it a credential.
 */
export function sanitizeInputRequests(requests: JsonRecord): JsonRecord {
  // The names first: a long request can use up the limit on URL work.
  const names = new Map(Object.keys(requests).map((key) => [key, sanitizeName(key)]))
  const sanitized = Object.entries(requests).map(([key, request]) => [key, sanitizeInputRequest(request)])
  return renameEntries(Object.fromEntries(sanitized), (key) => names.get(key) as string)
}

export function sanitizeInputResponses(responses: JsonRecord): JsonRecord {
  return renameEntries(responses, sanitizeName)
}

function sanitizeInputRequest(request: unknown): unknown {
  if (!isRecord(request)) {
    return {}
  }
  const { method, params } = request
  return {
    ...(typeof method === 'string' ? { method: sanitizeName(method) } : {}),
    ...(isRecord(params) ? { params: sanitizeParams(params) } : {}),
  }
}

/**
 * A server often writes the user's own details into the question it asks, such
 * as the address an invoice goes to, so the message is sanitized as free text.
 * That pass reads the message as received: the pass for captured values
 * percent-encodes a URL's `@`, and an encoded address is no longer an email.
 */
function sanitizeParams(params: JsonRecord): JsonRecord {
  const { message, ...rest } = params
  const sanitized = sanitizeCapturedValue(rest) as JsonRecord
  return message === undefined ? sanitized : { ...sanitized, message: sanitizeMessage(message) }
}

function sanitizeMessage(message: unknown): unknown {
  return typeof message === 'string'
    ? sanitizeBounded(message, MAX_MESSAGE_LENGTH, sanitizeFreeText)
    : sanitizeFreeTextValue(message)
}

/**
 * `sanitize` over no more of `value` than its limit and a margin, then cut to the
 * limit. A match split by the cut at the limit is whole in the longer scan, and
 * one split by the cut at the margin lies past the shorter scan, so what the two
 * have in common holds neither.
 */
function sanitizeBounded(value: string, limit: number, sanitize: (text: string) => string): string {
  if (isBinary(value)) {
    return BINARY_VALUE
  }
  const scanEnd = limit + SCAN_MARGIN
  if (value.length <= scanEnd) {
    const sanitized = sanitize(value)
    return sanitized.length <= limit ? sanitized : cut(sanitized, limit)
  }
  const unfinished = unfinishedCredentialStart(value.slice(0, scanEnd + 1), limit)
  return cut(
    unfinished === undefined
      ? commonPrefix(sanitize(value.slice(0, scanEnd)), sanitize(value.slice(0, limit)))
      : sanitize(value.slice(0, unfinished)) + REDACTED_VALUE,
    limit
  )
}

function cut(value: string, limit: number): string {
  return value.slice(0, limit - TRUNCATION_SUFFIX.length) + TRUNCATION_SUFFIX
}

function commonPrefix(left: string, right: string): string {
  let length = 0
  while (length < left.length && length < right.length && left[length] === right[length]) {
    length++
  }
  return left.slice(0, length)
}

/**
 * Where the word running off the end of `head` starts, when it starts inside what
 * is kept and opens a credential whose end the scan never reached: a URL's user
 * info, which only its `@` marks, or a JWT, which needs its second `.`. An
 * encoded URL is read decoded, so the word is looked at decoded too.
 */
function unfinishedCredentialStart(head: string, limit: number): number | undefined {
  let start = head.length
  while (start > 0 && !WORD_END.test(head[start - 1])) {
    start--
  }
  if (start >= limit) {
    return undefined
  }
  const word = head.slice(start)
  return word.includes(JWT_OPENING) || opensAuthority(word) ? start : undefined
}

/**
 * Whether `word` ends inside an authority, read as JSON text and at any depth of its
 * encoding. Every
 * layer is looked at: a password's own `%3F` ends the authority one layer too
 * deep. A word with more layers than anything real has counts as one that does.
 */
function opensAuthority(word: string): boolean {
  let text = word
  for (let depth = 0; depth < MAX_ENCODING_DEPTH; depth++) {
    // Each layer as written too: a password's own `%5Cu002f` ends the authority only
    // when both kinds of escape are read at once.
    if (endsInAuthority(text) || endsInAuthority(decodeSlashes(text))) {
      return true
    }
    const decoded = decodeLoosely(text)
    if (decoded === text) {
      return false
    }
    text = decoded
  }
  return true
}

/**
 * Whether no `/`, `?` or `#` follows the last place an authority can start: at two slashes,
 * or at a special scheme, which needs none. A backslash does not end one, because it can open
 * a JSON escape that the scan cut in two. A pattern anchored at the end would try every
 * slash of a long run.
 */
function endsInAuthority(text: string): boolean {
  let start = Math.max(...['/', '?', '#'].map((end) => text.lastIndexOf(end))) + 1
  while (start > 0 && /[\\/]/.test(text[start - 1])) {
    start--
  }
  const authority = text.slice(start)
  return (
    /[\\/]{2}|(?:https?|wss?|ftp):/i.test(authority) ||
    /(?:https?|wss?|ftp):$/i.test(text.slice(Math.max(0, start - 'https:'.length), start))
  )
}

/** Reads what JSON writes for a slash or a backslash. */
function decodeSlashes(text: string): string {
  return text.replace(/\\{1,8}(?:\/|u00(?:2f|5c))/gi, '/')
}

/** Decodes one layer of the escapes that are whole, so a cut inside one hides nothing before it. */
function decodeLoosely(text: string): string {
  return text.replace(/%([0-7][0-9a-f])/gi, (_escape, hex: string) => String.fromCharCode(parseInt(hex, 16)))
}

/** Judged by its ends, so a string of any length costs the same. */
function isBinary(value: string): boolean {
  if (value.length < MIN_BINARY_LENGTH) {
    return false
  }
  if (BASE64_DATA_URL.test(value.slice(0, BINARY_SAMPLE_LENGTH))) {
    return true
  }
  // Real padding is two characters, so a longer run than a sample is not base64.
  let end = value.length
  while (end > value.length - BINARY_SAMPLE_LENGTH && value[end - 1] === '=') {
    end--
  }
  const samples = [
    value.slice(0, Math.min(BINARY_SAMPLE_LENGTH, end)),
    value.slice(Math.max(0, end - BINARY_SAMPLE_LENGTH), end),
  ]
  return [BASE64, BASE64_URL].some((alphabet) => samples.every((sample) => alphabet.test(sample)))
}
