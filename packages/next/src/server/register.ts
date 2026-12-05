import type { PostHog } from 'posthog-node'
import {
    getProjectTokenOption,
    normalizeConfigValue,
    resolveHostOrDefault,
    resolveProjectToken,
} from '../shared/config.js'
import { getOrCreateNodeClient } from './clientCache.node.js'
import { isNodeRuntime } from './runtime.js'
import type { NextRegister, RegisterOptions } from './register.types.js'

export type { NextRegister, RegisterOptions } from './register.types.js'

/**
 * Initializes the shared server-side `posthog-node` singleton at startup with
 * `enableExceptionAutocapture: true` by default in `serverOptions`, so uncaught
 * exceptions and unhandled promise rejections are captured automatically in the
 * Node.js runtime.
 *
 * Call this helper inside an existing `instrumentation.ts` `register()` function
 * when composing PostHog with other startup instrumentation (such as OpenTelemetry
 * or Sentry). For standalone setup, export `register` or `createRegister(...)` directly.
 *
 * Pass shared `posthog-node` options (`secretKey`, `beforeSend`, `fetch`,
 * `privacyMode`, `flushAt`, etc.) in `serverOptions` and omit them from downstream
 * Node initializers (`createPostHog`, `PostHogProvider`, `createOnRequestError`,
 * `createPostHogSpanContext`) so they share one client and inherit those settings.
 * Downstream callers that specify stricter privacy options (`beforeSend`,
 * `privacyMode`, or `disabled`) not present on the startup client fail closed into
 * a separate client so those protections are never silently bypassed.
 *
 * Process-level exception autocapture (`uncaughtException` / `unhandledRejection`)
 * runs outside request and cookie scope and does not apply per-request consent
 * cookies (unlike `onRequestError` and `getPostHog()`).
 *
 * Next.js supports `instrumentation.ts` out of the box in Next.js 15+ (Next.js 13.2–14
 * requires `experimental: { instrumentationHook: true }` in `next.config`). For
 * Pages Router-only apps on Next.js 14 (outside the React Server Components graph)
 * or as a dedicated instrumentation entrypoint, import from
 * `@posthog/next/instrumentation`.
 *
 * Safe no-op in the Edge runtime, where Node.js process exception listeners are
 * not available. Because `registerPostHog` / `register` / `createRegister` is a no-op
 * in Edge, Edge `createOnRequestError` and `withPostHogProxy` handlers still need
 * their own `serverOptions`.
 *
 * @example
 * ```ts
 * // instrumentation.ts (composing with existing startup logic)
 * import { registerPostHog } from '@posthog/next/instrumentation'
 *
 * export async function register() {
 *     if (process.env.NEXT_RUNTIME === 'nodejs') {
 *         await registerPostHog({
 *             serverOptions: { privacyMode: true },
 *         })
 *     }
 * }
 * ```
 */
export async function registerPostHog(options: RegisterOptions = {}): Promise<void> {
    if (options.disabled || !isNodeRuntime()) {
        return
    }

    let enableExceptionAutocapture: boolean
    let client: PostHog
    try {
        const projectToken = resolveProjectToken(getProjectTokenOption(options))
        if (!projectToken) {
            return
        }

        const host = resolveHostOrDefault(normalizeConfigValue(options.host) ?? options.serverOptions?.host)
        enableExceptionAutocapture = options.serverOptions?.enableExceptionAutocapture ?? true

        const clientOptions = {
            ...options.serverOptions,
            host,
            enableExceptionAutocapture,
        }
        client = enableExceptionAutocapture
            ? await getOrCreateNodeClient(projectToken, clientOptions, {
                  ignoredMismatchKeys: ['enableExceptionAutocapture'],
              })
            : await getOrCreateNodeClient(projectToken, clientOptions)
    } catch (error) {
        // oxlint-disable-next-line no-console
        console.warn('[PostHog Next.js] Failed to initialize PostHog in register():', error)
        return
    }

    if (enableExceptionAutocapture && client?.options && client.options.enableExceptionAutocapture !== true) {
        // oxlint-disable-next-line no-console
        console.warn(
            '[PostHog Next.js] PostHog client was already initialized without enableExceptionAutocapture; process-level exception autocapture is not active. Run register(), createRegister({ serverOptions }), or registerPostHog({ serverOptions }) before creating server clients, or pass enableExceptionAutocapture: true to the first initializer.'
        )
    }
}

