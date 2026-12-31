// Portions of this file are derived from agentcathq/agentcat-typescript-sdk
// (formerly MCPCat/mcpcat-typescript-sdk)
// Copyright (c) 2025 AgentCat, Inc. (formerly MCPcat)
// Licensed under the MIT License: https://github.com/agentcathq/agentcat-typescript-sdk/blob/main/LICENSE

export interface TextSanitizationOptions {
  maxStringLength: number
  truncationSuffix: string
  /** Further credentials to redact, run on the text the URL pass has not rewritten yet. */
  redactSecrets?: (text: string) => string
}

const REDACTED_VALUE = '[redacted]'
const BINARY_REDACTED_VALUE = '[binary data redacted - not supported by PostHog MCP analytics]'
const BASE64_PATTERN = /^[A-Za-z0-9+/\n\r]+=*$/
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+={0,2}$/
const BASE64URL_SPECIFIC_CHAR_PATTERN = /[-_]/
const BASE64_DATA_URL_PREFIX_PATTERN = /^data:[^,\s]*;base64,/i
const BASE64_DATA_URL_PAYLOAD_PATTERN = /^[A-Za-z0-9+/_-]+={0,2}$/
const SIZE_GATE = 10_240
const POSTHOG_TOKEN_PATTERN = /\bph[a-z]_[A-Za-z0-9_-]{20,}\b/g
const SENSITIVE_KEY_PATTERN =
  /^(authorization|cookie|set-cookie|x-api-key|api[-_]?key|api[-_]?token|access[-_]?token|refresh[-_]?token|token|password|secret|client[-_]?secret|private[-_]?key)$/i

