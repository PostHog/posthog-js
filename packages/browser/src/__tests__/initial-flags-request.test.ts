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
const FLAGS_LATENCY_MS = 50
const REFRESH_INTERVAL_MS = 5 * 60 * 1000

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

    it.each<[string, Partial<PostHogConfig>, Page]>([
        // Preloaded, because this option also turns off the request for the config.
        ['advanced_disable_flags', { advanced_disable_flags: true }, { preloadConfig: true }],
        ['advanced_disable_feature_flags', { advanced_disable_feature_flags: true }, {}],
        ['advanced_disable_feature_flags_on_first_load', { advanced_disable_feature_flags_on_first_load: true }, {}],
        ['a project without flags', {}, { remoteConfig: { hasFeatureFlags: false } }],
    ])('is not sent with %s', async (_, config, page) => {
        const onReloading = vi.fn()
        const posthog = await loadPage(
            { bootstrap: BOOTSTRAP, loaded: (ph) => ph.on('featureFlagsReloading', onReloading), ...config },
            page
        )
        posthog.updateFlags({ 'new-search': true }, undefined, { merge: true })
        await settle()

        expect(flagsRequests).toHaveLength(0)
        expect(onReloading).not.toHaveBeenCalled()
        expect(read(posthog, 'checkout-copy')).toBe('bootstrapped')
        expect(read(posthog, 'new-search')).toBe(true)
    })

    it.each<[string, number, (posthog: PostHog) => void]>([
        ['identify() is queued', 1, (posthog) => posthog.identify('user-1')],
        ['group() is running', 30, (posthog) => posthog.group('company', 'acme')],
        ['reset({ bootstrap }) has finished', 200, (posthog) => posthog.reset({ bootstrap: BOOTSTRAP })],
    ])('is not sent when the request of %s as the config arrives', async (_, configLatencyMs, requestFlags) => {
        const posthog = await loadPage({ bootstrap: BOOTSTRAP }, { configLatencyMs })
        requestFlags(posthog)
        await settle()

        expect(flagsRequests).toHaveLength(1)
        expect(flagsRequests[0].distinct_id).toBe(posthog.get_distinct_id())
    })

    it('is not repeated when the config loads again', async () => {
        const posthog = await loadPage({ bootstrap: BOOTSTRAP })
        await settle()
        // Session replay does this when its stored config is too old.
        new RemoteConfigLoader(posthog).load()
        await settle()

        expect(flagsRequests).toHaveLength(1)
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

    describe('when it fails and an earlier page stored a response', () => {
        const returnToPage = async (failure: typeof flagsResponse, page?: Page): Promise<PostHog> => {
            const visitor: Partial<PostHogConfig> = {
                persistence: 'localStorage',
                persistence_name: 'returning-visitor',
            }
            await loadPage(visitor)
            await settle()
            flagsRequests = []
            flagsResponse = failure
            return loadPage({ ...visitor, bootstrap: BOOTSTRAP }, page)
        }

        it.each([
            ['blocked', { statusCode: 0 }],
            ['answered with an error', { statusCode: 500, json: {} }],
        ])('keeps the bootstrapped flags until a later request fails (%s)', async (_, failure) => {
            const posthog = await returnToPage(failure)
            await settle()
            expect(flagsRequests).not.toHaveLength(0)
            expect(read(posthog, 'checkout-copy')).toBe('bootstrapped')

            await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS)
            expect(read(posthog, 'checkout-copy')).toBe('from-server')
        })

        it.each<[string, number, number, unknown[]]>([
            ['queued as the config arrives', 1, 0, ['bootstrapped', 'from-server']],
            ['made while the request runs', 10, 30, ['bootstrapped', 'bootstrapped', 'from-server']],
        ])(
            'uses the stored response once a request for identify() fails (%s)',
            async (_, configLatencyMs, delay, values) => {
                const posthog = await returnToPage({ statusCode: 500, json: {} }, { configLatencyMs })
                const seen: unknown[] = []
                posthog.onFeatureFlags(() => seen.push(read(posthog, 'checkout-copy')))
                await vi.advanceTimersByTimeAsync(delay)
                posthog.identify('user-1')
                await settle()

                expect(seen).toEqual(values)
            }
        )
    })
})
