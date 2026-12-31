import type { SpyInstance as VitestSpyInstance } from 'vitest'
// @vitest-environment-options {"url": "https://app.example.com/"}
/// <reference lib="dom" />
import { PostHogPersistence } from '../posthog-persistence'
import { isNumber } from '@posthog/core'
import {
    DEVICE_ID,
    ENABLED_FEATURE_FLAGS,
    FLAG_CALL_REPORTED,
    INITIAL_CAMPAIGN_PARAMS,
    INITIAL_PERSON_INFO,
    INITIAL_REFERRER_INFO,
    PERSISTENCE_ACTIVE_FEATURE_FLAGS,
    PERSISTENCE_FEATURE_FLAG_DETAILS,
    PERSISTENCE_FEATURE_FLAG_EVALUATED_AT,
    PERSISTENCE_FEATURE_FLAG_PAYLOADS,
    PERSISTENCE_FEATURE_FLAG_REQUEST_ID,
    PERSISTENCE_FACEBOOK_CLICK_ID,
    PERSISTENCE_MINIMAL_FLAG_CALLED_EVENTS,
    PERSISTENCE_OVERRIDE_FEATURE_FLAGS,
    PERSISTENCE_OVERRIDE_FEATURE_FLAG_PAYLOADS,
    PRODUCT_TOURS,
    PRODUCT_TOURS_ACTIVATED,
    SESSION_ID,
    SESSION_RECORDING_IS_SAMPLED,
    SESSION_RECORDING_REMOTE_CONFIG,
    SESSION_RECORDING_TRIGGER_V2_GROUP_EVENT_PREFIX,
    STORED_GROUP_PROPERTIES_KEY,
    STORED_PERSON_PROPERTIES_KEY,
    SURVEYS,
    SURVEYS_ACTIVATED,
    SURVEYS_LOADED_AT,
    USER_STATE,
} from '../constants'
import { PERSISTENCE_KEY_POLICY } from '../persistence-key-policy'
import { PostHogConfig } from '../types'
import { PostHog } from '../posthog-core'
import * as globals from '@posthog/browser-common/utils/globals'
import * as eventUtils from '@posthog/browser-common/utils/event-utils'
import { uuidv7 } from '@posthog/browser-common/utils/uuidv7'
import {
    cookieStore,
    getCookiePersistedPropertiesMetadata,
    getCookiePersistedPropertiesMetadataName,
    localStore,
    memoryStore,
    resetLocalStorageSupported,
    resetSessionStorageSupported,
    resetSubDomainCache,
    sessionStore,
} from '../storage'
import { defaultPostHog } from './helpers/posthog-instance'
import type { Mock } from 'vitest'

const { window } = globals
let referrer = '' // No referrer by default
Object.defineProperty(document, 'referrer', { get: () => referrer })

const PERSISTENCE_RESERVED_PROPERTIES = Object.keys(PERSISTENCE_KEY_POLICY).filter(
    (key) => PERSISTENCE_KEY_POLICY[key].exposure !== 'event'
)

const LEGACY_RESERVED_PERSISTENCE_KEYS = new Set([
    '$people_distinct_id',
    '__alias',
    '__cmpns',
    '__timers',
    '$session_recording_enabled_server_side',
    '$heatmaps_enabled_server_side',
    '$heatmaps_url_allowlist',
    '$logs_capture_enabled_server_side',
    '$sesid',
    '$enabled_feature_flags',
    '$active_feature_flags',
    '$feature_flag_payloads',
    '$feature_flag_request_id',
    '$override_feature_flags',
    '$error_tracking_suppression_rules',
    '$user_state',
    '$early_access_features',
    '$feature_flag_details',
    '$stored_group_properties',
    '$stored_person_properties',
    '$surveys',
    '$surveys_loaded_at',
    '$flag_call_reported',
    '$flag_call_reported_session_id',
    '$feature_flag_errors',
    '$feature_flag_evaluated_at',
    '$minimal_flag_called_events',
    '$fbc_persistence',
    '$fbp_persistence',
    '$client_session_props',
    '$capture_rate_limit',
    '$initial_campaign_params',
    '$initial_referrer_info',
    '$epp',
    '$initial_person_info',
    'ph_product_tours',
    '$product_tours_activated',
    '$surveys_activated_session',
    '$surveys_activated_timestamps',
    '$product_tours_activated_session',
    '$product_tours_enabled_server_side',
    '$session_recording_remote_config',
    '$override_feature_flag_payloads',
    '$sess_rec_flush_size',
])

// were event-visible before; now hidden and added by SessionRecording.sdkDebugProperties instead
const REPLAY_DEBUG_SESSION_KEYS = new Set([
    '$sdk_debug_recording_script_not_loaded',
    '$sdk_debug_replay_stale_config',
    '$sdk_debug_replay_event_trigger_status',
    '$sdk_debug_replay_linked_flag_trigger_status',
    '$sdk_debug_replay_matched_recording_trigger_groups',
    '$sdk_debug_replay_pending_trigger_conditions',
    '$sdk_debug_replay_remote_trigger_matching_config',
    '$sdk_debug_replay_trigger_groups_count',
    '$sdk_debug_replay_url_trigger_status',
])

const LEGACY_HIDDEN_SDK_PERSISTENCE_KEYS = [...LEGACY_RESERVED_PERSISTENCE_KEYS, ...REPLAY_DEBUG_SESSION_KEYS].filter(
    (key) => key !== ENABLED_FEATURE_FLAGS
)

const LEGACY_EVENT_VISIBLE_SDK_PERSISTENCE_KEYS = Object.keys(PERSISTENCE_KEY_POLICY).filter(
    (key) =>
        key !== ENABLED_FEATURE_FLAGS &&
        !LEGACY_RESERVED_PERSISTENCE_KEYS.has(key) &&
        !REPLAY_DEBUG_SESSION_KEYS.has(key)
)

function makePostHogConfig(name: string, persistenceMode: string): PostHogConfig {
    return <PostHogConfig>{
        name,
        persistence: persistenceMode as 'cookie' | 'localStorage' | 'localStorage+cookie' | 'memory' | 'sessionStorage',
    }
}

const testWindowListeners: Array<Parameters<Window['addEventListener']>> = []
const addWindowListener = window!.addEventListener

beforeEach(() => {
    window!.localStorage.clear()
    window!.sessionStorage.clear()
    for (const cookie of document.cookie.split(';')) {
        const name = cookie.split('=')[0].trim()
        for (const domain of ['', '; domain=app.example.com', '; domain=example.com']) {
            document.cookie = `${name}=; max-age=0; path=/${domain}`
        }
    }
    vi.spyOn(window!, 'addEventListener').mockImplementation((...args) => {
        testWindowListeners.push(args)
        addWindowListener.apply(window!, args)
    })
})

afterEach(() => {
    for (const args of testWindowListeners.splice(0)) {
        window!.removeEventListener(...args)
    }
    vi.restoreAllMocks()
})

