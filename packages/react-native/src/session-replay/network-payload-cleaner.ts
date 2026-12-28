import {
  BODY_TOO_LARGE_MARKER,
  DEFAULT_PAYLOAD_HOST_DENY_LIST,
  MAX_PAYLOAD_SIZE_BYTES,
  MOBILE_HEADER_DENY_LIST,
  MOBILE_HEADER_DENY_SUBSTRINGS,
  PAYLOAD_CONTENT_DENY_LIST,
  containsCreditCardNumberInText,
  containsSSNInText,
  hasDisallowedControlCharacters,
  isDeniedHeader,
  isHostDenyListMarker,
  isHostOnDenyList as isHostOnCoreDenyList,
  isNeverRecordBodyContentType,
  redactDeniedHeaders,
  scrubPayload,
  stripUrlCredentialsAndFragment,
  utf8Length,
} from '@posthog/core'

export {
  BODY_TOO_LARGE_MARKER,
  MAX_PAYLOAD_SIZE_BYTES as MAX_NETWORK_BODY_BYTES,
  containsCreditCardNumberInText as containsPaymentCardNumber,
  containsSSNInText as containsUsSsn,
  utf8Length,
}

const INTEGER_REGEX = /^\s*(\d+)\s*$/
const HTTP_SCHEME_PREFIX_REGEX = /^(https?):\/\//i
const PORT_DIGITS_REGEX = /^\d+$/
const IPV6_LITERAL_REGEX = /^[0-9a-fA-F:.]+$/
const BASE_OWN_INGESTION_PATHS = ['/batch', '/e/', '/i/'] as const

const MOBILE_HEADER_OPTIONS = {
  denyList: MOBILE_HEADER_DENY_LIST,
  denySubstrings: MOBILE_HEADER_DENY_SUBSTRINGS,
} as const

export interface CleanedUrlInfo {
  cleanUrl: string
  hostname: string
  protocol: 'http:' | 'https:'
  port: string
  pathname: string
}

