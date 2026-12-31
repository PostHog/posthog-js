import { type Logger, type PostHogEventProperties, safeSetTimeout } from '@posthog/core'

import { CaptureError, CaptureLossTally, type CaptureDroppedEvent, describeCaptureLoss } from '@posthog/core/capture-v1'
import type { V1SendDeferral, V1SendOptions } from '@posthog/core/capture-v1'
import { type SerializedV1Event, serializeBuiltV1Event, serializeV1Event, wireProblem } from '@posthog/core/capture-v1'
import type { V1Event } from '@posthog/core/capture-v1'
import type { CaptureEndpoint } from '@posthog/core/capture-v1'
import { removeAiContent } from '@posthog/core/capture-v1'

/** Upper bound on the uuids one local-drop report lists; the message still carries the full count. */
const MAX_REPORTED_LOCAL_DROPS = 100

/** Ceiling for a wait the server asked for with `Retry-After`, matching the sender's own cap. */
const MAX_RETRY_AFTER_WAIT_MS = 30_000

/** What a lane needs from its sender. `V1CaptureSender` implements it. */
export interface CaptureLaneSender {
  send<T extends SerializedV1Event>(events: T[], options?: V1SendOptions<T>): Promise<T[]>
}

export interface CaptureLaneConfig {
  endpoint: CaptureEndpoint
  /** Queue length that starts a flush. */
  flushAt: number
  /** Delay before a flush of queued events; 0 turns the timer off. */
  flushIntervalMs: number
  maxBatchSize: number
  /** When the queue holds this many events, a new event drops the oldest. */
  maxQueueSize: number
  /** A batch stops before an event that would take its serialized bytes past this. */
  targetBatchBytes: number
  /** Events larger than this are dropped before sending. Read as each event is queued and as each batch is built. */
  maxEventBytes: () => number
  /** Whether `maxEventBytes` applies to the whole serialized event or to its `properties` only. */
  maxEventBytesOf: 'event' | 'properties'
  /**
   * Whether an over-size event, or one capture refuses for its size, is sent without its AI content
   * properties instead of being dropped.
   */
  removeAiContentWhenTooLarge: boolean
}

export interface CaptureLaneHooks {
  sender: CaptureLaneSender
  /**
   * Events this lane dropped without sending, at most one report per flush cycle. `summary` is
   * one line with counts and causes only, for when nothing listens.
   */
  onLocalDrops: (errors: CaptureError[], summary: string) => void
  /** Failures the sender did not handle itself. */
  onError: (error: unknown) => void
  /** The messages one flush cycle sent. */
  onFlush: (messages: PostHogEventProperties[]) => void
  /**
   * An over-size event the lane sends without its AI content. Not a loss, so it is not reported as a drop.
   * `limit` is undefined when capture refused the event with a `413`, which names none.
   */
  onAiContentRemoved?: (
    event: string,
    bytesBeforeRemoval: number,
    bytesAfterRemoval: number,
    limit: number | undefined
  ) => void
  /** Each flush the lane starts on its own, from its timer or `flushAt`. */
  onBackgroundFlush?: (flush: Promise<void>) => void
  /** A lane without a flush timer holds queued events (`true`) or has none left (`false`). */
  onHoldingWithoutTimer?: (holding: boolean) => void
  logger: Logger
  now?: () => number
}

interface QueuedEvent extends SerializedV1Event {
  message: PostHogEventProperties
}

type LocalDropReason = 'queueFull' | 'tooLarge' | 'invalid' | 'unserializable'

interface LocalDropTally {
  queueFull: number
  tooLarge: number
  /** The lowest limit a `tooLarge` event was over, as the limit can change before the tally is reported. */
  tooLargeLimit: number
  invalid: number
  unserializable: number
  sample: CaptureDroppedEvent[]
}

const emptyTally = (): LocalDropTally => ({
  queueFull: 0,
  tooLarge: 0,
  tooLargeLimit: Infinity,
  invalid: 0,
  unserializable: 0,
  sample: [],
})

const LOCAL_DROP_DETAILS: Record<LocalDropReason, string> = {
  queueFull: 'queue full',
  tooLarge: 'event too large',
  invalid: 'invalid event',
  unserializable: 'unserializable event',
}

/** An event ready to send, or the uuid and reason of one dropped before sending. */
type CheckedEvent =
  | { event: SerializedV1Event; message?: PostHogEventProperties }
  | { uuid: string; drop: LocalDropReason }

