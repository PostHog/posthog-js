// @vitest-environment-options {"url":"http://app.example.com/"}
import { uuidv7 } from '@posthog/browser-common/utils/uuidv7'
import { document } from '@posthog/browser-common/utils/globals'
import { PostHog } from '../posthog-core'
import { PostHogConfig } from '../types'
import { defaultPostHog, requirePostHogInstance } from './helpers/posthog-instance'

const CONSENT_COOKIE = '__ph_opt_in_out_testtoken'

// a host-only cookie and a cross-subdomain one with the same name are two cookies, so changing
// cross_subdomain_cookie can leave both behind
describe('consent cookies when cross_subdomain_cookie changes', () => {
    const create = async (cross_subdomain_cookie: boolean, config: Partial<PostHogConfig> = {}) =>
        new Promise<PostHog>((resolve) =>
            defaultPostHog().init(
                'testtoken',
                {
                    opt_out_capturing_persistence_type: 'cookie',
                    cross_subdomain_cookie,
                    ...config,
                    loaded: (posthog) => resolve(requirePostHogInstance(posthog)),
                },
                uuidv7()
            )!
        )

    const consentCookies = () =>
        document!.cookie
            .split(';')
            .map((c) => c.trim())
            .filter((c) => c.startsWith(CONSENT_COOKIE + '='))

    const clearCookies = () => {
        for (const cookie of document!.cookie.split(';')) {
            const name = cookie.split('=')[0].trim()
            if (name) {
                document!.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`
                document!.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/; domain=.example.com`
            }
        }
    }

    beforeEach(() => {
        clearCookies()
        console.error = vi.fn()
        console.warn = vi.fn()
    })

    afterEach(clearCookies)

    it('opts out when cross_subdomain_cookie was turned on after opting in', async () => {
        const before = await create(false)
        before.opt_in_capturing()

        const after = await create(true)
        after.opt_out_capturing()

        expect(after.has_opted_out_capturing()).toBe(true)
        expect(consentCookies()).toHaveLength(1)
        // and a page load later
        expect((await create(true)).has_opted_out_capturing()).toBe(true)
    })

    it('opts out when cross_subdomain_cookie was turned off after opting in', async () => {
        const before = await create(true)
        before.opt_in_capturing()

        const after = await create(false)
        after.opt_out_capturing()

        expect(after.has_opted_out_capturing()).toBe(true)
        expect((await create(false)).has_opted_out_capturing()).toBe(true)
    })

    it('leaves the cross-subdomain cookie in place when cross_subdomain_cookie is turned off', async () => {
        const before = await create(true)
        before.opt_in_capturing()

        const after = await create(false)
        after.opt_out_capturing()

        // the shared cookie belongs to every subdomain, so only the opt-out is added next to it
        expect(consentCookies().sort()).toEqual([`${CONSENT_COOKIE}=0`, `${CONSENT_COOKIE}=1`])
    })

    it('opts in again after an opt-out stored under the old setting', async () => {
        const before = await create(false)
        before.opt_out_capturing()

        const after = await create(true)
        after.opt_in_capturing()

        expect(after.has_opted_out_capturing()).toBe(false)
        expect(consentCookies()).toEqual([`${CONSENT_COOKIE}=1`])
        expect((await create(true)).has_opted_out_capturing()).toBe(false)
    })

    it('clears an opt-out stored under the old setting', async () => {
        const before = await create(false)
        before.opt_out_capturing()

        const after = await create(true)
        after.clear_opt_in_out_capturing()

        expect(after.has_opted_out_capturing()).toBe(false)
        expect(consentCookies()).toEqual([])
    })

    it('treats an opt-out in either cookie as opted out, whichever the browser lists first', async () => {
        document!.cookie = `${CONSENT_COOKIE}=1; path=/; domain=.example.com`
        document!.cookie = `${CONSENT_COOKIE}=0; path=/`
        const first = await create(false)
        expect(first.has_opted_out_capturing()).toBe(true)

        clearCookies()
        document!.cookie = `${CONSENT_COOKIE}=0; path=/`
        document!.cookie = `${CONSENT_COOKIE}=1; path=/; domain=.example.com`
        expect((await create(false)).has_opted_out_capturing()).toBe(true)
    })

    it('behaves as before when cross_subdomain_cookie did not change', async () => {
        for (const crossSubdomain of [true, false]) {
            const posthog = await create(crossSubdomain)
            posthog.opt_in_capturing()
            expect(posthog.has_opted_out_capturing()).toBe(false)
            posthog.opt_out_capturing()
            expect(posthog.has_opted_out_capturing()).toBe(true)
            expect(consentCookies()).toEqual([`${CONSENT_COOKIE}=0`])
            clearCookies()
        }
    })
})
