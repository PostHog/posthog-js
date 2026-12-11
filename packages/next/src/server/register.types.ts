import type { PostHogOptions } from 'posthog-node'
import type { ProjectTokenOptions } from '../shared/config.js'

export interface RegisterOptions extends ProjectTokenOptions {
    /** PostHog host. Defaults to NEXT_PUBLIC_POSTHOG_HOST, then https://us.i.posthog.com. */
    host?: string
    /**
     * Additional `posthog-node` options for the shared server-side client.
     * `enableExceptionAutocapture` defaults to `true` unless explicitly overridden here.
     *
     * @see registerPostHog for how these options are shared with downstream initializers.
     */
    serverOptions?: Partial<PostHogOptions>
    /** Set to true to disable PostHog initialization in this instrumentation hook. */
    disabled?: boolean
}

export type NextRegister = () => void | Promise<void>