/**
 * Creates a Next.js instrumentation `register` hook that initializes the shared
 * server-side `posthog-node` singleton at startup with `enableExceptionAutocapture: true`
 * by default in `serverOptions`, so uncaught exceptions and unhandled promise rejections
 * are captured automatically in the Node.js runtime.
 *
 * To compose PostHog inside an existing `export async function register()`, call
 * `registerPostHog({ serverOptions })` directly instead (for example, guarded by
 * `if (process.env.NEXT_RUNTIME === 'nodejs')`).
 *
 * Pass shared `posthog-node` options (`secretKey`, `beforeSend`, `fetch`,
 * `privacyMode`, `flushAt`, etc.) to `createRegister({ serverOptions })` and omit
 * them from downstream Node initializers (`createPostHog`, `PostHogProvider`,
 * `createOnRequestError`, `createPostHogSpanContext`) so they share one client and
 * inherit those protections — especially function-valued options such as `beforeSend`
 * or `fetch`, whose references differ across Next.js webpack layers. Downstream
 * callers that add stricter `beforeSend`, `privacyMode`, or `disabled` options fail
 * closed into a separate client rather than bypassing those protections.
 *
 * Process-level exception autocapture runs outside request and cookie scope and does
 * not apply per-request consent cookies (unlike `onRequestError` and `getPostHog()`).
 *
 * Next.js supports `instrumentation.ts` out of the box in Next.js 15+ (Next.js 13.2–14
 * requires `experimental: { instrumentationHook: true }` in `next.config`). Import
 * from `@posthog/next/instrumentation` in Pages Router-only Next.js 14 apps (where
 * `instrumentation.ts` runs outside the `react-server` graph) or as a dedicated
 * Node+Edge instrumentation entrypoint.
 *
 * Safe no-op in the Edge runtime, where Node.js process exception listeners are
 * not available. Because `register` / `createRegister` is a no-op in Edge, Edge
 * `createOnRequestError` and `withPostHogProxy` handlers still need their own
 * `serverOptions`.
 *
 * @example
 * ```ts
 * // instrumentation.ts
 * export { register, onRequestError } from '@posthog/next/instrumentation'
 * ```
 *
 * @example
 * ```ts
 * // instrumentation.ts (custom shared serverOptions)
 * import { createRegister, createOnRequestError } from '@posthog/next/instrumentation'
 *
 * export const register = createRegister({
 *     host: 'https://eu.i.posthog.com',
 *     serverOptions: { privacyMode: true },
 * })
 * export const onRequestError = createOnRequestError({ host: 'https://eu.i.posthog.com' })
 * ```
 */
export function createRegister(options: RegisterOptions = {}): NextRegister {
    return () => registerPostHog(options)
}

/**
 * Default Next.js instrumentation `register` hook. Export this from `instrumentation.ts`
 * to initialize the shared server-side `posthog-node` singleton at startup with
 * `enableExceptionAutocapture: true` by default in `serverOptions`.
 *
 * Use `createRegister({ serverOptions })` if your app needs custom `posthog-node`
 * options (`secretKey`, `beforeSend`, `fetch`, `privacyMode`, `flushAt`, etc.), or
 * call `registerPostHog({ serverOptions })` inside an existing `register()` function
 * when composing with other startup instrumentation. Omit those shared options from
 * downstream Node initializers (`createPostHog`, `PostHogProvider`,
 * `createOnRequestError`, `createPostHogSpanContext`) so they reuse the startup
 * client. Because `register` is a no-op in the Edge runtime, Edge
 * `createOnRequestError` and `withPostHogProxy` handlers still need their own
 * `serverOptions`.
 *
 * Process-level exception autocapture runs outside request and cookie scope and does
 * not apply per-request consent cookies (unlike `onRequestError` and `getPostHog()`).
 *
 * Next.js supports `instrumentation.ts` out of the box in Next.js 15+ (Next.js 13.2–14
 * requires `experimental: { instrumentationHook: true }` in `next.config`). Import
 * from `@posthog/next/instrumentation` in Pages Router-only Next.js 14 apps or as a
 * dedicated Node+Edge instrumentation entrypoint.
 */
export const register: NextRegister = () => registerPostHog()