describe('persistence', () => {
    let library: PostHogPersistence

    afterEach(() => {
        library?.clear()
        document.cookie = ''
        referrer = ''
        vi.restoreAllMocks()
    })

    describe.each(['cookie', 'localStorage+cookie'])('cookie scope cleanup: %s', (persistenceMode) => {
        const config = (crossSubdomain: boolean): PostHogConfig =>
            ({
                ...makePostHogConfig('scope-cleanup', persistenceMode),
                token: 'scope-cleanup',
                cross_subdomain_cookie: crossSubdomain,
                secure_cookie: false,
            }) as PostHogConfig

        beforeEach(() => {
            resetSubDomainCache()
            window?.localStorage.clear()
            document.cookie = 'origin_cookie=1; path=/'
        })

        afterEach(() => {
            cookieStore._remove('ph_scope-cleanup_posthog', false)
            cookieStore._remove('ph_scope-cleanup_posthog', true)
            document.cookie = 'origin_cookie=; max-age=0; path=/'
            window?.localStorage.clear()
            resetSubDomainCache()
        })

        it('cleans up a previous cross-subdomain cookie without probing on later host-only loads', () => {
            const crossSubdomainPage = new PostHogPersistence(config(true))
            crossSubdomainPage.register({ distinct_id: 'old-user' })

            expect(cookieStore._parse('ph_scope-cleanup_posthog')).toMatchObject({ distinct_id: 'old-user' })

            const cookieWrites: string[] = []
            const cookieSetter = Object.getOwnPropertyDescriptor(Document.prototype, 'cookie')?.set
            const setCookieSpy = vi.spyOn(document, 'cookie', 'set').mockImplementation((value) => {
                cookieWrites.push(value)
                cookieSetter?.call(document, value)
            })

            resetSubDomainCache()
            const firstHostOnlyPage = new PostHogPersistence(config(false))
            firstHostOnlyPage.register({ distinct_id: 'new-user' })

            resetSubDomainCache()
            const writesBeforeSecondLoad = cookieWrites.length
            const secondHostOnlyPage = new PostHogPersistence(config(false))

            expect(secondHostOnlyPage.get_property('distinct_id')).toBe('new-user')
            expect(cookieStore._parse('ph_scope-cleanup_posthog')).toMatchObject({ distinct_id: 'new-user' })
            expect(document.cookie.match(/ph_scope-cleanup_posthog=/g)).toHaveLength(1)
            expect(cookieWrites.slice(writesBeforeSecondLoad).some((value) => value.startsWith('dmn_chk_'))).toBe(false)

            setCookieSpy.mockRestore()
        })
    })

    const persistenceModes: string[] = ['cookie', 'localStorage', 'localStorage+cookie']
    describe.each(persistenceModes)('persistence modes: %p', (persistenceMode) => {
        // Common tests for all storage modes
        beforeEach(() => {
            library = new PostHogPersistence(makePostHogConfig('test', persistenceMode))
            library.clear()
        })

        it('should register_once', () => {
            library.register_once({ distinct_id: 'hi', test_prop: 'test_val' }, undefined, undefined)

            const lib2 = new PostHogPersistence(makePostHogConfig('test', persistenceMode))
            expect(lib2.props).toEqual({ distinct_id: 'hi', test_prop: 'test_val' })
        })

        it('should save user state', () => {
            const lib = new PostHogPersistence(makePostHogConfig('bla', persistenceMode))
            lib.clear()
            lib.set_property(USER_STATE, 'identified')
            expect(lib.props[USER_STATE]).toEqual('identified')
            const reader = new PostHogPersistence(makePostHogConfig('bla', persistenceMode))
            expect(reader.get_property(USER_STATE)).toBe('identified')
            reader.destroy()
            lib.clear()
            lib.destroy()
        })

        it('can load user state', () => {
            const lib = new PostHogPersistence(makePostHogConfig('bla', persistenceMode))
            lib.clear()
            lib.set_property(USER_STATE, 'identified')
            expect(lib.get_property(USER_STATE)).toEqual('identified')
            const reader = new PostHogPersistence(makePostHogConfig('bla', persistenceMode))
            expect(reader.get_property(USER_STATE)).toBe('identified')
            reader.destroy()
            lib.clear()
            lib.destroy()
        })

        it('has user state as a reserved property key', () => {
            const lib = new PostHogPersistence(makePostHogConfig('bla', persistenceMode))
            lib.register({ distinct_id: 'testy', test_prop: 'test_value' })
            lib.set_property(USER_STATE, 'identified')
            expect(lib.properties()).toEqual({ distinct_id: 'testy', test_prop: 'test_value' })
        })

        it(`should only call save if props changes`, () => {
            const lib = new PostHogPersistence(makePostHogConfig('test', persistenceMode))
            lib.register({ distinct_id: 'hi', test_prop: 'test_val' })
            const saveMock: Mock = vi.fn()
            lib.save = saveMock

            lib.register({ distinct_id: 'hi', test_prop: 'test_val' })
            lib.register({})
            lib.register({ distinct_id: 'hi' })
            expect(lib.save).toHaveBeenCalledTimes(0)

            lib.register({ distinct_id: 'hi2' })
            expect(lib.save).toHaveBeenCalledTimes(1)
            saveMock.mockClear()

            lib.register({ new_key: '1234' })
            expect(lib.save).toHaveBeenCalledTimes(1)
            saveMock.mockClear()
        })

        it('persists nested object mutations when re-registering the same reference', () => {
            const value = { nested: { status: 'initial' } }
            library.register({ value })

            value.nested.status = 'updated'
            library.register({ value })

            const reloaded = new PostHogPersistence(makePostHogConfig('test', persistenceMode))
            expect(reloaded.props.value).toEqual({ nested: { status: 'updated' } })
        })

        it('persists array mutations when re-registering the same reference', () => {
            const value = ['initial']
            library.register({ value })

            value.push('updated')
            library.register({ value })

            const reloaded = new PostHogPersistence(makePostHogConfig('test', persistenceMode))
            expect(reloaded.props.value).toEqual(['initial', 'updated'])
        })

        it('should save once when unregistering multiple properties', () => {
            const lib = new PostHogPersistence(makePostHogConfig('test', persistenceMode))
            lib.register({ first: true, second: 'value', retained: 3 })
            const saveMock: Mock = vi.fn()
            lib.save = saveMock

            lib.unregister(['first', 'second', 'missing'])

            expect(lib.props).toEqual({ retained: 3 })
            expect(lib.save).toHaveBeenCalledTimes(1)
        })

        it('should rebuild storage when cookie_persisted_properties changes via update_config', () => {
            const encode = (props: any) => encodeURIComponent(JSON.stringify(props))
            const expectedProps = () => ({
                distinct_id: 'test',
                test_prop: 'test_val',
                custom_prop: 'custom_value',
            })

            let config = makePostHogConfig('test', 'localStorage+cookie')
            const lib = new PostHogPersistence(config)
            lib.register(expectedProps())

            // Initially, custom_prop should NOT be in cookies (only default properties)
            expect(document.cookie).toContain(
                `ph__posthog=${encode({
                    distinct_id: 'test',
                })}`
            )
            expect(document.cookie).not.toContain('custom_prop')

            // Now update config to include custom_prop in cookie_persisted_properties
            const newConfig = {
                ...makePostHogConfig('test', 'localStorage+cookie'),
                cookie_persisted_properties: ['custom_prop'],
            }
            lib.update_config(newConfig, config)
            config = newConfig

            // After update, custom_prop should now be in cookies
            expect(document.cookie).toContain(
                `ph__posthog=${encode({
                    distinct_id: 'test',
                    custom_prop: 'custom_value',
                })}`
            )

            // Properties should still be the same
            expect(lib.props).toEqual(expectedProps())
            expect(localStorage.getItem('ph__posthog')).toEqual(JSON.stringify(expectedProps()))
        })

        it('should set direct referrer', () => {
            referrer = ''
            library.update_referrer_info()

            expect(library.props['$referring_domain']).toBe('$direct')
            expect(library.props['$referrer']).toBe('$direct')
        })

        it('should set external referrer', () => {
            referrer = 'https://www.google.com'
            library.update_referrer_info()

            expect(library.props['$referring_domain']).toBe('www.google.com')
            expect(library.props['$referrer']).toBe('https://www.google.com')
        })

        it('should set internal referrer', () => {
            referrer = 'https://hedgebox.net/files/abc.png'
            library.update_referrer_info()

            expect(library.props['$referring_domain']).toBe('hedgebox.net')
            expect(library.props['$referrer']).toBe('https://hedgebox.net/files/abc.png')
        })

        it('keeps enabled feature flags out of persistence event properties', () => {
            library.register({ $enabled_feature_flags: { flag: 'variant', other: true } })
            expect(library.props['$enabled_feature_flags']).toEqual({ flag: 'variant', other: true })
            expect(library.properties()).toEqual({})
        })

        it('should not return hidden properties()', () => {
            const initialPersonInfo = { r: 'https://referrer.example.com', u: 'https://initial-url.example.com' }
            library.register({
                [INITIAL_PERSON_INFO]: initialPersonInfo,
            })
            expect(library.props[INITIAL_PERSON_INFO]).toEqual(initialPersonInfo)
            expect(library.properties()).toEqual({})
        })

        it.each([
            [PRODUCT_TOURS, [{ id: 1, name: 'tour' }]],
            [PRODUCT_TOURS_ACTIVATED, ['tour-1']],
            [SESSION_RECORDING_REMOTE_CONFIG, { endpoint: '/s/' }],
            [PERSISTENCE_OVERRIDE_FEATURE_FLAG_PAYLOADS, { 'flag-a': '{"key":"value"}' }],
        ])('should not include reserved property %s in event properties', (key, value) => {
            library.register({ [key]: value })
            expect(library.props[key]).toEqual(value)
            expect(library.properties()).toEqual({})
        })

        it.each([[SURVEYS_ACTIVATED, ['survey-1']]])(
            'should include explicitly event-visible SDK property %s in event properties',
            (key, value) => {
                library.register({ [key]: value })
                expect(library.properties()).toEqual({ [key]: value })
            }
        )

        it.each(LEGACY_EVENT_VISIBLE_SDK_PERSISTENCE_KEYS)(
            'keeps legacy event-visible SDK persistence property %s visible in event properties',
            (key) => {
                library.register({ [key]: 'test-value' })
                expect(library.properties()).toEqual({ [key]: 'test-value' })
            }
        )

        it.each(LEGACY_HIDDEN_SDK_PERSISTENCE_KEYS)(
            'keeps legacy hidden SDK persistence property %s excluded from event properties',
            (key) => {
                library.register({ [key]: 'test-value' })
                expect(library.properties()).toEqual({})
            }
        )

        it('keeps SDK persistence keys matched by prefix policy hidden from event properties', () => {
            const key = `${SESSION_RECORDING_TRIGGER_V2_GROUP_EVENT_PREFIX}abc123`
            library.register({ [key]: 'session-id' })
            expect(library.properties()).toEqual({})
        })

        it('should have all PERSISTENCE_RESERVED_PROPERTIES excluded from properties()', () => {
            for (const key of PERSISTENCE_RESERVED_PROPERTIES) {
                library.register({ [key]: 'test-value' })
            }
            expect(library.properties()).toEqual({})
        })

        describe('no-op write rejection in save()', () => {
            // save() short-circuits if the serialized props are unchanged
            // since the last successful write. cookieStore and localStore
            // are shared singletons; the spy may carry calls from setup
            // (library.clear() removes both subdomain variants, which
            // cookieStore._remove implements as two _set calls). We
            // mockClear() after the setup write to isolate the assertion.

            it('skips storage writes when props are unchanged', () => {
                library.register({ distinct_id: 'hi' })
                const storageSetSpy = vi.spyOn(library['_storage'], '_set')
                storageSetSpy.mockClear()

                library.save()
                library.save()
                library.save()

                expect(storageSetSpy).not.toHaveBeenCalled()
            })

            it('writes when a value changes', () => {
                library.register({ distinct_id: 'hi' })
                const storageSetSpy = vi.spyOn(library['_storage'], '_set')
                storageSetSpy.mockClear()

                library.register({ distinct_id: 'bye' })
                expect(storageSetSpy).toHaveBeenCalledTimes(1)
            })

            it('writes again after a remove() resets the cache', () => {
                library.register({ distinct_id: 'hi' })
                const storageSetSpy = vi.spyOn(library['_storage'], '_set')

                // Without remove(), the save below would be deduped.
                library.remove()
                storageSetSpy.mockClear()
                library.save()

                expect(storageSetSpy).toHaveBeenCalledTimes(1)
            })

            it('writes through after remove() even if props are unchanged', () => {
                library.register({ distinct_id: 'hi' })
                library.remove()
                const storageSetSpy = vi.spyOn(library['_storage'], '_set')
                storageSetSpy.mockClear()

                // save() with unchanged props would normally be a no-op.
                // After remove(), the cache was cleared, so this must
                // write through — there is nothing in storage right now.
                library.save()
                expect(storageSetSpy).toHaveBeenCalled()
            })

            it('treats equivalent props (same JSON) as no-op even with new object identity', () => {
                library.register({ distinct_id: 'hi', tags: ['a', 'b'] })
                const storageSetSpy = vi.spyOn(library['_storage'], '_set')
                storageSetSpy.mockClear()

                const previousProps = library.props
                const previousTags = library.props.tags
                library.props = { ...library.props, tags: ['a', 'b'] }
                expect(library.props).not.toBe(previousProps)
                expect(library.props.tags).not.toBe(previousTags)
                library.save()

                expect(storageSetSpy).not.toHaveBeenCalled()
            })

            it.each([
                {
                    label: 'expire_days change',
                    mutate: (lib: PostHogPersistence) => ((lib as any)._expire_days = 90),
                },
                {
                    label: 'cross_subdomain change',
                    mutate: (lib: PostHogPersistence) => ((lib as any)._cross_subdomain = true),
                },
                {
                    label: 'secure change',
                    mutate: (lib: PostHogPersistence) => ((lib as any)._secure = true),
                },
            ])('writes through when $label invalidates the storage args, even with unchanged props', ({ mutate }) => {
                // The no-op fingerprint must cover all four arguments to
                // `_storage._set` — serialized props plus expire_days,
                // cross_subdomain, secure. Otherwise a customer who calls
                // `posthog.set_config({ cookie_expiration: 90 })` would
                // mutate `_expire_days` but the no-op check (which only
                // saw props) would short-circuit, and the cookie keeps
                // its old `Expires` header until some other prop changes.
                library.register({ distinct_id: 'hi' })
                const storageSetSpy = vi.spyOn(library['_storage'], '_set')
                storageSetSpy.mockClear()

                mutate(library)
                library.save()

                expect(storageSetSpy).toHaveBeenCalledTimes(1)
            })

            it.each([
                { label: 'BigInt', value: BigInt(1234567890123) },
                {
                    label: 'circular reference',
                    value: (() => {
                        const o: any = {}
                        o.self = o
                        return o
                    })(),
                },
            ])('does not throw on $label values that JSON.stringify rejects', ({ value }) => {
                // Pre-existing behaviour: unserializable values like BigInt
                // and circular references were caught by the storage layer's
                // own try/catch and logged/dropped. The no-op fingerprint
                // calls JSON.stringify too, but we mustn't propagate the
                // exception out of save() — application code that registered
                // such values would crash.
                library.register({ ok: 'value', weird: value })
                expect(() => library.save()).not.toThrow()
            })
        })

        describe('refreshKey', () => {
            // Pulls a single key from on-disk storage into in-memory props
            // without a whole-blob flush() (which would clobber a sibling's
            // write) or load() (which would discard pending in-memory writes).
            let parseSpy: VitestSpyInstance

            afterEach(() => {
                parseSpy?.mockRestore()
            })

            it('pulls a single key from storage and leaves other in-memory props untouched', () => {
                library.register({ distinct_id: 'mine', other: 'in-memory-only' })

                // Simulate a sibling having written a different value for one key.
                const onDisk = { ...library.props, distinct_id: 'from-sibling' }
                parseSpy = vi.spyOn(library['_storage'], '_parse').mockReturnValue(onDisk)

                library.refreshKey('distinct_id')

                expect(library.props.distinct_id).toBe('from-sibling')
                expect(library.props.other).toBe('in-memory-only')
            })

            it('does not write to storage', () => {
                library.register({ distinct_id: 'mine' })
                parseSpy = vi.spyOn(library['_storage'], '_parse').mockReturnValue({ distinct_id: 'from-sibling' })
                const storageSetSpy = vi.spyOn(library['_storage'], '_set')
                storageSetSpy.mockClear()

                library.refreshKey('distinct_id')

                expect(storageSetSpy).not.toHaveBeenCalled()
                storageSetSpy.mockRestore()
            })

            it('deletes the in-memory key when storage no longer has it', () => {
                library.register({ distinct_id: 'mine', keep: 'me' })
                parseSpy = vi.spyOn(library['_storage'], '_parse').mockReturnValue({ keep: 'me' })

                library.refreshKey('distinct_id')

                expect(library.props.distinct_id).toBeUndefined()
                expect(library.props.keep).toBe('me')
            })

            it.each(['$fbc_persistence', '$fbp_persistence'])(
                'keeps %s in memory while its debounced write is pending',
                (key) => {
                    // The request callback that confirms delivery can run before the debounced save lands.
                    const debounced = new PostHogPersistence({
                        ...makePostHogConfig('test-meta-pending', persistenceMode),
                        persistence_save_debounce_ms: 250,
                    })
                    debounced.register({ [key]: { value: 'fb.1.1700000000000.pending', delivered: false } })
                    parseSpy = vi.spyOn(debounced['_storage'], '_parse').mockReturnValue({ distinct_id: 'mine' })

                    debounced.refreshKey(key)

                    expect(debounced.props[key]).toEqual({ value: 'fb.1.1700000000000.pending', delivered: false })
                    debounced.clear()
                }
            )
        })

        describe('save debounce', () => {
            // `persistence_save_debounce_ms` coalesces rapid save() calls
            // into a single write per window. The default is 0 (immediate).
            beforeEach(() => {
                vi.useFakeTimers()
            })

            afterEach(() => {
                vi.runOnlyPendingTimers()
                vi.useRealTimers()
            })

            it('writes immediately when debounce is 0 (default)', () => {
                const config = makePostHogConfig('test-debounce-off', persistenceMode)
                const debounced = new PostHogPersistence(config)
                const spy = vi.spyOn(debounced['_storage'], '_set')
                spy.mockClear()

                debounced.register({ distinct_id: 'a' })
                debounced.register({ distinct_id: 'b' })

                expect(spy).toHaveBeenCalledTimes(2)
                debounced.clear()
            })

            it('coalesces multiple saves within the debounce window into one write', () => {
                const config = {
                    ...makePostHogConfig('test-debounce-on', persistenceMode),
                    persistence_save_debounce_ms: 250,
                }
                const debounced = new PostHogPersistence(config)
                const spy = vi.spyOn(debounced['_storage'], '_set')
                spy.mockClear()

                debounced.register({ a: '1' })
                debounced.register({ b: '2' })
                debounced.register({ c: '3' })

                expect(spy).not.toHaveBeenCalled()

                vi.advanceTimersByTime(250)

                expect(spy).toHaveBeenCalledTimes(1)
                expect(debounced.props).toMatchObject({ a: '1', b: '2', c: '3' })
                debounced.clear()
            })

            it('in-memory props update synchronously even before the debounced write lands', () => {
                const config = {
                    ...makePostHogConfig('test-debounce-sync', persistenceMode),
                    persistence_save_debounce_ms: 250,
                }
                const debounced = new PostHogPersistence(config)

                debounced.register({ distinct_id: 'live' })
                expect(debounced.props.distinct_id).toBe('live')
                debounced.clear()
            })

            it('flush() writes pending state immediately', () => {
                const config = {
                    ...makePostHogConfig('test-debounce-flush', persistenceMode),
                    persistence_save_debounce_ms: 250,
                }
                const debounced = new PostHogPersistence(config)
                const spy = vi.spyOn(debounced['_storage'], '_set')
                spy.mockClear()

                debounced.register({ distinct_id: 'before-flush' })
                expect(spy).not.toHaveBeenCalled()

                debounced.flush()
                expect(spy).toHaveBeenCalledTimes(1)

                vi.advanceTimersByTime(1000)
                expect(spy).toHaveBeenCalledTimes(1)
                debounced.clear()
            })

            it('remove() cancels any pending debounced write', () => {
                const config = {
                    ...makePostHogConfig('test-debounce-remove', persistenceMode),
                    persistence_save_debounce_ms: 250,
                }
                const debounced = new PostHogPersistence(config)
                const setSpy = vi.spyOn(debounced['_storage'], '_set')
                const removeSpy = vi.spyOn(debounced['_storage'], '_remove')

                debounced.register({ distinct_id: 'doomed' })
                setSpy.mockClear()
                removeSpy.mockClear()

                debounced.remove()
                vi.advanceTimersByTime(1000)

                expect(setSpy).not.toHaveBeenCalled()
                expect(removeSpy).toHaveBeenCalled()
            })

            it('flush() does NOT resurrect storage after remove() (the reset bug)', () => {
                // Sequence: posthog.reset() → clear() → remove() cancels
                // the timer, resets _slotState, deletes storage.
                // Then the unload listener fires flush(). Without the
                // pending-timer guard, flush() would call _writeNow() with
                // props={}, mismatch against the now-empty _slotState,
                // and resurrect the storage entry that remove() just
                // deleted. The guard means flush() is a no-op once there
                // is no pending timer.
                const config = {
                    ...makePostHogConfig('test-flush-after-remove', persistenceMode),
                    persistence_save_debounce_ms: 250,
                }
                const debounced = new PostHogPersistence(config)
                debounced.register({ distinct_id: 'before-reset' })

                // Simulate reset
                debounced.clear()

                const setSpy = vi.spyOn(debounced['_storage'], '_set')
                setSpy.mockClear()

                // Simulate the unload listener firing after reset
                debounced.flush()

                expect(setSpy).not.toHaveBeenCalled()
            })

            it.each(['pagehide', 'beforeunload'])(
                'flushes on %s when debounce is enabled at runtime (late-enable)',
                (eventName) => {
                    // Customer constructs PostHog with debounce=0 (no listener
                    // would be installed under the old logic), then later does
                    // `posthog.set_config({ persistence_save_debounce_ms: 250 })`.
                    // The mutable config is read every save() via _saveDebounceMs(),
                    // so save() correctly starts debouncing. But we must ALSO
                    // have installed unload listeners at construction so the
                    // pending write isn't lost on page close.
                    const config: any = makePostHogConfig('test-late-debounce', persistenceMode)
                    const debounced = new PostHogPersistence(config)
                    const spy = vi.spyOn(debounced['_storage'], '_set')

                    // Enable debounce after construction.
                    config.persistence_save_debounce_ms = 250
                    spy.mockClear()

                    debounced.register({ distinct_id: 'late' })

                    // The debounced write is pending — not in storage yet.
                    expect(spy).not.toHaveBeenCalled()

                    window?.dispatchEvent(new Event(eventName))

                    expect(spy).toHaveBeenCalledTimes(1)
                    debounced.clear()
                    debounced.destroy()
                }
            )

            it('destroy() writes a pending debounced save', () => {
                const config = {
                    ...makePostHogConfig('test-destroy-flushes', persistenceMode),
                    persistence_save_debounce_ms: 250,
                }
                const debounced = new PostHogPersistence(config)
                const spy = vi.spyOn(debounced['_storage'], '_set')
                debounced.register({ distinct_id: 'pending' })
                spy.mockClear()

                debounced.destroy()

                expect(spy).toHaveBeenCalledTimes(1)
                debounced.clear()
            })

            it.each(['pagehide', 'beforeunload'])('does not write on %s after destroy()', (eventName) => {
                const config = {
                    ...makePostHogConfig('test-destroy-unload', persistenceMode),
                    persistence_save_debounce_ms: 250,
                }
                const debounced = new PostHogPersistence(config)
                const spy = vi.spyOn(debounced['_storage'], '_set')
                debounced.destroy()
                debounced.register({ distinct_id: 'stale' })
                spy.mockClear()

                window?.dispatchEvent(new Event(eventName))

                expect(spy).not.toHaveBeenCalled()
                debounced.clear()
            })
        })
    })

    it.each(['localStorage', 'sessionStorage', 'memory'])(
        'should preserve initial person URL length with %s persistence',
        (persistenceMode) => {
            const longUrl = `https://www.example.com/?${'&'.repeat(2000)}`
            vi.spyOn(globals, 'location', 'get').mockReturnValue({ href: longUrl } as Location)
            referrer = longUrl
            library = new PostHogPersistence(makePostHogConfig('test', persistenceMode))

            library.set_initial_person_info()

            expect(library.props[INITIAL_PERSON_INFO].r).toHaveLength(1000)
            expect(library.props[INITIAL_PERSON_INFO].u).toHaveLength(1000)
        }
    )

    describe('set_initial_person_info', () => {
        const referenceTruncateForCookie = (value: string): string => {
            let result = ''
            let encodedLength = 0
            for (const character of value) {
                const encodedCharacterLength = encodeURIComponent(JSON.stringify(character).slice(1, -1)).length
                if (encodedLength + encodedCharacterLength > 1000) {
                    break
                }
                result += character
                encodedLength += encodedCharacterLength
            }
            return result
        }

        it('skips redundant getPersonInfo and JSON.stringify work once $initial_person_info is set, and re-populates after clear()', () => {
            const firstUrl = 'https://app.example.com/landing?utm_source=first'
            const secondUrl = 'https://app.example.com/after-clear?utm_source=second'
            const locationSpy = vi.spyOn(globals, 'location', 'get').mockReturnValue({ href: firstUrl } as Location)
            referrer = 'https://referrer.example.com/first'

            library = new PostHogPersistence(makePostHogConfig('test', 'localStorage+cookie'))
            const getPersonInfoSpy = vi.spyOn(eventUtils, 'getPersonInfo')
            const stringifySpy = vi.spyOn(JSON, 'stringify')

            library.set_initial_person_info()
            expect(getPersonInfoSpy).toHaveBeenCalledTimes(1)
            expect(library.props[INITIAL_PERSON_INFO]).toEqual({
                r: 'https://referrer.example.com/first',
                u: firstUrl,
            })

            getPersonInfoSpy.mockClear()
            stringifySpy.mockClear()
            locationSpy.mockReturnValue({ href: secondUrl } as Location)
            referrer = 'https://referrer.example.com/second'

            library.set_initial_person_info()
            library.set_initial_person_info()

            expect(getPersonInfoSpy).not.toHaveBeenCalled()
            expect(stringifySpy).not.toHaveBeenCalled()
            expect(library.props[INITIAL_PERSON_INFO]).toEqual({
                r: 'https://referrer.example.com/first',
                u: firstUrl,
            })

            library.clear()
            getPersonInfoSpy.mockClear()

            library.set_initial_person_info()
            expect(getPersonInfoSpy).toHaveBeenCalledTimes(1)
            expect(library.props[INITIAL_PERSON_INFO]).toEqual({
                r: 'https://referrer.example.com/second',
                u: secondUrl,
            })
        })

        it('overwrites the default "None" sentinel for $initial_person_info', () => {
            const url = 'https://app.example.com/from-none'
            vi.spyOn(globals, 'location', 'get').mockReturnValue({ href: url } as Location)
            referrer = 'https://referrer.example.com/'

            library = new PostHogPersistence(makePostHogConfig('test', 'localStorage+cookie'))
            library.register({ [INITIAL_PERSON_INFO]: 'None' })

            library.set_initial_person_info()

            expect(library.props[INITIAL_PERSON_INFO]).toEqual({
                r: 'https://referrer.example.com/',
                u: url,
            })
        })

        it.each([INITIAL_CAMPAIGN_PARAMS, INITIAL_REFERRER_INFO])(
            'skips work when legacy %s is present',
            (legacyKey) => {
                library = new PostHogPersistence(makePostHogConfig('test', 'localStorage+cookie'))
                library.props[legacyKey] = { $referrer: 'https://legacy.example.com/' }

                const getPersonInfoSpy = vi.spyOn(eventUtils, 'getPersonInfo')
                library.set_initial_person_info()

                expect(getPersonInfoSpy).not.toHaveBeenCalled()
                expect(library.props[INITIAL_PERSON_INFO]).toBeUndefined()
            }
        )

        it('adopts a sibling cookie reset before short-circuiting when cookieWinsOnConflict is enabled', () => {
            const firstUrl = 'https://app.example.com/first'
            const secondUrl = 'https://app.example.com/after-sibling-reset'
            const locationSpy = vi.spyOn(globals, 'location', 'get').mockReturnValue({ href: firstUrl } as Location)
            referrer = 'https://referrer.example.com/first'

            const config = {
                ...makePostHogConfig('test', 'localStorage+cookie'),
                cookieWinsOnConflict: true,
            }
            library = new PostHogPersistence(config)
            library.register({ distinct_id: 'user-1', [USER_STATE]: 'identified' })
            library.set_initial_person_info()
            expect(library.props[INITIAL_PERSON_INFO]).toEqual({
                r: 'https://referrer.example.com/first',
                u: firstUrl,
            })

            // Simulate a sibling subdomain reset: new anonymous distinct_id, no $initial_person_info in cookie.
            const resetCookieProps = {
                distinct_id: 'anon-2',
                [USER_STATE]: 'anonymous',
            }
            const resetCookieMetadata = getCookiePersistedPropertiesMetadata(resetCookieProps, [])
            cookieStore._set('ph__posthog', resetCookieProps)
            cookieStore._set(getCookiePersistedPropertiesMetadataName('ph__posthog'), resetCookieMetadata)

            locationSpy.mockReturnValue({ href: secondUrl } as Location)
            referrer = 'https://referrer.example.com/second'

            library.set_initial_person_info()

            expect(library.props[INITIAL_PERSON_INFO]).toEqual({
                r: 'https://referrer.example.com/second',
                u: secondUrl,
            })
        })

        it('adopts a sibling cookie $initial_person_info instead of computing a new one when cookieWinsOnConflict is enabled', () => {
            const config = {
                ...makePostHogConfig('test', 'localStorage+cookie'),
                cookieWinsOnConflict: true,
            }
            library = new PostHogPersistence(config)
            library.register({ distinct_id: 'user-1' })

            const siblingInitialPersonInfo = {
                r: 'https://sibling-referrer.example.com/',
                u: 'https://sibling.example.com/entry',
            }
            const siblingCookieProps = {
                distinct_id: 'user-1',
                [INITIAL_PERSON_INFO]: siblingInitialPersonInfo,
            }
            const siblingCookieMetadata = getCookiePersistedPropertiesMetadata(siblingCookieProps, [])
            cookieStore._set('ph__posthog', siblingCookieProps)
            cookieStore._set(getCookiePersistedPropertiesMetadataName('ph__posthog'), siblingCookieMetadata)

            const getPersonInfoSpy = vi.spyOn(eventUtils, 'getPersonInfo')
            library.set_initial_person_info()

            expect(getPersonInfoSpy).not.toHaveBeenCalled()
            expect(library.props[INITIAL_PERSON_INFO]).toEqual(siblingInitialPersonInfo)
        })

        it.each([
            ['empty string', ''],
            ['short ASCII', 'https://app.example.com/path?a=1&b=2'],
            ['exact 1000-byte ASCII boundary', 'a'.repeat(1000)],
            ['1001-byte ASCII boundary', 'a'.repeat(1001)],
            ['long ASCII above limit', 'https://www.example.com/' + 'a'.repeat(1500)],
            ['special characters below limit', 'https://example.com/?q="a\\b\nc\t%20&x=1"'],
            ['special characters above limit', 'https://example.com/?' + '"\\\n%&'.repeat(200)],
            ['multi-byte BMP below limit', 'https://example.com/' + 'é中'.repeat(30)],
            ['multi-byte BMP above limit', 'https://example.com/' + 'é中'.repeat(200)],
            ['astral Unicode / surrogate pairs below limit', 'https://example.com/' + '🚀👨‍👩‍👧‍👦'.repeat(10)],
            ['astral Unicode / surrogate pairs above limit', 'https://example.com/' + '🚀'.repeat(150)],
            ['surrogate pair straddling 1000-byte boundary', 'a'.repeat(995) + '🚀' + 'b'.repeat(20)],
        ])('truncateForCookie matches per-character reference and is O(1) below limit (%s)', (_label, value) => {
            library = new PostHogPersistence(makePostHogConfig('test', 'localStorage+cookie'))
            library.props[INITIAL_PERSON_INFO] = { r: value, u: undefined }

            const expected = referenceTruncateForCookie(value)
            const encodedLength = encodeURIComponent(JSON.stringify(value).slice(1, -1)).length

            const stringifySpy = vi.spyOn(JSON, 'stringify')
            ;(library as any)._truncateExistingPersonInfoForCookie()

            const actual: string = library.props[INITIAL_PERSON_INFO].r
            expect(actual).toBe(expected)
            if (encodedLength <= 1000) {
                expect(actual).toBe(value)
                expect(stringifySpy).toHaveBeenCalledTimes(1)
            } else if (value.length > 1000) {
                expect(stringifySpy).not.toHaveBeenCalledWith(value)
            }
            expect(encodeURIComponent(JSON.stringify(actual).slice(1, -1)).length).toBeLessThanOrEqual(1000)
        })
    })

    describe('localStorage+cookie', () => {
        const encode = (props: any) => encodeURIComponent(JSON.stringify(props))

        it('should migrate data from cookies to localStorage', () => {
            const lib = new PostHogPersistence(makePostHogConfig('bla', 'cookie'))
            lib.register_once({ distinct_id: 'testy', test_prop: 'test_value' }, undefined, undefined)
            expect(document.cookie).toContain(
                'ph__posthog=%7B%22distinct_id%22%3A%22testy%22%2C%22test_prop%22%3A%22test_value%22%7D'
            )
            const lib2 = new PostHogPersistence(makePostHogConfig('bla', 'localStorage+cookie'))
            expect(document.cookie).toContain('ph__posthog=%7B%22distinct_id%22%3A%22testy%22%7D')
            lib2.register({ test_prop2: 'test_val', distinct_id: 'test2' })
            expect(document.cookie).toContain('ph__posthog=%7B%22distinct_id%22%3A%22test2%22%7D')
            expect(lib2.props).toEqual({ distinct_id: 'test2', test_prop: 'test_value', test_prop2: 'test_val' })
            lib2.remove()
            expect(localStorage.getItem('ph__posthog')).toEqual(null)
            expect(document.cookie).toEqual('')
        })

        it(`should additionally store certain values in cookies if localStorage+cookie`, () => {
            expect(document.cookie).toEqual('')

            const lib = new PostHogPersistence(makePostHogConfig('test', 'localStorage+cookie'))
            lib.register({ distinct_id: 'test', test_prop: 'test_val', [DEVICE_ID]: 'device-123' })
            expect(document.cookie).toContain(
                `ph__posthog=${encode({
                    $device_id: 'device-123',
                    distinct_id: 'test',
                })}`
            )
            expect(document.cookie).not.toContain('test_prop')

            lib.register({ otherProp: 'prop' })
            expect(document.cookie).toContain(
                `ph__posthog=${encode({
                    $device_id: 'device-123',
                    distinct_id: 'test',
                })}`
            )

            lib.register({ [SESSION_ID]: [1000, 'sid', 2000] })
            expect(document.cookie).toContain(
                `ph__posthog=${encode({
                    $device_id: 'device-123',
                    distinct_id: 'test',
                    $sesid: [1000, 'sid', 2000],
                })}`
            )

            lib.register({ [INITIAL_PERSON_INFO]: { u: 'https://www.example.com', r: 'https://www.referrer.com' } })
            expect(document.cookie).toContain(
                `ph__posthog=${encode({
                    $device_id: 'device-123',
                    distinct_id: 'test',
                    $sesid: [1000, 'sid', 2000],
                    $initial_person_info: { u: 'https://www.example.com', r: 'https://www.referrer.com' },
                })}`
            )

            lib.set_property(USER_STATE, 'identified')
            expect(document.cookie).toContain(
                `ph__posthog=${encode({
                    $device_id: 'device-123',
                    distinct_id: 'test',
                    $sesid: [1000, 'sid', 2000],
                    $initial_person_info: { u: 'https://www.example.com', r: 'https://www.referrer.com' },
                    $user_state: 'identified',
                })}`
            )

            // Clear localstorage to simulate being on a different domain
            localStorage.clear()

            const newLib = new PostHogPersistence(makePostHogConfig('test', 'localStorage+cookie'))

            // Cookie-persisted properties should be recovered after localStorage is cleared
            expect(newLib.props).toEqual({
                distinct_id: 'test',
                $device_id: 'device-123',
                $sesid: [1000, 'sid', 2000],
                $initial_person_info: { u: 'https://www.example.com', r: 'https://www.referrer.com' },
                $user_state: 'identified',
            })
        })

        it('should limit initial person URLs by their encoded cookie size', () => {
            const longUrl = `https://www.example.com/?${'&'.repeat(2000)}`
            vi.spyOn(globals, 'location', 'get').mockReturnValue({ href: longUrl } as Location)
            referrer = longUrl
            library = new PostHogPersistence(makePostHogConfig('test', 'localStorage+cookie'))
            library.register({
                distinct_id: '0195ad79-114c-7cba-b50c-f5669fc3c9c9',
                $device_id: '0195ad79-114c-7cba-b50c-f5669fc3c9c9',
                $sesid: [1742372694303, '0195ad79-1843-77fd-a2c8-274d23d9c647', 1742372149315],
            })

            library.set_initial_person_info()

            const personInfo = library.props[INITIAL_PERSON_INFO]
            expect(encodeURIComponent(JSON.stringify(personInfo.r).slice(1, -1)).length).toBeLessThanOrEqual(1000)
            expect(encodeURIComponent(JSON.stringify(personInfo.u).slice(1, -1)).length).toBeLessThanOrEqual(1000)
            const persistedCookieValue = cookieStore._get('ph__posthog')
            expect(persistedCookieValue).toBeTruthy()
            const encodedCookieValue = encodeURIComponent(persistedCookieValue || '')
            expect(`ph__posthog=${encodedCookieValue}; SameSite=Lax; path=/`.length).toBeLessThan(4096 * 0.9)
        })

        it('should normalize initial person URLs loaded from localStorage', () => {
            const longUrl = `https://www.example.com/?${'&'.repeat(2000)}`
            const previousLibrary = new PostHogPersistence(makePostHogConfig('test', 'localStorage'))
            previousLibrary.register({ [INITIAL_PERSON_INFO]: { r: longUrl, u: longUrl } })

            library = new PostHogPersistence(makePostHogConfig('test', 'localStorage+cookie'))

            expect(
                encodeURIComponent(JSON.stringify(library.props[INITIAL_PERSON_INFO].r).slice(1, -1)).length
            ).toBeLessThanOrEqual(1000)
            expect(
                encodeURIComponent(JSON.stringify(library.props[INITIAL_PERSON_INFO].u).slice(1, -1)).length
            ).toBeLessThanOrEqual(1000)
            expect(document.cookie.length).toBeLessThan(4096 * 0.9)
        })

        it('should normalize initial person URLs when switching to cookie persistence', () => {
            const longUrl = `https://www.example.com/?${'&'.repeat(2000)}`
            const oldConfig = makePostHogConfig('test', 'localStorage')
            const newConfig = makePostHogConfig('test', 'localStorage+cookie')
            library = new PostHogPersistence(oldConfig)
            library.register({ [INITIAL_PERSON_INFO]: { r: longUrl, u: longUrl } })

            library.update_config(newConfig, oldConfig)

            expect(
                encodeURIComponent(JSON.stringify(library.props[INITIAL_PERSON_INFO].r).slice(1, -1)).length
            ).toBeLessThanOrEqual(1000)
            expect(
                encodeURIComponent(JSON.stringify(library.props[INITIAL_PERSON_INFO].u).slice(1, -1)).length
            ).toBeLessThanOrEqual(1000)
            expect(document.cookie.length).toBeLessThan(4096 * 0.9)
        })

        it('should persist custom properties to cookies when using localStorage+cookie', () => {
            const customProp = 'my_custom_prop'
            const token = uuidv7()

            const posthog = defaultPostHog().init(
                token,
                {
                    persistence: 'localStorage+cookie',
                    cookie_persisted_properties: [customProp],
                },
                uuidv7()
            )

            const persistence = posthog.persistence as PostHogPersistence

            persistence.register({ [customProp]: 'test_value' })

            // Get the persistence name from the instance
            // @ts-expect-error - _name is private and only accessible within class 'PostHogPersistence'
            const persistenceName = persistence._name

            // Verify the custom property is in the cookie
            const cookieData = cookieStore._parse(persistenceName)
            expect(cookieData[customProp]).toBe('test_value')

            // Verify it's also in localStorage (full props)
            const localStorageData = JSON.parse(localStorage.getItem(persistenceName) || '{}')
            expect(localStorageData[customProp]).toBe('test_value')

            // Verify default properties are also in cookie
            expect(cookieData.distinct_id).toBeDefined()

            // Make sure we clean up after ourselves to avoid affecting other tests
            persistence.clear()
        })

        describe('merge precedence', () => {
            // The default merge in createLocalPlusCookieStore._parse is
            // extend(cookieProperties, localStorageData) — localStorage wins.
            // With cookieWinsOnConflict: true, that order flips so the
            // cross-subdomain cookie is authoritative for the keys it stores.
            const persistenceName = 'ph__posthog'
            const encodeCookie = (props: Record<string, any>) =>
                `${persistenceName}=${encodeURIComponent(JSON.stringify(props))}`

            function makeConfig(persistenceMode: string, cookieWins: boolean): PostHogConfig {
                return <PostHogConfig>{
                    name: '',
                    persistence: persistenceMode as
                        | 'cookie'
                        | 'localStorage'
                        | 'localStorage+cookie'
                        | 'memory'
                        | 'sessionStorage',
                    cookieWinsOnConflict: cookieWins,
                }
            }

            beforeEach(() => {
                document.cookie = `${persistenceName}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`
                localStorage.clear()
            })

            it('default (flag off): localStorage wins for keys present in both stores', () => {
                // Seed both stores with conflicting distinct_id
                document.cookie = encodeCookie({ distinct_id: 'from_cookie', $device_id: 'd1' })
                localStorage.setItem(persistenceName, JSON.stringify({ distinct_id: 'from_localstorage' }))

                const lib = new PostHogPersistence(makeConfig('localStorage+cookie', false))

                expect(lib.props.distinct_id).toBe('from_localstorage')
                // Keys only in cookie still flow through (no localStorage value to override)
                expect(lib.props.$device_id).toBe('d1')
            })

            it('flag on: cookie wins for keys present in both stores', () => {
                document.cookie = encodeCookie({ distinct_id: 'from_cookie', $device_id: 'd1' })
                localStorage.setItem(persistenceName, JSON.stringify({ distinct_id: 'from_localstorage' }))

                const lib = new PostHogPersistence(makeConfig('localStorage+cookie', true))

                expect(lib.props.distinct_id).toBe('from_cookie')
                expect(lib.props.$device_id).toBe('d1')
            })

            it('flag on: cross-subdomain identify scenario - fresh cookie state wins over stale localStorage', () => {
                // Models the bug this flag exists to fix: localStorage on a subdomain carries
                // stale anonymous state from a prior visit, while the shared cookie carries
                // fresh identified state written by an identify() on another subdomain.
                const staleLocalStorage = {
                    distinct_id: 'anon-uuid',
                    $device_id: 'anon-uuid',
                    $sesid: [1000, 'old-sid', 1000],
                    $user_state: 'anonymous',
                    $initial_person_info: { u: 'https://www.example.com/old', r: 'https://www.bing.com/' },
                }
                const freshCookie = {
                    distinct_id: 'user@x.com',
                    $device_id: 'anon-uuid',
                    $sesid: [9999, 'new-sid', 9999],
                    $user_state: 'identified',
                    $initial_person_info: { u: 'https://app.example.com/dash', r: 'https://www.example.com/' },
                }
                document.cookie = encodeCookie(freshCookie)
                localStorage.setItem(persistenceName, JSON.stringify(staleLocalStorage))

                const lib = new PostHogPersistence(makeConfig('localStorage+cookie', true))

                expect(lib.props.distinct_id).toBe('user@x.com')
                expect(lib.props.$device_id).toBe('anon-uuid')
                expect(lib.props.$sesid).toEqual([9999, 'new-sid', 9999])
                expect(lib.props.$user_state).toBe('identified')
                expect(lib.props.$user_id).toBe('user@x.com')
                expect(lib.props.$initial_person_info).toEqual({
                    u: 'https://app.example.com/dash',
                    r: 'https://www.example.com/',
                })
            })

            it('carries pending $fbc state to another subdomain through the shared cookie', () => {
                const config = makeConfig('localStorage+cookie', true)
                const firstSubdomain = new PostHogPersistence(config)
                const fbcState = { value: 'fb.1.1700000000000.cross-subdomain', delivered: false }
                firstSubdomain.register({ [PERSISTENCE_FACEBOOK_CLICK_ID]: fbcState })

                localStorage.clear()
                const secondSubdomain = new PostHogPersistence(config)

                expect(secondSubdomain.props[PERSISTENCE_FACEBOOK_CLICK_ID]).toEqual(fbcState)
            })

            it('preserves sibling $fbc state before a stale localStorage tab writes', () => {
                const config = makeConfig('localStorage', false)
                const landingTab = new PostHogPersistence(config)
                const staleTab = new PostHogPersistence(config)
                const fbcState = { value: 'fb.1.1700000000000.cross-tab', delivered: false }

                landingTab.register({ [PERSISTENCE_FACEBOOK_CLICK_ID]: fbcState })
                staleTab.register({ unrelated: 'write' })

                expect(new PostHogPersistence(config).props[PERSISTENCE_FACEBOOK_CLICK_ID]).toEqual(fbcState)
            })

            it('flag on: self-heals stale localStorage by writing the merged value back', () => {
                document.cookie = encodeCookie({ distinct_id: 'from_cookie' })
                localStorage.setItem(persistenceName, JSON.stringify({ distinct_id: 'from_localstorage' }))

                new PostHogPersistence(makeConfig('localStorage+cookie', true))

                // The _parse self-heal writes the merged value back to localStorage
                const localStorageAfter = JSON.parse(localStorage.getItem(persistenceName) || '{}')
                expect(localStorageAfter.distinct_id).toBe('from_cookie')
            })

            it('flag on: adopting a shared cookie into empty localStorage does not flag an identity change', () => {
                document.cookie = encodeCookie({
                    distinct_id: 'shared-anonymous',
                    $device_id: 'shared-device',
                    $user_state: 'anonymous',
                })
                sessionStore._remove(`${persistenceName}_cookie_identity_change_pending`)

                const lib = new PostHogPersistence(makeConfig('localStorage+cookie', true))

                expect(lib.props.distinct_id).toBe('shared-anonymous')
                expect(lib.props.$device_id).toBe('shared-device')
                expect(lib.consumeCookieIdentityChange()).toBe(false)
                expect(sessionStore._get(`${persistenceName}_cookie_identity_change_pending`)).toBeNull()
            })

            it.each([true, false])(
                'flag on: adopting a shared cookie into missing main localStorage clears orphaned split_storage flags without flagging an identity change (split_storage=%s)',
                (splitStorage) => {
                    document.cookie = encodeCookie({
                        distinct_id: 'shared-anonymous',
                        $device_id: 'shared-device',
                        $user_state: 'anonymous',
                    })
                    localStorage.setItem(
                        `${persistenceName}__flags`,
                        JSON.stringify({
                            [ENABLED_FEATURE_FLAGS]: ['orphaned-flag'],
                            [PERSISTENCE_FEATURE_FLAG_DETAILS]: { 'orphaned-flag': { key: 'orphaned-flag' } },
                        })
                    )
                    sessionStore._remove(`${persistenceName}_cookie_identity_change_pending`)

                    let lib: PostHogPersistence | undefined
                    let splitLib: PostHogPersistence | undefined

                    try {
                        lib = new PostHogPersistence({
                            ...makeConfig('localStorage+cookie', true),
                            split_storage: splitStorage,
                        })

                        expect(lib.props.distinct_id).toBe('shared-anonymous')
                        expect(lib.props[ENABLED_FEATURE_FLAGS]).toBeUndefined()
                        expect(lib.props[PERSISTENCE_FEATURE_FLAG_DETAILS]).toBeUndefined()
                        expect(localStorage.getItem(`${persistenceName}__flags`)).toBeNull()
                        expect(lib.consumeCookieIdentityChange()).toBe(false)
                        expect(sessionStore._get(`${persistenceName}_cookie_identity_change_pending`)).toBeNull()

                        splitLib = new PostHogPersistence({
                            ...makeConfig('localStorage+cookie', true),
                            split_storage: true,
                        })

                        expect(splitLib.props[ENABLED_FEATURE_FLAGS]).toBeUndefined()
                        expect(splitLib.props[PERSISTENCE_FEATURE_FLAG_DETAILS]).toBeUndefined()
                    } finally {
                        lib?.destroy()
                        splitLib?.destroy()
                    }
                }
            )

            it('clear resets the memoized campaign params URL so subsequent updates re-read the current URL', () => {
                const urlSpy = vi
                    .spyOn(document, 'URL', 'get')
                    .mockReturnValue('https://a.example.test/?utm_source=test&utm_medium=qa&utm_campaign=xsub')
                const lib = new PostHogPersistence(makeConfig('sessionStorage', false))

                try {
                    expect(lib.update_campaign_params()).toMatchObject({
                        utm_source: 'test',
                        utm_medium: 'qa',
                        utm_campaign: 'xsub',
                    })
                    expect(lib.update_campaign_params()).toBeUndefined()

                    lib.clear()

                    expect(lib.update_campaign_params()).toMatchObject({
                        utm_source: 'test',
                        utm_medium: 'qa',
                        utm_campaign: 'xsub',
                    })
                } finally {
                    urlSpy.mockRestore()
                    lib.clear()
                    lib.destroy()
                }
            })

            it('flag on: reopening after a sibling reset removes stale event-visible localStorage properties', () => {
                const cookieProperties = {
                    distinct_id: 'new-anonymous',
                    $device_id: 'preserved-device',
                    $user_state: 'anonymous',
                }
                document.cookie = encodeCookie(cookieProperties)
                cookieStore._set(
                    getCookiePersistedPropertiesMetadataName(persistenceName),
                    getCookiePersistedPropertiesMetadata(cookieProperties, ['custom_property'])
                )
                localStorage.setItem(
                    persistenceName,
                    JSON.stringify({
                        distinct_id: 'identified-user',
                        $user_state: 'identified',
                        custom_property: 'old-user',
                        local_only_property: 'preserved',
                        $user_id: 'identified-user',
                        __alias: 'old-alias',
                        $groups: { organization: 'previous-organization' },
                        [STORED_PERSON_PROPERTIES_KEY]: { plan: 'pro' },
                        [STORED_GROUP_PROPERTIES_KEY]: { organization: { plan: 'enterprise' } },
                        [ENABLED_FEATURE_FLAGS]: ['previous-flag'],
                        [PERSISTENCE_FEATURE_FLAG_DETAILS]: { 'previous-flag': { key: 'previous-flag' } },
                        [FLAG_CALL_REPORTED]: { 'previous-flag': true },
                    })
                )
                const config = {
                    ...makeConfig('localStorage+cookie', true),
                    cookie_persisted_properties: ['custom_property'],
                }

                const lib = new PostHogPersistence(config)

                expect(lib.props.distinct_id).toBe('new-anonymous')
                expect(lib.props.$device_id).toBe('preserved-device')
                expect(lib.props.custom_property).toBeUndefined()
                expect(lib.props.local_only_property).toBeUndefined()
                expect(lib.props.$user_id).toBeUndefined()
                expect(lib.props.__alias).toBeUndefined()
                expect(lib.props.$groups).toBeUndefined()
                expect(lib.props[STORED_PERSON_PROPERTIES_KEY]).toBeUndefined()
                expect(lib.props[STORED_GROUP_PROPERTIES_KEY]).toBeUndefined()
                expect(lib.props[ENABLED_FEATURE_FLAGS]).toBeUndefined()
                expect(lib.props[PERSISTENCE_FEATURE_FLAG_DETAILS]).toBeUndefined()
                expect(lib.props[FLAG_CALL_REPORTED]).toBeUndefined()
                expect(lib.consumeCookieIdentityChange()).toBe(true)
                expect(JSON.parse(localStorage.getItem(persistenceName)!).custom_property).toBeUndefined()
            })

            it('flag on: reopening treats an omitted user state as anonymous and clears groups', () => {
                document.cookie = encodeCookie({ distinct_id: 'shared-id' })
                localStorage.setItem(
                    persistenceName,
                    JSON.stringify({
                        distinct_id: 'shared-id',
                        $user_state: 'identified',
                        $user_id: 'shared-id',
                        $groups: { organization: 'previous-organization' },
                    })
                )

                const lib = new PostHogPersistence(makeConfig('localStorage+cookie', true))

                expect(lib.props.$user_state).toBe('anonymous')
                expect(lib.props.$user_id).toBeUndefined()
                expect(lib.props.$groups).toBeUndefined()
            })

            it('flag on: startup identity adoption clears stale split flag storage', () => {
                document.cookie = encodeCookie({ distinct_id: 'new-anonymous', $user_state: 'anonymous' })
                localStorage.setItem(
                    persistenceName,
                    JSON.stringify({ distinct_id: 'identified-user', $user_state: 'identified' })
                )
                localStorage.setItem(
                    `${persistenceName}__flags`,
                    JSON.stringify({
                        [ENABLED_FEATURE_FLAGS]: ['previous-flag'],
                        [PERSISTENCE_FEATURE_FLAG_DETAILS]: { 'previous-flag': { key: 'previous-flag' } },
                    })
                )

                const lib = new PostHogPersistence({
                    ...makeConfig('localStorage+cookie', true),
                    split_storage: true,
                })

                expect(lib.props[ENABLED_FEATURE_FLAGS]).toBeUndefined()
                expect(lib.props[PERSISTENCE_FEATURE_FLAG_DETAILS]).toBeUndefined()
                expect(localStore._parse(`${persistenceName}__flags`)).toEqual({})
            })

            it('flag on: preserves a newly configured cookie-backed property when a legacy cookie omits it', () => {
                document.cookie = encodeCookie({ distinct_id: 'identified-user' })
                localStorage.setItem(
                    persistenceName,
                    JSON.stringify({ distinct_id: 'identified-user', custom_property: 'preserved' })
                )

                const lib = new PostHogPersistence({
                    ...makeConfig('localStorage+cookie', true),
                    cookie_persisted_properties: ['custom_property'],
                })

                expect(lib.props.custom_property).toBe('preserved')
                expect(cookieStore._parse(persistenceName).custom_property).toBe('preserved')
            })

            it.each([false, 0])('flag on: preserves a cookie-backed falsy value (%s)', (customValue) => {
                const config = {
                    ...makeConfig('localStorage+cookie', true),
                    cookie_persisted_properties: ['custom_property'],
                }
                const lib = new PostHogPersistence(config)

                lib.register({ distinct_id: 'identified-user', custom_property: customValue })

                expect(cookieStore._parse(persistenceName).custom_property).toBe(customValue)
                expect(new PostHogPersistence(config).props.custom_property).toBe(customValue)
            })

            it('flag on: a live tab preserves a falsy built-in omitted by a legacy sibling writer', () => {
                const lib = new PostHogPersistence(makeConfig('localStorage+cookie', true))
                lib.register({ distinct_id: 'identified-user', [SESSION_RECORDING_IS_SAMPLED]: false })

                // Older SDKs filtered falsy values while constructing the cookie.
                // Their write invalidates the current sidecar fingerprint, so an
                // omitted false is not an authoritative removal.
                document.cookie = encodeCookie({ distinct_id: 'identified-user' })

                expect(lib.syncCookieProperties()).toBe(true)
                expect(lib.props[SESSION_RECORDING_IS_SAMPLED]).toBe(false)
            })

            it('flag on: treats an authoritative omitted user state as an anonymous identity change', () => {
                const lib = new PostHogPersistence(makeConfig('localStorage+cookie', true))
                lib.register({ distinct_id: 'shared-id', $user_state: 'identified', $user_id: 'shared-id' })

                // A legacy sibling reset can retain the generated distinct ID but
                // omit $user_state entirely.
                document.cookie = encodeCookie({ distinct_id: 'shared-id' })

                expect(lib.syncCookieProperties()).toBe(true)
                expect(lib.props.$user_state).toBe('anonymous')
                expect(lib.props.$user_id).toBeUndefined()
                expect(lib.consumeCookieIdentityChange()).toBe(true)
            })

            it('flag on: an anonymous ID change from a legacy writer clears prior event properties', () => {
                const lib = new PostHogPersistence(makeConfig('localStorage+cookie', true))
                lib.register({
                    distinct_id: 'old-anonymous',
                    $user_state: 'anonymous',
                    prior_user_property: 'private-value',
                })

                // Legacy writers can omit $user_state from their reset snapshot.
                document.cookie = encodeCookie({ distinct_id: 'new-anonymous' })

                expect(lib.syncCookieProperties()).toBe(true)
                expect(lib.props.distinct_id).toBe('new-anonymous')
                expect(lib.props.prior_user_property).toBeUndefined()
            })

            it('flag on: a live tab adopts a sibling identify before its next persistence write', () => {
                document.cookie = encodeCookie({ distinct_id: 'anonymous', $user_state: 'anonymous' })
                localStorage.setItem(
                    persistenceName,
                    JSON.stringify({ distinct_id: 'anonymous', $user_state: 'anonymous' })
                )
                const lib = new PostHogPersistence(makeConfig('localStorage+cookie', true))
                lib.register({
                    [STORED_PERSON_PROPERTIES_KEY]: { plan: 'free' },
                    [STORED_GROUP_PROPERTIES_KEY]: { organization: { plan: 'enterprise' } },
                })

                // Another subdomain identifies the user while this instance remains open.
                document.cookie = encodeCookie({ distinct_id: 'identified-user', $user_state: 'identified' })
                lib.register({ local_only_property: 'preserved' })

                expect(lib.props.distinct_id).toBe('identified-user')
                expect(lib.props.$user_state).toBe('identified')
                expect(lib.props.local_only_property).toBe('preserved')
                expect(lib.props[STORED_PERSON_PROPERTIES_KEY]).toBeUndefined()
                expect(lib.props[STORED_GROUP_PROPERTIES_KEY]).toEqual({ organization: { plan: 'enterprise' } })
                expect(cookieStore._parse(persistenceName).distinct_id).toBe('identified-user')
            })

            it('flag on: preserves a cookie-backed flag update while reconciling localStorage', () => {
                const initialFlags = { 'early-access-flag': false }
                document.cookie = encodeCookie({ distinct_id: 'anonymous', [ENABLED_FEATURE_FLAGS]: initialFlags })
                localStorage.setItem(
                    persistenceName,
                    JSON.stringify({ distinct_id: 'anonymous', [ENABLED_FEATURE_FLAGS]: initialFlags })
                )
                const lib = new PostHogPersistence({
                    ...makeConfig('localStorage+cookie', true),
                    cookie_persisted_properties: [ENABLED_FEATURE_FLAGS],
                    split_storage: true,
                })

                // Another subdomain updates only the shared cookie. This origin's
                // localStorage remains stale until the next local write.
                document.cookie = encodeCookie({
                    distinct_id: 'anonymous',
                    [ENABLED_FEATURE_FLAGS]: { 'early-access-flag': true },
                })
                lib.register({ local_only_property: 'preserved' })

                expect(lib.props[ENABLED_FEATURE_FLAGS]).toEqual({ 'early-access-flag': true })
                expect(
                    JSON.parse(localStorage.getItem(`${persistenceName}__flags`) || '{}')[ENABLED_FEATURE_FLAGS]
                ).toEqual({ 'early-access-flag': true })
            })

            it('flag on: does not mark a failed cookie mirror as observed', () => {
                document.cookie = encodeCookie({ distinct_id: 'anonymous', $user_state: 'anonymous' })
                localStorage.setItem(
                    persistenceName,
                    JSON.stringify({ distinct_id: 'anonymous', $user_state: 'anonymous' })
                )
                const lib = new PostHogPersistence(makeConfig('localStorage+cookie', true))
                const setSpy = vi.spyOn(cookieStore, '_set').mockImplementation(() => false)

                lib.register({ distinct_id: 'identified-user', $user_state: 'identified' })
                setSpy.mockRestore()

                expect(lib.syncCookieProperties()).toBe(false)
                expect(lib.props.distinct_id).toBe('identified-user')
                expect(lib.props.$user_state).toBe('identified')
            })

            it('flag on: explicit registration wins over an unobserved sibling value', () => {
                document.cookie = encodeCookie({ distinct_id: 'anonymous', custom_property: 'sibling-value' })
                localStorage.setItem(
                    persistenceName,
                    JSON.stringify({ distinct_id: 'anonymous', custom_property: 'local-value' })
                )
                const lib = new PostHogPersistence({
                    ...makeConfig('localStorage+cookie', true),
                    cookie_persisted_properties: ['custom_property'],
                })
                document.cookie = encodeCookie({ distinct_id: 'anonymous', custom_property: 'new-sibling-value' })

                lib.register({ custom_property: 'explicit-value' })

                expect(lib.props.custom_property).toBe('explicit-value')
                expect(cookieStore._parse(persistenceName).custom_property).toBe('explicit-value')
            })

            it('flag on: explicit removal wins over an unobserved sibling value', () => {
                document.cookie = encodeCookie({ distinct_id: 'anonymous', custom_property: 'old-value' })
                localStorage.setItem(
                    persistenceName,
                    JSON.stringify({ distinct_id: 'anonymous', custom_property: 'old-value' })
                )
                const lib = new PostHogPersistence({
                    ...makeConfig('localStorage+cookie', true),
                    cookie_persisted_properties: ['custom_property'],
                })
                document.cookie = encodeCookie({ distinct_id: 'anonymous', custom_property: 'new-sibling-value' })

                lib.unregister('custom_property')

                expect(lib.props.custom_property).toBeUndefined()
                expect(cookieStore._parse(persistenceName).custom_property).toBeUndefined()
            })

            it('flag on: does not hide a sibling update that lands immediately after a write', () => {
                document.cookie = encodeCookie({ distinct_id: 'anonymous', $user_state: 'anonymous' })
                localStorage.setItem(
                    persistenceName,
                    JSON.stringify({ distinct_id: 'anonymous', $user_state: 'anonymous' })
                )
                const lib = new PostHogPersistence(makeConfig('localStorage+cookie', true))
                const writeEntry = (lib as any)._writeEntry.bind(lib)
                const writeSpy = vi.spyOn(lib as any, '_writeEntry').mockImplementation((...args: any[]) => {
                    const stored = writeEntry(...args)
                    // Models a sibling write after our storage write but before
                    // `_rememberCurrentCookieProperties` runs.
                    document.cookie = encodeCookie({ distinct_id: 'identified-user', $user_state: 'identified' })
                    return stored
                })

                lib.register({ local_only_property: 'preserved' })
                writeSpy.mockRestore()

                expect(lib.syncCookieProperties()).toBe(true)
                expect(lib.props.distinct_id).toBe('identified-user')
                expect(lib.props.$user_state).toBe('identified')
                expect(lib.props.local_only_property).toBe('preserved')
            })

            it('flag on: a live tab adopts a sibling reset before its next capture', () => {
                document.cookie = encodeCookie({ distinct_id: 'identified-user', $user_state: 'identified' })
                localStorage.setItem(
                    persistenceName,
                    JSON.stringify({
                        distinct_id: 'identified-user',
                        $user_state: 'identified',
                        $user_id: 'identified-user',
                        __alias: 'old-alias',
                    })
                )
                const lib = new PostHogPersistence(makeConfig('localStorage+cookie', true))

                document.cookie = encodeCookie({ distinct_id: 'new-anonymous', $user_state: 'anonymous' })

                expect(lib.syncCookieProperties()).toBe(true)
                expect(lib.props.distinct_id).toBe('new-anonymous')
                expect(lib.props.$user_state).toBe('anonymous')
                expect(lib.props.$user_id).toBeUndefined()
                expect(lib.props.__alias).toBeUndefined()
            })

            it('flag on: a live tab drops prior-user $fbc when it adopts a sibling reset', () => {
                const fbcState = { value: 'fb.1.1700000000000.prior-user', delivered: true }
                document.cookie = encodeCookie({
                    distinct_id: 'identified-user',
                    $user_state: 'identified',
                    [PERSISTENCE_FACEBOOK_CLICK_ID]: fbcState,
                })
                localStorage.setItem(
                    persistenceName,
                    JSON.stringify({
                        distinct_id: 'identified-user',
                        $user_state: 'identified',
                        [PERSISTENCE_FACEBOOK_CLICK_ID]: fbcState,
                    })
                )
                const lib = new PostHogPersistence(makeConfig('localStorage+cookie', true))

                document.cookie = encodeCookie({ distinct_id: 'new-anonymous', $user_state: 'anonymous' })

                expect(lib.syncCookieProperties()).toBe(true)
                expect(lib.props[PERSISTENCE_FACEBOOK_CLICK_ID]).toBeUndefined()
            })

            it('flag on: a same-ID sibling reset clears stale user identity', () => {
                document.cookie = encodeCookie({ distinct_id: 'shared-id', $user_state: 'identified' })
                localStorage.setItem(
                    persistenceName,
                    JSON.stringify({ distinct_id: 'shared-id', $user_state: 'identified', $user_id: 'shared-id' })
                )
                const lib = new PostHogPersistence(makeConfig('localStorage+cookie', true))

                document.cookie = encodeCookie({ distinct_id: 'shared-id', $user_state: 'anonymous' })

                expect(lib.syncCookieProperties()).toBe(true)
                expect(lib.props.$user_state).toBe('anonymous')
                expect(lib.props.$user_id).toBeUndefined()
            })

            it('flag on: a sibling reset removes prior local data before applying a new explicit registration', () => {
                document.cookie = encodeCookie({ distinct_id: 'identified-user', custom_property: 'old-user' })
                localStorage.setItem(
                    persistenceName,
                    JSON.stringify({
                        distinct_id: 'identified-user',
                        custom_property: 'old-user',
                        local_only_property: 'preserved',
                    })
                )
                const config = {
                    ...makeConfig('localStorage+cookie', true),
                    cookie_persisted_properties: ['custom_property'],
                }
                const lib = new PostHogPersistence(config)

                const resetCookieProperties = { distinct_id: 'new-anonymous', $user_state: 'anonymous' }
                document.cookie = encodeCookie(resetCookieProperties)
                cookieStore._set(
                    getCookiePersistedPropertiesMetadataName(persistenceName),
                    getCookiePersistedPropertiesMetadata(resetCookieProperties, ['custom_property'])
                )
                lib.register({ another_local_property: 'also-preserved' })

                expect(lib.props.custom_property).toBeUndefined()
                expect(lib.props.local_only_property).toBeUndefined()
                expect(lib.props.another_local_property).toBe('also-preserved')
                expect(cookieStore._parse(persistenceName).custom_property).toBeUndefined()
            })

            it('flag on: a background write preserves pending identity cleanup across reload', () => {
                document.cookie = encodeCookie({ distinct_id: 'identified-user', $user_state: 'identified' })
                localStorage.setItem(
                    persistenceName,
                    JSON.stringify({
                        distinct_id: 'identified-user',
                        $user_state: 'identified',
                        prior_user_property: 'private-value',
                        [STORED_PERSON_PROPERTIES_KEY]: { plan: 'pro' },
                        [ENABLED_FEATURE_FLAGS]: ['previous-flag'],
                    })
                )
                const config = makeConfig('localStorage+cookie', true)
                const lib = new PostHogPersistence(config)

                document.cookie = encodeCookie({ distinct_id: 'new-anonymous', $user_state: 'anonymous' })
                lib.register({ current_user_property: 'current-value' })

                expect(lib.props.prior_user_property).toBeUndefined()
                expect(lib.props[STORED_PERSON_PROPERTIES_KEY]).toBeUndefined()
                expect(lib.props[ENABLED_FEATURE_FLAGS]).toBeUndefined()
                const reloaded = new PostHogPersistence(config)
                expect(reloaded.props.current_user_property).toBe('current-value')
                expect(reloaded.consumeCookieIdentityChange()).toBe(true)
            })

            it('flag on: a local reset is not rolled back when a stale sibling writes during the clear window', () => {
                document.cookie = encodeCookie({ distinct_id: 'identified-user', $user_state: 'identified' })
                localStorage.setItem(
                    persistenceName,
                    JSON.stringify({ distinct_id: 'identified-user', $user_state: 'identified' })
                )
                const config = {
                    ...makeConfig('localStorage+cookie', true),
                    persistence_save_debounce_ms: 250,
                }
                const lib = new PostHogPersistence(config)

                lib._beginCookieSyncSuppression()
                lib.clear()
                lib.register({ distinct_id: 'new-anonymous', $user_state: 'anonymous' })
                document.cookie = encodeCookie({ distinct_id: 'identified-user', $user_state: 'identified' })
                lib._endCookieSyncSuppression()

                expect(lib.props.distinct_id).toBe('new-anonymous')
                expect(cookieStore._parse(persistenceName).distinct_id).toBe('new-anonymous')
            })

            it('flag on: canceling suppression drops pending partial writes', () => {
                vi.useFakeTimers()
                const config = {
                    ...makeConfig('localStorage+cookie', true),
                    persistence_save_debounce_ms: 250,
                }
                const lib = new PostHogPersistence(config)
                const cookieBefore = document.cookie

                lib._beginCookieSyncSuppression()
                lib.register({ distinct_id: 'partial-identity', $user_state: 'identified' })
                lib._endCookieSyncSuppression(false)
                vi.advanceTimersByTime(250)

                expect(document.cookie).toBe(cookieBefore)
                vi.useRealTimers()
            })

            it('flag on: suppression publishes only the complete identity snapshot without debounce', () => {
                document.cookie = encodeCookie({ distinct_id: 'anonymous', $user_state: 'anonymous' })
                localStorage.setItem(
                    persistenceName,
                    JSON.stringify({ distinct_id: 'anonymous', $user_state: 'anonymous' })
                )
                const lib = new PostHogPersistence(makeConfig('localStorage+cookie', true))

                lib._beginCookieSyncSuppression()
                lib.register({ distinct_id: 'identified-user' })
                expect(cookieStore._parse(persistenceName)).toMatchObject({
                    distinct_id: 'anonymous',
                    $user_state: 'anonymous',
                })
                lib.register({ $user_state: 'identified' })
                expect(cookieStore._parse(persistenceName)).toMatchObject({
                    distinct_id: 'anonymous',
                    $user_state: 'anonymous',
                })
                lib._endCookieSyncSuppression()

                expect(cookieStore._parse(persistenceName)).toMatchObject({
                    distinct_id: 'identified-user',
                    $user_state: 'identified',
                })
            })

            it('flag on: a local identity update is not rolled back before its cookie write', () => {
                document.cookie = encodeCookie({ distinct_id: 'anonymous' })
                localStorage.setItem(persistenceName, JSON.stringify({ distinct_id: 'anonymous' }))
                const lib = new PostHogPersistence(makeConfig('localStorage+cookie', true))

                lib.register({ distinct_id: 'locally-identified' })

                expect(lib.props.distinct_id).toBe('locally-identified')
                expect(cookieStore._parse(persistenceName).distinct_id).toBe('locally-identified')
            })

            it('flag off: a live tab keeps legacy in-memory precedence', () => {
                document.cookie = encodeCookie({ distinct_id: 'anonymous' })
                localStorage.setItem(persistenceName, JSON.stringify({ distinct_id: 'anonymous' }))
                const lib = new PostHogPersistence(makeConfig('localStorage+cookie', false))

                document.cookie = encodeCookie({ distinct_id: 'identified-user' })

                expect(lib.syncCookieProperties()).toBe(false)
                expect(lib.props.distinct_id).toBe('anonymous')
            })

            it('flag on: a disabled live tab does not adopt a sibling cookie', () => {
                document.cookie = encodeCookie({ distinct_id: 'anonymous' })
                localStorage.setItem(persistenceName, JSON.stringify({ distinct_id: 'anonymous' }))
                const lib = new PostHogPersistence(makeConfig('localStorage+cookie', true))
                lib.set_disabled(true)

                document.cookie = encodeCookie({ distinct_id: 'identified-user' })

                expect(lib.syncCookieProperties()).toBe(false)
                expect(lib.props.distinct_id).toBe('anonymous')
            })

            it('reconciles a sibling cookie before re-enabling persistence with a storage migration', () => {
                document.cookie = encodeCookie({ distinct_id: 'anonymous' })
                localStorage.setItem(persistenceName, JSON.stringify({ distinct_id: 'anonymous' }))
                const oldConfig = {
                    ...makeConfig('localStorage+cookie', true),
                    disable_persistence: true,
                    persistence_save_debounce_ms: 250,
                }
                const lib = new PostHogPersistence(oldConfig, true)

                document.cookie = encodeCookie({ distinct_id: 'identified-user' })
                const newConfig = {
                    ...oldConfig,
                    disable_persistence: false,
                    cookie_persisted_properties: ['custom_property'],
                }
                lib.update_config(newConfig, oldConfig, false)

                expect(lib.props.distinct_id).toBe('identified-user')
                expect(cookieStore._parse(persistenceName).distinct_id).toBe('identified-user')
            })

            it('enabling cookie precedence through update_config adopts the shared cookie without clearing it', () => {
                document.cookie = encodeCookie({ distinct_id: 'anonymous' })
                localStorage.setItem(persistenceName, JSON.stringify({ distinct_id: 'anonymous' }))
                const oldConfig = makeConfig('localStorage+cookie', false)
                const lib = new PostHogPersistence(oldConfig)

                document.cookie = encodeCookie({ distinct_id: 'identified-user' })
                const newConfig = makeConfig('localStorage+cookie', true)
                lib.update_config(newConfig, oldConfig)

                expect(lib.props.distinct_id).toBe('identified-user')
                expect(cookieStore._parse(persistenceName).distinct_id).toBe('identified-user')
            })

            it('re-enabling precedence re-reads a cookie matching an older observed snapshot', () => {
                const sharedCookie = { distinct_id: 'shared-anonymous', $user_state: 'anonymous' }
                document.cookie = encodeCookie(sharedCookie)
                localStorage.setItem(persistenceName, JSON.stringify(sharedCookie))
                const enabledConfig = makeConfig('localStorage+cookie', true)
                const lib = new PostHogPersistence(enabledConfig)
                const disabledConfig = makeConfig('localStorage+cookie', false)

                lib.update_config(disabledConfig, enabledConfig)
                lib.register({ distinct_id: 'local-identified', $user_state: 'identified' })
                // A sibling restores the byte-identical snapshot observed before
                // precedence was disabled.
                document.cookie = encodeCookie(sharedCookie)
                lib.update_config(enabledConfig, disabledConfig)

                expect(lib.props.distinct_id).toBe('shared-anonymous')
                expect(lib.props.$user_state).toBe('anonymous')
            })

            it('persists a reconciled cookie snapshot when disabling precedence', () => {
                document.cookie = encodeCookie({ distinct_id: 'anonymous' })
                localStorage.setItem(persistenceName, JSON.stringify({ distinct_id: 'anonymous' }))
                const oldConfig = makeConfig('localStorage+cookie', true)
                const lib = new PostHogPersistence(oldConfig)

                document.cookie = encodeCookie({ distinct_id: 'identified-user' })
                const newConfig = makeConfig('localStorage+cookie', false)
                lib.update_config(newConfig, oldConfig)

                expect(lib.props.distinct_id).toBe('identified-user')
                expect(localStore._parse(persistenceName).distinct_id).toBe('identified-user')
                expect(new PostHogPersistence(newConfig).props.distinct_id).toBe('identified-user')
            })

            it('preserves the shared cookie when enabling precedence also rebuilds storage', () => {
                document.cookie = encodeCookie({ distinct_id: 'anonymous' })
                localStorage.setItem(persistenceName, JSON.stringify({ distinct_id: 'anonymous' }))
                const oldConfig = makeConfig('localStorage+cookie', false)
                const lib = new PostHogPersistence(oldConfig)

                document.cookie = encodeCookie({ distinct_id: 'identified-user' })
                const newConfig = {
                    ...makeConfig('localStorage+cookie', true),
                    cookie_persisted_properties: ['custom_property'],
                    persistence_save_debounce_ms: 250,
                }
                lib.update_config(newConfig, oldConfig)

                expect(lib.props.distinct_id).toBe('identified-user')
                expect(cookieStore._parse(persistenceName).distinct_id).toBe('identified-user')
            })

            it('migrates a newly configured cookie-backed property without deleting its local value', () => {
                document.cookie = encodeCookie({ distinct_id: 'identified-user' })
                localStorage.setItem(
                    persistenceName,
                    JSON.stringify({ distinct_id: 'identified-user', custom_property: 'preserved' })
                )
                const oldConfig = makeConfig('localStorage+cookie', true)
                const lib = new PostHogPersistence(oldConfig)

                const newConfig = {
                    ...oldConfig,
                    cookie_persisted_properties: ['custom_property'],
                }
                lib.update_config(newConfig, oldConfig)

                expect(lib.props.custom_property).toBe('preserved')
                expect(cookieStore._parse(persistenceName).custom_property).toBe('preserved')
            })

            it('reconciles the shared cookie before migrating away from localStorage+cookie', () => {
                document.cookie = encodeCookie({ distinct_id: 'anonymous' })
                localStorage.setItem(persistenceName, JSON.stringify({ distinct_id: 'anonymous' }))
                const oldConfig = makeConfig('localStorage+cookie', true)
                const lib = new PostHogPersistence(oldConfig)

                document.cookie = encodeCookie({ distinct_id: 'identified-user' })
                const newConfig = makeConfig('localStorage', true)
                lib.update_config(newConfig, oldConfig)

                expect(lib.props.distinct_id).toBe('identified-user')
                expect(localStore._parse(persistenceName).distinct_id).toBe('identified-user')
            })

            it('restores the cookie immediately when cookie options change with debounced persistence', () => {
                document.cookie = encodeCookie({ distinct_id: 'identified-user' })
                localStorage.setItem(persistenceName, JSON.stringify({ distinct_id: 'identified-user' }))
                const oldConfig = {
                    ...makeConfig('localStorage+cookie', true),
                    cross_subdomain_cookie: false,
                    secure_cookie: false,
                    persistence_save_debounce_ms: 250,
                }
                const lib = new PostHogPersistence(oldConfig)

                const newConfig = { ...oldConfig, cross_subdomain_cookie: true }
                lib.update_config(newConfig, oldConfig)

                expect(cookieStore._parse(persistenceName).distinct_id).toBe('identified-user')
            })

            it('flag on: a legacy anonymous reset clears event properties but preserves hidden local state', () => {
                document.cookie = encodeCookie({ distinct_id: 'from_cookie' })
                localStorage.setItem(
                    persistenceName,
                    JSON.stringify({
                        distinct_id: 'from_localstorage',
                        // keys NOT in COOKIE_PERSISTED_PROPERTIES — they live only in localStorage
                        $surveys: ['s1', 's2'],
                        super_prop: 'value',
                    })
                )

                const lib = new PostHogPersistence(makeConfig('localStorage+cookie', true))

                expect(lib.props.distinct_id).toBe('from_cookie')
                expect(lib.props.$surveys).toEqual(['s1', 's2'])
                expect(lib.props.super_prop).toBeUndefined()
            })

            it('flag on: empty cookie is a no-op, localStorage round-trips intact', () => {
                expect(document.cookie).toEqual('')
                localStorage.setItem(persistenceName, JSON.stringify({ distinct_id: 'ls_only', super_prop: 'value' }))

                const lib = new PostHogPersistence(makeConfig('localStorage+cookie', true))

                expect(lib.props.distinct_id).toBe('ls_only')
                expect(lib.props.super_prop).toBe('value')
            })

            it('flag on: empty localStorage, cookie-only data populates props', () => {
                document.cookie = encodeCookie({ distinct_id: 'cookie_only', $device_id: 'd1' })
                expect(localStorage.getItem(persistenceName)).toBe(null)

                const lib = new PostHogPersistence(makeConfig('localStorage+cookie', true))

                expect(lib.props.distinct_id).toBe('cookie_only')
                expect(lib.props.$device_id).toBe('d1')
            })

            it('flag on: malformed identity does not clear valid local identity metadata', () => {
                document.cookie = encodeCookie({ distinct_id: null, $sesid: [1000, 'new-session', 1000] })
                localStorage.setItem(
                    persistenceName,
                    JSON.stringify({
                        distinct_id: 'valid-local-id',
                        $user_state: 'identified',
                        $user_id: 'valid-local-id',
                        __alias: 'alias',
                    })
                )

                const lib = new PostHogPersistence(makeConfig('localStorage+cookie', true))

                expect(lib.props.distinct_id).toBe('valid-local-id')
                expect(lib.props.$user_state).toBe('identified')
                expect(lib.props.$user_id).toBe('valid-local-id')
                expect(lib.props.__alias).toBe('alias')
            })

            it('flag on: a malformed live identity does not clear valid local identity metadata', () => {
                const lib = new PostHogPersistence(makeConfig('localStorage+cookie', true))
                lib.register({
                    distinct_id: 'valid-local-id',
                    $user_state: 'identified',
                    $user_id: 'valid-local-id',
                    __alias: 'alias',
                })

                document.cookie = encodeCookie({ distinct_id: null, $sesid: [1000, 'new-session', 1000] })

                expect(lib.syncCookieProperties()).toBe(true)
                expect(lib.props.distinct_id).toBe('valid-local-id')
                expect(lib.props.$user_state).toBe('identified')
                expect(lib.props.$user_id).toBe('valid-local-id')
                expect(lib.props.__alias).toBe('alias')
            })

            it('flag on: defensive filter - null cookie value does NOT clobber valid localStorage value', () => {
                document.cookie = encodeCookie({ distinct_id: null })
                localStorage.setItem(persistenceName, JSON.stringify({ distinct_id: 'valid' }))

                const lib = new PostHogPersistence(makeConfig('localStorage+cookie', true))

                expect(lib.props.distinct_id).toBe('valid')
            })

            it('flag on: defensive filter - empty-string cookie value does NOT clobber valid localStorage value', () => {
                document.cookie = encodeCookie({ distinct_id: '' })
                localStorage.setItem(persistenceName, JSON.stringify({ distinct_id: 'valid' }))

                const lib = new PostHogPersistence(makeConfig('localStorage+cookie', true))

                expect(lib.props.distinct_id).toBe('valid')
            })

            it('flag on: has no effect for non-conflicting keys regardless of source', () => {
                document.cookie = encodeCookie({ distinct_id: 'from_cookie', cookie_only_key: 'c' })
                localStorage.setItem(persistenceName, JSON.stringify({ super_prop: 'ls', ls_only_key: 'l' }))

                const lib = new PostHogPersistence(makeConfig('localStorage+cookie', true))

                // All non-conflicting keys merge into props from their respective stores
                expect(lib.props.distinct_id).toBe('from_cookie')
                expect(lib.props.cookie_only_key).toBe('c')
                expect(lib.props.super_prop).toBe('ls')
                expect(lib.props.ls_only_key).toBe('l')
            })
        })

        it('should allow swapping between storage methods', () => {
            const expectedProps = () => ({ distinct_id: 'test', test_prop: 'test_val', $is_identified: false })

            let config = makePostHogConfig('test', 'localStorage+cookie')
            const lib = new PostHogPersistence(makePostHogConfig('test', 'localStorage+cookie'))
            lib.register(expectedProps())

            expect(lib.properties()).toEqual(expectedProps())
            expect(document.cookie).toContain(
                `ph__posthog=${encode({
                    distinct_id: 'test',
                })}`
            )
            expect(document.cookie).not.toContain('test_prop')
            expect(localStorage.getItem('ph__posthog')).toEqual(JSON.stringify(expectedProps()))

            // Swap to memory
            let newConfig = makePostHogConfig('test', 'memory')
            lib.update_config(newConfig, config)
            config = newConfig

            // Check stores were cleared but properties are the same
            expect(document.cookie).toEqual('')
            expect(localStorage.getItem('ph__posthog')).toEqual(null)
            expect(lib.properties()).toEqual(expectedProps())

            // Swap to localStorage
            newConfig = makePostHogConfig('test', 'localStorage')
            lib.update_config(newConfig, config)
            config = newConfig

            // Check store contains data and props are the same
            expect(document.cookie).toEqual('')
            expect(localStorage.getItem('ph__posthog')).toEqual(JSON.stringify(expectedProps()))
            expect(lib.properties()).toEqual(expectedProps())
        })
    })

    describe('posthog', () => {
        it('should not store anything in localstorage, or cookies when in sessionStorage mode', () => {
            const token = uuidv7()
            const persistenceKey = `ph_${token}_posthog`
            const posthog = new PostHog().init(token, {
                persistence: 'sessionStorage',
                bootstrap: { distinctID: 'test' },
            })
            posthog.register({ distinct_id: 'test', test_prop: 'test_val' })
            posthog.capture('test_event')
            expect(window.localStorage.getItem(persistenceKey)).toEqual(null)
            expect(document.cookie).toEqual('')
            expect(window.sessionStorage.getItem(persistenceKey)).toBeTruthy()
        })

        it('should not store anything in localstorage, sessionstorage, or cookies when in memory mode', () => {
            const token = uuidv7()
            const persistenceKey = `ph_${token}_posthog`
            const posthog = new PostHog().init(token, {
                persistence: 'memory',
                bootstrap: { distinctID: 'test' },
            })
            posthog.register({ distinct_id: 'test', test_prop: 'test_val' })
            posthog.capture('test_event')
            expect(window.localStorage.getItem(persistenceKey)).toEqual(null)
            expect(window.sessionStorage.getItem(persistenceKey)).toEqual(null)
            expect(document.cookie).toEqual('')
        })

        it('should not store anything in cookies when in localstorage mode', () => {
            const token = uuidv7()
            const persistenceKey = `ph_${token}_posthog`
            const posthog = new PostHog().init(token, {
                persistence: 'localStorage',
            })
            posthog.register({ distinct_id: 'test', test_prop: 'test_val' })
            posthog.capture('test_event')
            expect(window.localStorage.getItem(persistenceKey)).toBeTruthy()
            expect(window.sessionStorage.getItem(persistenceKey)).toBeTruthy()
            expect(document.cookie).toEqual('')
        })
    })
})

