// Exists for src/{openai,anthropic,gemini}/legacy.ts; remove with them.
const warned = new Set<string>()

export function warnDeprecatedOnce(className: string, replacement: string): void {
  if (warned.has(className)) {
    return
  }
  warned.add(className)
  console.warn(
    `[PostHog AI] ${className} is deprecated and will be removed in the next major version. Wrap your own client instead: ${replacement}.`
  )
}

export function resetDeprecationWarnings(): void {
  warned.clear()
}
