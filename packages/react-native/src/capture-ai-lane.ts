import { safeSetTimeout, uuidv7, type Logger, type PostHogEventProperties } from '@posthog/core'
import {
  canonicalizeUuid,
  removeAiContent,
  serializeBuiltV1Event,
  serializeV1Event,
  utf8Length,
  wireProblem,
  type CaptureDroppedEvent,
  type SerializedV1Event,
  type V1CaptureSender,
  type V1RequestIdentity,
  type V1Event,
  type V1SendDeferral,
} from '@posthog/core/capture-v1'
import type { ExpoFileStorage } from './native-deps'

export const CAPTURE_AI_DEFAULT_MAX_QUEUE_SIZE = 100
export const CAPTURE_AI_DEFAULT_TIMEOUT_MS = 60_000
const CAPTURE_AI_MAX_QUEUE_BYTES = 50 * 1024 * 1024
const CAPTURE_AI_BATCH_BYTE_TARGET = 5 * 1024 * 1024
const MAX_RESEND_WAIT_MS = 30_000
// How many times reading an event's file may fail before the event is dropped.
const MAX_FILE_READ_ATTEMPTS = 3
// What _readFile returns when reading the file threw, so the event stays queued to be read again.
const READ_FAILED = Symbol('read failed')

export interface CaptureAiLaneSettings {
  flushAt: number
  maxBatchSize: number
  flushIntervalMs: number
  maxQueueSize: number
  /**
   * The largest serialized `properties` an event can have to be sent whole, as capture measures them. Read as each
   * event is queued and as each batch is built.
   */
  maxEventBytes: () => number
  /** Resolves once `maxEventBytes` reads the limit an earlier launch stored. Called once stored events have loaded. */
  limitLoaded: () => Promise<void>
}

/**
 * Where queued AI events are stored across launches: each event's JSON in its own file. The folder is the queue: a
 * file's name holds what the queue needs without reading it, and names sort in the order the events were queued.
 */
export interface CaptureAiEventFiles {
  storage: Pick<ExpoFileStorage, 'getItem' | 'setItem' | 'removeItem' | 'keys'>
  suffix: string
  /** The project token whose folder `storage` reads. */
  projectToken: string
}

// The stored AI event files each project token's running lanes hold. Same-token clients share a folder, so a lane
// restores only files no running lane holds, or two clients that flush together send the same stored events twice.
const heldFilesByProjectToken = new Map<string, Set<string>>()

/** A file's name before the suffix: a fresh UUIDv7, then the event's size, properties size and uuid. */
const FILE_NAME =
  /^([0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12})_(\d+)_(\d+)_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/

const fileName = ({ uuid, bytes, propertiesBytes }: QueuedAiEvent, order: string = uuidv7()): string =>
  `${order}_${bytes}_${propertiesBytes}_${uuid}`

/** A queued event. With files, its `json` is let go once its file is written, and read back when its batch is sent. */
type QueuedAiEvent = Omit<SerializedV1Event, 'json'> & { json?: string }

/**
 * The `captureAi()` delivery lane: its own durable queue, flush cycle, resend wait and sender, so a
 * slow or failing AI upload never holds back analytics events, and the reverse. Events are queued
 * already serialized, so each one is serialized once. With `files`, each event is written once to its
 * own file and deleted once it leaves the queue; only each file's name stays in memory, and a batch's
 * events are read from their files when it is sent. Without `files`, the queue is kept in memory.
 */
export class CaptureAiLane {
  private _chain: Promise<void>
  private _automaticFlushQueued = false
  private _flushTimer?: ReturnType<typeof setTimeout>
  private _resendTimer?: ReturnType<typeof setTimeout>
  private _resendAt = 0
  private _resendCount = 0
  // The events the last request left to send again, which a resend of exactly those events sends as a retry of it.
  private _resend?: { events: QueuedAiEvent[]; request: V1RequestIdentity }
  private _shutdownWait?: { timer: ReturnType<typeof setTimeout>; resolve: () => void }
  private _batchSize: number
  // The batch size before a timeout lowered it; each delivered batch doubles `_batchSize` back towards it.
  private _batchSizeBeforeTimeout: number | undefined
  private _stopped = false
  // Aborts the request in flight, including one still being compressed, when the lane stops.
  private _sendAbort?: AbortController
  // Once shutdown starts it sends every resend itself, so no timer may send on its own.
  private _shuttingDown = false
  private _events: QueuedAiEvent[] = []
  private _loaded = false
  private readonly _loadPromise: Promise<void>
  // Each file's name starts with a fresh UUIDv7, so no stored file is ever overwritten.
  private _fileNames = new Map<QueuedAiEvent, string>()
  // File writes and deletes run one at a time, in the order they were queued.
  private _fileOps: Promise<void> = Promise.resolve()
  // JSON for a file whose write hasn't started; deleting the file first drops it, so an evicted event's JSON isn't kept.
  private _unwritten = new Map<string, string>()
  // How many times reading each event's file has failed.
  private _failedReads = new WeakMap<QueuedAiEvent, number>()