describe('flag and survey storage split', () => {
    const MAIN = 'ph__posthog'
    const FLAGS = 'ph__posthog__flags'
    const SURVEYS_ENTRY = 'ph__posthog__surveys'

    const FLAG_CLUSTER: Record<string, any> = {
        [ENABLED_FEATURE_FLAGS]: { beta: true, exp: 'control' },
        [PERSISTENCE_ACTIVE_FEATURE_FLAGS]: ['beta', 'exp'],
        [PERSISTENCE_FEATURE_FLAG_DETAILS]: { flags: { beta: { enabled: true } } },
        [PERSISTENCE_FEATURE_FLAG_PAYLOADS]: { beta: { k: 'v' } },
        [PERSISTENCE_FEATURE_FLAG_REQUEST_ID]: 'req-123',
        [PERSISTENCE_FEATURE_FLAG_EVALUATED_AT]: 1717200000000,
    }
    const SURVEY_DATA: Record<string, any> = { [SURVEYS]: [{ id: 's1', name: 'NPS' }] }

    const parse = (key: string): any => JSON.parse(localStorage.getItem(key) || 'null')

    const makeConfig = (overrides: Partial<PostHogConfig> = {}): PostHogConfig =>
        ({
            ...makePostHogConfig('test', 'localStorage'),
            split_storage: true,
            ...overrides,
        }) as PostHogConfig

    const gateOffConfig = (): PostHogConfig => makePostHogConfig('test', 'localStorage')

    beforeEach(() => {
        resetLocalStorageSupported()
        resetSessionStorageSupported()
        localStorage.clear()
        document.cookie = ''
    })

    afterEach(() => {
        localStorage.clear()
        document.cookie = ''
    })

    describe('gate off (default) keeps current single-blob behaviour', () => {
        it('writes flag and survey keys into the single main blob, no group entries', () => {
            const lib = new PostHogPersistence(gateOffConfig())
            lib.register({ ...FLAG_CLUSTER, ...SURVEY_DATA, distinct_id: 'd' })

            expect(parse(FLAGS)).toBeNull()
            expect(parse(SURVEYS_ENTRY)).toBeNull()
            const main = parse(MAIN)
            expect(main[ENABLED_FEATURE_FLAGS]).toEqual(FLAG_CLUSTER[ENABLED_FEATURE_FLAGS])
            expect(main[SURVEYS]).toEqual(SURVEY_DATA[SURVEYS])
            expect(main['distinct_id']).toBe('d')
        })

        it('never writes to the group entries', () => {
            const setSpy = vi.spyOn(localStore, '_set')
            const lib = new PostHogPersistence(gateOffConfig())
            lib.register({ ...FLAG_CLUSTER, ...SURVEY_DATA, distinct_id: 'd' })

            const groupWrites = setSpy.mock.calls.filter(([name]) => name === FLAGS || name === SURVEYS_ENTRY)
            expect(groupWrites).toEqual([])
            setSpy.mockRestore()
        })
    })

    describe('gate on partitions into group entries', () => {
        it('writes the cluster to __flags, surveys to __surveys, strips both from main', () => {
            const lib = new PostHogPersistence(makeConfig())
            lib.register({ ...FLAG_CLUSTER, ...SURVEY_DATA, distinct_id: 'd' })

            const flags = parse(FLAGS)
            const surveys = parse(SURVEYS_ENTRY)
            const main = parse(MAIN)

            Object.entries(FLAG_CLUSTER).forEach(([k, v]) => expect(flags[k]).toEqual(v))
            expect(surveys[SURVEYS]).toEqual(SURVEY_DATA[SURVEYS])
            expect(main['distinct_id']).toBe('d')
            Object.keys(FLAG_CLUSTER).forEach((k) => expect(main[k]).toBeUndefined())
            expect(main[SURVEYS]).toBeUndefined()
            // flags and surveys live in different entries
            expect(flags[SURVEYS]).toBeUndefined()
            expect(surveys[ENABLED_FEATURE_FLAGS]).toBeUndefined()
        })

        it('round-trips all grouped values back into props on reload', () => {
            const lib = new PostHogPersistence(makeConfig())
            lib.register({ ...FLAG_CLUSTER, ...SURVEY_DATA, distinct_id: 'd' })

            const reloaded = new PostHogPersistence(makeConfig())
            Object.entries(FLAG_CLUSTER).forEach(([k, v]) => expect(reloaded.props[k]).toEqual(v))
            expect(reloaded.props[SURVEYS]).toEqual(SURVEY_DATA[SURVEYS])
            expect(reloaded.props['distinct_id']).toBe('d')
        })

        it('the whole flag cluster lands in __flags in a single write (atomic)', () => {
            const lib = new PostHogPersistence(makeConfig())
            lib.register({ distinct_id: 'd' })

            const setSpy = vi.spyOn(localStore, '_set')
            setSpy.mockClear()

            lib.register(FLAG_CLUSTER)

            const flagWrites = setSpy.mock.calls.filter(([name]) => name === FLAGS)
            expect(flagWrites).toHaveLength(1)
            const [, written] = flagWrites[0]
            Object.entries(FLAG_CLUSTER).forEach(([k, v]) => expect((written as any)[k]).toEqual(v))
            setSpy.mockRestore()
        })
    })

    describe('volatile metadata does not dirty the group entries', () => {
        // $feature_flag_evaluated_at, $feature_flag_request_id, and
        // $surveys_loaded_at change on every /flags (or /surveys) load even when
        // the meaningful content is unchanged. Rewriting a multi-hundred-KB group
        // entry just to refresh them re-broadcasts the payload to every open tab
        // on each SPA navigation — exactly the cross-tab storage-event pressure
        // the split exists to remove. A volatile-only change skips the write; the
        // freshest value rides along on the next content write.
        it.each([
            {
                label: '$feature_flag_evaluated_at',
                entry: FLAGS,
                register: { [PERSISTENCE_FEATURE_FLAG_EVALUATED_AT]: 1717200099999 },
            },
            {
                label: '$feature_flag_request_id',
                entry: FLAGS,
                register: { [PERSISTENCE_FEATURE_FLAG_REQUEST_ID]: 'req-789' },
            },
            {
                label: '$surveys_loaded_at',
                entry: SURVEYS_ENTRY,
                register: { [SURVEYS_LOADED_AT]: 1717200099999 },
            },
        ])('registering only a fresh $label does not rewrite the group entry', ({ entry, register }) => {
            const lib = new PostHogPersistence(makeConfig())
            lib.register({ ...FLAG_CLUSTER, ...SURVEY_DATA, [SURVEYS_LOADED_AT]: 1717200000000, distinct_id: 'd' })

            const setSpy = vi.spyOn(localStore, '_set')
            setSpy.mockClear()
            lib.register(register)

            expect(setSpy.mock.calls.map(([name]) => name)).not.toContain(entry)
            setSpy.mockRestore()
        })

        it('a content change writes the group entry with the freshest volatile values riding along', () => {
            const lib = new PostHogPersistence(makeConfig())
            lib.register({ ...FLAG_CLUSTER, distinct_id: 'd' })

            lib.register({ [PERSISTENCE_FEATURE_FLAG_EVALUATED_AT]: 1717200099999 })
            expect(parse(FLAGS)[PERSISTENCE_FEATURE_FLAG_EVALUATED_AT]).toEqual(1717200000000)

            lib.register({ [ENABLED_FEATURE_FLAGS]: { beta: false } })
            const flagsEntry = parse(FLAGS)
            expect(flagsEntry[ENABLED_FEATURE_FLAGS]).toEqual({ beta: false })
            expect(flagsEntry[PERSISTENCE_FEATURE_FLAG_EVALUATED_AT]).toEqual(1717200099999)
        })

        it('the in-memory value is always the freshest even while disk lags', () => {
            const lib = new PostHogPersistence(makeConfig())
            lib.register({ ...FLAG_CLUSTER, distinct_id: 'd' })

            lib.register({ [PERSISTENCE_FEATURE_FLAG_REQUEST_ID]: 'req-789' })

            expect(lib.props[PERSISTENCE_FEATURE_FLAG_REQUEST_ID]).toEqual('req-789')
            expect(parse(FLAGS)[PERSISTENCE_FEATURE_FLAG_REQUEST_ID]).toEqual('req-123')
        })

        it('a returning visitor whose loads only refresh volatile values never rewrites the entry', () => {
            localStorage.setItem(MAIN, JSON.stringify({ distinct_id: 'd' }))
            localStorage.setItem(FLAGS, JSON.stringify(FLAG_CLUSTER))

            const lib = new PostHogPersistence(makeConfig())
            const setSpy = vi.spyOn(localStore, '_set')
            setSpy.mockClear()

            lib.register({
                [PERSISTENCE_FEATURE_FLAG_EVALUATED_AT]: 1717200099999,
                [PERSISTENCE_FEATURE_FLAG_REQUEST_ID]: 'req-789',
            })

            expect(setSpy.mock.calls.map(([name]) => name)).not.toContain(FLAGS)
            setSpy.mockRestore()
        })
    })

    describe('per-entry fingerprints decouple the writes', () => {
        it('a main-blob change does not rewrite __flags or __surveys', () => {
            const lib = new PostHogPersistence(makeConfig())
            lib.register({ ...FLAG_CLUSTER, ...SURVEY_DATA, distinct_id: 'd' })

            const setSpy = vi.spyOn(localStore, '_set')
            setSpy.mockClear()

            lib.register({ distinct_id: 'd2' })

            const names = setSpy.mock.calls.map(([name]) => name)
            expect(names).toContain(MAIN)
            expect(names).not.toContain(FLAGS)
            expect(names).not.toContain(SURVEYS_ENTRY)
            setSpy.mockRestore()
        })

        it('a flag change rewrites only __flags', () => {
            const lib = new PostHogPersistence(makeConfig())
            lib.register({ ...FLAG_CLUSTER, ...SURVEY_DATA, distinct_id: 'd' })

            const setSpy = vi.spyOn(localStore, '_set')
            setSpy.mockClear()

            lib.register({ [ENABLED_FEATURE_FLAGS]: { beta: false, exp: 'test' } })

            const names = setSpy.mock.calls.map(([name]) => name)
            expect(names).toContain(FLAGS)
            expect(names).not.toContain(MAIN)
            expect(names).not.toContain(SURVEYS_ENTRY)
            setSpy.mockRestore()
        })

        // A returning visitor loads __flags from disk. The frequent main-blob
        // saves posthog fires at startup (before fresh flags return from the
        // network) must not rewrite — and so re-broadcast to every open tab —
        // the unchanged flag blob. Loading must seed the same fingerprint a
        // write produces, so the very first save recognises it as unchanged.
        //
        // The cookie-option setters (set_cross_subdomain / set_secure) fire once
        // each on construction as their in-memory option transitions from
        // undefined to its configured value. They must not churn the
        // localStorage-only group entries either, so the concrete-cookie-options
        // case (what posthog-core actually constructs with) is covered too.
        it.each([
            { label: 'cookie options unset', extra: {} },
            {
                label: 'concrete cookie options (production)',
                extra: { secure_cookie: true, cross_subdomain_cookie: false },
            },
        ])('a returning visitor does not rewrite the unchanged __flags it loaded ($label)', ({ extra }) => {
            localStorage.setItem(MAIN, JSON.stringify({ distinct_id: 'd' }))
            localStorage.setItem(FLAGS, JSON.stringify(FLAG_CLUSTER))

            const setSpy = vi.spyOn(localStore, '_set')
            const lib = new PostHogPersistence(makeConfig(extra))

            // construction must not have rewritten the entry it just loaded
            expect(setSpy.mock.calls.filter(([name]) => name === FLAGS)).toEqual([])

            setSpy.mockClear()
            lib.register({ distinct_id: 'd2' })

            const names = setSpy.mock.calls.map(([name]) => name)
            expect(names).toContain(MAIN)
            expect(names).not.toContain(FLAGS)
            setSpy.mockRestore()
        })

        // Same returning-visitor guarantee for the survey payload: an unchanged
        // __surveys loaded from disk must not be rewritten/re-broadcast by the
        // startup main-blob saves.
        it('a returning visitor does not rewrite the unchanged __surveys it loaded', () => {
            localStorage.setItem(MAIN, JSON.stringify({ distinct_id: 'd' }))
            localStorage.setItem(SURVEYS_ENTRY, JSON.stringify(SURVEY_DATA))

            const setSpy = vi.spyOn(localStore, '_set')
            const lib = new PostHogPersistence(makeConfig())

            expect(setSpy.mock.calls.filter(([name]) => name === SURVEYS_ENTRY)).toEqual([])

            setSpy.mockClear()
            lib.register({ distinct_id: 'd2' })

            const names = setSpy.mock.calls.map(([name]) => name)
            expect(names).toContain(MAIN)
            expect(names).not.toContain(SURVEYS_ENTRY)
            setSpy.mockRestore()
        })

        // The flip side of seeding: the seed must suppress only the redundant
        // first write, never a real subsequent flag change. A genuine mutation
        // goes through _setProp -> _markGroupDirty, which clears the fast-path, so
        // the changed cluster must still land in __flags after a seeded load.
        it('still rewrites __flags when a flag changes after a seeded load', () => {
            localStorage.setItem(MAIN, JSON.stringify({ distinct_id: 'd' }))
            localStorage.setItem(FLAGS, JSON.stringify(FLAG_CLUSTER))

            const lib = new PostHogPersistence(makeConfig())
            const setSpy = vi.spyOn(localStore, '_set')
            setSpy.mockClear()

            lib.register({ [ENABLED_FEATURE_FLAGS]: { beta: false, exp: 'control' } })

            expect(setSpy.mock.calls.map(([name]) => name)).toContain(FLAGS)
            expect(parse(FLAGS)[ENABLED_FEATURE_FLAGS]).toEqual({ beta: false, exp: 'control' })
            setSpy.mockRestore()
        })
    })

    describe('one-shot migration from the old main-blob location', () => {
        it('reads the old location once, then moves grouped keys out of main', () => {
            localStorage.setItem(MAIN, JSON.stringify({ ...FLAG_CLUSTER, ...SURVEY_DATA, distinct_id: 'd' }))

            const lib = new PostHogPersistence(makeConfig())

            Object.entries(FLAG_CLUSTER).forEach(([k, v]) => expect(lib.props[k]).toEqual(v))
            expect(lib.props[SURVEYS]).toEqual(SURVEY_DATA[SURVEYS])

            const main = parse(MAIN)
            Object.keys(FLAG_CLUSTER).forEach((k) => expect(main[k]).toBeUndefined())
            expect(main[SURVEYS]).toBeUndefined()
            expect(main['distinct_id']).toBe('d')
            expect(parse(FLAGS)[ENABLED_FEATURE_FLAGS]).toEqual(FLAG_CLUSTER[ENABLED_FEATURE_FLAGS])
            expect(parse(SURVEYS_ENTRY)[SURVEYS]).toEqual(SURVEY_DATA[SURVEYS])
        })

        // Partial migration: __flags already exists on disk, but the main blob
        // still carries a flag-group key that __flags does not (an older SDK that
        // grouped fewer keys, or a gate-off / mixed-fleet tab that wrote a flag key
        // back to main). The leftover must end up in __flags, not be stripped from
        // main and lost — seeding the load fingerprint must not let the first save
        // skip this migration write.
        it('folds a main-blob leftover into __flags even when __flags already exists', () => {
            localStorage.setItem(FLAGS, JSON.stringify({ [ENABLED_FEATURE_FLAGS]: { beta: true } }))
            localStorage.setItem(
                MAIN,
                JSON.stringify({ [PERSISTENCE_FEATURE_FLAG_REQUEST_ID]: 'req-leftover', distinct_id: 'd' })
            )

            new PostHogPersistence(makeConfig())

            // the leftover is migrated into __flags and stripped from main
            expect(parse(FLAGS)[PERSISTENCE_FEATURE_FLAG_REQUEST_ID]).toBe('req-leftover')
            expect(parse(MAIN)[PERSISTENCE_FEATURE_FLAG_REQUEST_ID]).toBeUndefined()

            // a fresh reload still resolves it (proves it landed on disk, not just memory)
            const reloaded = new PostHogPersistence(makeConfig())
            expect(reloaded.props[PERSISTENCE_FEATURE_FLAG_REQUEST_ID]).toBe('req-leftover')
            expect(reloaded.props[ENABLED_FEATURE_FLAGS]).toEqual({ beta: true })
        })

        it('prefers the group entry over a stale value in the old main blob', () => {
            localStorage.setItem(MAIN, JSON.stringify({ [PERSISTENCE_FEATURE_FLAG_REQUEST_ID]: 'stale-main' }))
            localStorage.setItem(FLAGS, JSON.stringify({ [PERSISTENCE_FEATURE_FLAG_REQUEST_ID]: 'fresh-group' }))

            const lib = new PostHogPersistence(makeConfig())
            expect(lib.props[PERSISTENCE_FEATURE_FLAG_REQUEST_ID]).toBe('fresh-group')
        })
    })

    describe('downgrade / mixed fleet (transient miss, never wrong)', () => {
        it('a gate-off instance does not see grouped keys a gate-on instance split out', () => {
            const split = new PostHogPersistence(makeConfig())
            split.register({ ...FLAG_CLUSTER, ...SURVEY_DATA, distinct_id: 'd' })

            const old = new PostHogPersistence(gateOffConfig())
            Object.keys(FLAG_CLUSTER).forEach((k) => expect(old.props[k]).toBeUndefined())
            expect(old.props[SURVEYS]).toBeUndefined()
            expect(old.props['distinct_id']).toBe('d')
        })

        it('a live gate-off instance keeps its in-memory flags after a gate-on sibling strips main', () => {
            localStorage.setItem(MAIN, JSON.stringify({ ...FLAG_CLUSTER, distinct_id: 'd' }))

            const oldTab = new PostHogPersistence(gateOffConfig())
            expect(oldTab.props[ENABLED_FEATURE_FLAGS]).toEqual(FLAG_CLUSTER[ENABLED_FEATURE_FLAGS])

            // a newly-loaded gate-on tab migrates and strips flags from main
            new PostHogPersistence(makeConfig())
            expect(parse(MAIN)[ENABLED_FEATURE_FLAGS]).toBeUndefined()

            // the live old tab still has its in-memory copy (no storage listener re-reads)
            expect(oldTab.props[ENABLED_FEATURE_FLAGS]).toEqual(FLAG_CLUSTER[ENABLED_FEATURE_FLAGS])
        })
    })

    describe('reset / opt-out wipe every entry', () => {
        it('clear() removes the main blob and both group entries', () => {
            const lib = new PostHogPersistence(makeConfig())
            lib.register({ ...FLAG_CLUSTER, ...SURVEY_DATA, distinct_id: 'd' })
            expect(parse(FLAGS)).not.toBeNull()
            expect(parse(SURVEYS_ENTRY)).not.toBeNull()

            lib.clear()

            expect(parse(MAIN)).toBeNull()
            expect(parse(FLAGS)).toBeNull()
            expect(parse(SURVEYS_ENTRY)).toBeNull()
        })

        it('clear() removes orphaned group entries even when the gate is off', () => {
            localStorage.setItem(FLAGS, JSON.stringify(FLAG_CLUSTER))
            localStorage.setItem(SURVEYS_ENTRY, JSON.stringify(SURVEY_DATA))

            const lib = new PostHogPersistence(gateOffConfig())
            lib.clear()

            expect(parse(FLAGS)).toBeNull()
            expect(parse(SURVEYS_ENTRY)).toBeNull()
        })
    })

    describe('storage backends', () => {
        it('localStorage+cookie writes group entries to localStorage only, never the cookie', () => {
            const lib = new PostHogPersistence(makeConfig({ persistence: 'localStorage+cookie' }))
            lib.register({ ...FLAG_CLUSTER, ...SURVEY_DATA, distinct_id: 'd' })

            expect(parse(FLAGS)[ENABLED_FEATURE_FLAGS]).toEqual(FLAG_CLUSTER[ENABLED_FEATURE_FLAGS])
            expect(parse(SURVEYS_ENTRY)[SURVEYS]).toEqual(SURVEY_DATA[SURVEYS])
            expect(document.cookie).not.toContain('__flags')
            expect(document.cookie).not.toContain('__surveys')
            expect(document.cookie).not.toContain('feature_flag')
        })

        it.each(['memory', 'sessionStorage', 'cookie'])(
            '%s backend keeps the single blob even with the gate on',
            (mode) => {
                const lib = new PostHogPersistence(makeConfig({ persistence: mode as PostHogConfig['persistence'] }))
                lib.register({ ...FLAG_CLUSTER, ...SURVEY_DATA, distinct_id: 'd' })

                expect(parse(FLAGS)).toBeNull()
                expect(parse(SURVEYS_ENTRY)).toBeNull()
                expect(lib.props[ENABLED_FEATURE_FLAGS]).toEqual(FLAG_CLUSTER[ENABLED_FEATURE_FLAGS])
                expect(lib.props[SURVEYS]).toEqual(SURVEY_DATA[SURVEYS])
            }
        )
    })

    describe('overrides stay in the main blob', () => {
        it('feature flag overrides are not split out', () => {
            const lib = new PostHogPersistence(makeConfig())
            lib.register({ [PERSISTENCE_OVERRIDE_FEATURE_FLAGS]: { beta: false }, ...FLAG_CLUSTER })

            expect(parse(MAIN)[PERSISTENCE_OVERRIDE_FEATURE_FLAGS]).toEqual({ beta: false })
            expect(parse(FLAGS)[PERSISTENCE_OVERRIDE_FEATURE_FLAGS]).toBeUndefined()
        })
    })

    describe('refreshKey is group-aware', () => {
        it('pulls a grouped key from the __flags entry', () => {
            const lib = new PostHogPersistence(makeConfig())
            lib.register({ ...FLAG_CLUSTER, distinct_id: 'd' })

            const flags = parse(FLAGS)
            flags[PERSISTENCE_FEATURE_FLAG_REQUEST_ID] = 'req-from-sibling'
            localStorage.setItem(FLAGS, JSON.stringify(flags))

            lib.refreshKey(PERSISTENCE_FEATURE_FLAG_REQUEST_ID)
            expect(lib.props[PERSISTENCE_FEATURE_FLAG_REQUEST_ID]).toBe('req-from-sibling')
        })

        it('falls back to the un-migrated main blob for a grouped key absent from __flags', () => {
            const lib = new PostHogPersistence(makeConfig())
            localStorage.setItem(FLAGS, JSON.stringify({}))
            const main = parse(MAIN) || {}
            main[PERSISTENCE_FEATURE_FLAG_REQUEST_ID] = 'from-old-main'
            localStorage.setItem(MAIN, JSON.stringify(main))

            lib.refreshKey(PERSISTENCE_FEATURE_FLAG_REQUEST_ID)
            expect(lib.props[PERSISTENCE_FEATURE_FLAG_REQUEST_ID]).toBe('from-old-main')
        })

        it('deletes a grouped key absent from both __flags and main', () => {
            const lib = new PostHogPersistence(makeConfig())
            lib.props[PERSISTENCE_FEATURE_FLAG_REQUEST_ID] = 'stale'
            localStorage.setItem(FLAGS, JSON.stringify({}))
            const main = parse(MAIN) || {}
            delete main[PERSISTENCE_FEATURE_FLAG_REQUEST_ID]
            localStorage.setItem(MAIN, JSON.stringify(main))

            lib.refreshKey(PERSISTENCE_FEATURE_FLAG_REQUEST_ID)
            expect(lib.props[PERSISTENCE_FEATURE_FLAG_REQUEST_ID]).toBeUndefined()
        })
    })

    describe('runtime toggle of the gate via update_config', () => {
        // The split routing must follow `split_storage`
        // even when it flips without a persistence change.
        it('turning the gate on migrates flag/survey keys out of the main blob', () => {
            const off = gateOffConfig()
            const lib = new PostHogPersistence(off)
            lib.register({ ...FLAG_CLUSTER, ...SURVEY_DATA, distinct_id: 'd' })
            expect(parse(FLAGS)).toBeNull()
            expect(parse(MAIN)[ENABLED_FEATURE_FLAGS]).toEqual(FLAG_CLUSTER[ENABLED_FEATURE_FLAGS])

            lib.update_config(makeConfig(), off)

            expect(parse(FLAGS)[ENABLED_FEATURE_FLAGS]).toEqual(FLAG_CLUSTER[ENABLED_FEATURE_FLAGS])
            expect(parse(SURVEYS_ENTRY)[SURVEYS]).toEqual(SURVEY_DATA[SURVEYS])
            const main = parse(MAIN)
            Object.keys(FLAG_CLUSTER).forEach((k) => expect(main[k]).toBeUndefined())
            expect(main[SURVEYS]).toBeUndefined()
            expect(main['distinct_id']).toBe('d')
        })

        it('turning the gate off folds grouped keys back into main and drops the group entries', () => {
            const on = makeConfig()
            const lib = new PostHogPersistence(on)
            lib.register({ ...FLAG_CLUSTER, ...SURVEY_DATA, distinct_id: 'd' })
            expect(parse(FLAGS)).not.toBeNull()

            lib.update_config(gateOffConfig(), on)

            expect(parse(FLAGS)).toBeNull()
            expect(parse(SURVEYS_ENTRY)).toBeNull()
            const main = parse(MAIN)
            expect(main[ENABLED_FEATURE_FLAGS]).toEqual(FLAG_CLUSTER[ENABLED_FEATURE_FLAGS])
            expect(main[SURVEYS]).toEqual(SURVEY_DATA[SURVEYS])
        })

        it('keeps in-memory props intact across the toggle', () => {
            const off = gateOffConfig()
            const lib = new PostHogPersistence(off)
            lib.register({ ...FLAG_CLUSTER, ...SURVEY_DATA, distinct_id: 'd' })

            lib.update_config(makeConfig(), off)

            Object.entries(FLAG_CLUSTER).forEach(([k, v]) => expect(lib.props[k]).toEqual(v))
            expect(lib.props[SURVEYS]).toEqual(SURVEY_DATA[SURVEYS])
            expect(lib.props['distinct_id']).toBe('d')
        })

        // update_config can move to a backend that can't host the split
        // (localStorage -> memory) while the gate stays on. Eligibility must
        // re-resolve to "off" so the grouped keys fold back into the single blob
        // instead of being stranded in orphaned __flags / __surveys entries.
        it('drops the split when the backend becomes ineligible while the gate stays on', () => {
            const on = makeConfig()
            const lib = new PostHogPersistence(on)
            lib.register({ ...FLAG_CLUSTER, ...SURVEY_DATA, distinct_id: 'd' })
            expect(parse(FLAGS)).not.toBeNull()
            expect(parse(SURVEYS_ENTRY)).not.toBeNull()

            // still split_storage: true, but memory cannot host the split
            lib.update_config(makeConfig({ persistence: 'memory' }), on)

            expect((lib as any)._splitStorage).toBe(false)
            expect(parse(FLAGS)).toBeNull()
            expect(parse(SURVEYS_ENTRY)).toBeNull()
            // the grouped keys fold back into the (single) blob in memory, not stranded
            Object.entries(FLAG_CLUSTER).forEach(([k, v]) => expect(lib.props[k]).toEqual(v))
            expect(lib.props[SURVEYS]).toEqual(SURVEY_DATA[SURVEYS])
            expect(lib.props['distinct_id']).toBe('d')
        })

        // The reverse: starting on a backend that can't host the split (memory),
        // moving to localStorage with the gate on must adopt the split and migrate
        // the grouped keys out of the single blob into __flags / __surveys.
        it('adopts the split when the backend becomes eligible while the gate stays on', () => {
            const onMemory = makeConfig({ persistence: 'memory' })
            const lib = new PostHogPersistence(onMemory)
            lib.register({ ...FLAG_CLUSTER, ...SURVEY_DATA, distinct_id: 'd' })
            expect((lib as any)._splitStorage).toBe(false)
            expect(parse(FLAGS)).toBeNull()
            expect(parse(SURVEYS_ENTRY)).toBeNull()

            lib.update_config(makeConfig(), onMemory)

            expect((lib as any)._splitStorage).toBe(true)
            expect(parse(FLAGS)[ENABLED_FEATURE_FLAGS]).toEqual(FLAG_CLUSTER[ENABLED_FEATURE_FLAGS])
            expect(parse(SURVEYS_ENTRY)[SURVEYS]).toEqual(SURVEY_DATA[SURVEYS])
            const main = parse(MAIN)
            Object.keys(FLAG_CLUSTER).forEach((k) => expect(main[k]).toBeUndefined())
            expect(main[SURVEYS]).toBeUndefined()
            expect(main['distinct_id']).toBe('d')
            Object.entries(FLAG_CLUSTER).forEach(([k, v]) => expect(lib.props[k]).toEqual(v))
            expect(lib.props[SURVEYS]).toEqual(SURVEY_DATA[SURVEYS])
        })

        // A full round-trip across the eligibility boundary in both directions
        // must never strand the grouped keys: they follow the in-memory props the
        // whole way and land back in __flags / __surveys once the backend can host
        // the split again.
        it('round-trips grouped keys across localStorage -> memory -> localStorage without stranding them', () => {
            const onLocal = makeConfig()
            const lib = new PostHogPersistence(onLocal)
            lib.register({ ...FLAG_CLUSTER, ...SURVEY_DATA, distinct_id: 'd' })
            expect(parse(FLAGS)).not.toBeNull()
            expect(parse(SURVEYS_ENTRY)).not.toBeNull()

            // -> memory: split drops, grouped keys fold into the single blob
            const onMemory = makeConfig({ persistence: 'memory' })
            lib.update_config(onMemory, onLocal)
            expect((lib as any)._splitStorage).toBe(false)
            expect(parse(FLAGS)).toBeNull()
            expect(parse(SURVEYS_ENTRY)).toBeNull()
            Object.entries(FLAG_CLUSTER).forEach(([k, v]) => expect(lib.props[k]).toEqual(v))
            expect(lib.props[SURVEYS]).toEqual(SURVEY_DATA[SURVEYS])

            // -> localStorage: split re-adopts, grouped keys migrate back out
            lib.update_config(onLocal, onMemory)
            expect((lib as any)._splitStorage).toBe(true)
            expect(parse(FLAGS)[ENABLED_FEATURE_FLAGS]).toEqual(FLAG_CLUSTER[ENABLED_FEATURE_FLAGS])
            expect(parse(SURVEYS_ENTRY)[SURVEYS]).toEqual(SURVEY_DATA[SURVEYS])
            Object.entries(FLAG_CLUSTER).forEach(([k, v]) => expect(lib.props[k]).toEqual(v))
            expect(lib.props[SURVEYS]).toEqual(SURVEY_DATA[SURVEYS])
            expect(lib.props['distinct_id']).toBe('d')
        })
    })

    describe('empty group entries are not eagerly created', () => {
        it('a gate-on instance with no flag/survey data writes only the main blob', () => {
            const setSpy = vi.spyOn(localStore, '_set')
            const lib = new PostHogPersistence(makeConfig())
            lib.register({ distinct_id: 'd' })

            expect(parse(MAIN)['distinct_id']).toBe('d')
            expect(parse(FLAGS)).toBeNull()
            expect(parse(SURVEYS_ENTRY)).toBeNull()
            const groupWrites = setSpy.mock.calls.filter(([name]) => name === FLAGS || name === SURVEYS_ENTRY)
            expect(groupWrites).toEqual([])
            setSpy.mockRestore()
        })

        it('writes a group entry through to empty once it has held data', () => {
            const lib = new PostHogPersistence(makeConfig())
            lib.register({ ...FLAG_CLUSTER, distinct_id: 'd' })
            expect(parse(FLAGS)[ENABLED_FEATURE_FLAGS]).toEqual(FLAG_CLUSTER[ENABLED_FEATURE_FLAGS])

            Object.keys(FLAG_CLUSTER).forEach((k) => lib.unregister(k))

            expect(parse(FLAGS)).toEqual({})
        })

        it('clears a pre-existing group entry emptied within the debounce window', () => {
            vi.useFakeTimers()
            try {
                localStorage.setItem(FLAGS, JSON.stringify(FLAG_CLUSTER))

                const lib = new PostHogPersistence(makeConfig({ persistence_save_debounce_ms: 250 }))
                Object.keys(FLAG_CLUSTER).forEach((k) => lib.unregister(k))
                vi.advanceTimersByTime(250)

                expect(parse(FLAGS)).toEqual({})
            } finally {
                vi.runOnlyPendingTimers()
                vi.useRealTimers()
            }
        })
    })

    describe('the session-scoped sibling must not wipe the localStorage owner', () => {
        // posthog-core runs a second, sessionStorage-backed PostHogPersistence that
        // shares the main instance's storage name. set_config reconstructs it, and a
        // fresh instance's update_config -> set_secure calls remove() — which must not
        // delete the localStorage owner's __flags / __surveys entries.
        it('set_config leaves the owner __flags and __surveys entries intact', () => {
            const token = uuidv7()
            const ownerFlags = `ph_${token}_posthog__flags`
            const ownerSurveys = `ph_${token}_posthog__surveys`
            const posthog = new PostHog().init(token, {
                persistence: 'localStorage+cookie',
                split_storage: true,
                secure_cookie: false,
            })
            posthog.register({ ...FLAG_CLUSTER, ...SURVEY_DATA, distinct_id: 'd' })
            expect(parse(ownerFlags)).not.toBeNull()
            expect(parse(ownerSurveys)).not.toBeNull()

            posthog.set_config({})

            expect(parse(ownerFlags)).not.toBeNull()
            expect(parse(ownerSurveys)).not.toBeNull()
        })

        // The set_config path above is saved by `keepGroupEntries` on the cookie
        // setters, so it would still pass if the `_ownsSplitStorage` guard were
        // deleted. This case makes that guard load-bearing: a non-owning sibling
        // that gets disabled fires a *bare* remove() (no keepGroupEntries), and
        // only `_ownsSplitStorage` stops it wiping the owner's localStorage entry.
        it('a disabled non-owning sibling does not wipe the owner __flags entry', () => {
            const owner = new PostHogPersistence(makeConfig())
            owner.register({ ...FLAG_CLUSTER, distinct_id: 'd' })
            expect(parse(FLAGS)).not.toBeNull()

            // mirrors the sessionStorage instance posthog-core spins up: shares the
            // storage name, but ownsSplitStorage=false (third constructor arg)
            const sibling = new PostHogPersistence({ ...makeConfig(), persistence: 'sessionStorage' }, false, false)
            sibling.set_disabled(true)

            expect(parse(FLAGS)).not.toBeNull()
        })
    })

    describe('a swallowed group write is retried, not cached as saved', () => {
        it('retries the __flags write on the next save after a failed (swallowed) write', () => {
            const lib = new PostHogPersistence(makeConfig())
            const realSet = localStore._set.bind(localStore)
            let failFlags = true
            vi.spyOn(localStore, '_set').mockImplementation((name, value, expire, cross, secure, debug) => {
                if (name === FLAGS && failFlags) {
                    return false // simulate a swallowed quota failure scoped to the flags entry
                }
                return realSet(name, value, expire, cross, secure, debug)
            })

            lib.register({ ...FLAG_CLUSTER, distinct_id: 'd' })
            // the failed write did not land, and the main blob is unaffected
            expect(parse(FLAGS)).toBeNull()
            expect(parse(MAIN)['distinct_id']).toBe('d')
            // a failed write must not mark the group as materialized on disk
            expect(!!(lib as any)._slotState['flags']?.persisted).toBe(false)

            // the entry is still dirty / un-fingerprinted, so the next save retries it
            failFlags = false
            lib.save()

            expect(parse(FLAGS)[ENABLED_FEATURE_FLAGS]).toEqual(FLAG_CLUSTER[ENABLED_FEATURE_FLAGS])
            // only after the confirmed write is it recorded as persisted
            expect(!!(lib as any)._slotState['flags']?.persisted).toBe(true)
            vi.restoreAllMocks()
        })
    })

    describe('a main-blob change does not re-serialize the unchanged group payloads', () => {
        it('skips JSON.stringify of __flags / __surveys when only a main key changed', () => {
            const lib = new PostHogPersistence(makeConfig())
            lib.register({ ...FLAG_CLUSTER, ...SURVEY_DATA, distinct_id: 'd' })

            const stringifySpy = vi.spyOn(JSON, 'stringify')
            lib.register({ distinct_id: 'd2' })

            const serializedAGroupPayload = stringifySpy.mock.calls.some(
                ([arg]) => arg && typeof arg === 'object' && (ENABLED_FEATURE_FLAGS in arg || SURVEYS in arg)
            )
            expect(serializedAGroupPayload).toBe(false)
            vi.restoreAllMocks()
        })
    })

    describe('a stale group entry does not overwrite a fresher main blob', () => {
        const olderTs = 1000
        const newerTs = 2000

        // flags carry $feature_flag_evaluated_at, so freshness is compared by
        // timestamp; an equal timestamp keeps the group entry (the canonical
        // migrated-forward home).
        it.each([
            { name: 'group older than main -> main wins', mainTs: newerTs, groupTs: olderTs, expectedBeta: 'main' },
            { name: 'group newer than main -> group wins', mainTs: olderTs, groupTs: newerTs, expectedBeta: 'group' },
            { name: 'equal timestamps -> group wins', mainTs: newerTs, groupTs: newerTs, expectedBeta: 'group' },
        ])('flags: $name', ({ mainTs, groupTs, expectedBeta }) => {
            localStorage.setItem(
                MAIN,
                JSON.stringify({
                    [ENABLED_FEATURE_FLAGS]: { beta: 'main' },
                    [PERSISTENCE_FEATURE_FLAG_EVALUATED_AT]: mainTs,
                    distinct_id: 'd',
                })
            )
            localStorage.setItem(
                FLAGS,
                JSON.stringify({
                    [ENABLED_FEATURE_FLAGS]: { beta: 'group' },
                    [PERSISTENCE_FEATURE_FLAG_EVALUATED_AT]: groupTs,
                })
            )

            const lib = new PostHogPersistence(makeConfig())
            expect(lib.props[ENABLED_FEATURE_FLAGS]).toEqual({ beta: expectedBeta })
        })

        // The freshness comparison only flips to the main blob when BOTH sides
        // carry a numeric stamp and main's is strictly newer (the `isNumber`
        // guards in `_groupEntryIsStale`). A missing stamp — an older SDK, or a
        // write from before the timestamp existed — must keep the group entry as
        // the canonical migrated-forward home, never silently lose to an
        // undefined. Without this the cached flags would quietly change.
        const flagsBeta = (beta: string): Record<string, any> => ({ [ENABLED_FEATURE_FLAGS]: { beta } })
        const flagStamp = { [PERSISTENCE_FEATURE_FLAG_EVALUATED_AT]: newerTs }
        it.each([
            { name: 'main omits the stamp', main: flagsBeta('main'), group: { ...flagsBeta('group'), ...flagStamp } },
            { name: 'group omits the stamp', main: { ...flagsBeta('main'), ...flagStamp }, group: flagsBeta('group') },
            { name: 'neither side carries a stamp', main: flagsBeta('main'), group: flagsBeta('group') },
        ])('flags: the group entry wins when $name', ({ main, group }) => {
            localStorage.setItem(MAIN, JSON.stringify({ ...main, distinct_id: 'd' }))
            localStorage.setItem(FLAGS, JSON.stringify(group))

            const lib = new PostHogPersistence(makeConfig())
            expect(lib.props[ENABLED_FEATURE_FLAGS]).toEqual({ beta: 'group' })
        })

        // Surveys stamp $surveys_loaded_at on every /surveys fetch, so the same
        // freshness comparison applies: a stale __surveys entry no longer wins
        // over a fresher write-back left in the main blob.
        it.each([
            { name: 'group older than main -> main wins', mainTs: newerTs, groupTs: olderTs, expectedId: 'main' },
            { name: 'group newer than main -> group wins', mainTs: olderTs, groupTs: newerTs, expectedId: 'group' },
            { name: 'equal timestamps -> group wins', mainTs: newerTs, groupTs: newerTs, expectedId: 'group' },
        ])('surveys: $name', ({ mainTs, groupTs, expectedId }) => {
            localStorage.setItem(
                MAIN,
                JSON.stringify({ [SURVEYS]: [{ id: 'main' }], [SURVEYS_LOADED_AT]: mainTs, distinct_id: 'd' })
            )
            localStorage.setItem(
                SURVEYS_ENTRY,
                JSON.stringify({ [SURVEYS]: [{ id: 'group' }], [SURVEYS_LOADED_AT]: groupTs })
            )

            const lib = new PostHogPersistence(makeConfig())
            expect(lib.props[SURVEYS]).toEqual([{ id: expectedId }])
        })

        // Same isNumber-guard coverage as flags, for the surveys freshness key: a
        // missing $surveys_loaded_at on either side (a pre-freshness-stamp SDK, or
        // a write from before the stamp existed) must keep the group entry as the
        // canonical migrated-forward home, never silently lose to an undefined.
        const surveyRows = (id: string): Record<string, any> => ({ [SURVEYS]: [{ id }] })
        const surveyStamp = { [SURVEYS_LOADED_AT]: newerTs }
        it.each([
            {
                name: 'main omits the stamp',
                main: surveyRows('main'),
                group: { ...surveyRows('group'), ...surveyStamp },
            },
            {
                name: 'group omits the stamp',
                main: { ...surveyRows('main'), ...surveyStamp },
                group: surveyRows('group'),
            },
            { name: 'neither side carries a stamp', main: surveyRows('main'), group: surveyRows('group') },
        ])('surveys: the group entry wins when $name', ({ main, group }) => {
            localStorage.setItem(MAIN, JSON.stringify({ ...main, distinct_id: 'd' }))
            localStorage.setItem(SURVEYS_ENTRY, JSON.stringify(group))

            const lib = new PostHogPersistence(makeConfig())
            expect(lib.props[SURVEYS]).toEqual([{ id: 'group' }])
        })

        // The stale orphan must not just lose in memory — the first save has to
        // heal the on-disk __flags with the fresher main payload. Seeding the load
        // fingerprint must not let the group fast-path skip that heal write.
        it('heals a stale __flags entry on disk from the fresher main blob', () => {
            localStorage.setItem(
                MAIN,
                JSON.stringify({
                    [ENABLED_FEATURE_FLAGS]: { beta: 'fresh-main' },
                    [PERSISTENCE_FEATURE_FLAG_EVALUATED_AT]: newerTs,
                    distinct_id: 'd',
                })
            )
            localStorage.setItem(
                FLAGS,
                JSON.stringify({
                    [ENABLED_FEATURE_FLAGS]: { beta: 'stale-group' },
                    [PERSISTENCE_FEATURE_FLAG_EVALUATED_AT]: olderTs,
                })
            )

            new PostHogPersistence(makeConfig())

            expect(parse(FLAGS)[ENABLED_FEATURE_FLAGS]).toEqual({ beta: 'fresh-main' })
            const reloaded = new PostHogPersistence(makeConfig())
            expect(reloaded.props[ENABLED_FEATURE_FLAGS]).toEqual({ beta: 'fresh-main' })
        })
    })
})

