// @vitest-environment node
import { needsStorageRefresh, resolveSession, type StoredSession } from '../session-lifecycle'

const minute = 60_000
const day = 24 * 60 * minute
const monday = Date.UTC(2026, 11, 21, 9)
const check = { now: monday, idleTimeoutMs: 30 * minute, readOnly: false, localId: 'S1', localActivity: monday }
const first: StoredSession = [monday, 'S1', monday]

describe('Which session owns this event?', () => {
    it('the sleeping tab follows S2 without borrowing activity from S1', () => {
        const wake = { ...check, now: monday + day + 2 * minute, localActivity: monday + 5 * minute }
        expect(needsStorageRefresh(wake, first)).toBe(true)
        const started = monday + day + minute
        const sibling: StoredSession = [started, 'S2', started]
        expect(resolveSession(wake, first, sibling)).toMatchObject({
            kind: 'adopt',
            sessionId: 'S2',
            sessionStartTimestamp: started,
            lastActivityTimestamp: started,
        })
        expect(resolveSession({ ...wake, localId: 'S2' }, sibling).kind).toBe('continue')
    })

    it.each([
        [30 * minute, false, 'continue'],
        [30 * minute + 1, false, 'start'],
        [30 * minute + 1, true, 'continue'],
        [day, true, 'continue'],
        [day + 1, true, 'start'],
    ] as const)('after %d ms, readOnly=%s should %s', (elapsed, readOnly, kind) => {
        const at = { ...check, now: monday + elapsed, readOnly }
        expect(needsStorageRefresh(at, first)).toBe(kind === 'start')
        const session = resolveSession(at, first)
        expect(session.kind).toBe(kind)
        expect(session.activityTimestamp).toBe(readOnly && kind === 'continue' ? monday : at.now)
    })

    it('a reset waits for the next check and uses the supplied session while it is valid', () => {
        const bootstrap = { sessionId: 'supplied', sessionStartTimestamp: monday }
        const afterReset = { ...check, bootstrap, localId: null, localActivity: null }
        expect(needsStorageRefresh(afterReset, first)).toBe(false)
        expect(resolveSession(afterReset, first)).toMatchObject({ kind: 'start', sessionId: 'supplied' })
        expect(resolveSession({ ...afterReset, now: monday + day + 1 }, first)).toMatchObject({
            kind: 'start',
            sessionId: undefined,
            changeReason: { noSessionId: true, sessionPastMaximumLength: true },
        })
    })
})
