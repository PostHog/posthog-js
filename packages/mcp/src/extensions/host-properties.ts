import type { JsonRecord } from '../types'
import type { LoggerFn } from './logger'
import { sanitizeHostValue } from './mcp-payloads'
import { limitEntries, normalize } from './truncation'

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
 * without the random-key check, and the string limit `$mcp_response` gets. Null for a nullish return, and for anything that is not a key-value object,
 * which is logged as a failure.
 */
export function captureHostProperties(callbackName: string, returned: unknown, logger: LoggerFn): JsonRecord | null {
  if (returned == null) {
    return null
  }
  if (typeof returned !== 'object' || Array.isArray(returned)) {
    logger(`${callbackName} must return a key-value object; its value is ignored`)
    return null
  }
  try {
    const hostOwned: JsonRecord = {}
    for (const key of Object.keys(returned)) {
      if (!isSdkOwnedKey(key)) {
        hostOwned[key] = (returned as JsonRecord)[key]
      }
    }
    // The string limit comes last, so the credential passes see each value whole.
    return normalize(sanitizeHostValue(limitEntries(hostOwned))) as JsonRecord
  } catch (e) {
    logger(`${callbackName} callback error: ${e}`)
    return null
  }
}