describe('initial persistence disabled state', () => {
    const key = 'ph_initial-consent_posthog'

    afterEach(() => {
        vi.restoreAllMocks()
        localStore._remove(key)
        cookieStore._remove(key)
        sessionStore._remove(`${key}_cookie_identity_change_pending`)
    })

    it('restores cookie identity and clears stale split flags in memory without migration writes', () => {
        cookieStore._set(key, { distinct_id: 'new-user', $device_id: 'device', $user_state: 'identified' })
        localStore._set(key, { distinct_id: 'old-user', $user_state: 'identified' })
        localStore._set(`${key}__flags`, {
            [ENABLED_FEATURE_FLAGS]: { stale: true },
            [PERSISTENCE_MINIMAL_FLAG_CALLED_EVENTS]: true,
        })
        const writes = vi.spyOn(Storage.prototype, 'setItem')
        const cookies = vi.spyOn(cookieStore, '_set')
        const persistence = new PostHogPersistence(
            {
                ...makePostHogConfig('initial-consent', 'localStorage+cookie'),
                token: 'initial-consent',
                cookieWinsOnConflict: true,
                split_storage: true,
            },
            true
        )

        try {
            expect(persistence.props).toMatchObject({ distinct_id: 'new-user', $device_id: 'device' })
            expect(persistence.props[ENABLED_FEATURE_FLAGS]).toBeUndefined()
            expect(writes.mock.calls.filter(([name]) => name.startsWith(key))).toEqual([])
            expect(
                cookies.mock.calls.filter(([name, , days]) => name.startsWith(key) && !(isNumber(days) && days < 0))
            ).toEqual([])
        } finally {
            persistence.clear()
            persistence.destroy()
        }
    })

    it.each([
        { disablePersistence: false, consentDisabled: true },
        { disablePersistence: true, consentDisabled: false },
        { disablePersistence: false, consentDisabled: false },
    ])(
        'gates cookie migration and registration with $disablePersistence / $consentDisabled',
        ({ disablePersistence, consentDisabled }) => {
            cookieStore._set(key, { distinct_id: 'cookie-user' })
            localStore._remove(key)
            const localSpy = vi.spyOn(localStore, '_set')
            const cookieSpy = vi.spyOn(cookieStore, '_set')
            const sessionSpy = vi.spyOn(sessionStore, '_set')
            const disabled = disablePersistence || consentDisabled
            const persistence = new PostHogPersistence(
                {
                    ...makePostHogConfig('initial-consent', 'localStorage+cookie'),
                    token: 'initial-consent',
                    disable_persistence: disablePersistence,
                    cookieWinsOnConflict: true,
                },
                consentDisabled
            )

            try {
                expect(persistence.props.distinct_id).toBe('cookie-user')
                persistence.register({ distinct_id: 'registered-user', verify_write: 'yes' })
                expect(persistence.props.verify_write).toBe('yes')
                const localWrites = localSpy.mock.calls.filter(([name]) => name === key)
                const cookieWrites = cookieSpy.mock.calls.filter(
                    ([name, , days]) => name === key && !(isNumber(days) && days < 0)
                )
                const sessionWrites = sessionSpy.mock.calls.filter(([name]) => name.startsWith(key))
                if (disabled) {
                    expect(localWrites).toEqual([])
                    expect(cookieWrites).toEqual([])
                    expect(sessionWrites).toEqual([])
                    expect(localStore._get(key)).toBeNull()
                    expect(cookieStore._get(key)).toBeNull()
                } else {
                    expect(localWrites.some(([, value]) => value.verify_write === 'yes')).toBe(true)
                    expect(cookieWrites.some(([, value]) => value.distinct_id === 'registered-user')).toBe(true)
                    expect(localStore._parse(key).verify_write).toBe('yes')
                    expect(cookieStore._parse(key).distinct_id).toBe('registered-user')
                }
            } finally {
                persistence.clear()
                persistence.destroy()
            }
        }
    )
})

