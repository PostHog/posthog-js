/// <reference lib="dom" />

import '../../helpers/native-gzip-polyfill'

const compressionControl = vi.hoisted(() => ({
    gate: undefined as Promise<void> | undefined,
    release: undefined as (() => void) | undefined,
    pending: new Set<Promise<unknown>>(),
}))
vi.mock('@posthog/core', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@posthog/core')>()
    return {
        ...actual,
        gzipCompress: (...args: Parameters<typeof actual.gzipCompress>) => {
            const gate = compressionControl.gate
            const pending = (async () => {
                if (gate) await gate
                return actual.gzipCompress(...args)
            })()
            compressionControl.pending.add(pending)
            void pending.then(
                () => compressionControl.pending.delete(pending),
                () => compressionControl.pending.delete(pending)
            )
            return pending
        },
    }
})

import { waitFor } from '@testing-library/dom'
import { createPosthogInstance } from '../../helpers/posthog-instance'
import { PostHog } from '../../../posthog-core'
import { uuidv7 } from '@posthog/browser-common/utils/uuidv7'
import { assignableWindow } from '../../../utils/globals'
import { EventType, IncrementalSource } from '@posthog/browser-common/replay/rrweb-types'
import { LazyLoadedSessionRecording } from '../../../extensions/replay/external/lazy-loaded-session-recorder'
import { FULL_SNAPSHOT_EVENT_TYPE, META_EVENT_TYPE } from '@posthog/browser-common/replay/sessionrecording-utils'

const mouse = () => ({
    type: EventType.IncrementalSnapshot,
    data: { source: IncrementalSource.MouseInteraction },
    timestamp: Date.now(),
})
const mutation = () => ({
    type: EventType.IncrementalSnapshot,
    data: { source: IncrementalSource.Mutation, texts: ['x'.repeat(64)], attributes: [], removes: [], adds: [] },
    timestamp: Date.now(),
})

