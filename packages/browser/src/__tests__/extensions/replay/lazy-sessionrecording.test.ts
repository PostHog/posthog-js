/// <reference lib="dom" />
import type { Mock as VitestMock, SpyInstance as VitestSpyInstance } from 'vitest'

import '@testing-library/jest-dom'
import { gunzipSync } from 'zlib'
import { isUndefined } from '@posthog/core'

import { PostHogPersistence } from '../../../posthog-persistence'
import {
    CONSOLE_LOG_RECORDING_ENABLED_SERVER_SIDE,
    SESSION_ID,
    SESSION_RECORDING_ENABLED_SERVER_SIDE,
    SESSION_RECORDING_IS_SAMPLED,
    SESSION_RECORDING_OVERRIDE_SAMPLING,
    SESSION_RECORDING_REMOTE_CONFIG,
    SESSION_RECORDING_SAMPLE_RATE,
    SESSION_RECORDING_TRIGGER_V2_GROUP_SAMPLING_PREFIX,
    SESSION_RECORDING_URL_TRIGGER_ACTIVATED_SESSION,
    SDK_DEBUG_REPLAY_PENDING_TRIGGER_CONDITIONS,
    SDK_DEBUG_REPLAY_STALE_CONFIG,
} from '../../../constants'
import { SessionIdManager } from '../../../sessionid'
import { resetSessionStorageSupported } from '../../../storage'
import { createMockPostHog, createMockConfig } from '../../helpers/posthog-instance'
import {
    FULL_SNAPSHOT_EVENT_TYPE,
    INCREMENTAL_SNAPSHOT_EVENT_TYPE,
    META_EVENT_TYPE,
} from '@posthog/browser-common/replay/sessionrecording-utils'
import { PostHog } from '../../../posthog-core'
import {
    CapturedNetworkRequest,
    FlagsResponse,
    NetworkRecordOptions,
    PerformanceCaptureConfig,
    PostHogConfig,
    Property,
    RemoteConfig,
    RemoteConfigResult,
    SessionIdChangedCallback,
    SessionRecordingOptions,
} from '../../../types'
import { uuidv7 } from '@posthog/browser-common/utils/uuidv7'
import { window } from '@posthog/browser-common/utils/globals'
import { assignableWindow } from '../../../utils/globals'
import { RequestRouter } from '../../../utils/request-router'
import {
    type customEvent,
    EventType,
    type eventWithTime,
    type fullSnapshotEvent,
    type incrementalData,
    type incrementalSnapshotEvent,
    IncrementalSource,
    type metaEvent,
    type pluginEvent,
} from '@posthog/browser-common/replay/rrweb-types'
import { ConsentManager } from '../../../consent'
import { SimpleEventEmitter } from '@posthog/browser-common/utils/simple-event-emitter'
import type { Mock } from 'vitest'
import { SessionRecording } from '../../../extensions/replay/session-recording'
import {
    LazyLoadedSessionRecording,
    RECORDING_IDLE_THRESHOLD_MS,
    RECORDING_BUFFER_TIMEOUT,
    RECORDING_MAX_EVENT_SIZE,
    RECORDING_REMOTE_CONFIG_TTL_MS,
    PENDING_BUFFER_STORAGE_SUFFIX,
    SEVEN_MEGABYTES,
} from '../../../extensions/replay/external/lazy-loaded-session-recorder'

// Type and source defined here designate a non-user-generated recording event

vi.mock('../../../config', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../config')>()
    return {
        ...actual,
        default: { ...actual.default, LIB_VERSION: '0.0.1', LIB_NAME: 'web' },
        LIB_VERSION: '0.0.1',
        LIB_NAME: 'web',
    }
})

const { mockRemoteConfigLoad } = vi.hoisted(() => ({ mockRemoteConfigLoad: vi.fn() }))
vi.mock('../../../remote-config', () => ({
    RemoteConfigLoader: vi.fn().mockImplementation(() => ({
        load: mockRemoteConfigLoad,
    })),
}))

const EMPTY_BUFFER = {
    data: [],
    sizes: [],
    sessionId: null,
    size: 0,
    windowId: null,
}

const createMetaSnapshot = (event = {}): metaEvent =>
    ({
        type: META_EVENT_TYPE,
        data: {
            href: 'https://has-to-be-present-or-invalid.com',
        },
        ...event,
    }) as metaEvent

const createStyleSnapshot = (event = {}): incrementalSnapshotEvent =>
    ({
        type: INCREMENTAL_SNAPSHOT_EVENT_TYPE,
        data: {
            source: IncrementalSource.StyleDeclaration,
        },
        ...event,
    }) as incrementalSnapshotEvent

function createFullSnapshot(
    event: { timestamp: number } & Record<string, unknown>
): fullSnapshotEvent & { timestamp: number }
function createFullSnapshot(event?: Record<string, unknown>): fullSnapshotEvent
function createFullSnapshot(event: Record<string, unknown> = {}): fullSnapshotEvent {
    return {
        type: FULL_SNAPSHOT_EVENT_TYPE,
        data: {},
        ...event,
    } as fullSnapshotEvent
}

const createIncrementalSnapshot = (event = {}): incrementalSnapshotEvent => ({
    type: INCREMENTAL_SNAPSHOT_EVENT_TYPE,
    data: {
        source: 1,
    } as Partial<incrementalData> as incrementalData,
    ...event,
})

const createIncrementalMouseEvent = () => {
    return createIncrementalSnapshot({
        data: {
            source: 2,
            positions: [
                {
                    id: 1,
                    x: 100,
                    y: 200,
                    timeOffset: 100,
                },
            ],
        },
    })
}

const createIncrementalMutationEvent = (mutations?: { texts: any[] }) => {
    const mutationData = {
        texts: mutations?.texts || [],
        attributes: [],
        removes: [],
        adds: [],
        isAttachIframe: true,
    }
    return createIncrementalSnapshot({
        data: {
            source: 0,
            ...mutationData,
        },
    })
}

const createIncrementalStyleSheetEvent = (mutations?: { adds: any[] }) => {
    return createIncrementalSnapshot({
        data: {
            // doesn't need to be a valid style sheet event
            source: 8,
            id: 1,
            styleId: 1,
            removes: [],
            adds: mutations.adds || [],
            replace: 'something',
            replaceSync: 'something',
        },
    })
}

const createCustomSnapshot = (
    event = {},
    payload = {},
    tag: string = 'custom'
): customEvent & { timestamp: number } => ({
    type: EventType.Custom,
    timestamp: Date.now(),
    data: {
        tag: tag,
        payload: {
            ...payload,
        },
    },
    ...event,
})

const createPluginSnapshot = (event = {}): pluginEvent => ({
    type: EventType.Plugin,
    data: {
        plugin: 'plugin',
        payload: {},
    },
    ...event,
})

function makeFlagsResponse(partialResponse: Partial<FlagsResponse>): RemoteConfigResult {
    return { ok: true, config: partialResponse as unknown as RemoteConfig }
}

const originalLocation = window!.location

function fakeNavigateTo(href: string) {
    delete (window as any).location
    // @ts-expect-error this is a test, it's safe to write to location like this
    window!.location = { href } as Location
}

describe('Lazy SessionRecording', () => {
    const _addCustomEvent = vi.fn()
    const loadScriptMock = vi.fn()
    let _emit: any
    let posthog: PostHog
    let sessionRecording: SessionRecording
    let sessionId: string
    let sessionManager: SessionIdManager
    let config: PostHogConfig
    let sessionIdGeneratorMock: Mock
    let windowIdGeneratorMock: Mock
    let onFeatureFlagsCallback: ((flags: string[], variants: Record<string, string | boolean>) => void) | null
    let removePageviewCaptureHookMock: Mock

    // staging for tests that are not about hold semantics: drop the fresh-start interaction hold
    function releaseInteractionHold(): void {
        sessionRecording['_lazyLoadedSessionRecording']['_setFlushHold'](undefined)
    }
    let simpleEventEmitter: SimpleEventEmitter

    // real rrweb delivers addCustomEvent back through emit, so the mark reaches the recorder as it does in production
    function addActivityMark(event: { timestamp?: number }): eventWithTime {
        const payload = { reason: 'voice_turn' }
        const marker = {
            type: EventType.Custom,
            timestamp: event.timestamp ?? Date.now(),
            data: { tag: '$user_activity', payload },
        } as eventWithTime
        _addCustomEvent.mockImplementationOnce(() => sessionRecording.onRRwebEmit(marker))
        sessionRecording.tryAddCustomEvent('$user_activity', payload)
        return marker
    }

    const mockVisibilityHistory = (...states: Array<'hidden' | 'visible'>): { mockRestore: () => void } => {
        const hadOwnProperty = Object.prototype.hasOwnProperty.call(window!.performance, 'getEntriesByType')
        const originalDescriptor = Object.getOwnPropertyDescriptor(window!.performance, 'getEntriesByType')
        Object.defineProperty(window!.performance, 'getEntriesByType', {
            configurable: true,
            value: vi.fn((entryType: string) =>
                entryType === 'visibility-state' ? states.map((name) => ({ name }) as PerformanceEntry) : []
            ),
        })

        return {
            mockRestore: () => {
                if (hadOwnProperty && originalDescriptor) {
                    Object.defineProperty(window!.performance, 'getEntriesByType', originalDescriptor)
                } else {
                    delete (window!.performance as Partial<Performance>).getEntriesByType
                }
            },
        }
    }

    const addRRwebToWindow = (selectMaskingSupport?: boolean) => {
        assignableWindow.__PosthogExtensions__.rrweb = {
            record: vi.fn(({ emit }) => {
                _emit = emit
                return () => {}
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
            getObserverInitFailures: vi.fn(() => undefined),
            resetSnapshotCostState: vi.fn(),
        }
        assignableWindow.__PosthogExtensions__.rrweb.record.supportsSelectMasking = selectMaskingSupport
        assignableWindow.__PosthogExtensions__.rrweb.record.takeFullSnapshot = vi.fn(() => {
            // we pretend to be rrweb and call emit
            _emit(createFullSnapshot())
        })
        assignableWindow.__PosthogExtensions__.rrweb.record.addCustomEvent = _addCustomEvent
        assignableWindow.__PosthogExtensions__.rrweb.record.mirror = {
            getId: (node) => (!node || !document.contains(node) ? -1 : node.nodeName === 'LINK' ? -2 : 1),
            getNode: () => null,
        }

        assignableWindow.__PosthogExtensions__.rrwebPlugins = {
            getRecordConsolePlugin: vi.fn(),
        }

        assignableWindow.__PosthogExtensions__.initSessionRecording = (_ph, documentWasEverVisible) => {
            return new LazyLoadedSessionRecording(posthog, documentWasEverVisible)
        }
        assignableWindow.__PosthogExtensions__.initSessionRecording.supportsSelectMasking = true
    }

    beforeEach(() => {
        mockRemoteConfigLoad.mockClear()
        removePageviewCaptureHookMock = vi.fn()
        sessionId = 'sessionId' + uuidv7()

        config = createMockConfig({
            api_host: 'https://test.com',
            disable_session_recording: false,
            enable_recording_console_log: false,
            autocapture: false, // Assert that session recording works even if `autocapture = false`
            session_recording: {
                maskAllInputs: false,
                // not the default but makes for easier test assertions
                compress_events: false,
            },
            persistence: 'memory',
        })

        assignableWindow.__PosthogExtensions__ = {
            rrweb: undefined,
            rrwebPlugins: {
                getRecordConsolePlugin: undefined,
                getRecordNetworkPlugin: undefined,
            },
        }

        sessionIdGeneratorMock = vi.fn().mockImplementation(() => sessionId)
        windowIdGeneratorMock = vi.fn().mockImplementation(() => 'windowId')

        const postHogPersistence = new PostHogPersistence(config)
        postHogPersistence.clear()

        sessionManager = new SessionIdManager(
            createMockPostHog({ config, persistence: postHogPersistence, register: vi.fn() }),
            sessionIdGeneratorMock,
            windowIdGeneratorMock
        )

        simpleEventEmitter = new SimpleEventEmitter()
        // TODO we really need to make this a real posthog instance :cry:
        posthog = {
            get_property: (property_key: string): Property | undefined => {
                return postHogPersistence?.props[property_key]
            },
            config: config,
            capture: vi.fn(),
            persistence: postHogPersistence,
            onFeatureFlags: (
                cb: (flags: string[], variants: Record<string, string | boolean>) => void
            ): (() => void) => {
                onFeatureFlagsCallback = cb
                return () => {}
            },
            sessionManager: sessionManager,
            requestRouter: new RequestRouter({ config } as any),
            consent: {
                isOptedOut(): boolean {
                    return false
                },
            } as unknown as ConsentManager,
            has_opted_out_capturing(): boolean {
                return this.consent.isOptedOut()
            },
            register_for_session() {},
            get sessionRecording() {
                return sessionRecording
            },
            _internalEventEmitter: simpleEventEmitter,
            on: vi.fn().mockImplementation((event, cb) => {
                const unsubscribe = simpleEventEmitter.on(event, cb)
                return removePageviewCaptureHookMock.mockImplementation(unsubscribe)
            }),
        } as Partial<PostHog> as PostHog

        loadScriptMock.mockImplementation((_ph, _path, callback) => {
            addRRwebToWindow()
            callback()
        })

        assignableWindow.__PosthogExtensions__.loadExternalDependency = loadScriptMock

        // defaults
        posthog.persistence?.register({
            [SESSION_RECORDING_ENABLED_SERVER_SIDE]: true,
            [CONSOLE_LOG_RECORDING_ENABLED_SERVER_SIDE]: false,
            [SESSION_RECORDING_IS_SAMPLED]: undefined,
        })

        sessionRecording = new SessionRecording(posthog)
    })

    afterEach(() => {
        sessionRecording.stopRecording()
        // @ts-expect-error this is a test, it's safe to write to location like this
        window!.location = originalLocation
    })

    describe('before remote config', () => {
        it('is disabled without persisted config', () => {
            expect(sessionRecording.status).toBe('disabled')
        })

        it('does not ship a held fresh recording when the document was never visible', () => {
            const visibilityState = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
            const visibilityHistory = mockVisibilityHistory('hidden')
            try {
                sessionRecording = new SessionRecording(posthog)
                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({
                        sessionRecording: {
                            endpoint: '/s/',
                        },
                    })
                )
                sessionRecording.onRRwebEmit(createFullSnapshot({ timestamp: Date.now() }))
                const snapshot = createCustomSnapshot({ timestamp: Date.now() })
                sessionRecording.onRRwebEmit(snapshot)
                ;(posthog.capture as Mock).mockClear()

                sessionRecording['_lazyLoadedSessionRecording']['_onBeforeUnload']()

                expect(posthog.capture).not.toHaveBeenCalledWith('$snapshot', expect.anything(), expect.anything())
            } finally {
                sessionRecording.stopRecording()
                visibilityHistory.mockRestore()
                visibilityState.mockRestore()
            }
        })

        it('ships when the document was visible before session recording was constructed', () => {
            const visibilityState = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
            const visibilityHistory = mockVisibilityHistory('visible', 'hidden')
            try {
                sessionRecording = new SessionRecording(posthog)
                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({
                        sessionRecording: {
                            endpoint: '/s/',
                        },
                    })
                )
                sessionRecording.onRRwebEmit(createFullSnapshot({ timestamp: Date.now() }))
                const snapshot = createCustomSnapshot({ timestamp: Date.now() })
                sessionRecording.onRRwebEmit(snapshot)
                ;(posthog.capture as Mock).mockClear()

                sessionRecording['_lazyLoadedSessionRecording']['_onBeforeUnload']()

                expect(posthog.capture).toHaveBeenCalledWith(
                    '$snapshot',
                    expect.objectContaining({ $snapshot_data: expect.arrayContaining([snapshot]) }),
                    expect.any(Object)
                )
            } finally {
                sessionRecording.stopRecording()
                visibilityHistory.mockRestore()
                visibilityState.mockRestore()
            }
        })

        it('preserves unload shipping when an older core omits visibility history', () => {
            const visibilityState = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
            try {
                loadScriptMock.mockImplementation((_ph, _path, callback) => {
                    addRRwebToWindow()
                    assignableWindow.__PosthogExtensions__.initSessionRecording = (ph) =>
                        new LazyLoadedSessionRecording(ph)
                    callback()
                })
                sessionRecording = new SessionRecording(posthog)
                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({
                        sessionRecording: {
                            endpoint: '/s/',
                        },
                    })
                )
                sessionRecording.onRRwebEmit(createFullSnapshot({ timestamp: Date.now() }))
                const snapshot = createCustomSnapshot({ timestamp: Date.now() })
                sessionRecording.onRRwebEmit(snapshot)
                ;(posthog.capture as Mock).mockClear()

                sessionRecording['_lazyLoadedSessionRecording']['_onBeforeUnload']()

                expect(posthog.capture).toHaveBeenCalledWith(
                    '$snapshot',
                    expect.objectContaining({ $snapshot_data: expect.arrayContaining([snapshot]) }),
                    expect.any(Object)
                )
            } finally {
                sessionRecording.stopRecording()
                visibilityState.mockRestore()
            }
        })

        it('ships when the document becomes visible before the lazy recorder is constructed', () => {
            const visibilityState = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
            const visibilityHistory = mockVisibilityHistory('hidden')
            try {
                sessionRecording = new SessionRecording(posthog)
                visibilityState.mockReturnValue('visible')
                document.dispatchEvent(new Event('visibilitychange'))
                visibilityState.mockReturnValue('hidden')
                document.dispatchEvent(new Event('visibilitychange'))

                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({
                        sessionRecording: {
                            endpoint: '/s/',
                        },
                    })
                )
                sessionRecording.onRRwebEmit(createFullSnapshot({ timestamp: Date.now() }))
                const snapshot = createCustomSnapshot({ timestamp: Date.now() })
                sessionRecording.onRRwebEmit(snapshot)
                ;(posthog.capture as Mock).mockClear()

                sessionRecording['_lazyLoadedSessionRecording']['_onBeforeUnload']()

                expect(posthog.capture).toHaveBeenCalledWith(
                    '$snapshot',
                    expect.objectContaining({ $snapshot_data: expect.arrayContaining([snapshot]) }),
                    expect.any(Object)
                )
            } finally {
                sessionRecording.stopRecording()
                visibilityHistory.mockRestore()
                visibilityState.mockRestore()
            }
        })

        it('ships once a background document becomes visible after the lazy recorder is constructed', () => {
            const visibilityState = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
            const visibilityHistory = mockVisibilityHistory('hidden')
            try {
                sessionRecording = new SessionRecording(posthog)
                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({
                        sessionRecording: {
                            endpoint: '/s/',
                        },
                    })
                )
                sessionRecording.onRRwebEmit(createFullSnapshot({ timestamp: Date.now() }))
                const snapshot = createCustomSnapshot({ timestamp: Date.now() })
                sessionRecording.onRRwebEmit(snapshot)
                ;(posthog.capture as Mock).mockClear()

                visibilityState.mockReturnValue('visible')
                document.dispatchEvent(new Event('visibilitychange'))
                visibilityState.mockReturnValue('hidden')
                document.dispatchEvent(new Event('visibilitychange'))
                sessionRecording['_lazyLoadedSessionRecording']['_onBeforeUnload']()

                expect(posthog.capture).toHaveBeenCalledWith(
                    '$snapshot',
                    expect.objectContaining({ $snapshot_data: expect.arrayContaining([snapshot]) }),
                    expect.any(Object)
                )
            } finally {
                sessionRecording.stopRecording()
                visibilityHistory.mockRestore()
                visibilityState.mockRestore()
            }
        })

        it('does not load script if disable_session_recording passed', () => {
            posthog.config.disable_session_recording = true

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )

            expect(loadScriptMock).not.toHaveBeenCalled()
        })
    })

    describe('after remote cofig', () => {
        beforeEach(() => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )
        })

        describe('isRecordingEnabled', () => {
            it('is enabled if both the server and client config says enabled', () => {
                expect(sessionRecording['_isRecordingEnabled']).toBeTruthy()
            })

            it('is disabled if the server is disabled', () => {
                posthog.persistence?.register({
                    [SESSION_RECORDING_REMOTE_CONFIG]: {
                        enabled: false,
                    },
                })
                expect(sessionRecording['_isRecordingEnabled']).toBe(false)
            })

            it('is disabled if the client config is disabled', () => {
                posthog.config.disable_session_recording = true
                expect(sessionRecording['_isRecordingEnabled']).toBe(false)
            })
        })

        describe('remote config cache invalidation', () => {
            const CONFIG_TTL = RECORDING_REMOTE_CONFIG_TTL_MS

            it.each([
                ['ignores config with stale cache_timestamp (> 1 hour old)', 3_601_000, false],
                ['uses config with fresh cache_timestamp (< 1 hour old)', 3_540_000, true],
                ['uses config with very recent cache_timestamp', 1000, true],
            ] as const)('%s', (_name, ageMs, shouldUseConfig) => {
                const persistedConfig = { enabled: true, endpoint: '/s/', cache_timestamp: Date.now() - ageMs }
                // stop recording so TTL check is active
                sessionRecording.stopRecording()

                posthog.persistence?.register({
                    [SESSION_RECORDING_REMOTE_CONFIG]: persistedConfig,
                })

                const result = sessionRecording['_lazyLoadedSessionRecording']['_remoteConfig']

                if (shouldUseConfig) {
                    expect(result?.enabled).toBe(true)
                } else {
                    expect(result).toBeUndefined()
                }
                expect(posthog.get_property(SESSION_RECORDING_REMOTE_CONFIG)).toEqual(persistedConfig)
            })

            it('treats legacy config without cache_timestamp as fresh', () => {
                sessionRecording.stopRecording()

                posthog.persistence?.register({
                    [SESSION_RECORDING_REMOTE_CONFIG]: { enabled: true, endpoint: '/s/' },
                })

                const result = sessionRecording['_lazyLoadedSessionRecording']['_remoteConfig']
                expect(result?.enabled).toBe(true)
            })

            it('ignores invalid persisted JSON config when checking freshness', () => {
                posthog.persistence?.register({
                    [SESSION_RECORDING_REMOTE_CONFIG]: '{not json',
                })

                expect(sessionRecording['_isRemoteConfigFresh']()).toBe(false)
                expect(posthog.get_property(SESSION_RECORDING_REMOTE_CONFIG)).toBe('{not json')
            })

            it('ignores invalid persisted JSON config when reading remote config', () => {
                posthog.persistence?.register({
                    [SESSION_RECORDING_REMOTE_CONFIG]: '{not json',
                })

                const result = sessionRecording['_lazyLoadedSessionRecording']['_remoteConfig']

                expect(result).toBeUndefined()
                expect(posthog.get_property(SESSION_RECORDING_REMOTE_CONFIG)).toBe('{not json')
            })

            it('trusts stale config once recording has started (long-lived SPA)', () => {
                expect(sessionRecording['_lazyLoadedSessionRecording'].isStarted).toBe(true)

                // simulate time passing and config becoming stale
                posthog.persistence?.register({
                    [SESSION_RECORDING_REMOTE_CONFIG]: {
                        enabled: true,
                        endpoint: '/s/',
                        cache_timestamp: Date.now() - CONFIG_TTL - 1000,
                    },
                })

                // should still return config because recording has started
                const config = sessionRecording['_lazyLoadedSessionRecording']['_remoteConfig']
                expect(config?.enabled).toBe(true)
            })
        })

        describe('isConsoleLogCaptureEnabled', () => {
            it.each([
                ['enabled when both enabled', true, true, true],
                ['uses client side setting when set to false', true, false, false],
                ['uses client side setting when set to true', false, true, true],
                ['disabled when both disabled', false, false, false],
                ['uses client side setting (disabled) if server side setting is not set', undefined, false, false],
                ['uses client side setting (enabled) if server side setting is not set', undefined, true, true],
                ['is disabled when nothing is set', undefined, undefined, false],
                ['uses server side setting (disabled) if client side setting is not set', false, undefined, false],
                ['uses server side setting (enabled) if client side setting is not set', true, undefined, true],
            ])(
                '%s',
                (
                    _name: string,
                    serverSide: boolean | undefined,
                    clientSide: boolean | undefined,
                    expected: boolean
                ) => {
                    posthog.persistence?.register({
                        [SESSION_RECORDING_REMOTE_CONFIG]: { enabled: true, consoleLogRecordingEnabled: serverSide },
                    })
                    posthog.config.enable_recording_console_log = clientSide
                    expect(sessionRecording['_lazyLoadedSessionRecording']['_isConsoleLogCaptureEnabled']).toBe(
                        expected
                    )
                }
            )
        })

        describe('is canvas enabled', () => {
            it.each([
                ['enabled when both enabled', true, true, true],
                ['uses client side setting when set to false', true, false, false],
                ['uses client side setting when set to true', false, true, true],
                ['disabled when both disabled', false, false, false],
                ['uses client side setting (disabled) if server side setting is not set', undefined, false, false],
                ['uses client side setting (enabled) if server side setting is not set', undefined, true, true],
                ['is disabled when nothing is set', undefined, undefined, false],
                ['uses server side setting (disabled) if client side setting is not set', false, undefined, false],
                ['uses server side setting (enabled) if client side setting is not set', true, undefined, true],
            ])(
                '%s',
                (
                    _name: string,
                    serverSide: boolean | undefined,
                    clientSide: boolean | undefined,
                    expected: boolean
                ) => {
                    posthog.persistence?.register({
                        [SESSION_RECORDING_REMOTE_CONFIG]: {
                            cache_timestamp: Date.now(),
                            canvasRecording: { enabled: serverSide, fps: 4, quality: '0.1' },
                        },
                    })
                    posthog.config.session_recording.captureCanvas = { recordCanvas: clientSide }
                    expect(sessionRecording['_lazyLoadedSessionRecording']['_canvasRecording']).toMatchObject({
                        enabled: expected,
                        fps: 4,
                        quality: 0.1,
                    })
                }
            )

            it.each([
                ['max fps and quality', 12, '1.0', 12, 1],
                ['min fps and quality', 0, '0.0', 0, 0],
                ['mid fps and quality', 6, '0.5', 6, 0.5],
                ['null fps and quality', null, null, 4, 0.4],
                ['undefined fps and quality', undefined, undefined, 4, 0.4],
                ['string fps and quality', '12', '1.0', 4, 1],
                ['over max fps and quality', 15, '1.5', 12, 1],
            ])(
                '%s',
                (
                    _name: string,
                    fps: number | string | null | undefined,
                    quality: string | null | undefined,
                    expectedFps: number,
                    expectedQuality: number
                ) => {
                    posthog.persistence?.register({
                        [SESSION_RECORDING_REMOTE_CONFIG]: {
                            cache_timestamp: Date.now(),
                            canvasRecording: { enabled: true, fps, quality },
                        },
                    })

                    expect(sessionRecording['_lazyLoadedSessionRecording']['_canvasRecording']).toMatchObject({
                        enabled: true,
                        fps: expectedFps,
                        quality: expectedQuality,
                    })
                }
            )
        })

        describe('network timing capture config', () => {
            it.each([
                ['enabled when both enabled', true, true, true],
                // returns undefined when nothing is enabled
                ['uses client side setting when set to false - even if remotely enabled', true, false, undefined],
                ['uses client side setting when set to true', false, true, true],
                // returns undefined when nothing is enabled
                ['disabled when both disabled', false, false, undefined],
                // returns undefined when nothing is enabled
                ['uses client side setting (disabled) if server side setting is not set', undefined, false, undefined],
                ['uses client side setting (enabled) if server side setting is not set', undefined, true, true],
                // returns undefined when nothing is enabled
                ['is disabled when nothing is set', undefined, undefined, undefined],
                // returns undefined when nothing is enabled
                [
                    'can be disabled when client object config only is set',
                    undefined,
                    { network_timing: false },
                    undefined,
                ],
                [
                    'can be disabled when client object config only is disabled - even if remotely enabled',
                    true,
                    { network_timing: false },
                    undefined,
                ],
                ['can be enabled when client object config only is set', undefined, { network_timing: true }, true],
                [
                    'can be disabled when client object config makes no decision',
                    undefined,
                    { network_timing: undefined },
                    undefined,
                ],
                ['uses server side setting (disabled) if client side setting is not set', false, undefined, undefined],
                ['uses server side setting (enabled) if client side setting is not set', true, undefined, true],
                // server side returns an object with network_timing
                [
                    'uses server side object config with network_timing enabled',
                    { network_timing: true },
                    undefined,
                    true,
                ],
                [
                    'uses server side object config with network_timing disabled',
                    { network_timing: false },
                    undefined,
                    undefined,
                ],
                [
                    'does not enable network timing when server returns object with only web_vitals enabled',
                    { web_vitals: true, network_timing: false },
                    undefined,
                    undefined,
                ],
                [
                    'does not enable network timing when server returns object with only web_vitals and no network_timing',
                    { web_vitals: true },
                    undefined,
                    undefined,
                ],
                [
                    'enables network timing when server returns object with both enabled',
                    { web_vitals: true, network_timing: true },
                    undefined,
                    true,
                ],
                ['client side overrides server side object config', { network_timing: true }, false, undefined],
            ])(
                '%s',
                (
                    _name: string,
                    serverSide: boolean | PerformanceCaptureConfig | undefined,
                    clientSide: boolean | PerformanceCaptureConfig | undefined,
                    expected: boolean | undefined
                ) => {
                    posthog.persistence?.register({
                        [SESSION_RECORDING_REMOTE_CONFIG]: {
                            cache_timestamp: Date.now(),
                            networkPayloadCapture: { capturePerformance: serverSide },
                        },
                    })
                    posthog.config.capture_performance = clientSide
                    expect(
                        sessionRecording['_lazyLoadedSessionRecording']['_networkPayloadCapture']?.recordPerformance
                    ).toBe(expected)
                }
            )
        })

        describe('network payload capture config', () => {
            it.each([
                ['uses server side setting if client side setting is not set', true, undefined, true],
                ['uses client side setting when set to true', false, true, true],
                ['uses client side setting when set to false - even if remotely enabled', true, false, false],
                ['is disabled when both disabled', false, false, false],
            ])(
                '%s',
                (
                    _name: string,
                    serverSide: boolean | undefined,
                    clientSide: boolean | undefined,
                    expected: boolean
                ) => {
                    posthog.persistence?.register({
                        [SESSION_RECORDING_REMOTE_CONFIG]: {
                            cache_timestamp: Date.now(),
                            networkPayloadCapture: { recordHeaders: serverSide, recordBody: serverSide },
                        },
                    })
                    posthog.config.session_recording.recordHeaders = clientSide
                    posthog.config.session_recording.recordBody = clientSide
                    posthog.config.capture_performance = { network_timing: true }

                    const networkPayloadCapture =
                        sessionRecording['_lazyLoadedSessionRecording']['_networkPayloadCapture']
                    expect(!!networkPayloadCapture?.recordHeaders).toBe(expected)
                    expect(!!networkPayloadCapture?.recordBody).toBe(expected)
                }
            )

            it('is undefined when the client disables headers, body and timing - even if remotely enabled', () => {
                posthog.persistence?.register({
                    [SESSION_RECORDING_REMOTE_CONFIG]: {
                        cache_timestamp: Date.now(),
                        networkPayloadCapture: { recordHeaders: true, recordBody: true },
                    },
                })
                posthog.config.session_recording.recordHeaders = false
                posthog.config.session_recording.recordBody = false
                posthog.config.capture_performance = { network_timing: false }

                expect(sessionRecording['_lazyLoadedSessionRecording']['_networkPayloadCapture']).toBeUndefined()
            })
        })

        describe('network capture plugin', () => {
            it('is not installed when the client disables headers, body and timing - even if remotely enabled', () => {
                const getRecordNetworkPlugin = vi.fn((options) => ({
                    name: 'network',
                    observer: undefined,
                    options,
                }))
                assignableWindow.__PosthogExtensions__!.rrwebPlugins = {
                    getRecordConsolePlugin: undefined,
                    getRecordNetworkPlugin,
                }
                posthog.persistence?.register({
                    [SESSION_RECORDING_REMOTE_CONFIG]: {
                        cache_timestamp: Date.now(),
                        networkPayloadCapture: { recordHeaders: true, recordBody: true },
                    },
                })
                posthog.config.session_recording.recordHeaders = false
                posthog.config.session_recording.recordBody = false
                posthog.config.capture_performance = false

                const recorder = new LazyLoadedSessionRecording(posthog, true)
                recorder['_forceAllowLocalhostNetworkCapture'] = true
                recorder['_gatherRRWebPlugins']()

                expect(getRecordNetworkPlugin).not.toHaveBeenCalled()
            })

            it.each([undefined, false, true, 'true', 1])(
                'opts in only when the private init flag is true (%s)',
                (flag) => {
                    const getRecordNetworkPlugin = vi.fn((options) => ({
                        name: 'network',
                        observer: undefined,
                        options,
                    }))
                    assignableWindow.__PosthogExtensions__!.rrwebPlugins = {
                        getRecordConsolePlugin: undefined,
                        getRecordNetworkPlugin,
                    }
                    Reflect.set(posthog.config, '__preview_replay_sync_fetch', flag)
                    posthog.config.session_recording.recordBody = true
                    const recorder = new LazyLoadedSessionRecording(posthog, true)
                    recorder['_forceAllowLocalhostNetworkCapture'] = true
                    recorder['_gatherRRWebPlugins']()
                    expect(getRecordNetworkPlugin.mock.calls[0][0].captureFetchSynchronously).toBe(flag === true)
                }
            )

            it.each([undefined, false, true, 'true', 1])(
                'returns fetch responses early only when the private init flag is true (%s)',
                (flag) => {
                    const getRecordNetworkPlugin = vi.fn((options) => ({
                        name: 'network',
                        observer: undefined,
                        options,
                    }))
                    assignableWindow.__PosthogExtensions__!.rrwebPlugins = {
                        getRecordConsolePlugin: undefined,
                        getRecordNetworkPlugin,
                    }
                    Reflect.set(posthog.config, '__preview_replay_early_fetch_response', flag)
                    posthog.config.session_recording.recordBody = true
                    const recorder = new LazyLoadedSessionRecording(posthog, true)
                    recorder['_forceAllowLocalhostNetworkCapture'] = true
                    recorder['_gatherRRWebPlugins']()
                    expect(getRecordNetworkPlugin.mock.calls[0][0].returnFetchResponseEarly).toBe(flag === true)
                }
            )

            it('filters ingestion paths when rewriteRequestPath is configured after the plugin starts', () => {
                const getRecordNetworkPlugin = vi.fn((options: NetworkRecordOptions) => ({
                    name: 'network',
                    observer: undefined,
                    options,
                }))
                assignableWindow.__PosthogExtensions__!.rrwebPlugins = {
                    getRecordConsolePlugin: undefined,
                    getRecordNetworkPlugin,
                }
                posthog.config.session_recording.recordBody = true

                const lazyLoadedSessionRecording = new LazyLoadedSessionRecording(posthog, true)
                lazyLoadedSessionRecording['_forceAllowLocalhostNetworkCapture'] = true
                lazyLoadedSessionRecording['_gatherRRWebPlugins']()

                const networkOptions = getRecordNetworkPlugin.mock.calls[0][0]
                posthog.config.rewriteRequestPath = (url) => {
                    if (url.pathname === '/s/') {
                        url.pathname = '/custom-replay/'
                    }
                    return url
                }
                const rewrittenEndpoint = posthog.requestRouter.endpointFor('api', '/s/')

                expect(
                    networkOptions.maskRequestFn!({
                        name: rewrittenEndpoint,
                    } as CapturedNetworkRequest)
                ).toBeUndefined()
            })
        })

        describe('masking config', () => {
            it.each([
                [
                    'enabled when both enabled',
                    { maskAllInputs: true, maskTextSelector: '*' },
                    { maskAllInputs: true, maskTextSelector: '*' },
                    { maskAllInputs: true, maskTextSelector: '*' },
                ],
                [
                    'disabled when both disabled',
                    { maskAllInputs: false },
                    { maskAllInputs: false },
                    { maskAllInputs: false },
                ],
                ['is undefined when nothing is set', undefined, undefined, undefined],
                [
                    'uses client config when set if server config is not set',
                    undefined,
                    { maskAllInputs: true, maskTextSelector: '#client' },
                    { maskAllInputs: true, maskTextSelector: '#client' },
                ],
                [
                    'uses server config when set if client config is not set',
                    { maskAllInputs: false, maskTextSelector: '#server' },
                    undefined,
                    { maskAllInputs: false, maskTextSelector: '#server' },
                ],
                [
                    'overrides server config with client config if both are set',
                    { maskAllInputs: false, maskTextSelector: '#server' },
                    { maskAllInputs: true, maskTextSelector: '#client' },
                    { maskAllInputs: true, maskTextSelector: '#client' },
                ],
                [
                    'partially overrides server config with client config if both are set',
                    { maskAllInputs: true, maskTextSelector: '*' },
                    { maskAllInputs: false },
                    { maskAllInputs: false, maskTextSelector: '*' },
                ],
                [
                    'mask inputs default is correct if client sets text selector',
                    undefined,
                    { maskTextSelector: '*' },
                    { maskAllInputs: true, maskTextSelector: '*' },
                ],
                [
                    'can set blockSelector to img',
                    undefined,
                    { blockSelector: 'img' },
                    { maskAllInputs: true, maskTextSelector: undefined, blockSelector: 'img' },
                ],
                [
                    'can set blockSelector to some other selector',
                    undefined,
                    { blockSelector: 'div' },
                    { maskAllInputs: true, maskTextSelector: undefined, blockSelector: 'div' },
                ],
                [
                    'uses client maskAllElementAttributes when server does not set it',
                    undefined,
                    { maskAllElementAttributes: true },
                    { maskAllInputs: true, maskAllElementAttributes: true },
                ],
                [
                    'uses server maskAllElementAttributes when client does not set it',
                    { maskAllElementAttributes: true },
                    undefined,
                    { maskAllInputs: true, maskAllElementAttributes: true },
                ],
                [
                    'client maskAllElementAttributes overrides server maskAllElementAttributes',
                    { maskAllElementAttributes: true },
                    { maskAllElementAttributes: false },
                    { maskAllInputs: true, maskAllElementAttributes: false },
                ],
            ])(
                '%s',
                (
                    _name: string,
                    serverConfig:
                        | {
                              maskAllInputs?: boolean
                              maskTextSelector?: string
                              blockSelector?: string
                              maskAllElementAttributes?: boolean
                          }
                        | undefined,
                    clientConfig:
                        | {
                              maskAllInputs?: boolean
                              maskTextSelector?: string
                              blockSelector?: string
                              maskAllElementAttributes?: boolean
                          }
                        | undefined,
                    expected:
                        | {
                              maskAllInputs: boolean
                              maskTextSelector?: string
                              blockSelector?: string
                              maskAllElementAttributes?: boolean
                          }
                        | undefined
                ) => {
                    posthog.persistence?.register({
                        [SESSION_RECORDING_REMOTE_CONFIG]: {
                            cache_timestamp: Date.now(),
                            masking: serverConfig,
                        },
                    })

                    posthog.config.session_recording.maskAllInputs = clientConfig?.maskAllInputs
                    posthog.config.session_recording.maskTextSelector = clientConfig?.maskTextSelector
                    posthog.config.session_recording.blockSelector = clientConfig?.blockSelector
                    posthog.config.session_recording.maskAllElementAttributes = clientConfig?.maskAllElementAttributes

                    expect(sessionRecording['_lazyLoadedSessionRecording']['_masking']).toEqual(expected)
                }
            )
        })

        describe('idle timeouts', () => {
            let startingTimestamp = -1

            function emitInactiveEvent(activityTimestamp: number, expectIdle: boolean | 'unknown' = false) {
                const snapshotEvent: eventWithTime & { event: number } = {
                    event: 123,
                    type: INCREMENTAL_SNAPSHOT_EVENT_TYPE,
                    data: {
                        source: 0,
                        adds: [],
                        attributes: [],
                        removes: [],
                        texts: [],
                    },
                    timestamp: activityTimestamp,
                }
                _emit(snapshotEvent)
                expect(sessionRecording['_lazyLoadedSessionRecording']['_isIdle']).toEqual(expectIdle)
                return snapshotEvent
            }

            function emitActiveEvent(activityTimestamp: number, expectedMatchingActivityTimestamp: boolean = true) {
                const snapshotEvent = {
                    event: 123,
                    type: INCREMENTAL_SNAPSHOT_EVENT_TYPE,
                    data: {
                        source: 1,
                    },
                    timestamp: activityTimestamp,
                }
                _emit(snapshotEvent)
                expect(sessionRecording['_lazyLoadedSessionRecording']['_isIdle']).toEqual(false)
                if (expectedMatchingActivityTimestamp) {
                    expect(sessionRecording['_lazyLoadedSessionRecording']['_lastActivityTimestamp']).toEqual(
                        activityTimestamp
                    )
                }
                return snapshotEvent
            }

            beforeEach(() => {
                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({
                        sessionRecording: {
                            endpoint: '/s/',
                        },
                    })
                )
                sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
                expect(sessionRecording.status).toEqual('active')

                startingTimestamp = sessionRecording['_lazyLoadedSessionRecording']['_lastActivityTimestamp']
                expect(startingTimestamp).toBeGreaterThan(0)

                expect(assignableWindow.__PosthogExtensions__.rrweb.record.takeFullSnapshot).toHaveBeenCalledTimes(0)

                // the buffer starts out empty
                expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer']).toEqual({
                    data: [],
                    sizes: [],
                    sessionId: sessionId,
                    size: 0,
                    windowId: 'windowId',
                })

                // options will have been emitted
                expect(_addCustomEvent).toHaveBeenCalled()
                _addCustomEvent.mockClear()
            })

            afterEach(() => {
                vi.useRealTimers()
            })

            it('starts neither idle nor active', () => {
                expect(sessionRecording['_lazyLoadedSessionRecording']['_isIdle']).toEqual('unknown')
            })

            it('does not emit events until after first active event', () => {
                vi.useFakeTimers().setSystemTime(new Date(startingTimestamp + 100))
                const a = emitInactiveEvent(startingTimestamp + 100, 'unknown')
                const b = emitInactiveEvent(startingTimestamp + 110, 'unknown')
                const c = emitInactiveEvent(startingTimestamp + 120, 'unknown')

                _emit(createFullSnapshot({}), 'unknown')
                expect(sessionRecording['_lazyLoadedSessionRecording']['_isIdle']).toEqual('unknown')
                expect(posthog.capture).not.toHaveBeenCalled()

                const d = emitActiveEvent(startingTimestamp + 200)
                expect(sessionRecording['_lazyLoadedSessionRecording']['_isIdle']).toEqual(false)
                // but all events are buffered
                expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer']).toEqual({
                    data: [a, b, c, createFullSnapshot({}), d],
                    sizes: expect.any(Array),
                    sessionId: sessionId,
                    size: 442,
                    windowId: expect.any(String),
                })
                // the first interaction releases the fresh-start hold; the normal flush
                // cadence then ships everything buffered before it, so the recording is
                // playable from the session's start
                vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)
                expect(posthog.capture).toHaveBeenCalledWith(
                    '$snapshot',
                    expect.objectContaining({
                        $session_id: sessionId,
                        $snapshot_data: [a, b, c, createFullSnapshot({}), d],
                    }),
                    expect.any(Object)
                )
            })

            it('does not emit plugin events when idle', () => {
                const emptyBuffer = {
                    ...EMPTY_BUFFER,
                    sessionId: sessionId,
                    windowId: 'windowId',
                }

                // force idle state
                sessionRecording['_lazyLoadedSessionRecording']['_isIdle'] = true
                // buffer is empty
                expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer']).toEqual(emptyBuffer)

                sessionRecording.onRRwebEmit(createPluginSnapshot({}) as eventWithTime)

                // a plugin event doesn't count as returning from idle
                expect(sessionRecording['_lazyLoadedSessionRecording']['_isIdle']).toEqual(true)
                expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer']).toEqual({
                    ...EMPTY_BUFFER,
                    sessionId: sessionId,
                    windowId: 'windowId',
                })
            })

            it.each([
                [
                    'the session-id callback',
                    (lazy: any) => lazy['_onSessionIdCallback'](sessionId, 'other-window', { noSessionId: false }),
                ],
                ['an rrweb emit', () => sessionRecording.onRRwebEmit(createPluginSnapshot({}) as eventWithTime)],
            ])('a window-only restart from %s does not keep the epoch idle', (_, restart) => {
                const lazy = sessionRecording['_lazyLoadedSessionRecording']
                lazy['_isIdle'] = true
                vi.spyOn(sessionManager, 'checkAndGetSessionAndWindowId').mockReturnValue({
                    ...sessionManager.checkAndGetSessionAndWindowId(true),
                    windowId: 'other-window',
                })

                restart(lazy)

                expect(lazy['_windowId']).toEqual('other-window')
                expect(lazy['_isIdle']).toEqual('unknown')
            })

            it('active incremental events return from idle', () => {
                const emptyBuffer = {
                    ...EMPTY_BUFFER,
                    sessionId: sessionId,
                    windowId: 'windowId',
                }

                // force idle state
                sessionRecording['_lazyLoadedSessionRecording']['_isIdle'] = true
                // buffer is empty
                expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer']).toEqual(emptyBuffer)

                sessionRecording.onRRwebEmit(createIncrementalSnapshot({}) as eventWithTime)

                // an incremental event counts as returning from idle
                expect(sessionRecording['_lazyLoadedSessionRecording']['_isIdle']).toEqual(false)
                // buffer contains event allowed when idle
                expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer']).toEqual({
                    data: [createIncrementalSnapshot({})],
                    sizes: [30],
                    sessionId: sessionId,
                    size: 30,
                    windowId: 'windowId',
                })
            })

            it('a $user_activity marker returns from idle, and other custom events do not', () => {
                const lazy = sessionRecording['_lazyLoadedSessionRecording']
                lazy['_isIdle'] = true

                sessionRecording.onRRwebEmit(createCustomSnapshot({}, {}, 'some-other-tag') as eventWithTime)
                expect(lazy['_isIdle']).toEqual(true)

                const marker = addActivityMark({})

                expect(lazy['_isIdle']).toEqual(false)
                expect(_addCustomEvent).toHaveBeenCalledWith('sessionNoLongerIdle', expect.anything())
                expect(lazy['_buffer'].data).toEqual([marker])
            })

            it('a $user_activity marker that rrweb delivers late still returns from idle after a newer mark', () => {
                const lazy = sessionRecording['_lazyLoadedSessionRecording']
                const delayedPayload = { reason: 'voice_turn' }
                sessionRecording.tryAddCustomEvent('$user_activity', delayedPayload)
                addActivityMark({})
                lazy['_isIdle'] = true

                sessionRecording.onRRwebEmit({
                    type: EventType.Custom,
                    timestamp: Date.now(),
                    data: { tag: '$user_activity', payload: delayedPayload },
                } as eventWithTime)

                expect(lazy['_isIdle']).toEqual(false)
            })

            it('a $user_activity marker this recorder was not handed does not return from idle', () => {
                const lazy = sessionRecording['_lazyLoadedSessionRecording']
                lazy['_isIdle'] = true

                sessionRecording.onRRwebEmit({
                    type: EventType.Custom,
                    timestamp: Date.now(),
                    data: { tag: '$user_activity', payload: undefined },
                } as eventWithTime)
                expect(lazy['_isIdle']).toEqual(true)

                addActivityMark({})
                lazy['_isIdle'] = true

                // what rrweb emits for a marker relayed from a recorded iframe, or added by another instance
                sessionRecording.onRRwebEmit(
                    createCustomSnapshot({}, { reason: 'voice_turn' }, '$user_activity') as eventWithTime
                )
                expect(lazy['_isIdle']).toEqual(true)
            })

            it('drops idle custom events rather than appending to a nearly full buffer', () => {
                const lazy = sessionRecording['_lazyLoadedSessionRecording']
                lazy['_setFlushHold'](undefined)
                const activeEvent = createCustomSnapshot({}, { marker: 'active' })
                sessionRecording.onRRwebEmit(activeEvent)
                expect(lazy['_buffer'].data).toEqual([activeEvent])
                lazy['_isIdle'] = true
                lazy['_buffer'].size = RECORDING_MAX_EVENT_SIZE - 1
                sessionRecording.onRRwebEmit(createCustomSnapshot({}, { marker: 'idle' }))
                expect(lazy['_buffer'].data).toEqual([activeEvent])
                expect(lazy['_buffer'].size).toBe(RECORDING_MAX_EVENT_SIZE - 1)
                expect(lazy['_isIdle']).toBe(true)
                expect(posthog.capture).not.toHaveBeenCalled()
            })

            it('drops full snapshots when idle - so we must make sure not to take them while idle!', () => {
                // force idle state
                sessionRecording['_lazyLoadedSessionRecording']['_isIdle'] = true
                // buffer is empty
                expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer']).toEqual({
                    ...EMPTY_BUFFER,
                    sessionId: sessionId,
                    windowId: 'windowId',
                })

                sessionRecording.onRRwebEmit(createFullSnapshot({}) as eventWithTime)

                expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer']).toEqual({
                    data: [],
                    sizes: [],
                    sessionId: sessionId,
                    size: 0,
                    windowId: 'windowId',
                })
            })

            it('does not emit meta snapshot events when idle - so we must make sure not to take them while idle!', () => {
                // force idle state
                sessionRecording['_lazyLoadedSessionRecording']['_isIdle'] = true
                // buffer is empty
                expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer']).toEqual({
                    ...EMPTY_BUFFER,
                    sessionId: sessionId,
                    windowId: 'windowId',
                })

                sessionRecording.onRRwebEmit(createMetaSnapshot({}) as eventWithTime)

                expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer']).toEqual({
                    data: [],
                    sizes: [],
                    sessionId: sessionId,
                    size: 0,
                    windowId: 'windowId',
                })
            })

            it('does not emit style snapshot events when idle - so we must make sure not to take them while idle!', () => {
                // force idle state
                sessionRecording['_lazyLoadedSessionRecording']['_isIdle'] = true
                // buffer is empty
                expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer']).toEqual({
                    ...EMPTY_BUFFER,
                    sessionId: sessionId,
                    windowId: 'windowId',
                })

                sessionRecording.onRRwebEmit(createStyleSnapshot({}) as eventWithTime)

                expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer']).toEqual({
                    data: [],
                    sizes: [],
                    sessionId: sessionId,
                    size: 0,
                    windowId: 'windowId',
                })
            })

            it.each(['$session_ending', '$session_starting'])('allows %s events when idle', (eventTag: string) => {
                // force idle state
                sessionRecording['_lazyLoadedSessionRecording']['_isIdle'] = true
                sessionRecording['_lazyLoadedSessionRecording']['_lastActivityTimestamp'] = startingTimestamp + 100
                // buffer is empty
                expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer']).toEqual({
                    ...EMPTY_BUFFER,
                    sessionId: sessionId,
                    windowId: 'windowId',
                })

                const event = createCustomSnapshot(
                    { timestamp: startingTimestamp + 5000 },
                    { lastActivityTimestamp: startingTimestamp + 100 },
                    eventTag
                )
                sessionRecording.onRRwebEmit(event as eventWithTime)

                expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data).toHaveLength(1)
                const bufferedEvent = sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data[0]
                expect(bufferedEvent.data.tag).toBe(eventTag)
            })

            it('corrects timestamp for $session_ending events when idle', () => {
                const lastActivityTime = startingTimestamp + 100
                const eventRecordedTime = startingTimestamp + 5000

                // force idle state
                sessionRecording['_lazyLoadedSessionRecording']['_isIdle'] = true
                sessionRecording['_lazyLoadedSessionRecording']['_lastActivityTimestamp'] = lastActivityTime

                const event = createCustomSnapshot(
                    { timestamp: eventRecordedTime },
                    { lastActivityTimestamp: lastActivityTime },
                    '$session_ending'
                )
                sessionRecording.onRRwebEmit(event as eventWithTime)

                const bufferedEvent = sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data[0]
                // timestamp should be corrected to lastActivityTimestamp, not the time rrweb recorded it,
                // so a late-detected idle period doesn't artificially extend the old session
                expect(bufferedEvent.timestamp).toBe(lastActivityTime)
            })

            it('does not backdate $session_starting events when idle', () => {
                const lastActivityTime = startingTimestamp + 100
                const eventRecordedTime = startingTimestamp + 5000

                // force idle state
                sessionRecording['_lazyLoadedSessionRecording']['_isIdle'] = true
                sessionRecording['_lazyLoadedSessionRecording']['_lastActivityTimestamp'] = lastActivityTime

                const event = createCustomSnapshot(
                    { timestamp: eventRecordedTime },
                    { lastActivityTimestamp: lastActivityTime },
                    '$session_starting'
                )
                sessionRecording.onRRwebEmit(event as eventWithTime)

                const bufferedEvent = sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data[0]
                // $session_starting ships to the NEW session: stamping it with the old session's
                // last activity would drag the new recording's start back by the whole idle gap
                expect(bufferedEvent.timestamp).toBe(eventRecordedTime)
            })

            it("enters idle state within one session if the activity is non-user generated and there's no activity for (RECORDING_IDLE_ACTIVITY_TIMEOUT_MS) 5 minutes", () => {
                const firstActivityTimestamp = startingTimestamp + 100
                const secondActivityTimestamp = startingTimestamp + 200
                const thirdActivityTimestamp = startingTimestamp + RECORDING_IDLE_THRESHOLD_MS + 1000
                const fourthActivityTimestamp = startingTimestamp + RECORDING_IDLE_THRESHOLD_MS + 2000

                const firstSnapshotEvent = emitActiveEvent(firstActivityTimestamp)
                // event was active so activity timestamp is updated
                expect(sessionRecording['_lazyLoadedSessionRecording']['_lastActivityTimestamp']).toEqual(
                    firstActivityTimestamp
                )

                // after the first emit the buffer has been initialised but not flushed
                const firstSessionId = sessionRecording['_lazyLoadedSessionRecording']['_sessionId']
                expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer']).toEqual({
                    data: [firstSnapshotEvent],
                    sizes: [68],
                    sessionId: firstSessionId,
                    size: 68,
                    windowId: expect.any(String),
                })

                // the session id generator returns a fixed value, but we want it to rotate in part of this test
                sessionIdGeneratorMock.mockClear()
                const rotatedSessionId = 'rotated-session-id'
                sessionIdGeneratorMock.mockImplementation(() => rotatedSessionId)

                const secondSnapshot = emitInactiveEvent(secondActivityTimestamp, false)
                // event was not active so activity timestamp is not updated
                expect(sessionRecording['_lazyLoadedSessionRecording']['_lastActivityTimestamp']).toEqual(
                    firstActivityTimestamp
                )

                // the second snapshot remains buffered in memory
                expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer']).toEqual({
                    data: [firstSnapshotEvent, secondSnapshot],
                    sizes: expect.any(Array),
                    sessionId: firstSessionId,
                    size: 186,
                    windowId: expect.any(String),
                })

                // this triggers idle state and isn't a user interaction so does not take a full snapshot
                emitInactiveEvent(thirdActivityTimestamp, true)

                // event was not active so activity timestamp is not updated
                expect(sessionRecording['_lazyLoadedSessionRecording']['_lastActivityTimestamp']).toEqual(
                    firstActivityTimestamp
                )

                // the custom event doesn't show here since there's not a real rrweb to emit it
                expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer']).toEqual({
                    data: [
                        // buffer is flushed on switch to idle
                    ],
                    sizes: [],
                    sessionId: firstSessionId,
                    size: 0,
                    windowId: expect.any(String),
                })
                expect(posthog.capture).toHaveBeenCalledWith(
                    '$snapshot',
                    {
                        $snapshot_data: [firstSnapshotEvent, secondSnapshot],
                        $session_id: firstSessionId,
                        $snapshot_bytes: 186,
                        $window_id: expect.any(String),
                        $lib: 'web',
                        $lib_version: '0.0.1',
                        $snapshot_host: 'localhost',
                    },
                    {
                        _batchKey: 'recordings',
                        _noTruncate: true,
                        _url: 'https://test.com/s/',
                        skip_client_rate_limiting: true,
                    }
                )

                // this triggers exit from idle state _and_ is a user interaction, so we take a full snapshot
                const fourthSnapshot = emitActiveEvent(fourthActivityTimestamp)

                expect(sessionRecording['_lazyLoadedSessionRecording']['_lastActivityTimestamp']).toEqual(
                    fourthActivityTimestamp
                )

                // the fourth snapshot should not trigger a flush because the session id has not changed...
                expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer']).toEqual({
                    // the mutation that triggered idle was dropped, so returning from idle
                    // captures a full snapshot _before_ the fourth snapshot to re-sync the player
                    data: [createFullSnapshot(), fourthSnapshot],
                    sizes: [20, 68],
                    sessionId: firstSessionId,
                    size: 88,
                    windowId: expect.any(String),
                })

                // because not enough time passed while idle we still have the same session id at the end of this sequence
                const endingSessionId = sessionRecording['_lazyLoadedSessionRecording']['_sessionId']
                expect(endingSessionId).toEqual(firstSessionId)
            })

            it('takes a full snapshot on return from idle when mutations were dropped while idle', () => {
                const takeFullSnapshot = assignableWindow.__PosthogExtensions__.rrweb.record.takeFullSnapshot as Mock

                emitActiveEvent(startingTimestamp + 100)
                // flush so the buffer only holds what the idle cycle produces
                sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()

                // a non-interactive mutation past the threshold declares idle and is dropped
                emitInactiveEvent(startingTimestamp + RECORDING_IDLE_THRESHOLD_MS + 1000, true)
                takeFullSnapshot.mockClear()

                // the DOM keeps mutating while idle; rrweb observes it but the recorder drops it
                _emit({
                    ...createIncrementalMutationEvent(),
                    timestamp: startingTimestamp + RECORDING_IDLE_THRESHOLD_MS + 2000,
                })
                expect(sessionRecording['_lazyLoadedSessionRecording']['_isIdle']).toEqual(true)
                expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data).toEqual([])

                // user returns: the player's mirror is stale, so we must re-sync it
                const wakeEvent = emitActiveEvent(startingTimestamp + RECORDING_IDLE_THRESHOLD_MS + 3000)

                expect(takeFullSnapshot).toHaveBeenCalledTimes(1)
                // the full snapshot is buffered before the wake event, so the replayed
                // stream never applies post-idle incrementals to a pre-idle tree
                expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data).toEqual([
                    createFullSnapshot(),
                    wakeEvent,
                ])
            })

            it('does not take an immediate full snapshot on return from idle when no mutations were dropped', () => {
                const takeFullSnapshot = assignableWindow.__PosthogExtensions__.rrweb.record.takeFullSnapshot as Mock

                emitActiveEvent(startingTimestamp + 100)

                // a plugin event past the threshold declares idle without any dropped mutation
                _emit({
                    ...createPluginSnapshot({}),
                    timestamp: startingTimestamp + RECORDING_IDLE_THRESHOLD_MS + 1000,
                } as eventWithTime)
                expect(sessionRecording['_lazyLoadedSessionRecording']['_isIdle']).toEqual(true)
                takeFullSnapshot.mockClear()

                // the DOM did not change while idle, so the mirror is still in sync on wake
                emitActiveEvent(startingTimestamp + RECORDING_IDLE_THRESHOLD_MS + 2000)

                expect(takeFullSnapshot).not.toHaveBeenCalled()
            })

            it.each([
                ['a mutation', createIncrementalMutationEvent(), true],
                ['a stylesheet rule change', createIncrementalStyleSheetEvent({ adds: [] }), true],
                // a periodic full snapshot can itself cross the idle threshold and be dropped
                ['a full snapshot', createFullSnapshot(), true],
                ['a canvas mutation', createIncrementalSnapshot({ data: { source: 9 } }), false],
                ['a plugin event', createPluginSnapshot({}), false],
            ] as [string, eventWithTime, boolean][])(
                'when %s crosses the idle threshold and is dropped, wake heals: %s',
                (_name: string, droppedEvent: eventWithTime, heals: boolean) => {
                    const takeFullSnapshot = assignableWindow.__PosthogExtensions__.rrweb.record
                        .takeFullSnapshot as Mock

                    emitActiveEvent(startingTimestamp + 100)

                    // the event itself declares idle in _updateWindowAndSessionIds, then the
                    // idle gate drops it - the timer-driven full snapshot sequence hits this
                    _emit({
                        ...droppedEvent,
                        timestamp: startingTimestamp + RECORDING_IDLE_THRESHOLD_MS + 1000,
                    } as eventWithTime)
                    expect(sessionRecording['_lazyLoadedSessionRecording']['_isIdle']).toEqual(true)
                    takeFullSnapshot.mockClear()

                    emitActiveEvent(startingTimestamp + RECORDING_IDLE_THRESHOLD_MS + 2000)

                    expect(takeFullSnapshot).toHaveBeenCalledTimes(heals ? 1 : 0)
                }
            )

            it('retries the healing snapshot on the next wake when taking it fails', () => {
                const takeFullSnapshot = assignableWindow.__PosthogExtensions__.rrweb.record.takeFullSnapshot as Mock

                emitActiveEvent(startingTimestamp + 100)

                // idle with a dropped mutation
                emitInactiveEvent(startingTimestamp + RECORDING_IDLE_THRESHOLD_MS + 1000, true)
                takeFullSnapshot.mockClear()

                // the wake heal fails, so no full snapshot event is emitted
                takeFullSnapshot.mockImplementationOnce(() => {
                    throw new Error('rrweb not ready')
                })
                emitActiveEvent(startingTimestamp + RECORDING_IDLE_THRESHOLD_MS + 2000)
                expect(takeFullSnapshot).toHaveBeenCalledTimes(1)
                // the drop signal survives the failed take
                expect(sessionRecording['_lazyLoadedSessionRecording']['_eventsDroppedWhileIdle']).toBeGreaterThan(0)

                // idle again with no new drops, then wake: the heal is retried
                _emit({
                    ...createPluginSnapshot({}),
                    timestamp: startingTimestamp + 2 * RECORDING_IDLE_THRESHOLD_MS + 3000,
                } as eventWithTime)
                expect(sessionRecording['_lazyLoadedSessionRecording']['_isIdle']).toEqual(true)
                emitActiveEvent(startingTimestamp + 2 * RECORDING_IDLE_THRESHOLD_MS + 4000)

                expect(takeFullSnapshot.mock.calls.length).toBeGreaterThanOrEqual(2)
                expect(sessionRecording['_lazyLoadedSessionRecording']['_eventsDroppedWhileIdle']).toEqual(0)
            })

            it.each([
                // a trigger-pending buffer ships on activation, so it needs the heal
                ['a recording trigger is pending', true, 1],
                // sampled-out buffering discards the buffer, so the heal is pure cost
                ['no trigger is pending', false, 0],
            ] as [string, boolean, number][])(
                'buffering wake heal when %s: %i snapshot(s)',
                (_name: string, hasPendingTriggers: boolean, expectedSnapshots: number) => {
                    const takeFullSnapshot = assignableWindow.__PosthogExtensions__.rrweb.record
                        .takeFullSnapshot as Mock
                    const lazyRecording = sessionRecording['_lazyLoadedSessionRecording']

                    emitActiveEvent(startingTimestamp + 100)
                    lazyRecording['_flushBuffer']()

                    // idle with a dropped mutation
                    emitInactiveEvent(startingTimestamp + RECORDING_IDLE_THRESHOLD_MS + 1000, true)
                    takeFullSnapshot.mockClear()

                    Object.defineProperty(lazyRecording, 'status', { get: () => 'buffering', configurable: true })
                    const pendingSpy = vi
                        .spyOn(lazyRecording['_strategy']!, 'hasPendingTriggers')
                        .mockReturnValue(hasPendingTriggers)
                    try {
                        const wakeEvent = emitActiveEvent(startingTimestamp + RECORDING_IDLE_THRESHOLD_MS + 2000)
                        expect(takeFullSnapshot).toHaveBeenCalledTimes(expectedSnapshots)
                        if (expectedSnapshots > 0) {
                            // the heal lands in the buffer before the wake event, so when
                            // trigger activation flushes, the shipped stream starts in sync
                            const bufferedTypes = lazyRecording['_buffer'].data.map((e: any) => e.type)
                            expect(bufferedTypes.indexOf(2)).toBeGreaterThan(-1)
                            expect(bufferedTypes.indexOf(2)).toBeLessThan(
                                lazyRecording['_buffer'].data.indexOf(wakeEvent)
                            )
                        }
                    } finally {
                        pendingSpy.mockRestore()
                        delete (lazyRecording as any).status
                    }
                }
            )

            it('heals on wake when the mutation throttler swallowed an event while idle', () => {
                const takeFullSnapshot = assignableWindow.__PosthogExtensions__.rrweb.record.takeFullSnapshot as Mock
                const lazyRecording = sessionRecording['_lazyLoadedSessionRecording']

                emitActiveEvent(startingTimestamp + 100)

                // idle via a plugin event, so nothing is counted yet
                _emit({
                    ...createPluginSnapshot({}),
                    timestamp: startingTimestamp + RECORDING_IDLE_THRESHOLD_MS + 1000,
                } as eventWithTime)
                expect(lazyRecording['_isIdle']).toEqual(true)
                takeFullSnapshot.mockClear()

                // a rate-limited attribute mutation is swallowed before the idle gate;
                // while idle no later update can restore the attribute, so it must count
                lazyRecording['_mutationThrottler'] = { throttleMutations: () => undefined } as any
                try {
                    _emit({
                        ...createIncrementalMutationEvent(),
                        timestamp: startingTimestamp + RECORDING_IDLE_THRESHOLD_MS + 2000,
                    })
                } finally {
                    lazyRecording['_mutationThrottler'] = undefined
                }
                expect(lazyRecording['_eventsDroppedWhileIdle']).toBeGreaterThan(0)

                emitActiveEvent(startingTimestamp + RECORDING_IDLE_THRESHOLD_MS + 3000)
                expect(takeFullSnapshot).toHaveBeenCalledTimes(1)
            })

            it('rotates session if idle for (MAX_SESSION_IDLE_TIMEOUT) 30 minutes', () => {
                const firstActivityTimestamp = startingTimestamp + 100
                const secondActivityTimestamp = startingTimestamp + 200
                const thirdActivityTimestamp = sessionManager['_sessionTimeoutMs'] + startingTimestamp + 1
                const fourthActivityTimestamp = sessionManager['_sessionTimeoutMs'] + startingTimestamp + 1000

                const firstSnapshotEvent = emitActiveEvent(firstActivityTimestamp)
                // event was active so activity timestamp is updated
                expect(sessionRecording['_lazyLoadedSessionRecording']['_lastActivityTimestamp']).toEqual(
                    firstActivityTimestamp
                )

                // after the first emit the buffer has been initialised but not flushed
                const firstSessionId = sessionRecording['_lazyLoadedSessionRecording']['_sessionId']
                expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer']).toEqual({
                    data: [firstSnapshotEvent],
                    sizes: [68],
                    sessionId: firstSessionId,
                    size: 68,
                    windowId: expect.any(String),
                })

                // the session id generator returns a fixed value, but we want it to rotate in part of this test
                sessionIdGeneratorMock.mockClear()
                const rotatedSessionId = 'rotated-session-id'
                sessionIdGeneratorMock.mockImplementation(() => rotatedSessionId)

                const secondSnapshot = emitInactiveEvent(secondActivityTimestamp, false)
                // event was not active so activity timestamp is not updated
                expect(sessionRecording['_lazyLoadedSessionRecording']['_lastActivityTimestamp']).toEqual(
                    firstActivityTimestamp
                )

                // the second snapshot remains buffered in memory
                expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer']).toEqual({
                    data: [firstSnapshotEvent, secondSnapshot],
                    sizes: expect.any(Array),
                    sessionId: firstSessionId,
                    size: 186,
                    windowId: expect.any(String),
                })

                // this triggers idle state and isn't a user interaction so does not take a full snapshot

                emitInactiveEvent(thirdActivityTimestamp, true)

                // event was not active so activity timestamp is not updated
                expect(sessionRecording['_lazyLoadedSessionRecording']['_lastActivityTimestamp']).toEqual(
                    firstActivityTimestamp
                )

                // the third snapshot is dropped since it switches the session to idle
                // the custom event doesn't show here since there's not a real rrweb to emit it
                expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer']).toEqual({
                    data: [
                        // the buffer is flushed on switch to idle
                    ],
                    sizes: [],
                    sessionId: firstSessionId,
                    size: 0,
                    windowId: expect.any(String),
                })

                // the buffer is flushed on switch to idle
                expect(posthog.capture).toHaveBeenCalledWith(
                    '$snapshot',
                    {
                        $snapshot_data: [firstSnapshotEvent, secondSnapshot],
                        $session_id: firstSessionId,
                        $snapshot_bytes: 186,
                        $window_id: expect.any(String),
                        $lib: 'web',
                        $lib_version: '0.0.1',
                        $snapshot_host: 'localhost',
                    },
                    {
                        _batchKey: 'recordings',
                        _noTruncate: true,
                        _url: 'https://test.com/s/',
                        skip_client_rate_limiting: true,
                    }
                )

                // this triggers exit from idle state as it is a user interaction
                // this will restart the session so the activity timestamp won't match
                // restarting the session checks the id with "now" so we need to freeze that, or we'll start a second new session
                vi.useFakeTimers().setSystemTime(new Date(fourthActivityTimestamp))
                const fourthSnapshot = emitActiveEvent(fourthActivityTimestamp, false)
                expect(sessionIdGeneratorMock).toHaveBeenCalledTimes(1)
                const endingSessionId = sessionRecording['_lazyLoadedSessionRecording']['_sessionId']
                expect(endingSessionId).toEqual(rotatedSessionId)

                // the buffer is flushed, and a full snapshot is taken
                expect(posthog.capture).toHaveBeenCalledWith(
                    '$snapshot',
                    {
                        $snapshot_data: [firstSnapshotEvent, secondSnapshot],
                        $session_id: firstSessionId,
                        $snapshot_bytes: 186,
                        $window_id: expect.any(String),
                        $lib: 'web',
                        $lib_version: '0.0.1',
                        $snapshot_host: 'localhost',
                    },
                    {
                        _batchKey: 'recordings',
                        _noTruncate: true,
                        _url: 'https://test.com/s/',
                        skip_client_rate_limiting: true,
                    }
                )
                expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer']).toEqual({
                    data: [fourthSnapshot],
                    sizes: [68],
                    sessionId: rotatedSessionId,
                    size: 68,
                    windowId: expect.any(String),
                })
            })

            it('restarts recorder when session rotates externally while idle', () => {
                // Regression test: analytics events (e.g. $pageleave, $exception) can trigger
                // session rotation via checkAndGetSessionAndWindowId in posthog-core while the
                // recorder is idle. _onSessionIdCallback must restart the recorder in this case
                // because _updateWindowAndSessionIds returns early when _isIdle is true.
                const firstActivityTimestamp = startingTimestamp + 100
                const idleTriggerTimestamp = startingTimestamp + RECORDING_IDLE_THRESHOLD_MS + 1000
                // past the session timeout so the session manager will rotate
                const rotationTimestamp = sessionManager['_sessionTimeoutMs'] + startingTimestamp + 1000

                // Step 1: emit an active event to establish the session
                emitActiveEvent(firstActivityTimestamp)
                const firstSessionId = sessionRecording['_lazyLoadedSessionRecording']['_sessionId']

                // Step 2: prepare a rotated session ID for when the session manager rotates
                sessionIdGeneratorMock.mockClear()
                const rotatedSessionId = 'externally-rotated-session-id'
                sessionIdGeneratorMock.mockImplementation(() => rotatedSessionId)

                // Step 3: trigger idle state via an inactive event after the idle threshold
                emitInactiveEvent(idleTriggerTimestamp, true)
                expect(sessionRecording['_lazyLoadedSessionRecording']['_isIdle']).toEqual(true)

                // Step 4: simulate what happens when an analytics event (e.g. $pageleave)
                // triggers session rotation. In production, posthog-core calls
                // checkAndGetSessionAndWindowId() during _calculate_event_properties,
                // which rotates the session in the session manager and then fires the
                // _onSessionIdCallback synchronously.
                vi.useFakeTimers().setSystemTime(new Date(rotationTimestamp))
                const { sessionId: newSessionId } = sessionManager.checkAndGetSessionAndWindowId(
                    false,
                    rotationTimestamp
                )
                expect(newSessionId).toEqual(rotatedSessionId)
                expect(newSessionId).not.toEqual(firstSessionId)

                // The session manager fires _onSessionIdCallback synchronously during
                // checkAndGetSessionAndWindowId, so the recorder should have already restarted
                const recorderSessionId = sessionRecording['_lazyLoadedSessionRecording']['_sessionId']
                expect(recorderSessionId).toEqual(rotatedSessionId)
            })

            it('restarts recorder when session rotates via forcedIdleReset', () => {
                // After forcedIdleReset, _isIdle is 'unknown' and rrweb is stopped; the
                // session-id callback must still restart so the new session gets a full snapshot.
                const firstActivityTimestamp = startingTimestamp + 100
                const idleTriggerTimestamp = startingTimestamp + RECORDING_IDLE_THRESHOLD_MS + 1000

                emitActiveEvent(firstActivityTimestamp)
                const firstSessionId = sessionRecording['_lazyLoadedSessionRecording']['_sessionId']

                const recordMock = assignableWindow.__PosthogExtensions__.rrweb.record as Mock
                expect(recordMock).toHaveBeenCalledTimes(1)

                emitInactiveEvent(idleTriggerTimestamp, true)
                expect(sessionRecording['_lazyLoadedSessionRecording']['_isIdle']).toEqual(true)

                sessionIdGeneratorMock.mockClear()
                const rotatedSessionId = 'forced-idle-rotated-session-id'
                sessionIdGeneratorMock.mockImplementation(() => rotatedSessionId)
                sessionManager.resetSessionId()
                sessionManager['_eventEmitter'].emit('forcedIdleReset', { idleSessionId: firstSessionId })

                expect(sessionRecording['_lazyLoadedSessionRecording']['_isIdle']).toEqual('unknown')
                expect(sessionRecording['_lazyLoadedSessionRecording']['isStarted']).toEqual(false)

                const rotationTimestamp = idleTriggerTimestamp + 1000
                vi.useFakeTimers().setSystemTime(new Date(rotationTimestamp))
                const { sessionId: newSessionId } = sessionManager.checkAndGetSessionAndWindowId(
                    false,
                    rotationTimestamp
                )
                expect(newSessionId).toEqual(rotatedSessionId)
                expect(newSessionId).not.toEqual(firstSessionId)

                expect(recordMock).toHaveBeenCalledTimes(2)
                expect(sessionRecording['_lazyLoadedSessionRecording']['_sessionId']).toEqual(rotatedSessionId)
                expect(sessionRecording['_lazyLoadedSessionRecording']['isStarted']).toEqual(true)
            })

            it('stops listening for new sessions after a forcedIdleReset restart is refused', () => {
                const recorder = sessionRecording['_lazyLoadedSessionRecording']
                const firstSessionId = recorder['_sessionId']
                sessionManager.resetSessionId()
                sessionManager['_eventEmitter'].emit('forcedIdleReset', { idleSessionId: firstSessionId })
                expect(recorder['_nextSessionIdListener']).toBeDefined()

                posthog.config.disable_session_recording = true
                const rotationTimestamp = startingTimestamp + 1000
                vi.useFakeTimers().setSystemTime(new Date(rotationTimestamp))
                sessionManager.checkAndGetSessionAndWindowId(false, rotationTimestamp)

                expect(recorder['isStarted']).toEqual(false)
                expect(recorder['_nextSessionIdListener']).toBeUndefined()
            })

            it('restarts recorder when session rotates externally while _isIdle is unknown', () => {
                // Regression test for #4202: a tab that never sees user interaction keeps
                // _isIdle === 'unknown'. An analytics event can still rotate the session via
                // activityTimeout; the recorder must follow the rotation or every later event
                // ships under the old session id and the new session never gets a full snapshot.
                expect(sessionRecording['_lazyLoadedSessionRecording']['_isIdle']).toEqual('unknown')
                const firstSessionId = sessionRecording['_lazyLoadedSessionRecording']['_sessionId']
                const recordMock = assignableWindow.__PosthogExtensions__.rrweb.record as Mock
                expect(recordMock).toHaveBeenCalledTimes(1)

                sessionIdGeneratorMock.mockClear()
                const rotatedSessionId = 'unknown-idle-rotated-session-id'
                sessionIdGeneratorMock.mockImplementation(() => rotatedSessionId)

                const rotationTimestamp = sessionManager['_sessionTimeoutMs'] + startingTimestamp + 1000
                vi.useFakeTimers().setSystemTime(new Date(rotationTimestamp))
                const { sessionId: newSessionId } = sessionManager.checkAndGetSessionAndWindowId(
                    false,
                    rotationTimestamp
                )
                expect(newSessionId).toEqual(rotatedSessionId)
                expect(newSessionId).not.toEqual(firstSessionId)

                // the session-id callback restarts the recorder immediately
                expect(recordMock).toHaveBeenCalledTimes(2)
                expect(sessionRecording['_lazyLoadedSessionRecording']['_sessionId']).toEqual(rotatedSessionId)

                // and post-rotation events are attributed to the new session
                emitInactiveEvent(rotationTimestamp + 100, 'unknown')
                expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].sessionId).toEqual(rotatedSessionId)
            })

            describe('holding rotation-born sessions until interaction', () => {
                // Rotation-born sessions that never see user interaction must not ship a
                // billable recording per rotation — a background tab would otherwise produce
                // one recording every ~30 minutes forever. The recorder still restarts and
                // re-syncs ids on rotation (#4202), but holds the buffer until interaction.
                const rotatedSessionId = 'rotation-born-session-id'

                function rotateExternallyWhileUnknown(newSessionId: string = rotatedSessionId): number {
                    expect(sessionRecording['_lazyLoadedSessionRecording']['_isIdle']).toEqual('unknown')
                    sessionIdGeneratorMock.mockClear()
                    sessionIdGeneratorMock.mockImplementation(() => newSessionId)

                    const rotationTimestamp = sessionManager['_sessionTimeoutMs'] + startingTimestamp + 1000
                    vi.useFakeTimers().setSystemTime(new Date(rotationTimestamp))
                    const { sessionId: newId } = sessionManager.checkAndGetSessionAndWindowId(false, rotationTimestamp)
                    expect(newId).toEqual(newSessionId)
                    expect(sessionRecording['_lazyLoadedSessionRecording']['_sessionId']).toEqual(newSessionId)
                    ;(posthog.capture as Mock).mockClear()
                    return rotationTimestamp
                }

                it.each(['capture', 'mutation'])(
                    'holds a delayed %s after reset without marking the previous identity idle',
                    (wake) => {
                        emitActiveEvent(startingTimestamp)
                        sessionIdGeneratorMock.mockReturnValue('after-reset')
                        sessionManager.resetSessionId()
                        _addCustomEvent.mockClear()

                        const nextStart = startingTimestamp + 6 * 60_000
                        vi.setSystemTime(nextStart)
                        if (wake === 'mutation') emitInactiveEvent(nextStart, 'unknown')
                        else sessionManager.checkAndGetSessionAndWindowId(false, nextStart)

                        expect(_addCustomEvent).not.toHaveBeenCalledWith('sessionIdle', expect.anything())
                        expect(
                            sessionRecording['_lazyLoadedSessionRecording'].sdkDebugProperties
                                .$sdk_debug_replay_flush_hold_reason
                        ).toBe('no_interaction_since_session_rotated')
                    }
                )

                it('does not flush a rotation-born session on the timer without interaction', () => {
                    const rotationTimestamp = rotateExternallyWhileUnknown()
                    const snapshot = emitInactiveEvent(rotationTimestamp + 100, 'unknown')
                    expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data).toContain(snapshot)

                    vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)

                    expect(posthog.capture).not.toHaveBeenCalledWith('$snapshot', expect.anything(), expect.anything())
                    // the data stays buffered rather than being dropped
                    expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data).toContain(snapshot)
                })

                it('flushes the held buffer on the first interaction, playable from the session start', () => {
                    const rotationTimestamp = rotateExternallyWhileUnknown()
                    const meta = createMetaSnapshot({ timestamp: rotationTimestamp + 10 })
                    const fullSnapshot = createFullSnapshot({ timestamp: rotationTimestamp + 20 })
                    _emit(meta)
                    _emit(fullSnapshot)

                    vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)
                    expect(posthog.capture).not.toHaveBeenCalledWith('$snapshot', expect.anything(), expect.anything())

                    const interaction = emitActiveEvent(rotationTimestamp + 1000)
                    vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)

                    // the held Meta -> FullSnapshot ships under the rotated session id,
                    // batched with the interaction on the normal flush cadence
                    expect(posthog.capture).toHaveBeenCalledWith(
                        '$snapshot',
                        expect.objectContaining({
                            $session_id: rotatedSessionId,
                            $snapshot_data: [meta, fullSnapshot, interaction],
                        }),
                        expect.any(Object)
                    )
                })

                it('releases the hold on a $user_activity marker, as it does on an interaction', () => {
                    const rotationTimestamp = rotateExternallyWhileUnknown()
                    const meta = createMetaSnapshot({ timestamp: rotationTimestamp + 10 })
                    const fullSnapshot = createFullSnapshot({ timestamp: rotationTimestamp + 20 })
                    _emit(meta)
                    _emit(fullSnapshot)

                    // a marker this recorder was not handed keeps the hold
                    const foreignMarker = createCustomSnapshot(
                        { timestamp: rotationTimestamp + 500 },
                        { reason: 'voice_turn' },
                        '$user_activity'
                    )
                    _emit(foreignMarker)
                    vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)
                    expect(posthog.capture).not.toHaveBeenCalledWith('$snapshot', expect.anything(), expect.anything())

                    const marker = addActivityMark({ timestamp: rotationTimestamp + 1000 })
                    vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)

                    expect(posthog.capture).toHaveBeenCalledWith(
                        '$snapshot',
                        expect.objectContaining({
                            $session_id: rotatedSessionId,
                            $snapshot_data: [meta, fullSnapshot, foreignMarker, marker],
                        }),
                        expect.any(Object)
                    )
                })

                it('discards a held session that rotates again without interaction', () => {
                    const firstRotationTimestamp = rotateExternallyWhileUnknown()
                    emitInactiveEvent(firstRotationTimestamp + 100, 'unknown')

                    sessionIdGeneratorMock.mockImplementation(() => 'second-rotated-session-id')
                    const secondRotationTimestamp = firstRotationTimestamp + sessionManager['_sessionTimeoutMs'] + 1000
                    vi.useFakeTimers().setSystemTime(new Date(secondRotationTimestamp))
                    sessionManager.checkAndGetSessionAndWindowId(false, secondRotationTimestamp)

                    expect(sessionRecording['_lazyLoadedSessionRecording']['_sessionId']).toEqual(
                        'second-rotated-session-id'
                    )
                    // nothing from the held epoch shipped, and no stale data survives into the new epoch
                    expect(posthog.capture).not.toHaveBeenCalledWith('$snapshot', expect.anything(), expect.anything())
                    expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data).toEqual([])
                })

                it("transitions from 'unknown' to idle after the threshold with no interaction", () => {
                    expect(sessionRecording['_lazyLoadedSessionRecording']['_isIdle']).toEqual('unknown')

                    emitInactiveEvent(startingTimestamp + RECORDING_IDLE_THRESHOLD_MS + 1000, true)

                    expect(_addCustomEvent).toHaveBeenCalledWith('sessionIdle', expect.anything())
                })

                it('rotates a confirmed-idle session at the 24 hour session cap, into a held epoch', () => {
                    // An idle tab must keep consulting the session manager: bailing on the
                    // check is how idle sessions used to blow through SESSION_LENGTH_LIMIT
                    // into multi-day recordings under one session id.
                    const firstActivityTimestamp = startingTimestamp + 100
                    vi.useFakeTimers().setSystemTime(new Date(firstActivityTimestamp))
                    emitActiveEvent(firstActivityTimestamp)

                    const idleTimestamp = firstActivityTimestamp + RECORDING_IDLE_THRESHOLD_MS + 1000
                    vi.setSystemTime(new Date(idleTimestamp))
                    emitInactiveEvent(idleTimestamp, true)
                    const idleSessionId = sessionRecording['_lazyLoadedSessionRecording']['_sessionId']

                    // a day later the still-idle tab emits a non-interactive event; the session
                    // is past the maximum length and must rotate even though the tab stayed
                    // idle, and the rotation-born epoch must be held (nobody has interacted)
                    sessionIdGeneratorMock.mockImplementation(() => 'past-cap-rotated-session-id')
                    const pastCapTimestamp = startingTimestamp + 24 * 60 * 60 * 1000 + 1000
                    vi.setSystemTime(new Date(pastCapTimestamp))
                    emitInactiveEvent(pastCapTimestamp, 'unknown')

                    expect(sessionRecording['_lazyLoadedSessionRecording']['_sessionId']).toEqual(
                        'past-cap-rotated-session-id'
                    )
                    expect(sessionRecording['_lazyLoadedSessionRecording']['_sessionId']).not.toEqual(idleSessionId)
                    expect(sessionRecording['_lazyLoadedSessionRecording']['_isFlushHeld']).toEqual(true)
                })

                it('does not hold a rotation that happens while the user is active', () => {
                    emitActiveEvent(startingTimestamp + 100)

                    sessionIdGeneratorMock.mockImplementation(() => 'active-rotated-session-id')
                    const rotationTimestamp = sessionManager['_sessionTimeoutMs'] + startingTimestamp + 1000
                    vi.useFakeTimers().setSystemTime(new Date(rotationTimestamp))
                    ;(posthog.capture as Mock).mockClear()
                    const interaction = emitActiveEvent(rotationTimestamp)
                    expect(sessionRecording['_lazyLoadedSessionRecording']['_sessionId']).toEqual(
                        'active-rotated-session-id'
                    )

                    vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)

                    expect(posthog.capture).toHaveBeenCalledWith(
                        '$snapshot',
                        expect.objectContaining({
                            $session_id: 'active-rotated-session-id',
                            $snapshot_data: [interaction],
                        }),
                        expect.any(Object)
                    )
                })

                it('discards a held buffer on stop() instead of shipping it', () => {
                    const rotationTimestamp = rotateExternallyWhileUnknown()
                    emitInactiveEvent(rotationTimestamp + 100, 'unknown')

                    sessionRecording['_lazyLoadedSessionRecording'].stop()

                    expect(posthog.capture).not.toHaveBeenCalledWith('$snapshot', expect.anything(), expect.anything())
                    expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data).toEqual([])
                })

                it('discards a held buffer on unload instead of shipping it', () => {
                    const rotationTimestamp = rotateExternallyWhileUnknown()
                    emitInactiveEvent(rotationTimestamp + 100, 'unknown')

                    sessionRecording['_lazyLoadedSessionRecording']['_onBeforeUnload']()

                    expect(posthog.capture).not.toHaveBeenCalledWith('$snapshot', expect.anything(), expect.anything())
                })

                it('holds a fresh start after stop until interaction, then ships', () => {
                    const rotationTimestamp = rotateExternallyWhileUnknown()
                    emitInactiveEvent(rotationTimestamp + 100, 'unknown')

                    const lazyRecorder = sessionRecording['_lazyLoadedSessionRecording']
                    lazyRecorder.stop()
                    expect(posthog.capture).not.toHaveBeenCalledWith('$snapshot', expect.anything(), expect.anything())

                    // a fresh start with no confirmed activity is held just like a
                    // rotation-born epoch — nobody has touched this tab yet
                    lazyRecorder.start()
                    const snapshot = emitInactiveEvent(rotationTimestamp + 200, 'unknown')
                    vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)
                    expect(posthog.capture).not.toHaveBeenCalledWith('$snapshot', expect.anything(), expect.anything())
                    expect(lazyRecorder['_buffer'].data).toContain(snapshot)

                    emitActiveEvent(rotationTimestamp + 300)
                    vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)
                    expect(posthog.capture).toHaveBeenCalledWith(
                        '$snapshot',
                        expect.objectContaining({ $snapshot_data: expect.arrayContaining([snapshot]) }),
                        expect.any(Object)
                    )
                })

                describe('stop and start within one session', () => {
                    // apps stop and restart recording on auth refetches and flag flips; a held epoch
                    // must survive that churn without shipping a recording nobody interacted with
                    const lazy = () => sessionRecording['_lazyLoadedSessionRecording']

                    it('ships the held data from before the restart on the first interaction', () => {
                        vi.useFakeTimers().setSystemTime(new Date(startingTimestamp + 100))
                        const beforeRestart = emitInactiveEvent(startingTimestamp + 100, 'unknown')

                        lazy().stop()
                        lazy().start()
                        const afterRestart = emitInactiveEvent(startingTimestamp + 200, 'unknown')
                        vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)
                        expect(posthog.capture).not.toHaveBeenCalledWith(
                            '$snapshot',
                            expect.anything(),
                            expect.anything()
                        )

                        const interaction = emitActiveEvent(startingTimestamp + 300)
                        vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)

                        expect(posthog.capture).toHaveBeenCalledWith(
                            '$snapshot',
                            expect.objectContaining({
                                $snapshot_data: [beforeRestart, afterRestart, interaction],
                            }),
                            expect.any(Object)
                        )
                    })

                    it('keeps the held data through a repeated stop before the restart', () => {
                        vi.useFakeTimers().setSystemTime(new Date(startingTimestamp + 100))
                        const beforeRestart = emitInactiveEvent(startingTimestamp + 100, 'unknown')

                        lazy().stop()
                        lazy().stop()
                        lazy().start()
                        emitActiveEvent(startingTimestamp + 300)
                        vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)

                        expect(posthog.capture).toHaveBeenCalledWith(
                            '$snapshot',
                            expect.objectContaining({ $snapshot_data: expect.arrayContaining([beforeRestart]) }),
                            expect.any(Object)
                        )
                    })

                    it('keeps shipping nothing without an interaction', () => {
                        vi.useFakeTimers().setSystemTime(new Date(startingTimestamp + 100))
                        emitInactiveEvent(startingTimestamp + 100, 'unknown')

                        lazy().stop()
                        lazy().start()
                        lazy().stop()
                        lazy().start()
                        vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT * 3)

                        expect(posthog.capture).not.toHaveBeenCalledWith(
                            '$snapshot',
                            expect.anything(),
                            expect.anything()
                        )
                        expect(lazy()['_isFlushHeld']).toEqual(true)
                    })

                    it('keeps a rotation-born hold from shipping on unload after the restart', () => {
                        const rotationTimestamp = rotateExternallyWhileUnknown()
                        emitInactiveEvent(rotationTimestamp + 100, 'unknown')

                        lazy().stop()
                        lazy().start()
                        expect(lazy().sdkDebugProperties.$sdk_debug_replay_flush_hold_reason).toEqual(
                            'no_interaction_since_session_rotated'
                        )
                        lazy()['_onBeforeUnload']()

                        expect(posthog.capture).not.toHaveBeenCalledWith(
                            '$snapshot',
                            expect.anything(),
                            expect.anything()
                        )
                    })

                    it('discards the held data when the session changes while stopped', () => {
                        vi.useFakeTimers().setSystemTime(new Date(startingTimestamp + 100))
                        emitInactiveEvent(startingTimestamp + 100, 'unknown')

                        lazy().stop()
                        sessionIdGeneratorMock.mockImplementation(() => 'session-after-stop')
                        sessionManager.resetSessionId()
                        lazy().start()
                        emitActiveEvent(startingTimestamp + 300)
                        vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)

                        const shipped = (posthog.capture as Mock).mock.calls.filter(([name]) => name === '$snapshot')
                        expect(shipped.map(([, props]) => props.$session_id)).toEqual(['session-after-stop'])
                        expect(shipped.flatMap(([, props]) => props.$snapshot_data)).not.toContainEqual(
                            expect.objectContaining({ timestamp: startingTimestamp + 100 })
                        )
                    })

                    it('keeps the held data when stopped by an opt-out', () => {
                        vi.useFakeTimers().setSystemTime(new Date(startingTimestamp + 100))
                        emitInactiveEvent(startingTimestamp + 100, 'unknown')
                        vi.spyOn(posthog, 'has_opted_out_capturing').mockReturnValue(true)

                        lazy().stop()

                        expect(lazy()['_heldBufferCarriedAcrossStop']).toBeDefined()
                    })

                    it('does not ship the held epoch from before an opt-out during start after a later opt-in', () => {
                        vi.useFakeTimers().setSystemTime(new Date(startingTimestamp + 100))
                        const beforeOptOut = emitInactiveEvent(startingTimestamp + 100, 'unknown')
                        lazy().stop()

                        const hasOptedOut = vi.spyOn(posthog, 'has_opted_out_capturing')
                        const onRemoteConfig = vi
                            .spyOn(Object.getPrototypeOf(lazy()['_strategy']), 'onRemoteConfig')
                            .mockImplementationOnce(() => {
                                hasOptedOut.mockReturnValue(true)
                                lazy().discardHeldDataOnStop()
                            })
                        lazy().start()
                        onRemoteConfig.mockRestore()

                        hasOptedOut.mockReturnValue(false)
                        lazy().start()
                        emitActiveEvent(startingTimestamp + 300)
                        vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)

                        const shipped = (posthog.capture as Mock).mock.calls.filter(([name]) => name === '$snapshot')
                        expect(shipped.flatMap(([, props]) => props.$snapshot_data)).not.toContainEqual(beforeOptOut)
                    })

                    it('keeps an overflowed held buffer bounded across many restarts', () => {
                        vi.useFakeTimers().setSystemTime(new Date(startingTimestamp + 100))
                        emitInactiveEvent(startingTimestamp + 100, 'unknown')
                        lazy()['_buffer'].size = RECORDING_MAX_EVENT_SIZE - 1
                        emitInactiveEvent(startingTimestamp + 150, 'unknown')
                        expect(lazy()['_isHeldBufferOverflowed']).toEqual(true)

                        for (let i = 0; i < 30; i++) {
                            lazy().stop()
                            lazy().start()
                            expect(lazy()['_isHeldBufferOverflowed']).toEqual(true)
                            emitInactiveEvent(startingTimestamp + 200 + i, 'unknown')
                        }

                        expect(lazy()['_isHeldBufferOverflowed']).toEqual(true)
                        expect(lazy()['_buffer'].size).toBeLessThan(RECORDING_MAX_EVENT_SIZE)
                        expect(lazy()['_buffer'].data).toHaveLength(1)
                    })

                    it('uploads nothing from before the stop when restarted into a sampled-out session', () => {
                        vi.useFakeTimers().setSystemTime(new Date(startingTimestamp + 100))
                        emitInactiveEvent(startingTimestamp + 100, 'unknown')

                        lazy().stop()
                        posthog.persistence?.register({ [SESSION_RECORDING_IS_SAMPLED]: 'x' + sessionId })
                        sessionRecording.onRemoteConfig(
                            makeFlagsResponse({ sessionRecording: { endpoint: '/s/', sampleRate: '0.00' } })
                        )
                        lazy().start()
                        expect(sessionRecording.status).toBe('disabled')
                        emitActiveEvent(startingTimestamp + 300, false)
                        vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)

                        expect(posthog.capture).not.toHaveBeenCalledWith(
                            '$snapshot',
                            expect.anything(),
                            expect.anything()
                        )
                    })

                    it('does not restore held data after discard()', () => {
                        vi.useFakeTimers().setSystemTime(new Date(startingTimestamp + 100))
                        emitInactiveEvent(startingTimestamp + 100, 'unknown')

                        lazy().stop()
                        lazy().discard()
                        lazy().start()
                        emitActiveEvent(startingTimestamp + 300)
                        vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)

                        expect(
                            (posthog.capture as Mock).mock.calls
                                .filter(([name]) => name === '$snapshot')
                                .flatMap(([, props]) => props.$snapshot_data)
                        ).not.toContainEqual(expect.objectContaining({ timestamp: startingTimestamp + 100 }))
                    })
                })

                it('an override while stopped survives the restart instead of being swallowed by the fresh-start hold', () => {
                    vi.useFakeTimers().setSystemTime(new Date(startingTimestamp + 100))
                    const lazyRecorder = sessionRecording['_lazyLoadedSessionRecording']
                    lazyRecorder.stop()

                    // startSessionRecording({ sampling: true }) applies the override before
                    // set_config restarts the recorder
                    lazyRecorder.overrideSampling()
                    lazyRecorder.start()

                    expect(lazyRecorder['_isFlushHeld']).toEqual(false)
                    const snapshot = emitInactiveEvent(startingTimestamp + 200, 'unknown')
                    vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)
                    expect(posthog.capture).toHaveBeenCalledWith(
                        '$snapshot',
                        expect.objectContaining({ $snapshot_data: expect.arrayContaining([snapshot]) }),
                        expect.any(Object)
                    )
                })

                it('preserves overflow state when a rotation restart hits the held buffer cap during start()', () => {
                    vi.useFakeTimers().setSystemTime(new Date(startingTimestamp + 100))
                    const lazy = sessionRecording['_lazyLoadedSessionRecording']!
                    const rrwebRecord = assignableWindow.__PosthogExtensions__!.rrweb!.record as Mock
                    const takeFullSnapshot = assignableWindow.__PosthogExtensions__!.rrweb!.record
                        .takeFullSnapshot as Mock
                    posthog.config.session_recording.compress_events = false

                    const hugeNodePayload = 'x'.repeat(RECORDING_MAX_EVENT_SIZE + 1024)
                    rrwebRecord.mockImplementationOnce(({ emit }) => {
                        _emit = emit
                        emit({
                            type: EventType.Meta,
                            timestamp: Date.now(),
                            data: { href: 'https://example.com', width: 1024, height: 768 },
                        })
                        emit(
                            createFullSnapshot({
                                timestamp: Date.now(),
                                data: { node: { big: hugeNodePayload } } as any,
                            })
                        )
                        return () => {}
                    })

                    const rotateAt = startingTimestamp + sessionManager['_sessionTimeoutMs'] + 1000
                    vi.setSystemTime(new Date(rotateAt))
                    sessionIdGeneratorMock.mockImplementation(() => 'rotated-overflow-session')
                    sessionManager.checkAndGetSessionAndWindowId(false, rotateAt)

                    const bufferLenAfterRotation = lazy['_buffer'].data.length
                    emitInactiveEvent(rotateAt + 100, 'unknown')
                    expect(lazy['_buffer'].data.length).toEqual(bufferLenAfterRotation)

                    takeFullSnapshot.mockClear()
                    emitActiveEvent(rotateAt + 200)
                    expect(takeFullSnapshot).toHaveBeenCalledTimes(1)
                })

                it('ships a fresh interaction-less epoch on clean unload (passive visits are captured)', () => {
                    vi.useFakeTimers().setSystemTime(new Date(startingTimestamp + 100))
                    const snapshot = emitInactiveEvent(startingTimestamp + 100, 'unknown')
                    ;(posthog.capture as Mock).mockClear()

                    sessionRecording['_lazyLoadedSessionRecording']['_onBeforeUnload']()

                    expect(posthog.capture).toHaveBeenCalledWith(
                        '$snapshot',
                        expect.objectContaining({ $snapshot_data: expect.arrayContaining([snapshot]) }),
                        expect.any(Object)
                    )
                })

                // an explicit override is intent to record, so it releases the fresh-start hold —
                // including overrideTrigger('url'), unlike an organic URL trigger match
                it.each([
                    ['overrideSampling', (r: any) => r.overrideSampling()],
                    ['overrideLinkedFlag', (r: any) => r.overrideLinkedFlag()],
                    ["overrideTrigger('url')", (r: any) => r.overrideTrigger('url')],
                ])('%s releases the fresh-start hold and ships', (_name, release) => {
                    vi.useFakeTimers().setSystemTime(new Date(startingTimestamp + 100))
                    const snapshot = emitInactiveEvent(startingTimestamp + 100, 'unknown')
                    vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)
                    expect(posthog.capture).not.toHaveBeenCalledWith('$snapshot', expect.anything(), expect.anything())

                    release(sessionRecording['_lazyLoadedSessionRecording'])

                    vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)
                    expect(posthog.capture).toHaveBeenCalledWith(
                        '$snapshot',
                        expect.objectContaining({ $snapshot_data: expect.arrayContaining([snapshot]) }),
                        expect.any(Object)
                    )
                })

                it('does not clear the hold on a re-entrant start() while a held epoch is live', () => {
                    const rotationTimestamp = rotateExternallyWhileUnknown()
                    const snapshot = emitInactiveEvent(rotationTimestamp + 100, 'unknown')

                    // e.g. a remote-config refresh calling start() again on the live recorder
                    sessionRecording['_lazyLoadedSessionRecording'].start()

                    vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)
                    expect(posthog.capture).not.toHaveBeenCalledWith('$snapshot', expect.anything(), expect.anything())
                    expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data).toContain(snapshot)
                })

                it('an event trigger match releases the hold even when its activation is a no-op', () => {
                    // triggerMatchType 'any': a URL trigger can satisfy the combined status
                    // before the error fires, so the activation is a no-op except for
                    // releasing the hold.
                    const rotationTimestamp = rotateExternallyWhileUnknown()
                    const snapshot = emitInactiveEvent(rotationTimestamp + 100, 'unknown')

                    vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)
                    expect(posthog.capture).not.toHaveBeenCalledWith('$snapshot', expect.anything(), expect.anything())

                    // no pending triggers in this setup, so this activation is a no-op beyond
                    // releasing the hold, mirroring the already-activated-by-url case
                    sessionRecording['_lazyLoadedSessionRecording']['_activateTrigger']('event', '$exception')

                    vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)
                    expect(posthog.capture).toHaveBeenCalledWith(
                        '$snapshot',
                        expect.objectContaining({
                            $session_id: rotatedSessionId,
                            $snapshot_data: expect.arrayContaining([snapshot]),
                        }),
                        expect.any(Object)
                    )
                })

                it('a URL trigger match does not release the hold', () => {
                    // URL triggers scope where recording is allowed, not whether anyone touched the session
                    const rotationTimestamp = rotateExternallyWhileUnknown()
                    const snapshot = emitInactiveEvent(rotationTimestamp + 100, 'unknown')

                    sessionRecording['_lazyLoadedSessionRecording']['_activateTrigger']('url', 'https://example.com')
                    vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)

                    expect(posthog.capture).not.toHaveBeenCalledWith('$snapshot', expect.anything(), expect.anything())
                    expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data).toContain(snapshot)
                })

                describe('V2 trigger groups', () => {
                    function applyV2Config(events: { name: string; properties?: any[] }[], urls?: any[]) {
                        sessionRecording.onRemoteConfig(
                            makeFlagsResponse({
                                sessionRecording: {
                                    endpoint: '/s/',
                                    version: 2,
                                    triggerGroups: [
                                        {
                                            id: 'group-1',
                                            name: 'Test Group',
                                            sampleRate: 1.0,
                                            conditions: {
                                                matchType: 'any',
                                                events,
                                                urls,
                                            },
                                        },
                                    ],
                                },
                            })
                        )
                    }

                    function expectHoldRetained(snapshot: eventWithTime) {
                        expect(sessionRecording['_lazyLoadedSessionRecording']['_isFlushHeld']).toEqual(true)
                        expect(posthog.capture).not.toHaveBeenCalledWith(
                            '$snapshot',
                            expect.anything(),
                            expect.anything()
                        )
                        expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data).toContain(snapshot)
                    }

                    it('an event trigger match releases the hold and ships under the rotated session id', () => {
                        applyV2Config([{ name: '$exception' }])

                        const rotationTimestamp = rotateExternallyWhileUnknown()
                        const snapshot = emitInactiveEvent(rotationTimestamp + 100, 'unknown')

                        vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)
                        expect(posthog.capture).not.toHaveBeenCalledWith(
                            '$snapshot',
                            expect.anything(),
                            expect.anything()
                        )

                        simpleEventEmitter.emit('eventCaptured', { event: '$exception', properties: {} })
                        vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)

                        expect(sessionRecording['_lazyLoadedSessionRecording']['_isFlushHeld']).toEqual(false)
                        vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)
                        expect(posthog.capture).toHaveBeenCalledWith(
                            '$snapshot',
                            expect.objectContaining({
                                $session_id: rotatedSessionId,
                                $snapshot_data: expect.arrayContaining([snapshot]),
                            }),
                            expect.any(Object)
                        )
                    })

                    it('an event trigger whose property filters do not match retains the hold', () => {
                        applyV2Config([
                            {
                                name: '$exception',
                                properties: [{ key: 'level', type: 'event', operator: 'exact', value: 'fatal' }],
                            },
                        ])

                        const rotationTimestamp = rotateExternallyWhileUnknown()
                        const snapshot = emitInactiveEvent(rotationTimestamp + 100, 'unknown')

                        simpleEventEmitter.emit('eventCaptured', {
                            event: '$exception',
                            properties: { level: 'warning' },
                        })
                        vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)

                        expectHoldRetained(snapshot)
                    })

                    it('a URL trigger activation does not release the hold', () => {
                        applyV2Config([], [{ url: 'test.com', matching: 'regex' }])
                        fakeNavigateTo('https://test.com/')

                        const rotationTimestamp = rotateExternallyWhileUnknown()
                        // the URL trigger matches on the next emitted event's trigger check
                        const snapshot = emitInactiveEvent(rotationTimestamp + 100, 'unknown')

                        // guard against a vacuous pass: 'sampled' is only reachable once a group's
                        // trigger status is 'trigger_activated' (triggerGroupsMatchSessionRecordingStatus)
                        expect(sessionRecording.status).toBe('sampled')

                        vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)

                        expectHoldRetained(snapshot)
                    })

                    it('releases a hold that begins after the initial-flush unhook optimization', () => {
                        // the eventCaptured hook unhooks itself once the initial flush completes;
                        // a rotation after that must still be releasable because start() builds a
                        // fresh strategy (and hook) for the rotation-born epoch
                        applyV2Config([{ name: '$exception' }])
                        const lazyRecorder = sessionRecording['_lazyLoadedSessionRecording']

                        simpleEventEmitter.emit('eventCaptured', { event: '$exception', properties: {} })
                        expect(sessionRecording.status).toBe('active')

                        vi.useFakeTimers().setSystemTime(new Date(startingTimestamp + 100))
                        emitActiveEvent(startingTimestamp + 100)
                        vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)
                        expect(posthog.capture).toHaveBeenCalledWith('$snapshot', expect.anything(), expect.anything())

                        // next captured event disconnects the hook on the pre-rotation strategy
                        simpleEventEmitter.emit('eventCaptured', { event: 'anything', properties: {} })
                        expect(lazyRecorder['_strategy']['_removeEventTriggerCaptureHook']).toBeUndefined()

                        // go confirmed-idle, then rotate externally into a held epoch
                        const idleTimestamp = startingTimestamp + 100 + RECORDING_IDLE_THRESHOLD_MS + 1000
                        vi.setSystemTime(new Date(idleTimestamp))
                        emitInactiveEvent(idleTimestamp, true)

                        sessionIdGeneratorMock.mockImplementation(() => 'late-rotated-session-id')
                        const rotationTimestamp = idleTimestamp + sessionManager['_sessionTimeoutMs'] + 1000
                        vi.setSystemTime(new Date(rotationTimestamp))
                        sessionManager.checkAndGetSessionAndWindowId(false, rotationTimestamp)
                        ;(posthog.capture as Mock).mockClear()

                        expect(lazyRecorder['_sessionId']).toEqual('late-rotated-session-id')
                        expect(lazyRecorder['_isFlushHeld']).toEqual(true)

                        const snapshot = emitInactiveEvent(rotationTimestamp + 100, 'unknown')
                        vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)
                        expect(posthog.capture).not.toHaveBeenCalledWith(
                            '$snapshot',
                            expect.anything(),
                            expect.anything()
                        )

                        simpleEventEmitter.emit('eventCaptured', { event: '$exception', properties: {} })
                        vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)

                        expect(lazyRecorder['_isFlushHeld']).toEqual(false)
                        vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)
                        expect(posthog.capture).toHaveBeenCalledWith(
                            '$snapshot',
                            expect.objectContaining({
                                $session_id: 'late-rotated-session-id',
                                $snapshot_data: expect.arrayContaining([snapshot]),
                            }),
                            expect.any(Object)
                        )
                    })
                })

                describe('select-policy inputs emitted without user interaction', () => {
                    const selectInput = (timestamp: number) => ({
                        type: INCREMENTAL_SNAPSHOT_EVENT_TYPE,
                        data: { source: 5, id: 1, text: 'redacted', isChecked: false },
                        timestamp,
                    })

                    it.each([
                        ['fresh start', () => startingTimestamp + 100],
                        ['rotation-born', () => rotateExternallyWhileUnknown()],
                    ])('retains the %s hold and stays idle-eligible', (_name, setup) => {
                        const timestamp = setup()
                        vi.useFakeTimers().setSystemTime(new Date(timestamp + 100))
                        ;(posthog.capture as Mock).mockClear()
                        const lazyRecorder = sessionRecording['_lazyLoadedSessionRecording']
                        const lastActivity = lazyRecorder['_lastActivityTimestamp']

                        const input = selectInput(timestamp + 100)
                        _emit(input, false, true)
                        vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)
                        lazyRecorder.stop()

                        expect(lazyRecorder['_isIdle']).toEqual('unknown')
                        expect(lazyRecorder['_lastActivityTimestamp']).toEqual(lastActivity)
                        expect(posthog.capture).not.toHaveBeenCalledWith(
                            '$snapshot',
                            expect.anything(),
                            expect.anything()
                        )
                    })

                    it('still releases the hold for an ordinary input', () => {
                        vi.useFakeTimers().setSystemTime(new Date(startingTimestamp + 100))
                        ;(posthog.capture as Mock).mockClear()

                        const input = selectInput(startingTimestamp + 100)
                        _emit(input, false)
                        vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)

                        expect(sessionRecording['_lazyLoadedSessionRecording']['_isIdle']).toEqual(false)
                        expect(posthog.capture).toHaveBeenCalledWith(
                            '$snapshot',
                            expect.objectContaining({ $snapshot_data: expect.arrayContaining([input]) }),
                            expect.any(Object)
                        )
                    })
                })

                it('does not hold a windowId-only restart (no session rotation)', () => {
                    const lazyRecorder = sessionRecording['_lazyLoadedSessionRecording']
                    expect(lazyRecorder['_isIdle']).toEqual('unknown')
                    vi.useFakeTimers().setSystemTime(new Date(startingTimestamp + 100))
                    ;(posthog.capture as Mock).mockClear()

                    lazyRecorder['_windowId'] = 'stale-window-id'
                    emitInactiveEvent(startingTimestamp + 100, 'unknown')

                    const snapshot = emitInactiveEvent(startingTimestamp + 200, 'unknown')
                    vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)

                    expect(posthog.capture).toHaveBeenCalledWith(
                        '$snapshot',
                        expect.objectContaining({ $snapshot_data: expect.arrayContaining([snapshot]) }),
                        expect.any(Object)
                    )
                })

                it('ships nothing when recording is stopped (opt-out) with a held epoch', () => {
                    const rotationTimestamp = rotateExternallyWhileUnknown()
                    emitInactiveEvent(rotationTimestamp + 100, 'unknown')

                    sessionRecording.stopRecording()

                    expect(posthog.capture).not.toHaveBeenCalledWith('$snapshot', expect.anything(), expect.anything())
                })

                describe('reporting the hold', () => {
                    // a held epoch reads as 'active' but uploads nothing, so the hold has to
                    // report itself or support cannot tell it from a working recording
                    const holdReason = () =>
                        sessionRecording['_lazyLoadedSessionRecording'].sdkDebugProperties
                            .$sdk_debug_replay_flush_hold_reason

                    it('names a fresh-start hold on captured events while the status still reads active', () => {
                        vi.useFakeTimers().setSystemTime(new Date(startingTimestamp + 100))
                        emitInactiveEvent(startingTimestamp + 100, 'unknown')
                        vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)

                        expect(posthog.capture).not.toHaveBeenCalledWith(
                            '$snapshot',
                            expect.anything(),
                            expect.anything()
                        )
                        expect(sessionRecording.status).toEqual('active')
                        expect(holdReason()).toEqual('no_interaction_since_recording_started')
                    })

                    it('honours an override during rrweb startup in a rotated session', () => {
                        const lazy = sessionRecording['_lazyLoadedSessionRecording']
                        const record = assignableWindow.__PosthogExtensions__!.rrweb!.record as Mock
                        let duringStart: unknown
                        record.mockImplementationOnce(({ emit }) => {
                            _emit = emit
                            duringStart = holdReason()
                            lazy.overrideSampling()
                            return () => {}
                        })

                        rotateExternallyWhileUnknown()

                        expect(duringStart).toBe('no_interaction_since_session_rotated')
                        expect(holdReason()).toBeUndefined()
                    })

                    it('names a rotation-born hold, and stops naming it once the hold releases', () => {
                        const rotationTimestamp = rotateExternallyWhileUnknown()
                        emitInactiveEvent(rotationTimestamp + 100, 'unknown')

                        expect(holdReason()).toEqual('no_interaction_since_session_rotated')

                        emitActiveEvent(rotationTimestamp + 200)
                        vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)

                        expect(holdReason()).toBeUndefined()
                    })

                    it('logs the hold reason once per held epoch', () => {
                        assignableWindow.POSTHOG_DEBUG = true
                        const logSpy = vi.spyOn(window!.console, 'log').mockImplementation(() => {})

                        const rotationTimestamp = rotateExternallyWhileUnknown()
                        emitInactiveEvent(rotationTimestamp + 100, 'unknown')
                        emitInactiveEvent(rotationTimestamp + 200, 'unknown')
                        vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)

                        // the logger prepends a prefix arg, so the message is the second call arg
                        const holdLogs = logSpy.mock.calls.filter(
                            (call) => typeof call[1] === 'string' && call[1].includes('holding buffer')
                        )
                        expect(holdLogs).toHaveLength(1)
                        expect(holdLogs[0][1]).toContain('no_interaction_since_session_rotated')

                        logSpy.mockRestore()
                        assignableWindow.POSTHOG_DEBUG = undefined
                    })

                    it('logs a new held epoch after an explicit stop and restart in the same session', () => {
                        assignableWindow.POSTHOG_DEBUG = true
                        const logSpy = vi.spyOn(window!.console, 'log').mockImplementation(() => {})
                        const lazyRecorder = sessionRecording['_lazyLoadedSessionRecording']

                        lazyRecorder.stop()
                        logSpy.mockClear()
                        lazyRecorder.start()

                        const holdLogs = logSpy.mock.calls.filter(
                            (call) => typeof call[1] === 'string' && call[1].includes('holding buffer')
                        )
                        expect(holdLogs).toHaveLength(1)
                        expect(holdLogs[0][1]).toContain('no_interaction_since_recording_started')

                        logSpy.mockRestore()
                        assignableWindow.POSTHOG_DEBUG = undefined
                    })

                    it('logs only the rotation reason on consecutive rotations', () => {
                        assignableWindow.POSTHOG_DEBUG = true
                        const logSpy = vi.spyOn(window!.console, 'log').mockImplementation(() => {})

                        const firstRotationTimestamp = rotateExternallyWhileUnknown()
                        emitInactiveEvent(firstRotationTimestamp + 100, 'unknown')

                        sessionIdGeneratorMock.mockImplementation(() => 'second-rotated-session-id')
                        const secondRotationTimestamp =
                            firstRotationTimestamp + sessionManager['_sessionTimeoutMs'] + 1000
                        vi.useFakeTimers().setSystemTime(new Date(secondRotationTimestamp))
                        logSpy.mockClear()
                        sessionManager.checkAndGetSessionAndWindowId(false, secondRotationTimestamp)

                        const holdLogs = logSpy.mock.calls.filter(
                            (call) => typeof call[1] === 'string' && call[1].includes('holding buffer')
                        )
                        expect(holdLogs).toHaveLength(1)
                        expect(holdLogs[0][1]).toContain('no_interaction_since_session_rotated')

                        logSpy.mockRestore()
                        assignableWindow.POSTHOG_DEBUG = undefined
                    })

                    // the sdkDebugProperties getter keeps running after stop()/discard() (the
                    // recorder is torn down but not dropped), so the hold reason has to clear or a
                    // stopped recorder keeps blaming user inactivity on every later captured event
                    it('stops naming the hold once the recorder is stopped (opt-out)', () => {
                        vi.useFakeTimers().setSystemTime(new Date(startingTimestamp + 100))
                        emitInactiveEvent(startingTimestamp + 100, 'unknown')
                        expect(holdReason()).toEqual('no_interaction_since_recording_started')

                        sessionRecording['_lazyLoadedSessionRecording'].stop()

                        expect(holdReason()).toBeUndefined()
                    })

                    it('stops naming the hold immediately while queued compression drains', async () => {
                        const lazyRecorder = sessionRecording['_lazyLoadedSessionRecording']
                        expect(holdReason()).toEqual('no_interaction_since_recording_started')

                        lazyRecorder['_queuedCompressionEvents'] = 1
                        let resolveDrain: () => void = () => {}
                        const compressionQueue = new Promise<void>((resolve) => {
                            resolveDrain = resolve
                        })
                        lazyRecorder['_compressionQueue'] = compressionQueue

                        lazyRecorder.stop()

                        expect(lazyRecorder['_isStoppingAfterCompression']).toBe(true)
                        const reasonImmediatelyAfterStop = holdReason()
                        resolveDrain()
                        await compressionQueue
                        await Promise.resolve()
                        await Promise.resolve()

                        expect(reasonImmediatelyAfterStop).toBeUndefined()
                    })

                    it('stops naming the hold once the recorder is discarded', () => {
                        vi.useFakeTimers().setSystemTime(new Date(startingTimestamp + 100))
                        emitInactiveEvent(startingTimestamp + 100, 'unknown')
                        expect(holdReason()).toEqual('no_interaction_since_recording_started')

                        sessionRecording['_lazyLoadedSessionRecording'].discard()

                        expect(holdReason()).toBeUndefined()
                    })
                })
            })

            describe('recording volume invariants', () => {
                // Billing-level invariants over long simulated timelines. The mechanics of
                // holding rotation-born sessions are covered above; these assert the outcome
                // that matters regardless of mechanism: how many recordings a tab ships.

                function shippedSessionIds(): Set<string> {
                    return new Set(
                        (posthog.capture as Mock).mock.calls
                            .filter(([eventName]) => eventName === '$snapshot')
                            .map(([, properties]) => properties.$session_id)
                    )
                }

                function emitInactiveWithoutAssertion(activityTimestamp: number): void {
                    _emit({
                        event: 123,
                        type: INCREMENTAL_SNAPSHOT_EVENT_TYPE,
                        data: { source: 0, adds: [], attributes: [], removes: [], texts: [] },
                        timestamp: activityTimestamp,
                    })
                }

                // An idle tab rotates through two distinct paths, and both must stay silent:
                // - organic: the recorder's own per-emit readOnly session check enforces the
                //   24 hour cap (one rotation per day of pure idleness)
                // - external: another caller rotates the session on the activity timeout
                //   (a sibling tab, or any non-readonly check every ~30 idle minutes); the
                //   recorder hears it via the session manager listener. This is the Jul 2026
                //   incident path: one billed recording per external rotation, unbounded.
                function runOrganicIdleEmits(fromTimestamp: number, days: number): void {
                    let timestamp = fromTimestamp
                    const endTimestamp = fromTimestamp + days * 24 * 60 * 60 * 1000
                    sessionIdGeneratorMock.mockClear()
                    sessionIdGeneratorMock.mockImplementation(() => `volume-organic-${uuidv7()}`)
                    while (timestamp < endTimestamp) {
                        timestamp += sessionManager['_sessionTimeoutMs'] + 1000
                        vi.setSystemTime(new Date(timestamp))
                        emitInactiveWithoutAssertion(timestamp)
                        vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)
                    }
                    // the readOnly per-emit check must rotate at each 24 hour cap; if this
                    // stops happening, idle tabs accrete multi-day recordings again
                    expect(sessionIdGeneratorMock.mock.calls.length).toBeGreaterThanOrEqual(days)
                }

                function runExternalRotations(fromTimestamp: number, days: number): number {
                    let timestamp = fromTimestamp
                    const endTimestamp = fromTimestamp + days * 24 * 60 * 60 * 1000
                    let rotationCount = 0
                    sessionIdGeneratorMock.mockClear()
                    sessionIdGeneratorMock.mockImplementation(() => `volume-external-${uuidv7()}`)
                    while (timestamp < endTimestamp) {
                        timestamp += sessionManager['_sessionTimeoutMs'] + 1000
                        rotationCount++
                        vi.setSystemTime(new Date(timestamp))
                        sessionManager.checkAndGetSessionAndWindowId(false, timestamp)
                        emitInactiveWithoutAssertion(timestamp + 10)
                        vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)
                    }
                    // guard against a silent no-op loop: every step must have rotated the session
                    expect(sessionIdGeneratorMock).toHaveBeenCalledTimes(rotationCount)
                    return rotationCount
                }

                beforeEach(() => {
                    vi.useFakeTimers().setSystemTime(new Date(startingTimestamp))
                })

                it('a purely idle tab ships zero recordings across three days of cap rotations', () => {
                    runOrganicIdleEmits(startingTimestamp, 3)

                    expect(shippedSessionIds()).toEqual(new Set())
                })

                it('a tab whose session is rotated externally every idle timeout ships zero recordings across three days', () => {
                    const rotations = runExternalRotations(startingTimestamp, 3)

                    expect(rotations).toBeGreaterThan(100)
                    expect(shippedSessionIds()).toEqual(new Set())
                })

                it('a single interaction ships exactly one session and later idle rotations add none', () => {
                    emitActiveEvent(startingTimestamp + 100)
                    vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)
                    expect(shippedSessionIds()).toEqual(new Set([sessionId]))

                    const rotations = runExternalRotations(startingTimestamp + 100, 2)

                    expect(rotations).toBeGreaterThan(50)
                    expect(shippedSessionIds()).toEqual(new Set([sessionId]))
                })

                it('rotations that survive on a TTL-expired remote config still ship zero recordings without interaction', () => {
                    const preservedConfig = posthog.get_property(SESSION_RECORDING_REMOTE_CONFIG) as any
                    posthog.persistence?.register({
                        [SESSION_RECORDING_REMOTE_CONFIG]: {
                            ...preservedConfig,
                            cache_timestamp: Date.now() - RECORDING_REMOTE_CONFIG_TTL_MS - 1,
                        },
                    })

                    const rotations = runExternalRotations(startingTimestamp, 2)

                    expect(rotations).toBeGreaterThan(50)
                    expect(shippedSessionIds()).toEqual(new Set())
                })

                it('a held epoch that overflows its buffer still ships zero recordings without interaction', () => {
                    // a background tab whose DOM mutates past the size cap must not start
                    // shipping: the cap stops collection, and the retained data only ships
                    // on a release, which an interaction or override must still trigger
                    const lazy = sessionRecording['_lazyLoadedSessionRecording']
                    sessionRecording.onRRwebEmit(createFullSnapshot({ timestamp: Date.now() }) as eventWithTime)
                    lazy['_buffer'].size = RECORDING_MAX_EVENT_SIZE - 1
                    sessionRecording.onRRwebEmit(
                        createIncrementalSnapshot({
                            timestamp: Date.now(),
                            data: { source: 0 } as any,
                        }) as eventWithTime
                    )
                    expect(lazy['_isHeldBufferOverflowed']).toEqual(true)

                    const rotations = runExternalRotations(startingTimestamp, 1)

                    expect(rotations).toBeGreaterThan(20)
                    expect(shippedSessionIds()).toEqual(new Set())
                })

                // The Jul 2026 idle-rotation family: an idle tab rotates, the markers for the
                // rotation land in the new session's empty buffer, and shipping them opens a
                // recording that bills the customer and plays back as nothing.
                function rotateToASessionWithNoContent(): void {
                    const rotateAt = startingTimestamp + sessionManager['_sessionTimeoutMs'] + 1000
                    vi.setSystemTime(new Date(rotateAt))
                    sessionIdGeneratorMock.mockImplementation(() => 'rotated-empty-session')
                    sessionManager.checkAndGetSessionAndWindowId(false, rotateAt)
                    releaseInteractionHold()
                    ;(posthog.capture as Mock).mockClear()
                }

                it.each([
                    ['idle markers alone never open a recording', 'sessionIdle', 0],
                    ['session-linking markers still open one, the chain needs them', '$session_ending', 1],
                ])('%s', (_name, tag, expectedRecordings) => {
                    rotateToASessionWithNoContent()

                    _emit(createCustomSnapshot({ timestamp: Date.now() }, {}, tag as string))
                    sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()

                    expect(shippedSessionIds().size).toEqual(expectedRecordings)
                })

                it('drops held markers once they pass the buffer size cap', () => {
                    rotateToASessionWithNoContent()
                    const lazy = sessionRecording['_lazyLoadedSessionRecording']

                    _emit(createCustomSnapshot({ timestamp: Date.now() }, {}, 'sessionIdle'))
                    lazy['_buffer'].size = RECORDING_MAX_EVENT_SIZE + 1
                    lazy['_flushBuffer']()

                    expect(shippedSessionIds().size).toEqual(0)
                    expect(lazy['_buffer'].data).toEqual([])
                })

                it('holds idle markers until content arrives, then ships them with it', () => {
                    rotateToASessionWithNoContent()

                    _emit(createCustomSnapshot({ timestamp: Date.now() }, {}, 'sessionIdle'))
                    sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()
                    expect(shippedSessionIds().size).toEqual(0)

                    _emit(createFullSnapshot({ timestamp: Date.now() }))
                    sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()

                    const shipped = (posthog.capture as Mock).mock.calls.filter(([name]) => name === '$snapshot')
                    expect(shipped).toHaveLength(1)
                    expect((shipped[0][1].$snapshot_data as any[]).map((e) => e.type)).toEqual([
                        EventType.Custom,
                        EventType.FullSnapshot,
                    ])
                })

                it("a session rotation adopted mid-flush does not ship the new epoch's buffer", () => {
                    // Production rrweb delivers addCustomEvent synchronously through emit, which is
                    // what makes rotation adoption re-entrant.
                    _addCustomEvent.mockImplementation((tag: string, payload: any) => {
                        _emit({ type: EventType.Custom, data: { tag, payload }, timestamp: Date.now() })
                    })
                    try {
                        const lazy = sessionRecording['_lazyLoadedSessionRecording']!
                        emitActiveEvent(startingTimestamp + 100)
                        vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)
                        ;(posthog.capture as Mock).mockClear()

                        const rotateAt = startingTimestamp + sessionManager['_sessionTimeoutMs'] + 1000
                        vi.setSystemTime(new Date(rotateAt))
                        sessionIdGeneratorMock.mockImplementation(() => 'toctou-rotated-session')

                        // The flush consults the session manager after its hold and content checks
                        // (sampling, minimum duration, status). In production that consultation can
                        // adopt a pending rotation and re-enter the recorder; inject the same
                        // re-entry at the same point.
                        const strategy = lazy['_strategy']!
                        const originalEnsure = strategy.ensureSamplingDecision.bind(strategy)
                        vi.spyOn(strategy, 'ensureSamplingDecision').mockImplementation((sid: string) => {
                            sessionManager.checkAndGetSessionAndWindowId(false, rotateAt)
                            return originalEnsure(sid)
                        })

                        lazy['_flushBuffer']()

                        // the re-entrant pass holds the rotation-born epoch; the outer flush, which
                        // validated the old empty buffer, must not ship the rebound one
                        const rotatedShips = (posthog.capture as Mock).mock.calls
                            .filter(([name]) => name === '$snapshot')
                            .filter(([, props]) => props.$session_id === 'toctou-rotated-session')
                        expect(rotatedShips).toEqual([])
                    } finally {
                        _addCustomEvent.mockReset()
                    }
                })

                it('a rotation adopted mid-flush does not get the new buffer cleared or relabeled by the capture path', () => {
                    _addCustomEvent.mockImplementation((tag: string, payload: any) => {
                        _emit({ type: EventType.Custom, data: { tag, payload }, timestamp: Date.now() })
                    })
                    try {
                        const lazy = sessionRecording['_lazyLoadedSessionRecording']!
                        emitActiveEvent(startingTimestamp + 100)
                        vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)
                        ;(posthog.capture as Mock).mockClear()

                        const rotateAt = startingTimestamp + sessionManager['_sessionTimeoutMs'] + 1000
                        vi.setSystemTime(new Date(rotateAt))
                        sessionIdGeneratorMock.mockImplementation(() => 'toctou-rotated-session')
                        const strategy = lazy['_strategy']!
                        const originalEnsure = strategy.ensureSamplingDecision.bind(strategy)
                        vi.spyOn(strategy, 'ensureSamplingDecision').mockImplementation((sid: string) => {
                            sessionManager.checkAndGetSessionAndWindowId(false, rotateAt)
                            return originalEnsure(sid)
                        })

                        // a lifecycle event targeted at another session forces the capture path to
                        // flush and then rebind the buffer with the event's pre-rotation target ids
                        _emit(
                            createCustomSnapshot(
                                { timestamp: rotateAt },
                                { currentSessionId: 'other-session', currentWindowId: 'other-window' },
                                '$session_ending'
                            )
                        )

                        // the rotation-born epoch keeps its own identity: not relabeled with the
                        // stale target, and nothing shipped under it
                        expect(lazy['_buffer'].sessionId).not.toEqual('other-session')
                        const rotatedShips = (posthog.capture as Mock).mock.calls
                            .filter(([name]) => name === '$snapshot')
                            .filter(([, props]) => props.$session_id === 'toctou-rotated-session')
                        expect(rotatedShips).toEqual([])
                    } finally {
                        _addCustomEvent.mockReset()
                    }
                })

                it('an interaction after many idle rotations ships one session, not the held backlog', () => {
                    runExternalRotations(startingTimestamp, 1)

                    const interactionTimestamp = Date.now() + 1000
                    vi.setSystemTime(new Date(interactionTimestamp))
                    emitActiveEvent(interactionTimestamp)
                    vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)

                    const shipped = shippedSessionIds()
                    expect(shipped.size).toEqual(1)
                    expect(shipped).toEqual(new Set([sessionRecording['_lazyLoadedSessionRecording']['_sessionId']]))
                })

                it('a continuously active tab rotates at the 24 hour cap and no shipped session spans longer', () => {
                    const hourInMillis = 60 * 60 * 1000
                    const dayInMillis = 24 * hourInMillis
                    sessionIdGeneratorMock.mockImplementation(() => `volume-active-${uuidv7()}`)

                    // activity every 10 minutes keeps the session inside the 30 minute
                    // activity timeout, so the only legitimate rotation is the 24 hour cap
                    const stepMillis = 10 * 60 * 1000
                    let timestamp = startingTimestamp
                    const endTimestamp = startingTimestamp + 50 * hourInMillis
                    while (timestamp < endTimestamp) {
                        timestamp += stepMillis
                        vi.setSystemTime(new Date(timestamp))
                        emitActiveEvent(timestamp, false)
                        vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)
                    }

                    const spanBySession = new Map<string, { min: number; max: number }>()
                    for (const [eventName, properties] of (posthog.capture as Mock).mock.calls) {
                        if (eventName !== '$snapshot') continue
                        for (const event of properties.$snapshot_data as eventWithTime[]) {
                            const span = spanBySession.get(properties.$session_id) ?? {
                                min: event.timestamp,
                                max: event.timestamp,
                            }
                            span.min = Math.min(span.min, event.timestamp)
                            span.max = Math.max(span.max, event.timestamp)
                            spanBySession.set(properties.$session_id, span)
                        }
                    }

                    // 50 active hours must rotate at the cap into at least two sessions
                    expect(spanBySession.size).toBeGreaterThanOrEqual(2)
                    for (const [, span] of spanBySession) {
                        expect(span.max - span.min).toBeLessThanOrEqual(dayInMillis)
                    }
                })
            })

            it('takes a full snapshot for the new session on a second idle rotation without user interaction', () => {
                // Regression test for #4202, reported production sequence: interaction, idle,
                // rotation (restart leaves _isIdle 'unknown'), no further interaction, second
                // rotation. The second rotation must also restart the recorder.
                const recordMock = assignableWindow.__PosthogExtensions__.rrweb.record as Mock
                const lazyRecorder = sessionRecording['_lazyLoadedSessionRecording']

                emitActiveEvent(startingTimestamp + 100)
                emitInactiveEvent(startingTimestamp + RECORDING_IDLE_THRESHOLD_MS + 1000, true)

                sessionIdGeneratorMock.mockClear()
                sessionIdGeneratorMock.mockImplementation(() => 'second-session-id')
                const firstRotationTimestamp = sessionManager['_sessionTimeoutMs'] + startingTimestamp + 1000
                vi.useFakeTimers().setSystemTime(new Date(firstRotationTimestamp))
                sessionManager.checkAndGetSessionAndWindowId(false, firstRotationTimestamp)

                // first rotation while confirmed idle restarts and leaves _isIdle 'unknown'
                expect(lazyRecorder['_sessionId']).toEqual('second-session-id')
                expect(recordMock).toHaveBeenCalledTimes(2)
                expect(lazyRecorder['_isIdle']).toEqual('unknown')

                // the restarted rrweb ships its initial full snapshot; still no user interaction
                _emit(createFullSnapshot({ timestamp: firstRotationTimestamp + 10 }))
                emitInactiveEvent(firstRotationTimestamp + 20, 'unknown')
                expect(lazyRecorder['_buffer'].sessionId).toEqual('second-session-id')

                sessionIdGeneratorMock.mockImplementation(() => 'third-session-id')
                const secondRotationTimestamp = sessionManager['_sessionTimeoutMs'] + firstRotationTimestamp + 1000
                vi.useFakeTimers().setSystemTime(new Date(secondRotationTimestamp))
                const { sessionId: newSessionId } = sessionManager.checkAndGetSessionAndWindowId(
                    false,
                    secondRotationTimestamp
                )
                expect(newSessionId).toEqual('third-session-id')

                // the second rotation must restart the recorder too
                expect(recordMock).toHaveBeenCalledTimes(3)
                expect(lazyRecorder['_sessionId']).toEqual('third-session-id')

                // and the new session's full snapshot is attributed to it
                _emit(createFullSnapshot({ timestamp: secondRotationTimestamp + 10 }))
                expect(lazyRecorder['_buffer'].sessionId).toEqual('third-session-id')
                expect(lazyRecorder['_lastFullSnapshotSessionId']).toEqual('third-session-id')
            })

            it('re-syncs a stale session id from the session manager while _isIdle is unknown', () => {
                // If the recorder's session id ever diverges from the session manager while no
                // user interaction has confirmed activity, the next event must re-sync and
                // restart rather than shipping events under the stale id.
                const lazyRecorder = sessionRecording['_lazyLoadedSessionRecording']
                const recordMock = assignableWindow.__PosthogExtensions__.rrweb.record as Mock
                expect(lazyRecorder['_isIdle']).toEqual('unknown')
                const realSessionId = lazyRecorder['_sessionId']
                lazyRecorder['_sessionId'] = 'stale-session-id'

                emitInactiveEvent(startingTimestamp + 100, 'unknown')

                expect(lazyRecorder['_sessionId']).toEqual(realSessionId)
                expect(recordMock).toHaveBeenCalledTimes(2)
            })

            it('restarts only once when the $session_id_change emit drives the restart re-entrantly', () => {
                // Production rrweb delivers addCustomEvent synchronously through emit, so the
                // $session_id_change custom event emitted inside _onSessionIdCallback re-enters
                // _updateWindowAndSessionIds, which adopts the rotated ids and restarts. The
                // callback must then not restart a second time.
                _addCustomEvent.mockImplementation((tag: string, payload: any) => {
                    _emit({ type: EventType.Custom, data: { tag, payload }, timestamp: Date.now() })
                })
                try {
                    const recordMock = assignableWindow.__PosthogExtensions__.rrweb.record as Mock
                    expect(sessionRecording['_lazyLoadedSessionRecording']['_isIdle']).toEqual('unknown')
                    expect(recordMock).toHaveBeenCalledTimes(1)

                    sessionIdGeneratorMock.mockClear()
                    const rotatedSessionId = 'reentrant-rotated-session-id'
                    sessionIdGeneratorMock.mockImplementation(() => rotatedSessionId)

                    const rotationTimestamp = sessionManager['_sessionTimeoutMs'] + startingTimestamp + 1000
                    vi.useFakeTimers().setSystemTime(new Date(rotationTimestamp))
                    sessionManager.checkAndGetSessionAndWindowId(false, rotationTimestamp)

                    expect(sessionRecording['_lazyLoadedSessionRecording']['_sessionId']).toEqual(rotatedSessionId)
                    expect(sessionRecording['_lazyLoadedSessionRecording']['_isIdle']).toEqual('unknown')
                    // exactly one restart: the initial start plus a single re-record for the rotation
                    expect(recordMock).toHaveBeenCalledTimes(2)
                } finally {
                    _addCustomEvent.mockReset()
                }
            })

            it.each([
                ['idle is detected on wake', false],
                ['idle was detected before the tab slept', true],
            ])(
                'attributes the backdated sessionIdle marker to the session that went idle, not a rotation-born session, when %s',
                (_, idleBeforeWake) => {
                    const recordMock = assignableWindow.__PosthogExtensions__.rrweb.record as Mock
                    _addCustomEvent.mockImplementation((tag: string, payload: any) => {
                        _emit({ type: EventType.Custom, data: { tag, payload }, timestamp: Date.now() })
                    })
                    // rrweb takes Meta and FullSnapshot synchronously inside record()
                    recordMock.mockImplementation(({ emit }) => {
                        _emit = emit
                        emit(createMetaSnapshot({ timestamp: Date.now() }))
                        emit(createFullSnapshot({ timestamp: Date.now() }))
                        return () => {}
                    })
                    try {
                        const lazy = sessionRecording['_lazyLoadedSessionRecording']!
                        vi.useFakeTimers().setSystemTime(new Date(startingTimestamp + 100))
                        emitActiveEvent(startingTimestamp + 100)
                        _emit(createFullSnapshot({ timestamp: startingTimestamp + 110 }))
                        vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)
                        if (idleBeforeWake) {
                            const idleTimestamp = startingTimestamp + RECORDING_IDLE_THRESHOLD_MS + 1000
                            vi.setSystemTime(new Date(idleTimestamp))
                            emitInactiveEvent(idleTimestamp, true)
                        }

                        const rotatedSessionId = 'wake-rotated-session-id'
                        sessionIdGeneratorMock.mockImplementation(() => rotatedSessionId)
                        const wakeTimestamp = startingTimestamp + 97 * 60 * 1000
                        vi.setSystemTime(new Date(wakeTimestamp))
                        sessionManager.checkAndGetSessionAndWindowId(false, wakeTimestamp)
                        expect(lazy['_sessionId']).toEqual(rotatedSessionId)

                        expect(posthog.capture).toHaveBeenCalledWith(
                            '$snapshot',
                            expect.objectContaining({
                                $session_id: sessionId,
                                $snapshot_data: expect.arrayContaining([
                                    expect.objectContaining({ data: expect.objectContaining({ tag: 'sessionIdle' }) }),
                                ]),
                            }),
                            expect.any(Object)
                        )

                        const newEpochEvents: any[] = [
                            ...(posthog.capture as Mock).mock.calls
                                .filter(
                                    ([name, props]) => name === '$snapshot' && props.$session_id === rotatedSessionId
                                )
                                .flatMap(([, props]) => props.$snapshot_data),
                            ...lazy['_buffer'].data,
                        ]
                        expect(lazy['_buffer'].sessionId).toEqual(rotatedSessionId)
                        expect(newEpochEvents.map((e) => e.type)).toEqual(
                            expect.arrayContaining([META_EVENT_TYPE, FULL_SNAPSHOT_EVENT_TYPE])
                        )
                        newEpochEvents.forEach((e) => {
                            expect(e.data?.tag).not.toEqual('sessionIdle')
                            expect(e.timestamp).toBeGreaterThanOrEqual(wakeTimestamp)
                        })
                    } finally {
                        _addCustomEvent.mockReset()
                    }
                }
            )

            it('stops collecting a held buffer at the size cap but keeps its data for the release', () => {
                vi.useFakeTimers().setSystemTime(new Date(startingTimestamp + 100))
                expect(sessionRecording['_lazyLoadedSessionRecording']['_isIdle']).toEqual('unknown')

                const firstEvent = createFullSnapshot({ timestamp: startingTimestamp + 100 })
                sessionRecording.onRRwebEmit(firstEvent as eventWithTime)

                // fake having a large buffer, as the idle === true counterpart test does
                sessionRecording['_lazyLoadedSessionRecording']['_buffer'].size = RECORDING_MAX_EVENT_SIZE - 1
                sessionRecording.onRRwebEmit(createCustomSnapshot({}) as eventWithTime)

                // a tab nobody touched must not ship a billable recording, and its held
                // buffer must not grow unbounded — collecting stops but the held data
                // survives, so a release ships the epoch from its start
                expect(posthog.capture).not.toHaveBeenCalledWith('$snapshot', expect.anything(), expect.anything())
                expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data).toContain(firstEvent)

                // post-cap events are not collected
                const bufferLengthAfterCap = sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data.length
                sessionRecording.onRRwebEmit(createCustomSnapshot({}) as eventWithTime)
                expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data.length).toEqual(
                    bufferLengthAfterCap
                )

                // an interaction release ships the retained data and takes a fresh full
                // snapshot to bridge the gap between cap and release
                const takeFullSnapshot = assignableWindow.__PosthogExtensions__.rrweb.record.takeFullSnapshot as Mock
                takeFullSnapshot.mockClear()
                emitActiveEvent(startingTimestamp + 200)
                expect(takeFullSnapshot).toHaveBeenCalledTimes(1)

                vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)
                expect(posthog.capture).toHaveBeenCalledWith(
                    '$snapshot',
                    expect.objectContaining({
                        $snapshot_data: expect.arrayContaining([firstEvent as any]),
                    }),
                    expect.any(Object)
                )
            })

            it('ships an overflowed fresh-start hold on clean unload like any other fresh-start hold', () => {
                vi.useFakeTimers().setSystemTime(new Date(startingTimestamp + 100))

                const firstEvent = createFullSnapshot({ timestamp: startingTimestamp + 100 })
                sessionRecording.onRRwebEmit(firstEvent as eventWithTime)
                sessionRecording['_lazyLoadedSessionRecording']['_buffer'].size = RECORDING_MAX_EVENT_SIZE - 1
                sessionRecording.onRRwebEmit(createCustomSnapshot({}) as eventWithTime)
                ;(posthog.capture as Mock).mockClear()

                // nothing shipped while held
                expect(posthog.capture).not.toHaveBeenCalledWith('$snapshot', expect.anything(), expect.anything())

                sessionRecording['_lazyLoadedSessionRecording']['_onBeforeUnload']()

                expect(posthog.capture).toHaveBeenCalledWith(
                    '$snapshot',
                    expect.objectContaining({
                        $snapshot_data: expect.arrayContaining([firstEvent as any]),
                    }),
                    expect.any(Object)
                )
            })

            it('an overflowed fresh-start hold released by a cancelled unload still heals on the next interaction', () => {
                // beforeunload fires, the release runs, then the navigation is cancelled and
                // the page keeps running: the overflow gap needs a recovery full snapshot
                // on the next interaction, or post-cap incrementals apply to stale DOM
                vi.useFakeTimers().setSystemTime(new Date(startingTimestamp + 100))
                const lazy = sessionRecording['_lazyLoadedSessionRecording']
                const takeFullSnapshot = assignableWindow.__PosthogExtensions__.rrweb.record.takeFullSnapshot as Mock

                sessionRecording.onRRwebEmit(
                    createFullSnapshot({ timestamp: startingTimestamp + 100 }) as eventWithTime
                )
                lazy['_buffer'].size = RECORDING_MAX_EVENT_SIZE - 1
                sessionRecording.onRRwebEmit(createCustomSnapshot({}) as eventWithTime)
                expect(lazy['_isHeldBufferOverflowed']).toEqual(true)

                // unload releases the hold and heals the cap gap immediately, so a
                // cancelled navigation resumes a playable recording without waiting
                // for the next interaction
                takeFullSnapshot.mockClear()
                lazy['_onBeforeUnload']()
                expect(lazy['_isHeldBufferOverflowed']).toEqual(false)
                expect(takeFullSnapshot).toHaveBeenCalledTimes(1)

                // the next interaction takes no second snapshot
                emitActiveEvent(startingTimestamp + 500)
                expect(takeFullSnapshot).toHaveBeenCalledTimes(1)
            })

            it('holds the buffer of a background tab that never sees interaction', () => {
                vi.useFakeTimers().setSystemTime(new Date(startingTimestamp + 100))

                const snapshot = emitInactiveEvent(startingTimestamp + 100, 'unknown')
                expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data).toContain(snapshot)
                expect(posthog.capture).not.toHaveBeenCalled()

                vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)

                // nothing ships on the timer — nobody has interacted with this tab, so
                // shipping would bill a recording nobody asked for; data stays buffered
                expect(posthog.capture).not.toHaveBeenCalledWith('$snapshot', expect.anything(), expect.anything())
                expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data).toContain(snapshot)

                // first interaction releases the hold; the normal cadence ships the whole buffer
                const interaction = emitActiveEvent(startingTimestamp + 200)
                vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT)
                expect(posthog.capture).toHaveBeenCalledWith(
                    '$snapshot',
                    expect.objectContaining({
                        $session_id: sessionId,
                        $snapshot_data: [snapshot, interaction],
                    }),
                    expect.any(Object)
                )
            })

            it('recorder follows an adopted sibling-tab session id (does not record under the stale id)', () => {
                // Regression for cross-tab session adoption: when this tab is idle and a
                // sibling tab has kept the session alive (here under a different id), the
                // idle check ADOPTS the sibling's id instead of rotating. The recorder must
                // switch to the adopted id so its snapshots are stamped with the live
                // session, not this tab's stale one — otherwise the replay splits.
                config.persistence_save_debounce_ms = 250 // enable the cross-tab hardening (emit on adoption)
                try {
                    const firstActivityTimestamp = startingTimestamp + 100
                    const idleTriggerTimestamp = startingTimestamp + RECORDING_IDLE_THRESHOLD_MS + 1000
                    // past this tab's own session timeout, so its first idle check fires
                    const checkTimestamp = sessionManager['_sessionTimeoutMs'] + startingTimestamp + 1000

                    emitActiveEvent(firstActivityTimestamp)
                    const firstSessionId = sessionRecording['_lazyLoadedSessionRecording']['_sessionId']

                    emitInactiveEvent(idleTriggerTimestamp, true)
                    expect(sessionRecording['_lazyLoadedSessionRecording']['_isIdle']).toEqual(true)

                    const recordMock = assignableWindow.__PosthogExtensions__.rrweb.record as Mock
                    recordMock.mockClear()

                    // A sibling tab kept the session alive under its own id. The cross-tab
                    // refresh pulls that id (with fresh activity) from storage, so the idle
                    // check adopts it rather than rotating. We must NOT rotate, so the
                    // generator returning a fresh id would be a bug — assert against it.
                    const siblingSessionId = 'sibling-tab-session-id'
                    sessionIdGeneratorMock.mockClear()
                    sessionIdGeneratorMock.mockImplementation(() => 'should-not-be-generated')
                    const persistence = sessionManager['_persistence']
                    const refreshSpy = vi.spyOn(persistence, 'refreshKey').mockImplementation(() => {
                        persistence.props[SESSION_ID] = [checkTimestamp - 1000, siblingSessionId, startingTimestamp]
                    })

                    // An analytics event triggers checkAndGetSessionAndWindowId while idle.
                    vi.useFakeTimers().setSystemTime(new Date(checkTimestamp))
                    const { sessionId: resultSessionId } = sessionManager.checkAndGetSessionAndWindowId(
                        false,
                        checkTimestamp
                    )

                    // The manager adopted the sibling's id, it did not rotate.
                    expect(resultSessionId).toEqual(siblingSessionId)
                    expect(resultSessionId).not.toEqual(firstSessionId)
                    expect(sessionIdGeneratorMock).not.toHaveBeenCalled()

                    // The recorder followed the adopted id (emit fired synchronously while
                    // idle), and restarted exactly once — no churn.
                    expect(sessionRecording['_lazyLoadedSessionRecording']['_sessionId']).toEqual(siblingSessionId)
                    expect(recordMock).toHaveBeenCalledTimes(1)

                    refreshSpy.mockRestore()
                } finally {
                    delete config.persistence_save_debounce_ms
                }
            })

            // Verifies the suspected teardown-race between stop()'s async compression-queue
            // drain and the synchronous start('session_id_changed') that follows. If the
            // pending cleanup proceeds (its generation check passes because nothing bumped
            // it during start()), it calls _teardown() on the recorder — silently undoing
            // the restart. The recorder then appears to be in an ACTIVE strategy state but
            // rrweb is dead, no listeners are attached, and snapshots never reach the server.
            it('keeps the new recorder alive when stop() had an in-flight compression queue', async () => {
                const recordMock = assignableWindow.__PosthogExtensions__.rrweb.record as Mock
                const lazyRecorder = sessionRecording['_lazyLoadedSessionRecording']

                // Establish a recording session and pretend the compression queue is non-empty.
                emitActiveEvent(startingTimestamp + 100)
                expect(recordMock).toHaveBeenCalledTimes(1)
                expect(lazyRecorder['isStarted']).toEqual(true)

                lazyRecorder['_queuedCompressionEvents'] = 1
                let resolveDrain: () => void = () => {}
                lazyRecorder['_compressionQueue'] = new Promise<void>((resolve) => {
                    resolveDrain = resolve
                })

                // Rotate the session — _updateWindowAndSessionIds runs stop()+start().
                // stop() takes the _stopAfterCompressionQueueDrains path because the queue
                // is non-empty, queueing async cleanup. start() then synchronously restarts
                // the recorder.
                sessionIdGeneratorMock.mockClear()
                sessionIdGeneratorMock.mockImplementation(() => 'rotated-session-id')
                const rotationTimestamp = startingTimestamp + 100 + sessionManager['_sessionTimeoutMs'] + 1000
                vi.useFakeTimers().setSystemTime(new Date(rotationTimestamp))
                emitActiveEvent(rotationTimestamp)

                expect(recordMock).toHaveBeenCalledTimes(2)
                expect(lazyRecorder['isStarted']).toEqual(true)
                expect(lazyRecorder['_sessionId']).toEqual('rotated-session-id')

                // Resolve the queued drain — this fires the async cleanup from the prior
                // stop(). With the bug, the cleanup calls _teardown() on the new recorder.
                resolveDrain()
                await Promise.resolve()
                await Promise.resolve()

                // The new recorder must still be alive. If the teardown race fired, isStarted
                // would be false (rrweb stopped) and the V2 strategy would have its matchers
                // cleared so status returns 'disabled'.
                expect(lazyRecorder['isStarted']).toEqual(true)
                expect(['active', 'sampled', 'buffering']).toContain(sessionRecording.status)
            })

            it('completes the rotation restart when capturing a queued compression event throws', () => {
                const lazyRecorder = sessionRecording['_lazyLoadedSessionRecording']
                const recordMock = assignableWindow.__PosthogExtensions__.rrweb.record as Mock

                emitActiveEvent(startingTimestamp + 100)
                lazyRecorder['_pendingCompressionEvents'].push({
                    event: createIncrementalSnapshot({ timestamp: startingTimestamp + 200 }),
                    compressionEnabled: false,
                    targetSessionId: lazyRecorder['_sessionId'],
                    targetWindowId: lazyRecorder['_windowId'],
                    generation: lazyRecorder['_compressionQueueGeneration'],
                    processed: false,
                    counted: true,
                })
                lazyRecorder['_queuedCompressionEvents'] = 1
                lazyRecorder['_compressionQueue'] = Promise.resolve()
                const captureSpy = vi
                    .spyOn(lazyRecorder as any, '_captureQueuedCompressionEvent')
                    .mockImplementationOnce(() => {
                        throw new Error('capture failed')
                    })

                sessionIdGeneratorMock.mockImplementation(() => 'rotated-session-id')
                const rotationTimestamp = startingTimestamp + 100 + sessionManager['_sessionTimeoutMs'] + 1000
                vi.useFakeTimers().setSystemTime(new Date(rotationTimestamp))
                emitActiveEvent(rotationTimestamp)

                expect(captureSpy).toHaveBeenCalledTimes(1)
                expect(recordMock).toHaveBeenCalledTimes(2)
                expect(lazyRecorder['isStarted']).toEqual(true)
                expect(lazyRecorder['_sessionId']).toEqual('rotated-session-id')
                expect(lazyRecorder['_rotationPhase']).toBeUndefined()
                expect(lazyRecorder['_queuedCompressionEvents']).toEqual(0)
                expect(lazyRecorder['_pendingCompressionEvents']).toEqual([])
            })

            // The rotation must not leave behind stale stop-in-progress state. If start()
            // only invalidated the generation, _isStoppingAfterCompression would stay true
            // (the bailed-out drain never resets it) and _queuedCompressionEvents would stay
            // counted (stale-generation events never decrement it) — so every later stop()
            // would hit the in-progress guard in _stopAfterCompressionQueueDrains and
            // silently no-op, leaving rrweb running forever.
            it('can still stop the new recorder after surviving an in-flight compression queue', async () => {
                const lazyRecorder = sessionRecording['_lazyLoadedSessionRecording']

                emitActiveEvent(startingTimestamp + 100)
                expect(lazyRecorder['isStarted']).toEqual(true)

                lazyRecorder['_queuedCompressionEvents'] = 1
                let resolveDrain: () => void = () => {}
                lazyRecorder['_compressionQueue'] = new Promise<void>((resolve) => {
                    resolveDrain = resolve
                })

                sessionIdGeneratorMock.mockClear()
                sessionIdGeneratorMock.mockImplementation(() => 'rotated-session-id')
                const rotationTimestamp = startingTimestamp + 100 + sessionManager['_sessionTimeoutMs'] + 1000
                vi.useFakeTimers().setSystemTime(new Date(rotationTimestamp))
                emitActiveEvent(rotationTimestamp)

                resolveDrain()
                await Promise.resolve()
                await Promise.resolve()
                expect(lazyRecorder['isStarted']).toEqual(true)

                lazyRecorder.stop()

                expect(lazyRecorder['isStarted']).toEqual(false)
            })

            // start() is also called re-entrantly on a live recorder (e.g. opt-in calls
            // _startCapturing twice) with no stop() in between. There is no stale cleanup
            // to invalidate then — the compression queue holds the CURRENT session's events
            // (rrweb's FullSnapshot among them) and resetting it would drop them, leaving
            // a replay with a meta event but no full snapshot.
            it('re-entrant start() preserves the live compression queue', () => {
                const lazyRecorder = sessionRecording['_lazyLoadedSessionRecording']

                emitActiveEvent(startingTimestamp + 100)
                expect(lazyRecorder['isStarted']).toEqual(true)

                lazyRecorder['_queuedCompressionEvents'] = 2
                const liveQueue = Promise.resolve()
                lazyRecorder['_compressionQueue'] = liveQueue
                const generationBefore = lazyRecorder['_compressionQueueGeneration']

                lazyRecorder.start()

                expect(lazyRecorder['_queuedCompressionEvents']).toEqual(2)
                expect(lazyRecorder['_compressionQueue']).toBe(liveQueue)
                expect(lazyRecorder['_compressionQueueGeneration']).toEqual(generationBefore)
            })

            // #3822: stopSessionRecording() → reset() → identify() → startSessionRecording()
            // leaked the prior session's buffer (flushed under the old session id), mis-attributing
            // the recording. start() must discard it when bailing out the pending stop.
            it('discards the prior session buffer when start() bails out a pending stop()', () => {
                const lazyRecorder = sessionRecording['_lazyLoadedSessionRecording']

                // Establish a recording session with the prior user's data sitting in the buffer.
                emitActiveEvent(startingTimestamp + 100)
                const priorSessionId = lazyRecorder['_sessionId']
                expect(lazyRecorder['_buffer'].data.length).toBeGreaterThan(0)
                expect(lazyRecorder['_buffer'].sessionId).toEqual(priorSessionId)

                // stopSessionRecording() via the async compression-drain path: rrweb stops, but the
                // buffer flush and teardown are deferred until the queue drains.
                lazyRecorder['_isStoppingAfterCompression'] = true
                lazyRecorder['_queuedCompressionEvents'] = 1
                lazyRecorder['_compressionQueue'] = new Promise<void>(() => {})
                lazyRecorder['_stopRecordingProducers']()
                expect(lazyRecorder['isStarted']).toEqual(false)

                // reset() clears the session id; the fresh id then makes start()'s
                // checkAndGetSessionAndWindowId() fire the onSessionId restart synchronously.
                sessionManager.resetSessionId()
                ;(posthog.capture as Mock).mockClear()
                sessionIdGeneratorMock.mockClear()
                sessionIdGeneratorMock.mockImplementation(() => 'post-reset-session-id')

                lazyRecorder.start()

                // No snapshot from the prior session may be flushed during the restart.
                const leakedPriorSessionSnapshot = (posthog.capture as Mock).mock.calls.find(
                    (call) => call[0] === '$snapshot' && call[1]?.$session_id === priorSessionId
                )
                expect(leakedPriorSessionSnapshot).toBeUndefined()
                expect(lazyRecorder['isStarted']).toEqual(true)
            })
        })

        describe('scheduled full snapshots', () => {
            it('starts out unscheduled', () => {
                expect(sessionRecording['_lazyLoadedSessionRecording']['_fullSnapshotTimer']).toBe(undefined)
            })

            it('does not schedule a snapshot on start', () => {
                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({
                        sessionRecording: {
                            endpoint: '/s/',
                        },
                    })
                )
                expect(sessionRecording['_lazyLoadedSessionRecording']['_fullSnapshotTimer']).toBe(undefined)
            })

            it('schedules a snapshot, when we take a full snapshot', () => {
                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({
                        sessionRecording: {
                            endpoint: '/s/',
                        },
                    })
                )
                const startTimer = sessionRecording['_lazyLoadedSessionRecording']['_fullSnapshotTimer']

                _emit(createFullSnapshot())

                expect(sessionRecording['_lazyLoadedSessionRecording']['_fullSnapshotTimer']).not.toBe(undefined)
                expect(sessionRecording['_lazyLoadedSessionRecording']['_fullSnapshotTimer']).not.toBe(startTimer)
                const firstTimer = sessionRecording['_lazyLoadedSessionRecording']['_fullSnapshotTimer']
                _emit(createFullSnapshot())
                expect(sessionRecording['_lazyLoadedSessionRecording']['_fullSnapshotTimer']).not.toBe(firstTimer)
            })
        })

        describe('rotation after persistence is cleared (posthog.reset)', () => {
            beforeEach(() => {
                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({
                        sessionRecording: {
                            endpoint: '/s/',
                        },
                    })
                )
            })

            it('restarts rrweb on the rotation that follows posthog.reset() when remote config is preserved', () => {
                // Sanity: the recorder started on remote-config arrival.
                const recordMock = assignableWindow.__PosthogExtensions__.rrweb.record as Mock
                expect(recordMock).toHaveBeenCalledTimes(1)

                // Simulate posthog.reset() with the fix in place: snapshot the
                // recording remote config, clear all persistence, then re-register
                // the snapshotted config. This is exactly what posthog-core.ts does.
                const preservedConfig = posthog.get_property(SESSION_RECORDING_REMOTE_CONFIG)
                expect(preservedConfig).toBeDefined()
                posthog.persistence?.clear()
                posthog.persistence?.register({ [SESSION_RECORDING_REMOTE_CONFIG]: preservedConfig })

                // resetSessionId() forces a new session id on the next
                // checkAndGetSessionAndWindowId() call.
                sessionManager.resetSessionId()
                sessionId = 'rotated-session-id'

                // An interactive event drives _updateWindowAndSessionIds, which
                // detects the rotation and calls stop() then start('session_id_changed').
                _emit(createIncrementalSnapshot({ data: { source: IncrementalSource.MouseInteraction } }))

                // start('session_id_changed') was able to read remote config and
                // restart rrweb — confirmed by a second record() call.
                expect(recordMock).toHaveBeenCalledTimes(2)
            })

            it('attributes the rotated session full snapshot to the new session id', () => {
                const firstSessionId = sessionId
                releaseInteractionHold()
                _emit(createFullSnapshot({ timestamp: 1000 }))
                _emit(createIncrementalSnapshot({ data: { source: IncrementalSource.MouseInteraction } }))

                const preservedConfig = posthog.get_property(SESSION_RECORDING_REMOTE_CONFIG)
                posthog.persistence?.clear()
                posthog.persistence?.register({ [SESSION_RECORDING_REMOTE_CONFIG]: preservedConfig })
                sessionManager.resetSessionId()
                sessionId = 'rotated-session-id'
                ;(posthog.capture as Mock).mockClear()

                sessionManager.checkAndGetSessionAndWindowId()
                releaseInteractionHold()

                _emit(createMetaSnapshot({ timestamp: 2000 }))
                _emit(createFullSnapshot({ timestamp: 2001 }))
                sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()

                const rotatedEpochAttribution = (posthog.capture as Mock).mock.calls
                    .filter(([event]) => event === '$snapshot')
                    .flatMap(([, properties]) =>
                        properties.$snapshot_data
                            .filter((e: any) => e.timestamp >= 2000)
                            .map((e: any) => [e.type, properties.$session_id])
                    )

                expect(rotatedEpochAttribution).toEqual([
                    [META_EVENT_TYPE, 'rotated-session-id'],
                    [FULL_SNAPSHOT_EVENT_TYPE, 'rotated-session-id'],
                ])
                expect(firstSessionId).not.toBe('rotated-session-id')
            })

            it('restarts rrweb on the reset rotation even when the preserved remote config is past its TTL', () => {
                const recordMock = assignableWindow.__PosthogExtensions__.rrweb.record as Mock
                const firstSessionId = sessionId
                releaseInteractionHold()
                _emit(createFullSnapshot({ timestamp: 1000 }))

                const preservedConfig = posthog.get_property(SESSION_RECORDING_REMOTE_CONFIG) as any
                posthog.persistence?.clear()
                posthog.persistence?.register({
                    [SESSION_RECORDING_REMOTE_CONFIG]: {
                        ...preservedConfig,
                        cache_timestamp: Date.now() - RECORDING_REMOTE_CONFIG_TTL_MS - 1,
                    },
                })
                sessionManager.resetSessionId()
                sessionId = 'rotated-session-id'
                ;(posthog.capture as Mock).mockClear()

                sessionManager.checkAndGetSessionAndWindowId()

                expect({
                    recordCalls: recordMock.mock.calls.length,
                    isStarted: sessionRecording['_lazyLoadedSessionRecording'].isStarted,
                    attributedTo:
                        sessionRecording['_lazyLoadedSessionRecording']['_sessionId'] === firstSessionId
                            ? 'stale first session'
                            : sessionRecording['_lazyLoadedSessionRecording']['_sessionId'],
                }).toEqual({ recordCalls: 2, isStarted: true, attributedTo: 'rotated-session-id' })

                expect(sessionRecording['_lazyLoadedSessionRecording']['_rotationPhase']).toBeUndefined()
                const refreshedConfig = posthog.get_property(SESSION_RECORDING_REMOTE_CONFIG) as any
                expect(refreshedConfig.cache_timestamp).toBeGreaterThan(Date.now() - RECORDING_REMOTE_CONFIG_TTL_MS)
            })

            describe('with rrweb-faithful custom events and snapshots', () => {
                let recordMock: Mock
                beforeEach(() => {
                    recordMock = assignableWindow.__PosthogExtensions__.rrweb.record as Mock
                    // real rrweb delivers addCustomEvent back through emit
                    assignableWindow.__PosthogExtensions__.rrweb.record.addCustomEvent = vi.fn(
                        (tag: string, payload: any) => {
                            _emit({ type: EventType.Custom, data: { tag, payload }, timestamp: Date.now() })
                        }
                    )
                    // real rrweb emits Meta + FullSnapshot synchronously when record() starts
                    recordMock.mockImplementation(({ emit }: any) => {
                        _emit = emit
                        emit(createMetaSnapshot({ timestamp: Date.now() }))
                        emit(createFullSnapshot({ timestamp: Date.now() }))
                        return () => {}
                    })
                })

                it('attributes the restart snapshot and $session_id_change to the new session on reset while active', () => {
                    const firstSessionId = sessionId
                    releaseInteractionHold()
                    _emit(createFullSnapshot({ timestamp: 1000 }))
                    _emit(createIncrementalSnapshot({ data: { source: IncrementalSource.MouseInteraction } }))

                    const preservedConfig = posthog.get_property(SESSION_RECORDING_REMOTE_CONFIG)
                    posthog.persistence?.clear()
                    posthog.persistence?.register({ [SESSION_RECORDING_REMOTE_CONFIG]: preservedConfig })
                    sessionManager.resetSessionId()
                    sessionId = 'rotated-session-id'
                    ;(posthog.capture as Mock).mockClear()

                    // identify() after reset() runs the session check while recording is active
                    sessionManager.checkAndGetSessionAndWindowId()

                    releaseInteractionHold()
                    sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()

                    const snapshotCalls = (posthog.capture as Mock).mock.calls.filter(([name]) => name === '$snapshot')
                    const attributionFor = (predicate: (e: any) => boolean): string[] =>
                        snapshotCalls.flatMap(([, props]) =>
                            props.$snapshot_data.filter(predicate).map(() => props.$session_id)
                        )

                    expect(recordMock.mock.calls.length).toBe(2)
                    expect(attributionFor((e) => e.data?.tag === '$session_id_change')).toEqual(['rotated-session-id'])
                    expect(attributionFor((e) => e.type === FULL_SNAPSHOT_EVENT_TYPE && e.timestamp !== 1000)).toEqual([
                        'rotated-session-id',
                    ])
                    expect(firstSessionId).not.toBe('rotated-session-id')
                })
            })
        })

        describe('when pageview capture is disabled', () => {
            beforeEach(() => {
                vi.spyOn(sessionRecording, 'tryAddCustomEvent')
                posthog.config.capture_pageview = false
                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({
                        sessionRecording: {
                            endpoint: '/s/',
                        },
                    })
                )
                _addCustomEvent.mockClear()
            })

            it('does not capture pageview on meta event', () => {
                _emit(createIncrementalSnapshot({ type: META_EVENT_TYPE }))

                expect(_addCustomEvent).not.toHaveBeenCalled()
            })

            it('captures pageview as expected on non-meta event', () => {
                fakeNavigateTo('https://test.com')

                _emit(createIncrementalSnapshot({ type: 3 }))

                expect(_addCustomEvent).toHaveBeenCalledWith('$url_changed', {
                    href: 'https://test.com/',
                })
                _addCustomEvent.mockClear()

                _emit(createIncrementalSnapshot({ type: 3 }))
                // the window href has not changed, so we don't capture another pageview
                expect(_addCustomEvent).not.toHaveBeenCalled()

                fakeNavigateTo('https://test.com/other')
                _emit(createIncrementalSnapshot({ type: 3 }))

                // the window href has changed, so we capture another pageview
                expect(_addCustomEvent).toHaveBeenCalledWith('$url_changed', {
                    href: 'https://test.com/other',
                })
            })
        })

        describe('when pageview capture is enabled', () => {
            beforeEach(() => {
                posthog.config.capture_pageview = true
                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({
                        sessionRecording: {
                            endpoint: '/s/',
                        },
                    })
                )
                _addCustomEvent.mockClear()
            })

            it('does not capture pageview on rrweb events', () => {
                _emit(createIncrementalSnapshot({ type: 3 }))

                expect(_addCustomEvent).not.toHaveBeenCalled()
            })
        })

        describe('when compression is active', () => {
            const captureOptions = {
                _batchKey: 'recordings',
                _noTruncate: true,
                _url: 'https://test.com/s/',
                skip_client_rate_limiting: true,
            }

            beforeEach(async () => {
                posthog.config.session_recording.compress_events = true
                sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({
                        sessionRecording: {
                            endpoint: '/s/',
                        },
                    })
                )
                // need to have active event to start recording
                _emit(createIncrementalSnapshot({ type: 3 }))
                await sessionRecording['_lazyLoadedSessionRecording']['_compressionQueue']
                sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()
            })

            const decode = (value: string) =>
                JSON.parse(gunzipSync(new Uint8Array(Buffer.from(value, 'latin1'))).toString('utf8'))
            const lastCompressedSnapshot = () =>
                (posthog.capture as Mock).mock.calls
                    .filter(([name]) => name === '$snapshot')
                    .flatMap(([, properties]) => properties.$snapshot_data)
                    .filter((event: any) => event.cv === '2024-10')
                    .slice(-1)[0]

            it('compresses full snapshot data', async () => {
                const data = { content: Array(30).fill(uuidv7()).join('') }
                _emit(createFullSnapshot({ data }))
                await sessionRecording['_lazyLoadedSessionRecording']['_compressionQueue']
                sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()
                expect(decode(lastCompressedSnapshot().data)).toEqual(data)

                expect(posthog.capture).toHaveBeenCalledWith(
                    '$snapshot',
                    {
                        $snapshot_data: [
                            {
                                data: expect.any(String),
                                cv: '2024-10',
                                type: 2,
                            },
                        ],
                        $session_id: sessionId,
                        $snapshot_bytes: expect.any(Number),
                        $window_id: 'windowId',
                        $lib: 'web',
                        $lib_version: '0.0.1',
                        $snapshot_host: 'localhost',
                    },
                    captureOptions
                )
            })

            it.each([
                [
                    'a direct self-reference',
                    (data: Record<string, any>) => {
                        data.circularReference = data
                    },
                ],
                [
                    'a cycle through an array',
                    (data: Record<string, any>) => {
                        // shape seen in production: object -> array -> element -> back to the root
                        data.plugins = [{ instance: data }]
                    },
                ],
            ])('compresses full snapshot data containing %s without throwing', async (_name, addCycle) => {
                const data: Record<string, any> = { content: Array(30).fill(uuidv7()).join('') }
                addCycle(data)

                expect(() => _emit(createFullSnapshot({ data }))).not.toThrow()
                await sessionRecording['_lazyLoadedSessionRecording']['_compressionQueue']
                sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()
                expect(decode(lastCompressedSnapshot().data).content).toBe(data.content)

                expect(posthog.capture).toHaveBeenCalledWith(
                    '$snapshot',
                    {
                        $snapshot_data: [
                            {
                                data: expect.any(String),
                                cv: '2024-10',
                                type: 2,
                            },
                        ],
                        $session_id: sessionId,
                        $snapshot_bytes: expect.any(Number),
                        $window_id: 'windowId',
                        $lib: 'web',
                        $lib_version: '0.0.1',
                        $snapshot_host: 'localhost',
                    },
                    captureOptions
                )
            })

            it('compresses incremental snapshot mutation data', async () => {
                const input = createIncrementalMutationEvent({ texts: [Array(30).fill(uuidv7()).join('')] })
                _emit(input)
                await sessionRecording['_lazyLoadedSessionRecording']['_compressionQueue']
                sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()
                for (const key of ['adds', 'texts', 'removes', 'attributes'] as const) {
                    expect(decode(lastCompressedSnapshot().data[key])).toEqual((input.data as any)[key])
                }

                expect(posthog.capture).toHaveBeenCalledWith(
                    '$snapshot',
                    {
                        $snapshot_data: [
                            {
                                cv: '2024-10',
                                data: {
                                    adds: expect.any(String),
                                    texts: expect.any(String),
                                    removes: expect.any(String),
                                    attributes: expect.any(String),
                                    isAttachIframe: true,
                                    source: 0,
                                },
                                type: 3,
                            },
                        ],
                        $session_id: sessionId,
                        $snapshot_bytes: expect.any(Number),
                        $window_id: 'windowId',
                        $lib: 'web',
                        $lib_version: '0.0.1',
                        $snapshot_host: 'localhost',
                    },
                    captureOptions
                )
            })

            it('compresses incremental snapshot style data', async () => {
                const input = createIncrementalStyleSheetEvent({ adds: [Array(30).fill(uuidv7()).join('')] })
                _emit(input)
                await sessionRecording['_lazyLoadedSessionRecording']['_compressionQueue']
                sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()
                for (const key of ['adds', 'removes'] as const) {
                    expect(decode(lastCompressedSnapshot().data[key])).toEqual((input.data as any)[key])
                }

                expect(posthog.capture).toHaveBeenCalledWith(
                    '$snapshot',
                    {
                        $snapshot_data: [
                            {
                                data: {
                                    adds: expect.any(String),
                                    id: 1,
                                    removes: expect.any(String),
                                    replace: 'something',
                                    replaceSync: 'something',
                                    source: 8,
                                    styleId: 1,
                                },
                                cv: '2024-10',
                                type: 3,
                            },
                        ],
                        $session_id: sessionId,
                        $snapshot_bytes: expect.any(Number),
                        $window_id: 'windowId',
                        $lib: 'web',
                        $lib_version: '0.0.1',
                        $snapshot_host: 'localhost',
                    },
                    captureOptions
                )
            })

            it('roundtrips small eligible incremental mutation data', async () => {
                const input = createIncrementalMutationEvent({ texts: ['x'] })
                _emit(input)
                await sessionRecording['_lazyLoadedSessionRecording']['_compressionQueue']
                sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()
                const compressed = lastCompressedSnapshot()
                expect(compressed).toBeDefined()
                expect(compressed.cv).toBe('2024-10')
                for (const key of ['adds', 'texts', 'removes', 'attributes'] as const) {
                    expect(decode(compressed.data[key])).toEqual((input.data as any)[key])
                }
            })

            it('does not compress incremental snapshot non full data', () => {
                const mouseEvent = createIncrementalMouseEvent()
                _emit(mouseEvent)
                sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()

                expect(posthog.capture).toHaveBeenCalledWith(
                    '$snapshot',
                    {
                        $snapshot_data: [mouseEvent],
                        $session_id: sessionId,
                        $snapshot_bytes: 86,
                        $window_id: 'windowId',
                        $lib: 'web',
                        $lib_version: '0.0.1',
                        $snapshot_host: 'localhost',
                    },
                    captureOptions
                )
            })

            it('does not compress custom events', async () => {
                _emit(createFullSnapshot())
                await sessionRecording['_lazyLoadedSessionRecording']['_compressionQueue']
                sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()
                ;(posthog.capture as Mock).mockClear()
                const expectedEvent = {
                    type: 5,
                    timestamp: Date.now(),
                    data: { tag: 'custom', payload: { tag: 'wat' } },
                }
                _emit(createCustomSnapshot({ timestamp: expectedEvent.timestamp }, { tag: 'wat' }))
                await sessionRecording['_lazyLoadedSessionRecording']['_compressionQueue']
                sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()

                expect(posthog.capture).toHaveBeenCalledWith(
                    '$snapshot',
                    {
                        $snapshot_data: [expectedEvent],
                        $session_id: sessionId,
                        $snapshot_bytes: Buffer.byteLength(JSON.stringify(expectedEvent)),
                        $window_id: 'windowId',
                        $lib: 'web',
                        $lib_version: '0.0.1',
                        $snapshot_host: 'localhost',
                    },
                    captureOptions
                )
            })

            it('does not compress meta events', () => {
                _emit(createMetaSnapshot())
                sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()

                expect(posthog.capture).toHaveBeenCalledWith(
                    '$snapshot',
                    {
                        $snapshot_data: [
                            {
                                type: META_EVENT_TYPE,
                                data: {
                                    href: 'https://has-to-be-present-or-invalid.com',
                                },
                            },
                        ],
                        $session_id: sessionId,
                        $snapshot_bytes: 69,
                        $window_id: 'windowId',
                        $lib: 'web',
                        $lib_version: '0.0.1',
                        $snapshot_host: 'localhost',
                    },
                    captureOptions
                )
            })
        })
    })

    describe('recording', () => {
        it('calls rrweb.record with the right options', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )
            // maskAllInputs should change from default
            // someUnregisteredProp should not be present
            expect(assignableWindow.__PosthogExtensions__.rrweb.record).toHaveBeenCalledWith({
                emit: expect.anything(),
                errorHandler: expect.anything(),
                maskAllInputs: false,
                blockClass: 'ph-no-capture',
                blockSelector: undefined,
                ignoreClass: 'ph-ignore-input',
                maskTextClass: 'ph-mask',
                maskTextSelector: undefined,
                maskTextFn: undefined,
                maskInputOptions: { password: true },
                maskInputFn: undefined,
                selectMaskingFn: undefined,
                maskAllElementAttributes: false,
                maskAttributeFn: undefined,
                slimDOMOptions: {},
                collectFonts: false,
                plugins: [],
                inlineStylesheet: true,
                inlineStylesheetBudgetRules: 10_000,
                recordCrossOriginIframes: false,
                recordAfter: 'DOMContentLoaded',
            })
        })

        it.each([undefined, false])(
            'does not use an unsupported recorder with an explicit select policy (%s)',
            (support) => {
                loadScriptMock.mockImplementation((_ph, _path, callback) => {
                    addRRwebToWindow(support)
                    callback()
                })
                posthog.config.session_recording.selectMaskingFn = () => 'masked'

                sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))

                expect(assignableWindow.__PosthogExtensions__.rrweb.record).not.toHaveBeenCalled()
            }
        )

        it('forwards the explicit select masking policy to rrweb', () => {
            loadScriptMock.mockImplementation((_ph, _path, callback) => {
                addRRwebToWindow(true)
                callback()
            })
            posthog.config.session_recording.selectMaskingFn = (element: HTMLSelectElement) =>
                element.hasAttribute('data-public') ? 'unmasked' : 'masked'

            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))

            const installed = vi.mocked(assignableWindow.__PosthogExtensions__.rrweb.record).mock.calls[0][0]
                .selectMaskingFn!
            const publicSelect = document.createElement('select')
            publicSelect.setAttribute('data-public', '')
            expect(installed(publicSelect)).toBe('unmasked')
            expect(installed(document.createElement('select'))).toBe('masked')
        })

        it('warns once when the select masking policy throws and still fails closed', () => {
            loadScriptMock.mockImplementation((_ph, _path, callback) => {
                addRRwebToWindow(true)
                callback()
            })
            const policyError = new Error('policy failure')
            posthog.config.session_recording.selectMaskingFn = () => {
                throw policyError
            }
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))

            const previousDebug = assignableWindow.POSTHOG_DEBUG
            assignableWindow.POSTHOG_DEBUG = true
            const warnSpy = vi.spyOn(window!.console, 'warn').mockImplementation(() => {})
            try {
                const recorderPolicy = vi.mocked(assignableWindow.__PosthogExtensions__.rrweb.record).mock.calls[0][0]
                    .selectMaskingFn!
                const select = document.createElement('select')

                expect(() => recorderPolicy(select)).toThrow(policyError)
                expect(() => recorderPolicy(select)).toThrow(policyError)
                expect(warnSpy).toHaveBeenCalledTimes(1)
                expect(warnSpy.mock.calls[0][1]).toContain('selectMaskingFn threw')
                expect(warnSpy.mock.calls[0][2]).toBe(policyError)
            } finally {
                assignableWindow.POSTHOG_DEBUG = previousDebug
                warnSpy.mockRestore()
            }
        })

        it('removes scripts when JSON-LD capture is enabled', () => {
            posthog.config.session_recording.slimDOMOptions = { script: false, comment: true }
            posthog.config.session_recording.captureJsonLd = true

            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))

            expect(assignableWindow.__PosthogExtensions__.rrweb.record).toHaveBeenCalledWith(
                expect.objectContaining({
                    slimDOMOptions: { script: true, comment: true },
                })
            )
        })

        it.each(['maskCapturedNetworkRequestFn', 'maskNetworkRequestFn'] as const)(
            'applies replay URL privacy settings to JSON-LD payloads through %s',
            async (maskOption) => {
                const script = document.createElement('script')
                script.type = 'application/ld+json'
                script.textContent = JSON.stringify({
                    '@context': 'https://schema.org',
                    '@type': 'Product',
                    category: 'https://example.com/category?gclid=secret&token=private#fragment',
                    offers: [{ '@type': 'Offer', availability: '/unavailable' }],
                })
                document.body.appendChild(script)
                posthog.config.session_recording.captureJsonLd = true
                posthog.config.mask_personal_data_properties = true
                posthog.config.disable_capture_url_hashes = true
                const maskUrl = vi.fn((url: string) =>
                    url === '/unavailable' ? undefined : url.replace('token=private', 'token=redacted')
                )
                if (maskOption === 'maskCapturedNetworkRequestFn') {
                    posthog.config.session_recording.maskCapturedNetworkRequestFn = (request) => {
                        const name = maskUrl(request.name)
                        return name ? { ...request, name } : null
                    }
                } else {
                    posthog.config.session_recording.maskNetworkRequestFn = (request) => {
                        const url = maskUrl(request.url)
                        return url ? { ...request, url } : null
                    }
                }
                try {
                    sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
                    _emit(createMetaSnapshot())
                    await Promise.resolve()

                    expect(maskUrl).toHaveBeenCalledWith('https://example.com/category?gclid=<masked>&token=private')
                    expect(_addCustomEvent).toHaveBeenCalledWith('$json_ld', {
                        '@context': 'https://schema.org',
                        '@type': 'Product',
                        category: 'https://example.com/category?gclid=<masked>&token=redacted',
                        offers: [{ '@type': 'Offer' }],
                    })
                } finally {
                    script.remove()
                }
            }
        )

        it('emits sanitized JSON-LD only while capture is enabled', async () => {
            const target = document.createElement('div')
            target.id = 'product-123'
            document.body.appendChild(target)
            const script = document.createElement('script')
            script.type = 'application/ld+json'
            script.textContent = JSON.stringify({
                '@context': 'https://schema.org',
                '@type': 'Product',
                '@id': 'https://example.com/products/123#product-123',
                name: 'Camera',
                email: 'private@example.com',
            })
            document.body.appendChild(script)
            posthog.config.session_recording.captureJsonLd = true

            try {
                sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))

                expect(_addCustomEvent).not.toHaveBeenCalledWith('$json_ld', expect.anything())
                _addCustomEvent.mockImplementation((tag: string, payload: unknown) => {
                    _emit(createCustomSnapshot({}, payload as Record<string, unknown>, tag))
                })
                _emit(createMetaSnapshot())
                await Promise.resolve()

                expect(_addCustomEvent).toHaveBeenCalledWith('$json_ld', {
                    '@context': 'https://schema.org',
                    '@type': 'Product',
                    '@id': 'product-123',
                    name: 'Camera',
                })

                _emit(createFullSnapshot())
                _emit(createFullSnapshot())
                await Promise.resolve()
                const jsonLdEvents = sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data.filter(
                    (event: eventWithTime) => event.type === EventType.Custom && event.data.tag === '$json_ld'
                )
                expect(jsonLdEvents).toHaveLength(1)
                expect(jsonLdEvents[0].data.href).toBe('http://localhost/')

                posthog.config.session_recording.captureJsonLd = false
                document.body.appendChild(
                    Object.assign(document.createElement('script'), {
                        type: 'application/ld+json',
                        textContent: JSON.stringify({
                            '@context': 'https://schema.org',
                            '@type': 'Product',
                            name: 'After disable',
                        }),
                    })
                )
                await Promise.resolve()
                expect(_addCustomEvent).not.toHaveBeenCalledWith(
                    '$json_ld',
                    expect.objectContaining({ name: 'After disable' })
                )
            } finally {
                _addCustomEvent.mockReset()
                target.remove()
                document.querySelectorAll('script[type="application/ld+json"]').forEach((element) => element.remove())
            }
        })

        it.each([
            ['rrweb ignored the target element', 'link', undefined],
            ['attributeFilter omits id', 'div', ['class']],
        ])('drops a JSON-LD @id when %s', async (_reason, tagName, attributeFilter) => {
            const target = document.createElement(tagName)
            target.id = 'product-123'
            document.body.appendChild(target)
            const script = document.createElement('script')
            script.type = 'application/ld+json'
            script.textContent = JSON.stringify({
                '@context': 'https://schema.org',
                '@type': 'Product',
                '@id': '#product-123',
                name: 'Camera',
            })
            document.body.appendChild(script)
            posthog.config.session_recording.captureJsonLd = true
            posthog.config.session_recording.attributeFilter = attributeFilter

            try {
                sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
                _emit(createMetaSnapshot())
                await Promise.resolve()

                expect(_addCustomEvent).toHaveBeenCalledWith('$json_ld', {
                    '@context': 'https://schema.org',
                    '@type': 'Product',
                    name: 'Camera',
                })
            } finally {
                target.remove()
                script.remove()
            }
        })

        it('emits the latest JSON-LD after returning from idle', async () => {
            const script = document.createElement('script')
            script.type = 'application/ld+json'
            script.textContent = JSON.stringify({
                '@context': 'https://schema.org',
                '@type': 'Product',
                name: 'Before idle',
            })
            document.body.appendChild(script)
            posthog.config.session_recording.captureJsonLd = true

            try {
                sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
                _emit(createMetaSnapshot())
                await Promise.resolve()
                _addCustomEvent.mockClear()

                const lazyRecorder = sessionRecording['_lazyLoadedSessionRecording']
                lazyRecorder['_isIdle'] = true
                script.textContent = JSON.stringify({
                    '@context': 'https://schema.org',
                    '@type': 'Product',
                    name: 'After idle',
                })
                await Promise.resolve()
                expect(_addCustomEvent).not.toHaveBeenCalledWith(
                    '$json_ld',
                    expect.objectContaining({ name: 'After idle' })
                )

                _emit(createIncrementalSnapshot({ timestamp: Date.now() + 1 }))
                await Promise.resolve()
                expect(_addCustomEvent).toHaveBeenCalledWith('$json_ld', {
                    '@context': 'https://schema.org',
                    '@type': 'Product',
                    name: 'After idle',
                })
            } finally {
                script.remove()
            }
        })

        it('does not queue JSON-LD before rrweb is ready', async () => {
            const script = document.createElement('script')
            script.type = 'application/ld+json'
            script.textContent = JSON.stringify({
                '@context': 'https://schema.org',
                '@type': 'Product',
                name: 'Before disable',
            })
            document.body.appendChild(script)
            posthog.config.session_recording.captureJsonLd = true

            try {
                sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
                expect(_addCustomEvent).not.toHaveBeenCalledWith('$json_ld', expect.anything())

                posthog.config.session_recording.captureJsonLd = false
                _emit(createMetaSnapshot())
                await Promise.resolve()

                expect(_addCustomEvent).not.toHaveBeenCalledWith('$json_ld', expect.anything())
                expect(sessionRecording['_lazyLoadedSessionRecording']['_queuedRRWebEvents']).toEqual([])
            } finally {
                script.remove()
            }
        })

        it('restores JSON-LD after a pending-trigger snapshot truncates the buffer', async () => {
            const timestamp = Date.now()
            const script = document.createElement('script')
            script.type = 'application/ld+json'
            script.textContent = JSON.stringify({
                '@context': 'https://schema.org',
                '@type': 'Product',
                name: 'Camera',
            })
            document.body.appendChild(script)
            posthog.config.session_recording.captureJsonLd = true

            try {
                sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
                _addCustomEvent.mockImplementation((tag: string, payload: unknown) => {
                    _emit(createCustomSnapshot({ timestamp }, payload as Record<string, unknown>, tag))
                })
                _emit(createMetaSnapshot({ data: { href: 'https://test.com/first' } }))
                await Promise.resolve()

                const lazyRecorder = sessionRecording['_lazyLoadedSessionRecording']
                const pendingTrigger = vi.spyOn(lazyRecorder['_strategy']!, 'hasPendingTriggers').mockReturnValue(true)
                try {
                    _emit(createMetaSnapshot({ data: { href: 'https://test.com/second' } }))
                    _emit(createFullSnapshot())
                    await Promise.resolve()

                    const bufferedEvents = lazyRecorder['_buffer'].data
                    const fullSnapshotIndex = bufferedEvents.findIndex((event: eventWithTime) => event.type === 2)
                    const jsonLdIndexes = bufferedEvents
                        .map((event: eventWithTime, index: number) =>
                            event.type === EventType.Custom && event.data.tag === '$json_ld' ? index : -1
                        )
                        .filter((index: number) => index >= 0)
                    expect(bufferedEvents[0]).toEqual(createMetaSnapshot({ data: { href: 'https://test.com/second' } }))
                    expect(jsonLdIndexes).toHaveLength(1)
                    expect(jsonLdIndexes[0]).toBeGreaterThan(fullSnapshotIndex)
                    expect(bufferedEvents[jsonLdIndexes[0]]).toEqual({
                        ...createCustomSnapshot(
                            { timestamp },
                            { '@context': 'https://schema.org', '@type': 'Product', name: 'Camera' },
                            '$json_ld'
                        ),
                        data: {
                            tag: '$json_ld',
                            payload: { '@context': 'https://schema.org', '@type': 'Product', name: 'Camera' },
                            href: 'http://localhost/',
                        },
                    })
                } finally {
                    pendingTrigger.mockRestore()
                }
            } finally {
                _addCustomEvent.mockReset()
                script.remove()
            }
        })

        it.each([
            ['default', false, 'https://example.com/private?secret=<masked>#fragment'],
            ['modern', true, 'https://example.com/public?secret=<masked>'],
            ['legacy', true, 'https://example.com/public?secret=<masked>'],
            ['reject', true, undefined],
            ['throw', true, undefined],
        ] as const)('applies %s URL masking to JSON-LD events', (masking, stripHash, expectedHref) => {
            posthog.config.session_recording.captureJsonLd = true
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
            posthog.config.disable_capture_url_hashes = stripHash
            posthog.config.mask_personal_data_properties = true
            posthog.config.custom_personal_data_properties = ['secret']
            if (masking === 'modern') {
                posthog.config.session_recording.maskCapturedNetworkRequestFn = (request) => ({
                    ...request,
                    name: request.name.replace('/private', '/public'),
                })
            } else if (masking === 'legacy') {
                posthog.config.session_recording.maskNetworkRequestFn = (request) => ({
                    ...request,
                    url: request.url.replace('/private', '/public'),
                })
            } else if (masking === 'reject' || masking === 'throw') {
                posthog.config.session_recording.maskCapturedNetworkRequestFn = () => {
                    if (masking === 'throw') {
                        throw new Error('masking failed')
                    }
                    return undefined
                }
            }
            fakeNavigateTo('https://example.com/private?secret=hidden#fragment')
            const payload = { '@context': 'https://schema.org', '@type': 'Product' }
            _emit(createCustomSnapshot({}, payload, '$json_ld'))
            const events = sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data
            const jsonLd = events.find((event: eventWithTime) => event.type === 5 && event.data.tag === '$json_ld')
            expect(jsonLd).toBeDefined()
            expect(jsonLd.data.href).toBe(expectedHref)
            expect(jsonLd.data.payload).toEqual(payload)
        })

        it('does not emit JSON-LD by default', async () => {
            const script = document.createElement('script')
            script.type = 'application/ld+json'
            script.textContent = JSON.stringify({
                '@context': 'https://schema.org',
                '@type': 'Product',
                name: 'Camera',
            })
            document.body.appendChild(script)

            try {
                sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))

                _emit(createMetaSnapshot())
                await Promise.resolve()
                expect(_addCustomEvent.mock.calls.some(([tag]) => tag === '$json_ld')).toBe(false)
            } finally {
                script.remove()
            }
        })

        it('does not enable JSON-LD capture for a truthy non-boolean value', async () => {
            const script = document.createElement('script')
            script.type = 'application/ld+json'
            script.textContent = JSON.stringify({
                '@context': 'https://schema.org',
                '@type': 'Product',
                name: 'Camera',
            })
            document.body.appendChild(script)
            posthog.config.session_recording.slimDOMOptions = { script: false }
            posthog.config.session_recording.captureJsonLd = 'false' as unknown as boolean

            try {
                sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))

                _emit(createMetaSnapshot())
                await Promise.resolve()
                expect(_addCustomEvent.mock.calls.some(([tag]) => tag === '$json_ld')).toBe(false)
                expect(assignableWindow.__PosthogExtensions__.rrweb.record).toHaveBeenCalledWith(
                    expect.objectContaining({ slimDOMOptions: { script: false } })
                )
            } finally {
                script.remove()
            }
        })

        it('contains and logs recorder-owned callback failures once without swallowing host failures', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )

            const previousDebug = assignableWindow.POSTHOG_DEBUG
            assignableWindow.POSTHOG_DEBUG = true
            const errorSpy = vi.spyOn(window!.console, 'error').mockImplementation(() => {})

            try {
                const recordMock = vi.mocked(assignableWindow.__PosthogExtensions__.rrweb.record)
                const errorHandler = recordMock.mock.calls[0][0].errorHandler
                const recorderError = new TypeError('recorder callback failed')

                expect(errorHandler(new DOMException('invalid index', 'IndexSizeError'), 'host')).toBe(false)
                expect(errorSpy).not.toHaveBeenCalled()
                expect(errorHandler(recorderError, 'rrweb')).toBe(true)
                expect(errorHandler(recorderError, 'rrweb')).toBe(true)
                expect(errorSpy).toHaveBeenCalledTimes(1)
            } finally {
                assignableWindow.POSTHOG_DEBUG = previousDebug
                errorSpy.mockRestore()
            }
        })

        // This harness replaces the rrweb extension with vi mocks (addRRwebToWindow), so it
        // cannot host a real rrweb record() run; the three budget tests below therefore pin the
        // plumbing boundary instead: the configured value reaches the recorder options verbatim.
        // What the shipped default then does inside record() (a sheet crossing 10,000 rules is
        // deferred and later delivered as a _cssText mutation) is pinned end-to-end in
        // packages/rrweb/rrweb/test/record/deferred-stylesheet-inlining.test.ts.
        it('passes the default stylesheet budget of 10,000 rules to rrweb.record', () => {
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))

            expect(assignableWindow.__PosthogExtensions__.rrweb.record).toHaveBeenCalledWith(
                expect.objectContaining({ inlineStylesheetBudgetRules: 10_000 })
            )
        })

        it('passes an explicit inlineStylesheetBudgetRules of 0 through to rrweb.record to disable the budget', () => {
            posthog.config.session_recording.inlineStylesheetBudgetRules = 0

            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))

            expect(assignableWindow.__PosthogExtensions__.rrweb.record).toHaveBeenCalledWith(
                expect.objectContaining({ inlineStylesheetBudgetRules: 0 })
            )
        })

        it('passes a raised inlineStylesheetBudgetRules through to rrweb.record', () => {
            posthog.config.session_recording.inlineStylesheetBudgetRules = 50_000

            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))

            expect(assignableWindow.__PosthogExtensions__.rrweb.record).toHaveBeenCalledWith(
                expect.objectContaining({ inlineStylesheetBudgetRules: 50_000 })
            )
        })

        it('passes a configured attributeFilter through to rrweb.record', () => {
            posthog.config.session_recording.attributeFilter = ['class', 'value']

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )

            expect(assignableWindow.__PosthogExtensions__.rrweb.record).toHaveBeenCalledWith(
                expect.objectContaining({
                    attributeFilter: ['class', 'value'],
                })
            )
        })

        it('still starts when the bundled core has no SessionIdManager.on (version skew with CDN recorder)', () => {
            // The recorder chunk is loaded from the CDN and can run against an older bundled core.
            // SessionIdManager.on was only added in posthog-js 1.268.6, so simulate an older core that
            // lacks it and assert start() degrades gracefully instead of throwing a TypeError.
            // Deliberately removing the method to emulate an older core (it lives on
            // the prototype, so overriding the instance property is how we make it "not a function")
            sessionManager.on = undefined

            expect(() =>
                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({
                        sessionRecording: {
                            endpoint: '/s/',
                        },
                    })
                )
            ).not.toThrow()

            // recording still starts, it just skips the forced-idle-reset listener
            expect(assignableWindow.__PosthogExtensions__.rrweb.record).toHaveBeenCalled()
            expect(sessionRecording['_lazyLoadedSessionRecording']['isStarted']).toEqual(true)
            expect(sessionRecording['_lazyLoadedSessionRecording']['_onSessionIdleResetForcedListener']).toBeUndefined()
        })

        it('records events emitted before and after starting recording', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )
            expect(loadScriptMock).toHaveBeenCalled()

            _emit(createIncrementalSnapshot({ data: { source: 1 } }))
            expect(posthog.capture).not.toHaveBeenCalled()

            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer']).toEqual({
                data: [
                    {
                        data: {
                            source: 1,
                        },
                        type: 3,
                    },
                ],
                sizes: [30],
                size: 30,
                // session id and window id are not null 🚀
                sessionId: sessionId,
                windowId: 'windowId',
            })

            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))

            // next call to emit won't flush the buffer
            // the events aren't big enough
            _emit(createIncrementalSnapshot({ data: { source: 2 } }))

            // access private method 🤯so we don't need to wait for the timer
            sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()
            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data.length).toEqual(0)

            expect(posthog.capture).toHaveBeenCalledTimes(1)
            expect(posthog.capture).toHaveBeenCalledWith(
                '$snapshot',
                {
                    $snapshot_bytes: 60,
                    $snapshot_data: [
                        { type: 3, data: { source: 1 } },
                        { type: 3, data: { source: 2 } },
                    ],
                    $session_id: sessionId,
                    $window_id: 'windowId',
                    $lib: 'web',
                    $lib_version: '0.0.1',
                    $snapshot_host: 'localhost',
                },
                {
                    _url: 'https://test.com/s/',
                    _noTruncate: true,
                    _batchKey: 'recordings',
                    skip_client_rate_limiting: true,
                }
            )
            const captureArguments = vi.mocked(posthog.capture).mock.calls[0]
            expect(captureArguments[1].$session_id).toBe(sessionId)
            expect([
                captureArguments[0],
                { ...captureArguments[1], $session_id: '<generated-session-id>' },
                captureArguments[2],
            ]).toMatchSnapshot()
        })

        it('picks up the snapshot cost on a microtask when the emit-time read is stale', async () => {
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))

            const rrweb = assignableWindow.__PosthogExtensions__.rrweb
            // rrweb emits the FullSnapshot partway through takeFullSnapshot, before its
            // cost window closes, so the synchronous read can see no cost at all
            vi.mocked(rrweb.getLastSnapshotCost).mockReturnValue(null)
            _emit(createFullSnapshot())
            expect(sessionRecording['_lazyLoadedSessionRecording']['_lastSeenSnapshotCost']).toBeUndefined()

            const cost = {
                durationMs: 100,
                stylesheetMs: 10,
                nodeCount: 5,
                cssRuleCount: 7,
                nonDeferrableCssRuleCount: 2,
                deferredStylesheetCount: 0,
            }
            vi.mocked(rrweb.getLastSnapshotCost).mockReturnValue(cost)
            await Promise.resolve()

            expect(sessionRecording['_lazyLoadedSessionRecording']['_lastSeenSnapshotCost']).toEqual(cost)
        })

        it('resets snapshot cost tracking on session change', () => {
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))

            sessionRecording['_lazyLoadedSessionRecording']['_lastSeenSnapshotCost'] = {
                durationMs: 3918,
                stylesheetMs: 3000,
                nodeCount: 1,
                cssRuleCount: 1,
                nonDeferrableCssRuleCount: 0,
                deferredStylesheetCount: 0,
            }

            sessionRecording['_lazyLoadedSessionRecording']['_onSessionIdCallback']('new-session-id', 'new-window-id', {
                activityTimeout: true,
            })

            expect(sessionRecording['_lazyLoadedSessionRecording']['_lastSeenSnapshotCost']).toBeUndefined()
            expect(assignableWindow.__PosthogExtensions__.rrweb.resetSnapshotCostState).toHaveBeenCalled()
        })

        it.each(['stop', 'discard'] as const)(
            'does not restart on rotation when the $session_ending flush calls %s',
            (stopMethod) => {
                sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
                const recorder = sessionRecording['_lazyLoadedSessionRecording']
                expect(recorder.isStarted).toBe(true)
                const addCustomEvent = recorder['_tryAddCustomEvent'].bind(recorder)
                vi.spyOn(recorder as any, '_tryAddCustomEvent').mockImplementation((tag: any, payload: any) => {
                    if (tag === '$session_ending') {
                        recorder[stopMethod]()
                    }
                    return addCustomEvent(tag, payload)
                })

                recorder['_onSessionIdCallback']('new-session-id', 'new-window-id', { activityTimeout: true })

                expect(recorder.isStarted).toBe(false)
                expect(recorder['_sessionId']).toBe('new-session-id')
            }
        )

        it.each(['attribute', 'oversized'] as const)(
            'reports cumulative %s mutation drops only on snapshots and resets on rotation',
            (kind) => {
                sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
                releaseInteractionHold()
                const recorder = sessionRecording['_lazyLoadedSessionRecording']
                const keys = [
                    '$sdk_debug_replay_throttled_mutations_dropped',
                    '$sdk_debug_replay_oversized_mutations_dropped',
                    '$sdk_debug_replay_oversized_mutation_bytes_dropped',
                ]
                const flushSnapshot = () => {
                    vi.mocked(posthog.capture).mockClear()
                    _emit(createFullSnapshot())
                    recorder['_flushBuffer']()
                    expect(posthog.capture).toHaveBeenCalledWith('$snapshot', expect.any(Object), expect.any(Object))
                    return vi.mocked(posthog.capture).mock.calls[0][1]!
                }
                const initial = flushSnapshot()
                for (const key of keys) {
                    expect(initial).not.toHaveProperty(key)
                }
                const options = recorder['_mutationThrottler']!['_options']
                for (let count = 1; count <= 2; count++) {
                    if (kind === 'attribute') {
                        options.onDroppedAttributeMutations?.(3)
                    } else {
                        options.onDroppedOversizedMutation?.(2048)
                    }
                    const snapshot = flushSnapshot()
                    const expected =
                        kind === 'attribute'
                            ? { $sdk_debug_replay_throttled_mutations_dropped: count * 3 }
                            : {
                                  $sdk_debug_replay_oversized_mutations_dropped: count,
                                  $sdk_debug_replay_oversized_mutation_bytes_dropped: count * 2048,
                              }
                    expect(snapshot).toMatchObject(expected)
                    for (const key of keys) {
                        if (!(key in expected)) {
                            expect(snapshot).not.toHaveProperty(key)
                        }
                        expect(recorder.sdkDebugProperties).not.toHaveProperty(key)
                    }
                }
                recorder['_onSessionIdCallback']('new-session-id', 'new-window-id', { activityTimeout: true })
                releaseInteractionHold()
                const rotated = flushSnapshot()
                for (const key of keys) {
                    expect(rotated).not.toHaveProperty(key)
                }
            }
        )

        it('resets rrweb max depth state on session change', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )

            // simulate session id change callback
            sessionRecording['_lazyLoadedSessionRecording']['_onSessionIdCallback']('new-session-id', 'new-window-id', {
                activityTimeout: true,
            })

            expect(assignableWindow.__PosthogExtensions__.rrweb.resetMaxDepthState).toHaveBeenCalled()
        })

        it('buffers emitted events', () => {
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )
            expect(loadScriptMock).toHaveBeenCalled()

            _emit(createIncrementalSnapshot({ data: { source: 1 } }))
            _emit(createIncrementalSnapshot({ data: { source: 2 } }))

            expect(posthog.capture).not.toHaveBeenCalled()
            expect(sessionRecording['_lazyLoadedSessionRecording']['_flushBufferTimer']).not.toBeUndefined()

            sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()
            expect(sessionRecording['_lazyLoadedSessionRecording']['_flushBufferTimer']).toBeUndefined()

            expect(posthog.capture).toHaveBeenCalledTimes(1)
            expect(posthog.capture).toHaveBeenCalledWith(
                '$snapshot',
                {
                    $session_id: sessionId,
                    $window_id: 'windowId',
                    $snapshot_bytes: 60,
                    $snapshot_data: [
                        { type: 3, data: { source: 1 } },
                        { type: 3, data: { source: 2 } },
                    ],
                    $lib: 'web',
                    $lib_version: '0.0.1',
                    $snapshot_host: 'localhost',
                },
                {
                    _url: 'https://test.com/s/',
                    _noTruncate: true,
                    _batchKey: 'recordings',
                    skip_client_rate_limiting: true,
                }
            )
        })

        it('flushes buffer if the size of the buffer hits the limit', () => {
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )
            expect(loadScriptMock).toHaveBeenCalled()
            const bigData = 'a'.repeat(RECORDING_MAX_EVENT_SIZE * 0.8)

            _emit(createIncrementalSnapshot({ data: { source: 1, payload: bigData } }))
            _emit(createIncrementalSnapshot({ data: { source: 1, payload: 1 } }))
            _emit(createIncrementalSnapshot({ data: { source: 1, payload: 2 } }))

            expect(posthog.capture).not.toHaveBeenCalled()
            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer']).toMatchObject({ size: 755101 })

            // Another big event means the old data will be flushed
            _emit(createIncrementalSnapshot({ data: { source: 1, payload: bigData } }))
            expect(posthog.capture).toHaveBeenCalled()
            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data.length).toEqual(1) // The new event
            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer']).toMatchObject({ size: 755017 })
        })

        it('maintains the buffer if the recording is buffering', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        eventTriggers: ['waiting_for_an_event_means_we_are_buffering'],
                    },
                })
            )
            expect(loadScriptMock).toHaveBeenCalled()

            const bigData = 'a'.repeat(RECORDING_MAX_EVENT_SIZE * 0.8)

            _emit(createIncrementalSnapshot({ data: { source: 1, payload: bigData } }))
            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer']).toMatchObject({ size: 755017 }) // the size of the big data event
            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data.length).toEqual(1) // full snapshot and a big event

            _emit(createIncrementalSnapshot({ data: { source: 1, payload: 1 } }))
            _emit(createIncrementalSnapshot({ data: { source: 1, payload: 2 } }))

            expect(posthog.capture).not.toHaveBeenCalled()
            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer']).toMatchObject({ size: 755101 })

            // Another big event means the old data will be flushed
            _emit(createIncrementalSnapshot({ data: { source: 1, payload: bigData } }))
            // but the recording is still buffering
            expect(sessionRecording.status).toBe('buffering')
            expect(posthog.capture).not.toHaveBeenCalled()
            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data.length).toEqual(4) // + the new event
            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer']).toMatchObject({
                size: 755017 + 755101,
            }) // the size of the big data event
        })

        it('flushes buffer if the session_id changes', () => {
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )

            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].sessionId).toEqual(sessionId)

            _emit(createIncrementalSnapshot({ emit: 1 }))

            expect(posthog.capture).not.toHaveBeenCalled()
            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].sessionId).not.toEqual(null)
            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data).toEqual([
                { data: { source: 1 }, emit: 1, type: 3 },
            ])

            // Not exactly right but easier to test than rotating the session id
            // this simulates as the session id changing _after_ it has initially been set
            // i.e. the data in the buffer should be sent with 'otherSessionId'
            sessionRecording['_lazyLoadedSessionRecording']['_buffer']!.sessionId = 'otherSessionId'
            _emit(createIncrementalSnapshot({ emit: 2 }))

            expect(posthog.capture).toHaveBeenCalledWith(
                '$snapshot',
                {
                    $session_id: 'otherSessionId',
                    $window_id: 'windowId',
                    $snapshot_data: [{ data: { source: 1 }, emit: 1, type: 3 }],
                    $snapshot_bytes: 39,
                    $lib: 'web',
                    $lib_version: '0.0.1',
                    $snapshot_host: 'localhost',
                },
                {
                    _url: 'https://test.com/s/',
                    _noTruncate: true,
                    _batchKey: 'recordings',
                    skip_client_rate_limiting: true,
                }
            )

            // and the rrweb event emitted _after_ the session id change should be sent yet
            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer']).toEqual({
                data: [
                    {
                        data: {
                            source: 1,
                        },
                        emit: 2,
                        type: 3,
                    },
                ],
                sizes: [39],
                sessionId: sessionId,
                size: 39,
                windowId: 'windowId',
            })
        })

        it("doesn't load recording script if already loaded", () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )
            loadScriptMock.mockClear()

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )
            expect(loadScriptMock).not.toHaveBeenCalled()
        })

        it('loads recording script from right place', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )
            expect(loadScriptMock).toHaveBeenCalledWith(expect.anything(), 'lazy-recorder', expect.anything())
        })

        it('session recording can be turned on and off', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )

            expect(sessionRecording.started).toEqual(true)
            expect(sessionRecording['_lazyLoadedSessionRecording']['_stopRrweb']).not.toEqual(undefined)

            sessionRecording.stopRecording()

            expect(sessionRecording['_lazyLoadedSessionRecording']['_stopRrweb']).toEqual(undefined)
            expect(sessionRecording.started).toEqual(false)
        })

        it('completes teardown when the rrweb stop closure throws', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )
            expect(sessionRecording.started).toEqual(true)

            sessionRecording['_lazyLoadedSessionRecording']['_stopRrweb'] = () => {
                throw new TypeError('h is not a function')
            }

            expect(() => sessionRecording.stopRecording()).not.toThrow()

            expect(sessionRecording['_lazyLoadedSessionRecording']['_stopRrweb']).toEqual(undefined)
            expect(sessionRecording.started).toEqual(false)
        })

        it('can emit when there are circular references', () => {
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )

            const someObject = { emit: 1 }
            // the same object can be there multiple times
            const circularObject: Record<string, any> = { emit: someObject, again: someObject }
            // but a circular reference will be replaced
            circularObject.circularReference = circularObject
            _emit(createFullSnapshot(circularObject))

            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer']).toEqual({
                data: [
                    {
                        again: {
                            emit: 1,
                        },
                        circularReference: {
                            again: {
                                emit: 1,
                            },
                            // the circular reference is captured to the buffer,
                            // but it didn't explode when estimating size
                            circularReference: expect.any(Object),
                            emit: {
                                emit: 1,
                            },
                        },
                        data: {},
                        emit: {
                            emit: 1,
                        },
                        type: 2,
                    },
                ],
                sizes: [149],
                sessionId: sessionId,
                size: 149,
                windowId: 'windowId',
            })
        })

        describe('the session id manager', () => {
            const startingDate = new Date()

            const emitAtDateTime = (date: Date, source = 1) =>
                _emit({
                    event: 123,
                    type: INCREMENTAL_SNAPSHOT_EVENT_TYPE,
                    timestamp: date.getTime(),
                    data: {
                        source,
                    },
                })

            describe('onSessionId Callbacks', () => {
                let mockCallback: Mock<Parameters<SessionIdChangedCallback>, ReturnType<SessionIdChangedCallback>>
                let unsubscribeCallback: () => void

                beforeEach(() => {
                    vi.useFakeTimers().setSystemTime(startingDate)
                    sessionManager = new SessionIdManager(
                        createMockPostHog({
                            config,
                            persistence: new PostHogPersistence(config),
                            register: vi.fn(),
                        })
                    )
                    posthog.sessionManager = sessionManager

                    mockCallback = vi.fn()
                    unsubscribeCallback = sessionManager.onSessionId(mockCallback)

                    expect(mockCallback).not.toHaveBeenCalled()

                    sessionRecording.onRemoteConfig(
                        makeFlagsResponse({
                            sessionRecording: {
                                endpoint: '/s/',
                            },
                        })
                    )
                    sessionRecording['_lazyLoadAndStart']()

                    expect(mockCallback).toHaveBeenCalledTimes(1)
                })

                afterEach(() => {
                    vi.useRealTimers()
                })

                it('calls the callback when the session id changes', () => {
                    const startingSessionId = sessionManager['_getSessionId']()[1]

                    emitAtDateTime(startingDate)

                    emitAtDateTime(
                        new Date(
                            startingDate.getFullYear(),
                            startingDate.getMonth(),
                            startingDate.getDate(),
                            startingDate.getHours(),
                            startingDate.getMinutes() + 1
                        )
                    )

                    const inactivityThresholdLater = new Date(
                        startingDate.getFullYear(),
                        startingDate.getMonth(),
                        startingDate.getDate(),
                        startingDate.getHours(),
                        startingDate.getMinutes() + 32
                    )

                    // restarting the session checks the session id using "now" so we need to fix that
                    vi.useFakeTimers().setSystemTime(inactivityThresholdLater)
                    emitAtDateTime(inactivityThresholdLater)

                    expect(sessionManager['_getSessionId']()[1]).not.toEqual(startingSessionId)

                    expect(mockCallback).toHaveBeenCalledTimes(2)
                    // last call received the new session id
                    expect(mockCallback.mock.calls[1][0]).toEqual(sessionManager['_getSessionId']()[1])
                })

                it('does not calls the callback when the session id changes after unsubscribe', () => {
                    unsubscribeCallback()

                    const startingSessionId = sessionManager['_getSessionId']()[1]
                    emitAtDateTime(startingDate)
                    emitAtDateTime(
                        new Date(
                            startingDate.getFullYear(),
                            startingDate.getMonth(),
                            startingDate.getDate(),
                            startingDate.getHours(),
                            startingDate.getMinutes() + 1
                        )
                    )

                    const inactivityThresholdLater = new Date(
                        startingDate.getFullYear(),
                        startingDate.getMonth(),
                        startingDate.getDate(),
                        startingDate.getHours(),
                        startingDate.getMinutes() + 32
                    )
                    emitAtDateTime(inactivityThresholdLater)

                    expect(sessionManager['_getSessionId']()[1]).not.toEqual(startingSessionId)

                    expect(mockCallback).toHaveBeenCalledTimes(1)
                    // the only call received the original session id
                    expect(mockCallback.mock.calls[0][0]).toEqual(startingSessionId)
                })
            })

            describe('with a real session id manager', () => {
                beforeEach(() => {
                    sessionManager = new SessionIdManager(
                        createMockPostHog({
                            config,
                            persistence: new PostHogPersistence(config),
                            register: vi.fn(),
                        })
                    )
                    posthog.sessionManager = sessionManager

                    sessionRecording.onRemoteConfig(
                        makeFlagsResponse({
                            sessionRecording: {
                                endpoint: '/s/',
                            },
                        })
                    )
                    sessionRecording['_lazyLoadAndStart']()
                })

                it('does not change session id for a second _emit', () => {
                    const startingSessionId = sessionManager['_getSessionId']()[1]

                    emitAtDateTime(startingDate)
                    emitAtDateTime(
                        new Date(
                            startingDate.getFullYear(),
                            startingDate.getMonth(),
                            startingDate.getDate(),
                            startingDate.getHours(),
                            startingDate.getMinutes() + 1
                        )
                    )

                    expect(sessionManager['_getSessionId']()[1]).toEqual(startingSessionId)
                })

                it('restarts recording if the session is rotated because session has been inactive for 30 minutes', () => {
                    const startingSessionId = sessionManager['_getSessionId']()[1]

                    const endEpochSpy = vi.spyOn(
                        sessionRecording['_lazyLoadedSessionRecording'] as any,
                        '_endEpochForRotation'
                    )
                    sessionRecording['_lazyLoadedSessionRecording'].start = vi.fn()

                    emitAtDateTime(startingDate)
                    emitAtDateTime(
                        new Date(
                            startingDate.getFullYear(),
                            startingDate.getMonth(),
                            startingDate.getDate(),
                            startingDate.getHours(),
                            startingDate.getMinutes() + 1
                        )
                    )

                    const inactivityThresholdLater = new Date(
                        startingDate.getFullYear(),
                        startingDate.getMonth(),
                        startingDate.getDate(),
                        startingDate.getHours(),
                        startingDate.getMinutes() + 32
                    )
                    emitAtDateTime(inactivityThresholdLater)

                    expect(sessionManager['_getSessionId']()[1]).not.toEqual(startingSessionId)
                    expect(endEpochSpy).toHaveBeenCalled()
                    expect(sessionRecording['_lazyLoadedSessionRecording'].start).toHaveBeenCalled()
                })

                it('restarts recording if the session is rotated because max time has passed', () => {
                    const startingSessionId = sessionManager['_getSessionId']()[1]

                    const endEpochSpy = vi.spyOn(
                        sessionRecording['_lazyLoadedSessionRecording'] as any,
                        '_endEpochForRotation'
                    )
                    sessionRecording['_lazyLoadedSessionRecording'].start = vi.fn()

                    emitAtDateTime(startingDate)
                    emitAtDateTime(
                        new Date(
                            startingDate.getFullYear(),
                            startingDate.getMonth(),
                            startingDate.getDate(),
                            startingDate.getHours(),
                            startingDate.getMinutes() + 1
                        )
                    )

                    const moreThanADayLater = new Date(
                        startingDate.getFullYear(),
                        startingDate.getMonth(),
                        startingDate.getDate() + 1,
                        startingDate.getHours() + 1
                    )
                    const start = sessionManager['_getSessionId']()[2]!
                    sessionManager['_setSessionId'](startingSessionId!, moreThanADayLater.getTime() - 1000, start)
                    const changed = vi.fn()
                    const unsubscribe = sessionManager.onSessionId(changed)
                    changed.mockClear()
                    emitAtDateTime(moreThanADayLater)
                    expect(changed).toHaveBeenCalledWith(
                        expect.any(String),
                        expect.any(String),
                        expect.objectContaining({
                            activityTimeout: false,
                            sessionPastMaximumLength: true,
                        })
                    )
                    unsubscribe()

                    expect(sessionManager['_getSessionId']()[1]).not.toEqual(startingSessionId)

                    expect(endEpochSpy).toHaveBeenCalled()
                    expect(sessionRecording['_lazyLoadedSessionRecording'].start).toHaveBeenCalled()
                })
            })
        })
    })

    describe('URL blocking', () => {
        it('does not capture JSON-LD read on the initial blocked URL after navigation', async () => {
            const script = document.createElement('script')
            script.type = 'application/ld+json'
            script.textContent = JSON.stringify({
                '@context': 'https://schema.org',
                '@type': 'Product',
                name: 'Blocked page product',
            })
            document.body.appendChild(script)
            posthog.config.session_recording.captureJsonLd = true
            fakeNavigateTo('https://test.com/blocked')

            try {
                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({
                        sessionRecording: {
                            endpoint: '/s/',
                            urlBlocklist: [{ matching: 'regex', url: '/blocked' }],
                        },
                    })
                )

                fakeNavigateTo('https://test.com/allowed')
                _emit(createMetaSnapshot())
                await Promise.resolve()
                expect(_addCustomEvent).not.toHaveBeenCalledWith(
                    '$json_ld',
                    expect.objectContaining({ name: 'Blocked page product' })
                )

                script.textContent = JSON.stringify({
                    '@context': 'https://schema.org',
                    '@type': 'Product',
                    name: 'Allowed page product',
                })
                await Promise.resolve()
                expect(_addCustomEvent).toHaveBeenCalledWith('$json_ld', {
                    '@context': 'https://schema.org',
                    '@type': 'Product',
                    name: 'Allowed page product',
                })
            } finally {
                script.remove()
            }
        })

        it('does not flush buffer and includes pause event when hitting blocked URL', async () => {
            posthog.config.session_recording.captureJsonLd = true
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        urlBlocklist: [
                            {
                                matching: 'regex',
                                url: '/blocked',
                            },
                        ],
                    },
                })
            )
            // Emit some events before hitting blocked URL
            _emit(createIncrementalSnapshot({ data: { source: 1 } }))
            _emit(createIncrementalSnapshot({ data: { source: 2 } }))

            // Simulate URL change to blocked URL
            fakeNavigateTo('https://test.com/blocked')

            expect(posthog.capture).not.toHaveBeenCalled()

            // Verify subsequent events are not captured while on blocked URL
            _emit(createIncrementalSnapshot({ data: { source: 3 } }))
            _emit(createIncrementalSnapshot({ data: { source: 4 } }))

            const blockedJsonLd = document.createElement('script')
            blockedJsonLd.type = 'application/ld+json'
            blockedJsonLd.textContent = JSON.stringify({
                '@context': 'https://schema.org',
                '@type': 'Product',
                name: 'Blocked page product',
            })
            document.body.appendChild(blockedJsonLd)
            await Promise.resolve()
            expect(_addCustomEvent).not.toHaveBeenCalledWith(
                '$json_ld',
                expect.objectContaining({ name: 'Blocked page product' })
            )

            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data).toEqual([
                {
                    data: {
                        source: 1,
                    },
                    type: 3,
                },
                {
                    data: {
                        source: 2,
                    },
                    type: 3,
                },
            ])

            // Simulate URL change to allowed URL
            fakeNavigateTo('https://test.com/allowed')
            blockedJsonLd.textContent = JSON.stringify({
                '@context': 'https://schema.org',
                '@type': 'Product',
                name: 'Product changed before resume',
            })

            // Verify recording resumes with resume event
            _emit(createIncrementalSnapshot({ data: { source: 5 } }))
            await Promise.resolve()
            expect(_addCustomEvent).not.toHaveBeenCalledWith(
                '$json_ld',
                expect.objectContaining({ name: 'Product changed before resume' })
            )

            blockedJsonLd.textContent = JSON.stringify({
                '@context': 'https://schema.org',
                '@type': 'Product',
                name: 'Allowed page product',
            })
            await Promise.resolve()
            expect(_addCustomEvent).toHaveBeenCalledWith('$json_ld', {
                '@context': 'https://schema.org',
                '@type': 'Product',
                name: 'Allowed page product',
            })
            blockedJsonLd.remove()

            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data).toStrictEqual([
                {
                    data: {
                        source: 1,
                    },
                    type: 3,
                },
                {
                    data: {
                        source: 2,
                    },
                    type: 3,
                },
                // restarts with a snapshot
                expect.objectContaining({
                    type: 2,
                }),
                expect.objectContaining({
                    type: 3,
                    data: { source: 5 },
                }),
            ])
        })

        it('only pauses once when sampling determines session should not record', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        sampleRate: '0.00',
                        urlBlocklist: [
                            {
                                matching: 'regex',
                                url: '/blocked',
                            },
                        ],
                    },
                })
            )
            _addCustomEvent.mockClear()
            expect(sessionRecording.status).toBe('disabled')
            expect(sessionRecording['_lazyLoadedSessionRecording']['_urlTriggerMatching']['urlBlocked']).toBe(false)
            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data).toHaveLength(0)

            fakeNavigateTo('https://test.com/blocked')
            // check is trigger by rrweb emit, not the navigation per se, so...
            _emit(createFullSnapshot({ data: { source: 1 } }))

            expect(posthog.capture).not.toHaveBeenCalled()
            expect(sessionRecording.status).toBe('paused')
            expect(sessionRecording['_lazyLoadedSessionRecording']['_urlTriggerMatching']['urlBlocked']).toBe(true)
            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data).toHaveLength(0)
            expect(_addCustomEvent).toHaveBeenCalledWith('recording paused', {
                reason: 'url blocker',
            })
            _addCustomEvent.mockClear()

            _emit(createIncrementalSnapshot({ data: { source: 1 } }))
            // regression: to check we've not accidentally got stuck in a pausing loop
            expect(_addCustomEvent).not.toHaveBeenCalledWith('recording paused', {
                reason: 'url blocker',
            })
        })
    })

    describe('Event triggering', () => {
        it('uses the active snapshot interval immediately after a trigger matches', () => {
            vi.useFakeTimers()
            try {
                posthog.config.session_recording!.full_snapshot_interval_millis = 30_000
                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({
                        sessionRecording: {
                            endpoint: '/s/',
                            eventTriggers: ['$exception'],
                        },
                    })
                )

                const takeFullSnapshot = vi.spyOn(
                    sessionRecording['_lazyLoadedSessionRecording'] as any,
                    '_tryTakeFullSnapshot'
                )

                simpleEventEmitter.emit('eventCaptured', { event: '$exception' })
                expect(sessionRecording.status).toBe('active')

                vi.advanceTimersByTime(30_000)
                expect(takeFullSnapshot).toHaveBeenCalledTimes(1)
            } finally {
                vi.useRealTimers()
            }
        })

        it('does not restart the snapshot timer when a trigger matches on a blocked URL', () => {
            vi.useFakeTimers()
            try {
                fakeNavigateTo('https://test.com/blocked')
                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({
                        sessionRecording: {
                            endpoint: '/s/',
                            eventTriggers: ['$exception'],
                            urlBlocklist: [{ url: '/blocked', matching: 'regex' }],
                        },
                    })
                )

                _emit(createFullSnapshot())
                expect(sessionRecording.status).toBe('paused')
                expect(sessionRecording['_lazyLoadedSessionRecording']['_fullSnapshotTimer']).toBeUndefined()

                simpleEventEmitter.emit('eventCaptured', { event: '$exception' })

                expect(sessionRecording.status).toBe('paused')
                expect(sessionRecording['_lazyLoadedSessionRecording']['_fullSnapshotTimer']).toBeUndefined()
            } finally {
                vi.useRealTimers()
            }
        })

        it.each([
            [undefined, 60_000],
            [120_000, 120_000],
            [1000, 1000],
            [3_600_000, 3_600_000],
            [0, 60_000],
            [-1, 60_000],
            [999, 60_000],
            [3_600_001, 60_000],
            [Number.NaN, 60_000],
            [Number.POSITIVE_INFINITY, 60_000],
        ])('uses pending trigger buffer interval %s as %s', (configuredInterval, expectedInterval) => {
            if (!isUndefined(configuredInterval)) {
                posthog.config.session_recording!.trigger_pending_buffer_interval_millis = configuredInterval
            }
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        eventTriggers: ['$exception'],
                    },
                })
            )

            expect(sessionRecording.status).toBe('buffering')
            expect(sessionRecording['_lazyLoadedSessionRecording']['_fullSnapshotIntervalMillis']).toBe(
                expectedInterval
            )
        })

        it('flushes buffer and starts when sees event', async () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        eventTriggers: ['$exception'],
                    },
                })
            )
            expect(sessionRecording.status).toBe('buffering')
            const events = [
                createIncrementalSnapshot({ data: { source: 1 } }),
                createIncrementalSnapshot({ data: { source: 2 } }),
            ]
            events.forEach((event) => _emit(event))
            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data).toEqual(events)
            simpleEventEmitter.emit('eventCaptured', { event: 'not-$exception' })
            expect(sessionRecording.status).toBe('buffering')
            simpleEventEmitter.emit('eventCaptured', { event: '$exception' })
            expect(sessionRecording.status).toBe('active')
            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data).toHaveLength(0)
            expect(posthog.capture).toHaveBeenCalledWith(
                '$snapshot',
                expect.objectContaining({ $snapshot_data: events }),
                expect.anything()
            )
        })

        it('starts if sees an event but still waiting for a URL when in OR', async () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        eventTriggers: ['$exception'],
                        urlTriggers: [{ url: 'start-on-me', matching: 'regex' }],
                        triggerMatchType: 'any',
                    },
                })
            )

            expect(sessionRecording.status).toBe('buffering')

            // Emit some events before hitting blocked URL
            _emit(createIncrementalSnapshot({ data: { source: 1 } }))
            _emit(createIncrementalSnapshot({ data: { source: 2 } }))

            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data).toHaveLength(2)

            simpleEventEmitter.emit('eventCaptured', { event: 'not-$exception' })

            expect(sessionRecording.status).toBe('buffering')

            simpleEventEmitter.emit('eventCaptured', { event: '$exception' })

            // even though still waiting for URL to trigger
            expect(sessionRecording.status).toBe('active')
        })

        it('does not start if sees an event but still waiting for a URL when in AND', async () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        eventTriggers: ['$exception'],
                        urlTriggers: [{ url: 'start-on-me', matching: 'regex' }],
                        triggerMatchType: 'all',
                    },
                })
            )

            expect(sessionRecording.status).toBe('buffering')

            // Emit some events before hitting blocked URL
            _emit(createIncrementalSnapshot({ data: { source: 1 } }))
            _emit(createIncrementalSnapshot({ data: { source: 2 } }))

            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data).toHaveLength(2)

            simpleEventEmitter.emit('eventCaptured', { event: 'not-$exception' })

            expect(sessionRecording.status).toBe('buffering')

            simpleEventEmitter.emit('eventCaptured', { event: '$exception' })

            // because still waiting for URL to trigger
            expect(sessionRecording.status).toBe('buffering')

            // and we can name which leg is still pending so a customer can debug the buffering
            expect(sessionRecording['_lazyLoadedSessionRecording']['_describePendingTriggerConditions']()).toEqual([
                'URL condition not matched',
            ])
        })

        it('evaluates recording status once per active flush', () => {
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))

            const lazyRecorder = sessionRecording['_lazyLoadedSessionRecording']
            releaseInteractionHold()
            expect(sessionRecording.status).toBe('active')
            const getStatus = vi.spyOn(lazyRecorder['_strategy']!, 'getStatus')

            lazyRecorder['_flushBuffer']()

            expect(getStatus).toHaveBeenCalledTimes(1)
        })

        it('reports a pending condition once per change', () => {
            const previousDebug = assignableWindow.POSTHOG_DEBUG
            assignableWindow.POSTHOG_DEBUG = true
            const logSpy = vi.spyOn(window!.console, 'log').mockImplementation(() => {})
            const registerSpy = vi.spyOn(posthog, 'register_for_session')

            try {
                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({
                        sessionRecording: {
                            endpoint: '/s/',
                            urlTriggers: [{ url: 'start-on-me', matching: 'regex' }],
                        },
                    })
                )
                // A fresh recorder holds all flushes until interaction; this test targets trigger buffering.
                releaseInteractionHold()
                const lazyRecorder = sessionRecording['_lazyLoadedSessionRecording']

                lazyRecorder['_flushBuffer']()
                lazyRecorder['_flushBuffer']()

                expect(
                    logSpy.mock.calls
                        .filter((call) => typeof call[1] === 'string' && call[1].startsWith('buffering:'))
                        .map((call) => call[1])
                ).toEqual(['buffering: URL condition not matched'])
                expect(
                    registerSpy.mock.calls.flatMap(([properties]) =>
                        SDK_DEBUG_REPLAY_PENDING_TRIGGER_CONDITIONS in properties
                            ? [properties[SDK_DEBUG_REPLAY_PENDING_TRIGGER_CONDITIONS]]
                            : []
                    )
                ).toEqual([['URL condition not matched']])
            } finally {
                registerSpy.mockRestore()
                logSpy.mockRestore()
                assignableWindow.POSTHOG_DEBUG = previousDebug
            }
        })

        it('reports the same condition again after leaving buffering', () => {
            const previousDebug = assignableWindow.POSTHOG_DEBUG
            assignableWindow.POSTHOG_DEBUG = true
            const logSpy = vi.spyOn(window!.console, 'log').mockImplementation(() => {})
            const registerSpy = vi.spyOn(posthog, 'register_for_session')

            try {
                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({
                        sessionRecording: {
                            endpoint: '/s/',
                            urlTriggers: [{ url: 'start-on-me', matching: 'regex' }],
                        },
                    })
                )
                releaseInteractionHold()
                const lazyRecorder = sessionRecording['_lazyLoadedSessionRecording']

                lazyRecorder['_flushBuffer']()
                lazyRecorder.overrideTrigger('url')
                lazyRecorder['_flushBuffer']()
                posthog.persistence?.unregister(SESSION_RECORDING_URL_TRIGGER_ACTIVATED_SESSION)
                lazyRecorder['_flushBuffer']()

                expect(
                    logSpy.mock.calls
                        .filter((call) => typeof call[1] === 'string' && call[1].startsWith('buffering:'))
                        .map((call) => call[1])
                ).toEqual(['buffering: URL condition not matched', 'buffering: URL condition not matched'])
                expect(
                    registerSpy.mock.calls.flatMap(([properties]) =>
                        SDK_DEBUG_REPLAY_PENDING_TRIGGER_CONDITIONS in properties
                            ? [properties[SDK_DEBUG_REPLAY_PENDING_TRIGGER_CONDITIONS]]
                            : []
                    )
                ).toEqual([['URL condition not matched'], [], ['URL condition not matched']])
            } finally {
                registerSpy.mockRestore()
                logSpy.mockRestore()
                assignableWindow.POSTHOG_DEBUG = previousDebug
            }
        })

        it('reports the same pending condition again after session rotation', () => {
            const previousDebug = assignableWindow.POSTHOG_DEBUG
            assignableWindow.POSTHOG_DEBUG = true
            const logSpy = vi.spyOn(window!.console, 'log').mockImplementation(() => {})

            try {
                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({
                        sessionRecording: {
                            endpoint: '/s/',
                            urlTriggers: [{ url: 'start-on-me', matching: 'regex' }],
                        },
                    })
                )
                releaseInteractionHold()
                const lazyRecorder = sessionRecording['_lazyLoadedSessionRecording']

                lazyRecorder['_flushBuffer']()
                sessionIdGeneratorMock.mockImplementation(() => 'rotated-session-id')
                sessionManager.resetSessionId()
                sessionManager.checkAndGetSessionAndWindowId()
                expect(lazyRecorder.sessionId).toBe('rotated-session-id')
                lazyRecorder['_clearBuffer']()
                releaseInteractionHold()
                lazyRecorder['_flushBuffer']()

                expect(
                    logSpy.mock.calls
                        .filter((call) => typeof call[1] === 'string' && call[1].startsWith('buffering:'))
                        .map((call) => call[1])
                ).toEqual(['buffering: URL condition not matched', 'buffering: URL condition not matched'])
            } finally {
                logSpy.mockRestore()
                assignableWindow.POSTHOG_DEBUG = previousDebug
            }
        })

        it('never sends data when sampling is false regardless of event triggers', async () => {
            // this is a regression test for https://posthoghelp.zendesk.com/agent/tickets/24373
            // where the buffered data was sent to capture when the event trigger fired
            // before the sample rate was taken into account
            // and then would immediately stop

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        eventTriggers: ['$exception'],
                        sampleRate: '0.00', // i.e. never send recording
                        triggerMatchType: 'all',
                    },
                })
            )

            expect(sessionRecording.status).toBe('buffering')
            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data).toHaveLength(0)

            // Emit some events before hitting event trigger
            _emit(createIncrementalSnapshot({ data: { source: 1 } }))
            _emit(createIncrementalSnapshot({ data: { source: 2 } }))

            simpleEventEmitter.emit('eventCaptured', { event: '$exception' })
            expect(sessionRecording.status).toBe('disabled')
            expect(posthog.capture).not.toHaveBeenCalled()
        })

        it('sends data when sampling is false and there is an event triggers in OR mode', async () => {
            // this is a regression test for https://posthoghelp.zendesk.com/agent/tickets/24373
            // where the buffered data was sent to capture when the event trigger fired
            // before the sample rate was taken into account
            // and then would immediately stop

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        eventTriggers: ['$exception'],
                        sampleRate: '0.00', // i.e. never send recording
                        triggerMatchType: 'any',
                    },
                })
            )

            expect(sessionRecording.status).toBe('buffering')
            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data).toHaveLength(0)

            // Emit some events before hitting event trigger
            _emit(createIncrementalSnapshot({ data: { source: 1 } }))
            _emit(createIncrementalSnapshot({ data: { source: 2 } }))

            simpleEventEmitter.emit('eventCaptured', { event: '$exception' })
            expect(sessionRecording.status).toBe('active')
            expect(posthog.capture).toHaveBeenCalled()
        })

        it('clears buffer but keeps most recent meta event when trigger pending and receiving full snapshot', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        eventTriggers: ['$exception'],
                    },
                })
            )

            expect(sessionRecording.status).toBe('buffering')

            _emit(createIncrementalSnapshot({ data: { source: 1 } }))
            _emit(createMetaSnapshot())
            const timestamp = Date.now()
            _emit(createCustomSnapshot({ timestamp }, { tag: 'test' }))
            _emit(createFullSnapshot())

            // Buffer should only data since (including) the meta event
            const bufferData = sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data
            expect(bufferData).toEqual([
                createMetaSnapshot(),
                createCustomSnapshot({ timestamp }, { tag: 'test' }),
                createFullSnapshot(),
            ])
        })
    })

    describe('startIfEnabledOrStop', () => {
        beforeEach(() => {
            // need to cast as any to mock private methods
            vi.spyOn(sessionRecording as any, '_lazyLoadAndStart')
            vi.spyOn(sessionRecording, 'stopRecording')
            vi.spyOn(sessionRecording, 'tryAddCustomEvent')
        })

        it('call _lazyLoadAndStart if its enabled', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )
            expect((sessionRecording as any)._lazyLoadAndStart).toHaveBeenCalled()
        })

        it('sets the pageview capture hook once', () => {
            expect(sessionRecording['_removePageViewCaptureHook']).toBeUndefined()

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )

            expect(sessionRecording['_lazyLoadedSessionRecording']['_removePageViewCaptureHook']).not.toBeUndefined()
            expect(posthog.on).toHaveBeenCalledTimes(1)

            // calling a second time doesn't add another capture hook
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )
            expect(posthog.on).toHaveBeenCalledTimes(1)
        })

        it('removes the pageview capture hook on stop', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )
            expect(sessionRecording['_lazyLoadedSessionRecording']['_removePageViewCaptureHook']).not.toBeUndefined()

            expect(removePageviewCaptureHookMock).not.toHaveBeenCalled()
            sessionRecording.stopRecording()

            expect(removePageviewCaptureHookMock).toHaveBeenCalledTimes(1)
            expect(sessionRecording['_lazyLoadedSessionRecording']['_removePageViewCaptureHook']).toBeUndefined()
        })

        it('clears the flush buffer timer on stop', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )

            // Set a flush buffer timer
            sessionRecording['_lazyLoadedSessionRecording']['_flushBufferTimer'] = setTimeout(() => {}, 1000)
            expect(sessionRecording['_lazyLoadedSessionRecording']['_flushBufferTimer']).not.toBeUndefined()
            const timer = sessionRecording['_lazyLoadedSessionRecording']['_flushBufferTimer']
            const clear = vi.spyOn(globalThis, 'clearTimeout')
            sessionRecording.stopRecording()
            expect(clear).toHaveBeenCalledWith(timer)
            clear.mockRestore()

            expect(sessionRecording['_lazyLoadedSessionRecording']['_flushBufferTimer']).toBeUndefined()
        })

        it('calls mutation throttler stop on stop', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )

            // Create a mutation throttler with a spy
            const mutationThrottler = sessionRecording['_lazyLoadedSessionRecording']['_mutationThrottler']
            expect(mutationThrottler).toBeDefined()
            const stopSpy = vi.spyOn(mutationThrottler!, 'stop')
            sessionRecording.stopRecording()
            expect(stopSpy).toHaveBeenCalled()
        })

        it('clears queued rrweb events on stop', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )

            // Add some queued events
            sessionRecording['_lazyLoadedSessionRecording']['_queuedRRWebEvents'] = [
                { rrwebMethod: () => {}, attempt: 1, enqueuedAt: Date.now() },
                { rrwebMethod: () => {}, attempt: 1, enqueuedAt: Date.now() },
            ]
            expect(sessionRecording['_lazyLoadedSessionRecording']['_queuedRRWebEvents']).toHaveLength(2)

            sessionRecording.stopRecording()

            expect(sessionRecording['_lazyLoadedSessionRecording']['_queuedRRWebEvents']).toHaveLength(0)
        })

        it('clears force idle session id listener on stop', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )

            // Set up a next-session listener (shared by forcedIdleReset and multi-instance handover)
            const mockListener = vi.fn()
            sessionRecording['_lazyLoadedSessionRecording']['_nextSessionIdListener'] = mockListener
            expect(sessionRecording['_lazyLoadedSessionRecording']['_nextSessionIdListener']).toBeDefined()

            sessionRecording.stopRecording()

            expect(mockListener).toHaveBeenCalled()
            expect(sessionRecording['_lazyLoadedSessionRecording']['_nextSessionIdListener']).toBeUndefined()
        })

        it('clears persist flags session listener on stop', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )

            // The listener is created in onRemoteConfig via _persistRemoteConfig
            const mockListener = vi.fn()
            sessionRecording['_persistFlagsOnSessionListener'] = mockListener
            expect(sessionRecording['_persistFlagsOnSessionListener']).toBeDefined()

            sessionRecording.stopRecording()

            expect(mockListener).toHaveBeenCalled()
            expect(sessionRecording['_persistFlagsOnSessionListener']).toBeUndefined()
        })

        it('sets and clears the window and document event listeners', () => {
            const windowAddEventListener = vi.spyOn(window, 'addEventListener')
            const documentAddEventListener = vi.spyOn(document, 'addEventListener')
            const windowRemoveEventListener = vi.spyOn(window, 'removeEventListener')
            const documentRemoveEventListener = vi.spyOn(document, 'removeEventListener')

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )
            expect(sessionRecording['_onBeforeUnload']).not.toBeNull()
            // beforeunload, pagehide, offline, online, storage
            expect(windowAddEventListener).toHaveBeenCalledTimes(5)
            expect(documentAddEventListener).toHaveBeenCalledWith(
                'visibilitychange',
                expect.any(Function),
                expect.any(Object)
            )

            const windowRegistrations = [...windowAddEventListener.mock.calls]
            const documentRegistrations = documentAddEventListener.mock.calls.filter(
                ([type]) => type === 'visibilitychange'
            )
            sessionRecording.stopRecording()
            for (const [type, callback] of windowRegistrations) {
                expect(windowRemoveEventListener).toHaveBeenCalledWith(type, callback)
            }
            for (const [type, callback] of documentRegistrations) {
                expect(documentRemoveEventListener).toHaveBeenCalledWith(type, callback)
            }
            expect(documentRemoveEventListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function))
        })

        it('keeps instance-scoped listeners attached across session rotation while re-ordering pagehide', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )
            const lazy = sessionRecording['_lazyLoadedSessionRecording']!
            const initialSessionListener = lazy['_onSessionIdListener']
            const initialForcedIdleListener = lazy['_onSessionIdleResetForcedListener']
            const initialPageViewHook = lazy['_removePageViewCaptureHook']

            const windowRemoveEventListener = vi.spyOn(window, 'removeEventListener')
            const windowAddEventListener = vi.spyOn(window, 'addEventListener')
            const documentRemoveEventListener = vi.spyOn(document, 'removeEventListener')

            sessionManager['_sessionIdChangedHandlers'].forEach((handler) => {
                handler('rotated-session-id', 'rotated-window-id', {
                    noSessionId: false,
                    activityTimeout: true,
                    sessionPastMaximumLength: false,
                })
            })

            // pagehide is removed so start() re-registers it after rrweb's own pagehide listener,
            // _onSessionIdListener is re-appended at the end of _sessionIdChangedHandlers, and
            // instance-scoped DOM / forced-idle / pageview listeners stay attached.
            expect(windowRemoveEventListener.mock.calls.map(([type]) => type)).toEqual(['pagehide'])
            expect(windowAddEventListener).toHaveBeenCalledWith('pagehide', expect.any(Function), expect.anything())
            expect(documentRemoveEventListener).not.toHaveBeenCalled()
            expect(lazy['_onSessionIdListener']).toBeDefined()
            expect(lazy['_onSessionIdListener']).not.toBe(initialSessionListener)
            expect(lazy['_onSessionIdleResetForcedListener']).toBe(initialForcedIdleListener)
            expect(lazy['_removePageViewCaptureHook']).toBe(initialPageViewHook)
        })

        it('clears transient flush hold and tears down listeners when rrweb fails to start during rotation', () => {
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
            const lazy = sessionRecording['_lazyLoadedSessionRecording']!
            expect(lazy.isStarted).toBe(true)

            const windowRemoveEventListener = vi.spyOn(window, 'removeEventListener')
            const documentRemoveEventListener = vi.spyOn(document, 'removeEventListener')

            vi.mocked(assignableWindow.__PosthogExtensions__!.rrweb!.record).mockImplementationOnce(
                () => undefined as any
            )

            sessionManager['_sessionIdChangedHandlers'].forEach((handler) => {
                handler('failed-rotation-session-id', 'failed-rotation-window-id', {
                    noSessionId: false,
                    activityTimeout: true,
                    sessionPastMaximumLength: false,
                })
            })

            expect(lazy.isStarted).toBe(false)
            expect(lazy.status).toBe('rrweb_error')
            expect(windowRemoveEventListener).toHaveBeenCalledWith('beforeunload', expect.any(Function))
            expect(documentRemoveEventListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function))
            expect(lazy['_onSessionIdListener']).toBeUndefined()
            expect(lazy.sdkDebugProperties.$sdk_debug_replay_flush_hold_reason).toBeUndefined()
            expect(lazy['_isFlushHeld']).toBe(false)
            expect(lazy['_flushHold']).toEqual({ status: 'open' })
        })

        it('tears down instance-scoped listeners if rotation start bails early at _canAskForRrweb', () => {
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
            const lazy = sessionRecording['_lazyLoadedSessionRecording']!
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
            const windowRemoveEventListener = vi.spyOn(window, 'removeEventListener')
            const documentRemoveEventListener = vi.spyOn(document, 'removeEventListener')

            try {
                assignableWindow.__PosthogExtensions__!.rrweb!.recorderOwner = {}

                sessionManager['_sessionIdChangedHandlers'].forEach((handler) => {
                    handler('rotated-session-id', 'rotated-window-id', {
                        noSessionId: false,
                        activityTimeout: true,
                        sessionPastMaximumLength: false,
                    })
                })

                expect(lazy.isStarted).toBe(false)
                expect(lazy['_onSessionIdListener']).toBeUndefined()
                expect(lazy['_onSessionIdleResetForcedListener']).toBeUndefined()
                expect(lazy['_removePageViewCaptureHook']).toBeUndefined()
                expect(windowRemoveEventListener).toHaveBeenCalledWith('beforeunload', expect.any(Function))
                expect(documentRemoveEventListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function))
            } finally {
                warnSpy.mockRestore()
            }
        })

        it('does not re-enter _onSessionIdCallback during rotation start when flush resets the session', () => {
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
            const lazy = sessionRecording['_lazyLoadedSessionRecording']!
            releaseInteractionHold()
            _emit(createIncrementalSnapshot({ data: { source: IncrementalSource.MouseInteraction } }))

            let didReset = false
            ;(posthog.capture as Mock).mockImplementation((eventName: string) => {
                if (eventName === '$snapshot' && !didReset) {
                    didReset = true
                    sessionManager.resetSessionId()
                }
            })
            const startSpy = vi.spyOn(lazy, 'start')

            sessionIdGeneratorMock.mockReturnValueOnce('post-reset-session-3')
            sessionManager['_sessionIdChangedHandlers'].forEach((handler) => {
                handler('rotated-session-2', 'rotated-window-2', {
                    noSessionId: false,
                    activityTimeout: true,
                    sessionPastMaximumLength: false,
                })
            })

            expect(startSpy).toHaveBeenCalledTimes(1)
            expect(lazy.sessionId).toBe('post-reset-session-3')
            expect(_addCustomEvent).not.toHaveBeenCalledWith(
                '$session_id_change',
                expect.objectContaining({ sessionId: 'rotated-session-2' })
            )
        })

        it('preserves _persistFlagsOnSessionListener ordering after second onRemoteConfig and reset', () => {
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))

            const lazy = sessionRecording['_lazyLoadedSessionRecording']!
            expect(lazy.isStarted).toBe(true)

            sessionId = 'rotated-session-1'
            sessionManager.checkAndGetSessionAndWindowId(false, Date.now() + 25 * 60 * 60 * 1000)
            expect(lazy.isStarted).toBe(true)

            posthog.persistence!.clear()
            sessionManager.resetSessionId()
            sessionId = 'post-reset-session-2'
            sessionManager.checkAndGetSessionAndWindowId(false, Date.now() + 25 * 60 * 60 * 1000 + 1000)

            expect(lazy.isStarted).toBe(true)
        })

        it('stops a re-entrant start triggered during _endEpochForRotation flush before starting the new epoch', () => {
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
            const lazy = sessionRecording['_lazyLoadedSessionRecording']!
            releaseInteractionHold()
            _emit(createIncrementalSnapshot({ data: { source: IncrementalSource.MouseInteraction } }))

            let didReentrantStart = false
            ;(posthog.capture as Mock).mockImplementation((eventName: string) => {
                if (eventName === '$snapshot' && !didReentrantStart) {
                    didReentrantStart = true
                    lazy.start()
                }
            })

            const stopProducersSpy = vi.spyOn(lazy as any, '_stopRecordingProducers')
            sessionManager['_sessionIdChangedHandlers'].forEach((handler) => {
                handler('reentrant-flush-session', 'reentrant-flush-window', {
                    noSessionId: false,
                    activityTimeout: true,
                    sessionPastMaximumLength: false,
                })
            })

            expect(didReentrantStart).toBe(true)
            expect(stopProducersSpy).toHaveBeenCalledTimes(2)
            expect(lazy.isStarted).toBe(true)
        })

        it('applies rotation hold when rotation is queued inside an in-progress rrweb.record()', () => {
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
            const lazy = sessionRecording['_lazyLoadedSessionRecording']!

            const rrwebRecord = assignableWindow.__PosthogExtensions__!.rrweb!.record as Mock
            let triggeredInnerRotation = false
            rrwebRecord.mockImplementationOnce(({ emit }) => {
                _emit = emit
                if (!triggeredInnerRotation) {
                    triggeredInnerRotation = true
                    lazy['_onSessionIdCallback']('queued-during-record-session', 'queued-during-record-window', {
                        noSessionId: false,
                        activityTimeout: true,
                        sessionPastMaximumLength: false,
                    })
                }
                return () => {}
            })

            lazy.stop()
            lazy.start()

            expect(triggeredInnerRotation).toBe(true)
            expect(lazy.isStarted).toBe(true)
            expect(lazy.sdkDebugProperties.$sdk_debug_replay_flush_hold_reason).toBe(
                'no_interaction_since_session_rotated'
            )
            expect(lazy['_flushHold']).toMatchObject({
                status: 'held',
                reason: 'no_interaction_since_session_rotated',
            })
        })

        it('retains visibility history while the lazy recorder is stopped', () => {
            sessionRecording.dispose()
            const visibilityState = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
            const visibilityHistory = mockVisibilityHistory('hidden')
            try {
                sessionRecording = new SessionRecording(posthog)
                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({
                        sessionRecording: {
                            endpoint: '/s/',
                        },
                    })
                )
                sessionRecording.stopRecording()

                visibilityState.mockReturnValue('visible')
                document.dispatchEvent(new Event('visibilitychange'))
                visibilityState.mockReturnValue('hidden')
                document.dispatchEvent(new Event('visibilitychange'))

                sessionRecording.startIfEnabledOrStop()
                sessionRecording.onRRwebEmit(createFullSnapshot({ timestamp: Date.now() }))
                const snapshot = createCustomSnapshot({ timestamp: Date.now() })
                sessionRecording.onRRwebEmit(snapshot)
                ;(posthog.capture as Mock).mockClear()
                sessionRecording['_lazyLoadedSessionRecording']['_onBeforeUnload']()

                expect(posthog.capture).toHaveBeenCalledWith(
                    '$snapshot',
                    expect.objectContaining({ $snapshot_data: expect.arrayContaining([snapshot]) }),
                    expect.any(Object)
                )
            } finally {
                sessionRecording.dispose()
                visibilityHistory.mockRestore()
                visibilityState.mockRestore()
            }
        })

        it('stops an active recorder when disposed', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )
            const lazyRecorderStop = vi.spyOn(sessionRecording['_lazyLoadedSessionRecording']!, 'stop')

            sessionRecording.dispose()

            expect(lazyRecorderStop).toHaveBeenCalledTimes(1)
        })

        it('discards an active recorder when disposed without flushing buffered events', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )
            const lazyRecorder = sessionRecording['_lazyLoadedSessionRecording']!
            const lazyRecorderStop = vi.spyOn(lazyRecorder, 'stop')
            const lazyRecorderDiscard = vi.spyOn(lazyRecorder, 'discard')

            sessionRecording.dispose({ discardBufferedEvents: true })

            expect(lazyRecorderDiscard).toHaveBeenCalledWith({ discardProducerEvents: true })
            expect(lazyRecorderStop).not.toHaveBeenCalled()
        })

        it('does not start a recorder when its script loads after disposal', () => {
            let completeScriptLoad: (() => void) | undefined
            loadScriptMock.mockImplementation((_ph, _path, callback) => {
                completeScriptLoad = () => {
                    addRRwebToWindow()
                    callback()
                }
            })
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )
            expect(sessionRecording['_lazyLoadedSessionRecording']).toBeUndefined()

            sessionRecording.dispose()
            completeScriptLoad!()

            expect(sessionRecording['_lazyLoadedSessionRecording']).toBeUndefined()
        })

        it('call stopRecording if its not enabled', () => {
            posthog.config.disable_session_recording = true
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )
            expect(sessionRecording.stopRecording).toHaveBeenCalled()
        })

        it('does not throw on rrweb emit after sessionManager is gone (regression for #58017)', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )

            // simulate sessionManager teardown (cookieless opt-out) before a late rrweb event
            ;(posthog as any).sessionManager = undefined
            ;(posthog.capture as VitestMock).mockClear()

            expect(() =>
                sessionRecording.onRRwebEmit(createIncrementalSnapshot({ data: { source: 1 } }) as eventWithTime)
            ).not.toThrow()
            expect(posthog.capture).not.toHaveBeenCalled()
        })
    })

    describe('sampling', () => {
        it('does not emit to capture if the sample rate is 0', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/s/', sampleRate: '0.00' },
                })
            )
            expect(sessionRecording.status).toBe('disabled')

            _emit(createIncrementalSnapshot({ data: { source: 1 } }))
            expect(posthog.capture).not.toHaveBeenCalled()
            expect(sessionRecording.status).toBe('disabled')
        })

        it('does emit to capture if the sample rate is null', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/s/', sampleRate: null },
                })
            )

            expect(sessionRecording.status).toBe('active')
            const event = createIncrementalSnapshot({ data: { source: 1 } })
            _emit(event)
            sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()
            expect(posthog.capture).toHaveBeenCalledWith(
                '$snapshot',
                expect.objectContaining({ $snapshot_data: [event] }),
                expect.anything()
            )
        })

        it('stores excluded session when excluded', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/s/', sampleRate: '0.00' },
                })
            )

            expect(sessionRecording['_lazyLoadedSessionRecording']['_isSampled']).toStrictEqual(false)
        })

        it.each([
            {
                scenario: 'keeps stored sampled-in decisions when the sampleRate is unchanged',
                setup: () => {
                    posthog.persistence?.register({
                        [SESSION_RECORDING_IS_SAMPLED]: sessionId,
                        [SESSION_RECORDING_SAMPLE_RATE]: 1,
                    })
                },
                sampleRate: '1.00',
                expectedStatus: 'sampled',
                expectedIsSampled: () => sessionId,
                expectedSampleRate: 1,
            },
            {
                scenario: 'resamples stored sampled-in decisions when the sampleRate is lowered to 0',
                setup: () => {
                    posthog.persistence?.register({
                        [SESSION_RECORDING_IS_SAMPLED]: sessionId,
                        [SESSION_RECORDING_SAMPLE_RATE]: 1,
                    })
                },
                sampleRate: '0.00',
                expectedStatus: 'disabled',
                expectedIsSampled: () => 'x' + sessionId,
                expectedSampleRate: 0,
            },
            {
                scenario: 'resamples legacy sampled-in decisions without a stored sampleRate',
                setup: () => {
                    posthog.persistence?.register({
                        [SESSION_RECORDING_IS_SAMPLED]: sessionId,
                    })
                },
                sampleRate: '0.00',
                expectedStatus: 'disabled',
                expectedIsSampled: () => 'x' + sessionId,
                expectedSampleRate: 0,
            },
            {
                scenario: 'keeps already-applied sampling overrides when the later sampleRate is 0',
                setup: () => {
                    posthog.persistence?.register({
                        [SESSION_RECORDING_IS_SAMPLED]: sessionId,
                        [SESSION_RECORDING_SAMPLE_RATE]: null,
                    })
                },
                sampleRate: '0.00',
                expectedStatus: 'sampled',
                expectedIsSampled: () => sessionId,
                expectedSampleRate: null,
            },
            {
                scenario: 'keeps explicit sampling overrides when sampleRate is 0',
                setup: () => {
                    posthog.persistence?.register({
                        [SESSION_RECORDING_OVERRIDE_SAMPLING]: true,
                    })
                },
                sampleRate: '0.00',
                expectedStatus: 'sampled',
                expectedIsSampled: () => sessionId,
                expectedSampleRate: null,
            },
        ])('$scenario', ({ setup, sampleRate, expectedStatus, expectedIsSampled, expectedSampleRate }) => {
            setup()

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/s/', sampleRate },
                })
            )

            expect(sessionRecording.status).toBe(expectedStatus)
            expect(posthog.get_property(SESSION_RECORDING_IS_SAMPLED)).toBe(expectedIsSampled())
            expect(posthog.get_property(SESSION_RECORDING_SAMPLE_RATE)).toBe(expectedSampleRate)
        })

        it('does not expose the sampling override null sentinel on event properties', () => {
            posthog.persistence?.register({
                [SESSION_RECORDING_OVERRIDE_SAMPLING]: true,
            })

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/s/', sampleRate: '0.00' },
                })
            )

            expect(posthog.get_property(SESSION_RECORDING_SAMPLE_RATE)).toBeNull()
            expect(posthog.persistence?.properties()).not.toHaveProperty(SESSION_RECORDING_SAMPLE_RATE)

            posthog.persistence?.register({
                [SESSION_RECORDING_SAMPLE_RATE]: 0,
            })
            expect(posthog.persistence?.properties()[SESSION_RECORDING_SAMPLE_RATE]).toBe(0)
        })

        it('does not reuse a sampled-in decision when sampleRate is lowered to 0 for URL + linked flag ALL match', () => {
            const sessionRecordingConfig = {
                endpoint: '/s/',
                linkedFlag: 'the-flag-key',
                urlTriggers: [{ url: 'start-on-me', matching: 'regex' as const }],
                triggerMatchType: 'all' as const,
            }

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { ...sessionRecordingConfig, sampleRate: '1.00' },
                })
            )

            onFeatureFlagsCallback?.(['the-flag-key'], { 'the-flag-key': true })
            fakeNavigateTo('https://test.com/start-on-me')
            _emit(createFullSnapshot())

            expect(sessionRecording.status).toBe('sampled')
            expect(posthog.get_property(SESSION_RECORDING_IS_SAMPLED)).toBe(sessionId)

            sessionRecording.stopRecording()
            ;(posthog.capture as VitestMock).mockClear()
            sessionRecording = new SessionRecording(posthog)

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { ...sessionRecordingConfig, sampleRate: '0.00' },
                })
            )

            onFeatureFlagsCallback?.(['the-flag-key'], { 'the-flag-key': true })
            _emit(createFullSnapshot())

            expect(sessionRecording.status).toBe('disabled')
            expect(posthog.get_property(SESSION_RECORDING_IS_SAMPLED)).toBe('x' + sessionId)
            expect(posthog.capture).not.toHaveBeenCalled()
        })

        it('does emit to capture if the sample rate is 1', () => {
            _emit(createIncrementalSnapshot({ data: { source: 1 } }))
            expect(posthog.capture).not.toHaveBeenCalled()

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/s/', sampleRate: '1.00' },
                })
            )
            _emit(createIncrementalSnapshot({ data: { source: 1 } }))

            expect(sessionRecording.status).toBe('sampled')
            expect(sessionRecording['_lazyLoadedSessionRecording']['_isSampled']).toStrictEqual(true)

            // don't wait two seconds for the flush timer
            sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()

            _emit(createIncrementalSnapshot({ data: { source: 1 } }))
            expect(posthog.capture).toHaveBeenCalled()
        })

        it('sets emit deterministically at the half-rate boundary', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({ sessionRecording: { endpoint: '/s/', sampleRate: '0.50' } })
            )
            // Single-character IDs hash to their ASCII codes: 48, 49, 50, 51.
            for (const [id, expected] of [
                ['0', 'sampled'],
                ['2', 'disabled'],
                ['1', 'sampled'],
                ['3', 'disabled'],
                ['0', 'sampled'],
                ['2', 'disabled'],
            ]) {
                sessionManager.resetSessionId()
                sessionId = id
                _emit(createIncrementalSnapshot({ data: { source: 1 } }))
                expect(sessionRecording['_lazyLoadedSessionRecording']['_sessionId']).toBe(id)
                expect(sessionRecording.status).toBe(expected)
                _emit(createIncrementalSnapshot({ data: { source: 1 } }))
                expect(sessionRecording.status).toBe(expected)
            }
        })

        it('turning sample rate to null, means sessions are no longer sampled out', () => {
            // set sample rate to 0, i.e. no sessions will run
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({ sessionRecording: { endpoint: '/s/', sampleRate: '0.00' } })
            )
            // then check that a session is sampled out (stored tagged with its session id)
            expect(posthog.get_property(SESSION_RECORDING_IS_SAMPLED)).toBe('x' + sessionId)
            expect(sessionRecording.status).toBe('disabled')

            // then turn sample rate to null
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({ sessionRecording: { endpoint: '/s/', sampleRate: null } })
            )

            // then check that a session is no longer sampled out (i.e. storage is cleared not false)
            expect(posthog.get_property(SESSION_RECORDING_IS_SAMPLED)).toBe(undefined)
            expect(sessionRecording.status).toBe('active')
        })

        describe('decision stored with the `!` prefix, which WAF rules flag in the cookie', () => {
            // Single-character IDs hash to their ASCII codes: '0' is sampled in and '2' is sampled out at 0.50.
            it.each([
                { id: '2', expectedStatus: 'disabled', expectedIsSampled: 'x2' },
                { id: '0', expectedStatus: 'sampled', expectedIsSampled: '0' },
            ])('is decided again by the recorder for session $id', ({ id, expectedStatus, expectedIsSampled }) => {
                sessionId = id
                posthog.persistence?.register({
                    [SESSION_RECORDING_IS_SAMPLED]: '!' + id,
                    [SESSION_RECORDING_SAMPLE_RATE]: 0.5,
                })

                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({ sessionRecording: { endpoint: '/s/', sampleRate: '0.50' } })
                )

                expect(sessionRecording.status).toBe(expectedStatus)
                expect(posthog.get_property(SESSION_RECORDING_IS_SAMPLED)).toBe(expectedIsSampled)
            })

            it('is dropped when replay starts up, before the recorder loads', () => {
                posthog.persistence?.register({ [SESSION_RECORDING_IS_SAMPLED]: '!' + sessionId })

                new SessionRecording(posthog)

                expect(posthog.get_property(SESSION_RECORDING_IS_SAMPLED)).toBeUndefined()
            })

            it('leaves other stored decisions alone when replay starts up', () => {
                posthog.persistence?.register({ [SESSION_RECORDING_IS_SAMPLED]: 'x' + sessionId })

                new SessionRecording(posthog)

                expect(posthog.get_property(SESSION_RECORDING_IS_SAMPLED)).toBe('x' + sessionId)
            })
        })

        describe('legacy boolean true in persistence', () => {
            it.each([
                ['0% sample rate', '0.00', 'disabled'],
                ['100% sample rate', '1.00', 'sampled'],
            ] as const)(
                'clears legacy true and makes fresh sampling decision with %s',
                (_name, sampleRate, expectedStatus) => {
                    // simulate legacy SDK having stored boolean true
                    posthog.persistence?.register({
                        [SESSION_RECORDING_IS_SAMPLED]: true,
                    })
                    expect(posthog.get_property(SESSION_RECORDING_IS_SAMPLED)).toBe(true)

                    sessionRecording.onRemoteConfig(
                        makeFlagsResponse({ sessionRecording: { endpoint: '/s/', sampleRate } })
                    )

                    // legacy true should be treated as unknown and a fresh decision made
                    expect(posthog.get_property(SESSION_RECORDING_IS_SAMPLED)).not.toBe(true)
                    expect(sessionRecording.status).toBe(expectedStatus)
                }
            )

            it('legacy true with 0% sample rate does not record even if session has not changed', () => {
                // simulate legacy SDK having stored boolean true
                posthog.persistence?.register({
                    [SESSION_RECORDING_IS_SAMPLED]: true,
                })

                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({ sessionRecording: { endpoint: '/s/', sampleRate: '0.00' } })
                )

                // should be disabled despite legacy true, because 0% sample rate
                expect(sessionRecording.status).toBe('disabled')
                expect(posthog.get_property(SESSION_RECORDING_IS_SAMPLED)).toBe('x' + sessionId)

                _emit(createIncrementalSnapshot({ data: { source: 1 } }))
                expect(posthog.capture).not.toHaveBeenCalled()
            })

            it.each([
                ['a legacy untagged false', false],
                ["a different session's sampled-out decision", '!some-previous-session-id'],
                ["a different session's sampled-in decision", 'some-previous-session-id'],
            ])('re-decides when %s is stored', (_name, storedValue) => {
                // a decision that cannot be tied to the current session must not be
                // inherited (e.g. page load after session expiry, or legacy SDK formats)
                posthog.persistence?.register({
                    [SESSION_RECORDING_IS_SAMPLED]: storedValue,
                })

                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({ sessionRecording: { endpoint: '/s/', sampleRate: '1.00' } })
                )

                // at 100% the fresh decision for this session is sampled in,
                // proving the stale value was not reused
                expect(sessionRecording.status).toBe('sampled')
                expect(posthog.get_property(SESSION_RECORDING_IS_SAMPLED)).toBe(sessionId)
            })
        })

        describe('missing sampling decision (posthog.reset())', () => {
            // simpleHash('session-a') % 100 === 46 → sampled in at 50%
            // simpleHash('session-e') % 100 === 50 → sampled out at 50%
            const SAMPLED_IN_SESSION_ID = 'session-a'
            const SAMPLED_OUT_SESSION_ID = 'session-e'

            it('re-makes the decision before flushing when the stored decision was wiped', () => {
                sessionId = SAMPLED_IN_SESSION_ID
                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({ sessionRecording: { endpoint: '/s/', sampleRate: '0.50' } })
                )
                expect(sessionRecording.status).toBe('sampled')

                _emit(createIncrementalSnapshot({ data: { source: 1 } }))

                // posthog.reset() clears persistence (including the stored decision)
                // while rrweb keeps emitting
                posthog.persistence?.unregister(SESSION_RECORDING_IS_SAMPLED)

                sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()

                // the decision was re-made (deterministically, same outcome) before sending
                expect(posthog.get_property(SESSION_RECORDING_IS_SAMPLED)).toBe(SAMPLED_IN_SESSION_ID)
                expect(posthog.capture).toHaveBeenCalledWith(
                    '$snapshot',
                    expect.objectContaining({ $session_id: SAMPLED_IN_SESSION_ID }),
                    expect.anything()
                )
            })

            it('does not leak snapshots into a new session that is sampled out', () => {
                sessionId = SAMPLED_IN_SESSION_ID
                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({ sessionRecording: { endpoint: '/s/', sampleRate: '0.50' } })
                )
                expect(sessionRecording.status).toBe('sampled')

                _emit(createIncrementalSnapshot({ data: { source: 1 } }))

                // posthog.reset() wipes the stored decision and the persisted remote
                // config is unavailable at session-change time, then rotates the session
                posthog.persistence?.unregister(SESSION_RECORDING_IS_SAMPLED)
                posthog.persistence?.unregister(SESSION_RECORDING_REMOTE_CONFIG)
                sessionManager.resetSessionId()
                sessionId = SAMPLED_OUT_SESSION_ID
                ;(posthog.capture as Mock).mockClear()

                _emit(createIncrementalSnapshot({ data: { source: 1 } }))

                // the new session must have a (negative) decision, not record unsampled
                expect(sessionRecording.status).toBe('disabled')
                expect(posthog.get_property(SESSION_RECORDING_IS_SAMPLED)).toBe('x' + SAMPLED_OUT_SESSION_ID)

                // and nothing is ever sent for the sampled-out session
                expect(posthog.capture).not.toHaveBeenCalledWith(
                    '$snapshot',
                    expect.objectContaining({ $session_id: SAMPLED_OUT_SESSION_ID }),
                    expect.anything()
                )
            })
        })
    })

    describe('masking', () => {
        it('passes remote masking options to rrweb', () => {
            posthog.config.session_recording.maskAllInputs = undefined

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        masking: { maskAllInputs: true, maskTextSelector: '*' },
                    },
                })
            )

            sessionRecording['_onScriptLoaded']()

            expect(assignableWindow.__PosthogExtensions__.rrweb.record).toHaveBeenCalledWith(
                expect.objectContaining({
                    maskAllInputs: true,
                    maskTextSelector: '*',
                })
            )
        })

        it('passes remote maskAllElementAttributes to rrweb', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        masking: { maskAllElementAttributes: true },
                    },
                })
            )

            sessionRecording['_onScriptLoaded']()

            expect(assignableWindow.__PosthogExtensions__.rrweb.record).toHaveBeenCalledWith(
                expect.objectContaining({
                    maskAllElementAttributes: true,
                })
            )
        })

        it('passes client-side maskAttributeFn to rrweb', () => {
            const maskAttributeFn = (_name: string, value: string) => value
            posthog.config.session_recording.maskAttributeFn = maskAttributeFn

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )

            sessionRecording['_onScriptLoaded']()

            expect(assignableWindow.__PosthogExtensions__.rrweb.record).toHaveBeenCalledWith(
                expect.objectContaining({
                    maskAllElementAttributes: false,
                    maskAttributeFn,
                })
            )
        })

        describe('attribute masking options are mutually exclusive', () => {
            let logSpy: VitestSpyInstance
            let warnSpy: VitestSpyInstance

            beforeEach(() => {
                // the logger only emits to the console when debug mode is enabled
                assignableWindow.POSTHOG_DEBUG = true
                logSpy = vi.spyOn(window!.console, 'log').mockImplementation(() => {})
                warnSpy = vi.spyOn(window!.console, 'warn').mockImplementation(() => {})
            })

            afterEach(() => {
                logSpy.mockRestore()
                warnSpy.mockRestore()
                assignableWindow.POSTHOG_DEBUG = undefined
            })

            // the logger prepends a prefix arg, so the human-readable message is the second call arg
            const exclusivityWarnings = () =>
                warnSpy.mock.calls.filter(
                    (call) => typeof call[1] === 'string' && call[1].includes('mutually exclusive')
                )

            it('drops maskAttributeFn and warns when maskAllElementAttributes is also set', () => {
                posthog.config.session_recording.maskAllElementAttributes = true
                posthog.config.session_recording.maskAttributeFn = (_name: string, value: string) => value

                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({
                        sessionRecording: {
                            endpoint: '/s/',
                        },
                    })
                )

                sessionRecording['_onScriptLoaded']()

                expect(assignableWindow.__PosthogExtensions__.rrweb.record).toHaveBeenCalledWith(
                    expect.objectContaining({
                        maskAllElementAttributes: true,
                        maskAttributeFn: undefined,
                    })
                )
                expect(exclusivityWarnings()).toHaveLength(1)
            })

            it('drops maskAttributeFn and warns when the project setting enables maskAllElementAttributes', () => {
                posthog.config.session_recording.maskAttributeFn = (_name: string, value: string) => value

                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({
                        sessionRecording: {
                            endpoint: '/s/',
                            masking: { maskAllElementAttributes: true },
                        },
                    })
                )

                sessionRecording['_onScriptLoaded']()

                expect(assignableWindow.__PosthogExtensions__.rrweb.record).toHaveBeenCalledWith(
                    expect.objectContaining({
                        maskAllElementAttributes: true,
                        maskAttributeFn: undefined,
                    })
                )
                expect(exclusivityWarnings()).toHaveLength(1)
            })

            it('does not warn when only one option is set', () => {
                posthog.config.session_recording.maskAllElementAttributes = true

                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({
                        sessionRecording: {
                            endpoint: '/s/',
                        },
                    })
                )

                sessionRecording['_onScriptLoaded']()

                expect(exclusivityWarnings()).toHaveLength(0)
            })
        })

        describe('warns when client-side masking shadows the project setting', () => {
            let logSpy: VitestSpyInstance
            let warnSpy: VitestSpyInstance

            beforeEach(() => {
                // the logger only emits to the console when debug mode is enabled
                assignableWindow.POSTHOG_DEBUG = true
                logSpy = vi.spyOn(window!.console, 'log').mockImplementation(() => {})
                warnSpy = vi.spyOn(window!.console, 'warn').mockImplementation(() => {})
            })

            afterEach(() => {
                logSpy.mockRestore()
                warnSpy.mockRestore()
                assignableWindow.POSTHOG_DEBUG = undefined
            })

            function startWithConfigs(
                serverMasking: Partial<SessionRecordingOptions> | undefined,
                clientMasking: Partial<SessionRecordingOptions>
            ) {
                posthog.config.session_recording.maskAllInputs = clientMasking.maskAllInputs
                posthog.config.session_recording.maskTextSelector = clientMasking.maskTextSelector
                posthog.config.session_recording.blockSelector = clientMasking.blockSelector

                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({
                        sessionRecording: {
                            endpoint: '/s/',
                            masking: serverMasking,
                        },
                    })
                )
                sessionRecording['_onScriptLoaded']()
            }

            // the logger prepends a prefix arg, so the human-readable message is the second call arg
            const maskingWarnings = () =>
                warnSpy.mock.calls.filter((call) => typeof call[1] === 'string' && call[1].includes('take precedence'))

            it('warns when client masking diverges from the project masking', () => {
                startWithConfigs({ maskAllInputs: false, maskTextSelector: undefined }, { maskTextSelector: '*' })

                expect(maskingWarnings()).toHaveLength(1)
                expect(maskingWarnings()[0][1]).toContain('maskTextSelector')
            })

            it('only warns once even if masking is re-evaluated on restart', () => {
                startWithConfigs({ maskAllInputs: false }, { maskAllInputs: true })

                // simulate the recorder re-evaluating masking on subsequent starts
                sessionRecording['_lazyLoadedSessionRecording']!['_warnIfClientMaskingShadowsServer']()
                sessionRecording['_lazyLoadedSessionRecording']!['_warnIfClientMaskingShadowsServer']()

                expect(maskingWarnings()).toHaveLength(1)
            })

            it('does not warn when there is no project masking to shadow', () => {
                startWithConfigs(undefined, { maskTextSelector: '*' })

                expect(maskingWarnings()).toHaveLength(0)
            })

            it('does not warn when client and project masking agree', () => {
                startWithConfigs(
                    { maskAllInputs: true, maskTextSelector: '*' },
                    { maskAllInputs: true, maskTextSelector: '*' }
                )

                expect(maskingWarnings()).toHaveLength(0)
            })
        })

        describe('capturing passwords', () => {
            it.each([
                ['no masking options', {} as SessionRecordingOptions, true],
                ['empty masking options', { maskInputOptions: {} } as SessionRecordingOptions, true],
                ['password not set', { maskInputOptions: { input: true } } as SessionRecordingOptions, true],
                ['password set to true', { maskInputOptions: { password: true } } as SessionRecordingOptions, true],
                ['password set to false', { maskInputOptions: { password: false } } as SessionRecordingOptions, false],
            ])('%s', (_name: string, session_recording: SessionRecordingOptions, expected: boolean) => {
                posthog.config.session_recording = session_recording
                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({
                        sessionRecording: {
                            endpoint: '/s/',
                        },
                    })
                )
                expect(assignableWindow.__PosthogExtensions__.rrweb.record).toHaveBeenCalledWith(
                    expect.objectContaining({
                        maskInputOptions: expect.objectContaining({ password: expected }),
                    })
                )
            })
        })
    })

    describe('sampling passthrough', () => {
        it('passes user sampling for mousemove and mouseInteraction to rrweb.record', () => {
            posthog.config.session_recording.sampling = { mousemove: false, mouseInteraction: false }

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )

            expect(assignableWindow.__PosthogExtensions__.rrweb.record).toHaveBeenCalledWith(
                expect.objectContaining({
                    sampling: { mousemove: false, mouseInteraction: false },
                })
            )
        })

        it('passes a falsy numeric mousemove value of 0 to rrweb.record', () => {
            posthog.config.session_recording.sampling = { mousemove: 0 }

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )

            expect(assignableWindow.__PosthogExtensions__.rrweb.record).toHaveBeenCalledWith(
                expect.objectContaining({
                    sampling: { mousemove: 0 },
                })
            )
        })

        it('passes a numeric mousemove throttle to rrweb.record', () => {
            posthog.config.session_recording.sampling = { mousemove: 250 }

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )

            expect(assignableWindow.__PosthogExtensions__.rrweb.record).toHaveBeenCalledWith(
                expect.objectContaining({
                    sampling: { mousemove: 250 },
                })
            )
        })

        it('merges user sampling with canvas sampling', () => {
            posthog.config.session_recording.sampling = { mousemove: false }

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        canvasQuality: '0.2',
                        canvasFps: 6,
                        recordCanvas: true,
                    },
                })
            )

            sessionRecording['_onScriptLoaded']()

            expect(assignableWindow.__PosthogExtensions__.rrweb.record).toHaveBeenCalledWith(
                expect.objectContaining({
                    recordCanvas: true,
                    sampling: { mousemove: false, canvas: 6 },
                })
            )
        })

        it('ignores sampling keys that are not allowlisted', () => {
            posthog.config.session_recording.sampling = {
                canvas: 1,
                scroll: 100,
                mousemove: false,
            } as any

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )

            expect(assignableWindow.__PosthogExtensions__.rrweb.record).toHaveBeenCalledWith(
                expect.objectContaining({
                    sampling: { mousemove: false },
                })
            )
        })

        it('does not set sampling when not configured', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )

            expect(assignableWindow.__PosthogExtensions__.rrweb.record).toHaveBeenCalledWith(
                expect.objectContaining({
                    sampling: undefined,
                })
            )
        })
    })

    describe('console logs', () => {
        it('if not enabled, plugin is not used', () => {
            posthog.config.enable_recording_console_log = false

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )

            expect(assignableWindow.__PosthogExtensions__.rrwebPlugins.getRecordConsolePlugin).not.toHaveBeenCalled()
        })

        it('if enabled, plugin is used', () => {
            posthog.config.enable_recording_console_log = true

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )

            expect(assignableWindow.__PosthogExtensions__.rrwebPlugins.getRecordConsolePlugin).toHaveBeenCalled()
        })
    })

    describe('linked flags', () => {
        describe('V1 linked flag after a switch to V2 trigger groups', () => {
            const loaded = { 'v1-flag': true, 'group-flag': true }

            const switchV1ToV2ThroughBailedStop = () => {
                const live: Array<(...args: any[]) => void> = []
                ;(posthog as any).onFeatureFlags = (callback: (...args: any[]) => void) => {
                    live.push(callback)
                    callback(Object.keys(loaded), { ...loaded })
                    return () => {
                        const index = live.indexOf(callback)
                        if (index >= 0) live.splice(index, 1)
                    }
                }
                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({ sessionRecording: { endpoint: '/s/', linkedFlag: 'v1-flag' } })
                )
                const lazyRecorder = sessionRecording['_lazyLoadedSessionRecording']
                lazyRecorder['_isStoppingAfterCompression'] = true
                lazyRecorder['_queuedCompressionEvents'] = 1
                lazyRecorder['_compressionQueue'] = new Promise<void>(() => {})
                lazyRecorder['_stopRecordingProducers']()
                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({
                        sessionRecording: {
                            endpoint: '/s/',
                            version: 2,
                            triggerGroups: [
                                {
                                    id: 'g',
                                    name: 'G',
                                    sampleRate: 1.0,
                                    conditions: { matchType: 'any', flag: 'group-flag' },
                                },
                            ],
                        },
                    } as any)
                )
                return { lazyRecorder, live }
            }

            it('switches to the V2 strategy', () => {
                const { lazyRecorder } = switchV1ToV2ThroughBailedStop()
                expect(lazyRecorder.isStarted).toBe(true)
                expect(lazyRecorder['_strategy'].constructor.name).toBe('V2TriggerGroupStrategy')
            })

            it('keeps only the trigger group flag listener', () => {
                const { live } = switchV1ToV2ThroughBailedStop()
                expect(live).toHaveLength(1)
            })
        })

        describe('a stop from a flags callback during start', () => {
            // an unmatched linked flag keeps its listener, so every start runs the flags callback
            const loaded = { 'v1-flag': false, 'group-flag': true }

            const setUp = (config: Record<string, any>) => {
                const stopFromCallback = vi.fn((): void => {
                    posthog.config.disable_session_recording = true
                    sessionRecording.stopRecording()
                })
                const live: Array<(...args: any[]) => void> = []
                ;(posthog as any).onFeatureFlags = (callback: (...args: any[]) => void) => {
                    live.push(callback)
                    callback(Object.keys(loaded), { ...loaded })
                    stopFromCallback()
                    return () => {
                        const index = live.indexOf(callback)
                        if (index >= 0) live.splice(index, 1)
                    }
                }
                sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: config } as any))
                return { stopFromCallback, live, lazyRecorder: sessionRecording['_lazyLoadedSessionRecording'] }
            }

            const v1Config = { endpoint: '/s/', linkedFlag: 'v1-flag' }
            const v2Config = {
                endpoint: '/s/',
                version: 2,
                triggerGroups: [
                    { id: 'g', name: 'G', sampleRate: 1.0, conditions: { matchType: 'any', flag: 'group-flag' } },
                ],
            }

            it.each([
                ['V1 linked flag', v1Config],
                ['V2 trigger group flag', v2Config],
            ])('does not start the recorder when the %s callback stops it', (_name, config) => {
                const { stopFromCallback, live, lazyRecorder } = setUp(config)
                expect(stopFromCallback).toHaveBeenCalledTimes(1)
                expect({ isStarted: lazyRecorder?.isStarted, rrweb: !!lazyRecorder?.['_stopRrweb'] }).toEqual({
                    isStarted: false,
                    rrweb: false,
                })
                expect(lazyRecorder?.['_removeEventTriggerCaptureHook']).toBeUndefined()
                expect(live).toHaveLength(0)
            })

            it.each([
                ['V1 linked flag', v1Config],
                ['V2 trigger group flag', v2Config],
            ])('does not start the recorder when a discard during the %s callback tears it down', (_name, config) => {
                const { stopFromCallback, live, lazyRecorder } = setUp(config)
                stopFromCallback.mockImplementation(() => lazyRecorder?.discard())
                live.splice(0)
                lazyRecorder!.stop()
                posthog.config.disable_session_recording = false
                lazyRecorder!.start()
                expect({ isStarted: lazyRecorder?.isStarted, rrweb: !!lazyRecorder?.['_stopRrweb'] }).toEqual({
                    isStarted: false,
                    rrweb: false,
                })
                expect(live).toHaveLength(0)
            })

            it('does not start the recorder when the sampling decision stops it', () => {
                const { stopFromCallback, lazyRecorder } = setUp(v1Config)
                stopFromCallback.mockImplementation(() => undefined)
                posthog.config.disable_session_recording = false
                const makeSamplingDecisions = vi
                    .spyOn(Object.getPrototypeOf(lazyRecorder!['_strategy']), 'makeSamplingDecisions')
                    .mockImplementationOnce(() => {
                        posthog.config.disable_session_recording = true
                        sessionRecording.stopRecording()
                    })
                lazyRecorder!.start()
                makeSamplingDecisions.mockRestore()
                expect({ isStarted: lazyRecorder?.isStarted, rrweb: !!lazyRecorder?.['_stopRrweb'] }).toEqual({
                    isStarted: false,
                    rrweb: false,
                })
            })

            const optOut = () => {
                ;(posthog.consent as any).isOptedOut = () => true
                sessionRecording['_lazyLoadedSessionRecording']?.discardHeldDataOnStop()
            }

            it.each([
                ['V1 linked flag', v1Config],
                ['V2 trigger group flag', v2Config],
            ])('does not start the recorder when the %s callback opts the visitor out', (_name, config) => {
                const { stopFromCallback, lazyRecorder } = setUp(config)
                stopFromCallback.mockImplementation(() => undefined)
                posthog.config.disable_session_recording = false
                lazyRecorder!.stop()
                stopFromCallback.mockImplementation(() => optOut())
                lazyRecorder!.start()
                expect({ isStarted: lazyRecorder?.isStarted, rrweb: !!lazyRecorder?.['_stopRrweb'] }).toEqual({
                    isStarted: false,
                    rrweb: false,
                })
            })

            it('does not start the recorder when the sampling decision opts the visitor out', () => {
                const { stopFromCallback, lazyRecorder } = setUp(v1Config)
                stopFromCallback.mockImplementation(() => undefined)
                posthog.config.disable_session_recording = false
                const makeSamplingDecisions = vi
                    .spyOn(Object.getPrototypeOf(lazyRecorder!['_strategy']), 'makeSamplingDecisions')
                    .mockImplementationOnce(optOut)
                lazyRecorder!.start()
                makeSamplingDecisions.mockRestore()
                expect({ isStarted: lazyRecorder?.isStarted, rrweb: !!lazyRecorder?.['_stopRrweb'] }).toEqual({
                    isStarted: false,
                    rrweb: false,
                })
            })

            it('starts again after the stop once recording is re-enabled', () => {
                const { stopFromCallback, lazyRecorder } = setUp(v1Config)
                stopFromCallback.mockImplementation(() => undefined)
                posthog.config.disable_session_recording = false
                lazyRecorder!.start()
                expect(lazyRecorder?.isStarted).toBe(true)
            })
        })

        it('uses the active snapshot interval immediately after a linked flag matches', () => {
            vi.useFakeTimers()
            try {
                posthog.config.session_recording!.full_snapshot_interval_millis = 30_000
                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({ sessionRecording: { endpoint: '/s/', linkedFlag: 'the-flag-key' } })
                )

                const takeFullSnapshot = vi.spyOn(
                    sessionRecording['_lazyLoadedSessionRecording'] as any,
                    '_tryTakeFullSnapshot'
                )

                onFeatureFlagsCallback?.(['the-flag-key'], { 'the-flag-key': 'literally-anything' })
                expect(sessionRecording.status).toBe('active')

                vi.advanceTimersByTime(30_000)
                expect(takeFullSnapshot).toHaveBeenCalledTimes(1)
            } finally {
                vi.useRealTimers()
            }
        })

        it('does not postpone the full snapshot when the linked flag stays truthy across reloads', () => {
            vi.useFakeTimers()
            try {
                posthog.config.session_recording!.full_snapshot_interval_millis = 30_000
                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({ sessionRecording: { endpoint: '/s/', linkedFlag: 'the-flag-key' } })
                )

                const takeFullSnapshot = vi.spyOn(
                    sessionRecording['_lazyLoadedSessionRecording'] as any,
                    '_tryTakeFullSnapshot'
                )

                onFeatureFlagsCallback?.(['the-flag-key'], { 'the-flag-key': true })
                expect(sessionRecording.status).toBe('active')

                // flags reload repeatedly while the linked flag stays truthy; this must not
                // restart the interval and starve the periodic full snapshot
                vi.advanceTimersByTime(20_000)
                onFeatureFlagsCallback?.(['the-flag-key'], { 'the-flag-key': true })
                vi.advanceTimersByTime(20_000)
                onFeatureFlagsCallback?.(['the-flag-key'], { 'the-flag-key': true })

                // 40s of wall-clock have elapsed with a 30s interval, so the snapshot must have fired
                expect(takeFullSnapshot).toHaveBeenCalledTimes(1)
            } finally {
                vi.useRealTimers()
            }
        })

        it('stores the linked flag on flags response', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({ sessionRecording: { endpoint: '/s/', linkedFlag: 'the-flag-key' } })
            )

            expect(sessionRecording['_lazyLoadedSessionRecording']['_linkedFlagMatching'].linkedFlag).toEqual(
                'the-flag-key'
            )
            expect(sessionRecording['_lazyLoadedSessionRecording']['_linkedFlagMatching'].linkedFlagSeen).toEqual(false)
            expect(sessionRecording.status).toEqual('buffering')

            expect(onFeatureFlagsCallback).not.toBeNull()

            onFeatureFlagsCallback?.(['the-flag-key'], { 'the-flag-key': true })
            expect(sessionRecording['_lazyLoadedSessionRecording']['_linkedFlagMatching'].linkedFlagSeen).toEqual(true)
            expect(sessionRecording.status).toEqual('active')

            onFeatureFlagsCallback?.(['different', 'keys'], { different: true, keys: true })
            expect(sessionRecording['_lazyLoadedSessionRecording']['_linkedFlagMatching'].linkedFlagSeen).toEqual(false)
            expect(sessionRecording.status).toEqual('buffering')
        })

        it('does not react to flags that are present but false', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({ sessionRecording: { endpoint: '/s/', linkedFlag: 'the-flag-key' } })
            )

            expect(sessionRecording.status).toEqual('buffering')

            expect(onFeatureFlagsCallback).not.toBeNull()

            onFeatureFlagsCallback?.(['the-flag-key'], { 'the-flag-key': false })
            expect(sessionRecording['_lazyLoadedSessionRecording']['_linkedFlagMatching'].linkedFlagSeen).toEqual(false)
            expect(sessionRecording.status).toEqual('buffering')
        })

        it('can handle linked flags with variants', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/s/', linkedFlag: { flag: 'the-flag-key', variant: 'test-a' } },
                })
            )

            expect(sessionRecording['_lazyLoadedSessionRecording']['_linkedFlagMatching'].linkedFlag).toEqual({
                flag: 'the-flag-key',
                variant: 'test-a',
            })
            expect(sessionRecording['_lazyLoadedSessionRecording']['_linkedFlagMatching'].linkedFlagSeen).toEqual(false)
            expect(sessionRecording.status).toEqual('buffering')

            expect(onFeatureFlagsCallback).not.toBeNull()

            onFeatureFlagsCallback?.(['the-flag-key'], { 'the-flag-key': 'test-a' })
            expect(sessionRecording['_lazyLoadedSessionRecording']['_linkedFlagMatching'].linkedFlagSeen).toEqual(true)
            expect(sessionRecording.status).toEqual('active')

            onFeatureFlagsCallback?.(['the-flag-key'], { 'the-flag-key': 'control' })
            expect(sessionRecording['_lazyLoadedSessionRecording']['_linkedFlagMatching'].linkedFlagSeen).toEqual(false)
            expect(sessionRecording.status).toEqual('buffering')
        })

        it('can handle linked flags with any variants', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    // when the variant is any we only send the key
                    sessionRecording: { endpoint: '/s/', linkedFlag: 'the-flag-key' },
                })
            )

            expect(sessionRecording['_lazyLoadedSessionRecording']['_linkedFlagMatching'].linkedFlag).toEqual(
                'the-flag-key'
            )
            expect(sessionRecording['_lazyLoadedSessionRecording']['_linkedFlagMatching'].linkedFlagSeen).toEqual(false)
            expect(sessionRecording.status).toEqual('buffering')

            expect(onFeatureFlagsCallback).not.toBeNull()

            onFeatureFlagsCallback?.(['the-flag-key'], { 'the-flag-key': 'literally-anything' })
            expect(sessionRecording['_lazyLoadedSessionRecording']['_linkedFlagMatching'].linkedFlagSeen).toEqual(true)
            expect(sessionRecording.status).toEqual('active')

            onFeatureFlagsCallback?.(['not-the-flag-key'], { 'not-the-flag-key': 'literally-anything' })
            expect(sessionRecording['_lazyLoadedSessionRecording']['_linkedFlagMatching'].linkedFlagSeen).toEqual(false)
            expect(sessionRecording.status).toEqual('buffering')
        })

        it('can be overriden', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({ sessionRecording: { endpoint: '/s/', linkedFlag: 'the-flag-key' } })
            )

            expect(sessionRecording['_lazyLoadedSessionRecording']['_linkedFlagMatching'].linkedFlag).toEqual(
                'the-flag-key'
            )
            expect(sessionRecording['_lazyLoadedSessionRecording']['_linkedFlagMatching'].linkedFlagSeen).toEqual(false)
            expect(sessionRecording.status).toEqual('buffering')

            sessionRecording.overrideLinkedFlag()

            expect(sessionRecording['_lazyLoadedSessionRecording']['_linkedFlagMatching'].linkedFlagSeen).toEqual(true)
            expect(sessionRecording.status).toEqual('active')
        })

        describe('linked flag listeners', () => {
            const configureLinkedFlag = () =>
                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({ sessionRecording: { endpoint: '/s/', linkedFlag: 'the-flag-key' } })
                )
            // loadedVariants: call each new listener back at once, as posthog-js onFeatureFlags does once flags loaded
            const trackFlagListeners = (loadedVariants?: Record<string, boolean>) => {
                const liveListeners: Array<(...args: any[]) => void> = []
                ;(posthog as any).onFeatureFlags = (callback: (...args: any[]) => void) => {
                    liveListeners.push(callback)
                    if (loadedVariants) {
                        callback(Object.keys(loadedVariants), { ...loadedVariants })
                    }
                    return () => {
                        const index = liveListeners.indexOf(callback)
                        if (index >= 0) liveListeners.splice(index, 1)
                    }
                }
                return liveListeners
            }

            it('V1: a start() that bails a pending stop() leaves no flag listener after the next stop()', () => {
                const liveListeners = trackFlagListeners()
                configureLinkedFlag()
                const lazyRecorder = sessionRecording['_lazyLoadedSessionRecording']
                expect(liveListeners).toHaveLength(1)

                lazyRecorder['_isStoppingAfterCompression'] = true
                lazyRecorder['_queuedCompressionEvents'] = 1
                lazyRecorder['_compressionQueue'] = new Promise<void>(() => {})
                lazyRecorder['_stopRecordingProducers']()
                lazyRecorder.start()
                lazyRecorder.stop()

                expect(liveListeners).toHaveLength(0)
            })

            it('V1: a start() on a live recorder keeps tracking the linked flag', () => {
                const liveListeners = trackFlagListeners()
                const variants: Record<string, boolean> = { 'the-flag-key': true }
                configureLinkedFlag()
                const lazyRecorder = sessionRecording['_lazyLoadedSessionRecording']
                liveListeners.slice().forEach((cb) => cb(['the-flag-key'], { ...variants }))
                expect(lazyRecorder['_linkedFlagMatching'].linkedFlagSeen).toBe(true)
                lazyRecorder.start()
                variants['the-flag-key'] = false
                liveListeners.slice().forEach((cb) => cb([], { ...variants }))
                expect(liveListeners).toHaveLength(1)
                expect(lazyRecorder['_linkedFlagMatching'].linkedFlagSeen).toBe(false)
            })

            it('V1: a remote config with another linked flag that bails a pending stop() re-evaluates it', () => {
                const liveListeners = trackFlagListeners({ 'the-flag-key': true, 'other-flag-key': false })
                configureLinkedFlag()
                const lazyRecorder = sessionRecording['_lazyLoadedSessionRecording']
                expect(lazyRecorder['_linkedFlagMatching'].linkedFlagSeen).toBe(true)
                lazyRecorder['_isStoppingAfterCompression'] = true
                lazyRecorder['_queuedCompressionEvents'] = 1
                lazyRecorder['_compressionQueue'] = new Promise<void>(() => {})
                lazyRecorder['_stopRecordingProducers']()

                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({ sessionRecording: { endpoint: '/s/', linkedFlag: 'other-flag-key' } })
                )

                expect(lazyRecorder.isStarted).toBe(true)
                expect(lazyRecorder['_linkedFlagMatching'].linkedFlagSeen).toBe(false)
                expect(lazyRecorder['_linkedFlagMatching'].linkedFlag).toBe('other-flag-key')
                expect(liveListeners).toHaveLength(1)
                expect(sessionRecording.status).toEqual('buffering')
            })

            describe('a linked flag override with flags already loaded without the flag', () => {
                const linkedFlagSeen = () =>
                    sessionRecording['_lazyLoadedSessionRecording']['_linkedFlagMatching'].linkedFlagSeen

                it('V1: survives a start() on a live recorder', () => {
                    trackFlagListeners({})
                    configureLinkedFlag()
                    sessionRecording.overrideLinkedFlag()
                    expect(linkedFlagSeen()).toBe(true)

                    sessionRecording['_lazyLoadedSessionRecording'].start()

                    expect(linkedFlagSeen()).toBe(true)
                    expect(sessionRecording.status).toEqual('active')
                })

                it('V1: survives a recorder script load that calls back twice', () => {
                    trackFlagListeners({})
                    sessionRecording.overrideLinkedFlag()
                    configureLinkedFlag()
                    expect(linkedFlagSeen()).toBe(true)

                    sessionRecording['_onScriptLoaded']()

                    expect(linkedFlagSeen()).toBe(true)
                    expect(sessionRecording.status).toEqual('active')
                })

                it('V1: is undone by a later flags reload without the flag', () => {
                    const liveListeners = trackFlagListeners({})
                    configureLinkedFlag()
                    sessionRecording.overrideLinkedFlag()

                    liveListeners.slice().forEach((callback) => callback([], {}))

                    expect(linkedFlagSeen()).toBe(false)
                })
            })

            describe('V2 trigger group linked flag', () => {
                const configureFlagTriggerGroup = () =>
                    sessionRecording.onRemoteConfig(
                        makeFlagsResponse({
                            sessionRecording: {
                                endpoint: '/s/',
                                version: 2,
                                triggerGroups: [
                                    {
                                        id: 'flag-group',
                                        name: 'Flag group',
                                        sampleRate: 1.0,
                                        conditions: { matchType: 'any', flag: 'the-flag-key' },
                                    },
                                ],
                            },
                        })
                    )

                it('V2: a start() that bails a pending stop() leaves no flag listener after the next stop()', () => {
                    const liveListeners = trackFlagListeners()
                    configureFlagTriggerGroup()
                    const lazyRecorder = sessionRecording['_lazyLoadedSessionRecording']
                    expect(liveListeners).toHaveLength(1)

                    lazyRecorder['_isStoppingAfterCompression'] = true
                    lazyRecorder['_queuedCompressionEvents'] = 1
                    lazyRecorder['_compressionQueue'] = new Promise<void>(() => {})
                    lazyRecorder['_stopRecordingProducers']()
                    lazyRecorder.start()
                    lazyRecorder.stop()

                    expect(liveListeners).toHaveLength(0)
                })

                it('V2: a start() on a live recorder does not stack flag listeners', () => {
                    const liveListeners = trackFlagListeners()
                    configureFlagTriggerGroup()
                    const lazyRecorder = sessionRecording['_lazyLoadedSessionRecording']
                    expect(liveListeners).toHaveLength(1)

                    lazyRecorder.start()
                    expect(liveListeners).toHaveLength(1)
                })
            })
        })

        /**
         * this is partly a regression test, with a running rrweb,
         * if you don't pause while buffering
         * the browser can be trapped in an infinite loop of pausing
         * while trying to report it is paused 🙈
         */
        it('can be paused while waiting for flag', () => {
            fakeNavigateTo('https://test.com/blocked')

            expect(sessionRecording.status).toEqual('disabled')

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        linkedFlag: 'the-flag-key',
                        urlBlocklist: [
                            {
                                matching: 'regex',
                                url: '/blocked',
                            },
                        ],
                    },
                })
            )

            expect(sessionRecording['_lazyLoadedSessionRecording']['_linkedFlagMatching'].linkedFlag).toEqual(
                'the-flag-key'
            )
            expect(sessionRecording['_lazyLoadedSessionRecording']['_linkedFlagMatching'].linkedFlagSeen).toEqual(false)
            expect(sessionRecording.status).toEqual('buffering')
            expect(sessionRecording['paused']).toBeUndefined()

            const snapshotEvent = {
                event: 123,
                type: INCREMENTAL_SNAPSHOT_EVENT_TYPE,
                data: {
                    source: 1,
                },
                timestamp: new Date().getTime(),
            }
            _emit(snapshotEvent)

            expect(sessionRecording['_lazyLoadedSessionRecording']['_linkedFlagMatching'].linkedFlag).toEqual(
                'the-flag-key'
            )
            expect(sessionRecording['_lazyLoadedSessionRecording']['_linkedFlagMatching'].linkedFlagSeen).toEqual(false)
            expect(sessionRecording.status).toEqual('paused')

            sessionRecording.overrideLinkedFlag()

            expect(sessionRecording['_lazyLoadedSessionRecording']['_linkedFlagMatching'].linkedFlagSeen).toEqual(true)
            expect(sessionRecording.status).toEqual('paused')

            fakeNavigateTo('https://test.com/allowed')

            expect(sessionRecording.status).toEqual('paused')

            _emit(snapshotEvent)
            expect(sessionRecording.status).toEqual('active')
        })
    })

    describe('when rrweb is not available', () => {
        beforeEach(() => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )
            expect(loadScriptMock).toHaveBeenCalled()
            expect(sessionRecording['_lazyLoadedSessionRecording']['_queuedRRWebEvents']).toEqual([])

            // fake rrweb being unavailable
            assignableWindow.__PosthogExtensions__.rrweb.record = null
        })

        it('queues events', () => {
            sessionRecording['_lazyLoadedSessionRecording']['_tryAddCustomEvent']('test', { test: 'test' })

            expect(sessionRecording['_lazyLoadedSessionRecording']['_queuedRRWebEvents']).toHaveLength(1)
        })

        it('limits the queue of events', () => {
            sessionRecording['_lazyLoadedSessionRecording']['_tryAddCustomEvent']('test', { test: 'test' })

            expect(sessionRecording['_lazyLoadedSessionRecording']['_queuedRRWebEvents']).toHaveLength(1)

            for (let i = 0; i < 100; i++) {
                sessionRecording['_lazyLoadedSessionRecording']['_tryAddCustomEvent']('test', { test: 'test' })
            }

            expect(sessionRecording['_lazyLoadedSessionRecording']['_queuedRRWebEvents']).toHaveLength(10)
        })

        it('processes the queue when rrweb is available again', () => {
            sessionRecording['_lazyLoadedSessionRecording']['_tryAddCustomEvent']('queued-audit', { value: 42 })
            expect(sessionRecording['_lazyLoadedSessionRecording']['_queuedRRWebEvents']).toHaveLength(1)
            addRRwebToWindow()
            _addCustomEvent.mockClear()

            sessionRecording['_lazyLoadedSessionRecording'].onRRwebEmit(
                createIncrementalSnapshot({ data: { source: 1 } }) as any
            )

            expect(sessionRecording['_lazyLoadedSessionRecording']['_queuedRRWebEvents']).toHaveLength(0)
            expect(_addCustomEvent.mock.calls.filter(([tag]) => tag === 'queued-audit')).toEqual([
                ['queued-audit', { value: 42 }],
            ])
        })
    })

    describe('when rrweb record() returns undefined', () => {
        it('does not report recording as started', () => {
            loadScriptMock.mockImplementation((_ph: any, _path: any, callback: any) => {
                assignableWindow.__PosthogExtensions__.rrweb = {
                    record: vi.fn(() => undefined),
                    version: 'fake',
                    wasMaxDepthReached: vi.fn(() => false),
                    resetMaxDepthState: vi.fn(),
                }
                assignableWindow.__PosthogExtensions__.rrweb.record.takeFullSnapshot = vi.fn()
                assignableWindow.__PosthogExtensions__.rrweb.record.addCustomEvent = vi.fn()
                assignableWindow.__PosthogExtensions__.initSessionRecording = () => {
                    return new LazyLoadedSessionRecording(posthog)
                }
                callback()
            })

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )

            expect(sessionRecording.started).toEqual(false)
            expect(sessionRecording.status).toEqual('rrweb_error')
        })

        it('recovers when rrweb starts successfully on retry', () => {
            let recordCallCount = 0
            loadScriptMock.mockImplementation((_ph: any, _path: any, callback: any) => {
                assignableWindow.__PosthogExtensions__.rrweb = {
                    record: vi.fn(({ emit }) => {
                        recordCallCount++
                        if (recordCallCount === 1) {
                            return undefined
                        }
                        _emit = emit
                        return () => {}
                    }),
                    version: 'fake',
                    wasMaxDepthReached: vi.fn(() => false),
                    resetMaxDepthState: vi.fn(),
                }
                assignableWindow.__PosthogExtensions__.rrweb.record.takeFullSnapshot = vi.fn(() => {
                    _emit(createFullSnapshot())
                })
                assignableWindow.__PosthogExtensions__.rrweb.record.addCustomEvent = vi.fn()
                assignableWindow.__PosthogExtensions__.initSessionRecording = () => {
                    return new LazyLoadedSessionRecording(posthog)
                }
                callback()
            })

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )

            expect(sessionRecording.started).toEqual(false)
            expect(sessionRecording.status).toEqual('rrweb_error')

            // simulate session rotation triggering a restart
            sessionRecording['_lazyLoadedSessionRecording']!.start()

            expect(sessionRecording.started).toEqual(true)
            expect(sessionRecording.status).not.toEqual('rrweb_error')
        })
    })

    describe('rrweb attach debug signals', () => {
        it('reports neither attached nor start attempted before the recorder runs', () => {
            // No onRemoteConfig call yet: _startRecorder has never been entered.
            const lazy = sessionRecording['_lazyLoadedSessionRecording']
            expect(lazy).toBeUndefined()
            // Once the lazy recorder exists but start has not run, both should be false.
            // We simulate that by constructing it directly without driving the script load.
            const standalone = new LazyLoadedSessionRecording(posthog)
            expect(standalone.sdkDebugProperties.$sdk_debug_rrweb_attached).toBe(false)
            expect(standalone.sdkDebugProperties.$sdk_debug_rrweb_start_attempted).toBe(false)
        })

        it('reports attached: true and start_attempted: true after a successful start', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )

            const debug = sessionRecording['_lazyLoadedSessionRecording'].sdkDebugProperties
            expect(debug.$sdk_debug_rrweb_attached).toBe(true)
            expect(debug.$sdk_debug_rrweb_start_attempted).toBe(true)
            expect(Object.keys(debug).sort()).toEqual(
                [
                    '$recording_status',
                    '$sdk_debug_replay_flush_hold_reason',
                    '$sdk_debug_replay_internal_buffer_length',
                    '$sdk_debug_replay_internal_buffer_size',
                    '$sdk_debug_session_start',
                    '$sdk_debug_replay_flushed_size',
                    '$sdk_debug_replay_rrweb_error',
                    '$sdk_debug_rrweb_attached',
                    '$sdk_debug_rrweb_start_attempted',
                ].sort()
            )
        })

        it('starts recording at DOMContentLoaded, so a page that never fires load still records', () => {
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))

            expect(assignableWindow.__PosthogExtensions__.rrweb.record).toHaveBeenCalledWith(
                expect.objectContaining({ recordAfter: 'DOMContentLoaded' })
            )
        })

        it('ignores a user-supplied recordAfter, it is not a session_recording option', () => {
            posthog.config.session_recording = { ...posthog.config.session_recording, recordAfter: 'load' } as any
            sessionRecording = new SessionRecording(posthog)
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))

            expect(assignableWindow.__PosthogExtensions__.rrweb.record).toHaveBeenCalledWith(
                expect.objectContaining({ recordAfter: 'DOMContentLoaded' })
            )
        })

        it('reports attached: false while rrweb holds a stop handler but has not begun observing', () => {
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))

            const record = assignableWindow.__PosthogExtensions__.rrweb.record
            record.isRecording = vi.fn(() => false)

            const debug = sessionRecording['_lazyLoadedSessionRecording'].sdkDebugProperties
            expect(debug.$sdk_debug_rrweb_start_attempted).toBe(true)
            expect(debug.$sdk_debug_rrweb_attached).toBe(false)

            record.isRecording.mockReturnValue(true)
            expect(sessionRecording['_lazyLoadedSessionRecording'].sdkDebugProperties.$sdk_debug_rrweb_attached).toBe(
                true
            )
        })

        it('reports start_attempted: true but attached: false when rrweb.record returns undefined', () => {
            loadScriptMock.mockImplementation((_ph: any, _path: any, callback: any) => {
                assignableWindow.__PosthogExtensions__.rrweb = {
                    record: vi.fn(() => undefined),
                    version: 'fake',
                    wasMaxDepthReached: vi.fn(() => false),
                    resetMaxDepthState: vi.fn(),
                }
                assignableWindow.__PosthogExtensions__.rrweb.record.takeFullSnapshot = vi.fn()
                assignableWindow.__PosthogExtensions__.rrweb.record.addCustomEvent = vi.fn()
                assignableWindow.__PosthogExtensions__.initSessionRecording = () => {
                    return new LazyLoadedSessionRecording(posthog)
                }
                callback()
            })

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )

            const debug = sessionRecording['_lazyLoadedSessionRecording'].sdkDebugProperties
            expect(debug.$sdk_debug_rrweb_start_attempted).toBe(true)
            expect(debug.$sdk_debug_rrweb_attached).toBe(false)
        })
    })

    describe('buffering minimum duration', () => {
        it('can report no duration when no data', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )
            expect(sessionRecording['_lazyLoadedSessionRecording']['_sessionDuration']).toBe(null)
        })

        it('can report zero duration', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )
            const { sessionStartTimestamp } = sessionManager.checkAndGetSessionAndWindowId(true)
            _emit(createIncrementalSnapshot({ data: { source: 1 }, timestamp: sessionStartTimestamp }))
            expect(sessionRecording['_lazyLoadedSessionRecording']['_sessionDuration']).toBe(0)
        })

        it('can report a duration', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )

            const { sessionStartTimestamp } = sessionManager.checkAndGetSessionAndWindowId(true)
            _emit(createIncrementalSnapshot({ data: { source: 1 }, timestamp: sessionStartTimestamp + 100 }))
            expect(sessionRecording['_lazyLoadedSessionRecording']['_sessionDuration']).toBe(100)
        })

        it('starts with an undefined minimum duration', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )
            expect(sessionRecording['_lazyLoadedSessionRecording']['_minimumDuration']).toBe(null)
        })

        it('can set minimum duration from flags response', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { minimumDurationMilliseconds: 1500 },
                })
            )
            expect(sessionRecording['_lazyLoadedSessionRecording']['_minimumDuration']).toBe(1500)
        })

        it('does not flush if below the minimum duration', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { minimumDurationMilliseconds: 1500 },
                })
            )
            expect(sessionRecording.status).toBe('active')
            const { sessionStartTimestamp } = sessionManager.checkAndGetSessionAndWindowId(true)
            _emit(createIncrementalSnapshot({ data: { source: 1 }, timestamp: sessionStartTimestamp + 100 }))
            expect(sessionRecording['_lazyLoadedSessionRecording']['_sessionDuration']).toBe(100)
            expect(sessionRecording['_lazyLoadedSessionRecording']['_minimumDuration']).toBe(1500)

            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data.length).toBe(1) // the emitted incremental event
            // call the private method to avoid waiting for the timer
            sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()

            expect(posthog.capture).not.toHaveBeenCalled()
        })

        it('does flush if session duration is negative', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { minimumDurationMilliseconds: 1500 },
                })
            )

            expect(sessionRecording.status).toBe('active')
            const { sessionStartTimestamp } = sessionManager.checkAndGetSessionAndWindowId(true)

            // if we have some data in the buffer and the buffer has a session id but then the session id changes
            // then the session duration will be negative, and we will never flush the buffer
            // this setup isn't quite that but does simulate the behaviour closely enough
            _emit(createIncrementalSnapshot({ data: { source: 1 }, timestamp: sessionStartTimestamp - 1000 }))

            expect(sessionRecording['_lazyLoadedSessionRecording']['_sessionDuration']).toBe(-1000)
            expect(sessionRecording['_lazyLoadedSessionRecording']['_minimumDuration']).toBe(1500)

            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data.length).toBe(1) // the emitted incremental event
            // call the private method to avoid waiting for the timer
            sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()

            expect(posthog.capture).toHaveBeenCalled()
        })

        it('does not stay buffering after the minimum duration', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { minimumDurationMilliseconds: 1500 },
                })
            )

            expect(sessionRecording.status).toBe('active')
            const { sessionStartTimestamp } = sessionManager.checkAndGetSessionAndWindowId(true)
            _emit(createIncrementalSnapshot({ data: { source: 1 }, timestamp: sessionStartTimestamp + 100 }))
            expect(sessionRecording['_lazyLoadedSessionRecording']['_sessionDuration']).toBe(100)
            expect(sessionRecording['_lazyLoadedSessionRecording']['_minimumDuration']).toBe(1500)

            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data.length).toBe(1) // the emitted incremental event
            // call the private method to avoid waiting for the timer
            sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()

            expect(posthog.capture).not.toHaveBeenCalled()

            _emit(createIncrementalSnapshot({ data: { source: 1 }, timestamp: sessionStartTimestamp + 1501 }))

            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data.length).toBe(2) // two emitted incremental events
            // call the private method to avoid waiting for the timer
            sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()

            expect(posthog.capture).toHaveBeenCalled()
            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data.length).toBe(0)
            expect(sessionRecording['_lazyLoadedSessionRecording']['_sessionDuration']).toBe(null)
            _emit(createIncrementalSnapshot({ data: { source: 1 }, timestamp: sessionStartTimestamp + 1502 }))
            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data.length).toBe(1)
            expect(sessionRecording['_lazyLoadedSessionRecording']['_sessionDuration']).toBe(1502)
            // call the private method to avoid waiting for the timer
            sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()

            expect(posthog.capture).toHaveBeenCalled()
            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data.length).toBe(0)
        })
    })

    describe('parking a held buffer across a page unload', () => {
        const parkedBufferKey = 'ph' + PENDING_BUFFER_STORAGE_SUFFIX + '_["test-token","test-token"]'
        const parkedBuffer = () => JSON.parse(window!.sessionStorage.getItem(parkedBufferKey) || 'null')

        // the shared harness leaves recorders from earlier tests listening on the window, so drive
        // the handler directly rather than dispatching a real unload event
        const unload = () => sessionRecording['_lazyLoadedSessionRecording']['_onBeforeUnload']()

        beforeEach(() => {
            // a frozen clock keeps the session from ageing out between the emit and the flush
            vi.useFakeTimers()
            vi.setSystemTime(new Date())
            // the shared harness uses memory persistence, which opts out of every browser store
            config.persistence = 'localStorage'
            window!.sessionStorage.clear()
            resetSessionStorageSupported()
        })

        afterEach(() => {
            window!.sessionStorage.clear()
        })

        const startBelowMinimumDuration = (): number => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { minimumDurationMilliseconds: 1500 },
                })
            )
            const { sessionStartTimestamp } = sessionManager.checkAndGetSessionAndWindowId(true)
            _emit(createIncrementalSnapshot({ data: { source: 1 }, timestamp: sessionStartTimestamp + 100 }))
            return sessionStartTimestamp
        }

        it('clears parked old-policy selections when a select policy is installed', () => {
            addRRwebToWindow(true)
            const timestamp = startBelowMinimumDuration()
            _emit(
                createIncrementalSnapshot({
                    timestamp: timestamp + 200,
                    data: { source: 5, id: 1, text: 'redacted', isChecked: false, selectedOptionIds: [2] },
                })
            )
            unload()
            expect(parkedBuffer().data).toContainEqual(
                expect.objectContaining({ data: expect.objectContaining({ selectedOptionIds: [2] }) })
            )

            config.session_recording.selectMaskingFn = () => 'masked'
            sessionRecording.startIfEnabledOrStop()

            expect(parkedBuffer()).toBeNull()
        })

        it('does not park an opt-in buffer whose callback cannot be compared across pages', () => {
            addRRwebToWindow(true)
            config.session_recording.selectMaskingFn = () => 'unmasked'
            startBelowMinimumDuration()
            expect(sessionRecording.started).toBe(true)
            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data).toHaveLength(1)

            unload()

            expect(parkedBuffer()).toBeNull()
            expect(posthog.capture).not.toHaveBeenCalledWith('$snapshot', expect.anything(), expect.anything())
        })

        it('does not restore a previous page buffer under a newly configured select policy', () => {
            addRRwebToWindow(true)
            const timestamp = startBelowMinimumDuration()
            unload()
            expect(parkedBuffer().data).toHaveLength(1)
            sessionRecording.stopRecording()
            ;(posthog.capture as Mock).mockClear()

            config.session_recording.selectMaskingFn = () => 'masked'
            sessionRecording = new SessionRecording(posthog)
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({ sessionRecording: { minimumDurationMilliseconds: 1500 } })
            )
            expect(sessionRecording.started).toBe(true)
            expect(parkedBuffer()).toBeNull()
            _emit(createIncrementalSnapshot({ data: { source: 1 }, timestamp: timestamp + 2000 }))
            sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()

            const shipped = (posthog.capture as Mock).mock.calls.filter(([name]) => name === '$snapshot')
            expect(shipped).toHaveLength(1)
            expect(shipped[0][1].$snapshot_data.map((event: eventWithTime) => event.timestamp)).not.toContain(
                timestamp + 100
            )
        })

        it('parks the buffer the minimum-duration gate is holding, instead of losing it with the page', () => {
            startBelowMinimumDuration()

            unload()

            expect(posthog.capture).not.toHaveBeenCalledWith('$snapshot', expect.anything(), expect.anything())
            expect(parkedBuffer().data).toHaveLength(1)
            expect(parkedBuffer().sessionId).toBe(sessionId)
        })

        it('parks a sampled-in buffer the minimum-duration gate is holding', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { minimumDurationMilliseconds: 1500, sampleRate: '1.00' },
                })
            )
            const { sessionStartTimestamp } = sessionManager.checkAndGetSessionAndWindowId(true)
            _emit(createIncrementalSnapshot({ data: { source: 1 }, timestamp: sessionStartTimestamp + 100 }))

            // guard against a vacuous pass: a sampled-in session reports SAMPLED, not ACTIVE, and the
            // minimum-duration gate must park it the same way
            expect(sessionRecording.status).toBe('sampled')

            unload()

            expect(posthog.capture).not.toHaveBeenCalledWith('$snapshot', expect.anything(), expect.anything())
            expect(parkedBuffer().data).toHaveLength(1)
            expect(parkedBuffer().sessionId).toBe(sessionId)
        })

        it('parks markers that would otherwise open a recording with nothing to play', () => {
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
            releaseInteractionHold()
            _emit(createCustomSnapshot({ timestamp: Date.now() }, {}, 'sessionIdle'))

            unload()

            expect(posthog.capture).not.toHaveBeenCalledWith('$snapshot', expect.anything(), expect.anything())
            expect(parkedBuffer().data).toHaveLength(1)
        })

        it('ships the parked buffer from the next page in the tab', () => {
            const sessionStartTimestamp = startBelowMinimumDuration()
            unload()
            sessionRecording.stopRecording()
            ;(posthog.capture as Mock).mockClear()

            // the next page load in the same tab, so the same session and the same window
            sessionRecording = new SessionRecording(posthog)
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { minimumDurationMilliseconds: 1500 },
                })
            )
            expect(parkedBuffer()).toBeNull()

            _emit(createIncrementalSnapshot({ data: { source: 1 }, timestamp: sessionStartTimestamp + 2000 }))
            sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()

            const shipped = (posthog.capture as Mock).mock.calls.filter(([name]) => name === '$snapshot')
            expect(shipped).toHaveLength(1)
            const timestamps = (shipped[0][1].$snapshot_data as any[]).map((e) => e.timestamp)
            expect(timestamps).toContain(sessionStartTimestamp + 100)
            expect(timestamps).toContain(sessionStartTimestamp + 2000)
        })

        it.each(['_flushBuffer', '_onPageHide'] as const)(
            'does not restore snapshots already shipped by %s after parking',
            (flushMethod) => {
                const sessionStartTimestamp = startBelowMinimumDuration()
                unload()
                expect(parkedBuffer().data).toHaveLength(1)

                // beforeunload can be cancelled, or pagehide can flush later events past the gate.
                _emit(createIncrementalSnapshot({ data: { source: 1 }, timestamp: sessionStartTimestamp + 2000 }))
                sessionRecording['_lazyLoadedSessionRecording'][flushMethod]()

                const firstPageSnapshots = (posthog.capture as Mock).mock.calls.filter(([name]) => name === '$snapshot')
                expect(firstPageSnapshots).toHaveLength(1)
                expect(
                    firstPageSnapshots[0][1].$snapshot_data.map((event: eventWithTime) => event.timestamp)
                ).toContain(sessionStartTimestamp + 100)

                unload()
                sessionRecording.stopRecording()
                ;(posthog.capture as Mock).mockClear()
                sessionRecording = new SessionRecording(posthog)
                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({
                        sessionRecording: { minimumDurationMilliseconds: 1500 },
                    })
                )
                _emit(createIncrementalSnapshot({ data: { source: 1 }, timestamp: sessionStartTimestamp + 3000 }))
                sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()

                const nextPageSnapshots = (posthog.capture as Mock).mock.calls.filter(([name]) => name === '$snapshot')
                expect(nextPageSnapshots).toHaveLength(1)
                expect(
                    nextPageSnapshots[0][1].$snapshot_data.map((event: eventWithTime) => event.timestamp)
                ).not.toContain(sessionStartTimestamp + 100)
            }
        )

        it('keeps the parked buffer while a later flush is still held', () => {
            startBelowMinimumDuration()
            unload()
            const parked = parkedBuffer()

            sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()

            expect(parkedBuffer()).toEqual(parked)
            expect(posthog.capture).not.toHaveBeenCalledWith('$snapshot', expect.anything(), expect.anything())
        })

        it('does not restore a buffer parked by another session', () => {
            startBelowMinimumDuration()
            unload()
            sessionRecording.stopRecording()

            window!.sessionStorage.setItem(
                parkedBufferKey,
                JSON.stringify({ ...parkedBuffer(), sessionId: 'some-other-session' })
            )

            sessionRecording = new SessionRecording(posthog)
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { minimumDurationMilliseconds: 1500 },
                })
            )

            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data).toHaveLength(0)
        })

        it.each(['test-token', 'another-token'])(
            'isolates a shared persistence name when the next page uses %s',
            (nextToken) => {
                config.persistence_name = 'shared'
                const sessionStartTimestamp = startBelowMinimumDuration()
                const previousRecorder = sessionRecording['_lazyLoadedSessionRecording']
                unload()
                expect(window!.sessionStorage.getItem(previousRecorder['_pendingBufferStorageKey'])).not.toBeNull()
                sessionRecording.stopRecording()
                ;(posthog.capture as Mock).mockClear()

                config.token = nextToken
                sessionRecording = new SessionRecording(posthog)
                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({ sessionRecording: { minimumDurationMilliseconds: 1500 } })
                )
                const nextRecorder = sessionRecording['_lazyLoadedSessionRecording']
                // Shared persistence also shares these IDs; they cannot isolate projects on their own.
                expect(nextRecorder.sessionId).toBe(previousRecorder.sessionId)
                expect(nextRecorder['_windowId']).toBe(previousRecorder['_windowId'])
                _emit(createIncrementalSnapshot({ data: { source: 1 }, timestamp: sessionStartTimestamp + 2000 }))
                nextRecorder['_flushBuffer']()

                const shipped = (posthog.capture as Mock).mock.calls.filter(([name]) => name === '$snapshot')
                expect(shipped).toHaveLength(1)
                const timestamps = shipped[0][1].$snapshot_data.map((event: eventWithTime) => event.timestamp)
                expect(timestamps.includes(sessionStartTimestamp + 100)).toBe(nextToken === 'test-token')
                expect(timestamps).toContain(sessionStartTimestamp + 2000)
            }
        )

        it('does not restore legacy parked data whose project token is unknown', () => {
            const sessionStartTimestamp = startBelowMinimumDuration()
            unload()
            const key = sessionRecording['_lazyLoadedSessionRecording']['_pendingBufferStorageKey']
            const parked = window!.sessionStorage.getItem(key)!
            sessionRecording.stopRecording()
            window!.sessionStorage.clear()
            window!.sessionStorage.setItem('ph_test-token' + PENDING_BUFFER_STORAGE_SUFFIX, parked)
            ;(posthog.capture as Mock).mockClear()

            sessionRecording = new SessionRecording(posthog)
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({ sessionRecording: { minimumDurationMilliseconds: 1500 } })
            )
            _emit(createIncrementalSnapshot({ data: { source: 1 }, timestamp: sessionStartTimestamp + 2000 }))
            sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()

            const shipped = (posthog.capture as Mock).mock.calls.filter(([name]) => name === '$snapshot')
            expect(shipped).toHaveLength(1)
            expect(shipped[0][1].$snapshot_data.map((event: eventWithTime) => event.timestamp)).not.toContain(
                sessionStartTimestamp + 100
            )
        })

        it('does not park a buffer a flush holds while the page stays open', () => {
            startBelowMinimumDuration()

            sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()

            expect(parkedBuffer()).toBeNull()
        })

        it('does not park while recording is paused', () => {
            startBelowMinimumDuration()
            sessionRecording['_lazyLoadedSessionRecording']['_pauseRecording']()

            unload()

            expect(parkedBuffer()).toBeNull()
        })
    })

    describe('canvas', () => {
        it('passes the remote config to rrweb', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        canvasQuality: '0.2',
                        canvasFps: 6,
                        recordCanvas: true,
                    },
                })
            )

            sessionRecording['_onScriptLoaded']()
            expect(assignableWindow.__PosthogExtensions__.rrweb.record).toHaveBeenCalledWith(
                expect.objectContaining({
                    recordCanvas: true,
                    sampling: { canvas: 6 },
                    dataURLOptions: {
                        type: 'image/webp',
                        quality: 0.2,
                    },
                    canvasResolutionScale: 1,
                })
            )
        })

        it.each([
            ['unset', undefined, 1],
            ['a fraction', { resolutionScale: 0.6 }, 0.6],
            ['clamped up to 1', { resolutionScale: 2 }, 1],
            ['clamped to the floor', { resolutionScale: 0.01 }, 0.1],
            ['zero clamped to the floor', { resolutionScale: 0 }, 0.1],
            ['negative clamped to the floor', { resolutionScale: -1 }, 0.1],
            ['NaN ignored (full res)', { resolutionScale: NaN }, 1],
            ['ignored when not a number', { resolutionScale: 'big' as any }, 1],
        ])('passes canvasResolutionScale when canvasCapture is %s', (_label, canvasCapture, expected) => {
            config.session_recording.canvasCapture = canvasCapture
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/s/', canvasQuality: '0.2', canvasFps: 6, recordCanvas: true },
                })
            )

            sessionRecording['_onScriptLoaded']()

            expect(assignableWindow.__PosthogExtensions__.rrweb.record).toHaveBeenCalledWith(
                expect.objectContaining({ canvasResolutionScale: expected })
            )
        })

        it('passes a regions provider that reads the live config', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/s/', canvasQuality: '0.2', canvasFps: 6, recordCanvas: true },
                })
            )

            sessionRecording['_onScriptLoaded']()

            const mockParams = assignableWindow.__PosthogExtensions__.rrweb.record.mock.calls[0][0]
            const canvas = {} as HTMLCanvasElement

            // no provider configured, so the canvas records unmasked
            expect(mockParams.canvasMasking.regionsFn(canvas)).toBeUndefined()

            const regions = [{ x: 1, y: 2, width: 3, height: 4 }]
            const regionsFn = vi.fn(() => regions)
            config.session_recording.canvasCapture = { maskRegionsFn: regionsFn }
            expect(mockParams.canvasMasking.regionsFn(canvas)).toBe(regions)
            expect(regionsFn).toHaveBeenCalledWith(canvas)
        })

        it('marks canvasMasking configured when maskRegionsFn is set at record start', () => {
            config.session_recording.canvasCapture = { maskRegionsFn: vi.fn(() => []) }
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/s/', canvasQuality: '0.2', canvasFps: 6, recordCanvas: true },
                })
            )

            sessionRecording['_onScriptLoaded']()

            const mockParams = assignableWindow.__PosthogExtensions__.rrweb.record.mock.calls[0][0]
            expect(mockParams.canvasMasking.configured()).toBe(true)
        })

        it('does not mark canvasMasking configured when only recordCanvas is on', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/s/', canvasQuality: '0.2', canvasFps: 6, recordCanvas: true },
                })
            )

            sessionRecording['_onScriptLoaded']()

            const mockParams = assignableWindow.__PosthogExtensions__.rrweb.record.mock.calls[0][0]
            expect(mockParams.canvasMasking.configured()).toBe(false)
        })

        it('reads canvasMasking configured from the live config', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/s/', canvasQuality: '0.2', canvasFps: 6, recordCanvas: true },
                })
            )

            sessionRecording['_onScriptLoaded']()

            const mockParams = assignableWindow.__PosthogExtensions__.rrweb.record.mock.calls[0][0]
            expect(mockParams.canvasMasking.configured()).toBe(false)

            config.session_recording.canvasCapture = { maskRegionsFn: vi.fn(() => []) }
            expect(mockParams.canvasMasking.configured()).toBe(true)
        })

        it.each([
            ['null', null],
            ['undefined', undefined],
        ])('reports null when a configured provider returns %s', (_name, returned) => {
            config.session_recording.canvasCapture = { maskRegionsFn: vi.fn(() => returned) }
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/s/', canvasQuality: '0.2', canvasFps: 6, recordCanvas: true },
                })
            )

            sessionRecording['_onScriptLoaded']()

            const mockParams = assignableWindow.__PosthogExtensions__.rrweb.record.mock.calls[0][0]
            expect(mockParams.canvasMasking.regionsFn({} as HTMLCanvasElement)).toBe(null)
        })

        it('reports null and warns once when a configured provider throws', () => {
            assignableWindow.POSTHOG_DEBUG = true
            const logSpy = vi.spyOn(window!.console, 'log').mockImplementation(() => {})
            const warnSpy = vi.spyOn(window!.console, 'warn').mockImplementation(() => {})
            const regionsFn = vi.fn(() => {
                throw new Error('boom')
            })
            config.session_recording.canvasCapture = { maskRegionsFn: regionsFn }
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/s/', canvasQuality: '0.2', canvasFps: 6, recordCanvas: true },
                })
            )

            sessionRecording['_onScriptLoaded']()

            const mockParams = assignableWindow.__PosthogExtensions__.rrweb.record.mock.calls[0][0]
            expect(mockParams.canvasMasking.regionsFn({} as HTMLCanvasElement)).toBe(null)
            expect(mockParams.canvasMasking.regionsFn({} as HTMLCanvasElement)).toBe(null)

            expect(regionsFn).toHaveBeenCalledTimes(2)
            expect(
                warnSpy.mock.calls.filter(
                    (call) => typeof call[1] === 'string' && call[1].includes('maskRegionsFn threw')
                )
            ).toHaveLength(1)

            logSpy.mockRestore()
            warnSpy.mockRestore()
            assignableWindow.POSTHOG_DEBUG = undefined
        })

        it.each([undefined, null])('omits canvas runtime options when disabled (%s)', (value) => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        recordCanvas: value,
                        canvasFps: value,
                        canvasQuality: value,
                    },
                })
            )
            const record = assignableWindow.__PosthogExtensions__.rrweb.record as Mock
            expect(record).toHaveBeenCalledTimes(1)
            const options = record.mock.calls[0][0]
            expect(options).not.toHaveProperty('recordCanvas')
            expect(options.sampling?.canvas).toBeUndefined()
            expect(options).not.toHaveProperty('dataURLOptions')
            expect(options).not.toHaveProperty('canvasFps')
            expect(options).not.toHaveProperty('canvasQuality')
        })
    })

    describe('session linking', () => {
        beforeEach(() => {
            addRRwebToWindow()
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )
            _addCustomEvent.mockClear()
        })

        // Real listeners see the new IDs when the recorder reads them back during startup.
        function publishSession(id: string, windowId: string, reason: Parameters<SessionIdChangedCallback>[2]) {
            sessionManager['_setWindowId'](windowId)
            sessionManager['_setSessionId'](id, Date.now(), Date.now())
            sessionManager['_sessionIdChangedHandlers'].forEach((handler) => handler(id, windowId, reason))
        }

        it('abandons the remaining markers when a hook stops the replacement recording', () => {
            _addCustomEvent.withImplementation(
                (tag: string) => {
                    if (tag === '$session_id_change') sessionRecording.stopRecording()
                },
                () =>
                    publishSession('S2', 'W2', {
                        noSessionId: false,
                        activityTimeout: true,
                        sessionPastMaximumLength: false,
                    })
            )

            expect(_addCustomEvent).toHaveBeenCalledWith('$session_id_change', expect.anything())
            expect(sessionRecording.started).toBe(false)
            expect(_addCustomEvent).not.toHaveBeenCalledWith('$session_starting', expect.anything())
        })

        it('emits session linking events on activity timeout', () => {
            const tryAddCustomEvent = _addCustomEvent
            _emit(createIncrementalSnapshot({ data: { source: 1 }, timestamp: Date.now() }))
            tryAddCustomEvent.mockClear()

            const newSessionId = 'new-session-id'
            const newWindowId = 'new-window-id'

            publishSession(newSessionId, newWindowId, {
                noSessionId: false,
                activityTimeout: true,
                sessionPastMaximumLength: false,
            })

            expect(tryAddCustomEvent).toHaveBeenCalledWith('$session_ending', {
                currentSessionId: sessionId,
                currentWindowId: 'windowId',
                nextSessionId: newSessionId,
                nextWindowId: newWindowId,
                changeReason: {
                    noSessionId: false,
                    activityTimeout: true,
                    sessionPastMaximumLength: false,
                },
                lastActivityTimestamp: expect.any(Number),
                flushed_size: 0,
            })

            expect(tryAddCustomEvent).toHaveBeenCalledWith('$session_id_change', {
                sessionId: newSessionId,
                windowId: newWindowId,
                changeReason: {
                    noSessionId: false,
                    activityTimeout: true,
                    sessionPastMaximumLength: false,
                },
            })

            expect(tryAddCustomEvent).toHaveBeenCalledWith('$session_starting', {
                previousSessionId: sessionId,
                previousWindowId: 'windowId',
                nextSessionId: newSessionId,
                nextWindowId: newWindowId,
                changeReason: {
                    noSessionId: false,
                    activityTimeout: true,
                    sessionPastMaximumLength: false,
                },
                lastActivityTimestamp: expect.any(Number),
            })

            const lifecycleTags = tryAddCustomEvent.mock.calls
                .map(([tag]) => tag)
                .filter((tag) => ['$session_ending', '$session_id_change', '$session_starting'].includes(tag))
            expect(lifecycleTags).toEqual(['$session_ending', '$session_id_change', '$session_starting'])
        })

        it('emits session linking events on session past maximum length', () => {
            const tryAddCustomEvent = _addCustomEvent
            _emit(createIncrementalSnapshot({ data: { source: 1 }, timestamp: Date.now() }))
            tryAddCustomEvent.mockClear()

            const newSessionId = 'new-session-id-2'
            const newWindowId = 'new-window-id-2'

            publishSession(newSessionId, newWindowId, {
                noSessionId: false,
                activityTimeout: false,
                sessionPastMaximumLength: true,
            })

            expect(tryAddCustomEvent).toHaveBeenCalledWith('$session_ending', {
                currentSessionId: sessionId,
                currentWindowId: 'windowId',
                nextSessionId: newSessionId,
                nextWindowId: newWindowId,
                changeReason: {
                    noSessionId: false,
                    activityTimeout: false,
                    sessionPastMaximumLength: true,
                },
                lastActivityTimestamp: expect.any(Number),
                flushed_size: 0,
            })

            expect(tryAddCustomEvent).toHaveBeenCalledWith('$session_starting', {
                previousSessionId: sessionId,
                previousWindowId: 'windowId',
                nextSessionId: newSessionId,
                nextWindowId: newWindowId,
                changeReason: {
                    noSessionId: false,
                    activityTimeout: false,
                    sessionPastMaximumLength: true,
                },
                lastActivityTimestamp: expect.any(Number),
            })

            const lifecycleTags = tryAddCustomEvent.mock.calls
                .map(([tag]) => tag)
                .filter((tag) => ['$session_ending', '$session_id_change', '$session_starting'].includes(tag))
            expect(lifecycleTags).toEqual(['$session_ending', '$session_id_change', '$session_starting'])
        })

        it('includes flushed_size with actual data size in session ending event', () => {
            const tryAddCustomEvent = _addCustomEvent

            // emit some events to create data to flush
            _emit(createIncrementalSnapshot({ data: { source: 1 } }))
            _emit(createIncrementalSnapshot({ data: { source: 2 } }))

            // manually flush the buffer to simulate data being sent
            sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()

            // verify data was tracked
            const flushedSize =
                sessionRecording['_lazyLoadedSessionRecording']['_flushedSizeTracker'].currentTrackedSize(sessionId)
            expect(flushedSize).toBeGreaterThan(0)

            // clear the mock to only track calls from session change
            tryAddCustomEvent.mockClear()

            const newSessionId = 'new-session-id-with-flushed-data'
            const newWindowId = 'new-window-id-with-flushed-data'

            publishSession(newSessionId, newWindowId, {
                noSessionId: false,
                activityTimeout: true,
                sessionPastMaximumLength: false,
            })

            // should capture the flushed size from the ending session
            expect(tryAddCustomEvent).toHaveBeenCalledWith('$session_ending', {
                currentSessionId: sessionId,
                currentWindowId: 'windowId',
                nextSessionId: newSessionId,
                nextWindowId: newWindowId,
                changeReason: {
                    noSessionId: false,
                    activityTimeout: true,
                    sessionPastMaximumLength: false,
                },
                lastActivityTimestamp: undefined,
                flushed_size: flushedSize,
            })

            // the new session starts from zero without leaking the previous session's total
            expect(
                sessionRecording['_lazyLoadedSessionRecording']['_flushedSizeTracker'].currentTrackedSize(newSessionId)
            ).toBe(0)
        })

        it('does NOT emit linking events when only noSessionId is true (like after reset)', () => {
            const tryAddCustomEvent = _addCustomEvent
            _emit(createIncrementalSnapshot({ data: { source: 1 }, timestamp: Date.now() }))
            tryAddCustomEvent.mockClear()

            const newSessionId = 'new-session-after-reset'
            const newWindowId = 'new-window-after-reset'

            publishSession(newSessionId, newWindowId, {
                noSessionId: true,
                activityTimeout: false,
                sessionPastMaximumLength: false,
            })

            expect(tryAddCustomEvent).not.toHaveBeenCalledWith('$session_ending', expect.anything())
            expect(tryAddCustomEvent).not.toHaveBeenCalledWith('$session_starting', expect.anything())

            expect(tryAddCustomEvent).toHaveBeenCalledWith('$session_id_change', {
                sessionId: newSessionId,
                windowId: newWindowId,
                changeReason: {
                    noSessionId: true,
                    activityTimeout: false,
                    sessionPastMaximumLength: false,
                },
            })

            const lifecycleTags = tryAddCustomEvent.mock.calls
                .map(([tag]) => tag)
                .filter((tag) => ['$session_ending', '$session_id_change', '$session_starting'].includes(tag))
            expect(lifecycleTags).toEqual(['$session_id_change'])
        })

        it('always emits $session_id_change event regardless of change reason', () => {
            const tryAddCustomEvent = _addCustomEvent

            const testCases = [
                { noSessionId: true, activityTimeout: false, sessionPastMaximumLength: false },
                { noSessionId: false, activityTimeout: true, sessionPastMaximumLength: false },
                { noSessionId: false, activityTimeout: false, sessionPastMaximumLength: true },
            ]

            testCases.forEach((changeReason, index) => {
                tryAddCustomEvent.mockClear()
                const newSessionId = `session-${index}`
                const newWindowId = `window-${index}`

                publishSession(newSessionId, newWindowId, changeReason)

                expect(tryAddCustomEvent).toHaveBeenCalledWith(
                    '$session_id_change',
                    expect.objectContaining({
                        sessionId: newSessionId,
                        windowId: newWindowId,
                    })
                )
            })
        })

        it('routes $session_starting and $session_ending events to correct session IDs', () => {
            const currentSessionId = sessionId
            const currentWindowId = 'windowId'
            const newSessionId = 'new-session-id'
            const newWindowId = 'new-window-id'

            // Spy on posthog.capture to verify session IDs
            const captureSpy = vi.spyOn(posthog, 'capture')
            captureSpy.mockClear()

            releaseInteractionHold()

            // Create a $session_ending event with payload containing session IDs
            const sessionEndingEvent = createCustomSnapshot(
                {},
                {
                    currentSessionId: currentSessionId,
                    currentWindowId: currentWindowId,
                    nextSessionId: newSessionId,
                    nextWindowId: newWindowId,
                    lastActivityTimestamp: Date.now(),
                },
                '$session_ending'
            )

            sessionRecording['_lazyLoadedSessionRecording']['_sessionId'] = 'recorder-ahead-of-ending'
            sessionRecording['_lazyLoadedSessionRecording']['_windowId'] = 'ahead-window'
            // Emit the $session_ending event
            _emit(sessionEndingEvent)

            // Flush to capture
            sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()

            // Verify $session_ending is routed to currentSessionId (old session)
            expect(captureSpy).toHaveBeenCalledWith(
                '$snapshot',
                expect.objectContaining({
                    $session_id: currentSessionId,
                    $window_id: currentWindowId,
                    $snapshot_data: expect.arrayContaining([
                        expect.objectContaining({
                            type: EventType.Custom,
                            data: expect.objectContaining({ tag: '$session_ending' }),
                        }),
                    ]),
                }),
                expect.anything()
            )

            captureSpy.mockClear()

            // Now simulate session ID change on the recorder instance
            // The recorder may already have advanced beyond the event's target epoch.
            sessionRecording['_lazyLoadedSessionRecording']['_sessionId'] = 'recorder-ahead-of-starting'
            sessionRecording['_lazyLoadedSessionRecording']['_windowId'] = 'another-window'
            sessionRecording['_lazyLoadedSessionRecording']['_buffer'] = {
                size: 0,
                data: [],
                sizes: [],
                sessionId: newSessionId,
                windowId: newWindowId,
            }

            // Create a $session_starting event with payload containing session IDs
            const sessionStartingEvent = createCustomSnapshot(
                {},
                {
                    previousSessionId: currentSessionId,
                    previousWindowId: currentWindowId,
                    nextSessionId: newSessionId,
                    nextWindowId: newWindowId,
                    lastActivityTimestamp: Date.now(),
                },
                '$session_starting'
            )

            // Emit the $session_starting event
            _emit(sessionStartingEvent)

            // Flush to capture
            sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()

            // Verify $session_starting is routed to nextSessionId (new session)
            expect(captureSpy).toHaveBeenCalledWith(
                '$snapshot',
                expect.objectContaining({
                    $session_id: newSessionId,
                    $window_id: newWindowId,
                    $snapshot_data: expect.arrayContaining([
                        expect.objectContaining({
                            type: EventType.Custom,
                            data: expect.objectContaining({ tag: '$session_starting' }),
                        }),
                    ]),
                }),
                expect.anything()
            )
        })

        it('uses targetSessionId from event payload to correctly route lifecycle events', () => {
            const oldSessionId = sessionId
            const newSessionId = 'new-session-after-change'

            // Ensure recorder is not idle
            sessionRecording['_lazyLoadedSessionRecording']['_isIdle'] = false

            // Emit an event to the old session
            _emit(createIncrementalSnapshot({ data: { source: 1 } }))
            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data).toHaveLength(1)

            // Now simulate the recorder instance having transitioned to the new session
            // Its cached identity must not override the event's explicit target.
            sessionRecording['_lazyLoadedSessionRecording']['_sessionId'] = 'unrelated-recorder-session'
            sessionRecording['_lazyLoadedSessionRecording']['_windowId'] = 'unrelated-recorder-window'

            // Emit a $session_starting event for the NEW session
            // Even though the buffer still has the old sessionId, this event should be routed to the new session
            const sessionStartingEvent = createCustomSnapshot(
                {},
                {
                    previousSessionId: oldSessionId,
                    previousWindowId: 'windowId',
                    nextSessionId: newSessionId,
                    nextWindowId: 'new-window-id',
                    lastActivityTimestamp: Date.now(),
                },
                '$session_starting'
            )

            const oldData = [...sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data]
            _emit(sessionStartingEvent)
            expect(posthog.capture).toHaveBeenCalledWith(
                '$snapshot',
                expect.objectContaining({
                    $session_id: oldSessionId,
                    $window_id: 'windowId',
                    $snapshot_data: oldData,
                }),
                expect.anything()
            )

            // The buffer should now have been flushed because buffer.sessionId (old) !== targetSessionId (new)
            // and a new buffer should be created with the new session ID
            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].sessionId).toBe(newSessionId)
            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].windowId).toBe('new-window-id')

            // The buffer should only have the new event, not the old one
            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data).toHaveLength(1)
            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data[0].data.tag).toBe(
                '$session_starting'
            )
        })
    })

    describe('URL masking with maskCapturedNetworkRequestFn', () => {
        it('masks personal data query params and hashes in rrweb meta URLs', () => {
            posthog.config.mask_personal_data_properties = true
            posthog.config.disable_capture_url_hashes = true

            addRRwebToWindow()
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/s/' },
                })
            )
            sessionRecording['_onScriptLoaded']()
            releaseInteractionHold()

            _emit(
                createMetaSnapshot({
                    data: { href: 'https://example.com/?gclid=secret123&other=value#section' },
                })
            )
            sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()

            expect(posthog.capture).toHaveBeenCalledWith(
                '$snapshot',
                expect.objectContaining({
                    $snapshot_data: [
                        expect.objectContaining({
                            data: {
                                href: 'https://example.com/?gclid=<masked>&other=value',
                            },
                        }),
                    ],
                }),
                expect.anything()
            )
        })

        it('uses maskCapturedNetworkRequestFn to mask page URLs when configured', () => {
            const maskFn = vi.fn((data) => {
                // CapturedNetworkRequest uses 'name' for the URL
                if (data.name) {
                    return { ...data, name: data.name.replace(/token=[^&]+/, 'token=[REDACTED]') }
                }
                return data
            })

            posthog.config.session_recording.maskCapturedNetworkRequestFn = maskFn

            addRRwebToWindow()
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/s/' },
                })
            )
            sessionRecording['_onScriptLoaded']()
            releaseInteractionHold()

            // Emit a meta event with a URL containing a sensitive token
            _emit(
                createMetaSnapshot({
                    data: { href: 'https://example.com/?token=secret123&other=value' },
                })
            )
            sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()

            // Verify the masking function was called with 'name' property
            expect(maskFn).toHaveBeenCalledWith(
                expect.objectContaining({
                    name: 'https://example.com/?token=secret123&other=value',
                })
            )

            // Verify the URL was masked in the captured snapshot
            expect(posthog.capture).toHaveBeenCalledWith(
                '$snapshot',
                expect.objectContaining({
                    $snapshot_data: [
                        expect.objectContaining({
                            data: {
                                href: 'https://example.com/?token=[REDACTED]&other=value',
                            },
                        }),
                    ],
                }),
                expect.anything()
            )
        })

        it('falls back to deprecated maskNetworkRequestFn when maskCapturedNetworkRequestFn is not set', () => {
            const deprecatedMaskFn = vi.fn((data) => {
                if (data.url) {
                    return { ...data, url: data.url.replace(/token=[^&]+/, 'token=[REDACTED]') }
                }
                return data
            })

            posthog.config.session_recording.maskNetworkRequestFn = deprecatedMaskFn

            addRRwebToWindow()
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/s/' },
                })
            )
            sessionRecording['_onScriptLoaded']()
            releaseInteractionHold()

            // Emit a meta event with a URL containing a sensitive token
            _emit(
                createMetaSnapshot({
                    data: { href: 'https://example.com/?token=secret123' },
                })
            )
            sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()

            // Verify the deprecated masking function was called
            expect(deprecatedMaskFn).toHaveBeenCalledWith(
                expect.objectContaining({
                    url: 'https://example.com/?token=secret123',
                })
            )

            // Verify the URL was masked
            expect(posthog.capture).toHaveBeenCalledWith(
                '$snapshot',
                expect.objectContaining({
                    $snapshot_data: [
                        expect.objectContaining({
                            data: {
                                href: 'https://example.com/?token=[REDACTED]',
                            },
                        }),
                    ],
                }),
                expect.anything()
            )
        })

        it('prefers maskCapturedNetworkRequestFn over deprecated maskNetworkRequestFn', () => {
            const newMaskFn = vi.fn((data) => ({ ...data, name: 'masked-by-new' }))
            const deprecatedMaskFn = vi.fn((data) => ({ ...data, url: 'masked-by-deprecated' }))

            posthog.config.session_recording.maskCapturedNetworkRequestFn = newMaskFn
            posthog.config.session_recording.maskNetworkRequestFn = deprecatedMaskFn

            addRRwebToWindow()
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/s/' },
                })
            )
            sessionRecording['_onScriptLoaded']()
            releaseInteractionHold()

            _emit(
                createMetaSnapshot({
                    data: { href: 'https://example.com/?token=secret' },
                })
            )
            sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()

            // Should only call the new function, not the deprecated one
            expect(newMaskFn).toHaveBeenCalled()
            expect(deprecatedMaskFn).not.toHaveBeenCalled()

            // Should use the result from the new function
            expect(posthog.capture).toHaveBeenCalledWith(
                '$snapshot',
                expect.objectContaining({
                    $snapshot_data: [
                        expect.objectContaining({
                            data: {
                                href: 'masked-by-new',
                            },
                        }),
                    ],
                }),
                expect.anything()
            )
        })

        it('supports backward compatibility when maskCapturedNetworkRequestFn returns url instead of name', () => {
            // Some users might mistakenly return 'url' property instead of 'name'
            const maskFn = vi.fn((data) => {
                if (data.name) {
                    return { url: data.name.replace(/token=[^&]+/, 'token=[REDACTED]') }
                }
                return data
            })

            posthog.config.session_recording.maskCapturedNetworkRequestFn = maskFn

            addRRwebToWindow()
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/s/' },
                })
            )
            sessionRecording['_onScriptLoaded']()
            releaseInteractionHold()

            _emit(
                createMetaSnapshot({
                    data: { href: 'https://example.com/?token=secret123' },
                })
            )
            sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()

            // Verify the masking function was called with 'name' property
            expect(maskFn).toHaveBeenCalledWith(
                expect.objectContaining({
                    name: 'https://example.com/?token=secret123',
                })
            )

            // Should still work even though user returned 'url' instead of 'name'
            expect(posthog.capture).toHaveBeenCalledWith(
                '$snapshot',
                expect.objectContaining({
                    $snapshot_data: [
                        expect.objectContaining({
                            data: {
                                href: 'https://example.com/?token=[REDACTED]',
                            },
                        }),
                    ],
                }),
                expect.anything()
            )
        })
    })

    describe('$snapshot_host stamping', () => {
        const startRecorder = () => {
            addRRwebToWindow()
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
            sessionRecording['_onScriptLoaded']()
        }

        it('stamps the current hostname on every flushed $snapshot', () => {
            fakeNavigateTo('https://sub.example.com/some/path?query=1')
            startRecorder()

            _emit(createIncrementalSnapshot({ data: { source: 1 } }))
            sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()

            _emit(createIncrementalSnapshot({ data: { source: 2 } }))
            sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()

            const snapshotCalls = (posthog.capture as VitestMock).mock.calls.filter((call) => call[0] === '$snapshot')
            expect(snapshotCalls.length).toBe(2)
            snapshotCalls.forEach((call) => {
                expect(call[1].$snapshot_host).toBe('sub.example.com')
            })
        })

        it('stamps the host of the masked URL when a masking function rewrites it', () => {
            fakeNavigateTo('https://internal.example.com/secret')
            startRecorder()
            posthog.config.session_recording.maskCapturedNetworkRequestFn = (data) => ({
                ...data,
                name: 'https://masked.example.net/',
            })

            _emit(createIncrementalSnapshot({ data: { source: 1 } }))
            sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()

            expect(posthog.capture).toHaveBeenCalledWith(
                '$snapshot',
                expect.objectContaining({ $snapshot_host: 'masked.example.net' }),
                expect.anything()
            )
        })

        it('omits the property when masking removes the URL', () => {
            fakeNavigateTo('https://internal.example.com/secret')
            startRecorder()
            posthog.config.session_recording.maskCapturedNetworkRequestFn = () => null

            _emit(createIncrementalSnapshot({ data: { source: 1 } }))
            sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()

            expect(posthog.capture).toHaveBeenCalledWith(
                '$snapshot',
                expect.not.objectContaining({ $snapshot_host: expect.anything() }),
                expect.anything()
            )
        })

        it('omits the property when the masked URL does not parse', () => {
            fakeNavigateTo('https://internal.example.com/secret')
            startRecorder()
            posthog.config.session_recording.maskCapturedNetworkRequestFn = (data) => ({
                ...data,
                name: 'not a url',
            })

            _emit(createIncrementalSnapshot({ data: { source: 1 } }))
            sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()

            expect(posthog.capture).toHaveBeenCalledWith(
                '$snapshot',
                expect.not.objectContaining({ $snapshot_host: expect.anything() }),
                expect.anything()
            )
        })
    })

    describe('stale config reads while stopped', () => {
        it.each(['status', 'sdkDebugProperties'] as const)(
            'preserves config and refreshes before restarting after a %s read',
            (read) => {
                addRRwebToWindow()
                sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
                expect(sessionRecording.started).toBe(true)
                sessionRecording.stopRecording()
                expect(sessionRecording.started).toBe(false)

                const staleConfig = {
                    enabled: true,
                    endpoint: '/s/',
                    cache_timestamp: Date.now() - RECORDING_REMOTE_CONFIG_TTL_MS - 1,
                }
                posthog.persistence?.register({ [SESSION_RECORDING_REMOTE_CONFIG]: staleConfig })
                mockRemoteConfigLoad.mockClear()

                void sessionRecording[read]

                expect(posthog.get_property(SESSION_RECORDING_REMOTE_CONFIG)).toEqual(staleConfig)
                sessionRecording.startIfEnabledOrStop()
                sessionRecording.startIfEnabledOrStop()
                expect(mockRemoteConfigLoad).toHaveBeenCalledTimes(1)
                expect(sessionRecording.started).toBe(false)

                sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
                expect(sessionRecording.started).toBe(true)
            }
        )
    })

    describe('wait for fresh config before starting', () => {
        beforeEach(() => {
            addRRwebToWindow()
        })

        it('starts recording from fresh persisted config without waiting for remote config', () => {
            posthog.persistence?.register({
                [SESSION_RECORDING_REMOTE_CONFIG]: {
                    enabled: true,
                    endpoint: '/s/',
                    cache_timestamp: Date.now(),
                },
            })

            sessionRecording.startIfEnabledOrStop()
            expect(sessionRecording.started).toBe(true)
        })

        it('does not start recording from stale persisted config', () => {
            const CONFIG_TTL = RECORDING_REMOTE_CONFIG_TTL_MS

            posthog.persistence?.register({
                [SESSION_RECORDING_REMOTE_CONFIG]: {
                    enabled: true,
                    endpoint: '/s/',
                    cache_timestamp: Date.now() - CONFIG_TTL - 1000,
                },
            })

            sessionRecording.startIfEnabledOrStop()
            expect(sessionRecording.started).toBe(false)
        })

        it('does not request fresh config more than once when restarting with stale config', () => {
            // Tests the _hasRequestedConfigRefresh guard in the stop/restart scenario
            // When recording stops and restarts later with stale config, should only request once
            // even if startIfEnabledOrStop is called multiple times before config arrives

            const CONFIG_TTL = RECORDING_REMOTE_CONFIG_TTL_MS

            // First, start recording normally with fresh config
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )
            expect(sessionRecording.started).toBe(true)

            // Stop recording (simulates stop trigger)
            sessionRecording.stopRecording()
            expect(sessionRecording.started).toBe(false)

            // Simulate time passing - config becomes stale
            posthog.persistence?.register({
                [SESSION_RECORDING_REMOTE_CONFIG]: {
                    enabled: true,
                    endpoint: '/s/',
                    cache_timestamp: Date.now() - CONFIG_TTL - 1000,
                },
            })

            // Clear any previous calls
            mockRemoteConfigLoad.mockClear()

            // Try to start again - config is stale, should request refresh
            sessionRecording.startIfEnabledOrStop()
            expect(mockRemoteConfigLoad).toHaveBeenCalledTimes(1)

            // Try to start again before config arrives - should NOT request again
            sessionRecording.startIfEnabledOrStop()
            expect(mockRemoteConfigLoad).toHaveBeenCalledTimes(1) // Still 1, not 2
        })

        it('recording starts when fresh config arrives after stop/restart with stale config', () => {
            // Tests the deferred start flow in stop/restart scenario
            // Recording stops → config becomes stale → start requested → waits for fresh config → starts

            const CONFIG_TTL = RECORDING_REMOTE_CONFIG_TTL_MS

            // First, start recording normally with fresh config
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )
            expect(sessionRecording.started).toBe(true)

            // Stop recording (simulates stop trigger)
            sessionRecording.stopRecording()
            expect(sessionRecording.started).toBe(false)

            // Simulate time passing - config becomes stale
            posthog.persistence?.register({
                [SESSION_RECORDING_REMOTE_CONFIG]: {
                    enabled: true,
                    endpoint: '/s/',
                    cache_timestamp: Date.now() - CONFIG_TTL - 1000,
                },
            })

            // Try to start again with stale config - should NOT start yet
            sessionRecording.startIfEnabledOrStop()
            expect(sessionRecording.started).toBe(false)

            // Fresh config arrives
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                    },
                })
            )

            // Now recording should start
            expect(sessionRecording.started).toBe(true)
        })
    })

    describe('trigger activation re-entry guard', () => {
        it('defers reentrant URL activation until the event activation completes', () => {
            fakeNavigateTo('https://test.com/unmatched')
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        eventTriggers: ['test_event'],
                        urlTriggers: [{ url: 'https://has-to-be-present-or-invalid.com', matching: 'regex' }],
                        triggerMatchType: 'all',
                    },
                })
            )
            expect(sessionRecording.status).toBe('buffering')
            _emit(createIncrementalSnapshot({ data: { source: 1 } }))
            const lazy = sessionRecording['_lazyLoadedSessionRecording']
            const nestedUrlDecisions: unknown[] = []
            let emissions = 0
            _addCustomEvent.mockImplementation((tag: string, payload: any) => {
                if (++emissions > 20) throw new Error('bounded recursion sentinel')
                if (tag === '$recording_started' && payload.reason === 'event_trigger_matched') {
                    fakeNavigateTo('https://has-to-be-present-or-invalid.com/first')
                    _emit(createCustomSnapshot({}, payload, tag))
                    nestedUrlDecisions.push(posthog.get_property(SESSION_RECORDING_URL_TRIGGER_ACTIVATED_SESSION))
                } else {
                    _emit(createCustomSnapshot({}, payload, tag))
                }
            })
            try {
                simpleEventEmitter.emit('eventCaptured', { event: 'test_event' })
                expect(nestedUrlDecisions).toEqual([undefined])
                expect(lazy['_isActivatingTrigger']).toBe(false)
                expect(sessionRecording.status).toBe('buffering')
                fakeNavigateTo('https://has-to-be-present-or-invalid.com/second')
                _emit(createIncrementalSnapshot({ data: { source: 1 } }))
                expect(posthog.get_property(SESSION_RECORDING_URL_TRIGGER_ACTIVATED_SESSION)).toBe(sessionId)
                expect(sessionRecording.status).toBe('active')
                lazy['_flushBuffer']()
                expect(posthog.capture).toHaveBeenCalledWith(
                    '$snapshot',
                    expect.objectContaining({ $session_id: sessionId }),
                    expect.anything()
                )
                expect(emissions).toBeLessThanOrEqual(20)
            } finally {
                _addCustomEvent.mockReset()
            }
        })

        it('allows trigger activation to complete successfully with re-entry guard', () => {
            // Verify that the re-entry guard doesn't break normal trigger activation

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        eventTriggers: ['button_clicked'],
                    },
                })
            )

            expect(sessionRecording.status).toBe('buffering')

            // Add some events to buffer
            _emit(createIncrementalSnapshot({ data: { source: 1 } }))
            _emit(createIncrementalSnapshot({ data: { source: 2 } }))

            // Trigger activation
            simpleEventEmitter.emit('eventCaptured', { event: 'button_clicked' })

            // Verify trigger activated successfully
            expect(sessionRecording.status).toBe('active')
            expect(posthog.capture).toHaveBeenCalled()
        })
    })

    describe('V2 Trigger Groups Integration', () => {
        it('describes pending conditions within trigger groups', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        version: 2,
                        triggerGroups: [
                            {
                                id: 'error-group',
                                name: 'Error Tracking',
                                sampleRate: 1.0,
                                conditions: {
                                    matchType: 'any',
                                    events: [{ name: '$exception' }],
                                },
                            },
                        ],
                    },
                })
            )

            expect(sessionRecording.status).toBe('buffering')
            expect(sessionRecording['_lazyLoadedSessionRecording']['_describePendingTriggerConditions']()).toEqual([
                'trigger group "Error Tracking": event condition not matched',
            ])
        })

        it('uses the active snapshot interval immediately after a trigger group matches', () => {
            vi.useFakeTimers()
            try {
                posthog.config.session_recording!.full_snapshot_interval_millis = 30_000
                sessionRecording.onRemoteConfig(
                    makeFlagsResponse({
                        sessionRecording: {
                            endpoint: '/s/',
                            version: 2,
                            triggerGroups: [
                                {
                                    id: 'error-group',
                                    name: 'Error Tracking',
                                    sampleRate: 1.0,
                                    conditions: {
                                        matchType: 'any',
                                        events: [{ name: '$exception' }],
                                    },
                                },
                            ],
                        },
                    })
                )

                const takeFullSnapshot = vi.spyOn(
                    sessionRecording['_lazyLoadedSessionRecording'] as any,
                    '_tryTakeFullSnapshot'
                )

                simpleEventEmitter.emit('eventCaptured', { event: '$exception' })
                expect(sessionRecording.status).toBe('sampled')

                vi.advanceTimersByTime(30_000)
                expect(takeFullSnapshot).toHaveBeenCalledTimes(1)
            } finally {
                vi.useRealTimers()
            }
        })

        it('registers session properties when trigger group matches and is sampled', () => {
            const registerSpy = vi.spyOn(posthog, 'register_for_session')

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        version: 2,
                        triggerGroups: [
                            {
                                id: 'error-group',
                                name: 'Error Tracking',
                                sampleRate: 1.0,
                                conditions: {
                                    matchType: 'any',
                                    events: [{ name: '$exception' }],
                                },
                            },
                        ],
                    },
                })
            )

            expect(sessionRecording.status).toBe('buffering')

            // Trigger the event
            simpleEventEmitter.emit('eventCaptured', { event: '$exception' })

            // Should transition to sampled
            expect(sessionRecording.status).toBe('sampled')

            // Verify session properties were registered
            expect(registerSpy).toHaveBeenCalledWith(
                expect.objectContaining({
                    $sdk_debug_replay_matched_recording_trigger_groups: expect.arrayContaining([
                        expect.objectContaining({
                            id: 'error-group',
                            name: 'Error Tracking',
                            matched: true,
                            sampled: true,
                        }),
                    ]),
                })
            )
        })

        it('respects URL blocklist even when trigger group matches', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        version: 2,
                        triggerGroups: [
                            {
                                id: 'all-events',
                                name: 'All Events',
                                sampleRate: 1.0,
                                conditions: {
                                    matchType: 'any',
                                    events: [{ name: '$pageview' }],
                                },
                            },
                        ],
                        urlBlocklist: [
                            {
                                matching: 'regex',
                                url: '/admin',
                            },
                        ],
                    },
                })
            )

            expect(sessionRecording.status).toBe('buffering')

            // Navigate to blocked URL
            fakeNavigateTo('https://test.com/admin')
            _emit(createIncrementalSnapshot({ data: { source: 1 } }))

            // Trigger event on blocked URL
            simpleEventEmitter.emit('eventCaptured', { event: '$pageview' })

            // Should be PAUSED, not SAMPLED (blocklist takes priority)
            expect(sessionRecording.status).toBe('paused')
        })

        it('tracks multiple trigger groups with union behavior', () => {
            const registerSpy = vi.spyOn(posthog, 'register_for_session')

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        version: 2,
                        triggerGroups: [
                            {
                                id: 'errors',
                                name: 'Error Tracking',
                                sampleRate: 1.0,
                                conditions: {
                                    matchType: 'any',
                                    events: [{ name: '$exception' }],
                                },
                            },
                            {
                                id: 'pageviews',
                                name: 'Pageview Tracking',
                                sampleRate: 1.0,
                                conditions: {
                                    matchType: 'any',
                                    events: [{ name: '$pageview' }],
                                },
                            },
                        ],
                    },
                })
            )

            // Trigger both groups
            simpleEventEmitter.emit('eventCaptured', { event: '$exception' })
            expect(sessionRecording.status).toBe('sampled')
            simpleEventEmitter.emit('eventCaptured', { event: '$pageview' })

            expect(sessionRecording.status).toBe('sampled')

            // Should track both groups
            expect(registerSpy).toHaveBeenCalledWith(
                expect.objectContaining({
                    $sdk_debug_replay_matched_recording_trigger_groups: expect.arrayContaining([
                        expect.objectContaining({ id: 'errors', sampled: true }),
                        expect.objectContaining({ id: 'pageviews', sampled: true }),
                    ]),
                })
            )

            // Find the call with the trigger groups property
            const callsWithProperty = registerSpy.mock.calls.filter(
                (call) => call[0].$sdk_debug_replay_matched_recording_trigger_groups
            )
            expect(callsWithProperty.length).toBeGreaterThan(0)
            const groups =
                callsWithProperty[callsWithProperty.length - 1][0].$sdk_debug_replay_matched_recording_trigger_groups
            expect(groups).toHaveLength(2)
        })

        it('triggers immediately when trigger group has empty conditions', () => {
            const registerSpy = vi.spyOn(posthog, 'register_for_session')

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        version: 2,
                        triggerGroups: [
                            {
                                id: 'all-sessions',
                                name: 'All Sessions',
                                sampleRate: 1.0,
                                minDurationMs: 0,
                                conditions: {
                                    matchType: 'any',
                                    // Empty conditions - no events, urls, or flags
                                },
                            },
                        ],
                    },
                })
            )

            // Should immediately trigger without needing any events
            // Status should be sampled (not buffering)
            expect(sessionRecording.status).toBe('sampled')

            // Verify session properties were registered
            expect(registerSpy).toHaveBeenCalledWith(
                expect.objectContaining({
                    $sdk_debug_replay_matched_recording_trigger_groups: expect.arrayContaining([
                        expect.objectContaining({
                            id: 'all-sessions',
                            name: 'All Sessions',
                            matched: true,
                            sampled: true,
                        }),
                    ]),
                })
            )
        })

        it('does not reuse a sampled-in trigger group decision when sampleRate is lowered to 0', () => {
            const group = {
                id: 'all-sessions',
                name: 'All Sessions',
                conditions: {
                    matchType: 'any' as const,
                },
            }

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        version: 2,
                        triggerGroups: [{ ...group, sampleRate: 1.0 }],
                    },
                })
            )

            expect(sessionRecording.status).toBe('sampled')
            expect(posthog.get_property(SESSION_RECORDING_TRIGGER_V2_GROUP_SAMPLING_PREFIX + group.id)).toEqual({
                sessionId,
                sampleRate: 1,
                sampled: true,
            })

            sessionRecording.stopRecording()
            ;(posthog.capture as VitestMock).mockClear()
            sessionRecording = new SessionRecording(posthog)

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        version: 2,
                        triggerGroups: [{ ...group, sampleRate: 0.0 }],
                    },
                })
            )

            expect(sessionRecording.status).toBe('disabled')
            expect(posthog.get_property(SESSION_RECORDING_TRIGGER_V2_GROUP_SAMPLING_PREFIX + group.id)).toEqual({
                sessionId,
                sampleRate: 0,
                sampled: false,
            })
            expect(posthog.capture).not.toHaveBeenCalled()
        })

        it.each([
            {
                name: 'missing sampleRate',
                storedDecision: { sampled: true },
            },
            {
                name: 'non-numeric sampleRate',
                storedDecision: { sampleRate: '1.0', sampled: true },
            },
        ])('does not reuse a trigger group decision with $name', ({ storedDecision }) => {
            const group = {
                id: 'all-sessions',
                name: 'All Sessions',
                conditions: {
                    matchType: 'any' as const,
                },
            }

            posthog.persistence?.register({
                [SESSION_RECORDING_TRIGGER_V2_GROUP_SAMPLING_PREFIX + group.id]: { ...storedDecision, sessionId },
            })

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        version: 2,
                        triggerGroups: [{ ...group, sampleRate: 0.0 }],
                    },
                })
            )

            expect(sessionRecording.status).toBe('disabled')
            expect(posthog.get_property(SESSION_RECORDING_TRIGGER_V2_GROUP_SAMPLING_PREFIX + group.id)).toEqual({
                sessionId,
                sampleRate: 0,
                sampled: false,
            })
        })

        it('does not reuse a legacy sampled-out trigger group decision when sampleRate is raised to 1', () => {
            const group = {
                id: 'all-sessions',
                name: 'All Sessions',
                conditions: {
                    matchType: 'any' as const,
                },
            }

            posthog.persistence?.register({
                [SESSION_RECORDING_TRIGGER_V2_GROUP_SAMPLING_PREFIX + group.id]: false,
            })

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        version: 2,
                        triggerGroups: [{ ...group, sampleRate: 1.0 }],
                    },
                })
            )

            expect(sessionRecording.status).toBe('sampled')
            expect(posthog.get_property(SESSION_RECORDING_TRIGGER_V2_GROUP_SAMPLING_PREFIX + group.id)).toEqual({
                sessionId,
                sampleRate: 1,
                sampled: true,
            })
        })

        it('respects sampleRate < 1.0 and samples out when triggered', () => {
            const registerSpy = vi.spyOn(posthog, 'register_for_session')

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        version: 2,
                        triggerGroups: [
                            {
                                id: 'low-sample-group',
                                name: 'Low Sample Rate',
                                sampleRate: 0.0, // Always samples out
                                conditions: {
                                    matchType: 'any',
                                    events: [{ name: 'test_event' }],
                                },
                            },
                        ],
                    },
                })
            )

            expect(sessionRecording.status).toBe('buffering')

            // Trigger the event
            simpleEventEmitter.emit('eventCaptured', { event: 'test_event' })

            // Should be DISABLED (matched but sampled out = don't record)
            expect(sessionRecording.status).toBe('disabled')

            // Verify session properties show matched: true, sampled: false (for debugging)
            expect(registerSpy).toHaveBeenCalledWith(
                expect.objectContaining({
                    $sdk_debug_replay_matched_recording_trigger_groups: expect.arrayContaining([
                        expect.objectContaining({
                            id: 'low-sample-group',
                            name: 'Low Sample Rate',
                            matched: true,
                            sampled: false,
                        }),
                    ]),
                })
            )
        })

        it('matchType all requires ALL conditions to match before triggering', () => {
            const registerSpy = vi.spyOn(posthog, 'register_for_session')

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        version: 2,
                        triggerGroups: [
                            {
                                id: 'checkout-errors',
                                name: 'Checkout Errors',
                                sampleRate: 1.0,
                                conditions: {
                                    matchType: 'all',
                                    events: [{ name: 'error' }],
                                    urls: [{ url: '/checkout', matching: 'regex' }],
                                },
                            },
                        ],
                    },
                })
            )

            expect(sessionRecording.status).toBe('buffering')

            // Navigate to matching URL first
            fakeNavigateTo('https://test.com/checkout')
            _emit(createIncrementalSnapshot({ data: { source: 1 } }))

            // URL matches but no event yet - should still be buffering
            expect(sessionRecording.status).toBe('buffering')

            // Fire event on matching URL (both conditions now met)
            simpleEventEmitter.emit('eventCaptured', { event: 'error' })

            // Now should be sampled (ALL conditions met)
            expect(sessionRecording.status).toBe('sampled')

            // Verify session properties
            expect(registerSpy).toHaveBeenCalledWith(
                expect.objectContaining({
                    $sdk_debug_replay_matched_recording_trigger_groups: expect.arrayContaining([
                        expect.objectContaining({
                            id: 'checkout-errors',
                            name: 'Checkout Errors',
                            matched: true,
                            sampled: true,
                        }),
                    ]),
                })
            )
        })

        it('respects minDurationMs and delays full recording until duration passes', () => {
            const registerSpy = vi.spyOn(posthog, 'register_for_session')

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        version: 2,
                        triggerGroups: [
                            {
                                id: 'long-session-group',
                                name: 'Long Sessions',
                                sampleRate: 1.0,
                                minDurationMs: 1500,
                                conditions: {
                                    matchType: 'any',
                                    events: [{ name: 'test_event' }],
                                },
                            },
                        ],
                    },
                })
            )

            expect(sessionRecording.status).toBe('buffering')

            // Trigger the event
            simpleEventEmitter.emit('eventCaptured', { event: 'test_event' })

            // Should be sampled (matched and sampled - status doesn't depend on minDuration)
            expect(sessionRecording.status).toBe('sampled')

            // Verify session properties show matched and sampled
            expect(registerSpy).toHaveBeenCalledWith(
                expect.objectContaining({
                    $sdk_debug_replay_matched_recording_trigger_groups: expect.arrayContaining([
                        expect.objectContaining({
                            id: 'long-session-group',
                            name: 'Long Sessions',
                            matched: true,
                            sampled: true,
                        }),
                    ]),
                })
            )

            ;(posthog.capture as Mock).mockClear()
            // Send events with timestamp below minimum duration
            const { sessionStartTimestamp } = sessionManager.checkAndGetSessionAndWindowId(true)
            _emit(createIncrementalSnapshot({ data: { source: 1 }, timestamp: sessionStartTimestamp + 100 }))

            // Still below minimum - buffer shouldn't flush yet
            expect(sessionRecording['_lazyLoadedSessionRecording']['_sessionDuration']).toBe(100)
            expect(sessionRecording['_lazyLoadedSessionRecording']['_isBelowMinimumDuration']()).toBe(true)
            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data).toHaveLength(1)
            sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()
            expect(posthog.capture).not.toHaveBeenCalled()
            // Status remains 'sampled' - minDuration doesn't affect status, only buffer flushing

            // Emit event that passes minimum duration
            _emit(createIncrementalSnapshot({ data: { source: 1 }, timestamp: sessionStartTimestamp + 1600 }))

            // Now duration is past minimum, should transition to sampled
            expect(sessionRecording['_lazyLoadedSessionRecording']['_sessionDuration']).toBe(1600)
            expect(sessionRecording['_lazyLoadedSessionRecording']['_isBelowMinimumDuration']()).toBe(false)
            sessionRecording['_lazyLoadedSessionRecording']['_flushBuffer']()
            expect(posthog.capture).toHaveBeenCalledWith(
                '$snapshot',
                expect.objectContaining({
                    $snapshot_data: [
                        createIncrementalSnapshot({ data: { source: 1 }, timestamp: sessionStartTimestamp + 100 }),
                        createIncrementalSnapshot({ data: { source: 1 }, timestamp: sessionStartTimestamp + 1600 }),
                    ],
                }),
                expect.anything()
            )
        })

        it('blocks event trigger activation when per-event property filters fail', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        version: 2,
                        triggerGroups: [
                            {
                                id: 'high-value-errors',
                                name: 'High Value Errors',
                                sampleRate: 1.0,
                                conditions: {
                                    matchType: 'any',
                                    events: [
                                        {
                                            name: 'purchase_error',
                                            properties: [
                                                { key: 'amount', type: 'event', operator: 'gt', value: '100' },
                                            ],
                                        },
                                    ],
                                },
                            },
                        ],
                    },
                })
            )

            expect(sessionRecording.status).toBe('buffering')

            // Event name matches but property filter fails
            simpleEventEmitter.emit('eventCaptured', { event: 'purchase_error', properties: { amount: 50 } })
            expect(sessionRecording.status).toBe('buffering')

            // Event name matches and property filter passes
            simpleEventEmitter.emit('eventCaptured', { event: 'purchase_error', properties: { amount: 200 } })
            expect(sessionRecording.status).toBe('sampled')
        })

        it('treats multiple same-name event entries as a disjunction of property filters', () => {
            // Regression: A group may list the same event name twice with different property
            // filters to express OR between clauses (e.g. "purchase amount > 100" OR
            // "purchase by a VIP"). An earlier .find()-based implementation only ever
            // evaluated the first clause, making subsequent same-name entries unreachable.
            posthog.persistence?.register({ $stored_person_properties: { tier: 'vip' } })

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        version: 2,
                        triggerGroups: [
                            {
                                id: 'high-value-or-vip',
                                name: 'High Value Or VIP Purchases',
                                sampleRate: 1.0,
                                conditions: {
                                    matchType: 'any',
                                    events: [
                                        {
                                            name: 'purchase',
                                            properties: [
                                                { key: 'amount', type: 'event', operator: 'gt', value: '100' },
                                            ],
                                        },
                                        {
                                            name: 'purchase',
                                            properties: [
                                                { key: 'tier', type: 'person', operator: 'exact', value: 'vip' },
                                            ],
                                        },
                                    ],
                                },
                            },
                        ],
                    },
                })
            )

            expect(sessionRecording.status).toBe('buffering')

            // First clause (amount > 100) fails, but second clause (tier = vip) matches.
            // With .find() the first entry would be chosen and the group would never activate.
            simpleEventEmitter.emit('eventCaptured', { event: 'purchase', properties: { amount: 50 } })
            expect(sessionRecording.status).toBe('sampled')
        })

        it('does not activate when all same-name event clauses fail', () => {
            // Companion regression: when no same-name clause passes, activation is still blocked.
            posthog.persistence?.register({ $stored_person_properties: { tier: 'free' } })

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        version: 2,
                        triggerGroups: [
                            {
                                id: 'high-value-or-vip',
                                name: 'High Value Or VIP Purchases',
                                sampleRate: 1.0,
                                conditions: {
                                    matchType: 'any',
                                    events: [
                                        {
                                            name: 'purchase',
                                            properties: [
                                                { key: 'amount', type: 'event', operator: 'gt', value: '100' },
                                            ],
                                        },
                                        {
                                            name: 'purchase',
                                            properties: [
                                                { key: 'tier', type: 'person', operator: 'exact', value: 'vip' },
                                            ],
                                        },
                                    ],
                                },
                            },
                        ],
                    },
                })
            )

            expect(sessionRecording.status).toBe('buffering')

            // Neither clause matches: amount is 50 (< 100) and tier is free (not vip).
            simpleEventEmitter.emit('eventCaptured', { event: 'purchase', properties: { amount: 50 } })
            expect(sessionRecording.status).toBe('buffering')

            // A later event that matches the second clause should still activate.
            posthog.persistence?.register({ $stored_person_properties: { tier: 'vip' } })
            simpleEventEmitter.emit('eventCaptured', { event: 'purchase', properties: { amount: 50 } })
            expect(sessionRecording.status).toBe('sampled')
        })

        it('blocks trigger activation when group-level property filters fail', () => {
            // Set person properties
            posthog.persistence?.register({ $stored_person_properties: { country: 'DE' } })

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        version: 2,
                        triggerGroups: [
                            {
                                id: 'us-only',
                                name: 'US Only',
                                sampleRate: 1.0,
                                conditions: {
                                    matchType: 'any',
                                    events: [{ name: '$exception' }],
                                    properties: [{ key: 'country', type: 'person', operator: 'exact', value: 'US' }],
                                },
                            },
                        ],
                    },
                })
            )

            expect(sessionRecording.status).toBe('buffering')

            // Event name matches but group-level person property fails (country is DE, not US)
            simpleEventEmitter.emit('eventCaptured', { event: '$exception' })
            expect(sessionRecording.status).toBe('buffering')

            // Update person properties to US
            posthog.persistence?.register({ $stored_person_properties: { country: 'US' } })

            // Now it should match
            simpleEventEmitter.emit('eventCaptured', { event: '$exception' })
            expect(sessionRecording.status).toBe('sampled')
        })

        it('checks both group-level and per-event properties (both must pass)', () => {
            posthog.persistence?.register({ $stored_person_properties: { country: 'US' } })

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        version: 2,
                        triggerGroups: [
                            {
                                id: 'us-high-value',
                                name: 'US High Value',
                                sampleRate: 1.0,
                                conditions: {
                                    matchType: 'any',
                                    events: [
                                        {
                                            name: 'purchase',
                                            properties: [
                                                { key: 'amount', type: 'event', operator: 'gt', value: '100' },
                                            ],
                                        },
                                    ],
                                    properties: [{ key: 'country', type: 'person', operator: 'exact', value: 'US' }],
                                },
                            },
                        ],
                    },
                })
            )

            expect(sessionRecording.status).toBe('buffering')

            // Group passes (US) but per-event fails (amount 50)
            simpleEventEmitter.emit('eventCaptured', { event: 'purchase', properties: { amount: 50 } })
            expect(sessionRecording.status).toBe('buffering')

            // Both pass
            simpleEventEmitter.emit('eventCaptured', { event: 'purchase', properties: { amount: 200 } })
            expect(sessionRecording.status).toBe('sampled')
        })

        it('stops checking triggers after initial buffer flush (performance optimization)', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        version: 2,
                        triggerGroups: [
                            {
                                id: 'group-1',
                                name: 'Group 1',
                                sampleRate: 1.0,
                                conditions: {
                                    matchType: 'any',
                                    events: [{ name: 'trigger_event' }],
                                },
                            },
                        ],
                    },
                })
            )

            const lazyRecorder = sessionRecording['_lazyLoadedSessionRecording']
            const strategy = lazyRecorder['_strategy'] as any
            const matcher = strategy._triggerGroupMatchers[0]
            const check = vi.spyOn(matcher, 'checkEventTriggerConditions')
            // Trigger the event
            simpleEventEmitter.emit('eventCaptured', { event: 'trigger_event' })
            expect(sessionRecording.status).toBe('sampled')

            // Add some data to buffer
            _emit(createIncrementalSnapshot({ data: { source: 1 } }))

            expect(check).toHaveBeenCalledTimes(1)
            expect(lazyRecorder['_buffer'].data.length).toBeGreaterThan(0)
            lazyRecorder['_flushBuffer']()
            expect(posthog.capture).toHaveBeenCalled()
            check.mockClear()

            // Verify the optimization flag is set
            expect(lazyRecorder['_strategy']?.['_hasCompletedInitialFlush']).toBe(true)

            // Emit another event - the strategy should short-circuit and stop checking
            // The matcher must not be evaluated after that flush.
            const statusBefore = sessionRecording.status
            simpleEventEmitter.emit('eventCaptured', { event: 'another_event' })
            const statusAfter = sessionRecording.status

            // Status should remain the same (no new trigger processing)
            expect(statusAfter).toBe(statusBefore)
            expect(check).not.toHaveBeenCalled()
        })
    })

    describe('pagehide flush', () => {
        // the mutation rrweb's own pagehide listener emits when it synchronously
        // flushes the deferred stylesheet queue
        const deferredCssMutation = createIncrementalSnapshot({
            data: {
                source: 0,
                texts: [],
                attributes: [{ id: 42, attributes: { _cssText: '.deferred { color: red; }' } }],
                removes: [],
                adds: [],
            },
            timestamp: Date.now(),
        })

        const startWithPagehideEmittingRecorder = () => {
            loadScriptMock.mockImplementation((_ph, _path, callback) => {
                addRRwebToWindow()
                // mirror the real recorder: record() registers a pagehide listener that
                // synchronously emits the still-deferred stylesheet mutations. It must be
                // registered during record(), i.e. before the SDK's own pagehide listener.
                const recordMock = vi.mocked(assignableWindow.__PosthogExtensions__.rrweb.record)
                recordMock.mockImplementation(({ emit }) => {
                    _emit = emit
                    const flushDeferredCss = () => emit(deferredCssMutation)
                    // oxlint-disable-next-line posthog-js/no-add-event-listener
                    window!.addEventListener('pagehide', flushDeferredCss)
                    return () => window!.removeEventListener('pagehide', flushDeferredCss)
                })
                // the mutation throttler resolves the mutated node through the mirror
                recordMock.mirror = { getId: () => -1, getNode: () => null }
                callback()
            })
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
            releaseInteractionHold()
        }

        it('ships mutations the recorder emits on pagehide, after beforeunload already flushed the buffer', () => {
            startWithPagehideEmittingRecorder()
            _emit(createFullSnapshot())

            // beforeunload fires first on a real unload and empties the buffer
            window!.dispatchEvent(new Event('beforeunload'))
            expect(posthog.capture).toHaveBeenCalledWith(
                '$snapshot',
                expect.objectContaining({ $snapshot_data: expect.arrayContaining([createFullSnapshot()]) }),
                expect.any(Object)
            )
            ;(posthog.capture as Mock).mockClear()

            // pagehide: the recorder's listener emits into the (already flushed) buffer,
            // then the SDK's later-registered listener drains and flushes again
            window!.dispatchEvent(new Event('pagehide'))

            expect(posthog.capture).toHaveBeenCalledWith(
                '$snapshot',
                expect.objectContaining({ $snapshot_data: expect.arrayContaining([deferredCssMutation]) }),
                expect.any(Object)
            )
        })

        it('stops flushing on pagehide once recording is stopped', () => {
            startWithPagehideEmittingRecorder()
            _emit(createFullSnapshot())

            sessionRecording.stopRecording()
            ;(posthog.capture as Mock).mockClear()

            window!.dispatchEvent(new Event('pagehide'))

            expect(posthog.capture).not.toHaveBeenCalledWith('$snapshot', expect.anything(), expect.anything())
        })
    })

    describe('stop-time deferred stylesheet flush', () => {
        // the mutation rrweb's stop() emits when it synchronously flushes the
        // deferred stylesheet queue during its own teardown
        const deferredCssMutation = createIncrementalSnapshot({
            data: {
                source: 0,
                texts: [],
                attributes: [{ id: 42, attributes: { _cssText: '.deferred { color: red; }' } }],
                removes: [],
                adds: [],
            },
            timestamp: Date.now(),
        })

        function startWithStopEmittingRecorder(stopEvents = [deferredCssMutation]): void {
            loadScriptMock.mockImplementation((_ph, _path, callback) => {
                addRRwebToWindow()
                const recordMock = vi.mocked(assignableWindow.__PosthogExtensions__.rrweb.record)
                recordMock.mockImplementation(({ emit }) => {
                    _emit = emit
                    // mirror the real recorder: stopping rrweb synchronously flushes the
                    // still-deferred stylesheet mutations through the emit path
                    return () => {
                        for (const event of stopEvents) {
                            emit(event)
                        }
                    }
                })
                // the mutation throttler resolves the mutated node through the mirror
                recordMock.mirror = { getId: () => -1, getNode: () => null }
                callback()
            })
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
        }

        afterEach(() => {
            vi.useRealTimers()
        })

        it('discards deferred stylesheet mutations emitted after identity reset', () => {
            startWithStopEmittingRecorder()
            releaseInteractionHold()
            _emit(createFullSnapshot())
            const lazy = sessionRecording['_lazyLoadedSessionRecording']!
            lazy.flushBeforeIdentityReset()
            ;(posthog.capture as Mock).mockClear()

            sessionManager.resetSessionId()
            sessionIdGeneratorMock.mockReturnValue('new-user-session')
            sessionManager.checkAndGetSessionAndWindowId()

            expect(lazy.sessionId).toBe('new-user-session')
            expect(posthog.capture).not.toHaveBeenCalledWith('$snapshot', expect.anything(), expect.anything())
        })

        it('ships mutations the recorder emits while stopping, not just buffers them', () => {
            startWithStopEmittingRecorder()
            releaseInteractionHold()
            _emit(createFullSnapshot())

            sessionRecording.stopRecording()

            // the deferred CSS must reach the wire in the final flush, not die in a
            // buffer that was already flushed and cleared before rrweb stopped
            expect(posthog.capture).toHaveBeenCalledWith(
                '$snapshot',
                expect.objectContaining({ $snapshot_data: expect.arrayContaining([deferredCssMutation]) }),
                expect.any(Object)
            )
        })

        it('drops mutations the recorder emits while discarding a held epoch', () => {
            startWithStopEmittingRecorder()
            // no interaction, so the epoch is still held - the usual state when remote config
            // arrives and turns recording off
            _emit(createFullSnapshot())
            vi.useFakeTimers()

            sessionRecording['_lazyLoadedSessionRecording'].discard()

            // discard means nothing from this epoch is billable, so the mutation rrweb emits as it
            // stops must not schedule a flush that outlives teardown's timer clear
            vi.advanceTimersByTime(RECORDING_BUFFER_TIMEOUT * 2)
            expect(posthog.capture).not.toHaveBeenCalledWith('$snapshot', expect.anything(), expect.anything())
            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data).toEqual([])
        })

        it('does not upload when stop-time mutations exceed the size cap during discard', () => {
            const largeDeferredCssMutation = createIncrementalSnapshot({
                data: {
                    source: 0,
                    texts: [],
                    attributes: [
                        {
                            id: 42,
                            attributes: { _cssText: `/*${'x'.repeat(RECORDING_MAX_EVENT_SIZE * 0.6)}*/` },
                        },
                    ],
                    removes: [],
                    adds: [],
                },
                timestamp: Date.now(),
            })
            startWithStopEmittingRecorder([largeDeferredCssMutation, largeDeferredCssMutation])
            releaseInteractionHold()
            ;(posthog.capture as Mock).mockClear()

            sessionRecording['_lazyLoadedSessionRecording'].discard()

            expect(posthog.capture).not.toHaveBeenCalledWith('$snapshot', expect.anything(), expect.anything())
            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data).toEqual([])
        })
    })

    describe('snapshot cost telemetry', () => {
        it('resets snapshot cost state after the old recorder stops on rotation, before the new one starts', () => {
            const rrwebStop = vi.fn()
            loadScriptMock.mockImplementation((_ph, _path, callback) => {
                addRRwebToWindow()
                const mock = assignableWindow.__PosthogExtensions__.rrweb.record as VitestMock
                mock.mockImplementation(({ emit }) => {
                    _emit = emit
                    // the real stop records its teardown flush of deferred stylesheets
                    // into the global cost state, so it must run before the reset
                    return rrwebStop
                })
                callback()
            })
            const startTimestamp = Date.now()
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))

            const recordMock = vi.mocked(assignableWindow.__PosthogExtensions__.rrweb.record)
            const resetMock = assignableWindow.__PosthogExtensions__.rrweb.resetSnapshotCostState as VitestMock
            expect(recordMock).toHaveBeenCalledTimes(1)
            resetMock.mockClear()

            // rotate the session externally, past the session timeout
            sessionIdGeneratorMock.mockImplementation(() => 'cost-rotated-session-id')
            const rotationTimestamp = sessionManager['_sessionTimeoutMs'] + startTimestamp + 1000
            vi.useFakeTimers().setSystemTime(new Date(rotationTimestamp))
            sessionManager.checkAndGetSessionAndWindowId(false, rotationTimestamp)

            expect(recordMock).toHaveBeenCalledTimes(2)
            expect(rrwebStop).toHaveBeenCalledTimes(1)
            expect(resetMock).toHaveBeenCalledTimes(1)
            // the old recorder's teardown-flush work belongs to the old session:
            // stop first, then reset, then start the new recorder
            expect(rrwebStop.mock.invocationCallOrder[0]).toBeLessThan(resetMock.mock.invocationCallOrder[0])
            expect(resetMock.mock.invocationCallOrder[0]).toBeLessThan(recordMock.mock.invocationCallOrder[1])
        })

        describe('when snapshot cost tracking throws', () => {
            let logSpy: VitestSpyInstance
            let warnSpy: VitestSpyInstance
            let errorSpy: VitestSpyInstance

            beforeEach(() => {
                // the logger only emits to the console when debug mode is enabled
                assignableWindow.POSTHOG_DEBUG = true
                logSpy = vi.spyOn(window!.console, 'log').mockImplementation(() => {})
                warnSpy = vi.spyOn(window!.console, 'warn').mockImplementation(() => {})
                errorSpy = vi.spyOn(window!.console, 'error').mockImplementation(() => {})
            })

            afterEach(() => {
                logSpy.mockRestore()
                warnSpy.mockRestore()
                errorSpy.mockRestore()
                assignableWindow.POSTHOG_DEBUG = undefined
            })

            // the logger prepends a prefix arg, so the human-readable message is the second call arg
            const costTrackingErrors = () =>
                errorSpy.mock.calls.filter(
                    (call) => typeof call[1] === 'string' && call[1].includes('could not track full snapshot cost')
                )

            it('logs the error once per recorder and keeps recording', () => {
                sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
                releaseInteractionHold()
                ;(assignableWindow.__PosthogExtensions__.rrweb.getLastSnapshotCost as VitestMock).mockImplementation(
                    () => {
                        throw new Error('telemetry bug')
                    }
                )

                _emit(createFullSnapshot())
                _emit(createFullSnapshot())

                // visible, but only once, so the FullSnapshot hot path cannot spam
                expect(costTrackingErrors()).toHaveLength(1)
                // recording survives the telemetry failure
                expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer'].data).toHaveLength(2)
            })
        })
    })

    describe('when capturing one snapshot chunk throws', () => {
        let logSpy: VitestSpyInstance
        let warnSpy: VitestSpyInstance

        beforeEach(() => {
            assignableWindow.POSTHOG_DEBUG = true
            logSpy = vi.spyOn(window!.console, 'log').mockImplementation(() => {})
            warnSpy = vi.spyOn(window!.console, 'warn').mockImplementation(() => {})
        })

        afterEach(() => {
            logSpy.mockRestore()
            warnSpy.mockRestore()
            assignableWindow.POSTHOG_DEBUG = undefined
        })

        it('warns and ships the chunks after it', () => {
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
            releaseInteractionHold()

            _emit(createIncrementalSnapshot({ data: { source: 1, payload: 'first' } }))
            _emit(createIncrementalSnapshot({ data: { source: 1, payload: 'second' } }))

            const lazy = sessionRecording['_lazyLoadedSessionRecording']
            // over the split limit, so the flush ships one chunk per buffered event
            lazy['_buffer'].size = SEVEN_MEGABYTES

            let snapshotCaptures = 0
            ;(posthog.capture as Mock).mockImplementation((eventName: string) => {
                if (eventName === '$snapshot' && ++snapshotCaptures === 1) {
                    throw new RangeError('invalid field value')
                }
            })

            expect(() => lazy['_flushBuffer']()).not.toThrow()
            expect(snapshotCaptures).toEqual(2)
            const chunks = (posthog.capture as Mock).mock.calls.filter(([name]) => name === '$snapshot')
            expect(
                chunks.map(([, properties]) => properties.$snapshot_data.map((event: any) => event.data.payload))
            ).toEqual([['first'], ['second']])
            expect(warnSpy).toHaveBeenCalledWith(
                expect.any(String),
                'could not capture snapshot chunk - skipping it',
                expect.any(RangeError)
            )
        })
    })

    describe('debug properties while replay is off', () => {
        const OFF_SHAPE = { $recording_status: 'disabled' }
        const sessionKeys = {
            [SDK_DEBUG_REPLAY_STALE_CONFIG]: true,
            [SDK_DEBUG_REPLAY_PENDING_TRIGGER_CONDITIONS]: ['url'],
        }
        let store: Record<string, unknown>

        const startRecording = (recordingConfig: Record<string, unknown> = {}) => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({ sessionRecording: { endpoint: '/s/', ...recordingConfig } })
            )
        }

        beforeEach(() => {
            store = { ...sessionKeys }
            ;(posthog as any).sessionPersistence = { get_property: (key: string) => store[key] }
        })

        it('reports only the disabled status after a mid-session stop and restores keys on re-enable', () => {
            startRecording()
            expect(sessionRecording.status).toBe('active')
            expect(sessionRecording.sdkDebugProperties).toMatchObject({
                ...sessionKeys,
                $sdk_debug_session_start: expect.any(Number),
            })

            posthog.config.disable_session_recording = true
            expect(sessionRecording['_lazyLoadedSessionRecording']).toBeDefined()
            expect(sessionRecording.status).toBe('disabled')
            expect(sessionRecording.sdkDebugProperties).toEqual(OFF_SHAPE)

            posthog.config.disable_session_recording = false
            expect(sessionRecording.sdkDebugProperties).toMatchObject(sessionKeys)
            expect(sessionRecording.sdkDebugProperties).toHaveProperty('$sdk_debug_session_start')
        })

        it('reports only the disabled status after stopSessionRecording-style config changes', () => {
            startRecording()
            posthog.config.disable_session_recording = true
            sessionRecording.startIfEnabledOrStop()

            expect(sessionRecording.status).toBe('disabled')
            expect(sessionRecording.sdkDebugProperties).toEqual(OFF_SHAPE)
        })

        it('reports only the disabled status when the server turns replay off mid-session', () => {
            posthog.persistence?.register({
                [SESSION_RECORDING_REMOTE_CONFIG]: { enabled: true, endpoint: '/s/', cache_timestamp: Date.now() },
            })
            sessionRecording.startIfEnabledOrStop()
            expect(sessionRecording.status).toBe('active')

            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: false }))

            expect(sessionRecording.status).toBe('disabled')
            expect(sessionRecording.sdkDebugProperties).toEqual(OFF_SHAPE)
        })

        it('restores the replay keys on the next event when the persisted remote config turns replay back on', () => {
            const persistRemoteConfig = (enabled: boolean) =>
                posthog.persistence?.register({
                    [SESSION_RECORDING_REMOTE_CONFIG]: { enabled, endpoint: '/s/', cache_timestamp: Date.now() },
                })
            persistRemoteConfig(true)
            sessionRecording.startIfEnabledOrStop()
            expect(sessionRecording.sdkDebugProperties).toMatchObject(sessionKeys)

            persistRemoteConfig(false)
            expect(sessionRecording.sdkDebugProperties).toEqual(OFF_SHAPE)

            persistRemoteConfig(true)
            expect(sessionRecording.sdkDebugProperties).toMatchObject(sessionKeys)
            expect(sessionRecording.sdkDebugProperties).toHaveProperty('$sdk_debug_replay_rrweb_error')
        })

        it('reports only the disabled status when opted out', () => {
            startRecording()
            posthog.consent.isOptedOut = () => true

            expect(sessionRecording.status).toBe('disabled')
            expect(sessionRecording.sdkDebugProperties).toEqual(OFF_SHAPE)
        })

        it('keeps the recorder keys when sampled out', () => {
            startRecording({ sampleRate: '0.00' })

            const debug = sessionRecording.sdkDebugProperties
            expect(sessionRecording.status).toBe('disabled')
            expect(debug).toMatchObject(sessionKeys)
            expect(debug).toHaveProperty('$sdk_debug_session_start')
            expect(debug).toHaveProperty('$sdk_debug_replay_rrweb_error')
        })

        it('keeps the full map while a trigger is pending', () => {
            startRecording({ urlTriggers: [{ url: 'start-on-me', matching: 'regex' }] })

            const debug = sessionRecording.sdkDebugProperties
            expect(sessionRecording.status).toBe('buffering')
            expect(debug).toMatchObject(sessionKeys)
            expect(debug).toHaveProperty('$sdk_debug_replay_internal_buffer_length')
        })

        it('keeps persisted keys while awaiting remote config', () => {
            expect(posthog.get_property(SESSION_RECORDING_REMOTE_CONFIG)).toBeUndefined()

            expect(sessionRecording.sdkDebugProperties).toMatchObject(sessionKeys)
        })
    })

    describe('session rotation coordinator invariants', () => {
        beforeEach(() => {
            addRRwebToWindow()
        })

        it.each(['mutation', 'timeout'])('keeps the newest session when a %s flush triggers a nested reset', (wake) => {
            vi.useFakeTimers()
            try {
                sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
                releaseInteractionHold()
                _emit(createFullSnapshot())
                const lazy = sessionRecording['_lazyLoadedSessionRecording']!
                const nestedReset = vi.fn(() => {
                    sessionManager.resetSessionId()
                    sessionIdGeneratorMock.mockReturnValue('nested-session')
                    sessionManager.checkAndGetSessionAndWindowId()
                })
                ;(posthog.capture as Mock).mockImplementationOnce(nestedReset)
                sessionIdGeneratorMock.mockReturnValue('outer-session')
                const starts = vi.spyOn(lazy, 'start')
                if (wake === 'mutation') {
                    vi.setSystemTime(Date.now() + 6 * 60_000)
                    _emit(
                        createIncrementalSnapshot({
                            data: { source: 0, texts: [], attributes: [], removes: [], adds: [] },
                            timestamp: Date.now(),
                        })
                    )
                } else {
                    vi.setSystemTime(Date.now() + 31 * 60_000)
                    sessionManager.checkAndGetSessionAndWindowId()
                }
                expect(starts).toHaveBeenCalledOnce()

                expect(nestedReset).toHaveBeenCalledOnce()
                expect(lazy.sessionId).toBe('nested-session')
            } finally {
                vi.useRealTimers()
            }
        })

        it('clears V2 per-group trigger persistence keys on active session rotation', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        version: 2,
                        triggerGroups: [
                            {
                                id: 'error-group',
                                name: 'Error Tracking',
                                sampleRate: 1.0,
                                conditions: { matchType: 'any', events: [{ name: '$exception' }] },
                            },
                        ],
                    },
                })
            )
            releaseInteractionHold()
            simpleEventEmitter.emit('eventCaptured', { event: '$exception' })
            const eventKey = '$posthog_sr_group_event_trigger_error-group'
            expect(posthog.get_property(eventKey)).toBe(sessionId)

            const rotatedSessionId = 'v2-rotated-session-id'
            sessionIdGeneratorMock.mockImplementation(() => rotatedSessionId)
            sessionManager.checkAndGetSessionAndWindowId(false, Date.now() + 31 * 60 * 1000)

            expect(sessionRecording['_lazyLoadedSessionRecording']?.['_sessionId']).toBe(rotatedSessionId)
            expect(posthog.get_property(eventKey)).toBeUndefined()
        })

        it('flushes a forced-in V1 sampled tail before clearing conditional persistence on rotation', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: {
                        endpoint: '/s/',
                        sampleRate: '0.00',
                    },
                })
            )
            sessionRecording.overrideSampling()
            sessionRecording.startIfEnabledOrStop()
            releaseInteractionHold()
            ;(posthog.capture as Mock).mockClear()

            const oldSessionId = sessionRecording['_lazyLoadedSessionRecording']?.['_sessionId']
            _emit(createIncrementalSnapshot({ data: { source: 2, tailMarker: 'forced-in-tail' } }))

            const rotatedSessionId = 'post-forced-in-session-id'
            sessionIdGeneratorMock.mockImplementation(() => rotatedSessionId)
            sessionManager.checkAndGetSessionAndWindowId(false, Date.now() + 31 * 60 * 1000)

            const oldSessionSnapshots = (posthog.capture as Mock).mock.calls.filter(
                ([eventName, props]) => eventName === '$snapshot' && props?.$session_id === oldSessionId
            )
            expect(oldSessionSnapshots.length).toBeGreaterThan(0)
            expect(JSON.stringify(oldSessionSnapshots)).toContain('forced-in-tail')
            // New session re-decides sampling from sampleRate: '0.00' (sampled out, not inheriting the override)
            expect(posthog.get_property(SESSION_RECORDING_IS_SAMPLED)).toBe('x' + rotatedSessionId)
            expect(sessionRecording.status).toBe('disabled')
        })

        it('does not emit sessionIdle onto a stopped recorder when waking after forcedIdleReset', () => {
            vi.useFakeTimers()
            try {
                const t0 = new Date('2026-01-01T00:00:00.000Z').getTime()
                vi.setSystemTime(t0)
                sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
                _emit(createIncrementalSnapshot({ data: { source: 2 }, timestamp: t0 }))
                const firstSessionId = sessionRecording['_lazyLoadedSessionRecording']?.['_sessionId']

                const t1 = t0 + 33 * 60 * 1000
                vi.setSystemTime(t1)
                sessionManager.resetSessionId()
                sessionManager['_eventEmitter'].emit('forcedIdleReset', { idleSessionId: firstSessionId })
                expect(sessionRecording.started).toBe(false)

                _addCustomEvent.mockClear()
                sessionIdGeneratorMock.mockImplementation(() => 'post-forced-idle-session')
                windowIdGeneratorMock.mockImplementation(() => 'post-forced-idle-window')
                sessionManager.checkAndGetSessionAndWindowId(false, t1 + 1000)

                expect(_addCustomEvent).not.toHaveBeenCalledWith('sessionIdle', expect.anything())
            } finally {
                vi.useRealTimers()
            }
        })

        it('resets _isIdle before restart on a windowId-only change while idle', () => {
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
            const lazy = sessionRecording['_lazyLoadedSessionRecording']!
            lazy['_isIdle'] = true
            const currentSessionId = lazy['_sessionId']
            windowIdGeneratorMock.mockImplementation(() => 'new-window-id-only')
            lazy['_onSessionIdCallback'](currentSessionId, 'new-window-id-only', {
                activityTimeout: false,
                noSessionId: false,
                sessionPastMaximumLength: false,
            })
            expect(lazy['_isIdle']).not.toBe(true)
        })

        it('suppresses post-restart lifecycle markers when rotation restart bails out', () => {
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
            releaseInteractionHold()
            _addCustomEvent.mockClear()

            posthog.config.disable_session_recording = true
            const rotatedSessionId = 'bailout-session-id'
            sessionIdGeneratorMock.mockImplementation(() => rotatedSessionId)
            sessionManager.checkAndGetSessionAndWindowId(false, Date.now() + 31 * 60 * 1000)

            expect(sessionRecording.started).toBe(false)
            expect(_addCustomEvent).not.toHaveBeenCalledWith('$session_id_change', expect.anything())
            expect(_addCustomEvent).not.toHaveBeenCalledWith('$session_starting', expect.anything())
            expect(sessionRecording['_lazyLoadedSessionRecording']?.['_sessionId']).toBe(rotatedSessionId)
        })

        it('adopts a session rotation occurring during initial rrweb.record() synchronous emits', () => {
            const rrwebRecord = assignableWindow.__PosthogExtensions__!.rrweb!.record as Mock
            const originalImpl = rrwebRecord.getMockImplementation()
            rrwebRecord.mockImplementationOnce((options: any) => {
                _emit = options.emit
                options.emit({
                    type: EventType.Meta,
                    timestamp: Date.now(),
                    data: { href: 'https://example.com', width: 1024, height: 768 },
                })
                sessionManager.resetSessionId()
                sessionIdGeneratorMock.mockImplementation(() => 'rotated-during-start')
                options.emit(createFullSnapshot({ timestamp: Date.now() + 1 }))
                return vi.fn()
            })
            try {
                sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
                expect(sessionRecording['_lazyLoadedSessionRecording']?.sessionId).toBe('rotated-during-start')
            } finally {
                if (originalImpl) {
                    rrwebRecord.mockImplementation(originalImpl)
                }
            }
        })
    })
})