describe('posthog instance persistence', () => {
    beforeEach(() => {
        resetSessionStorageSupported()
        resetLocalStorageSupported()
    })
    afterEach(() => {
        vi.restoreAllMocks()
    })

    it.each([
        { persistence: 'localStorage+cookie', cookieWinsOnConflict: false, split_storage: false },
        { persistence: 'localStorage+cookie', cookieWinsOnConflict: true, split_storage: true },
        { persistence: 'cookie', cookieWinsOnConflict: false, split_storage: false },
    ] as const)(
        'retains the shared identity after consent with $persistence / $cookieWinsOnConflict',
        ({ persistence, cookieWinsOnConflict, split_storage }) => {
            const token = uuidv7()
            const key = `ph_${token}_posthog`
            const identity = { distinct_id: uuidv7(), $device_id: uuidv7(), $user_state: 'anonymous' }
            cookieStore._set(key, identity, 365, true, true)
            expect(localStore._get(key)).toBeNull()
            const localSpy = vi.spyOn(localStore, '_set')
            const cookieSpy = vi.spyOn(cookieStore, '_set')
            const sessionSpy = vi.spyOn(sessionStore, '_set')
            const posthog = defaultPostHog().init(
                token,
                {
                    opt_out_capturing_by_default: true,
                    opt_out_persistence_by_default: true,
                    cross_subdomain_cookie: true,
                    persistence,
                    cookieWinsOnConflict,
                    split_storage,
                    capture_pageview: false,
                    before_send: (event) => event,
                },
                uuidv7()
            )

            posthog.register({ consent_banner: 'accepted' })
            expect(posthog.has_opted_out_capturing()).toBe(true)
            expect(localSpy.mock.calls.filter(([name]) => name.startsWith(key))).toEqual([])
            expect(
                cookieSpy.mock.calls.filter(([name, , days]) => name.startsWith(key) && !(isNumber(days) && days < 0))
            ).toEqual([])
            expect(sessionSpy.mock.calls.filter(([name]) => name.startsWith(key))).toEqual([])

            const captured = vi.fn()
            posthog.on('eventCaptured', captured)
            posthog.opt_in_capturing()

            expect(posthog.get_distinct_id()).toBe(identity.distinct_id)
            expect(posthog.get_property('$device_id')).toBe(identity.$device_id)
            expect(cookieStore._parse(key)).toMatchObject(identity)
            expect(posthog.get_property('consent_banner')).toBe('accepted')
            expect(captured).toHaveBeenCalledWith(
                expect.objectContaining({
                    event: '$opt_in',
                    properties: expect.objectContaining({
                        distinct_id: identity.distinct_id,
                        $device_id: identity.$device_id,
                    }),
                })
            )

            posthog.opt_out_capturing()
            expect(cookieStore._get(key)).toBeNull()
            expect(localStore._get(key)).toBeNull()
            posthog.reset(true)
            posthog.opt_in_capturing({ captureEventName: false })
            expect(posthog.get_distinct_id()).not.toBe(identity.distinct_id)
            expect(posthog.get_property('$device_id')).not.toBe(identity.$device_id)
            expect(cookieStore._parse(key).distinct_id).toBe(posthog.get_distinct_id())
        }
    )

    it.each(['localStorage+cookie', 'cookie'] as const)(
        'retains the shared identity after pending on_reject consent with %s',
        (persistence) => {
            const token = uuidv7()
            const key = `ph_${token}_posthog`
            const identity = { distinct_id: uuidv7(), $device_id: uuidv7(), $user_state: 'anonymous' }
            cookieStore._set(key, identity, 365, true, true)
            const localSpy = vi.spyOn(localStore, '_set')
            const cookieSpy = vi.spyOn(cookieStore, '_set')
            const sessionSpy = vi.spyOn(sessionStore, '_set')
            const captured = vi.fn((event) => event)
            const posthog = defaultPostHog().init(
                token,
                {
                    defaults: '2026-01-30',
                    cookieless_mode: 'on_reject',
                    opt_out_capturing_by_default: false,
                    opt_out_persistence_by_default: false,
                    opt_out_capturing_persistence_type: 'localStorage',
                    persistence,
                    cross_subdomain_cookie: true,
                    capture_pageview: false,
                    before_send: captured,
                },
                uuidv7()
            )

            expect(posthog.get_explicit_consent_status()).toBe('pending')
            expect(posthog.has_opted_out_capturing()).toBe(true)
            posthog.register({ before_consent: 'retained' })
            posthog.capture('pending-event')
            expect(captured).not.toHaveBeenCalled()
            expect(localSpy.mock.calls.filter(([name]) => name.startsWith(key))).toEqual([])
            expect(
                cookieSpy.mock.calls.filter(([name, , days]) => name.startsWith(key) && !(isNumber(days) && days < 0))
            ).toEqual([])
            expect(sessionSpy.mock.calls.filter(([name]) => name.startsWith(key))).toEqual([])

            posthog.opt_in_capturing()
            expect(posthog.get_distinct_id()).toBe(identity.distinct_id)
            expect(posthog.get_property('$device_id')).toBe(identity.$device_id)
            expect(cookieStore._parse(key)).toMatchObject(identity)
            expect(captured).toHaveBeenCalledWith(
                expect.objectContaining({
                    event: '$opt_in',
                    properties: expect.objectContaining({
                        distinct_id: identity.distinct_id,
                        $device_id: identity.$device_id,
                        before_consent: 'retained',
                    }),
                })
            )

            posthog.opt_out_capturing()
            expect(cookieStore._get(key)).toBeNull()
            expect(localStore._get(key)).toBeNull()
            captured.mockClear()
            posthog.capture('rejected-event')
            expect(captured).toHaveBeenCalledWith(
                expect.objectContaining({
                    properties: expect.objectContaining({
                        distinct_id: '$posthog_cookieless',
                        $device_id: null,
                        $cookieless_mode: true,
                    }),
                })
            )
            const resetWarning = vi.spyOn(console, 'warn').mockImplementation(() => {})
            posthog.reset(true)
            resetWarning.mockRestore()
            posthog.opt_in_capturing({ captureEventName: false })
            expect(posthog.get_distinct_id()).not.toBe(identity.distinct_id)
            expect(posthog.get_property('$device_id')).not.toBe(identity.$device_id)
            expect(cookieStore._parse(key).distinct_id).toBe(posthog.get_distinct_id())
        }
    )

    it.each([false, true])(
        'discards restored identified state when pending on_reject consent is rejected with cookieWinsOnConflict=%s',
        (cookieWinsOnConflict) => {
            const token = uuidv7()
            const key = `ph_${token}_posthog`
            cookieStore._set(
                key,
                { distinct_id: 'stored-user', $device_id: 'stored-device', $user_state: 'identified' },
                365,
                true,
                true
            )
            const captured = vi.fn((event) => event)
            const posthog = defaultPostHog().init(
                token,
                {
                    cookieless_mode: 'on_reject',
                    cookieWinsOnConflict,
                    cross_subdomain_cookie: true,
                    capture_pageview: false,
                    before_send: captured,
                },
                uuidv7()
            )

            expect(posthog.get_explicit_consent_status()).toBe('pending')
            expect(posthog.get_distinct_id()).toBe('stored-user')
            posthog.register({ pending_user_property: 'private', $groups: { company: 'stored-company' } })
            posthog.register_for_session({ pending_session_property: 'private' })
            posthog.opt_out_capturing()
            posthog.capture('rejected-event')

            expect(cookieStore._get(key)).toBeNull()
            expect(localStore._get(key)).toBeNull()
            expect(captured).toHaveBeenCalledWith(
                expect.objectContaining({
                    properties: expect.objectContaining({
                        distinct_id: '$posthog_cookieless',
                        $device_id: null,
                        $cookieless_mode: true,
                    }),
                })
            )
            const properties = captured.mock.calls[0][0].properties
            expect(properties.$user_id).toBeUndefined()
            expect(properties.$is_identified).toBe(false)
            expect(properties.$groups).toBeUndefined()
            expect(properties.pending_user_property).toBeUndefined()
            expect(properties.pending_session_property).toBeUndefined()
        }
    )

    it.each([
        { cookieWinsOnConflict: false, startsOptedIn: false, calculateOnly: false },
        { cookieWinsOnConflict: true, startsOptedIn: false, calculateOnly: false },
        { cookieWinsOnConflict: false, startsOptedIn: true, calculateOnly: false },
        { cookieWinsOnConflict: true, startsOptedIn: true, calculateOnly: false },
        { cookieWinsOnConflict: false, startsOptedIn: false, calculateOnly: true },
        { cookieWinsOnConflict: true, startsOptedIn: false, calculateOnly: true },
        { cookieWinsOnConflict: false, startsOptedIn: true, calculateOnly: true },
        { cookieWinsOnConflict: true, startsOptedIn: true, calculateOnly: true },
    ])(
        'isolates restored state after shared rejection with cookieWins=$cookieWinsOnConflict / granted=$startsOptedIn / calculateOnly=$calculateOnly',
        ({ cookieWinsOnConflict, startsOptedIn, calculateOnly }) => {
            const token = uuidv7()
            const key = `ph_${token}_posthog`
            cookieStore._set(
                key,
                { distinct_id: 'stored-user', $device_id: 'stored-device', $user_state: 'identified' },
                365,
                true,
                true
            )
            if (startsOptedIn) {
                localStore._set(`__ph_opt_in_out_${token}`, 1)
            }
            const captured = vi.fn((event) => event)
            const posthog = defaultPostHog().init(
                token,
                {
                    cookieless_mode: 'on_reject',
                    opt_out_capturing_persistence_type: 'localStorage',
                    cookieWinsOnConflict,
                    cross_subdomain_cookie: true,
                    capture_pageview: false,
                    advanced_disable_flags: true,
                    before_send: captured,
                },
                uuidv7()
            )
            expect(posthog.get_distinct_id()).toBe('stored-user')
            posthog.register({ private_user_property: 'private', $groups: { company: 'stored-company' } })
            posthog.register_for_session({ private_session_property: 'private' })
            const recorder = posthog.sessionRecording!
            const disposeRecorder = vi.spyOn(recorder, 'dispose')
            const resetConsent = vi.spyOn(posthog.consent, 'reset')
            const writeConsent = vi.spyOn(posthog.consent, 'optInOut')
            const localSpy = vi.spyOn(localStore, '_set')
            const cookieSpy = vi.spyOn(cookieStore, '_set')
            const sessionSpy = vi.spyOn(sessionStore, '_set')

            localStore._set(`__ph_opt_in_out_${token}`, 0)
            const properties = calculateOnly
                ? posthog.calculateEventProperties('rejected-event', {})
                : posthog.capture('rejected-event')!.properties

            expect(properties).toMatchObject({
                distinct_id: '$posthog_cookieless',
                $device_id: null,
                $cookieless_mode: true,
                $is_identified: false,
            })
            expect(properties.$user_id).toBeUndefined()
            expect(properties.$groups).toBeUndefined()
            expect(properties.private_user_property).toBeUndefined()
            expect(properties.private_session_property).toBeUndefined()
            expect(properties.$session_id).toBeUndefined()
            expect(properties.$window_id).toBeUndefined()
            expect(disposeRecorder).toHaveBeenCalledWith({ discardBufferedEvents: true })
            expect(posthog.sessionRecording).toBeUndefined()
            expect(posthog.sessionManager).toBeUndefined()
            expect(posthog['_extensions']).not.toContain(recorder)
            expect(resetConsent).not.toHaveBeenCalled()
            expect(writeConsent).not.toHaveBeenCalled()
            expect(posthog.get_explicit_consent_status()).toBe('denied')
            expect(localStore._get(key)).toBeNull()
            expect(cookieStore._get(key)).toBeNull()
            expect(localSpy.mock.calls.filter(([name]) => name.startsWith(key))).toEqual([])
            expect(
                cookieSpy.mock.calls.filter(([name, , days]) => name.startsWith(key) && !(isNumber(days) && days < 0))
            ).toEqual([])
            expect(sessionSpy.mock.calls.filter(([name]) => name.startsWith(key))).toEqual([])

            posthog.register({ cookieless_property: 'retained' })
            expect(posthog.capture('next-rejected-event')!.properties.cookieless_property).toBe('retained')
            posthog.opt_in_capturing({ captureEventName: false })
            expect(posthog.get_distinct_id()).not.toBe('stored-user')
            expect(posthog.get_distinct_id()).not.toBe('$posthog_cookieless')
            expect(posthog.get_property('$device_id')).not.toBe('stored-device')
        }
    )

    it('drops a replay batch that first observes shared rejection', () => {
        const token = uuidv7()
        const captured = vi.fn((event) => event)
        const posthog = defaultPostHog().init(
            token,
            {
                cookieless_mode: 'on_reject',
                capture_pageview: false,
                advanced_disable_flags: true,
                before_send: captured,
            },
            uuidv7()
        )
        const sessionId = posthog.get_session_id()
        localStore._set(`__ph_opt_in_out_${token}`, 0)

        expect(
            posthog.capture('$snapshot', {
                $session_id: sessionId,
                $snapshot_data: [{ type: 2, data: { private_recorded_content: 'private' } }],
            })
        ).toBeUndefined()
        expect(captured).not.toHaveBeenCalled()
        expect(posthog.sessionRecording).toBeUndefined()
        expect(posthog.sessionManager).toBeUndefined()
        expect(posthog.capture('after-shared-rejection')!.properties.distinct_id).toBe('$posthog_cookieless')
    })

    it('does not capture partially reset state from callbacks during shared rejection', () => {
        const token = uuidv7()
        const captured = vi.fn((event) => event)
        const posthog = defaultPostHog().init(
            token,
            {
                cookieless_mode: 'on_reject',
                capture_pageview: false,
                advanced_disable_flags: true,
                before_send: captured,
            },
            uuidv7()
        )
        posthog.set_config({
            get_device_id: (id) => {
                posthog.capture('during-consent-transition')
                return id
            },
        })
        localStore._set(`__ph_opt_in_out_${token}`, 0)

        expect(() => posthog.capture('after-shared-rejection')).not.toThrow()
        expect(captured).toHaveBeenCalledTimes(1)
        expect(captured).toHaveBeenCalledWith(
            expect.objectContaining({
                event: 'after-shared-rejection',
                properties: expect.objectContaining({ distinct_id: '$posthog_cookieless', $device_id: null }),
            })
        )
    })

    it.each([
        { cookieless_mode: 'always', opt_out_capturing_by_default: true, storedConsent: undefined },
        { cookieless_mode: 'on_reject', opt_out_capturing_by_default: true, storedConsent: undefined },
        { cookieless_mode: 'on_reject', opt_out_capturing_by_default: false, storedConsent: 0 },
    ] as const)(
        'isolates stored identity from cookieless $cookieless_mode events with default rejection $opt_out_capturing_by_default / stored consent $storedConsent',
        ({ cookieless_mode, opt_out_capturing_by_default, storedConsent }) => {
            const token = uuidv7()
            const key = `ph_${token}_posthog`
            cookieStore._set(key, { distinct_id: 'stored-user', $device_id: 'stored-device' }, 365, true, true)
            if (storedConsent === 0) {
                localStore._set(`__ph_opt_in_out_${token}`, storedConsent)
            }
            const captured = vi.fn((event) => event)
            const posthog = defaultPostHog().init(
                token,
                {
                    cookieless_mode,
                    opt_out_capturing_by_default,
                    opt_out_persistence_by_default: true,
                    capture_pageview: false,
                    before_send: captured,
                },
                uuidv7()
            )

            posthog.capture('cookieless-event')
            expect(captured).toHaveBeenCalledWith(
                expect.objectContaining({
                    properties: expect.objectContaining({
                        distinct_id: '$posthog_cookieless',
                        $device_id: null,
                        $cookieless_mode: true,
                    }),
                })
            )
            expect(localStore._get(key)).toBeNull()
            expect(cookieStore._get(key)).toBeNull()

            if (cookieless_mode === 'on_reject') {
                posthog.opt_in_capturing({ captureEventName: false })
                expect(posthog.get_distinct_id()).not.toBe('stored-user')
                expect(posthog.get_distinct_id()).not.toBe('$posthog_cookieless')
                expect(posthog.get_property('$device_id')).not.toBe('stored-device')
            }
        }
    )

    it('does not write analytics state during initialization or registration when opted out', () => {
        const sessionSpy = vi.spyOn(sessionStore, '_set')
        const localSpy = vi.spyOn(localStore, '_set')
        const cookieSpy = vi.spyOn(cookieStore, '_set')

        // init posthog while opting out
        const posthog = defaultPostHog().init(
            uuidv7(),
            {
                opt_out_persistence_by_default: true,
                opt_out_capturing_by_default: true,
                persistence: 'localStorage+cookie',
            },
            uuidv7()
        )

        posthog.register({ verify_no_write: 'yes' })
        expect(posthog.persistence?.props.verify_no_write).toBe('yes')

        // we do one call to check if session storage is supported, but don't actually store anything
        // the important thing is that we don't store the session id or window id, etc. This test was added alongside
        // a fix which prevented this
        const sessionCalls = sessionSpy.mock.calls.filter(([key]) => key !== '__support__')

        const localCalls = localSpy.mock.calls.filter(([key]) => key !== '__mplssupport__')
        // Capability probes and expiry writes do not persist analytics data.
        const cookieCalls = cookieSpy.mock.calls.filter(
            ([key, , days]) => !key.startsWith('__ph_cookie_support_') && !(isNumber(days) && days < 0)
        )

        expect(sessionCalls).toEqual([])
        expect(localCalls).toEqual([])
        expect(cookieCalls).toEqual([])
    })

    it('should write to storage if opt_out_persistence_by_default and opt_out_capturing_by_default is false', () => {
        const sessionSpy = vi.spyOn(sessionStore, '_set')

        // init posthog while opting out
        const posthog = defaultPostHog().init(
            uuidv7(),
            {
                opt_out_persistence_by_default: false,
                opt_out_capturing_by_default: false,
                persistence: 'localStorage+cookie',
            },
            uuidv7()
        )

        // Spy on the created store instance's _set method
        const createdStore = posthog.persistence!['_storage']
        const localPlusCookieSpy = vi.spyOn(createdStore, '_set')

        // Trigger a save to verify storage is called. We force a real
        // state change because save() now no-ops identical writes.
        if (posthog.persistence) {
            posthog.persistence.register({ verify_write: 'yes' })
        }

        const sessionCalls = sessionSpy.mock.calls.filter(([key]) => key !== '__support__')
        const localPlusCookieCalls = localPlusCookieSpy.mock.calls.filter(([key]) => key !== '__support__')

        expect(sessionCalls.length).toBeGreaterThan(0)
        expect(localPlusCookieCalls.length).toBeGreaterThan(0)
        expect(localStore._parse(`ph_${posthog.config.token}_posthog`).verify_write).toBe('yes')
    })

    function withCookieWinsInstance(
        options: {
            url: string
            initialReferrer?: string
            seedStorage: (key: string) => void
            config?: Partial<PostHogConfig>
        },
        run: (context: {
            key: string
            posthog: ReturnType<ReturnType<typeof defaultPostHog>['init']>
            captured: any[]
        }) => void
    ): void {
        const token = uuidv7()
        const key = `ph_${token}_posthog`
        options.seedStorage(key)

        let urlSpy: ReturnType<typeof vi.spyOn> | undefined
        let posthog: ReturnType<ReturnType<typeof defaultPostHog>['init']> | undefined
        try {
            urlSpy = vi.spyOn(document, 'URL', 'get').mockReturnValue(options.url)
            referrer = options.initialReferrer ?? ''
            const captured: any[] = []
            posthog = defaultPostHog().init(
                token,
                {
                    persistence: 'localStorage+cookie',
                    cross_subdomain_cookie: true,
                    cookieWinsOnConflict: true,
                    capture_pageview: false,
                    advanced_disable_flags: true,
                    ...options.config,
                    before_send: (event) => {
                        captured.push(event)
                        return event
                    },
                },
                uuidv7()
            )
            run({ key, posthog, captured })
        } finally {
            urlSpy?.mockRestore()
            referrer = ''
            posthog?.persistence?.clear()
            posthog?.persistence?.destroy()
            posthog?.sessionPersistence?.clear()
            posthog?.sessionPersistence?.destroy()
            cookieStore._remove(key, false)
            cookieStore._remove(key, true)
            localStore._remove(key)
            sessionStore._remove(key)
            sessionStore._remove(`${key}_cookie_identity_change_pending`)
        }
    }

    it('preserves campaign params, referrer, and bootstrapped flags when adopting a shared anonymous cookie into empty localStorage', () => {
        const sharedIdentity = {
            distinct_id: uuidv7(),
            $device_id: uuidv7(),
            $user_state: 'anonymous',
            $sesid: [Date.now(), uuidv7(), Date.now()],
        }

        withCookieWinsInstance(
            {
                url: 'https://a.example.test/?utm_source=test&utm_medium=qa&utm_campaign=xsub',
                initialReferrer: 'https://marketing.example.org/',
                seedStorage: (key) => {
                    cookieStore._set(key, sharedIdentity, 365, true, false)
                    localStore._remove(key)
                    sessionStore._remove(key)
                    sessionStore._remove(`${key}_cookie_identity_change_pending`)
                },
                config: {
                    bootstrap: {
                        featureFlags: { 'bootstrapped-flag': true },
                    },
                },
            },
            ({ posthog, captured }) => {
                const resetFlagsSpy = vi.spyOn(posthog.featureFlags!, 'reset')

                posthog.capture('$pageview')
                posthog.capture('follow-up')

                expect(captured).toHaveLength(2)
                expect(captured[0].properties).toMatchObject({
                    distinct_id: sharedIdentity.distinct_id,
                    $device_id: sharedIdentity.$device_id,
                    utm_source: 'test',
                    utm_medium: 'qa',
                    utm_campaign: 'xsub',
                    $referrer: 'https://marketing.example.org/',
                    $referring_domain: 'marketing.example.org',
                })
                expect(captured[1].properties).toMatchObject({
                    distinct_id: sharedIdentity.distinct_id,
                    utm_source: 'test',
                    utm_medium: 'qa',
                    utm_campaign: 'xsub',
                })
                expect(resetFlagsSpy).not.toHaveBeenCalled()
                expect(posthog.isFeatureEnabled('bootstrapped-flag')).toBe(true)
            }
        )
    })

    it('preserves current-page campaign params when capture reconciles a sibling cookie reset', () => {
        const resetDistinctId = uuidv7()

        withCookieWinsInstance(
            {
                url: 'https://a.example.test/?utm_source=after-reset&utm_medium=cpc&utm_campaign=brand',
                seedStorage: (key) => {
                    localStore._set(key, {
                        distinct_id: 'prior-identified-user',
                        $device_id: 'prior-device',
                        $user_state: 'identified',
                    })
                    sessionStore._set(key, { stale_session_prop: 'old-user' })
                    cookieStore._set(
                        key,
                        {
                            distinct_id: resetDistinctId,
                            $device_id: 'prior-device',
                            $user_state: 'anonymous',
                        },
                        365,
                        true,
                        false
                    )
                },
            },
            ({ key, posthog, captured }) => {
                posthog.capture('$pageview')
                posthog.capture('follow-up')

                expect(captured[0].properties).toMatchObject({
                    distinct_id: resetDistinctId,
                    utm_source: 'after-reset',
                    utm_medium: 'cpc',
                    utm_campaign: 'brand',
                })
                expect(captured[0].properties).not.toHaveProperty('stale_session_prop')
                expect(captured[1].properties).toMatchObject({
                    distinct_id: resetDistinctId,
                    utm_source: 'after-reset',
                    utm_medium: 'cpc',
                    utm_campaign: 'brand',
                })

                // Live sibling reset observed right before capture on the same campaign URL
                const secondResetDistinctId = uuidv7()
                posthog.register_for_session({ live_stale_prop: 'remove-me' })
                cookieStore._set(
                    key,
                    {
                        distinct_id: secondResetDistinctId,
                        $device_id: 'prior-device',
                        $user_state: 'anonymous',
                    },
                    365,
                    true,
                    false
                )
                posthog.capture('after-live-reset')

                expect(captured[2].properties).toMatchObject({
                    distinct_id: secondResetDistinctId,
                    utm_source: 'after-reset',
                    utm_medium: 'cpc',
                    utm_campaign: 'brand',
                })
                expect(captured[2].properties).not.toHaveProperty('live_stale_prop')
            }
        )
    })

    it('clears leftover sessionStorage properties when adopting a cookie with missing localStorage', () => {
        const adoptedDistinctId = uuidv7()

        withCookieWinsInstance(
            {
                url: 'https://a.example.test/?utm_source=clean-utm&utm_medium=cpc',
                seedStorage: (key) => {
                    localStore._remove(key)
                    sessionStore._set(key, { stale_session_prop: 'previous-user-secret' })
                    cookieStore._set(
                        key,
                        {
                            distinct_id: adoptedDistinctId,
                            $device_id: 'sibling-device',
                            $user_state: 'anonymous',
                        },
                        365,
                        true,
                        false
                    )
                },
            },
            ({ posthog, captured }) => {
                posthog.capture('$pageview')

                expect(captured).toHaveLength(1)
                expect(captured[0].properties).toMatchObject({
                    distinct_id: adoptedDistinctId,
                    utm_source: 'clean-utm',
                    utm_medium: 'cpc',
                })
                expect(captured[0].properties).not.toHaveProperty('stale_session_prop')
            }
        )
    })
})

