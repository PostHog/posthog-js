import type { ApiResponse } from '@posthog/browser-common'
import { nativeGzip } from '../../../platform/gzip'

import { MAX_ANALYTICS_BATCH_EVENTS, type AnalyticsMessage } from '../analytics-internal'
import { createId } from '../../../primitives/id'
import { defineErrorName } from '../../../primitives/named-error'
import { KEEPALIVE_BUDGET_BYTES, type RequestRuntime } from '../../../platform/request'
import { utf8Bytes } from '../../../primitives/utf8'
import { parseRetryAfter, retryDelay } from './retry-delay'

const RETRYABLE_STATUSES = [408, 500, 502, 503, 504]
const MAX_ATTEMPTS = 4
const INITIAL_RETRY_DELAY_MS = 3_000
const MAX_BACKOFF_MS = 30_000
const REQUEST_TIMEOUT_MS = 10_000
const MAX_ELAPSED_MS = 60_000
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

type AttemptResult = [CaptureV1Result, PreparedCaptureV1Event[], Response | undefined]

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
const elapsedNow = (): number => globalThis.performance?.now() ?? Date.now()
const isoNow = (): string => new Date().toISOString()
const cancellationError = (): Error => new Error('Capture V1 retry was cancelled')
const elapsedError = (): Error => new Error('Capture V1 exhausted its elapsed retry budget')

const prepareEvents = (messages: CaptureV1Message[]): PreparedCaptureV1Event[] =>
    messages.map((source) => {
        const event = buildCaptureV1Event(source)
        const json = JSON.stringify(event)
        return { source, uuid: event.uuid, json, bytes: utf8Bytes(json) }
    })

const serializeEnvelope = (createdAt: string, events: PreparedCaptureV1Event[]): string =>
    `{"created_at":${JSON.stringify(createdAt)},"batch":[${events.map(({ json }) => json).join(',')}]}`

