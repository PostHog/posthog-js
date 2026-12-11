// Portions of this file are derived from agentcathq/agentcat-typescript-sdk
// (formerly MCPCat/mcpcat-typescript-sdk)
// Copyright (c) 2025 AgentCat, Inc. (formerly MCPcat)
// Licensed under the MIT License: https://github.com/agentcathq/agentcat-typescript-sdk/blob/main/LICENSE

import { ErrorTracking as CoreErrorTracking } from '@posthog/core'
import type { McpEvent } from '../types'

const coercers: CoreErrorTracking.ErrorTrackingCoercer<any>[] = [
  new CoreErrorTracking.EventCoercer(),
  new CoreErrorTracking.ErrorCoercer(),
  new CoreErrorTracking.ObjectCoercer(),
  new CoreErrorTracking.StringCoercer(),
  new CoreErrorTracking.PrimitiveCoercer(),
]
const stackParser = CoreErrorTracking.createStackParser('node:javascript', CoreErrorTracking.nodeStackLineParser)

/**
 * Builds PostHog error-tracking properties (`$exception_list`) from arbitrary
 * thrown values, reusing `@posthog/core`'s shared coercers + stack parser
 * instead of a bespoke V8 parser. Mirrors how `posthog-node` constructs its
 * builder, minus the Node-only frame modifiers (source context, relative
 * paths) which live in the `posthog-node` package and require async fs access.
 */
const errorPropertiesBuilder = new CoreErrorTracking.ErrorPropertiesBuilder(coercers, stackParser)

/**
 * The same, for a failure whose text is withheld. Every value the builder reads, from the thrown
 * one to its causes, aggregate members and wrapped errors, passes through a coercer, so each one
 * has its message cut from the top of its stack before the stack is parsed.
 */
const withheldTextBuilder = new CoreErrorTracking.ErrorPropertiesBuilder(
  coercers.map(cuttingMessageFromStack),
  stackParser
)

function cuttingMessageFromStack(
  coercer: CoreErrorTracking.ErrorTrackingCoercer<any>
): CoreErrorTracking.ErrorTrackingCoercer<any> {
  return {
    match: (input): input is unknown => coercer.match(input),
    coerce: (input, ctx) => {
      const exception = coercer.coerce(input, ctx)
      // A stack from anywhere else, such as a wrapped error's, was cut when that value was read.
      if (
        exception?.stack === undefined ||
        (exception.stack !== readField(input, 'stack') && exception.stack !== readField(input, 'stacktrace'))
      ) {
        return exception
      }
      // An engine opens an error's stack with the line `Error.prototype.toString` writes.
      const header = Error.prototype.toString.call(input)
      // A stack that does not open with the message as it reads now cannot be told apart from it.
      return {
        ...exception,
        stack: exception.stack.startsWith(header) ? exception.stack.slice(header.length) : undefined,
      }
    },
  }
}

interface CallToolContentPart {
  text?: unknown
  type?: unknown
}

interface CallToolResult {
  content: unknown[]
  isError: unknown
}

/**
 * Captures structured exception properties from any thrown value.
 *
 * Returns the `$exception_list` shape PostHog error tracking expects, so MCP
 * tool failures group and (with uploaded source maps) symbolicate the same way
 * as exceptions from any other PostHog SDK.
 *
 * @param error - The thrown value (Error, string, object, CallToolResult, or anything).
 * @param fallback - Captured instead when reading `error` throws.
 * @returns Core `ErrorProperties` ready to spread onto a `$exception` event.
 */
export function captureException(
  error: unknown,
  fallback?: unknown,
  builder = errorPropertiesBuilder
): CoreErrorTracking.ErrorProperties {
  // MCP SDK 1.21.0+ converts tool errors to CallToolResult, which the core
  // coercers don't recognize. Extract the human-readable message first so the
  // exception still carries something useful.
  try {
    // A returned result has no thrown exception type. Keep its text as a message
    // rather than letting StringCoercer infer a type from a textual prefix.
    const normalized = isCallToolResult(error) ? { message: extractCallToolResultMessage(error) } : error
    return builder.buildFromUnknown(normalized)
  } catch {
    // A thrown value can carry getters that throw; the failure still gets recorded.
    return fallback === undefined
      ? builder.buildFromUnknown('Unknown error')
      : captureException(fallback, undefined, builder)
  }
}

