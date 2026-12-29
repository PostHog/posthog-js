export interface WorkloadIdentityErrorParams {
  code: string
  message: string
  terminal?: boolean
  statusCode?: number
  details?: Record<string, unknown>
}

/**
 * A failed workload token exchange.
 *
 * Flag evaluation and background polling never throw it. It reaches `workloadIdentity.onExchange` and
 * the logs, and the client's `error` event when a definitions refresh was skipped because of it.
 * It never contains the platform's token or the PostHog token.
 */
export class WorkloadIdentityError extends Error {
  override name = 'WorkloadIdentityError'
  /**
   * PostHog's `error_code`, or its OAuth `error` when it sent no `error_code`, unchanged, so it can be a code
   * not listed here. When PostHog sent neither, it is one of the client's own codes:
   *
   * - `subject_token_unavailable`: the token source failed, timed out, or returned an empty token.
   * - `network_error`: the exchange request got no response, for example because it timed out.
   * - `rate_limited`: PostHog answered 429.
   * - `server_error`: PostHog answered 5xx, or 200 with a body the client can't read.
   * - `exchange_rejected`: PostHog refused the exchange with another status.
   */
  readonly code: string
  /**
   * Whether PostHog refused the exchange with a status other than 200, 429 or 5xx, so retrying soon won't help
   * until something changes, such as a trusted workload. The client retries a terminal failure every
   * 5 minutes, a 429 after its `Retry-After`, and any other failure with exponential backoff up to 5 minutes.
   */
  readonly terminal: boolean
  /** The HTTP status of the exchange response, when there was one. */
  readonly statusCode?: number
  /** The other fields of PostHog's error response, such as the link that approves a pending request. Any token in them is redacted. */
  readonly details: Record<string, unknown>

  constructor(params: WorkloadIdentityErrorParams) {
    super(params.message)
    this.code = params.code
    this.terminal = params.terminal ?? false
    this.statusCode = params.statusCode
    this.details = params.details ?? {}
  }
}
