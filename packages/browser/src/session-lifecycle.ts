// Browser session rules. See ../SESSION_LIFECYCLE.md. No clock, storage, ID generators or listeners.
import { isPositiveNumber, isUndefined } from '@posthog/core'

const maximumSessionLengthMs = 24 * 60 * 60_000
export const bootstrapClockSkewMs = 60_000

// The order is part of the persisted $sesid format. A reset stores three nulls.
export type StoredSession = readonly [activity: number | null, id: string | null, start: number | null]

type SessionCheck = {
    now: number
    idleTimeoutMs: number
    readOnly: boolean
    localId: string | null | undefined
    localActivity: number | null
    bootstrap?: { sessionId: string; sessionStartTimestamp: number }
}

export function pastMaximumLength(now: number, start: number | null): boolean {
    return isPositiveNumber(start) && Math.abs(now - start) > maximumSessionLengthMs
}

export function pastIdleTimeout(now: number, activity: number, timeout: number): boolean {
    return isPositiveNumber(now) && isPositiveNumber(activity) && Math.abs(now - activity) > timeout
}

// A throttled click can be ahead of storage. It cannot extend a different session.
export function lastActivity(stored: number | null, local: number | null): number {
    return Math.max(isPositiveNumber(stored) ? stored : 0, isPositiveNumber(local) ? local : 0)
}

export function activityForSession(
    check: Pick<SessionCheck, 'localId' | 'localActivity'>,
    [activity, id]: StoredSession
): number {
    return lastActivity(activity, id && id !== check.localId ? null : check.localActivity)
}

// A cached expiry is a reason to look again. Another tab may already have rotated.
export function needsStorageRefresh(check: SessionCheck, cached: StoredSession): boolean {
    const [, id, start] = cached
    if (check.bootstrap || !id) return false
    return (
        pastMaximumLength(check.now, start) ||
        (!check.readOnly && pastIdleTimeout(check.now, activityForSession(check, cached), check.idleTimeoutMs))
    )
}

/** Which session owns this event? Only a start needs a new window. */
export function resolveSession(check: SessionCheck, cached: StoredSession, stored = cached) {
    const { now, readOnly, bootstrap, localId } = check
    const [, cachedId, cachedStart] = cached
    const [, id, start] = stored
    const lastActivityTimestamp = activityForSession(check, stored)
    const activityTimeout =
        !bootstrap && !!cachedId && !readOnly && pastIdleTimeout(now, lastActivityTimestamp, check.idleTimeoutMs)
    // An expired ID cannot get another day by changing its start time.
    const sessionPastMaximumLength = bootstrap
        ? bootstrap.sessionStartTimestamp > now + bootstrapClockSkewMs ||
          now - bootstrap.sessionStartTimestamp > maximumSessionLengthMs
        : pastMaximumLength(now, start) || (id === cachedId && pastMaximumLength(now, cachedStart))

    if (bootstrap || !id || activityTimeout || sessionPastMaximumLength) {
        const supplied = sessionPastMaximumLength ? undefined : bootstrap
        return {
            kind: 'start' as const,
            sessionId: supplied?.sessionId,
            sessionStartTimestamp: supplied?.sessionStartTimestamp ?? now,
            activityTimestamp: now,
            lastActivityTimestamp,
            // If a sibling cleared storage during a confirmed timeout, preserve the timeout reason.
            changeReason: {
                noSessionId: !!bootstrap || (!id && !activityTimeout),
                activityTimeout,
                sessionPastMaximumLength,
                crossTabAdoption: false,
            },
        }
    }

    // Loading an existing session on first use isn't a change of identity.
    const previousId = isUndefined(localId) ? cachedId : localId
    const crossTabAdoption = id !== previousId
    return {
        kind: crossTabAdoption ? ('adopt' as const) : ('continue' as const),
        sessionId: id,
        sessionStartTimestamp: isPositiveNumber(start) ? start : now,
        activityTimestamp: readOnly && lastActivityTimestamp ? lastActivityTimestamp : now,
        lastActivityTimestamp,
        changeReason: { noSessionId: false, activityTimeout: false, sessionPastMaximumLength: false, crossTabAdoption },
    }
}
