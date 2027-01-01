// Portions of this file are derived from agentcathq/agentcat-typescript-sdk
// (formerly MCPCat/mcpcat-typescript-sdk)
// Copyright (c) 2025 AgentCat, Inc. (formerly MCPcat)
// Licensed under the MIT License: https://github.com/agentcathq/agentcat-typescript-sdk/blob/main/LICENSE

import {
  redactPii,
  shouldRedactKey,
  sanitizeCapturedValue as sanitizeCoreCapturedValue,
  sanitizeFreeText as sanitizeCoreFreeText,
  sanitizeFreeTextValue as sanitizeCoreFreeTextValue,
  type TextSanitizationOptions,
  withSharedUrlWork,
} from '@posthog/core'
import { redactJsonMembers } from './json-members'
import { redactKnownSecrets } from './known-secrets'
import { redactRandomSecrets } from './random-secrets'
import { sanitizeName } from './round-sanitization'
import { limitEntries, renameEntries, MAX_BREADTH, MAX_STRING_LENGTH, TRUNCATION_SUFFIX } from './truncation'

const REDACTED_VALUE = '[redacted]'
const CONTEXT_ARGUMENT_NAME = 'context'
const CAPTURED_REQUEST_FIELDS = ['id', 'jsonrpc', 'method', 'params']
/** For a name, which the random-key check would misread. */
const NAME_OPTIONS: TextSanitizationOptions = {
  maxStringLength: MAX_STRING_LENGTH,
  truncationSuffix: TRUNCATION_SUFFIX,
  redactSecrets: (text) => redactKnownSecrets(redactJsonMembers(text)),
}
const VALUE_OPTIONS: TextSanitizationOptions = {
  ...NAME_OPTIONS,
  redactSecrets: (text) => redactRandomSecrets(redactKnownSecrets(redactJsonMembers(text))),
}

type JsonRecord = Record<string, unknown>

function isRecord(value: unknown): value is JsonRecord {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export { redactPii }

export function sanitizeFreeText(value: string): string {
  return sanitizeCoreFreeText(value, VALUE_OPTIONS)
}

export function sanitizeFreeTextValue(value: unknown): unknown {
  return sanitizeCoreFreeTextValue(value, VALUE_OPTIONS)
}

/** A name's text: the credential passes without the random-key check. Leaves object keys as they are. */
export function sanitizeNameText(value: unknown): unknown {
  return sanitizeCoreCapturedValue(value, NAME_OPTIONS)
}

/** The credential passes over every string, and over every key, which is then cut like any name. */
export function sanitizeCapturedValue(value: unknown): unknown {
  return sanitizeWith(value, VALUE_OPTIONS)
}

/**
 * A host property value: the credential passes without the random-key check. The host chose the
 * value, and that check reads its ids, such as a Clerk `user_…` or an auth0 id, as keys.
 */
export function sanitizeHostValue(value: unknown): unknown {
  return sanitizeWith(value, NAME_OPTIONS)
}

function sanitizeWith(value: unknown, options: TextSanitizationOptions): unknown {
  if (Array.isArray(value)) {
    return value.map((item, index) => withSharedUrlWork(() => sanitizeWith(item, options), value.length - index))
  }
  if (!isRecord(value) || value instanceof Date) {
    return sanitizeCoreCapturedValue(value, options)
  }
  const entries = Object.entries(value)
  const names = new Map<string, string>()
  const sanitized = entries.map(([key, nested], index) =>
    withSharedUrlWork(() => {
      // The key first: a long value can use up the share of its entry.
      names.set(key, sanitizeName(key))
      return [key, shouldRedactKey(key) ? REDACTED_VALUE : sanitizeWith(nested, options)]
    }, entries.length - index)
  )
  return renameEntries(Object.fromEntries(sanitized), (key) => names.get(key) as string)
}

/** Parameters as captured. The name of what was called is a name, not a value. */
export function sanitizeParameters(parameters: unknown): unknown {
  // The name first: long arguments can use up the limit on URL work.
  const calledAs = calledName(parameters)
  const name = calledAs === undefined ? undefined : sanitizeNameText(calledAs)
  const sanitized = sanitizeCapturedValue(parameters)
  const params = isRecord(sanitized) && isRecord(sanitized.request) ? sanitized.request.params : undefined
  if (name !== undefined && isRecord(params)) {
    params.name = name
  }
  return sanitized
}

function calledName(parameters: unknown): string | undefined {
  const request = isRecord(parameters) ? parameters.request : undefined
  const params = isRecord(request) ? request.params : undefined
  return isRecord(params) && typeof params.name === 'string' ? params.name : undefined
}

/**
 * The request as captured: its id, JSON-RPC version, method, and params, without
 * a retry's `inputResponses` and `requestState`, and without the injected
 * `context` argument, which `$mcp_intent` carries. The entry and nesting limits
 * apply before sanitizing, so a call with a huge argument object costs what a
 * call at those limits costs.
 */
export function buildCapturedMcpParameters(request: unknown): JsonRecord {
  return withSharedUrlWork(() =>
    sanitizeParameters(limitEntries({ request: pickCapturedFields(request) }))
  ) as JsonRecord
}

function pickCapturedFields(request: unknown): unknown {
  if (!isRecord(request)) {
    return request
  }
  const fields = Object.fromEntries(
    CAPTURED_REQUEST_FIELDS.filter((key) => key in request).map((key) => [key, request[key]])
  )
  if (isRecord(fields.params)) {
    // A retry's answers are captured only as `$mcp_input_responses`, and `requestState` is server state.
    const { inputResponses: _inputResponses, requestState: _requestState, ...params } = fields.params
    fields.params = isRecord(params.arguments)
      ? { ...params, arguments: argumentsWithoutContext(params.arguments) }
      : params
  }
  return fields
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
