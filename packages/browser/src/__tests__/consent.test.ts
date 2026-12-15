import type { Mock as VitestMock } from 'vitest'
import { clearLoggerMocks } from './helpers/mock-logger'

import { PostHog } from '../posthog-core'
import { defaultPostHog, requirePostHogInstance } from './helpers/posthog-instance'
import { uuidv7 } from '@posthog/browser-common/utils/uuidv7'

import { isNull } from '@posthog/core'
import { document, navigator } from '@posthog/browser-common/utils/globals'
import { assignableWindow } from '../utils/globals'
import { PostHogConfig } from '../types'
import { cookieStore, localStore, memoryStore } from '../storage'

const DEFAULT_PERSISTENCE_PREFIX = `__ph_opt_in_out_`
const CUSTOM_PERSISTENCE_PREFIX = `𝓶𝓶𝓶𝓬𝓸𝓸𝓴𝓲𝓮𝓼`

function deleteAllCookies() {
    const cookies = document!.cookie.split(';')

    for (let i = 0; i < cookies.length; i++) {
        const cookie = cookies[i]
        const eqPos = cookie.indexOf('=')
        const name = eqPos > -1 ? cookie.substr(0, eqPos) : cookie
        document!.cookie = name + '=;expires=Thu, 01 Jan 1970 00:00:00 GMT'
    }
}

