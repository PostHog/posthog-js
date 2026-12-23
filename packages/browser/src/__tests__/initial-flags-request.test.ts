import { uuidv7 } from '@posthog/browser-common/utils/uuidv7'
import { PostHog } from '../posthog-core'
import { RemoteConfigLoader } from '../remote-config'
import type { PostHogConfig, RemoteConfig } from '../types'
import { assignableWindow } from '../utils/globals'
import { createPosthogInstance, createRemoteConfig } from './helpers/posthog-instance'

// The `/flags` request of a page load, from `posthog.init` to a stubbed network.

const BOOTSTRAP = { featureFlags: { 'checkout-copy': 'bootstrapped' } }
const SERVER_FLAGS = {
    statusCode: 200,
    json: {
        flags: {
            'checkout-copy': { key: 'checkout-copy', enabled: true, variant: 'from-server' },
            'new-search': { key: 'new-search', enabled: true },
        },
        requestId: 'request-1',
    },
}
const BLOCKED = { statusCode: 0 }
const FLAGS_LATENCY_MS = 50

type Page = { remoteConfig?: Partial<RemoteConfig>; configLatencyMs?: number; preloadConfig?: boolean }

describe('the /flags request on page load', () => {
    let flagsRequests: Record<string, any>[]
    let flagsResponse: { statusCode: number; json?: any }

    const loadPage = async (config: Partial<PostHogConfig>, page: Page = {}): Promise<PostHog> => {
        const { remoteConfig = {}, configLatencyMs = 10, preloadConfig = false } = page
        vi.spyOn(PostHog.prototype, '_send_request').mockImplementation(({ url, data, callback }) => {
            if (url.includes('/flags/')) {
                flagsRequests.push(data as Record<string, any>)
                setTimeout(() => callback?.(flagsResponse), FLAGS_LATENCY_MS)
            } else if (url.endsWith('/config')) {
                const json = createRemoteConfig({ hasFeatureFlags: true, ...remoteConfig })
                setTimeout(() => callback?.({ statusCode: 200, json }), configLatencyMs)
            }
        })
        return createPosthogInstance(
            uuidv7(),
            {
                persistence: 'memory',
                capture_pageview: false,
                ...config,
                loaded: (ph) => {
                    if (!preloadConfig) {
                        assignableWindow._POSTHOG_REMOTE_CONFIG = undefined
                    }
                    config.loaded?.(ph)
                },
            },
            { hasFeatureFlags: true, ...remoteConfig }
        )
    }
    const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(5_000)
    const read = (posthog: PostHog, key: string) => posthog.getFeatureFlag(key, { send_event: false })

    beforeEach(() => {
        vi.useFakeTimers()
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        flagsRequests = []
        flagsResponse = SERVER_FLAGS
    })

    afterEach(() => {
        vi.restoreAllMocks()
        vi.useRealTimers()
        assignableWindow._POSTHOG_REMOTE_CONFIG = undefined
        window.localStorage.clear()
    })

    it.each([
        ['fetched', false],
        ['preloaded', true],
    ])('replaces the bootstrapped flags and adds the missing ones when the config is %s', async (_, preloadConfig) => {
        const seen: Record<string, unknown>[] = []
        const posthog = await loadPage({ bootstrap: BOOTSTRAP }, { preloadConfig })
        posthog.onFeatureFlags((_flags, variants) => seen.push(variants))

        expect(read(posthog, 'checkout-copy')).toBe('bootstrapped')
        expect(read(posthog, 'new-search')).toBeUndefined()
        await settle()

        expect(flagsRequests).toHaveLength(1)
        expect(read(posthog, 'checkout-copy')).toBe('from-server')
        expect(read(posthog, 'new-search')).toBe(true)
        expect(seen).toEqual([
            { 'checkout-copy': 'bootstrapped' },
            { 'checkout-copy': 'from-server', 'new-search': true },
        ])
    })

    it('is sent after updateFlags(), which gives values but does not turn requests off', async () => {
        const posthog = await loadPage({})
        posthog.updateFlags({ 'checkout-copy': 'injected' })
        expect(read(posthog, 'checkout-copy')).toBe('injected')
        await settle()

        expect(flagsRequests).toHaveLength(1)
        expect(read(posthog, 'checkout-copy')).toBe('from-server')
    })

    describe.each([
        ['fetched', false],
        ['preloaded', true],
    ])('turned off, with the config %s', (_, preloadConfig) => {
        it.each<[string, Partial<PostHogConfig>, Partial<RemoteConfig>]>([
            ['advanced_disable_flags', { advanced_disable_flags: true }, {}],
            ['advanced_disable_feature_flags', { advanced_disable_feature_flags: true }, {}],
            [
                'advanced_disable_feature_flags_on_first_load',
                { advanced_disable_feature_flags_on_first_load: true },
                {},
            ],
            ['a project without flags', {}, { hasFeatureFlags: false }],
        ])('is not sent with %s', async (_option, config, remoteConfig) => {
            const posthog = await loadPage({ bootstrap: BOOTSTRAP, ...config }, { remoteConfig, preloadConfig })
            posthog.updateFlags({ 'new-search': true }, undefined, { merge: true })
            await settle()

            expect(flagsRequests).toHaveLength(0)
            expect(read(posthog, 'checkout-copy')).toBe('bootstrapped')
            expect(read(posthog, 'new-search')).toBe(true)
        })
    })

    describe.each([
        ['is queued', 1],
        ['is in flight', 30],
        ['has finished', 200],
    ])('when a request %s as the config arrives', (_, configLatencyMs) => {
        it.each<[string, (posthog: PostHog) => void]>([
            ['identify()', (posthog) => posthog.identify('user-1')],
            ['group()', (posthog) => posthog.group('company', 'acme')],
            ['reloadFeatureFlags()', (posthog) => posthog.reloadFeatureFlags()],
            ['setPersonPropertiesForFlags()', (posthog) => posthog.setPersonPropertiesForFlags({ plan: 'pro' })],
            ['reset({ bootstrap })', (posthog) => posthog.reset({ bootstrap: BOOTSTRAP })],
        ])('sends no second one after %s', async (_call, requestFlags) => {
            const posthog = await loadPage({ bootstrap: BOOTSTRAP }, { configLatencyMs })
            requestFlags(posthog)
            await settle()

            expect(flagsRequests).toHaveLength(1)
            expect(flagsRequests[0].distinct_id).toBe(posthog.get_distinct_id())
        })
    })

    it.each([
        ['answered', SERVER_FLAGS, 'from-server'],
        ['failed', { statusCode: 500, json: {} }, 'bootstrapped'],
    ])('is not repeated when the config loads again after the request %s', async (_, response, value) => {
        flagsResponse = response
        const posthog = await loadPage({ bootstrap: BOOTSTRAP })
        await settle()
        // Session replay does this when its stored config is too old.
        new RemoteConfigLoader(posthog).load()
        await settle()

        expect(flagsRequests).toHaveLength(1)
        expect(read(posthog, 'checkout-copy')).toBe(value)
    })

    it.each<[string, Partial<PostHogConfig>, ((posthog: PostHog) => void)?]>([
        ['consent is pending', { opt_out_capturing_by_default: true }],
        ['the visitor opted out', {}, (posthog) => posthog.opt_out_capturing()],
        ['the site is cookieless', { cookieless_mode: 'always' }],
        ['a cookieless choice is pending', { cookieless_mode: 'on_reject' }],
    ])('is the same as without bootstrapped flags when %s', async (_, config, act) => {
        const summary: unknown[] = []
        for (const bootstrap of [{}, BOOTSTRAP]) {
            flagsRequests = []
            const posthog = await loadPage({ ...config, bootstrap, get_device_id: () => 'device-1' })
            act?.(posthog)
            await settle()
            summary.push(flagsRequests.map(({ distinct_id, $device_id }) => ({ distinct_id, $device_id })))
        }

        expect(summary[0]).toHaveLength(1)
        expect(summary[1]).toEqual(summary[0])
    })

    it('keeps the flags that this page bootstrapped when requests are always blocked', async () => {
        flagsResponse = BLOCKED
        const visit = (value: string): Promise<PostHog> =>
            loadPage({
                persistence: 'localStorage',
                persistence_name: 'returning-visitor',
                bootstrap: { featureFlags: { 'checkout-copy': value } },
            })
        await visit('first-visit')
        await settle()
        const secondVisit = await visit('second-visit')
        await settle()

        expect(flagsRequests.length).toBeGreaterThan(1)
        expect(read(secondVisit, 'checkout-copy')).toBe('second-visit')
    })
})
