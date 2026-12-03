const KEYS =
  'authorization|cookie|set-cookie|x-api-key|api[-_]?key|api[-_]?token|access[-_]?token|refresh[-_]?token|token|password|secret|client[-_]?secret|private[-_]?key'

// A JSON string holds no raw newline, so one cut off ends at its line or the text.
const STRING = '"[^"\\\\\\n]*(?:\\\\[^\\n][^"\\\\\\n]*)*(?:"|\\\\?(?=\\n|$))'
const NUMBER = '-?\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?'
// Bounded, because a pattern repeated over megabytes overflows the stack.
const FLAT_ARRAY = `\\[(?:${STRING}|[^"[\\]{}]{1,1000}){0,1000}\\]?`

const SECRET_MEMBER = new RegExp(`("(?:${KEYS})"\\s*:\\s*)(?:${STRING}|${FLAT_ARRAY}|${NUMBER}|true|false)`, 'gi')

/**
 * Hides the value of a JSON member with a sensitive key, inside any text: a tool
 * that returns `structuredContent` also returns it as JSON text.
 */
export function redactJsonMembers(text: string): string {
  return text.includes('"') ? text.replace(SECRET_MEMBER, '$1"[redacted]"') : text
}