  constructor(
    private readonly _files: CaptureAiEventFiles | undefined,
    private readonly _settings: CaptureAiLaneSettings,
    private readonly _sender: () => V1CaptureSender,
    private readonly _logger: Logger,
    private readonly _onLocalDrops: (drops: CaptureDroppedEvent[]) => void
  ) {
    this._batchSize = _settings.maxBatchSize
    // Every drain runs after the load, so a flush before storage has loaded still sends an earlier launch's events, and
    // once the limit is loaded, so they are sized against the limit an earlier launch stored.
    this._loadPromise = this._load().catch((e) => this._logger.error('Loading stored AI events failed:', e))
    this._chain = this._loadPromise
      .then(() => _settings.limitLoaded())
      .catch((e) => this._logger.error('Loading the AI event size limit failed:', e))
  }

  /** Resolves once stored events have loaded and every queued file write and delete has landed. Never rejects. */
  async waitForPersist(): Promise<void> {
    // Events captured while stored events load get their files only once they have.
    if (!this._loaded) {
      await this._loadPromise
    }
    await this._fileOps
  }

  /** Queues an already built and normalized event and returns its uuid as sent; undefined when it is dropped instead. */
  enqueue(message: PostHogEventProperties): string | undefined {
    if (this._stopped) {
      return undefined
    }
    const name = String(message.event)
    const uuid = typeof message.uuid === 'string' ? canonicalizeUuid(message.uuid) : undefined
    const drop = (details: string): undefined => {
      this._onLocalDrops([{ uuid: uuid ?? String(message.uuid), details }])
      return undefined
    }
    // Core gives every event a valid uuid, which the event's file name holds.
    const problem = uuid === undefined ? 'invalid uuid' : wireProblem(message)
    if (problem || uuid === undefined) {
      this._logger.warn(`Dropping AI event "${name}": ${problem}.`)
      return drop('invalid event')
    }
    let event: SerializedV1Event
    const { flushAt } = this._settings
    const maxEventBytes = this._settings.maxEventBytes()
    try {
      event = serializeV1Event({ ...message, uuid })
      const stripped = event.propertiesBytes > maxEventBytes ? withoutAiContent(event) : undefined
      if (stripped && stripped.propertiesBytes <= maxEventBytes) {
        this._logger.warn(
          `Removed the content of AI event "${name}": its ${event.propertiesBytes} bytes of properties are now ${stripped.propertiesBytes} bytes.`
        )
        event = stripped
      }
    } catch (e) {
      // The error's message can carry event data, such as a prompt, so only its type is logged.
      const errorType = e instanceof Error ? e.name : typeof e
      this._logger.error(`Dropping AI event "${name}": it could not be serialized (${errorType}).`)
      return drop('unserializable event')
    }
    if (event.propertiesBytes > maxEventBytes) {
      this._logger.warn(
        `Dropping AI event "${name}": its ${event.propertiesBytes} bytes of properties are over the ${maxEventBytes}-byte limit.`
      )
      return drop('event too large')
    }

    const { queue, queuedBytes } = this._setTrimmedQueue([...this._events, event])
    if (queue.length >= flushAt || queuedBytes >= CAPTURE_AI_BATCH_BYTE_TARGET) {
      this._flushInBackground()
    } else {
      this._scheduleFlush()
    }
    return event.uuid
  }

  /** Sends every queued AI event now, unless the endpoint asked to wait; then it resolves without sending. Never rejects. */
  flush(): Promise<void> {
    return this._queueDrain(false)
  }

