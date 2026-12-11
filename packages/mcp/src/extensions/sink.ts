// Portions of this file are derived from agentcathq/agentcat-typescript-sdk
// (formerly MCPCat/mcpcat-typescript-sdk)
// Copyright (c) 2025 AgentCat, Inc. (formerly MCPcat)
// Licensed under the MIT License: https://github.com/agentcathq/agentcat-typescript-sdk/blob/main/LICENSE

import type { PostHog } from 'posthog-node'
import { uuidv7 } from '@posthog/core'

import type { BeforeSendFn, Event, McpEvent } from '../types'
import { clientOptionFields, hasPersonlessDefault, settlePersonProcessing } from './event-options'
import { log, type LoggerFn } from './logger'
import { type PostHogCaptureEvent, buildPostHogCaptureEvents, withoutErrorText } from './posthog-events'
import { newPrefixedId } from './ids'
import { sanitizeEvent } from './sanitization'
import { truncateEvent } from './truncation'

/** `addPendingPromise` is `@internal` in core and `protected` in older posthog-node typings. */
type PendingPromiseQueue = { addPendingPromise?: (promise: Promise<unknown>) => unknown }

/** Per-event toggles consulted by the sink when fanning out an event. */
export interface McpCaptureOptions {
  enableExceptionAutocapture: boolean
  /** Inspect/modify/drop hook applied to each fanned-out payload before capture. */
  beforeSend?: BeforeSendFn
}

/**
 * Runs an MCP event through the full transform: sanitize → truncate → fan out
 * into the `$mcp_*` / `$exception` capture payloads → `beforeSend` → settle
 * person processing into the `process_person_profile` option. Returns
 * `null` (and logs) if a transform stage throws, so the event is dropped rather
 * than partially sent. Individual payloads dropped by `beforeSend` are filtered
 * out of the returned `captures`.
 *
 * This is the single source of truth for the pipeline — both {@link McpEventSink}
 * and the test harness call it, so tests assert on exactly the payloads that
 * reach `posthog.capture()`.
 */
export async function processMcpEvent(
  event: McpEvent,
  options: McpCaptureOptions,
  logger: LoggerFn = log
): Promise<{ event: Event; captures: PostHogCaptureEvent[] } | null> {
  let processed: McpEvent = event

  try {
    processed = sanitizeEvent(processed)
  } catch (err) {
    logger(`Failed to sanitize event: ${err}`)
    return null
  }

  try {
    processed = truncateEvent(processed)
  } catch (err) {
    logger(`Failed to truncate event: ${err}`)
    return null
  }

  // The placeholder names the tool as the limits left it, and is then held to the same limits.
  if (processed.withholdErrorText && processed.error) {
    try {
      processed = truncateEvent(withoutErrorText(processed, processed.error))
    } catch (err) {
      logger(`Failed to withhold error text: ${err}`)
      return null
    }
  }

  processed.id = processed.id || newPrefixedId('evt')
  const fullEvent = processed as Event

  const built = buildPostHogCaptureEvents(fullEvent, {
    enableExceptionAutocapture: options.enableExceptionAutocapture,
  })

  const personlessDefault = hasPersonlessDefault(fullEvent)
  const kept = await applyBeforeSend(built, options.beforeSend, logger)
  const captures = kept.map((capture) => settlePersonProcessing(capture, personlessDefault))

  return { event: fullEvent, captures }
}

/**
 * Runs each payload through `beforeSend`, keeping those it returns and dropping
 * those it nullifies or throws on. No-op (identity) when no hook is configured.
 */
async function applyBeforeSend(
  captures: PostHogCaptureEvent[],
  beforeSend: BeforeSendFn | undefined,
  logger: LoggerFn
): Promise<PostHogCaptureEvent[]> {
  if (!beforeSend) {
    return captures
  }

  const kept: PostHogCaptureEvent[] = []
  for (const capture of captures) {
    try {
      const result = await beforeSend(capture)
      if (result) {
        kept.push(result)
      }
    } catch (err) {
      logger(`beforeSend threw for event ${capture.event}; dropping it: ${err}`)
    }
  }
  return kept
}

/**
 * Wraps a user-supplied `posthog-node` client: runs every MCP event through
 * {@link processMcpEvent} and hands each surviving payload to `posthog.capture()`.
 *
 * The SDK does not own the client lifecycle — the host application constructs
 * the `PostHog` instance and is responsible for `shutdown()` (matching
 * `@posthog/ai`).
 */
export class McpEventSink {
  /** Captures still in the pipeline, i.e. not yet handed to `posthog.capture()`. */
  private readonly pending = new Set<Promise<void>>()

  constructor(
    private readonly posthog: PostHog,
    private readonly logger: LoggerFn = log
  ) {}

  /**
   * Errors at any stage are logged and the event is dropped, never re-thrown
   * into tool code.
   */
  capture(event: McpEvent, options: McpCaptureOptions): Promise<void> {
    const capture = this.processAndCapture(event, options)
    this.pending.add(capture)
    ;(this.posthog as unknown as PendingPromiseQueue).addPendingPromise?.(capture)
    const settle = (): void => {
      this.pending.delete(capture)
    }
    // A second handler pair, so tracking never adds an unhandled rejection of its own.
    capture.then(settle, settle)
    return capture
  }

  /**
   * Resolves once every capture started so far has been handed to `posthog.capture()` or
   * dropped. Captures that start while it waits belong to the next call, so steady traffic
   * on a shared server can't hold it open. Never rejects.
   */
  async settled(): Promise<void> {
    await Promise.allSettled([...this.pending])
  }

  /** Waits for pending captures, then flushes the `posthog-node` queue. Never rejects. */
  async flush(): Promise<void> {
    await this.settled()
    try {
      await this.posthog.flush()
    } catch (err) {
      this.logger(`Failed to flush PostHog events: ${err}`)
    }
  }

  private async processAndCapture(event: McpEvent, options: McpCaptureOptions): Promise<void> {
    const result = await processMcpEvent(event, options, this.logger)
    if (!result) {
      return
    }

    const { event: fullEvent, captures } = result
    try {
      for (const captureEvent of captures) {
        // posthog-node before 5.38.6 replaces `properties.$groups` with the top-level `groups`
        // field, so pass both (https://github.com/PostHog/posthog-js/issues/3888).
        const groups = captureEvent.properties.$groups as Record<string, string> | undefined

        this.posthog.capture({
          distinctId: captureEvent.distinct_id,
          event: captureEvent.event,
          ...clientOptionFields(this.posthog, captureEvent.properties, captureEvent.options),
          ...(groups ? { groups } : {}),
          timestamp: new Date(captureEvent.timestamp),
          uuid: uuidv7(),
        })
      }
      this.logger(
        `Captured PostHog event ${fullEvent.id} | ${fullEvent.eventType} | ${fullEvent.duration} ms | ${
          fullEvent.identifyActorGivenId ? 'identified' : 'anonymous'
        }`
      )
    } catch (err) {
      this.logger(`Failed to capture PostHog event ${fullEvent.id}: ${err}`)
    }
  }
}
