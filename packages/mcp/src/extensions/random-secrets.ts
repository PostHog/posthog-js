const REDACTED_VALUE = '[redacted]'
const MARKERS = /\[redacted\]|%5Bredacted%5D/gi
const MIN_LENGTH = 16
/** A longer word is judged by its start. */
const MAX_JUDGED = 1024
const MIN_ENTROPY_BITS = 3.8
const MIN_CHARACTER_CLASSES = 3
/** In a repr or other structured text, never in a bare token. */
const STRUCTURE = /[()[\]{}<>'"`,;]/
/** Around a word in prose. Not `"`, which also wraps every value of JSON text, such as a file name. */
const OPENING = "(`'"
const CLOSING = ")`',;.:!?"
/** An id or a hash: a UUID, a commit, or a `traceparent`. */
const HEX_ID = /^[0-9a-f-]+$/i
/** A date and time, such as a JS `Date` as text: its digits can look random. */
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/
/** A key in JSON text, such as `"file":`. */
const JSON_KEY = /"\s*:/
const PATH_WORD = /^[a-z][a-z.]*$/
/**
 * A word of up to 16 letters such as `orders`, one letter and a number such as `p95`, a number such as `30` or
 * `20250514`, or a number of up to four digits with a short unit such as `7d`.
 */
const SEGMENT = '(?:[a-z]{1,16}|[a-z][0-9]+|[0-9]+|[0-9]{1,4}[a-z]{1,2})'
/**
 * A lowercase name such as `orders_within_30_days`, whose separators would otherwise count as symbols.
 * A random `k3x9_q7m2`, a passphrase with digits on its words such as `vortex17-jigsaw4`, `v2_` before more than 16
 * random letters and a recovery code such as `948307qx-260581vm` are not names.
 */
const NAME = new RegExp(`^[_.-]*${SEGMENT}(?:[_.-]+${SEGMENT})*[_.-]*$`)
/** posthog-python's limit, where matching a longer name costs memory. */
const NAME_MAX_LENGTH = 256

/**
 * Replaces words that look like a random key, with posthog-python's thresholds.
 * Only for values: it reads a name such as `Get_Organization_Memberships` as a key.
 */
export function redactRandomSecrets(text: string): string {
  // In JSON text every value is quoted, so a quoted word is judged only in prose.
  const isProse = !JSON_KEY.test(text)
  // Split, not matched: a pattern over a word of megabytes overflows the stack.
  return text
    .split(/(\s)/)
    .map((word) => (word.length >= MIN_LENGTH ? redactWord(word, isProse) : word))
    .join('')
}

/** Judges the word without the punctuation a sentence puts around it, and keeps that punctuation. */
function redactWord(word: string, isProse: boolean): string {
  let start = 0
  let end = word.length
  while (start < end && OPENING.includes(word[start])) {
    start++
  }
  while (end > start && CLOSING.includes(word[end - 1])) {
    end--
  }
  if (isProse && end - start >= 2 && word[start] === '"' && word[end - 1] === '"') {
    start++
    end--
  }
  const judged = word.slice(start, Math.min(end, start + MAX_JUDGED)).replace(MARKERS, '')
  return isRandom(judged) ? word.slice(0, start) + REDACTED_VALUE + word.slice(end) : word
}

function isRandom(word: string): boolean {
  if (
    word.length < MIN_LENGTH ||
    STRUCTURE.test(word) ||
    HEX_ID.test(word) ||
    ISO_DATE_TIME.test(word) ||
    isPathOrUrl(word)
  ) {
    return false
  }
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z0-9]/].filter((characters) => characters.test(word)).length
  if (classes < MIN_CHARACTER_CLASSES || (word.length <= NAME_MAX_LENGTH && NAME.test(word))) {
    return false
  }
  return entropyBits(word) >= MIN_ENTROPY_BITS
}

function isPathOrUrl(word: string): boolean {
  return (
    word.includes('://') ||
    word.includes('\\') ||
    word.split('/').filter((segment) => PATH_WORD.test(segment)).length >= 2
  )
}

function entropyBits(word: string): number {
  const counts = new Map<string, number>()
  for (const character of word) {
    counts.set(character, (counts.get(character) ?? 0) + 1)
  }
  let bits = 0
  for (const count of counts.values()) {
    bits -= (count / word.length) * Math.log2(count / word.length)
  }
  return bits
}