  /**
   * Joins a flush already in flight, then sends what is left, waiting out each resend wait that ends within
   * `timeoutMs`. It stops once a flush sends nothing, then stops the lane's timers so nothing sends after shutdown.
   */
  async shutdown(timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs
    this._shuttingDown = true
    this._clearFlushTimer()
    this._clearResendTimer()
    try {
      await this._chain
      while (!this._stopped && this._events.length > 0 && Date.now() < deadline) {
        const holdMs = Math.max(0, this._resendAt - Date.now())
        if (holdMs > 0) {
          if (Date.now() + holdMs >= deadline) {
            return
          }
          await new Promise<void>((resolve) => {
            this._shutdownWait = { timer: safeSetTimeout(resolve, holdMs), resolve }
          })
          this._shutdownWait = undefined
          if (this._stopped) {
            return
          }
          this._resendAt = 0
          continue
        }
        const queued = this._events.length
        await this.flush()
        if (this._events.length >= queued) {
          return
        }
      }
    } finally {
      this.stop()
    }
  }

  stop(): void {
    // What this lane leaves on disk goes back to the folder, for a later same-token client to restore. Only the
    // first stop releases it: by a later one, another lane may hold the same files.
    if (!this._stopped) {
      for (const file of this._fileNames.values()) {
        this._heldFiles()?.delete(file)
      }
    }
    this._stopped = true
    this._sendAbort?.abort()
    this._clearFlushTimer()
    this._clearResendTimer()
    this._resendAt = 0
    if (this._shutdownWait) {
      clearTimeout(this._shutdownWait.timer)
      this._shutdownWait.resolve()
      this._shutdownWait = undefined
    }
  }

  private _flushInBackground(): void {
    if (this._automaticFlushQueued) {
      return
    }
    this._automaticFlushQueued = true
    void this._queueDrain(true)
  }

  private _queueDrain(automatic: boolean): Promise<void> {
    const next = this._chain
      .then(() => {
        if (automatic) {
          this._automaticFlushQueued = false
        }
        return this._drain()
      })
      .catch((e) => this._logger.error('AI event flush failed:', e))
    this._chain = next
    return next
  }

  private async _drain(): Promise<void> {
    this._clearFlushTimer()
    if (this._stopped || Date.now() < this._resendAt) {
      return
    }
    let remaining = this._events.length
    // Events whose read failed in this drain wait for the resend timer instead of being read again at once.
    const failedReads = new Set<QueuedAiEvent>()
    // stop() can run while a request is in flight, when the shutdown deadline passes.
    while (remaining > 0 && !this._stopped) {
      const resend = this._resend
      this._resend = undefined
      // Eviction can break the match; then the events left go out in a new request.
      const exactResend =
        resend !== undefined &&
        this._events.length >= resend.events.length &&
        resend.events.every((item, index) => this._events[index] === item)
      const queued = exactResend
        ? resend.events
        : this._takeBatch(failedReads.size > 0 ? this._events.filter((event) => !failedReads.has(event)) : this._events)
      if (queued.length === 0) {
        break
      }
      const { batch, retried, refitted } = await this._readBatch(queued)
      if (this._stopped) {
        return
      }
      retried.forEach((event) => failedReads.add(event))
      remaining -= queued.length - batch.size
      if (batch.size === 0) {
        await this.waitForPersist()
        continue
      }
      let deferral: V1SendDeferral | undefined
      const sendAbort = (this._sendAbort = new AbortController())
      const kept = await this._sender().send([...batch.keys()], {
        signal: sendAbort.signal,
        keepUnsent: true,
        // A batch missing an unreadable event, or with an event stripped since, is no longer the same request.
        retryOf: exactResend && batch.size === queued.length && !refitted ? resend.request : undefined,
        onDeferred: (reason) => {
          deferral = reason
        },
        stripAiContent: (event) => this._stripRefused(event, batch.get(event)),
      })
      this._sendAbort = undefined
      const keptEvents = new Set(kept)
      const sentEvents = new Set([...batch].filter(([event]) => !keptEvents.has(event)).map(([, item]) => item))
      if (sentEvents.size > 0) {
        this._setQueue(this._events.filter((event) => !sentEvents.has(event)))
      }
      await this.waitForPersist()

      if (!deferral) {
        if (this._batchSizeBeforeTimeout !== undefined) {
          this._batchSize = Math.min(this._batchSizeBeforeTimeout, this._batchSize * 2)
          if (this._batchSize >= this._batchSizeBeforeTimeout) {
            this._batchSizeBeforeTimeout = undefined
          }
        }
        this._resendCount = 0
        this._resendAt = 0
        this._clearResendTimer()
        remaining -= batch.size
        continue
      }
      if (deferral.tooLarge) {
        this._batchSize = Math.max(1, Math.floor(batch.size / 2))
        this._batchSizeBeforeTimeout = undefined
        continue
      }
      // The whole request has one deadline, so a batch too big for the network to upload in time is resent in halves.
      if (deferral.timedOut && batch.size > 1) {
        this._batchSizeBeforeTimeout ??= this._batchSize
        this._batchSize = Math.max(1, Math.floor(batch.size / 2))
        this._scheduleResend(deferral.retryAfterMs)
        return
      }
      const keptInOrder = [...batch].filter(([event]) => keptEvents.has(event)).map(([, item]) => item)
      // A lone event that keeps timing out goes to the back of the queue, so the events behind it still go out.
      if (
        deferral.timedOut &&
        keptInOrder.length === 1 &&
        this._events.length > 1 &&
        this._events.includes(keptInOrder[0])
      ) {
        const [stuck] = keptInOrder
        // In memory only: after a relaunch the folder's order puts it back where it was captured.
        this._setQueue([...this._events.filter((event) => event !== stuck), stuck])
        this._scheduleResend(deferral.retryAfterMs)
        return
      }
      if (keptInOrder.length > 0) {
        this._resend = { events: keptInOrder, request: deferral.request }
      }
      this._scheduleResend(deferral.retryAfterMs)
      return
    }
    if (!this._stopped && this._events.some((event) => failedReads.has(event))) {
      this._scheduleResend(undefined)
    }
  }

