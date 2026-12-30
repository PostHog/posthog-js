import type { PostHogOptions } from 'posthog-node'
import type { ProjectTokenOptions } from '../shared/config.js'

export interface RegisterOptions extends ProjectTokenOptions {
    /** PostHog host. Defaults to NEXT_PUBLIC_POSTHOG_HOST, then https://us.i.posthog.com. */
    host?: string
    /**
     * Shared `posthog-node` options for the server-side client.
     * On Node.js, `enableExceptionAutocapture` defaults to `true` per registered
     * project unless explicitly set to `false` here. On Edge, Node process
     * exception listeners are skipped.
     *
     * @see registerPostHog for startup ordering, multi-project registration, and Edge behavior.
     */
    serverOptions?: Partial<PostHogOptions>
    /** Set to true to disable PostHog initialization in this registration call. */
    disabled?: boolean
}
