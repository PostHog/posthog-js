import { uuidv7 } from '@posthog/browser-common/utils/uuidv7'

import { SurveyEventReceiver } from '@posthog/browser-common/survey-event-receiver'

import { BrowserClientAdapter } from '../extensions/browser-client'
import { createRemoteConfig, requirePostHogInstance } from './helpers/posthog-instance'
import { PostHog } from '../posthog-core'
import { cookieStore, resetCookieStorageSupported } from '../storage'
import type { CaptureResult, PostHogConfig } from '../types'
import { assignableWindow } from '../utils/globals'

// Earlier versions stored SDK state under event property names that PostHog does not store. A value the caller
// registers under one of those names is sent, and SDK state under them is not, whichever path loaded it.

const startClient = async (
    token: string,
    config: Partial<PostHogConfig> = {}
): Promise<{ posthog: PostHog; events: CaptureResult[] }> => {
    const events: CaptureResult[] = []
    assignableWindow._POSTHOG_REMOTE_CONFIG = {
        [token]: { config: createRemoteConfig(), siteApps: [] },
    }
    // Each client is a separate page load: a new instance under its own name, reading the same storage.
    const posthog = await new Promise<PostHog>((resolve) =>
        new PostHog().init(
            token,
            {
                request_batching: false,
                api_host: 'http://localhost',
                disable_surveys: true,
                disable_conversations: true,
                advanced_disable_flags: true,
                ...config,
                before_send: (event) => {
                    if (event) {
                        events.push(event)
                    }
                    return null
                },
                loaded: (instance) => resolve(requirePostHogInstance(instance)),
            },
            'test-' + uuidv7()
        )
    )
    return { posthog, events }
}

const capturedProperties = (client: { posthog: PostHog; events: CaptureResult[] }): Record<string, any> => {
    client.posthog.capture('event')
    return client.events[client.events.length - 1].properties
}

const SDK_STATE_NAMES = [
    '$active_feature_flags',
    '$feature_flag_payloads',
    '$surveys_activated',
    'ph_product_tours',
    '$product_tours_activated',
    '$product_tours_enabled_server_side',
]

