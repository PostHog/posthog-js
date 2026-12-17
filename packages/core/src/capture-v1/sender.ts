import type { FetchLike, PostHogFetchOptions, PostHogFetchResponse } from '../types'
import { uuidv7 } from '../vendor/uuidv7'

import { AI_EVENT_TOO_BIG, MAX_EVENT_BYTES_HEADER } from './ai-event-cap'
import { type CaptureCodec, type CaptureCompression, webCompressor } from './compression'
import {
  CaptureError,
  CaptureLossTally,
  type CaptureDroppedEvent,
  type CaptureErrorParams,
  describeCaptureLoss,
} from './errors'
import { type SerializedV1Event, buildV1Body } from './serialize'
import type { CaptureEndpoint, V1BatchResponse, V1EventResult } from './types'
import { canonicalizeUuid } from './uuid'

/** Wait before the first retry; each later retry doubles it. */
export const RETRY_BASE_DELAY_MS = 100
/** Ceiling for every retry wait, including one raised by `Retry-After`. */
export const MAX_RETRY_DELAY_MS = 30_000

// Retry waits and request deadlines use ref'd timers, unlike safeSetTimeout, so an
// awaited flush or shutdown keeps the process alive until the send finishes.
/** Settles with `work`, or rejects with an `AbortError` as soon as `signal` aborts. */
async function raceAbort<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) {
    return work
  }
  let onAbort!: () => void
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => {
      const abortError = new Error('Capture V1 request aborted while compressing the body')
      abortError.name = 'AbortError'
      abortError.cause = signal.reason
      reject(abortError)
    }
    if (signal.aborted) {
      onAbort()
    } else {
      signal.addEventListener('abort', onAbort, { once: true })
    }
  })
  try {
    return await Promise.race([work, aborted])
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}

// What a compression that outlasts the request timeout resolves to in encodeBody.
const COMPRESSION_TIMED_OUT = Symbol('compression timed out')

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const onAbort = (): void => {
      clearTimeout(timer)
      resolve()
    }
    // A lane reuses one signal for every send, so a finished wait must not leave its listener behind.
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/** HTTP statuses a capture request is retried on. 404 and 429 can come from a proxy in front of capture. */
const RETRYABLE_STATUSES = new Set([404, 408, 429, 500, 502, 503, 504])

/** Only these redirects keep the method and body, so they are the only ones a capture request follows. */
const FOLLOWED_REDIRECT_STATUSES = new Set([307, 308])
const MAX_REDIRECTS = 5

/** Errors the sender raised for its own request deadline, so a loss summary can call them timeouts. */
const timeoutErrors = new WeakSet<Error>()

/** Drop details for a copy of an event the server dropped as a duplicate of an earlier one in the request. */
export const DUPLICATE_EVENT_UUID = 'duplicate_event_uuid'

export interface V1CaptureSenderConfig {
  host: string
  /** The capture lane this sender posts to. */
  path: CaptureEndpoint
  /** The project token, sent as `Authorization: Bearer <projectToken>`. */
  projectToken: string
  /**
   * @deprecated Pass `projectToken`. Read only when `projectToken` is missing, for SDK builds
   * published before the rename.
   */
  apiKey?: string
  /** The `PostHog-Sdk-Info` library name. PostHog fills `$lib` from it only for an event that has no `$lib`. */
  libraryId: string
  libraryVersion: string
  /** Value for the `User-Agent` header, if the runtime allows setting it. */
  userAgent?: string
  /** Extra headers sent on every request. A header the sender sets itself always wins, whatever its case. */
  extraHeaders?: Record<string, string>
  historicalMigration: boolean
  /** The body encoding; a body that fails to compress is sent uncompressed. */
  compression: CaptureCompression
  requestTimeoutMs: number
  /** Retries after the first attempt. */
  maxRetries: number
  isDebug?: boolean
}

