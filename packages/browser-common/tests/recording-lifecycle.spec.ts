import { expect, it } from 'vitest'
import {
    checkRecordingIdle,
    freshRecordingHold,
    rotateRecording,
    releaseRecordingHold,
} from '../src/replay/recording-lifecycle'

it('holds a fresh visit unless it was already released', () => {
    expect(freshRecordingHold('unknown', false)).toBe('no_interaction_since_recording_started')
    expect(freshRecordingHold('unknown', true)).toBeUndefined()
})

it('marks the gap once and leaves a reset identity behind', () => {
    expect(checkRecordingIdle(false, 105, 100, 5, false)).toBeUndefined()
    const gap = checkRecordingIdle(false, 130, 100, 5, false)
    expect(gap?.marker).toEqual({ eventTimestamp: 130, lastActivityTimestamp: 100, threshold: 5 })
    expect(checkRecordingIdle(gap!.idle, 131, 100, 5, false)).toBeUndefined()
    expect(checkRecordingIdle('unknown', 130, 100, 5, true)).toEqual({ idle: true, marker: undefined })
})

it('recovers once when a click wakes replay and releases an overflowed hold', () => {
    const release = releaseRecordingHold(
        { status: 'held', reason: 'no_interaction_since_session_rotated', overflowed: true },
        true
    )
    expect(release).toEqual({ hold: { status: 'open' }, scheduleFlush: true, takeFullSnapshot: true })
    expect(releaseRecordingHold(release.hold).takeFullSnapshot).toBe(false)
    expect(releaseRecordingHold(release.hold, true).takeFullSnapshot).toBe(true)
})

const current = { sessionId: 'S1', windowId: 'A', idle: false, lastActivityTimestamp: 100 } as const
const expiry = { noSessionId: false, activityTimeout: true, sessionPastMaximumLength: false }
const next = { sessionId: 'S2', windowId: 'B', changeReason: expiry, now: 130, idleThreshold: 5 }

it('finishes a sleeping session before starting its held replacement', () => {
    const effects = rotateRecording(current, next)
    expect(effects.map((e) => e.type)).toEqual([
        '$session_ending',
        'markIdle',
        'restartRecording',
        '$session_id_change',
        '$session_starting',
    ])
    expect(effects[0]).toMatchObject({ payload: { currentSessionId: 'S1', lastActivityTimestamp: 100 } })
    expect(effects[2]).toEqual({
        type: 'restartRecording',
        outgoing: 'flush',
        idle: 'unknown',
        lastActivityTimestamp: 130,
        holdReason: 'no_interaction_since_session_rotated',
    })
    expect(effects[4]).toMatchObject({
        payload: { previousSessionId: 'S1', nextSessionId: 'S2', lastActivityTimestamp: 130 },
    })
})

it('discards after reset without linking identities or emitting the previous idle marker', () => {
    const effects = rotateRecording(current, { ...next, changeReason: { ...expiry, noSessionId: true } })
    expect(effects.map((e) => e.type)).toEqual(['markIdle', 'restartRecording', '$session_id_change'])
    expect(effects[0]).toEqual({ type: 'markIdle', gap: { idle: true, marker: undefined } })
    expect(effects[1]).toMatchObject({ outgoing: 'discard', holdReason: 'no_interaction_since_session_rotated' })
})

it('ignores repeated IDs and keeps window changes and active adoptions open', () => {
    expect(rotateRecording(current, { ...next, sessionId: 'S1', windowId: 'A' })).toEqual([])
    const adopted = rotateRecording(current, {
        ...next,
        now: 101,
        changeReason: { ...expiry, activityTimeout: false, crossTabAdoption: true },
    })
    expect(adopted.map((e) => e.type)).toEqual(['restartRecording', '$session_id_change'])
    expect(adopted[0]).toMatchObject({ idle: false, holdReason: undefined })
    expect(rotateRecording({ ...current, idle: true }, { ...next, sessionId: 'S1', changeReason: undefined })).toEqual([
        {
            type: 'restartRecording',
            outgoing: 'flush',
            idle: 'unknown',
            lastActivityTimestamp: 130,
            holdReason: undefined,
        },
    ])
})
