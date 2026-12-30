import type { WorkloadIdentityError } from './errors'

/**
 * Returns a fresh OIDC token from the platform the app runs on, issued for `audience`: the exchange host,
 * such as `https://us.posthog.com`. The client calls it on every exchange and never caches the result.
 * Throw, or reject the promise, to report a failure.
 *
 * `signal` aborts when the exchange times out or the client shuts down. Pass it to any request the source makes, so
 * that a stalled one doesn't keep the process running.
 */
export type SubjectTokenSource = (audience: string, signal?: AbortSignal) => string | Promise<string>

/** The outcome of one workload token exchange. `error` is set only when it failed. */
export type WorkloadExchangeEvent =
  | {
      /** When the new PostHog token expires. */
      expiresAt: Date
      error?: undefined
      nextRetry?: undefined
    }
  | {
      expiresAt?: undefined
      /** Why the exchange failed. */
      error: WorkloadIdentityError
      /** The earliest time the client exchanges again. */
      nextRetry: Date
    }

/**
 * Fetches local evaluation flag definitions with a short-lived PostHog token instead of a stored `secretKey`.
 *
 * The client exchanges the OIDC token the platform issues to the workload, such as a Kubernetes projected
 * service account token, for a PostHog token, and refreshes it before it expires. An organization admin must add
 * a trusted workload that matches the workload. A failed exchange never stops flag evaluation: the client keeps the
 * definitions it has, keeps using its current token until that expires, and retries.
 */
export interface WorkloadIdentity {
  /** The ID of the PostHog project the token is for, as a positive integer or a string of digits. */
  projectId: number | string
  /**
   * Where the platform's OIDC token comes from. Use `fileSubjectToken` for a token the platform writes to a
   * file, `gcpSubjectToken` on Google Cloud, or your own function.
   */
  subjectToken: SubjectTokenSource
  /**
   * The PostHog app host that exchanges tokens, such as `https://posthog.example.com`. The token source gets a
   * token for this audience. Defaults to the client's `appHost`, or to the app host of a PostHog Cloud `host`.
   * Set one of the two when `host` is not PostHog Cloud, such as an ingestion proxy, which must not receive the
   * platform's token. Flag definitions requests still go to `host`, with the short-lived PostHog token, so use an
   * `https` `host` that you trust with it. `exchangeHost` must be an origin without credentials, a path, a query or
   * a fragment.
   */
  exchangeHost?: string
  /**
   * Called after every exchange with its outcome, for logs and metrics. It never receives a token. An error it
   * throws is logged and changes nothing else.
   */
  onExchange?: (event: WorkloadExchangeEvent) => void
  /**
   * Allows an `http` exchange host, such as `http://localhost:8010` during local development. The platform's
   * token then travels unencrypted. It doesn't cover the client's `host`, whose scheme isn't checked.
   *
   * @default false
   */
  allowHttp?: boolean
}