describe('persistence fallback when no browser storage is available', () => {
    afterEach(() => {
        vi.restoreAllMocks()
    })

    // A page served from a `data:` URL -- a Figma plugin, for example -- has both
    // localStorage and cookies disabled by Chrome. The selection chain used to end in
    // an unconditional `store = cookieStore`, so every read and write silently failed.
    it('degrades to memory rather than an unusable cookie store', () => {
        vi.spyOn(localStore, '_is_supported').mockReturnValue(false)
        vi.spyOn(cookieStore, '_is_supported').mockReturnValue(false)
        const memorySet = vi.spyOn(memoryStore, '_set')

        const lib = new PostHogPersistence(makePostHogConfig('no-storage', 'localStorage+cookie'))
        lib.register({ distinct_id: 'in-memory-id' })

        expect(memorySet).toHaveBeenCalled()
        expect(lib.props.distinct_id).toEqual('in-memory-id')
    })

    it('still prefers cookies when only web storage is unavailable', () => {
        vi.spyOn(localStore, '_is_supported').mockReturnValue(false)
        vi.spyOn(cookieStore, '_is_supported').mockReturnValue(true)
        const memorySet = vi.spyOn(memoryStore, '_set')

        const lib = new PostHogPersistence(makePostHogConfig('cookies-only', 'localStorage+cookie'))
        lib.clear()
        lib.register({ distinct_id: 'cookie-id' })

        expect(memorySet).not.toHaveBeenCalled()
        const reader = new PostHogPersistence(makePostHogConfig('cookies-only', 'localStorage+cookie'))
        expect(reader.get_property('distinct_id')).toBe('cookie-id')
        reader.destroy()
        lib.clear()
        lib.destroy()
    })

    it('does not pick a cookie store for an explicit cookie config when cookies are unusable', () => {
        vi.spyOn(localStore, '_is_supported').mockReturnValue(false)
        vi.spyOn(cookieStore, '_is_supported').mockReturnValue(false)
        const memorySet = vi.spyOn(memoryStore, '_set')

        const lib = new PostHogPersistence(makePostHogConfig('explicit-cookie', 'cookie'))
        lib.register({ distinct_id: 'explicit-id' })

        expect(memorySet).toHaveBeenCalled()
        expect(lib.props.distinct_id).toEqual('explicit-id')
    })
})

