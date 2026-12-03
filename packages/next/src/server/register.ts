import 'server-only'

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

async function registerPostHog(options: RegisterOptions = {}): Promise<void> {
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
            '[PostHog Next.js] PostHog client was already initialized without enableExceptionAutocapture; process-level exception autocapture is not active. Run register() or createRegister({ serverOptions }) before creating server clients, or pass enableExceptionAutocapture: true to the first initializer.'
        )
    }
}

/**
 * Creates a Next.js instrumentation `register` hook that initializes the shared
 * server-side `posthog-node` singleton at startup with `enableExceptionAutocapture: true`
 * by default in `serverOptions`, so uncaught exceptions and unhandled promise rejections
 * are captured automatically in the Node.js runtime.
 *
 * Because the shared client is cached per `projectToken` + `host`, `register()` owns
 * initial client configuration at startup. Pass shared `posthog-node` options
 * (`secretKey`, `beforeSend`, `fetch`, `privacyMode`, `flushAt`, etc.) to
 * `createRegister({ serverOptions })` and omit them from downstream Node initializers
 * (`createPostHog`, `PostHogProvider`, `createOnRequestError`, `createPostHogSpanContext`)
 * — especially function-valued options such as `beforeSend` or `fetch`, whose references
 * differ across Next.js webpack layers.
 *
 * Next.js supports `instrumentation.ts` out of the box in Next.js 15+ (Next.js 13.2–14
 * requires `experimental: { instrumentationHook: true }` in `next.config`).
 *
 * Safe no-op in the Edge runtime, where Node.js process exception listeners are
 * not available. Because `register` / `createRegister` is a no-op in Edge, Edge
 * `createOnRequestError` and `withPostHogProxy` handlers still need their own
 * `serverOptions`.
 *
 * @example
 * ```ts
 * // instrumentation.ts
 * export { register, onRequestError } from '@posthog/next'
 * ```
 *
 * @example
 * ```ts
 * // instrumentation.ts (custom shared serverOptions)
 * import { createRegister, createOnRequestError } from '@posthog/next'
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
 * Because the shared client is cached per `projectToken` + `host`, use
 * `createRegister({ serverOptions })` instead if your app needs custom `posthog-node`
 * options (`secretKey`, `beforeSend`, `fetch`, `privacyMode`, `flushAt`, etc.) and
 * omit them from downstream Node initializers (`createPostHog`, `PostHogProvider`,
 * `createOnRequestError`, `createPostHogSpanContext`). Because `register` is a no-op
 * in the Edge runtime, Edge `createOnRequestError` and `withPostHogProxy` handlers
 * still need their own `serverOptions`.
 *
 * Next.js supports `instrumentation.ts` out of the box in Next.js 15+ (Next.js 13.2–14
 * requires `experimental: { instrumentationHook: true }` in `next.config`).
 */
export const register: NextRegister = () => registerPostHog()
