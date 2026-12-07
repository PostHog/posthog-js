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
/** A word such as `orders`, one letter and a number such as `p95`, or a number with a short unit such as `30` or `7d`, in one case. */
const LOWER_SEGMENT = '(?:[a-z]+|[a-z][0-9]+|[0-9]+[a-z]{0,2})'
const UPPER_SEGMENT = '(?:[A-Z]+|[A-Z][0-9]+|[0-9]+[A-Z]{0,2})'
/**
 * A name such as `orders_within_30_days`, whose separators are not symbols.
 * A random `k3x9_q7m2`, a capitalized passphrase such as `Trout-Cobalt-Ample-Pivot` and a passphrase with digits
 * on its words such as `vortex17-jigsaw4` are not names.
 */
const NAME = new RegExp(
  `^[_.-]*(?:${LOWER_SEGMENT}(?:[_.-]+${LOWER_SEGMENT})*|${UPPER_SEGMENT}(?:[_.-]+${UPPER_SEGMENT})*)[_.-]*$`
)
/** posthog-python's limit, where matching a longer name costs memory. A longer word counts its separators. */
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
  const counted = word.length <= NAME_MAX_LENGTH && NAME.test(word) ? word.replace(/[_.-]/g, '') : word
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z0-9]/].filter((characters) => characters.test(counted)).length
  return classes >= MIN_CHARACTER_CLASSES && entropyBits(word) >= MIN_ENTROPY_BITS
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
