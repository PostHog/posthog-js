import type { ReadableSpan } from './types'

import { stripContent } from './privacy'
import { redactSpan } from './redact'
import { fitSpan } from './size'

export type PrepareSpanOptions = {
  privacyMode: boolean
  fullAiCapture: boolean
}

/** Applies privacy mode, redaction and the per-request size limit to an AI span before export; undefined drops it. */
export function prepareSpan(span: ReadableSpan, options: PrepareSpanOptions): ReadableSpan | undefined {
  const shareable = options.privacyMode ? stripContent(span) : span
  return fitSpan(redactSpan(shareable, { redactMedia: options.privacyMode || !options.fullAiCapture }))
}
