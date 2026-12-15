import React from 'react'
import type { BootstrapConfig, PostHogConfig } from 'posthog-js'
import { isUndefined } from '@posthog/core'
import { ClientPostHogProvider } from '../client/ClientPostHogProvider.js'
import { cookies } from 'next/headers.js'
import type { PostHogOptions } from 'posthog-node'
import { getOrCreateNodeClient, getRegisteredNodeHost, resolveNodeProjectToken } from '../server/clientCache.node.js'
import { awaitRequestIO } from '../server/requestIO.js'
import {
    NEXTJS_CLIENT_DEFAULTS,
    getProjectTokenOption,
    isUsableClientProjectToken,
    normalizeConfigValue,
    resolveHost,
    resolveUiHost,
    sanitizePublicRegisteredHost,
    type PostHogClientConfig,
    type ProjectTokenOptions,
} from '../shared/config.js'
import { DEFAULT_API_HOST } from '../shared/constants.js'
import { readPostHogCookie, isOptedOut } from '../shared/cookie.js'

type AllFlagsOptions = {
    groups?: Record<string, string>
    personProperties?: Record<string, string>
    groupProperties?: Record<string, Record<string, string>>
    onlyEvaluateLocally?: boolean
    disableGeoip?: boolean
    flagKeys?: string[]
}

export interface BootstrapFlagsConfig {
    /** Specific flag keys to evaluate. If omitted, evaluates all flags. */
    flags?: string[]
    /** Groups to evaluate flags for (e.g., `{ company: 'posthog' }`). */
    groups?: AllFlagsOptions['groups']
    /** Known person properties to use for flag evaluation. */
    personProperties?: AllFlagsOptions['personProperties']
    /** Known group properties to use for flag evaluation, keyed by group type. */
    groupProperties?: AllFlagsOptions['groupProperties']
}

export interface PostHogProviderProps extends ProjectTokenOptions {
    /** Optional posthog-js configuration overrides. */
    clientOptions?: PostHogClientConfig
    /**
     * Options passed to the posthog-node client used for server-side flag evaluation.
     *
     * @deprecated Configure shared `posthog-node` options once via `registerPostHog({ serverOptions })`
     * in `instrumentation.ts` (supported out of the box in Next.js 15+, and in Next.js 13.2–14 with
     * `experimental: { instrumentationHook: true }`) and omit `serverOptions` here.
     */
    serverOptions?: Partial<PostHogOptions>
    /**
     * Enable server-side feature flag evaluation for bootstrap.
     *
     * When enabled, the provider calls `cookies()` to read the user's
     * identity and evaluates flags via `posthog-node`. This opts the
     * route into **dynamic rendering** (incompatible with static
     * generation / ISR).
     *
     * When omitted or falsy (default), no dynamic APIs are called and
     * the provider is safe for static rendering and PPR.
     */
    bootstrapFlags?: boolean | BootstrapFlagsConfig
    children: React.ReactNode
}

/**
 * PostHog provider for Next.js App Router.
 *
 * By default this component is **static-safe** — it does not call any
 * dynamic APIs (`cookies()`, `headers()`) and is compatible with static
 * generation, ISR, and Partial Prerendering (PPR).
 *
 * When `bootstrapFlags` is enabled, the provider evaluates feature flags
 * on the server and bootstraps the client SDK, which opts the route into
 * dynamic rendering.
 *
 * All PostHog hooks (`usePostHog`, `useFeatureFlagEnabled`, etc.)
 * require this provider as an ancestor.
 */
