import type { Attributes } from '@opentelemetry/api'
import type { ReadableSpan } from './types'

import { MAX_SPANS_PER_REQUEST, OTEL_REQUEST_BUDGET_BYTES, SPAN_ENVELOPE_BYTES } from './constants'
import { stripContent } from './privacy'
import { withAttributes } from './spans'
import { isToolDefinitionAttribute } from './toolDefinitions'

const CONTENT_REMOVAL_REASON = '$ai_content_removal_reason'
const BYTES_BEFORE_REMOVAL = '$ai_event_bytes_before_removal'
const EVENT_TOO_LARGE = 'event_too_large'
// OTLP JSON wraps each attribute as {"key":…,"value":{"stringValue":…}} and each array element as {"stringValue":…}.
const ATTRIBUTE_OVERHEAD_BYTES = 40
const ARRAY_ELEMENT_OVERHEAD_BYTES = 20
// Each event adds its name, timestamp and the wrapper around its attributes.
const EVENT_OVERHEAD_BYTES = 100

function utf8Bytes(value: string): number {
  let bytes = 0
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code < 0x80) {
      bytes += 1
    } else if (code < 0x800) {
      bytes += 2
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < value.length) {
      bytes += 4
      i++
    } else {
      bytes += 3
    }
  }
  return bytes
}

// Measured as OTLP JSON encodes them, so the escaping of JSON-in-string attributes counts.
function attributeBytes(attributes: Attributes | undefined): number {
  let bytes = 0
  for (const [key, value] of Object.entries(attributes ?? {})) {
    if (value !== undefined) {
      bytes += ATTRIBUTE_OVERHEAD_BYTES + utf8Bytes(JSON.stringify(key)) + utf8Bytes(JSON.stringify(value))
      if (Array.isArray(value)) {
        bytes += value.length * ARRAY_ELEMENT_OVERHEAD_BYTES
      }
    }
  }
  return bytes
}

export function spanBytes(span: ReadableSpan): number {
  let bytes = SPAN_ENVELOPE_BYTES + attributeBytes(span.attributes) + utf8Bytes(span.status?.message ?? '')
  for (const event of span.events ?? []) {
    bytes += EVENT_OVERHEAD_BYTES + utf8Bytes(event.name ?? '') + attributeBytes(event.attributes)
  }
  return bytes
}

// The exporter sends each resource once per request, alongside its spans.
function resourceBytes(span: ReadableSpan): number {
  return attributeBytes(span.resource?.attributes)
}

function withoutToolDefinitions(span: ReadableSpan): ReadableSpan {
  const attributes: Attributes = {}
  for (const [key, value] of Object.entries(span.attributes ?? {})) {
    if (!isToolDefinitionAttribute(key)) {
      attributes[key] = value
    }
  }
  return withAttributes(span, attributes)
}

/** The span, the span without its content when it is too large for one request, or undefined when even that is. */
export function fitSpan(span: ReadableSpan): ReadableSpan | undefined {
  const budget = OTEL_REQUEST_BUDGET_BYTES - resourceBytes(span)
  const bytes = spanBytes(span)
  if (bytes <= budget) {
    return span
  }
  const stripped = withoutToolDefinitions(stripContent(span))
  const fitted = withAttributes(stripped, {
    ...stripped.attributes,
    [CONTENT_REMOVAL_REASON]: EVENT_TOO_LARGE,
    [BYTES_BEFORE_REMOVAL]: bytes,
  })
  const fittedBytes = spanBytes(fitted)
  if (fittedBytes > budget) {
    console.warn(
      `[PostHog] Dropping AI span "${span.name}": ${fittedBytes} bytes without its content, over the ${OTEL_REQUEST_BUDGET_BYTES}-byte request limit.`
    )
    return undefined
  }
  return fitted
}

export function packSpans(spans: ReadableSpan[]): ReadableSpan[][] {
  const chunks: ReadableSpan[][] = []
  let chunk: ReadableSpan[] = []
  let chunkBytes = 0
  let chunkResources = new Set<unknown>()
  for (const span of spans) {
    const newResource = !chunkResources.has(span.resource)
    const bytes = spanBytes(span) + (newResource ? resourceBytes(span) : 0)
    if (chunk.length > 0 && (chunk.length >= MAX_SPANS_PER_REQUEST || chunkBytes + bytes > OTEL_REQUEST_BUDGET_BYTES)) {
      chunks.push(chunk)
      chunk = []
      chunkResources = new Set()
      chunkBytes = newResource ? 0 : resourceBytes(span)
    }
    chunk.push(span)
    chunkResources.add(span.resource)
    chunkBytes += bytes
  }
  if (chunk.length > 0) {
    chunks.push(chunk)
  }
  return chunks
}
