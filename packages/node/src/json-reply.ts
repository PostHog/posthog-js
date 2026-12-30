export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

export function text(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function replyFields(payload: unknown): Record<string, unknown> {
  return isRecord(payload) ? payload : {}
}