// Deliberately no leading `\b`: `_` is a word character but not scheme-legal, so
// `resource_https://user:pw@host` has no boundary to anchor to and would keep its
// credentials. Leftmost matching makes `foo.https://x` match from `f` with scheme
// `foo.https`, which redacts the same URL and is therefore harmless.
//
// `'` is a valid URI sub-delimiter, so the terminal class must not stop at one:
// excluding it truncated `https://example.com/o'reilly?token=x` at the path and
// shipped the token in the clear. Only the characters that are never valid
// unencoded in a URI are excluded.
//
// The authority is optional too. An MCP resource URI frequently has none
// (`resource:guide?token=x`, `file:/guide.md`), and requiring `//` let those
// through untouched; `[^\s<>"]+` absorbs a `//host` when there is one. The cost
// is over-matching ordinary prose (`Error:foo`, `at12:30`, `C:\path`), which is
// harmless: a match with nothing to redact is returned byte-for-byte, so the
// text around it is never rewritten.
//
// A relative reference has no scheme, so two more alternatives find one, the same
// two as in posthog-python and posthog-go. `//authority` matches from its `//`;
// from `user:` on, `user` would read as the scheme and the password would stay. A
// path-relative reference (`/cb?code=x`) matches from its `?` or `#`, because the
// path in front is never rewritten and scanning for it would be quadratic.
const RELATIVE_PATTERN = /\/\/[^\s<>"/?#]/
const URL_START_PATTERN = /\/\/[^\s<>"/?#]|[?#][^\s<>"]/
/** A run of characters a URL can contain. A URL match always runs to the end of its word. */
const WORD_PATTERN = /[^\s<>"]+/g
// A character no URL match can contain, so a cut just after one splits no URL.
const URL_END_PATTERN = /[\s<>"]/
/** Does this address open with an authority? */
const URL_AUTHORITY_PATTERN = /^(?:[a-z][a-z0-9+.-]{0,63}:)?\/\//i
/** The scheme and authority of an address, either of which may be missing. */
const URL_ORIGIN_PATTERN = /^(?:[a-z][a-z0-9+.-]*:)?(?:\/\/[^/\\]*)?/i
const MAX_SCHEME_LENGTH = 64

// The patterns below read text that is only judged, never captured; see `readsAs`.
// They run when posthog-js loads, so no `String.raw` here: IE11 has none, and the whole script would fail.

/** The marker, as a pass before this one writes it or as a URL holds it. */
const MARKER = /(?:\[|%(?:25)*5B)redacted(?:\]|%(?:25)*5D)/.source
/** A field's value after masking. The personal data pass writes the marker without escapes, inside a value too. */
const MASKED_VALUE_PATTERN = /=%5Bredacted%5D/g
/** The marker where masking puts it: as user info, or as all of a path, a key or a value. */
const MASKED_PATTERN = /* @__PURE__ */ (() => new RegExp(`(^|[/=?#&])${MARKER}(?:@|(?=[^\\w/]|$))`, 'gi'))()
/**
 * A `:` in an authority that no port follows, so a password comes after it. Each try
 * stops at the next scheme, which is a start of its own, so a long run of schemes
 * stays linear, and the lazy repeat keeps a long string off the stack.
 * `Net::HTTP::Post` is code, so `http::` is no scheme.
 */
const PASSWORD_AFTER =
  /(?!\[[\da-f:.]+\](?::\d*)?(?:[\\/\s&]|$))(?:(?!(?:https?|wss?|ftp):)[^\\/\s@])*?(?:https?|wss?|ftp)?:(?!\d*(?:[\\/\s?#&\])]|$))/
    .source
const SCHEME_BEFORE = /(?:https?|wss?|ftp):(?!:)[\\/]*|[a-z0-9+.-]{2}:(?!\\\\[nrt])[\\/]{2}|[a-z]:\/\//.source
const PASSWORD_PATTERN = /* @__PURE__ */ (() => new RegExp(`(?:${SCHEME_BEFORE}|//)${PASSWORD_AFTER}`, 'i'))()
/** A password that starts with a delimiter, after `//` without a scheme. `:#{` is code. */
const EMPTY_PORT_PATTERN = /\/\/[^\\/\s@?#:]+:(?:[\\/?]|#(?!\{))/
/**
 * A `&` inside user info, where it reads as the start of the next field. Each try stops
 * at the next scheme and is lazy, like `PASSWORD_AFTER`.
 */
const SPLIT_USER_INFO_PATTERN = /* @__PURE__ */ (() => {
  const character = (delimiters: string): string => `(?:(?!(?:https?|wss?|ftp):)[^\\\\/\\s?#${delimiters}])*?`
  return new RegExp(`(?:${SCHEME_BEFORE}|//)${character('&')}&${character('@')}@`, 'i')
})()
/** The start of an address with a scheme: `//go:build` is code. */
const SCHEME_PATTERN = /* @__PURE__ */ (() => new RegExp(SCHEME_BEFORE, 'gi'))()
/** A host and a port in front of the next field, which has a name and a `=`. */
const PORT_PATTERN = /^(?:\[[^\]]*\]|[^@:]*):\d{1,5}(?=&[\w.%[\]-]+=)/
/** Longer than any host with its port. */
const MAX_AUTHORITY_LENGTH = 300
/** The hosts a parser accepted in the string at hand: each check reads them again on every layer. */
const acceptedHosts = /* @__PURE__ */ new Set<string>()
/**
 * User info up to its `@`, after `//` in any mix of slashes and backslashes, which a
 * parser can all read as `//`. After backslashes without a scheme it needs a `:`, which
 * no name in a Windows path can hold. The scheme has two characters or more, because `C:` is a
 * drive. `\\\\n` is a line break in JSON inside JSON, as in `stack:\\\\nfoo@app.js`. The
 * personal data pass can read the end of a password as an email
 * (`//user:long-pass@host.com`), so its marker counts as the `@` it replaced.
 */
const USER_INFO_PATTERN = /* @__PURE__ */ (() =>
  new RegExp(
    /[\\/]{2}[^\\/\s@:?#]*:[^\\/\s@?#]*(?:@|\[redacted)/.source +
      /|(?:https?|wss?|ftp)::(?:(?!(?:https?|wss?|ftp):)[^\\/\s@])*?(?:@|\[redacted)/.source +
      `|(?:${SCHEME_BEFORE}|//)(?!${MARKER}@)` +
      /@?(?:(?!(?:https?|wss?|ftp):)[^\\/\s@?#])+?(?:@|\[redacted)/.source,
    'i'
  ))()
/**
 * The start of a database's address, up to what ends its host. A password there is often
 * random and not escaped, and an `@` after the host has no other use, as it has in
 * `https://h.test/@scope/pkg`.
 */
const DATABASE_PATTERN =
  /(?:postgres|pgsql|mysql|mariadb|mongodb|redis|amqp|mssql|sqlserver|sqlsrv|oracle|snowflake|clickhouse|cockroach|neo4j|bolt|valkey|cassandra|couchbase|couchdb|db2|trino|vertica|redshift|databricks|libsql)[a-z0-9+]{0,16}:\/\/[^\\/?#&]*[\\/?#&]/i
/** Where text can open an authority. A parser takes `https:host`, `https:/host` and `https:\\host` for one too. */
const AUTHORITY_PATTERN = /[\\/]{2}|(?:https?|wss?|ftp):/i
/** What makes an address more than scheme, host and path. */
const NOT_PLAIN_PATTERN = /[?#;&=@]|\[redacted/
/**
 * A field with a value that is not masked yet: its name stands after a separator, a
 * delimiter, the legacy `;`, or the `=` of a field that holds another
 * (`state=token=x`). The marker has to be all of the value, up to punctuation after it,
 * because a password can start with one. In a fragment, a `?` and a second marker can
 * follow; see `sanitizeFragment`.
 */
const FIELD_PATTERN = /* @__PURE__ */ (() =>
  new RegExp(`(?:^|[?#&;=])([^=?#&;]+)(?==(?!${MARKER}(?:\\?(?:${MARKER})?)?[)\\]}.,;:!'"\\\\]*(?:[&#]|$)))`, 'gi'))()
const ENCODED_ASCII_PATTERN = /%([0-7][0-9a-f])/gi
/** What JSON writes for a `/` and for any ASCII character. The bound keeps a long run of backslashes linear. */
const JSON_ESCAPE_PATTERN = /\\{1,8}(?:\/|u00([0-7][0-9a-f]))/gi
/** The same for the delimiters of a URL only, for text that is captured without them. */
const JSON_DELIMITER_PATTERN = /\\{1,8}(?:\/|u00(2[356f]|3[abdf]|40))/gi
/** Whether text holds an escape that can hide a delimiter or a name. */
const ESCAPE_PATTERN = /%[0-7][0-9a-f]|\\u00/i
/** Text with more layers is dropped. Every check reads each layer, so this is what hostile text costs. */
const MAX_ENCODING_DEPTH = 4
/**
 * How many characters of words that can hold a URL are checked. A check blocks the
 * server, and tool input is as long as its sender likes, so what comes after is masked.
 */
const MAX_URL_WORK = 500_000
/** What is left of it for the strings in `withSharedUrlWork`. Each string has its own otherwise. */
let sharedWork: { left: number } | undefined
// The terminal class above also absorbs the prose punctuation that follows a URL
// in a sentence, `'` included now that a URL can contain one. See
// `splitTrailingPunctuation`.
const URL_TRAILING_PUNCTUATION = ".,;:!?)]}'"
const MAX_URL_LENGTH = 8192
const MAX_URL_QUERY_FIELDS = 128
// A query key is sensitive when any `-`/`_`/`.`/`/`/`;`-delimited segment names
// a credential, so compound names (`private_token`, `oauth_signature`,
// `subscription-key`, `X-Amz-Security-Token`, `Key-Pair-Id`) are covered without
// enumerating every vendor's spelling. `/` is a separator because a fragment's
// field list can be written `#/token=…`, and `;` because a legacy `;`-separated
// pair parses into a single key (`download;token`) — either would otherwise hide
// the name. Over-redacting a benign `sort_key` — or `sort/key`, or `sort;key` —
// is the accepted trade for an analytics payload.
const SENSITIVE_QUERY_KEY_SEGMENT_PATTERN =
  /(^|[-_./;[])(auth|token|secret|password|passwd|pwd|credential|signature|sig|key|hmac|sas|bearer|jwt|session|sessionid)([-_./;[\]]|$)/i
// `code` — the OAuth authorization code — is matched only as a whole key: as a
// segment it would eat `country_code`, `zip_code`, and `lang_code`.
const SENSITIVE_QUERY_KEY_EXACT_PATTERN = /^(code|AWSAccessKeyId|GoogleAccessId|Policy)$/i

// PII redaction for the agent-narrated intent string only. `$mcp_intent` is free
// text the calling LLM writes into the injected `context` argument, so it can
// carry personal data the model read aloud despite being told not to. We redact
// well-defined *structured identifiers* — the kind regex can match with high
// precision. Person names and postal addresses are deliberately out of scope:
// they need an NER model that a client SDK cannot ship, and naive patterns would
// over-redact ordinary prose. Patterns are ordered so an earlier pass never eats
// digits a later pass needs (email before phone, IPs before phone, cards before
// the generic phone pass). See `redactPii`.
// Horizontal Unicode spaces (NBSP, narrow NBSP, ideographic space, ...) are what
// appear when text is copied from web pages or PDFs. `redactPii` normalizes them
// to an ASCII space first so the separator-based card/phone/SSN candidates match
// them instead of leaking the identifier they group.
const UNICODE_SPACE_PATTERN = /[\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/g
// Quantifiers are bounded to RFC-ish limits (local-part <=64, domain <=255,
// TLD <=24) rather than open-ended `+`. Unbounded `+` here is quadratic: on a
// long run of local-part chars with no valid `.tld`, `replace` rescans from
// every start position. `$mcp_intent` is attacker-influenceable free text seen
// before truncation, so an open-ended pattern is a reachable event-loop stall.
const EMAIL_PATTERN = /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,255}\.[A-Za-z]{2,24}/g
const IPV4_PATTERN = /\b(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\b/g
// Four forms: full 8-group, `::`-terminated (`2001:db8::`), a middle `::`
// (`2001:db8::8a2e:1`), and a leading `::` (`::1`). The compressed branches use a
// captured-prefix boundary so a hex-looking C++ scope like `std::bad` — whose
// left side is not a valid hex group — is not mistaken for an address, while a
// genuinely address-shaped `dead::beef` still matches. Capturing the prefix
// avoids lookbehind, which the browser SDK's ES5 bundle cannot contain.
const IPV6_PATTERN =
  /(^|[^\w:])((?:(?:[0-9A-Fa-f]{1,4}:){7}[0-9A-Fa-f]{1,4}|(?:[0-9A-Fa-f]{1,4}:){1,7}:|(?:[0-9A-Fa-f]{1,4}:){1,6}:[0-9A-Fa-f]{1,4}(?::[0-9A-Fa-f]{1,4}){0,5}|::(?:[0-9A-Fa-f]{1,4}(?::[0-9A-Fa-f]{1,4}){0,6})))(?=$|[^\w:])/g
// A separator (space, dot, or dash) is required between the 3-2-4 groups so bare
// 9-digit IDs are never mistaken for an SSN.
const US_SSN_PATTERN = /\b\d{3}[ .-]\d{2}[ .-]\d{4}\b/g
// A run of >=13 digits optionally grouped by a single space, dot, dash, or
// slash; see `findCardCandidate`. This only marks the numeric region;
// `redactCardInMatch` then looks for the actual card as a run of whole
// separator-delimited groups that passes Luhn, so an adjacent field such as an
// expiry (`4111 1111 1111 1111 12/30`) is not absorbed into a failing check that
// would leak the card.
const CARD_SEPARATORS = ' ./-'
// Matches each separator-delimited digit group inside a card candidate.
const DIGIT_GROUP_PATTERN = /\d+/g
// Phone matching is structural rather than "any 10–15 digits", so dates
// (`2024-01-15 12:30`) and dotted versions are not mistaken for numbers. Two
// forms: a North-American 3-3-4 grouping, and an international number that must
// start with `+` and a country code. The area code is either `(415)` (the
// separator after it is optional, so `(415)555-0142` matches) or a bare `415`
// that must be followed by a separator (space, dot, dash, or slash) — so a bare
// digit run is never taken for a phone number.
const PHONE_NANP_PATTERN = /(^|[^\w+])((?:\+?1[ ./-]?)?(?:\(\d{3}\)[ ./-]?|\d{3}[ ./-])\d{3}[ ./-]\d{4})(?![\w])/g
const PHONE_INTL_PATTERN = /(^|[^\w])(\+\d{1,3}(?:[ ./()-]{0,2}\d){7,13})(?![\w])/g

type JsonRecord = Record<string, unknown>

/** Whether a key names a credential, so its value is captured as `[redacted]` whatever it holds. */
export function shouldRedactKey(key: string): boolean {
  return SENSITIVE_KEY_PATTERN.test(key)
}

/**
 * Whether a field's name marks its value as a credential. A name can hold a `?`,
 * `#`, `;`, `&` or `=` of its own (`?//x.test/cb?token=…`, `?a%26token=…`), so what
 * follows the last one is a name too.
 */
function shouldRedactQueryKey(key: string): boolean {
  return [key, ...['?', '#', ';', '&', '='].map((mark) => key.slice(key.lastIndexOf(mark) + 1))].some(
    (name) =>
      shouldRedactKey(name) ||
      SENSITIVE_QUERY_KEY_SEGMENT_PATTERN.test(name) ||
      SENSITIVE_QUERY_KEY_EXACT_PATTERN.test(name)
  )
}

function isBase64DataUrl(value: string): boolean {
  const prefix = BASE64_DATA_URL_PREFIX_PATTERN.exec(value)
  if (!prefix) {
    return false
  }

  let payload: string
  try {
    payload = decodeURIComponent(value.slice(prefix[0].length))
  } catch {
    return false
  }

  return BASE64_DATA_URL_PAYLOAD_PATTERN.test(payload.replace(/[\r\n]/g, ''))
}

function exceedsUrlFieldLimit(fields: string): boolean {
  return fields.split('&', MAX_URL_QUERY_FIELDS + 1).length > MAX_URL_QUERY_FIELDS
}

/**
 * Whether `text` passes `test` as written, or with any number of its layers of JSON
 * and percent escapes removed. Every layer counts: a password's own `%2F` ends the
 * address one layer too deep, and `//` can show only once decoded. The decoded text
 * only answers this question and is never captured. Text with more layers than it
 * reads passes.
 */
function readsAs(text: string, test: (layer: string) => boolean): boolean {
  if (!/[%\\]/.test(text)) {
    return test(text)
  }
  let layer = text
  for (let depth = 0; depth < MAX_ENCODING_DEPTH; depth++) {
    if (test(layer)) {
      return true
    }
    const decoded = decodeJsonEscapes(layer.replace(ENCODED_ASCII_PATTERN, (_escape, hex: string) => decodeHex(hex)))
    if (decoded === layer) {
      return false
    }
    layer = decoded
  }
  return true
}

function decodeJsonEscapes(text: string): string {
  return text.includes('\\') ? text.replace(JSON_ESCAPE_PATTERN, decodeJsonEscape) : text
}

function decodeJsonEscape(_escape: string, hex?: string): string {
  return hex ? decodeHex(hex) : '/'
}

function decodeHex(hex: string): string {
  return String.fromCharCode(parseInt(hex, 16))
}

/** Whether text holds a PostHog token, or reads as a field list with a credential: `a=1&password=x`, `/cb?code=x`. */
function namesCredential(text: string): boolean {
  if (redactCredentials(text) !== text) {
    return true
  }
  if (!text.includes('=')) {
    return false
  }
  // One name at a time: the text can be megabytes long, and a list of its fields longer.
  const fields = new RegExp(FIELD_PATTERN)
  for (let field = fields.exec(text); field; field = fields.exec(text)) {
    if (shouldRedactQueryKey(field[1].trim())) {
      return true
    }
  }
  return false
}

/** `text` without the values that were masked, whose marker is not the end of a password. */
function withoutMaskedValues(text: string): string {
  return text.replace(MASKED_VALUE_PATTERN, '=')
}

/** Whether text holds an address with user info. A password's own `/` hides its end from the pattern. */
function holdsUserInfo(text: string): boolean {
  if (!endsUserInfo(text)) {
    return false
  }
  if (USER_INFO_PATTERN.test(text)) {
    return true
  }
  return [PASSWORD_PATTERN, EMPTY_PORT_PATTERN].some((pattern) => {
    const password = text.search(pattern)
    return password >= 0 && endsUserInfo(text.slice(password))
  })
}

function endsUserInfo(text: string): boolean {
  return text.includes('@') || text.includes('[redacted')
}

/**
 * Whether text shows a credential, however it is written. A named field counts only
 * where escapes hide it: `/key=1/` in a plain path is no field, and the field rules
 * read the rest.
 */
function showsCredential(text: string): boolean {
  return (
    readsAs(withoutMaskedValues(text), holdsUserInfo) || (ESCAPE_PATTERN.test(text) && readsAs(text, namesCredential))
  )
}

/**
 * The same for text that no field rule reads: a path, a name, or a word without an
 * address. Where escapes hide an address, any `@` after it counts, because
 * `//user:12/x@host` reads like a host, a port and a path.
 */
function hidesCredential(text: string): boolean {
  return (
    showsCredential(text) ||
    showsOpenPassword(text) ||
    (ESCAPE_PATTERN.test(text) && readsAs(text, holdsAuthorityThenEnd))
  )
}

/** Whether anything after the start of an authority can be the end of user info. */
function holdsAuthorityThenEnd(text: string): boolean {
  const authority = text.search(AUTHORITY_PATTERN)
  return authority >= 0 && endsUserInfo(text.slice(authority))
}

/** Whether text shows an address that no parser accepts, as one cut off in its password. */
function showsOpenPassword(text: string): boolean {
  return readsAs(text, holdsBrokenAuthority)
}

/**
 * Whether no parser accepts the host and port of an address in `text`. That is how a
 * password reads that was cut off, or that holds a `/`, `?` or `#` of its own.
 */
function holdsBrokenAuthority(text: string): boolean {
  return brokenAuthority(text) >= 0
}

/**
 * Where the first address starts whose host and port no parser accepts, or -1. A web
 * address needs no slashes, so in `@ws:@ws:…` each scheme starts one with the same
 * host at the end. That host is parsed once: a parse is slow, and tool input can hold
 * a million of them.
 */
function brokenAuthority(text: string): number {
  if (!text.includes(':')) {
    return -1
  }
  const schemes = new RegExp(SCHEME_PATTERN)
  // Where the fields of an absolute address start. A parser splits those at each `&`. The `:`
  // in `/2026/12:00?u=` starts no address.
  const firstField = text.search(/[?#]/)
  const fields = firstField >= 0 && addressStart(text.slice(0, firstField), /(?!)/) >= 0 ? firstField : -1
  const webDelimiter = /[\\/?#\s]|$/g
  let webEnd = -1
  let webAt = -1
  let isAccepted = false
  for (let scheme = schemes.exec(text); scheme; scheme = schemes.exec(text)) {
    const start = schemes.lastIndex
    // `sftp:`, `git+https:` and `my-https:` end in the name of a web scheme.
    // `${HOST:-https://…}` does not, because a scheme starts with a letter.
    const isSpecial =
      /^(?:http|ws|ftp)/i.test(scheme[0]) && schemeStart(text, scheme.index + scheme[0].indexOf(':')) === scheme.index
    if (isSpecial && start > webEnd) {
      webDelimiter.lastIndex = start
      webEnd = webDelimiter.exec(text)?.index ?? text.length
      webAt = start + text.slice(start, webEnd).lastIndexOf('@')
      isAccepted = false
    }
    const hasUserInfo = isSpecial && webAt >= start
    if (hasUserInfo && isAccepted) {
      continue
    }
    const rest = text.slice(start, start + MAX_AUTHORITY_LENGTH)
    // Only a web address can use a backslash for a slash. `\\/` is a slash in JSON.
    const host = rest.split(isSpecial || scheme[0].endsWith('\\') ? /[\\/?#\s]/ : /[/?#\s]|\\\//, 1)[0]
    // At the end, punctuation can be the end of the sentence.
    const authority =
      host.length === rest.length && !host.startsWith('[') ? splitTrailingPunctuation(host).address : host
    if (authority === '') {
      // `https://#token`: the token starts with a delimiter.
      if (isSpecial && /^[?#]/.test(rest)) {
        return scheme.index
      }
      continue
    }
    // No address has a `:` and then no port, so a delimiter there starts a password. `://` is
    // the next address, `:#{` and `:\\d` are code, and a last `\\` belongs to a quote.
    const afterHost = rest.slice(host.length)
    const hasEmptyPort =
      host.endsWith(':') && afterHost !== '' && !/^(?:#\{|\\*\/\\*\/|\\+(?:[a-z]|$))/i.test(afterHost)
    if (hasEmptyPort || host.length === MAX_AUTHORITY_LENGTH) {
      return scheme.index
    }
    // `https://a.test/?u=https://h.test:80&page=2`. Anywhere else, what follows a port is
    // the rest of a password, as in `https://user:12&pass`.
    const port = PORT_PATTERN.exec(authority)
    const isPort = port !== null && fields >= 0 && scheme.index > fields && text[scheme.index - 1] === '='
    // The other patterns read a backslash as the end of the host. A password can hold one.
    if (/\\.*@/.test(authority)) {
      return scheme.index
    }
    // A host with escapes is valid after an app's own scheme only.
    const address = (isSpecial ? 'https://' : 'app://') + (isPort ? port[0] : authority)
    if (!acceptedHosts.has(address)) {
      try {
        new URL(address)
      } catch {
        return scheme.index
      }
      acceptedHosts.add(address)
    }
    isAccepted = hasUserInfo && !isPort
  }
  return -1
}

/**
 * The start of the scheme that ends at `colon`, or -1. Read backwards: a pattern would
 * try one at every position, which takes seconds on a long base64 `data:` URI.
 */
function schemeStart(text: string, colon: number): number {
  const earliest = Math.max(0, colon - MAX_SCHEME_LENGTH)
  let start = -1
  for (let index = colon - 1; index >= earliest && /[a-z0-9+.-]/i.test(text[index]); index--) {
    if (/[a-z]/i.test(text[index])) {
      start = index
    }
  }
  return start
}

/** Where the first address in `text` starts, or -1: at a scheme, or where `relative` matches. */
function addressStart(text: string, relative: RegExp): number {
  const found = text.search(relative)
  for (let colon = text.indexOf(':'); colon >= 0; colon = text.indexOf(':', colon + 1)) {
    if (found >= 0 && found < colon) {
      break
    }
    const start = /[^\s<>"]/.test(text.charAt(colon + 1)) ? schemeStart(text, colon) : -1
    if (start >= 0) {
      return start
    }
  }
  return found
}

function opensUrl(text: string): boolean {
  return addressStart(text, URL_START_PATTERN) >= 0
}

/**
 * Whether `test` holds for an address in `text`, as it is written: at the first scheme, at each
 * `scheme://`, and at a scheme that opens a query, a fragment or a value. Each runs to the next one, or
 * to the next `&` when it is in the value of a field of the first one. `url` is undefined when a
 * parser refuses the address, as it does `https://user:12&pass` and `https://#token`.
 */
function someAddress(text: string, test: (url: URL | undefined, address: string) => boolean): boolean {
  const first = addressStart(text, /(?!)/)
  if (first < 0) {
    return false
  }
  const holds = (start: number, end: number, isValue: boolean): boolean => {
    const written = isValue ? text.slice(start, end).split('&', 1)[0] : text.slice(start, end)
    const { address } = splitTrailingPunctuation(written)
    // A scheme alone holds nothing, as in `URL:https://…`. The `]` of `https://[::1]` is part of its host.
    return !/^[^:]*:?(?:\/\/)?$/.test(address) && test(parseUrl(address) ?? parseUrl(written), address)
  }
  const starts = /[?#&;=]|:\/\//g
  starts.lastIndex = first
  let start = first
  let isValue = false
  let mark = ''
  for (let match = starts.exec(text); match; match = starts.exec(text)) {
    const isMark = match[0] !== '://'
    if (isMark && (mark !== '' || /[?#]/.test(match[0]))) {
      mark = match[0]
    }
    const next = isMark ? match.index + 1 : schemeStart(text, match.index)
    const isOpening = !isMark || (/[?#=]/.test(mark) && /^[a-z][a-z0-9+.-]{0,63}:/i.test(text.slice(next, next + 65)))
    if (isOpening && next > start) {
      if (holds(start, next, isValue)) {
        return true
      }
      start = next
      isValue = mark === '='
    }
  }
  return holds(start, text.length, isValue)
}

/** Whether a parser refuses an address in `text`. */
function refusesAddress(text: string): boolean {
  return someAddress(text, (url) => !url)
}

function parseUrl(text: string): URL | undefined {
  try {
    return new URL(text)
  } catch {
    return undefined
  }
}

/** Whether no parser accepts an address with a scheme in `text`, as one cut off in its user info often is. */
function holdsBrokenAddress(text: string): boolean {
  const start = addressStart(text, RELATIVE_PATTERN)
  const address = text.slice(Math.max(start, 0)).split(/[\s<>"]/, 1)[0]
  // `Net::HTTP::Get` is code.
  if (start < 0 || address.startsWith('//') || /^[^:]*::/.test(address)) {
    return false
  }
  try {
    // Only whether it parses counts. What it parses to is never used.
    return !new URL(address)
  } catch {
    return true
  }
}

/**
 * Whether text with an address in it is more than a plain one: scheme, host and path.
 * The rest is dropped whole, never parsed: decoding made its delimiters ambiguous, so
 * a second parse of `password=pre%26secret` would publish the part it got wrong.
 * posthog-python and posthog-go share this rule for a query or fragment value.
 */
function holdsMoreThanAddress(text: string, holdsAddress: (text: string) => boolean): boolean {
  return readsAs(
    text,
    (layer) => holdsAddress(layer) && (NOT_PLAIN_PATTERN.test(layer) || PASSWORD_PATTERN.test(layer))
  )
}

/** Whether a query or fragment field has to lose its value; `piece` is the field as written. */
function dropsFieldValue(key: string, value: string, piece: string): boolean {
  return (
    readsAs(key, shouldRedactQueryKey) ||
    readsAs(value, namesCredential) ||
    readsAs(value, holdsAuthorityThenEnd) ||
    holdsBrokenAddress(value) ||
    holdsMoreThanAddress(value, opensUrl) ||
    // Decoding can hide a password that was cut off: `https://user:%2Fpass`.
    showsOpenPassword(piece)
  )
}

/** Whether a field's name holds a credential itself, or an address whose user info can go on into the value. */
function dropsFieldKey(key: string, piece: string): boolean {
  const separator = piece.indexOf('=')
  return (
    hidesCredential(piece.slice(0, separator < 0 ? undefined : separator)) ||
    readsAs(key, holdsAuthorityThenEnd) ||
    holdsBrokenAddress(key) ||
    (separator >= 0 &&
      readsAs(piece.slice(0, separator), (layer) => AUTHORITY_PATTERN.test(layer)) &&
      readsAs(withoutMaskedValues(piece.slice(separator)), endsUserInfo))
  )
}

/**
 * Redacts the credentials in one `&`-separated field list — a query string or a
 * fragment. `serialized` is only meaningful when `changed` is true, so an untouched
 * part keeps its original encoding instead of being re-serialized.
 * `lastFieldSensitive` says whether whatever follows the list could be more of a
 * credential, which is what decides both the fragment tail and restored prose
 * punctuation; see {@link maskAddress}.
 */
function sanitizeUrlFields(
  fields: string,
  keepBareKeys = false
): { changed: boolean; lastFieldSensitive: boolean; serialized: string } {
  const sanitized = new URLSearchParams()
  let changed = false
  let lastFieldSensitive = false
  // Parsing drops only the empty pieces, so these line up with the parsed fields.
  const pieces = fields.split('&').filter((piece) => piece !== '')
  let index = 0
  // Parsing decodes each field, which can turn an encoded PostHog token
  // (`%70hx_...`) into a plain one, so tokens are redacted again after decoding.
  // The parser eats one leading `?`; without one of our own it would eat the text's.
  for (const [decodedKey, decodedValue] of new URLSearchParams(`?${fields}`)) {
    const piece = pieces[index++]
    // `session?.token` is code. A field without `=` has no value to redact.
    const isBareKey = keepBareKeys && !piece.includes('=')
    const key = redactCredentials(decodedKey)
    const value = redactCredentials(decodedValue)
    changed ||= key !== decodedKey || value !== decodedValue
    const dropsKey = dropsFieldKey(key, piece)
    const sanitizedKey = dropsKey ? REDACTED_VALUE : key
    const sanitizedValue = !isBareKey && (dropsKey || dropsFieldValue(key, value, piece)) ? REDACTED_VALUE : value
    // `changed` is compared, not inferred from the key: the PostHog-token pass
    // runs first, so a value can already read `[redacted]`, and calling that a
    // change would re-serialize the field only to percent-encode it.
    const rewritten = sanitizedKey !== key || sanitizedValue !== value
    changed ||= rewritten
    // Sensitivity is the separate question — whether what follows this field
    // could be more of a credential — and an already-redacted value is still a
    // credential's field.
    lastFieldSensitive = rewritten || (!isBareKey && readsAs(key, shouldRedactQueryKey))
    sanitized.append(sanitizedKey, sanitizedValue)
  }
  return { changed, lastFieldSensitive, serialized: sanitized.toString() }
}

/**
 * Splits the prose punctuation that follows a URL in a sentence off the end of a
 * match, so it is not parsed as part of the address and can be re-appended
 * verbatim to whatever the sanitizer returns.
 *
 * Walked back character by character rather than matched with a `$`-anchored
 * pattern: a captured URI is attacker-influenceable, and on a long punctuation
 * run that does not end the match a backtracking pattern is quadratic.
 */
function splitTrailingPunctuation(value: string): { address: string; suffix: string } {
  let end = value.length
  while (end > 0 && URL_TRAILING_PUNCTUATION.includes(value[end - 1])) {
    end--
  }
  return { address: value.slice(0, end), suffix: value.slice(end) }
}

/**
 * Sanitizes a fragment, split at its first `?`.
 *
 * Nothing is assumed about either part. Shape alone cannot tell a router's route
 * from a field list — `#/docs/id=1?token=…` puts an `=` in the route, and
 * `#/token=…&next=https://x/?page=1` puts a `/` and a `?` in a field list — so
 * each part is read as fields when it holds an `=` and as text otherwise.
 *
 * A `?` inside a credential looks exactly like the one between a route and its
 * fields. So when the first part ends in a credential's field, everything after
 * that `?` may be the rest of its value — `#password=prefix?rest` — and goes whole.
 */
function sanitizeFragment(fragment: string): { value: string; lastFieldSensitive: boolean } {
  const separator = fragment.indexOf('?')
  if (separator < 0) {
    return sanitizeFragmentPart(fragment)
  }
  const head = sanitizeFragmentPart(fragment.slice(0, separator))
  const rest = fragment.slice(separator + 1)
  const tail = head.lastFieldSensitive
    ? { value: rest === '' ? '' : REDACTED_VALUE, lastFieldSensitive: true }
    : sanitizeFragmentPart(rest)
  return { value: `${head.value}?${tail.value}`, lastFieldSensitive: tail.lastFieldSensitive }
}

/** One fragment part, and whether its last field was rewritten. */
function sanitizeFragmentPart(part: string): { value: string; lastFieldSensitive: boolean } {
  if (part.includes('=')) {
    const fields = sanitizeUrlFields(part)
    // Verbatim unless something was actually rewritten: only the part that changed
    // should change encoding.
    return { value: fields.changed ? fields.serialized : part, lastFieldSensitive: fields.lastFieldSensitive }
  }
  // `#{A::B},#{C::D}` is code, and `###` a heading, so only a `//` makes text an address here.
  const drops = hidesCredential(part) || holdsMoreThanAddress(part, (text) => /\/\/[^/?#]/.test(text))
  return { value: drops ? REDACTED_VALUE : part, lastFieldSensitive: false }
}

/** What `new URL()` needs in front of a relative reference, to be cut off again. */
function missingOrigin(address: string): string {
  if (address.startsWith('//')) {
    return 'https:'
  }
  return address.startsWith('?') || address.startsWith('#') ? 'https://relative/' : ''
}

/**
 * Whether a long match is addresses run together (`https://a.test/x,https://b.test/y,…`)
 * with nothing that could be a credential. They are not masked one by one, so any `@`
 * counts.
 */
function isPlainRun(value: string): boolean {
  const isRun = value.indexOf('://', value.indexOf('//') + 2) >= 0
  return isRun && !/[?#]/.test(value) && !readsAs(value, holdsAuthorityThenEnd)
}

/**
 * Masks the credentials in an address: its user info, and the values of
 * credential-named fields. A path that shows one goes whole. Undefined when the
 * address cannot be read, so it has to go as a whole.
 */
function maskAddress(value: string, stripPunctuation: boolean): string | undefined {
  // The length bound caps the work an attacker-shaped address can force, so it
  // only applies to a match that has an authority. A long authority-less match
  // is usually a data URI; it is parsed like any other, which is linear in
  // `new URL()` and still capped by the field bound below, and comes back
  // byte-for-byte when it holds nothing to redact.
  if (value.length > MAX_URL_LENGTH && URL_AUTHORITY_PATTERN.test(value)) {
    return isPlainRun(value) ? value : undefined
  }

  const { address, suffix } = stripPunctuation ? splitTrailingPunctuation(value) : { address: value, suffix: '' }
  const origin = missingOrigin(address)
  let url: URL
  try {
    url = new URL(origin + address)
  } catch {
    // Code often looks like a relative address: `//go:build`, `${name//[[:space:]]/}`. It
    // stays unless it shows a credential.
    const isCode = origin !== '' || !address.includes(':')
    return isCode && !readsAs(address, namesCredential) ? value : undefined
  }

  const query = url.search.slice(1)
  if (exceedsUrlFieldLimit(query) || exceedsUrlFieldLimit(url.hash)) {
    return undefined
  }

  // Read from the text, because the parser resolves `..` and forgets what it removed.
  const path = address.split(/[?#]/, 1)[0].replace(URL_ORIGIN_PATTERN, '')
  if (readsAs(path, holdsBrokenAuthority) || holdsBrokenAddress(path)) {
    // The `?` or `#` that ended the path can be a part of the password in it.
    return undefined
  }
  const dropsPath = hidesCredential(path)
  // A path without a leading `/` cannot be rewritten on its own.
  if (dropsPath && !url.pathname.startsWith('/')) {
    return undefined
  }

  let changed = false
  if (dropsPath) {
    url.pathname = REDACTED_VALUE
    changed = true
  }
  if (url.username || url.password) {
    url.username = REDACTED_VALUE
    url.password = ''
    changed = true
  }
  const fields = sanitizeUrlFields(query, true)
  if (fields.changed) {
    url.search = fields.serialized
    changed = true
  }
  const fragment = sanitizeFragment(url.hash.slice(1))
  if (fragment.value !== url.hash.slice(1)) {
    url.hash = fragment.value
    changed = true
  }

  // The punctuation split off the end may be the tail of the very credential
  // just replaced (`?password=fakepass!!!`) rather than the sentence's. When the
  // last field of the URL's trailing part is a credential's the punctuation goes
  // with it; losing a comma from the surrounding prose is the accepted cost of
  // not shipping `!!!`.
  const keepsSuffix = !dropsPath && !(url.hash === '' ? fields : fragment).lastFieldSensitive
  // Serializing writes the host decoded, which can expose an encoded PostHog token.
  return (changed ? redactCredentials(url.toString().slice(origin.length)) : address) + (keepsSuffix ? suffix : '')
}

function holdsOwnUserInfo({ username, password }: URL): boolean {
  return username + password !== '' && username + password !== '%5Bredacted%5D'
}

/**
 * Whether a masked word is safe to capture. Masking depends on where the parser
 * thinks an address and its fields start and end, and a password can hold any of
 * those delimiters. So the result is read as a whole: it may show no credential, and
 * when a nested address had user info, no `@` may be left that could be the end of it.
 */
function isSafe(masked: string, word: string): boolean {
  // A refused address without a delimiter lies in one field, so masking that field covers it.
  if (
    (masked !== word && someAddress(word, (url, address) => !url && /[&?#]/.test(address))) ||
    someAddress(masked.split(REDACTED_VALUE).join('x'), (url) => !url || holdsOwnUserInfo(url)) ||
    showsCredential(masked)
  ) {
    return false
  }
  // A password that holds a delimiter, or was cut off: what follows may be more of it.
  // A PostHog token can be part of a host.
  if (readsAs(masked.split(REDACTED_VALUE).join('x'), holdsBrokenAuthority) || readsAs(word, cutsBrokenAuthority)) {
    return false
  }
  // Masking a field can take the `@` along, and leave the start of the password as its name.
  const nested = withoutOwnUserInfo(word)
  if (readsAs(nested, cutsDatabasePassword) || readsAs(nested, (text) => SPLIT_USER_INFO_PATTERN.test(text))) {
    return false
  }
  return !readsAs(nested, holdsUserInfo) || !readsAs(masked.replace(MASKED_PATTERN, '$1'), endsUserInfo)
}

/** Whether a parser takes part of an address it does not accept for a field or a fragment. */
function cutsBrokenAuthority(text: string): boolean {
  const start = brokenAuthority(text)
  return start >= 0 && /[?#&]/.test(text.slice(start))
}

/** Whether a parser ends the host of a database's address before the `@` that ends its password. */
function cutsDatabasePassword(text: string): boolean {
  const database = DATABASE_PATTERN.exec(text)
  return database !== null && text.includes('@', database.index + database[0].length)
}

/** `text` without the user info of its first address, which the parser finds and masks. */
function withoutOwnUserInfo(text: string): string {
  const start = text.split(/[?#]/, 1)[0].indexOf('//') + 2
  if (start < 2) {
    return text
  }
  const authority = text.slice(start).split(/[\\/?#]/, 1)[0]
  return text.slice(0, start) + text.slice(start + authority.lastIndexOf('@') + 1)
}

/** Whether a parser accepts an address up to its fields. It does not when a password holds the `?` or `#`. */
function isAddress(head: string): boolean {
  try {
    return !!new URL(missingOrigin(head) + head)
  } catch {
    return false
  }
}

/** A word without the part that shows a credential: its fields when the rest is clean, or all of it. */
function dropCredential(word: string, start: number, isText: boolean): string {
  const fields = word.slice(start).search(/[?#]/)
  const head = word.slice(0, fields < 0 ? start : start + fields + 1)
  // Without an `@` behind it, a password that starts like `6),` reads as a port in prose.
  const judged = `${head}@`
  if (
    fields >= 0 &&
    isAddress(head.slice(start)) &&
    !refusesAddress(head) &&
    !hidesCredential(judged) &&
    !readsAs(head, (text) => DATABASE_PATTERN.test(text)) &&
    !readsAs(judged, holdsBrokenAuthority)
  ) {
    return head + REDACTED_VALUE
  }
  const prefix = word.slice(0, start)
  // After a `=`, the punctuation may be the end of a credential's value.
  const suffix = isText || word.includes('=') ? '' : splitTrailingPunctuation(word.slice(start)).suffix
  const isClean = !hidesCredential(prefix) && !refusesAddress(prefix) && !/%|\\(?:u|$)/.test(prefix)
  return (isClean ? prefix : '') + REDACTED_VALUE + suffix
}

/**
 * Where the first address of a word starts, or -1. A prose word can stand right in
 * front of one (`Failed URL:https://…`, `a:b:https://…`) and read as its scheme.
 */
function findAddress(word: string): number {
  const found = addressStart(word, URL_START_PATTERN)
  const slashes = word.indexOf('//')
  if (found < 0 || slashes <= found || !/^[^?#%@]*$/.test(word.slice(found, slashes))) {
    return found
  }
  const start = word[slashes - 1] === ':' ? schemeStart(word, slashes - 1) : -1
  return start < 0 ? found : start
}

/** Sanitizes a word, one run of characters a URL can contain. `isText` when the word is all of the text. */
function sanitizeWord(word: string, isText: boolean): string {
  const start = findAddress(word)
  // An encoded address can hold a literal `:` or `?` that reads as the start of one, so
  // escapes in front of an address are read with the rest of the word.
  if (start < 0 || word.slice(0, start).includes('%')) {
    if (hidesCredential(word)) {
      return REDACTED_VALUE
    }
    if (start < 0) {
      return word
    }
  }
  // A match that IS the whole text is an address rather than prose — a captured
  // `$mcp_resource_name`, a `params.uri` — so nothing is split off its end: a
  // trailing `!` there belongs to the URL.
  const masked = maskAddress(word.slice(start), !isText || start > 0)
  const prefix = word.slice(0, start)
  const result = masked === undefined ? undefined : prefix + masked
  return result !== undefined && isSafe(result, word) ? result : dropCredential(word, start, isText)
}

/**
 * Sanitizes a word with backslashes. Tools often return JSON as text, and a parser
 * reads `\\/` and `\\u0026` as part of the address. Without the escapes the JSON means
 * the same, so what changes stays without them, and what does not keeps its bytes.
 */
function sanitizeEscapedWord(word: string, isText: boolean): string {
  // A backslash at the end belongs to the quote after it.
  let end = word.length
  while (end > 0 && word[end - 1] === '\\') {
    end--
  }
  const unescaped = word.slice(0, end).replace(JSON_DELIMITER_PATTERN, decodeJsonEscape)
  // A pattern in code, such as `/^https:\\/\\/x\\.test/`, has the same escapes and no credential.
  // Fields can also hold an address that was cut off before its `@`.
  const fields = unescaped.search(/[?#]/)
  const hasCredential =
    showsCredential(unescaped) ||
    readsAs(unescaped, endsUserInfo) ||
    (fields >= 0 && (readsAs(unescaped, namesCredential) || showsOpenPassword(unescaped.slice(fields))))
  // After a `://` as written, the text does not escape its slashes: what has a backslash
  // before the `@`, or after a `:`, is a password, and `12\\/pass` without it reads as a
  // port and a path. A port at the end of a line is followed by `\\n`.
  const isPassword =
    /:\/\/[^/?#\s]*\\/.test(word.slice(0, word.lastIndexOf('@') + 1)) ||
    /:\/\/[^/?#\s:]*:(?!\d{1,5}\\[nrt])[^/?#\s]*\\/.test(word.slice(0, end))
  if (!hasCredential || isPassword) {
    return sanitizeWord(word, isText)
  }
  const sanitized = sanitizeWord(unescaped, isText)
  if (sanitized === unescaped) {
    return word
  }
  // `app:a\\u0040b\\/@host` reads as a host `b` once the escapes are gone.
  const isRefused = unescaped.indexOf('@') !== unescaped.lastIndexOf('@') && refusesAddress(word.slice(0, end))
  return (isRefused ? REDACTED_VALUE : sanitized) + word.slice(end)
}

/**
 * Runs `sanitize` with one limit on URL work for every string in it, as an event can
 * hold hundreds. Inside another call it gets one of `parts` equal parts of what is left
 * there, so that one long value cannot use up what the values after it need. Only for
 * synchronous work: the limit ends when `sanitize` returns.
 *
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export function withSharedUrlWork<T>(sanitize: () => T, parts = 1): T {
  const outer = sharedWork
  const share = outer ? Math.max(outer.left, 0) / Math.max(parts, 1) : MAX_URL_WORK
  const work = { left: share }
  sharedWork = work
  try {
    return sanitize()
  } finally {
    sharedWork = outer
    if (outer) {
      outer.left -= share - Math.max(work.left, 0)
    }
  }
}

/**
 * What a word costs: its length, and what each word costs. A long `data:` URI is only
 * scanned. With a `?` or `#` it is not, because a parser adds escapes to what follows.
 */
function urlWork(word: string): number {
  const isScanned = word.length > MAX_URL_LENGTH && !/[?#%\\]/.test(word) && word.indexOf(':') === word.lastIndexOf(':')
  return 16 + (isScanned ? word.length / 32 : word.length)
}

/** Sanitizes every URL in `text`, one word at a time. A URL never crosses the end of a word. */
function redactUrls(text: string, work: { left: number }): string {
  try {
    return text.replace(WORD_PATTERN, (word) => {
      if (!/[:%\\]|\/\//.test(word) && !(word.includes('=') && /[?#]/.test(word))) {
        return word
      }
      work.left -= urlWork(word)
      if (work.left < 0) {
        return REDACTED_VALUE
      }
      const isText = word.length === text.length
      return word.includes('\\') ? sanitizeEscapedWord(word, isText) : sanitizeWord(word, isText)
    })
  } finally {
    acceptedHosts.clear()
  }
}

/** Whether a string is large enough, and shaped enough like base64, to be a blob. */
function isBinaryBlob(value: string): boolean {
  return (
    value.length >= SIZE_GATE &&
    (BASE64_PATTERN.test(value) ||
      isBase64DataUrl(value) ||
      (BASE64URL_SPECIFIC_CHAR_PATTERN.test(value) && BASE64URL_PATTERN.test(value)))
  )
}

/** Replaces PostHog API keys wherever they appear in a string. */
function redactCredentials(value: string): string {
  return value.replace(POSTHOG_TOKEN_PATTERN, REDACTED_VALUE)
}

/**
 * Runs `redact` over only the head of `value` that truncation can keep, so a
 * multi-megabyte tool result costs about the same as the part captured. The head
 * ends where no URL crosses it, because a URL is redacted or kept on the whole
 * address. Redaction shrinks text, so a head that ends up too short to cover
 * truncation's cut falls back to the whole string. Either way the kept part
 * reads exactly as if the whole string were redacted.
 */
function redactCapturedHead(
  value: string,
  redact: (value: string, work: { left: number }) => string,
  options: TextSanitizationOptions
): string {
  const work = sharedWork ?? { left: MAX_URL_WORK }
  const { left } = work
  const scannedHeadLength = 4 * options.maxStringLength
  if (value.length > scannedHeadLength) {
    const head = redact(value.slice(0, headLength(value, scannedHeadLength)), work)
    // Twice what truncation keeps, so a match split where the head was cut sits
    // past the part truncation keeps.
    if (head.length >= 2 * options.maxStringLength) {
      return head + options.truncationSuffix
    }
  }
  work.left = left
  return redact(value, work)
}

/** The scanned head, shortened to end just after the last character that ends a URL. */
function headLength(value: string, scannedHeadLength: number): number {
  let end = scannedHeadLength
  while (end > 0 && !URL_END_PATTERN.test(value[end - 1])) {
    end--
  }
  return end
}

function redactSecrets(value: string, options: TextSanitizationOptions): string {
  const redacted = redactCredentials(value)
  return options.redactSecrets ? options.redactSecrets(redacted) : redacted
}

function sanitizeString(value: string, options: TextSanitizationOptions): string {
  return isBinaryBlob(value)
    ? BINARY_REDACTED_VALUE
    : redactCapturedHead(value, (head, work) => redactUrls(redactSecrets(head, options), work), options)
}

/**
 * Sanitizes agent-narrated free text (`$mcp_intent`, the `send_feedback`
 * fields): structured PII on top of the passes every captured string gets.
 *
 * Every step of the order is load-bearing. The binary gate reads the value as it
 * arrived, because splicing `[redacted]` into a blob — a Luhn-valid run inside
 * base64 is enough — stops it looking like base64 and would ship it whole.
 * Credentials go before PII, because a PII pattern can cut a token in half (a
 * phone-shaped run inside one) and leave the halves behind. PII goes before the
 * URL pass, because the URL rewrite percent-encodes the `@` that the email
 * pattern anchors on.
 */
export function sanitizeFreeText(value: string, options: TextSanitizationOptions): string {
  if (isBinaryBlob(value)) {
    return BINARY_REDACTED_VALUE
  }
  return redactCapturedHead(value, (head, work) => redactUrls(redactPii(redactSecrets(head, options)), work), options)
}

function passesLuhn(digits: string): boolean {
  let sum = 0
  let double = false
  for (let index = digits.length - 1; index >= 0; index--) {
    let digit = digits.charCodeAt(index) - 48
    if (digit < 0 || digit > 9) {
      return false
    }
    if (double) {
      digit *= 2
      if (digit > 9) {
        digit -= 9
      }
    }
    sum += digit
    double = !double
  }
  return sum % 10 === 0
}

function isDigitAt(text: string, index: number): boolean {
  const code = text.charCodeAt(index)
  return code >= 48 && code <= 57
}

function isWordAt(text: string, index: number): boolean {
  const code = text.charCodeAt(index)
  return isDigitAt(text, index) || code === 95 || (code >= 65 && code <= 90) || (code >= 97 && code <= 122)
}

function digitsEnd(text: string, index: number): number {
  let end = index
  while (isDigitAt(text, end)) {
    end++
  }
  return end
}

/**
 * Where the next card candidate at or after `from` starts and ends: a run of 13
 * or more digits in whole groups joined by one space, dot, dash, or slash, with
 * no word character on either side. The run only marks the numeric region;
 * {@link redactCardInMatch} finds the cards in it.
 *
 * A loop rather than a pattern: a backtracking pattern over a megabyte-long run
 * of digit groups overflows the stack, and the throw drops the event.
 */
function findCardCandidate(text: string, from: number): [start: number, end: number] | null {
  for (let start = from; start < text.length; start++) {
    if (!isDigitAt(text, start) || isWordAt(text, start - 1)) {
      continue
    }
    let digits = 0
    let end = -1
    let groupStart = start
    for (;;) {
      const groupEnd = digitsEnd(text, groupStart)
      digits += groupEnd - groupStart
      if (digits >= 13 && !isWordAt(text, groupEnd)) {
        end = groupEnd
      }
      groupStart = groupEnd + 1
      if (!CARD_SEPARATORS.includes(text.charAt(groupEnd)) || !isDigitAt(text, groupStart)) {
        break
      }
    }
    if (end >= 0) {
      return [start, end]
    }
    start = groupStart - 1
  }
  return null
}

// A card candidate can span more than one card plus adjacent fields (e.g. an
// expiry, or a second card). This redacts every card in it: scanning
// left-to-right over the whole separator-delimited digit groups, at each start it
// takes the longest run whose joined digits are 13–19 long and pass Luhn, redacts
// just that span, and resumes after it; a group that begins no valid run is kept
// and skipped. Checking group-aligned runs rather than arbitrary digit windows
// keeps the false-positive rate at Luhn's own ~1-in-10, instead of letting a
// chance-valid sub-window of an ordinary long ID trigger redaction.
function redactCardInMatch(match: string): string {
  const groups: { digits: string; start: number; end: number }[] = []
  for (let m = DIGIT_GROUP_PATTERN.exec(match); m !== null; m = DIGIT_GROUP_PATTERN.exec(match)) {
    groups.push({ digits: m[0], start: m.index, end: m.index + m[0].length })
  }
  let output = ''
  let cursor = 0
  let first = 0
  while (first < groups.length) {
    let digits = ''
    let matchedLast = -1
    for (let last = first; last < groups.length; last++) {
      digits += groups[last].digits
      if (digits.length > 19) {
        break
      }
      if (digits.length >= 13 && passesLuhn(digits)) {
        matchedLast = last
      }
    }
    if (matchedLast >= 0) {
      output += match.slice(cursor, groups[first].start) + REDACTED_VALUE
      cursor = groups[matchedLast].end
      first = matchedLast + 1
    } else {
      first++
    }
  }
  return output + match.slice(cursor)
}

function redactCards(text: string): string {
  let output = ''
  let cursor = 0
  for (let run = findCardCandidate(text, 0); run !== null; run = findCardCandidate(text, run[1])) {
    output += text.slice(cursor, run[0]) + redactCardInMatch(text.slice(run[0], run[1]))
    cursor = run[1]
  }
  return output + text.slice(cursor)
}

/**
 * Redacts structured personal identifiers (emails, IP addresses, credit-card
 * numbers, US SSNs, and phone numbers) from a free-text string. Intended for the
 * agent-narrated `$mcp_intent` value only — not for structured tool parameters or
 * responses, where the same shapes are often legitimate data. Horizontal Unicode
 * spaces are first normalized to an ASCII space so copy-pasted identifiers still
 * match. Returns a new string; leaves the input's identifiers untouched when
 * nothing matches.
 */
export function redactPii(value: string): string {
  let result = value.replace(UNICODE_SPACE_PATTERN, ' ')
  result = result.replace(EMAIL_PATTERN, REDACTED_VALUE)
  result = result.replace(IPV4_PATTERN, REDACTED_VALUE)
  result = result.replace(IPV6_PATTERN, `$1${REDACTED_VALUE}`)
  result = redactCards(result)
  result = result.replace(US_SSN_PATTERN, REDACTED_VALUE)
  result = result.replace(PHONE_NANP_PATTERN, `$1${REDACTED_VALUE}`)
  result = result.replace(PHONE_INTL_PATTERN, `$1${REDACTED_VALUE}`)
  return result
}

export function sanitizeCapturedValue(value: unknown, options: TextSanitizationOptions): unknown {
  return sanitizeValueWith(value, {
    text: (stringValue) => sanitizeString(stringValue, options),
    readsKeysAndNumbers: false,
  })
}

/**
 * {@link sanitizeCapturedValue} with the intent-grade string pass
 * ({@link sanitizeFreeText}) on every string leaf, so nested agent-narrated
 * values get structured-PII redaction in the load-bearing order too. Keys and
 * numbers are read as free text as well, since a value sent as JSON text carries
 * them: a number that holds an identifier becomes `[redacted]`, so the text
 * stays valid JSON.
 */
export function sanitizeFreeTextValue(value: unknown, options: TextSanitizationOptions): unknown {
  return sanitizeValueWith(value, {
    text: (stringValue) => sanitizeFreeText(stringValue, options),
    readsKeysAndNumbers: true,
  })
}

interface ValueSanitizer {
  text: (value: string) => string
  readsKeysAndNumbers: boolean
}

function sanitizeValueWith(value: unknown, sanitizer: ValueSanitizer): unknown {
  if (value == null) {
    return value
  }

  if (typeof value === 'string') {
    return sanitizer.text(value)
  }

  if (typeof value === 'number' && sanitizer.readsKeysAndNumbers) {
    const text = String(value)
    return sanitizer.text(text) === text ? value : REDACTED_VALUE
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValueWith(item, sanitizer))
  }

  if (value instanceof Date) {
    return value
  }

  if (typeof value !== 'object') {
    return value
  }

  const result: JsonRecord = {}
  for (const [key, nestedValue] of Object.entries(value)) {
    const capturedKey = sanitizer.readsKeysAndNumbers ? sanitizer.text(key) : key
    result[capturedKey] = shouldRedactKey(key) ? REDACTED_VALUE : sanitizeValueWith(nestedValue, sanitizer)
  }
  return result
}
