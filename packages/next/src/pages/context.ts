import { isFunction, isObject } from '@posthog/core'
import type { PagesPostHogContext } from '../shared/identity.js'

export function isNonCallableObject(value: unknown): value is object {
    return isObject(value) && !isFunction(value)
}

export function isPagesPostHogContext(value: unknown): value is PagesPostHogContext {
    return (
        isNonCallableObject(value) &&
        'req' in value &&
        isNonCallableObject((value as { req?: unknown }).req) &&
        'res' in value &&
        isNonCallableObject((value as { res?: unknown }).res)
    )
}

export function normalizePagesPostHogContext(
    ctxOrReq: PagesPostHogContext | PagesPostHogContext['req'],
    res: PagesPostHogContext['res'] | undefined,
    callerName: string
): PagesPostHogContext {
    if (isPagesPostHogContext(ctxOrReq)) {
        return ctxOrReq
    }
    if (isNonCallableObject(ctxOrReq) && isNonCallableObject(res)) {
        return { req: ctxOrReq as PagesPostHogContext['req'], res }
    }
    throw new TypeError(`[PostHog Next.js] ${callerName} requires a Pages Router context ({ req, res }) or (req, res).`)
}
