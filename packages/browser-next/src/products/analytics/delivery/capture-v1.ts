import type { ApiResponse } from '@posthog/browser-common'
import { nativeGzip } from '../../../platform/gzip'

import { MAX_ANALYTICS_BATCH_EVENTS, type AnalyticsMessage } from '../analytics-internal'
import { createId } from '../../../primitives/id'
import { defineErrorName } from '../../../primitives/named-error'
import { KEEPALIVE_BUDGET_BYTES, type RequestRuntime } from '../../../platform/request'
import { utf8Bytes } from '../../../primitives/utf8'
import { parseRetryAfter, retryDelay } from './retry-delay'

const RETRYABLE_STATUSES = [404, 408, 429, 500, 502, 503, 504]
export const CAPTURE_V1_MAX_ATTEMPTS = 4
const INITIAL_RETRY_DELAY_MS = 1_000
const MAX_BACKOFF_MS = 30_000
const REQUEST_TIMEOUT_MS = 10_000
const COMPRESSION_TIMEOUT_MS = 1_000

export const CAPTURE_V1_MAX_BATCH_EVENTS = MAX_ANALYTICS_BATCH_EVENTS
export const CAPTURE_V1_BATCH_TARGET_BYTES = 5 * 1024 * 1024
export const CAPTURE_V1_COMPRESSION_THRESHOLD_BYTES = 1024
export const CAPTURE_V1_TEARDOWN_BUDGET_BYTES = KEEPALIVE_BUDGET_BYTES

export type CaptureV1Message = AnalyticsMessage

interface CaptureV1EventOptions {
    cookieless_mode?: boolean
    disable_skew_correction?: boolean
    process_person_profile?: boolean
    product_tour_id?: string
}

export interface CaptureV1Event {
    event: string
    uuid: string
    distinct_id: string
    timestamp: string
    session_id?: string
    window_id?: string
    options: CaptureV1EventOptions
    properties: Record<string, unknown>
}

export type CaptureV1OutcomeStatus = 'ok' | 'warning' | 'drop' | 'retry'

export interface CaptureV1Outcome {
    result: CaptureV1OutcomeStatus
    details?: string
}

export interface CaptureV1Drop {
    uuid: string
    details?: string
}

export interface CaptureV1BatchState {
    readonly requestId: string
    readonly createdAt: string
}

export interface CaptureV1Result extends ApiResponse {
    /** UUIDs still undelivered when the sender's own attempt budget ended. */
    retry: string[]
    drops: CaptureV1Drop[]
    /** Latest recognized backend outcome for each reported event UUID. */
    outcomes: Record<string, CaptureV1Outcome>
    /** A request-level failure that prevents a trustworthy terminal summary. */
    terminalError?: unknown
}

interface PreparedCaptureV1Event {
    readonly source: CaptureV1Message
    readonly uuid: string
    readonly json: string
    readonly bytes: number
}

interface CaptureV1BatchesOptions {
    signal?: AbortSignal
    compressionEnabled?: boolean
    /** Re-checked before and after backoff so consent revocation or disposal stops retries. */
    canRetry?: () => boolean
}

export interface CaptureV1AttemptOptions extends CaptureV1BatchesOptions {
    attempt?: number | undefined
    state?: CaptureV1BatchState | undefined
}

export interface CaptureV1AttemptResult extends CaptureV1Result {
    /** Original admitted messages from this logical batch still undelivered. */
    retryMessages: CaptureV1Message[]
    /** Count of trailing messages beyond the first logical batch's count or byte target. */
    deferred: number
    state?: CaptureV1BatchState | undefined
    delayMs?: number | undefined
    /** True when the attempt failed before transport or was cancelled and should not be retried automatically. */
    exhausted?: boolean | undefined
}

interface CaptureV1BatchesResult extends CaptureV1Result {
    /** Original admitted messages still undelivered, preserving identity across duplicate UUIDs. */
    retryMessages: CaptureV1Message[]
}

