import type { MCPAnalyticsData, McpEvent } from '../types'
import { MCPAnalyticsEventType } from './event-types'
import { INPUT_REQUIRED_ERROR_TYPE } from './input-required'
import { warn } from './logger'
import { getErrorDetails, isErrorType, withoutErrorText } from './posthog-events'
import { sanitizeEvent } from './sanitization'
import { truncateEvent } from './truncation'

/**
 * Applies the host's `classifyError` to a failed tool call. Call it once per call, after the
 * failure is stamped on `event`. A classifier that fails leaves `event` as it was.
 */
export function classifyToolError(event: McpEvent, data: MCPAnalyticsData, error: unknown): void {
  const classify = data.options.classifyError
  if (
    !classify ||
    event.eventType !== MCPAnalyticsEventType.mcpToolsCall ||
    // The framework ended this call before the tool had an outcome of its own.
    event.errorType === INPUT_REQUIRED_ERROR_TYPE
  ) {
    return
  }
  try {
    const classification: unknown = classify({ toolName: event.resourceName ?? '', ...sentErrorDetails(event), error })
    if (typeof classification !== 'object' || classification === null) {
      return
    }
    if (typeof (classification as PromiseLike<unknown>).then === 'function') {
      // Not awaited, so the response isn't held back. A rejection must not reach the host as an
      // unhandled rejection, which ends a Node.js process by default.
      ;(classification as PromiseLike<unknown>).then(undefined, () => {})
      report(data, 'classifyError returned a promise; it must return synchronously, so its value is ignored')
      return
    }
    // Both are read before either is applied, so a getter that throws leaves no half classification.
    const { errorType, expected } = classification as { errorType?: unknown; expected?: unknown }
    if (isErrorType(errorType)) {
      event.errorType = errorType
    }
    if (typeof expected === 'boolean') {
      event.errorExpected = expected
    }
  } catch {
    // Not what it threw, which can repeat the tool's failure text.
    report(data, 'classifyError threw, so its value is ignored')
  }
}

/** A classifier that fails is invisible in the events, so it is reported without a `logger` option too. */
function report(data: MCPAnalyticsData, message: string): void {
  if (data.options.logger) {
    data.logger(message)
  } else {
    warn(message)
  }
}

/** The `$mcp_error_type` and `$mcp_error_message` the event would send as it is now. */
function sentErrorDetails(event: McpEvent): { errorType: string; errorMessage: string } {
  const { eventType, resourceName, errorType, error, withholdErrorText } = event
  const failure: McpEvent = { eventType, resourceName, errorType, error }
  let sent = truncateEvent(sanitizeEvent(failure))
  if (withholdErrorText && sent.error) {
    sent = truncateEvent(withoutErrorText(sent, sent.error))
  }
  const details = getErrorDetails(sent)
  return { errorType: details.errorType ?? 'Error', errorMessage: details.errorMessage ?? '' }
}