  private _takeBatch(queue: QueuedAiEvent[]): QueuedAiEvent[] {
    const batch: QueuedAiEvent[] = []
    let bytes = 0
    for (const event of queue) {
      if (batch.length >= this._batchSize || (batch.length > 0 && bytes + event.bytes > CAPTURE_AI_BATCH_BYTE_TARGET)) {
        break
      }
      batch.push(event)
      bytes += event.bytes
    }
    return batch
  }

  /**
   * The batch's events as sent, each with its queued event. Events whose file is missing or cut off are dropped from
   * the queue. An event whose read threw moves to the back of the queue to be read again, and is dropped once
   * reading it has failed `MAX_FILE_READ_ATTEMPTS` times; `retried` lists those still queued to be read again. An
   * event evicted while its read was pending stays out of the queue. An event over the limit, which can have fallen
   * since the event was queued, is stripped of its AI content and stored again (`refitted`), or dropped when still over
   * it.
   */
  private async _readBatch(queued: QueuedAiEvent[]): Promise<{
    batch: Map<SerializedV1Event, QueuedAiEvent>
    retried: QueuedAiEvent[]
    refitted: boolean
  }> {
    const jsons = await Promise.all(queued.map((item) => item.json ?? this._readFile(item)))
    const batch = new Map<SerializedV1Event, QueuedAiEvent>()
    if (this._stopped) {
      return { batch, retried: [], refitted: false }
    }
    const maxEventBytes = this._settings.maxEventBytes()
    const stillQueued = new Set(this._events)
    const unreadable = new Set<QueuedAiEvent>()
    const tooLarge = new Set<QueuedAiEvent>()
    const retried: QueuedAiEvent[] = []
    let refitted = false
    queued.forEach((item, i) => {
      const json = jsons[i]
      if (json === READ_FAILED) {
        const failures = (this._failedReads.get(item) ?? 0) + 1
        if (failures >= MAX_FILE_READ_ATTEMPTS) {
          unreadable.add(item)
        } else if (stillQueued.has(item)) {
          this._failedReads.set(item, failures)
          retried.push(item)
        }
      } else if (json === undefined) {
        unreadable.add(item)
      } else {
        const event = { uuid: item.uuid, json, bytes: item.bytes, propertiesBytes: item.propertiesBytes }
        if (event.propertiesBytes <= maxEventBytes) {
          batch.set(event, item)
          return
        }
        const stripped = withoutAiContent(event)
        if (!stripped || stripped.propertiesBytes > maxEventBytes) {
          // An event evicted while its read was pending was reported then.
          if (stillQueued.has(item)) {
            tooLarge.add(item)
          }
          return
        }
        this._logger.warn(
          `Removed the content of a queued AI event: its ${event.propertiesBytes} bytes of properties are now ${stripped.propertiesBytes} bytes.`
        )
        this._replaceStored(item, stripped)
        batch.set(stripped, item)
        refitted = true
      }
    })
    if (unreadable.size > 0) {
      this._logger.warn(`Dropping ${unreadable.size} stored AI event(s) that could not be read back.`)
    }
    if (tooLarge.size > 0) {
      this._logger.warn(`Dropping ${tooLarge.size} queued AI event(s) over the ${maxEventBytes}-byte limit.`)
    }
    if (unreadable.size > 0 || tooLarge.size > 0 || retried.length > 0) {
      const moved = new Set(retried)
      // In memory only: after a relaunch the folder's order puts them back where they were captured.
      this._setQueue([
        ...this._events.filter((item) => !unreadable.has(item) && !tooLarge.has(item) && !moved.has(item)),
        ...retried,
      ])
    }
    if (tooLarge.size > 0) {
      this._onLocalDrops([...tooLarge].map(({ uuid }) => ({ uuid, details: 'event too large' })))
    }
    return { batch, retried, refitted }
  }

