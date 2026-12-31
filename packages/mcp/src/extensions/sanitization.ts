// Portions of this file are derived from agentcathq/agentcat-typescript-sdk
// (formerly MCPCat/mcpcat-typescript-sdk)
// Copyright (c) 2025 AgentCat, Inc. (formerly MCPcat)
// Licensed under the MIT License: https://github.com/agentcathq/agentcat-typescript-sdk/blob/main/LICENSE

import { withSharedUrlWork } from '@posthog/core'
import type { ErrorProperties, Event, McpEvent } from '../types'
import { MCPAnalyticsEventType } from './event-types'
import { sanitizeCapturedValue, sanitizeFreeText, sanitizeNameText, sanitizeParameters } from './mcp-payloads'
import { sanitizeInputRequests, sanitizeInputResponses, sanitizeName } from './round-sanitization'
import { limitEntries } from './truncation'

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
  const sanitized = withSharedUrlWork(() => sanitizeEventFields(event))
  // These two are as long as a client or a server likes. With limits of their own, neither
  // can blank the other, or the names and the error of the event.
  if (event.parameters != null) {
    sanitized.parameters = withSharedUrlWork(() => sanitizeParameters(limitEntries(event.parameters)))
  }
  if (event.response != null) {
    sanitized.response = withSharedUrlWork(() => sanitizeResponse(limitEntries(event.response)))
  }
  return sanitized
}

function sanitizeEventFields<T extends Event | McpEvent>(event: T): T {
  const result = { ...event }

  // Every event type, not just `resources/read`: the `$exception` sibling
  // carries the same name, and a tool or prompt name is free text an
  // application can spell as a URL too. An unknown tool's name is whatever the
  // agent typed, so it also gets the intent's personal-data redaction.
  if (result.resourceName != null) {
    result.resourceName =
      result.eventType === MCPAnalyticsEventType.mcpUnknownTool
        ? sanitizeFreeText(result.resourceName)
        : (sanitizeNameText(result.resourceName) as string)
  }

  if (result.inputRequests != null) {
    result.inputRequests = sanitizeInputRequests(result.inputRequests)
  }

  if (result.inputRequestMethods != null) {
    result.inputRequestMethods = result.inputRequestMethods.map(sanitizeName)
  }

  if (result.llmModel != null) {
    result.llmModel = sanitizeNameText(result.llmModel) as string
  }

  if (result.errorType != null) {
    result.errorType = sanitizeNameText(result.errorType) as string
  }

  if (result.error != null) {
    result.error = sanitizeExceptionValues(result.error)
  }

  // Last, as a client writes these two and they can use up the limit on URL work.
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

  if (result.inputResponses != null) {
    result.inputResponses = sanitizeInputResponses(result.inputResponses)
  }

  return result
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
      type: sanitizeNameText(exception.type) as string,
      value: sanitizeCapturedValue(exception.value) as string,
      stacktrace: sanitizeNameText(exception.stacktrace) as typeof exception.stacktrace,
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
    // `structuredContent` often repeats the content, so each gets half of the limit.
    const result = withSharedUrlWork(() => sanitizeCapturedValue({ ...response, content: [] }), 2) as SanitizedRecord
    result.content = response.content.map((block, index, blocks) =>
      withSharedUrlWork(() => sanitizeContentBlock(block), blocks.length - index)
    )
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