/**
 * One capture endpoint's in-memory queue, flush timer, `flushAt` trigger, batching and
 * in-flight send. Lanes share nothing, so a slow or failing lane never delays, drops
 * or resends another lane's events.
 *
 * Every event is serialized once, on enqueue. Batches are cut by count and by
 * serialized bytes, keeping queue order. An event whose last attempt got no HTTP
 * response, or one the server asked to resend, goes back to the head of the queue
 * for the next flush; every other failure is final and reported by the sender.
 */
export class CaptureLane {
  private readonly config: CaptureLaneConfig
  private readonly hooks: CaptureLaneHooks
  private readonly now: () => number
  private queue: QueuedEvent[] = []
  private flushTimer?: ReturnType<typeof safeSetTimeout>
  private activeFlush: Promise<void> | null = null
  // A flush requested while another is in flight; later requests share it.
  private queuedFlush: Promise<void> | null = null
  private abortController = new AbortController()
  private abortTimer?: ReturnType<typeof safeSetTimeout>
  private localDrops = emptyTally()
  // Events the server accepted, so a drain stops once a pass delivers nothing.
  private acceptedCount = 0
  private holdingWithoutTimer = false
  // Set while a `413` asks for smaller batches; cleared once a batch goes out whole.
  private batchSizeCap?: number
  // When the server asked to wait with `Retry-After`, the time the next timed flush may start.
  private retryAfterUntilMs = 0

  constructor(config: CaptureLaneConfig, hooks: CaptureLaneHooks) {
    this.config = config
    this.hooks = hooks
    this.now = hooks.now ?? Date.now
  }

  get length(): number {
    return this.queue.length
  }

  /** Events the server has accepted, so a host can tell whether sending made progress. */
  get accepted(): number {
    return this.acceptedCount
  }

  enqueue(message: PostHogEventProperties): void {
    const checked = this.check(message)
    if ('drop' in checked) {
      this.recordLocalDrop(checked.uuid, checked.drop)
      // Nothing may follow to flush, and the flush cycle is what reports the drop.
      this.armFlushTimer()
      return
    }
    if (this.queue.length >= this.config.maxQueueSize) {
      this.recordLocalDrop(this.queue.shift()!.uuid, 'queueFull')
    }
    this.queue.push({ ...checked.event, message: checked.message ?? message })

    if (this.queue.length >= this.config.flushAt) {
      this.flushInBackground()
    } else {
      this.armFlushTimer()
    }
    this.reportHolding()
  }

  /** Sends one event now, without queueing. Delivery failures are reported, not thrown. */
  async sendImmediate(message: PostHogEventProperties): Promise<void> {
    const checked = this.check(message)
    if ('drop' in checked) {
      const tally = emptyTally()
      this.addToTally(tally, checked.uuid, checked.drop)
      this.reportTally(tally)
      return
    }
    const event: QueuedEvent = { ...checked.event, message: checked.message ?? message }
    await this.hooks.sender.send([event], { signal: this.abortController.signal, ...this.sizeRefusalOptions() })
  }

  /**
   * Drops an event the client could not read before it reached the lane, as `unserializable`. A
   * queued event's drop is reported with the next flush cycle and an immediate one at once. An
   * event with no uuid yet is counted but not listed.
   */
  dropUnserializable(uuid: string | undefined, immediate: boolean): void {
    if (immediate) {
      const tally = emptyTally()
      this.addToTally(tally, uuid, 'unserializable')
      this.reportTally(tally)
      return
    }
    this.recordLocalDrop(uuid, 'unserializable')
    // Nothing may follow to flush, and the flush cycle is what reports the drop.
    this.armFlushTimer()
  }

  /**
   * Serializes the event and checks its name, ids and size. A value that throws while it is read
   * or written (a getter or `toJSON`) drops only this event. The error is not kept, because its
   * message can carry event data.
   */
  private check(message: PostHogEventProperties): CheckedEvent {
    let event: SerializedV1Event
    try {
      event = serializeV1Event(message)
      if (wireProblem(message)) {
        return { uuid: event.uuid, drop: 'invalid' }
      }
    } catch {
      return { uuid: String(message.uuid), drop: 'unserializable' }
    }
    return this.fit(message, event)
  }

  /** The event as it can be sent under the current limit: as it is, without its AI content, or dropped. */
  private fit(message: PostHogEventProperties, event: SerializedV1Event): CheckedEvent {
    if (!this.isTooLarge(event)) {
      return { event }
    }
    return this.fitWithoutAiContent(message, event) ?? { uuid: event.uuid, drop: 'tooLarge' }
  }

