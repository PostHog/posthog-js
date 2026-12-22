// The two browser recorders run these rules before calling rrweb. See browser/SESSION_LIFECYCLE.md.
import type { SessionIdChangedCallback } from '@posthog/types'
import type { FlushHoldReason } from './replay-constants'

export type RecordingHold =
    | { status: 'open' }
    | { status: 'held'; reason: FlushHoldReason; overflowed: boolean }
    | { status: 'suppressing' }

type Idle = boolean | 'unknown'

export function freshRecordingHold(idle: Idle, alreadyReleased: boolean): FlushHoldReason | undefined {
    if (idle !== false && !alreadyReleased) return 'no_interaction_since_recording_started'
}

// Waking up and releasing a full buffer can happen on the same click. One snapshot covers both gaps.
export function releaseRecordingHold(hold: RecordingHold, missedChangesWhileIdle = false) {
    const held = hold.status === 'held'
    return {
        hold: held ? { status: 'open' as const } : hold,
        scheduleFlush: held,
        takeFullSnapshot: missedChangesWhileIdle || (held && hold.overflowed),
    }
}

export function checkRecordingIdle(
    idle: Idle,
    eventTimestamp: number,
    lastActivityTimestamp: number,
    threshold: number,
    afterReset: boolean
) {
    if (idle === true || !(eventTimestamp - lastActivityTimestamp > threshold)) return
    return {
        idle: true as const,
        marker: afterReset ? undefined : { eventTimestamp, lastActivityTimestamp, threshold },
    }
}

type Recording = {
    sessionId: string
    windowId: string
    idle: Idle
    lastActivityTimestamp: number
    flushedSize?: number | undefined
}
type SessionChange = {
    sessionId: string
    windowId: string | null | undefined
    changeReason?: Parameters<SessionIdChangedCallback>[2]
    now: number
    idleThreshold: number
}

export type RecordingRestart = {
    type: 'restartRecording'
    outgoing: 'discard' | 'flush'
    idle: false | 'unknown'
    lastActivityTimestamp: number
    holdReason: FlushHoldReason | undefined
}

type RecordingEffect =
    | { type: '$session_ending' | '$session_id_change' | '$session_starting'; payload: Record<string, unknown> }
    | { type: 'markIdle'; gap: NonNullable<ReturnType<typeof checkRecordingIdle>> }
    | RecordingRestart

// A restart is one effect: rrweb must see the new hold before its first synchronous emit.
// Stop consuming effects if a callback stops the recorder or starts a newer session.
export function rotateRecording(current: Recording, change: SessionChange): RecordingEffect[] {
    const { sessionId, windowId, changeReason, now, idleThreshold } = change
    const sessionChanged = current.sessionId !== sessionId
    if (!sessionChanged && current.windowId === windowId) return []

    const effects: RecordingEffect[] = []
    const reset = !!changeReason?.noSessionId
    const link = changeReason && !reset && (changeReason.activityTimeout || changeReason.sessionPastMaximumLength)
    const next = { nextSessionId: sessionId, nextWindowId: windowId, changeReason }
    if (link) {
        effects.push({
            type: '$session_ending',
            payload: {
                currentSessionId: current.sessionId,
                currentWindowId: current.windowId,
                ...next,
                lastActivityTimestamp: current.lastActivityTimestamp,
                flushed_size: current.flushedSize,
            },
        })
    }
    // An unannounced change discovered by rrweb has already checked for idle.
    const gap =
        changeReason && checkRecordingIdle(current.idle, now, current.lastActivityTimestamp, idleThreshold, reset)
    if (gap) effects.push({ type: 'markIdle', gap })

    const active = current.idle === false && !gap
    effects.push({
        type: 'restartRecording',
        outgoing: reset ? 'discard' : 'flush',
        idle: active ? false : 'unknown',
        lastActivityTimestamp: now,
        holdReason: sessionChanged && !active ? 'no_interaction_since_session_rotated' : undefined,
    })

    if (changeReason) effects.push({ type: '$session_id_change', payload: { sessionId, windowId, changeReason } })
    if (link) {
        effects.push({
            type: '$session_starting',
            payload: {
                previousSessionId: current.sessionId,
                previousWindowId: current.windowId,
                ...next,
                lastActivityTimestamp: now,
            },
        })
    }
    return effects
}