  /**
   * Strips an event capture refused for its size, in place, as the sender tracks the batch's events by identity, and
   * stores it again so a relaunch sends what was resent. Undefined when it has no AI content, or is still over the
   * limit without it, so it is reported dropped rather than uploaded only to be refused again.
   */
  private _stripRefused(event: SerializedV1Event, item: QueuedAiEvent | undefined): SerializedV1Event | undefined {
    const stripped = item && withoutAiContent(event)
    if (!stripped || stripped.propertiesBytes > this._settings.maxEventBytes()) {
      return undefined
    }
    this._logger.warn(
      `Removed the content of an AI event PostHog refused as too large: its ${event.propertiesBytes} bytes of properties are now ${stripped.propertiesBytes} bytes.`
    )
    this._replaceStored(item, stripped)
    return Object.assign(event, stripped)
  }

  /**
   * Replaces a queued event with its stripped copy. Its file is written again under a name that keeps its place in the
   * queue, and the old file is deleted only once that write lands, so a crash or a failed write leaves a copy of the
   * event rather than none. The write and the delete are one file operation, so `waitForPersist()` waits for both.
   */
  private _replaceStored(item: QueuedAiEvent, stripped: SerializedV1Event): void {
    const file = this._fileNames.get(item)
    Object.assign(item, stripped)
    if (!this._files || !this._loaded || file === undefined) {
      return
    }
    const json = item.json!
    const releaseJson = (stored: boolean): void => {
      if (stored && item.json === json) {
        item.json = undefined
      }
    }
    const renamed = fileName(item, FILE_NAME.exec(file)![1])
    if (renamed === file) {
      // A copy of the same size has the same name, so it overwrites the event's only file, which _setQueue deletes once
      // the event leaves the queue.
      void this._queueFileOp(async () => {
        // A stopped lane no longer holds the file, so a later lane may have sent and deleted it.
        if (!this._stopped && this._fileNames.get(item) === file) {
          releaseJson(await this._setFile(file, json))
        }
      })
      return
    }
    this._fileNames.set(item, renamed)
    this._heldFiles()?.add(renamed)
    this._unwritten.set(renamed, json)
    void this._queueFileOp(async () => {
      const stored = await this._writeUnwritten(renamed)
      releaseJson(stored)
      // A failed write leaves the event in its old file, unless it has left the queue meanwhile.
      if (stored || this._fileNames.get(item) !== renamed) {
        await this._deleteFile(file)
        return
      }
      // stop() released the files this lane held then, which named the event by its new file. Once the old name is
      // back, a stop releases it itself, and a later lane may hold it by the time the delete lands.
      if (this._stopped) {
        this._heldFiles()?.delete(file)
      } else {
        this._fileNames.set(item, file)
      }
      await this._deleteFile(renamed)
    })
  }

  private _scheduleFlush(): void {
    if (this._stopped || this._shuttingDown || this._flushTimer || this._settings.flushIntervalMs <= 0) {
      return
    }
    this._flushTimer = safeSetTimeout(() => {
      this._flushTimer = undefined
      this._flushInBackground()
    }, this._settings.flushIntervalMs)
  }

  private _clearFlushTimer(): void {
    if (this._flushTimer) {
      clearTimeout(this._flushTimer)
      this._flushTimer = undefined
    }
  }