export async function PostHogProvider({
    clientOptions,
    serverOptions,
    bootstrapFlags,
    children,
    ...tokenOptions
}: PostHogProviderProps) {
    const projectToken = resolveNodeProjectToken(getProjectTokenOption(tokenOptions))
    if (!projectToken || !isUsableClientProjectToken(projectToken)) {
        return <>{children}</>
    }

    const explicitOrEnvHost = resolveHost(clientOptions?.api_host)
    const rawRegisteredHost = getRegisteredNodeHost(projectToken)
    const registeredHost = sanitizePublicRegisteredHost(rawRegisteredHost)
    if (!explicitOrEnvHost && rawRegisteredHost && !registeredHost) {
        // oxlint-disable-next-line no-console
        console.warn(
            '[PostHog Next.js] Registered server host is not safe to forward to the browser (e.g., contains URL credentials or uses a non-http(s) scheme) — set NEXT_PUBLIC_POSTHOG_HOST or clientOptions.api_host.'
        )
    }
    const host = explicitOrEnvHost ?? registeredHost ?? DEFAULT_API_HOST
    const uiHost = resolveUiHost(host, clientOptions?.ui_host, registeredHost)
    const resolvedOptions: Partial<PostHogConfig> = {
        ...NEXTJS_CLIENT_DEFAULTS,
        ...clientOptions,
        ...(host ? { api_host: host } : {}),
        ...(uiHost ? { ui_host: uiHost } : {}),
    }

    let bootstrap: BootstrapConfig | undefined

    if (bootstrapFlags) {
        // Keep Next.js dynamic-rendering control flow outside our error handler.
        // During static generation, cookies() throws a framework signal that must reach Next.js.
        const cookieStore = await cookies()
        await awaitRequestIO()

        try {
            bootstrap = await evaluateFlags(cookieStore, projectToken, resolvedOptions, bootstrapFlags, serverOptions)

            // Only disable the first-load fetch when we actually have bootstrap data.
            // If evaluateFlags returned undefined (no cookie, opted-out), the client
            // still needs to fetch flags on first load.
            if (bootstrap) {
                resolvedOptions.bootstrap = mergeBootstrap(bootstrap, resolvedOptions.bootstrap, bootstrapFlags)
                resolvedOptions.advanced_disable_feature_flags_on_first_load = true
            }
        } catch (error) {
            // oxlint-disable-next-line no-console
            console.warn('[PostHog Next.js] Failed to evaluate bootstrap flags:', error)
        }
    }

    return (
        <ClientPostHogProvider projectToken={projectToken} options={resolvedOptions}>
            {children}
        </ClientPostHogProvider>
    )
}

function mergeBootstrap(
    evaluatedBootstrap: BootstrapConfig,
    configuredBootstrap: BootstrapConfig | undefined,
    bootstrapFlags: boolean | BootstrapFlagsConfig
): BootstrapConfig {
    const evaluatedFlagKeys = typeof bootstrapFlags === 'object' ? bootstrapFlags.flags : undefined

    // A full evaluation is the source of truth for the complete flag state.
    if (!evaluatedFlagKeys) {
        return {
            ...configuredBootstrap,
            ...evaluatedBootstrap,
            featureFlags: evaluatedBootstrap.featureFlags ?? {},
            featureFlagPayloads: evaluatedBootstrap.featureFlagPayloads ?? {},
        }
    }

    // For a targeted evaluation, replace every requested key while preserving
    // configured values for flags that were intentionally not evaluated.
    const featureFlags = { ...configuredBootstrap?.featureFlags }
    const featureFlagPayloads = { ...configuredBootstrap?.featureFlagPayloads }
    for (const key of evaluatedFlagKeys) {
        delete featureFlags[key]
        delete featureFlagPayloads[key]
    }

    return {
        ...configuredBootstrap,
        ...evaluatedBootstrap,
        featureFlags: { ...featureFlags, ...evaluatedBootstrap.featureFlags },
        featureFlagPayloads: { ...featureFlagPayloads, ...evaluatedBootstrap.featureFlagPayloads },
    }
}

async function evaluateFlags(
    cookieStore: Awaited<ReturnType<typeof cookies>>,
    projectToken: string,
    options: Partial<PostHogConfig> | undefined,
    bootstrapFlags: boolean | BootstrapFlagsConfig,
    serverOptions?: Partial<PostHogOptions>
): Promise<BootstrapConfig | undefined> {
    if (isOptedOut(cookieStore, projectToken, options)) {
        return undefined
    }

    const cookieState = readPostHogCookie(cookieStore, projectToken)
    if (!cookieState) {
        return undefined
    }

    // Server-evaluated flags must match the identity the browser SDK will bootstrap.
    // If the configured identity differs from the cookie, let the client resolve its
    // final identity and fetch fresh flags instead of serving decisions for another user.
    const configuredDistinctID = options?.bootstrap?.distinctID
    if (!isUndefined(configuredDistinctID) && configuredDistinctID !== cookieState.distinctId) {
        return undefined
    }

    const explicitHost = normalizeConfigValue(serverOptions?.host)
    const { host: _ignoredHost, ...restServerOptions } = serverOptions ?? {}
    const nodeOptions: Partial<PostHogOptions> | undefined =
        serverOptions || explicitHost
            ? {
                  ...restServerOptions,
                  ...(explicitHost ? { host: explicitHost } : {}),
              }
            : undefined
    const client = await getOrCreateNodeClient(projectToken, nodeOptions, { callerLabel: 'PostHogProvider' })

    const { flags: flagKeys, ...flagOptions } = typeof bootstrapFlags === 'object' ? bootstrapFlags : {}
    const allFlagsOptions: AllFlagsOptions = { ...flagOptions, ...(flagKeys ? { flagKeys } : {}) }
    return client.getAllFlagsAndPayloads(cookieState.distinctId, allFlagsOptions)
}
