import type { JsonRecord } from '../types'
import { CLIENT_CONVERSATION_ROWS } from './client-conversation'

/** Reserved for the protocol. Client name, version and protocol version have their own properties. */
const PROTOCOL_PREFIX = 'io.modelcontextprotocol/'

/**
 * What a client says about the person using it, which no redaction pass can
 * recognize: a place, a user id, and Codex's turn, which names its session and
 * the folders it works in.
 */
const PERSONAL_KEYS = new Set(['openai/userLocation', 'openai/subject', 'x-codex-turn-metadata'])

/**
 * A request's `_meta` as captured: without the protocol's own fields, the raw
 * conversation ids the SDK hashes into `$session_id`, and personal fields.
 * `undefined` when nothing is left. MCP SDK v2 takes the protocol's fields out
 * before a handler runs, so this also makes one call look the same on v1 and v2.
 */
export function cleanRequestMeta(meta: unknown): JsonRecord | undefined {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) {
    return undefined
  }
  const conversationKeys = new Set(CLIENT_CONVERSATION_ROWS.map((row) => row.key))
  const kept = Object.entries(meta).filter(
    ([key]) => !key.startsWith(PROTOCOL_PREFIX) && !conversationKeys.has(key) && !PERSONAL_KEYS.has(key)
  )
  return kept.length > 0 ? Object.fromEntries(kept) : undefined
}
