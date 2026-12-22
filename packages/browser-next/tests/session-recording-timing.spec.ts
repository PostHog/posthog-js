// @vitest-environment jsdom
import { createPostHog } from '../src/composition/npm/core'
import type { IPostHog } from '../src/core/types'
import { sessionRecording } from '../src/products/session-recording/session-recording'
import type { SessionRecordingExtension } from '../src/products/session-recording/session-recording-internal'
import type { RemoteConfig } from '../src/composition/npm/core'
import {
    clients,
    interact,
    MemoryStorage,
    remoteConfig,
    transport,
    type Transport,
    recordedEvents,
    recordingStatus,
    resetDocument,
    setup,
    shutdownClients,
    snapshotEvents,
    started,
} from './session-recording-helpers'

// rrweb keeps the Date.now it saw when it loaded, so fake the clock before the recorder loads
beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true })
})

afterAll(() => {
    vi.useRealTimers()
})

beforeEach(() => {
    resetDocument()
    localStorage.clear()
    sessionStorage.clear()
})

/** A client on the browser's own storage, so tab storage survives a simulated navigation. */
const pageLoad = async (
    network: Transport,
    config: Parameters<typeof remoteConfig>[0] | undefined,
    overrides: { projectToken?: string; persistenceKey?: string } = {}
): Promise<{ posthog: IPostHog; replay: SessionRecordingExtension }> => {
    const replay = sessionRecording()
    const posthog = await createPostHog({
        projectToken: overrides.projectToken ?? 'ph_test',
        ...(overrides.persistenceKey ? { persistenceKey: overrides.persistenceKey } : {}),
        capturePageview: false,
        navigator: false,
        fetch: network.fetch,
        ...(config === undefined ? {} : { remoteConfig: remoteConfig(config) }),
        extensions: [replay],
    })
    clients.push(posthog)
    return { posthog, replay }
}

/** Unloads the page: its lifecycle events fire and its recorder stops, as the next page loads in the same tab. */
const navigateAway = (replay: SessionRecordingExtension): void => {
    window.dispatchEvent(new Event('pagehide'))
    window.dispatchEvent(new Event('beforeunload'))
    replay.dispose?.()
}

afterEach(async () => {
    await shutdownClients()
})

const advance = (milliseconds: number): void => {
    vi.setSystemTime(Date.now() + milliseconds)
}

/** A DOM change after the idle threshold marks the recording idle without user interaction. */
const goIdle = async (): Promise<void> => {
    advance(6 * 60_000)
    document.body.appendChild(document.createElement('span'))
    await new Promise((resolve) => setTimeout(resolve, 0))
}