describe('persistence write I/O efficiency', () => {
    afterEach(() => {
        vi.restoreAllMocks()
    })

    it.each(['localStorage', 'localStorage+cookie'] as const)(
        'serializes the main payload once and avoids post-write localStorage.getItem read-backs (%s)',
        (persistenceMode) => {
            const name = uuidv7()
            const key = `ph_${name}_posthog`
            const lib = new PostHogPersistence({
                ...makePostHogConfig(name, persistenceMode),
                token: name,
            })
            lib.register({
                distinct_id: 'user-1',
                [PERSISTENCE_FEATURE_FLAG_DETAILS]: {
                    'v2-flag': {
                        key: 'v2-flag',
                        enabled: true,
                        variant: undefined,
                        value: true,
                        metadata: { id: 1, version: 1, config_version: 2 },
                    },
                    'legacy-v1-flag': {
                        key: 'legacy-v1-flag',
                        enabled: true,
                        variant: undefined,
                        metadata: { id: 2, version: 1 },
                    },
                },
            })

            const storageSetSpy = vi.spyOn(lib['_storage'], '_set')
            const stringifySpy = vi.spyOn(JSON, 'stringify')
            const getItemSpy = vi.spyOn(Storage.prototype, 'getItem')

            lib.register({ unrelated: 'value-1' })

            // Zero-clone fast path: no v1 flag needed compaction, so the exact props object is passed to _set.
            expect(storageSetSpy).toHaveBeenCalledTimes(1)
            expect(storageSetSpy.mock.calls[0][1]).toBe(lib.props)

            // Main payload is stringified once (reused between fingerprint and localStorage.setItem).
            const fullPayloadStringifies = stringifySpy.mock.calls.filter(
                ([arg]) => arg && typeof arg === 'object' && 'unrelated' in arg
            )
            expect(fullPayloadStringifies).toHaveLength(1)

            // Only the pre-write cross-tab reconciliation reads localStorage; no post-write read-backs.
            expect(getItemSpy.mock.calls.filter(([k]) => k === key)).toHaveLength(1)

            lib.clear()
            lib.destroy()
        }
    )

    describe.each([false, true])('unchanged cookie write skipping (cookieWinsOnConflict: %s)', (cookieWins) => {
        const setupLib = (extra: Partial<PostHogConfig> = {}) => {
            const token = uuidv7()
            const key = `ph_${token}_posthog`
            const lib = new PostHogPersistence({
                ...makePostHogConfig(token, 'localStorage+cookie'),
                token,
                cookieWinsOnConflict: cookieWins,
                ...extra,
            })
            lib.register({ distinct_id: 'user-1', $device_id: 'dev-1' })
            return { lib, key, token }
        }

        it('skips cookie writes when only non-cookie properties change', () => {
            const { lib, key } = setupLib()
            const cookieSetSpy = vi.spyOn(cookieStore, '_set')
            const documentCookieWrites = vi.spyOn(document, 'cookie', 'set')

            lib.register({ local_only: 'a' })
            lib.register({ local_only: 'b' })

            expect(cookieSetSpy).not.toHaveBeenCalled()
            expect(documentCookieWrites).not.toHaveBeenCalled()
            expect(localStore._parse(key).local_only).toBe('b')

            lib.clear()
            lib.destroy()
        })

        it('writes the cookie when a cookie-persisted property or cookie option changes', () => {
            const { lib, key } = setupLib()
            const cookieSetSpy = vi.spyOn(cookieStore, '_set')

            lib.register({ distinct_id: 'user-2' })
            expect(cookieSetSpy).toHaveBeenCalled()
            expect(cookieStore._parse(key).distinct_id).toBe('user-2')

            cookieSetSpy.mockClear()
            lib.register({ local_only: 'with-new-expiry' }, 90)
            expect(cookieSetSpy).toHaveBeenCalled()

            lib.clear()
            lib.destroy()
        })

        it('restores the cookie when document.cookie is cleared externally between writes', () => {
            const { lib, key } = setupLib()
            document.cookie = `${key}=; max-age=0; path=/`
            expect(cookieStore._get(key)).toBeNull()

            lib.register({ local_only: 'after-clear' })

            expect(cookieStore._parse(key)).toMatchObject({ distinct_id: 'user-1', $device_id: 'dev-1' })

            lib.clear()
            lib.destroy()
        })

        it('retries the cookie write after a previous cookieStore._set failure', () => {
            const { lib, key } = setupLib()
            const failSpy = vi.spyOn(cookieStore, '_set').mockReturnValue(false)

            lib.register({ distinct_id: 'user-2' })
            expect(cookieStore._parse(key).distinct_id).toBe('user-1')
            failSpy.mockRestore()

            lib.register({ local_only: 'retry' })
            expect(cookieStore._parse(key).distinct_id).toBe('user-2')

            lib.clear()
            lib.destroy()
        })
    })

    it('writes the cookie when re-registering a previously written value over a newer sibling cookie', () => {
        const token = uuidv7()
        const key = `ph_${token}_posthog`
        const lib = new PostHogPersistence({
            ...makePostHogConfig(token, 'localStorage+cookie'),
            token,
            cookieWinsOnConflict: true,
            cookie_persisted_properties: ['custom_property'],
        })
        lib.register({ distinct_id: 'user-1', custom_property: 'original' })

        // Sibling subdomain changes the shared cookie to a different value.
        document.cookie = `${key}=${encodeURIComponent(
            JSON.stringify({ distinct_id: 'user-1', custom_property: 'sibling-value' })
        )}; path=/`

        // Explicitly registering the original value back must overwrite the sibling cookie.
        lib.register({ custom_property: 'original' })

        expect(cookieStore._parse(key).custom_property).toBe('original')

        lib.clear()
        lib.destroy()
    })

    it('restores the _cpm metadata sidecar when it is externally deleted while the main cookie is unchanged', () => {
        const token = uuidv7()
        const key = `ph_${token}_posthog`
        const metadataKey = getCookiePersistedPropertiesMetadataName(key)
        const lib = new PostHogPersistence({
            ...makePostHogConfig(token, 'localStorage+cookie'),
            token,
            cookieWinsOnConflict: true,
            cookie_persisted_properties: ['custom_property'],
        })
        lib.register({ distinct_id: 'user-1', custom_property: 'original' })
        const originalMetadata = cookieStore._get(metadataKey)
        expect(originalMetadata).not.toBeNull()

        document.cookie = `${metadataKey}=; max-age=0; path=/`
        expect(cookieStore._get(metadataKey)).toBeNull()

        lib.register({ local_only: 'after-cpm-delete' })

        expect(cookieStore._get(metadataKey)).toBe(originalMetadata)

        lib.clear()
        lib.destroy()
    })

    it('restores the _cpm metadata sidecar when a sibling overwrites it with a different property list while the main cookie is unchanged', () => {
        const token = uuidv7()
        const key = `ph_${token}_posthog`
        const metadataKey = getCookiePersistedPropertiesMetadataName(key)
        const lib = new PostHogPersistence({
            ...makePostHogConfig(token, 'localStorage+cookie'),
            token,
            cookieWinsOnConflict: true,
            cookie_persisted_properties: ['custom_property'],
        })
        lib.register({ distinct_id: 'user-1', custom_property: 'original' })
        const originalMetadata = cookieStore._parse(metadataKey)

        // Sibling subdomain writes a different custom-property list into _cpm while leaving main cookie intact.
        cookieStore._set(
            metadataKey,
            getCookiePersistedPropertiesMetadata({ distinct_id: 'user-1', custom_property: 'original' }, [
                'different_property',
            ])
        )
        expect(cookieStore._parse(metadataKey).p).toEqual(['different_property'])

        lib.register({ local_only: 'after-cpm-overwrite' })

        expect(cookieStore._parse(metadataKey)).toEqual(originalMetadata)

        lib.clear()
        lib.destroy()
    })
})
