import type { PostHogOptions } from 'posthog-node'
import type { ProjectTokenOptions } from '../shared/config.js'
import type { ConsentConfig } from '../shared/cookie.js'

export type NextRequestError = Error & { digest?: string }

type HeaderValue = string | string[] | null | undefined

type HeadersLike = { get(name: string): string | null | undefined } | Record<string, HeaderValue> | undefined | null

export interface NextRequestErrorRequest {
    headers?: HeadersLike
    method?: string
    path?: string
    url?: string
}

export interface NextRequestErrorContext {
    routerKind?: string
    routePath?: string
    routeType?: string
    renderSource?: string
    revalidateReason?: string
    [key: string]: unknown
}

export interface OnRequestErrorBeforeCaptureContext {
    error: unknown
    request: NextRequestErrorRequest
    context: NextRequestErrorContext
    distinctId?: string
    properties: Record<string, unknown>
}

export interface OnRequestErrorOptions extends ProjectTokenOptions {
    /**
     * PostHog host. When omitted, inherits the registered client's host from `registerPostHog()`,
     * or falls back to `NEXT_PUBLIC_POSTHOG_HOST` then `https://us.i.posthog.com`.
     */
    host?: string
    /**
     * Additional posthog-node options for the server-side client.
     *
     * @deprecated Configure shared `posthog-node` options once via `registerPostHog({ serverOptions })`
     * in `instrumentation.ts` (supported out of the box in Next.js 15+, and in Next.js 13.2–14 with
     * `experimental: { instrumentationHook: true }`) and omit `serverOptions` here.
     */
    serverOptions?: Partial<PostHogOptions>
    /** Set to true to disable server-side exception capture for this handler. */
    disabled?: boolean
    /**
     * Consent options used when checking the PostHog opt-out cookie before capturing.
     * These mirror the browser SDK consent cookie options.
     */
    consent?: ConsentConfig
    /**
     * Optionally add or override properties before capture. Return false to skip capture.
     */
    beforeCapture?: (
        captureContext: OnRequestErrorBeforeCaptureContext
    ) => Record<string, unknown> | false | void | Promise<Record<string, unknown> | false | void>
}

export type NextOnRequestError = (
    error: unknown,
    request: NextRequestErrorRequest,
    context: NextRequestErrorContext
) => void | Promise<void>
