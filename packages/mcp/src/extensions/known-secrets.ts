const REDACTED_VALUE = '[redacted]'

// A key often follows a letter that is not part of its word: `%3Dsk-…` in an
// encoded URL, or `\nsk-…` in escaped text. `task-…` is a word of its own.
const SK_START = '(?:(?<![A-Za-z0-9])|(?<=%[0-9A-Fa-f]{2})|(?<=\\\\[a-z]))'

/** Credential formats with a distinctive prefix, as posthog-python lists them. */
const FORMATS = [
  // AI providers
  `${SK_START}sk-ant-[A-Za-z0-9_-]{16,}`,
  `${SK_START}sk-(?:proj-)?[A-Za-z0-9_-]{20,}`,
  'hf_[A-Za-z0-9]{34}',
  // Cloud providers
  '(?:AKIA|ASIA|AGPA|AIDA|AROA|AIPA|ANPA|ANVA|ABIA|ACCA)[0-9A-Z]{16}',
  'AIza[A-Za-z0-9_-]{35}',
  'ya29\\.[A-Za-z0-9_-]{20,}',
  'do[opr]_v1_[a-f0-9]{64}',
  // Payments
  '(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{16,}',
  'sq0[a-z]{3}-[A-Za-z0-9_-]{22,43}',
  // Source control and CI
  'gh[pousr]_[A-Za-z0-9]{36}',
  'github_pat_[A-Za-z0-9_]{20,}',
  'gl(?:pat|ptt|rt|soat)-[A-Za-z0-9_-]{20}',
  'glsa_[A-Za-z0-9]{32}_[A-Fa-f0-9]{8}',
  // Messaging and email
  'xox[abeoprs]-[A-Za-z0-9-]{10,}',
  'xapp-[0-9]-[A-Za-z0-9-]{10,}',
  'SK[0-9a-fA-F]{32}',
  'SG\\.[A-Za-z0-9_-]{22}\\.[A-Za-z0-9_-]{43}',
  'key-[0-9a-f]{32}',
  '[0-9a-f]{32}-us[0-9]{1,2}',
  // Developer tools and registries
  'npm_[A-Za-z0-9]{36}',
  'pypi-AgEI[A-Za-z0-9_-]{50,}',
  'dapi[0-9a-f]{32}',
  'dp\\.pt\\.[A-Za-z0-9]{40,}',
  'PMAK-[a-f0-9]{24}-[a-f0-9]{34}',
  'lin_api_[A-Za-z0-9]{40}',
  'ntn_[A-Za-z0-9]{40,}',
  'shp(?:at|ca|pa|ss)_[a-fA-F0-9]{32}',
  'NR(?:AK|JS|II|MA|RA)-[A-Za-z0-9]{27}',
  // A private key up to its end or the text's
  '-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY-----[^]*?(?:-----END [A-Z0-9 ]{0,40}PRIVATE KEY-----|$)',
]

// A greedy repeat over megabytes overflows the stack. The lazy form matches the same text.
const OPEN_REPEAT = /(\[[^\]]+\])\{(\d+),\}/g

const KNOWN_SECRET_PATTERN = new RegExp(FORMATS.join('|').replace(OPEN_REPEAT, '$1{$2}$1*?(?!$1)'), 'g')

// Matched from the start of its first word, so each word is scanned once: from
// every `eyJ` in it, a long word costs the square of its length.
const JWT_WORDS =
  /(?<![\w-])(?=[\w-]*?eyJ[\w-]{10})([\w-]+?)(?![\w-])\.[\w-]{10}[\w-]*?(?![\w-])\.[\w-]{6}[\w-]*?(?![\w-])/g

function redactJwts(value: string): string {
  return value.replace(JWT_WORDS, (_match, first: string) => first.slice(0, first.indexOf('eyJ')) + REDACTED_VALUE)
}

/**
 * Replaces credentials of a known format. No entropy guess: it would read a name
 * such as `Get_Organization_Memberships` as a credential.
 */
export function redactKnownSecrets(value: string): string {
  // JWTs first: another key inside one would split it.
  return redactJwts(value).replace(KNOWN_SECRET_PATTERN, REDACTED_VALUE)
}