  private fitWithoutAiContent(message: PostHogEventProperties, event: SerializedV1Event): CheckedEvent | undefined {
    if (!this.config.removeAiContentWhenTooLarge) {
      return undefined
    }
    const stripped = this.serializedWithoutAiContent(event)
    if (!stripped || this.isTooLarge(stripped.event)) {
      return undefined
    }
    this.safely(() =>
      this.hooks.onAiContentRemoved?.(
        String(message.event),
        event.propertiesBytes,
        stripped.event.propertiesBytes,
        this.config.maxEventBytes()
      )
    )
    return { event: stripped.event, message: { ...message, properties: stripped.properties } }
  }

  /**
   * The serialized event without its AI content, stripped from its own JSON rather than from the caller's objects,
   * which may have changed since it was serialized. Undefined when it has none or cannot be read.
   */
  private serializedWithoutAiContent(
    event: SerializedV1Event
  ): { event: SerializedV1Event; properties: PostHogEventProperties } | undefined {
    try {
      const serialized: V1Event = JSON.parse(event.json)
      const properties = removeAiContent({ properties: serialized.properties }, event.propertiesBytes)?.properties
      if (typeof properties !== 'object' || properties === null || Array.isArray(properties)) {
        return undefined
      }
      return { event: serializeBuiltV1Event({ ...serialized, properties }), properties }
    } catch {
      return undefined
    }
  }

  private sizeRefusalOptions(): Pick<V1SendOptions<QueuedEvent>, 'stripAiContent'> {
    return this.config.removeAiContentWhenTooLarge
      ? { stripAiContent: (event, limit) => this.stripRefusedAiContent(event, limit) }
      : {}
  }

  /**
   * Strips an event capture refused for its size, in place, so the lane's own references to it see
   * what was sent. Undefined when it has no AI content, or is still over the limit without it.
   */
  private stripRefusedAiContent(event: QueuedEvent, limit: number | undefined): QueuedEvent | undefined {
    const stripped = this.serializedWithoutAiContent(event)
    if (!stripped || this.isTooLarge(stripped.event)) {
      return undefined
    }
    this.safely(() =>
      this.hooks.onAiContentRemoved?.(
        String(event.message.event),
        event.propertiesBytes,
        stripped.event.propertiesBytes,
        limit
      )
    )
    return Object.assign(event, stripped.event, { message: { ...event.message, properties: stripped.properties } })
  }

  /** Sends everything queued when the returned flush starts. Never rejects. */
  flush(): Promise<void> {
    if (this.queuedFlush) {
      return this.queuedFlush
    }
    if (!this.activeFlush) {
      return this.startFlush()
    }
    const queued = this.activeFlush.then(() => {
      this.queuedFlush = null
      return this.startFlush()
    })
    this.queuedFlush = queued
    return queued
  }

  /**
   * Flushes until the queue is empty, a cycle gets no event accepted (a failure stops progress), or `deadlineMs`
   * passes. At the deadline, in-flight and later sends are aborted.
   */
  async drain(deadlineMs: number): Promise<void> {
    this.abortAt(deadlineMs)
    let acceptedBefore: number
    do {
      acceptedBefore = this.acceptedCount
      await this.flush()
    } while (this.queue.length > 0 && this.acceptedCount !== acceptedBefore && !this.abortController.signal.aborted)
  }

  /** Ends a drain without discarding anything: what is still queued waits for the next flush. */
  endDrain(): void {
    clearTimeout(this.abortTimer)
    this.abortTimer = undefined
    if (this.abortController.signal.aborted) {
      this.abortController = new AbortController()
    }
  }

  /**
   * Ends a shutdown: reports and discards what is still queued, and re-arms the lane so
   * calls made after shutdown still send.
   */
  finishShutdown(): void {
    clearTimeout(this.abortTimer)
    this.abortTimer = undefined
    this.clearFlushTimer()
    this.batchSizeCap = undefined
    this.retryAfterUntilMs = 0
    this.reportLocalDrops(this.queue.splice(0))
    if (this.abortController.signal.aborted) {
      this.abortController = new AbortController()
    }
    this.reportHolding()
  }

  private startFlush(): Promise<void> {
    const flush = this.runFlushCycle().finally(() => {
      if (this.activeFlush === flush) {
        this.activeFlush = null
      }
    })
    this.activeFlush = flush
    return flush
  }

  private flushInBackground(): void {
    if (this.queuedFlush) {
      return
    }
    const flush = this.flush()
    this.safely(() => this.hooks.onBackgroundFlush?.(flush))
  }

