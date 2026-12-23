import { containsCreditCardNumberInText, containsSSNInText } from '../utils/sensitive-values'
import { isNullish } from '../utils/type-utils'

const SESSION_RECORDING_PREFIX = '[SessionRecording]'
const HOST_DENY_LIST_MARKER_SUFFIX = ' is in deny list'
const SCHEME_COLON_REGEX = /^[a-zA-Z][a-zA-Z0-9+.-]*:/
const SPECIAL_AUTHORITY_SCHEME_REGEX = /^(?:https?|wss?):/i
const MARKER_HOSTNAME_REGEX = /^(?:[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?|\[[0-9a-f:.]+\])$/i

/** @internal Exposed for cross-package use within this SDK; not part of the stable public API. */
export const REDACTED_HEADER_VALUE = 'redacted'

/**
 * The hard ceiling for a recorded request or response body (1,000,000 bytes), even if a larger
 * limit is configured.
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export const MAX_PAYLOAD_SIZE_BYTES = 1_000_000

/**
 * Replacement placeholder recorded when a request or response body exceeds `MAX_PAYLOAD_SIZE_BYTES`.
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export const BODY_TOO_LARGE_MARKER = `[SessionReplay] Body too large to record (> ${MAX_PAYLOAD_SIZE_BYTES} bytes)`

/**
 * Builds the over-limit replacement placeholder for a given byte limit.
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export function bodyTooLargeMarker(limitBytes: number = MAX_PAYLOAD_SIZE_BYTES): string {
  return `[SessionReplay] Body too large to record (> ${limitBytes} bytes)`
}

/**
 * Checks whether a body string is the canonical over-limit placeholder marker.
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export function isBodyTooLargeMarker(value: string): boolean {
  return value === BODY_TOO_LARGE_MARKER
}

/**
 * Default exact header names redacted from browser network replay payloads.
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export const HEADER_DENY_LIST: readonly string[] = [
  'authorization',
  'x-forwarded-for',
  'cookie',
  'set-cookie',
  'x-api-key',
  'x-real-ip',
  'remote-addr',
  'forwarded',
  'proxy-authorization',
  'x-csrf-token',
  'x-csrftoken',
  'x-xsrf-token',
]

/**
 * Substrings that mark a header name as credential-bearing in browser network replay.
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export const HEADER_DENY_SUBSTRINGS: readonly string[] = [
  'auth',
  'token',
  'secret',
  'session',
  'api-key',
  'apikey',
  'api_key',
  'credential',
  'password',
  'passwd',
  'cookie',
  'csrf',
  'xsrf',
]

/**
 * Exact header names redacted from mobile network replay payloads.
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export const MOBILE_HEADER_DENY_LIST: readonly string[] = /* @__PURE__ */ (() => [...HEADER_DENY_LIST, 'location'])()

/**
 * Substrings that mark a header name as sensitive in mobile network replay.
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export const MOBILE_HEADER_DENY_SUBSTRINGS: readonly string[] = /* @__PURE__ */ (() => [
  ...HEADER_DENY_SUBSTRINGS,
  'appcheck',
  'jwt',
])()

/**
 * Default host suffixes whose request and response bodies are never recorded.
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export const DEFAULT_PAYLOAD_HOST_DENY_LIST: readonly string[] = [
  '.lr-ingest.io',
  '.ingest.sentry.io',
  '.clarity.ms',
  // NB no leading dot here
  // GA4/gtag beacons go to *.google-analytics.com; with Google Signals on they also hit
  // analytics.google.com (region1.analytics.google.com/g/collect), so deny both
  'google-analytics.com',
  'analytics.google.com',
  // New Relic browser agent (bam + bam-cell)
  'nr-data.net',
  // Datadog browser RUM intake
  'datadoghq.com',
  'datadoghq.eu',
  'ddog-gov.com',
  // other third-party analytics / session-replay vendors whose telemetry has no replay value
  'segment.io',
  'rudderstack.com',
  'amplitude.com',
  'mixpanel.com',
  // Hotjar uses both .com and .io for data collection
  'hotjar.com',
  'hotjar.io',
  'fullstory.com',
]

/**
 * Binary/asset content types whose bodies are never recorded in browser or mobile replay.
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export const NEVER_RECORD_BODY_CONTENT_TYPES: readonly string[] = [
  'image/',
  'video/',
  'audio/',
  'font/',
  'application/octet-stream',
  'application/pdf',
  'application/zip',
  'application/wasm',
]

/**
 * Protobuf, ConnectRPC, and gRPC content-type patterns excluded from mobile replay body capture.
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export const MOBILE_PROTOBUF_BODY_CONTENT_TYPES: readonly string[] = [
  'application/proto',
  '+proto',
  'application/x-protobuf',
  'application/protobuf',
  'application/x-google-protobuf',
  'application/vnd.google.protobuf',
  'application/grpc',
]

/**
 * Server-sent events content type excluded from mobile response body capture.
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export const EVENT_STREAM_CONTENT_TYPE = 'text/event-stream'

/**
 * Combined content-type patterns excluded from both request and response body capture on mobile.
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export const MOBILE_NEVER_RECORD_BODY_CONTENT_TYPES: readonly string[] = /* @__PURE__ */ (() => [
  ...NEVER_RECORD_BODY_CONTENT_TYPES,
  ...MOBILE_PROTOBUF_BODY_CONTENT_TYPES,
])()

/**
 * Case-insensitive body keywords checked by the default body scrubber, in precedence order.
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export const PAYLOAD_CONTENT_DENY_LIST: readonly string[] = [
  'password',
  'secret',
  'passwd',
  'api_key',
  'apikey',
  'auth',
  'credentials',
  'mysql_pwd',
  'privatekey',
  'private_key',
  'token',
]

/** @internal Exposed for cross-package use within this SDK; not part of the stable public API. */
export interface HeaderDenyOptions {
  /** Override the exact header deny list (defaults to `HEADER_DENY_LIST`). */
  denyList?: readonly string[]
  /** Override the substring header deny list (defaults to `HEADER_DENY_SUBSTRINGS`). */
  denySubstrings?: readonly string[]
  /** Additional exact header names checked alongside `denyList`. */
  extraDenyList?: readonly string[]
  /** Additional substrings checked alongside `denySubstrings`. */
  extraDenySubstrings?: readonly string[]
}

/** @internal Exposed for cross-package use within this SDK; not part of the stable public API. */
export interface RedactDeniedHeadersOptions extends HeaderDenyOptions {
  /**
   * Lowercase output header names and join duplicate case-variant keys with `", "` (collapsing
   * denied headers to a single `"redacted"`).
   * @default true
   */
  lowercaseKeys?: boolean
}

/** @internal Exposed for cross-package use within this SDK; not part of the stable public API. */
export type NetworkUrlLike = string | { url: string } | { hostname: string }

/** @internal Exposed for cross-package use within this SDK; not part of the stable public API. */
export interface HostDenyListResult {
  hostname: string | null
  isHostDenied: boolean
}

/** @internal Exposed for cross-package use within this SDK; not part of the stable public API. */
export interface ScrubPayloadOptions {
  /**
   * Preserve `<hostname> is in deny list` and `BODY_TOO_LARGE_MARKER` placeholders without
   * scrubbing them (required for mobile session replay).
   * @default false
   */
  preserveMarkers?: boolean
  /** Host deny list used when `preserveMarkers` is true. Defaults to `DEFAULT_PAYLOAD_HOST_DENY_LIST`. */
  hostDenyList?: readonly string[]
}

function matchesExactList(lowerHeader: string, list: readonly string[], isLowercased: boolean): boolean {
  for (let i = 0; i < list.length; i++) {
    const raw = list[i]
    if (typeof raw !== 'string') {
      continue
    }
    const entry = isLowercased ? raw : raw.toLowerCase()
    if (lowerHeader === entry) {
      return true
    }
  }
  return false
}

function matchesSubstringList(lowerHeader: string, list: readonly string[], isLowercased: boolean): boolean {
  for (let i = 0; i < list.length; i++) {
    const raw = list[i]
    if (typeof raw !== 'string') {
      continue
    }
    const pattern = isLowercased ? raw : raw.toLowerCase()
    if (pattern.length > 0 && lowerHeader.includes(pattern)) {
      return true
    }
  }
  return false
}

function isDeniedHeaderLower(lower: string, options?: HeaderDenyOptions): boolean {
  const denyList = options?.denyList ?? HEADER_DENY_LIST
  const denySubstrings = options?.denySubstrings ?? HEADER_DENY_SUBSTRINGS
  const exactIsLower = denyList === HEADER_DENY_LIST
  const subIsLower = denySubstrings === HEADER_DENY_SUBSTRINGS

  if (matchesExactList(lower, denyList, exactIsLower) || matchesSubstringList(lower, denySubstrings, subIsLower)) {
    return true
  }
  if (options?.extraDenyList && matchesExactList(lower, options.extraDenyList, false)) {
    return true
  }
  if (options?.extraDenySubstrings && matchesSubstringList(lower, options.extraDenySubstrings, false)) {
    return true
  }
  return false
}

/**
 * Returns true if `header` should have its value replaced with `"redacted"`.
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export function isDeniedHeader(header: string, options?: HeaderDenyOptions): boolean {
  return isDeniedHeaderLower(header.toLowerCase(), options)
}

function setHeaderProperty(target: Record<string, string>, key: string, value: string): void {
  if (key === '__proto__') {
    Object.defineProperty(target, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    })
  } else {
    target[key] = value
  }
}

/**
 * Returns a new header map with denied headers replaced by `"redacted"`. By default header names
 * are lowercased, multi-value headers are joined with `", "`, and denied headers collapse to a
 * single `"redacted"` value regardless of input value or multiplicity.
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export function redactDeniedHeaders(
  headers: Record<string, string | readonly string[]> | null | undefined,
  options?: RedactDeniedHeadersOptions
): Record<string, string> | undefined {
  if (isNullish(headers) || typeof headers !== 'object' || Array.isArray(headers)) {
    return undefined
  }

  const lowercaseKeys = options?.lowercaseKeys ?? true
  const result: Record<string, string> = {}

  for (const key in headers) {
    if (!Object.prototype.hasOwnProperty.call(headers, key)) {
      continue
    }
    const lowerKey = key.toLowerCase()
    const outKey = lowercaseKeys ? lowerKey : key
    if (isDeniedHeaderLower(lowerKey, options)) {
      setHeaderProperty(result, outKey, REDACTED_HEADER_VALUE)
      continue
    }

    const rawValue = headers[key]
    const formattedValue = Array.isArray(rawValue) ? rawValue.join(', ') : String(rawValue ?? '')
    if (Object.prototype.hasOwnProperty.call(result, outKey)) {
      setHeaderProperty(result, outKey, `${result[outKey]}, ${formattedValue}`)
    } else {
      setHeaderProperty(result, outKey, formattedValue)
    }
  }

  return result
}

function findAuthorityRange(rawUrl: string, allowProtocolRelative = false): { start: number; end: number } | null {
  let prefixStart = 0
  while (prefixStart < rawUrl.length && rawUrl.charCodeAt(prefixStart) <= 0x20) {
    prefixStart++
  }

  let start: number
  if (allowProtocolRelative && rawUrl.charCodeAt(prefixStart) === 47 && rawUrl.charCodeAt(prefixStart + 1) === 47) {
    start = prefixStart + 2
  } else {
    const slice = prefixStart === 0 ? rawUrl : rawUrl.slice(prefixStart)
    const schemeMatch = SCHEME_COLON_REGEX.exec(slice)
    if (!schemeMatch) {
      return null
    }

    const afterColon = prefixStart + schemeMatch[0].length
    if (SPECIAL_AUTHORITY_SCHEME_REGEX.test(schemeMatch[0])) {
      // Special HTTP(S)/WS(S) schemes accept zero or more '/', '\', or WHATWG-ignored tabs/newlines before authority
      start = afterColon
      while (start < rawUrl.length) {
        const ch = rawUrl.charCodeAt(start)
        if (ch === 47 || ch === 92 || ch === 9 || ch === 10 || ch === 13) {
          start++
        } else {
          break
        }
      }
    } else {
      // Non-special schemes require '//' so opaque schemes like mailto:ada@example.com stay intact
      if (rawUrl.charCodeAt(afterColon) !== 47 || rawUrl.charCodeAt(afterColon + 1) !== 47) {
        return null
      }
      start = afterColon + 2
    }
  }

  let end = rawUrl.length
  for (let i = start; i < rawUrl.length; i++) {
    const ch = rawUrl.charCodeAt(i)
    // '/', '?', '#', '\' terminate the authority component
    if (ch === 47 || ch === 63 || ch === 35 || ch === 92) {
      end = i
      break
    }
  }

  return end > start ? { start, end } : null
}

let cachedUrlCtor: typeof URL | undefined
let cachedUrlHostnameSupported = false

function supportsNativeUrlHostname(): boolean {
  if (typeof URL === 'undefined') {
    return false
  }
  if (URL === cachedUrlCtor) {
    return cachedUrlHostnameSupported
  }
  cachedUrlCtor = URL
  try {
    cachedUrlHostnameSupported = new URL('https://u:p@a.b:8443/x').hostname === 'a.b'
  } catch {
    cachedUrlHostnameSupported = false
  }
  return cachedUrlHostnameSupported
}

function extractHostnameFromString(rawUrl: string): string | null {
  if (supportsNativeUrlHostname()) {
    try {
      const hostname = new URL(rawUrl).hostname
      return hostname ? hostname.toLowerCase() : null
    } catch {
      return null
    }
  }

  const authority = findAuthorityRange(rawUrl)
  if (!authority) {
    return null
  }

  let hostPort = rawUrl.slice(authority.start, authority.end)
  let trimEnd = hostPort.length
  while (trimEnd > 0 && hostPort.charCodeAt(trimEnd - 1) <= 0x20) {
    trimEnd--
  }
  if (trimEnd !== hostPort.length) {
    hostPort = hostPort.slice(0, trimEnd)
  }

  const atIndex = hostPort.lastIndexOf('@')
  if (atIndex !== -1) {
    hostPort = hostPort.slice(atIndex + 1)
  }
  if (!hostPort) {
    return null
  }

  // IPv6 literal: [::1]:8080 -> [::1]
  if (hostPort.charCodeAt(0) === 91) {
    const closeBracket = hostPort.indexOf(']')
    if (closeBracket === -1) {
      return null
    }
    return hostPort.slice(0, closeBracket + 1).toLowerCase()
  }

  const colonIndex = hostPort.indexOf(':')
  const host = colonIndex === -1 ? hostPort : hostPort.slice(0, colonIndex)
  return host ? host.toLowerCase() : null
}

function hostnameFromUrlLike(url: NetworkUrlLike | null | undefined): string | null {
  if (!url) {
    return null
  }
  if (typeof url === 'string') {
    return extractHostnameFromString(url)
  }
  if (typeof url !== 'object') {
    return null
  }
  try {
    if ('url' in url && typeof url.url === 'string') {
      return extractHostnameFromString(url.url)
    }
  } catch {
    // fall through to hostname/href
  }
  try {
    if ('hostname' in url && typeof url.hostname === 'string') {
      return url.hostname ? url.hostname.toLowerCase() : null
    }
  } catch {
    // React Native's built-in URL throws 'URL.hostname is not implemented'
  }
  try {
    if ('href' in url && typeof (url as { href?: unknown }).href === 'string') {
      return extractHostnameFromString((url as { href: string }).href)
    }
  } catch {
    return null
  }
  return null
}

function matchesHostDenyList(lowerHost: string, denyList: readonly string[]): boolean {
  if (!Array.isArray(denyList)) {
    return false
  }
  const isLowercased = denyList === DEFAULT_PAYLOAD_HOST_DENY_LIST
  for (let i = 0; i < denyList.length; i++) {
    const raw = denyList[i]
    if (typeof raw !== 'string') {
      continue
    }
    const deny = isLowercased ? raw : raw.toLowerCase()
    if (deny.length > 0 && lowerHost.endsWith(deny)) {
      return true
    }
  }
  return false
}

/**
 * Checks whether the hostname of `url` ends with any entry in `denyList`.
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export function isHostOnDenyList(
  url: NetworkUrlLike,
  denyList: readonly string[] = DEFAULT_PAYLOAD_HOST_DENY_LIST
): HostDenyListResult {
  const hostname = hostnameFromUrlLike(url)
  const defaultNotDenied: HostDenyListResult = { hostname, isHostDenied: false }

  if (!Array.isArray(denyList) || !denyList.length || !hostname?.trim().length) {
    return defaultNotDenied
  }

  return matchesHostDenyList(hostname, denyList) ? { hostname, isHostDenied: true } : defaultNotDenied
}

/**
 * Formats the host-deny placeholder recorded in place of a denied host's body.
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export function hostDenyListMarker(hostname: string): string {
  return `${hostname.toLowerCase()}${HOST_DENY_LIST_MARKER_SUFFIX}`
}

/**
 * Checks whether a body string is a valid `<hostname> is in deny list` placeholder for a hostname
 * matching `denyList`.
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export function isHostDenyListMarker(
  value: string,
  denyList: readonly string[] = DEFAULT_PAYLOAD_HOST_DENY_LIST
): boolean {
  if (!value.endsWith(HOST_DENY_LIST_MARKER_SUFFIX)) {
    return false
  }
  const hostname = value.slice(0, -HOST_DENY_LIST_MARKER_SUFFIX.length)
  if (!hostname || !MARKER_HOSTNAME_REGEX.test(hostname)) {
    return false
  }
  return matchesHostDenyList(hostname.toLowerCase(), denyList)
}

/**
 * Checks whether a `Content-Type` header value matches an excluded body type. When `mobile` is
 * true, protobuf/ConnectRPC/gRPC types are excluded in both directions and `text/event-stream` is
 * excluded when `direction` is `'response'` (default `'response'`).
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export function isNeverRecordBodyContentType(
  contentType: string | null | undefined,
  options?: {
    /** @default 'response' */
    direction?: 'request' | 'response'
    mobile?: boolean
  }
): boolean {
  if (!contentType) {
    return false
  }
  const lower = contentType.toLowerCase()
  const patterns = options?.mobile ? MOBILE_NEVER_RECORD_BODY_CONTENT_TYPES : NEVER_RECORD_BODY_CONTENT_TYPES
  for (let i = 0; i < patterns.length; i++) {
    if (lower.includes(patterns[i])) {
      return true
    }
  }
  if (
    options?.mobile &&
    (options.direction ?? 'response') === 'response' &&
    lower.includes(EVENT_STREAM_CONTENT_TYPE)
  ) {
    return true
  }
  return false
}