describe('real-core reset rotation', () => {
    let _emit: any
    let recordCalls = 0
    let onRrwebStop: () => void = () => {}
    let rrwebCalls: string[] = []
    let rrwebEmits: any[] = []
    let rrwebRecording = false
    let captured: { event: string; properties: any }[] = []
    const instances = new Set<PostHog>()
    const recorders = new Set<LazyLoadedSessionRecording>()
    let previousExtensions: typeof assignableWindow.__PosthogExtensions__
    const holdCompression = () => {
        compressionControl.gate = new Promise<void>((resolve) => {
            compressionControl.release = resolve
        })
    }
    beforeEach(() => {
        previousExtensions = assignableWindow.__PosthogExtensions__
        instances.clear()
        recorders.clear()
        _emit = undefined
    })
    afterEach(async () => {
        try {
            await drain()
        } finally {
            for (const instance of instances) {
                instance.sessionRecording?.dispose({ discardBufferedEvents: true })
                instance.sessionManager?.destroy()
                await instance.shutdown()
            }
            assignableWindow.__PosthogExtensions__ = previousExtensions
            vi.restoreAllMocks()
            _emit = undefined
        }
    })

    const installFakeRRweb = (): void => {
        recordCalls = 0
        onRrwebStop = () => {}
        rrwebCalls = []
        rrwebEmits = []
        rrwebRecording = false
        holdCompression()
        assignableWindow.__PosthogExtensions__ = {}
        assignableWindow.__PosthogExtensions__.rrwebPlugins = { getRecordConsolePlugin: vi.fn() } as any
        assignableWindow.__PosthogExtensions__.loadExternalDependency = vi.fn((_ph: any, _path: any, cb: any) => {
            assignableWindow.__PosthogExtensions__!.rrweb = {
                record: vi.fn(({ emit }: any) => {
                    recordCalls++
                    rrwebCalls.push('record')
                    rrwebEmits.push(emit)
                    rrwebRecording = true
                    _emit = emit
                    emit({
                        type: EventType.Meta,
                        data: { href: `https://x.com/gen-${recordCalls}` },
                        timestamp: Date.now(),
                    })
                    emit({ type: EventType.FullSnapshot, data: {}, timestamp: Date.now() })
                    return () => {
                        rrwebCalls.push('stop')
                        rrwebRecording = false
                        onRrwebStop()
                    }
                }),
                version: 'fake',
                wasMaxDepthReached: vi.fn(() => false),
                resetMaxDepthState: vi.fn(),
                getLastSnapshotCost: vi.fn(() => null),
                getMutationCost: vi.fn(() => ({ slowestBatchMs: 0 })),
                getDeferredStylesheetStats: vi.fn(() => ({
                    deferredCount: 0,
                    failedCount: 0,
                    abandonedCount: 0,
                    totalMs: 0,
                    slowestSliceMs: 0,
                })),
                getDiscardedDurationSamples: vi.fn(() => 0),
                resetSnapshotCostState: vi.fn(),
            } as any
            const record = assignableWindow.__PosthogExtensions__!.rrweb!.record as any
            record.takeFullSnapshot = vi.fn(() => {
                _emit({ type: EventType.FullSnapshot, data: {}, timestamp: Date.now() })
            })
            record.addCustomEvent = vi.fn((tag: string, payload: any) => {
                _emit({ type: EventType.Custom, data: { tag, payload }, timestamp: Date.now() })
            })
            assignableWindow.__PosthogExtensions__!.initSessionRecording = (ph: any, visible: any) => {
                instances.add(ph)
                const recorder = new LazyLoadedSessionRecording(ph, visible)
                recorders.add(recorder)
                return recorder
            }
            cb()
        })
    }

    const drain = async (): Promise<void> => {
        compressionControl.release?.()
        compressionControl.release = undefined
        compressionControl.gate = undefined
        for (let pass = 0; pass < 20; pass++) {
            await Promise.all([
                ...compressionControl.pending,
                ...[...recorders].map((recorder) => recorder['_compressionQueue']),
            ])
            if (
                compressionControl.pending.size === 0 &&
                [...recorders].every((recorder) => recorder['_queuedCompressionEvents'] === 0)
            )
                return
        }
        throw new Error('compression queue did not settle')
    }

    it('attributes post-rotation snapshots to the new session across a real reset() + identify()', async () => {
        captured = []
        installFakeRRweb()

        const posthog: PostHog = await createPosthogInstance(
            uuidv7(),
            {
                disable_session_recording: false,
                advanced_disable_flags: true,
                session_recording: { compress_events: true },
                before_send: (cr: any) => {
                    if (cr) {
                        captured.push({ event: cr.event, properties: cr.properties })
                    }
                    return null
                },
            },
            { sessionRecording: { endpoint: '/s/' } } as any
        )

        await waitFor(() => expect(_emit).toBeDefined())
        const firstSessionId = posthog.get_session_id()

        _emit(mouse())
        _emit(mutation())
        await drain()
        holdCompression()
        const rotatedAt = Date.now() + 1
        vi.spyOn(Date, 'now').mockReturnValue(rotatedAt)
        posthog.reset()
        posthog.identify('user-after-logout')

        _emit(mouse())
        _emit(mutation())

        await drain()
        ;(posthog.sessionRecording as any)['_lazyLoadedSessionRecording']['_flushBuffer']()
        await drain()

        const secondSessionId = posthog.get_session_id()
        expect(secondSessionId).not.toBe(firstSessionId)

        const rows = captured
            .filter((c) => c.event === '$snapshot')
            .flatMap((c) =>
                c.properties.$snapshot_data.map((e: any) => ({
                    type: e.type,
                    tag: e.data?.tag,
                    sessionId: c.properties.$session_id,
                    post: e.timestamp >= rotatedAt,
                }))
            )
        expect(rows.length).toBeGreaterThan(0)

        expect(rows.filter((r) => r.post && r.sessionId === firstSessionId)).toEqual([])
        expect(rows.filter((r) => r.tag === '$session_id_change').map((r) => r.sessionId)).toEqual([secondSessionId])
        expect(rows.some((r) => r.type === FULL_SNAPSHOT_EVENT_TYPE && r.post && r.sessionId === secondSessionId)).toBe(
            true
        )
        expect(rows.some((r) => r.type === META_EVENT_TYPE && r.post && r.sessionId === secondSessionId)).toBe(true)
        expect(recordCalls).toBe(2)
    })

    it.each([
        ['recording is running', false],
        ['a deferred stop is in flight', true],
    ])('ships the pre-reset tail under the pre-reset distinct_id when %s', async (_, stopBeforeReset) => {
        captured = []
        installFakeRRweb()

        const posthog: PostHog = await createPosthogInstance(
            uuidv7(),
            {
                disable_session_recording: false,
                advanced_disable_flags: true,
                session_recording: { compress_events: true },
                before_send: (cr: any) => {
                    if (cr) {
                        captured.push({ event: cr.event, properties: cr.properties })
                    }
                    return null
                },
            },
            { sessionRecording: { endpoint: '/s/' } } as any
        )

        await waitFor(() => expect(_emit).toBeDefined())
        const firstSessionId = posthog.get_session_id()
        const firstDistinctId = posthog.get_distinct_id()

        _emit(mouse())
        _emit(mutation())

        if (stopBeforeReset) {
            posthog.stopSessionRecording()
            expect(
                (posthog.sessionRecording as any)['_lazyLoadedSessionRecording']['_isStoppingAfterCompression']
            ).toBe(true)
        }
        posthog.reset()
        posthog.identify('user-after-logout')

        _emit(mouse())
        _emit(mutation())

        await drain()
        ;(posthog.sessionRecording as any)['_lazyLoadedSessionRecording']['_flushBuffer']()
        await drain()

        const snapshots = captured.filter((c) => c.event === '$snapshot')
        const oldSession = snapshots.filter((c) => c.properties.$session_id === firstSessionId)
        expect(oldSession.length).toBeGreaterThan(0)
        expect(oldSession.map((c) => c.properties.distinct_id)).toEqual(oldSession.map(() => firstDistinctId))
        expect(snapshots.filter((c) => c.properties.$session_id === posthog.get_session_id()).length).toBeGreaterThan(0)
        expect(
            snapshots
                .filter((c) => c.properties.$session_id === posthog.get_session_id())
                .map((c) => c.properties.distinct_id)
        ).toEqual(
            snapshots
                .filter((c) => c.properties.$session_id === posthog.get_session_id())
                .map(() => 'user-after-logout')
        )
    })

    it('uploads nothing at reset after an opt-out', async () => {
        captured = []
        installFakeRRweb()

        const posthog: PostHog = await createPosthogInstance(
            uuidv7(),
            {
                disable_session_recording: false,
                advanced_disable_flags: true,
                opt_out_capturing_persistence_type: 'localStorage',
                session_recording: { compress_events: true },
                before_send: (cr: any) => {
                    if (cr) {
                        captured.push({ event: cr.event, properties: cr.properties })
                    }
                    return null
                },
            },
            { sessionRecording: { endpoint: '/s/' } } as any
        )

        await waitFor(() => expect(_emit).toBeDefined())

        _emit(mouse())
        _emit(mutation())

        posthog.opt_out_capturing()
        const uploadsAtOptOut = captured.filter((c) => c.event === '$snapshot').length

        posthog.reset()
        posthog.identify('user-after-logout')

        await drain()

        expect(captured.filter((c) => c.event === '$snapshot').length).toBe(uploadsAtOptOut)
    })

    it('ships zero recordings across a rotation with a busy queue when there is no interaction', async () => {
        captured = []
        installFakeRRweb()

        const posthog: PostHog = await createPosthogInstance(
            uuidv7(),
            {
                disable_session_recording: false,
                advanced_disable_flags: true,
                session_recording: { compress_events: true },
                before_send: (cr: any) => {
                    if (cr) {
                        captured.push({ event: cr.event, properties: cr.properties })
                    }
                    return null
                },
            },
            { sessionRecording: { endpoint: '/s/' } } as any
        )

        await waitFor(() => expect(_emit).toBeDefined())

        _emit(mutation())
        _emit(mutation())

        posthog.reset()

        _emit(mutation())
        _emit(mutation())

        await drain()
        ;(posthog.sessionRecording as any)['_lazyLoadedSessionRecording']['_flushBuffer']()
        await drain()

        expect(captured.filter((c) => c.event === '$snapshot')).toEqual([])
    })

    it('attributes the restart snapshot to the new session when reset follows an idle wake with compression in flight', async () => {
        captured = []
        installFakeRRweb()

        const posthog: PostHog = await createPosthogInstance(
            uuidv7(),
            {
                disable_session_recording: false,
                advanced_disable_flags: true,
                session_recording: { compress_events: true },
                before_send: (cr: any) => {
                    if (cr) {
                        captured.push({ event: cr.event, properties: cr.properties })
                    }
                    return null
                },
            },
            { sessionRecording: { endpoint: '/s/' } } as any
        )

        await waitFor(() => expect(_emit).toBeDefined())
        const firstSessionId = posthog.get_session_id()

        _emit(mouse())
        _emit(mutation())
        await drain()
        holdCompression()

        // idle: a non-interactive event dated past the idle threshold, then a wake
        const idleAt = Date.now() + 6 * 60 * 1000
        _emit({ ...mutation(), timestamp: idleAt })
        _emit({ ...mouse(), timestamp: idleAt + 1000 })

        // compression in flight at the rotation instant
        _emit({ ...mutation(), timestamp: idleAt + 1100 })

        posthog.reset()
        posthog.identify('user-after-logout')

        _emit({ ...mouse(), timestamp: idleAt + 1200 })
        _emit({ ...mutation(), timestamp: idleAt + 1300 })

        await drain()
        ;(posthog.sessionRecording as any)['_lazyLoadedSessionRecording']['_flushBuffer']()
        await drain()

        const secondSessionId = posthog.get_session_id()
        expect(secondSessionId).not.toBe(firstSessionId)

        const rows = captured
            .filter((c) => c.event === '$snapshot')
            .flatMap((c) =>
                c.properties.$snapshot_data.map((e: any) => ({
                    type: e.type,
                    tag: e.data?.tag,
                    href: e.data?.href,
                    sessionId: c.properties.$session_id,
                }))
            )
        expect(rows.length).toBeGreaterThan(0)

        expect(recordCalls).toBe(2)
        // the restart pair belongs to the new session
        expect(rows.filter((r) => r.href === 'https://x.com/gen-2').map((r) => r.sessionId)).toEqual([secondSessionId])
        expect(rows.filter((r) => r.tag === '$session_id_change').map((r) => r.sessionId)).toEqual([secondSessionId])
        expect(rows.some((r) => r.type === FULL_SNAPSHOT_EVENT_TYPE && r.sessionId === secondSessionId)).toBe(true)
        // the idle machinery really engaged
        expect(rows.some((r) => r.tag === 'sessionIdle')).toBe(true)
        expect(rows.some((r) => r.tag === 'sessionNoLongerIdle')).toBe(true)
    })

    it('attributes correctly when the compression queue never empties across the rotation', async () => {
        captured = []
        installFakeRRweb()

        const posthog: PostHog = await createPosthogInstance(
            uuidv7(),
            {
                disable_session_recording: false,
                advanced_disable_flags: true,
                session_recording: { compress_events: true },
                before_send: (cr: any) => {
                    if (cr) {
                        captured.push({ event: cr.event, properties: cr.properties })
                    }
                    return null
                },
            },
            { sessionRecording: { endpoint: '/s/' } } as any
        )

        await waitFor(() => expect(_emit).toBeDefined())
        const firstSessionId = posthog.get_session_id()
        const lazyRecorder = (posthog.sessionRecording as any)['_lazyLoadedSessionRecording']

        const base = Date.now()
        const boundary = base + 60
        let queueEmptied = false
        for (let i = 0; i < 16; i++) {
            _emit({ ...mutation(), timestamp: base + i * 10 })
            if (i % 3 === 0) {
                _emit({ ...mouse(), timestamp: base + i * 10 + 1 })
            }
            if (i === 5) {
                posthog.reset()
                posthog.identify('user-after-logout')
            }
            if (i > 0 && lazyRecorder['_queuedCompressionEvents'] === 0) {
                queueEmptied = true
            }
            await Promise.resolve()
        }
        expect(queueEmptied).toBe(false)

        await drain()
        ;(posthog.sessionRecording as any)['_lazyLoadedSessionRecording']['_flushBuffer']()
        await drain()

        const secondSessionId = posthog.get_session_id()
        expect(secondSessionId).not.toBe(firstSessionId)

        const rows = captured
            .filter((c) => c.event === '$snapshot')
            .flatMap((c) =>
                c.properties.$snapshot_data.map((e: any) => ({
                    type: e.type,
                    tag: e.data?.tag,
                    href: e.data?.href,
                    timestamp: e.timestamp,
                    sessionId: c.properties.$session_id,
                }))
            )
        expect(rows.length).toBeGreaterThan(0)

        const misattributed = rows.filter(
            (r) => r.timestamp >= boundary && r.tag !== '$session_id_change' && r.sessionId === firstSessionId
        )
        expect(misattributed).toEqual([])
        expect(rows.filter((r) => r.tag === '$session_id_change').map((r) => r.sessionId)).toEqual([secondSessionId])
        expect(rows.filter((r) => r.href === 'https://x.com/gen-2').map((r) => r.sessionId)).toEqual([secondSessionId])
    })
    describe('held data saved across a stop and start in the same session', () => {
        const marker = (text: string) => ({
            type: EventType.IncrementalSnapshot,
            data: { source: IncrementalSource.Mutation, texts: [text], attributes: [], removes: [], adds: [] },
            timestamp: Date.now(),
        })
        const shippedSnapshotText = (): string =>
            captured
                .filter((c) => c.event === '$snapshot')
                .map((c) => JSON.stringify(c.properties.$snapshot_data))
                .join()

        const setup = async (config: Record<string, any> = {}): Promise<PostHog> => {
            captured = []
            installFakeRRweb()
            const posthog: PostHog = await createPosthogInstance(
                uuidv7(),
                {
                    disable_session_recording: false,
                    advanced_disable_flags: true,
                    session_recording: { compress_events: false },
                    before_send: (cr: any) => {
                        if (cr) {
                            captured.push({ event: cr.event, properties: cr.properties })
                        }
                        return null
                    },
                    ...config,
                },
                { sessionRecording: { endpoint: '/s/' } } as any
            )
            await waitFor(() => expect(_emit).toBeDefined())
            return posthog
        }

        const interactAndFlush = async (posthog: PostHog): Promise<void> => {
            _emit(mouse())
            await drain()
            ;(posthog.sessionRecording as any)['_lazyLoadedSessionRecording']['_flushBuffer']()
            await drain()
        }

        it('ships the held data from before the restart once the visitor interacts', async () => {
            const posthog = await setup()
            _emit(marker('before-restart'))

            posthog.stopSessionRecording()
            posthog.startSessionRecording()
            await interactAndFlush(posthog)

            expect(shippedSnapshotText()).toContain('before-restart')
        })

        it('discards the held data when the visitor opts out while recording is stopped', async () => {
            const posthog = await setup()
            _emit(marker('before-opt-out'))

            posthog.stopSessionRecording()
            posthog.opt_out_capturing()
            posthog.opt_in_capturing({ captureEventName: false })
            posthog.startSessionRecording()
            await interactAndFlush(posthog)

            expect(shippedSnapshotText()).not.toContain('before-opt-out')
        })

        it('discards the held data when masking gets stricter while recording is stopped', async () => {
            const posthog = await setup()
            _emit(marker('recorded-unmasked'))

            posthog.stopSessionRecording()
            posthog.set_config({ session_recording: { compress_events: false, maskAllInputs: true } })
            posthog.startSessionRecording()
            await interactAndFlush(posthog)

            expect(shippedSnapshotText()).not.toContain('recorded-unmasked')
        })

        it('discards the held data when another identified user signs in while recording is stopped', async () => {
            const posthog = await setup()
            posthog.identify('user-a')
            _emit(marker('user-a-page'))

            posthog.stopSessionRecording()
            posthog.identify('user-b')
            posthog.startSessionRecording()
            await interactAndFlush(posthog)

            expect(shippedSnapshotText()).not.toContain('user-a-page')
        })

        it('discards the held data when a custom masking function changes while recording is stopped', async () => {
            const posthog = await setup({
                session_recording: { compress_events: false, maskTextFn: (text: string) => text },
            })
            _emit(marker('recorded-with-old-mask-fn'))

            posthog.stopSessionRecording()
            posthog.set_config({ session_recording: { compress_events: false, maskTextFn: () => '***' } })
            posthog.startSessionRecording()
            await interactAndFlush(posthog)

            expect(shippedSnapshotText()).not.toContain('recorded-with-old-mask-fn')
        })

        it('discards the held data when another identified user signs in while a stop is still compressing', async () => {
            const posthog = await setup({ session_recording: { compress_events: true } })
            posthog.identify('user-a')
            await drain()
            holdCompression()
            const userAEventTimestamp = Date.now() - 12_345
            _emit({ ...marker('user-a-compressing'), timestamp: userAEventTimestamp })

            posthog.stopSessionRecording()
            expect(
                (posthog.sessionRecording as any)['_lazyLoadedSessionRecording']['_isStoppingAfterCompression']
            ).toBe(true)
            posthog.identify('user-b')
            posthog.startSessionRecording()
            await interactAndFlush(posthog)

            const shippedTimestamps = captured
                .filter((c) => c.event === '$snapshot')
                .flatMap((c) => c.properties.$snapshot_data.map((e: any) => e.timestamp))
            expect(shippedTimestamps.length).toBeGreaterThan(0)
            expect(shippedTimestamps).not.toContain(userAEventTimestamp)
        })

        it('discards the held data when the user switches before the app stops recording', async () => {
            const posthog = await setup()
            posthog.identify('user-a')
            _emit(marker('user-a-before-switch'))

            posthog.identify('user-b')
            posthog.stopSessionRecording()
            posthog.startSessionRecording()
            await interactAndFlush(posthog)

            expect(shippedSnapshotText()).not.toContain('user-a-before-switch')
        })

        it('discards the held data when masking gets stricter before the app stops recording', async () => {
            const posthog = await setup()
            _emit(marker('unmasked-before-change'))

            posthog.set_config({ session_recording: { compress_events: false, maskAllInputs: true } })
            posthog.stopSessionRecording()
            posthog.startSessionRecording()
            await interactAndFlush(posthog)

            expect(shippedSnapshotText()).not.toContain('unmasked-before-change')
        })

        it('discards the held data when a masking option object is edited in place while stopped', async () => {
            const maskInputOptions: Record<string, boolean> = { email: false }
            const posthog = await setup({ session_recording: { compress_events: false, maskInputOptions } })
            _emit(marker('email-unmasked'))

            posthog.stopSessionRecording()
            maskInputOptions.email = true
            posthog.startSessionRecording()
            await interactAndFlush(posthog)

            expect(shippedSnapshotText()).not.toContain('email-unmasked')
        })

        it('discards the held data when a regular expression masking rule changes while stopped', async () => {
            const posthog = await setup({ session_recording: { compress_events: false, blockClass: /^private$/ } })
            _emit(marker('recorded-with-old-regex'))

            posthog.stopSessionRecording()
            posthog.set_config({ session_recording: { compress_events: false, blockClass: /private|secret/ } })
            posthog.startSessionRecording()
            await interactAndFlush(posthog)

            expect(shippedSnapshotText()).not.toContain('recorded-with-old-regex')
        })

        it('discards the held data when a regular expression rule replaces the same text as a class name', async () => {
            const posthog = await setup({ session_recording: { compress_events: false, blockClass: '/private/' } })
            _emit(marker('recorded-with-literal-class'))

            posthog.stopSessionRecording()
            posthog.set_config({ session_recording: { compress_events: false, blockClass: /private/ } })
            posthog.startSessionRecording()
            await interactAndFlush(posthog)

            expect(shippedSnapshotText()).not.toContain('recorded-with-literal-class')
        })

        it('discards the held data when a network redaction function is added while stopped', async () => {
            const posthog = await setup()
            _emit(marker('recorded-before-network-redaction'))

            posthog.stopSessionRecording()
            posthog.set_config({
                session_recording: { compress_events: false, maskCapturedNetworkRequestFn: (request: any) => request },
            })
            posthog.startSessionRecording()
            await interactAndFlush(posthog)

            expect(shippedSnapshotText()).not.toContain('recorded-before-network-redaction')
        })

        it('discards the held data when an anonymous visitor signs in and then switches user while stopped', async () => {
            const posthog = await setup()
            _emit(marker('anonymous-then-switched'))

            posthog.stopSessionRecording()
            posthog.identify('user-a')
            posthog.identify('user-b')
            posthog.startSessionRecording()
            await interactAndFlush(posthog)

            expect(shippedSnapshotText()).not.toContain('anonymous-then-switched')
        })

        it.each([
            [
                'a canvas region masking function is added',
                {
                    session_recording: {
                        compress_events: false,
                        canvasCapture: { maskRegionsFn: () => [] },
                    },
                },
            ],
            [
                'canvas recording is turned on',
                { session_recording: { compress_events: false, captureCanvas: { recordCanvas: true } } },
            ],
            ['URL hashes stop being captured', { disable_capture_url_hashes: true }],
            ['personal data in URLs gets masked', { mask_personal_data_properties: true }],
            ['custom personal data URL params get masked', { custom_personal_data_properties: ['account'] }],
        ])('discards the held data when %s while stopped', async (_label, change) => {
            const posthog = await setup()
            _emit(marker('recorded-before-privacy-change'))

            posthog.stopSessionRecording()
            posthog.set_config(change as any)
            posthog.startSessionRecording()
            await interactAndFlush(posthog)

            expect(shippedSnapshotText()).not.toContain('recorded-before-privacy-change')
        })

        it('discards the held data when the core cannot report an opt-out to the recorder', async () => {
            const posthog = await setup()
            _emit(marker('before-opt-out-on-old-core'))

            // cores released before this recorder have no way to tell it about an opt-out
            const wrapper = posthog.sessionRecording as any
            wrapper.discardHeldDataOnStop = undefined
            posthog.stopSessionRecording()
            wrapper.discardHeldDataOnStop = () => {}
            posthog.opt_out_capturing()
            delete wrapper.discardHeldDataOnStop
            posthog.opt_in_capturing({ captureEventName: false })
            posthog.startSessionRecording()
            await interactAndFlush(posthog)

            expect(shippedSnapshotText()).not.toContain('before-opt-out-on-old-core')
        })

        it('binds held data to the user who signed in after recording started', async () => {
            const posthog = await setup()
            const lazy = (posthog.sessionRecording as any)['_lazyLoadedSessionRecording']
            posthog.identify('user-a')
            _emit(marker('user-a-signed-in-mid-epoch'))

            posthog.stopSessionRecording()
            // a distinct_id change that skips the core's discard, e.g. from an older core
            vi.spyOn(lazy, 'discardHeldDataOnStop').mockImplementation(() => {})
            posthog.identify('user-b')
            posthog.startSessionRecording()
            await interactAndFlush(posthog)

            expect(shippedSnapshotText()).not.toContain('user-a-signed-in-mid-epoch')
        })

        it('keeps the masking rrweb started with when a running recorder is started again', async () => {
            const posthog = await setup()
            const lazy = (posthog.sessionRecording as any)['_lazyLoadedSessionRecording']
            lazy['_clearBuffer']()

            posthog.set_config({ session_recording: { compress_events: false, maskAllInputs: true } })
            lazy.start()
            _emit(marker('recorded-with-old-rrweb-masking'))
            posthog.stopSessionRecording()
            posthog.startSessionRecording()
            await interactAndFlush(posthog)

            expect(shippedSnapshotText()).not.toContain('recorded-with-old-rrweb-masking')
        })

        it('keeps the held data when an anonymous visitor signs in while recording is stopped', async () => {
            const posthog = await setup()
            _emit(marker('anonymous-page'))

            posthog.stopSessionRecording()
            posthog.identify('signed-in-user')
            posthog.startSessionRecording()
            await interactAndFlush(posthog)

            expect(shippedSnapshotText()).toContain('anonymous-page')
        })
    })

    describe('several instances on one page', () => {
        const SAMPLED_OUT = { sampleRate: '0.00' }
        let warn: ReturnType<typeof vi.spyOn>
        beforeEach(() => {
            warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        })
        const createRecordingInstance = (
            remoteRecordingConfig: Record<string, any> = {},
            snapshots?: any[]
        ): Promise<PostHog> =>
            createPosthogInstance(
                uuidv7(),
                {
                    disable_session_recording: false,
                    advanced_disable_flags: true,
                    session_recording: { compress_events: false },
                    before_send: (cr: any) => {
                        if (cr?.event === '$snapshot') {
                            snapshots?.push(...cr.properties.$snapshot_data)
                        }
                        return null
                    },
                },
                { sessionRecording: { endpoint: '/s/', ...remoteRecordingConfig } } as any
            )
        const lazyRecorderOf = (posthog: PostHog): any =>
            (posthog.sessionRecording as any)['_lazyLoadedSessionRecording']
        const rrwebOwner = (): unknown => assignableWindow.__PosthogExtensions__!.rrweb!.recorderOwner
        // the second instance starts last
        const createTwoInstances = async ({
            secondRemoteRecordingConfig = {},
            snapshotsBy,
        }: {
            secondRemoteRecordingConfig?: Record<string, any>
            snapshotsBy?: { first: any[]; second: any[] }
        } = {}): Promise<{ first: PostHog; second: PostHog }> => {
            installFakeRRweb()
            const first = await createRecordingInstance({}, snapshotsBy?.first)
            await waitFor(() => expect(_emit).toBeDefined())
            const second = await createRecordingInstance(secondRemoteRecordingConfig, snapshotsBy?.second)
            await waitFor(() => expect(lazyRecorderOf(second)).toBeDefined())
            return { first, second }
        }
        const marker = (text: string) => ({
            type: EventType.IncrementalSnapshot,
            data: { source: IncrementalSource.Mutation, texts: [text], attributes: [], removes: [], adds: [] },
            timestamp: Date.now(),
        })
        const startNewSession = (posthog: PostHog): void => {
            posthog.sessionManager?.resetSessionId()
            posthog.sessionManager?.checkAndGetSessionAndWindowId()
        }

        it('records the page only into the instance that started last', async () => {
            const snapshotsBy = { first: [] as any[], second: [] as any[] }
            const { first, second } = await createTwoInstances({ snapshotsBy })
            const [emitToFirst, emitToSecond] = rrwebEmits
            await drain()
            snapshotsBy.first.length = 0

            emitToSecond(mouse())
            emitToSecond(marker('typed-into-the-page'))
            // the first recorder's observers are gone; an event that still reached it must not ship
            emitToFirst(marker('late-event-of-the-stopped-recorder'))
            lazyRecorderOf(first)['_flushBuffer']()
            lazyRecorderOf(second)['_flushBuffer']()
            await drain()

            // the first recorder had stopped before the second one called record()
            expect(rrwebCalls).toEqual(['record', 'stop', 'record'])
            expect(rrwebOwner()).toBe(lazyRecorderOf(second))
            expect(first.sessionRecordingStarted()).toBe(false)
            expect(second.sessionRecordingStarted()).toBe(true)
            expect(JSON.stringify(snapshotsBy.second)).toContain('typed-into-the-page')
            expect(snapshotsBy.first).toEqual([])
            expect(first.sessionRecording?.sdkDebugProperties).toMatchObject({
                $recording_status: 'disabled',
                $sdk_debug_replay_rrweb_owned_by_other_instance: true,
            })
        })

        it('gives the page to an instance that is waiting for a trigger', async () => {
            const { first, second } = await createTwoInstances({
                secondRemoteRecordingConfig: { ...SAMPLED_OUT, eventTriggers: ['not-sent-yet'] },
            })

            expect(second.sessionRecording?.status).toBe('buffering')
            expect(second.sessionRecordingStarted()).toBe(true)
            expect(first.sessionRecordingStarted()).toBe(false)
        })

        it('gives the page back to the first instance when its next session starts', async () => {
            const { first, second } = await createTwoInstances()

            startNewSession(first)

            expect(rrwebCalls).toEqual(['record', 'stop', 'record', 'stop', 'record'])
            expect(rrwebOwner()).toBe(lazyRecorderOf(first))
            expect(first.sessionRecordingStarted()).toBe(true)
            expect(second.sessionRecordingStarted()).toBe(false)
        })

        it('checks again on each new session of an instance that was refused on the one before', async () => {
            const { first, second } = await createTwoInstances()
            // this session of the first instance sends nothing, as a sampled-out one does
            const sendsNothing = vi.spyOn(lazyRecorderOf(first), 'status', 'get').mockReturnValue('disabled')
            startNewSession(first)
            expect(first.sessionRecordingStarted()).toBe(false)
            expect(second.sessionRecordingStarted()).toBe(true)

            sendsNothing.mockRestore()
            startNewSession(first)

            expect(first.sessionRecordingStarted()).toBe(true)
            expect(second.sessionRecordingStarted()).toBe(false)
        })

        it('leaves the page with the recording instance when the one that starts is sampled out', async () => {
            const { first, second } = await createTwoInstances({ secondRemoteRecordingConfig: SAMPLED_OUT })

            expect(rrwebCalls).toEqual(['record'])
            expect(first.sessionRecordingStarted()).toBe(true)
            expect(second.sessionRecordingStarted()).toBe(false)
            expect(warn).toHaveBeenCalledWith(expect.stringContaining('sends no recording for this session'))
            expect(second.sessionRecording?.sdkDebugProperties).toMatchObject({
                $recording_status: 'disabled',
                $sdk_debug_replay_rrweb_owned_by_other_instance: true,
            })
            expect(second.sessionRecording?.sdkDebugProperties.$sdk_debug_replay_flush_hold_reason).toBeUndefined()
        })

        it('checks again on the next session of an instance that was refused when it first started', async () => {
            const { first, second } = await createTwoInstances({ secondRemoteRecordingConfig: SAMPLED_OUT })
            expect(second.sessionRecordingStarted()).toBe(false)

            // the next session of the second instance may send
            vi.spyOn(lazyRecorderOf(second), 'status', 'get').mockReturnValue('active')
            startNewSession(second)

            expect(second.sessionRecordingStarted()).toBe(true)
            expect(first.sessionRecordingStarted()).toBe(false)
        })

        it('does not start an instance that is stopped while the other recorder stops for it', async () => {
            const { first, second } = await createTwoInstances()
            onRrwebStop = () => {
                onRrwebStop = () => {}
                // a host callback that rrweb runs during the teardown of the second recorder
                first.stopSessionRecording()
            }

            first.startSessionRecording()

            expect(rrwebCalls).toEqual(['record', 'stop', 'record', 'stop'])
            expect(first.sessionRecordingStarted()).toBe(false)
            expect(second.sessionRecordingStarted()).toBe(false)
        })

        it('does not start an instance whose visitor opts out while the other recorder stops for it', async () => {
            const { first, second } = await createTwoInstances()
            onRrwebStop = () => {
                onRrwebStop = () => {}
                first.opt_out_capturing()
            }

            first.startSessionRecording()

            expect(rrwebCalls).toEqual(['record', 'stop', 'record', 'stop'])
            expect(first.sessionRecordingStarted()).toBe(false)
            expect(second.sessionRecordingStarted()).toBe(false)
        })

        it('starts with the masking that was set while the other recorder stopped for it', async () => {
            const { first } = await createTwoInstances()
            onRrwebStop = () => {
                onRrwebStop = () => {}
                first.set_config({ session_recording: { compress_events: false, maskAllInputs: false } })
            }

            first.startSessionRecording()

            const record = assignableWindow.__PosthogExtensions__!.rrweb!.record as any
            expect(rrwebCalls).toEqual(['record', 'stop', 'record', 'stop', 'record'])
            expect(record.mock.calls[2][0].maskAllInputs).toBe(false)
        })

        it('starts one recorder for an instance that is started again while the other recorder stops for it', async () => {
            const { first, second } = await createTwoInstances()
            onRrwebStop = () => {
                onRrwebStop = () => {}
                first.startSessionRecording()
            }

            first.startSessionRecording()

            expect(rrwebCalls).toEqual(['record', 'stop', 'record', 'stop', 'record'])
            expect(rrwebOwner()).toBe(lazyRecorderOf(first))
            expect(first.sessionRecordingStarted()).toBe(true)
            expect(second.sessionRecordingStarted()).toBe(false)
            // the nested start was not refused, which would have removed what the outer start set up
            expect(warn).not.toHaveBeenCalled()
        })

        it('leaves the page with the recording instance when the visitor opted out of the one that starts', async () => {
            const { first, second } = await createTwoInstances()
            second.opt_out_capturing()
            startNewSession(first)
            expect(rrwebOwner()).toBe(lazyRecorderOf(first))

            lazyRecorderOf(second).start()

            expect(warn).toHaveBeenCalledWith(expect.stringContaining('while the visitor is opted out'))
            expect(rrwebOwner()).toBe(lazyRecorderOf(first))
            expect(first.sessionRecordingStarted()).toBe(true)
            expect(second.sessionRecordingStarted()).toBe(false)
        })

        it('starts the recorder of a single instance whose session is sampled out', async () => {
            installFakeRRweb()
            const posthog = await createRecordingInstance(SAMPLED_OUT)
            await waitFor(() => expect(_emit).toBeDefined())

            expect(posthog.sessionRecording?.status).toBe('disabled')
            expect(rrwebCalls).toEqual(['record'])
            expect(posthog.sessionRecordingStarted()).toBe(true)
        })

        it('leaves the page with a recording instance whose recorder fails to stop', async () => {
            installFakeRRweb()
            const first = await createRecordingInstance()
            await waitFor(() => expect(_emit).toBeDefined())
            onRrwebStop = () => {
                throw new Error('teardown did not finish')
            }
            const second = await createRecordingInstance()
            await waitFor(() => expect(lazyRecorderOf(second)).toBeDefined())

            expect(second.sessionRecordingStarted()).toBe(false)
            expect(recordCalls).toBe(1)
            expect(rrwebOwner()).toBe(lazyRecorderOf(first))
            expect(warn).toHaveBeenCalledWith(expect.stringContaining('that instance could not stop its recorder'))

            // the instance that keeps the page can still record it
            first.startSessionRecording()

            expect(first.sessionRecordingStarted()).toBe(true)
            expect(second.sessionRecordingStarted()).toBe(false)
        })

        it('does not interrupt a recording instance that is restarting its recorder', async () => {
            const { first, second } = await createTwoInstances()
            let secondStartedDuringRestart: boolean | undefined
            let ownerDuringRestart: unknown
            onRrwebStop = () => {
                onRrwebStop = () => {}
                // a host callback that rrweb runs during the teardown
                first.startSessionRecording()
                secondStartedDuringRestart = first.sessionRecordingStarted()
                ownerDuringRestart = rrwebOwner()
            }

            startNewSession(second)

            expect(secondStartedDuringRestart).toBe(false)
            expect(ownerDuringRestart).toBe(lazyRecorderOf(second))
            expect(rrwebOwner()).toBe(lazyRecorderOf(second))
            expect(second.sessionRecordingStarted()).toBe(true)
            expect(first.sessionRecordingStarted()).toBe(false)
        })

        it('does not move the page between two started instances without a new start check', async () => {
            const { first, second } = await createTwoInstances()
            // rrweb's own flag: a stop clears it, and a recorder that finds it cleared restarts itself
            const record = assignableWindow.__PosthogExtensions__!.rrweb!.record as any
            record.isRecording = () => rrwebRecording
            record.addCustomEvent = vi.fn(() => {
                if (!rrwebRecording) {
                    throw new Error('please add custom event after start recording')
                }
            })
            vi.useFakeTimers()
            try {
                for (let minute = 0; minute < 30; minute++) {
                    // each one makes both recorders try an rrweb method, which is what schedules a restart check
                    document.dispatchEvent(new Event('visibilitychange'))
                    window.dispatchEvent(new Event('online'))
                    first.capture('$pageview')
                    second.capture('$pageview')
                    vi.advanceTimersByTime(60_000)
                }
            } finally {
                vi.useRealTimers()
            }

            expect(record.addCustomEvent).toHaveBeenCalled()
            expect(rrwebCalls).toEqual(['record', 'stop', 'record'])
            expect(rrwebOwner()).toBe(lazyRecorderOf(second))
            expect(first.sessionRecordingStarted()).toBe(false)
        })

        it('keeps the recording instance when the recorder bundle is evaluated again', async () => {
            const owner = {}
            assignableWindow.__PosthogExtensions__ = { rrweb: { recorderOwner: owner } as any }
            vi.resetModules()
            await import('../../../entrypoints/posthog-recorder')

            expect(assignableWindow.__PosthogExtensions__.rrweb?.recorderOwner).toBe(owner)
        })

        it('does not buffer events that reach it after another recorder claimed rrweb', async () => {
            installFakeRRweb()
            const shipped: any[] = []
            const posthog = await createPosthogInstance(
                uuidv7(),
                {
                    disable_session_recording: false,
                    advanced_disable_flags: true,
                    session_recording: { compress_events: false },
                    before_send: (cr: any) => {
                        if (cr?.event === '$snapshot') {
                            shipped.push(...cr.properties.$snapshot_data)
                        }
                        return null
                    },
                },
                { sessionRecording: { endpoint: '/s/' } } as any
            )
            await waitFor(() => expect(_emit).toBeDefined())
            _emit(mouse())

            // another recorder takes rrweb while this one is still receiving its observers' events
            assignableWindow.__PosthogExtensions__!.rrweb!.recorderOwner = {}
            _emit({
                type: EventType.IncrementalSnapshot,
                data: { source: IncrementalSource.Input, text: 'unowned-input', isChecked: false, id: 1 },
                timestamp: Date.now(),
            })
            ;(posthog.sessionRecording as any)['_lazyLoadedSessionRecording']['_flushBuffer']()
            await drain()

            expect(JSON.stringify(shipped)).not.toContain('unowned-input')
        })
    })
})