export interface RemoteNetworkCaptureFlags {
  remoteNetworkTimingEnabled: boolean
  remoteRecordHeaders: boolean
  remoteRecordBody: boolean
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const parseRemoteNetworkCaptureConfig = (remoteConfig: unknown): RemoteNetworkCaptureFlags => {
  if (!isPlainRecord(remoteConfig)) {
    return {
      remoteNetworkTimingEnabled: false,
      remoteRecordHeaders: false,
      remoteRecordBody: false,
    }
  }

  const capturePerformance = remoteConfig['capturePerformance']
  const remoteNetworkTimingEnabled =
    capturePerformance === true || (isPlainRecord(capturePerformance) && capturePerformance['network_timing'] === true)

  const sessionRecording = remoteConfig['sessionRecording']
  const networkPayloadCapture = isPlainRecord(sessionRecording) ? sessionRecording['networkPayloadCapture'] : undefined
  const remoteRecordHeaders = isPlainRecord(networkPayloadCapture) && networkPayloadCapture['recordHeaders'] === true
  const remoteRecordBody = isPlainRecord(networkPayloadCapture) && networkPayloadCapture['recordBody'] === true

  return {
    remoteNetworkTimingEnabled,
    remoteRecordHeaders,
    remoteRecordBody,
  }
}

interface ParsedHttpUrl {
  protocol: 'http:' | 'https:'
  hostname: string
  port: string
  pathname: string
}

const effectivePort = (protocol: 'http:' | 'https:', port: string): string => {
  if (port) {
    return port
  }
  return protocol === 'https:' ? '443' : '80'
}

const hasInvalidHostChar = (host: string): boolean => {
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

const parseExplicitPort = (rawPort: string): string | null => {
  if (!rawPort) {
    return ''
  }
  if (!PORT_DIGITS_REGEX.test(rawPort)) {
    return null
  }
  const portNum = Number(rawPort)
  if (!Number.isSafeInteger(portNum) || portNum < 1 || portNum > 65535) {
    return null
  }
  return String(portNum)
}

/**
 * Pure string-based `http:` / `https:` URL parser. Avoids `URL` property getters
 * (`.protocol`, `.hostname`, `.port`, `.pathname`), which throw `URL.<prop> is not implemented`
 * on React Native's built-in `URL` (`Libraries/Blob/URL.js` on RN 0.75–0.79).
 */
const parseHttpUrl = (rawUrl: string): ParsedHttpUrl | null => {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return null
  }
  const trimmed = rawUrl.trim()
  const schemeMatch = HTTP_SCHEME_PREFIX_REGEX.exec(trimmed)
  if (!schemeMatch) {
    return null
  }

  const protocol = `${schemeMatch[1].toLowerCase()}:` as 'http:' | 'https:'
  const authorityStart = schemeMatch[0].length

  let authorityEnd = trimmed.length
  for (let i = authorityStart; i < trimmed.length; i++) {
    const ch = trimmed.charCodeAt(i)
    // '/', '?', '#', '\' terminate the authority component
    if (ch === 47 || ch === 63 || ch === 35 || ch === 92) {
      authorityEnd = i
      break
    }
  }

  if (authorityEnd <= authorityStart) {
    return null
  }

  const authority = trimmed.slice(authorityStart, authorityEnd)
  const atIndex = authority.lastIndexOf('@')
  const hostPort = atIndex === -1 ? authority : authority.slice(atIndex + 1)
  if (!hostPort) {
    return null
  }

  let rawHost: string
  let rawPort = ''
  if (hostPort.charCodeAt(0) === 91) {
    // IPv6 literal: [::1] or [2001:db8::1]:8080
    const closeBracket = hostPort.indexOf(']')
    if (closeBracket <= 1) {
      return null
    }
    const ipv6Inner = hostPort.slice(1, closeBracket)
    if (!IPV6_LITERAL_REGEX.test(ipv6Inner) || !ipv6Inner.includes(':')) {
      return null
    }
    rawHost = hostPort.slice(0, closeBracket + 1)
    const rest = hostPort.slice(closeBracket + 1)
    if (rest.length > 0) {
      if (rest.charCodeAt(0) !== 58) {
        return null
      }
      rawPort = rest.slice(1)
    }
  } else {
    const colonIndex = hostPort.indexOf(':')
    if (colonIndex === -1) {
      rawHost = hostPort
    } else {
      if (hostPort.indexOf(':', colonIndex + 1) !== -1) {
        return null
      }
      rawHost = hostPort.slice(0, colonIndex)
      rawPort = hostPort.slice(colonIndex + 1)
    }
    if (!rawHost || hasInvalidHostChar(rawHost)) {
      return null
    }
  }

  const normalizedPort = parseExplicitPort(rawPort)
  if (normalizedPort === null) {
    return null
  }

  let pathname = '/'
  if (authorityEnd < trimmed.length) {
    const delim = trimmed.charCodeAt(authorityEnd)
    if (delim === 47 || delim === 92) {
      let pathEnd = trimmed.length
      for (let i = authorityEnd; i < trimmed.length; i++) {
        const ch = trimmed.charCodeAt(i)
        if (ch === 63 || ch === 35) {
          pathEnd = i
          break
        }
      }
      const rawPath = trimmed.slice(authorityEnd, pathEnd)
      pathname = rawPath ? rawPath.replace(/\\/g, '/') : '/'
    }
  }

  return {
    protocol,
    hostname: rawHost.toLowerCase(),
    port: effectivePort(protocol, normalizedPort),
    pathname,
  }
}

/**
 * Validates that `rawUrl` uses `http:` or `https:`, strips `user:password@`, `user@`, and `#fragment`
 * via `@posthog/core`'s `stripUrlCredentialsAndFragment`, and returns normalized metadata.
 */
export const cleanRecordedUrl = (rawUrl: string): CleanedUrlInfo | null => {
  const parsed = parseHttpUrl(rawUrl)
  if (!parsed) {
    return null
  }

  return {
    cleanUrl: stripUrlCredentialsAndFragment(rawUrl.trim()),
    hostname: parsed.hostname,
    protocol: parsed.protocol,
    port: parsed.port,
    pathname: parsed.pathname,
  }
}

const normalizePathPrefix = (path: string): string => {
  const trimmed = path.trim()
  if (!trimmed || trimmed === '/') {
    return ''
  }
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`
  return withLeading.endsWith('/') ? withLeading.slice(0, -1) : withLeading
}

const matchesIngestionPath = (requestPath: string, listedPath: string): boolean => {
  const trimmed = listedPath.trim()
  if (!trimmed) {
    return false
  }
  const normalized = trimmed.startsWith('/') ? trimmed : `/${trimmed}`
  const exact = normalized.endsWith('/') ? normalized.slice(0, -1) : normalized
  if (!exact) {
    return false
  }
  return requestPath === exact || requestPath.startsWith(`${exact}/`)
}

/**
 * Matches PostHog's own ingestion endpoints on the configured host (scheme, case-insensitive hostname,
 * effective port, optional host path prefix, and ingestion paths at `/` boundaries).
 */
export const isOwnIngestionRequest = (
  urlInfo: CleanedUrlInfo,
  configuredHost: string,
  snapshotEndpoint = '/s/'
): boolean => {
  if (!configuredHost) {
    return false
  }
  const hostUrl = parseHttpUrl(configuredHost)
  if (!hostUrl) {
    return false
  }

  if (urlInfo.protocol !== hostUrl.protocol || urlInfo.hostname !== hostUrl.hostname || urlInfo.port !== hostUrl.port) {
    return false
  }

  const hostPrefix = normalizePathPrefix(hostUrl.pathname)
  let relativePath = urlInfo.pathname
  if (hostPrefix) {
    if (relativePath === hostPrefix) {
      relativePath = '/'
    } else if (relativePath.startsWith(`${hostPrefix}/`)) {
      relativePath = relativePath.slice(hostPrefix.length) || '/'
    } else {
      return false
    }
  }

  const ignoredPaths = [snapshotEndpoint.trim() || '/s/', ...BASE_OWN_INGESTION_PATHS]

  return ignoredPaths.some((ignoredPath) => matchesIngestionPath(relativePath, ignoredPath))
}

export const isSensitiveHeader = (name: string): boolean => isDeniedHeader(name, MOBILE_HEADER_OPTIONS)

export const redactHeaders = (headers: Record<string, string> | undefined): Record<string, string> | undefined => {
  if (!headers) {
    return undefined
  }
  const redacted = redactDeniedHeaders(headers, MOBILE_HEADER_OPTIONS)
  if (!redacted || Object.keys(redacted).length === 0) {
    return undefined
  }
  return redacted
}

const IDNA_IGNORED_CHARS_REGEX =
  /\u00AD|\u034F|[\u180B-\u180F]|[\u200B-\u200D]|\u2060|\u2064|[\uFE00-\uFE0F]|\uFEFF|\uD82F[\uDCA0-\uDCA3]|\uD834[\uDD73-\uDD7A]|\uDB40[\uDD00-\uDDEF]/g
const IDNA_FULL_STOPS_REGEX = /[\u3002\uFF0E\uFF61]/g
// Blocks holding characters that NFKC can turn into ASCII, used only where NFKC is unavailable.
const COMPATIBILITY_CHARS_REGEX =
  /[\u00AA\u00BA\u00B2\u00B3\u00B9\u017F\u02B0-\u02FF\u1D00-\u1DBF\u2070-\u209F\u2024-\u2026\u2100-\u24FF\u3200-\u33FF\uD800-\uDFFF\uFB00-\uFB4F\uFE10-\uFE6F\uFF00-\uFFEF]/

const applyCompatibilityMapping = (value: string): string | undefined => {
  try {
    // Hermes without Intl can lack `normalize` or implement it partially.
    if ('\uFF41'.normalize('NFKC') === 'a') {
      return value.normalize('NFKC')
    }
  } catch {
    // Fall through to the check below.
  }
  return COMPATIBILITY_CHARS_REGEX.test(value) ? undefined : value
}

/**
 * The name a request to `hostname` actually resolves to (percent-decoding, IDNA mapping, trailing dots),
 * or `undefined` when that cannot be determined.
 */
const canonicalizeHostname = (hostname: string): string | undefined => {
  if (hostname.startsWith('[')) {
    return hostname
  }
  let decoded: string
  try {
    decoded = decodeURIComponent(hostname)
  } catch {
    return undefined
  }
  const mapped = applyCompatibilityMapping(
    decoded.replace(IDNA_IGNORED_CHARS_REGEX, '').replace(IDNA_FULL_STOPS_REGEX, '.')
  )
  // A remaining `%` means a double-encoded host.
  if (mapped === undefined || mapped.includes('%') || hasInvalidHostChar(mapped)) {
    return undefined
  }
  let end = mapped.length
  while (end > 0 && mapped.charCodeAt(end - 1) === 46) {
    end--
  }
  return mapped.slice(0, end).toLowerCase()
}

/** Also true for a host that cannot be canonicalized, so that its bodies are never recorded. */
export const isHostOnDenyList = (hostname: string): boolean => {
  const canonical = canonicalizeHostname(hostname)
  return (
    canonical === undefined ||
    isHostOnCoreDenyList({ hostname: canonical }, DEFAULT_PAYLOAD_HOST_DENY_LIST).isHostDenied
  )
}

export const isExcludedBodyContentType = (contentType: string | undefined, isResponse: boolean): boolean =>
  isNeverRecordBodyContentType(contentType, {
    mobile: true,
    direction: isResponse ? 'response' : 'request',
  })

export const isWebSocketUpgrade = (headers: Record<string, string> | undefined): boolean => {
  const upgrade = headers?.['upgrade']
  return typeof upgrade === 'string' && upgrade.toLowerCase().includes('websocket')
}

export const parseContentLength = (headers: Record<string, string> | undefined): number | undefined => {
  const raw = headers?.['content-length']
  if (typeof raw !== 'string') {
    return undefined
  }
  const match = INTEGER_REGEX.exec(raw)
  if (!match) {
    return undefined
  }
  const parsed = Number(match[1])
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined
}

export const isUndecodedContentEncoding = (headers: Record<string, string> | undefined): boolean => {
  const raw = headers?.['content-encoding']
  if (typeof raw !== 'string') {
    return false
  }
  const trimmed = raw.trim().toLowerCase()
  return trimmed.length > 0 && trimmed !== 'identity'
}

export const extractCharset = (contentType: string | undefined): string => {
  if (!contentType) {
    return 'utf-8'
  }
  const match = /;\s*charset\s*=\s*"?([^";\s]+)"?/i.exec(contentType)
  return match ? match[1].toLowerCase() : 'utf-8'
}

/**
 * Strict RFC 3629 UTF-8 decoder for environments (e.g. Hermes) where `TextDecoder`
 * may be unavailable or lack `{ fatal: true }` validation.
 */
const decodeStrictUtf8Bytes = (bytes: Uint8Array): string | undefined => {
  const chunks: string[] = []
  let current = ''
  let i = 0
  const len = bytes.length
  while (i < len) {
    const b0 = bytes[i]
    let cp: number
    if (b0 <= 0x7f) {
      cp = b0
      i += 1
    } else if (b0 >= 0xc2 && b0 <= 0xdf) {
      if (i + 1 >= len) return undefined
      const b1 = bytes[i + 1]
      if ((b1 & 0xc0) !== 0x80) return undefined
      cp = ((b0 & 0x1f) << 6) | (b1 & 0x3f)
      i += 2
    } else if (b0 >= 0xe0 && b0 <= 0xef) {
      if (i + 2 >= len) return undefined
      const b1 = bytes[i + 1]
      const b2 = bytes[i + 2]
      if ((b1 & 0xc0) !== 0x80 || (b2 & 0xc0) !== 0x80) return undefined
      if (b0 === 0xe0 && b1 < 0xa0) return undefined
      if (b0 === 0xed && b1 >= 0xa0) return undefined
      cp = ((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f)
      i += 3
    } else if (b0 >= 0xf0 && b0 <= 0xf4) {
      if (i + 3 >= len) return undefined
      const b1 = bytes[i + 1]
      const b2 = bytes[i + 2]
      const b3 = bytes[i + 3]
      if ((b1 & 0xc0) !== 0x80 || (b2 & 0xc0) !== 0x80 || (b3 & 0xc0) !== 0x80) return undefined
      if (b0 === 0xf0 && b1 < 0x90) return undefined
      if (b0 === 0xf4 && b1 > 0x8f) return undefined
      cp = ((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f)
      i += 4
    } else {
      return undefined
    }

    if (cp <= 0xffff) {
      current += String.fromCharCode(cp)
    } else {
      const shifted = cp - 0x10000
      current += String.fromCharCode(0xd800 + (shifted >> 10), 0xdc00 + (shifted & 0x3ff))
    }
    if (current.length >= 8192) {
      chunks.push(current)
      current = ''
    }
  }
  if (current) {
    chunks.push(current)
  }
  return chunks.join('')
}

/**
 * Strictly decodes copied body bytes into a string and rejects non-whitespace ASCII control chars.
 * Returns `undefined` if decoding fails or disallowed control characters are present.
 */
export const decodeStrictBodyBytes = (bytes: Uint8Array, contentType?: string): string | undefined => {
  if (bytes.byteLength === 0) {
    return undefined
  }
  const charset = extractCharset(contentType)
  let decoded: string | undefined

  if (charset === 'utf-8' || charset === 'utf8') {
    if (typeof TextDecoder === 'function') {
      let decoder: { decode(input: Uint8Array): string } | undefined
      try {
        decoder = new TextDecoder('utf-8', { fatal: true })
      } catch {
        // Minimal polyfills (e.g. Hermes) may reject the `{ fatal: true }` option: fall back to strict JS decoder.
        decoded = decodeStrictUtf8Bytes(bytes)
      }
      if (decoder) {
        try {
          decoded = decoder.decode(bytes)
        } catch {
          return undefined
        }
        if (decoded && decoded.includes('\uFFFD')) {
          decoded = decodeStrictUtf8Bytes(bytes)
        }
      }
    } else {
      decoded = decodeStrictUtf8Bytes(bytes)
    }
  } else if (typeof TextDecoder === 'function') {
    try {
      decoded = new TextDecoder(charset, { fatal: true }).decode(bytes)
    } catch {
      try {
        new TextDecoder(charset)
        return undefined
      } catch {
        decoded = decodeStrictUtf8Bytes(bytes)
      }
    }
  } else {
    decoded = decodeStrictUtf8Bytes(bytes)
  }

  if (!decoded || hasDisallowedControlCharacters(decoded)) {
    return undefined
  }
  return decoded
}

export const scrubBodyText = (text: string, direction: 'Request' | 'Response'): string =>
  scrubPayload(text, direction, { preserveMarkers: true })

export type CapturedBodyPayload =
  | { kind: 'marker'; value: string; byteLength: 0 }
  | { kind: 'text'; value: string; byteLength: number }
  | { kind: 'bytes'; bytes: Uint8Array; contentType?: string; byteLength: number }
  | { kind: 'too-large'; byteLength: 0 }

// Without a JIT, scrubbing this many characters takes about 1 ms on a desktop.
const BODY_PART_LENGTH = 4096
// No card number, SSN, keyword or escape contains any other character, so a text can be cut at one without a change to
// what the scrubber finds. U+212A (the Kelvin sign) is here because toLowerCase() makes a "k" of it.
// The same goes for the start of an escape that stands for such a character, also when it is encoded more than once.
const CUT_REGEX =
  /[^0-9A-Za-z_ \-+%\\\u00a0\u212a]|%(?:25){0,3}(?:0[9ADad]|2[1-46-9ACEFacef]|3[A-Fa-f]|[57][BDbd]|[89BDEFbdef][0-9A-Fa-f]|[Aa][1-9A-Fa-f]|[Cc][013-9A-Fa-f])|\\(?:[bfnrt]|u(?!00|212[Aa])[0-9A-Fa-f]{4})/g
const SEPARATOR = /(?:[ +\-\u00a0]|%(?:25){0,3}(?:2[0BDbd]|[Cc]2%(?:25){0,3}[Aa]0))/.source
// What two parts share where a text has no such place for long, so that nothing sensitive is in neither of them:
// 1. From a letter to a letter. No number has one, and the longest keyword has 11 characters. The 20 characters before
//    show that no escape reaches the first letter: the longest is a "%", six times "25", and "5Cu" with four digits.
// 2. From a separator to the next one that has 18 digits in between, one less than the longest card number, or a word
//    with a letter. No keyword has a separator, and for a number it is the same as the start or the end of the text.
const OVERLAP_REGEX = new RegExp(
  `[^%\\\\]{20}([A-Za-z_][^%\\\\]{9,}?[A-Za-z_])|` +
    `(${SEPARATOR}(?:(?:[0-9]${SEPARATOR}*){17,}?[0-9]|[0-9]*[A-Za-z_][0-9A-Za-z_]*)(?=${SEPARATOR}))`
)

/** The part goes to the end when what follows would be shorter than a part. */
const joinShortRest = (end: number, length: number): number => (length - end < BODY_PART_LENGTH ? length : end)

/** Where the part that begins at `start` ends, and where the next one begins. */
const findTextPart = (text: string, start: number): { end: number; next: number } => {
  let from = start + BODY_PART_LENGTH
  let nearby = text.slice(from, from + BODY_PART_LENGTH + 1)
  while (nearby.length > BODY_PART_LENGTH && nearby.search(CUT_REGEX) === -1) {
    const overlap = OVERLAP_REGEX.exec(nearby)
    if (overlap) {
      const end = from + overlap.index + overlap[0].length
      return { end, next: end - (overlap[1] ?? overlap[2]).length }
    }
    from += BODY_PART_LENGTH
    nearby = text.slice(from, from + BODY_PART_LENGTH + 1)
  }
  CUT_REGEX.lastIndex = from
  const end = joinShortRest(CUT_REGEX.exec(text)?.index ?? text.length, text.length)
  return { end, next: end }
}

const findUtf8PartEnd = (bytes: Uint8Array, start: number): number => {
  let end = start + BODY_PART_LENGTH
  // Not inside a character, and not at 0xEF, which can start a U+FEFF that TextDecoder removes from the start.
  while (end < bytes.length && ((bytes[end] & 0xc0) === 0x80 || bytes[end] === 0xef)) {
    end += 1
  }
  return joinShortRest(end, bytes.length)
}

/**
 * Turns a captured body into the text to record. A large body takes several steps, so that the caller can let other
 * tasks run between them. The result is the same as that of one pass over the whole body.
 */
export class BodyCheck {
  /** The body before scrubbing. Like `result`, only valid once `step()` has returned true. */
  public unscrubbed: string | undefined
  private _state: 'decode' | 'check' | 'done' = 'decode'
  private _position = 0
  private _decodedParts: string[] = []
  // Makes scrubPayload() read a part at the same encoding levels as the whole text.
  private _partSuffix = ''
  private _redacted: string | undefined
  // The index of the keyword that `_redacted` names. -1 for a card number or an SSN, which come before any keyword.
  private _redactedRank = PAYLOAD_CONTENT_DENY_LIST.length

  constructor(
    private readonly _payload: CapturedBodyPayload | undefined,
    private readonly _direction: 'Request' | 'Response',
    private readonly _useScrubber: boolean
  ) {}

  public get result(): string | undefined {
    return this.unscrubbed === undefined ? undefined : (this._redacted ?? this.unscrubbed)
  }

  /** Does the next part of the work. Returns true once none is left, which for a small body is the first time. */
  public step(): boolean {
    if (this._state === 'decode') {
      this._decode()
    }
    if (this._state === 'check') {
      this._checkNextPart()
    }
    return this._state === 'done'
  }

  private _finish(text: string | undefined): void {
    this.unscrubbed = text
    this._state = 'done'
  }

  private _startChecks(text: string): void {
    this.unscrubbed = text
    this._partSuffix = text.includes('%25') ? '"%25' : ''
    this._position = 0
    this._state = 'check'
  }

  private _decode(): void {
    const payload = this._payload
    if (!payload || (payload.kind === 'text' && (!payload.value || payload.byteLength === 0))) {
      this._finish(undefined)
    } else if (payload.kind === 'marker') {
      this._finish(payload.value)
    } else if (
      payload.kind === 'too-large' ||
      (payload.kind === 'text' && payload.byteLength > MAX_PAYLOAD_SIZE_BYTES)
    ) {
      this._finish(BODY_TOO_LARGE_MARKER)
    } else if (payload.kind === 'text') {
      this._startChecks(payload.value)
    } else {
      this._decodeNextPart(payload.bytes, payload.contentType)
    }
  }

  private _decodeNextPart(bytes: Uint8Array, contentType: string | undefined): void {
    const isUtf8 = /^utf-?8$/.test(extractCharset(contentType))
    const end = isUtf8 ? findUtf8PartEnd(bytes, this._position) : bytes.length
    const decoded = decodeStrictBodyBytes(bytes.slice(this._position, end), contentType)
    if (decoded === undefined) {
      this._finish(undefined)
      return
    }
    this._decodedParts.push(decoded)
    this._position = end
    if (end === bytes.length) {
      this._startChecks(this._decodedParts.join(''))
    }
  }

  private _checkNextPart(): void {
    const text = this.unscrubbed!
    const { end, next } = findTextPart(text, this._position)
    const part = text.slice(this._position, end)
    // Decoding has already checked bytes for these.
    if (this._payload?.kind === 'text' && hasDisallowedControlCharacters(part)) {
      this._finish(undefined)
      return
    }
    if (this._useScrubber && this._redactedRank !== -1) {
      const isWhole = part.length === text.length
      const checked = isWhole ? part : part + this._partSuffix
      const scrubbed = isWhole ? scrubBodyText(checked, this._direction) : scrubPayload(checked, this._direction)
      if (scrubbed !== checked) {
        this._redact(scrubbed)
      }
    }
    this._position = next
    if (end === text.length) {
      this._finish(text)
    }
  }

  private _redact(redacted: string): void {
    const rank = PAYLOAD_CONTENT_DENY_LIST.findIndex((keyword) => redacted.endsWith(`: ${keyword}`))
    // As in scrubBodyText(), a deny list marker is kept whatever keyword its host contains.
    if (rank < this._redactedRank && (rank === -1 || !isHostDenyListMarker(this.unscrubbed!))) {
      this._redactedRank = rank
      this._redacted = redacted
    }
  }
}
