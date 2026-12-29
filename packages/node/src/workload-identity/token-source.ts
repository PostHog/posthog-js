import { isPromise, parseRetryAfterMs, raceWithTimeout } from '@posthog/core'
import type { PostHogFetchOptions, PostHogFetchResponse } from '@posthog/core'

import { isRecord, parseJson, replyFields, text } from '../json-reply'
import type { ResolvedWorkloadIdentity } from './config'
import { WorkloadIdentityError } from './errors'
import { SubjectTokenUnavailableError } from './subject-tokens'
import type { WorkloadExchangeEvent } from './types'

const GRANT_TYPE = 'urn:ietf:params:oauth:grant-type:token-exchange'
const SUBJECT_TOKEN_TYPE = 'urn:ietf:params:oauth:token-type:jwt'

const MINUTE_MS = 60_000
const REFRESH_FRACTION = 0.2
const MIN_REFRESH_MARGIN_MS = MINUTE_MS
const REFRESH_JITTER = 0.1

const BACKOFF_BASE_MS = 1000
const BACKOFF_JITTER = 0.25
const MAX_BACKOFF_MS = 5 * MINUTE_MS
const TERMINAL_RETRY_MS = 5 * MINUTE_MS
const MAX_RETRY_AFTER_MS = 60 * MINUTE_MS
/** How often a 401 on a definitions request may start an exchange. */
const UNAUTHORIZED_EXCHANGE_INTERVAL_MS = 5 * MINUTE_MS

const MAX_EXCHANGE_TIMEOUT_MS = 10_000

type IssuedToken = {
  token: string
  lifetimeMs: number
  expiresAt: number
}

/** A failed exchange, with the wait a 429 asked for. */
type FailedExchange = { error: WorkloadIdentityError; retryAfterMs?: number }

type ExchangeOutcome = IssuedToken | FailedExchange

type WorkloadTokenSourceOptions = {
  fetch: (url: string, options: PostHogFetchOptions) => Promise<PostHogFetchResponse>
  /** The client's headers, such as its user agent. */
  headers?: Record<string, string>
  /** The definitions request timeout. An exchange attempt takes no longer than it, and at most 10 seconds. */
  timeoutMs?: number
  /** Aborted when the client shuts down, which cancels an exchange in flight without reporting it. */
  stopSignal: AbortSignal
  /** Called when a load starts to wait for an exchange after the client's first one. */
  onWaitForLaterExchange: () => void
}

/**
 * Exchanges the platform's OIDC token for a PostHog token and caches it until it is due for a refresh.
 * It has no timer: `send` checks the token before each definitions request.
 */
export class WorkloadTokenSource {
  private issued?: IssuedToken
  private refreshAt = 0
  private retryAt = 0
  private lastError?: WorkloadIdentityError
  /** Consecutive transient failures since the last success, which set the backoff. */
  private transientFailures = 0
  /** The code of the last failure logged as an error, so one that repeats on every retry is logged once. */
  private loggedCode?: string
  /** When a 401 last started an exchange. */
  private unauthorizedExchangeAt = -Infinity
  /** The exchange in flight. It never rejects: its outcome is in the fields above. */
  private inflight?: Promise<void>
  private hasExchanged = false
  private readonly timeoutMs: number

  constructor(
    private readonly identity: ResolvedWorkloadIdentity,
    private readonly options: WorkloadTokenSourceOptions
  ) {
    const { timeoutMs } = options
    this.timeoutMs = timeoutMs && timeoutMs > 0 ? Math.min(timeoutMs, MAX_EXCHANGE_TIMEOUT_MS) : MAX_EXCHANGE_TIMEOUT_MS
  }

