import { createPosthogInstance, defaultPostHog } from './helpers/posthog-instance'
import { PostHog } from '../posthog-core'
import type { PostHogConfig, SessionIdChangedCallback } from '../types'
import { uuidv7 } from '@posthog/browser-common/utils/uuidv7'
import { SurveyEventName, SurveyEventProperties } from '@posthog/browser-common'
import { SURVEY_SEEN_PREFIX } from '@posthog/browser-common/utils/survey-utils'
import { beforeEach, type Mock } from 'vitest'
import { RateLimiter } from '../rate-limiter'
import { sessionStore } from '../storage'
import { normalizeCaptureResult } from './helpers/normalize-capture-result'
import * as mockedGlobals from '@posthog/browser-common/utils/globals'

vi.mock('@posthog/browser-common/utils/globals', async (importOriginal) => {
    const globals = await importOriginal<typeof import('@posthog/browser-common/utils/globals')>()
    const orig = {
        ...globals,
        userAgent:
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    }
    const mockURL = vi.fn().mockReturnValue('https://example.com')
    const mockReferrer = vi.fn().mockReturnValue('https://referrer.com')
    const mockHostName = vi.fn().mockReturnValue('example.com')
    return {
        ...orig,
        mockURL,
        mockReferrer,
        mockHostName,
        document: {
            ...orig.document,
            createElement: (...args: Parameters<typeof orig.document.createElement>) =>
                orig.document.createElement(...args),
            // Forwarding the mocked document's listener registration requires calling the DOM API directly.
            addEventListener: (...args: Parameters<typeof orig.document.addEventListener>) => {
                // oxlint-disable-next-line posthog-js/no-add-event-listener
                return orig.document.addEventListener(...args)
            },
            removeEventListener: (...args: Parameters<typeof orig.document.removeEventListener>) =>
                orig.document.removeEventListener(...args),
            get referrer() {
                return mockReferrer()
            },
            get URL() {
                return mockURL()
            },
        },
        get location() {
            const url = new URL(mockURL())
            return {
                href: url.href,
                origin: url.origin,
                pathname: url.pathname,
                toString: () => url.href,
                hostname: mockHostName(),
            }
        },
    }
})

const { mockURL, mockReferrer, mockHostName } = mockedGlobals as any

