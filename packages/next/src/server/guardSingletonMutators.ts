import { isFunction } from '@posthog/core'

export const SYNC_SINGLETON_MUTATORS: ReadonlySet<string | symbol> = new Set<string | symbol>([
    'overrideFeatureFlags',
    'debug',
    'setPersistedProperty',
])

export const ASYNC_SINGLETON_MUTATORS: ReadonlySet<string | symbol> = new Set<string | symbol>([
    'register',
    'unregister',
    'registerOptions',
    'unregisterOptions',
    'optOut',
    'optIn',
    'disable',
    'enable',
    'shutdown',
])

export interface SingletonMutatorGuardOptions {
    /** Description of the client in warning messages. Defaults to `'a request-scoped client'`. */
    clientLabel?: string
    /** Reason suffix explaining why the call is ignored. */
    reason?: string
    /** Extra guidance appended when `shutdown()` is ignored. */
    shutdownHint?: string
}

const DEFAULT_CLIENT_LABEL = 'a request-scoped client'
const DEFAULT_REASON = 'because it would mutate the shared PostHog singleton across requests.'

function formatMutatorWarning(prop: string | symbol, options?: SingletonMutatorGuardOptions): string {
    const label = options?.clientLabel ?? DEFAULT_CLIENT_LABEL
    const reason = options?.reason ?? DEFAULT_REASON
    const extra = prop === 'shutdown' && options?.shutdownHint ? options.shutdownHint : ''
    return `[PostHog Next.js] "${String(prop)}()" is ignored on ${label} ${reason}${extra}`
}

export function interceptSingletonMutator(
    prop: string | symbol,
    options?: SingletonMutatorGuardOptions
): ((...args: unknown[]) => unknown) | undefined {
    if (SYNC_SINGLETON_MUTATORS.has(prop)) {
        return () => {
            // oxlint-disable-next-line no-console
            console.warn(formatMutatorWarning(prop, options))
            return undefined
        }
    }
    if (ASYNC_SINGLETON_MUTATORS.has(prop)) {
        return async () => {
            // oxlint-disable-next-line no-console
            console.warn(formatMutatorWarning(prop, options))
            return undefined
        }
    }
    if (prop === 'on') {
        return () => {
            // oxlint-disable-next-line no-console
            console.warn(formatMutatorWarning(prop, options))
            return () => {}
        }
    }
    return undefined
}

/**
 * Wraps the shared client in a Proxy that blocks mutators capable of affecting
 * other callers, without altering the active AsyncLocalStorage context.
 */
export function guardSingletonMutators<TClient extends object>(
    client: TClient,
    options?: SingletonMutatorGuardOptions
): TClient {
    return new Proxy(client, {
        get(target, prop) {
            const mutator = interceptSingletonMutator(prop, options)
            if (mutator) {
                return mutator
            }
            const value = Reflect.get(target, prop, target)
            return isFunction(value) ? value.bind(target) : value
        },
    })
}
