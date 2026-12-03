const KEYS =
  'authorization|cookie|set-cookie|x-api-key|api[-_]?key|api[-_]?token|access[-_]?token|refresh[-_]?token|token|password|secret|client[-_]?secret|private[-_]?key'

// Lazy repeats: a greedy one over megabytes overflows the stack.
const MEMBER_START = new RegExp(`"(?:${KEYS})"\\s*?:\\s*?(?!\\s)`, 'gi')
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
  while (MEMBER_START.exec(text)) {
    const start = MEMBER_START.lastIndex
    const end = valueEnd(text, start)
    if (end > start) {
      parts.push(text.slice(last, start), '"[redacted]"')
      MEMBER_START.lastIndex = last = end
    }
  }
  return parts.join('') + text.slice(last)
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