describe('consentManager', () => {
    const createPostHog = async (config: Partial<PostHogConfig> = {}) => {
        const posthog = await new Promise<PostHog>((resolve) =>
            defaultPostHog().init(
                'testtoken',
                { ...config, loaded: (posthog) => resolve(requirePostHogInstance(posthog)) },
                uuidv7()
            )!
        )
        return posthog
    }

    let posthog: PostHog

    beforeEach(async () => {
        posthog = await createPostHog()
        posthog.reset()
        clearLoggerMocks()

        // we don't want unexpected console errors/warnings to fail these tests
        console.error = vi.fn()
        console.warn = vi.fn()
    })

    afterEach(() => {
        document!.getElementsByTagName('html')[0].innerHTML = ''
        assignableWindow.localStorage.clear()
        deleteAllCookies()
    })

    it('should start default opted in', () => {
        expect(posthog.has_opted_in_capturing()).toBe(true)
        expect(posthog.has_opted_out_capturing()).toBe(false)
        expect(posthog.get_explicit_consent_status()).toBe('pending')

        expect(posthog.persistence?._disabled).toBe(false)
        expect(posthog.sessionPersistence?._disabled).toBe(false)
    })

    it('should start default opted out if setting given', async () => {
        posthog = await createPostHog({ opt_out_capturing_by_default: true })
        expect(posthog.has_opted_in_capturing()).toBe(false)
        expect(posthog.has_opted_out_capturing()).toBe(true)
        expect(posthog.get_explicit_consent_status()).toBe('pending')

        expect(posthog.persistence?._disabled).toBe(false)
        expect(posthog.sessionPersistence?._disabled).toBe(false)
    })

    it('should start default opted out if setting given and disable storage', async () => {
        posthog = await createPostHog({ opt_out_capturing_by_default: true, opt_out_persistence_by_default: true })
        expect(posthog.has_opted_in_capturing()).toBe(false)
        expect(posthog.has_opted_out_capturing()).toBe(true)
        expect(posthog.get_explicit_consent_status()).toBe('pending')

        expect(posthog.persistence?._disabled).toBe(true)
        expect(posthog.sessionPersistence?._disabled).toBe(true)
    })

    it('should enable or disable persistence when changing opt out status', async () => {
        posthog = await createPostHog({ opt_out_capturing_by_default: true, opt_out_persistence_by_default: true })
        expect(posthog.has_opted_in_capturing()).toBe(false)
        expect(posthog.persistence?._disabled).toBe(true)
        expect(posthog.get_explicit_consent_status()).toBe('pending')

        posthog.opt_in_capturing()
        expect(posthog.has_opted_in_capturing()).toBe(true)
        expect(posthog.persistence?._disabled).toBe(false)
        expect(posthog.get_explicit_consent_status()).toBe('granted')

        posthog.opt_out_capturing()
        expect(posthog.has_opted_in_capturing()).toBe(false)
        expect(posthog.persistence?._disabled).toBe(true)
        expect(posthog.get_explicit_consent_status()).toBe('denied')
    })

    describe('opt out event', () => {
        let beforeSendMock = vi.fn().mockImplementation((...args) => args)
        beforeEach(async () => {
            beforeSendMock = vi.fn().mockImplementation((e) => e)
            posthog = await createPostHog({ opt_out_capturing_by_default: true, before_send: beforeSendMock })
        })

        it('should send opt in event if not disabled', () => {
            posthog.opt_in_capturing()
            expect(beforeSendMock).toHaveBeenCalledWith(expect.objectContaining({ event: '$opt_in' }))
        })

        it('should send opt in event with overrides', () => {
            posthog.opt_in_capturing({
                captureEventName: 'override-opt-in',
                captureProperties: {
                    foo: 'bar',
                },
            })
            expect(beforeSendMock).toHaveBeenCalledWith(
                expect.objectContaining({
                    event: 'override-opt-in',
                    properties: expect.objectContaining({
                        foo: 'bar',
                    }),
                })
            )
        })

        it('should not send opt in event if false', () => {
            posthog.opt_in_capturing({ captureEventName: false })
            expect(beforeSendMock).toHaveBeenCalledTimes(1)
            expect(beforeSendMock).not.toHaveBeenCalledWith(expect.objectContaining({ event: '$opt_in' }))
            expect(beforeSendMock).lastCalledWith(expect.objectContaining({ event: '$pageview' }))
        })

        it('should not send opt in event if false', () => {
            posthog.opt_in_capturing({ captureEventName: false })
            expect(beforeSendMock).toHaveBeenCalledTimes(1)
            expect(beforeSendMock).not.toHaveBeenCalledWith(expect.objectContaining({ event: '$opt_in' }))
            expect(beforeSendMock).lastCalledWith(expect.objectContaining({ event: '$pageview' }))
        })

        it('should not send $pageview on opt in if capturing is disabled', async () => {
            posthog = await createPostHog({
                opt_out_capturing_by_default: true,
                before_send: beforeSendMock,
                capture_pageview: false,
            })
            posthog.opt_in_capturing({ captureEventName: false })
            expect(beforeSendMock).toHaveBeenCalledTimes(0)
        })

        it('should not send $pageview on opt in if is has already been captured', async () => {
            posthog = await createPostHog({
                before_send: beforeSendMock,
            })
            // Wait for the initial $pageview to be captured
            await new Promise((r) => setTimeout(r, 10))
            expect(beforeSendMock).toHaveBeenCalledTimes(1)
            expect(beforeSendMock).lastCalledWith(expect.objectContaining({ event: '$pageview' }))
            posthog.opt_in_capturing()
            expect(beforeSendMock).toHaveBeenCalledTimes(2)
            expect(beforeSendMock).toHaveBeenCalledWith(expect.objectContaining({ event: '$opt_in' }))
        })

        it('should send $pageview on opt in if is has not been captured', async () => {
            // Some other tests might call setTimeout after they've passed, so creating a new instance here.
            const beforeSendMock = vi.fn().mockImplementation((e) => e)
            const posthog = await createPostHog({ before_send: beforeSendMock })

            posthog.opt_in_capturing()
            expect(beforeSendMock).toHaveBeenCalledTimes(2)
            expect(beforeSendMock).toHaveBeenCalledWith(expect.objectContaining({ event: '$opt_in' }))
            expect(beforeSendMock).lastCalledWith(expect.objectContaining({ event: '$pageview' }))
            // Wait for the $pageview timeout to be called
            await new Promise((r) => setTimeout(r, 10))
            expect(beforeSendMock).toHaveBeenCalledTimes(2)
        })

        it('should not send $pageview on subsequent opt in', async () => {
            // Some other tests might call setTimeout after they've passed, so creating a new instance here.
            const beforeSendMock = vi.fn().mockImplementation((e) => e)
            const posthog = await createPostHog({ before_send: beforeSendMock })

            posthog.opt_in_capturing()
            expect(beforeSendMock).toHaveBeenCalledTimes(2)
            expect(beforeSendMock).toHaveBeenCalledWith(expect.objectContaining({ event: '$opt_in' }))
            expect(beforeSendMock).lastCalledWith(expect.objectContaining({ event: '$pageview' }))
            // Wait for the $pageview timeout to be called
            await new Promise((r) => setTimeout(r, 10))
            posthog.opt_in_capturing()
            // consent was already granted, so neither $opt_in nor $pageview is captured again
            expect(beforeSendMock).toHaveBeenCalledTimes(2)
        })

        const optInEvents = () => beforeSendMock.mock.calls.filter(([e]) => e.event === '$opt_in')

        it('should send opt in event once when called again after consent was granted', () => {
            posthog.opt_in_capturing()
            posthog.opt_in_capturing()
            posthog.opt_in_capturing({ captureEventName: 'override-opt-in' })
            expect(optInEvents()).toHaveLength(1)
            expect(beforeSendMock).not.toHaveBeenCalledWith(expect.objectContaining({ event: 'override-opt-in' }))
        })

        it('should not send opt in event on a later page load that re-applies stored consent', async () => {
            posthog.opt_in_capturing()
            expect(optInEvents()).toHaveLength(1)

            // a new instance with the same token reads the stored consent, like the next page load
            beforeSendMock.mockClear()
            posthog = await createPostHog({ opt_out_capturing_by_default: true, before_send: beforeSendMock })
            expect(posthog.get_explicit_consent_status()).toBe('granted')
            posthog.opt_in_capturing()
            expect(optInEvents()).toHaveLength(0)
        })

        it('should send opt in event again after opting out and back in', () => {
            posthog.opt_in_capturing()
            posthog.opt_out_capturing()
            posthog.opt_in_capturing()
            expect(optInEvents()).toHaveLength(2)
        })

        it('should send opt in event again after reset clears consent', () => {
            posthog.opt_in_capturing()
            posthog.reset()
            posthog.opt_in_capturing()
            expect(optInEvents()).toHaveLength(2)
        })
    })

    describe('feature flag exposures before consent', () => {
        const optIn = (ph: PostHog) => ph.opt_in_capturing({ captureEventName: false })
        // Consent written by another tab or a consent manager sharing the consent cookie
        const writeConsentStorage = (ph: PostHog) => ph.consent.optInOut(true)
        const readFlag = (ph: PostHog) => ph.getFeatureFlag('beta-ui')
        const readFlagWithoutEvent = (ph: PostHog) => ph.getFeatureFlag('beta-ui', { send_event: false })
        const noop = () => {}

        it.each([
            ['opt_in_capturing()', readFlag, optIn, readFlag, [true]],
            ['consent storage', readFlag, writeConsentStorage, readFlag, [true]],
            // The React hooks read a flag on mount and only again when flags change
            ['opt_in_capturing() without a second read', readFlag, optIn, noop, [true]],
            [
                'consent storage and a later event',
                readFlag,
                writeConsentStorage,
                (ph: PostHog) => ph.capture('clicked'),
                [true],
            ],
            [
                'opt_in_capturing() after a read without send_event, which sends nothing',
                readFlagWithoutEvent,
                optIn,
                noop,
                [],
            ],
            [
                'consent storage and identify() as another user, which sends nothing',
                readFlag,
                writeConsentStorage,
                (ph: PostHog) => ph.identify('other-user'),
                [],
            ],
        ])(
            'sends $feature_flag_called for a flag read before consent as expected: %s',
            async (_, readBeforeConsent, grantConsent, afterConsent, expectedResponses) => {
                const beforeSendMock = vi.fn().mockImplementation((e) => e)
                posthog = await createPostHog({
                    opt_out_capturing_by_default: true,
                    capture_pageview: false,
                    bootstrap: { featureFlags: { 'beta-ui': true } },
                    before_send: beforeSendMock,
                })

                readBeforeConsent(posthog)
                grantConsent(posthog)
                afterConsent(posthog)

                const flagCalledEvents = beforeSendMock.mock.calls.filter(([e]) => e.event === '$feature_flag_called')
                expect(flagCalledEvents.map(([e]) => e.properties.$feature_flag_response)).toEqual(expectedResponses)
            }
        )

        it.each([
            ['the same identity', false, ['control']],
            ['an identity a sibling subdomain wrote to the shared cookie, which sends nothing', true, []],
        ])(
            'sends $feature_flag_called on opt_in_capturing() without an event under %s',
            async (_, siblingChangesIdentity, expectedResponses) => {
                const beforeSendMock = vi.fn().mockImplementation((e) => e)
                posthog = await createPostHog({
                    persistence: 'localStorage+cookie',
                    persistence_name: 'deferred-reader',
                    cookieWinsOnConflict: true,
                    secure_cookie: false,
                    opt_out_capturing_by_default: true,
                    disable_session_recording: true,
                    capture_pageview: false,
                    bootstrap: { distinctID: 'reader', isIdentifiedID: true, featureFlags: { 'beta-ui': 'control' } },
                    before_send: beforeSendMock,
                })

                posthog.getFeatureFlag('beta-ui')
                if (siblingChangesIdentity) {
                    const cookieName = 'ph_deferred-reader'
                    cookieStore._set(
                        cookieName,
                        { ...cookieStore._parse(cookieName), distinct_id: 'other', $user_state: 'identified' },
                        365,
                        true,
                        false
                    )
                }
                posthog.opt_in_capturing({ captureEventName: false })

                const flagCalledEvents = beforeSendMock.mock.calls.filter(([e]) => e.event === '$feature_flag_called')
                expect(flagCalledEvents.map(([e]) => e.properties.$feature_flag_response)).toEqual(expectedResponses)
            }
        )

        it('sends $feature_flag_called for a flag an older SDK version marked as reported before consent', async () => {
            const beforeSendMock = vi.fn().mockImplementation((e) => e)
            posthog = await createPostHog({
                opt_out_capturing_by_default: true,
                capture_pageview: false,
                bootstrap: { featureFlags: { 'beta-ui': true } },
                before_send: beforeSendMock,
            })
            posthog.persistence!.register({ $flag_call_reported: { 'beta-ui': ['true'] } })

            posthog.getFeatureFlag('beta-ui')
            posthog.opt_in_capturing({ captureEventName: false })
            posthog.getFeatureFlag('beta-ui')

            const flagCalledEvents = beforeSendMock.mock.calls.filter(([e]) => e.event === '$feature_flag_called')
            expect(flagCalledEvents).toHaveLength(1)
        })
    })

    describe('reset() and consent', () => {
        it('warns when a caller directly resets after opting in and capturing changes from on to off', async () => {
            const beforeSendMock = vi.fn().mockImplementation((e) => e)
            posthog = await createPostHog({ opt_out_capturing_by_default: true, before_send: beforeSendMock })

            posthog.opt_in_capturing({ captureEventName: false })
            expect(posthog.has_opted_in_capturing()).toBe(true)

            // reset() clears the stored consent, so consent falls back to the opt-out default and
            // subsequent events are dropped. That's easy to get wrong, so it must warn loudly.
            posthog.reset()

            expect(posthog.has_opted_in_capturing()).toBe(false)
            expect(posthog.get_explicit_consent_status()).toBe('pending')
            expect(console.warn).toHaveBeenCalledWith(
                '[PostHog.js]',
                expect.stringContaining('reset() cleared the stored consent')
            )

            beforeSendMock.mockClear()
            posthog.capture('after-reset')
            expect(beforeSendMock).not.toHaveBeenCalled()
        })

        it.each([
            ['opt out to opt in', false, true, 'granted'],
            ['opt in to opt out', true, false, 'denied'],
        ] as const)(
            'does not warn during an SDK-owned on_reject transition from %s',
            async (_description, startsOptedIn, endsOptedIn, expectedConsentStatus) => {
                posthog = await createPostHog({ cookieless_mode: 'on_reject' })
                if (startsOptedIn) {
                    posthog.opt_in_capturing({ captureEventName: false })
                } else {
                    posthog.opt_out_capturing()
                }
                ;(console.warn as VitestMock).mockClear()

                if (endsOptedIn) {
                    posthog.opt_in_capturing({ captureEventName: false })
                } else {
                    posthog.opt_out_capturing()
                }

                expect(posthog.get_explicit_consent_status()).toBe(expectedConsentStatus)
                expect(posthog.is_capturing()).toBe(true)
                expect(console.warn).not.toHaveBeenCalledWith(
                    '[PostHog.js]',
                    expect.stringContaining('reset() cleared the stored consent')
                )
            }
        )

        it('keeps capturing when reset() is called before opting in', async () => {
            const beforeSendMock = vi.fn().mockImplementation((e) => e)
            posthog = await createPostHog({ opt_out_capturing_by_default: true, before_send: beforeSendMock })

            posthog.reset()
            posthog.opt_in_capturing({ captureEventName: false })

            expect(posthog.has_opted_in_capturing()).toBe(true)
            expect(console.warn).not.toHaveBeenCalledWith(
                '[PostHog.js]',
                expect.stringContaining('reset() cleared the stored consent')
            )

            beforeSendMock.mockClear()
            posthog.capture('after-opt-in')
            expect(beforeSendMock).toHaveBeenCalledWith(expect.objectContaining({ event: 'after-opt-in' }))
        })

        it('does not warn when capturing is opted in by default', async () => {
            posthog = await createPostHog()

            posthog.opt_in_capturing({ captureEventName: false })
            posthog.reset()

            expect(posthog.has_opted_in_capturing()).toBe(true)
            expect(console.warn).not.toHaveBeenCalledWith(
                '[PostHog.js]',
                expect.stringContaining('reset() cleared the stored consent')
            )
        })

        it.each(['always', 'on_reject'] as const)('does not warn in cookieless %s mode', async (cookieless_mode) => {
            posthog = await createPostHog({ cookieless_mode, opt_out_capturing_by_default: true })
            posthog.opt_in_capturing({ captureEventName: false })
            ;(console.warn as VitestMock).mockClear()

            posthog.reset()

            expect(posthog.is_capturing()).toBe(true)
            expect(console.warn).not.toHaveBeenCalledWith(
                '[PostHog.js]',
                expect.stringContaining('reset() cleared the stored consent')
            )
        })
    })

    describe('with do not track setting', () => {
        beforeEach(() => {
            ;(navigator as any).doNotTrack = '1'
        })

        afterEach(() => {
            ;(navigator as any).doNotTrack = undefined
        })

        it('should respect it if explicitly set', async () => {
            posthog = await createPostHog({ respect_dnt: true })
            expect(posthog.has_opted_in_capturing()).toBe(false)
        })

        it('should not respect it if not explicitly set', () => {
            expect(posthog.has_opted_in_capturing()).toBe(true)
        })
    })

    describe('with global privacy control setting', () => {
        beforeEach(() => {
            ;(navigator as any).globalPrivacyControl = true
        })

        afterEach(() => {
            ;(navigator as any).globalPrivacyControl = undefined
        })

        it('should respect it if respect_dnt is explicitly set', async () => {
            posthog = await createPostHog({ respect_dnt: true })
            expect(posthog.has_opted_in_capturing()).toBe(false)
            expect(posthog.get_explicit_consent_status()).toBe('denied')
        })

        it('should not respect it if respect_dnt is not explicitly set', () => {
            expect(posthog.has_opted_in_capturing()).toBe(true)
        })

        it('should not treat globalPrivacyControl false as opted out', async () => {
            ;(navigator as any).globalPrivacyControl = false
            posthog = await createPostHog({ respect_dnt: true })
            expect(posthog.has_opted_in_capturing()).toBe(true)
        })
    })

    describe.each([`cookie`, `localStorage`] as PostHogConfig['opt_out_capturing_persistence_type'][])(
        `%s`,
        (persistenceType) => {
            function assertPersistenceValue(
                value: string | number | null,
                persistencePrefix = DEFAULT_PERSISTENCE_PREFIX
            ) {
                const token = posthog.config.token
                const expected = persistencePrefix + token
                if (persistenceType === `cookie`) {
                    if (isNull(value)) {
                        expect(document!.cookie).not.toContain(expected + `=`)
                    } else {
                        expect(document!.cookie).toContain(expected + `=${value}`)
                    }
                } else {
                    if (isNull(value)) {
                        expect(assignableWindow.localStorage.getItem(expected)).toBeNull()
                    } else {
                        expect(assignableWindow.localStorage.getItem(expected)).toBe(`${value}`)
                    }
                }
            }

            beforeEach(async () => {
                posthog = await createPostHog({
                    opt_out_capturing_persistence_type: persistenceType,
                    persistence: persistenceType,
                })
            })

            describe(`common consent functions`, () => {
                it(`should set a persistent value marking the user as opted-in for a given token`, () => {
                    posthog.opt_in_capturing()
                    assertPersistenceValue(1)
                })

                it(`should set a persistent value marking the user as opted-out for a given token`, () => {
                    posthog.opt_out_capturing()
                    assertPersistenceValue(0)
                })

                it(`should capture an event recording the opt-in action`, () => {
                    const beforeSendMock = vi.fn()
                    posthog.on('eventCaptured', beforeSendMock)

                    posthog.opt_in_capturing()
                    expect(beforeSendMock).toHaveBeenCalledWith(expect.objectContaining({ event: '$opt_in' }))

                    // opt out first, otherwise the second opt in is a repeat and captures nothing
                    posthog.opt_out_capturing()
                    beforeSendMock.mockClear()
                    const captureEventName = `єνєηт`
                    const captureProperties = { '𝖕𝖗𝖔𝖕𝖊𝖗𝖙𝖞': `𝓿𝓪𝓵𝓾𝓮` }

                    posthog.opt_in_capturing({ captureEventName, captureProperties })
                    expect(beforeSendMock).toHaveBeenCalledWith(
                        expect.objectContaining({
                            event: captureEventName,
                            properties: expect.objectContaining(captureProperties),
                        })
                    )
                })

                it(`should allow use of a custom "persistence prefix" string (with correct default behavior)`, async () => {
                    posthog = await createPostHog({
                        opt_out_capturing_persistence_type: persistenceType,
                        opt_out_capturing_cookie_prefix: CUSTOM_PERSISTENCE_PREFIX,
                    })
                    posthog.opt_out_capturing()
                    posthog.opt_in_capturing()

                    assertPersistenceValue(null)
                    assertPersistenceValue(1, CUSTOM_PERSISTENCE_PREFIX)

                    posthog.opt_out_capturing()

                    assertPersistenceValue(null)
                    assertPersistenceValue(0, CUSTOM_PERSISTENCE_PREFIX)
                })

                it(`should clear the persisted value`, () => {
                    posthog.opt_in_capturing()
                    assertPersistenceValue(1)
                    posthog.reset()
                    assertPersistenceValue(null)
                })

                describe(`the time of the last opt-out`, () => {
                    const storedOptedOutAt = (): string | null => {
                        const key = DEFAULT_PERSISTENCE_PREFIX + posthog.config.token + '_out_at'
                        if (persistenceType === `cookie`) {
                            return document!.cookie.match(new RegExp(`${key}=([^;]*)`))?.[1] ?? null
                        }
                        return assignableWindow.localStorage.getItem(key)
                    }

                    it(`is stored next to the consent value on an opt-out, and not on an opt-in`, () => {
                        posthog.opt_in_capturing()
                        expect(storedOptedOutAt()).toBeNull()
                        expect(posthog.consent.optedOutAt()).toBeUndefined()

                        const before = Date.now()
                        posthog.opt_out_capturing()

                        expect(Number(storedOptedOutAt())).toBeGreaterThanOrEqual(before)
                        expect(posthog.consent.optedOutAt()).toBe(Number(storedOptedOutAt()))
                    })

                    it.each([
                        ['opt_in_capturing()', () => posthog.opt_in_capturing()],
                        ['clear_opt_in_out_capturing()', () => posthog.clear_opt_in_out_capturing()],
                    ])(`stays when %s follows the opt-out`, (_name, giveConsentBack) => {
                        posthog.opt_out_capturing()
                        const optedOutAt = posthog.consent.optedOutAt()

                        giveConsentBack()

                        expect(posthog.has_opted_out_capturing()).toBe(false)
                        expect(optedOutAt).toBeGreaterThan(0)
                        expect(posthog.consent.optedOutAt()).toBe(optedOutAt)
                    })

                    it(`is not stored, and nothing throws, when the consent value cannot be stored`, () => {
                        const refuse = () => {
                            throw new Error('storage is not available')
                        }
                        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(refuse)
                        vi.spyOn(document!, 'cookie', 'set').mockImplementation(refuse)

                        expect(() => posthog.opt_out_capturing()).not.toThrow()

                        vi.restoreAllMocks()
                        expect(storedOptedOutAt()).toBeNull()
                    })
                })
            })
        }
    )

    describe('consent storage cache invalidation', () => {
        it('should write consent to cookie when opt_out_capturing_persistence_type is cookie, even if consent was accessed before init', async () => {
            // Simulate the bug: the primary instance's consent._storage is accessed
            // before init() is called (this happens in bundled apps where _dom_loaded()
            // fires during module load, before the user calls posthog.init()).
            const ph = new PostHog()

            // At this point, ph.config = defaultConfig() which has
            // opt_out_capturing_persistence_type: 'localStorage'.
            // Trigger consent._storage initialization with the default config,
            // simulating what _dom_loaded() -> is_capturing() does.
            ph.consent.isOptedOut()

            // Now init on the SAME instance (no name = primary instance),
            // which is what users do: posthog.init(token, config)
            const token = uuidv7()
            await new Promise<void>((resolve) =>
                ph.init(token, {
                    opt_out_capturing_persistence_type: 'cookie',
                    request_batching: false,
                    api_host: 'http://localhost',
                    loaded: () => resolve(),
                })
            )

            ph.opt_out_capturing()

            const consentKey = DEFAULT_PERSISTENCE_PREFIX + token
            // Consent should be in the cookie, not just in localStorage
            expect(document!.cookie).toContain(consentKey + '=0')
        })
    })
})

describe('consent storage when no browser storage is available', () => {
    afterEach(() => {
        vi.restoreAllMocks()
    })

    // A Figma plugin loads its UI from a `data:` URL, where Chrome disables both
    // localStorage and cookies. Consent used to pick one of them unconditionally, so
    // every capture logged a SecurityError and the opt-out state was never readable.
    it.each(['localStorage', 'cookie'] as const)(
        'keeps opt-out working in memory when %s is unusable',
        async (persistenceType) => {
            vi.spyOn(localStore, '_is_supported').mockReturnValue(false)
            vi.spyOn(cookieStore, '_is_supported').mockReturnValue(false)
            const memorySet = vi.spyOn(memoryStore, '_set')

            const posthog = await new Promise<PostHog>((resolve) =>
                defaultPostHog().init(
                    'testtoken',
                    {
                        opt_out_capturing_persistence_type: persistenceType,
                        loaded: (posthog) => resolve(requirePostHogInstance(posthog)),
                    },
                    uuidv7()
                )!
            )

            posthog.opt_out_capturing()

            expect(memorySet).toHaveBeenCalled()
            expect(posthog.has_opted_out_capturing()).toBe(true)
        }
    )
})
