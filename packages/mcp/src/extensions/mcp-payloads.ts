// Portions of this file are derived from agentcathq/agentcat-typescript-sdk
// (formerly MCPCat/mcpcat-typescript-sdk)
// Copyright (c) 2025 AgentCat, Inc. (formerly MCPcat)
// Licensed under the MIT License: https://github.com/agentcathq/agentcat-typescript-sdk/blob/main/LICENSE

import {
  redactPii,
  sanitizeCapturedValue as sanitizeCoreCapturedValue,
  sanitizeFreeText as sanitizeCoreFreeText,
  sanitizeFreeTextValue as sanitizeCoreFreeTextValue,
  type TextSanitizationOptions,
} from '@posthog/core'
import { cleanRequestMeta } from './request-meta'
import { limitEntries, MAX_BREADTH, MAX_STRING_LENGTH, TRUNCATION_SUFFIX } from './truncation'

const CONTEXT_ARGUMENT_NAME = 'context'
const SANITIZATION_OPTIONS: TextSanitizationOptions = {
  maxStringLength: MAX_STRING_LENGTH,
  truncationSuffix: TRUNCATION_SUFFIX,
}

type JsonRecord = Record<string, unknown>

function isRecord(value: unknown): value is JsonRecord {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export { redactPii }

export function sanitizeFreeText(value: string): string {
  return sanitizeCoreFreeText(value, SANITIZATION_OPTIONS)
}

export function sanitizeCapturedValue(value: unknown): unknown {
  return sanitizeCoreCapturedValue(value, SANITIZATION_OPTIONS)
}

export function sanitizeFreeTextValue(value: unknown): unknown {
  return sanitizeCoreFreeTextValue(value, SANITIZATION_OPTIONS)
}

/**
 * The request as captured: its method and params, without a retry's
 * `inputResponses` and `requestState`, and without the injected `context`
 * argument, which `$mcp_intent` carries. A tool call keeps only its name,
 * arguments, and cleaned `_meta`. The entry and nesting limits apply before
 * sanitizing, so a call with a huge argument object costs what a call at those
 * limits costs.
 */
export function buildCapturedMcpParameters(request: unknown): JsonRecord {
  return sanitizeCapturedValue(limitEntries({ request: pickCapturedFields(request) })) as JsonRecord
}

function pickCapturedFields(request: unknown): unknown {
  if (!isRecord(request)) {
    return request
  }
  const { method, params } = request
  return { method, params: isRecord(params) ? pickCapturedParams(method, params) : params }
}

function pickCapturedParams(method: unknown, params: JsonRecord): JsonRecord {
  // A retry's answers are captured only as `$mcp_input_responses`, and `requestState` is server state.
  const { inputResponses: _inputResponses, requestState: _requestState, _meta, ...rest } = params
  const kept: JsonRecord = method === 'tools/call' ? { name: rest.name, arguments: rest.arguments } : rest
  if (isRecord(kept.arguments)) {
    kept.arguments = argumentsWithoutContext(kept.arguments)
  }
  return { ...kept, _meta: cleanRequestMeta(_meta) }
}

/**
 * The arguments without `context` and without `undefined` values, which the
 * entry limit does not count either. Copies one more than the limit, enough for
 * the limit to see that more remain.
 */
function argumentsWithoutContext(args: JsonRecord): JsonRecord {
  const kept: [string, unknown][] = []
  for (const key of Object.keys(args)) {
    if (kept.length > MAX_BREADTH) {
      break
    }
    const value = key === CONTEXT_ARGUMENT_NAME ? undefined : args[key]
    if (value !== undefined) {
      kept.push([key, value])
    }
  }
  return Object.fromEntries(kept)
}
