import type { Mock as VitestMock } from 'vitest'
import { mockLogger } from './helpers/mock-logger'

import * as globals from '@posthog/browser-common/utils/globals'
import { document, window } from '@posthog/browser-common/utils/globals'
import { assignableWindow } from '../utils/globals'
import { uuidv7 } from '@posthog/browser-common/utils/uuidv7'
import { Compression, isArray, isUndefined } from '@posthog/core'
import {
    AUTOCAPTURE_DISABLED_SERVER_SIDE,
    COOKIELESS_SENTINEL_VALUE,
    ENABLE_PERSON_PROCESSING,
    GROUPS,
    HEATMAPS_ENABLED_SERVER_SIDE,
    SESSION_RECORDING_REMOTE_CONFIG,
    USER_STATE,
} from '../constants'
import { createPosthogInstance, defaultPostHog, requirePostHogInstance } from './helpers/posthog-instance'
import { CaptureResult, PostHogConfig, Properties, RemoteConfig } from '../types'
import { configRenames, PostHog } from '../posthog-core'
import { PostHogPersistence } from '../posthog-persistence'
import { SessionIdManager } from '../sessionid'
import { RequestQueue } from '../request-queue'
import { SessionPropsManager } from '../session-props'

// `var` so the hoisted vi.mock factory below can assign to it without TDZ.
// Previously masked by babel-vi transpiling `let` -> `var` because IE 11
// was in package.json#browserslist. `vi.hoisted()` would be the modern
// fix but needs babel-plugin-vi-hoist 30 (vi 30 catalog bump).
// oxlint-disable-next-line no-var
var mockGetProperties: VitestMock

vi.mock('@posthog/browser-common/utils/event-utils', async (importOriginal) => {
    const originalEventUtils = await importOriginal<typeof import('@posthog/browser-common/utils/event-utils')>()
    mockGetProperties = vi.fn().mockImplementation((...args) => originalEventUtils.getEventProperties(...args))
    return {
        ...originalEventUtils,
        getEventProperties: mockGetProperties,
    }
})