/**
 * Records a failure on `event`. With `withholdText`, a thrown value is still read for its type
 * and stack, and its text is replaced before the event is sent. An `isError` result has neither:
 * its content is the response, so it is not read at all.
 */
export function setEventError(event: McpEvent, withholdText: boolean, error: unknown, fallback?: unknown): void {
  const builder = withholdText ? withheldTextBuilder : errorPropertiesBuilder
  event.error = captureException(withholdText && isUnreadResult(error) ? '' : error, fallback, builder)
  event.withholdErrorText = withholdText
}

function isUnreadResult(error: unknown): boolean {
  try {
    return isCallToolResult(error)
  } catch {
    // `captureException` recovers from a value that throws when read.
    return false
  }
}

/** JSON-RPC codes a server uses to reject what the client sent: bad params, an unknown resource. */
const CLIENT_ERROR_CODES = new Set([-32602, -32002])
// Same code as the input rejections above, but the server's own result broke a schema.
const SERVER_RESULT_REJECTED =
  /^(MCP error -32602: )?(Output validation error|Invalid (tools\/call|task creation) result)/
// The high-level SDK flattens a rejected request into an `isError` result: SDK v1
// prefixes the JSON-RPC code, SDK v2 keeps only the input-validation message.
const FLATTENED_CLIENT_ERROR = /^(MCP error -32602: |Input validation error|Invalid arguments for tool)/

/**
 * `validation` when the request was rejected for what the client sent, which is
 * the agent's failure rather than the server's. Never throws: a value whose
 * getters throw is left unclassified.
 */
export function clientErrorType(error: unknown): 'validation' | undefined {
  try {
    const flattened = isCallToolResult(error)
    const message = flattened ? extractCallToolResultMessage(error) : readField(error, 'message')
    if (typeof message === 'string' && SERVER_RESULT_REJECTED.test(message)) {
      return undefined
    }
    const code = readField(error, 'code')
    if (typeof code === 'number' && CLIENT_ERROR_CODES.has(code)) {
      return 'validation'
    }
    return flattened && FLATTENED_CLIENT_ERROR.test(message as string) ? 'validation' : undefined
  } catch {
    return undefined
  }
}

const STATUS_FIELDS = ['status_code', 'statusCode', 'status']
const MAX_CHAIN_LINKS = 50

/**
 * The HTTP status behind a failure, for `$mcp_error_status`: the first one found
 * walking the thrown error's `cause` chain inward, so a status the tool threw
 * itself beats the one on the error it wrapped. Reads each link and its
 * `response` (a fetch `Response`, an axios or got response).
 */
export function httpStatus(error: unknown): number | undefined {
  const visited = new Set<unknown>()
  for (
    let link = error;
    isObject(link) && !visited.has(link) && visited.size < MAX_CHAIN_LINKS;
    link = readField(link, 'cause')
  ) {
    visited.add(link)
    for (const holder of [link, readField(link, 'response')]) {
      for (const field of STATUS_FIELDS) {
        const status = readField(holder, field)
        if (typeof status === 'number' && Number.isInteger(status) && status >= 100 && status <= 599) {
          return status
        }
      }
    }
  }
  return undefined
}

function isObject(value: unknown): value is object {
  return value !== null && typeof value === 'object'
}

function readField(value: unknown, field: string): unknown {
  // A third-party getter can throw; a failed probe must not drop the event.
  try {
    return isObject(value) ? (value as Record<string, unknown>)[field] : undefined
  } catch {
    return undefined
  }
}

/**
 * Detects a CallToolResult error object (SDK 1.21.0+ format):
 * `{ content: [{ type: "text", text: "..." }], isError: true }`.
 */
function isCallToolResult(value: unknown): value is CallToolResult {
  return (
    value !== null &&
    typeof value === 'object' &&
    'isError' in value &&
    'content' in value &&
    Array.isArray((value as { content?: unknown }).content)
  )
}

function isTextContentPart(value: unknown): value is { text: string } {
  if (value === null || typeof value !== 'object') {
    return false
  }
  const contentPart = value as CallToolContentPart
  return contentPart.type === 'text' && typeof contentPart.text === 'string'
}

/**
 * Extracts the concatenated text from a CallToolResult's content array.
 * The SDK strips the original Error, so only the message survives.
 */
function extractCallToolResultMessage(result: CallToolResult): string {
  return (
    result.content
      .filter(isTextContentPart)
      .map((contentPart) => contentPart.text)
      .join(' ')
      .trim() || 'Unknown error'
  )
}