export interface V1CaptureSenderHooks {
  fetch: FetchLike
  /**
   * Surfaces partial/terminal delivery failures on the client error channel, at most once per
   * batch. `summary` is one line with counts and causes only, for when nothing listens.
   */
  onError: (error: CaptureError, summary: string) => void
  now?: () => number
  /** Waits between attempts. The sender stops waiting when `signal` aborts, even if this does not. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  generateRequestId?: () => string
  /** Uniform in [0, 1); sets the jitter of each retry wait. */
  random?: () => number
  compress?: (payload: string, codec: CaptureCodec) => Promise<Uint8Array | null>
  /**
   * Called with the `PostHog-Max-Event-Bytes` header of every response, whatever its status, and with the
   * `limit` of every `ai_event_too_big` drop. The value is unvalidated; `AiEventCap.observe` takes it as is.
   */
  onMaxEventBytes?: (value: unknown) => void
}

export interface V1SendOptions<T extends SerializedV1Event = SerializedV1Event> {
  /** Aborting stops the current attempt and every later one; the pending events come back as unsent. */
  signal?: AbortSignal
  /**
   * When true, events whose last attempt got no HTTP response (or were cut off by `signal`) are
   * returned to the caller unreported, so it can queue them again. When false they are reported
   * as undelivered.
   */
  keepUnsent?: boolean
  /**
   * For an SDK with a durable queue. When set, events the server asked to resend (a retryable
   * status or `retry` results on the last attempt) and a batch of more than one event that got a
   * `413` are returned to the caller unreported, and this is called once with why, so the caller can
   * wait or halve the batch before sending them again. Unsent events (`keepUnsent`) also call it.
   */
  onDeferred?: (deferral: V1SendDeferral) => void
  /**
   * The request these events were kept from, when they are exactly the events it left to send again.
   * The send reuses its request ID and `created_at` and continues its attempt numbers.
   */
  retryOf?: V1RequestIdentity
  /**
   * For the AI endpoint. Receives an event capture refused for its size, an `ai_event_too_big` drop or a `413`
   * for a request of only that event, at most once per send, with the drop's `limit` if it has one. Returns the
   * event without its AI content, or undefined when it has none. The returned event takes the refused one's
   * place: it goes out on the batch's next attempt even past the retry budget, without a wait unless retry
   * events go with it, and is what the send returns if it is kept. A caller that tracks its events by identity
   * must strip in place and return the same object. A refusal with nothing to remove is reported as before.
   */
  stripAiContent?: (event: T, limit: number | undefined) => T | undefined
  /** Called after each 2xx response with how many events the server accepted, so a caller can tell a pass made progress. */
  onAccepted?: (count: number) => void
}

/** A capture request's identity, which a resend of the same events keeps. */
export interface V1RequestIdentity {
  requestId: string
  /** The batch's `created_at`. */
  createdAt: string
  /** The `PostHog-Attempt` of the request's last attempt. */
  attempt: number
}

export interface V1SendDeferral {
  /** Why the events were kept, such as `HTTP 404`, for logs. */
  reason: string
  /** The server's `Retry-After`, when the last response carried one. */
  retryAfterMs?: number
  /** The batch got a `413` and should be resent in smaller batches. */
  tooLarge: boolean
  /** The last attempt hit `requestTimeoutMs` before a response was read. */
  timedOut?: boolean
  /** The request the events were kept from, for a resend of exactly those events to pass as `retryOf`. */
  request: V1RequestIdentity
}

interface RedirectOutcome {
  response: PostHogFetchResponse
  /** Set when `response` is a redirect the sender does not follow. */
  redirectFailure?: string
}

interface V1CaptureAttempt extends RedirectOutcome {
  signal: AbortSignal
  waitFor<T>(operation: Promise<T>): Promise<T>
  cancelBody: () => Promise<void>
  cleanup: () => void
}

/**
 * Sends already-serialized events to one Capture V1 lane (`config.path`),
 * owning the full attempt loop: per-event partial retry, exponential backoff
 * clamped against `Retry-After`, v1 status classification, and surfacing drops
 * / undelivered events on the error channel. Used by both the batched and
 * immediate send paths.
 *
 * Never throws for a handled outcome: after exhausting its own attempt budget it
 * reports the failure via `onError` and resolves. Only events that never got an
 * HTTP response can come back to the caller, and only with `keepUnsent`.
 */
