import type { BatchEmailRecipientResult } from './types'

/**
 * A coarse category of the failure, for code that branches on the kind of failure rather than the exact `code`.
 */
export type EmailErrorName =
  | 'validation_error'
  | 'missing_api_key'
  | 'invalid_permission'
  | 'not_found'
  | 'concurrent_idempotent_requests'
  | 'invalid_idempotent_request'
  | 'rate_limit_exceeded'
  | 'monthly_quota_exceeded'
  | 'service_unavailable'
  | 'application_error'

export interface EmailErrorParams {
  code: string
  message: string
  statusCode?: number
  why?: string
  fix?: string
  docsUrl?: string
  field?: string
  retryAfterMs?: number
  messageId?: string
  results?: BatchEmailRecipientResult[]
  cause?: unknown
}

/**
 * PostHog refused an email call, or the client could not tell whether it succeeded.
 *
 * Branch on `code`, PostHog's stable error code, or on `name`, a coarse category of the
 * failure. The message never contains the secret key or the request body.
 */
export class EmailError extends Error {
  /** A coarse category of the failure, such as `rate_limit_exceeded`. */
  override name: EmailErrorName
  /**
   * PostHog's error code, such as `quota_limited`, or an SDK code, such as `network_error`,
   * `missing_secret_key`, `missing_app_host`, `client_disabled` or `client_closed`.
   */
  readonly code: string
  /** The HTTP status, when PostHog or its file storage answered. */
  readonly statusCode?: number
  /** Why PostHog or the client refused the call, when PostHog or the client said. */
  readonly why?: string
  /** What to change before you call again, when PostHog or the client said. */
  readonly fix?: string
  /** A docs page about the error, when PostHog sent one. */
  readonly docsUrl?: string
  /** The request field the error is about, when PostHog named one. */
  readonly field?: string
  /** How long PostHog asked the client to wait before it sends again, in milliseconds. */
  readonly retryAfterMs?: number
  /** The message ID of an email PostHog accepted although the call failed, such as an unconfirmed scheduled send. */
  readonly messageId?: string
  /**
   * Only from `emails.batch()`, once it sent its request: what happened to each recipient, in the order you passed
   * them. Each is `failed` when PostHog refused the request, or `unconfirmed` when PostHog may have queued it, such as
   * when a retry was refused after an earlier attempt wasn't confirmed.
   */
  readonly results?: BatchEmailRecipientResult[]

  constructor(params: EmailErrorParams) {
    super(params.message, params.cause === undefined ? undefined : { cause: params.cause })
    this.name = emailErrorName(params.statusCode, params.code)
    this.code = params.code
    this.statusCode = params.statusCode
    this.why = params.why
    this.fix = params.fix
    this.docsUrl = params.docsUrl
    this.field = params.field
    this.retryAfterMs = params.retryAfterMs
    this.messageId = params.messageId
    this.results = params.results
  }
}

const LIMIT_CODES: ReadonlySet<string> = new Set(['too_many_attachments', 'message_too_large'])

function emailErrorName(status: number | undefined, code: string): EmailErrorName {
  if (code === 'missing_secret_key' || status === 401) {
    return 'missing_api_key'
  }
  if (status === undefined) {
    if (code === 'network_error') {
      return 'service_unavailable'
    }
    return code.startsWith('invalid_') || LIMIT_CODES.has(code) ? 'validation_error' : 'application_error'
  }
  if (code === 'attachment_upload_failed') {
    return status >= 500 ? 'service_unavailable' : 'application_error'
  }
  switch (status) {
    case 400:
      return 'validation_error'
    case 403:
      return 'invalid_permission'
    case 404:
      return 'not_found'
    case 409:
      if (code === 'template_outdated') {
        return 'validation_error'
      }
      return code === 'batch_unavailable' ? 'application_error' : 'concurrent_idempotent_requests'
    case 422:
      // The template send route also answers 422 for send checks such as recipient_suppressed.
      return code === 'idempotency_key_reused' ? 'invalid_idempotent_request' : 'validation_error'
    case 429:
      return code === 'quota_limited' ? 'monthly_quota_exceeded' : 'rate_limit_exceeded'
    case 503:
      return 'service_unavailable'
    default:
      return 'application_error'
  }
}
