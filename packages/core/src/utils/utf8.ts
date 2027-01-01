let cachedEncoder: TextEncoder | null | undefined

function getTextEncoder(): TextEncoder | null {
  if (cachedEncoder === undefined) {
    cachedEncoder = typeof TextEncoder === 'undefined' ? null : new TextEncoder()
  }
  return cachedEncoder
}

// TextEncoder where the runtime has it, as it's faster on large payloads. It is missing on Hermes before
// React Native 0.74 and on JSC, so the bytes are counted by hand there. A lone surrogate counts 3 bytes,
// the U+FFFD it becomes when encoded.
/**
 * UTF-8 size of `value` in bytes. Works across Hermes, JSC, Node, and browser runtimes without
 * relying on `Blob`.
 * @internal Exposed for cross-package use within this SDK; not part of the stable public API.
 */
export function utf8Length(value: string): number {
  const encoder = getTextEncoder()
  return encoder ? encoder.encode(value).length : countUtf8Bytes(value)
}

function countUtf8Bytes(value: string): number {
  let bytes = 0
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index)
    if (code < 0x80) {
      bytes += 1
    } else if (code < 0x800) {
      bytes += 2
    } else if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length) {
      const next = value.charCodeAt(index + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4
        index++
      } else {
        bytes += 3
      }
    } else {
      bytes += 3
    }
  }
  return bytes
}