const partitionEvents = (events: PreparedCaptureV1Event[], createdAt: string): PreparedCaptureV1Event[][] => {
    const batches: PreparedCaptureV1Event[][] = []
    const emptyBytes = utf8Bytes(serializeEnvelope(createdAt, []))
    let batch: PreparedCaptureV1Event[] = []
    let bytes = emptyBytes

    for (const event of events) {
        const addedBytes = event.bytes + (batch.length ? 1 : 0)
        if (
            batch.length &&
            (batch.length >= CAPTURE_V1_MAX_BATCH_EVENTS || bytes + addedBytes > CAPTURE_V1_BATCH_TARGET_BYTES)
        ) {
            batches.push(batch)
            batch = []
            bytes = emptyBytes
        }
        batch.push(event)
        bytes += event.bytes + (batch.length > 1 ? 1 : 0)
    }
    if (batch.length) {
        batches.push(batch)
    }
    return batches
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

const attemptOnce = async (
    runtime: RequestRuntime,
    events: PreparedCaptureV1Event[],
    libraryVersion: string,
    createdAt: string,
    requestId: string,
    attempt: number,
    remainingTime: () => number,
    compressionEnabled: boolean,
    signal: AbortSignal | undefined,
    canRetry: (() => boolean) | undefined
): Promise<AttemptResult> => {
    if (signal?.aborted || canRetry?.() === false) {
        return [failedResult(events, cancellationError()), events, undefined]
    }
    const body = serializeEnvelope(createdAt, events)
    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${runtime[1]}`,
        'PostHog-Sdk-Info': `posthog-js/${libraryVersion}`,
        'PostHog-Attempt': String(attempt),
        'PostHog-Request-Id': requestId,
        'PostHog-Request-Timestamp': isoNow(),
    }
    let requestBody: BodyInit = body
    if (compressionEnabled && utf8Bytes(body) >= CAPTURE_V1_COMPRESSION_THRESHOLD_BYTES) {
        const compressed = await compressWithDeadline(
            body,
            Math.max(1, Math.min(COMPRESSION_TIMEOUT_MS, remainingTime())),
            signal
        )
        if (signal?.aborted || canRetry?.() === false) {
            return [failedResult(events, cancellationError()), events, undefined]
        }
        if (compressed && compressed.size < utf8Bytes(body)) {
            requestBody = compressed
            headers['Content-Encoding'] = 'gzip'
        }
    }

    const remainingAfterSetup = remainingTime()
    if (remainingAfterSetup <= 0) {
        return [failedResult(events, elapsedError()), events, undefined]
    }
    const attemptTimeoutMs = Math.max(1, Math.min(REQUEST_TIMEOUT_MS, remainingAfterSetup))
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
            const error = new Error(`Capture V1 request timed out ${timeoutPhase} after ${attemptTimeoutMs}ms`)
            defineErrorName(error, 'AbortError')
            fail(error)
        }, attemptTimeoutMs)
        if (signal) {
            onAbort = () => fail(cancellationError())
            // oxlint-disable-next-line posthog-js/no-add-event-listener
            signal.addEventListener('abort', onAbort, { once: true })
            if (signal.aborted) onAbort()
        }
    })

    let text: string
    try {
        const fetchPromise = runtime[2]!(`${runtime[0].api}/i/v1/analytics/events`, requestInit)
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
            !response || (status >= 200 && status < 300) || RETRYABLE_STATUSES.includes(status) ? events : []
        return [failedResult(retryEvents, error, status), retryEvents, response]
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
        const suffix = text ? `: ${text.slice(0, 512)}` : ''
        const retryEvents = RETRYABLE_STATUSES.includes(status) ? events : []
        return [
            failedResult(retryEvents, new Error(`Capture V1 request failed with HTTP ${status}${suffix}`), status),
            retryEvents,
            response,
        ]
    }

    if (!isRecord(json) || (json.results !== undefined && !isRecord(json.results))) {
        return [
            failedResult([], new Error(`Capture V1 returned an unparseable ${status} response body`), status),
            [],
            response,
        ]
    }

    const results = isRecord(json.results) ? json.results : {}
    const retryEvents: PreparedCaptureV1Event[] = []
    const drops: CaptureV1Drop[] = []
    const outcomes: Record<string, CaptureV1Outcome> = {}
    for (const prepared of events) {
        const outcome = Object.hasOwn(results, prepared.uuid) ? results[prepared.uuid] : undefined
        if (!isRecord(outcome) || !['ok', 'warning', 'drop', 'retry'].includes(String(outcome.result))) {
            continue
        }
        const parsed: CaptureV1Outcome = {
            result: outcome.result as CaptureV1OutcomeStatus,
            ...(typeof outcome.details === 'string' ? { details: outcome.details } : {}),
        }
        setOutcome(outcomes, prepared.uuid, parsed)
        if (parsed.result === 'retry') {
            retryEvents.push(prepared)
        } else if (parsed.result === 'drop') {
            drops.push({
                uuid: prepared.uuid,
                ...(parsed.details === undefined ? {} : { details: parsed.details }),
            })
        }
    }

    return [{ statusCode: status, retry: eventIds(retryEvents), drops, outcomes }, retryEvents, response]
}

const sendBatch = async (
    runtime: RequestRuntime,
    events: PreparedCaptureV1Event[],
    libraryVersion: string,
    createdAt: string,
    remainingTime: () => number,
    options: CaptureV1BatchesOptions
): Promise<CaptureV1Result> => {
    if (!runtime[2]) {
        return failedResult(events, new Error('Fetch is not available'))
    }

    const requestId = createId()
    let pending = events
    const drops: CaptureV1Drop[] = []
    const outcomes: Record<string, CaptureV1Outcome> = {}
    let latest: CaptureV1Result = { statusCode: 0, retry: eventIds(pending), drops: [], outcomes: {} }
    const finish = (error: unknown, terminal = false): CaptureV1Result => {
        latest.retry = eventIds(pending)
        latest.drops = drops
        latest.outcomes = outcomes
        latest.error = error
        if (terminal || latest.terminalError !== undefined || Object.keys(outcomes).length === 0) {
            latest.terminalError = error
        }
        return latest
    }

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        if (remainingTime() <= 0) {
            return finish(elapsedError())
        }

        let retryEvents: PreparedCaptureV1Event[]
        let response: Response | undefined
        try {
            ;[latest, retryEvents, response] = await attemptOnce(
                runtime,
                pending,
                libraryVersion,
                createdAt,
                requestId,
                attempt,
                remainingTime,
                options.compressionEnabled ?? false,
                options.signal,
                options.canRetry
            )
        } catch (error) {
            latest = failedResult(pending, error)
            retryEvents = pending
        }
        drops.push(...latest.drops)
        mergeOutcomes(outcomes, latest.outcomes)
        if (retryEvents.length === 0) {
            latest.drops = drops
            latest.outcomes = outcomes
            if (drops.length) {
                latest.error ??= new Error('Capture V1 dropped one or more events')
            }
            return latest
        }
        pending = retryEvents
        if (attempt === MAX_ATTEMPTS) {
            return finish(latest.error ?? new Error('Capture V1 exhausted its retry budget'))
        }
        if (options.canRetry?.() === false) {
            return finish(cancellationError(), true)
        }

        const delay = retryDelay(attempt, INITIAL_RETRY_DELAY_MS, MAX_BACKOFF_MS, parseRetryAfter(response))
        if (delay >= remainingTime()) {
            return finish(elapsedError())
        }
        try {
            await waitForRetry(delay, options.signal)
            if (options.canRetry?.() === false) {
                throw cancellationError()
            }
        } catch (error) {
            return finish(error, true)
        }
    }

    latest.retry = eventIds(pending)
    latest.drops = drops
    latest.outcomes = outcomes
    return latest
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
        let body = serializeEnvelope(createdAt, batch)
        let bodyBytes = utf8Bytes(body)

        while (index + batch.length < prepared.length && batch.length < CAPTURE_V1_MAX_BATCH_EVENTS) {
            const candidate = prepared[index + batch.length]!
            const candidateBody = serializeEnvelope(createdAt, [...batch, candidate])
            const candidateBytes = utf8Bytes(candidateBody)
            if (candidateBytes > remaining || (batch.length > 0 && candidateBytes > CAPTURE_V1_BATCH_TARGET_BYTES)) {
                break
            }
            batch.push(candidate)
            body = candidateBody
            bodyBytes = candidateBytes
        }

        if (batch.length === 0) {
            result.overflow.push(...prepared.slice(index).map(({ source }) => source))
            break
        }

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

export const sendCaptureV1Batches = async (
    runtime: RequestRuntime,
    messages: CaptureV1Message[],
    libraryVersion: string,
    options: CaptureV1BatchesOptions = {}
): Promise<CaptureV1BatchesResult> => {
    if (messages.length === 0) {
        return { statusCode: 204, retry: [], retryMessages: [], drops: [], outcomes: {} }
    }

    const startedAt = elapsedNow()
    const remainingTime = (): number => MAX_ELAPSED_MS - Math.max(0, elapsedNow() - startedAt)
    let events: PreparedCaptureV1Event[]
    try {
        events = prepareEvents(messages)
    } catch (error) {
        return { ...failedResult(messages, error), retryMessages: messages }
    }

    const batches = partitionEvents(events, isoNow())
    const aggregate: CaptureV1BatchesResult = {
        statusCode: 204,
        retry: [],
        retryMessages: [],
        drops: [],
        outcomes: {},
    }

    for (let index = 0; index < batches.length; index++) {
        const cancelled = options.canRetry?.() === false || options.signal?.aborted
        if (cancelled || remainingTime() <= 0) {
            const unsent = batches.slice(index).flat()
            aggregate.retry.push(...eventIds(unsent))
            aggregate.retryMessages.push(...unsent.map(({ source }) => source))
            const terminalError = cancelled ? cancellationError() : elapsedError()
            aggregate.error ??= terminalError
            aggregate.terminalError ??= terminalError
            return aggregate
        }

        const batch = batches[index]!
        const result = await sendBatch(runtime, batch, libraryVersion, isoNow(), remainingTime, options)
        aggregate.statusCode = result.statusCode
        aggregate.retry.push(...result.retry)
        const retryIds = new Set(result.retry)
        aggregate.retryMessages.push(...batch.filter(({ uuid }) => retryIds.has(uuid)).map(({ source }) => source))
        aggregate.drops.push(...result.drops)
        mergeOutcomes(aggregate.outcomes, result.outcomes)
        if (result.error !== undefined) {
            aggregate.error ??= result.error
        }
        if (result.terminalError !== undefined) {
            aggregate.terminalError ??= result.terminalError
        }
    }

    return aggregate
}