describe('SDK state under event property names', () => {
    beforeEach(() => {
        localStorage.clear()
        sessionStorage.clear()
        for (const cookie of document.cookie.split(';')) {
            document.cookie = `${cookie.split('=')[0].trim()}=; max-age=0; path=/`
        }
        resetCookieStorageSupported()
    })

    it('keeps the state an earlier version wrote off events after the caller registered another of those names', async () => {
        const token = uuidv7()
        const first = await startClient(token, { persistence: 'localStorage' })
        first.posthog.register({ $surveys_activated: ['caller-survey'] })
        first.posthog.persistence!.flush?.()

        // An earlier version keeps the keys it does not know and writes its flag state under the old names.
        const storageKey = `ph_${token}_posthog`
        const stored = JSON.parse(localStorage.getItem(storageKey)!)
        localStorage.setItem(
            storageKey,
            JSON.stringify({
                ...stored,
                $enabled_feature_flags: { beta: true },
                $active_feature_flags: ['beta'],
                $feature_flag_payloads: { beta: '{"cta":"Try now"}' },
            })
        )

        const properties = capturedProperties(await startClient(token, { persistence: 'localStorage' }))

        expect(properties.$surveys_activated).toEqual(['caller-survey'])
        expect(properties).not.toHaveProperty('$active_feature_flags')
        expect(properties).not.toHaveProperty('$feature_flag_payloads')
    })

    it('keeps the state from a cookie an earlier version wrote off events when it adopts the cookie', async () => {
        const token = uuidv7()
        cookieStore._set(`ph_${token}_posthog`, {
            distinct_id: 'cookie-user',
            ph_product_tours: [{ id: 'tour-1' }],
            $product_tours_enabled_server_side: true,
            $active_feature_flags: ['beta'],
            $feature_flag_payloads: { beta: '{"cta":"Try now"}' },
        })

        const properties = capturedProperties(
            await startClient(token, { persistence: 'localStorage+cookie', cookieWinsOnConflict: true })
        )

        expect(properties.distinct_id).toBe('cookie-user')
        for (const name of SDK_STATE_NAMES) {
            expect(properties).not.toHaveProperty(name)
        }
    })

    it.each([false, true])(
        'sends a cookie-persisted value the caller registered under one of those names on a fresh subdomain (cookieWinsOnConflict: %s)',
        async (cookieWinsOnConflict) => {
            const token = uuidv7()
            const config: Partial<PostHogConfig> = {
                persistence: 'localStorage+cookie',
                cookieWinsOnConflict,
                cookie_persisted_properties: ['$feature_flag_payloads'],
            }
            const first = await startClient(token, config)
            first.posthog.register({ $feature_flag_payloads: { caller: true } })
            first.posthog.persistence!.flush?.()

            // A sibling subdomain shares the cookie but not localStorage.
            localStorage.clear()
            const sibling = await startClient(token, config)

            expect(capturedProperties(sibling).$feature_flag_payloads).toEqual({ caller: true })
            expect(sibling.posthog.getFeatureFlagPayload('caller')).toBeUndefined()
        }
    )

    it('shares cached flag payloads with a fresh subdomain when the caller lists them in cookie_persisted_properties', async () => {
        const token = uuidv7()
        const config: Partial<PostHogConfig> = {
            persistence: 'localStorage+cookie',
            cookie_persisted_properties: ['$enabled_feature_flags', '$feature_flag_payloads'],
        }
        const first = await startClient(token, config)
        first.posthog.persistence!.register({
            $enabled_feature_flags: { beta: true },
            $feature_flag_payloads: { beta: '{"cta":"Try now"}' },
        })
        first.posthog.persistence!.flush?.()

        // A sibling subdomain shares the cookie but not localStorage.
        localStorage.clear()
        const sibling = await startClient(token, config)

        expect(sibling.posthog.getFeatureFlagPayload('beta')).toEqual({ cta: 'Try now' })
        expect(capturedProperties(sibling)).not.toHaveProperty('$feature_flag_payloads')
    })

    it('ignores entries of cookie_persisted_properties that are not strings', async () => {
        const client = await startClient(uuidv7(), {
            persistence: 'localStorage+cookie',
            cookie_persisted_properties: [false as unknown as string, 'plan'],
        })
        client.posthog.register({ plan: 'pro' })

        expect(capturedProperties(client).plan).toBe('pro')
    })

    it.each([undefined, null])('ignores register calls without properties (%s)', async (properties) => {
        const client = await startClient(uuidv7(), { persistence: 'localStorage' })

        expect(() => client.posthog.register(properties as any)).not.toThrow()
        expect(() => client.posthog.register_once(properties as any)).not.toThrow()
    })

    it.each(
        (['localStorage', 'localStorage+cookie', 'cookie', 'sessionStorage'] as const).flatMap((persistence) =>
            (['register', 'register_once'] as const).map((method) => [persistence, method] as const)
        )
    )('sends values the caller registers under those names after a reload (%s, %s)', async (persistence, method) => {
        const token = uuidv7()
        const callerValues = Object.fromEntries(SDK_STATE_NAMES.map((name) => [name, [`caller-${name}`]]))
        const first = await startClient(token, { persistence })
        first.posthog[method](callerValues)
        first.posthog.persistence!.flush?.()

        const reloaded = await startClient(token, { persistence })

        expect(capturedProperties(reloaded)).toMatchObject(callerValues)
    })

    it('sends a value the caller registers for the session under those names', async () => {
        const client = await startClient(uuidv7(), { persistence: 'localStorage' })
        client.posthog.register_for_session({ $active_feature_flags: ['caller'] })

        expect(capturedProperties(client).$active_feature_flags).toEqual(['caller'])

        client.posthog.unregister_for_session('$active_feature_flags')
        expect(capturedProperties(client)).not.toHaveProperty('$active_feature_flags')
    })

    it('keeps a caller property named like the stored form of one of those names apart from it', async () => {
        const token = uuidv7()
        const first = await startClient(token, { persistence: 'localStorage' })
        first.posthog.register({
            $feature_flag_payloads: { caller: 'plain' },
            '$caller_property/$feature_flag_payloads': { caller: 'prefixed' },
        })
        first.posthog.persistence!.flush?.()

        const reloaded = await startClient(token, { persistence: 'localStorage' })
        expect(capturedProperties(reloaded)).toMatchObject({
            $feature_flag_payloads: { caller: 'plain' },
            '$caller_property/$feature_flag_payloads': { caller: 'prefixed' },
        })

        reloaded.posthog.unregister('$caller_property/$feature_flag_payloads')
        const properties = capturedProperties(reloaded)
        expect(properties.$feature_flag_payloads).toEqual({ caller: 'plain' })
        expect(properties).not.toHaveProperty('$caller_property/$feature_flag_payloads')
    })

    it('sends and unregisters a caller property an earlier version stored with the prefix in its name', async () => {
        const token = uuidv7()
        const first = await startClient(token, { persistence: 'localStorage' })
        first.posthog.persistence!.flush?.()
        const storageKey = `ph_${token}_posthog`
        localStorage.setItem(
            storageKey,
            JSON.stringify({ ...JSON.parse(localStorage.getItem(storageKey)!), '$caller_property/plan': 'pro' })
        )

        const reloaded = await startClient(token, { persistence: 'localStorage' })
        const properties = capturedProperties(reloaded)
        expect(properties['$caller_property/plan']).toBe('pro')
        expect(properties).not.toHaveProperty('plan')

        reloaded.posthog.unregister('$caller_property/plan')
        expect(capturedProperties(reloaded)).not.toHaveProperty('$caller_property/plan')
    })

    it('registers a caller property whose name repeats the prefix many times', async () => {
        const name = '$caller_property/'.repeat(200000) + '$feature_flag_payloads'
        const client = await startClient(uuidv7(), { persistence: 'memory' })
        client.posthog.register({ [name]: 'deep' })

        expect(capturedProperties(client)[name]).toBe('deep')
    })

    it('stops sending a value the caller unregisters', async () => {
        const client = await startClient(uuidv7(), { persistence: 'localStorage' })
        client.posthog.register({ $feature_flag_payloads: { caller: true } })
        client.posthog.unregister('$feature_flag_payloads')

        expect(capturedProperties(client)).not.toHaveProperty('$feature_flag_payloads')
    })

    it('stores survey activations under the name earlier versions use, which PostHog does not store', () => {
        // An earlier version sends `$surveys_activated` from storage on every event, so any other name would reach
        // the event store after a rollback.
        const props: Record<string, unknown> = { $surveys_activated: ['survey-1'], $surveys_activated_session: 'old' }
        const instance = {
            persistence: {
                props,
                register: (values: Record<string, unknown>) => Object.assign(props, values),
                unregister: (key: string) => delete props[key],
                get_property: (key: string) => props[key],
            },
            onSessionId: (callback: (sessionId: string) => void) => {
                callback('new')
                return () => {}
            },
        } as unknown as PostHog
        const receiver = new SurveyEventReceiver(new BrowserClientAdapter(instance), instance)

        expect(props).toEqual({ $surveys_activated: [] })
        receiver.dispose()
    })
})