interface CaptureV1TeardownOptions {
    maxBytes?: number
    budget?: { remaining: number }
    canContinue?: () => boolean
    onError?: (error: unknown) => void
}

export interface CaptureV1TeardownResult {
    attempted: CaptureV1Message[]
    overflow: CaptureV1Message[]
    bytes: number
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
const setOutcome = (target: Record<string, CaptureV1Outcome>, uuid: string, outcome: CaptureV1Outcome): void => {
    Object.defineProperty(target, uuid, {
        configurable: true,
        enumerable: true,
        writable: true,
        value: outcome,
    })
}
const mergeOutcomes = (
    target: Record<string, CaptureV1Outcome>,
    source: Readonly<Record<string, CaptureV1Outcome>>
): void => {
    for (const [uuid, outcome] of Object.entries(source)) {
        setOutcome(target, uuid, outcome)
    }
}
const eventIds = (events: { uuid: string }[]): string[] => events.map(({ uuid }) => uuid)
const failedResult = (events: { uuid: string }[], error: unknown, statusCode = 0): CaptureV1Result => ({
    statusCode,
    retry: eventIds(events),
    drops: [],
    outcomes: {},
    error,
    terminalError: error,
})
const isoNow = (): string => new Date().toISOString()
const cancellationError = (): Error => new Error('Capture V1 retry was cancelled')

const prepareEvents = (messages: CaptureV1Message[]): PreparedCaptureV1Event[] =>
    messages.map((source) => {
        const event = buildCaptureV1Event(source)
        const json = JSON.stringify(event)
        return { source, uuid: event.uuid, json, bytes: utf8Bytes(json) }
    })

const serializeEnvelope = (createdAt: string, events: PreparedCaptureV1Event[]): string =>
    `{"created_at":${JSON.stringify(createdAt)},"batch":[${events.map(({ json }) => json).join(',')}]}`

const takeFirstBatch = (events: PreparedCaptureV1Event[], createdAt: string): number => {
    const emptyBytes = utf8Bytes(serializeEnvelope(createdAt, []))
    let count = 0
    let bytes = emptyBytes

    for (const event of events) {
        const addedBytes = event.bytes + (count ? 1 : 0)
        if (count && (count >= CAPTURE_V1_MAX_BATCH_EVENTS || bytes + addedBytes > CAPTURE_V1_BATCH_TARGET_BYTES)) {
            break
        }
        count++
        bytes += addedBytes
    }
    return count
}

const compressWithDeadline = async (
    payload: string,
    timeoutMs: number,
    signal: AbortSignal | undefined
): Promise<Blob | undefined> => {
    let timer: ReturnType<typeof globalThis.setTimeout> | undefined
    let onAbort: (() => void) | undefined
    const interrupted = new Promise<undefined>((resolve) => {
        timer = globalThis.setTimeout(() => resolve(undefined), timeoutMs)
        if (signal) {
            onAbort = () => resolve(undefined)
            // oxlint-disable-next-line posthog-js/no-add-event-listener
            signal.addEventListener('abort', onAbort, { once: true })
            if (signal.aborted) onAbort()
        }
    })
    try {
        return await Promise.race([nativeGzip(payload).catch(() => undefined), interrupted])
    } finally {
        globalThis.clearTimeout(timer)
        if (onAbort) signal?.removeEventListener('abort', onAbort)
    }
}

/** Releases a response the caller does not read. Chromium counts unread keepalive responses against its quota. */
export const cancelResponseBody = async (response: Response | undefined): Promise<void> => {
    try {
        await response?.body?.cancel()
    } catch {
        // Cancellation is best-effort for late or timed-out responses.
    }
}

const coerceBoolean = (value: unknown): boolean | undefined => {
    // oxlint-disable-next-line posthog-js/no-direct-boolean-check
    if (typeof value === 'boolean') return value
    // oxlint-disable-next-line posthog-js/no-direct-number-check
    if (typeof value === 'number' && Number.isFinite(value)) return value !== 0
    if (typeof value === 'string') {
        const normalized = value.trim().toLowerCase()
        if (normalized === 'true' || normalized === '1') return true
        if (normalized === 'false' || normalized === '0') return false
    }
    return undefined
}

export const buildCaptureV1Event = (message: CaptureV1Message): CaptureV1Event => {
    const properties = { ...message.properties }
    const options: CaptureV1EventOptions = {}
    const optionSentinels = [
        ['$cookieless_mode', 'cookieless_mode'],
        ['$ignore_sent_at', 'disable_skew_correction'],
        ['$process_person_profile', 'process_person_profile'],
    ] as const
    for (const [property, option] of optionSentinels) {
        const value = coerceBoolean(properties[property])
        if (value !== undefined) {
            options[option] = value
        }
        delete properties[property]
    }
    if (typeof properties.$product_tour_id === 'string') {
        options.product_tour_id = properties.$product_tour_id
    }
    delete properties.$product_tour_id

    const sessionId = properties.$session_id
    const windowId = properties.$window_id
    delete properties.$session_id
    delete properties.$window_id
    delete properties.$lib
    delete properties.$lib_version
    delete properties.token
    delete properties.distinct_id

    return {
        event: message.event,
        uuid: message.uuid,
        distinct_id: message.distinct_id,
        timestamp: message.timestamp,
        ...(typeof sessionId === 'string' ? { session_id: sessionId } : {}),
        ...(typeof windowId === 'string' ? { window_id: windowId } : {}),
        options,
        properties,
    }
}

const waitForRetry = (delayMs: number, signal: AbortSignal | undefined): Promise<void> => {
    if (signal?.aborted) return Promise.reject(cancellationError())
    return new Promise<void>((resolve, reject) => {
        const onAbort = () => {
            globalThis.clearTimeout(timer)
            reject(cancellationError())
        }
        const timer = globalThis.setTimeout(() => {
            signal?.removeEventListener('abort', onAbort)
            resolve()
        }, delayMs)
        if (signal) {
            // oxlint-disable-next-line posthog-js/no-add-event-listener
            signal.addEventListener('abort', onAbort, { once: true })
        }
    })
}

/**
 * Sends a single Capture V1 HTTP attempt for the first logical batch within `messages`.
 * When `options.state` is provided, sends `messages` as a retry of that logical batch without re-partitioning.
 */
export const attemptCaptureV1 = async (
    runtime: RequestRuntime,
    messages: CaptureV1Message[],
    libraryVersion: string,
    options: CaptureV1AttemptOptions = {}
): Promise<CaptureV1AttemptResult> => {
    if (messages.length === 0) {
        return { statusCode: 204, retry: [], retryMessages: [], deferred: 0, drops: [], outcomes: {} }
    }
    if (!runtime[2]) {
        return {
            ...failedResult(messages, new Error('Fetch is not available')),
            retryMessages: messages,
            deferred: 0,
            exhausted: true,
        }
    }

    let prepared: PreparedCaptureV1Event[]
    try {
        prepared = prepareEvents(messages)
    } catch (error) {
        return { ...failedResult(messages, error), retryMessages: messages, deferred: 0, exhausted: true }
    }

    const attempt = options.attempt ?? 1
    const state = options.state ?? { requestId: createId(), createdAt: isoNow() }
    const takeCount = options.state ? prepared.length : takeFirstBatch(prepared, state.createdAt)
    const batch = takeCount < prepared.length ? prepared.slice(0, takeCount) : prepared
    const deferred = prepared.length - batch.length
    const signal = options.signal
    const finish = (
        result: CaptureV1Result,
        retryEvents: PreparedCaptureV1Event[],
        response?: Response,
        exhausted = false
    ): CaptureV1AttemptResult => {
        const retryMessages = retryEvents.map(({ source }) => source)
        if (retryMessages.length === 0 && result.drops.length) {
            result.error ??= new Error('Capture V1 dropped one or more events')
        }
        return {
            ...result,
            retryMessages,
            deferred,
            state,
            delayMs:
                retryMessages.length > 0 && !exhausted
                    ? retryDelay(attempt, INITIAL_RETRY_DELAY_MS, MAX_BACKOFF_MS, parseRetryAfter(response))
                    : undefined,
            exhausted: exhausted || undefined,
        }
    }

    if (signal?.aborted || options.canRetry?.() === false) {
        return finish(failedResult(batch, cancellationError()), batch, undefined, true)
    }

    const body = serializeEnvelope(state.createdAt, batch)
    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${runtime[1]}`,
        'PostHog-Sdk-Info': `posthog-js/${libraryVersion}`,
        'PostHog-Attempt': String(attempt),
        'PostHog-Request-Id': state.requestId,
        'PostHog-Request-Timestamp': isoNow(),
    }
    let requestBody: BodyInit = body
    if (options.compressionEnabled && utf8Bytes(body) >= CAPTURE_V1_COMPRESSION_THRESHOLD_BYTES) {
        const compressed = await compressWithDeadline(body, COMPRESSION_TIMEOUT_MS, signal)
        if (signal?.aborted || options.canRetry?.() === false) {
            return finish(failedResult(batch, cancellationError()), batch, undefined, true)
        }
        if (compressed && compressed.size < utf8Bytes(body)) {
            requestBody = compressed
            headers['Content-Encoding'] = 'gzip'
        }
    }

    const controller = typeof globalThis.AbortController === 'function' ? new AbortController() : undefined
    const requestInit: RequestInit = {
        method: 'POST',
        credentials: 'omit',
        headers,
        body: requestBody,
        ...(controller ? { signal: controller.signal } : {}),
    }

    let response: Response | undefined
    let timer: ReturnType<typeof globalThis.setTimeout> | undefined
    let onAbort: (() => void) | undefined
    let aborted = false
    let timeoutPhase = 'waiting for response headers'
    const interrupted = new Promise<never>((_resolve, reject) => {
        const fail = (error: Error): void => {
            aborted = true
            // Reject first so this error wins if an abort-aware Fetch rejects synchronously.
            reject(error)
            controller?.abort(error)
            void cancelResponseBody(response)
        }
        timer = globalThis.setTimeout(() => {
            const error = new Error(`Capture V1 request timed out ${timeoutPhase} after ${REQUEST_TIMEOUT_MS}ms`)
            defineErrorName(error, 'AbortError')
            fail(error)
        }, REQUEST_TIMEOUT_MS)
        if (signal) {
            onAbort = () => fail(cancellationError())
            // oxlint-disable-next-line posthog-js/no-add-event-listener
            signal.addEventListener('abort', onAbort, { once: true })
            if (signal.aborted) onAbort()
        }
    })

    let text: string
    try {
        const fetchPromise = runtime[2](`${runtime[0].api}/i/v1/analytics/events`, requestInit)
        void fetchPromise.then(
            (lateResponse) => {
                if (aborted && !response) void cancelResponseBody(lateResponse)
            },
            () => {}
        )
        response = await Promise.race([fetchPromise, interrupted])
        timeoutPhase = 'while reading the response body'
        text = await Promise.race([response.text(), interrupted])
    } catch (error) {
        const status = response?.status ?? 0
        const retryEvents =
            !response || (status >= 200 && status < 300) || RETRYABLE_STATUSES.includes(status) ? batch : []
        return finish(failedResult(retryEvents, error, status), retryEvents, response, Boolean(signal?.aborted))
    } finally {
        globalThis.clearTimeout(timer)
        if (onAbort) signal?.removeEventListener('abort', onAbort)
    }

    const status = response.status
    let json: unknown
    if (text) {
        try {
            json = JSON.parse(text)
        } catch {
            json = undefined
        }
    }
    if (status < 200 || status >= 300) {
        const retryEvents = RETRYABLE_STATUSES.includes(status) ? batch : []
        return finish(
            failedResult(
                retryEvents,
                new Error(`Capture V1 request failed with HTTP ${status}${text ? `: ${text.slice(0, 512)}` : ''}`),
                status
            ),
            retryEvents,
            response
        )
    }

    if (!isRecord(json) || (json.results !== undefined && !isRecord(json.results))) {
        return finish(
            failedResult([], new Error(`Capture V1 returned an unparseable ${status} response body`), status),
            [],
            response
        )
    }

    const results = isRecord(json.results) ? json.results : {}
    const retryEvents: PreparedCaptureV1Event[] = []
    const drops: CaptureV1Drop[] = []
    const outcomes: Record<string, CaptureV1Outcome> = {}
    for (const item of batch) {
        const outcome = Object.hasOwn(results, item.uuid) ? results[item.uuid] : undefined
        if (!isRecord(outcome) || !['ok', 'warning', 'drop', 'retry'].includes(String(outcome.result))) {
            continue
        }
        const parsed: CaptureV1Outcome = {
            result: outcome.result as CaptureV1OutcomeStatus,
            ...(typeof outcome.details === 'string' ? { details: outcome.details } : {}),
        }
        setOutcome(outcomes, item.uuid, parsed)
        if (parsed.result === 'retry') {
            retryEvents.push(item)
        } else if (parsed.result === 'drop') {
            drops.push({ uuid: item.uuid, ...(parsed.details === undefined ? {} : { details: parsed.details }) })
        }
    }

    return finish({ statusCode: status, retry: eventIds(retryEvents), drops, outcomes }, retryEvents, response)
}

/**
 * Greedily partitions one admitted FIFO slice by event count and exact uncompressed
 * Capture V1 envelope bytes, then sends each logical request in order. The byte
 * target is soft: one admitted event is always allowed to form a request by itself.
 */
export const sendCaptureV1TeardownBatches = (
    runtime: RequestRuntime,
    messages: CaptureV1Message[],
    libraryVersion: string,
    options: CaptureV1TeardownOptions = {}
): CaptureV1TeardownResult => {
    const result: CaptureV1TeardownResult = { attempted: [], overflow: [], bytes: 0 }
    if (messages.length === 0 || options.canContinue?.() === false) {
        return result
    }
    const fetch = runtime[2]
    if (!fetch) {
        options.onError?.(new Error('Fetch is not available'))
        return result
    }

    let remaining = Math.max(
        0,
        Math.floor(Number.isFinite(options.maxBytes) ? options.maxBytes! : CAPTURE_V1_TEARDOWN_BUDGET_BYTES)
    )
    let prepared: PreparedCaptureV1Event[]
    try {
        prepared = prepareEvents(messages)
    } catch (error) {
        options.onError?.(error)
        return result
    }

    for (let index = 0; index < prepared.length && options.canContinue?.() !== false;) {
        remaining = Math.min(remaining, options.budget?.remaining ?? remaining)
        const createdAt = isoNow()
        const batch: PreparedCaptureV1Event[] = []
        let bodyBytes = utf8Bytes(serializeEnvelope(createdAt, batch))

        while (index + batch.length < prepared.length && batch.length < CAPTURE_V1_MAX_BATCH_EVENTS) {
            const candidate = prepared[index + batch.length]!
            const nextBytes = bodyBytes + candidate.bytes + (batch.length ? 1 : 0)
            if (nextBytes > remaining || (batch.length > 0 && nextBytes > CAPTURE_V1_BATCH_TARGET_BYTES)) {
                break
            }
            batch.push(candidate)
            bodyBytes = nextBytes
        }

        if (batch.length === 0) {
            result.overflow.push(...prepared.slice(index).map(({ source }) => source))
            break
        }
        const body = serializeEnvelope(createdAt, batch)

        remaining -= bodyBytes
        result.bytes += bodyBytes
        result.attempted.push(...batch.map(({ source }) => source))
        index += batch.length
        const headers: Record<string, string> = {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${runtime[1]}`,
            'PostHog-Sdk-Info': `posthog-js/${libraryVersion}`,
            'PostHog-Attempt': '1',
            'PostHog-Request-Id': createId(),
            'PostHog-Request-Timestamp': isoNow(),
        }
        const budget = options.budget
        if (budget) budget.remaining -= bodyBytes
        const release = () => {
            if (budget) budget.remaining += bodyBytes
        }
        try {
            const request = fetch(`${runtime[0].api}/i/v1/analytics/events`, {
                method: 'POST',
                credentials: 'omit',
                headers,
                body,
                keepalive: true,
            })
            void Promise.resolve(request)
                .then(cancelResponseBody, (error) => options.onError?.(error))
                .then(release, release)
        } catch (error) {
            release()
            options.onError?.(error)
        }
    }

    return result
}

