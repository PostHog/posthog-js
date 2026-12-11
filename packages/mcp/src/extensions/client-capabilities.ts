import type { CompatibleRequestHandlerExtra, McpEvent, MCPRequestLike } from '../types'

/**
 * `$mcp_client_capabilities`: the optional capabilities a request declares.
 *
 * MCP revision 2026-07-28 has no handshake, so a client declares its
 * capabilities on every request, under this `_meta` key. The event records the
 * declaration as a sorted array of tokens built from the object's keys, never
 * its values, so every SDK sends the same array for the same request.
 *
 * The value is read from the request that produced the event and nowhere else:
 * not from `initialize`'s `params.capabilities`, not from a session token, and
 * not from state kept on the server instance, which serves many clients at once.
 */
export const META_CLIENT_CAPABILITIES_KEY = 'io.modelcontextprotocol/clientCapabilities'

const MAX_TOKEN_CODE_POINTS = 128
const MAX_TOKENS = 32

type JsonObject = Record<string, unknown>

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The length of `value` in code points, counted only as far as `limit + 1`. */
function codePointLength(value: string, limit: number): number {
  let count = 0
  for (let index = 0; index < value.length && count <= limit; index++) {
    const unit = value.charCodeAt(index)
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(index + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        index++
      }
    }
    count++
  }
  return count
}

/** Orders strings by Unicode code point, which JavaScript's default sort does not do past U+FFFF. */
function compareByCodePoint(left: string, right: string): number {
  let index = 0
  while (index < left.length && index < right.length) {
    const a = left.codePointAt(index) as number
    const b = right.codePointAt(index) as number
    if (a !== b) {
      return a - b
    }
    index += a > 0xffff ? 2 : 1
  }
  return left.length - right.length
}

/**
 * The first {@link MAX_TOKENS} distinct tokens in code-point order, kept as they
 * arrive. The same result as sorting every token and keeping the first 32, with
 * work that grows with the declaration's size and not with its size times the
 * cost of sorting it, so a declaration with many keys cannot hold up the request.
 */
function smallestTokens(): { kept: string[]; keep(token: string): void } {
  const kept: string[] = []
  return {
    kept,
    keep(token: string): void {
      if (kept.length === MAX_TOKENS && compareByCodePoint(token, kept[MAX_TOKENS - 1]) >= 0) {
        return
      }
      let low = 0
      let high = kept.length
      while (low < high) {
        const middle = (low + high) >> 1
        if (compareByCodePoint(kept[middle], token) < 0) {
          low = middle + 1
        } else {
          high = middle
        }
      }
      if (kept[low] === token) {
        return
      }
      kept.splice(low, 0, token)
      if (kept.length > MAX_TOKENS) {
        kept.pop()
      }
    },
  }
}

/**
 * The tokens `capabilities` declares, or `undefined` when it is not a JSON object.
 *
 * A top-level key whose value is an object is a token, and so is `<key>.<child>`
 * for each of its keys whose value is an object. Nothing deeper is read. An empty
 * `elicitation` object also declares `elicitation.form`, since the revision reads
 * it as form mode. Tokens over 128 code points are left out; the rest are sorted
 * by code point, deduplicated, and capped at 32. An object that yields no token
 * gives `[]`. Never throws.
 */
export function clientCapabilityTokens(capabilities: unknown): string[] | undefined {
  if (!isJsonObject(capabilities)) {
    return undefined
  }
  try {
    const tokens = smallestTokens()
    for (const key of Object.keys(capabilities)) {
      const value = capabilities[key]
      if (key === '' || !isJsonObject(value)) {
        continue
      }
      const children = Object.keys(value)
      if (key === 'elicitation' && children.length === 0) {
        tokens.keep('elicitation.form')
      }
      // Lengths are checked before a token is built: a long key repeated in
      // every child token would cost far more memory than the request did.
      const keyLength = codePointLength(key, MAX_TOKEN_CODE_POINTS)
      if (keyLength > MAX_TOKEN_CODE_POINTS) {
        continue
      }
      tokens.keep(key)
      const room = MAX_TOKEN_CODE_POINTS - keyLength - 1
      for (const child of children) {
        if (child !== '' && codePointLength(child, room) <= room && isJsonObject(value[child])) {
          tokens.keep(`${key}.${child}`)
        }
      }
    }
    return tokens.kept
  } catch {
    return undefined
  }
}

function ownValue(bag: unknown, key: string): { value: unknown } | undefined {
  return isJsonObject(bag) && Object.prototype.hasOwnProperty.call(bag, key) ? { value: bag[key] } : undefined
}

/** The tokens a request's `_meta`, as the client sent it, declares. `undefined` without the key. Never throws. */
export function clientCapabilitiesFromMeta(meta: unknown): string[] | undefined {
  try {
    const found = ownValue(meta, META_CLIENT_CAPABILITIES_KEY)
    return found ? clientCapabilityTokens(found.value) : undefined
  } catch {
    return undefined
  }
}

/**
 * The tokens the current request declares. MCP SDK v2 moves the reserved
 * `io.modelcontextprotocol/*` keys out of `_meta` onto `ctx.mcpReq.envelope`
 * before the handler runs, unparsed, so that is read first; otherwise the key is
 * where the client put it, in `params._meta`. Never throws.
 */
export function readClientCapabilities(
  request: MCPRequestLike,
  extra: CompatibleRequestHandlerExtra | undefined
): string[] | undefined {
  try {
    const envelope = (extra as { mcpReq?: { envelope?: unknown } } | undefined)?.mcpReq?.envelope
    const found =
      ownValue(envelope, META_CLIENT_CAPABILITIES_KEY) ?? ownValue(request.params?._meta, META_CLIENT_CAPABILITIES_KEY)
    return found ? clientCapabilityTokens(found.value) : undefined
  } catch {
    return undefined
  }
}

/**
 * Sets `clientCapabilities` on the event being built for this request — a
 * per-request object, so no request's declaration reaches another's event.
 * Leaves it unset when the request does not declare its capabilities this way.
 */
export function stampClientCapabilities(
  event: McpEvent,
  request: MCPRequestLike,
  extra: CompatibleRequestHandlerExtra | undefined
): void {
  const tokens = readClientCapabilities(request, extra)
  if (tokens !== undefined) {
    event.clientCapabilities = tokens
  }
}
