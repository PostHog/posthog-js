/// <reference lib="dom" />

import '@testing-library/jest-dom'

import { PostHogPersistence } from '../../../posthog-persistence'
import { SDK_DEBUG_RECORDING_SCRIPT_NOT_LOADED, SESSION_RECORDING_REMOTE_CONFIG } from '../../../constants'
import { SessionIdManager } from '../../../sessionid'
import { FULL_SNAPSHOT_EVENT_TYPE, META_EVENT_TYPE } from '@posthog/browser-common/replay/sessionrecording-utils'
import { PostHog } from '../../../posthog-core'
import { FlagsResponse, PostHogConfig, Property, RemoteConfig, RemoteConfigResult } from '../../../types'
import { uuidv7 } from '@posthog/browser-common/utils/uuidv7'
import { SessionRecording } from '../../../extensions/replay/session-recording'
import { window } from '@posthog/browser-common/utils/globals'
import { assignableWindow } from '../../../utils/globals'
import { RequestRouter } from '../../../utils/request-router'
import { type fullSnapshotEvent, type metaEvent } from '@posthog/browser-common/replay/rrweb-types'
import type { Mock } from 'vitest'
import { ConsentManager } from '../../../consent'
import { SimpleEventEmitter } from '@posthog/browser-common/utils/simple-event-emitter'
import { AndTriggerMatching, OrTriggerMatching } from '@posthog/browser-common/replay/trigger-matching'
import {
    LazyLoadedSessionRecording,
    RECORDING_REMOTE_CONFIG_TTL_MS,
} from '../../../extensions/replay/external/lazy-loaded-session-recorder'
import { createMockPostHog, createMockConfig } from '../../helpers/posthog-instance'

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

const createFullSnapshot = (event = {}): fullSnapshotEvent =>
    ({
        type: FULL_SNAPSHOT_EVENT_TYPE,
        data: {},
        ...event,
    }) as fullSnapshotEvent

function makeFlagsResponse(partialResponse: Partial<FlagsResponse>): RemoteConfigResult {
    return { ok: true, config: partialResponse as unknown as RemoteConfig }
}

const originalLocation = window!.location

// The recorder wraps the policy to report exceptions, so assert delegation rather than identity.
function expectInstalledPolicy(record: Mock, selectMaskingFn: Mock) {
    const installed = record.mock.lastCall![0].selectMaskingFn
    const select = document.createElement('select')
    selectMaskingFn.mockClear()
    installed(select)
    expect(selectMaskingFn).toHaveBeenCalledTimes(1)
    expect(selectMaskingFn).toHaveBeenCalledWith(select)
}

