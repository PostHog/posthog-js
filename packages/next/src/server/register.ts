import type { PostHog } from 'posthog-node'
import { getProjectTokenOption, normalizeConfigValue, resolveProjectToken } from '../shared/config.js'
import { getOrCreateNodeClient, registerNodeClientOptions, reportNodeCacheErrorOnce } from './clientCache.node.js'
import { isNodeRuntime } from './runtime.js'
import type { RegisterOptions } from './register.types.js'

export type { RegisterOptions } from './register.types.js'

/**
 * Registers and initializes the shared server-side `posthog-node` singleton for
 * a project at startup.
 *
 * On Node.js, `enableExceptionAutocapture` defaults to `true` per registered
 * project so uncaught exceptions and unhandled promise rejections are captured
 * automatically. Pass `serverOptions: { enableExceptionAutocapture: false }` to
 * opt out (for example on secondary projects or standalone CLI scripts).
 *
 * Pass shared `posthog-node` options (`secretKey`, `beforeSend`, `fetch`,
 * `privacyMode`, `flushAt`, `host`, etc.) once here and omit them from
 * downstream callers (`createPostHog`, `getServerPostHog`, `PostHogProvider`,
 * `createOnRequestError`, `createPostHogSpanContext`). Conflicting options across callers for the same
 * `projectToken` are unsupported: downstream options are ignored and logged via
 * `console.error`.
 *
 * Process-level exception autocapture (`uncaughtException` / `unhandledRejection`)
 * runs outside request and cookie scope and does not apply per-request consent
 * cookies (unlike `onRequestError` and `getPostHog()`).
 *
 * Safe to call in both Node.js and Edge runtimes without a `NEXT_RUNTIME === 'nodejs'`
 * guard: the `@posthog/next/instrumentation` Edge export registers the Edge client
 * cache while skipping Node process exception listeners.
 *
 * Next.js supports `instrumentation.ts` out of the box in Next.js 15+ (Next.js 13.2–14
 * requires `experimental: { instrumentationHook: true }` in `next.config`).
 *
 * @example
 * ```ts
 * // instrumentation.ts
 * import { registerPostHog } from '@posthog/next/instrumentation'
 *
 * export async function register() {
 *     await registerPostHog({
 *         serverOptions: { privacyMode: true },
 *     })
 * }
 * ```
 */
export async function registerPostHog(options: RegisterOptions = {}): Promise<void> {
    if (options.disabled || !isNodeRuntime()) {
        return
    }

    let projectToken: string | undefined
    let enableExceptionAutocapture: boolean
    let client: PostHog
    try {
        projectToken = resolveProjectToken(getProjectTokenOption(options))
        if (!projectToken) {
            return
        }

        const explicitHost = normalizeConfigValue(options.host) ?? normalizeConfigValue(options.serverOptions?.host)
        enableExceptionAutocapture = options.serverOptions?.enableExceptionAutocapture ?? true

        const { host: _serverOptionsHost, ...restServerOptions } = options.serverOptions ?? {}
        const clientOptions = {
            ...restServerOptions,
            ...(explicitHost ? { host: explicitHost } : {}),
            enableExceptionAutocapture,
        }

        registerNodeClientOptions(projectToken, clientOptions)

        client = await getOrCreateNodeClient(projectToken, clientOptions, {
            callerLabel: 'registerPostHog',
            ...(enableExceptionAutocapture ? { ignoredMismatchKeys: ['enableExceptionAutocapture'] } : {}),
        })
    } catch (error) {
        // oxlint-disable-next-line no-console
        console.warn('[PostHog Next.js] Failed to initialize PostHog in registerPostHog():', error)
        return
    }

    if (enableExceptionAutocapture && client?.options && client.options.enableExceptionAutocapture !== true) {
        reportNodeCacheErrorOnce(
            projectToken,
            'registerPostHog:missing-exception-autocapture',
            '[PostHog Next.js] PostHog client was already initialized without enableExceptionAutocapture; process-level exception autocapture is not active. Call registerPostHog({ serverOptions }) in instrumentation.ts before creating server clients.'
        )
    }
}
