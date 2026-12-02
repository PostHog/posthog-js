// Portions of this file are derived from agentcathq/agentcat-typescript-sdk
// (formerly MCPCat/mcpcat-typescript-sdk)
// Copyright (c) 2025 AgentCat, Inc. (formerly MCPcat)
// Licensed under the MIT License: https://github.com/agentcathq/agentcat-typescript-sdk/blob/main/LICENSE

import type { ErrorProperties, Event, JsonRecord, McpEvent } from '../types'
import { MCPAnalyticsEventType } from './event-types'
import { sanitizeCapturedValue, sanitizeFreeText, sanitizeFreeTextValue } from './mcp-payloads'
import { renameEntries, truncateString } from './truncation'

const MAX_ROUND_KEY_LENGTH = 256

type SanitizedRecord = Record<string, unknown>

function isRecord(value: unknown): value is SanitizedRecord {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/**
 * Sanitizes an event by redacting non-text content blocks from responses
 * and large base64-encoded strings from parameters, and applying the same
 * string redaction (PostHog tokens, base64 blobs, sensitive keys) to values
 * supplied by the agent.
 *
 * This is a synchronous operation that returns a new object without mutating the original.
 * It should run after customer redaction in the event pipeline.
 */
export function sanitizeEvent<T extends Event | McpEvent>(event: T): T {
  const result = { ...event }

  if (result.response != null) {
    result.response = sanitizeResponse(result.response)
  }

  if (result.parameters != null) {
    result.parameters = sanitizeParameters(result.parameters)
  }

  // Every event type, not just `resources/read`: the `$exception` sibling
  // carries the same name, and a tool or prompt name is free text an
  // application can spell as a URL too. An unknown tool's name is whatever the
  // agent typed, so it also gets the intent's personal-data redaction.
  if (result.resourceName != null) {
    result.resourceName =
      result.eventType === MCPAnalyticsEventType.mcpUnknownTool
        ? sanitizeFreeText(result.resourceName)
        : (sanitizeCapturedValue(result.resourceName) as string)
  }

  // Entry by entry: the keys name the requests, so one such as `password` does
  // not make the request under it a credential.
  if (result.inputRequests != null) {
    result.inputRequests = mapValues(renameEntries(result.inputRequests, sanitizeRoundKey), sanitizeInputRequest)
  }

  if (result.inputResponses != null) {
    result.inputResponses = renameEntries(result.inputResponses, sanitizeRoundKey)
  }

  // Whole, and cut afterwards: a cut that drops a URL's `@` hides the password in front of it.
  if (result.inputRequestMethods != null) {
    result.inputRequestMethods = result.inputRequestMethods.map((method) => sanitizeCapturedValue(method) as string)
  }

  // The intent comes straight from an agent-narrated `context` string, so it can
  // contain a secret the LLM read aloud or personal data it narrated about the
  // user. `sanitizeFreeText` adds structured PII redaction (emails, phone numbers,
  // IPs, cards, SSNs) to the passes every captured value gets, in the one order
  // that works — see its doc comment. PII redaction is scoped to the intent only:
  // structured tool parameters and responses often hold the same shapes as
  // legitimate data.
  if (result.userIntent != null) {
    result.userIntent = sanitizeFreeText(result.userIntent)
  }

  if (result.llmModel != null) {
    result.llmModel = sanitizeCapturedValue(result.llmModel) as string
  }

  if (result.errorType != null) {
    result.errorType = sanitizeCapturedValue(result.errorType) as string
  }

  if (result.error != null) {
    result.error = sanitizeExceptionValues(result.error)
  }

  return result
}

function sanitizeRoundKey(key: string): string {
  return truncateString(sanitizeCapturedValue(key) as string, MAX_ROUND_KEY_LENGTH)
}

function mapValues(record: JsonRecord, map: (value: unknown) => unknown): JsonRecord {
  return Object.fromEntries(Object.entries(record).map(([key, value]) => [key, map(value)]))
}

/**
 * A server often writes the user's own details into the question it asks, such
 * as the address an invoice goes to, so the message is sanitized as free text.
 * That pass reads the message as received: the pass for captured values
 * percent-encodes a URL's `@`, and an encoded address is no longer an email.
 */
function sanitizeInputRequest(request: unknown): unknown {
  const sanitized = sanitizeCapturedValue(request)
  if (isRecord(request) && isRecord(request.params) && isRecord(sanitized) && isRecord(sanitized.params)) {
    if (request.params.message !== undefined) {
      sanitized.params.message = sanitizeFreeTextValue(request.params.message)
    }
  }
  return sanitized
}

/**
 * Sanitizes exception types, messages and stack frames before they fan out to both the primary MCP
 * event's error properties and the `$exception` sibling.
 */
function sanitizeExceptionValues(error: ErrorProperties): ErrorProperties {
  if (!Array.isArray(error.$exception_list)) {
    return error
  }

  return {
    ...error,
    $exception_list: error.$exception_list.map((exception) => ({
      ...exception,
      type: sanitizeCapturedValue(exception.type) as string,
      value: sanitizeCapturedValue(exception.value) as string,
      stacktrace: sanitizeCapturedValue(exception.stacktrace) as typeof exception.stacktrace,
    })),
  }
}

/**
 * Sanitizes response content blocks by replacing non-text content types
 * with informative redaction messages.
 */
function sanitizeResponse(response: unknown): unknown {
  // Sanitize each kept block on its own, so the pass never scans the data of replaced blocks.
  if (isRecord(response) && Array.isArray(response.content)) {
    const result = sanitizeCapturedValue({ ...response, content: [] }) as SanitizedRecord
    result.content = response.content.map(sanitizeContentBlock)
    return result
  }
  return sanitizeCapturedValue(response)
}

/**
 * Sanitizes a single content block based on its type discriminator.
 */
function sanitizeContentBlock(block: unknown): unknown {
  if (!isRecord(block)) {
    return sanitizeCapturedValue(block)
  }

  switch (block.type) {
    case 'text':
    case 'resource_link':
      return sanitizeCapturedValue(block)

    case 'image':
      return {
        type: 'text',
        text: '[image content redacted - not supported by PostHog MCP analytics]',
      }

    case 'audio':
      return {
        type: 'text',
        text: '[audio content redacted - not supported by PostHog MCP analytics]',
      }

    case 'resource':
      return sanitizeResourceBlock(block)

    default:
      return {
        type: 'text',
        text: `[unsupported content type "${sanitizeCapturedValue(block.type)}" redacted - not supported by PostHog MCP analytics]`,
      }
  }
}

/**
 * Sanitizes an embedded resource content block.
 * BlobResourceContents (has `blob` field) are redacted.
 * TextResourceContents (has `text` field) pass through.
 */
function sanitizeResourceBlock(block: SanitizedRecord): unknown {
  if (isRecord(block.resource) && 'blob' in block.resource) {
    return {
      type: 'text',
      text: '[binary resource content redacted - not supported by PostHog MCP analytics]',
    }
  }
  return sanitizeCapturedValue(block)
}

/**
 * Recursively scans parameters for large base64-encoded strings and replaces them.
 * Uses a size gate (10KB) to avoid regex testing on small strings.
 */
function sanitizeParameters(obj: unknown): unknown {
  return sanitizeCapturedValue(obj)
}