export class V1CaptureSender {
  private readonly config: V1CaptureSenderConfig
  private readonly hostOrigin: string | undefined
  private readonly fetchFn: FetchLike
  private readonly onError: (error: CaptureError, summary: string) => void
  private readonly now: () => number
  private readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>
  private readonly generateRequestId: () => string
  private readonly random: () => number
  private readonly compress: (payload: string, codec: CaptureCodec) => Promise<Uint8Array | null>
  private readonly onMaxEventBytes: ((value: unknown) => void) | undefined

  constructor(config: V1CaptureSenderConfig, hooks: V1CaptureSenderHooks) {
    this.config = config
    this.hostOrigin = originOf(config.host)
    this.fetchFn = hooks.fetch
    this.onError = hooks.onError
    this.now = hooks.now ?? Date.now
    this.sleep = hooks.sleep ?? abortableSleep
    this.generateRequestId = hooks.generateRequestId ?? uuidv7
    this.random = hooks.random ?? Math.random
    this.compress = hooks.compress ?? webCompressor.compress
    this.onMaxEventBytes = hooks.onMaxEventBytes
  }

  /** Sends `events` and resolves with the ones to queue again (always empty unless `keepUnsent`). */
  async send<T extends SerializedV1Event>(events: T[], options: V1SendOptions<T> = {}): Promise<T[]> {
    if (events.length === 0) {
      return []
    }

    const { signal, keepUnsent = false, onDeferred, retryOf, stripAiContent, onAccepted } = options
    const requestId = retryOf?.requestId ?? this.generateRequestId()
    // created_at is generated once and stays stable across every retry.
    const createdAt = retryOf?.createdAt ?? new Date(this.now()).toISOString()
    const attemptsBefore = retryOf?.attempt ?? 0
    let lastAttempt = attemptsBefore
    const url = `${this.config.host}${this.config.path}`
    const drops: CaptureDroppedEvent[] = []
    const loss = new CaptureLossTally()
    // Retry events whose budget ran out while a size resend still had an attempt to make.
    const exhausted: string[] = []
    let pending = events

    const resentForSize = new Set<string>()
    const stripForResend = (event: T, limit?: number): T | undefined => {
      if (!stripAiContent || resentForSize.has(event.uuid)) {
        return undefined
      }
      resentForSize.add(event.uuid)
      return stripAiContent(event, limit)
    }

    const unsent = (cause: unknown, failure: string): T[] => {
      if (keepUnsent) {
        this.surfacePartialDrops(requestId, drops, loss, exhausted)
        const timedOut = cause instanceof Error && timeoutErrors.has(cause)
        onDeferred?.({
          reason: failure,
          tooLarge: false,
          ...(timedOut ? { timedOut } : {}),
          request: { requestId, createdAt, attempt: lastAttempt },
        })
        return pending
      }
      this.surfaceBatchFailure(requestId, drops, exhausted, pending, cause, loss, failure)
      return []
    }
    const deferred = (kept: T[], deferral: Omit<V1SendDeferral, 'request'>): T[] => {
      this.surfacePartialDrops(requestId, drops, loss, exhausted)
      onDeferred?.({ ...deferral, request: { requestId, createdAt, attempt: lastAttempt } })
      return kept
    }

    // Always make one attempt, so a bad budget reports a delivery error instead of dropping the batch silently.
    const { maxRetries } = this.config
    let maxAttempts = (Number.isInteger(maxRetries) && maxRetries > 0 ? maxRetries : 0) + 1
    // A size resend adds an attempt instead of spending one, so backoff counts retries, not attempts.
    let retries = 0
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (signal?.aborted) {
        return unsent(signal.reason, 'not sent: aborted')
      }
      const isLastAttempt = attempt === maxAttempts
      const payload = buildV1Body(pending, { createdAt, historicalMigration: this.config.historicalMigration })

      let captureAttempt: V1CaptureAttempt | undefined
      let retryDelayMs: number | undefined
      try {
        lastAttempt = attemptsBefore + attempt
        captureAttempt = await this.sendOnce(url, payload, lastAttempt, requestId, signal)
        const { response, signal: attemptSignal, redirectFailure } = captureAttempt
        const { status } = response
        this.onMaxEventBytes?.(response.headers?.get(MAX_EVENT_BYTES_HEADER))
        if (redirectFailure !== undefined) {
          await captureAttempt.waitFor(captureAttempt.cancelBody()).catch(() => {})
          const failure = `failed on a redirect it does not follow (HTTP ${status})`
          this.surfaceBatchFailure(requestId, drops, exhausted, pending, new Error(redirectFailure), loss, failure)
          return []
        }
        if (status < 200 || status >= 300) {
          const tooLarge = status === 413 && pending.length > 1
          const stripped = status === 413 && pending.length === 1 ? stripForResend(pending[0]) : undefined
          if (stripped) {
            await captureAttempt.waitFor(captureAttempt.cancelBody()).catch(() => {})
            pending = [stripped]
            maxAttempts++
          } else if (onDeferred && (tooLarge || (isLastAttempt && RETRYABLE_STATUSES.has(status)))) {
            const retryAfterMs = this.parseRetryAfter(response)
            await captureAttempt.waitFor(captureAttempt.cancelBody()).catch(() => {})
            return deferred(pending, { reason: `HTTP ${status}`, retryAfterMs, tooLarge })
          } else if (!isLastAttempt && RETRYABLE_STATUSES.has(status)) {
            const retryAfterMs = this.parseRetryAfter(response)
            await captureAttempt.waitFor(captureAttempt.cancelBody()).catch(() => {})
            retryDelayMs = this.backoffDelay(++retries, retryAfterMs)
          } else {
            const httpError = await this.buildHttpError(response, status, captureAttempt.waitFor)
            const failure = `failed with HTTP ${status}`
            this.surfaceBatchFailure(requestId, drops, exhausted, pending, httpError, loss, failure)
            return []
          }
        } else {
          let parsed: V1BatchResponse
          try {
            parsed = await captureAttempt.waitFor(this.parseResponse(response))
          } catch (error) {
            if (attemptSignal.aborted) {
              throw error
            }
            // A 2xx without a readable results map is terminal — re-sending against a broken success would loop forever.
            this.surfaceBatchFailure(
              requestId,
              drops,
              exhausted,
              pending,
              new Error(`Capture V1 returned an unparseable ${status} response body`),
              loss,
              `failed with an unreadable response (HTTP ${status})`
            )
            return []
          }

          const dropsBefore = drops.length
          const { retryable, resend } = this.classify(pending, parsed, drops, stripForResend)
          const accepted = pending.length - (drops.length - dropsBefore) - retryable.length - resend.length
          if (accepted > 0) {
            onAccepted?.(accepted)
          }
          for (const drop of drops.slice(dropsBefore)) {
            const cause = drop.details === DUPLICATE_EVENT_UUID ? 'dropped as duplicate uuids' : 'dropped by the server'
            loss.add(`${cause} (HTTP ${status})`, 1)
          }
          if (isLastAttempt && retryable.length > 0) {
            if (onDeferred) {
              return deferred([...retryable, ...resend], {
                reason: 'the server asked to retry them',
                retryAfterMs: this.parseRetryAfter(response),
                tooLarge: false,
              })
            }
            loss.add(`still marked for retry after ${maxAttempts} attempt(s) (HTTP ${status})`, retryable.length)
            exhausted.push(...uuidsOf(retryable))
          }
          const next = isLastAttempt ? resend : [...retryable, ...resend]
          if (next.length === 0) {
            this.surfacePartialDrops(requestId, drops, loss, exhausted)
            return []
          }
          pending = next
          if (isLastAttempt || retryable.length === 0) {
            maxAttempts++
          } else {
            // A 200 partial-retry body can also carry Retry-After (e.g. rate-limited
            // retry events); honor it as a minimum the same way as on a retryable status.
            const retryAfterMs = this.parseRetryAfter(response)
            retryDelayMs = this.backoffDelay(++retries, retryAfterMs)
          }
        }
      } catch (transportError) {
        if (captureAttempt && !captureAttempt.signal.aborted) {
          throw transportError
        }
        // Connection/timeouts, including a timeout while consuming the response body,
        // are retried until the budget runs out.
        if (isLastAttempt || signal?.aborted) {
          return unsent(transportError, this.describeTransportFailure(transportError, signal))
        }
        retryDelayMs = this.backoffDelay(++retries)
      } finally {
        captureAttempt?.cleanup()
      }

      if (retryDelayMs !== undefined) {
        await this.sleepUnlessAborted(retryDelayMs, signal)
      }
    }
    return []
  }

  private async sleepUnlessAborted(ms: number, signal: AbortSignal | undefined): Promise<void> {
    if (!signal) {
      return this.sleep(ms)
    }
    if (signal.aborted) {
      return
    }
    let onAbort!: () => void
    const aborted = new Promise<void>((resolve) => {
      onAbort = resolve
      signal.addEventListener('abort', onAbort, { once: true })
    })
    try {
      await Promise.race([this.sleep(ms, signal), aborted])
    } finally {
      signal.removeEventListener('abort', onAbort)
    }
  }

  private async sendOnce(
    url: string,
    payload: string,
    attempt: number,
    requestId: string,
    externalSignal: AbortSignal | undefined
  ): Promise<V1CaptureAttempt> {
    // Compression runs on the libuv pool, so a busy pool must not hold the request past an external deadline.
    const { body, contentEncoding } = await this.encodeBody(payload, externalSignal)
    // Built after compression, so the request timestamp is when the request starts.
    const headers = this.buildHeaders(attempt, requestId)
    if (contentEncoding) {
      headers['Content-Encoding'] = contentEncoding
    }

    const controller = new AbortController()
    let timeoutPhase = 'waiting for response headers'
    let timer: ReturnType<typeof setTimeout> | undefined
    let onExternalAbort: (() => void) | undefined
    const stopListening = (): void => {
      if (onExternalAbort) {
        externalSignal?.removeEventListener('abort', onExternalAbort)
      }
    }
    // hooks.fetch is user-injectable, so it may ignore an abort signal while
    // resolving headers or reading the body. Race both phases against the same
    // deadline rather than relying only on standards-compliant fetch behavior.
    const deadline = new Promise<never>((_resolve, reject) => {
      const abortWith = (error: Error): void => {
        // Reject first so this phase-specific error wins even when an abort-aware
        // custom fetch rejects synchronously from the abort event.
        reject(error)
        controller.abort(error)
      }
      timer = setTimeout(() => {
        const timeoutError = new Error(
          `Capture V1 request timed out ${timeoutPhase} after ${this.config.requestTimeoutMs}ms`
        )
        timeoutError.name = 'AbortError'
        timeoutErrors.add(timeoutError)
        abortWith(timeoutError)
      }, this.config.requestTimeoutMs)
      if (externalSignal) {
        onExternalAbort = () => {
          const abortError = new Error(`Capture V1 request aborted ${timeoutPhase}`)
          abortError.name = 'AbortError'
          abortError.cause = externalSignal.reason
          abortWith(abortError)
        }
        if (externalSignal.aborted) {
          onExternalAbort()
        } else {
          externalSignal.addEventListener('abort', onExternalAbort, { once: true })
        }
      }
    })
    // Keeps an early abort from surfacing as an unhandled rejection before the race below observes it.
    deadline.catch(() => {})
    try {
      const fetchPromise = this.fetchFollowingRedirects(url, headers, body, controller.signal)
      let responseAccepted = false
      void fetchPromise
        .then((late) => {
          if (controller.signal.aborted && !responseAccepted) {
            // An injected fetch may ignore abort and resolve after the deadline.
            // Cancel its otherwise unreachable body to release any held resources.
            void this.cancelBody(late.response)
          }
        })
        .catch(() => {})
      const { response, redirectFailure } = await Promise.race([fetchPromise, deadline])
      responseAccepted = true
      timeoutPhase = 'while reading the response body'
      let cleanedUp = false
      let cancellation: Promise<void> | undefined
      const cancelBody = (): Promise<void> => (cancellation ??= this.cancelBody(response))
      return {
        response,
        redirectFailure,
        signal: controller.signal,
        waitFor: <T>(operation: Promise<T>) => Promise.race([operation, deadline]),
        cancelBody,
        cleanup: () => {
          if (cleanedUp) {
            return
          }
          cleanedUp = true
          clearTimeout(timer)
          stopListening()
          if (controller.signal.aborted) {
            // The attempt deadline has already elapsed, so cleanup cannot wait
            // for a custom response body's cancellation promise to settle.
            void cancelBody()
          }
        },
      }
    } catch (error) {
      clearTimeout(timer)
      stopListening()
      throw error
    }
  }

  /**
   * Sends with `redirect: 'manual'` and follows 307 and 308 to the configured host's origin, at most
   * `MAX_REDIRECTS` times, with the same method, headers and body. A fetch that follows redirects
   * itself still works: its final response is not a redirect.
   */
  private async fetchFollowingRedirects(
    url: string,
    headers: PostHogFetchOptions['headers'],
    body: string | Uint8Array,
    signal: AbortSignal
  ): Promise<RedirectOutcome> {
    let target = url
    for (let redirects = 0; ; redirects++) {
      const response = await this.fetchFn(target, {
        method: 'POST',
        headers,
        // A fresh copy per request: fetch may detach a byte body it has sent.
        body: typeof body === 'string' ? body : body.slice(),
        signal,
        redirect: 'manual',
      })
      const { status } = response
      if (status < 300 || status >= 400) {
        return { response }
      }
      if (!FOLLOWED_REDIRECT_STATUSES.has(status)) {
        return {
          response,
          redirectFailure: `Capture V1 request got an HTTP ${status} redirect, which it does not follow`,
        }
      }
      if (redirects === MAX_REDIRECTS) {
        return { response, redirectFailure: `Capture V1 request was redirected more than ${MAX_REDIRECTS} times` }
      }
      const next = resolveLocation(response.headers?.get('Location'), target)
      if (next === undefined || originOf(next) !== this.hostOrigin) {
        return {
          response,
          redirectFailure: `Capture V1 request got an HTTP ${status} redirect away from the configured host`,
        }
      }
      void this.cancelBody(response)
      // An injected fetch may ignore abort, so stop the chain here.
      if (signal.aborted) {
        throw signal.reason
      }
      target = next
    }
  }

  /** Compresses `payload` with the configured codec; `contentEncoding` names the codec when it compressed. */
  private async encodeBody(
    payload: string,
    signal: AbortSignal | undefined
  ): Promise<{ body: string | Uint8Array; contentEncoding?: string }> {
    const codec = this.config.compression
    if (codec === 'none') {
      return { body: payload }
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const compression = this.compress(payload, codec)
      // A compressor that settles after the deadline is ignored, so it can't start a request late.
      compression.catch(() => {})
      const timedOut = new Promise<typeof COMPRESSION_TIMED_OUT>((resolve) => {
        timer = setTimeout(() => resolve(COMPRESSION_TIMED_OUT), this.config.requestTimeoutMs)
      })
      const compressed = await raceAbort(Promise.race([compression, timedOut]), signal)
      if (compressed === COMPRESSION_TIMED_OUT) {
        if (this.config.isDebug) {
          console.error(
            `Capture request body ${codec} compression took over ${this.config.requestTimeoutMs}ms, sending it uncompressed`
          )
        }
      } else if (compressed !== null) {
        return { body: compressed, contentEncoding: codec }
      }
    } catch (error) {
      if (signal?.aborted) {
        throw error
      }
      if (this.config.isDebug) {
        console.error(`Failed to ${codec} compress the capture request body`, error)
      }
    } finally {
      clearTimeout(timer)
    }
    return { body: payload }
  }

  private buildHeaders(attempt: number, requestId: string): PostHogFetchOptions['headers'] {
    const sdkInfo = `${this.config.libraryId}/${this.config.libraryVersion}`
    const headers: { [key: string]: string } = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${this.config.projectToken ?? this.config.apiKey}`,
      'PostHog-Sdk-Info': sdkInfo,
      'PostHog-Attempt': String(attempt),
      'PostHog-Request-Id': requestId,
      // Regenerated per attempt — a per-attempt wall-clock stamp, unlike Request-Id / created_at.
      'PostHog-Request-Timestamp': new Date(this.now()).toISOString(),
    }
    if (this.config.userAgent) {
      headers['User-Agent'] = this.config.userAgent
    }
    const extraHeaders = this.config.extraHeaders
    if (extraHeaders) {
      const reserved = new Set([
        'user-agent',
        'content-encoding',
        ...Object.keys(headers).map((name) => name.toLowerCase()),
      ])
      for (const [name, value] of Object.entries(extraHeaders)) {
        if (!reserved.has(name.toLowerCase())) {
          headers[name] = value
        }
      }
    }
    return headers
  }

  /**
   * Partition the pending events against a 2xx result map: `drop` accumulates as
   * a terminal failure, `retry` is returned for the next attempt, an
   * `ai_event_too_big` drop that `stripForResend` strips is returned to resend,
   * and `ok`/`warning`/unknown/absent are terminal successes.
   */
  private classify<T extends SerializedV1Event>(
    pending: T[],
    parsed: V1BatchResponse,
    drops: CaptureDroppedEvent[],
    stripForResend: (event: T, limit?: number) => T | undefined
  ): { retryable: T[]; resend: T[] } {
    // Events carry canonical uuids, so results match by the canonical form of the server's keys.
    const results = new Map<string, V1EventResult>()
    for (const [uuid, result] of Object.entries(parsed.results)) {
      results.set(canonicalizeUuid(uuid) ?? uuid, result)
    }
    const retryable: T[] = []
    const resend: T[] = []
    // Only built when a result reports duplicates, so the usual response costs nothing extra.
    let copiesSeen: Map<string, number> | undefined
    for (const event of pending) {
      const result = results.get(event.uuid)
      if (!result) {
        continue
      }
      const duplicates = result.duplicates_dropped
      if (typeof duplicates === 'number' && Number.isSafeInteger(duplicates) && duplicates > 0) {
        copiesSeen ??= new Map()
        const copy = copiesSeen.get(event.uuid) ?? 0
        copiesSeen.set(event.uuid, copy + 1)
        // The first copy takes the result; the next `duplicates` copies are the ones the server dropped.
        if (copy >= 1 && copy <= duplicates) {
          drops.push({ uuid: event.uuid, details: DUPLICATE_EVENT_UUID })
          continue
        }
      }
      if (result.result === 'drop' && result.details === AI_EVENT_TOO_BIG) {
        this.onMaxEventBytes?.(result.limit)
        const stripped = stripForResend(event, typeof result.limit === 'number' ? result.limit : undefined)
        if (stripped) {
          resend.push(stripped)
          continue
        }
      }
      if (result.result === 'drop') {
        drops.push({ uuid: event.uuid, details: result.details ?? undefined })
      } else if (result.result === 'retry') {
        retryable.push(event)
      }
      // ok / warning / unknown codes are terminal successes.
    }
    return { retryable, resend }
  }

  /** The wait after failed attempt `attempt` (1-based): jittered exponential backoff, raised to `Retry-After`. */
  private backoffDelay(retry: number, retryAfterMs?: number): number {
    const jitter = 0.75 + 0.5 * this.random()
    const backoff = Math.min(RETRY_BASE_DELAY_MS * 2 ** (retry - 1) * jitter, MAX_RETRY_DELAY_MS)
    if (retryAfterMs === undefined) {
      return backoff
    }
    // Compared after jitter, so jitter can never make the wait shorter than Retry-After.
    return Math.max(backoff, Math.min(retryAfterMs, MAX_RETRY_DELAY_MS))
  }

  /** Parse `Retry-After` (delta-seconds or HTTP-date). Non-positive/past values are ignored. */
  private parseRetryAfter(response: PostHogFetchResponse): number | undefined {
    const raw = response.headers?.get('Retry-After')
    if (!raw) {
      return undefined
    }
    const trimmed = raw.trim()
    if (/^\d+$/.test(trimmed)) {
      const seconds = parseInt(trimmed, 10)
      return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined
    }
    const dateMs = Date.parse(trimmed)
    if (Number.isNaN(dateMs)) {
      return undefined
    }
    const delta = dateMs - this.now()
    return delta > 0 ? delta : undefined
  }

  private async parseResponse(response: PostHogFetchResponse): Promise<V1BatchResponse> {
    const text = await response.text()
    const parsed = JSON.parse(text)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error('unexpected response shape')
    }
    const results = (parsed as { results?: unknown }).results
    if (typeof results !== 'object' || results === null || Array.isArray(results)) {
      throw new Error('unexpected results shape')
    }
    return { results: results as V1BatchResponse['results'] }
  }

  private async buildHttpError(
    response: PostHogFetchResponse,
    status: number,
    waitFor: V1CaptureAttempt['waitFor']
  ): Promise<Error> {
    let bodyText = ''
    try {
      bodyText = (await waitFor(response.text())).slice(0, 512)
    } catch {
      // best-effort; a missing or timed-out body should not mask the status
    }
    const suffix = bodyText ? `: ${bodyText}` : ''
    return new Error(`Capture V1 request failed with HTTP ${status}${suffix}`)
  }

  private surfaceBatchFailure(
    requestId: string,
    drops: CaptureDroppedEvent[],
    exhausted: string[],
    pending: SerializedV1Event[],
    cause: unknown,
    loss: CaptureLossTally,
    failure: string
  ): void {
    loss.add(failure, pending.length)
    const retryExhausted = [...exhausted, ...uuidsOf(pending)]
    this.report(this.captureError({ requestId, drops, retryExhausted, cause }), loss)
  }

  private surfacePartialDrops(
    requestId: string,
    drops: CaptureDroppedEvent[],
    loss: CaptureLossTally,
    exhausted: string[]
  ): void {
    if (drops.length > 0 || exhausted.length > 0) {
      this.report(this.captureError({ requestId, drops, retryExhausted: exhausted }), loss)
    }
  }

  private report(error: CaptureError, loss: CaptureLossTally): void {
    this.onError(error, describeCaptureLoss(this.config.path, loss))
  }

  /** A failure without an HTTP response, named by type only: its message can carry server or proxy text. */
  private describeTransportFailure(error: unknown, signal: AbortSignal | undefined): string {
    if (error instanceof Error && timeoutErrors.has(error)) {
      return 'failed: request timed out'
    }
    if (signal?.aborted) {
      return 'failed: request aborted'
    }
    const name = error instanceof Error && /^\w{1,64}$/.test(error.name) ? error.name : 'unknown'
    return `failed with a network error (${name})`
  }

  private captureError(params: Omit<CaptureErrorParams, 'endpoint'>): CaptureError {
    return new CaptureError({ endpoint: this.config.path, ...params })
  }

  private async cancelBody(response: PostHogFetchResponse): Promise<void> {
    try {
      await response.body?.cancel()
    } catch {
      // Cancellation is best-effort and must never mask delivery handling.
    }
  }
}

function uuidsOf(events: readonly SerializedV1Event[]): string[] {
  return events.map((event) => event.uuid)
}

function originOf(url: string): string | undefined {
  try {
    return new URL(url).origin
  } catch {
    return undefined
  }
}

function resolveLocation(location: string | null | undefined, base: string): string | undefined {
  if (!location) {
    return undefined
  }
  try {
    return new URL(location, base).href
  } catch {
    return undefined
  }
}
