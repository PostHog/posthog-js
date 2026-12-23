import { uuidv7 } from '@posthog/browser-common/utils/uuidv7'
import * as eventUtils from '@posthog/browser-common/utils/event-utils'
import { defaultPostHog } from './helpers/posthog-instance'
import { INITIAL_PERSON_INFO, PERSISTENCE_FACEBOOK_BROWSER_ID, PERSISTENCE_FACEBOOK_CLICK_ID } from '../constants'
import { PostHogPersistence } from '../posthog-persistence'
import { cookieStore, resetLocalStorageSupported, sessionStore, withRawCookieCache } from '../storage'
import type { CaptureResult, PostHogConfig } from '../types'

// capture() runs inside click handlers, so its work adds directly to Interaction to Next Paint.
// Parsing the whole persistence entry on each capture made INP regress (#5428).
// These tests count the work instead of timing it, so a slow CI runner cannot make them flaky.

const ACTIVE_FEATURE_FLAGS = Array.from({ length: 500 }, (_, index) => `feature-flag-number-${index}`)

const persistenceEntryParses = (parseSpy: { mock: { calls: unknown[][] } }) =>
    parseSpy.mock.calls.filter(([text]) => typeof text === 'string' && text.includes(ACTIVE_FEATURE_FLAGS[0]))

const setupWithManyFlags = (config: Partial<PostHogConfig>) => {
    const token = uuidv7()
    const posthog = defaultPostHog().init(token, config, token)!
    posthog.persistence!.register({ $active_feature_flags: ACTIVE_FEATURE_FLAGS })
    posthog.capture('warm up')
    return { posthog, storageKey: `ph_${token}_posthog` }
}

const readEntry = (storageKey: string) => JSON.parse(localStorage.getItem(storageKey)!)

// jsdom does not fire `storage` into the window that wrote, so a sibling tab is simulated by
// writing localStorage and then dispatching the event the browser would deliver to this tab.
const siblingWrites = (storageKey: string, patch: (entry: Record<string, unknown>) => void): string => {
    const entry = readEntry(storageKey)
    patch(entry)
    const newValue = JSON.stringify(entry)
    localStorage.setItem(storageKey, newValue)
    return newValue
}

const siblingStorageEventArrives = (storageKey: string, newValue: string) =>
    window.dispatchEvent(new StorageEvent('storage', { key: storageKey, newValue, storageArea: localStorage }))

const siblingWritesAndEventArrives = (storageKey: string, patch: (entry: Record<string, unknown>) => void) =>
    siblingStorageEventArrives(storageKey, siblingWrites(storageKey, patch))

const siblingSubdomainWritesCookie = (storageKey: string, patch: (cookie: Record<string, unknown>) => void) => {
    const cookieText = decodeURIComponent(
        document.cookie
            .split('; ')
            .find((entry) => entry.startsWith(`${storageKey}=`))!
            .split('=')[1]
    )
    const cookie = JSON.parse(cookieText)
    patch(cookie)
    document.cookie = `${storageKey}=${encodeURIComponent(JSON.stringify(cookie))}; path=/`
}

const META_RATE_LIMITING = { events_per_second: 1000, events_burst_limit: 1000 }

// Holds each capture request until the test answers it, so delivery can be confirmed late.
const setupMetaCapture = (config: Partial<PostHogConfig>, token: string = uuidv7(), name: string = token) => {
    const events: CaptureResult[] = []
    const posthog = defaultPostHog().init(
        token,
        {
            person_profiles: 'always',
            request_batching: false,
            rate_limiting: META_RATE_LIMITING,
            before_send: (event) => {
                if (event) {
                    events.push(event)
                }
                return event
            },
            ...config,
        },
        name
    )!
    const pendingResponses: (() => void)[] = []
    vi.spyOn(posthog, '_send_retriable_request').mockImplementation((options) => {
        pendingResponses.push(() => options.callback?.({ statusCode: 200 }))
    })
    const lastEvent = () => events[events.length - 1]
    return { posthog, events, lastEvent, pendingResponses, storageKey: `ph_${token}_posthog` }
}

const captureFromAd = (client: ReturnType<typeof setupMetaCapture>, click: string) => {
    const originalUrl = window.location.href
    window.history.replaceState(null, '', `/?fbclid=${click}`)
    try {
        client.posthog.capture('landed from an ad')
    } finally {
        window.history.replaceState(null, '', originalUrl)
    }
    return client.lastEvent().$set?.$fbc
}

