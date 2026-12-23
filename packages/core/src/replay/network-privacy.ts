import { containsCreditCardNumberInText, containsSSNInText } from '../utils/sensitive-values'
import { isNullish } from '../utils/type-utils'
import { utf8Length } from '../utils/utf8'

const SESSION_RECORDING_PREFIX = '[SessionRecording]'
const HOST_DENY_LIST_MARKER_SUFFIX = ' is in deny list'
const SCHEME_AUTHORITY_PREFIX_REGEX = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//
const MARKER_HOSTNAME_REGEX = /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/i
const PORT_DIGITS_REGEX = /^\d+$/
const IPV6_LITERAL_REGEX = /^[0-9a-fA-F:.]+$/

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
 * UTF-8 byte length of `value`. Works across Hermes, JSC, Node, and browser runtimes without
 * relying on `Blob`.
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export const utf8ByteLength: (value: string) => number = utf8Length

/**
 * Default exact header names redacted from browser network replay payloads (12 entries).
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
 * Substrings that mark a header name as credential-bearing in browser network replay (13 entries).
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
 * Exact header names redacted from mobile network replay payloads (13 entries: browser defaults
 * plus `location`).
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export const MOBILE_HEADER_DENY_LIST: readonly string[] = /* @__PURE__ */ (() => [...HEADER_DENY_LIST, 'location'])()

/**
 * Substrings that mark a header name as sensitive in mobile network replay (15 entries: browser
 * defaults plus `appcheck` and `jwt`).
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export const MOBILE_HEADER_DENY_SUBSTRINGS: readonly string[] = /* @__PURE__ */ (() => [
  ...HEADER_DENY_SUBSTRINGS,
  'appcheck',
  'jwt',
])()

/**
 * Default host suffixes whose request and response bodies are never recorded (16 entries).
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
 * Binary/asset content types whose bodies are never recorded in browser or mobile replay (8 entries).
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
 * Protobuf, ConnectRPC, and gRPC content-type patterns excluded from mobile replay body capture (7 entries).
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
 * Combined content-type patterns excluded from both request and response body capture on mobile
 * (8 binary/asset types + 7 protobuf/ConnectRPC/gRPC patterns).
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export const MOBILE_NEVER_RECORD_BODY_CONTENT_TYPES: readonly string[] = /* @__PURE__ */ (() => [
  ...NEVER_RECORD_BODY_CONTENT_TYPES,
  ...MOBILE_PROTOBUF_BODY_CONTENT_TYPES,
])()

