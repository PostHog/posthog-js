import { withSharedUrlWork } from '@posthog/core'
import type { JsonRecord } from '../types'
import type { LoggerFn } from './logger'
import { sanitizeHostValue } from './mcp-payloads'
import { sanitizeName } from './round-sanitization'
import { limitEntries, normalize, resolveToJSON } from './truncation'

const SDK_OWNED_PREFIXES = ['$mcp_', '$exception_']
const SDK_OWNED_KEYS = new Set([
  '$session_id',
  '$set',
  '$groups',
  '$process_person_profile',
  '$debug_images',
  '$cymbal_errors',
])

/** A host changes these through `beforeSend`, which runs after the SDK has set them. */
function isSdkOwnedKey(key: string): boolean {
  return SDK_OWNED_KEYS.has(key) || SDK_OWNED_PREFIXES.some((prefix) => key.startsWith(prefix))
}

/**
 * What an `eventProperties` or `resultProperties` callback returned, as the event carries it: the
 * keys the SDK owns dropped unread, then the entry and nesting limits, the credential passes
 * without the random-key check, and the string limit `$mcp_response` gets. A toJSON on the return is
 * read first, as serializing it would. Null for a nullish return, and for anything that is not a
 * key-value object, which is logged as a failure.
 */
export function captureHostProperties(callbackName: string, returned: unknown, logger: LoggerFn): JsonRecord | null {
  try {
    const value = typeof returned === 'object' && returned !== null ? resolveToJSON(returned, '') : returned
    if (value == null) {
      return null
    }
    if (typeof value !== 'object' || Array.isArray(value)) {
      logger(`${callbackName} must return a key-value object; its value is ignored`)
      return null
    }
    const hostOwned: JsonRecord = {}
    const ignored: string[] = []
    for (const key of Object.keys(value)) {
      // Assigning `__proto__` would set the copy's prototype, whose toJSON `normalize` would run
      // after this filter, and so would a toJSON hook left on the resolved value.
      // `...` is where `limitEntries` marks the entries it cut, which is not one of the host's.
      if (key === '__proto__' || key === '...') {
        continue
      }
      if (isSdkOwnedKey(key)) {
        ignored.push(key)
        continue
      }
      const property = (value as JsonRecord)[key]
      if (key !== 'toJSON' || typeof property !== 'function') {
        hostOwned[key] = property
      }
    }
    if (ignored.length > 0) {
      // A key is host data too, so it gets the credential passes before it reaches the log.
      logger(`${callbackName} keys the SDK owns are ignored: ${ignored.map(sanitizeName).join(', ')}`)
    }
    // The string limit comes last, so the credential passes see each value whole.
    const limited = limitEntries(hostOwned) as JsonRecord
    delete limited['...']
    return normalize(withSharedUrlWork(() => sanitizeHostValue(limited))) as JsonRecord
  } catch (e) {
    logger(`${callbackName} callback error: ${e}`)
    return null
  }
}