  private async runFlushCycle(): Promise<void> {
    this.clearFlushTimer()
    // Lets events enqueued in the same burst join this cycle's first batch.
    await Promise.resolve()
    // Events enqueued during this cycle wait for the next one, so a steady stream cannot hold a flush open.
    const budget = this.queue.length
    const sent: PostHogEventProperties[] = []
    let taken = 0
    try {
      while (taken < budget && this.queue.length > 0) {
        const queuedBefore = this.queue.length
        const batch = this.takeBatch()
        const takenNow = queuedBefore - this.queue.length
        if (takenNow === 0) {
          // A batch size that takes nothing (not a positive number) would otherwise spin here forever.
          break
        }
        taken += takenNow
        if (batch.length === 0) {
          continue
        }
        let unsent: QueuedEvent[]
        let deferral: V1SendDeferral | undefined
        try {
          unsent = await this.hooks.sender.send(batch, {
            signal: this.abortController.signal,
            keepUnsent: true,
            onDeferred: (reported) => (deferral = reported),
            ...this.sizeRefusalOptions(),
            onAccepted: (count) => (this.acceptedCount += count),
          })
        } catch (error) {
          // An unexpected sender failure is final for the batch, like any other non-network failure.
          this.safely(() => this.hooks.onError(error))
          continue
        }
        const requeued = new Set(unsent)
        for (const event of batch) {
          if (!requeued.has(event)) {
            sent.push(event.message)
          }
        }
        if (unsent.length > 0) {
          this.applyDeferral(deferral, unsent.length)
          this.requeue(unsent, deferral?.reason)
          // Whatever kept this batch is likely to keep the next one, so the rest waits for the next flush.
          break
        }
        // The batch went out whole, so a batch size a `413` cut earlier is no longer needed.
        this.batchSizeCap = undefined
      }
    } catch (error) {
      this.safely(() => this.hooks.onError(error))
    } finally {
      if (sent.length > 0) {
        this.safely(() => this.hooks.onFlush(sent))
      }
      this.reportLocalDrops()
      if (this.queue.length > 0) {
        this.armFlushTimer()
      }
      this.reportHolding()
    }
  }

  private reportHolding(): void {
    const holding = !this.config.flushIntervalMs && this.queue.length > 0
    if (holding !== this.holdingWithoutTimer) {
      this.holdingWithoutTimer = holding
      this.safely(() => this.hooks.onHoldingWithoutTimer?.(holding))
    }
  }

  private takeBatch(): QueuedEvent[] {
    const batch: QueuedEvent[] = []
    let bytes = 0
    let consumed = 0
    const maxBatchSize = Math.min(this.config.maxBatchSize, this.batchSizeCap ?? Infinity)
    while (consumed < this.queue.length && batch.length < maxBatchSize) {
      const next = this.refit(this.queue[consumed])
      if (!next) {
        consumed++
        continue
      }
      this.queue[consumed] = next
      // Check before appending: the event that would overflow starts the next batch, and an oversized one ships alone.
      if (batch.length > 0 && bytes + next.bytes > this.config.targetBatchBytes) {
        break
      }
      bytes += next.bytes
      batch.push(next)
      consumed++
    }
    this.queue.splice(0, consumed)
    return batch
  }

  /** A queued event checked again, as the limit may have dropped since it was queued; undefined when dropped. */
  private refit(queued: QueuedEvent): QueuedEvent | undefined {
    const checked = this.fit(queued.message, queued)
    if ('drop' in checked) {
      this.recordLocalDrop(checked.uuid, checked.drop)
      return undefined
    }
    return checked.message ? { ...checked.event, message: checked.message } : queued
  }

  private requeue(events: QueuedEvent[], reason = 'network failure'): void {
    this.queue.unshift(...events)
    while (this.queue.length > this.config.maxQueueSize) {
      this.recordLocalDrop(this.queue.shift()!.uuid, 'queueFull')
    }
    this.hooks.logger.debug(
      `Kept ${events.length} event(s) for ${this.config.endpoint} (${reason}); the next flush sends them`
    )
  }

  /**
   * Takes what the sender asked for with the events it kept: a smaller batch after a `413`, and a
   * wait before the next timed flush after a `Retry-After`.
   */
  private applyDeferral(deferral: V1SendDeferral | undefined, keptCount: number): void {
    if (!deferral) {
      return
    }
    if (deferral.tooLarge) {
      this.batchSizeCap = Math.max(1, Math.floor(keptCount / 2))
    }
    if (deferral.retryAfterMs !== undefined && deferral.retryAfterMs > 0) {
      this.retryAfterUntilMs = this.now() + Math.min(deferral.retryAfterMs, MAX_RETRY_AFTER_WAIT_MS)
    }
  }