describe('capture() hot path', () => {
    afterEach(() => {
        vi.restoreAllMocks()
        localStorage.clear()
        sessionStorage.clear()
    })

    it.each<[PostHogConfig['persistence'], boolean, boolean]>([
        ['localStorage+cookie', false, false],
        ['localStorage+cookie', true, false],
        ['localStorage+cookie', false, true],
        ['localStorage+cookie', true, true],
        ['localStorage', false, false],
        ['localStorage', false, true],
        ['sessionStorage', false, false],
        ['sessionStorage', false, true],
        ['memory', false, false],
        ['memory', false, true],
    ])(
        'does not parse the persistence entry (persistence: %s, cookieWinsOnConflict: %s, stored $fbc: %s)',
        (persistence, cookieWinsOnConflict, hasStoredFbc) => {
            const { posthog } = setupWithManyFlags({ persistence, cookieWinsOnConflict })
            if (hasStoredFbc) {
                posthog.persistence!.register({
                    [PERSISTENCE_FACEBOOK_CLICK_ID]: { value: 'fb.1.1700000000000.click', delivered: true },
                })
            }

            const parseSpy = vi.spyOn(JSON, 'parse')
            for (let i = 0; i < 5; i++) {
                posthog.capture('$autocapture')
            }

            expect(persistenceEntryParses(parseSpy)).toHaveLength(0)
        }
    )

    it.each<PostHogConfig['persistence']>(['localStorage', 'localStorage+cookie'])(
        'adopts the Meta identifiers another tab wrote after the storage event, then stops parsing (persistence: %s)',
        (persistence) => {
            const { posthog, storageKey } = setupWithManyFlags({ persistence })
            const fbc = { value: 'fb.1.1700000000000.sibling', delivered: true }
            const fbp = { value: 'fb.1.1700000000000.1234567890', delivered: false }

            const newValue = siblingWrites(storageKey, (entry) => {
                entry[PERSISTENCE_FACEBOOK_CLICK_ID] = fbc
                entry[PERSISTENCE_FACEBOOK_BROWSER_ID] = fbp
            })
            const parseSpy = vi.spyOn(JSON, 'parse')
            siblingStorageEventArrives(storageKey, newValue)
            expect(persistenceEntryParses(parseSpy)).toHaveLength(1)

            expect(posthog.persistence!.props[PERSISTENCE_FACEBOOK_CLICK_ID]).toEqual(fbc)
            expect(posthog.persistence!.props[PERSISTENCE_FACEBOOK_BROWSER_ID]).toEqual(fbp)

            parseSpy.mockClear()
            posthog.capture('$autocapture')
            posthog.capture('$autocapture')
            expect(persistenceEntryParses(parseSpy)).toHaveLength(0)
        }
    )

    it('adopts the $fbc that another tab wrote while a refresh was parsing', () => {
        const { posthog, storageKey } = setupWithManyFlags({ persistence: 'localStorage' })
        const persistence = posthog.persistence!
        const writeSiblingFbc = (value: string) => {
            const siblingEntry = JSON.parse(localStorage.getItem(storageKey)!)
            siblingEntry[PERSISTENCE_FACEBOOK_CLICK_ID] = { value, delivered: true }
            localStorage.setItem(storageKey, JSON.stringify(siblingEntry))
        }
        writeSiblingFbc('fb.1.1700000000000.first')
        const refreshKeys = persistence['_refreshKeys'].bind(persistence)
        vi.spyOn(persistence as any, '_refreshKeys').mockImplementationOnce((keys) => {
            refreshKeys(keys as string[])
            writeSiblingFbc('fb.1.1700000000000.during-parse')
        })

        persistence.refreshMetaIdentifiers()
        persistence.refreshMetaIdentifiers()

        expect(persistence.props[PERSISTENCE_FACEBOOK_CLICK_ID]).toEqual({
            value: 'fb.1.1700000000000.during-parse',
            delivered: true,
        })
    })

    it('drops a Meta identifier another tab removed', () => {
        const { posthog, storageKey } = setupWithManyFlags({ persistence: 'localStorage' })
        posthog.persistence!.register({
            [PERSISTENCE_FACEBOOK_CLICK_ID]: { value: 'fb.1.1700000000000.local', delivered: true },
        })

        siblingWritesAndEventArrives(storageKey, (entry) => {
            delete entry[PERSISTENCE_FACEBOOK_CLICK_ID]
        })

        expect(posthog.persistence!.props).not.toHaveProperty(PERSISTENCE_FACEBOOK_CLICK_ID)
    })

    it('does not overwrite a sibling write that landed between our last write and our next write', () => {
        const { posthog, storageKey } = setupWithManyFlags({ persistence: 'localStorage' })
        const fbc = { value: 'fb.1.1700000000000.sibling', delivered: true }

        // The sibling's storage event has not been delivered to this tab yet.
        siblingWrites(storageKey, (entry) => (entry[PERSISTENCE_FACEBOOK_CLICK_ID] = fbc))
        expect(posthog.persistence!.props).not.toHaveProperty(PERSISTENCE_FACEBOOK_CLICK_ID)

        posthog.persistence!.register({ unrelated: 'change' })

        expect(posthog.persistence!.props[PERSISTENCE_FACEBOOK_CLICK_ID]).toEqual(fbc)
        expect(readEntry(storageKey)[PERSISTENCE_FACEBOOK_CLICK_ID]).toEqual(fbc)
        expect(readEntry(storageKey).unrelated).toEqual('change')
    })

    it('keeps an unflushed local Meta identifier change over a sibling write', () => {
        const { posthog, storageKey } = setupWithManyFlags({
            persistence: 'localStorage',
            persistence_save_debounce_ms: 250,
        })
        const persistence = posthog.persistence!
        persistence.flush()
        const local = { value: 'fb.1.1700000000000.local', delivered: false }
        const sibling = { value: 'fb.1.1700000000000.sibling', delivered: true }

        persistence.register({ [PERSISTENCE_FACEBOOK_CLICK_ID]: local })
        expect(readEntry(storageKey)).not.toHaveProperty(PERSISTENCE_FACEBOOK_CLICK_ID)

        siblingWritesAndEventArrives(storageKey, (entry) => (entry[PERSISTENCE_FACEBOOK_CLICK_ID] = sibling))
        expect(persistence.props[PERSISTENCE_FACEBOOK_CLICK_ID]).toEqual(local)

        persistence.flush()
        expect(readEntry(storageKey)[PERSISTENCE_FACEBOOK_CLICK_ID]).toEqual(local)

        // Once flushed, the pending guard is gone and a later sibling write is adopted again.
        siblingWritesAndEventArrives(storageKey, (entry) => (entry[PERSISTENCE_FACEBOOK_CLICK_ID] = sibling))
        expect(persistence.props[PERSISTENCE_FACEBOOK_CLICK_ID]).toEqual(sibling)
    })

    it('fills a Meta identifier from the shared cookie a sibling subdomain wrote, without parsing the entry', () => {
        const { posthog, storageKey } = setupWithManyFlags({ persistence: 'localStorage+cookie' })
        const fbc = { value: 'fb.1.1700000000000.subdomain', delivered: true }
        const cookieParses = (parseSpy: { mock: { calls: unknown[][] } }) =>
            parseSpy.mock.calls.filter(
                ([text]) =>
                    typeof text === 'string' &&
                    text.includes(PERSISTENCE_FACEBOOK_CLICK_ID) &&
                    !text.includes(ACTIVE_FEATURE_FLAGS[0])
            )
        siblingSubdomainWritesCookie(storageKey, (cookie) => (cookie[PERSISTENCE_FACEBOOK_CLICK_ID] = fbc))
        let parseSpy = vi.spyOn(JSON, 'parse')
        posthog.persistence!.register({ unrelated: 'change' })

        expect(persistenceEntryParses(parseSpy)).toHaveLength(0)
        expect(cookieParses(parseSpy)).toHaveLength(1)
        expect(posthog.persistence!.props[PERSISTENCE_FACEBOOK_CLICK_ID]).toEqual(fbc)
        expect(readEntry(storageKey)[PERSISTENCE_FACEBOOK_CLICK_ID]).toEqual(fbc)

        // Our own writes do not trigger a cookie parse on the next write.
        parseSpy.mockRestore()
        parseSpy = vi.spyOn(JSON, 'parse')
        posthog.capture('$autocapture')
        posthog.capture('$autocapture')
        expect(cookieParses(parseSpy)).toHaveLength(0)

        // localStorage wins: a cookie value never replaces one this tab already holds.
        siblingSubdomainWritesCookie(
            storageKey,
            (cookie) => (cookie[PERSISTENCE_FACEBOOK_CLICK_ID] = { value: 'fb.1.1700000000000.other', delivered: true })
        )
        posthog.persistence!.register({ unrelated: 'again' })
        expect(posthog.persistence!.props[PERSISTENCE_FACEBOOK_CLICK_ID]).toEqual(fbc)
    })

    it('reads the shared cookie once per write when the write leaves it unchanged', () => {
        const { posthog } = setupWithManyFlags({ persistence: 'localStorage+cookie' })
        const cookieReads = vi.spyOn(document, 'cookie', 'get')

        posthog.persistence!.register({ unrelated: 'change' })

        expect(cookieReads).toHaveBeenCalledTimes(1)
    })

    it('reads the shared cookie once per write when there is nothing to put in it', () => {
        const persistence = new PostHogPersistence({
            name: uuidv7(),
            persistence: 'localStorage+cookie',
        } as PostHogConfig)
        const cookieReads = vi.spyOn(document, 'cookie', 'get')

        persistence.register({ unrelated: 'change' })

        expect(cookieReads).toHaveBeenCalledTimes(1)
    })

    it('keeps a newer cookie $fbc over an older sibling localStorage value when the cookie wins', () => {
        const { posthog, storageKey } = setupWithManyFlags({
            persistence: 'localStorage+cookie',
            cookieWinsOnConflict: true,
        })
        const older = { value: 'fb.1.1700000000000.older', delivered: true }
        const newer = { value: 'fb.1.1700000000001.newer', delivered: true }

        siblingWrites(storageKey, (entry) => (entry[PERSISTENCE_FACEBOOK_CLICK_ID] = older))
        siblingSubdomainWritesCookie(storageKey, (cookie) => (cookie[PERSISTENCE_FACEBOOK_CLICK_ID] = newer))

        posthog.persistence!.register({ unrelated: 'change' })

        expect(posthog.persistence!.props[PERSISTENCE_FACEBOOK_CLICK_ID]).toEqual(newer)
        expect(readEntry(storageKey)[PERSISTENCE_FACEBOOK_CLICK_ID]).toEqual(newer)
    })

    it('drops the Meta identifiers when a sibling tab removes the whole entry', () => {
        const { posthog, storageKey } = setupWithManyFlags({ persistence: 'localStorage' })
        posthog.persistence!.register({
            [PERSISTENCE_FACEBOOK_CLICK_ID]: { value: 'fb.1.1700000000000.local', delivered: true },
        })

        localStorage.removeItem(storageKey)
        window.dispatchEvent(
            new StorageEvent('storage', { key: storageKey, newValue: null, storageArea: localStorage })
        )

        expect(posthog.persistence!.props).not.toHaveProperty(PERSISTENCE_FACEBOOK_CLICK_ID)
        posthog.persistence!.register({ unrelated: 'change' })
        expect(readEntry(storageKey)).not.toHaveProperty(PERSISTENCE_FACEBOOK_CLICK_ID)
    })

    it('sends the $fbc a sibling subdomain wrote to the shared cookie before the debounced write (persistence: cookie)', () => {
        const { posthog, lastEvent, storageKey } = setupMetaCapture({
            persistence: 'cookie',
            persistence_save_debounce_ms: 250,
        })
        const persistence = posthog.persistence!
        persistence.register({
            [PERSISTENCE_FACEBOOK_CLICK_ID]: { value: 'fb.1.1700000000000.delivered', delivered: true },
        })
        persistence.flush()
        const sibling = { value: 'fb.1.1700000000001.sibling', delivered: false }

        siblingSubdomainWritesCookie(storageKey, (cookie) => (cookie[PERSISTENCE_FACEBOOK_CLICK_ID] = sibling))
        posthog.capture('after sibling write')

        expect(lastEvent().$set?.$fbc).toBe(sibling.value)
    })

    it('sends the $fbc the shared cookie fills before the debounced write (persistence: localStorage+cookie)', () => {
        const { posthog, lastEvent, storageKey } = setupMetaCapture({
            persistence: 'localStorage+cookie',
            persistence_save_debounce_ms: 250,
        })
        posthog.persistence!.flush()
        const sibling = { value: 'fb.1.1700000000001.subdomain', delivered: false }

        siblingSubdomainWritesCookie(storageKey, (cookie) => (cookie[PERSISTENCE_FACEBOOK_CLICK_ID] = sibling))
        posthog.capture('after sibling write')

        expect(lastEvent().$set?.$fbc).toBe(sibling.value)
    })

    it.each<PostHogConfig['persistence']>(['localStorage', 'cookie'])(
        'keeps a sibling $fbc that landed while our request was in flight pending (persistence: %s)',
        (persistence) => {
            const { posthog, lastEvent, pendingResponses, storageKey } = setupMetaCapture({ persistence })
            const ours = { value: 'fb.1.1700000000000.ours', delivered: false }
            const sibling = { value: 'fb.1.1700000000001.sibling', delivered: false }
            posthog.persistence!.register({ [PERSISTENCE_FACEBOOK_CLICK_ID]: ours })
            posthog.capture('sends ours')
            expect(lastEvent().$set?.$fbc).toBe(ours.value)

            // No storage event reaches this tab before the response does.
            if (persistence === 'cookie') {
                siblingSubdomainWritesCookie(storageKey, (cookie) => (cookie[PERSISTENCE_FACEBOOK_CLICK_ID] = sibling))
            } else {
                siblingWrites(storageKey, (entry) => (entry[PERSISTENCE_FACEBOOK_CLICK_ID] = sibling))
            }
            pendingResponses.forEach((respond) => respond())
            posthog.persistence!.register({ unrelated: 'change' })

            expect(posthog.persistence!.props[PERSISTENCE_FACEBOOK_CLICK_ID]).toEqual(sibling)
            const stored =
                persistence === 'cookie' ? posthog.persistence!['_storage']._parse(storageKey) : readEntry(storageKey)
            expect(stored[PERSISTENCE_FACEBOOK_CLICK_ID]).toEqual(sibling)
            posthog.capture('sends the sibling value')
            expect(lastEvent().$set?.$fbc).toBe(sibling.value)
        }
    )

    it.each<PostHogConfig['persistence']>(['localStorage', 'localStorage+cookie'])(
        'does not parse the persistence entry again for later responses confirming the same $fbc (persistence: %s)',
        (persistence) => {
            const { posthog, events, pendingResponses } = setupMetaCapture({ persistence })
            posthog.persistence!.register({
                $active_feature_flags: ACTIVE_FEATURE_FLAGS,
                [PERSISTENCE_FACEBOOK_CLICK_ID]: { value: 'fb.1.1700000000000.click', delivered: false },
            })
            for (let i = 0; i < 3; i++) {
                posthog.capture('sends the pending $fbc')
            }
            expect(events.map((event) => event.$set?.$fbc)).toEqual(Array(3).fill('fb.1.1700000000000.click'))

            const [firstResponse, ...laterResponses] = pendingResponses
            firstResponse()
            const parseSpy = vi.spyOn(JSON, 'parse')
            laterResponses.forEach((respond) => respond())

            expect(persistenceEntryParses(parseSpy)).toHaveLength(0)
            expect(posthog.persistence!.props[PERSISTENCE_FACEBOOK_CLICK_ID]).toEqual({
                value: 'fb.1.1700000000000.click',
                delivered: true,
            })
        }
    )

    it('sends the $fbc another frame wrote to the shared sessionStorage', () => {
        const token = uuidv7()
        const config: Partial<PostHogConfig> = {
            persistence: 'sessionStorage',
            bootstrap: { distinctID: 'frame-user' },
        }
        const first = setupMetaCapture(config, token, `${token}-first`)
        const second = setupMetaCapture(config, token, `${token}-second`)
        const fbc = { value: 'fb.1.1700000000000.other-frame', delivered: false }

        first.posthog.persistence!.register({ [PERSISTENCE_FACEBOOK_CLICK_ID]: fbc })
        first.posthog.persistence!.flush()
        second.posthog.capture('in the second frame')

        expect(second.lastEvent().$set?.$fbc).toBe(fbc.value)
    })

    describe('instances sharing the memory store', () => {
        const setupPair = () => {
            const token = uuidv7()
            const config: Partial<PostHogConfig> = {
                persistence: 'memory',
                persistence_save_debounce_ms: 250,
                bootstrap: { distinctID: 'shared-user' },
            }
            const p = setupMetaCapture(config, token, `${token}-p`)
            const q = setupMetaCapture(config, token, `${token}-q`)
            p.posthog.persistence!.flush()
            q.posthog.persistence!.flush()
            return { p, q }
        }

        it('sends the newer $fbc a sibling wrote', () => {
            const { p, q } = setupPair()

            captureFromAd(p, 'click-a')
            p.posthog.persistence!.flush()
            const newer = captureFromAd(q, 'click-b')
            q.posthog.persistence!.flush()
            p.posthog.capture('conversion')

            expect(newer).toMatch(/\.click-b$/)
            expect(p.lastEvent().$set?.$fbc).toBe(newer)
        })

        it('stops sending a $fbc once a sibling confirmed it', () => {
            const { p, q } = setupPair()

            const sent = captureFromAd(p, 'click-a')
            p.posthog.persistence!.flush()
            q.posthog.capture('sibling delivery')
            expect(q.lastEvent().$set?.$fbc).toBe(sent)
            q.pendingResponses.forEach((respond) => respond())
            q.posthog.persistence!.flush()
            p.posthog.capture('after confirmation')

            expect(p.lastEvent().$set?.$fbc).toBeUndefined()
        })

        it('keeps a local $fbc that has not been written yet', () => {
            const { p, q } = setupPair()

            captureFromAd(q, 'click-b')
            q.posthog.persistence!.flush()
            const local = captureFromAd(p, 'local-click')
            p.posthog.capture('conversion')

            expect(local).toMatch(/\.local-click$/)
            expect(p.lastEvent().$set?.$fbc).toBe(local)
        })
    })

    it('does not write back a $fbc after a sibling reset removed the entry', () => {
        const token = uuidv7()
        const p = setupMetaCapture({ persistence: 'localStorage' }, token, `${token}-p`)
        expect(captureFromAd(p, 'first-click')).toMatch(/\.first-click$/)
        p.posthog.persistence!.flush()

        const q = setupMetaCapture(
            { persistence: 'localStorage', persistence_save_debounce_ms: 250 },
            token,
            `${token}-q`
        )
        q.posthog.persistence!.flush()
        q.posthog.reset()
        expect(localStorage.getItem(p.storageKey)).toBeNull()

        p.posthog.capture('after the sibling reset')

        expect(readEntry(p.storageKey)).not.toHaveProperty(PERSISTENCE_FACEBOOK_CLICK_ID)
        expect(p.lastEvent().$set?.$fbc).toBeUndefined()
    })

    describe.each<PostHogConfig['persistence']>(['localStorage', 'localStorage+cookie'])(
        'when a sibling write is readable before its storage event (persistence: %s)',
        (persistence) => {
            const debounced = { persistence, persistence_save_debounce_ms: 250 }
            const ours = { value: 'fb.1.1700000000000.ours', delivered: true }

            const setupWithCachedFbc = () => {
                const capture = setupMetaCapture(debounced)
                capture.posthog.persistence!.register({ [PERSISTENCE_FACEBOOK_CLICK_ID]: ours })
                capture.posthog.persistence!.flush()
                return capture
            }

            it.each<[string, Partial<PostHogConfig>, boolean]>([
                ['before the storage event', {}, false],
                ['after the storage event', {}, true],
                ['with no debounce', { persistence_save_debounce_ms: 0 }, false],
                ['when the cookie wins', { cookieWinsOnConflict: true }, false],
            ])('sends the newer $fbc instead of the cached one %s', (_, config, storageEventFirst) => {
                const token = uuidv7()
                const p = setupMetaCapture({ ...debounced, ...config }, token, `${token}-p`)
                p.posthog.persistence!.register({ [PERSISTENCE_FACEBOOK_CLICK_ID]: ours })
                p.posthog.persistence!.flush()
                const sibling = { value: 'fb.1.1700000000001.sibling', delivered: false }

                const q = setupMetaCapture({ ...debounced, ...config }, token, `${token}-q`)
                q.posthog.persistence!.register({ [PERSISTENCE_FACEBOOK_CLICK_ID]: sibling })
                q.posthog.persistence!.flush()
                if (storageEventFirst) {
                    siblingStorageEventArrives(p.storageKey, localStorage.getItem(p.storageKey)!)
                }
                p.posthog.capture('conversion')

                expect(p.lastEvent().$set?.$fbc).toBe(sibling.value)
            })

            it('does not send a $fbc a sibling reset cleared', () => {
                const token = uuidv7()
                const p = setupMetaCapture(debounced, token, `${token}-p`)
                p.posthog.persistence!.register({
                    [PERSISTENCE_FACEBOOK_CLICK_ID]: { value: ours.value, delivered: false },
                })
                p.posthog.persistence!.flush()

                const q = setupMetaCapture(debounced, token, `${token}-q`)
                q.posthog.persistence!.flush()
                q.posthog.reset()
                expect(localStorage.getItem(p.storageKey)).toBeNull()

                p.posthog.capture('after the sibling reset')

                expect(p.lastEvent().$set?.$fbc).toBeUndefined()
            })

            it('keeps a local $fbc that is still waiting for the debounced write', () => {
                const { posthog, lastEvent, storageKey } = setupWithCachedFbc()
                const local = { value: 'fb.1.1700000000002.local', delivered: false }
                const sibling = { value: 'fb.1.1700000000001.sibling', delivered: false }

                posthog.persistence!.register({ [PERSISTENCE_FACEBOOK_CLICK_ID]: local })
                siblingWrites(storageKey, (entry) => (entry[PERSISTENCE_FACEBOOK_CLICK_ID] = sibling))
                posthog.capture('conversion')

                expect(lastEvent().$set?.$fbc).toBe(local.value)
            })

            it('stops parsing the persistence entry once the sibling write is adopted', () => {
                const { posthog, storageKey } = setupWithCachedFbc()
                posthog.persistence!.register({ $active_feature_flags: ACTIVE_FEATURE_FLAGS })
                posthog.persistence!.flush()

                siblingWrites(storageKey, (entry) => {
                    entry[PERSISTENCE_FACEBOOK_CLICK_ID] = { value: 'fb.1.1700000000001.sibling', delivered: true }
                })
                const parseSpy = vi.spyOn(JSON, 'parse')
                for (let i = 0; i < 5; i++) {
                    posthog.capture('$autocapture')
                }

                // The hybrid store's parse writes the merged entry back, which costs one more parse.
                expect(persistenceEntryParses(parseSpy)).toHaveLength(persistence === 'localStorage' ? 1 : 2)
            })
        }
    )

    it('keeps a cookie-only $fbc on the first write when localStorage has no entry yet', () => {
        const token = uuidv7()
        const storageKey = `ph_${token}_posthog`
        const fbc = { value: 'fb.1.1700000000000.cookie-only', delivered: false }
        document.cookie = `${storageKey}=${encodeURIComponent(
            JSON.stringify({ distinct_id: 'cookie-user', [PERSISTENCE_FACEBOOK_CLICK_ID]: fbc })
        )}; path=/`

        const { posthog } = setupMetaCapture({ persistence: 'localStorage+cookie' }, token)

        expect(posthog.persistence!.props[PERSISTENCE_FACEBOOK_CLICK_ID]).toEqual(fbc)
        expect(readEntry(storageKey)[PERSISTENCE_FACEBOOK_CLICK_ID]).toEqual(fbc)
    })

    it('does not read the persistence entry while persistence is disabled', () => {
        const { posthog, storageKey } = setupWithManyFlags({ persistence: 'localStorage' })
        posthog.set_config({ disable_persistence: true })

        const getItemSpy = vi.spyOn(Storage.prototype, 'getItem')
        posthog.capture('$autocapture')

        expect(getItemSpy.mock.calls.filter(([key]) => key === storageKey)).toHaveLength(0)
    })

    it.each<[PostHogConfig['persistence'], boolean]>([
        ['localStorage+cookie', false],
        ['localStorage+cookie', true],
        ['localStorage', false],
    ])(
        'does not recompute $initial_person_info on subsequent captures (persistence: %s, cookieWinsOnConflict: %s)',
        (persistence, cookieWinsOnConflict) => {
            const { posthog } = setupWithManyFlags({ persistence, cookieWinsOnConflict })
            expect(posthog.persistence!.props[INITIAL_PERSON_INFO]).toBeDefined()

            const getPersonInfoSpy = vi.spyOn(eventUtils, 'getPersonInfo')
            for (let i = 0; i < 5; i++) {
                posthog.capture('$autocapture')
            }

            expect(getPersonInfoSpy).not.toHaveBeenCalled()

            posthog.reset()
            posthog.capture('$autocapture')
            expect(getPersonInfoSpy).toHaveBeenCalled()
            expect(posthog.persistence!.props[INITIAL_PERSON_INFO]).toBeDefined()

            getPersonInfoSpy.mockClear()
            posthog.capture('$autocapture')
            expect(getPersonInfoSpy).not.toHaveBeenCalled()
        }
    )

    describe('first-visit debounced captures', () => {
        it.each<PostHogConfig['persistence']>(['localStorage', 'localStorage+cookie'])(
            'does not re-parse or write {} during the initial debounce window when storage is empty (persistence: %s)',
            (persistence) => {
                vi.useFakeTimers()
                try {
                    const token = uuidv7()
                    const storageKey = `ph_${token}_posthog`
                    const posthog = defaultPostHog().init(
                        token,
                        {
                            persistence,
                            persistence_save_debounce_ms: 250,
                            capture_pageview: false,
                        },
                        token
                    )!
                    expect(localStorage.getItem(storageKey)).toBeNull()

                    const parseSpy = vi.spyOn(posthog.persistence!['_storage'], '_parse')
                    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem')

                    for (let i = 0; i < 5; i++) {
                        posthog.capture('$autocapture')
                    }

                    expect(parseSpy).not.toHaveBeenCalled()
                    expect(setItemSpy.mock.calls.filter(([key]) => key === storageKey)).toHaveLength(0)
                    expect(localStorage.getItem(storageKey)).toBeNull()
                } finally {
                    vi.runOnlyPendingTimers()
                    vi.useRealTimers()
                }
            }
        )

        it.each<PostHogConfig['persistence']>(['localStorage', 'localStorage+cookie'])(
            'still adopts a sibling $fbc written while storage was initially empty during debounce (persistence: %s)',
            (persistence) => {
                vi.useFakeTimers()
                try {
                    const { posthog, lastEvent, storageKey } = setupMetaCapture({
                        persistence,
                        persistence_save_debounce_ms: 250,
                        capture_pageview: false,
                    })
                    expect(localStorage.getItem(storageKey)).toBeNull()

                    const sibling = { value: 'fb.1.1700000000001.sibling', delivered: false }
                    localStorage.setItem(storageKey, JSON.stringify({ [PERSISTENCE_FACEBOOK_CLICK_ID]: sibling }))

                    posthog.capture('conversion')

                    expect(lastEvent().$set?.$fbc).toBe(sibling.value)
                } finally {
                    vi.runOnlyPendingTimers()
                    vi.useRealTimers()
                }
            }
        )
    })

    describe('per-capture cookie I/O', () => {
        afterEach(() => {
            document.cookie = '_fbc=; max-age=0; path=/'
            document.cookie = '_fbp=; max-age=0; path=/'
            document.cookie = 'other_fbc=; max-age=0; path=/'
        })

        it.each<[PostHogConfig['persistence'], boolean]>([
            ['localStorage+cookie', false],
            ['localStorage+cookie', true],
            ['localStorage', false],
            ['cookie', false],
        ])(
            'reads document.cookie once per debounced capture across persistence sync, _fbc, and _fbp (persistence: %s, cookieWinsOnConflict: %s)',
            (persistence, cookieWinsOnConflict) => {
                vi.useFakeTimers()
                try {
                    const { posthog } = setupWithManyFlags({
                        persistence,
                        cookieWinsOnConflict,
                        persistence_save_debounce_ms: 250,
                    })
                    posthog.persistence!.flush()

                    const cookieReads = vi.spyOn(document, 'cookie', 'get')
                    posthog.capture('$autocapture')

                    expect(cookieReads).toHaveBeenCalledTimes(1)
                } finally {
                    vi.runOnlyPendingTimers()
                    vi.useRealTimers()
                }
            }
        )

        it('reads both _fbc and _fbp from a single document.cookie read without matching prefix-colliding cookies', () => {
            vi.useFakeTimers()
            try {
                const { posthog, lastEvent } = setupMetaCapture({
                    persistence: 'localStorage+cookie',
                    persistence_save_debounce_ms: 250,
                    capture_pageview: false,
                })
                // Warm up URL-memoized campaign-param cookie reads before asserting steady-state capture reads.
                posthog.capture('warm up')
                posthog.persistence!.flush()
                document.cookie = 'other_fbc=fb.1.1699999000000.wrong; path=/'
                document.cookie = '_fbc=fb.1.1699999000000.right; path=/'
                document.cookie = '_fbp=fb.1.1699999000000.1234567890; path=/'

                const cookieReads = vi.spyOn(document, 'cookie', 'get')
                posthog.capture('purchase')

                expect(cookieReads).toHaveBeenCalledTimes(1)
                expect(lastEvent().$set?.$fbc).toBe('fb.1.1699999000000.right')
                expect(lastEvent().$set?.$fbp).toBe('fb.1.1699999000000.1234567890')
            } finally {
                vi.runOnlyPendingTimers()
                vi.useRealTimers()
            }
        })

        it.each([false, true])(
            'does not write document.cookie on steady-state capture when only rate-limit state changes (cookieWinsOnConflict: %s)',
            (cookieWinsOnConflict) => {
                const { posthog } = setupWithManyFlags({
                    persistence: 'localStorage+cookie',
                    cookieWinsOnConflict,
                })
                const cookieWrites = vi.spyOn(document, 'cookie', 'set')

                posthog.capture('$autocapture')
                posthog.capture('$autocapture')

                expect(cookieWrites).not.toHaveBeenCalled()
            }
        )

        it('keeps raw cookie cache coherent across cookie writes when localStorage+cookie falls back to cookieStore', () => {
            resetLocalStorageSupported()
            const token = uuidv7()
            const storageKey = `ph_${token}_posthog`
            vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
                throw new Error('localStorage unavailable')
            })
            try {
                const posthog = defaultPostHog().init(
                    token,
                    {
                        persistence: 'localStorage+cookie',
                        cookieWinsOnConflict: true,
                        persistence_save_debounce_ms: 0,
                        capture_pageview: false,
                    },
                    token
                )!
                expect(posthog.persistence!['_storage']).toBe(cookieStore)

                const cookieParseSpy = vi.spyOn(cookieStore, '_parse')
                const mainCookieParses = () => cookieParseSpy.mock.calls.filter(([key]) => key === storageKey)

                posthog.capture('first_event')
                expect(mainCookieParses()).toHaveLength(0)
                expect(posthog.persistence!['_metaIdentifierStorageSnapshot']).toBe(cookieStore._get(storageKey))

                posthog.capture('second_event')
                expect(mainCookieParses()).toHaveLength(0)
                expect(posthog.persistence!['_metaIdentifierStorageSnapshot']).toBe(cookieStore._get(storageKey))
            } finally {
                cookieStore._remove(storageKey, false)
                cookieStore._remove(storageKey, true)
                vi.restoreAllMocks()
                resetLocalStorageSupported()
            }
        })

        it('refreshes the raw cookie cache on a race-recheck so a concurrent sibling update is adopted instead of clobbered', () => {
            const { posthog, lastEvent, storageKey } = setupMetaCapture({
                persistence: 'localStorage+cookie',
                cookieWinsOnConflict: true,
                persistence_save_debounce_ms: 0,
                capture_pageview: false,
            })
            posthog.persistence!.register({ distinct_id: 'user-1', $user_state: 'identified' })
            posthog.persistence!.set_event_timer('checkout', Date.now())

            const c2 = JSON.stringify({ distinct_id: 'user-2', $user_state: 'identified' })
            const c3 = JSON.stringify({ distinct_id: 'user-3', $user_state: 'identified' })
            const persistence = posthog.persistence!
            const realSync = persistence.syncCookieProperties.bind(persistence)
            const realJsonParse = JSON.parse

            vi.spyOn(persistence, 'syncCookieProperties').mockImplementationOnce(() => {
                // Sibling subdomain writes C2 just before the initial sync read inside capture().
                document.cookie = `${storageKey}=${encodeURIComponent(c2)}; path=/`
                let injectedC3 = false
                const parseSpy = vi.spyOn(JSON, 'parse').mockImplementation((text, reviver) => {
                    if (!injectedC3 && text === c2) {
                        injectedC3 = true
                        // Sibling subdomain writes C3 between initial read (C2) and live race-recheck.
                        document.cookie = `${storageKey}=${encodeURIComponent(c3)}; path=/`
                    }
                    return realJsonParse(text, reviver)
                })
                try {
                    return realSync()
                } finally {
                    parseSpy.mockRestore()
                }
            })

            posthog.capture('checkout')

            expect(cookieStore._parse(storageKey).distinct_id).toBe('user-3')
            expect(lastEvent().properties.distinct_id).toBe('user-3')
        })

        it('observes _fbc and _fbp written by sanitize_properties when cookieWinsOnConflict and debounce are enabled', () => {
            vi.useFakeTimers()
            try {
                document.cookie = '_fbc=fb.1.1699999000000.old; path=/'
                document.cookie = '_fbp=fb.1.1699999000000.1111111111; path=/'

                let shouldWriteUpdatedCookies = false
                const { posthog, lastEvent } = setupMetaCapture({
                    persistence: 'localStorage+cookie',
                    cookieWinsOnConflict: true,
                    persistence_save_debounce_ms: 250,
                    capture_pageview: false,
                    sanitize_properties: (props) => {
                        if (shouldWriteUpdatedCookies) {
                            document.cookie = '_fbc=fb.1.1700000000000.fromhook; path=/'
                            document.cookie = '_fbp=fb.1.1700000000000.2222222222; path=/'
                        }
                        return props
                    },
                })
                posthog.capture('warm up')
                posthog.persistence!.flush()

                shouldWriteUpdatedCookies = true
                posthog.capture('purchase')

                expect(lastEvent().$set?.$fbc).toBe('fb.1.1700000000000.fromhook')
                expect(lastEvent().$set?.$fbp).toBe('fb.1.1700000000000.2222222222')
            } finally {
                vi.runOnlyPendingTimers()
                vi.useRealTimers()
            }
        })

        it('observes _fbc written by an onSessionId callback when cookieWinsOnConflict and debounce are enabled', () => {
            vi.useFakeTimers()
            try {
                document.cookie = '_fbc=fb.1.1699999000000.old; path=/'
                const { posthog, lastEvent } = setupMetaCapture({
                    persistence: 'localStorage+cookie',
                    cookieWinsOnConflict: true,
                    persistence_save_debounce_ms: 250,
                    capture_pageview: false,
                })
                posthog.onSessionId(() => {
                    document.cookie = '_fbc=fb.1.1700000000000.onsession; path=/'
                })

                posthog.capture('first_session_event')

                expect(lastEvent().$set?.$fbc).toBe('fb.1.1700000000000.onsession')
            } finally {
                vi.runOnlyPendingTimers()
                vi.useRealTimers()
            }
        })

        it('bypasses the raw cookie cache for cookie-backed consent reads so a mid-capture opt-out blocks Meta cookies', () => {
            vi.useFakeTimers()
            const token = uuidv7()
            const consentCookieName = `__ph_opt_in_out_${token}`
            try {
                document.cookie = `${consentCookieName}=1; path=/`
                let rejectDuringHook = false
                const { posthog, lastEvent } = setupMetaCapture(
                    {
                        persistence: 'localStorage+cookie',
                        cookieWinsOnConflict: true,
                        cookieless_mode: 'on_reject',
                        opt_out_capturing_persistence_type: 'cookie',
                        persistence_save_debounce_ms: 250,
                        capture_pageview: false,
                        sanitize_properties: (props) => {
                            if (rejectDuringHook) {
                                document.cookie = `${consentCookieName}=0; path=/`
                            }
                            return props
                        },
                    },
                    token,
                    token
                )
                posthog.capture('warm up')
                posthog.persistence!.flush()

                // Even without a hook invalidating the cache, ConsentManager must read live document.cookie.
                withRawCookieCache(() => {
                    expect(posthog.consent.isOptedIn()).toBe(true)
                    document.cookie = `${consentCookieName}=0; path=/`
                    expect(posthog.consent.isExplicitlyOptedOut()).toBe(true)
                    document.cookie = `${consentCookieName}=1; path=/`
                    expect(posthog.consent.isOptedIn()).toBe(true)
                })

                document.cookie = '_fbc=fb.1.1700000000000.afterreject; path=/'
                rejectDuringHook = true
                posthog.capture('purchase')

                expect(lastEvent().$set?.$fbc).toBeUndefined()
            } finally {
                document.cookie = `${consentCookieName}=; max-age=0; path=/`
                vi.runOnlyPendingTimers()
                vi.useRealTimers()
            }
        })

        it.each<PostHogConfig['persistence']>(['cookie', 'sessionStorage'])(
            'seeds the Meta snapshot from the value actually parsed during load() so a concurrent sibling write is adopted (persistence: %s)',
            (persistence) => {
                vi.useFakeTimers()
                const token = uuidv7()
                const storageKey = `ph_${token}_posthog`
                const oldEntry = {
                    distinct_id: 'user-1',
                    [PERSISTENCE_FACEBOOK_CLICK_ID]: { value: 'fb.1.1699999000000.old', delivered: true },
                }
                const newEntry = {
                    distinct_id: 'user-1',
                    [PERSISTENCE_FACEBOOK_CLICK_ID]: { value: 'fb.1.1700000000000.sibling', delivered: false },
                }
                const oldSerialized = JSON.stringify(oldEntry)
                const newSerialized = JSON.stringify(newEntry)

                const writeStorage = (raw: string) => {
                    if (persistence === 'cookie') {
                        document.cookie = `${storageKey}=${encodeURIComponent(raw)}; path=/`
                    } else {
                        sessionStorage.setItem(storageKey, raw)
                    }
                }

                try {
                    const { posthog, lastEvent } = setupMetaCapture(
                        {
                            persistence,
                            persistence_save_debounce_ms: 250,
                            capture_pageview: false,
                            ...(persistence === 'sessionStorage' ? { bootstrap: { distinctID: 'user-1' } } : {}),
                        },
                        token,
                        token
                    )
                    posthog.persistence!.flush()

                    writeStorage(oldSerialized)
                    const realJsonParse = JSON.parse
                    let injectedSiblingWrite = false
                    const parseSpy = vi.spyOn(JSON, 'parse').mockImplementation((text, reviver) => {
                        const result = realJsonParse(text, reviver)
                        if (!injectedSiblingWrite && text === oldSerialized) {
                            injectedSiblingWrite = true
                            // Sibling writes newer attribution after load()'s _parse() read oldSerialized,
                            // before load() finishes seeding _metaIdentifierStorageSnapshot.
                            writeStorage(newSerialized)
                        }
                        return result
                    })

                    try {
                        posthog.persistence!.load()
                    } finally {
                        parseSpy.mockRestore()
                    }

                    expect(injectedSiblingWrite).toBe(true)
                    expect(posthog.persistence!['_metaIdentifierStorageSnapshot']).toBe(oldSerialized)

                    posthog.capture('purchase')

                    expect(lastEvent().$set?.$fbc).toBe('fb.1.1700000000000.sibling')
                } finally {
                    cookieStore._remove(storageKey, false)
                    cookieStore._remove(storageKey, true)
                    sessionStorage.removeItem(storageKey)
                    vi.runOnlyPendingTimers()
                    vi.useRealTimers()
                }
            }
        )

        it.each<[PostHogConfig['persistence'], boolean]>([
            ['localStorage+cookie', false],
            ['localStorage+cookie', true],
            ['localStorage', false],
            ['localStorage', true],
            ['cookie', false],
            ['cookie', true],
        ])(
            'matches non-debounced events and stored state across opt-out, reset, identify, and reload (persistence: %s, opt_out_persistence_by_default: %s)',
            (persistence, optOutPersistenceByDefault) => {
                vi.useFakeTimers()
                // Extension init time is persisted, so real timings would differ between runs.
                vi.spyOn(performance, 'now').mockReturnValue(0)
                try {
                    const runSequence = (debounceMs: number, flushBetweenSteps: boolean) => {
                        vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
                        const token = uuidv7()
                        const storageKey = `ph_${token}_posthog`
                        const config: Partial<PostHogConfig> = {
                            persistence,
                            cookieWinsOnConflict: false,
                            persistence_save_debounce_ms: debounceMs,
                            opt_out_persistence_by_default: optOutPersistenceByDefault,
                            capture_pageview: false,
                        }
                        const events: CaptureResult[] = []
                        const initClient = (instanceName: string) => {
                            const client = defaultPostHog().init(
                                token,
                                {
                                    person_profiles: 'always',
                                    request_batching: false,
                                    rate_limiting: META_RATE_LIMITING,
                                    before_send: (event) => {
                                        if (event) {
                                            events.push(event)
                                        }
                                        return event
                                    },
                                    ...config,
                                },
                                instanceName
                            )!
                            vi.spyOn(client, '_send_retriable_request').mockImplementation((options) => {
                                options.callback?.({ statusCode: 200 })
                            })
                            return client
                        }
                        const maybeAdvanceDebounce = () => {
                            if (flushBetweenSteps && debounceMs > 0) {
                                vi.advanceTimersByTime(debounceMs)
                            }
                        }
                        const readStoredMain = () =>
                            persistence === 'cookie'
                                ? cookieStore._parse(storageKey)
                                : JSON.parse(localStorage.getItem(storageKey) || 'null')
                        const readStoredCookie = () =>
                            persistence === 'localStorage+cookie' ? cookieStore._parse(storageKey) : null

                        const isStorageEmpty = () =>
                            persistence === 'cookie'
                                ? !cookieStore._get(storageKey)
                                : !localStorage.getItem(storageKey) &&
                                  (persistence !== 'localStorage+cookie' || !cookieStore._get(storageKey))

                        let first: ReturnType<typeof initClient> | undefined
                        let reloaded: ReturnType<typeof initClient> | undefined
                        try {
                            first = initClient(`${token}-before`)
                            first.register({ plan: 'pro', tier: 1 })
                            first.capture('before_opt_out')
                            first.opt_out_capturing()
                            maybeAdvanceDebounce()
                            const optOutStorageEmpty = isStorageEmpty()
                            first.capture('while_opted_out')
                            first.opt_in_capturing()
                            maybeAdvanceDebounce()
                            first.capture('after_opt_in')
                            first.reset()
                            maybeAdvanceDebounce()
                            first.capture('after_reset')
                            first.identify('user-123', { role: 'admin' })
                            first.capture('after_identify')
                            first.reset(true)
                            maybeAdvanceDebounce()
                            first.capture('after_reset_device')
                            first.sessionManager?.resetSessionId()
                            first.capture('after_reset_session')

                            // Simulate page reload: pagehide flushes any pending debounced persistence writes
                            // before the previous page's listeners tear down.
                            window.dispatchEvent(new Event('pagehide'))
                            first.persistence?.destroy()
                            first.sessionPersistence?.destroy()

                            reloaded = initClient(`${token}-after`)
                            reloaded.capture('after_reload')
                            reloaded.persistence?.flush()
                            reloaded.sessionPersistence?.flush()

                            const storedMain = readStoredMain()
                            const storedCookie = readStoredCookie()
                            const storedSession = sessionStore._parse(storageKey)

                            const normalizeDynamic = (obj: Record<string, unknown> | null) => {
                                if (!obj) {
                                    return obj
                                }
                                const copy = { ...obj }
                                for (const key of ['distinct_id', '$device_id', '$sesid', '$last_posthog_reset']) {
                                    if (key in copy) {
                                        copy[key] = `<${key}>`
                                    }
                                }
                                if (
                                    copy.$client_session_props &&
                                    typeof copy.$client_session_props === 'object' &&
                                    'sessionId' in copy.$client_session_props
                                ) {
                                    copy.$client_session_props = {
                                        ...(copy.$client_session_props as Record<string, unknown>),
                                        sessionId: '<sessionId>',
                                    }
                                }
                                if (copy.$capture_rate_limit && typeof copy.$capture_rate_limit === 'object') {
                                    copy.$capture_rate_limit = {
                                        ...(copy.$capture_rate_limit as Record<string, unknown>),
                                        last: '<last>',
                                    }
                                }
                                if ('$initialization_time' in copy) {
                                    copy.$initialization_time = '<$initialization_time>'
                                }
                                return copy
                            }

                            const byName = (name: string) => events.find((e) => e.event === name)
                            const beforeResetDevice = byName('after_opt_in')?.properties.$device_id
                            const afterResetDevice = byName('after_reset')?.properties.$device_id
                            const afterResetTrueDevice = byName('after_reset_device')?.properties.$device_id
                            const sessionBeforeReset = byName('after_reset_device')?.properties.$session_id
                            const sessionAfterReset = byName('after_reset_session')?.properties.$session_id
                            const sessionAfterReload = byName('after_reload')?.properties.$session_id

                            return {
                                eventsSummary: events.map((e) => ({
                                    event: e.event,
                                    plan: e.properties.plan,
                                    isIdentified: e.properties.distinct_id === 'user-123',
                                    hasSessionId: typeof e.properties.$session_id === 'string',
                                })),
                                optOutStorageEmpty: optOutPersistenceByDefault ? optOutStorageEmpty : null,
                                deviceIdPreservedOnReset:
                                    typeof beforeResetDevice === 'string' && beforeResetDevice === afterResetDevice,
                                deviceIdRotatedOnResetTrue:
                                    typeof afterResetTrueDevice === 'string' &&
                                    afterResetTrueDevice !== afterResetDevice,
                                sessionIdRotatedOnResetSessionId:
                                    typeof sessionAfterReset === 'string' && sessionAfterReset !== sessionBeforeReset,
                                sessionIdPreservedAcrossReload:
                                    typeof sessionAfterReload === 'string' && sessionAfterReload === sessionAfterReset,
                                finalUserState: reloaded.persistence?.props.$user_state,
                                finalHasPlanProp: 'plan' in (reloaded.persistence?.props || {}),
                                finalOptedOut: reloaded.has_opted_out_capturing(),
                                storedMain: normalizeDynamic(storedMain),
                                storedCookie: normalizeDynamic(storedCookie),
                                storedSession,
                            }
                        } finally {
                            vi.clearAllTimers()
                            first?.persistence?.clear()
                            first?.persistence?.destroy()
                            first?.sessionPersistence?.clear()
                            first?.sessionPersistence?.destroy()
                            reloaded?.persistence?.clear()
                            reloaded?.persistence?.destroy()
                            reloaded?.sessionPersistence?.clear()
                            reloaded?.sessionPersistence?.destroy()
                            cookieStore._remove(storageKey, false)
                            cookieStore._remove(storageKey, true)
                            localStorage.clear()
                            sessionStorage.clear()
                        }
                    }

                    const immediate = runSequence(0, false)
                    const debouncedUnloadOnly = runSequence(250, false)
                    const debouncedWithIntermediateFlushes = runSequence(250, true)

                    expect(debouncedUnloadOnly).toEqual(immediate)
                    expect(debouncedWithIntermediateFlushes).toEqual(immediate)
                    expect(debouncedUnloadOnly.eventsSummary.map((e) => e.event)).not.toContain('while_opted_out')
                    expect(debouncedUnloadOnly.eventsSummary.map((e) => e.event)).toContain('$opt_in')
                    expect(debouncedUnloadOnly.eventsSummary[0]).toMatchObject({ event: 'before_opt_out', plan: 'pro' })
                    expect(
                        debouncedUnloadOnly.eventsSummary.find((e) => e.event === 'after_reset')?.plan
                    ).toBeUndefined()
                    expect(
                        debouncedUnloadOnly.eventsSummary.find((e) => e.event === 'after_identify')?.isIdentified
                    ).toBe(true)
                    if (optOutPersistenceByDefault) {
                        expect(debouncedUnloadOnly.optOutStorageEmpty).toBe(true)
                        expect(debouncedWithIntermediateFlushes.optOutStorageEmpty).toBe(true)
                    }
                    expect(debouncedUnloadOnly.deviceIdPreservedOnReset).toBe(true)
                    expect(debouncedUnloadOnly.deviceIdRotatedOnResetTrue).toBe(true)
                    expect(debouncedUnloadOnly.sessionIdRotatedOnResetSessionId).toBe(true)
                    expect(debouncedUnloadOnly.sessionIdPreservedAcrossReload).toBe(true)
                    expect(debouncedUnloadOnly.finalHasPlanProp).toBe(false)
                    expect(debouncedUnloadOnly.finalOptedOut).toBe(false)
                } finally {
                    vi.runOnlyPendingTimers()
                    vi.useRealTimers()
                }
            }
        )

        it('skips sessionStorage reads in consumeCookieIdentityChange during capture bursts when cookieWinsOnConflict is disabled', () => {
            const { posthog } = setupMetaCapture({
                persistence: 'localStorage+cookie',
                persistence_save_debounce_ms: 0,
                capture_pageview: false,
            })
            posthog.capture('warm_up')

            const ssGetSpy = vi.spyOn(sessionStore, '_get')
            for (let i = 0; i < 10; i++) {
                posthog.capture(`event_${i}`)
            }

            expect(ssGetSpy).not.toHaveBeenCalled()
        })

        it('reuses serialized cookie payloads on write and avoids sessionStorage read-backs on sessionStore writes', () => {
            const mainPersistence = new PostHogPersistence({
                persistence_name: uuidv7(),
                persistence: 'localStorage+cookie',
                cookie_persisted_properties: ['custom_cookie_prop'],
            } as unknown as PostHogConfig)
            try {
                mainPersistence.register({ distinct_id: 'user-a', custom_cookie_prop: 'v1', local_only_prop: 'local' })

                const stringifySpy = vi.spyOn(JSON, 'stringify')
                mainPersistence.register({ custom_cookie_prop: 'v2' })
                const cookieSubsetStringifies = stringifySpy.mock.calls.filter(
                    ([arg]) =>
                        Boolean(arg) &&
                        typeof arg === 'object' &&
                        'custom_cookie_prop' in arg &&
                        !('local_only_prop' in arg)
                )
                // One stringify in localPlusCookieStore._set; _rememberMetaIdentifierCookieValue reuses it.
                expect(cookieSubsetStringifies).toHaveLength(1)
                stringifySpy.mockRestore()
            } finally {
                mainPersistence.clear()
                mainPersistence.destroy()
            }

            const sessionPersistence = new PostHogPersistence(
                { persistence_name: uuidv7(), persistence: 'sessionStorage' } as PostHogConfig,
                false,
                false
            )
            try {
                const ssGetSpy = vi.spyOn(sessionStore, '_get')
                sessionPersistence.register({ session_only_prop: 'hello' })
                expect(ssGetSpy).not.toHaveBeenCalled()
            } finally {
                sessionPersistence.clear()
                sessionPersistence.destroy()
            }
        })
    })
})
