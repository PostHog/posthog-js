import type { Mock as VitestMock } from 'vitest'
import {
    ACTIVITY_TIMESTAMP_PERSIST_GRANULARITY_MS,
    DEFAULT_SESSION_IDLE_TIMEOUT_SECONDS,
    MAX_SESSION_IDLE_TIMEOUT_SECONDS,
    MIN_SESSION_IDLE_TIMEOUT_SECONDS,
    SESSION_COOKIE_SYNC_INTERVAL_MS,
    SessionIdManager,
} from '../sessionid'
import { SESSION_ID } from '../constants'
import { sessionStore } from '../storage'
import { uuid7ToTimestampMs, uuidv7 } from '@posthog/browser-common/utils/uuidv7'
import { BootstrapConfig, PostHogConfig } from '../types'
import { PostHogPersistence } from '../posthog-persistence'
import { assignableWindow } from '../utils/globals'
import { PostHog, defaultConfig } from '../posthog-core'

const createSessionPostHog = (overrides: Partial<PostHog>): PostHog => Object.assign(new PostHog(), overrides)

vi.mock('@posthog/browser-common/utils/uuidv7')
vi.mock('../storage')

describe('Session ID manager', () => {
    let timestamp: number | undefined
    let now: number
    let timestampOfSessionStart: number
    let registerMock: VitestMock

    let config: PostHogConfig = {
        ...defaultConfig(),
        persistence_name: 'persistance-name',
    }

    let persistence: PostHogPersistence

    const managers: SessionIdManager[] = []
    const createManager = (...args: ConstructorParameters<typeof SessionIdManager>) => {
        const manager = new SessionIdManager(...args)
        managers.push(manager)
        return manager
    }
    afterEach(() => {
        managers.splice(0).forEach((manager) => manager.destroy())
        persistence?.destroy()
        vi.clearAllTimers()
    })

    const sessionIdMgr = (phPersistence: PostHogPersistence) => {
        registerMock = vi.fn()
        return createManager(
            createSessionPostHog({
                config,
                persistence: phPersistence,
                register: registerMock,
            })
        )
    }

    beforeEach(() => {
        vi.useRealTimers()
        vi.useFakeTimers()
        config = { ...defaultConfig(), persistence_name: 'persistance-name' }
        vi.mocked(sessionStore._set).mockReset()
        vi.mocked(sessionStore._remove).mockReset()
        vi.mocked(sessionStore._parse).mockReset().mockReturnValue(null)
        vi.mocked(uuidv7).mockReset()
        timestamp = 1603107479471
        now = timestamp + 1000

        persistence = new PostHogPersistence({ ...config, persistence: 'memory' })
        Object.assign(persistence, {
            props: { [SESSION_ID]: undefined },
            register: vi.fn().mockImplementation((props) => {
                // Mock the behavior of register - it should update the props
                Object.assign(persistence.props, props)
                return true
            }),
            load: vi.fn(),
            flush: vi.fn(),
            refreshKey: vi.fn(),
            syncCookieProperties: vi.fn().mockReturnValue(false),
            _disabled: false,
        } satisfies Partial<PostHogPersistence>)
        ;(sessionStore._is_supported as VitestMock).mockReturnValue(true)
        vi.setSystemTime(now)
        ;(uuidv7 as VitestMock).mockReturnValue('newUUID')
        ;(uuid7ToTimestampMs as VitestMock).mockReturnValue(timestamp)
    })

    afterAll(() => {
        vi.useRealTimers()
    })

    describe('new session id manager', () => {
        it('generates an initial session id and window id, and saves them', () => {
            expect(sessionIdMgr(persistence).checkAndGetSessionAndWindowId(undefined, timestamp)).toMatchObject({
                windowId: 'newUUID',
                sessionId: 'newUUID',
                sessionStartTimestamp: timestamp,
            })
            expect(persistence.register).toHaveBeenCalledWith({
                [SESSION_ID]: [timestamp, 'newUUID', timestamp],
            })
            expect(sessionStore._set).toHaveBeenCalledWith('ph_persistance-name_window_id', 'newUUID')
        })

        it('generates an initial session id and window id, and saves them even if readOnly is true', () => {
            expect(sessionIdMgr(persistence).checkAndGetSessionAndWindowId(true, timestamp)).toMatchObject({
                windowId: 'newUUID',
                sessionId: 'newUUID',
                sessionStartTimestamp: timestamp,
            })
            expect(persistence.register).toHaveBeenCalledWith({
                [SESSION_ID]: [timestamp, 'newUUID', timestamp],
            })
            expect(sessionStore._set).toHaveBeenCalledWith('ph_persistance-name_window_id', 'newUUID')
        })

        it('should allow bootstrapping of the session id', () => {
            // arrange
            const bootstrapSessionId = 'bootstrap-session-id'
            const bootstrap: BootstrapConfig = {
                sessionID: bootstrapSessionId,
            }
            const sessionIdManager = createManager(
                createSessionPostHog({
                    config: { ...config, bootstrap },
                    persistence: persistence,
                    register: vi.fn(),
                })
            )

            // act
            const { sessionId, sessionStartTimestamp } = sessionIdManager.checkAndGetSessionAndWindowId(false, now)

            // assert
            expect(sessionId).toEqual(bootstrapSessionId)
            expect(sessionStartTimestamp).toEqual(timestamp)
        })

        it('ignores a future bootstrap session during initialization', () => {
            ;(uuid7ToTimestampMs as VitestMock).mockReturnValue(now + 23 * 60 * 60 * 1000)
            const sessionIdManager = createManager(
                createSessionPostHog({
                    config: { ...config, bootstrap: { sessionID: 'future-bootstrap-session-id' } },
                    persistence: persistence,
                    register: vi.fn(),
                })
            )

            expect(sessionIdManager.checkAndGetSessionAndWindowId(false, now)).toMatchObject({
                sessionId: 'newUUID',
                sessionStartTimestamp: now,
            })
        })

        it('defers a reset bootstrap session until the next session check', () => {
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager.checkAndGetSessionAndWindowId(false, now)
            const handler = vi.fn()
            sessionIdManager.onSessionId(handler)
            handler.mockClear()
            sessionIdManager.resetSessionId()

            sessionIdManager.setBootstrapSessionId('bootstrap-session-id', true)

            expect(handler).not.toHaveBeenCalled()
            ;(uuidv7 as VitestMock).mockReturnValueOnce('new-window-id')
            const result = sessionIdManager.checkAndGetSessionAndWindowId(false, now)
            expect(result).toMatchObject({
                sessionId: 'bootstrap-session-id',
                windowId: 'new-window-id',
                sessionStartTimestamp: timestamp,
            })
            expect(handler).toHaveBeenCalledWith('bootstrap-session-id', 'new-window-id', {
                noSessionId: true,
                activityTimeout: false,
                sessionPastMaximumLength: false,
                crossTabAdoption: false,
            })
        })

        it('does not defer a bootstrapped session that is already past the maximum length', () => {
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager.resetSessionId()
            ;(uuid7ToTimestampMs as VitestMock).mockReturnValue(now - 25 * 60 * 60 * 1000)
            sessionIdManager.setBootstrapSessionId('expired-bootstrap-session-id', true)
            ;(uuidv7 as VitestMock).mockReturnValueOnce('fresh-session-id').mockReturnValueOnce('fresh-window-id')

            expect(sessionIdManager.checkAndGetSessionAndWindowId(false, now)).toMatchObject({
                sessionId: 'fresh-session-id',
                windowId: 'fresh-window-id',
                sessionStartTimestamp: now,
                changeReason: {
                    noSessionId: true,
                    activityTimeout: false,
                    sessionPastMaximumLength: true,
                },
            })
        })

        it('accepts a bootstrapped session within the clock-skew tolerance', () => {
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager.resetSessionId()
            ;(uuid7ToTimestampMs as VitestMock).mockReturnValue(now + 30 * 1000)

            expect(sessionIdManager.setBootstrapSessionId('slightly-future-bootstrap-session-id', true)).toBe(true)
            ;(uuidv7 as VitestMock).mockReturnValueOnce('new-window-id')
            expect(sessionIdManager.checkAndGetSessionAndWindowId(false, now)).toMatchObject({
                sessionId: 'slightly-future-bootstrap-session-id',
                windowId: 'new-window-id',
                sessionStartTimestamp: now + 30 * 1000,
            })
        })

        it('rejects a bootstrapped session beyond the clock-skew tolerance', () => {
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager.resetSessionId()
            ;(uuid7ToTimestampMs as VitestMock).mockReturnValue(now + 23 * 60 * 60 * 1000)

            expect(sessionIdManager.setBootstrapSessionId('future-bootstrap-session-id', true)).toBe(false)
            ;(uuidv7 as VitestMock).mockReturnValueOnce('fresh-session-id').mockReturnValueOnce('fresh-window-id')
            expect(sessionIdManager.checkAndGetSessionAndWindowId(false, now)).toMatchObject({
                sessionId: 'fresh-session-id',
                windowId: 'fresh-window-id',
                sessionStartTimestamp: now,
            })
        })

        it('registers the session timeout as an event property', () => {
            config.session_idle_timeout_seconds = 8 * 60 * 60
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager.checkAndGetSessionAndWindowId(undefined, timestamp)
            expect(registerMock).toHaveBeenCalledWith({
                $configured_session_timeout_ms: config.session_idle_timeout_seconds * 1000,
            })
        })
    })

    describe('stored session data', () => {
        beforeEach(() => {
            ;(sessionStore._parse as VitestMock).mockReturnValue('oldWindowID')
            timestampOfSessionStart = now - 3600
            persistence.props[SESSION_ID] = [now, 'oldSessionID', timestampOfSessionStart]
        })

        it('reuses old ids and updates the session timestamp if not much time has passed', () => {
            expect(sessionIdMgr(persistence).checkAndGetSessionAndWindowId(undefined, timestamp)).toEqual({
                windowId: 'oldWindowID',
                sessionId: 'oldSessionID',
                sessionStartTimestamp: timestampOfSessionStart,
                lastActivityTimestamp: expect.any(Number),
                changeReason: undefined,
            })
            expect(persistence.register).toHaveBeenCalledWith({
                [SESSION_ID]: [timestamp, 'oldSessionID', timestampOfSessionStart],
            })
        })

        it('reuses old ids and does not update the session timestamp if  > 30m pass and readOnly is true', () => {
            const thirtyMinutesAndOneSecond = (60 * 30 + 1) * 1000
            const oldTimestamp = timestamp! - thirtyMinutesAndOneSecond
            const sessionStart = oldTimestamp - 1000

            persistence.props[SESSION_ID] = [oldTimestamp, 'oldSessionID', sessionStart]

            expect(sessionIdMgr(persistence).checkAndGetSessionAndWindowId(true, timestamp)).toEqual({
                windowId: 'oldWindowID',
                sessionId: 'oldSessionID',
                sessionStartTimestamp: sessionStart,
                lastActivityTimestamp: oldTimestamp,
            })
            expect(persistence.register).toHaveBeenCalledWith({
                [SESSION_ID]: [oldTimestamp, 'oldSessionID', sessionStart],
            })
        })

        it('generates only a new window id, and saves it when there is no previous window id set', () => {
            ;(sessionStore._parse as VitestMock).mockReturnValue(null)
            expect(sessionIdMgr(persistence).checkAndGetSessionAndWindowId(undefined, timestamp)).toEqual({
                windowId: 'newUUID',
                sessionId: 'oldSessionID',
                sessionStartTimestamp: timestampOfSessionStart,
                lastActivityTimestamp: expect.any(Number),
                changeReason: {
                    activityTimeout: false,
                    noSessionId: false,
                    sessionPastMaximumLength: false,
                    crossTabAdoption: false,
                },
            })
            expect(persistence.register).toHaveBeenCalledWith({
                [SESSION_ID]: [timestamp, 'oldSessionID', timestampOfSessionStart],
            })
            expect(sessionStore._set).toHaveBeenCalledWith('ph_persistance-name_window_id', 'newUUID')
        })

        it('generates a new session id and window id, and saves it when >30m since last event', () => {
            const oldTimestamp = 1602107460000
            persistence.props[SESSION_ID] = [oldTimestamp, 'oldSessionID', timestampOfSessionStart]

            expect(sessionIdMgr(persistence).checkAndGetSessionAndWindowId(undefined, timestamp)).toEqual({
                windowId: 'newUUID',
                sessionId: 'newUUID',
                sessionStartTimestamp: timestamp,
                lastActivityTimestamp: oldTimestamp,
                changeReason: {
                    activityTimeout: true,
                    noSessionId: false,
                    sessionPastMaximumLength: false,
                    crossTabAdoption: false,
                },
            })
            expect(persistence.register).toHaveBeenCalledWith({
                [SESSION_ID]: [timestamp, 'newUUID', timestamp],
            })
            expect(sessionStore._set).toHaveBeenCalledWith('ph_persistance-name_window_id', 'newUUID')
        })

        it('generates a new session id and window id, and saves it when >24 hours since start timestamp', () => {
            const twentyFourHours = 3600 * 24 * 1000
            timestamp = timestampOfSessionStart + twentyFourHours + 1
            const oldTimestamp = timestamp - 1000
            persistence.props[SESSION_ID] = [oldTimestamp, 'oldSessionID', timestampOfSessionStart]

            expect(sessionIdMgr(persistence).checkAndGetSessionAndWindowId(undefined, timestamp)).toEqual({
                windowId: 'newUUID',
                sessionId: 'newUUID',
                sessionStartTimestamp: timestamp,
                lastActivityTimestamp: oldTimestamp,
                changeReason: {
                    activityTimeout: false,
                    noSessionId: false,
                    sessionPastMaximumLength: true,
                    crossTabAdoption: false,
                },
            })

            expect(persistence.register).toHaveBeenCalledWith({
                [SESSION_ID]: [timestamp, 'newUUID', timestamp],
            })
            expect(sessionStore._set).toHaveBeenCalledWith('ph_persistance-name_window_id', 'newUUID')
        })

        it('generates a new session id and window id, and saves it when >24 hours since start timestamp even when readonly is true', () => {
            const oldTimestamp = 1602107460000
            const twentyFourHoursAndOneSecond = (3600 * 24 + 1) * 1000
            persistence.props[SESSION_ID] = [oldTimestamp, 'oldSessionID', timestampOfSessionStart]
            timestamp = timestampOfSessionStart + twentyFourHoursAndOneSecond
            now = timestamp + 1000

            expect(sessionIdMgr(persistence).checkAndGetSessionAndWindowId(true, timestamp)).toEqual({
                windowId: 'newUUID',
                sessionId: 'newUUID',
                sessionStartTimestamp: timestamp,
                lastActivityTimestamp: oldTimestamp,
                changeReason: {
                    activityTimeout: false,
                    noSessionId: false,
                    sessionPastMaximumLength: true,
                    crossTabAdoption: false,
                },
            })

            expect(persistence.register).toHaveBeenCalledWith({
                [SESSION_ID]: [timestamp, 'newUUID', timestamp],
            })
            expect(sessionStore._set).toHaveBeenCalledWith('ph_persistance-name_window_id', 'newUUID')
        })

        it('uses the current time if no timestamp is provided', () => {
            const now = new Date().getTime()
            const oldTimestamp = 1601107460000
            persistence.props[SESSION_ID] = [oldTimestamp, 'oldSessionID', timestampOfSessionStart]
            timestamp = undefined
            expect(sessionIdMgr(persistence).checkAndGetSessionAndWindowId(undefined, timestamp)).toEqual({
                windowId: 'newUUID',
                sessionId: 'newUUID',
                sessionStartTimestamp: now,
                lastActivityTimestamp: oldTimestamp,
                changeReason: {
                    activityTimeout: true,
                    noSessionId: false,
                    sessionPastMaximumLength: false,
                    crossTabAdoption: false,
                },
            })
            expect(persistence.register).toHaveBeenCalledWith({
                [SESSION_ID]: [now, 'newUUID', now],
            })
        })

        it('populates the session start timestamp for a browser with no start time stored', () => {
            persistence.props[SESSION_ID] = [timestamp, 'oldSessionID']
            expect(sessionIdMgr(persistence).checkAndGetSessionAndWindowId(undefined, timestamp)).toEqual({
                windowId: 'oldWindowID',
                sessionId: 'oldSessionID',
                sessionStartTimestamp: timestamp,
                lastActivityTimestamp: timestamp,
            })
            expect(persistence.register).toHaveBeenCalledWith({
                [SESSION_ID]: [timestamp, 'oldSessionID', timestamp],
            })
        })
    })

    describe('window id storage', () => {
        it('stores and retrieves a window_id', () => {
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager['_setWindowId']('newWindowId')
            expect(sessionIdManager['_getWindowId']()).toEqual('newWindowId')
            expect(sessionStore._set).toHaveBeenCalledWith('ph_persistance-name_window_id', 'newWindowId')
        })
        it('stores and retrieves a window_id if persistance is disabled and storage is not used', () => {
            persistence._disabled = true
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager['_setWindowId']('newWindowId')
            expect(sessionIdManager['_getWindowId']()).toEqual('newWindowId')
            expect(sessionStore._set).not.toHaveBeenCalled()
        })
        it('stores and retrieves a window_id if sessionStorage is not supported', () => {
            ;(sessionStore._is_supported as VitestMock).mockReturnValue(false)
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager['_setWindowId']('newWindowId')
            expect(sessionIdManager['_getWindowId']()).toEqual('newWindowId')
            expect(sessionStore._set).not.toHaveBeenCalled()
        })
    })

    describe('session id storage', () => {
        it('stores and retrieves a session id and timestamp', () => {
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager['_setSessionId']('newSessionId', 1603107460000, 1603107460000)
            expect(persistence.register).toHaveBeenCalledWith({
                [SESSION_ID]: [1603107460000, 'newSessionId', 1603107460000],
            })
            expect(sessionIdManager['_getSessionId']()).toEqual([1603107460000, 'newSessionId', 1603107460000])
        })
    })

    describe('activity timestamp persistence granularity', () => {
        // Activity timestamp is updated on every event capture (4+ times
        // per second). Persisting on every call writes the entire props
        // blob to localStorage and broadcasts it cross-tab via storage
        // events. We persist only when the value moves enough to matter
        // for idle detection. In-memory state always stays at full
        // resolution.
        it('persists the first activity timestamp', () => {
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager['_setSessionId']('id', 1_000_000, 1_000_000)
            expect(persistence.register).toHaveBeenCalledWith({
                [SESSION_ID]: [1_000_000, 'id', 1_000_000],
            })
        })

        it.each([
            { label: '+1ms', delta: 1 },
            { label: '+999ms', delta: 999 },
            { label: '+4_999ms', delta: 4_999 },
        ])('does not persist activity-only change $label (under granularity)', ({ delta }) => {
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager['_setSessionId']('id', 1_000_000, 1_000_000)
            ;(persistence.register as VitestMock).mockClear()

            sessionIdManager['_setSessionId']('id', 1_000_000 + delta, 1_000_000)
            expect(persistence.register).not.toHaveBeenCalled()
        })

        it.each([
            { label: '+5_000ms (boundary)', delta: 5_000 },
            { label: '+5_001ms', delta: 5_001 },
            { label: '+60_000ms', delta: 60_000 },
        ])('persists activity-only change $label (crosses granularity)', ({ delta }) => {
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager['_setSessionId']('id', 1_000_000, 1_000_000)
            ;(persistence.register as VitestMock).mockClear()

            sessionIdManager['_setSessionId']('id', 1_000_000 + delta, 1_000_000)
            expect(persistence.register).toHaveBeenCalledWith({
                [SESSION_ID]: [1_000_000 + delta, 'id', 1_000_000],
            })
        })

        it('persists immediately when sessionId changes, regardless of timestamp delta', () => {
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager['_setSessionId']('id1', 1_000_000, 1_000_000)
            ;(persistence.register as VitestMock).mockClear()

            sessionIdManager['_setSessionId']('id2', 1_000_001, 1_000_000)
            expect(persistence.register).toHaveBeenCalledWith({
                [SESSION_ID]: [1_000_001, 'id2', 1_000_000],
            })
        })

        it('persists immediately when startTimestamp changes, regardless of timestamp delta', () => {
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager['_setSessionId']('id', 1_000_000, 1_000_000)
            ;(persistence.register as VitestMock).mockClear()

            sessionIdManager['_setSessionId']('id', 1_000_001, 2_000_000)
            expect(persistence.register).toHaveBeenCalledWith({
                [SESSION_ID]: [1_000_001, 'id', 2_000_000],
            })
        })

        it('keeps in-memory activity timestamp at full resolution when persistence is skipped', () => {
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager['_setSessionId']('id', 1_000_000, 1_000_000)
            sessionIdManager['_setSessionId']('id', 1_000_001, 1_000_000)
            // Under the 5_000 ms granularity, persistence is skipped, but the
            // in-memory value still reflects the latest tick — important for
            // any in-process readers and for the next granularity comparison.
            expect(sessionIdManager['_sessionActivityTimestamp']).toBe(1_000_001)
        })

        it('compares against last persisted, not last in-memory', () => {
            // Six 1_000 ms increments — none on its own crosses 5_000 ms,
            // but the cumulative delta does. We must compare to the
            // last-persisted value, not the previous in-memory tick.
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager['_setSessionId']('id', 1_000_000, 1_000_000) // persisted (first)
            ;(persistence.register as VitestMock).mockClear()

            sessionIdManager['_setSessionId']('id', 1_001_000, 1_000_000) // +1s
            sessionIdManager['_setSessionId']('id', 1_002_000, 1_000_000) // +2s
            sessionIdManager['_setSessionId']('id', 1_003_000, 1_000_000) // +3s
            sessionIdManager['_setSessionId']('id', 1_004_000, 1_000_000) // +4s
            expect(persistence.register).not.toHaveBeenCalled()

            sessionIdManager['_setSessionId']('id', 1_005_000, 1_000_000) // +5s, crosses
            expect(persistence.register).toHaveBeenCalledWith({
                [SESSION_ID]: [1_005_000, 'id', 1_000_000],
            })
        })

        it('persists immediately after resetSessionId, even within granularity window', () => {
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager['_setSessionId']('id', 1_000_000, 1_000_000)
            sessionIdManager.resetSessionId() // persists null tuple
            ;(persistence.register as VitestMock).mockClear()

            // After reset, the next real value is sessionId-changed
            // (was null, now string) so it persists regardless of timestamp.
            sessionIdManager['_setSessionId']('id', 1_000_001, 1_000_001)
            expect(persistence.register).toHaveBeenCalledWith({
                [SESSION_ID]: [1_000_001, 'id', 1_000_001],
            })
        })

        it.each([
            { label: '-1ms (within granularity)', delta: -1, shouldPersist: false },
            { label: '-4_999ms', delta: -4_999, shouldPersist: false },
            { label: '-5_000ms (boundary)', delta: -5_000, shouldPersist: true },
            { label: '-6_000ms (clock-skew jump)', delta: -6_000, shouldPersist: true },
        ])('handles backward activity-only delta $label', ({ delta, shouldPersist }) => {
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager['_setSessionId']('id', 1_000_000, 1_000_000)
            ;(persistence.register as VitestMock).mockClear()

            sessionIdManager['_setSessionId']('id', 1_000_000 + delta, 1_000_000)
            if (shouldPersist) {
                expect(persistence.register).toHaveBeenCalledWith({
                    [SESSION_ID]: [1_000_000 + delta, 'id', 1_000_000],
                })
            } else {
                expect(persistence.register).not.toHaveBeenCalled()
            }
        })

        it('compares against the new persisted baseline after an id change', () => {
            // After a session-id change, subsequent activity-only ticks
            // should be throttled against the *new* persisted baseline,
            // not the prior session's last value.
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager['_setSessionId']('id1', 1_000_000, 1_000_000)
            sessionIdManager['_setSessionId']('id2', 1_010_000, 1_010_000) // id change, new baseline
            ;(persistence.register as VitestMock).mockClear()

            // +1s from new baseline — within granularity, must not persist
            sessionIdManager['_setSessionId']('id2', 1_011_000, 1_010_000)
            expect(persistence.register).not.toHaveBeenCalled()

            // +5_001ms from new baseline — crosses granularity, must persist
            sessionIdManager['_setSessionId']('id2', 1_015_001, 1_010_000)
            expect(persistence.register).toHaveBeenCalledWith({
                [SESSION_ID]: [1_015_001, 'id2', 1_010_000],
            })
        })

        it('persist granularity stays well under the minimum idle timeout', () => {
            // The throttle is only safe while the persist granularity is
            // a small fraction of the minimum idle timeout. If someone
            // shrinks the min idle timeout (or grows the granularity)
            // without thinking about this invariant, idle detection on
            // other tabs could fire on stale data.
            expect(MIN_SESSION_IDLE_TIMEOUT_SECONDS * 1000).toBeGreaterThanOrEqual(
                6 * ACTIVITY_TIMESTAMP_PERSIST_GRANULARITY_MS
            )
        })

        it('flushes the pending activity timestamp on destroy', () => {
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager['_setSessionId']('id', 1_000_000, 1_000_000) // persisted (baseline)
            sessionIdManager['_setSessionId']('id', 1_001_000, 1_000_000) // suppressed
            ;(persistence.register as VitestMock).mockClear()

            sessionIdManager.destroy()
            expect(persistence.register).toHaveBeenCalledWith({
                [SESSION_ID]: [1_001_000, 'id', 1_000_000],
            })
        })

        it('destroy is a no-op for the throttle when in-memory matches persisted', () => {
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager['_setSessionId']('id', 1_000_000, 1_000_000)
            ;(persistence.register as VitestMock).mockClear()

            sessionIdManager.destroy()
            expect(persistence.register).not.toHaveBeenCalled()
        })

        it('does not rotate session early when in-memory activity is fresher than persisted', () => {
            // Throttled scenario: persisted activity sits at T0 while in-memory
            // has advanced by less than the granularity. With idle timeout T,
            // a query at T0 + T - 1 must NOT rotate the session because real
            // last activity is still inside the timeout — but a naive check
            // against the stale persisted value would think we have been
            // idle for T0 + T - 1 - T0 = T - 1 ... wait, that's fine.
            //
            // The actual failure mode needs the in-memory to have advanced
            // since the last persist. Set up: persist at 1_000_000, then a
            // throttled tick at 1_004_999 (in-memory advances, persisted
            // stays at 1_000_000). Query at 1_004_999 + DEFAULT_TIMEOUT - 1.
            //   real idle    = (1_004_999 + T - 1) - 1_004_999 = T - 1  (NOT idle)
            //   stale-only   = (1_004_999 + T - 1) - 1_000_000 = T + 4_998  (idle)
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager.checkAndGetSessionAndWindowId(false, 1_000_000)
            sessionIdManager['_setSessionId']('sessionA', 1_000_000, 1_000_000)
            sessionIdManager['_setSessionId']('sessionA', 1_004_999, 1_000_000)

            const timeoutMs = DEFAULT_SESSION_IDLE_TIMEOUT_SECONDS * 1000
            expect(sessionIdManager.sessionTimeoutMs).toBe(timeoutMs)
            expect(persistence.props[SESSION_ID][0]).toBe(1_000_000)
            const queryTime = 1_004_999 + timeoutMs - 1
            const result = sessionIdManager.checkAndGetSessionAndWindowId(false, queryTime)

            expect(result.sessionId).toBe('sessionA')
            expect(result.changeReason).toBeUndefined()
        })

        it('flush does not clobber a cross-tab session rotation', () => {
            // Tab A persists session A, then a throttled tick leaves a
            // pending in-memory activity that has not been persisted yet.
            // Meanwhile Tab B rotates the session to B and writes it to
            // shared storage. When Tab A unloads, _flushPendingActivityTimestamp
            // must not overwrite Tab B's session.
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager['_setSessionId']('sessionA', 1_000_000, 1_000_000)
            sessionIdManager['_setSessionId']('sessionA', 1_004_000, 1_000_000) // throttled
            ;(persistence.register as VitestMock).mockClear()

            // Simulate Tab B's cross-tab rotation
            persistence.props[SESSION_ID] = [2_000_000, 'sessionB', 2_000_000]

            sessionIdManager['_flushPendingActivityTimestamp']()
            expect(persistence.register).not.toHaveBeenCalled()
            expect(persistence.props[SESSION_ID]).toEqual([2_000_000, 'sessionB', 2_000_000])
        })

        it('flush does not clobber a cross-tab rotation when debounce is enabled', () => {
            // The debounce>0 regression: a leading whole-blob flush() would
            // write our stale SESSION_ID over the sibling's rotation before
            // we read it, defeating the mismatch guard. Per-key refresh reads
            // SESSION_ID without writing, so the sibling's rotation survives.
            config.persistence_save_debounce_ms = 250
            try {
                const sessionIdManager = sessionIdMgr(persistence)
                sessionIdManager['_setSessionId']('sessionA', 1_000_000, 1_000_000)
                sessionIdManager['_setSessionId']('sessionA', 1_004_000, 1_000_000) // throttled
                ;(persistence.register as VitestMock).mockClear()

                // Sibling rotated to sessionB in storage; refreshKey pulls it in.
                ;(persistence.refreshKey as VitestMock).mockImplementation(() => {
                    persistence.props[SESSION_ID] = [2_000_000, 'sessionB', 2_000_000]
                })

                sessionIdManager['_flushPendingActivityTimestamp']()

                // Guard skips before any write: refreshKey read the sibling
                // rotation, and we never flushed our stale blob.
                expect(persistence.refreshKey).toHaveBeenCalledWith(SESSION_ID)
                expect(persistence.flush).not.toHaveBeenCalled()
                expect(persistence.register).not.toHaveBeenCalled()
                expect(persistence.props[SESSION_ID]).toEqual([2_000_000, 'sessionB', 2_000_000])
            } finally {
                delete config.persistence_save_debounce_ms
            }
        })

        it('flush proceeds when persisted session still matches the tab', () => {
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager['_setSessionId']('sessionA', 1_000_000, 1_000_000)
            sessionIdManager['_setSessionId']('sessionA', 1_004_000, 1_000_000) // throttled
            ;(persistence.register as VitestMock).mockClear()

            sessionIdManager['_flushPendingActivityTimestamp']()
            expect(persistence.register).toHaveBeenCalledWith({
                [SESSION_ID]: [1_004_000, 'sessionA', 1_000_000],
            })
        })

        it('flush refreshes SESSION_ID from storage, registers, then forces the debounced write (hardened path)', () => {
            // With persistence_save_debounce_ms > 0, a whole-blob flush()
            // would clobber a sibling SESSION_ID write before we read it.
            // Per-key refresh reads only SESSION_ID and writes nothing, so
            // neither side is clobbered. The trailing flush() forces the
            // SESSION_ID register past the debounce.
            config.persistence_save_debounce_ms = 250
            try {
                const order: string[] = []
                ;(persistence.flush as VitestMock).mockImplementation(() => order.push('flush'))
                ;(persistence.refreshKey as VitestMock).mockImplementation(() => order.push('refreshKey'))
                ;(persistence.register as VitestMock).mockImplementation((props) => {
                    Object.assign(persistence.props, props)
                    order.push('register')
                })

                const sessionIdManager = sessionIdMgr(persistence)
                sessionIdManager['_setSessionId']('sessionA', 1_000_000, 1_000_000)
                sessionIdManager['_setSessionId']('sessionA', 1_004_000, 1_000_000) // throttled
                order.length = 0

                sessionIdManager['_flushPendingActivityTimestamp']()
                expect(order).toEqual(['refreshKey', 'register', 'flush'])
            } finally {
                delete config.persistence_save_debounce_ms
            }
        })

        it('flush uses legacy flush+load when debounce is disabled', () => {
            // With debounce off, flush() is a no-op (no pending timer) so it
            // cannot clobber storage, and load() picks up sibling writes.
            const order: string[] = []
            ;(persistence.flush as VitestMock).mockImplementation(() => order.push('flush'))
            ;(persistence.load as VitestMock).mockImplementation(() => order.push('load'))
            ;(persistence.refreshKey as VitestMock).mockImplementation(() => order.push('refreshKey'))
            ;(persistence.register as VitestMock).mockImplementation((props) => {
                Object.assign(persistence.props, props)
                order.push('register')
            })

            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager['_setSessionId']('sessionA', 1_000_000, 1_000_000)
            sessionIdManager['_setSessionId']('sessionA', 1_004_000, 1_000_000) // throttled
            order.length = 0

            sessionIdManager['_flushPendingActivityTimestamp']()
            expect(order).toEqual(['flush', 'load', 'register', 'flush'])
        })

        it('checkAndGetSessionAndWindowId does not rotate when a sibling tab has been active', () => {
            // This tab last persisted at t=1_000_000; it has been idle since.
            // A sibling tab has since written a recent activity timestamp
            // (simulated by mutating persistence.props directly — `load()`
            // is a no-op in the mock, so this stands in for "storage was
            // updated by another tab and we re-read it").
            ;(sessionStore._parse as VitestMock).mockReturnValue('stable-window-id')
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager['_setSessionId']('sessionA', 1_000_000, 1_000_000)

            // Use the actual configured timeout so the test is robust to
            // shared-config mutations by other tests in this file.
            const queryTime = 1_000_000 + sessionIdManager.sessionTimeoutMs + 5_000
            // Sibling tab wrote 1 second ago, so the session is alive.
            persistence.props[SESSION_ID] = [queryTime - 1_000, 'sessionA', 1_000_000]

            const result = sessionIdManager.checkAndGetSessionAndWindowId(false, queryTime)
            expect(result.sessionId).toBe('sessionA')
            expect(result.changeReason?.activityTimeout).toBeFalsy()
        })

        it('checkAndGetSessionAndWindowId rotates when cross-tab refresh confirms idle', () => {
            ;(sessionStore._parse as VitestMock).mockReturnValue('stable-window-id')
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager['_setSessionId']('sessionA', 1_000_000, 1_000_000)

            const queryTime = 1_000_000 + sessionIdManager.sessionTimeoutMs + 5_000
            const result = sessionIdManager.checkAndGetSessionAndWindowId(false, queryTime)
            expect(result.sessionId).not.toBe('sessionA')
            expect(result.changeReason?.activityTimeout).toBe(true)
        })
    })

    describe('reset session id', () => {
        it('clears the existing session id', () => {
            sessionIdMgr(persistence).resetSessionId()
            expect(persistence.register).toHaveBeenCalledWith({ [SESSION_ID]: [null, null, null] })
        })

        it('clears the idle timer so a stale fire cannot rotate the reset session', () => {
            const baselineTimers = vi.getTimerCount()
            const sessionIdManager = sessionIdMgr(persistence)
            expect(vi.getTimerCount()).toBe(baselineTimers + 1)
            ;(persistence.register as VitestMock).mockClear()
            sessionIdManager.resetSessionId()
            ;(persistence.register as VitestMock).mockClear()
            expect(vi.getTimerCount()).toBe(baselineTimers)

            // Advance well past the idle timer's scheduled fire time.
            // Without the clear, the queued timer would fire here and
            // call resetSessionId again on a session that's already null.
            vi.advanceTimersByTime(sessionIdManager.sessionTimeoutMs * 2)

            expect(persistence.register).not.toHaveBeenCalled()
        })
        it('a new session id is generated when called', () => {
            persistence.props[SESSION_ID] = [null, null, null]
            expect(sessionIdMgr(persistence)['_getSessionId']()).toEqual([null, null, null])
            expect(sessionIdMgr(persistence).checkAndGetSessionAndWindowId(undefined, timestamp)).toMatchObject({
                windowId: 'newUUID',
                sessionId: 'newUUID',
            })
        })

        it.each([
            { firstCallReadOnly: true, secondCallReadOnly: false },
            { firstCallReadOnly: true, secondCallReadOnly: true },
            { firstCallReadOnly: false, secondCallReadOnly: true },
            { firstCallReadOnly: false, secondCallReadOnly: false },
        ])(
            'does not spuriously trigger activity timeout after reset (first=$firstCallReadOnly, second=$secondCallReadOnly)',
            ({ firstCallReadOnly, secondCallReadOnly }) => {
                const sessionIdManager = sessionIdMgr(persistence)

                sessionIdManager.resetSessionId()

                const firstResult = sessionIdManager.checkAndGetSessionAndWindowId(firstCallReadOnly, timestamp)
                expect(firstResult.changeReason?.noSessionId).toBe(true)
                expect(firstResult.changeReason?.activityTimeout).toBe(false)

                const secondResult = sessionIdManager.checkAndGetSessionAndWindowId(
                    secondCallReadOnly,
                    timestamp! + 100
                )
                expect(secondResult.sessionId).toBe(firstResult.sessionId)
                expect(secondResult.changeReason).toBeUndefined()
            }
        )
    })

    describe('primary_window_exists_storage_key', () => {
        it('if primary_window_exists key does not exist, do not cycle window id', () => {
            // setup
            ;(sessionStore._parse as VitestMock).mockImplementation((storeKey: string) =>
                storeKey === 'ph_persistance-name_primary_window_exists' ? undefined : 'oldWindowId'
            )
            // expect
            expect(sessionIdMgr(persistence)['_windowId']).toEqual('oldWindowId')
            expect(sessionStore._remove).toHaveBeenCalledTimes(0)
            expect(sessionStore._set).toHaveBeenCalledWith('ph_persistance-name_primary_window_exists', true)
        })
        it.each([undefined, { navigationType: 'push' }])('ignores pageswap without a reload (%j)', (activation) => {
            const manager = sessionIdMgr(persistence)
            try {
                vi.mocked(sessionStore._remove).mockClear()
                window.dispatchEvent(Object.assign(new Event('pageswap'), { activation }))
                expect(sessionStore._remove).not.toHaveBeenCalled()
            } finally {
                manager.destroy()
            }
        })

        it('retains the window id on a confirmed reload without beforeunload', () => {
            const storage = new Map<string, unknown>()
            vi.mocked(sessionStore._parse).mockImplementation((key) => storage.get(key))
            vi.mocked(sessionStore._set).mockImplementation((key, value) => {
                storage.set(key, value)
                return true
            })
            vi.mocked(sessionStore._remove).mockImplementation((key) => {
                storage.delete(key)
            })
            const first = sessionIdMgr(persistence)
            const { windowId } = first.checkAndGetSessionAndWindowId()
            window.dispatchEvent(Object.assign(new Event('pageswap'), { activation: { navigationType: 'reload' } }))
            first.destroy()
            vi.mocked(uuidv7).mockReturnValue('different-id')
            const next = sessionIdMgr(persistence)
            try {
                expect(next.checkAndGetSessionAndWindowId().windowId).toBe(windowId)
            } finally {
                next.destroy()
            }
        })

        it('if primary_window_exists key exists, cycle window id', () => {
            // setup
            ;(sessionStore._parse as VitestMock).mockImplementation((storeKey: string) =>
                storeKey === 'ph_persistance-name_primary_window_exists' ? true : 'oldWindowId'
            )
            // expect
            expect(sessionIdMgr(persistence)['_windowId']).toEqual(undefined)
            expect(sessionStore._remove).toHaveBeenCalledWith('ph_persistance-name_window_id')
            expect(sessionStore._set).toHaveBeenCalledWith('ph_persistance-name_primary_window_exists', true)
        })
    })

    describe('custom session_idle_timeout_seconds', () => {
        const mockSessionManager = (timeout: number | undefined) =>
            createManager(
                createSessionPostHog({
                    config: {
                        ...config,
                        session_idle_timeout_seconds: timeout,
                    },
                    persistence: persistence,
                    register: vi.fn(),
                })
            )

        beforeEach(() => {
            console.warn = vi.fn()
        })

        it('uses the custom session_idle_timeout_seconds if within bounds', () => {
            assignableWindow.POSTHOG_DEBUG = true
            expect(mockSessionManager(61)['_sessionTimeoutMs']).toEqual(61 * 1000)
            expect(console.warn).toHaveBeenCalledTimes(0)
            expect(mockSessionManager(59)['_sessionTimeoutMs']).toEqual(60 * 1000)
            expect(console.warn).toHaveBeenCalledTimes(1)
            expect(mockSessionManager(30 * 60 - 1)['_sessionTimeoutMs']).toEqual((30 * 60 - 1) * 1000)
            expect(console.warn).toHaveBeenCalledTimes(1)
            expect(mockSessionManager(MAX_SESSION_IDLE_TIMEOUT_SECONDS + 1)['_sessionTimeoutMs']).toEqual(
                MAX_SESSION_IDLE_TIMEOUT_SECONDS * 1000
            )
            expect(console.warn).toHaveBeenCalledTimes(2)
            // @ts-expect-error - test invalid input
            expect(mockSessionManager('foobar')['_sessionTimeoutMs']).toEqual(
                DEFAULT_SESSION_IDLE_TIMEOUT_SECONDS * 1000
            )
            expect(console.warn).toHaveBeenCalledTimes(3)
        })
    })

    describe('proactive idle timeout', () => {
        it('starts a timer', () => {
            expect(sessionIdMgr(persistence)['_enforceIdleTimeout']).toBeDefined()
        })

        it('reuses the already-armed timer on interactive checks and re-arms after resetSessionId', () => {
            const sessionIdManager = sessionIdMgr(persistence)
            const originalTimer = sessionIdManager['_enforceIdleTimeout']
            sessionIdManager.checkAndGetSessionAndWindowId(undefined, timestamp)
            expect(sessionIdManager['_enforceIdleTimeout']).toBe(originalTimer)

            // Clearing via resetSessionId removes the timer; a non-readOnly check re-arms it
            sessionIdManager.resetSessionId()
            expect(sessionIdManager['_enforceIdleTimeout']).toBeUndefined()
            sessionIdManager.checkAndGetSessionAndWindowId(true, timestamp)
            expect(sessionIdManager['_enforceIdleTimeout']).toBeUndefined()
            sessionIdManager.checkAndGetSessionAndWindowId(false, timestamp)
            expect(sessionIdManager['_enforceIdleTimeout']).toBeDefined()
        })

        it('self-reschedules for the remaining idle window when activity occurred mid-window', () => {
            const sessionIdManager = sessionIdMgr(persistence)
            const resetSpy = vi.spyOn(sessionIdManager, 'resetSessionId')
            const timeoutMs = sessionIdManager.sessionTimeoutMs // 30m
            const timerWindowMs = timeoutMs * 1.1 // 33m

            // Initial activity at t = 0
            sessionIdManager.checkAndGetSessionAndWindowId(false, Date.now())

            // Activity 10 minutes in (reuses the existing timer armed for t = 33m)
            vi.advanceTimersByTime(10 * 60 * 1000)
            sessionIdManager.checkAndGetSessionAndWindowId(false, Date.now())

            // At t = 33m, only 23m elapsed since last activity (< 30m) — must NOT reset, re-arms for 10m
            vi.advanceTimersByTime(timerWindowMs - 10 * 60 * 1000)
            expect(resetSpy).not.toHaveBeenCalled()
            expect(sessionIdManager['_enforceIdleTimeout']).toBeDefined()

            // 9 minutes later (t = 42m, 32m since last activity): re-armed timer hasn't fired yet
            vi.advanceTimersByTime(9 * 60 * 1000)
            expect(resetSpy).not.toHaveBeenCalled()

            // 1 more minute (t = 43m = 10m + 33m): re-armed timer fires and resets the session
            vi.advanceTimersByTime(60 * 1000 + 100)
            expect(resetSpy).toHaveBeenCalledTimes(1)
        })

        it('does not set a new timer when read only checking session id', () => {
            const sessionIdManager = sessionIdMgr(persistence)
            const originalTimer = sessionIdManager['_enforceIdleTimeout']
            sessionIdManager.checkAndGetSessionAndWindowId(true, timestamp)
            expect(sessionIdManager['_enforceIdleTimeout']).toBeDefined()
            expect(sessionIdManager['_enforceIdleTimeout']).toEqual(originalTimer)
        })

        it('resets session when idle timeout is exceeded', async () => {
            const sessionIdManager = sessionIdMgr(persistence)
            const resetSpy = vi.spyOn(sessionIdManager, 'resetSessionId')

            // Start with a fresh session
            sessionIdManager.checkAndGetSessionAndWindowId(false, timestamp)

            // Set up persistence to simulate inactivity - session was last active long ago
            const idleTimestamp = timestamp - (sessionIdManager.sessionTimeoutMs + 1000)
            persistence.props[SESSION_ID] = [idleTimestamp, 'oldSessionID', idleTimestamp]

            // Fast-forward time to trigger the idle timeout timer
            const idleTimeoutMs = sessionIdManager.sessionTimeoutMs * 1.1
            vi.advanceTimersByTime(idleTimeoutMs + 1000)

            // Timer should have fired and called resetSessionId
            expect(resetSpy).toHaveBeenCalled()

            // After reset, persistence.register should have been called with null values
            expect(persistence.register).toHaveBeenCalledWith({ [SESSION_ID]: [null, null, null] })

            // Next call should generate a new session due to no session ID
            const newSessionData = sessionIdManager.checkAndGetSessionAndWindowId(false)
            expect(newSessionData.sessionId).toBe('newUUID')
            expect(newSessionData.sessionId).not.toEqual('oldSessionID')
            expect(newSessionData.changeReason?.noSessionId).toBe(true)
        })

        it('timer checks current session activity before resetting', async () => {
            const sessionIdManager = sessionIdMgr(persistence)
            const resetSpy = vi.spyOn(sessionIdManager, 'resetSessionId')

            // Mock _getSessionId to control what the timer sees
            const getSessionIdSpy = vi.spyOn(sessionIdManager as any, '_getSessionId')

            // Start with a fresh session
            sessionIdManager.checkAndGetSessionAndWindowId(false, timestamp)

            // Initially set up an idle session
            const idleTimestamp = timestamp - (sessionIdManager.sessionTimeoutMs + 1000)
            getSessionIdSpy.mockReturnValue([idleTimestamp, 'sharedSessionID', timestamp])

            // Fast-forward time almost to when timer fires
            const idleTimeoutMs = sessionIdManager.sessionTimeoutMs * 1.1
            vi.advanceTimersByTime(idleTimeoutMs - 100)

            // Before timer fires, change mock to return recent activity (simulating another window updating)
            const recentTimestamp = new Date().getTime() - 1000 // 1 second ago
            getSessionIdSpy.mockReturnValue([recentTimestamp, 'sharedSessionID', timestamp])

            // Let the timer fire
            vi.advanceTimersByTime(200)

            // The timer should NOT have reset the session because it found recent activity
            expect(resetSpy).not.toHaveBeenCalled()
        })
    })

    describe('forcedIdleReset event emitter', () => {
        it('is safe when there are no handlers registered', async () => {
            const sessionIdManager = sessionIdMgr(persistence)

            // Start with a fresh session
            sessionIdManager.checkAndGetSessionAndWindowId(false, timestamp)

            // Set up persistence to simulate inactivity
            const idleTimestamp = timestamp - (sessionIdManager.sessionTimeoutMs + 1000)
            persistence.props[SESSION_ID] = [idleTimestamp, 'oldSessionID', idleTimestamp]

            // Fast-forward time to trigger the idle timeout timer
            // This should not throw even with no handlers registered
            expect(() => {
                const idleTimeoutMs = sessionIdManager.sessionTimeoutMs * 1.1
                vi.advanceTimersByTime(idleTimeoutMs + 1000)
            }).not.toThrow()
        })

        it('calls multiple handlers when forcedIdleReset occurs', async () => {
            const sessionIdManager = sessionIdMgr(persistence)
            const mockHandler1 = vi.fn()
            const mockHandler2 = vi.fn()
            const mockHandler3 = vi.fn()

            // Register multiple handlers
            sessionIdManager.on('forcedIdleReset', mockHandler1)
            sessionIdManager.on('forcedIdleReset', mockHandler2)
            sessionIdManager.on('forcedIdleReset', mockHandler3)

            // Start with a fresh session
            sessionIdManager.checkAndGetSessionAndWindowId(false, timestamp)

            // Set up persistence to simulate inactivity
            const idleTimestamp = timestamp - (sessionIdManager.sessionTimeoutMs + 1000)
            persistence.props[SESSION_ID] = [idleTimestamp, 'oldSessionID', idleTimestamp]

            // Fast-forward time to trigger the idle timeout timer
            const idleTimeoutMs = sessionIdManager.sessionTimeoutMs * 1.1
            vi.advanceTimersByTime(idleTimeoutMs + 1000)

            // All handlers should have been called exactly once
            expect(mockHandler1).toHaveBeenCalledTimes(1)
            expect(mockHandler2).toHaveBeenCalledTimes(1)
            expect(mockHandler3).toHaveBeenCalledTimes(1)
        })

        it('preserves the full 1.1x idle deadline after subsequent activity before resetting', () => {
            vi.setSystemTime(new Date(timestamp))
            const sessionIdManager = sessionIdMgr(persistence)
            const forcedResetHandler = vi.fn()
            sessionIdManager.on('forcedIdleReset', forcedResetHandler)

            // Initial activity at t = 0 arms timer for 33m (1.1x of 30m)
            sessionIdManager.checkAndGetSessionAndWindowId(false, Date.now())

            // Subsequent activity at t = 2m (reuses existing timer)
            vi.advanceTimersByTime(2 * 60 * 1000)
            sessionIdManager.checkAndGetSessionAndWindowId(false, Date.now())

            // At t = 33m (31m since last activity, < 33m full deadline): must NOT reset yet
            vi.advanceTimersByTime(31 * 60 * 1000)
            expect(forcedResetHandler).not.toHaveBeenCalled()

            // At t = 35m (33m since last activity, >= 33m full deadline): resets now
            vi.advanceTimersByTime(2 * 60 * 1000)
            expect(forcedResetHandler).toHaveBeenCalledTimes(1)
        })
    })

    describe('idle detection uses freshest known activity', () => {
        // Idle detection compares the current wall clock against the
        // freshest activity timestamp known to the manager — `max(persisted,
        // in-memory)`. This covers both directions of drift between the
        // two views (throttled in-memory ahead of persisted; or persisted
        // ahead of in-memory because a sibling tab kept the session alive).

        const memoryConfig = {
            ...defaultConfig(),
            persistence_name: 'test-session-memory',
            persistence: 'memory',
            token: 'test-token',
        } satisfies PostHogConfig

        it.each([
            { description: 'just past timeout', offsetMs: 1 },
            { description: 'well past timeout', offsetMs: 1000 },
        ])('rotates the session when wall clock crosses timeout ($description)', ({ offsetMs }) => {
            const realPersistence = new PostHogPersistence(memoryConfig)
            const testTimestamp = 1603107479471

            const sessionIdManager = createManager(
                createSessionPostHog({
                    config: memoryConfig,
                    persistence: realPersistence,
                    register: vi.fn(),
                }),
                () => 'newUUID',
                () => 'newUUID'
            )

            // First call establishes the session
            const firstResult = sessionIdManager.checkAndGetSessionAndWindowId(false, testTimestamp)
            expect(firstResult.sessionId).toBe('newUUID')

            // Tab freezes here. Nothing calls `_setSessionId` while frozen,
            // so both in-memory and persisted stay at testTimestamp.
            // Wall clock advances past the idle timeout; the tab thaws and
            // queries again — the session must rotate.
            const queryTimestamp = testTimestamp + DEFAULT_SESSION_IDLE_TIMEOUT_SECONDS * 1000 + offsetMs
            const secondResult = sessionIdManager.checkAndGetSessionAndWindowId(false, queryTimestamp)

            expect(secondResult.changeReason?.activityTimeout).toBe(true)
        })

        it('does not rotate when persisted is older than in-memory (in-memory wins)', () => {
            // A sibling write that lands an older value into persistence
            // (e.g. a race during cross-tab restoration) must not cause
            // this tab to spuriously time out — in-memory has the freshest
            // local view.
            const realPersistence = new PostHogPersistence(memoryConfig)
            const testTimestamp = 1603107479471

            const sessionIdManager = createManager(
                createSessionPostHog({
                    config: memoryConfig,
                    persistence: realPersistence,
                    register: vi.fn(),
                }),
                () => 'newUUID',
                () => 'newUUID'
            )

            sessionIdManager.checkAndGetSessionAndWindowId(false, testTimestamp)

            const staleTimestamp = testTimestamp - (DEFAULT_SESSION_IDLE_TIMEOUT_SECONDS * 1000 + 1000)
            realPersistence.register({ [SESSION_ID]: [staleTimestamp, 'newUUID', staleTimestamp] })

            const secondResult = sessionIdManager.checkAndGetSessionAndWindowId(false, testTimestamp)
            expect(secondResult.changeReason?.activityTimeout).toBeUndefined()
        })
    })

    describe('shared-cookie session adoption', () => {
        it('adopts a sibling subdomain session and notifies session listeners on the next event', () => {
            ;(sessionStore._parse as VitestMock).mockReturnValue('stable-window-id')
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager['_setSessionId']('sessionA', 1_000_000, 1_000_000)
            const onSessionId = vi.fn()
            sessionIdManager.onSessionId(onSessionId)
            onSessionId.mockClear()
            ;(persistence.syncCookieProperties as VitestMock).mockImplementation(() => {
                persistence.props[SESSION_ID] = [1_001_000, 'sessionB', 1_001_000]
                return true
            })

            const result = sessionIdManager.checkAndGetSessionAndWindowId(false, 1_001_000)

            expect(result.sessionId).toBe('sessionB')
            expect(result.changeReason?.crossTabAdoption).toBe(true)
            expect(onSessionId).toHaveBeenCalledWith(
                'sessionB',
                'stable-window-id',
                expect.objectContaining({ crossTabAdoption: true })
            )
        })

        it('adopts a sibling session immediately after reset and notifies session listeners', () => {
            ;(sessionStore._parse as VitestMock).mockReturnValue('stable-window-id')
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager['_setSessionId']('sessionA', 1_000_000, 1_000_000)
            sessionIdManager.resetSessionId()
            const onSessionId = vi.fn()
            sessionIdManager.onSessionId(onSessionId)
            onSessionId.mockClear()
            ;(persistence.syncCookieProperties as VitestMock).mockImplementation(() => {
                persistence.props[SESSION_ID] = [1_001_000, 'sessionB', 1_001_000]
                return true
            })

            const result = sessionIdManager.checkAndGetSessionAndWindowId(false, 1_001_000)

            expect(result.sessionId).toBe('sessionB')
            expect(result.changeReason?.crossTabAdoption).toBe(true)
            expect(onSessionId).toHaveBeenCalledWith(
                'sessionB',
                'stable-window-id',
                expect.objectContaining({ crossTabAdoption: true })
            )
        })

        it('does not report adoption when a sibling reset causes a new session to be generated', () => {
            ;(sessionStore._parse as VitestMock).mockReturnValue('stable-window-id')
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager['_setSessionId']('sessionA', 1_000_000, 1_000_000)
            ;(persistence.syncCookieProperties as VitestMock).mockImplementation(() => {
                persistence.props[SESSION_ID] = [null, null, null]
                return true
            })

            const result = sessionIdManager.checkAndGetSessionAndWindowId(false, 1_001_000)

            expect(result.sessionId).toBe('newUUID')
            expect(result.changeReason).toEqual(expect.objectContaining({ noSessionId: true, crossTabAdoption: false }))
        })

        it('skips duplicate persistence sync when the caller already reconciled it', () => {
            const sessionIdManager = sessionIdMgr(persistence)

            sessionIdManager.checkAndGetSessionAndWindowId(false, 1_001_000, true)

            expect(persistence.syncCookieProperties).not.toHaveBeenCalled()
        })

        it('bounds direct cookie reconciliation while still adopting rotations within the interval', () => {
            ;(sessionStore._parse as VitestMock).mockReturnValue('stable-window-id')
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager['_setSessionId']('sessionA', 1_000_000, 1_000_000)
            ;(persistence.syncCookieProperties as VitestMock)
                .mockImplementationOnce(() => false)
                .mockImplementation(() => {
                    persistence.props[SESSION_ID] = [1_002_000, 'sessionB', 1_002_000]
                    return true
                })

            sessionIdManager.checkAndGetSessionAndWindowId(true, 1_001_000)
            sessionIdManager.checkAndGetSessionAndWindowId(true, 1_001_100)
            const result = sessionIdManager.checkAndGetSessionAndWindowId(
                true,
                1_001_000 + SESSION_COOKIE_SYNC_INTERVAL_MS
            )

            expect(persistence.syncCookieProperties).toHaveBeenCalledTimes(2)
            expect(result.sessionId).toBe('sessionB')
            expect(result.changeReason?.crossTabAdoption).toBe(true)
        })

        it('does not notify session listeners for an activity-only cookie update', () => {
            ;(sessionStore._parse as VitestMock).mockReturnValue('stable-window-id')
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager['_setSessionId']('sessionA', 1_000_000, 1_000_000)
            const onSessionId = vi.fn()
            sessionIdManager.onSessionId(onSessionId)
            onSessionId.mockClear()
            ;(persistence.syncCookieProperties as VitestMock).mockImplementation(() => {
                persistence.props[SESSION_ID] = [1_001_000, 'sessionA', 1_000_000]
                return true
            })

            const result = sessionIdManager.checkAndGetSessionAndWindowId(false, 1_001_000)

            expect(result.changeReason).toBeUndefined()
            expect(onSessionId).not.toHaveBeenCalled()
        })
    })

    describe('cross-tab refresh hardening', () => {
        // Each test pins an exact failure mode the cross-tab refresh prevents.
        // The hardening is gated on persistence_save_debounce_ms > 0.

        beforeEach(() => {
            config.persistence_save_debounce_ms = 250
        })

        afterEach(() => {
            delete config.persistence_save_debounce_ms
        })

        it('cross-tab refresh pulls only the SESSION_ID slot from storage', () => {
            // The cross-tab refresh path must NOT do a whole-blob
            // flush+load — that would write tab B's stale props to storage
            // (clobbering sibling writes) before reading them back.
            ;(sessionStore._parse as VitestMock).mockReturnValue('stable-window-id')
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager['_setSessionId']('sessionA', 1_000_000, 1_000_000)

            const queryTime = 1_000_000 + sessionIdManager.sessionTimeoutMs + 5_000
            sessionIdManager.checkAndGetSessionAndWindowId(false, queryTime)

            expect(persistence.refreshKey).toHaveBeenCalledWith(SESSION_ID)
            expect(persistence.load).not.toHaveBeenCalled()
        })

        it('does not clobber a sibling tab session id when cross-tab refresh keeps the session alive', () => {
            // Tab A has stale view (sessionA). Tab B rotated to sessionB
            // in storage and wrote a recent activity timestamp. Tab A's
            // next event capture triggers cross-tab refresh; activityTimeout
            // becomes false (sibling kept it alive) so we don't rotate.
            // BUT we must not write Tab A's stale sessionA back via
            // _setSessionId — we'd clobber Tab B's rotation. The fix is to
            // re-sample _getSessionId() after the refresh.
            ;(sessionStore._parse as VitestMock).mockReturnValue('stable-window-id')
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager['_setSessionId']('sessionA', 1_000_000, 1_000_000)

            const queryTime = 1_000_000 + sessionIdManager.sessionTimeoutMs + 5_000

            // Simulate the cross-tab refresh seeing the sibling's rotation:
            // refreshKey mutates props[SESSION_ID] to reflect the sibling.
            ;(persistence.refreshKey as VitestMock).mockImplementation(() => {
                persistence.props[SESSION_ID] = [queryTime - 1_000, 'sessionB', queryTime - 1_000]
            })

            const result = sessionIdManager.checkAndGetSessionAndWindowId(false, queryTime)

            // No rotation should have happened (sibling kept it alive).
            expect(result.changeReason?.activityTimeout).toBeFalsy()
            // And we must have written sessionB back, not sessionA.
            expect(persistence.register).toHaveBeenLastCalledWith({
                [SESSION_ID]: [expect.any(Number), 'sessionB', queryTime - 1_000],
            })
        })

        it('idle timer does not re-arm after destroy()', async () => {
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager['_setSessionId']('sessionA', 1_000_000, 1_000_000)

            // Simulate a sibling tab keeping the session alive so the timer
            // would normally re-arm.
            ;(persistence.refreshKey as VitestMock).mockImplementation(() => {
                persistence.props[SESSION_ID] = [Date.now() - 100, 'sessionA', 1_000_000]
            })

            // Destroy while a timer is pending.
            sessionIdManager.destroy()

            // Advance well past any timer that might still be queued.
            vi.advanceTimersByTime(sessionIdManager.sessionTimeoutMs * 5)

            // The destroyed instance must not have re-armed.
            expect(sessionIdManager['_enforceIdleTimeout']).toBeUndefined()
        })
    })

    describe('cross-tab refresh legacy path (debounce disabled)', () => {
        // Without `persistence_save_debounce_ms`, the cross-tab refresh
        // path falls back to the prior `flush() + load()` cycle. Handler
        // emission is NOT gated: an adopted session id that handlers don't
        // hear about leaves consumers on the old session.

        it('falls back to flush + load when debounce is disabled', () => {
            ;(sessionStore._parse as VitestMock).mockReturnValue('stable-window-id')
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager['_setSessionId']('sessionA', 1_000_000, 1_000_000)

            const queryTime = 1_000_000 + sessionIdManager.sessionTimeoutMs + 5_000
            sessionIdManager.checkAndGetSessionAndWindowId(false, queryTime)

            expect(persistence.flush).toHaveBeenCalled()
            expect(persistence.load).toHaveBeenCalled()
            expect(persistence.refreshKey).not.toHaveBeenCalled()
        })

        it('emits onSessionId handlers with crossTabAdoption when observing a sibling rotation (debounce disabled)', () => {
            ;(sessionStore._parse as VitestMock).mockReturnValue('stable-window-id')
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager['_setSessionId']('sessionA', 1_000_000, 1_000_000)

            const queryTime = 1_000_000 + sessionIdManager.sessionTimeoutMs + 5_000

            ;(persistence.load as VitestMock).mockImplementation(() => {
                persistence.props[SESSION_ID] = [queryTime - 1_000, 'sessionB', queryTime - 1_000]
            })

            const handler = vi.fn()
            sessionIdManager.onSessionId(handler)
            handler.mockClear()

            sessionIdManager.checkAndGetSessionAndWindowId(false, queryTime)

            expect(handler).toHaveBeenCalledWith('sessionB', 'stable-window-id', {
                noSessionId: false,
                activityTimeout: false,
                sessionPastMaximumLength: false,
                crossTabAdoption: true,
            })
        })

        it.each([
            { persistence_save_debounce_ms: 0, refreshPath: 'load' },
            { persistence_save_debounce_ms: 250, refreshPath: 'refreshKey' },
        ])(
            'rotates instead of returning null when a sibling tab reset the session before our first capture (#5036, via $refreshPath)',
            ({ persistence_save_debounce_ms, refreshPath }) => {
                // Tab B initialised with the old session cached but has not
                // captured yet (no in-memory activity). Tab A's idle timer then
                // persisted [null, null, null]. B's pre-refresh `noSessionId` is
                // false and the refresh finds no activity to be idle against, so
                // only the re-sampled session id can drive rotation; otherwise B
                // returns and persists a null session id.
                config.persistence_save_debounce_ms = persistence_save_debounce_ms
                try {
                    ;(sessionStore._parse as VitestMock).mockReturnValue(null)
                    persistence.props[SESSION_ID] = [1_000_000, 'sessionA', 1_000_000]
                    const sessionIdManager = sessionIdMgr(persistence)

                    const siblingReset = () => {
                        persistence.props[SESSION_ID] = [null, null, null]
                    }
                    ;(persistence.load as VitestMock).mockImplementation(siblingReset)
                    ;(persistence.refreshKey as VitestMock).mockImplementation(siblingReset)

                    const handler = vi.fn()
                    sessionIdManager.onSessionId(handler)
                    handler.mockClear()

                    const queryTime = 1_000_000 + sessionIdManager.sessionTimeoutMs + 5_000
                    const result = sessionIdManager.checkAndGetSessionAndWindowId(false, queryTime)

                    expect(persistence[refreshPath as 'load' | 'refreshKey']).toHaveBeenCalled()
                    expect(result.sessionId).toBe('newUUID')
                    expect(result.windowId).toBe('newUUID')
                    expect(handler).toHaveBeenCalledTimes(1)
                    expect(handler).toHaveBeenCalledWith('newUUID', 'newUUID', {
                        noSessionId: true,
                        activityTimeout: false,
                        sessionPastMaximumLength: false,
                        crossTabAdoption: false,
                    })
                    expect(persistence.register).toHaveBeenLastCalledWith({
                        [SESSION_ID]: [queryTime, 'newUUID', queryTime],
                    })
                } finally {
                    delete config.persistence_save_debounce_ms
                }
            }
        )

        it('keeps activityTimeout as the sole reason when this tab is idle and a sibling reset the session', () => {
            // The recompute above must not relabel a genuine idle rotation as
            // a reset: the replay recorder skips its session-linking event
            // when `noSessionId` is set.
            ;(sessionStore._parse as VitestMock).mockReturnValue(null)
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager['_setSessionId']('sessionA', 1_000_000, 1_000_000)

            const siblingReset = () => {
                persistence.props[SESSION_ID] = [null, null, null]
            }
            ;(persistence.load as VitestMock).mockImplementation(siblingReset)
            ;(persistence.refreshKey as VitestMock).mockImplementation(siblingReset)

            const handler = vi.fn()
            sessionIdManager.onSessionId(handler)
            handler.mockClear()

            const result = sessionIdManager.checkAndGetSessionAndWindowId(
                false,
                1_000_000 + sessionIdManager.sessionTimeoutMs + 5_000
            )

            expect(result.sessionId).toBe('newUUID')
            expect(handler).toHaveBeenCalledWith('newUUID', 'newUUID', {
                noSessionId: false,
                activityTimeout: true,
                sessionPastMaximumLength: false,
                crossTabAdoption: false,
            })
        })
    })

    describe('destroy()', () => {
        it('clears the idle timeout timer', () => {
            const sessionIdManager = sessionIdMgr(persistence)

            // The timer is created in the constructor
            expect(sessionIdManager['_enforceIdleTimeout']).toBeDefined()

            sessionIdManager.destroy()

            expect(sessionIdManager['_enforceIdleTimeout']).toBeUndefined()
        })

        it('removes the beforeunload event listener', () => {
            const removeEventListenerSpy = vi.spyOn(window, 'removeEventListener')
            const sessionIdManager = sessionIdMgr(persistence)

            expect(sessionIdManager['_beforeUnloadListener']).toBeDefined()

            sessionIdManager.destroy()

            expect(removeEventListenerSpy).toHaveBeenCalledWith(
                'beforeunload',
                expect.any(Function),
                expect.objectContaining({ capture: false })
            )
            expect(removeEventListenerSpy).toHaveBeenCalledWith('pageswap', expect.any(Function))
            expect(sessionIdManager['_beforeUnloadListener']).toBeUndefined()

            removeEventListenerSpy.mockRestore()
        })

        it('clears session id changed handlers', () => {
            const sessionIdManager = sessionIdMgr(persistence)
            const mockHandler = vi.fn()

            sessionIdManager.onSessionId(mockHandler)
            expect(sessionIdManager['_sessionIdChangedHandlers']).toHaveLength(1)

            sessionIdManager.destroy()

            expect(sessionIdManager['_sessionIdChangedHandlers']).toHaveLength(0)
        })

        it('prevents timer from firing after destroy', async () => {
            const sessionIdManager = sessionIdMgr(persistence)
            const mockHandler = vi.fn()

            sessionIdManager.on('forcedIdleReset', mockHandler)

            // Destroy before timer fires
            sessionIdManager.destroy()

            // Set up idle session
            const idleTimestamp = timestamp - (sessionIdManager.sessionTimeoutMs + 1000)
            persistence.props[SESSION_ID] = [idleTimestamp, 'oldSessionID', idleTimestamp]

            // Advance time past when the timer would have fired
            const idleTimeoutMs = sessionIdManager.sessionTimeoutMs * 1.1
            vi.advanceTimersByTime(idleTimeoutMs + 1000)

            // Handler should NOT have been called since we destroyed the manager
            expect(mockHandler).not.toHaveBeenCalled()
        })
    })

    describe('idle timer without recorded activity', () => {
        it('re-arms for a full idle window rather than polling every 1s when freshest === 0', () => {
            persistence.props[SESSION_ID] = [null, null, null]
            const sessionIdManager = sessionIdMgr(persistence)
            ;(persistence.load as VitestMock).mockClear()
            ;(persistence.refreshKey as VitestMock).mockClear()

            const idleDeadlineMs = Math.round(sessionIdManager.sessionTimeoutMs * 1.1)
            vi.advanceTimersByTime(idleDeadlineMs + 1)

            const initialRefreshCalls =
                (persistence.load as VitestMock).mock.calls.length +
                (persistence.refreshKey as VitestMock).mock.calls.length
            expect(initialRefreshCalls).toBe(1)

            ;(persistence.load as VitestMock).mockClear()
            ;(persistence.refreshKey as VitestMock).mockClear()

            // Must re-arm for another full idle window, not poll storage every 1,000ms
            vi.advanceTimersByTime(10_000)
            const subsequentRefreshCalls =
                (persistence.load as VitestMock).mock.calls.length +
                (persistence.refreshKey as VitestMock).mock.calls.length
            expect(subsequentRefreshCalls).toBe(0)

            sessionIdManager.destroy()
        })
    })

    describe('active-session fast path', () => {
        it('hits fast path for interactive call within cookie sync interval, updates activity, and re-arms cleared timer', () => {
            persistence.syncCookieProperties = vi.fn()
            const sessionIdManager = sessionIdMgr(persistence)
            const first = sessionIdManager.checkAndGetSessionAndWindowId(false, timestamp)
            const getWindowIdSpy = vi.spyOn(sessionIdManager as any, '_getWindowId')

            // Clear idle timer to verify interactive fast path re-arms it
            clearTimeout(sessionIdManager['_enforceIdleTimeout'])
            sessionIdManager['_enforceIdleTimeout'] = undefined
            ;(persistence.syncCookieProperties as VitestMock).mockClear()
            getWindowIdSpy.mockClear()

            const t2 = timestamp + 500
            const second = sessionIdManager.checkAndGetSessionAndWindowId(false, t2)

            expect(second).toEqual({
                sessionId: first.sessionId,
                windowId: first.windowId,
                sessionStartTimestamp: first.sessionStartTimestamp,
                changeReason: undefined,
                lastActivityTimestamp: timestamp,
            })
            expect(persistence.syncCookieProperties).not.toHaveBeenCalled()
            expect(getWindowIdSpy).not.toHaveBeenCalled()
            expect(sessionIdManager['_sessionActivityTimestamp']).toBe(t2)
            expect(sessionIdManager['_enforceIdleTimeout']).toBeDefined()

            sessionIdManager.destroy()
        })

        it('hits fast path for readOnly call without updating activity or re-arming cleared timer', () => {
            const sessionIdManager = sessionIdMgr(persistence)
            const first = sessionIdManager.checkAndGetSessionAndWindowId(false, timestamp)

            clearTimeout(sessionIdManager['_enforceIdleTimeout'])
            sessionIdManager['_enforceIdleTimeout'] = undefined
            ;(persistence.register as VitestMock).mockClear()

            const t2 = timestamp + 500
            const second = sessionIdManager.checkAndGetSessionAndWindowId(true, t2)

            expect(second.sessionId).toBe(first.sessionId)
            expect(second.windowId).toBe(first.windowId)
            expect(second.changeReason).toBeUndefined()
            expect(second.lastActivityTimestamp).toBe(timestamp)
            expect(sessionIdManager['_sessionActivityTimestamp']).toBe(timestamp)
            expect(sessionIdManager['_enforceIdleTimeout']).toBeUndefined()
            expect(persistence.register).not.toHaveBeenCalled()

            sessionIdManager.destroy()
        })

        it('bails out when persistenceAlreadySynced is true and stored[1] was updated by a sibling tab', () => {
            const sessionIdManager = sessionIdMgr(persistence)
            sessionIdManager.checkAndGetSessionAndWindowId(false, timestamp)

            const handler = vi.fn()
            sessionIdManager.onSessionId(handler)
            handler.mockClear()

            // Simulate sibling tab writing a new session id into synced persistence
            persistence.props[SESSION_ID] = [timestamp + 200, 'sibling-session-id', timestamp + 200]

            const result = sessionIdManager.checkAndGetSessionAndWindowId(false, timestamp + 500, true)

            expect(result.sessionId).toBe('sibling-session-id')
            expect(result.changeReason?.crossTabAdoption).toBe(true)
            expect(handler).toHaveBeenCalledWith(
                'sibling-session-id',
                result.windowId,
                expect.objectContaining({ crossTabAdoption: true })
            )

            sessionIdManager.destroy()
        })

        it('bails out when stored[2] mismatches or tuple is a 2-element legacy tuple', () => {
            const sessionIdManager = sessionIdMgr(persistence)
            const first = sessionIdManager.checkAndGetSessionAndWindowId(false, timestamp)
            const getWindowIdSpy = vi.spyOn(sessionIdManager as any, '_getWindowId')

            // Mismatched stored[2] (startTimestamp)
            const earlierStart = timestamp - 5_000
            persistence.props[SESSION_ID] = [timestamp, first.sessionId, earlierStart]
            getWindowIdSpy.mockClear()
            const afterMismatch = sessionIdManager.checkAndGetSessionAndWindowId(false, timestamp + 500, true)
            expect(getWindowIdSpy).toHaveBeenCalledTimes(1)
            expect(afterMismatch.sessionStartTimestamp).toBe(earlierStart)

            // 2-element legacy tuple (missing startTimestamp)
            persistence.props[SESSION_ID] = [timestamp + 500, first.sessionId]
            getWindowIdSpy.mockClear()
            const afterLegacy = sessionIdManager.checkAndGetSessionAndWindowId(false, timestamp + 1_000, true)
            expect(getWindowIdSpy).toHaveBeenCalledTimes(1)
            expect(afterLegacy.sessionStartTimestamp).toBeGreaterThan(0)
            expect(persistence.props[SESSION_ID]).toHaveLength(3)

            sessionIdManager.destroy()
        })

        it('does not re-flush an already-persisted sibling activity timestamp on destroy after a readOnly fast-path hit', () => {
            const sessionIdManager = sessionIdMgr(persistence)
            const first = sessionIdManager.checkAndGetSessionAndWindowId(false, timestamp)

            const siblingT1 = timestamp + 10_000
            persistence.props[SESSION_ID] = [siblingT1, first.sessionId, first.sessionStartTimestamp]
            ;(persistence.register as VitestMock).mockClear()

            sessionIdManager.checkAndGetSessionAndWindowId(true, siblingT1 + 500, true)
            sessionIdManager.destroy()

            expect(persistence.register).not.toHaveBeenCalled()
        })

        it('bails out when session exceeds the 24h maximum length', () => {
            const sessionIdManager = sessionIdMgr(persistence)
            const first = sessionIdManager.checkAndGetSessionAndWindowId(false, timestamp)

            // Keep activity fresh, but push current timestamp past 24h from start
            const past24h = timestamp + 24 * 60 * 60 * 1000 + 1
            persistence.props[SESSION_ID] = [past24h - 1_000, first.sessionId, first.sessionStartTimestamp]

            const result = sessionIdManager.checkAndGetSessionAndWindowId(false, past24h, true)

            expect(result.changeReason?.sessionPastMaximumLength).toBe(true)
            sessionIdManager.destroy()
        })
    })
})