/** Sends admitted messages inline across Capture V1 batches with per-batch retries (used by `captureImmediate`). */
export const sendCaptureV1Batches = async (
    runtime: RequestRuntime,
    messages: CaptureV1Message[],
    libraryVersion: string,
    options: CaptureV1BatchesOptions = {}
): Promise<CaptureV1BatchesResult> => {
    const aggregate: CaptureV1BatchesResult = {
        statusCode: 204,
        retry: [],
        retryMessages: [],
        drops: [],
        outcomes: {},
    }
    let queue = messages
    const abort = (unsent: CaptureV1Message[], error: unknown): CaptureV1BatchesResult => {
        aggregate.retry.push(...eventIds(unsent))
        aggregate.retryMessages.push(...unsent)
        aggregate.error ??= error
        aggregate.terminalError ??= error
        return aggregate
    }

    while (queue.length > 0) {
        if (options.canRetry?.() === false || options.signal?.aborted) {
            return abort(queue, cancellationError())
        }

        let pending = queue
        let nextQueue: CaptureV1Message[] = []
        let state: CaptureV1BatchState | undefined
        let batchHasOutcomes = false
        let batchHasDrops = false
        for (let attempt = 1; attempt <= CAPTURE_V1_MAX_ATTEMPTS; attempt++) {
            const result = await attemptCaptureV1(runtime, pending, libraryVersion, { ...options, attempt, state })
            if (attempt === 1) {
                nextQueue = result.deferred ? pending.slice(pending.length - result.deferred) : []
                state = result.state
            }
            aggregate.statusCode = result.statusCode
            aggregate.drops.push(...result.drops)
            mergeOutcomes(aggregate.outcomes, result.outcomes)
            if (result.drops.length) batchHasDrops = true
            if (Object.keys(result.outcomes).length) batchHasOutcomes = true

            if (result.retryMessages.length === 0) {
                if (batchHasDrops) aggregate.error ??= new Error('Capture V1 dropped one or more events')
                if (result.error !== undefined) aggregate.error ??= result.error
                if (result.terminalError !== undefined) aggregate.terminalError ??= result.terminalError
                break
            }
            pending = result.retryMessages
            if (result.exhausted) {
                return abort([...pending, ...nextQueue], result.terminalError ?? result.error)
            }
            if (attempt === CAPTURE_V1_MAX_ATTEMPTS) {
                const error = result.error ?? new Error('Capture V1 exhausted its retry budget')
                aggregate.retry.push(...eventIds(pending))
                aggregate.retryMessages.push(...pending)
                aggregate.error ??= error
                if (result.terminalError !== undefined || !batchHasOutcomes) {
                    aggregate.terminalError ??= error
                }
                break
            }
            if (options.canRetry?.() === false) {
                return abort([...pending, ...nextQueue], cancellationError())
            }
            try {
                await waitForRetry(result.delayMs!, options.signal)
                if (options.canRetry?.() === false) {
                    throw cancellationError()
                }
            } catch (error) {
                return abort([...pending, ...nextQueue], error)
            }
        }
        queue = nextQueue
    }

    return aggregate
}