describe('posthog core', () => {
    beforeEach(() => {
        vi.useFakeTimers()
        mockReferrer.mockReturnValue('https://referrer.com')
        mockURL.mockReturnValue('https://example.com')
        mockHostName.mockReturnValue('example.com')
        // otherwise surveys code logs an error and fails the test
        console.error = vi.fn()
    })

    afterEach(() => {
        vi.clearAllTimers()
        vi.useRealTimers()
    })

    it('exposes the version', () => {
        expect(defaultPostHog().version).toMatch(/\d+\.\d+\.\d+/)
    })

    describe('posthog debug logging', () => {
        const originalConsole = { error: console.error, log: console.log, warn: console.warn }
        afterEach(() => {
            Object.assign(console, originalConsole)
        })

        beforeEach(() => {
            console.error = vi.fn()
            console.log = vi.fn()
            console.warn = vi.fn()
        })

        it('log when setting debug to false', () => {
            const posthog = defaultPostHog().init(uuidv7(), { debug: false }, uuidv7())!
            posthog.debug(false)
            expect(console.error).not.toHaveBeenCalled()
            expect(console.warn).not.toHaveBeenCalled()
            expect(console.log).toHaveBeenCalledWith("You've disabled debug mode.")
        })

        it('log when setting debug to undefined', () => {
            const posthog = defaultPostHog().init(uuidv7(), { debug: false }, uuidv7())!
            posthog.debug()
            expect(console.log).toHaveBeenCalledWith(
                "You're now in debug mode. All calls to PostHog will be logged in your console.\nYou can disable this with `posthog.debug(false)`."
            )
        })

        it('log when setting debug to true', () => {
            const posthog = defaultPostHog().init(uuidv7(), { debug: false }, uuidv7())!
            posthog.debug(true)
            expect(console.log).toHaveBeenCalledWith(
                "You're now in debug mode. All calls to PostHog will be logged in your console.\nYou can disable this with `posthog.debug(false)`."
            )
        })
    })

    describe('capture()', () => {
        const eventName = 'custom_event'
        const eventProperties = {
            event: 'prop',
        }
        const setup = (config: Partial<PostHogConfig> = {}, token: string = uuidv7()) => {
            const beforeSendMock = vi.fn().mockImplementation((e) => e)
            const posthog = defaultPostHog().init(token, { ...config, before_send: beforeSendMock }, token)!
            return { posthog, beforeSendMock }
        }

        it('respects property_denylist and property_blacklist', () => {
            // arrange
            const { posthog } = setup({
                property_denylist: ['$lib', 'persistent', '$is_identified'],
                property_blacklist: ['token'],
            })

            // act
            const actual = posthog.calculateEventProperties(eventName, eventProperties, new Date())

            // assert
            expect(actual['event']).toBe('prop')
            expect(actual['$lib']).toBeUndefined()
            expect(actual['persistent']).toBeUndefined()
            expect(actual['$is_identified']).toBeUndefined()
            expect(actual['token']).toBeUndefined()
        })

        it('passes $unset capture option through', () => {
            const { posthog, beforeSendMock } = setup()

            posthog.capture(eventName, eventProperties, { $unset: ['email'] })

            expect(beforeSendMock.mock.calls[0][0]).toMatchObject({
                $unset: ['email'],
            })
        })

        it('produces a representative custom event capture', () => {
            const { posthog, beforeSendMock } = setup({}, 'snapshot-token')
            posthog.register({ plan: 'growth', workspace_id: 'workspace-42' })

            posthog.capture('report exported', {
                export_format: 'csv',
                row_count: 42,
                filters: { date_range: 'last_30_days', teams: ['analytics', 'growth'] },
            })

            const capturedEvent = beforeSendMock.mock.calls[0][0]
            expect(normalizeCaptureResult(capturedEvent)).toMatchSnapshot()
        })

        it('produces a representative $groupidentify capture from a real instance', () => {
            const { posthog, beforeSendMock } = setup({}, 'group-snapshot-token')

            posthog.group('organization', 'org::5', { group: 'property', foo: 5 })

            expect(beforeSendMock).toHaveBeenCalledTimes(1)
            const capturedEvent = beforeSendMock.mock.calls[0][0]
            expect(capturedEvent).toMatchObject({
                event: '$groupidentify',
                properties: {
                    $group_type: 'organization',
                    $group_key: 'org::5',
                    $group_set: { group: 'property', foo: 5 },
                },
            })
            expect(normalizeCaptureResult(capturedEvent)).toMatchSnapshot()
        })

        describe('rate limiting', () => {
            it('includes information about remaining rate limit', () => {
                const { posthog, beforeSendMock } = setup()

                posthog.capture(eventName, eventProperties)

                expect(beforeSendMock.mock.calls[0][0]).toMatchObject({
                    properties: {
                        $lib_rate_limit_remaining_tokens: 99,
                    },
                })
            })

            it('does not capture if rate limit is in place', () => {
                vi.useFakeTimers()
                vi.setSystemTime(Date.now())

                console.error = vi.fn()
                const { posthog, beforeSendMock } = setup()
                for (let i = 0; i < 100; i++) {
                    posthog.capture(eventName, eventProperties)
                }
                expect(beforeSendMock).toHaveBeenCalledTimes(100)
                beforeSendMock.mockClear()
                ;(console.error as any).mockClear()
                for (let i = 0; i < 50; i++) {
                    posthog.capture(eventName, eventProperties)
                }
                expect(beforeSendMock).toHaveBeenCalledTimes(1)
                expect(beforeSendMock.mock.calls[0][0].event).toBe('$$client_ingestion_warning')
                expect(console.error).toHaveBeenCalledTimes(50)
                expect(console.error).toHaveBeenCalledWith(
                    '[PostHog.js]',
                    'This capture call is ignored due to client rate limiting.'
                )
            })

            it('does not reintroduce denylisted page or session context into a warning', () => {
                vi.useFakeTimers()
                vi.setSystemTime(Date.now())
                mockURL.mockReturnValue('https://example.com/users/alice@example.com/private?token=secret#private')
                const { posthog, beforeSendMock } = setup({
                    rate_limiting: { events_per_second: 1, events_burst_limit: 1 },
                    property_denylist: ['$current_url', '$pathname', '$session_id'],
                })

                posthog.capture(eventName, eventProperties)
                posthog.capture(eventName, eventProperties)

                const warning = beforeSendMock.mock.calls.find(
                    ([event]) => event.event === '$$client_ingestion_warning'
                )[0]
                expect(warning.properties.$$client_ingestion_warning_message).toBe(
                    'posthog-js client rate limited: 1 event(s) dropped since the last warning. Config is set to 1 events per second and 1 events burst limit.'
                )
                expect(warning.properties).not.toHaveProperty('$$client_ingestion_warning_page')
                expect(warning.properties).not.toHaveProperty('$$client_ingestion_warning_session_id')
                expect(warning.properties).not.toHaveProperty('$current_url')
                expect(warning.properties).not.toHaveProperty('$pathname')
                expect(warning.properties).not.toHaveProperty('$session_id')
            })

            it('keeps the persisted tally across a rate limiter reload', () => {
                vi.useFakeTimers()
                const now = Date.now()
                vi.setSystemTime(now)
                console.error = vi.fn()
                const { posthog, beforeSendMock } = setup({
                    rate_limiting: { events_per_second: 1, events_burst_limit: 1 },
                })

                posthog.capture(eventName, eventProperties)
                posthog.capture(eventName, eventProperties) // accepted warning resets the tally
                for (let i = 0; i < 19; i++) {
                    posthog.capture(eventName, eventProperties)
                }
                expect(posthog.persistence?.get_property('$capture_rate_limit').dropped).toBe(19)

                beforeSendMock.mockClear()
                posthog.rateLimiter = new RateLimiter(posthog)
                vi.setSystemTime(now + 1000)
                posthog.capture(eventName, eventProperties)
                posthog.capture(eventName, eventProperties)

                const warning = beforeSendMock.mock.calls.find(
                    ([event]) => event.event === '$$client_ingestion_warning'
                )[0]
                expect(warning.properties.$$client_ingestion_warning_message).toContain(
                    '20 event(s) dropped since the last warning'
                )
            })

            it('resets the tally only after before_send accepts the warning', () => {
                vi.useFakeTimers()
                const now = Date.now()
                vi.setSystemTime(now)
                const { posthog, beforeSendMock } = setup({
                    rate_limiting: { events_per_second: 1, events_burst_limit: 1 },
                })
                let rejectWarning = true
                beforeSendMock.mockImplementation((event) => {
                    if (event.event === '$$client_ingestion_warning' && rejectWarning) {
                        rejectWarning = false
                        return null
                    }
                    return event
                })

                posthog.capture(eventName, eventProperties)
                posthog.capture(eventName, eventProperties) // warning rejected, dropped tally is 1
                posthog.capture(eventName, eventProperties) // another drop, tally is 2
                vi.setSystemTime(now + 1000)
                posthog.capture(eventName, eventProperties) // token refilled
                posthog.capture(eventName, eventProperties) // accepted warning reports all 3 drops

                const warningMessages = beforeSendMock.mock.calls
                    .filter(([event]) => event.event === '$$client_ingestion_warning')
                    .map(([event]) => event.properties.$$client_ingestion_warning_message)
                expect(warningMessages).toEqual([
                    expect.stringContaining('1 event(s) dropped since the last warning'),
                    expect.stringContaining('3 event(s) dropped since the last warning'),
                ])
                expect(posthog.persistence?.get_property('$capture_rate_limit').dropped).toBe(0)
            })
        })

        describe('referrer', () => {
            it("should send referrer info with the event's properties", () => {
                // arrange
                const token = uuidv7()
                mockReferrer.mockReturnValue('https://referrer.example.com/some/path')
                const { posthog, beforeSendMock } = setup({
                    token,
                    persistence_name: token,
                    person_profiles: 'always',
                })

                // act
                posthog.capture(eventName, eventProperties)

                // assert
                const { $set_once, properties } = beforeSendMock.mock.calls[0][0]
                expect($set_once['$initial_referrer']).toBe('https://referrer.example.com/some/path')
                expect($set_once['$initial_referring_domain']).toBe('referrer.example.com')
                expect(properties['$referrer']).toBe('https://referrer.example.com/some/path')
                expect(properties['$referring_domain']).toBe('referrer.example.com')
            })

            it('should not update the referrer within the same session', () => {
                // arrange
                const token = uuidv7()
                mockReferrer.mockReturnValue('https://referrer1.example.com/some/path')
                const { posthog: posthog1 } = setup({
                    token,
                    persistence_name: token,
                    person_profiles: 'always',
                })
                posthog1.capture(eventName, eventProperties)
                mockReferrer.mockReturnValue('https://referrer2.example.com/some/path')
                const { posthog: posthog2, beforeSendMock } = setup({
                    token,
                    persistence_name: token,
                })

                // act
                posthog2.capture(eventName, eventProperties)

                // assert
                expect(posthog2.persistence!.props.$initial_person_info.r).toEqual(
                    'https://referrer1.example.com/some/path'
                )
                expect(posthog2.sessionPersistence!.props.$referrer).toEqual('https://referrer1.example.com/some/path')
                const { $set_once, properties } = beforeSendMock.mock.calls[0][0]
                expect($set_once['$initial_referrer']).toBe('https://referrer1.example.com/some/path')
                expect($set_once['$initial_referring_domain']).toBe('referrer1.example.com')
                expect(properties['$referrer']).toBe('https://referrer1.example.com/some/path')
                expect(properties['$referring_domain']).toBe('referrer1.example.com')
            })

            describe('attribution across page reloads', () => {
                beforeEach(() => {
                    vi.useFakeTimers()
                })

                afterEach(() => {
                    vi.clearAllTimers()
                    vi.useRealTimers()
                })

                it.each<Partial<PostHogConfig>>([
                    { persistence_save_debounce_ms: 0, split_storage: false },
                    { persistence_save_debounce_ms: 0, split_storage: true },
                    { persistence_save_debounce_ms: 250, split_storage: false },
                    { persistence_save_debounce_ms: 250, split_storage: true },
                    { defaults: '2026-05-30' },
                ])('preserves session attribution after reinitialization with %j', (persistenceConfig) => {
                    const persistenceName = uuidv7()
                    const config: Partial<PostHogConfig> = {
                        persistence: 'localStorage+cookie',
                        persistence_name: persistenceName,
                        capture_pageview: false,
                        autocapture: false,
                        disable_session_recording: true,
                        advanced_disable_flags: true,
                        ...persistenceConfig,
                    }
                    const expectedProperties = {
                        $referrer: 'https://www.google.com/search?q=analytics',
                        $referring_domain: 'www.google.com',
                        $search_engine: 'google',
                        utm_source: 'newsletter',
                        gclid: 'test-click-id',
                        signup_flow: 'campaign',
                    }
                    mockReferrer.mockReturnValue(expectedProperties.$referrer)
                    mockURL.mockReturnValue('https://example.com/?utm_source=newsletter&gclid=test-click-id')
                    const firstPage = setup(config)
                    firstPage.beforeSendMock.mockReturnValue(null)
                    firstPage.posthog.register_for_session({ signup_flow: 'campaign' })
                    firstPage.posthog.capture('landing')
                    expect(firstPage.beforeSendMock.mock.calls[0][0].properties).toMatchObject(expectedProperties)

                    // Finish the first page's writes before simulating a reload with the same storage.
                    vi.advanceTimersByTime(250)
                    const storageKey = `ph_${persistenceName}`
                    expect(JSON.parse(sessionStorage.getItem(storageKey)!)).toMatchObject(expectedProperties)

                    mockURL.mockReturnValue('https://example.com/checkout/return')
                    mockReferrer.mockReturnValue('https://checkout.stripe.com/')
                    const returningPage = setup(config)
                    returningPage.beforeSendMock.mockReturnValue(null)
                    returningPage.posthog.capture('subscription_created')

                    expect
                        .soft(returningPage.beforeSendMock.mock.calls[0][0].properties)
                        .toMatchObject(expectedProperties)
                    vi.advanceTimersByTime(250)
                    expect(JSON.parse(sessionStorage.getItem(storageKey)!)).toMatchObject(expectedProperties)
                })
            })

            it('should use the new referrer in a new session', () => {
                // arrange
                const token = uuidv7()
                mockReferrer.mockReturnValue('https://referrer1.example.com/some/path')
                const { posthog: posthog1 } = setup({
                    token,
                    persistence_name: token,
                    person_profiles: 'always',
                })
                posthog1.capture(eventName, eventProperties)
                mockReferrer.mockReturnValue('https://referrer2.example.com/some/path')
                const { posthog: posthog2, beforeSendMock: beforeSendMock2 } = setup({
                    token,
                    persistence_name: token,
                })
                posthog2.sessionPersistence!.clear() // simulate a new session

                // act
                posthog2.capture(eventName, eventProperties)

                // assert
                expect(posthog2.persistence!.props.$initial_person_info.r).toEqual(
                    'https://referrer1.example.com/some/path'
                )
                const { $set_once, properties } = beforeSendMock2.mock.calls[0][0]
                expect($set_once['$initial_referrer']).toBe('https://referrer1.example.com/some/path')
                expect($set_once['$initial_referring_domain']).toBe('referrer1.example.com')
                expect(properties['$referrer']).toBe('https://referrer2.example.com/some/path')
                expect(properties['$referring_domain']).toBe('referrer2.example.com')
            })

            it('should use $direct when there is no referrer', () => {
                // arrange
                const token = uuidv7()
                mockReferrer.mockReturnValue('')
                const { posthog, beforeSendMock } = setup({
                    token,
                    persistence_name: token,
                    person_profiles: 'always',
                })

                // act
                posthog.capture(eventName, eventProperties)

                // assert
                const { $set_once, properties } = beforeSendMock.mock.calls[0][0]
                expect($set_once['$initial_referrer']).toBe('$direct')
                expect($set_once['$initial_referring_domain']).toBe('$direct')
                expect(properties['$referrer']).toBe('$direct')
                expect(properties['$referring_domain']).toBe('$direct')
            })

            it('should not overwrite a referrer that was registered via register()', () => {
                // arrange
                mockReferrer.mockReturnValue('https://iframe-origin.example.com/some/path')
                const { posthog, beforeSendMock } = setup()
                posthog.register({
                    $referrer: 'https://blabla.fr/',
                    $referring_domain: 'blabla.fr',
                })

                // act
                posthog.capture(eventName, eventProperties)

                // assert
                const { properties } = beforeSendMock.mock.calls[0][0]
                expect(properties['$referrer']).toBe('https://blabla.fr/')
                expect(properties['$referring_domain']).toBe('blabla.fr')
                // and the registered values keep surviving on subsequent captures
                posthog.capture(eventName, eventProperties)
                const { properties: laterProperties } = beforeSendMock.mock.calls[1][0]
                expect(laterProperties['$referrer']).toBe('https://blabla.fr/')
                expect(laterProperties['$referring_domain']).toBe('blabla.fr')
            })

            it('should let a register() called after a capture win over the already-stored session referrer', () => {
                // arrange: a first capture stores document.referrer in session persistence
                mockReferrer.mockReturnValue('https://iframe-origin.example.com/some/path')
                const { posthog, beforeSendMock } = setup()
                posthog.capture(eventName, eventProperties)
                const { properties: firstProperties } = beforeSendMock.mock.calls[0][0]
                expect(firstProperties['$referrer']).toBe('https://iframe-origin.example.com/some/path')

                // act: register a custom referrer after the session value is already present
                posthog.register({
                    $referrer: 'https://blabla.fr/',
                    $referring_domain: 'blabla.fr',
                })
                posthog.capture(eventName, eventProperties)

                // assert: the registered value wins over the stale session value
                const { properties } = beforeSendMock.mock.calls[1][0]
                expect(properties['$referrer']).toBe('https://blabla.fr/')
                expect(properties['$referring_domain']).toBe('blabla.fr')
            })

            it('should only override the referrer key that was registered, leaving the other automatic', () => {
                // arrange
                mockReferrer.mockReturnValue('https://iframe-origin.example.com/some/path')
                const { posthog, beforeSendMock } = setup()
                posthog.register({ $referrer: 'https://blabla.fr/' })

                // act
                posthog.capture(eventName, eventProperties)

                // assert: registered key is preserved, the other still comes from document.referrer
                const { properties } = beforeSendMock.mock.calls[0][0]
                expect(properties['$referrer']).toBe('https://blabla.fr/')
                expect(properties['$referring_domain']).toBe('iframe-origin.example.com')
            })

            it('should fall back to document.referrer after the registered value is unregistered', () => {
                // arrange
                mockReferrer.mockReturnValue('https://iframe-origin.example.com/some/path')
                const { posthog, beforeSendMock } = setup()
                posthog.register({
                    $referrer: 'https://blabla.fr/',
                    $referring_domain: 'blabla.fr',
                })
                posthog.capture(eventName, eventProperties)
                const { properties: registeredProperties } = beforeSendMock.mock.calls[0][0]
                expect(registeredProperties['$referrer']).toBe('https://blabla.fr/')

                // act
                posthog.unregister('$referrer')
                posthog.unregister('$referring_domain')
                posthog.capture(eventName, eventProperties)

                // assert
                const { properties } = beforeSendMock.mock.calls[1][0]
                expect(properties['$referrer']).toBe('https://iframe-origin.example.com/some/path')
                expect(properties['$referring_domain']).toBe('iframe-origin.example.com')
            })
        })

        describe('campaign params', () => {
            const setMetaCookies = (value: string) => {
                ;(mockedGlobals as any).document.cookie = value
            }

            const flushRequestQueue = (posthog: PostHog) => posthog['_requestQueue']!['_flush']()

            afterEach(() => setMetaCookies(''))

            it.each([
                ['$fbp', '_fbp=fb.1.1699999000000.1234567890', 'fb.1.1699999000000.1234567890'],
                ['$fbc', '_fbc=fb.1.1699999000000.pixel-click', 'fb.1.1699999000000.pixel-click'],
            ])('should batch events after identify while %s delivery is pending', (property, cookie, value) => {
                vi.useFakeTimers()
                try {
                    const { posthog, beforeSendMock } = setup({
                        persistence: 'localStorage',
                        person_profiles: 'identified_only',
                        request_batching: true,
                        capture_pageview: false,
                    })
                    const send = vi.spyOn(posthog, '_send_retriable_request').mockImplementation(() => {})
                    setMetaCookies(cookie)

                    posthog.identify('identified-user', { email: 'user@example.com' })
                    posthog.capture('signed_up')
                    posthog.capture('next-event')

                    expect(send).toHaveBeenCalledTimes(1)
                    expect(send.mock.calls[0][0].data).toMatchObject({
                        event: '$identify',
                        $set: { email: 'user@example.com', [property]: value },
                    })

                    posthog['_requestQueue']!.enable()
                    vi.advanceTimersByTime(3000)

                    expect(send).toHaveBeenCalledTimes(2)
                    const batch = send.mock.calls[1][0]
                    expect(batch.data).toMatchObject([
                        { event: 'signed_up', $set: { [property]: value } },
                        { event: 'next-event', $set: { [property]: value } },
                    ])
                    expect(batch.callback).toBeDefined()
                    batch.callback!({ statusCode: 400 })
                    posthog.capture('after-failure')
                    expect(beforeSendMock.mock.calls[3][0].$set[property]).toBe(value)

                    batch.callback!({ statusCode: 200 })
                    posthog.capture('after-delivery')
                    expect(beforeSendMock.mock.calls[4][0].$set?.[property]).toBeUndefined()
                } finally {
                    vi.useRealTimers()
                }
            })

            it('should not send campaign params as null if there are no non-null ones', () => {
                // arrange
                const token = uuidv7()
                mockURL.mockReturnValue('https://www.example.com/some/path')
                const { posthog, beforeSendMock } = setup({
                    token,
                    persistence_name: token,
                })

                // act
                posthog.capture('$pageview')

                //assert
                expect(beforeSendMock.mock.calls[0][0].properties).not.toHaveProperty('utm_source')
                expect(beforeSendMock.mock.calls[0][0].properties).not.toHaveProperty('utm_medium')
            })

            it('should send present campaign params, and nulls for others', () => {
                // arrange
                const token = uuidv7()
                mockURL.mockReturnValue('https://www.example.com/some/path?utm_source=source')
                const { posthog, beforeSendMock } = setup({
                    token,
                    persistence_name: token,
                })

                // act
                posthog.capture('$pageview')

                //assert
                expect(beforeSendMock.mock.calls[0][0].properties.utm_source).toBe('source')
                expect(beforeSendMock.mock.calls[0][0].properties.utm_medium).toBe(null)
            })

            it.each([
                ['ScCid', 'https://www.example.com/some/path?utm_source=snapchat&ScCid=snap-click', 'snap-click'],
                ['SsCid', 'https://www.example.com/some/path?utm_source=snapchat&SsCid=snap-click', 'snap-click'],
                ['sccid', 'https://www.example.com/some/path?utm_source=snapchat&sccid=snap-click', 'snap-click'],
                [
                    'sccid over ScCid',
                    'https://www.example.com/some/path?ScCid=from-alias&sccid=from-canonical',
                    'from-canonical',
                ],
                [
                    'an empty sccid with ScCid',
                    'https://www.example.com/some/path?sccid=&ScCid=snap-click',
                    'snap-click',
                ],
            ])('should capture the Snapchat click ID from %s as sccid', (_name, url, expected) => {
                // arrange
                const token = uuidv7()
                mockURL.mockReturnValue(url)
                const { posthog, beforeSendMock } = setup({
                    token,
                    persistence_name: token,
                })

                // act
                posthog.capture('$pageview')

                // assert
                const properties = beforeSendMock.mock.calls[0][0].properties
                expect(properties.sccid).toBe(expected)
                expect(properties).not.toHaveProperty('ScCid')
                expect(properties).not.toHaveProperty('SsCid')
            })

            it('should not read the ShareASale sscid param as the Snapchat click ID', () => {
                // arrange
                const token = uuidv7()
                mockURL.mockReturnValue('https://www.example.com/some/path?utm_source=affiliate&sscid=shareasale-click')
                const { posthog, beforeSendMock } = setup({
                    token,
                    persistence_name: token,
                })

                // act
                posthog.capture('$pageview')

                // assert
                expect(beforeSendMock.mock.calls[0][0].properties.sccid).toBe(null)
            })

            it('should refresh campaign params after an SPA URL change', () => {
                // arrange
                const token = uuidv7()
                const { posthog, beforeSendMock } = setup({
                    token,
                    persistence_name: token,
                })

                // act
                posthog.capture('$pageview')
                const registerSpy = vi.spyOn(posthog.sessionPersistence!, 'register')
                mockURL.mockReturnValue('https://www.example.com/some/path?gclid=abc')
                posthog.capture('$pageview')
                posthog.capture('$pageview')

                // assert
                expect(beforeSendMock.mock.calls[1][0].properties.gclid).toBe('abc')
                expect(beforeSendMock.mock.calls[2][0].properties.gclid).toBe('abc')
                expect(registerSpy.mock.calls.filter(([props]) => props.gclid === 'abc')).toHaveLength(1)
            })

            it('should replace campaign params after navigating to a new campaign URL', () => {
                // arrange
                const token = uuidv7()
                mockURL.mockReturnValue('https://www.example.com/some/path?gclid=first-campaign')
                const { posthog, beforeSendMock } = setup({
                    token,
                    persistence_name: token,
                })
                posthog.capture('$pageview')

                // act
                mockURL.mockReturnValue('https://www.example.com/another/path?utm_source=second-campaign')
                posthog.capture('$pageview')

                // assert
                expect(beforeSendMock.mock.calls[1][0].properties.utm_source).toBe('second-campaign')
                expect(beforeSendMock.mock.calls[1][0].properties.gclid).toBe(null)
            })

            it('should retain campaign params after navigating to a direct URL', () => {
                // arrange
                const token = uuidv7()
                mockURL.mockReturnValue('https://www.example.com/some/path?utm_source=campaign')
                const { posthog, beforeSendMock } = setup({
                    token,
                    persistence_name: token,
                })
                posthog.capture('$pageview')

                // act
                mockURL.mockReturnValue('https://www.example.com/another/path')
                posthog.capture('$pageview')

                // assert
                expect(beforeSendMock.mock.calls[1][0].properties.utm_source).toBe('campaign')
            })

            it('should keep the original $fbc timestamp until the fbclid changes', () => {
                const now = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000)
                const token = uuidv7()
                mockURL.mockReturnValue('https://www.example.com/?fbclid=first-click')
                const { posthog, beforeSendMock } = setup({
                    token,
                    persistence_name: token,
                    person_profiles: 'always',
                })
                vi.spyOn(posthog, '_send_retriable_request').mockImplementation((options) => {
                    options.callback?.({ statusCode: 200 })
                })

                posthog.capture('$pageview')
                flushRequestQueue(posthog)

                expect(beforeSendMock.mock.calls[0][0].$set.$fbc).toBe('fb.1.1700000000000.first-click')
                expect(beforeSendMock.mock.calls[0][0].properties).not.toHaveProperty('$fbc')

                now.mockReturnValue(1_800_000_000_000)
                mockURL.mockReturnValue('https://www.example.com/next?fbclid=first-click')
                posthog.capture('$pageview')

                expect(beforeSendMock.mock.calls[1][0].$set?.$fbc).toBeUndefined()
                mockURL.mockReturnValue('https://www.example.com/?fbclid=second-click')
                posthog.capture('$pageview')

                expect(beforeSendMock.mock.calls[2][0].$set.$fbc).toBe('fb.1.1800000000000.second-click')
                now.mockRestore()
            })

            it('should carry an anonymous click onto the identify event', () => {
                const now = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000)
                const token = uuidv7()
                mockURL.mockReturnValue('https://www.example.com/?fbclid=anonymous-click')
                const { posthog, beforeSendMock } = setup({
                    token,
                    persistence_name: token,
                    person_profiles: 'identified_only',
                })

                posthog.capture('$pageview')
                posthog.identify('identified-user')

                expect(beforeSendMock.mock.calls[0][0].$set?.$fbc).toBeUndefined()
                expect(beforeSendMock.mock.calls[1][0]).toMatchObject({
                    event: '$identify',
                    $set: { $fbc: 'fb.1.1700000000000.anonymous-click' },
                })
                now.mockRestore()
            })

            it('should retry $fbc delivery after before_send drops the first eligible event', () => {
                const now = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000)
                const token = uuidv7()
                mockURL.mockReturnValue('https://www.example.com/?fbclid=retry-click')
                const { posthog, beforeSendMock } = setup({
                    token,
                    persistence_name: token,
                    person_profiles: 'always',
                })
                beforeSendMock.mockReturnValueOnce(null)

                posthog.capture('$pageview')
                posthog.capture('next-event')

                expect(beforeSendMock.mock.calls[1][0].$set.$fbc).toBe('fb.1.1700000000000.retry-click')
                now.mockRestore()
            })

            it('should keep $fbc pending until the request is accepted', () => {
                const now = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000)
                const token = uuidv7()
                mockURL.mockReturnValue('https://www.example.com/?fbclid=request-retry')
                const { posthog, beforeSendMock } = setup({
                    token,
                    persistence_name: token,
                    person_profiles: 'always',
                    request_batching: true,
                })
                let statusCode = 0
                const sendSpy = vi.spyOn(posthog, '_send_retriable_request').mockImplementation((options) => {
                    options.callback?.({ statusCode })
                })

                posthog.capture('$pageview')
                flushRequestQueue(posthog)
                statusCode = 200
                posthog.capture('retry-event')
                flushRequestQueue(posthog)
                posthog.capture('after-delivery')

                expect(beforeSendMock.mock.calls[0][0].$set.$fbc).toBe('fb.1.1700000000000.request-retry')
                expect(beforeSendMock.mock.calls[1][0].$set.$fbc).toBe('fb.1.1700000000000.request-retry')
                expect(beforeSendMock.mock.calls[2][0].$set?.$fbc).toBeUndefined()
                expect(sendSpy).toHaveBeenCalledTimes(2)
                expect(sendSpy.mock.calls[0][0].fireCallbackOnDrop).toBeUndefined()
                now.mockRestore()
            })

            it('should defer $fbc delivery past a minimal feature-flag event', () => {
                const now = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000)
                const token = uuidv7()
                mockURL.mockReturnValue('https://www.example.com/?fbclid=minimal-click')
                const { posthog, beforeSendMock } = setup({
                    token,
                    persistence_name: token,
                    person_profiles: 'always',
                })
                posthog.register({ $minimal_flag_called_events: true })

                posthog.capture('$feature_flag_called', { $feature_flag_has_experiment: false })
                posthog.capture('next-event')

                expect(beforeSendMock.mock.calls[0][0].$set?.$fbc).toBeUndefined()
                expect(beforeSendMock.mock.calls[1][0].$set.$fbc).toBe('fb.1.1700000000000.minimal-click')
                now.mockRestore()
            })

            it.each([
                ['$groupidentify', (posthog: PostHog) => posthog.group('organization', 'acme')],
                ['$create_alias', (posthog: PostHog) => posthog.alias('known-user')],
            ])('should carry an anonymous click onto %s when it enables person processing', (event, transition) => {
                const now = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000)
                const token = uuidv7()
                mockURL.mockReturnValue('https://www.example.com/?fbclid=transition-click')
                const { posthog, beforeSendMock } = setup({
                    token,
                    persistence_name: token,
                    person_profiles: 'identified_only',
                })

                posthog.capture('$pageview')
                transition(posthog)

                expect(beforeSendMock.mock.calls[1][0]).toMatchObject({
                    event,
                    $set: { $fbc: 'fb.1.1700000000000.transition-click' },
                })
                now.mockRestore()
            })

            it('should let setPersonProperties replace the stored $fbc', () => {
                const token = uuidv7()
                mockURL.mockReturnValue('https://www.example.com/?fbclid=sdk-click')
                const { posthog, beforeSendMock } = setup({
                    token,
                    persistence_name: token,
                    person_profiles: 'always',
                })
                vi.spyOn(posthog, '_send_retriable_request').mockImplementation((options) => {
                    options.callback?.({ statusCode: 200 })
                })
                posthog.capture('$pageview')
                flushRequestQueue(posthog)

                posthog.setPersonProperties({ $fbc: 'fb.1.1700000000000.caller-click' })
                flushRequestQueue(posthog)
                posthog.setPersonProperties({ plan: 'paid' })

                expect(beforeSendMock.mock.calls[1][0]).toMatchObject({
                    properties: { $set: { $fbc: 'fb.1.1700000000000.caller-click' } },
                })
                expect(beforeSendMock.mock.calls[1][0].$set?.$fbc).toBeUndefined()
                expect(beforeSendMock.mock.calls[2][0].$set?.$fbc).toBeUndefined()
            })

            it('should let unsetPersonProperties clear the stored $fbc', () => {
                const token = uuidv7()
                mockURL.mockReturnValue('https://www.example.com/?fbclid=sdk-click')
                const { posthog, beforeSendMock } = setup({
                    token,
                    persistence_name: token,
                    person_profiles: 'always',
                })
                posthog.capture('$pageview')

                posthog.unsetPersonProperties('$fbc')
                posthog.setPersonProperties({ plan: 'paid' })

                expect(beforeSendMock.mock.calls[1][0]).toMatchObject({ properties: { $unset: ['$fbc'] } })
                expect(beforeSendMock.mock.calls[1][0].$set?.$fbc).toBeUndefined()
                expect(beforeSendMock.mock.calls[2][0].$set?.$fbc).toBeUndefined()
            })

            it('should prefer the click time in the _fbc cookie over the time of the pageview', () => {
                const now = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000)
                const token = uuidv7()
                mockURL.mockReturnValue('https://www.example.com/?fbclid=pixel-click')
                const { posthog, beforeSendMock } = setup({
                    token,
                    persistence_name: token,
                    persistence: 'localStorage',
                    person_profiles: 'always',
                })
                setMetaCookies('_fbc=fb.1.1699999000000.pixel-click')

                posthog.capture('$pageview')

                expect(beforeSendMock.mock.calls[0][0].$set.$fbc).toBe('fb.1.1699999000000.pixel-click')
                now.mockRestore()
            })

            it('should send the _fbc cookie of a click that arrived before the SDK loaded', () => {
                const token = uuidv7()
                mockURL.mockReturnValue('https://www.example.com/checkout')
                const { posthog, beforeSendMock } = setup({
                    token,
                    persistence_name: token,
                    persistence: 'localStorage',
                    person_profiles: 'always',
                })
                setMetaCookies('_fbc=fb.1.1699999000000.earlier-click')

                posthog.capture('$pageview')

                expect(beforeSendMock.mock.calls[0][0].$set.$fbc).toBe('fb.1.1699999000000.earlier-click')
            })

            it('should keep the new fbclid when the _fbc cookie holds an older click', () => {
                const now = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000)
                const token = uuidv7()
                mockURL.mockReturnValue('https://www.example.com/?fbclid=new-click')
                const { posthog, beforeSendMock } = setup({
                    token,
                    persistence_name: token,
                    persistence: 'localStorage',
                    person_profiles: 'always',
                })
                setMetaCookies('_fbc=fb.1.1600000000000.old-click')

                posthog.capture('$pageview')

                expect(beforeSendMock.mock.calls[0][0].$set.$fbc).toBe('fb.1.1700000000000.new-click')
                now.mockRestore()
            })

            it('should send the _fbp cookie as $fbp once', () => {
                const token = uuidv7()
                const { posthog, beforeSendMock } = setup({
                    token,
                    persistence_name: token,
                    persistence: 'localStorage',
                    person_profiles: 'always',
                })
                vi.spyOn(posthog, '_send_retriable_request').mockImplementation((options) => {
                    options.callback?.({ statusCode: 200 })
                })
                setMetaCookies('_fbp=fb.1.1699999000000.1234567890')

                posthog.capture('$pageview')
                flushRequestQueue(posthog)
                posthog.capture('$pageview')

                expect(beforeSendMock.mock.calls[0][0].$set.$fbp).toBe('fb.1.1699999000000.1234567890')
                expect(beforeSendMock.mock.calls[0][0].properties).not.toHaveProperty('$fbp')
                expect(beforeSendMock.mock.calls[1][0].$set?.$fbp).toBeUndefined()
            })

            it('should ignore an _fbp cookie that is not in the format Meta expects', () => {
                const token = uuidv7()
                const { posthog, beforeSendMock } = setup({
                    token,
                    persistence_name: token,
                    persistence: 'localStorage',
                    person_profiles: 'always',
                })
                setMetaCookies('_fbp=not-an-fbp-value')

                posthog.capture('$pageview')

                expect(beforeSendMock.mock.calls[0][0].$set?.$fbp).toBeUndefined()
            })

            it.each([
                {
                    name: 'the same click with the time the pixel recorded',
                    cookie: 'fb.1.1699999000000.first-click',
                    expected: 'fb.1.1699999000000.first-click',
                },
                {
                    name: 'a newer click the SDK never saw',
                    cookie: 'fb.1.1750000000000.pixel-only-click',
                    expected: 'fb.1.1750000000000.pixel-only-click',
                },
                {
                    name: 'the stored click when the cookie holds an older one',
                    cookie: 'fb.1.1600000000000.old-click',
                    expected: 'fb.1.1700000000000.first-click',
                },
            ])('should send $name on a page without a click ID', ({ cookie, expected }) => {
                const now = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000)
                const token = uuidv7()
                mockURL.mockReturnValue('https://www.example.com/?fbclid=first-click')
                const { posthog, beforeSendMock } = setup({
                    token,
                    persistence_name: token,
                    persistence: 'localStorage',
                    person_profiles: 'always',
                })

                posthog.capture('$pageview')
                setMetaCookies(`_fbc=${cookie}`)
                mockURL.mockReturnValue('https://www.example.com/checkout')
                posthog.capture('purchase')

                expect(beforeSendMock.mock.calls[0][0].$set.$fbc).toBe('fb.1.1700000000000.first-click')
                expect(beforeSendMock.mock.calls[1][0].$set.$fbc).toBe(expected)
                now.mockRestore()
            })

            it('should not read the Meta cookies when save_campaign_params is off', () => {
                const token = uuidv7()
                mockURL.mockReturnValue('https://www.example.com/?fbclid=url-click')
                const { posthog, beforeSendMock } = setup({
                    token,
                    persistence_name: token,
                    persistence: 'localStorage',
                    person_profiles: 'always',
                    save_campaign_params: false,
                })
                setMetaCookies('_fbc=fb.1.1699999000000.url-click; _fbp=fb.1.1699999000000.1234567890')

                posthog.capture('$pageview')
                posthog.setPersonProperties({ $fbp: 'fb.1.1699999000000.9876543210' })

                expect(beforeSendMock.mock.calls[0][0].$set?.$fbc).toBeUndefined()
                expect(beforeSendMock.mock.calls[0][0].$set?.$fbp).toBeUndefined()
                expect(beforeSendMock.mock.calls[1][0]).toMatchObject({
                    properties: { $set: { $fbp: 'fb.1.1699999000000.9876543210' } },
                })
            })

            it('should not read the Meta cookies in cookieless mode', () => {
                const token = uuidv7()
                mockURL.mockReturnValue('https://www.example.com/')
                const { posthog, beforeSendMock } = setup({
                    token,
                    persistence_name: token,
                    persistence: 'localStorage',
                    person_profiles: 'always',
                    cookieless_mode: 'always',
                })
                setMetaCookies('_fbc=fb.1.1699999000000.cookie-click; _fbp=fb.1.1699999000000.1234567890')

                posthog.capture('$pageview')

                expect(beforeSendMock.mock.calls[0][0].$set?.$fbc).toBeUndefined()
                expect(beforeSendMock.mock.calls[0][0].$set?.$fbp).toBeUndefined()
            })

            it('should confirm $fbp delivery before the debounced save lands', () => {
                const token = uuidv7()
                const { posthog, beforeSendMock } = setup({
                    token,
                    persistence_name: token,
                    persistence: 'localStorage',
                    person_profiles: 'always',
                    persistence_save_debounce_ms: 250,
                })
                vi.spyOn(posthog, '_send_retriable_request').mockImplementation((options) => {
                    options.callback?.({ statusCode: 200 })
                })
                setMetaCookies('_fbp=fb.1.1699999000000.1234567890')

                posthog.capture('$pageview')
                flushRequestQueue(posthog)
                posthog.capture('$pageview')

                expect(beforeSendMock.mock.calls[0][0].$set.$fbp).toBe('fb.1.1699999000000.1234567890')
                expect(beforeSendMock.mock.calls[1][0].$set?.$fbp).toBeUndefined()
            })

            it('should reload feature flags once while $fbp waits for delivery', () => {
                const token = uuidv7()
                const { posthog, beforeSendMock } = setup({
                    token,
                    persistence_name: token,
                    persistence: 'localStorage',
                    person_profiles: 'always',
                })
                const reloadFeatureFlags = vi.spyOn(posthog.featureFlags!, 'reloadFeatureFlags')
                setMetaCookies('_fbp=fb.1.1699999000000.1234567890')

                posthog.capture('$pageview')
                posthog.capture('custom_event')
                posthog.capture('$pageleave')

                expect(beforeSendMock.mock.calls.map((call) => call[0].$set.$fbp)).toEqual([
                    'fb.1.1699999000000.1234567890',
                    'fb.1.1699999000000.1234567890',
                    'fb.1.1699999000000.1234567890',
                ])
                expect(reloadFeatureFlags).toHaveBeenCalledTimes(1)
            })
        })

        it('should reload feature flags only when a $set changes a stored value', () => {
            const { posthog } = setup()
            const reloadFeatureFlags = vi.spyOn(posthog.featureFlags!, 'reloadFeatureFlags')

            posthog.capture(eventName, { $set: { plan: 'free' } })
            posthog.capture(eventName, { $set: { plan: 'free' } })
            posthog.capture(eventName, {}, { $set: { plan: 'free' } })
            expect(reloadFeatureFlags).toHaveBeenCalledTimes(1)

            posthog.capture(eventName, { $set: { plan: 'pro' } })
            expect(reloadFeatureFlags).toHaveBeenCalledTimes(2)

            posthog.resetPersonPropertiesForFlags(false)
            posthog.capture(eventName, { $set: { plan: 'pro' } })
            expect(reloadFeatureFlags).toHaveBeenCalledTimes(3)
        })

        describe('survey events', () => {
            it.each(['memory', 'cookie'] as const)(
                'keeps the seen flag out of localStorage with %s persistence and moves it on set_config',
                (persistence) => {
                    localStorage.clear()
                    const { posthog } = setup({ debug: false, persistence })
                    const key = `${SURVEY_SEEN_PREFIX}testSurveyMode_1`

                    posthog.capture(SurveyEventName.SENT, {
                        [SurveyEventProperties.SURVEY_ID]: 'testSurveyMode',
                        [SurveyEventProperties.SURVEY_ITERATION]: 1,
                    })
                    posthog.capture(SurveyEventName.DISMISSED, {
                        [SurveyEventProperties.SURVEY_ID]: 'dismissedSurvey',
                    })
                    expect(localStorage.getItem(key)).toBeNull()
                    expect(localStorage.getItem(`${SURVEY_SEEN_PREFIX}dismissedSurvey`)).toBeNull()

                    posthog.set_config({ persistence: 'localStorage+cookie' })
                    expect(localStorage.getItem(key)).toBe('true')

                    posthog.set_config({ persistence })
                    expect(localStorage.getItem(key)).toBeNull()

                    // Another instance on the page can keep its own survey state in localStorage.
                    localStorage.setItem(`${SURVEY_SEEN_PREFIX}otherInstance`, 'true')
                    posthog.reset()
                    expect(localStorage.getItem(`${SURVEY_SEEN_PREFIX}otherInstance`)).toBe('true')
                    localStorage.clear()
                }
            )

            it.each(['memory', 'cookie'] as const)('moves all survey state on set_config from %s', (persistence) => {
                localStorage.clear()
                const { posthog } = setup({ debug: false, persistence: 'localStorage+cookie' })
                const entries = {
                    abandonedSurvey_testSurveyMode: 'true',
                    inProgressSurvey_testSurveyMode: '{"surveySubmissionId":"submission"}',
                    lastSeenSurveyDate: '2026-01-01T00:00:00.000Z',
                }
                Object.entries(entries).forEach(([key, value]) => localStorage.setItem(key, value))

                posthog.set_config({ persistence })
                Object.keys(entries).forEach((key) => expect(localStorage.getItem(key)).toBeNull())

                posthog.set_config({ persistence: 'localStorage+cookie' })
                Object.entries(entries).forEach(([key, value]) => expect(localStorage.getItem(key)).toBe(value))

                localStorage.clear()
            })

            it('sending survey sent events should mark it as seen in localStorage and set the interaction property', () => {
                // arrange
                const { posthog, beforeSendMock } = setup({ debug: false })
                const survey = {
                    id: 'testSurvey1',
                    current_iteration: 1,
                }
                const surveySeenKey = `${SURVEY_SEEN_PREFIX}${survey.id}_${survey.current_iteration}`

                // act
                posthog.capture(SurveyEventName.SENT, {
                    [SurveyEventProperties.SURVEY_ID]: survey.id,
                    [SurveyEventProperties.SURVEY_ITERATION]: survey.current_iteration,
                })

                // assert
                expect(localStorage.getItem(surveySeenKey)).toBe('true')
                // test if property contains at least $set but dont care about the other properties
                expect(beforeSendMock.mock.calls[0][0]).toMatchObject({
                    properties: {
                        [SurveyEventProperties.SURVEY_ID]: survey.id,
                        [SurveyEventProperties.SURVEY_ITERATION]: survey.current_iteration,
                    },
                    $set: {
                        '$survey_responded/testSurvey1/1': true,
                    },
                })
            })
            it('sending survey dismissed events should mark it as seen in localStorage and set the interaction property', () => {
                // arrange
                const { posthog, beforeSendMock } = setup({ debug: false })
                const survey = {
                    id: 'testSurvey1',
                    current_iteration: 1,
                }
                const surveySeenKey = `${SURVEY_SEEN_PREFIX}${survey.id}_${survey.current_iteration}`

                // act
                posthog.capture(SurveyEventName.DISMISSED, {
                    [SurveyEventProperties.SURVEY_ID]: survey.id,
                    [SurveyEventProperties.SURVEY_ITERATION]: survey.current_iteration,
                })

                // assert
                expect(localStorage.getItem(surveySeenKey)).toBe('true')
                // test if property contains at least $set but dont care about the other properties
                expect(beforeSendMock.mock.calls[0][0]).toMatchObject({
                    properties: {
                        [SurveyEventProperties.SURVEY_ID]: survey.id,
                        [SurveyEventProperties.SURVEY_ITERATION]: survey.current_iteration,
                    },
                    $set: {
                        '$survey_dismissed/testSurvey1/1': true,
                    },
                })
            })
            it('sending survey shown events should set the last seen survey date property', () => {
                // arrange
                const { posthog, beforeSendMock } = setup({ debug: false })
                const survey = {
                    id: 'testSurvey1',
                    current_iteration: 1,
                }

                // act
                posthog.capture(SurveyEventName.SHOWN, {
                    [SurveyEventProperties.SURVEY_ID]: survey.id,
                    [SurveyEventProperties.SURVEY_ITERATION]: survey.current_iteration,
                })

                // assert
                const capturedEvent = beforeSendMock.mock.calls[0][0]
                expect(capturedEvent.$set).toBeDefined()
                expect(capturedEvent.$set[SurveyEventProperties.SURVEY_LAST_SEEN_DATE]).toBeDefined()
                // Verify it's a valid ISO date string
                expect(new Date(capturedEvent.$set[SurveyEventProperties.SURVEY_LAST_SEEN_DATE]).toISOString()).toBe(
                    capturedEvent.$set[SurveyEventProperties.SURVEY_LAST_SEEN_DATE]
                )
            })
        })
    })

    describe('setInternalOrTestUser()', () => {
        const setup = (config: Partial<PostHogConfig> = {}, token: string = uuidv7()) => {
            const beforeSendMock = vi.fn().mockImplementation((e) => e)
            const posthog = defaultPostHog().init(token, { ...config, before_send: beforeSendMock }, token)!
            return { posthog, beforeSendMock }
        }

        it('should set $internal_or_test_user person property to true', () => {
            const { posthog, beforeSendMock } = setup({ person_profiles: 'always' })

            posthog.setInternalOrTestUser()

            expect(beforeSendMock).toHaveBeenCalledTimes(1)
            const call = beforeSendMock.mock.calls[0][0]
            expect(call.event).toEqual('$set')
            expect(call.properties.$set).toEqual({ $internal_or_test_user: true })
        })

        it('should enable person processing when called in identified_only mode', () => {
            const { posthog, beforeSendMock } = setup({ person_profiles: 'identified_only' })

            posthog.capture('event before setInternalOrTestUser')
            posthog.setInternalOrTestUser()
            posthog.capture('event after setInternalOrTestUser')

            expect(beforeSendMock).toHaveBeenCalledTimes(3)

            const eventBefore = beforeSendMock.mock.calls[0][0]
            expect(eventBefore.properties.$process_person_profile).toEqual(false)

            const setInternalOrTestUserEvent = beforeSendMock.mock.calls[1][0]
            expect(setInternalOrTestUserEvent.event).toEqual('$set')
            expect(setInternalOrTestUserEvent.properties.$process_person_profile).toEqual(true)

            const eventAfter = beforeSendMock.mock.calls[2][0]
            expect(eventAfter.properties.$process_person_profile).toEqual(true)
        })

        it('should not send duplicate events when called multiple times', () => {
            const { posthog, beforeSendMock } = setup({ person_profiles: 'always' })

            posthog.setInternalOrTestUser()
            posthog.setInternalOrTestUser()

            expect(beforeSendMock).toHaveBeenCalledTimes(1)
        })

        describe('internal_or_test_user_hostname config', () => {
            it('should call setInternalOrTestUser automatically when hostname matches regex', async () => {
                mockHostName.mockReturnValue('localhost')
                const { beforeSendMock } = setup({
                    person_profiles: 'identified_only',
                    internal_or_test_user_hostname: /^(localhost|127\.0\.0\.1)$/,
                })

                const setEvents = beforeSendMock.mock.calls.filter((call) => call[0].event === '$set')
                expect(setEvents.length).toEqual(1)
                expect(setEvents[0][0].properties.$set).toEqual({ $internal_or_test_user: true })
            })

            it('should work with string exact match', () => {
                mockHostName.mockReturnValue('localhost')
                const { beforeSendMock } = setup({
                    person_profiles: 'identified_only',
                    internal_or_test_user_hostname: 'localhost',
                })

                const setEvents = beforeSendMock.mock.calls.filter((call) => call[0].event === '$set')
                expect(setEvents.length).toEqual(1)
            })

            it('should not match partial strings', () => {
                mockHostName.mockReturnValue('localhost.example.com')
                const { beforeSendMock } = setup({
                    person_profiles: 'identified_only',
                    internal_or_test_user_hostname: 'localhost',
                })

                const setEvents = beforeSendMock.mock.calls.filter((call) => call[0].event === '$set')
                expect(setEvents.length).toEqual(0)
            })

            it('should not call setInternalOrTestUser when hostname does not match', () => {
                mockHostName.mockReturnValue('production.example.com')
                const { beforeSendMock } = setup({
                    person_profiles: 'identified_only',
                    internal_or_test_user_hostname: /^localhost$/,
                })

                const setEvents = beforeSendMock.mock.calls.filter((call) => call[0].event === '$set')
                expect(setEvents.length).toEqual(0)
            })

            it('should allow disabling with null', () => {
                mockHostName.mockReturnValue('localhost')
                const { posthog, beforeSendMock } = setup({
                    person_profiles: 'identified_only',
                    defaults: '2026-01-30',
                    internal_or_test_user_hostname: null,
                })

                expect(posthog.config.internal_or_test_user_hostname).toBeNull()
                const setEvents = beforeSendMock.mock.calls.filter((call) => call[0].event === '$set')
                expect(setEvents.length).toEqual(0)
            })
        })
    })

    describe('_execute_array and push re-entrancy guard', () => {
        it('should not infinitely recurse when push is called re-entrantly (e.g., TikTok Proxy)', async () => {
            const beforeSend = vi.fn((event) => event)
            const posthog = await createPosthogInstance(uuidv7(), {
                capture_pageview: false,
                before_send: beforeSend,
            })
            const originalCapture = posthog.capture
            const error = vi.spyOn(console, 'error').mockImplementation(() => {})
            let callCount = 0
            posthog.capture = function (...args: any[]) {
                callCount++
                if (callCount > 100) {
                    throw new Error('Infinite recursion detected')
                }
                posthog.push(['capture', ...args])
            } as any
            beforeSend.mockClear()
            error.mockClear()
            try {
                expect(() => posthog.push(['capture', 'test-event', { foo: 'bar' }])).not.toThrow()
                expect(callCount).toBe(1)
                expect(beforeSend).toHaveBeenCalledTimes(1)
                expect(beforeSend).toHaveBeenCalledWith(
                    expect.objectContaining({
                        event: 'test-event',
                        properties: expect.objectContaining({ foo: 'bar' }),
                    })
                )
                expect(error).not.toHaveBeenCalled()
            } finally {
                posthog.capture = originalCapture
                error.mockRestore()
                await posthog.shutdown()
            }
        })

        it('should execute methods normally when no Proxy interference', () => {
            const posthog = defaultPostHog()
            const captureSpy = vi.spyOn(posthog, 'capture').mockReturnValue(undefined)

            posthog.push(['capture', 'test-event', { foo: 'bar' }])

            expect(captureSpy).toHaveBeenCalledWith('test-event', { foo: 'bar' })
            captureSpy.mockRestore()
        })

        it('should handle _execute_array with array of commands', () => {
            const posthog = defaultPostHog()
            const registerSpy = vi.spyOn(posthog, 'register').mockImplementation(() => {})
            const captureSpy = vi.spyOn(posthog, 'capture').mockReturnValue(undefined)

            posthog._execute_array([
                ['register', { key: 'value' }],
                ['capture', 'test-event'],
            ])

            expect(registerSpy).toHaveBeenCalledWith({ key: 'value' })
            expect(captureSpy).toHaveBeenCalledWith('test-event')
            registerSpy.mockRestore()
            captureSpy.mockRestore()
        })

        it('should not abort queued calls when one call throws', () => {
            const posthog = defaultPostHog()
            const captureSpy = vi.spyOn(posthog, 'capture').mockReturnValue(undefined)
            ;(posthog as any).parseInvalidJson = (payload: string) => JSON.parse(payload)

            expect(() => {
                posthog._execute_array([
                    ['parseInvalidJson', '{not json'],
                    ['capture', 'test-event'],
                ])
            }).not.toThrow()

            expect(captureSpy).toHaveBeenCalledWith('test-event')
            captureSpy.mockRestore()
            delete (posthog as any).parseInvalidJson
        })
    })

    describe('register_for_session()', () => {
        const emitSessionChange = (
            posthog: PostHog,
            changeReason: NonNullable<Parameters<SessionIdChangedCallback>[2]>
        ): void => {
            const handlers = (posthog.sessionManager as any)._sessionIdChangedHandlers as SessionIdChangedCallback[]
            handlers.forEach((handler) => handler('new-session-id', 'window-id', changeReason))
        }

        const createReloadedPosthogInstance = (token: string): Promise<PostHog> =>
            new Promise((resolve) => {
                const posthog = new PostHog()
                posthog._init(
                    token,
                    {
                        persistence: 'localStorage',
                        request_batching: false,
                        api_host: 'http://localhost',
                        disable_surveys: true,
                        disable_conversations: true,
                        before_send: () => null,
                        loaded: (instance) => resolve(instance as PostHog),
                    },
                    `reload-${token}`
                )
            })

        it('clears session-registered props when PostHog session rotates due to activity timeout', async () => {
            const posthog = await createPosthogInstance(uuidv7(), { persistence: 'localStorage' })

            posthog.register_for_session({ link_id: 'abc123', flow: 'signup' })
            expect(posthog.sessionPersistence?.props['link_id']).toBe('abc123')
            expect(posthog.sessionPersistence?.props['flow']).toBe('signup')

            emitSessionChange(posthog, {
                noSessionId: false,
                activityTimeout: true,
                sessionPastMaximumLength: false,
                crossTabAdoption: false,
            })

            expect(posthog.sessionPersistence?.props['link_id']).toBeUndefined()
            expect(posthog.sessionPersistence?.props['flow']).toBeUndefined()
        })

        it('clears debounced session properties on activity timeout without replacing the store', async () => {
            vi.useFakeTimers()
            try {
                const token = uuidv7()
                const posthog = await createPosthogInstance(token, {
                    persistence: 'localStorage',
                    persistence_save_debounce_ms: 250,
                    capture_pageview: false,
                })
                posthog.capture('landing')
                const sessionId = posthog.get_session_id()
                const sessionPersistence = posthog.sessionPersistence
                posthog.register_for_session({ signup_flow: 'campaign' })
                vi.advanceTimersByTime(250)

                vi.setSystemTime(Date.now() + 31 * 60 * 1000)
                posthog.capture('returned after timeout')

                expect(posthog.get_session_id()).not.toBe(sessionId)
                expect(posthog.sessionPersistence).toBe(sessionPersistence)
                expect(posthog.sessionPersistence?.props.signup_flow).toBeUndefined()
                vi.advanceTimersByTime(250)
                expect(JSON.parse(sessionStorage.getItem(`ph_${token}_posthog`)!)).not.toHaveProperty('signup_flow')
            } finally {
                vi.clearAllTimers()
                vi.useRealTimers()
            }
        })

        it('does not collide with user-provided session property names', async () => {
            const posthog = await createPosthogInstance(uuidv7(), { persistence: 'localStorage' })

            posthog.register_for_session({ $session_registered_properties: 'user-value' })

            expect(posthog.sessionPersistence?.props['$session_registered_properties']).toBe('user-value')
            expect(posthog.sessionPersistence?.properties()['$session_registered_properties']).toBe('user-value')
        })

        it('clears session-registered props after a page reload and later session rotation', async () => {
            const token = uuidv7()
            const posthog = await createPosthogInstance(token, { persistence: 'localStorage' })
            posthog.register_for_session({ link_id: 'abc123' })

            const reloadedPosthog = await createReloadedPosthogInstance(token)
            expect(reloadedPosthog.sessionPersistence?.props['link_id']).toBe('abc123')

            emitSessionChange(reloadedPosthog, {
                noSessionId: false,
                activityTimeout: true,
                sessionPastMaximumLength: false,
                crossTabAdoption: false,
            })

            expect(reloadedPosthog.sessionPersistence?.props['link_id']).toBeUndefined()
        })

        it('clears session-registered props when adopting another tab session', async () => {
            const posthog = await createPosthogInstance(uuidv7(), { persistence: 'localStorage' })
            posthog.register_for_session({ link_id: 'abc123' })

            emitSessionChange(posthog, {
                noSessionId: false,
                activityTimeout: false,
                sessionPastMaximumLength: false,
                crossTabAdoption: true,
            })

            expect(posthog.sessionPersistence?.props['link_id']).toBeUndefined()
        })

        it('does not clear session-registered props on initial session creation', async () => {
            const posthog = await createPosthogInstance(uuidv7(), { persistence: 'localStorage' })

            posthog.register_for_session({ link_id: 'abc123' })
            expect(posthog.sessionPersistence?.props['link_id']).toBe('abc123')

            emitSessionChange(posthog, {
                noSessionId: true,
                activityTimeout: false,
                sessionPastMaximumLength: false,
                crossTabAdoption: false,
            })

            expect(posthog.sessionPersistence?.props['link_id']).toBe('abc123')
        })

        it('clears only user-registered keys, not system-managed session storage keys', async () => {
            const posthog = await createPosthogInstance(uuidv7(), { persistence: 'localStorage' })

            posthog.register_for_session({ my_prop: 'user-value' })
            posthog.sessionPersistence?.register({ $referring_domain: 'google.com' })

            emitSessionChange(posthog, {
                noSessionId: false,
                activityTimeout: true,
                sessionPastMaximumLength: false,
                crossTabAdoption: false,
            })

            expect(posthog.sessionPersistence?.props['my_prop']).toBeUndefined()
            expect(posthog.sessionPersistence?.props['$referring_domain']).toBe('google.com')
        })

        it('writes the tracked key list only when a registration changes something', async () => {
            const token = uuidv7()
            const posthog = await createPosthogInstance(token, { persistence: 'localStorage' })
            const keyListStorageKey = `ph_${token}_session_registered_properties`
            const trackedKeys = () => JSON.parse(sessionStorage.getItem(keyListStorageKey) ?? '[]')

            posthog.register_for_session({ link_id: 'abc123' })
            sessionStorage.setItem(keyListStorageKey, '"untouched"')
            posthog.register_for_session({ link_id: 'abc123' })
            expect(sessionStorage.getItem(keyListStorageKey)).toBe('"untouched"')

            // a list removed outside the SDK comes back with the next changed value
            sessionStorage.removeItem(keyListStorageKey)
            posthog.register_for_session({ link_id: 'def456' })
            expect(trackedKeys()).toContain('link_id')

            // a failed write is retried by the next registration, even an unchanged one
            sessionStorage.removeItem(keyListStorageKey)
            const realSet = sessionStore._set
            const quotaExceeded = vi
                .spyOn(sessionStore, '_set')
                .mockImplementation((name, value) => name !== keyListStorageKey && realSet(name, value))
            posthog.register_for_session({ flow: 'signup' })
            quotaExceeded.mockRestore()
            expect(sessionStorage.getItem(keyListStorageKey)).toBeNull()
            posthog.register_for_session({ flow: 'signup' })
            expect(trackedKeys()).toEqual(expect.arrayContaining(['link_id', 'flow']))
        })

        it('removes keys from the tracked set when unregister_for_session is called', async () => {
            const posthog = await createPosthogInstance(uuidv7(), { persistence: 'localStorage' })

            posthog.register_for_session({ link_id: 'abc123', flow: 'signup' })
            posthog.unregister_for_session('flow')
            expect(posthog.sessionPersistence?.props['flow']).toBeUndefined()
            posthog.sessionPersistence!.register({ flow: 'system-managed' })

            emitSessionChange(posthog, {
                noSessionId: false,
                activityTimeout: true,
                sessionPastMaximumLength: false,
                crossTabAdoption: false,
            })

            expect(posthog.sessionPersistence?.props['flow']).toBe('system-managed')
            expect(posthog.sessionPersistence?.props['link_id']).toBeUndefined()
        })
    })

    describe('markUserActivity()', () => {
        const SESSION_TIMEOUT_MS = 30 * 60 * 1000
        let posthog: PostHog
        let addCustomEvent: Mock

        beforeEach(async () => {
            posthog = await createPosthogInstance(uuidv7(), { persistence: 'memory', capture_pageview: false })
            ;(mockedGlobals as any).document.visibilityState = 'visible'
            vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
            addCustomEvent = vi.fn().mockReturnValue(true)
            posthog.sessionRecording = {
                started: true,
                tryAddCustomEvent: addCustomEvent,
                startIfEnabledOrStop: vi.fn(),
                discardHeldDataOnStop: vi.fn(),
                dispose: vi.fn(),
                flushBeforeIdentityReset: vi.fn(),
            } as any
            posthog.sessionManager!.checkAndGetSessionAndWindowId(false)
        })

        afterEach(() => {
            delete (mockedGlobals as any).document.visibilityState
        })

        // the next captured event runs this non-read-only check, which is what rotates a timed-out session
        const sessionIdAtNextEvent = () => posthog.sessionManager!.checkAndGetSessionAndWindowId(false).sessionId

        it('keeps the session from timing out while the user only talks', () => {
            const sessionId = posthog.get_session_id()

            for (let minute = 20; minute <= 120; minute += 20) {
                vi.setSystemTime(new Date('2026-01-01T00:00:00Z').getTime() + minute * 60 * 1000)
                posthog.markUserActivity('voice_turn')
            }
            vi.advanceTimersByTime(SESSION_TIMEOUT_MS - 1000)

            expect(sessionIdAtNextEvent()).toEqual(sessionId)
        })

        it.each([
            ['keeps a label', 'voice_turn', 'voice_turn'],
            ['drops free text, which masking would not cover', 'what is my account balance', undefined],
            ['drops a label longer than 64 characters', 'x'.repeat(65), undefined],
        ])('adds a replay marker and %s', (_, reason, expected) => {
            posthog.markUserActivity(reason)

            expect(addCustomEvent).toHaveBeenCalledWith('$user_activity', { reason: expected })
        })

        it('ignores calls less than a second apart', () => {
            posthog.markUserActivity('first')
            vi.advanceTimersByTime(999)
            posthog.markUserActivity('ignored')
            vi.advanceTimersByTime(1)
            posthog.markUserActivity('third')

            expect(addCustomEvent.mock.calls.map(([, payload]) => payload.reason)).toEqual(['first', 'third'])
        })

        it('keeps accepting calls after the clock moves backwards', () => {
            posthog.markUserActivity('before')
            vi.setSystemTime(new Date('2025-12-31T23:00:00Z'))
            posthog.markUserActivity('after')

            expect(addCustomEvent.mock.calls.map(([, payload]) => payload.reason)).toEqual(['before', 'after'])
        })

        it.each([
            ['on a hidden page', () => ((mockedGlobals as any).document.visibilityState = 'hidden')],
            ['on a prerendering page', () => ((mockedGlobals as any).document.visibilityState = 'prerender')],
            ['while capturing is off', () => posthog.opt_out_capturing()],
            [
                'after another tab rejects consent in cookieless mode',
                () => {
                    posthog.config.cookieless_mode = 'on_reject'
                    posthog.consent.optInOut(false)
                },
            ],
        ])('does nothing %s', (_, arrange) => {
            arrange()
            const sessionId = posthog.get_session_id()

            vi.advanceTimersByTime(SESSION_TIMEOUT_MS - 1000)
            posthog.markUserActivity('voice_turn')
            vi.advanceTimersByTime(SESSION_TIMEOUT_MS - 1000)

            expect(addCustomEvent).not.toHaveBeenCalled()
            expect(sessionIdAtNextEvent()).not.toEqual(sessionId)
        })
    })
})