  /**
   * Sends a definitions request with a valid workload token, and at most once more after a 401. A 401 that ends the
   * refresh is returned.
   *
   * When there is no valid token and the exchange for one failed, it sends nothing and throws that exchange's error.
   * With `waitForExchange` false, as for a load that a flag read started, an exchange runs in the background while the
   * request goes out with the still-valid token, or not at all. The client's initial load waits for the first exchange.
   * Resolves to undefined when it sent nothing for that reason or because the client is shutting down.
   */
  async send(
    request: (token: string) => Promise<PostHogFetchResponse>,
    waitForExchange: boolean
  ): Promise<PostHogFetchResponse | undefined> {
    const token = await this.accessToken(waitForExchange)
    if (token === undefined) {
      return undefined
    }
    const response = await request(token)
    if (response.status !== 401) {
      return response
    }

    // The steps of "Unauthorized definitions responses" in the workload-identity spec, in order.
    const now = Date.now()
    const cached = this.validToken(now)
    if (cached !== undefined && cached !== token) {
      releaseBody(response)
      return request(cached)
    }
    if (!this.inflight && now - this.unauthorizedExchangeAt < UNAUTHORIZED_EXCHANGE_INTERVAL_MS) {
      // Keeps the rejected token, so a flags service that rejects every token costs one exchange per window.
      return response
    }
    this.issued = undefined
    if (!this.inflight && now < this.retryAt) {
      return response
    }
    // Before the exchange, which can need the same connection.
    releaseBody(response)
    if (!this.inflight) {
      this.unauthorizedExchangeAt = now
      this.startExchange()
    }
    const newToken = await this.tokenFromExchange(waitForExchange)
    return newToken === undefined ? undefined : request(newToken)
  }

  /** Whether a load that doesn't wait would only skip its request: no valid token, and no exchange it could start. */
  hasNoTokenForNow(): boolean {
    const now = Date.now()
    return this.validToken(now) === undefined && (this.inflight !== undefined || now < this.retryAt)
  }

  private validToken(now: number): string | undefined {
    return this.issued && now < this.issued.expiresAt ? this.issued.token : undefined
  }

  /** The cached token, or a new one when the cached one is due for a refresh. */
  private async accessToken(waitForExchange: boolean): Promise<string | undefined> {
    const now = Date.now()
    const token = this.validToken(now)
    if (token !== undefined && now < this.refreshAt) {
      return token
    }
    if (!this.inflight && now >= this.retryAt) {
      this.startExchange()
    }
    return this.tokenFromExchange(waitForExchange)
  }

  /** The valid token once the exchange in flight, if any and if waited for, has completed. */
  private async tokenFromExchange(waitForExchange: boolean): Promise<string | undefined> {
    if (waitForExchange && this.inflight) {
      if (this.hasExchanged) {
        this.options.onWaitForLaterExchange()
      }
      await this.inflight
    }
    const token = this.validToken(Date.now())
    if (token === undefined && waitForExchange && this.lastError && !this.options.stopSignal.aborted) {
      throw this.lastError
    }
    return token
  }

  private startExchange(): void {
    if (!this.options.stopSignal.aborted) {
      this.inflight = this.runExchange()
    }
  }

  private async runExchange(): Promise<void> {
    const outcome = await this.attemptExchange()
    this.inflight = undefined
    if (this.options.stopSignal.aborted) {
      return
    }
    this.hasExchanged = true
    if ('error' in outcome) {
      this.recordFailure(outcome)
    } else {
      this.recordSuccess(outcome)
    }
  }

  private recordSuccess(issued: IssuedToken): void {
    const { lifetimeMs, expiresAt } = issued
    // The random part keeps instances that started together from all exchanging at the same moment.
    const threshold =
      Math.max(REFRESH_FRACTION * lifetimeMs, MIN_REFRESH_MARGIN_MS) + Math.random() * REFRESH_JITTER * lifetimeMs
    this.issued = issued
    this.refreshAt = expiresAt - threshold
    this.retryAt = 0
    this.lastError = undefined
    this.transientFailures = 0
    this.loggedCode = undefined
    this.notify({ expiresAt: new Date(expiresAt) })
  }

  private recordFailure({ error, retryAfterMs }: FailedExchange): void {
    if (!error.terminal) {
      this.transientFailures += 1
    }
    this.retryAt = Date.now() + (error.terminal ? TERMINAL_RETRY_MS : (retryAfterMs ?? this.backoffMs()))
    this.lastError = error
    const nextRetry = new Date(this.retryAt)
    this.logFailure(error, nextRetry)
    this.notify({ error, nextRetry })
  }

  private backoffMs(): number {
    const jitter = 1 + BACKOFF_JITTER * (2 * Math.random() - 1)
    return Math.min(BACKOFF_BASE_MS * 2 ** (this.transientFailures - 1) * jitter, MAX_BACKOFF_MS)
  }