describe('session recording timing', () => {
    it('sends a session once it reaches the minimum duration', async () => {
        const { replay, transport: network } = await setup({ minimumDurationMilliseconds: 60_000 })
        await started(replay)
        interact()
        await replay.flush?.()
        expect(network.snapshots).toHaveLength(0)

        advance(61_000)
        interact()
        await replay.flush?.()

        expect(network.snapshots.length).toBeGreaterThan(0)
    })

    it('stops sending while idle and resumes on interaction', async () => {
        const { replay, posthog, transport: network } = await setup()
        await started(replay)
        interact()
        await replay.flush?.()
        const session = posthog.session!

        await goIdle()
        await replay.flush?.()
        const idleEvent = recordedEvents(network).find(
            (event) => event.type === 5 && (event.data as { tag: string }).tag === 'sessionIdle'
        )
        expect((idleEvent?.data as { payload: Record<string, unknown> } | undefined)?.payload).toMatchObject({
            sessionId: session.sessionId,
            windowId: session.windowId,
        })
        const sentWhileIdle = recordedEvents(network).length
        document.body.appendChild(document.createElement('p'))
        await new Promise((resolve) => setTimeout(resolve, 0))
        await replay.flush?.()
        expect(recordedEvents(network)).toHaveLength(sentWhileIdle)

        interact()
        await replay.flush?.()

        const resumed = recordedEvents(network).slice(sentWhileIdle)
        expect(resumed.map((event) => event.type)).toContain(2)
        expect(
            resumed.some((event) => event.type === 5 && (event.data as { tag: string }).tag === 'sessionNoLongerIdle')
        ).toBe(true)
    })

    it('drops a held recording on unload once its session passed the maximum length', async () => {
        const { replay, transport: network } = await setup()
        await started(replay)

        advance(25 * 60 * 60_000)
        document.body.appendChild(document.createElement('span'))
        await new Promise((resolve) => setTimeout(resolve, 0))
        window.dispatchEvent(new Event('pagehide'))
        await replay.flush?.()

        expect(network.snapshots).toHaveLength(0)
    })

    it('holds a recording born from an idle rotation, even when the page unloads', async () => {
        const { replay, posthog, transport: network } = await setup()
        await started(replay)
        interact()
        await replay.flush?.()
        const firstSession = posthog.session!.sessionId

        await goIdle()
        advance(31 * 60_000)
        posthog.capture('background event')
        expect(posthog.session!.sessionId).not.toBe(firstSession)
        await started(replay)
        window.dispatchEvent(new Event('pagehide'))
        await replay.flush?.()

        const rotated = snapshotEvents(network).filter((event) => event.properties.$session_id !== firstSession)
        expect(rotated).toHaveLength(0)
    })

    it('records the rotated session once the user interacts', async () => {
        const { replay, posthog, transport: network } = await setup()
        await started(replay)
        interact()
        await replay.flush?.()
        const firstSession = posthog.session!.sessionId
        await goIdle()
        advance(31 * 60_000)
        posthog.capture('background event')

        interact()
        await replay.flush?.()

        const rotated = snapshotEvents(network).filter(
            (event) => event.properties.$session_id === posthog.session!.sessionId
        )
        expect(posthog.session!.sessionId).not.toBe(firstSession)
        expect(rotated.flatMap((event) => event.properties.$snapshot_data).map((event) => event.type)).toContain(2)
    })

    it('does not report the previous session start on the event that rotates the session', async () => {
        const { replay, posthog } = await setup()
        await started(replay)
        interact()
        await replay.flush?.()
        const firstSession = posthog.session!

        await goIdle()
        advance(31 * 60_000)
        let properties: Record<string, unknown> = {}
        const subscription = posthog.onEvent((event) => (properties = event.properties))
        posthog.capture('$pageview')
        subscription.dispose()

        const session = posthog.session!
        expect(session.sessionId).not.toBe(firstSession.sessionId)
        expect(properties.$session_id).toBe(session.sessionId)
        expect(properties).toHaveProperty('$sdk_debug_replay_internal_buffer_size')
        expect([undefined, session.sessionStartTimestamp]).toContain(properties.$sdk_debug_session_start)
    })

    it('rotates the session on interaction after the session expired', async () => {
        const { replay, posthog, transport: network } = await setup()
        await started(replay)
        interact()
        await replay.flush?.()
        const firstSession = posthog.session!.sessionId

        advance(31 * 60_000)
        interact()
        await replay.flush?.()

        expect(posthog.session!.sessionId).not.toBe(firstSession)
        const sessions = new Set(snapshotEvents(network).map((event) => event.properties.$session_id))
        expect(sessions).toEqual(new Set([firstSession, posthog.session!.sessionId]))
    })

    it('takes only one full snapshot when an interaction after idle rotates the session', async () => {
        const { replay, posthog, transport: network } = await setup()
        await started(replay)
        interact()
        await replay.flush?.()
        const firstSession = posthog.session!.sessionId

        await goIdle()
        advance(31 * 60_000)
        interact()
        await replay.flush?.()

        const nextSession = posthog.session!.sessionId
        expect(nextSession).not.toBe(firstSession)
        const fullSnapshots = snapshotEvents(network)
            .filter((event) => event.properties.$session_id === nextSession)
            .flatMap((event) => event.properties.$snapshot_data as Array<{ type: number }>)
            .filter((event) => event.type === 2)
        expect(fullSnapshots).toHaveLength(1)

        const ending = snapshotEvents(network)
            .filter((event) => event.properties.$session_id === firstSession)
            .flatMap((event) => event.properties.$snapshot_data as Array<{ type: number; data?: any }>)
            .find((event) => event.type === 5 && event.data?.tag === '$session_ending')
        expect(ending?.data?.payload).toMatchObject({
            currentSessionId: firstSession,
            nextSessionId: nextSession,
            changeReason: { activityTimeout: true, noSessionId: false, sessionPastMaximumLength: false },
        })
        expect(ending?.data?.payload.flushed_size).toBeGreaterThan(0)

        const starting = snapshotEvents(network)
            .filter((event) => event.properties.$session_id === nextSession)
            .flatMap((event) => event.properties.$snapshot_data as Array<{ type: number; data?: any }>)
            .find((event) => event.type === 5 && event.data?.tag === '$session_starting')
        expect(starting?.data?.payload).toMatchObject({
            previousSessionId: firstSession,
            nextSessionId: nextSession,
            changeReason: { activityTimeout: true, noSessionId: false, sessionPastMaximumLength: false },
        })
    })

    it('stays stopped when a new-session listener stops recording during rotation', async () => {
        const { replay, posthog, transport: network } = await setup()
        await started(replay)
        interact()
        await replay.flush?.()
        const firstSession = posthog.session!.sessionId
        posthog.onNewSession(() => replay.stopSessionRecording())

        advance(31 * 60_000)
        interact()
        interact()
        await replay.flush?.()

        expect(posthog.session!.sessionId).not.toBe(firstSession)
        expect(replay.sessionRecordingStarted()).toBe(false)
        expect(snapshotEvents(network).every((event) => event.properties.$session_id === firstSession)).toBe(true)
    })

    it('starts a fresh recording when a reset bootstraps the same session ID', async () => {
        const { replay, posthog, transport: network } = await setup()
        await started(replay)
        interact()
        await replay.flush?.()
        network.snapshots.length = 0
        const sessionId = posthog.session!.sessionId
        posthog.reset({ bootstrap: { sessionId } })
        interact()
        await replay.flush?.()
        expect(posthog.session!.sessionId).toBe(sessionId)
        expect(recordedEvents(network).filter((event) => event.type === 2)).toHaveLength(1)
    })

    it('keeps recording the next session after reset', async () => {
        const { replay, posthog, transport: network } = await setup()
        await started(replay)
        interact()
        await replay.flush?.()
        const firstSession = posthog.session!.sessionId
        const firstDistinctId = posthog.distinctId

        posthog.reset()
        interact()
        await replay.flush?.()

        expect(replay.sessionRecordingStarted()).toBe(true)
        const next = snapshotEvents(network).filter((event) => event.properties.$session_id !== firstSession)
        expect(next.length).toBeGreaterThan(0)
        // the first interaction that starts the new session is recorded in the new session, not dropped
        const nextEvents = next.flatMap(
            (event) => event.properties.$snapshot_data as Array<{ type: number; data?: any }>
        )
        expect(nextEvents.some((event) => event.type === 3)).toBe(true)
        const changeMarker = nextEvents.find((event) => event.type === 5 && event.data?.tag === '$session_id_change')
        expect(changeMarker?.data?.payload).toEqual({
            sessionId: posthog.session!.sessionId,
            windowId: posthog.session!.windowId,
            changeReason: {
                noSessionId: true,
                activityTimeout: false,
                sessionPastMaximumLength: false,
                crossTabAdoption: false,
            },
        })
        expect(next.every((event) => event.properties.distinct_id !== firstDistinctId)).toBe(true)
        expect(
            snapshotEvents(network)
                .filter((event) => event.properties.$session_id === firstSession)
                .every((event) => event.properties.distinct_id === firstDistinctId)
        ).toBe(true)
    })

    it('continues a recording held by the minimum duration on the next page', async () => {
        const network = transport()
        const first = await pageLoad(network, { minimumDurationMilliseconds: 60_000 })
        await started(first.replay)
        interact()
        navigateAway(first.replay)
        expect(network.snapshots).toHaveLength(0)

        const second = await pageLoad(network, { minimumDurationMilliseconds: 60_000 })
        await started(second.replay)
        expect(second.posthog.session!.sessionId).toBe(first.posthog.session!.sessionId)
        advance(61_000)
        interact()
        await second.replay.flush?.()

        const metas = recordedEvents(network).filter((event) => event.type === 4)
        expect(metas.length).toBeGreaterThanOrEqual(2)
    })

    it('isolates parked recordings by project token when sharing a custom persistenceKey', async () => {
        const network = transport()
        const first = await pageLoad(
            network,
            { minimumDurationMilliseconds: 60_000 },
            { projectToken: 'ph_project_a', persistenceKey: 'shared_key' }
        )
        await started(first.replay)
        document.body.insertAdjacentHTML('beforeend', '<p>project-a-only-content</p>')
        interact()
        navigateAway(first.replay)
        expect(network.snapshots).toHaveLength(0)

        resetDocument()
        const second = await pageLoad(
            network,
            { minimumDurationMilliseconds: 60_000 },
            { projectToken: 'ph_project_b', persistenceKey: 'shared_key' }
        )
        await started(second.replay)
        advance(61_000)
        interact()
        await second.replay.flush?.()

        expect(network.snapshots.length).toBeGreaterThan(0)
        expect(JSON.stringify(recordedEvents(network))).not.toContain('project-a-only-content')
    })

    it('keeps starting from the configuration this page received after an hour', async () => {
        const { replay } = await setup()
        await started(replay)

        replay.stopSessionRecording()
        advance(2 * 60 * 60_000)
        replay.startSessionRecording()

        await started(replay)
    })

    it('refreshes the saved configuration on each new session', async () => {
        const { replay, posthog } = await setup()
        await started(replay)
        const saved = () => posthog.kv.get('$session_recording_remote_config') as { cache_timestamp: number }
        const before = saved().cache_timestamp

        advance(31 * 60_000)
        posthog.capture('next session')

        expect(saved().cache_timestamp).toBeGreaterThan(before)
    })

    it('reports a stale saved configuration only on SDK events that carry optional replay diagnostics', async () => {
        const network = transport()
        const first = await pageLoad(network, {})
        await started(first.replay)
        navigateAway(first.replay)
        advance(2 * 60 * 60_000)
        const second = await pageLoad(network, undefined)
        await vi.waitFor(() => expect(recordingStatus(second.posthog)).toBe('missing_config'))
        const staleConfig = (event: string): unknown => {
            let value: unknown
            const subscription = second.posthog.onEvent(({ properties }) => {
                value = properties.$sdk_debug_replay_stale_config
            })
            second.posthog.capture(event)
            subscription.dispose()
            return value
        }

        expect(staleConfig('ordinary_custom')).toBeUndefined()
        expect(staleConfig('$pageview')).toBe(true)
    })

    it('keeps recording after reset when remote configuration failed on this page', async () => {
        const network = transport()
        const storage = new MemoryStorage()
        const load = async (config: RemoteConfig | undefined) => {
            const replay = sessionRecording()
            const posthog = await createPostHog({
                projectToken: 'ph_test',
                capturePageview: false,
                storage,
                navigator: false,
                fetch: network.fetch,
                ...(config ? { remoteConfig: config } : {}),
                extensions: [replay],
            })
            clients.push(posthog)
            return { posthog, replay }
        }
        const first = await load(remoteConfig({}))
        await started(first.replay)
        await first.posthog.shutdown(0)
        const second = await load(undefined)
        await started(second.replay)

        second.posthog.reset()
        second.replay.stopSessionRecording()
        second.replay.startSessionRecording()
        await started(second.replay)
        interact()
        await second.replay.flush?.()

        const sessions = new Set(snapshotEvents(network).map((event) => event.properties.$session_id))
        expect(sessions.has(second.posthog.session!.sessionId)).toBe(true)
    })

    it.each(['1', '0'])(
        'applies a fresh sample rate of %s to a recording started from the saved configuration',
        async (sampleRate) => {
            const network = transport()
            const first = await pageLoad(network, { sampleRate: '1' })
            await started(first.replay)
            navigateAway(first.replay)

            let respond!: (response: Response) => void
            const fresh = new Promise<Response>((resolve) => {
                respond = resolve
            })
            const second = await pageLoad(
                {
                    ...network,
                    fetch: (input, init) => (String(input).includes('/array/') ? fresh : network.fetch(input, init)),
                },
                undefined
            )
            await started(second.replay)
            respond(new Response(JSON.stringify(remoteConfig({ sampleRate })), { status: 200 }))
            await vi.waitFor(() =>
                expect(second.posthog.kv.get('$session_recording_remote_config')).toMatchObject({
                    sampleRate: Number(sampleRate),
                })
            )
            await started(second.replay)
            await second.replay.flush?.()
            network.snapshots.length = 0

            interact()
            await second.replay.flush?.()

            expect(network.snapshots.length > 0).toBe(sampleRate === '1')
        }
    )

    it('extends the session with replay interactions', async () => {
        const { replay, posthog } = await setup()
        await started(replay)
        const firstSession = posthog.session!.sessionId

        for (let minute = 0; minute < 4; minute++) {
            advance(20 * 60_000)
            interact()
        }

        expect(posthog.session!.sessionId).toBe(firstSession)
    })

    it.each(['capture', 'mutation'])(
        'holds a delayed %s after reset without marking the previous identity idle',
        async (wake) => {
            const { replay, posthog, transport: network } = await setup()
            await started(replay)
            interact()
            await replay.flush?.()
            posthog.reset()
            network.snapshots.length = 0
            if (wake === 'mutation') await goIdle()
            else {
                advance(6 * 60_000)
                posthog.capture('after_reset')
            }
            await replay.flush?.()
            expect(snapshotEvents(network)).toHaveLength(0)
            interact()
            await replay.flush?.()
            expect(snapshotEvents(network).map((event) => event.properties.$session_id)).toEqual([
                posthog.session!.sessionId,
            ])
        }
    )

    it('holds the rotated epoch and pins sessionIdle to the old session when an active tab wakes to an external capture after idle timeout', async () => {
        const { replay, posthog, transport: network } = await setup()
        await started(replay)
        const firstSession = posthog.session!.sessionId

        // Become active so _isIdle === false
        interact()
        await replay.flush?.()
        network.snapshots.length = 0

        // Tab sleeps past both the recording idle threshold (5m) and session idle timeout (30m),
        // then wakes to an external analytics capture rather than an rrweb event.
        advance(35 * 60_000)
        posthog.capture('background_wake')
        await replay.flush?.()

        const rotatedSession = posthog.session!.sessionId
        expect(rotatedSession).not.toBe(firstSession)

        const shipped = snapshotEvents(network)
        const oldSessionEvents = shipped
            .filter((event) => event.properties.$session_id === firstSession)
            .flatMap((event) => event.properties.$snapshot_data as Array<{ type: number; data?: { tag?: string } }>)
        expect(oldSessionEvents.some((event) => event.data?.tag === 'sessionIdle')).toBe(true)
        expect(oldSessionEvents.some((event) => event.data?.tag === '$session_ending')).toBe(true)

        // The rotation-born epoch must stay held (zero billed recordings) until user interaction.
        const newSessionSnapshotsBeforeInteract = shipped.filter(
            (event) => event.properties.$session_id === rotatedSession
        )
        expect(newSessionSnapshotsBeforeInteract).toHaveLength(0)

        // User interacts: hold releases and the new session ships with its linking markers
        // and exactly one FullSnapshot (no duplicate restart).
        interact()
        await replay.flush?.()
        const newSessionEvents = snapshotEvents(network)
            .filter((event) => event.properties.$session_id === rotatedSession)
            .flatMap((event) => event.properties.$snapshot_data as Array<{ type: number; data?: { tag?: string } }>)
        expect(newSessionEvents.filter((event) => event.type === 2)).toHaveLength(1)
        expect(newSessionEvents.some((event) => event.data?.tag === '$session_id_change')).toBe(true)
        expect(newSessionEvents.some((event) => event.data?.tag === '$session_starting')).toBe(true)
    })

    it('lets an application onNewSession stop listener registered after start block recording on a second active rotation', async () => {
        const { replay, posthog, transport: network } = await setup()
        await started(replay)

        // Application registers an onNewSession policy AFTER replay started and BEFORE the first rotation
        let rotations = 0
        posthog.onNewSession(() => {
            rotations += 1
            if (rotations === 2) {
                replay.stopSessionRecording()
            }
        })

        // First active rotation completes; recorder re-registers onNewSession behind the app listener
        interact()
        posthog.reset()
        posthog.capture('first_rotation')
        interact()
        await replay.flush?.()
        network.snapshots.length = 0

        // Second active rotation (not idle-on-wake): app listener must run before replay restarts
        posthog.reset()
        posthog.capture('second_rotation_blocked')
        await replay.flush?.()

        const blockedSession = posthog.session!.sessionId
        expect(rotations).toBe(2)
        expect(replay.sessionRecordingStarted()).toBe(false)
        expect(snapshotEvents(network).filter((event) => event.properties.$session_id === blockedSession)).toHaveLength(
            0
        )
    })

    it('reports the rotation hold even during the first snapshot', async () => {
        let onSnapshot: (() => void) | undefined
        const { replay, posthog } = await setup(
            {},
            {
                maskTextFn: (text) => {
                    onSnapshot?.()
                    return text
                },
            }
        )
        await started(replay)
        const masked = document.createElement('div')
        masked.className = 'ph-mask'
        masked.textContent = 'private'
        document.body.appendChild(masked)
        let reason: unknown
        const sub = posthog.onEvent(({ event, properties }) => {
            if (event === '$pageview') reason = properties.$sdk_debug_replay_flush_hold_reason
        })
        onSnapshot = () => {
            onSnapshot = undefined
            posthog.capture('$pageview')
        }
        advance(31 * 60_000)
        posthog.capture('rotate')
        sub.dispose()
        expect(reason).toBe('no_interaction_since_session_rotated')
    })

    it.each([false, true])('recovers once after overflow (idle: %s)', async (idleBeforeRelease) => {
        const { replay, posthog, transport: network } = await setup()
        await started(replay)
        interact()
        await replay.flush?.()
        network.snapshots.length = 0

        // Generate incompressible text so the rotated epoch's compressed FullSnapshot exceeds MAX_SNAPSHOT_BYTES (~943KB)
        let seed = 0x12345678
        const chars = new Array<string>(1_200_000)
        for (let i = 0; i < chars.length; i++) {
            seed = (seed * 1664525 + 1013904223) >>> 0
            chars[i] = String.fromCharCode(33 + (seed % 94))
        }
        const huge = document.createElement('div')
        huge.textContent = chars.join('')
        document.body.appendChild(huge)

        advance(31 * 60_000)
        posthog.capture('idle_rotation_overflow')
        await replay.flush?.()

        const rotatedSession = posthog.session!.sessionId
        expect(snapshotEvents(network).filter((event) => event.properties.$session_id === rotatedSession)).toHaveLength(
            0
        )
        let holdReason: unknown
        const sub = posthog.onEvent(({ properties }) => {
            holdReason = properties.$sdk_debug_replay_flush_hold_reason
        })
        posthog.capture('$pageview')
        sub.dispose()
        expect(holdReason).toBe('no_interaction_since_session_rotated')

        // Shrink the DOM so the recovery FullSnapshot fits, then interact to release the hold
        if (idleBeforeRelease) await goIdle()
        huge.textContent = 'recovered-after-overflow'
        interact()
        await replay.flush?.()

        const rotatedEvents = snapshotEvents(network)
            .filter((event) => event.properties.$session_id === rotatedSession)
            .flatMap((event) => event.properties.$snapshot_data as Array<{ type: number }>)
        const fullSnapshots = rotatedEvents.filter((event) => event.type === 2)
        // Initial oversized FullSnapshot was dropped on overflow; release took a fresh small recovery FullSnapshot
        expect(fullSnapshots).toHaveLength(1)
        expect(JSON.stringify(fullSnapshots[0]).length).toBeLessThan(10_000)
    })
})