describe('SessionRecording', () => {
    const _addCustomEvent = vi.fn()
    const loadScriptMock = vi.fn()
    const registerForSessionMock = vi.fn()
    let _emit: any
    let posthog: PostHog
    let sessionRecording: SessionRecording
    let sessionId: string
    let sessionManager: SessionIdManager
    let config: PostHogConfig
    let sessionIdGeneratorMock: Mock
    let windowIdGeneratorMock: Mock
    let removePageviewCaptureHookMock: Mock
    let simpleEventEmitter: SimpleEventEmitter

    const addRRwebToWindow = () => {
        assignableWindow.__PosthogExtensions__.rrweb = {
            record: vi.fn(({ emit }) => {
                _emit = emit
                return () => {}
            }),
            version: 'fake',
        }
        assignableWindow.__PosthogExtensions__.rrweb.record.takeFullSnapshot = vi.fn(() => {
            // we pretend to be rrweb and call emit
            _emit(createFullSnapshot())
        })
        assignableWindow.__PosthogExtensions__.rrweb.record.addCustomEvent = _addCustomEvent

        assignableWindow.__PosthogExtensions__.rrwebPlugins = {
            getRecordConsolePlugin: vi.fn(),
        }
    }

    beforeEach(() => {
        removePageviewCaptureHookMock = vi.fn()
        sessionId = 'sessionId' + uuidv7()

        config = createMockConfig({
            api_host: 'https://test.com',
            disable_session_recording: false,
            enable_recording_console_log: false,
            autocapture: false, // Assert that session recording works even if `autocapture = false`
            session_recording: {
                maskAllInputs: false,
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
                return postHogPersistence?.['props'][property_key]
            },
            config: config,
            capture: vi.fn(),
            persistence: postHogPersistence,
            register: vi.fn(),
            onFeatureFlags: (): (() => void) => {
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
            register_for_session: registerForSessionMock,
            _onRemoteConfig: vi.fn(),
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

        assignableWindow.__PosthogExtensions__.initSessionRecording = () => {
            return new LazyLoadedSessionRecording(posthog)
        }
        assignableWindow.__PosthogExtensions__.initSessionRecording.supportsSelectMasking = true

        sessionRecording = new SessionRecording(posthog)
    })

    afterEach(() => {
        posthog.sessionManager?.destroy()
        if (posthog.sessionManager !== sessionManager) {
            sessionManager.destroy()
        }
        // @ts-expect-error this is a test, it's safe to write to location like this
        window!.location = originalLocation
    })

    describe('onRemoteConfig()', () => {
        beforeEach(() => {
            vi.spyOn(sessionRecording, 'startIfEnabledOrStop')
        })

        it('loads script based on script config', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/s/', scriptConfig: { script: 'experimental-recorder' } },
                })
            )
            expect(loadScriptMock).toHaveBeenCalledWith(posthog, 'experimental-recorder', expect.any(Function))
        })

        it('does not load the script when the recorder is already bundled in', () => {
            // this is what the `.full` bundles do at import time
            addRRwebToWindow()
            assignableWindow.__PosthogExtensions__.initSessionRecording = () => new LazyLoadedSessionRecording(posthog)

            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))

            expect(loadScriptMock).not.toHaveBeenCalled()
            expect(sessionRecording.started).toBe(true)
        })

        it.each([undefined, false])(
            'does not initialize an extension without select masking capability (%s)',
            (capability) => {
                addRRwebToWindow()
                assignableWindow.__PosthogExtensions__.rrweb!.record.supportsSelectMasking = capability
                config.session_recording.selectMaskingFn = () => 'masked'
                const initialize = Object.assign(
                    vi.fn(() => new LazyLoadedSessionRecording(posthog)),
                    {
                        supportsSelectMasking: true,
                    }
                )
                assignableWindow.__PosthogExtensions__.initSessionRecording = initialize

                sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))

                expect(initialize).not.toHaveBeenCalled()
                expect(sessionRecording.started).toBe(false)
                expect(sessionRecording.status).toBe('disabled')
            }
        )

        it.each([undefined, false])(
            'does not initialize an unsupported driver with a supporting rrweb recorder (%s)',
            (capability) => {
                addRRwebToWindow()
                assignableWindow.__PosthogExtensions__.rrweb!.record.supportsSelectMasking = true
                config.session_recording.selectMaskingFn = () => 'masked'
                const initialize = Object.assign(
                    vi.fn(() => new LazyLoadedSessionRecording(posthog)),
                    {
                        supportsSelectMasking: capability,
                    }
                )
                assignableWindow.__PosthogExtensions__.initSessionRecording = initialize

                sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))

                expect(initialize).not.toHaveBeenCalled()
                expect(sessionRecording.started).toBe(false)
            }
        )

        it('starts a supporting extension when select masking is configured', () => {
            addRRwebToWindow()
            assignableWindow.__PosthogExtensions__.rrweb!.record.supportsSelectMasking = true
            config.session_recording.selectMaskingFn = () => 'masked'

            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))

            expect(sessionRecording.started).toBe(true)
        })

        it.each([
            [undefined, 'masked'],
            [undefined, 'unmasked'],
            ['masked', 'unmasked'],
            ['unmasked', 'masked'],
            ['masked', 'masked'],
            ['unmasked', 'unmasked'],
        ] as const)('restarts an active recorder when its callback changes from %s to %s', (previous, policy) => {
            addRRwebToWindow()
            const record = assignableWindow.__PosthogExtensions__.rrweb!.record
            record.supportsSelectMasking = true
            if (previous) config.session_recording.selectMaskingFn = () => previous
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
            const selectMaskingFn = vi.fn(() => policy)

            config.session_recording.selectMaskingFn = selectMaskingFn
            sessionRecording.startIfEnabledOrStop()

            expect(record).toHaveBeenCalledTimes(2)
            expectInstalledPolicy(record, selectMaskingFn)
            expect(sessionRecording.started).toBe(true)
        })

        it.each([
            { replace: false, supportsPolicy: true, disable: false },
            { replace: true, supportsPolicy: true, disable: false },
            { replace: true, supportsPolicy: false, disable: false },
            { replace: false, supportsPolicy: true, disable: true },
            { replace: true, supportsPolicy: true, disable: true },
            { replace: true, supportsPolicy: false, disable: true },
        ])(
            'discards buffered public selections (replace=$replace, supportsPolicy=$supportsPolicy, disable=$disable)',
            ({ replace, supportsPolicy, disable }) => {
                addRRwebToWindow()
                assignableWindow.__PosthogExtensions__.rrweb!.record.supportsSelectMasking = supportsPolicy
                if (supportsPolicy) config.session_recording.selectMaskingFn = () => 'unmasked'
                sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
                const data = { source: 5 as const, id: 1, text: 'redacted', isChecked: false, selectedOptionIds: [2] }
                sessionRecording.onRRwebEmit({ type: 3, data, timestamp: Date.now() })

                config.disable_session_recording = disable
                if (replace) config.session_recording.selectMaskingFn = () => 'masked'
                if (replace || disable) sessionRecording.startIfEnabledOrStop()
                sessionRecording.stopRecording()

                const inputs = vi
                    .mocked(posthog.capture)
                    .mock.calls.filter(([name]) => name === '$snapshot')
                    .flatMap(([, properties]) => properties?.$snapshot_data ?? [])
                    .filter((event) => event.type === 3 && event.data.source === 5)
                expect(inputs).toEqual(
                    replace
                        ? []
                        : [expect.objectContaining({ data: expect.objectContaining({ selectedOptionIds: [2] }) })]
                )
            }
        )

        it.each([false, true])('checks a retained older driver when enabling the policy (%s)', (enablePolicy) => {
            addRRwebToWindow()
            const record = assignableWindow.__PosthogExtensions__.rrweb!.record
            const oldDriver = new LazyLoadedSessionRecording(posthog)
            Object.defineProperty(oldDriver, 'supportsSelectMasking', { value: undefined })
            oldDriver.discard = () => {
                oldDriver['_clearBuffer']()
                oldDriver['_teardown']()
            }
            assignableWindow.__PosthogExtensions__.initSessionRecording = () => oldDriver
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
            expect(sessionRecording.started).toBe(true)

            record.supportsSelectMasking = true
            assignableWindow.__PosthogExtensions__.initSessionRecording = Object.assign(
                () => new LazyLoadedSessionRecording(posthog),
                { supportsSelectMasking: true }
            )
            const key = oldDriver['_pendingBufferStorageKey']
            window!.sessionStorage.setItem(key, JSON.stringify(oldDriver['_buffer']))
            if (enablePolicy) config.session_recording.selectMaskingFn = () => 'masked'
            sessionRecording.startIfEnabledOrStop()

            const retained = window!.sessionStorage.getItem(key)
            window!.sessionStorage.removeItem(key)
            expect(retained).toEqual(enablePolicy ? null : expect.any(String))
            expect(record).toHaveBeenCalledTimes(1)
            expect(sessionRecording.started).toBe(!enablePolicy)
            sessionRecording.stopRecording()
        })

        it.each(['masked', undefined] as const)(
            'discards a stopped producer tail when its policy changes to %s',
            (next) => {
                addRRwebToWindow()
                assignableWindow.__PosthogExtensions__.rrweb!.record.supportsSelectMasking = true
                config.session_recording.selectMaskingFn = () => 'unmasked'
                sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
                const driver = sessionRecording['_lazyLoadedSessionRecording'] as LazyLoadedSessionRecording
                const data = { source: 5 as const, id: 1, text: 'redacted', isChecked: false, selectedOptionIds: [2] }
                sessionRecording.onRRwebEmit({ type: 3, timestamp: Date.now(), data })
                driver['_stopAfterCompressionQueueDrains'] = () => true
                sessionRecording.stopRecording()
                expect(driver.isStarted).toBe(false)
                expect(driver['_buffer'].data).toHaveLength(1)

                config.disable_session_recording = true
                config.session_recording.selectMaskingFn = next ? () => next : undefined
                sessionRecording.startIfEnabledOrStop()
                driver['_flushBuffer']()

                expect(vi.mocked(posthog.capture).mock.calls.filter(([name]) => name === '$snapshot')).toEqual([])
            }
        )

        it('restarts when an installed policy is removed', () => {
            addRRwebToWindow()
            const record = assignableWindow.__PosthogExtensions__.rrweb!.record
            record.supportsSelectMasking = true
            config.session_recording.selectMaskingFn = () => 'masked'
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))

            config.session_recording.selectMaskingFn = undefined
            sessionRecording.startIfEnabledOrStop()

            expect(record).toHaveBeenCalledTimes(2)
            expect(vi.mocked(record).mock.lastCall?.[0]?.selectMaskingFn).toBeUndefined()
        })

        it('keeps refreshing persisted config on rotation after a policy replacement', () => {
            let now = Date.now()
            const clock = vi.spyOn(Date, 'now').mockImplementation(() => now)
            posthog.has_opted_out_capturing = () => false
            addRRwebToWindow()
            assignableWindow.__PosthogExtensions__.rrweb!.record.supportsSelectMasking = true
            config.session_recording.selectMaskingFn = () => 'unmasked'
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
            config.session_recording.selectMaskingFn = () => 'masked'
            sessionRecording.startIfEnabledOrStop()

            now += 1000
            sessionIdGeneratorMock.mockReturnValue('policy-replacement-session')
            sessionManager.resetSessionId()
            sessionManager.checkAndGetSessionAndWindowId()

            expect(posthog.get_property(SESSION_RECORDING_REMOTE_CONFIG)?.cache_timestamp).toBe(now)
            clock.mockRestore()
        })

        it('does not restart for an unchanged policy during a config refresh', () => {
            addRRwebToWindow()
            const record = assignableWindow.__PosthogExtensions__.rrweb!.record
            record.supportsSelectMasking = true
            config.session_recording.selectMaskingFn = () => 'masked'
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))

            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))

            expect(record).toHaveBeenCalledTimes(1)
        })

        it('keeps the installed policy after stopping and restarting without another refresh restart', () => {
            addRRwebToWindow()
            const record = assignableWindow.__PosthogExtensions__.rrweb!.record
            record.supportsSelectMasking = true
            const selectMaskingFn = vi.fn(() => 'masked' as const)
            config.session_recording.selectMaskingFn = selectMaskingFn
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))

            sessionRecording.stopRecording()
            expect(sessionRecording.started).toBe(false)
            sessionRecording.startIfEnabledOrStop()
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))

            expect(sessionRecording.started).toBe(true)
            expect(record).toHaveBeenCalledTimes(2)
            expectInstalledPolicy(record, selectMaskingFn)
        })

        it('stops an unsupported active recorder when select masking is configured', () => {
            addRRwebToWindow()
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
            expect(sessionRecording.started).toBe(true)

            config.session_recording.selectMaskingFn = () => 'masked'
            sessionRecording.startIfEnabledOrStop()

            expect(sessionRecording.started).toBe(false)
        })

        it('still loads the script when only rrweb is bundled in', () => {
            // `posthog-js/dist/recorder` defines rrweb but not initSessionRecording
            addRRwebToWindow()
            assignableWindow.__PosthogExtensions__.initSessionRecording = undefined

            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))

            expect(loadScriptMock).toHaveBeenCalledWith(posthog, 'lazy-recorder', expect.any(Function))
        })

        it('flags the session when the recorder script cannot be loaded', () => {
            loadScriptMock.mockImplementation((_ph, _path, callback) => callback('blocked'))

            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))

            expect(registerForSessionMock).toHaveBeenCalledWith({
                [SDK_DEBUG_RECORDING_SCRIPT_NOT_LOADED]: true,
            })
        })

        it('does not flag the session when a stale recorder script load fails', () => {
            let finishLoading: ((error?: string) => void) | undefined
            loadScriptMock.mockImplementation((_ph, _path, callback) => {
                finishLoading = callback
            })

            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
            posthog.sessionManager = undefined
            finishLoading?.('blocked')

            expect(registerForSessionMock).not.toHaveBeenCalled()
            expect(sessionRecording.status).toBe('disabled')
        })

        it.each([
            ['consent is opted out', () => vi.spyOn(posthog.consent, 'isOptedOut').mockReturnValue(true)],
            ['the session manager is unavailable', () => (posthog.sessionManager = undefined)],
            ['the session manager is replaced', () => (posthog.sessionManager = new SessionIdManager(posthog))],
        ])('does not initialize after %s while the recorder script is loading', (_condition, disableRecording) => {
            let finishLoading: (() => void) | undefined
            loadScriptMock.mockImplementation((_ph, _path, callback) => {
                finishLoading = callback
            })
            const initSessionRecording = vi.fn(() => new LazyLoadedSessionRecording(posthog))
            assignableWindow.__PosthogExtensions__.initSessionRecording = initSessionRecording

            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
            expect(finishLoading).toBeDefined()

            disableRecording()
            addRRwebToWindow()

            expect(() => finishLoading?.()).not.toThrow()
            expect(initSessionRecording).not.toHaveBeenCalled()
            expect(sessionRecording['_lazyLoadedSessionRecording']).toBeUndefined()
            expect(sessionRecording.status).toBe('disabled')
        })

        it('uses anyMatchSessionRecordingStatus when triggerMatching is "any"', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/s/', triggerMatchType: 'any' },
                })
            )
            // Trigger matching is now internal to V1 strategy
            const strategy = sessionRecording['_lazyLoadedSessionRecording']['_strategy']
            expect(strategy?.['_triggerStatusMatcher']).toBeInstanceOf(OrTriggerMatching)
        })

        it('uses allMatchSessionRecordingStatus when triggerMatching is "all"', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/s/', triggerMatchType: 'all' },
                })
            )
            // Trigger matching is now internal to V1 strategy
            const strategy = sessionRecording['_lazyLoadedSessionRecording']['_strategy']
            expect(strategy?.['_triggerStatusMatcher']).toBeInstanceOf(AndTriggerMatching)
        })

        it('uses most restrictive when triggerMatching is not specified', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/s/' },
                })
            )
            // Trigger matching is now internal to V1 strategy
            const strategy = sessionRecording['_lazyLoadedSessionRecording']['_strategy']
            expect(strategy?.['_triggerStatusMatcher']).toBeInstanceOf(AndTriggerMatching)
        })

        it('when the first event is a meta it does not take a manual full snapshot', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/s/' },
                })
            )
            expect(loadScriptMock).toHaveBeenCalled()
            expect(sessionRecording['status']).toBe('active')
            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer']).toEqual({
                ...EMPTY_BUFFER,
                sessionId: sessionId,
                windowId: 'windowId',
            })

            const metaSnapshot = createMetaSnapshot({ data: { href: 'https://example.com' } })
            _emit(metaSnapshot)
            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer']).toEqual({
                data: [metaSnapshot],
                sizes: [48],
                sessionId: sessionId,
                size: 48,
                windowId: 'windowId',
            })
        })

        it('when the first event is a full snapshot it does not take a manual full snapshot', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/s/' },
                })
            )
            expect(loadScriptMock).toHaveBeenCalled()
            expect(sessionRecording['status']).toBe('active')
            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer']).toEqual({
                ...EMPTY_BUFFER,
                sessionId: sessionId,
                windowId: 'windowId',
            })

            const fullSnapshot = createFullSnapshot()
            _emit(fullSnapshot)
            expect(sessionRecording['_lazyLoadedSessionRecording']['_buffer']).toEqual({
                data: [fullSnapshot],
                sizes: [20],
                sessionId: sessionId,
                size: 20,
                windowId: 'windowId',
            })
        })

        it('records the config without the signed identity', () => {
            const claims = { email: { value: 'viewer@example.com', hash: 'email-claim-hash', expires_at: 1893456000 } }
            config.identity_distinct_id = 'user_123'
            config.identity_hash = 'identity-hash'
            config.identity_claims = claims

            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
            expect(sessionRecording['status']).toBe('active')

            const recorded = _addCustomEvent.mock.calls.find(([tag]) => tag === '$posthog_config')?.[1]
            expect(recorded.config.api_host).toBe('https://test.com')
            expect(recorded.config).not.toHaveProperty('identity_distinct_id')
            expect(recorded.config).not.toHaveProperty('identity_hash')
            expect(recorded.config).not.toHaveProperty('identity_claims')
            expect(posthog.config.identity_claims).toBe(claims)
        })

        it('status is disabled until config enables recording', () => {
            expect(sessionRecording['status']).toBe('disabled')

            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))
            expect(sessionRecording['status']).toBe('active')
        })

        it('sample rate is null when flags does not return it', () => {
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/s/' },
                })
            )
            expect(loadScriptMock).toHaveBeenCalled()
            expect(sessionRecording['_lazyLoadedSessionRecording']['_isSampled']).toBe(null)
        })

        it('stores true in persistence if recording is enabled from the server', () => {
            posthog.persistence?.register({ [SESSION_RECORDING_REMOTE_CONFIG]: undefined })

            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: { endpoint: '/s/' } }))

            expect(posthog.get_property(SESSION_RECORDING_REMOTE_CONFIG).enabled).toBe(true)
        })

        it('stores true in persistence if canvas is enabled from the server', () => {
            posthog.persistence?.register({ [SESSION_RECORDING_REMOTE_CONFIG]: undefined })

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/s/', recordCanvas: true, canvasFps: 6, canvasQuality: '0.2' },
                })
            )

            expect(posthog.get_property(SESSION_RECORDING_REMOTE_CONFIG).recordCanvas).toBe(true)
            expect(posthog.get_property(SESSION_RECORDING_REMOTE_CONFIG).canvasFps).toBe(6)
            expect(posthog.get_property(SESSION_RECORDING_REMOTE_CONFIG).canvasQuality).toBe('0.2')
        })

        it('stores masking config in persistence if set on the server', () => {
            posthog.persistence?.register({ [SESSION_RECORDING_REMOTE_CONFIG]: undefined })

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/s/', masking: { maskAllInputs: true, maskTextSelector: '*' } },
                })
            )

            expect(posthog.get_property(SESSION_RECORDING_REMOTE_CONFIG).masking).toEqual({
                maskAllInputs: true,
                maskTextSelector: '*',
            })
        })

        it('stores nothing in persistence if recording is not returned from the server', () => {
            posthog.persistence?.register({ [SESSION_RECORDING_REMOTE_CONFIG]: undefined })

            sessionRecording.onRemoteConfig(makeFlagsResponse({}))

            expect(posthog.get_property(SESSION_RECORDING_REMOTE_CONFIG)).toBe(undefined)
            expect(sessionRecording.status).toBe('disabled')
        })

        it('stores response in persistence if recording is false from the server', () => {
            posthog.persistence?.register({ [SESSION_RECORDING_REMOTE_CONFIG]: undefined })

            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: false }))

            expect(sessionRecording.status).toBe('disabled')
        })

        it('discards recording when server disables it after starting from cached config', () => {
            // Fresh cached config from previous page load
            posthog.persistence?.register({
                [SESSION_RECORDING_REMOTE_CONFIG]: {
                    enabled: true,
                    endpoint: '/s/',
                    cache_timestamp: Date.now(),
                },
            })

            // Recording starts from cache
            sessionRecording.startIfEnabledOrStop()
            expect(loadScriptMock).toHaveBeenCalled()
            expect(sessionRecording.status).toBe('active')

            const lazyRecorder = sessionRecording['_lazyLoadedSessionRecording']
            const discardSpy = vi.spyOn(lazyRecorder!, 'discard')
            const flushSpy = vi.spyOn(lazyRecorder as any, '_flushBuffer')

            // Server responds with recording disabled
            sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: false }))

            expect(discardSpy).toHaveBeenCalled()
            expect(flushSpy).not.toHaveBeenCalled()
            expect(sessionRecording['_persistFlagsOnSessionListener']).toBeUndefined()
            expect(posthog.get_property(SESSION_RECORDING_REMOTE_CONFIG).enabled).toBe(false)
        })

        it('stores sample rate', () => {
            posthog.persistence?.register({ SESSION_RECORDING_REMOTE_CONFIG: undefined })

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/s/', sampleRate: '0.70' },
                })
            )

            expect(posthog.get_property(SESSION_RECORDING_REMOTE_CONFIG).sampleRate).toBe(0.7)
            expect(sessionRecording['_lazyLoadedSessionRecording']['_sampleRate']).toBe(0.7)
        })

        it('local sampleRate takes precedence over remote config', () => {
            posthog.config.session_recording.sampleRate = 0.3

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/s/', sampleRate: '0.70' },
                })
            )

            expect(posthog.get_property(SESSION_RECORDING_REMOTE_CONFIG).sampleRate).toBe(0.3)
            expect(sessionRecording['_lazyLoadedSessionRecording']['_sampleRate']).toBe(0.3)
        })

        it('local sampleRate of 0 takes precedence over remote config', () => {
            posthog.config.session_recording.sampleRate = 0

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/s/', sampleRate: '0.70' },
                })
            )

            expect(posthog.get_property(SESSION_RECORDING_REMOTE_CONFIG).sampleRate).toBe(0)
            expect(sessionRecording['_lazyLoadedSessionRecording']['_sampleRate']).toBe(0)
        })

        it('falls back to remote config when local sampleRate is undefined', () => {
            posthog.config.session_recording.sampleRate = undefined

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/s/', sampleRate: '0.50' },
                })
            )

            expect(posthog.get_property(SESSION_RECORDING_REMOTE_CONFIG).sampleRate).toBe(0.5)
            expect(sessionRecording['_lazyLoadedSessionRecording']['_sampleRate']).toBe(0.5)
        })

        it('ignores local sampleRate greater than 1 and falls back to remote config', () => {
            posthog.config.session_recording.sampleRate = 1.5

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/s/', sampleRate: '0.70' },
                })
            )

            expect(posthog.get_property(SESSION_RECORDING_REMOTE_CONFIG).sampleRate).toBe(0.7)
            expect(sessionRecording['_lazyLoadedSessionRecording']['_sampleRate']).toBe(0.7)
        })

        it('ignores local sampleRate less than 0 and falls back to remote config', () => {
            posthog.config.session_recording.sampleRate = -0.5

            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/s/', sampleRate: '0.70' },
                })
            )

            expect(posthog.get_property(SESSION_RECORDING_REMOTE_CONFIG).sampleRate).toBe(0.7)
            expect(sessionRecording['_lazyLoadedSessionRecording']['_sampleRate']).toBe(0.7)
        })

        it('starts session recording, saves setting and endpoint when enabled', () => {
            posthog.persistence?.register({ [SESSION_RECORDING_REMOTE_CONFIG]: undefined })
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/ses/' },
                })
            )

            expect(sessionRecording.startIfEnabledOrStop).toHaveBeenCalled()
            expect(loadScriptMock).toHaveBeenCalled()
            expect(posthog.get_property(SESSION_RECORDING_REMOTE_CONFIG).enabled).toBe(true)
            expect(sessionRecording['_lazyLoadedSessionRecording']['_endpoint']).toEqual('/ses/')
        })

        it('starts recording from persisted config when remote config fetch fails', () => {
            // Fresh config in persistence (simulating cache from previous page load)
            posthog.persistence?.register({
                [SESSION_RECORDING_REMOTE_CONFIG]: {
                    enabled: true,
                    endpoint: '/s/',
                    cache_timestamp: Date.now(),
                },
            })

            // Remote config fetch fails — empty object, no sessionRecording key
            sessionRecording.onRemoteConfig(makeFlagsResponse({}))

            // Should fall back to persisted config and start recording
            expect(loadScriptMock).toHaveBeenCalled()
            expect(sessionRecording.status).toBe('active')
            expect(registerForSessionMock).not.toHaveBeenCalledWith({ $sdk_debug_replay_stale_config: true })
        })

        it('does not start recording when config fetch fails and no persisted config exists', () => {
            posthog.persistence?.register({ [SESSION_RECORDING_REMOTE_CONFIG]: undefined })

            // Remote config fetch fails
            sessionRecording.onRemoteConfig(makeFlagsResponse({}))

            // No persisted config to fall back to
            expect(loadScriptMock).not.toHaveBeenCalled()
            expect(sessionRecording.status).toBe('disabled')
            expect(registerForSessionMock).not.toHaveBeenCalledWith({ $sdk_debug_replay_stale_config: true })
        })

        it('awaits config when config fetch fails and persisted config is stale', () => {
            posthog.persistence?.register({
                [SESSION_RECORDING_REMOTE_CONFIG]: {
                    enabled: true,
                    endpoint: '/s/',
                    cache_timestamp: Date.now() - RECORDING_REMOTE_CONFIG_TTL_MS - 1000,
                },
            })

            // Remote config fetch fails
            sessionRecording.onRemoteConfig(makeFlagsResponse({}))

            // Script loads, refresh requested — waiting for fresh config
            expect(loadScriptMock).toHaveBeenCalled()
            expect(sessionRecording.status).toBe('awaiting_config')
        })

        it('awaits config when config fetch fails and persisted config has no cache_timestamp', () => {
            // configs persisted by pre-cache_timestamp SDK versions can be arbitrarily old,
            // so they must not start recording under their stale trigger/sampling settings
            posthog.persistence?.register({
                [SESSION_RECORDING_REMOTE_CONFIG]: {
                    enabled: true,
                    endpoint: '/s/',
                },
            })

            // Remote config fetch fails
            sessionRecording.onRemoteConfig(makeFlagsResponse({}))

            expect(loadScriptMock).toHaveBeenCalled()
            expect(sessionRecording.status).toBe('awaiting_config')
        })

        describe.each(['expired', 'undated'])('%s persisted config', (age) => {
            beforeEach(() => {
                posthog.persistence?.register({
                    [SESSION_RECORDING_REMOTE_CONFIG]: {
                        enabled: true,
                        endpoint: '/s/',
                        ...(age === 'expired'
                            ? { cache_timestamp: Date.now() - RECORDING_REMOTE_CONFIG_TTL_MS - 1000 }
                            : {}),
                    },
                })
                sessionRecording.onRemoteConfig(makeFlagsResponse({}))
                expect(sessionRecording.status).toBe('awaiting_config')
                expect(registerForSessionMock).not.toHaveBeenCalledWith({
                    $sdk_debug_replay_stale_config: true,
                })
            })

            it.each<RemoteConfigResult>([{ ok: false }, makeFlagsResponse({})])(
                'tags the session without starting recording when refresh returns %j',
                (result) => {
                    sessionRecording.onRemoteConfig(result)
                    expect(sessionRecording.status).toBe('missing_config')
                    expect(registerForSessionMock).toHaveBeenCalledWith({
                        $sdk_debug_replay_stale_config: true,
                    })
                    expect(assignableWindow.__PosthogExtensions__.rrweb.record).not.toHaveBeenCalled()

                    registerForSessionMock.mockClear()
                    sessionRecording.onRemoteConfig(result)
                    expect(sessionRecording.status).toBe('missing_config')
                    expect(registerForSessionMock).not.toHaveBeenCalled()
                    expect(assignableWindow.__PosthogExtensions__.rrweb.record).not.toHaveBeenCalled()
                }
            )

            it.each([false as const, { endpoint: '/s/' }])(
                'does not tag a successful refresh: %j',
                (sessionRecordingConfig) => {
                    sessionRecording.onRemoteConfig(makeFlagsResponse({ sessionRecording: sessionRecordingConfig }))
                    expect(registerForSessionMock).not.toHaveBeenCalledWith({
                        $sdk_debug_replay_stale_config: true,
                    })
                    if (sessionRecordingConfig === false) {
                        expect(assignableWindow.__PosthogExtensions__.rrweb.record).not.toHaveBeenCalled()
                    } else {
                        expect(sessionRecording.status).toBe('active')
                    }
                }
            )
        })

        it('discards buffer on beforeunload if status is buffering', () => {
            // Set persistence to simulate config exists
            posthog.persistence?.register({
                [SESSION_RECORDING_REMOTE_CONFIG]: {
                    enabled: true,
                    endpoint: '/s/',
                },
            })

            // Receive config to start recording
            sessionRecording.onRemoteConfig(
                makeFlagsResponse({
                    sessionRecording: { endpoint: '/s/', urlTriggers: [{ url: 'example.com', matching: 'regex' }] },
                })
            )

            // Should be buffering (waiting for trigger)
            expect(sessionRecording.status).toBe('buffering')

            const lazyRecorder = sessionRecording['_lazyLoadedSessionRecording']
            _emit(createFullSnapshot({ timestamp: Date.now() }))
            expect((lazyRecorder as any)._buffer.data).toHaveLength(1)
            ;(posthog.capture as Mock).mockClear()
            const clearBufferSpy = vi.spyOn(lazyRecorder as any, '_clearBuffer')
            const flushBufferSpy = vi.spyOn(lazyRecorder as any, '_flushBuffer')

            // Trigger beforeunload
            window.dispatchEvent(new Event('beforeunload'))

            // Should have cleared buffer, not flushed it
            expect(clearBufferSpy).toHaveBeenCalled()
            expect(flushBufferSpy).not.toHaveBeenCalled()
            expect((lazyRecorder as any)._buffer.data).toEqual([])
            expect(posthog.capture).not.toHaveBeenCalled()
        })
    })
})