describe('posthog core', () => {
    const baseUTCDateTime = new Date(Date.UTC(2020, 0, 1, 0, 0, 0))
    const eventName = '$event'

    const defaultConfig = {}

    const defaultOverrides = {
        _send_retriable_request: vi.fn(),
    }

    const posthogWith = (config: Partial<PostHogConfig>, overrides?: Partial<PostHog>): PostHog => {
        // NOTE: Temporary change whilst testing remote config
        const token = config.token || 'testtoken'
        assignableWindow._POSTHOG_REMOTE_CONFIG = {
            [token]: {
                config: {},
                siteApps: [],
            },
        } as any
        const posthog = defaultPostHog().init(token, config, uuidv7())
        return Object.assign(posthog, { _send_retriable_request: vi.fn() }, overrides || {})
    }

    beforeEach(async () => {
        const actual = await vi.importActual<typeof import('@posthog/browser-common/utils/event-utils')>(
            '@posthog/browser-common/utils/event-utils'
        )
        mockGetProperties.mockImplementation(actual.getEventProperties)
        vi.useFakeTimers().setSystemTime(baseUTCDateTime)
        localStorage.clear()
        sessionStorage.clear()
        document!.cookie.split(';').forEach((cookie) => {
            document!.cookie = `${cookie.split('=')[0].trim()}=; max-age=0; path=/`
        })
        assignableWindow._POSTHOG_REMOTE_CONFIG = {
            testtoken: { config: {}, siteApps: [] },
        } as any
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    describe('configRenames()', () => {
        it.each([
            [
                'maps deprecated preview beacon option to the stable config name',
                { __preview_disable_beacon: true },
                { disable_beacon: true },
            ],
            [
                'prioritizes stable beacon option name over deprecated preview name',
                { disable_beacon: false, __preview_disable_beacon: true },
                { disable_beacon: false },
            ],
            [
                'maps deprecated __extensionClasses option to extensionClasses',
                { __extensionClasses: {} },
                { extensionClasses: {} },
            ],
            [
                'prioritizes extensionClasses over deprecated __extensionClasses',
                { extensionClasses: {}, __extensionClasses: { autocapture: class {} as any } },
                { extensionClasses: {} },
            ],
        ] as [string, Partial<PostHogConfig>, Partial<PostHogConfig>][])('%s', (_description, input, expected) => {
            expect(configRenames(input)).toMatchObject(expected)
        })
    })

    describe('capture()', () => {
        it('keeps replay diagnosis on every event while throttling optional debug properties', () => {
            const posthog = posthogWith({ capture_pageview: false, autocapture: false })
            const required = {
                $recording_status: 'active',
                $sdk_debug_recording_script_not_loaded: false,
                $sdk_debug_replay_url_trigger_status: 'trigger_pending',
                $sdk_debug_replay_event_trigger_status: 'trigger_disabled',
                $sdk_debug_replay_linked_flag_trigger_status: 'trigger_activated',
                $sdk_debug_replay_rrweb_error: false,
                $sdk_debug_replay_internal_buffer_length: 3,
                $sdk_debug_replay_flushed_size: 100,
            }
            const optional = {
                $sdk_debug_replay_internal_buffer_size: 200,
                $sdk_debug_session_start: baseUTCDateTime.getTime(),
                $sdk_debug_rrweb_attached: true,
                $sdk_debug_rrweb_start_attempted: true,
                $sdk_debug_replay_trigger_groups_count: 1,
                $sdk_debug_replay_matched_recording_trigger_groups: [0],
                $sdk_debug_replay_remote_trigger_matching_config: { url: '/checkout' },
                $sdk_debug_replay_pending_trigger_conditions: ['url'],
                $sdk_debug_replay_stale_config: false,
                $sdk_debug_replay_flush_hold_reason: 'no_interaction_since_recording_started',
            }
            const replayProperties = { ...required, ...optional }
            const persisted = {
                $sdk_debug_recording_script_not_loaded: required.$sdk_debug_recording_script_not_loaded,
                $sdk_debug_replay_url_trigger_status: required.$sdk_debug_replay_url_trigger_status,
                $sdk_debug_replay_event_trigger_status: required.$sdk_debug_replay_event_trigger_status,
                $sdk_debug_replay_linked_flag_trigger_status: required.$sdk_debug_replay_linked_flag_trigger_status,
                $sdk_debug_replay_trigger_groups_count: optional.$sdk_debug_replay_trigger_groups_count,
                $sdk_debug_replay_matched_recording_trigger_groups:
                    optional.$sdk_debug_replay_matched_recording_trigger_groups,
                $sdk_debug_replay_remote_trigger_matching_config:
                    optional.$sdk_debug_replay_remote_trigger_matching_config,
                $sdk_debug_replay_pending_trigger_conditions: optional.$sdk_debug_replay_pending_trigger_conditions,
                $sdk_debug_replay_stale_config: optional.$sdk_debug_replay_stale_config,
            }
            posthog.register_for_session(persisted)
            expect(posthog.sessionRecording!.sdkDebugProperties).toMatchObject(persisted)
            vi.spyOn(posthog.sessionRecording!, 'sdkDebugProperties', 'get').mockReturnValue(replayProperties)
            const expectRequiredOnly = (event: string): void => {
                const properties = posthog.capture(event)!.properties
                expect(properties).toMatchObject({
                    ...required,
                    $recording_status: replayProperties.$recording_status,
                    $sdk_debug_replay_internal_buffer_length: replayProperties.$sdk_debug_replay_internal_buffer_length,
                })
                for (const key of Object.keys(optional)) {
                    expect(properties).not.toHaveProperty(key)
                }
            }

            for (const event of ['custom_event', '$feature_flag_called', '$$heatmap']) {
                expectRequiredOnly(event)
            }
            expect(posthog.calculateEventProperties('$pageview', {}, undefined, undefined, true)).toMatchObject(
                replayProperties
            )
            expect(posthog.capture('$pageview')!.properties).toMatchObject(replayProperties)

            replayProperties.$recording_status = 'buffering'
            replayProperties.$sdk_debug_replay_internal_buffer_length = 0
            for (const event of [
                'custom_event',
                '$exception',
                '$identify',
                '$set',
                '$pageview',
                '$feature_flag_called',
                '$$heatmap',
            ]) {
                expectRequiredOnly(event)
            }
            vi.advanceTimersByTime(29_999)
            expectRequiredOnly('$autocapture')
            vi.advanceTimersByTime(1)
            expect(posthog.capture('$autocapture')!.properties).toMatchObject(replayProperties)
            expectRequiredOnly('$exception')

            const snapshot = posthog.capture('$snapshot', { $snapshot_data: [] })!.properties
            for (const key of Object.keys(replayProperties)) {
                expect(snapshot).not.toHaveProperty(key)
            }
        })

        it('reports a retry queue read failure without throwing', () => {
            const posthog = posthogWith({ capture_pageview: false, autocapture: false })
            posthog._retryQueue = {
                get length(): number {
                    throw new Error('boom')
                },
            } as any

            const properties = posthog.capture('x')!.properties

            expect(properties.$sdk_debug_error_capturing_properties).toBe('Error: boom')
            expect(properties.$recording_status).toBeDefined()
            expect(properties).not.toHaveProperty('$sdk_debug_retry_queue_size')
        })

        it('drops registered and caller retry queue sizes while the retry queue is empty', () => {
            const posthog = posthogWith({ capture_pageview: false, autocapture: false })
            posthog.register({ $sdk_debug_retry_queue_size: -1 })

            const properties = posthog.capture('x', { $sdk_debug_retry_queue_size: -2 })!.properties

            expect(properties).not.toHaveProperty('$sdk_debug_retry_queue_size')
        })

        it('drops replay diagnostics from events while replay is stopped but keeps status', () => {
            const posthog = posthogWith({ capture_pageview: false, autocapture: false })
            const recorderKeys = {
                $recording_status: 'active',
                $sdk_debug_session_start: baseUTCDateTime.getTime(),
                $sdk_debug_replay_internal_buffer_length: 3,
                $sdk_debug_rrweb_attached: true,
            }
            const persisted = {
                $sdk_debug_recording_script_not_loaded: false,
                $sdk_debug_replay_url_trigger_status: 'trigger_pending',
                $sdk_debug_replay_stale_config: false,
            }
            posthog.register_for_session(persisted)
            posthog.sessionRecording!['_lazyLoadedSessionRecording'] = {
                sdkDebugProperties: recorderKeys,
                stop: vi.fn(),
            } as any
            expect(posthog.calculateEventProperties('$pageview', {}, undefined, undefined, true)).toMatchObject({
                ...persisted,
                ...recorderKeys,
            })

            posthog.set_config({ disable_session_recording: true })

            for (const event of ['custom_event', '$pageview', '$autocapture']) {
                const properties = posthog.capture(event)!.properties
                expect(properties).toMatchObject({ $recording_status: 'disabled' })
                for (const key of [...Object.keys(persisted), ...Object.keys(recorderKeys)]) {
                    if (key !== '$recording_status') {
                        expect(properties).not.toHaveProperty(key)
                    }
                }
            }
        })

        it('does not consume the replay diagnostic interval while replay is off', () => {
            const posthog = posthogWith({ capture_pageview: false, autocapture: false })
            const recorderKeys = {
                $recording_status: 'active',
                $sdk_debug_session_start: baseUTCDateTime.getTime(),
            }
            posthog.sessionRecording!['_lazyLoadedSessionRecording'] = {
                sdkDebugProperties: recorderKeys,
                stop: vi.fn(),
            } as any

            posthog.set_config({ disable_session_recording: true })
            expect(posthog.capture('$pageview')!.properties).not.toHaveProperty('$sdk_debug_session_start')

            posthog.set_config({ disable_session_recording: false })
            expect(posthog.capture('$pageview')!.properties).toMatchObject(recorderKeys)
            expect(posthog.capture('$pageview')!.properties).not.toHaveProperty('$sdk_debug_session_start')
        })

        it('keeps caller-supplied replay-named properties while replay is off', () => {
            const posthog = posthogWith({
                capture_pageview: false,
                autocapture: false,
                disable_session_recording: true,
            })

            const properties = posthog.capture('x', { $sdk_debug_replay_custom: 1 })!.properties

            expect(properties).toMatchObject({ $sdk_debug_replay_custom: 1, $recording_status: 'disabled' })
        })

        it.each(['property enrichment', 'before_send rejection', 'snapshot capture'])(
            'does not consume the replay diagnostic interval on %s',
            (scenario) => {
                const posthog = posthogWith({
                    capture_pageview: false,
                    autocapture: false,
                    before_send: (event) => (event.event === '$discarded' ? null : event),
                })
                const diagnostics = {
                    $recording_status: 'active',
                    $sdk_debug_session_start: baseUTCDateTime.getTime(),
                }
                vi.spyOn(posthog.sessionRecording!, 'sdkDebugProperties', 'get').mockReturnValue(diagnostics)

                if (scenario === 'property enrichment') {
                    expect(posthog.calculateEventProperties('$pageview', {})).toMatchObject(diagnostics)
                } else if (scenario === 'before_send rejection') {
                    expect(posthog.capture('$discarded')).toBeUndefined()
                } else {
                    posthog.capture('$snapshot', { $snapshot_data: [] })
                }

                expect(posthog.capture('$pageview')!.properties).toMatchObject(diagnostics)
                expect(posthog.capture('$pageview')!.properties).not.toHaveProperty('$sdk_debug_session_start')
            }
        )

        it.each([true, false, undefined])('maps send_instantly: %p to preferSyncCompression', (sendInstantly) => {
            const requests: unknown[] = []
            const posthog = posthogWith(defaultConfig, {
                _send_retriable_request: (request) => {
                    requests.push(request)
                },
            })

            posthog.capture(eventName, {}, { send_instantly: sendInstantly })

            expect(requests).toEqual([
                expect.objectContaining({ compression: 'best-available', preferSyncCompression: sendInstantly }),
            ])
        })

        it('adds a UUID to each message', () => {
            const captureData = posthogWith(defaultConfig, defaultOverrides).capture(eventName, {}, {})
            expect(captureData).toHaveProperty('uuid')
        })

        it('adds system time to events', () => {
            const captureData = posthogWith(defaultConfig, defaultOverrides).capture(eventName, {}, {})

            expect(captureData).toHaveProperty('timestamp')
            // timer is fixed at 2020-01-01
            expect(captureData.timestamp).toEqual(baseUTCDateTime)
        })

        it.each([
            { field: 'timestamp', value: new Date(2020, 0, 2, 12, 34) },
            { field: 'uuid', value: '0190e0a0-0000-7000-8000-000000000000' },
        ] as const)('captures when $field is overridden by caller', ({ field, value }) => {
            const captureData = posthogWith(defaultConfig, defaultOverrides).capture(eventName, {}, { [field]: value })
            expect(captureData[field]).toEqual(value)
        })

        it('records override-tracking properties when timestamp is overridden', () => {
            const captureData = posthogWith(defaultConfig, defaultOverrides).capture(
                eventName,
                {},
                { timestamp: new Date(2020, 0, 2, 12, 34) }
            )
            expect(captureData.properties['$event_time_override_provided']).toEqual(true)
            expect(captureData.properties['$event_time_override_system_time']).toEqual(baseUTCDateTime)
        })

        it('handles recursive objects', () => {
            const props: Record<string, any> = {}
            props.recurse = props

            expect(() =>
                posthogWith(defaultConfig, defaultOverrides).capture(eventName, props, {
                    timestamp: new Date(2020, 0, 2, 12, 34),
                })
            ).not.toThrow()
        })

        it('calls callbacks added via _addCaptureHook', () => {
            const hook = vi.fn()
            const posthog = posthogWith(defaultConfig, defaultOverrides)
            posthog._addCaptureHook(hook)

            posthog.capture(eventName, {}, {})
            expect(hook).toHaveBeenCalledWith(
                '$event',
                expect.objectContaining({
                    event: '$event',
                })
            )
        })

        it('calls update_campaign_params and update_referrer_info on sessionPersistence', () => {
            const posthog = posthogWith(
                {
                    property_denylist: [],
                    property_blacklist: [],
                    store_google: true,
                    save_referrer: true,
                },
                {
                    ...defaultOverrides,
                    sessionPersistence: {
                        update_search_keyword: vi.fn(),
                        update_campaign_params: vi.fn(),
                        update_referrer_info: vi.fn(),
                        update_config: vi.fn(),
                        properties: vi.fn(),
                        get_property: () => 'anonymous',
                    } as unknown as PostHogPersistence,
                }
            )

            posthog.capture(eventName, {}, {})

            expect(posthog.sessionPersistence.update_campaign_params).toHaveBeenCalled()
            expect(posthog.sessionPersistence.update_referrer_info).toHaveBeenCalled()
        })

        it('errors with undefined event name', () => {
            const hook = vi.fn()

            const posthog = posthogWith(defaultConfig, defaultOverrides)
            posthog._addCaptureHook(hook)

            expect(() => posthog.capture(undefined)).not.toThrow()
            expect(hook).not.toHaveBeenCalled()
            expect(mockLogger.error).toHaveBeenCalledWith('No event name provided to posthog.capture')
        })

        it('errors with object event name', () => {
            const hook = vi.fn()

            const posthog = posthogWith(defaultConfig, defaultOverrides)
            posthog._addCaptureHook(hook)

            // @ts-expect-error - testing invalid input
            expect(() => posthog.capture({ event: 'object as name' })).not.toThrow()
            expect(hook).not.toHaveBeenCalled()
            expect(mockLogger.error).toHaveBeenCalledWith('No event name provided to posthog.capture')
        })

        it('respects opt_out_useragent_filter (default: false)', () => {
            const navigatorSpy = vi.spyOn(globals, 'navigator', 'get').mockReturnValue({
                ...globals.navigator,
                userAgent:
                    'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Googlebot/2.1; +http://www.google.com/bot.html) Chrome/W.X.Y.Z Safari/537.36',
            } as Navigator)
            const hook = vi.fn()
            const posthog = posthogWith(defaultConfig, defaultOverrides)
            posthog._addCaptureHook(hook)

            expect(posthog.capture(eventName, {}, {})).toBeUndefined()
            expect(hook).not.toHaveBeenCalled()
            expect(mockLogger.info).toHaveBeenCalledWith(expect.stringContaining('user agent looks like a bot'))
            navigatorSpy.mockRestore()
        })

        it('warns once on the console (outside debug mode) when the bot filter drops events', () => {
            const navigatorSpy = vi.spyOn(globals, 'navigator', 'get').mockReturnValue({
                ...globals.navigator,
                userAgent:
                    'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Googlebot/2.1; +http://www.google.com/bot.html) Chrome/W.X.Y.Z Safari/537.36',
            } as Navigator)
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
            const posthog = posthogWith(defaultConfig, defaultOverrides)

            posthog.capture('first_bot_event', {}, {})
            posthog.capture(eventName, {}, {})

            expect(warnSpy).toHaveBeenCalledTimes(1)
            expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('opt_out_useragent_filter'))
            expect(warnSpy).not.toHaveBeenCalledWith(expect.stringContaining('first_bot_event'))
            warnSpy.mockRestore()
            navigatorSpy.mockRestore()
        })

        it('logs why an event is dropped when capturing is disabled', () => {
            const hook = vi.fn()
            const posthog = posthogWith({ opt_out_capturing_by_default: true }, defaultOverrides)
            posthog._addCaptureHook(hook)

            expect(posthog.capture(eventName, {}, {})).toBeUndefined()
            expect(hook).not.toHaveBeenCalled()
            expect(mockLogger.info).toHaveBeenCalledWith(expect.stringContaining('capturing is disabled'))
        })

        it('respects opt_out_useragent_filter', () => {
            const navigatorSpy = vi.spyOn(globals, 'navigator', 'get').mockReturnValue({
                ...globals.navigator,
                userAgent:
                    'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Googlebot/2.1; +http://www.google.com/bot.html) Chrome/W.X.Y.Z Safari/537.36',
            } as Navigator)

            const hook = vi.fn().mockImplementation((event) => event)
            const posthog = posthogWith(
                {
                    opt_out_useragent_filter: true,
                    property_denylist: [],
                    property_blacklist: [],
                },
                defaultOverrides
            )
            posthog._addCaptureHook(hook)

            const event = posthog.capture(eventName, {}, {})

            expect(hook).toHaveBeenCalledWith(
                '$event',
                expect.objectContaining({
                    event: '$event',
                })
            )
            expect(event.properties['$browser_type']).toEqual('bot')
            navigatorSpy.mockRestore()
        })

        it('truncates long properties', () => {
            const posthog = posthogWith(
                {
                    properties_string_max_length: 1000,
                    property_denylist: [],
                    property_blacklist: [],
                },
                defaultOverrides
            )

            const event = posthog.capture(
                eventName,
                {
                    key: 'value'.repeat(10000),
                },
                {}
            )

            expect(event.properties.key.length).toBe(1000)
        })

        it('keeps long properties if undefined', () => {
            const posthog = posthogWith(
                {
                    properties_string_max_length: undefined,
                    property_denylist: [],
                    property_blacklist: [],
                },
                defaultOverrides
            )

            const event = posthog.capture(
                eventName,
                {
                    key: 'value'.repeat(10000),
                },
                {}
            )

            expect(event.properties.key.length).toBe(50000)
        })

        it('passes through $set and $set_once into the request, if the event is an $identify event', () => {
            // NOTE: this is slightly unusual to test capture for this specific case
            // of being called with $identify as the event name. It might be that we
            // decide that this shouldn't be a special case of capture in this case,
            // but I'll add the case to capture current functionality.
            //
            // We check that if identify is called with user $set and $set_once
            // properties, we also want to ensure capture does the expected thing
            // with them.

            const posthog = posthogWith(defaultConfig, defaultOverrides)

            const captureResult = posthog.capture(
                '$identify',
                { distinct_id: 'some-distinct-id' },
                { $set: { email: 'john@example.com' }, $set_once: { howOftenAmISet: 'once!' } }
            )

            // We assume that the returned result is the object we would send to the
            // server.
            expect(captureResult).toEqual(
                expect.objectContaining({
                    $set: { email: 'john@example.com' },
                    $set_once: expect.objectContaining({ howOftenAmISet: 'once!' }),
                })
            )
        })

        it('updates persisted person properties for feature flags if $set is present', () => {
            const posthog = posthogWith(
                {
                    property_denylist: [],
                    property_blacklist: [],
                },
                defaultOverrides
            )

            posthog.capture(eventName, {
                $set: { foo: 'bar' },
            })
            expect(posthog.persistence.props.$stored_person_properties).toMatchObject({ foo: 'bar' })
        })

        it('correctly handles the "length" property', () => {
            const posthog = posthogWith(defaultConfig, defaultOverrides)
            const captureResult = posthog.capture('event-name', { foo: 'bar', length: 0 })
            expect(captureResult.properties).toEqual(expect.objectContaining({ foo: 'bar', length: 0 }))
        })

        it('sends payloads to /e/ by default', () => {
            const posthog = posthogWith({ ...defaultConfig, request_batching: false }, defaultOverrides)

            posthog.capture('event-name', { foo: 'bar', length: 0 })

            expect(posthog._send_retriable_request).toHaveBeenCalledWith(
                expect.objectContaining({
                    url: 'https://us.i.posthog.com/e/',
                    timestampMode: 'capture-body',
                }),
                undefined
            )
        })

        it('sends payloads to alternative endpoint if given', () => {
            const posthog = posthogWith({ ...defaultConfig, request_batching: false }, defaultOverrides)
            posthog._onRemoteConfig({ ok: true, config: { analytics: { endpoint: '/i/v0/e/' } } as RemoteConfig })

            posthog.capture('event-name', { foo: 'bar', length: 0 })

            expect(posthog._send_retriable_request).toHaveBeenCalledWith(
                expect.objectContaining({
                    url: 'https://us.i.posthog.com/i/v0/e/',
                }),
                undefined
            )
        })

        it('rewrites payloads sent to the configured analytics endpoint', () => {
            const posthog = posthogWith(
                {
                    ...defaultConfig,
                    request_batching: false,
                    rewriteRequestPath: (url) => {
                        if (url.pathname === '/i/v0/e/') {
                            url.pathname = '/events/'
                        }
                        return url
                    },
                },
                defaultOverrides
            )
            posthog._onRemoteConfig({ ok: true, config: { analytics: { endpoint: '/i/v0/e/' } } as RemoteConfig })

            posthog.capture('event-name', { foo: 'bar', length: 0 })

            const rewrittenEndpoint = 'https://us.i.posthog.com/events/'
            expect(posthog._send_retriable_request).toHaveBeenCalledWith(
                expect.objectContaining({
                    url: rewrittenEndpoint,
                }),
                undefined
            )
            expect(posthog.requestRouter.isIngestionEndpoint(rewrittenEndpoint)).toBe(true)
        })

        it('sends session recordings with sent_at in the body', () => {
            const posthog = posthogWith({ ...defaultConfig, request_batching: false }, defaultOverrides)

            posthog.capture(
                'event-name',
                { foo: 'bar', length: 0 },
                {
                    _url: 'https://app.posthog.com/s/',
                    _batchKey: 'recordings',
                }
            )

            expect(posthog._send_retriable_request).toHaveBeenCalledWith(
                expect.objectContaining({
                    url: 'https://app.posthog.com/s/',
                    timestampMode: 'body',
                }),
                undefined
            )
        })

        it.each(['timer', 'unload'])('keeps different windows of one session in separate %s uploads', (flushMode) => {
            const posthog = posthogWith({ capture_pageview: false, request_batching: true }, defaultOverrides)
            const sendRequest = vi.fn()
            const queue = new RequestQueue(sendRequest)
            posthog._requestQueue = queue

            for (const windowId of ['window-one', 'window-two', 'window-one']) {
                posthog.capture(
                    '$snapshot',
                    { $session_id: 'session-one', $window_id: windowId },
                    { _url: 'https://app.posthog.com/s/', _batchKey: 'recordings' }
                )
            }

            if (flushMode === 'timer') {
                queue.enable()
                vi.advanceTimersByTime(3000)
            } else {
                queue.unload()
            }

            const requests = sendRequest.mock.calls.map(([request]) => request)
            expect(
                requests.map((request) => request.data.map((event: CaptureResult) => event.properties.$window_id))
            ).toEqual([['window-one', 'window-one'], ['window-two']])
            for (const request of requests) {
                expect(request).toMatchObject({ batchKey: 'recordings', timestampMode: 'body' })
            }
        })

        it.each([
            ['recordings', 'window-1', 'session-1-window-1'],
            ['recordings', undefined, 'session-1'],
            [undefined, 'window-1', undefined],
        ])('groups requests with batchKey %s and window %s', (batchKey, windowId, batchGroup) => {
            const posthog = posthogWith({ ...defaultConfig, request_batching: false }, defaultOverrides)

            posthog.capture(
                '$snapshot',
                { $session_id: 'session-1', $window_id: windowId },
                batchKey ? { _batchKey: batchKey } : undefined
            )

            expect(vi.mocked(posthog._send_retriable_request).mock.calls[0][0].batchGroup).toEqual(batchGroup)
        })

        it('sends payloads to overriden _url, even if alternative endpoint is set', () => {
            const posthog = posthogWith({ ...defaultConfig, request_batching: false }, defaultOverrides)
            posthog._onRemoteConfig({ ok: true, config: { analytics: { endpoint: '/i/v0/e/' } } as RemoteConfig })

            posthog.capture('event-name', { foo: 'bar', length: 0 }, { _url: 'https://app.posthog.com/s/' })

            expect(posthog._send_retriable_request).toHaveBeenCalledWith(
                expect.objectContaining({
                    url: 'https://app.posthog.com/s/',
                    timestampMode: 'body',
                }),
                undefined
            )
        })

        it.each(['XHR', 'fetch', 'sendBeacon'] as const)(
            'passes the %s transport override to the request',
            (transport) => {
                const posthog = posthogWith({ ...defaultConfig, request_batching: false }, defaultOverrides)

                posthog.capture('event-name', { foo: 'bar', length: 0 }, { transport })

                expect(posthog._send_retriable_request).toHaveBeenCalledWith(
                    expect.objectContaining({
                        transport,
                    }),
                    undefined
                )
            }
        )

        it('does not allow you to set complex current url', () => {
            const posthog = posthogWith(defaultConfig, defaultOverrides)
            const captureResult = posthog.capture('event-name', { $current_url: new URL('https://app.posthog.com/s/') })

            expect(captureResult.properties.$current_url).toEqual('http://localhost/')
        })
    })

    describe('_onRemoteConfig failure dispatch', () => {
        it('passes the failure result to every extension', async () => {
            const posthog = await createPosthogInstance()
            const heatmapsResult = vi.spyOn(posthog.heatmaps!, 'onRemoteConfig')

            // the test helper delivers a successful config during init; clear that
            // state so this test observes what a failure does on a fresh page
            posthog.autocapture!['_isDisabledServerSide'] = null
            posthog.persistence!.unregister(AUTOCAPTURE_DISABLED_SERVER_SIDE)

            posthog._onRemoteConfig({ ok: false })

            // autocapture keeps waiting for a server verdict: stays disabled,
            // with no server opt-out value persisted
            expect(posthog.autocapture!.isEnabled).toBe(false)
            expect(posthog.persistence!.props[AUTOCAPTURE_DISABLED_SERVER_SIDE]).toBeUndefined()

            // heatmaps behaves as it would for a config without a heatmaps key:
            // nothing persisted, not started
            expect(heatmapsResult).toHaveBeenCalledWith({ ok: false })
            expect(posthog.persistence!.props[HEATMAPS_ENABLED_SERVER_SIDE]).toBeUndefined()
            expect(posthog.heatmaps!.isEnabled).toBe(false)
        })

        it('reaches every registered extension and no failure branch throws', async () => {
            const posthog = await createPosthogInstance()
            const handlers = (posthog as any)._extensions.filter((ext: any) => ext.onRemoteConfig)
            expect(handlers.length).toBeGreaterThanOrEqual(7)
            const spies = handlers.map((ext: any) => vi.spyOn(ext, 'onRemoteConfig'))

            expect(() => posthog._onRemoteConfig({ ok: false })).not.toThrow()

            for (const spy of spies) {
                expect(spy).toHaveBeenCalledWith({ ok: false })
            }
        })

        it('session recording treats a failure like a config without recording settings', async () => {
            const posthog = await createPosthogInstance()
            posthog.sessionRecording!.onRemoteConfig({ ok: false })

            const other = await createPosthogInstance()
            other.sessionRecording!.onRemoteConfig({ ok: true, config: {} as RemoteConfig })

            expect(posthog.sessionRecording!.status).toBe(other.sessionRecording!.status)
            expect(posthog.sessionRecording!.started).toBe(false)
        })
    })

    describe('_afterFlagsResponse', () => {
        it('enables compression from flags response', () => {
            const posthog = posthogWith({})

            posthog._onRemoteConfig({
                ok: true,
                config: { supportedCompression: ['gzip-js', 'base64'] } as RemoteConfig,
            })

            expect(posthog.compression).toEqual('gzip-js')
        })
        it('ignores legacy field defaultIdentifiedOnly from flags response', () => {
            const posthog = posthogWith({})

            posthog._onRemoteConfig({ ok: true, config: { defaultIdentifiedOnly: true } as RemoteConfig })
            expect(posthog.config.person_profiles).toEqual('identified_only')

            posthog._onRemoteConfig({ ok: true, config: { defaultIdentifiedOnly: false } as RemoteConfig })
            expect(posthog.config.person_profiles).toEqual('identified_only')

            posthog._onRemoteConfig({ ok: true, config: {} as RemoteConfig })
            expect(posthog.config.person_profiles).toEqual('identified_only')
        })
        it('defaultIdentifiedOnly does not override person_profiles if already set', () => {
            const posthog = posthogWith({ person_profiles: 'always' })
            posthog._onRemoteConfig({ ok: true, config: { defaultIdentifiedOnly: true } as RemoteConfig })
            expect(posthog.config.person_profiles).toEqual('always')
        })

        it('enables compression from flags response when only one received', () => {
            const posthog = posthogWith({})

            posthog._onRemoteConfig({ ok: true, config: { supportedCompression: ['base64'] } as RemoteConfig })

            expect(posthog.compression).toEqual('base64')
        })

        it('does not enable compression from flags response if compression is disabled', () => {
            const posthog = posthogWith({
                disable_compression: true,
                persistence: 'memory',
                bootstrap: { distinctID: 'test-id' },
            })

            posthog._onRemoteConfig({
                ok: true,
                config: { supportedCompression: ['gzip-js', 'base64'] } as RemoteConfig,
            })

            expect(posthog.compression).toEqual(undefined)
        })

        it('defaults to /e if no endpoint is given', () => {
            const posthog = posthogWith({})

            posthog._onRemoteConfig({ ok: true, config: {} as RemoteConfig })

            expect(posthog.analyticsDefaultEndpoint).toEqual('/e/')
        })

        it('uses the specified analytics endpoint if given', () => {
            const posthog = posthogWith({})

            posthog._onRemoteConfig({ ok: true, config: { analytics: { endpoint: '/i/v0/e/' } } as RemoteConfig })

            expect(posthog.analyticsDefaultEndpoint).toEqual('/i/v0/e/')
        })
    })

    describe('_calculate_event_properties()', () => {
        let posthog: PostHog
        const uuid = 'uuid'

        const overrides: Partial<PostHog> = {
            persistence: {
                properties: () => ({ distinct_id: 'abc', persistent: 'prop', $is_identified: false }),
                remove_event_timer: vi.fn(),
                get_property: () => 'anonymous',
                props: {},
                register: vi.fn(),
                syncCookieProperties: vi.fn(),
                consumeCookieIdentityChange: vi.fn(),
            } as unknown as PostHogPersistence,
            sessionPersistence: {
                properties: () => ({ distinct_id: 'abc', persistent: 'prop' }),
                get_property: () => undefined,
            } as unknown as PostHogPersistence,
            sessionManager: {
                checkAndGetSessionAndWindowId: vi.fn().mockReturnValue({
                    windowId: 'windowId',
                    sessionId: 'sessionId',
                }),
            } as unknown as SessionIdManager,
            sessionPropsManager: {
                getSessionProps: vi.fn().mockReturnValue({
                    $session_entry_referring_domain: 'https://referrer.example.com',
                }),
            } as unknown as SessionPropsManager,
        }

        beforeEach(() => {
            overrides.persistence!.props = {}
            mockGetProperties.mockReturnValue({ $lib: 'web' })
            vi.mocked(overrides.sessionManager!.checkAndGetSessionAndWindowId).mockReturnValue({
                windowId: 'windowId',
                sessionId: 'sessionId',
            } as any)
            vi.mocked(overrides.sessionPropsManager!.getSessionProps).mockReturnValue({
                $session_entry_referring_domain: 'https://referrer.example.com',
            })

            posthog = posthogWith(
                {
                    api_host: 'https://app.posthog.com',
                    token: 'testtoken',
                    property_denylist: [],
                    property_blacklist: [],
                    sanitize_properties: undefined,
                },
                overrides
            )
        })

        it('returns calculated properties', () => {
            expect(posthog.calculateEventProperties('custom_event', { event: 'prop' }, new Date(), uuid)).toEqual({
                token: 'testtoken',
                event: 'prop',
                $lib: 'web',
                distinct_id: 'abc',
                persistent: 'prop',
                $window_id: 'windowId',
                $session_id: 'sessionId',
                $session_entry_referring_domain: 'https://referrer.example.com',
                $is_identified: false,
                $process_person_profile: false,
                $recording_status: 'disabled',
                $config_defaults: 'unset',
            })
        })

        it('attaches the retry queue size only while requests are waiting to be retried', () => {
            expect(posthog.calculateEventProperties('custom_event', {}, new Date(), uuid)).not.toHaveProperty(
                '$sdk_debug_retry_queue_size'
            )

            posthog._retryQueue = { length: 2 } as any

            expect(posthog.calculateEventProperties('custom_event', {}, new Date(), uuid)).toMatchObject({
                $sdk_debug_retry_queue_size: 2,
            })
        })

        it('uses a sibling subdomain identity change for the next event and reloads flags', () => {
            const props = { distinct_id: 'anonymous', $user_state: 'anonymous' }
            const persistence = {
                props,
                properties: () => ({ ...props }),
                remove_event_timer: vi.fn(),
                get_property: (key: string) => props[key as keyof typeof props],
                register: vi.fn(),
                unregister: vi.fn(),
                syncCookieProperties: vi.fn().mockImplementation(() => {
                    props.distinct_id = 'identified-user'
                    props.$user_state = 'identified'
                    return true
                }),
                consumeCookieIdentityChange: vi.fn().mockReturnValue(true),
            } as unknown as PostHogPersistence
            const sessionPersistence = {
                properties: () => ({}),
                get_property: () => undefined,
            } as unknown as PostHogPersistence
            posthog = posthogWith({}, { ...overrides, persistence, sessionPersistence })
            posthog._cachedPersonProperties = 'previous-identity'
            const reloadFeatureFlags = vi.spyOn(posthog, 'reloadFeatureFlags').mockImplementation(() => {})

            const properties = posthog.calculateEventProperties('custom_event', {}, new Date(), uuid)

            expect(properties.distinct_id).toBe('identified-user')
            expect(properties.$is_identified).toBe(true)
            expect(posthog._cachedPersonProperties).toBeNull()
            expect(reloadFeatureFlags).toHaveBeenCalledTimes(1)
        })

        it('reloads flags for a same-ID sibling identity-state transition', () => {
            const props = { distinct_id: 'shared-id', $user_state: 'identified' }
            const persistence = {
                props,
                properties: () => ({ ...props }),
                remove_event_timer: vi.fn(),
                get_property: (key: string) => props[key as keyof typeof props],
                register: vi.fn(),
                unregister: vi.fn(),
                syncCookieProperties: vi.fn().mockImplementation(() => {
                    props.$user_state = 'anonymous'
                    return true
                }),
                consumeCookieIdentityChange: vi.fn().mockReturnValue(true),
            } as unknown as PostHogPersistence
            const sessionProps: Record<string, unknown> = { sensitive_session_property: 'previous-user' }
            const sessionPersistence = {
                properties: () => ({ ...sessionProps }),
                get_property: () => undefined,
                clear: vi.fn(() => {
                    delete sessionProps.sensitive_session_property
                }),
            } as unknown as PostHogPersistence
            posthog = posthogWith({}, { ...overrides, persistence, sessionPersistence })
            posthog._cachedPersonProperties = 'previous-identity'
            const reloadFeatureFlags = vi.spyOn(posthog, 'reloadFeatureFlags').mockImplementation(() => {})

            const properties = posthog.calculateEventProperties('custom_event', {}, new Date(), uuid)

            expect(properties.sensitive_session_property).toBeUndefined()
            expect(posthog._cachedPersonProperties).toBeNull()
            expect(reloadFeatureFlags).toHaveBeenCalledTimes(1)
            expect(persistence.unregister).not.toHaveBeenCalledWith(GROUPS)
            expect(sessionPersistence.clear).toHaveBeenCalledTimes(1)
        })

        it('preserves groups registered after a sibling reset was reconciled', () => {
            const props: Properties = {
                distinct_id: 'new-anonymous',
                $user_state: 'anonymous',
                [GROUPS]: { organization: 'new-organization' },
            }
            const persistence = {
                props,
                properties: () => ({ ...props }),
                remove_event_timer: vi.fn(),
                get_property: (key: string) => props[key],
                register: vi.fn(),
                unregister: vi.fn(),
                syncCookieProperties: vi.fn(),
                consumeCookieIdentityChange: vi.fn().mockReturnValueOnce(true).mockReturnValue(false),
            } as unknown as PostHogPersistence
            const sessionPersistence = {
                properties: () => ({}),
                get_property: () => undefined,
                clear: vi.fn(),
            } as unknown as PostHogPersistence
            posthog = posthogWith({}, { ...overrides, persistence, sessionPersistence })
            vi.spyOn(posthog, 'reloadFeatureFlags').mockImplementation(() => {})

            const properties = posthog.calculateEventProperties('custom_event', {}, new Date(), uuid)

            expect(properties[GROUPS]).toEqual({ organization: 'new-organization' })
            expect(persistence.unregister).not.toHaveBeenCalledWith(GROUPS)
        })

        it('clears a sibling reset before registering new session properties', () => {
            const props = { distinct_id: 'new-anonymous', $user_state: 'anonymous' }
            const persistence = {
                props,
                get_property: (key: string) => props[key as keyof typeof props],
                unregister: vi.fn(),
                syncCookieProperties: vi.fn(),
                consumeCookieIdentityChange: vi.fn().mockReturnValueOnce(true),
            } as unknown as PostHogPersistence
            const sessionProps: Record<string, unknown> = { previous_user_property: 'private-value' }
            const sessionPersistence = {
                clear: vi.fn(() => {
                    Object.keys(sessionProps).forEach((key) => delete sessionProps[key])
                }),
                register: vi.fn((properties: Record<string, unknown>) => Object.assign(sessionProps, properties)),
            } as unknown as PostHogPersistence
            posthog = posthogWith({}, { ...overrides, persistence, sessionPersistence })
            vi.spyOn(posthog, 'reloadFeatureFlags').mockImplementation(() => {})

            posthog.register_for_session({ current_user_property: 'current-value' })

            expect(sessionProps).toEqual({ current_user_property: 'current-value' })
            expect(sessionPersistence.clear).toHaveBeenCalledTimes(1)
        })

        it('sets $lib_custom_api_host if api_host is not the default', () => {
            posthog = posthogWith(
                {
                    api_host: 'https://custom.posthog.com',
                },
                overrides
            )

            expect(posthog.calculateEventProperties('custom_event', { event: 'prop' }, new Date(), uuid)).toEqual({
                token: 'testtoken',
                event: 'prop',
                $lib: 'web',
                distinct_id: 'abc',
                persistent: 'prop',
                $window_id: 'windowId',
                $session_id: 'sessionId',
                $session_entry_referring_domain: 'https://referrer.example.com',
                $lib_custom_api_host: 'https://custom.posthog.com',
                $is_identified: false,
                $process_person_profile: false,
                $recording_status: 'disabled',
                $config_defaults: 'unset',
            })
        })

        it("can't deny or blacklist $process_person_profile", () => {
            posthog = posthogWith(
                {
                    api_host: 'https://custom.posthog.com',
                    property_denylist: ['$process_person_profile'],
                    property_blacklist: ['$process_person_profile'],
                },
                overrides
            )

            expect(
                posthog.calculateEventProperties('custom_event', { event: 'prop' }, new Date(), uuid)[
                    '$process_person_profile'
                ]
            ).toEqual(false)
        })

        it('only adds token and distinct_id if event_name is $snapshot', () => {
            posthog = posthogWith(
                {
                    api_host: 'https://custom.posthog.com',
                },
                overrides
            )

            expect(posthog.calculateEventProperties('$snapshot', { event: 'prop' }, new Date(), uuid)).toEqual({
                token: 'testtoken',
                event: 'prop',
                distinct_id: 'abc',
                $config_defaults: 'unset',
            })
            expect(posthog.persistence.syncCookieProperties).toHaveBeenCalled()
            expect(posthog.sessionManager.checkAndGetSessionAndWindowId).not.toHaveBeenCalled()
        })

        it('calls sanitize_properties', () => {
            posthog = posthogWith(
                {
                    api_host: 'https://custom.posthog.com',
                    sanitize_properties: (props, event_name) => ({ token: props.token, event_name }),
                },
                overrides
            )

            expect(posthog.calculateEventProperties('custom_event', { event: 'prop' }, new Date(), uuid)).toEqual({
                event_name: 'custom_event',
                token: 'testtoken',
                $process_person_profile: false,
            })
        })

        it('calls sanitize_properties for $set_once', () => {
            posthog = posthogWith(
                {
                    api_host: 'https://custom.posthog.com',
                    sanitize_properties: (props, event_name) => ({ token: props.token, event_name, ...props }),
                },
                overrides
            )

            posthog.persistence.get_initial_props = () => ({ initial: 'prop' })
            posthog.sessionPropsManager.getSetOnceProps = () => ({ session: 'prop' })
            posthog.persistence.props[ENABLE_PERSON_PROCESSING] = true // person processing is needed for $set_once
            expect(posthog._calculate_set_once_properties({ key: 'prop' })).toEqual({
                event_name: '$set_once',
                token: undefined,
                initial: 'prop',
                session: 'prop',
                key: 'prop',
            })
        })

        describe('initial person props and $identify interaction', () => {
            const setupPosthogWithInitialProps = () => {
                posthog = posthogWith(
                    {
                        api_host: 'https://custom.posthog.com',
                    },
                    overrides
                )

                posthog.persistence.get_initial_props = () => ({
                    $initial_current_url: 'https://posthog.com',
                })
                posthog.sessionPropsManager.getSetOnceProps = () => ({})
                posthog.persistence.props[ENABLE_PERSON_PROCESSING] = true
                return posthog
            }

            it('$identify as first event includes initial props and marks as sent', () => {
                const posthog = setupPosthogWithInitialProps()
                expect(posthog._personProcessingSetOncePropertiesSent).toBe(false)

                const result = posthog._calculate_set_once_properties(undefined, true, true)
                expect(result).toEqual({ $initial_current_url: 'https://posthog.com' })
                expect(posthog._personProcessingSetOncePropertiesSent).toBe(true)
            })

            it('$identify after another event has already sent props still includes initial props', () => {
                const posthog = setupPosthogWithInitialProps()

                // First normal event sends and marks initial props
                const firstResult = posthog._calculate_set_once_properties(undefined, true, false)
                expect(firstResult).toEqual({ $initial_current_url: 'https://posthog.com' })
                expect(posthog._personProcessingSetOncePropertiesSent).toBe(true)

                // $identify still includes them even though they've been sent
                const identifyResult = posthog._calculate_set_once_properties(undefined, true, true)
                expect(identifyResult).toEqual({ $initial_current_url: 'https://posthog.com' })
            })

            it('normal event after initial props have been sent does not include them', () => {
                const posthog = setupPosthogWithInitialProps()

                // First event sends initial props
                posthog._calculate_set_once_properties(undefined, true, false)
                expect(posthog._personProcessingSetOncePropertiesSent).toBe(true)

                // Second normal event should NOT include initial props
                const result = posthog._calculate_set_once_properties(undefined, true, false)
                expect(result).toBeUndefined()
            })
        })

        it('saves $snapshot data and token for $snapshot events', () => {
            posthog = posthogWith({}, overrides)

            expect(posthog.calculateEventProperties('$snapshot', { $snapshot_data: {} }, new Date(), uuid)).toEqual({
                token: 'testtoken',
                $snapshot_data: {},
                distinct_id: 'abc',
                $config_defaults: 'unset',
            })
        })

        it("doesn't modify properties passed into it", () => {
            const properties = { prop1: 'val1', prop2: 'val2' }

            posthog.calculateEventProperties('custom_event', properties, new Date(), uuid)

            expect(Object.keys(properties)).toEqual(['prop1', 'prop2'])
        })

        it('adds page title to $pageview', () => {
            document!.title = 'test'

            expect(posthog.calculateEventProperties('$pageview', {}, new Date(), uuid)).toEqual(
                expect.objectContaining({ title: 'test' })
            )
        })

        it('includes pageview id from previous pageview', () => {
            const pageview1Properties = posthog.calculateEventProperties('$pageview', {}, new Date(), 'pageview-id-1')
            expect(pageview1Properties.$pageview_id).toEqual('pageview-id-1')

            const event1Properties = posthog.calculateEventProperties('custom event', {}, new Date(), 'event-id-1')
            expect(event1Properties.$pageview_id).toEqual('pageview-id-1')

            const pageview2Properties = posthog.calculateEventProperties('$pageview', {}, new Date(), 'pageview-id-2')
            expect(pageview2Properties.$pageview_id).toEqual('pageview-id-2')
            expect(pageview2Properties.$prev_pageview_id).toEqual('pageview-id-1')

            const event2Properties = posthog.calculateEventProperties('custom event', {}, new Date(), 'event-id-2')
            expect(event2Properties.$pageview_id).toEqual('pageview-id-2')

            const pageleaveProperties = posthog.calculateEventProperties('$pageleave', {}, new Date(), 'pageleave-id')
            expect(pageleaveProperties.$pageview_id).toEqual('pageview-id-2')
            expect(pageleaveProperties.$prev_pageview_id).toEqual('pageview-id-2')
        })
    })

    describe('_handle_unload()', () => {
        it.each([
            ['default', undefined, '/e/', '/s/'],
            [
                'rewritten',
                (url: URL) => new URL(url.pathname === '/e/' ? '/proxy/events' : '/proxy/replay', url),
                '/proxy/events',
                '/proxy/replay',
            ],
        ] as const)(
            'attempts events before replay on unload with %s endpoints',
            (_, rewriteRequestPath, eventPath, replayPath) => {
                const posthog = posthogWith({
                    capture_pageview: false,
                    capture_pageleave: false,
                    request_batching: true,
                    rewriteRequestPath,
                })
                const replayURL = posthog.requestRouter.endpointFor('api', '/s/')
                posthog.capture('$snapshot', { $session_id: 'session-a' }, { _batchKey: 'recordings', _url: replayURL })
                posthog.capture('analytics-event')
                expect(posthog._send_retriable_request).not.toHaveBeenCalled()

                posthog._handle_unload()

                expect(posthog._send_retriable_request).toHaveBeenCalledTimes(2)
                expect(posthog._send_retriable_request).toHaveBeenNthCalledWith(
                    1,
                    expect.objectContaining({
                        url: 'https://us.i.posthog.com' + eventPath,
                        data: [expect.objectContaining({ event: 'analytics-event' })],
                    }),
                    'sendBeacon'
                )
                expect(posthog._send_retriable_request).toHaveBeenNthCalledWith(
                    2,
                    expect.objectContaining({
                        url: 'https://us.i.posthog.com' + replayPath,
                        data: [expect.objectContaining({ event: '$snapshot' })],
                    }),
                    'sendBeacon'
                )
            }
        )

        it('captures $pageleave', () => {
            const posthog = posthogWith(
                {
                    capture_pageview: true,
                    capture_pageleave: 'if_capture_pageview',
                    request_batching: true,
                },
                { capture: vi.fn() }
            )

            posthog._handle_unload()

            expect(posthog.capture).toHaveBeenCalledWith('$pageleave')
        })

        it('captures $pageleave when capture_pageview is set to history_change', () => {
            const posthog = posthogWith(
                {
                    capture_pageview: 'history_change',
                    capture_pageleave: 'if_capture_pageview',
                    request_batching: true,
                },
                { capture: vi.fn() }
            )

            posthog._handle_unload()

            expect(posthog.capture).toHaveBeenCalledWith('$pageleave')
        })

        it('captures $pageleave when capture_pageview uses granular options', () => {
            const posthog = posthogWith(
                {
                    capture_pageview: { search: true },
                    capture_pageleave: 'if_capture_pageview',
                    request_batching: true,
                },
                { capture: vi.fn() }
            )

            posthog._handle_unload()

            expect(posthog.capture).toHaveBeenCalledWith('$pageleave')
        })

        it('does not capture $pageleave when capture_pageview=false and capture_pageleave=if_capture_pageview', () => {
            const posthog = posthogWith(
                {
                    capture_pageview: false,
                    capture_pageleave: 'if_capture_pageview',
                    request_batching: true,
                },
                { capture: vi.fn() }
            )

            posthog._handle_unload()

            expect(posthog.capture).not.toHaveBeenCalled()
        })

        it('does capture $pageleave when capture_pageview=false and capture_pageleave=true', () => {
            const posthog = posthogWith(
                {
                    capture_pageview: false,
                    capture_pageleave: true,
                    request_batching: true,
                },
                { capture: vi.fn() }
            )

            posthog._handle_unload()

            expect(posthog.capture).toHaveBeenCalledWith('$pageleave')
        })

        it('masks percent-encoded custom personal data query keys on $pageleave', () => {
            const originalHref = window.location.href
            window.history.replaceState({}, '', '/callback?%61ccess_token=secret1&access%5Ftoken=secret2&keep=ok')
            try {
                const enqueue = vi.fn()
                const posthog = posthogWith(
                    {
                        capture_pageview: false,
                        capture_pageleave: true,
                        mask_personal_data_properties: true,
                        custom_personal_data_properties: ['access_token'],
                        request_batching: true,
                    },
                    { _requestQueue: { enqueue, unload: vi.fn() } as unknown as RequestQueue }
                )

                posthog._handle_unload()

                expect(enqueue).toHaveBeenCalledTimes(1)
                const queuedData = enqueue.mock.calls[0][0].data
                expect(queuedData.event).toBe('$pageleave')
                expect(queuedData.properties.$current_url).toBe(
                    `${window.location.origin}/callback?%61ccess_token=<masked>&access%5Ftoken=<masked>&keep=ok`
                )
            } finally {
                window.history.replaceState({}, '', originalHref)
            }
        })

        it('calls requestQueue unload', () => {
            const posthog = posthogWith(
                {
                    capture_pageview: true,
                    capture_pageleave: 'if_capture_pageview',
                    request_batching: true,
                },
                { _requestQueue: { enqueue: vi.fn(), unload: vi.fn() } as unknown as RequestQueue }
            )

            posthog._handle_unload()

            expect(posthog._requestQueue.unload).toHaveBeenCalledTimes(1)
        })

        it('drains logs via a sendBeacon flush', () => {
            const flushLogs = vi.fn()
            const posthog = posthogWith(
                {
                    capture_pageview: true,
                    capture_pageleave: 'if_capture_pageview',
                    request_batching: true,
                },
                { logs: { flushLogs } as unknown as PostHog['logs'] }
            )

            posthog._handle_unload()

            expect(flushLogs).toHaveBeenCalledWith('sendBeacon')
        })

        it('calls surveys.handlePageUnload when present', () => {
            const handlePageUnload = vi.fn()
            const posthog = posthogWith(
                {
                    capture_pageview: true,
                    capture_pageleave: 'if_capture_pageview',
                    request_batching: true,
                },
                { surveys: { handlePageUnload } as unknown as PostHog['surveys'] }
            )

            posthog._handle_unload()

            expect(handlePageUnload).toHaveBeenCalledTimes(1)
        })

        it('does not throw when a stale surveys instance is missing handlePageUnload', () => {
            // Version skew: a cached older lazy-loaded surveys chunk can yield a truthy
            // surveys instance whose prototype lacks handlePageUnload. Optional chaining alone
            // would still throw "handlePageUnload is not a function" here.
            const posthog = posthogWith(
                {
                    capture_pageview: true,
                    capture_pageleave: 'if_capture_pageview',
                    request_batching: true,
                },
                { capture: vi.fn(), surveys: {} as unknown as PostHog['surveys'] }
            )

            expect(() => posthog._handle_unload()).not.toThrow()
            // the rest of the unload path still runs
            expect(posthog.capture).toHaveBeenCalledWith('$pageleave')
        })

        describe('without batching', () => {
            it('captures $pageleave', () => {
                const posthog = posthogWith(
                    {
                        capture_pageview: true,
                        capture_pageleave: 'if_capture_pageview',
                        request_batching: false,
                    },
                    { capture: vi.fn() }
                )
                posthog._handle_unload()

                expect(posthog.capture).toHaveBeenCalledWith('$pageleave', null, { transport: 'sendBeacon' })
            })

            it('captures $pageleave when capture_pageview is set to history_change', () => {
                const posthog = posthogWith(
                    {
                        capture_pageview: 'history_change',
                        capture_pageleave: 'if_capture_pageview',
                        request_batching: false,
                    },
                    { capture: vi.fn() }
                )
                posthog._handle_unload()

                expect(posthog.capture).toHaveBeenCalledWith('$pageleave', null, { transport: 'sendBeacon' })
            })

            it('does not capture $pageleave when capture_pageview=false', () => {
                const posthog = posthogWith(
                    {
                        capture_pageview: false,
                        capture_pageleave: 'if_capture_pageview',
                        request_batching: false,
                    },
                    { capture: vi.fn() }
                )
                posthog._handle_unload()

                expect(posthog.capture).not.toHaveBeenCalled()
            })
        })
    })

    describe('_handle_visibility_change()', () => {
        const visibilityState = vi.spyOn(document, 'visibilityState', 'get')
        afterAll(() => visibilityState.mockRestore())

        it.each([
            ['hidden', 1],
            ['visible', 0],
        ] as const)('%s: flushes the queue %i times, without a $pageleave or unload', (state, flushes) => {
            const _requestQueue = { enqueue: vi.fn(), unload: vi.fn(), flush: vi.fn() } as unknown as RequestQueue
            const posthog = posthogWith({ capture_pageleave: true, request_batching: true }, { capture: vi.fn() })
            posthog._requestQueue = _requestQueue

            visibilityState.mockReturnValue(state)
            posthog._handle_visibility_change()

            expect(_requestQueue.flush).toHaveBeenCalledTimes(flushes)
            expect(_requestQueue.unload).not.toHaveBeenCalled()
            expect(posthog.capture).not.toHaveBeenCalled()
        })
    })

    describe('bootstrapping feature flags', () => {
        it('sets the right distinctID', () => {
            const posthog = posthogWith(
                {
                    token: 'bootstrap-distinctid-' + uuidv7(),
                    bootstrap: {
                        distinctID: 'abcd',
                    },
                },
                { capture: vi.fn() }
            )

            expect(posthog.get_distinct_id()).toBe('abcd')
            expect(posthog.get_property('$device_id')).toBe('abcd')
            expect(posthog.persistence.get_property(USER_STATE)).toBe('anonymous')

            posthog.identify('efgh')

            expect(posthog.capture).toHaveBeenCalledWith(
                '$identify',
                {
                    distinct_id: 'efgh',
                    $anon_distinct_id: 'abcd',
                },
                { $set: {}, $set_once: {} }
            )
        })

        it.each([null, undefined, ''])('preserves the persisted identity when distinctID is %j', (distinctID) => {
            const token = 'bootstrap-nullish-' + uuidv7()
            const first = posthogWith({ token })
            const posthog = posthogWith({
                token,
                bootstrap: { distinctID },
            })

            expect(posthog.get_distinct_id()).toBe(first.get_distinct_id())
            expect(posthog.get_property('$device_id')).toBe(first.get_property('$device_id'))
            expect(posthog.persistence.get_property(USER_STATE)).toBe('anonymous')
        })

        it('treats identified distinctIDs appropriately', () => {
            const posthog = posthogWith(
                {
                    token: 'bootstrap-identified-' + uuidv7(),
                    bootstrap: {
                        distinctID: 'abcd',
                        isIdentifiedID: true,
                    },
                    get_device_id: () => 'og-device-id',
                },
                { capture: vi.fn() }
            )

            expect(posthog.get_distinct_id()).toBe('abcd')
            expect(posthog.get_property('$device_id')).toBe('og-device-id')
            expect(posthog.persistence.get_property(USER_STATE)).toBe('identified')

            posthog.identify('efgh')
            expect(posthog.capture).not.toHaveBeenCalled()
        })

        describe('device ID of an identified user across page loads', () => {
            const bootstrap = { distinctID: 'user-123', isIdentifiedID: true }
            const deviceIdAfterLoad = (config: Partial<PostHogConfig>) => posthogWith(config).get_property('$device_id')

            it.each<[string, Partial<PostHogConfig>]>([
                ['bootstrap', { bootstrap }],
                ['identity_distinct_id', { identity_distinct_id: 'user-123', identity_hash: 'hash' }],
            ])('stays the ID of the anonymous visitor with %s', (_, config) => {
                const token = 'device-id-reload-' + uuidv7()
                const anonymousDeviceId = deviceIdAfterLoad({ token })

                const deviceIds = [1, 2, 3].map(() => deviceIdAfterLoad({ token, ...config }))

                expect(deviceIds).toEqual([anonymousDeviceId, anonymousDeviceId, anonymousDeviceId])
            })

            it('stays the ID that reset(true) created', () => {
                const token = 'device-id-reset-' + uuidv7()
                const posthog = posthogWith({ token, bootstrap })
                const originalDeviceId = posthog.get_property('$device_id')
                posthog.reset(true)
                const newDeviceId = posthog.get_property('$device_id')

                const deviceIds = [1, 2].map(() => deviceIdAfterLoad({ token, bootstrap }))

                expect(newDeviceId).not.toBe(originalDeviceId)
                expect(deviceIds).toEqual([newDeviceId, newDeviceId])
            })

            it('stays the first ID from a get_device_id that returns a new one each time', () => {
                const token = 'device-id-custom-' + uuidv7()
                let calls = 0
                const get_device_id = () => `custom-${++calls}`

                const deviceIds = [1, 2].map(() => deviceIdAfterLoad({ token, bootstrap, get_device_id }))

                expect(deviceIds).toEqual(['custom-1', 'custom-1'])
            })

            it('is replaced once if an earlier bootstrap without isIdentifiedID stored the ID of the user', () => {
                const token = 'device-id-same-' + uuidv7()
                expect(deviceIdAfterLoad({ token, bootstrap: { distinctID: 'user-123' } })).toBe('user-123')

                const [deviceId, ...nextDeviceIds] = [1, 2, 3].map(() => deviceIdAfterLoad({ token, bootstrap }))

                expect(deviceId).toMatch(/^[0-9a-f-]{36}$/)
                expect(nextDeviceIds).toEqual([deviceId, deviceId])
            })
        })

        it('sets the right feature flags', () => {
            const posthog = posthogWith({
                bootstrap: {
                    featureFlags: {
                        multivariant: 'variant-1',
                        enabled: true,
                        disabled: false,
                        // TODO why are we testing that undefined is passed through?
                        undef: undefined as unknown as string | boolean,
                    },
                },
            })

            expect(posthog.get_distinct_id()).not.toBe('abcd')
            expect(posthog.get_distinct_id()).not.toEqual(undefined)
            expect(posthog.getFeatureFlag('multivariant')).toBe('variant-1')
            expect(posthog.getFeatureFlag('disabled')).toBe(false)
            expect(posthog.getFeatureFlag('undef')).toBe(undefined)
            expect(posthog.featureFlags.getFlagVariants()).toEqual({
                multivariant: 'variant-1',
                enabled: true,
                disabled: false,
            })
        })

        it('sets the right feature flag payloads', () => {
            const posthog = posthogWith({
                bootstrap: {
                    featureFlags: {
                        multivariant: 'variant-1',
                        enabled: true,
                        jsonString: true,
                        disabled: false,
                        // TODO why are we testing that undefined is passed through?
                        undef: undefined as unknown as string | boolean,
                    },
                    featureFlagPayloads: {
                        multivariant: 'some-payload',
                        enabled: {
                            another: 'value',
                        },
                        disabled: 'should not show',
                        undef: 200,
                        jsonString: '{"a":"payload"}',
                    },
                },
            })

            expect(posthog.getFeatureFlagPayload('multivariant')).toBe('some-payload')
            expect(posthog.getFeatureFlagPayload('enabled')).toEqual({ another: 'value' })
            expect(posthog.getFeatureFlagPayload('jsonString')).toEqual({ a: 'payload' })
            expect(posthog.getFeatureFlagPayload('disabled')).toBe(undefined)
            expect(posthog.getFeatureFlagPayload('undef')).toBe(undefined)
        })

        it.each([
            {},
            { distinctID: null, isIdentifiedID: null, featureFlags: null, featureFlagPayloads: null, sessionID: null },
        ])('does nothing when bootstrap is %j', (bootstrap) => {
            // memory persistence with an empty bootstrap is the exact volatile-identity case the init
            // warning covers, so allow that console.warn here instead of failing on it.
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
            const posthog = posthogWith({
                bootstrap,
                persistence: 'memory',
            })
            warnSpy.mockRestore()

            expect(posthog.get_distinct_id()).toEqual(expect.any(String))
            expect(posthog.getFeatureFlag('multivariant')).toBe(undefined)
            expect(mockLogger.warn).toHaveBeenCalledWith(
                expect.stringContaining('getFeatureFlag for key "multivariant" failed')
            )
            expect(posthog.getFeatureFlag('disabled')).toBe(undefined)
            expect(posthog.getFeatureFlag('undef')).toBe(undefined)
            expect(posthog.featureFlags.getFlagVariants()).toEqual({})
        })

        it('onFeatureFlags should be called immediately with active bootstrapped flags', () => {
            const callback = vi.fn()
            const posthog = posthogWith({
                bootstrap: {
                    featureFlags: { multivariant: 'variant-1', disabled: false },
                },
            })

            posthog.featureFlags.onFeatureFlags(callback)
            expect(callback).toHaveBeenCalledWith(['multivariant'], { multivariant: 'variant-1' })
        })

        it('onFeatureFlags should not be called immediately if feature flags bootstrap is empty', () => {
            let called = false

            const posthog = posthogWith({
                bootstrap: {
                    featureFlags: {},
                },
            })

            posthog.featureFlags.onFeatureFlags(() => (called = true))
            expect(called).toEqual(false)
        })

        it('onFeatureFlags should not be called immediately if feature flags bootstrap is undefined', () => {
            let called = false

            const posthog = posthogWith({
                bootstrap: {
                    featureFlags: undefined,
                },
            })

            posthog.featureFlags.onFeatureFlags(() => (called = true))
            expect(called).toEqual(false)
        })

        describe('auto-identify on bootstrap', () => {
            afterEach(() => {
                vi.restoreAllMocks()
            })

            it('calls identify when bootstrap has identified distinctID that differs from persisted anonymous ID', () => {
                const token = 'auto-identify-test-' + uuidv7()

                // First instance creates an anonymous user in persistence
                const first = posthogWith({ token })
                expect(first.get_distinct_id()).toBeTruthy()
                expect(first.persistence.get_property(USER_STATE)).toBe('anonymous')

                const identifySpy = vi.spyOn(PostHog.prototype, 'identify')
                const captureSpy = vi.spyOn(PostHog.prototype, 'capture')

                // Second instance bootstraps with an identified user
                const second = posthogWith({
                    token,
                    bootstrap: {
                        distinctID: 'user-123',
                        isIdentifiedID: true,
                    },
                })

                expect(identifySpy).toHaveBeenCalledWith('user-123')
                expect(second.get_distinct_id()).toBe('user-123')
                expect(second.persistence.get_property(USER_STATE)).toBe('identified')

                // Verify the $identify event includes the anonymous-to-identified mapping
                const captureCall = captureSpy.mock.calls.find((call) => call[0] === '$identify')
                expect(captureCall).toBeDefined()
                expect(captureCall![1]).toMatchObject({
                    distinct_id: 'user-123',
                    $anon_distinct_id: expect.any(String),
                })

                // Subsequent identify with the same ID should be a no-op
                identifySpy.mockClear()
                second.identify('user-123')
                // identify is called but since distinct_id matches, no $identify event fires
                expect(second.get_distinct_id()).toBe('user-123')
            })

            it('does not call identify when bootstrap distinctID matches persisted ID', () => {
                const token = 'auto-identify-same-' + uuidv7()

                // First instance creates an anonymous user
                const first = posthogWith({ token })
                const anonId = first.get_distinct_id()

                const identifySpy = vi.spyOn(PostHog.prototype, 'identify')

                // Second instance bootstraps with the same anonymous ID
                posthogWith({
                    token,
                    bootstrap: {
                        distinctID: anonId,
                        isIdentifiedID: true,
                    },
                })

                expect(identifySpy).not.toHaveBeenCalled()
            })

            it.each([
                { isIdentifiedID: false, description: 'false' },
                { isIdentifiedID: undefined, description: 'omitted' },
            ])('does not call identify when isIdentifiedID is $description', ({ isIdentifiedID }) => {
                const token = 'auto-identify-non-true-' + uuidv7()

                // First instance creates an anonymous user
                posthogWith({ token })

                const identifySpy = vi.spyOn(PostHog.prototype, 'identify')

                // Second instance bootstraps with isIdentifiedID that is not true
                posthogWith({
                    token,
                    bootstrap: {
                        distinctID: 'user-456',
                        ...(!isUndefined(isIdentifiedID) && { isIdentifiedID }),
                    },
                })

                expect(identifySpy).not.toHaveBeenCalled()
            })

            it('does not call identify when there is no existing persisted ID (first visit)', () => {
                const token = 'auto-identify-first-visit-' + uuidv7()

                const identifySpy = vi.spyOn(PostHog.prototype, 'identify')

                // First visit with bootstrap - no prior persistence
                const posthog = posthogWith({
                    token,
                    bootstrap: {
                        distinctID: 'user-789',
                        isIdentifiedID: true,
                    },
                })

                expect(identifySpy).not.toHaveBeenCalled()
                expect(posthog.get_distinct_id()).toBe('user-789')
                expect(posthog.persistence.get_property(USER_STATE)).toBe('identified')
            })

            it('does not call identify when existing user is already identified', () => {
                const token = 'auto-identify-already-id-' + uuidv7()

                // First instance: create and identify a user
                const first = posthogWith({ token }, { capture: vi.fn() })
                first.identify('existing-user')
                expect(first.persistence.get_property(USER_STATE)).toBe('identified')

                const identifySpy = vi.spyOn(PostHog.prototype, 'identify')

                // Second instance bootstraps with a different identified user
                const second = posthogWith({
                    token,
                    bootstrap: {
                        distinctID: 'new-user',
                        isIdentifiedID: true,
                    },
                })

                // Should NOT auto-identify because user was already identified
                expect(identifySpy).not.toHaveBeenCalled()

                // Existing identity should be preserved (bootstrap should NOT silently switch identities)
                expect(second.get_distinct_id()).toBe('existing-user')
                expect(second.persistence.get_property(USER_STATE)).toBe('identified')
            })
        })
    })

    describe('init()', () => {
        vi.spyOn(window, 'window', 'get')

        beforeEach(() => {
            vi.spyOn(window.console, 'warn').mockImplementation(() => {})
            vi.spyOn(window.console, 'error').mockImplementation(() => {})
        })

        it('can set an xhr error handler', () => {
            const fakeOnXHRError = vi.fn()
            const posthog = posthogWith({
                on_xhr_error: fakeOnXHRError,
            })
            expect(posthog.config.on_xhr_error).toBe(fakeOnXHRError)
        })

        it('should not fail with recursive object in config', () => {
            // this will happen if people are passing e.g. window.analytics
            const config: Record<string, any> = {
                debug: true,
            }
            config.recursive = config
            posthogWith(config as Partial<PostHogConfig>)
        })

        it.each([true, false])('respects startup flags disabled=%s', async (disabled) => {
            const requests = vi.spyOn(PostHog.prototype, '_send_request').mockImplementation(() => {})
            let instance: PostHog | undefined
            try {
                instance = await createPosthogInstance(uuidv7(), {
                    advanced_disable_flags: disabled,
                    capture_pageview: false,
                })
                vi.advanceTimersByTime(10)
                expect(requests.mock.calls.filter(([request]) => request.url.includes('/flags/'))).toHaveLength(
                    disabled ? 0 : 1
                )
            } finally {
                await instance?.shutdown()
                requests.mockRestore()
            }
        })

        describe('device id behavior', () => {
            let uninitialisedPostHog: PostHog
            beforeEach(() => {
                uninitialisedPostHog = defaultPostHog()
            })

            it('sets a random UUID as distinct_id/$device_id if distinct_id is unset', () => {
                uninitialisedPostHog.persistence = {
                    props: { distinct_id: undefined },
                } as unknown as PostHogPersistence
                const posthog = uninitialisedPostHog.init(
                    uuidv7(),
                    {
                        get_device_id: (uuid) => uuid,
                    },
                    uuidv7()
                )!

                expect(posthog.persistence!.props).toMatchObject({
                    $device_id: expect.stringMatching(/^[0-9a-f-]+$/),
                    distinct_id: expect.stringMatching(/^[0-9a-f-]+$/),
                })

                expect(posthog.persistence!.props.$device_id).toEqual(posthog.persistence!.props.distinct_id)
            })

            it('preserves persisted distinct_id and $device_id when recreating a client', async () => {
                const token = uuidv7()
                const original = await createPosthogInstance(token, { persistence: 'localStorage' })
                original.register({ distinct_id: 'existing-id', $device_id: 'existing-device' })
                const getDeviceId = vi.fn((uuid) => uuid)
                const restored = new PostHog().init(
                    token,
                    { ...original.config, get_device_id: getDeviceId, loaded: () => {} },
                    uuidv7()
                )!
                try {
                    expect(restored).not.toBe(original)
                    expect(restored.persistence!.props).toMatchObject({
                        distinct_id: 'existing-id',
                        $device_id: 'existing-device',
                    })
                    expect(getDeviceId).not.toHaveBeenCalled()
                } finally {
                    restored.persistence!.clear()
                    await original.shutdown()
                    await restored.shutdown()
                }
            })

            it.each([
                [null, 'localStorage'],
                [false, 'localStorage'],
                [{}, 'localStorage'],
                [null, 'cookie'],
                [null, 'localStorage+cookie'],
            ] as const)(
                'replaces a persisted %j distinct_id with an anonymous ID (%s)',
                async (storedDistinctId, persistence) => {
                    const token = uuidv7()
                    const storageKey = `ph_${token}_posthog`
                    const stored = JSON.stringify({ distinct_id: storedDistinctId, $device_id: storedDistinctId })
                    if (persistence === 'cookie') {
                        document.cookie = `${storageKey}=${encodeURIComponent(stored)}; path=/`
                    } else {
                        window.localStorage.setItem(storageKey, stored)
                    }
                    const beforeSend = vi.fn().mockReturnValue(null)
                    const posthog = await createPosthogInstance(token, { persistence, before_send: beforeSend })
                    try {
                        posthog.capture('test-event')

                        const distinctId = posthog.get_distinct_id()
                        expect(distinctId).toEqual(expect.stringMatching(/^[0-9a-f-]+$/))
                        expect(posthog.get_property('$device_id')).toEqual(distinctId)
                        expect(posthog.persistence!.get_property(USER_STATE)).toEqual('anonymous')
                        expect(beforeSend).toHaveBeenCalledWith(
                            expect.objectContaining({
                                event: 'test-event',
                                properties: expect.objectContaining({ distinct_id: distinctId }),
                            })
                        )
                    } finally {
                        posthog.persistence!.clear()
                        document.cookie = `${storageKey}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`
                        await posthog.shutdown()
                    }
                }
            )

            it.each(['undefined', 'null', 'NULL', 'distinct_id', 'DistinctId', COOKIELESS_SENTINEL_VALUE])(
                'replaces a persisted %j distinct_id that identify() would reject',
                async (storedDistinctId) => {
                    const token = uuidv7()
                    window.localStorage.setItem(
                        `ph_${token}_posthog`,
                        JSON.stringify({ distinct_id: storedDistinctId, $device_id: 'existing-device' })
                    )
                    const posthog = await createPosthogInstance(token, { persistence: 'localStorage' })
                    try {
                        expect(posthog.get_distinct_id()).toEqual(expect.stringMatching(/^[0-9a-f-]+$/))
                        expect(posthog.get_property('$device_id')).toEqual('existing-device')
                        expect(posthog.persistence!.get_property(USER_STATE)).toEqual('anonymous')
                    } finally {
                        posthog.persistence!.clear()
                        await posthog.shutdown()
                    }
                }
            )

            it('does not send a persisted placeholder distinct_id as $anon_distinct_id for an identified bootstrap', async () => {
                const token = uuidv7()
                window.localStorage.setItem(
                    `ph_${token}_posthog`,
                    JSON.stringify({ distinct_id: 'undefined', $device_id: 'undefined', $user_state: 'anonymous' })
                )
                const beforeSend = vi.fn().mockReturnValue(null)
                const posthog = await createPosthogInstance(token, {
                    persistence: 'localStorage',
                    before_send: beforeSend,
                    bootstrap: { distinctID: 'bootstrap-user', isIdentifiedID: true },
                })
                try {
                    expect(posthog.get_distinct_id()).toEqual('bootstrap-user')
                    expect(posthog.persistence!.get_property(USER_STATE)).toEqual('identified')
                    expect(beforeSend).not.toHaveBeenCalledWith(expect.objectContaining({ event: '$identify' }))
                } finally {
                    posthog.persistence!.clear()
                    await posthog.shutdown()
                }
            })

            it('replaces a templated "undefined" bootstrap distinctID with an anonymous ID', async () => {
                const posthog = await createPosthogInstance(uuidv7(), {
                    persistence: 'memory',
                    bootstrap: { distinctID: String(undefined), isIdentifiedID: true },
                })
                try {
                    expect(posthog.get_distinct_id()).toEqual(expect.stringMatching(/^[0-9a-f-]+$/))
                    expect(posthog.persistence!.get_property(USER_STATE)).toEqual('anonymous')
                } finally {
                    await posthog.shutdown()
                }
            })

            it('keeps the cookieless sentinel distinct_id in cookieless mode', async () => {
                const posthog = await createPosthogInstance(uuidv7(), { cookieless_mode: 'always' })
                try {
                    expect(posthog.get_distinct_id()).toEqual(COOKIELESS_SENTINEL_VALUE)
                } finally {
                    await posthog.shutdown()
                }
            })

            it('keeps a persisted distinct_id that only resembles a placeholder', async () => {
                const token = uuidv7()
                window.localStorage.setItem(
                    `ph_${token}_posthog`,
                    JSON.stringify({ distinct_id: 'null-user', $device_id: 'existing-device' })
                )
                const posthog = await createPosthogInstance(token, { persistence: 'localStorage' })
                try {
                    expect(posthog.get_distinct_id()).toEqual('null-user')
                } finally {
                    posthog.persistence!.clear()
                    await posthog.shutdown()
                }
            })

            it('replaces a persisted non-finite numeric distinct_id', async () => {
                const token = uuidv7()
                window.localStorage.setItem(`ph_${token}_posthog`, '{"distinct_id":1e999}')
                const posthog = await createPosthogInstance(token, { persistence: 'localStorage' })
                try {
                    expect(posthog.get_distinct_id()).toEqual(expect.stringMatching(/^[0-9a-f-]+$/))
                } finally {
                    posthog.persistence!.clear()
                    await posthog.shutdown()
                }
            })

            it('uses an identified bootstrap distinctID over an invalid persisted identified distinct_id', async () => {
                const token = uuidv7()
                window.localStorage.setItem(
                    `ph_${token}_posthog`,
                    JSON.stringify({ distinct_id: false, $device_id: false, $user_state: 'identified' })
                )
                const posthog = await createPosthogInstance(token, {
                    persistence: 'localStorage',
                    bootstrap: { distinctID: 'bootstrap-user', isIdentifiedID: true },
                })
                try {
                    expect(posthog.get_distinct_id()).toEqual('bootstrap-user')
                    expect(posthog.persistence!.get_property(USER_STATE)).toEqual('identified')
                } finally {
                    posthog.persistence!.clear()
                    await posthog.shutdown()
                }
            })

            it('keeps a valid persisted $device_id when an identified bootstrap replaces an invalid distinct_id', async () => {
                const token = uuidv7()
                window.localStorage.setItem(
                    `ph_${token}_posthog`,
                    JSON.stringify({ distinct_id: null, $device_id: 'stored-device' })
                )
                const posthog = await createPosthogInstance(token, {
                    persistence: 'localStorage',
                    bootstrap: { distinctID: 'bootstrap-user', isIdentifiedID: true },
                })
                try {
                    expect(posthog.get_distinct_id()).toEqual('bootstrap-user')
                    expect(posthog.get_property('$device_id')).toEqual('stored-device')
                } finally {
                    posthog.persistence!.clear()
                    await posthog.shutdown()
                }
            })

            it('keeps a valid shared-cookie distinct_id written while the replacement ID is generated', async () => {
                const token = uuidv7()
                const storageKey = `ph_${token}_posthog`
                document.cookie = `${storageKey}=${encodeURIComponent(JSON.stringify({ distinct_id: null }))}; path=/`
                const posthog = await createPosthogInstance(token, {
                    persistence: 'localStorage+cookie',
                    cookieWinsOnConflict: true,
                    get_device_id: (uuid) => {
                        document.cookie = `${storageKey}=${encodeURIComponent(
                            JSON.stringify({
                                distinct_id: 'sibling-user',
                                $device_id: 'sibling-device',
                                $user_state: 'identified',
                            })
                        )}; path=/`
                        return uuid
                    },
                })
                try {
                    expect(posthog.get_distinct_id()).toEqual('sibling-user')
                    expect(posthog.get_property('$device_id')).toEqual('sibling-device')
                    expect(posthog.persistence!.get_property(USER_STATE)).toEqual('identified')
                } finally {
                    posthog.persistence!.clear()
                    document.cookie = `${storageKey}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`
                    await posthog.shutdown()
                }
            })

            it('keeps a valid persisted $device_id when replacing an invalid distinct_id', async () => {
                const token = uuidv7()
                window.localStorage.setItem(
                    `ph_${token}_posthog`,
                    JSON.stringify({ distinct_id: null, $device_id: 'existing-device' })
                )
                const posthog = await createPosthogInstance(token, { persistence: 'localStorage' })
                try {
                    expect(posthog.get_distinct_id()).toEqual(expect.stringMatching(/^[0-9a-f-]+$/))
                    expect(posthog.get_property('$device_id')).toEqual('existing-device')
                } finally {
                    posthog.persistence!.clear()
                    await posthog.shutdown()
                }
            })

            it.each([undefined, { distinctID: 'bootstrap-anon' }] as const)(
                'drops state bound to the previous identity when replacing an invalid distinct_id (bootstrap %j)',
                async (bootstrap) => {
                    const token = uuidv7()
                    window.localStorage.setItem(
                        `ph_${token}_posthog`,
                        JSON.stringify({
                            distinct_id: null,
                            $device_id: 'existing-device',
                            $user_id: 'old-user',
                            $user_state: 'identified',
                            $groups: { company: 'acme' },
                            $stored_group_properties: { company: { name: 'Acme' } },
                            $stored_person_properties: { email: 'old@example.com' },
                            $epp: true,
                            __alias: 'old-alias',
                            $enabled_feature_flags: { beta: true },
                            $active_feature_flags: ['beta'],
                            $feature_flag_payloads: { beta: 'old-user-payload' },
                            plan: 'pro',
                        })
                    )
                    const beforeSend = vi.fn().mockReturnValue(null)
                    const posthog = await createPosthogInstance(token, {
                        persistence: 'localStorage',
                        person_profiles: 'identified_only',
                        before_send: beforeSend,
                        bootstrap,
                    })
                    try {
                        posthog.capture('test-event')

                        const properties = beforeSend.mock.calls.find(([event]) => event.event === 'test-event')![0]
                            .properties
                        expect(properties).not.toHaveProperty('$user_id')
                        expect(properties).not.toHaveProperty('$groups')
                        expect(properties).not.toHaveProperty('$active_feature_flags')
                        expect(properties).not.toHaveProperty('$feature/beta')
                        expect(properties.$process_person_profile).toBe(false)
                        // An anonymous bootstrap ID doubles as the device ID, as on a fresh install.
                        expect(properties.$device_id).toEqual(bootstrap?.distinctID ?? 'existing-device')
                        // Unlike reset(), the repair keeps super properties registered by app code.
                        expect(properties.plan).toEqual('pro')
                        expect(posthog.getFeatureFlag('beta')).toBeUndefined()
                        expect(posthog.persistence!.props).not.toHaveProperty('$stored_person_properties')
                        expect(posthog.persistence!.props).not.toHaveProperty('$stored_group_properties')
                        expect(posthog.persistence!.props).not.toHaveProperty('__alias')
                    } finally {
                        posthog.persistence!.clear()
                        await posthog.shutdown()
                    }
                }
            )

            it('keeps identity-bound state when the persisted distinct_id is valid', async () => {
                const token = uuidv7()
                window.localStorage.setItem(
                    `ph_${token}_posthog`,
                    JSON.stringify({
                        distinct_id: 'old-user',
                        $user_id: 'old-user',
                        $user_state: 'identified',
                        $groups: { company: 'acme' },
                    })
                )
                const posthog = await createPosthogInstance(token, { persistence: 'localStorage' })
                try {
                    expect(posthog.get_property('$user_id')).toEqual('old-user')
                    expect(posthog.getGroups()).toEqual({ company: 'acme' })
                } finally {
                    posthog.persistence!.clear()
                    await posthog.shutdown()
                }
            })

            it('uses config.get_device_id for uuid generation if passed', () => {
                const posthog = uninitialisedPostHog.init(
                    uuidv7(),
                    {
                        get_device_id: (uuid) => 'custom-' + uuid.slice(0, 8),
                        persistence: 'memory',
                    },
                    uuidv7()
                )!

                expect(posthog.persistence!.props).toMatchObject({
                    $device_id: expect.stringMatching(/^custom-[0-9a-f-]+$/),
                    distinct_id: expect.stringMatching(/^custom-[0-9a-f-]+$/),
                })
            })
        })
    })

    describe('skipped init()', () => {
        it('capture() does not throw', () => {
            expect(() => defaultPostHog().capture('$pageview')).not.toThrow()

            expect(mockLogger.uninitializedWarning).toHaveBeenCalledWith('posthog.capture')
        })

        it('identify(), reset() and shutdown() warn that the client is uninitialized', async () => {
            const posthog = new PostHog()

            posthog.identify('user')
            posthog.reset()
            await posthog.shutdown()

            expect(mockLogger.uninitializedWarning).toHaveBeenCalledWith('posthog.identify')
            expect(mockLogger.uninitializedWarning).toHaveBeenCalledWith('posthog.reset')
            expect(mockLogger.uninitializedWarning).toHaveBeenCalledWith('posthog.shutdown')
        })
    })

    describe('after init()', () => {
        it('identify(), capture(), reset() and shutdown() do not warn about an uninitialized client', async () => {
            const posthog = await createPosthogInstance(uuidv7(), { capture_pageview: false, persistence: 'memory' })
            mockLogger.uninitializedWarning.mockClear()

            posthog.identify('user')
            posthog.capture('event')
            posthog.reset()
            await posthog.shutdown()

            expect(mockLogger.uninitializedWarning).not.toHaveBeenCalled()
        })
    })

    describe('person properties for flags', () => {
        let posthog: PostHog

        beforeEach(() => {
            posthog = defaultPostHog().init(
                'testtoken',
                {
                    persistence: 'memory',
                    bootstrap: { distinctID: 'test-id' },
                },
                uuidv7()
            )!
            posthog.persistence!.clear()
            posthog.featureFlags.reset()
            posthog.featureFlags.reloadFeatureFlags = vi.fn()
        })

        it.each([
            [undefined, 1],
            [false, 0],
        ] as const)(
            'resets person properties for flags (reloadFeatureFlags=%s)',
            (reloadFeatureFlags, expectedCalls) => {
                posthog.setPersonPropertiesForFlags({ plan: 'pro' }, false)

                expect(posthog.persistence!.props['$stored_person_properties']).toEqual({ plan: 'pro' })

                posthog.resetPersonPropertiesForFlags(reloadFeatureFlags)

                expect(posthog.persistence!.props['$stored_person_properties']).toEqual(undefined)
                expect(posthog.featureFlags.reloadFeatureFlags).toHaveBeenCalledTimes(expectedCalls)
            }
        )
    })

    describe('group()', () => {
        let posthog: PostHog

        beforeEach(() => {
            posthog = defaultPostHog().init(
                'testtoken',
                {
                    persistence: 'memory',
                    bootstrap: { distinctID: 'test-id' },
                },
                uuidv7()
            )!
            posthog.persistence!.clear()
            posthog.featureFlags.reset()
            posthog.reloadFeatureFlags = vi.fn()
            posthog.featureFlags.reloadFeatureFlags = vi.fn()
            posthog.capture = vi.fn()
        })

        it('records info on groups', () => {
            posthog.group('organization', 'org::5')
            expect(posthog.getGroups()).toEqual({ organization: 'org::5' })

            posthog.group('organization', 'org::6')
            expect(posthog.getGroups()).toEqual({ organization: 'org::6' })

            posthog.group('instance', 'app.posthog.com')
            expect(posthog.getGroups()).toEqual({ organization: 'org::6', instance: 'app.posthog.com' })
        })

        it('records info on groupProperties for groups', () => {
            posthog.group('organization', 'org::5', { name: 'PostHog' })
            expect(posthog.getGroups()).toEqual({ organization: 'org::5' })

            expect(posthog.persistence!.props['$stored_group_properties']).toEqual({
                organization: { name: 'PostHog' },
            })

            posthog.group('organization', 'org::6')
            expect(posthog.getGroups()).toEqual({ organization: 'org::6' })
            expect(posthog.persistence!.props['$stored_group_properties']).toEqual({ organization: {} })

            posthog.group('instance', 'app.posthog.com')
            expect(posthog.getGroups()).toEqual({ organization: 'org::6', instance: 'app.posthog.com' })
            expect(posthog.persistence!.props['$stored_group_properties']).toEqual({ organization: {}, instance: {} })

            // now add properties to the group
            posthog.group('organization', 'org::7', { name: 'PostHog2' })
            expect(posthog.getGroups()).toEqual({ organization: 'org::7', instance: 'app.posthog.com' })
            expect(posthog.persistence!.props['$stored_group_properties']).toEqual({
                organization: { name: 'PostHog2' },
                instance: {},
            })

            posthog.group('instance', 'app.posthog.com', { a: 'b' })
            expect(posthog.getGroups()).toEqual({ organization: 'org::7', instance: 'app.posthog.com' })
            expect(posthog.persistence!.props['$stored_group_properties']).toEqual({
                organization: { name: 'PostHog2' },
                instance: { a: 'b' },
            })

            posthog.resetGroupPropertiesForFlags()
            expect(posthog.persistence!.props['$stored_group_properties']).toEqual(undefined)
        })

        it('sends $groupidentify for a new group even without properties', () => {
            posthog.group('organization', 'org::5')

            expect(posthog.capture).toHaveBeenCalledWith('$groupidentify', {
                $group_type: 'organization',
                $group_key: 'org::5',
            })
        })

        it('does not send $groupidentify when group already exists with same key and no properties', () => {
            posthog.group('organization', 'org::5')
            vi.mocked(posthog.capture).mockClear()

            posthog.group('organization', 'org::5')

            expect(posthog.capture).not.toHaveBeenCalled()
        })

        it('results in a reloadFeatureFlags call if group changes', () => {
            posthog.group('organization', 'org::5', { name: 'PostHog' })
            posthog.group('instance', 'app.posthog.com')
            posthog.group('organization', 'org::5')

            expect(
                vi.mocked(posthog.reloadFeatureFlags).mock.calls.length +
                    vi.mocked(posthog.featureFlags.reloadFeatureFlags).mock.calls.length
            ).toBe(2)
        })

        it('results in a reloadFeatureFlags call if group properties change', () => {
            posthog.group('organization', 'org::5')
            posthog.group('instance', 'app.posthog.com')
            posthog.group('organization', 'org::5', { name: 'PostHog' })
            posthog.group('instance', 'app.posthog.com')

            expect(
                vi.mocked(posthog.reloadFeatureFlags).mock.calls.length +
                    vi.mocked(posthog.featureFlags.reloadFeatureFlags).mock.calls.length
            ).toBe(3)
        })

        it('captures $groupidentify event with $group_set when properties provided', () => {
            posthog.group('organization', 'org::5', { group: 'property', foo: 5 })

            expect(posthog.capture).toHaveBeenCalledWith('$groupidentify', {
                $group_type: 'organization',
                $group_key: 'org::5',
                $group_set: {
                    group: 'property',
                    foo: 5,
                },
            })
        })

        it('sends $groupidentify with $group_set for an existing group when properties provided', () => {
            posthog.group('organization', 'org::5')
            vi.mocked(posthog.capture).mockClear()

            posthog.group('organization', 'org::5', { name: 'PostHog' })

            expect(posthog.capture).toHaveBeenCalledWith('$groupidentify', {
                $group_type: 'organization',
                $group_key: 'org::5',
                $group_set: { name: 'PostHog' },
            })
        })

        describe('subsequent capture calls', () => {
            beforeEach(() => {
                posthog = defaultPostHog().init(
                    'testtoken',
                    {
                        persistence: 'memory',
                        bootstrap: { distinctID: 'test-id' },
                    },
                    uuidv7()
                )!
                posthog.persistence!.clear()
                // mock this internal queue - not capture
                posthog._requestQueue = {
                    enqueue: vi.fn(),
                } as unknown as RequestQueue
            })

            it('sends group information in event properties', () => {
                posthog.group('organization', 'org::5')
                posthog.group('instance', 'app.posthog.com')

                posthog.capture('some_event', { prop: 5 })

                // 2 $groupidentify calls from group() + 1 some_event
                expect(posthog._requestQueue!.enqueue).toHaveBeenCalledTimes(3)

                const eventPayload = vi.mocked(posthog._requestQueue!.enqueue).mock.calls[2][0]
                // need to help TS know event payload data is not an array
                // oxlint-disable-next-line posthog-js/no-direct-array-check
                if (Array.isArray(eventPayload.data!)) {
                    throw new Error('')
                }
                expect(eventPayload.data!.event).toEqual('some_event')
                expect(eventPayload.data!.properties.$groups).toEqual({
                    organization: 'org::5',
                    instance: 'app.posthog.com',
                })
            })

            it('merges event-specific groups with registered groups', () => {
                posthog.group('company', 'company::5')
                posthog.capture('some_event', { $groups: { project: 'project::7' } })

                const eventPayload = vi.mocked(posthog._requestQueue!.enqueue).mock.calls[1][0]
                if (isArray(eventPayload.data!)) {
                    throw new Error('')
                }
                expect(eventPayload.data!.properties.$groups).toEqual({
                    company: 'company::5',
                    project: 'project::7',
                })
            })

            it('lets event-specific groups override registered groups without changing persistence', () => {
                posthog.group('project', 'project::5')
                posthog.capture('some_event', { $groups: { project: 'project::7' } })

                const eventPayload = vi.mocked(posthog._requestQueue!.enqueue).mock.calls[1][0]
                if (isArray(eventPayload.data!)) {
                    throw new Error('')
                }
                expect(eventPayload.data!.properties.$groups).toEqual({ project: 'project::7' })
                expect(posthog.getGroups()).toEqual({ project: 'project::5' })
            })

            it('allows an empty event-specific groups object to omit registered groups', () => {
                posthog.group('company', 'company::5')
                posthog.capture('some_event', { $groups: {} })

                const eventPayload = vi.mocked(posthog._requestQueue!.enqueue).mock.calls[1][0]
                if (isArray(eventPayload.data!)) {
                    throw new Error('')
                }
                expect(eventPayload.data!.properties.$groups).toEqual({})
            })
        })

        describe('error handling', () => {
            it('handles blank keys being passed', () => {
                ;(window as any).console.error = vi.fn()
                ;(window as any).console.warn = vi.fn()

                posthog.register = vi.fn()

                posthog.group(null as unknown as string, 'foo')
                posthog.group('organization', null as unknown as string)
                posthog.group('organization', undefined as unknown as string)
                posthog.group('organization', '')
                posthog.group('', 'foo')

                expect(posthog.register).not.toHaveBeenCalled()
            })
        })

        describe('reset group', () => {
            it('groups property is empty and reloads feature flags', () => {
                posthog.group('organization', 'org::5')
                posthog.group('instance', 'app.posthog.com', { group: 'property', foo: 5 })

                expect(posthog.persistence!.props['$groups']).toEqual({
                    organization: 'org::5',
                    instance: 'app.posthog.com',
                })

                expect(posthog.persistence!.props['$stored_group_properties']).toEqual({
                    organization: {},
                    instance: {
                        group: 'property',
                        foo: 5,
                    },
                })

                posthog.resetGroups()

                expect(posthog.persistence!.props['$groups']).toEqual({})
                expect(posthog.persistence!.props['$stored_group_properties']).toEqual(undefined)

                expect(
                    vi.mocked(posthog.reloadFeatureFlags).mock.calls.length +
                        vi.mocked(posthog.featureFlags.reloadFeatureFlags).mock.calls.length
                ).toBe(3)
            })
        })
    })

    describe('reset()', () => {
        it('preserves session-recording remote config across reset()', async () => {
            const posthog = await createPosthogInstance(uuidv7(), { persistence: 'memory' })

            // Simulate the recording remote config landing in persistence,
            // as RemoteConfigLoader would do after a /decide round trip.
            const remoteConfig = {
                cache_timestamp: Date.now(),
                enabled: true,
                endpoint: '/s/',
                sampleRate: 0.5,
                masking: { maskAllInputs: true },
                canvasRecording: { enabled: true, fps: 4, quality: '0.6' },
            }
            posthog.persistence!.register({ [SESSION_RECORDING_REMOTE_CONFIG]: remoteConfig })

            // And some user state that *should* be cleared.
            posthog.persistence!.register({ some_user_prop: 'should-be-gone' })

            posthog.reset()

            // Recording remote config survives — without this, start('session_id_changed')
            // bails on the next session rotation and the new session opens with no FullSnapshot.
            expect(posthog.persistence!.props[SESSION_RECORDING_REMOTE_CONFIG]).toEqual(remoteConfig)

            // User state is still cleared.
            expect(posthog.persistence!.props['some_user_prop']).toBeUndefined()
        })

        it('releases cookie synchronization suppression when device ID generation throws', async () => {
            const error = new Error('device id failed')
            const posthog = await createPosthogInstance(uuidv7(), {
                persistence: 'localStorage+cookie',
                cookieWinsOnConflict: true,
            })
            const endSuppression = vi.spyOn(posthog.persistence!, '_endCookieSyncSuppression')
            const publish = vi.spyOn(posthog.persistence!, '_publishSuppressedCookieSnapshot')
            posthog.config.get_device_id = () => {
                throw error
            }

            expect(() => posthog.reset()).toThrow(error)
            expect(endSuppression).toHaveBeenCalledWith(false)
            expect(publish).not.toHaveBeenCalled()
            expect((posthog.persistence! as any)._cookieSyncSuppressed).toBe(false)
        })

        it('does not crash when no recording remote config has been stored', async () => {
            const posthog = await createPosthogInstance(uuidv7(), { persistence: 'memory' })

            expect(() => posthog.reset()).not.toThrow()
            expect(posthog.persistence!.props[SESSION_RECORDING_REMOTE_CONFIG]).toBeUndefined()
        })
    })

    describe('config migration', () => {
        it('uses advanced_disable_flags when set', () => {
            const posthog = posthogWith({ advanced_disable_flags: true })
            expect(posthog._shouldDisableFlags()).toBe(true)
        })

        it('falls back to advanced_disable_decide with deprecation warning', () => {
            const warnSpy = vi.spyOn(mockLogger, 'warn')
            const posthog = posthogWith({ advanced_disable_decide: true })
            expect(posthog._shouldDisableFlags()).toBe(true)
            expect(warnSpy).toHaveBeenCalledWith(
                expect.stringContaining("Config field 'advanced_disable_decide' is deprecated")
            )
        })

        it('prioritizes advanced_disable_flags over advanced_disable_decide', () => {
            const warnSpy = vi.spyOn(mockLogger, 'warn')
            const posthog = posthogWith({
                advanced_disable_flags: false,
                advanced_disable_decide: true,
            })
            expect(posthog._shouldDisableFlags()).toBe(false)
            expect(warnSpy).not.toHaveBeenCalledWith(
                expect.stringContaining("Config field 'advanced_disable_decide' is deprecated")
            )
        })

        it('returns false when neither field is set', () => {
            const posthog = posthogWith({})
            expect(posthog._shouldDisableFlags()).toBe(false)
        })
    })

    describe('_loaded()', () => {
        it('calls loaded config option', () => {
            const posthog = posthogWith({ loaded: vi.fn() })

            posthog._loaded()

            expect(posthog.config.loaded).toHaveBeenCalledWith(posthog)
        })

        it('handles loaded config option throwing gracefully', () => {
            const posthog = posthogWith({
                loaded: () => {
                    throw Error()
                },
            })

            posthog._loaded()

            expect(mockLogger.critical).toHaveBeenCalledWith('`loaded` function failed', expect.anything())
        })

        describe('/flags', () => {
            beforeEach(() => {
                vi.useFakeTimers()
            })

            afterEach(() => {
                vi.useRealTimers()
            })

            it('is called by default', async () => {
                const sendRequestMock = vi.fn()
                await createPosthogInstance(uuidv7(), {
                    loaded: (ph) => {
                        requirePostHogInstance(ph)._send_request = sendRequestMock
                    },
                })

                // Advance past the 5ms debounce timer from reloadFeatureFlags
                vi.advanceTimersByTime(10)

                expect(sendRequestMock.mock.calls[0][0]).toMatchObject({
                    url: 'http://localhost/flags/?v=4',
                })
            })

            it('does not call flags if disabled', async () => {
                const sendRequestMock = vi.fn()
                await createPosthogInstance(uuidv7(), {
                    advanced_disable_flags: true,
                    loaded: (ph) => {
                        requirePostHogInstance(ph)._send_request = sendRequestMock
                    },
                })

                vi.advanceTimersByTime(10)
                expect(sendRequestMock).not.toHaveBeenCalled()
            })
        })
    })

    describe('capturing pageviews', () => {
        it('does not capture pageview if disabled', async () => {
            vi.useFakeTimers()
            const beforeSend = vi.fn((event) => event)
            const instance = await createPosthogInstance(uuidv7(), {
                capture_pageview: false,
                before_send: beforeSend,
            })
            try {
                instance.capture('not a pageview', {})
                vi.runOnlyPendingTimers()
                expect(beforeSend).toHaveBeenCalledWith(expect.objectContaining({ event: 'not a pageview' }))
                expect(beforeSend.mock.calls.map(([event]) => event.event)).not.toContain('$pageview')
            } finally {
                await instance.shutdown()
            }
        })

        it('captures pageview if enabled', async () => {
            const originalTitle = document!.title
            document!.title = 'startup title'
            const capture = vi.spyOn(PostHog.prototype, 'capture')
            const beforeSend = vi.fn((event) => event)
            let instance: PostHog | undefined
            try {
                instance = await createPosthogInstance(uuidv7(), {
                    capture_pageview: true,
                    before_send: beforeSend,
                })
                vi.runOnlyPendingTimers()
                expect(capture).toHaveBeenCalledWith('$pageview', { title: 'startup title' }, { send_instantly: true })
                const pageviews = beforeSend.mock.calls
                    .map(([event]) => event)
                    .filter((event) => event.event === '$pageview')
                expect(pageviews).toHaveLength(1)
                expect(pageviews[0].properties.title).toBe('startup title')
            } finally {
                await instance?.shutdown()
                capture.mockRestore()
                document!.title = originalTitle
            }
        })
    })

    describe('session_id', () => {
        let instance: PostHog
        let token: string

        beforeEach(async () => {
            token = uuidv7()
            instance = await createPosthogInstance(token, {
                api_host: 'https://us.posthog.com',
            })
            instance.sessionManager!.checkAndGetSessionAndWindowId = vi.fn().mockReturnValue({
                windowId: 'windowId',
                sessionId: 'sessionId',
                sessionStartTimestamp: new Date().getTime() - 30000,
            })
        })

        it('returns the session_id', () => {
            expect(instance.get_session_id()).toEqual('sessionId')
        })

        it('returns the replay URL', () => {
            expect(instance.get_session_replay_url()).toEqual(
                `https://us.posthog.com/project/${token}/replay/sessionId`
            )
        })

        it('returns the replay URL including timestamp', () => {
            expect(instance.get_session_replay_url({ withTimestamp: true })).toEqual(
                `https://us.posthog.com/project/${token}/replay/sessionId?t=20` // default lookback is 10 seconds
            )

            expect(instance.get_session_replay_url({ withTimestamp: true, timestampLookBack: 0 })).toEqual(
                `https://us.posthog.com/project/${token}/replay/sessionId?t=30`
            )
        })
    })

    it('deprecated web performance observer still exposes _forceAllowLocalhost', async () => {
        const posthog = await createPosthogInstance(uuidv7())
        expect(posthog.webPerformance._forceAllowLocalhost).toBe(false)
        expect(() => posthog.webPerformance._forceAllowLocalhost).not.toThrow()
    })
})

describe('_send_request', () => {
    it('does not add an ip query param', async () => {
        const posthog = await createPosthogInstance(uuidv7(), { persistence: 'memory' })

        const eventRequest = { url: 'http://localhost/e/' }
        posthog._send_request(eventRequest)
        expect(eventRequest.url).toBe('http://localhost/e/')
    })

    it('uses the configured fallback when best-available compression is unavailable', async () => {
        const posthog = await createPosthogInstance(uuidv7(), { persistence: 'memory' })
        posthog.compression = undefined
        const requestOptions = {
            url: 'http://localhost/flags/',
            compression: 'best-available' as const,
            compressionFallback: Compression.Base64,
        }

        posthog._send_request(requestOptions)

        expect(requestOptions.compression).toBe(Compression.Base64)
    })
})