/**
 * Case-insensitive body keywords checked by the default body scrubber, in precedence order (11 entries).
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

function matchesExactList(lowerHeader: string, list: readonly string[]): boolean {
  for (let i = 0; i < list.length; i++) {
    if (lowerHeader === list[i].toLowerCase()) {
      return true
    }
  }
  return false
}

function matchesSubstringList(lowerHeader: string, list: readonly string[]): boolean {
  for (let i = 0; i < list.length; i++) {
    const pattern = list[i].toLowerCase()
    if (pattern.length > 0 && lowerHeader.includes(pattern)) {
      return true
    }
  }
  return false
}

/**
 * Returns true if `header` should have its value replaced with `"redacted"`.
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export function isDeniedHeader(header: string, options?: HeaderDenyOptions): boolean {
  const lower = header.toLowerCase()
  const denyList = options?.denyList ?? HEADER_DENY_LIST
  const denySubstrings = options?.denySubstrings ?? HEADER_DENY_SUBSTRINGS

  if (matchesExactList(lower, denyList) || matchesSubstringList(lower, denySubstrings)) {
    return true
  }
  if (options?.extraDenyList && matchesExactList(lower, options.extraDenyList)) {
    return true
  }
  if (options?.extraDenySubstrings && matchesSubstringList(lower, options.extraDenySubstrings)) {
    return true
  }
  return false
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
  if (isNullish(headers)) {
    return undefined
  }

  const lowercaseKeys = options?.lowercaseKeys ?? true
  const result: Record<string, string> = {}

  for (const key of Object.keys(headers)) {
    const outKey = lowercaseKeys ? key.toLowerCase() : key
    if (isDeniedHeader(key, options)) {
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

function hasInvalidHostChar(host: string): boolean {
  for (let i = 0; i < host.length; i++) {
    const ch = host.charCodeAt(i)
    if (
      ch <= 0x20 ||
      ch === 0x7f ||
      ch === 35 || // #
      ch === 47 || // /
      ch === 58 || // :
      ch === 60 || // <
      ch === 62 || // >
      ch === 63 || // ?
      ch === 64 || // @
      ch === 91 || // [
      ch === 92 || // \
      ch === 93 || // ]
      ch === 94 || // ^
      ch === 124 // |
    ) {
      return true
    }
  }
  return false
}

function isValidPortString(rawPort: string): boolean {
  if (!rawPort) {
    return true
  }
  if (!PORT_DIGITS_REGEX.test(rawPort)) {
    return false
  }
  const port = Number(rawPort)
  return port >= 0 && port <= 65535
}

function extractHostnameFromString(rawUrl: string): string | null {
  const match = SCHEME_AUTHORITY_PREFIX_REGEX.exec(rawUrl)
  if (!match) {
    return null
  }

  if (typeof URL !== 'undefined') {
    try {
      const hostname = new URL(rawUrl).hostname
      if (typeof hostname === 'string') {
        return hostname ? hostname.toLowerCase() : null
      }
    } catch {
      // Fall through to string-based parsing (e.g. React Native's built-in URL throws
      // `URL.hostname is not implemented` on getter access).
    }
  }

  const authorityStart = match[0].length
  let authorityEnd = rawUrl.length
  for (let i = authorityStart; i < rawUrl.length; i++) {
    const ch = rawUrl.charCodeAt(i)
    if (ch === 47 || ch === 63 || ch === 35 || ch === 92) {
      authorityEnd = i
      break
    }
  }

  if (authorityEnd <= authorityStart) {
    return null
  }

  let hostPort = rawUrl.slice(authorityStart, authorityEnd)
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
    if (closeBracket <= 1) {
      return null
    }
    const ipv6Inner = hostPort.slice(1, closeBracket)
    if (!IPV6_LITERAL_REGEX.test(ipv6Inner) || !ipv6Inner.includes(':')) {
      return null
    }
    const rest = hostPort.slice(closeBracket + 1)
    if (rest.length > 0) {
      if (rest.charCodeAt(0) !== 58 || !isValidPortString(rest.slice(1))) {
        return null
      }
    }
    return hostPort.slice(0, closeBracket + 1).toLowerCase()
  }

  const colonIndex = hostPort.indexOf(':')
  let host: string
  if (colonIndex === -1) {
    host = hostPort
  } else {
    if (hostPort.indexOf(':', colonIndex + 1) !== -1) {
      return null
    }
    if (!isValidPortString(hostPort.slice(colonIndex + 1))) {
      return null
    }
    host = hostPort.slice(0, colonIndex)
  }
  if (!host || hasInvalidHostChar(host)) {
    return null
  }
  return host.toLowerCase()
}

function hostnameFromUrlLike(url: NetworkUrlLike | null | undefined): string | null {
  if (!url) {
    return null
  }
  if (typeof url === 'string') {
    return extractHostnameFromString(url)
  }
  if ('url' in url && typeof url.url === 'string') {
    return extractHostnameFromString(url.url)
  }
  if ('hostname' in url && typeof url.hostname === 'string') {
    return url.hostname ? url.hostname.toLowerCase() : null
  }
  return null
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

  if (!denyList.length || !hostname?.trim().length) {
    return defaultNotDenied
  }

  for (let i = 0; i < denyList.length; i++) {
    const deny = denyList[i].toLowerCase()
    if (deny.length > 0 && hostname.endsWith(deny)) {
      return { hostname, isHostDenied: true }
    }
  }

  return defaultNotDenied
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
  const lowerHost = hostname.toLowerCase()
  for (let i = 0; i < denyList.length; i++) {
    const deny = denyList[i].toLowerCase()
    if (deny.length > 0 && lowerHost.endsWith(deny)) {
      return true
    }
  }
  return false
}

/**
 * Checks whether a `Content-Type` header value matches an excluded body type. When `mobile` is
 * true, protobuf/ConnectRPC/gRPC types are excluded in both directions and `text/event-stream` is
 * excluded for responses.
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export function isNeverRecordBodyContentType(
  contentType: string | null | undefined,
  options?: { direction?: 'request' | 'response'; mobile?: boolean }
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
 * Returns true if `value` contains any ASCII control character other than `\t` (U+0009),
 * `\n` (U+000A), or `\r` (U+000D) — specifically U+0000–U+0008, U+000B–U+000C, U+000E–U+001F,
 * or U+007F.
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
  const match = SCHEME_AUTHORITY_PREFIX_REGEX.exec(url)
  if (!match) {
    return url
  }

  const authorityStart = match[0].length
  let authorityEnd = url.length
  for (let i = authorityStart; i < url.length; i++) {
    const ch = url.charCodeAt(i)
    // '/', '?', '#', '\' terminate the authority component
    if (ch === 47 || ch === 63 || ch === 35 || ch === 92) {
      authorityEnd = i
      break
    }
  }

  if (authorityEnd <= authorityStart) {
    return url
  }

  const atIndex = url.lastIndexOf('@', authorityEnd - 1)
  if (atIndex < authorityStart) {
    return url
  }

  return url.slice(0, authorityStart) + url.slice(atIndex + 1)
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
 * 2. Checks the 11 case-insensitive credential keywords in `PAYLOAD_CONTENT_DENY_LIST` order.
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

  if (
    options?.preserveMarkers &&
    (isBodyTooLargeMarker(payload) || isHostDenyListMarker(payload, options.hostDenyList))
  ) {
    return payload
  }

  const trimmed = payload.trim()
  if (containsCreditCardNumberInText(trimmed) || containsSSNInText(trimmed)) {
    return `${SESSION_RECORDING_PREFIX} ${label} body ${REDACTED_HEADER_VALUE}`
  }

  const lower = payload.toLowerCase()
  const match = PAYLOAD_CONTENT_DENY_LIST.find((text) => lower.includes(text))
  if (match) {
    return `${SESSION_RECORDING_PREFIX} ${label} body ${REDACTED_HEADER_VALUE} as might contain: ${match}`
  }

  return payload
}
