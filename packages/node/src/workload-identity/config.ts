import { removeTrailingSlash } from '@posthog/core'

import { CLOUD_APP_HOSTS } from '../cloud-app-hosts'
import type { PostHogOptions } from '../types'
import type { WorkloadIdentity } from './types'

/** Workload identity settings that passed validation. */
export type ResolvedWorkloadIdentity = Pick<WorkloadIdentity, 'subjectToken' | 'onExchange'> & {
  projectId: string
  exchangeHost: string
}

type ClientSettings = Pick<PostHogOptions, 'workloadIdentity' | 'secretKey' | 'personalApiKey' | 'appHost'>

/** Validates the client's workload identity settings. Throws an error that names the wrong setting. */
export function resolveWorkloadIdentity(options: ClientSettings, host: string): ResolvedWorkloadIdentity | undefined {
  const identity = options.workloadIdentity
  if (identity === undefined || identity === null) {
    return undefined
  }
  for (const setting of ['secretKey', 'personalApiKey'] as const) {
    if (isSet(options[setting])) {
      throw configurationError(`workloadIdentity replaces ${setting} and can't be combined with it. Remove ${setting}`)
    }
  }
  if (typeof identity.subjectToken !== 'function') {
    throw configurationError(
      'workloadIdentity.subjectToken must be a token source, such as fileSubjectToken(path) or gcpSubjectToken()'
    )
  }
  if (identity.onExchange !== undefined && typeof identity.onExchange !== 'function') {
    throw configurationError('workloadIdentity.onExchange must be a function')
  }
  return {
    projectId: resolveProjectId(identity.projectId),
    subjectToken: identity.subjectToken,
    onExchange: identity.onExchange,
    exchangeHost: resolveExchangeHost(identity, options.appHost, host),
  }
}

function configurationError(message: string): Error {
  return new Error(`[PostHog] Invalid workload identity configuration: ${message}.`)
}

function isSet(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== ''
}

function resolveProjectId(projectId: unknown): string {
  const id = typeof projectId === 'string' && /^\d+$/.test(projectId) ? Number(projectId) : projectId
  if (!Number.isSafeInteger(id) || (id as number) <= 0) {
    throw configurationError('workloadIdentity.projectId must be the ID of the PostHog project, a positive integer')
  }
  return String(id)
}

function resolveExchangeHost(identity: WorkloadIdentity, appHost: unknown, host: string): string {
  const { exchangeHost } = identity
  if (exchangeHost !== undefined && exchangeHost !== null && typeof exchangeHost !== 'string') {
    throw configurationError('workloadIdentity.exchangeHost must be a string, such as https://posthog.example.com')
  }
  if (isSet(exchangeHost)) {
    return configuredExchangeHost(exchangeHost, 'workloadIdentity.exchangeHost', identity.allowHttp)
  }
  if (isSet(appHost)) {
    return configuredExchangeHost(appHost, 'appHost', identity.allowHttp)
  }
  // A custom host is often an ingestion proxy, which must not receive the platform's token, so the
  // exchange host is never guessed from one.
  const cloudAppHost = cloudAppHostOf(parseOrigin(removeTrailingSlash(host)))
  if (!cloudAppHost) {
    throw configurationError(
      "set workloadIdentity.exchangeHost to your PostHog app host. The client's host is not PostHog Cloud, so the " +
        "exchange host can't be derived from it, and appHost is not set"
    )
  }
  return cloudAppHost
}

/** Validates before mapping to PostHog Cloud, which would silently drop the part that makes the value wrong. */
function configuredExchangeHost(configured: string, setting: string, allowHttp: boolean | undefined): string {
  const value = removeTrailingSlash(configured.trim())
  const origin = parseOrigin(value)
  if (!origin) {
    // The value isn't in the message, since it can hold credentials.
    throw configurationError(
      `${setting} must be an https origin, such as https://posthog.example.com, without credentials, a path, a query ` +
        'or a fragment'
    )
  }
  if (origin.protocol === 'http:' && allowHttp !== true) {
    throw configurationError(
      `${setting} must use https. Set workloadIdentity.allowHttp to true to allow http during local development`
    )
  }
  return cloudAppHostOf(origin) ?? value
}

/**
 * The value as a URL when it is only a scheme, a host and an optional port. The pattern runs first because
 * the URL parser drops an empty query or fragment and repairs values such as `https:/host`.
 */
function parseOrigin(value: string): URL | undefined {
  return /^https?:\/\/[^\s/\\?#@]+$/i.test(value) && URL.canParse(value) ? new URL(value) : undefined
}

function cloudAppHostOf(origin: URL | undefined): string | undefined {
  // `URL.origin` is lowercase and leaves out port 443.
  return origin && CLOUD_APP_HOSTS[origin.origin]
}
