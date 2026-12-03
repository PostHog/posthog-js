import { shouldRedactKey } from '@posthog/core'

// Lazy repeats: a greedy one over megabytes overflows the stack.
// A key as long as a sensitive one, whose characters may be written as `\u0070`.
const MEMBER_START = /"((?:[\w-]|\\u00[2-7][\da-f]){5,13})"\s*?:\s*?(?!\s)/gi
const SCALAR = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false/y

/**
 * Hides the value of a JSON member with a sensitive key, inside any text: a tool
 * that returns `structuredContent` also returns it as JSON text. A value cut off
 * before its end is hidden up to the end of the text.
 */
export function redactJsonMembers(text: string): string {
  if (!text.includes('"')) {
    return text
  }
  const parts: string[] = []
  let last = 0
  MEMBER_START.lastIndex = 0
  for (let match = MEMBER_START.exec(text); match; match = MEMBER_START.exec(text)) {
    if (!shouldRedactKey(decodeKey(match[1]))) {
      continue
    }
    const start = MEMBER_START.lastIndex
    const end = valueEnd(text, start)
    if (end > start) {
      parts.push(text.slice(last, start), '"[redacted]"')
      MEMBER_START.lastIndex = last = end
    }
  }
  return parts.join('') + text.slice(last)
}

function decodeKey(key: string): string {
  return key.replace(/\\u(.{4})/g, (_match, code: string) => String.fromCharCode(parseInt(code, 16)))
}

function valueEnd(text: string, start: number): number {
  switch (text[start]) {
    case '"':
      return stringEnd(text, start)
    case '{':
    case '[':
      return nestedEnd(text, start)
    default:
      SCALAR.lastIndex = start
      return SCALAR.test(text) ? SCALAR.lastIndex : start
  }
}

/** A JSON string holds no raw newline, so one cut off ends at its line or the text. */
function stringEnd(text: string, start: number): number {
  for (let i = start + 1; i < text.length; i++) {
    if (text[i] === '"') {
      return i + 1
    }
    if (text[i] === '\n') {
      return i
    }
    if (text[i] === '\\' && text[i + 1] !== '\n') {
      i++
    }
  }
  return text.length
}

function nestedEnd(text: string, start: number): number {
  let depth = 0
  for (let i = start; i < text.length; i++) {
    if (text[i] === '"') {
      i = stringEnd(text, i) - 1
    } else if (text[i] === '{' || text[i] === '[') {
      depth++
    } else if ((text[i] === '}' || text[i] === ']') && --depth === 0) {
      return i + 1
    }
  }
  return text.length
}