  private logFailure(error: WorkloadIdentityError, nextRetry: Date): void {
    const when = error.terminal ? 'every 5 minutes' : `after ${nextRetry.toISOString()}`
    const details = Object.keys(error.details).length > 0 ? ` (details: ${JSON.stringify(error.details)})` : ''
    const line = `[PostHog] [FEATURE FLAGS] Workload identity token exchange failed, retrying ${when}: ${error.code}: ${error.message}${details}`
    // These need someone to change something, such as a trusted workload or a token volume.
    if (!error.terminal && error.code !== 'subject_token_unavailable') {
      console.warn(line)
    } else if (error.code !== this.loggedCode) {
      this.loggedCode = error.code
      console.error(line)
    }
  }

  private notify(event: WorkloadExchangeEvent): void {
    // The name only: the error's text can hold data the callback was handling.
    const logThrown = (error: unknown): void =>
      console.error(
        `[PostHog] [FEATURE FLAGS] workloadIdentity.onExchange threw ${errorName(error)}; the exchange result is unchanged`
      )
    try {
      const result: unknown = this.identity.onExchange?.(event)
      if (isPromise(result)) {
        result.then(undefined, logThrown)
      }
    } catch (error) {
      logThrown(error)
    }
  }

  /** Runs one attempt. A single timeout covers the token source and the request. */
  private async attemptExchange(): Promise<ExchangeOutcome> {
    const { stopSignal } = this.options
    const controller = new AbortController()
    let sourceReturned = false
    let onStop!: () => void
    const stopped = new Promise<never>((_, reject) => {
      onStop = () => {
        controller.abort()
        reject(new Error('the client is shutting down'))
      }
    })
    stopSignal.addEventListener('abort', onStop)

    const exchange = async (): Promise<ExchangeOutcome> => {
      const subjectToken = await this.callSubjectToken()
      sourceReturned = true
      // A source that returned after the timeout must not start a request.
      controller.signal.throwIfAborted()
      return this.requestToken(subjectToken, controller.signal)
    }
    try {
      return (await raceWithTimeout(Promise.race([exchange(), stopped]), this.timeoutMs, () => {
        controller.abort()
        throw sourceReturned
          ? networkError(`the token exchange request did not complete within ${this.timeoutMs}ms`)
          : subjectTokenUnavailable(`the subject token source did not return within ${this.timeoutMs}ms`)
      })) as ExchangeOutcome
    } catch (error) {
      return {
        error:
          error instanceof WorkloadIdentityError
            ? error
            : networkError(`the token exchange request failed (${errorName(error)})`),
      }
    } finally {
      stopSignal.removeEventListener('abort', onStop)
    }
  }

  private async callSubjectToken(): Promise<string> {
    let value: unknown
    try {
      value = await this.identity.subjectToken(this.identity.exchangeHost)
    } catch (error) {
      throw subjectTokenUnavailable(
        error instanceof SubjectTokenUnavailableError
          ? error.message
          : // The name only: the error's text could hold the token.
            `the subject token source threw ${errorName(error)}`
      )
    }
    if (typeof value !== 'string') {
      throw subjectTokenUnavailable(`the subject token source returned ${typeof value}, not a string`)
    }
    const token = value.trim()
    if (!token) {
      throw subjectTokenUnavailable('the subject token source returned an empty token')
    }
    return token
  }

  private async requestToken(subjectToken: string, signal: AbortSignal): Promise<ExchangeOutcome> {
    const { exchangeHost, projectId } = this.identity
    // Unbound from `options`, since some edge runtimes refuse a fetch called as a method.
    const { fetch, headers } = this.options
    const sentAt = Date.now()
    const response = await fetch(`${exchangeHost}/oauth/token`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: GRANT_TYPE,
        subject_token: subjectToken,
        subject_token_type: SUBJECT_TOKEN_TYPE,
        resource: `${exchangeHost}/api/projects/${projectId}`,
      }).toString(),
      // The body carries the platform's token, which must not follow a redirect to another host.
      redirect: 'manual',
      signal,
    })
    const fields = replyFields(parseJson(await response.text()))
    return response.status === 200
      ? readIssuedToken(fields, sentAt)
      : readRefusal(response, withoutTokens(fields, subjectToken))
  }
}