  private _clearResendTimer(): void {
    if (this._resendTimer) {
      clearTimeout(this._resendTimer)
      this._resendTimer = undefined
    }
  }

  private _scheduleResend(retryAfterMs: number | undefined): void {
    if (this._stopped) {
      return
    }
    const jitter = 0.75 + 0.5 * Math.random()
    // Cap before jitter so waits at the ceiling stay spread out.
    const baseMs = Math.min(1000 * 2 ** Math.min(this._resendCount, 5), MAX_RESEND_WAIT_MS)
    const backoffMs = Math.min(baseMs * jitter, MAX_RESEND_WAIT_MS)
    const waitMs =
      retryAfterMs === undefined ? backoffMs : Math.max(backoffMs, Math.min(retryAfterMs, MAX_RESEND_WAIT_MS))
    this._resendCount++
    this._resendAt = Date.now() + waitMs
    this._clearResendTimer()
    if (this._shuttingDown) {
      return
    }
    this._resendTimer = safeSetTimeout(() => {
      this._resendTimer = undefined
      // Timers can fire a little early, which would otherwise leave the hold in place with nothing rescheduled.
      this._resendAt = 0
      this._flushInBackground()
    }, waitMs)
  }

  private async _load(): Promise<void> {
    const restored: QueuedAiEvent[] = []
    try {
      if (this._files) {
        const held = this._heldFiles()!
        const files = (await this._listFiles()).sort()
        for (const file of files) {
          // A lane stopped while listing claims nothing, or the files it claimed would stay held for good.
          if (this._stopped) {
            break
          }
          if (held.has(file)) {
            continue
          }
          held.add(file)
          const [, , bytes, propertiesBytes, uuid] = FILE_NAME.exec(file)!
          const item: QueuedAiEvent = { uuid, bytes: Number(bytes), propertiesBytes: Number(propertiesBytes) }
          this._fileNames.set(item, file)
          restored.push(item)
        }
      }
    } finally {
      this._loaded = true
      // Events captured while stored events loaded go after the earlier launch's, and get their files now.
      if (!this._stopped && (restored.length > 0 || this._events.length > 0)) {
        this._events = [...restored, ...this._events]
        this._setTrimmedQueue([...this._events])
      }
      if (this._events.length > 0) {
        this._scheduleFlush()
      }
    }
  }

  /** The event's JSON from its file, undefined when the file is missing or was cut off mid-write, or READ_FAILED. */
  private async _readFile(item: QueuedAiEvent): Promise<string | undefined | typeof READ_FAILED> {
    const file = this._fileNames.get(item)
    if (!this._files || file === undefined) {
      return undefined
    }
    let json: string | null
    try {
      json = await this._files.storage.getItem(file + this._files.suffix)
    } catch (e) {
      this._logger.error('Reading a stored AI event failed:', e)
      return READ_FAILED
    }
    // A file cut off mid-write is shorter than the size its name records.
    return typeof json === 'string' && utf8Length(json) === item.bytes ? json : undefined
  }

  /** The names of this project's AI event files on disk; none when the directory can't be listed. */
  private async _listFiles(): Promise<string[]> {
    const { storage, suffix } = this._files!
    try {
      return (await storage.keys())
        .filter((key) => key.endsWith(suffix))
        .map((key) => key.slice(0, -suffix.length))
        .filter((file) => FILE_NAME.test(file))
    } catch (e) {
      this._logger.error('Listing stored AI events failed:', e)
      return []
    }
  }

  /** Drops the oldest events beyond the queue's count and byte caps, then stores what is left. */
  private _setTrimmedQueue(queue: QueuedAiEvent[]): { queue: QueuedAiEvent[]; queuedBytes: number } {
    let queuedBytes = queue.reduce((total, item) => total + item.bytes, 0)
    const evicted: CaptureDroppedEvent[] = []
    while (
      queue.length > this._settings.maxQueueSize ||
      (queuedBytes > CAPTURE_AI_MAX_QUEUE_BYTES && queue.length > 1)
    ) {
      const oldest = queue.shift()!
      queuedBytes -= oldest.bytes
      evicted.push({ uuid: oldest.uuid, details: 'queue full' })
    }
    if (evicted.length > 0) {
      this._logger.warn(`AI event queue is full; dropped the oldest ${evicted.length} event(s).`)
    }
    this._setQueue(queue)
    if (evicted.length > 0) {
      this._onLocalDrops(evicted)
    }
    return { queue, queuedBytes }
  }

