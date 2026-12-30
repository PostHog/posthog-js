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
const ADDRESS_PATTERN = /[a-z][a-z0-9+.-]{0,63}:[^\s<>"]+|\/\/[^\s<>"/?#][^\s<>"]*/i
const URL_PATTERN = /* @__PURE__ */ (() => new RegExp(`${ADDRESS_PATTERN.source}|[?#][^\\s<>"]+`, 'i'))()
/** A run of characters a URL can contain. A URL match always runs to the end of its word. */
const WORD_PATTERN = /[^\s<>"]+/g
// A character no URL match can contain, so a cut just after one splits no URL.
const URL_END_PATTERN = /[\s<>"]/
/** Does this address open with an authority? */
const URL_AUTHORITY_PATTERN = /^(?:[a-z][a-z0-9+.-]{0,63}:)?\/\//i
/** The scheme and authority of an address, either of which may be missing. */
const URL_ORIGIN_PATTERN = /^(?:[a-z][a-z0-9+.-]*:)?(?:\/\/[^/\\]*)?/i
const MAX_SCHEME_LENGTH = 64
/** Where an authority can start: at its `//`, or at a scheme that a parser reads one after without `//`. */
const AUTHORITY_SEARCH = /\/\/|(?:https?|wss?|ftp):(?!\/\/)/gi
/** The field separators. `?` and `#` are structural only as delimiters — see {@link readStructure}. */
const URL_FIELD_CHARACTERS = '=&'
/**
 * Where user info shows: at its `@`, or at a `:` in an authority that no port
 * follows, unless the host is an IPv6 address. The personal data pass can read the end of a password as an email
 * (`//user:long-pass@host.com`), so its marker counts as the `@` it replaced. The
 * marker's `]` may be split off as trailing punctuation.
 */
// Each try stops at the next scheme, which is a start of its own, so a long run of
// schemes stays linear, and a lazy repeat keeps a long string off the stack.
// `Net::HTTP::Post` is code, so `http::` is no scheme.
const PASSWORD_PATTERN =
  /(?:\/\/|(?:https?|wss?|ftp):(?!:)[\\/]?)(?!\[[\da-f:.]+\](?::\d*)?(?:[\\/\s]|$))(?:(?!(?:https?|wss?|ftp):)[^\\/\s])*?(?:https?|wss?|ftp)?:(?!\d*(?:[\\/\s]|$)|\d+%(?:25)*(?:2f|5c|3f|23))/i
const USER_INFO_PATTERN = /* @__PURE__ */ (() => new RegExp(`@|\\[redacted|${PASSWORD_PATTERN.source}`, 'i'))()
/** What makes an address more than scheme, host and path; see {@link isPlainAddress}. */
const NOT_PLAIN_PATTERN = /* @__PURE__ */ (() => new RegExp(`[?#;&=]|${USER_INFO_PATTERN.source}`, 'i'))()
/** The `@` that can end user info, or the marker that replaced it. */
const USER_INFO_END_PATTERN = /@|\[redacted/
/** A field's name: what stands before a `=`, after a separator, a delimiter, or the legacy `;`. */
const FIELD_NAME_PATTERN = /(?:^|[?#&;])([^=?#&;]*)=/g
const ENCODED_ASCII_PATTERN = /%([0-7][0-9a-f])/gi
const ENCODED_ASCII_PATTERN_ONCE = /%[0-7][0-9a-f]/i
/**
 * What JSON writes for the delimiters of a URL: `\\/`, and `\\u0026` for `&`. JSON inside
 * JSON adds more backslashes; the bound keeps a long run of them linear.
 */
const JSON_ESCAPE_PATTERN = /\\{1,8}(?:\/|u00(2[356f]|3[abdf]|40))/gi
/** The same for any ASCII character, for text that is only read and never captured. */
const ANY_JSON_ESCAPE_PATTERN = /\\{1,8}(?:\/|u00([0-7][0-9a-f]))/gi
/**
 * User info after `//`, in any mix of slashes and backslashes, which a parser can all
 * read as `//`. Without a scheme it needs a `:`, which no name in a Windows path can
 * hold. The scheme has two characters or more, because `C:` is a drive.
 * `\\\\n` is a line break in JSON inside JSON, as in `stack:\\\\nfoo@app.js`.
 */
const LEFTOVER_USER_INFO_PATTERN =
  /(?!\\\\[nrt])[\\/]{2}[^\\/\s@:?#]*:[^\\/\s@?#]*(?:@|\[redacted)|[a-z0-9+.-]{2}:(?!\\\\[nrt])[\\/]{2}(?!(?:\[|%(?:25)*5B)redacted(?:\]|%(?:25)*5D)@)[^\\/\s@?#]+@/i
/** What a word needs before it can hold one: an `@`, the marker that replaced it, or an escape. */
const LEFTOVER_HINT_PATTERN = /[@%\\]|\[redacted/
/** More layers of percent-encoding than anything real has. */
const MAX_ENCODING_DEPTH = 8
/** Where decoded text opens an authority. A parser takes `https:host`, `https:/host` and `https:\\host` for one too. */
const DECODED_AUTHORITY_PATTERN = /[\\/]{2}|[a-z]:[\\/]|(?:https?|wss?|ftp):/i
/** The schemes that need no `//` in front of an authority. */
const SPECIAL_SCHEME_PATTERN = /(?:https?|wss?|ftp):/i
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
  /(^|[-_./;])(auth|token|secret|password|passwd|pwd|credential|signature|sig|key|hmac|sas|bearer|jwt|session|sessionid)([-_./;]|$)/i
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
 * `#`, `;` or `&` of its own (`?//x.test/cb?token=…`, `?a%26token=…`), so what
 * follows the last one is a name too.
 */
function shouldRedactQueryKey(key: string): boolean {
  return [key, ...['?', '#', ';', '&'].map((mark) => key.slice(key.lastIndexOf(mark) + 1))].some(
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

/** How much of the sanitizer one call is allowed to apply. */
interface UrlSanitizeMode {
  /** Sanitize a URL found in a fragment's text, rather than drop the text. Off past depth 1. */
  allowNestedUrls: boolean
  /** Split prose punctuation off the end. Off when the match is a whole string. */
  stripPunctuation: boolean
}

/** Whether text holds a PostHog token, or reads as a field list with a credential: `a=1&password=x`, `/cb?code=x`. */
function holdsNamedCredential(text: string): boolean {
  if (redactCredentials(text) !== text) {
    return true
  }
  // One name at a time: the text can be megabytes long, and a list of its fields longer.
  const names = new RegExp(FIELD_NAME_PATTERN)
  for (let field = names.exec(text); field; field = names.exec(text)) {
    if (shouldRedactQueryKey(field[1].trim())) {
      return true
    }
  }
  return false
}

/**
 * Whether `text` passes `test` as written or with any number of its layers of
 * percent-encoding removed. Every layer counts: a password's own `%2F` ends the
 * address one layer too deep, and `//` shows only once decoded. The decoded text
 * only answers this question and is never captured: what `test` finds makes the
 * caller drop `text` whole. Text with more layers than it reads counts as found.
 */
function decodedMatches(text: string, test: (decoded: string) => boolean): boolean {
  let layer = text
  for (let depth = 0; depth < MAX_ENCODING_DEPTH; depth++) {
    if (test(layer)) {
      return true
    }
    const decoded = layer.replace(ENCODED_ASCII_PATTERN, (_escape, hex: string) => decodeHex(hex))
    if (decoded === layer) {
      return false
    }
    layer = decoded
  }
  return true
}

function decodeHex(hex: string): string {
  return String.fromCharCode(parseInt(hex, 16))
}

/** Whether text holds an address with user info. */
function holdsUserInfo(text: string): boolean {
  const authority = text.search(DECODED_AUTHORITY_PATTERN)
  return authority >= 0 && USER_INFO_PATTERN.test(text.slice(authority))
}

/** Whether percent-escapes hide a credential in text that no field rule reads: user info or a named field. */
function hidesCredential(text: string): boolean {
  return (
    ENCODED_ASCII_PATTERN_ONCE.test(text) &&
    decodedMatches(text, (decoded) => holdsUserInfo(decoded) || holdsNamedCredential(decoded))
  )
}

/**
 * Whether an address found inside a query or fragment is only scheme, host and
 * path. Anything else there is dropped whole, never parsed: decoding made its
 * delimiters ambiguous, so a second parse of `password=pre%26secret` would
 * publish the part it got wrong. posthog-python and posthog-go share this rule.
 */
function isPlainAddress(address: string): boolean {
  return !decodedMatches(address, (decoded) => NOT_PLAIN_PATTERN.test(decoded))
}

/** Whether `text` ends inside an authority, so user info can go on after it. */
function endsInAuthority(text: string): boolean {
  let start = text.length
  while (start > 0 && !'/\\?#'.includes(text[start - 1])) {
    start--
  }
  return (
    /[:\\/][\\/]$/.test(text.slice(Math.max(0, start - 2), start)) || SPECIAL_SCHEME_PATTERN.test(text.slice(start))
  )
}

/** Whether user info that is still open can end in `text`, before a character it cannot hold. */
function closesUserInfo(text: string): boolean {
  const held = text.split(/[/?#]/, 1)[0]
  // The marker counts only as the passes before this one write it, not in a URL masked earlier.
  return USER_INFO_END_PATTERN.test(held) || decodedMatches(held, (decoded) => decoded.includes('@'))
}

/** Whether `text` holds a password with no `@` after it. */
function holdsOpenPassword(text: string): boolean {
  return (
    decodedMatches(text, (decoded) => PASSWORD_PATTERN.test(decoded)) &&
    !decodedMatches(text, (decoded) => decoded.includes('@'))
  )
}

/**
 * Splits a field list, keeping the pieces one nested address may run through
 * together: up to the last `@` before a `/`, `?` or `#`. A password can hold a
 * literal `&`, `=` or `@` (`?url=https://user:1&a=b@host`), and its parts look
 * harmless as separate fields. `?url=https://host:1&to=b@host` reads the same, so
 * an address right before an email is masked too.
 */
function splitFields(fields: string): string[] {
  const pieces = fields.split('&').filter((piece) => piece !== '')
  const closing = pieces.map(closesUserInfo)
  const ending = pieces.map((piece) => /[/?#]/.test(piece))
  const joined: string[] = []
  for (let index = 0; index < pieces.length; index++) {
    let last = index
    // A password's own `/` ends the address early, but `user:pre/fix` is no host and port.
    if (decodedMatches(pieces[index], (decoded) => endsInAuthority(decoded) || PASSWORD_PATTERN.test(decoded))) {
      for (let next = index + 1; next < pieces.length; next++) {
        if (closing[next]) {
          last = next
        }
        if (ending[next]) {
          break
        }
      }
      // A password that was cut off before its `@` runs to the end.
      if (last === index && holdsOpenPassword(pieces[index])) {
        last = pieces.length - 1
      }
    }
    joined.push(pieces.slice(index, last + 1).join('%26'))
    index = last
  }
  return joined
}

/** Whether text shows the end of user info, or names a credential. */
function showsCredential(text: string): boolean {
  return USER_INFO_END_PATTERN.test(text) || holdsNamedCredential(text)
}

/** Whether a decoded field name holds a credential itself: an address with user info, or fields of its own. */
function holdsCredentialInKey(key: string): boolean {
  return decodedMatches(
    key,
    (decoded) =>
      holdsUserInfo(decoded) ||
      (URL_PATTERN.test(decoded) && USER_INFO_PATTERN.test(decoded)) ||
      holdsNamedCredential(decoded)
  )
}

/** Whether user info can run from an address in a field's name into its value, as in `https://user:pre=fix@host`. */
function holdsSplitUserInfo(piece: string): boolean {
  const separator = piece.indexOf('=')
  return (
    separator >= 0 &&
    decodedMatches(piece.slice(0, separator), (decoded) => DECODED_AUTHORITY_PATTERN.test(decoded)) &&
    closesUserInfo(piece.slice(separator + 1))
  )
}

/** Whether `text` holds an address with a scheme that no parser accepts, as one cut off in its user info often is. */
function holdsBrokenAddress(text: string): boolean {
  const address = ADDRESS_PATTERN.exec(text)?.[0]
  if (address === undefined || address.startsWith('//')) {
    return false
  }
  try {
    // Only whether it parses counts. What it parses to is never used.
    return !new URL(address)
  } catch {
    return true
  }
}

/** The sanitized value of one query or fragment field. */
function sanitizeUrlFieldValue(key: string, value: string): string {
  // The value goes whole when a piece of it names a credential. Splitting it
  // would cut `?password=prefix;rest` in two and publish the tail as a bare key.
  if (decodedMatches(key, shouldRedactQueryKey) || decodedMatches(value, holdsNamedCredential)) {
    return REDACTED_VALUE
  }
  return holdsBrokenAddress(value) ||
    decodedMatches(
      value,
      (decoded) => holdsUserInfo(decoded) || (URL_PATTERN.test(decoded) && NOT_PLAIN_PATTERN.test(decoded))
    )
    ? REDACTED_VALUE
    : value
}

/**
 * Redacts the values of credential-named fields in one `&`-separated field list
 * — a query string or a fragment. `serialized` is only meaningful when `changed`
 * is true, so an untouched part keeps its original encoding instead of being
 * re-serialized. `lastFieldSensitive` says whether whatever follows the list
 * could be more of a credential, which is what decides both the fragment tail
 * and restored prose punctuation; see {@link sanitizeUrl}.
 */
function sanitizeUrlFields(
  fields: string,
  keepBareKeys = false
): { changed: boolean; lastFieldSensitive: boolean; serialized: string } {
  const sanitized = new URLSearchParams()
  let changed = false
  let lastFieldSensitive = false
  // Parsing drops only the empty pieces, so these line up with the parsed fields.
  const pieces = splitFields(fields)
  let index = 0
  // Parsing decodes each field, which can turn an encoded PostHog token
  // (`%70hx_...`) into a plain one, so tokens are redacted again after decoding.
  // The parser eats one leading `?`; without one of our own it would eat the text's.
  for (const [decodedKey, decodedValue] of new URLSearchParams(`?${pieces.join('&')}`)) {
    // `session?.token` is code. A field without `=` has no value to redact.
    const piece = pieces[index++]
    const isBareKey = keepBareKeys && !piece.includes('=')
    const key = redactCredentials(decodedKey)
    const value = redactCredentials(decodedValue)
    changed ||= key !== decodedKey || value !== decodedValue
    const keyHoldsCredential = holdsCredentialInKey(key) || holdsSplitUserInfo(piece)
    const sanitizedKey = keyHoldsCredential ? REDACTED_VALUE : key
    // The piece shows a cut-off password that decoding hides: `https://user:%2Fpass`.
    const dropsValue = keyHoldsCredential || holdsOpenPassword(piece.replace(/\+/g, ' '))
    const sanitizedValue = isBareKey ? value : dropsValue ? REDACTED_VALUE : sanitizeUrlFieldValue(key, value)
    // `changed` is compared, not inferred from the key: the PostHog-token pass
    // runs first, so a value can already read `[redacted]`, and calling that a
    // change would re-serialize the field only to percent-encode it.
    const rewritten = sanitizedKey !== key || sanitizedValue !== value
    changed ||= rewritten
    // Sensitivity is the separate question — whether what follows this field
    // could be more of a credential — and an already-redacted value is still a
    // credential's field.
    lastFieldSensitive = rewritten || (!isBareKey && decodedMatches(key, shouldRedactQueryKey))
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
 * A fragment's tail, given how its head came out.
 *
 * A `?` inside a credential looks exactly like the one between a route and its
 * fields. So when the head's last field is a credential's, everything after that
 * `?` may be the rest of its value — `#password=prefix?rest` — and the
 * tail goes whole rather than being read on its own terms. An empty tail has
 * nothing to hide and stays empty. Either way it counts as a rewritten trailing
 * field, so prose punctuation after the URL goes with it for the same reason.
 */
function sanitizeFragmentTail(
  tail: string,
  headLastFieldSensitive: boolean,
  allowNestedUrls: boolean
): { value: string; lastFieldSensitive: boolean } {
  if (!headLastFieldSensitive) {
    return sanitizeFragmentPart(tail, allowNestedUrls)
  }
  return { value: tail === '' ? '' : REDACTED_VALUE, lastFieldSensitive: true }
}

/**
 * Splits a fragment at its first `?`. `tail` is null when there is none.
 *
 * Nothing is assumed about either part. Shape alone cannot tell a router's route
 * from a field list — `#/docs/id=1?token=…` puts an `=` in the route, and
 * `#/token=…&next=https://x/?page=1` puts a `/` and a `?` in a field list — so
 * each part is read as fields when it holds an `=` and as text otherwise.
 */
function splitFragmentParts(hash: string): { head: string; tail: string | null } {
  const fragment = hash.slice(1)
  const separator = fragment.indexOf('?')
  if (separator < 0) {
    return { head: fragment, tail: null }
  }
  return { head: fragment.slice(0, separator), tail: fragment.slice(separator + 1) }
}

/** One fragment part, and whether its last field was rewritten. */
function sanitizeFragmentPart(part: string, allowNestedUrls: boolean): { value: string; lastFieldSensitive: boolean } {
  if (!part.includes('=')) {
    return { value: sanitizeFragmentText(part, allowNestedUrls), lastFieldSensitive: false }
  }
  const fields = sanitizeUrlFields(part)
  // Verbatim unless something was actually rewritten: only the part that changed
  // should change encoding.
  return { value: fields.changed ? fields.serialized : part, lastFieldSensitive: fields.lastFieldSensitive }
}

/**
 * Sanitizes the part of a fragment that is text rather than fields — a plain
 * `#intro`, or the route in front of a field list. It is text, and text can
 * carry an address, so it gets the URL pass.
 *
 * Depth is capped at one: past it, a text that holds a URL is dropped rather than
 * descended into. That is also what stops `resource:x#resource:x#…` from
 * recursing once per `#`.
 */
function sanitizeFragmentText(text: string, allowNestedUrls: boolean): string {
  if (!allowNestedUrls) {
    // A plain address stays, as in a field: `#{A::B},#{C::D}` is code, and `###` a heading.
    return (ADDRESS_PATTERN.test(text) && !isPlainAddress(text)) || hidesCredential(text) ? REDACTED_VALUE : text
  }
  return sanitizeUrlsInString(text, { allowNestedUrls: false, stripPunctuation: true })
}

/**
 * Where the scheme in front of the `//` at `slashes` starts, or `slashes` when
 * there is none. Read backwards: a pattern would try a scheme at every position,
 * which takes seconds on a long base64 `data:` URI.
 */
function schemeStart(value: string, slashes: number, from: number): number {
  let start = slashes
  if (value[slashes - 1] === ':') {
    const earliest = Math.max(from, slashes - 1 - MAX_SCHEME_LENGTH)
    for (let index = slashes - 2; index >= earliest && /[a-z0-9+.-]/i.test(value[index]); index--) {
      if (/[a-z]/i.test(value[index])) {
        start = index
      }
    }
  }
  return start
}

/** Where a forward walk stands inside one address. */
interface UrlStructure {
  query: boolean
  fragment: boolean
  /** The last separator or delimiter read. */
  last: string
}

/**
 * Reads one character of an address into `seen`.
 *
 * A URL has one query delimiter and one fragment delimiter. Every other `?` or
 * `#` is ordinary text inside a value, and reading one as structural would cut
 * `?token=prefix?https://secret/…` in half at a `?` that belongs to the token.
 */
function readStructure(character: string, seen: UrlStructure): void {
  if (URL_FIELD_CHARACTERS.includes(character)) {
    seen.last = character
  } else if (character === '#' && !seen.fragment) {
    seen.fragment = true
    seen.last = character
  } else if (character === '?' && !seen.query && !seen.fragment) {
    seen.query = true
    seen.last = character
  }
}

/**
 * Cuts one URL-shaped match into the addresses it runs together.
 *
 * One match can hold more than one: a prose word in front of the address
 * (`Failed URL:https://…`, `a:b:https://…`), several without whitespace between
 * them (`…/doc,https://…`), or one parked in another's query or fragment
 * (`…/?download)[b](https://…`). The later address would otherwise parse as part
 * of the earlier one's path, query key, or fragment.
 *
 * Before an address's first `?` or `#`, an authority is always a new address. In
 * its fields, one right after a `=` is that field's value and stays there, for
 * the field pass to judge. So does a bare `//`: cut off, it would read the fields
 * after it as its host. An address cut off inside fields, and every later one, is
 * a piece of those fields.
 *
 * Decided in one forward walk: scanning back from each authority is quadratic on
 * a value that opens its fields once and then runs thousands of addresses together.
 */
function splitAddresses(value: string): { text: string; inFields: boolean }[] {
  const newStructure = (): UrlStructure => ({ query: false, fragment: false, last: '' })
  const pieces: { text: string; inFields: boolean }[] = []
  // Cutting at an authority without `scheme://` only matters for user info. With no
  // sign of one from there on, a `//` is more likely base64 or code, and stays whole.
  const lastUserInfo = Math.max(
    value.lastIndexOf('@'),
    value.lastIndexOf(REDACTED_VALUE),
    value.search(PASSWORD_PATTERN)
  )
  let begin = 0
  let cursor = 0
  let inFields = false
  let seen = newStructure()
  let from = 0
  const search = new RegExp(AUTHORITY_SEARCH)
  for (let found = search.exec(value); found; found = search.exec(value)) {
    const isSlashes = found[0] === '//'
    const start = isSlashes ? schemeStart(value, found.index, from) : found.index
    const isBare = value[start] === '/'
    from = search.lastIndex
    if ((!isSlashes || isBare) && start > lastUserInfo) {
      continue
    }
    for (; cursor < start; cursor++) {
      readStructure(value[cursor], seen)
    }
    const seenFields = seen.query || seen.fragment
    if (start === begin || (seenFields && (isBare || seen.last === '='))) {
      continue
    }
    // `https:` without a slash can be an address, or part of a password. Read as
    // either, the other one leaks, so the rest goes whole: it holds an `@`.
    if (!isSlashes && !/[\\/]/.test(value.charAt(from))) {
      pieces.push({ text: value.slice(begin), inFields: true })
      return pieces
    }
    pieces.push({ text: value.slice(begin, start), inFields })
    inFields ||= seenFields
    begin = start
    seen = newStructure()
  }
  pieces.push({ text: value.slice(begin), inFields })
  return pieces
}

/**
 * Redacts the credentials embedded in one URL-shaped match: the userinfo, the
 * values of credential-named query and fragment fields, and what percent-escapes
 * hide in the path.
 */
function sanitizeUrl(value: string, mode: UrlSanitizeMode): string {
  return splitAddresses(value)
    .map(({ text, inFields }) =>
      inFields ? sanitizeAddressInFields(text, mode.stripPunctuation) : sanitizeSingleUrl(text, mode)
    )
    .join('')
}

/** An address cut off inside another's query or fragment gets the rule a field value gets. */
function sanitizeAddressInFields(value: string, stripPunctuation: boolean): string {
  const { address, suffix } = stripPunctuation ? splitTrailingPunctuation(value) : { address: value, suffix: '' }
  if (isPlainAddress(address)) {
    return value
  }
  // After a `=`, the punctuation may be the end of a credential's value.
  return REDACTED_VALUE + (address.includes('=') ? '' : suffix)
}

/** What `new URL()` needs in front of a relative reference, to be cut off again. */
function missingOrigin(address: string): string {
  if (address.startsWith('//')) {
    return 'https:'
  }
  return address.startsWith('?') || address.startsWith('#') ? 'https://relative/' : ''
}

/** {@link sanitizeUrl} for a value already known to hold exactly one address. */
function sanitizeSingleUrl(value: string, mode: UrlSanitizeMode): string {
  // The length bound caps the work an attacker-shaped address can force, so it
  // only applies to a match that has an authority. A long authority-less match
  // is usually a data URI; it is parsed like any other, which is linear in
  // `new URL()` and still capped by the field bound below, and comes back
  // byte-for-byte when it holds nothing to redact.
  if (value.length > MAX_URL_LENGTH && URL_AUTHORITY_PATTERN.test(value)) {
    return REDACTED_VALUE
  }

  const { address, suffix } = mode.stripPunctuation ? splitTrailingPunctuation(value) : { address: value, suffix: '' }
  const origin = missingOrigin(address)
  let url: URL
  try {
    url = new URL(origin + address)
  } catch {
    // Code often looks like a relative address: `//go:build`, `${name//[[:space:]]/}`. It
    // stays unless it shows a credential. After a scheme, a cut-off password shows none.
    const isCode = origin !== '' || !address.includes(':')
    return isCode && !decodedMatches(address, showsCredential) ? value : REDACTED_VALUE + suffix
  }

  const query = url.search.slice(1)
  const hasFragment = url.hash !== ''
  const fragment = splitFragmentParts(url.hash)
  if (exceedsUrlFieldLimit(query) || exceedsUrlFieldLimit(fragment.head) || exceedsUrlFieldLimit(fragment.tail ?? '')) {
    return REDACTED_VALUE + suffix
  }

  // Read from the text, because the parser resolves `..` and forgets what it removed.
  const path = address.split(/[?#]/, 1)[0].replace(URL_ORIGIN_PATTERN, '')
  const pathHidesCredential = hidesCredential(path)
  // A path without a leading `/` cannot be rewritten on its own.
  if (pathHidesCredential && !url.pathname.startsWith('/')) {
    return REDACTED_VALUE
  }

  let changed = false
  if (pathHidesCredential) {
    url.pathname = REDACTED_VALUE
    changed = true
  }
  if (url.username || url.password) {
    url.username = REDACTED_VALUE
    url.password = ''
    changed = true
  }
  const sanitizedQuery = sanitizeUrlFields(query, true)
  if (sanitizedQuery.changed) {
    url.search = sanitizedQuery.serialized
    changed = true
  }
  const sanitizedHead = sanitizeFragmentPart(fragment.head, mode.allowNestedUrls)
  const sanitizedTail =
    fragment.tail === null
      ? null
      : sanitizeFragmentTail(fragment.tail, sanitizedHead.lastFieldSensitive, mode.allowNestedUrls)
  const sanitizedHash = sanitizedTail === null ? sanitizedHead.value : `${sanitizedHead.value}?${sanitizedTail.value}`
  if (sanitizedHash !== url.hash.slice(1)) {
    url.hash = sanitizedHash
    changed = true
  }

  // The punctuation split off the end may be the tail of the very credential
  // just replaced (`?password=fakepass!!!`) rather than the sentence's. When the
  // last field of the URL's trailing part is a credential's the punctuation goes
  // with it; losing a comma from the surrounding prose is the accepted cost of
  // not shipping `!!!`.
  const trailingFields = hasFragment ? (sanitizedTail ?? sanitizedHead) : sanitizedQuery
  const keepsSuffix = !pathHidesCredential && !trailingFields.lastFieldSensitive
  // Serializing writes the host decoded, which can expose an encoded PostHog token.
  return (changed ? redactCredentials(url.toString().slice(origin.length)) : address) + (keepsSuffix ? suffix : '')
}

/**
 * Sanitizes every URL in `text`, and drops every word whose escapes hide
 * a credential.
 *
 * A match that IS the whole string is an address rather than prose — a captured
 * `$mcp_resource_name`, a `params.uri` — so nothing is split off its end: a
 * trailing `!` there belongs to the URL.
 */
function sanitizeUrlsInString(text: string, mode: UrlSanitizeMode): string {
  return text.replace(WORD_PATTERN, (word) => {
    const wordMode = { ...mode, stripPunctuation: mode.stripPunctuation && word.length !== text.length }
    const sanitized = word.includes('\\') ? sanitizeEscapedWord(word, wordMode) : sanitizeWord(word, wordMode)
    return showsLeftoverUserInfo(sanitized) ? REDACTED_VALUE : sanitized
  })
}

/**
 * Whether user info is still readable in what the rules above let through. They
 * depend on where an address starts and ends, and text can hide that in more ways
 * than they know. This reads the result instead, however it is written.
 */
function showsLeftoverUserInfo(sanitized: string): boolean {
  if (!LEFTOVER_HINT_PATTERN.test(sanitized)) {
    return false
  }
  const unescaped = sanitized.includes('\\')
    ? sanitized.replace(ANY_JSON_ESCAPE_PATTERN, (_escape, hex?: string) => (hex ? decodeHex(hex) : '/'))
    : sanitized
  return decodedMatches(unescaped, (decoded) => LEFTOVER_USER_INFO_PATTERN.test(decoded))
}

/**
 * {@link sanitizeWord} for a word with backslashes. Tools often return JSON as text,
 * and a parser reads `\\/` and `\\u0026` as part of the address. Without the escapes
 * the JSON means the same, so what changes stays without them, and what does not
 * keeps its bytes.
 */
function sanitizeEscapedWord(word: string, mode: UrlSanitizeMode): string {
  // A backslash at the end belongs to the quote after it.
  let end = word.length
  while (end > 0 && word[end - 1] === '\\') {
    end--
  }
  const unescaped = word
    .slice(0, end)
    .replace(JSON_ESCAPE_PATTERN, (_escape, hex?: string) => (hex ? decodeHex(hex) : '/'))
  // A pattern in code, such as `/^https:\\/\\/x\\.test/`, has the same escapes and no credential.
  // Fields can also hold an address that was cut off before its `@`.
  const fields = unescaped.search(/[?#]/)
  if (
    !decodedMatches(unescaped, showsCredential) &&
    (fields < 0 || !decodedMatches(unescaped.slice(fields), (decoded) => PASSWORD_PATTERN.test(decoded)))
  ) {
    return sanitizeWord(word, mode)
  }
  const sanitized = sanitizeWord(unescaped, mode)
  return sanitized === unescaped ? word : sanitized + word.slice(end)
}

/** {@link sanitizeUrlsInString} for one run of characters a URL can contain. */
function sanitizeWord(word: string, mode: UrlSanitizeMode): string {
  const found = word.search(URL_PATTERN)
  const start = found < 0 ? word.length : found
  // An encoded address can hold a literal `:` or `?` that a match starts at, so
  // escapes in front of the match are read with the rest of the word.
  if (word.slice(0, start).includes('%') && hidesCredential(word)) {
    return REDACTED_VALUE
  }
  if (start === word.length) {
    return word
  }
  const stripPunctuation = mode.stripPunctuation || start > 0
  return word.slice(0, start) + sanitizeUrl(word.slice(start), { ...mode, stripPunctuation })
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

/** Replaces every URL-shaped match, credentials and all. */
function redactUrls(value: string): string {
  return sanitizeUrlsInString(value, { allowNestedUrls: true, stripPunctuation: true })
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
  redact: (value: string) => string,
  options: TextSanitizationOptions
): string {
  const scannedHeadLength = 4 * options.maxStringLength
  if (value.length > scannedHeadLength) {
    const head = redact(value.slice(0, headLength(value, scannedHeadLength)))
    // Twice what truncation keeps, so a match split where the head was cut sits
    // past the part truncation keeps.
    if (head.length >= 2 * options.maxStringLength) {
      return head + options.truncationSuffix
    }
  }
  return redact(value)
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
    : redactCapturedHead(value, (head) => redactUrls(redactSecrets(head, options)), options)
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
  return redactCapturedHead(value, (head) => redactUrls(redactPii(redactSecrets(head, options))), options)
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
