import type { PostHogOptions } from 'posthog-node'
import type { ProjectTokenOptions } from '../shared/config.js'

export interface RegisterOptions extends ProjectTokenOptions {
    /** PostHog host. Defaults to NEXT_PUBLIC_POSTHOG_HOST, then https://us.i.posthog.com. */
    host?: string
    /**
     * Additional `posthog-node` options for the shared server-side client.
     *
     * `enableExceptionAutocapture` defaults to `true` unless explicitly overridden here.
     * Pass shared `posthog-node` options (such as `secretKey`, `beforeSend`, `fetch`,
     * `privacyMode`, or `flushAt`) here and omit them from downstream Node initializers
     * (`createPostHog`, `PostHogProvider`, `createOnRequestError`) so they share one
     * client and inherit those protections — especially function-valued options like
     * `beforeSend` or `fetch`, whose references differ across Next.js webpack layers.
     * Downstream callers that specify stricter `beforeSend`, `privacyMode`, or `disabled`
     * options not set here fail closed into a separate client rather than bypassing them.
     * Edge `createOnRequestError` and `withPostHogProxy` handlers still need their own
     * `serverOptions` because `register` / `createRegister` / `registerPostHog` is a
     * no-op in Edge.
     */
    serverOptions?: Partial<PostHogOptions>
    /** Set to true to disable PostHog initialization in this instrumentation hook. */
    disabled?: boolean
}

export type NextRegister = () => void | Promise<void>