  private isTooLarge(event: SerializedV1Event): boolean {
    const bytes = this.config.maxEventBytesOf === 'properties' ? event.propertiesBytes : event.bytes
    return bytes > this.config.maxEventBytes()
  }

  private recordLocalDrop(uuid: string | undefined, reason: LocalDropReason): void {
    this.addToTally(this.localDrops, uuid, reason)
  }

  private addToTally(tally: LocalDropTally, uuid: string | undefined, reason: LocalDropReason): void {
    tally[reason]++
    if (reason === 'tooLarge') {
      tally.tooLargeLimit = Math.min(tally.tooLargeLimit, this.config.maxEventBytes())
    }
    if (uuid !== undefined && tally.sample.length < MAX_REPORTED_LOCAL_DROPS) {
      tally.sample.push({ uuid, details: LOCAL_DROP_DETAILS[reason] })
    }
  }

  private reportLocalDrops(leftovers: SerializedV1Event[] = []): void {
    const tally = this.localDrops
    this.localDrops = emptyTally()
    this.reportTally(tally, leftovers)
  }

  /** Reports `tally` and the events still queued at the end of a shutdown together, in one report. */
  private reportTally(tally: LocalDropTally, leftovers: SerializedV1Event[] = []): void {
    const errors: CaptureError[] = []
    const loss = new CaptureLossTally()
    const { endpoint } = this.config
    if (leftovers.length > 0) {
      const error = new CaptureError({
        endpoint,
        requestId: '',
        drops: [],
        retryExhausted: leftovers.map((event) => event.uuid),
      })
      error.message = `${leftovers.length} event(s) for ${endpoint} were still queued when shutdown ended and were not sent`
      errors.push(error)
      loss.add('still queued when shutdown ended', leftovers.length)
    }
    const total = tally.queueFull + tally.tooLarge + tally.invalid + tally.unserializable
    if (total > 0) {
      const { maxQueueSize, maxEventBytesOf } = this.config
      const maxEventBytes = tally.tooLargeLimit
      const reasons: string[] = []
      if (tally.queueFull > 0) {
        reasons.push(`${tally.queueFull} because the queue was full (${maxQueueSize} events)`)
      }
      if (tally.tooLarge > 0) {
        const measured = maxEventBytesOf === 'properties' ? 'properties larger' : 'larger'
        reasons.push(`${tally.tooLarge} with ${measured} than ${maxEventBytes} bytes`)
      }
      if (tally.invalid > 0) {
        reasons.push(`${tally.invalid} with a missing, empty or malformed event name or id`)
      }
      if (tally.unserializable > 0) {
        reasons.push(`${tally.unserializable} with a value that could not be serialized`)
      }
      const error = new CaptureError({ endpoint, requestId: '', drops: tally.sample, retryExhausted: [] })
      error.message = `Dropped ${total} event(s) for ${endpoint} before sending: ${reasons.join(', ')}`
      errors.push(error)
      loss.add(`dropped because the queue was full (${maxQueueSize} events)`, tally.queueFull)
      const measured = maxEventBytesOf === 'properties' ? 'their properties were' : 'they were'
      loss.add(`dropped because ${measured} larger than ${maxEventBytes} bytes`, tally.tooLarge)
      loss.add('dropped because the event name or an id was missing, empty or malformed', tally.invalid)
      loss.add('dropped because a value could not be serialized', tally.unserializable)
    }
    if (errors.length > 0) {
      this.safely(() => this.hooks.onLocalDrops(errors, describeCaptureLoss(endpoint, loss)))
    }
  }

  private armFlushTimer(): void {
    if (this.flushTimer || !this.config.flushIntervalMs) {
      return
    }
    const delayMs = Math.max(this.config.flushIntervalMs, this.retryAfterUntilMs - this.now())
    this.flushTimer = safeSetTimeout(() => {
      this.flushTimer = undefined
      this.flushInBackground()
    }, delayMs)
  }

  private clearFlushTimer(): void {
    clearTimeout(this.flushTimer)
    this.flushTimer = undefined
  }

  private abortAt(deadlineMs: number): void {
    clearTimeout(this.abortTimer)
    const abort = (): void => this.abortController.abort(new Error('PostHog shutdown deadline reached'))
    const delayMs = deadlineMs - this.now()
    if (delayMs <= 0) {
      abort()
      return
    }
    this.abortTimer = safeSetTimeout(abort, delayMs)
  }

  // Hooks run user listeners, which must not break the lane's own bookkeeping.
  private safely(fn: () => void): void {
    try {
      fn()
    } catch (error) {
      this.hooks.logger.error('Capture lane hook failed:', error)
    }
  }
}
