const REDACTED_VALUE = '[redacted]'
const MARKERS = /\[redacted\]|%5Bredacted%5D/gi
const MIN_LENGTH = 16
/** A longer word is judged by its start. */
const MAX_JUDGED = 1024
const MIN_ENTROPY_BITS = 3.8
const MIN_CHARACTER_CLASSES = 3
/** In a repr or other structured text, never in a bare token. */
const STRUCTURE = /[()[\]{}<>'"`,;]/
/** An id or a hash: a UUID, a commit, or a `traceparent`. */
const HEX_ID = /^[0-9a-f-]+$/i
const PATH_WORD = /^[a-z][a-z.]*$/

/**
 * Replaces words that look like a random key, with posthog-python's thresholds.
 * Only for values: it reads a name such as `Get_Organization_Memberships` as a key.
 */
export function redactRandomSecrets(text: string): string {
  // Split, not matched: a pattern over a word of megabytes overflows the stack.
  return text
    .split(/(\s)/)
    .map((word) =>
      word.length >= MIN_LENGTH && isRandom(word.slice(0, MAX_JUDGED).replace(MARKERS, '')) ? REDACTED_VALUE : word
    )
    .join('')
}

function isRandom(word: string): boolean {
  if (word.length < MIN_LENGTH || STRUCTURE.test(word) || HEX_ID.test(word) || isPathOrUrl(word)) {
    return false
  }
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z0-9]/].filter((characters) => characters.test(word)).length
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