/**
 * Returns true if `value` contains any ASCII control character other than `\t`, `\n`, or `\r`.
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export function hasDisallowedControlCharacters(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code <= 0x08 || code === 0x0b || code === 0x0c || (code >= 0x0e && code <= 0x1f) || code === 0x7f) {
      return true
    }
  }
  return false
}

/**
 * Strips `user:password@` or `user@` credentials from a URL's authority without relying on
 * browser-only `URL` behavior. Preserves path, query string, fragment, port, IPv6 brackets,
 * and `@` characters outside the authority.
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export function stripUrlCredentials(url: string): string {
  const authority = findAuthorityRange(url, true)
  if (!authority) {
    return url
  }

  const atIndex = url.lastIndexOf('@', authority.end - 1)
  if (atIndex < authority.start) {
    return url
  }

  return url.slice(0, authority.start) + url.slice(atIndex + 1)
}

/**
 * Strips both `user:password@` / `user@` credentials and any `#fragment` from a URL.
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export function stripUrlCredentialsAndFragment(url: string): string {
  const hashIndex = url.indexOf('#')
  const withoutFragment = hashIndex === -1 ? url : url.slice(0, hashIndex)
  return stripUrlCredentials(withoutFragment)
}

/**
 * Applies the default body-content scrubber to a captured request or response body:
 * 1. Checks payment-card numbers (Luhn + BIN prefix) and US SSNs.
 * 2. Checks the case-insensitive credential keywords in `PAYLOAD_CONTENT_DENY_LIST` order.
 *
 * When `options.preserveMarkers` is true, `<hostname> is in deny list` and `BODY_TOO_LARGE_MARKER`
 * placeholders are returned untouched.
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export function scrubPayload(payload: string, label: 'Request' | 'Response', options?: ScrubPayloadOptions): string
export function scrubPayload(
  payload: string | null | undefined,
  label: 'Request' | 'Response',
  options?: ScrubPayloadOptions
): string | null | undefined
export function scrubPayload(
  payload: string | null | undefined,
  label: 'Request' | 'Response',
  options?: ScrubPayloadOptions
): string | null | undefined {
  if (isNullish(payload)) {
    return payload
  }

  if (options?.preserveMarkers && isBodyTooLargeMarker(payload)) {
    return payload
  }

  if (containsCreditCardNumberInText(payload) || containsSSNInText(payload)) {
    return `${SESSION_RECORDING_PREFIX} ${label} body ${REDACTED_HEADER_VALUE}`
  }

  if (options?.preserveMarkers && isHostDenyListMarker(payload, options.hostDenyList)) {
    return payload
  }

  const lower = payload.toLowerCase()
  const match = PAYLOAD_CONTENT_DENY_LIST.find((text) => lower.includes(text))
  if (match) {
    return `${SESSION_RECORDING_PREFIX} ${label} body ${REDACTED_HEADER_VALUE} as might contain: ${match}`
  }

  return payload
}
