import type { PostHogEventProperties } from '../types'

/** The properties an AI event loses when it is too large to send whole. */
const AI_CONTENT_PROPERTIES: readonly string[] = [
  '$ai_input',
  '$ai_output',
  '$ai_output_choices',
  '$ai_input_state',
  '$ai_output_state',
  '$ai_tools',
]

const CONTENT_REMOVAL_REASON_PROPERTY = '$ai_content_removal_reason'
const BYTES_BEFORE_REMOVAL_PROPERTY = '$ai_event_bytes_before_removal'
const EVENT_TOO_LARGE = 'event_too_large'

/**
 * A copy of the message without its AI content properties and with the removal markers set, or
 * undefined when it carries none of those properties, so there is nothing to remove.
 */
export function removeAiContent(
  message: PostHogEventProperties,
  bytesBeforeRemoval: number
): PostHogEventProperties | undefined {
  const properties = message.properties
  if (typeof properties !== 'object' || properties === null) {
    return undefined
  }
  if (!AI_CONTENT_PROPERTIES.some((name) => name in properties)) {
    return undefined
  }
  const kept = Object.fromEntries(Object.entries(properties).filter(([name]) => !AI_CONTENT_PROPERTIES.includes(name)))
  return {
    ...message,
    properties: {
      ...kept,
      [CONTENT_REMOVAL_REASON_PROPERTY]: EVENT_TOO_LARGE,
      [BYTES_BEFORE_REMOVAL_PROPERTY]: bytesBeforeRemoval,
    },
  }
}