  private _setQueue(queue: QueuedAiEvent[]): void {
    const previous = this._events
    this._events = queue
    // Until stored events have loaded, the files in use are unknown; _load stores these events once they have.
    if (!this._files || !this._loaded) {
      return
    }
    const kept = new Set(queue)
    for (const event of previous) {
      const file = this._fileNames.get(event)
      if (file !== undefined && !kept.has(event)) {
        // A batch being sent has already read its JSON, so a removed event's copy can go now, not after its write.
        event.json = undefined
        this._fileNames.delete(event)
        this._removeFile(file)
      }
    }
    for (const event of queue) {
      if (!this._fileNames.has(event)) {
        const file = fileName(event)
        this._fileNames.set(event, file)
        this._heldFiles()?.add(file)
        // Only events captured this launch are without a file, and they still hold their JSON.
        void this._storeFile(event, file)
      }
    }
  }

  /**
   * Writes the event's JSON to `file`, then lets go of it unless a stripped copy has replaced it meanwhile. Resolves
   * whether the write landed.
   */
  private _storeFile(event: QueuedAiEvent, file: string): Promise<boolean> {
    const json = event.json!
    return this._writeFile(file, json).then((stored) => {
      if (stored && event.json === json) {
        event.json = undefined
      }
      return stored
    })
  }

  /** Resolves true once `json` is in the file, or false when the write failed or the file was deleted first. */
  private _writeFile(file: string, json: string): Promise<boolean> {
    this._unwritten.set(file, json)
    return this._queueFileOp(() => this._writeUnwritten(file))
  }

  /**
   * Within a file operation: writes the JSON waiting for `file`. False when the write failed or the file was deleted
   * before it began.
   */
  private async _writeUnwritten(file: string): Promise<boolean> {
    const content = this._unwritten.get(file)
    if (content === undefined) {
      return false
    }
    this._unwritten.delete(file)
    return this._setFile(file, content)
  }

  /** Within a file operation: writes `content` to `file`, resolving whether the write landed. */
  private async _setFile(file: string, content: string): Promise<boolean> {
    const { storage, suffix } = this._files!
    try {
      await storage.setItem(file + suffix, content)
      return true
    } catch (e) {
      this._logger.error('Storing an AI event failed:', e)
      return false
    }
  }

  /** Deletes the file once the writes queued before it land; a file whose write hasn't started is never written. */
  private _removeFile(file: string): void {
    if (this._unwritten.delete(file)) {
      this._heldFiles()?.delete(file)
      return
    }
    void this._queueFileOp(() => this._deleteFile(file))
  }

  /** Within a file operation: deletes `file`, then stops holding it. */
  private async _deleteFile(file: string): Promise<void> {
    const { storage, suffix } = this._files!
    try {
      await storage.removeItem(file + suffix)
    } catch (e) {
      this._logger.error('Deleting a stored AI event failed:', e)
    } finally {
      // Held until the delete lands, so a lane loading meanwhile doesn't restore it.
      this._heldFiles()?.delete(file)
    }
  }

  private _heldFiles(): Set<string> | undefined {
    if (!this._files) {
      return undefined
    }
    let held = heldFilesByProjectToken.get(this._files.projectToken)
    if (!held) {
      held = new Set()
      heldFilesByProjectToken.set(this._files.projectToken, held)
    }
    return held
  }

  private _queueFileOp<T>(op: () => Promise<T>): Promise<T> {
    const result = this._fileOps.then(op)
    this._fileOps = result.then(
      () => {},
      () => {}
    )
    return result
  }
}

/**
 * The serialized event without its AI content, stripped from its own JSON rather than from the caller's objects, which
 * may have changed since it was serialized. Undefined when it has none or cannot be read.
 */
function withoutAiContent(event: SerializedV1Event): SerializedV1Event | undefined {
  try {
    const serialized: V1Event = JSON.parse(event.json)
    const properties = removeAiContent({ properties: serialized.properties }, event.propertiesBytes)?.properties
    if (typeof properties !== 'object' || properties === null || Array.isArray(properties)) {
      return undefined
    }
    return serializeBuiltV1Event({ ...serialized, properties })
  } catch {
    return undefined
  }
}
