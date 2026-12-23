import { getProjectTokenOption, normalizeConfigValue, resolveProjectToken } from './shared/config.js'
import { captureNextRequestError, sendNextRequestError } from './server/captureRequestError.js'
import {
    getEffectiveEdgeClientOptions,
    getOrCreateEdgeClient,
    registerEdgeClientOptions,
    resolveEdgeProjectToken,
} from './server/clientCache.edge.js'
import { wrapProxy } from './server/withPostHogProxy.js'
import type { NextProxyHandler } from './server/withPostHogProxy.js'
import type {
    NextOnRequestError,
    NextRequestErrorContext,
    NextRequestErrorRequest,
    OnRequestErrorOptions,
} from './server/onRequestError.types.js'
import type { RegisterOptions } from './server/register.types.js'

/**
 * Registers and initializes the shared Edge-runtime `posthog-node` singleton
 * for a project, omitting Node-only process exception listeners.
 */
export async function registerPostHog(options: RegisterOptions = {}): Promise<void> {
    if (options.disabled) {
        return
    }

    try {
        const projectToken = resolveProjectToken(getProjectTokenOption(options))
        if (!projectToken) {
            return
        }

        const explicitHost = normalizeConfigValue(options.host) ?? normalizeConfigValue(options.serverOptions?.host)
        const {
            host: _serverOptionsHost,
            enableExceptionAutocapture: _enableExceptionAutocapture,
            ...restServerOptions
        } = options.serverOptions ?? {}
        const clientOptions = {
            ...restServerOptions,
            ...(explicitHost ? { host: explicitHost } : {}),
        }

        registerEdgeClientOptions(projectToken, clientOptions)

        await getOrCreateEdgeClient(projectToken, clientOptions, {
            callerLabel: 'registerPostHog',
        })
    } catch (error) {
        // oxlint-disable-next-line no-console
        console.warn('[PostHog Next.js] Failed to initialize PostHog in registerPostHog():', error)
    }
}

/**
 * Creates an edge-safe Next.js instrumentation `onRequestError` handler that
 * captures server-side errors with the edge build of `posthog-node`.
 */
export function createOnRequestError(options: OnRequestErrorOptions = {}): NextOnRequestError {
    return (error, request, context) => captureRequestError(error, request, context, options)
}

/**
 * Captures a Next.js server-side request error in the Edge runtime.
 */
export async function captureRequestError(
    error: unknown,
    request: NextRequestErrorRequest,
    context: NextRequestErrorContext,
    options: OnRequestErrorOptions = {}
): Promise<void> {
    await captureNextRequestError(
        error,
        request,
        context,
        options,
        getOrCreateEdgeClient,
        resolveEdgeProjectToken,
        'onRequestError',
        getEffectiveEdgeClientOptions
    )
}

export const onRequestError: NextOnRequestError = captureRequestError

/**
 * Wraps a Next.js `proxy` (or `middleware`) function to capture the errors it throws with the
 * edge build of `posthog-node`, then rethrows them. Where Next.js reports the error to
 * `onRequestError` as well, `onRequestError` skips it, so it is captured once.
 *
 * The error is rethrown at once, so the response does not wait for PostHog. The capture is
 * handed to `event.waitUntil`, which keeps a serverless function running for it for up to
 * 2 seconds. Each failing request is captured once, also when many throw one error object.
 */
export function withPostHogProxy<TResult>(
    proxy: NextProxyHandler<TResult>,
    options: OnRequestErrorOptions = {}
): NextProxyHandler<Promise<Awaited<TResult>>> {
    return wrapProxy(proxy, (error, request, context) =>
        options.disabled
            ? undefined
            : sendNextRequestError(
                  error,
                  request,
                  context,
                  options,
                  getOrCreateEdgeClient,
                  resolveEdgeProjectToken,
                  'withPostHogProxy',
                  getEffectiveEdgeClientOptions
              )
    )
}

export type {
    NextOnRequestError,
    NextRequestError,
    NextRequestErrorContext,
    NextRequestErrorRequest,
    OnRequestErrorBeforeCaptureContext,
    OnRequestErrorOptions,
} from './server/onRequestError.types.js'
export type { RegisterOptions } from './server/register.types.js'