/** Lets a response that nobody reads give its connection back. Not awaited: a custom fetch's cancel may never settle. */
function releaseBody(response: PostHogFetchResponse): void {
  void Promise.resolve(response.body?.cancel()).catch(() => {})
}

const TOKEN_FIELDS = new Set(['access_token', 'refresh_token', 'id_token', 'subject_token'])

/** The value of every token field in a response, at any depth. */
function tokensIn(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.flatMap(tokensIn)
  }
  return Object.entries(replyFields(value)).flatMap(([key, item]) => {
    const token = TOKEN_FIELDS.has(key) ? text(item) : undefined
    return token === undefined ? tokensIn(item) : [token]
  })
}

/** Replaces the tokens wherever they appear in a response, in object keys too. */
function redactTokens(value: unknown, tokens: string[]): unknown {
  const redact = (part: string): string =>
    tokens.reduce((result, token) => result.split(token).join('[redacted]'), part)
  if (typeof value === 'string') {
    return redact(value)
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactTokens(item, tokens))
  }
  if (!isRecord(value)) {
    return value
  }
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [redact(key), redactTokens(item, tokens)]))
}

/** A refusal's fields go to logs, `onExchange` and the client's `error` event, so they must hold no token. */
function withoutTokens(fields: Record<string, unknown>, subjectToken: string): Record<string, unknown> {
  // Longest first, so that a token that contains another is replaced whole.
  const tokens = [subjectToken, ...tokensIn(fields)].sort((a, b) => b.length - a.length)
  return replyFields(redactTokens(fields, tokens))
}

function subjectTokenUnavailable(message: string): WorkloadIdentityError {
  return new WorkloadIdentityError({ code: 'subject_token_unavailable', message })
}

function networkError(message: string): WorkloadIdentityError {
  return new WorkloadIdentityError({ code: 'network_error', message })
}

/** An error's name, and its code or its cause's code, such as `TypeError: ECONNREFUSED`. Never its message. */
function errorName(error: unknown): string {
  if (!(error instanceof Error)) {
    return typeof error
  }
  const { code, cause } = error as { code?: unknown; cause?: { code?: unknown } }
  const detail = [code, cause?.code].find((candidate) => typeof candidate === 'string')
  return detail ? `${error.name}: ${detail}` : error.name
}

function readIssuedToken(fields: Record<string, unknown>, sentAt: number): IssuedToken {
  const { access_token: token, expires_in: expiresIn } = fields
  const lifetimeMs = typeof expiresIn === 'number' ? expiresIn * 1000 : NaN
  const expiresAt = sentAt + lifetimeMs
  // An expiry past the range of a Date is as unusable as a missing one.
  if (typeof token !== 'string' || !token || !(lifetimeMs > 0) || Number.isNaN(new Date(expiresAt).getTime())) {
    throw new WorkloadIdentityError({
      code: 'server_error',
      message: 'the token exchange response has no access_token or no valid expires_in',
      statusCode: 200,
    })
  }
  return { token, lifetimeMs, expiresAt }
}

/** The status, not the code PostHog sent, decides whether a refusal is terminal. */
function readRefusal(response: PostHogFetchResponse, fields: Record<string, unknown>): FailedExchange {
  const { status } = response
  const { error, error_code: errorCode, error_description: description, ...details } = fields
  const rateLimited = status === 429
  const serverError = status >= 500
  const fallbackCode = rateLimited ? 'rate_limited' : serverError ? 'server_error' : 'exchange_rejected'
  return {
    error: new WorkloadIdentityError({
      code: text(errorCode) ?? text(error) ?? fallbackCode,
      message: text(description) ?? `the token exchange returned HTTP ${status}`,
      terminal: !rateLimited && !serverError,
      statusCode: status,
      details,
    }),
    // Ignored on a 5xx, so a failing server can't stop exchanges for longer than the backoff allows.
    retryAfterMs: rateLimited
      ? parseRetryAfterMs(response.headers?.get('retry-after'), Date.now(), MAX_RETRY_AFTER_MS)
      : undefined,
  }
}
