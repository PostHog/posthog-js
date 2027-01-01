import { isArray } from '@posthog/core'
import { uuidv7 } from '@posthog/browser-common/utils/uuidv7'
import { fetch, navigator } from '@posthog/browser-common/utils/globals'
import { COOKIELESS_SENTINEL_VALUE, PERSISTENCE_FACEBOOK_CLICK_ID } from '../constants'
import { PostHog } from '../posthog-core'
import type { PostHogConfig } from '../types'
import { createPosthogInstance, createRemoteConfig, requirePostHogInstance } from './helpers/posthog-instance'
import { assignableWindow } from '../utils/globals'
import '../entrypoints/metrics'

vi.mock('@posthog/browser-common/utils/globals', async (importOriginal) => {
    const original = await importOriginal<typeof import('@posthog/browser-common/utils/globals')>()
    return {
        ...original,
        CompressionStream: undefined,
        fetch: vi.fn(),
        navigator: { ...original.navigator, sendBeacon: vi.fn(() => true) },
    }
})

type DeferredResponse = {
    resolve: (response: Response) => void
    url: string
    body: any
}

const parseRequestBody = (init?: RequestInit): any => {
    const raw = init?.body
    if (typeof raw !== 'string') {
        return raw
    }
    if (raw.startsWith('data=')) {
        try {
            const b64 = decodeURIComponent(raw.slice('data='.length))
            return JSON.parse(Buffer.from(b64, 'base64').toString('utf8'))
        } catch {
            return raw
        }
    }
    try {
        return JSON.parse(raw)
    } catch {
        return raw
    }
}

const extractEvents = (calls: any[][]): any[] =>
    calls.flatMap(([, init]) => {
        const body = parseRequestBody(init)
        if (isArray(body)) {
            return body
        }
        if (isArray(body?.batch)) {
            return body.batch
        }
        return body && typeof body === 'object' ? [body] : []
    })

const extractEventNames = (calls: any[][]): string[] =>
    extractEvents(calls)
        .map((item: any) => item?.event)
        .filter(Boolean)

describe('opt_out_capturing() queue, retry, logs, and deduplication discard', () => {
    const mockFetch = vi.mocked(fetch!)
    const mockBeacon = vi.mocked(navigator!.sendBeacon!)
    let instances: PostHog[] = []

    const createClient = async (
        config: Partial<PostHogConfig> = {},
        token = uuidv7(),
        instanceName?: string
    ): Promise<PostHog> => {
        const mergedConfig: Partial<PostHogConfig> = {
            api_host: 'https://test.posthog.com',
            request_batching: true,
            disable_compression: true,
            capture_pageview: false,
            capture_pageleave: false,
            advanced_disable_flags: true,
            disable_session_recording: true,
            opt_out_useragent_filter: true,
            persistence: 'localStorage',
            opt_out_capturing_persistence_type: 'localStorage',
            before_send: (event) => event,
            ...config,
        }
        let posthog: PostHog
        if (instanceName) {
            assignableWindow._POSTHOG_REMOTE_CONFIG = {
                ...assignableWindow._POSTHOG_REMOTE_CONFIG,
                [token]: {
                    config: createRemoteConfig({ autocapture_opt_out: false }),
                    siteApps: [],
                },
            }
            const raw = new PostHog()
            posthog = await new Promise<PostHog>((resolve) =>
                raw.init(
                    token,
                    {
                        disable_surveys: true,
                        disable_conversations: true,
                        ...mergedConfig,
                        loaded: (p) => {
                            mergedConfig.loaded?.(p)
                            resolve(requirePostHogInstance(p))
                        },
                    },
                    instanceName
                )
            )
        } else {
            posthog = await createPosthogInstance(token, mergedConfig)
        }
        instances.push(posthog)
        return posthog
    }

    const jsonResponse = (status: number, body: Record<string, unknown> = {}): Response =>
        ({
            status,
            text: () => Promise.resolve(JSON.stringify(body)),
        }) as Response

    beforeEach(() => {
        instances = []
        localStorage.clear()
        sessionStorage.clear()
        document.cookie.split(';').forEach((cookie) => {
            const name = cookie.split('=')[0]?.trim()
            if (name) {
                document.cookie = `${name}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/`
            }
        })
        mockFetch.mockReset().mockResolvedValue(jsonResponse(200))
        mockBeacon.mockReset().mockReturnValue(true)
        vi.useFakeTimers()
        vi.setSystemTime(new Date('2026-06-01T12:00:00.000Z'))
        vi.spyOn(Math, 'random').mockReturnValue(0.5)
    })

    afterEach(async () => {
        for (const instance of instances) {
            await instance.shutdown()
        }
        vi.restoreAllMocks()
        vi.useRealTimers()
    })

    describe('request_batching: true', () => {
        it('discards pending queued batches and cancels flush timers on opt_out_capturing()', async () => {
            const posthog = await createClient({ request_batching: true })

            posthog.capture('queued_before_opt_out')
            expect(mockFetch).not.toHaveBeenCalled()

            posthog.opt_out_capturing()

            await vi.advanceTimersByTimeAsync(10_000)
            expect(mockFetch).not.toHaveBeenCalled()
            expect(mockBeacon).not.toHaveBeenCalled()

            // Re-opting in must not resurrect discarded events
            posthog.opt_in_capturing({ captureEventName: false })
            await vi.advanceTimersByTimeAsync(10_000)
            expect(mockFetch).not.toHaveBeenCalled()
        })

        it('still delivers an event captured with { send_instantly: true } before opt_out_capturing()', async () => {
            const posthog = await createClient({ request_batching: true })

            posthog.capture('final_event', {}, { send_instantly: true })
            posthog.capture('queued_event')
            posthog.opt_out_capturing()

            await vi.advanceTimersByTimeAsync(10_000)
            expect(extractEventNames(mockFetch.mock.calls)).toEqual(['final_event'])
        })
    })

    describe('request_batching: false & delayed HTTP 500 in-flight failures', () => {
        it('cancels pending retries on opt_out_capturing() with request_batching: false', async () => {
            mockFetch.mockResolvedValueOnce(jsonResponse(500))
            const posthog = await createClient({ request_batching: false })

            posthog.capture('retry_before_opt_out')
            await vi.advanceTimersByTimeAsync(0)
            expect(mockFetch).toHaveBeenCalledTimes(1)
            expect(posthog._retryQueue?.length).toBe(1)

            mockFetch.mockClear()
            posthog.opt_out_capturing()
            expect(posthog._retryQueue?.length).toBe(0)

            await vi.advanceTimersByTimeAsync(60_000)
            window.dispatchEvent(new Event('online'))
            await vi.advanceTimersByTimeAsync(60_000)
            expect(mockFetch).not.toHaveBeenCalled()
            expect(mockBeacon).not.toHaveBeenCalled()
        })

        it('does not re-enqueue an in-flight HTTP 500 arriving after opt_out_capturing()', async () => {
            const pending: DeferredResponse[] = []
            mockFetch.mockImplementation(
                (url, init) =>
                    new Promise<Response>((resolve) => {
                        pending.push({ resolve, url: String(url), body: parseRequestBody(init) })
                    })
            )

            const posthog = await createClient({ request_batching: false })
            posthog.capture('in_flight_failure')
            await vi.advanceTimersByTimeAsync(0)
            expect(pending).toHaveLength(1)

            posthog.opt_out_capturing()
            pending[0].resolve(jsonResponse(500))
            await vi.advanceTimersByTimeAsync(0)

            expect(posthog._retryQueue?.length).toBe(0)
            mockFetch.mockClear()
            await vi.advanceTimersByTimeAsync(60_000)
            expect(mockFetch).not.toHaveBeenCalled()
        })

        it('does not re-enqueue an in-flight HTTP 500 arriving after opt_out_capturing() -> opt_in_capturing()', async () => {
            const pending: DeferredResponse[] = []
            mockFetch.mockImplementation(
                (url, init) =>
                    new Promise<Response>((resolve) => {
                        pending.push({ resolve, url: String(url), body: parseRequestBody(init) })
                    })
            )

            const posthog = await createClient({ request_batching: false })
            posthog.capture('in_flight_before_re_opt_in')
            await vi.advanceTimersByTimeAsync(0)
            expect(pending).toHaveLength(1)

            posthog.opt_out_capturing()
            posthog.opt_in_capturing({ captureEventName: false })

            // Late 500 from pre-opt-out request arrives after opt-in
            pending[0].resolve(jsonResponse(500))
            await vi.advanceTimersByTimeAsync(0)

            expect(posthog._retryQueue?.length).toBe(0)
            mockFetch.mockClear()
            await vi.advanceTimersByTimeAsync(60_000)
            expect(mockFetch).not.toHaveBeenCalled()
        })
    })

    describe('unload & shutdown after opt-out', () => {
        it('sends zero beacons on beforeunload, pagehide, visibilitychange, and shutdown() after opt_out_capturing()', async () => {
            const posthog = await createClient({
                request_batching: true,
                capture_pageleave: true,
            })

            posthog.capture('queued_before_unload')
            posthog.captureLog({ body: 'log before opt-out' })
            posthog.opt_out_capturing()

            Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
            document.dispatchEvent(new Event('visibilitychange'))
            window.dispatchEvent(new Event('beforeunload'))
            window.dispatchEvent(new Event('pagehide'))
            await posthog.shutdown()
            await vi.advanceTimersByTimeAsync(10_000)

            expect(mockFetch).not.toHaveBeenCalled()
            expect(mockBeacon).not.toHaveBeenCalled()
            Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
        })
    })

    describe('optimistic deduplication reset on opt-out', () => {
        it('resets _personProcessingSetOncePropertiesSent and _cachedPersonProperties on opt-out -> opt-in', async () => {
            const posthog = await createClient({
                request_batching: true,
                person_profiles: 'always',
            })

            posthog.capture('first_event_dropped')
            expect(posthog._personProcessingSetOncePropertiesSent).toBe(true)

            posthog.setPersonProperties({ plan: 'pro' }, { signup_source: 'web' })
            expect(posthog._cachedPersonProperties).not.toBeNull()

            posthog.opt_out_capturing()
            expect(posthog._personProcessingSetOncePropertiesSent).toBe(false)
            expect(posthog._cachedPersonProperties).toBeNull()

            posthog.opt_in_capturing({ captureEventName: false })
            posthog.capture('after_opt_in')
            posthog.setPersonProperties({ plan: 'pro' }, { signup_source: 'web' })
            await vi.advanceTimersByTimeAsync(5000)

            const events = extractEvents(mockFetch.mock.calls)
            const afterOptIn = events.find((e) => e.event === 'after_opt_in')
            const setEvent = events.find((e) => e.event === '$set')
            expect(afterOptIn).toBeDefined()
            expect(afterOptIn.$set_once).toBeDefined()
            expect(setEvent).toBeDefined()
            expect(setEvent.properties.$set).toEqual({ plan: 'pro' })
            expect(setEvent.properties.$set_once).toEqual({ signup_source: 'web' })
            expect(events.find((e) => e.event === 'first_event_dropped')).toBeUndefined()
        })

        it('clears persisted $flag_call_reported for $feature_flag_called and $experiment_exposure while preserving _flagCallsPendingCapture and delivery-confirmed metaIdentifiers', async () => {
            const ruleId = '7f3c2a10-8d4e-4b6a-9c21-5e0f1a2b3c4d'
            const flagsPayload = {
                flags: {
                    'checkout-flow': {
                        key: 'checkout-flow',
                        value: 'test',
                        reason: { code: 'experiment_split', condition_index: 0, description: 'Matched rule 1' },
                        metadata: {
                            id: 77,
                            version: 3,
                            config_version: 2,
                            description: null,
                            payload: null,
                            has_experiment: true,
                            rule_type: 'experiment',
                            rule_id: ruleId,
                            variant_key: 'test',
                        },
                    },
                    'beta-ui': {
                        key: 'beta-ui',
                        value: true,
                        reason: { code: 'condition_match', condition_index: 0, description: 'Matched' },
                        metadata: {
                            id: 78,
                            version: 1,
                            config_version: 2,
                            description: null,
                            payload: null,
                            has_experiment: false,
                        },
                    },
                },
                errorsWhileComputingFlags: false,
                requestId: 'req-1',
                evaluatedAt: 1_800_000_000_000,
            }

            mockFetch.mockImplementation((url) => {
                if (String(url).includes('/flags/')) {
                    return Promise.resolve(jsonResponse(200, flagsPayload))
                }
                return Promise.resolve(jsonResponse(200))
            })

            const posthog = await createClient({
                request_batching: true,
                advanced_disable_flags: false,
                advanced_disable_feature_flags_on_first_load: false,
            })
            await vi.advanceTimersByTimeAsync(100)

            // Persist a delivery-confirmed Meta identifier (as written after 2xx)
            posthog.persistence?.register({
                [PERSISTENCE_FACEBOOK_CLICK_ID]: { value: 'fb.1.1700000000000.click123', delivered: true },
            })

            mockFetch.mockClear()

            // Read both flags while opted in (events are queued, not yet flushed)
            expect(posthog.getFeatureFlag('checkout-flow')).toBe('test')
            expect(posthog.getFeatureFlag('beta-ui')).toBe(true)
            expect(mockFetch).not.toHaveBeenCalled()

            // Opt out discards queued flag events and clears $flag_call_reported
            posthog.opt_out_capturing()
            expect(posthog.persistence?.get_property('$flag_call_reported')).toBeUndefined()
            // Delivery-confirmed meta identifier stays intact
            expect(posthog.persistence?.get_property(PERSISTENCE_FACEBOOK_CLICK_ID)).toEqual({
                value: 'fb.1.1700000000000.click123',
                delivered: true,
            })

            // Reading a flag while opted out holds it in _flagCallsPendingCapture
            expect(posthog.getFeatureFlag('beta-ui')).toBe(true)
            // A repeated opt-out must NOT wipe _flagCallsPendingCapture
            posthog.opt_out_capturing()

            // Opt back in: pending beta-ui call is reported AND reading checkout-flow again emits both events
            posthog.opt_in_capturing({ captureEventName: false })
            expect(posthog.getFeatureFlag('checkout-flow')).toBe('test')
            await vi.advanceTimersByTimeAsync(5000)

            const events = extractEvents(mockFetch.mock.calls)
            expect(
                events.filter((e) => e.event === '$feature_flag_called' && e.properties?.$feature_flag === 'beta-ui')
            ).toHaveLength(1)
            expect(
                events.filter(
                    (e) => e.event === '$feature_flag_called' && e.properties?.$feature_flag === 'checkout-flow'
                )
            ).toHaveLength(1)
            expect(
                events.filter(
                    (e) =>
                        e.event === '$experiment_exposure' &&
                        e.properties?.$feature_flag === 'checkout-flow' &&
                        e.properties?.$feature_flag_variant_key === 'test'
                )
            ).toHaveLength(1)
        })

        it('re-emits $feature_flag_called after an in-flight failure is abandoned on opt-out', async () => {
            const pending: DeferredResponse[] = []
            mockFetch.mockImplementation((url, init) => {
                if (String(url).includes('/flags/')) {
                    return Promise.resolve(
                        jsonResponse(200, {
                            featureFlags: { 'beta-ui': true },
                            errorsWhileComputingFlags: false,
                        })
                    )
                }
                return new Promise<Response>((resolve) => {
                    pending.push({ resolve, url: String(url), body: parseRequestBody(init) })
                })
            })

            const posthog = await createClient({
                request_batching: false,
                advanced_disable_flags: false,
                advanced_disable_feature_flags_on_first_load: false,
            })
            await vi.advanceTimersByTimeAsync(100)

            expect(posthog.getFeatureFlag('beta-ui')).toBe(true)
            await vi.advanceTimersByTimeAsync(0)
            expect(pending).toHaveLength(1)

            // Opt out while the $feature_flag_called request is in flight, then fail it with 500
            posthog.opt_out_capturing()
            pending[0].resolve(jsonResponse(500))
            await vi.advanceTimersByTimeAsync(0)
            expect(posthog._retryQueue?.length).toBe(0)

            mockFetch.mockImplementation(() => Promise.resolve(jsonResponse(200)))
            mockFetch.mockClear()

            posthog.opt_in_capturing({ captureEventName: false })
            expect(posthog.getFeatureFlag('beta-ui')).toBe(true)
            await vi.advanceTimersByTimeAsync(5000)

            expect(
                extractEvents(mockFetch.mock.calls).filter(
                    (e) => e.event === '$feature_flag_called' && e.properties?.$feature_flag === 'beta-ui'
                )
            ).toHaveLength(1)
        })
    })

    describe('cookieless_mode', () => {
        it('on_reject: opted-in (non-cookieless) -> rejected discards non-cookieless queues/retries/in-flight failures, then continues cookieless capture', async () => {
            const pending: DeferredResponse[] = []
            mockFetch.mockImplementation(
                (url, init) =>
                    new Promise<Response>((resolve) => {
                        pending.push({ resolve, url: String(url), body: parseRequestBody(init) })
                    })
            )

            const posthog = await createClient({
                cookieless_mode: 'on_reject',
                request_batching: true,
            })
            posthog.opt_in_capturing({ captureEventName: false })
            expect(posthog.get_distinct_id()).not.toBe(COOKIELESS_SENTINEL_VALUE)

            // Queue a batched non-cookieless event and launch an in-flight non-cookieless event
            posthog.capture('non_cookieless_queued')
            posthog.capture('non_cookieless_in_flight', {}, { send_instantly: true })
            await vi.advanceTimersByTimeAsync(0)
            expect(pending).toHaveLength(1)

            // Opt out: discards non-cookieless queue/retries & enters cookieless mode
            posthog.opt_out_capturing()
            expect(posthog.get_distinct_id()).toBe(COOKIELESS_SENTINEL_VALUE)

            // Late HTTP 500 from pre-reject non-cookieless request must NOT re-enqueue
            pending[0].resolve(jsonResponse(500))
            await vi.advanceTimersByTimeAsync(0)
            expect(posthog._retryQueue?.length).toBe(0)

            // Subsequent cookieless capture succeeds and flushes normally
            mockFetch.mockReset().mockResolvedValue(jsonResponse(200))
            posthog.capture('cookieless_after_reject')
            await vi.advanceTimersByTimeAsync(10_000)

            const events = extractEvents(mockFetch.mock.calls)
            expect(events.map((e) => e.event)).toEqual(['cookieless_after_reject'])
            expect(events[0].properties.distinct_id).toBe(COOKIELESS_SENTINEL_VALUE)
        })

        it('on_reject: already cookieless (repeated opt_out_capturing) preserves queued, retrying, and in-flight cookieless events', async () => {
            const pending: DeferredResponse[] = []
            let failNext = true
            mockFetch.mockImplementation((url, init) => {
                if (failNext) {
                    failNext = false
                    return new Promise<Response>((resolve) => {
                        pending.push({ resolve, url: String(url), body: parseRequestBody(init) })
                    })
                }
                return Promise.resolve(jsonResponse(200))
            })

            const posthog = await createClient({
                cookieless_mode: 'on_reject',
                request_batching: true,
            })
            posthog.opt_out_capturing()
            expect(posthog.get_distinct_id()).toBe(COOKIELESS_SENTINEL_VALUE)

            // Capture queued + in-flight cookieless events
            posthog.capture('cookieless_queued')
            posthog.capture('cookieless_in_flight', {}, { send_instantly: true })
            await vi.advanceTimersByTimeAsync(0)
            expect(pending).toHaveLength(1)

            // Repeated opt_out_capturing() while already cookieless must preserve both
            posthog.opt_out_capturing()

            // In-flight cookieless request fails with 500 -> must STILL enqueue retry
            pending[0].resolve(jsonResponse(500))
            await vi.advanceTimersByTimeAsync(0)
            expect(posthog._retryQueue?.length).toBe(1)

            // Both queued batch and retry flush normally
            await vi.advanceTimersByTimeAsync(60_000)
            const names = extractEventNames(mockFetch.mock.calls)
            expect(names).toContain('cookieless_queued')
            expect(names.filter((n) => n === 'cookieless_in_flight').length).toBeGreaterThanOrEqual(2)
        })

        it('on_reject with opt_out_capturing_by_default preserves queued cookieless events on opt_out_capturing()', async () => {
            const posthog = await createClient({
                cookieless_mode: 'on_reject',
                opt_out_capturing_by_default: true,
                request_batching: true,
            })
            expect(posthog.get_distinct_id()).toBe(COOKIELESS_SENTINEL_VALUE)

            posthog.capture('default_cookieless_event')
            posthog.opt_out_capturing()
            await vi.advanceTimersByTimeAsync(5000)

            expect(extractEventNames(mockFetch.mock.calls)).toEqual(['default_cookieless_event'])
        })

        it('on_reject with respect_dnt preserves queued cookieless events on opt_out_capturing()', async () => {
            const originalDnt = navigator?.doNotTrack
            Object.defineProperty(navigator, 'doNotTrack', { value: '1', configurable: true })
            try {
                const posthog = await createClient({
                    cookieless_mode: 'on_reject',
                    respect_dnt: true,
                    request_batching: true,
                })
                expect(posthog.get_distinct_id()).toBe(COOKIELESS_SENTINEL_VALUE)

                posthog.capture('dnt_cookieless_event')
                posthog.opt_out_capturing()
                await vi.advanceTimersByTimeAsync(5000)

                expect(extractEventNames(mockFetch.mock.calls)).toEqual(['dnt_cookieless_event'])
            } finally {
                Object.defineProperty(navigator, 'doNotTrack', { value: originalDnt, configurable: true })
            }
        })

        it('always: opt_out_capturing() is a no-op with warning and preserves queued events', async () => {
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
            const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
            const posthog = await createClient({
                cookieless_mode: 'always',
                request_batching: true,
                debug: true,
            })

            posthog.capture('always_cookieless_event')
            posthog.opt_out_capturing()
            await vi.advanceTimersByTimeAsync(5000)

            expect(warnSpy).toHaveBeenCalled()
            expect(extractEventNames(mockFetch.mock.calls)).toEqual(['always_cookieless_event'])
            logSpy.mockRestore()
        })
    })

    describe('explicit PostHogLogs discard & multi-instance isolation', () => {
        it('discards explicit captureLog and logger queues and timers on opt_out_capturing()', async () => {
            const posthog = await createClient({ request_batching: true })

            posthog.captureLog({ body: 'explicit log 1' })
            posthog.logger.warn('explicit log 2')
            expect((posthog.logs as any)._queue).toHaveLength(2)

            posthog.opt_out_capturing()
            expect((posthog.logs as any)._queue).toHaveLength(0)

            await vi.advanceTimersByTimeAsync(15_000)
            expect(mockFetch).not.toHaveBeenCalled()
            expect(mockBeacon).not.toHaveBeenCalled()
        })

        it('isolates opt-out discard across multiple instances with distinct consent_persistence_name', async () => {
            const instanceA = await createClient({
                request_batching: true,
                consent_persistence_name: 'ph_consent_instance_a',
                persistence_name: 'ph_persist_instance_a',
            })
            const instanceB = await createClient({
                request_batching: true,
                consent_persistence_name: 'ph_consent_instance_b',
                persistence_name: 'ph_persist_instance_b',
            })

            instanceA.capture('event_from_a')
            instanceB.capture('event_from_b')
            instanceA.captureLog({ body: 'log_from_a' })
            instanceB.captureLog({ body: 'log_from_b' })

            instanceA.opt_out_capturing()

            expect(instanceA.has_opted_out_capturing()).toBe(true)
            expect(instanceB.has_opted_out_capturing()).toBe(false)
            expect((instanceA.logs as any)._queue).toHaveLength(0)
            expect((instanceB.logs as any)._queue).toHaveLength(1)

            await vi.advanceTimersByTimeAsync(5000)

            const eventNames = extractEventNames(mockFetch.mock.calls)
            expect(eventNames).toContain('event_from_b')
            expect(eventNames).not.toContain('event_from_a')
        })
    })

    describe('ConsentStatus.PENDING preservation on reset() and clear_opt_in_out_capturing()', () => {
        it.each([
            ['opt_out_capturing_by_default', { opt_out_capturing_by_default: true }],
            ['cookieless_mode: on_reject', { cookieless_mode: 'on_reject' as const }],
            [
                'cookieless_mode: on_reject + opt_out_capturing_by_default',
                { cookieless_mode: 'on_reject' as const, opt_out_capturing_by_default: true },
            ],
        ])('reset() preserves pre-reset queued events and retries under %s', async (_label, extraConfig) => {
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
            try {
                const posthog = await createClient({ request_batching: true, ...extraConfig })
                posthog.opt_in_capturing({ captureEventName: false })

                posthog.capture('pre_reset_queued')
                mockFetch.mockResolvedValueOnce(jsonResponse(500))
                posthog.capture('pre_reset_retrying', {}, { send_instantly: true })
                await vi.advanceTimersByTimeAsync(0)
                expect(posthog._retryQueue?.length).toBe(1)

                mockFetch.mockClear()
                mockFetch.mockResolvedValue(jsonResponse(200))

                posthog.reset()
                expect(posthog.get_explicit_consent_status()).toBe('pending')

                await vi.advanceTimersByTimeAsync(60_000)
                const names = extractEventNames(mockFetch.mock.calls)
                expect(names).toContain('pre_reset_queued')
                expect(names).toContain('pre_reset_retrying')
            } finally {
                warnSpy.mockRestore()
            }
        })

        it.each([
            ['opt_out_capturing_by_default', { opt_out_capturing_by_default: true }],
            ['cookieless_mode: on_reject', { cookieless_mode: 'on_reject' as const }],
        ])(
            'clear_opt_in_out_capturing() preserves pre-clear queued events, retries, and explicit logs while releasing passive console capture under %s',
            async (_label, extraConfig) => {
                const posthog = await createClient({
                    request_batching: true,
                    logs: { captureConsoleLogs: true },
                    ...extraConfig,
                })
                posthog.opt_in_capturing({ captureEventName: false })

                posthog.capture('pre_clear_queued')
                posthog.captureLog({ body: 'pre_clear_explicit_log' })
                ;(posthog.logs as any).captureConsoleLog({ body: 'pre_clear_passive_console_log' })
                mockFetch.mockResolvedValueOnce(jsonResponse(500))
                posthog.capture('pre_clear_retrying', {}, { send_instantly: true })
                await vi.advanceTimersByTimeAsync(0)
                expect(posthog._retryQueue?.length).toBe(1)

                mockFetch.mockClear()
                mockFetch.mockResolvedValue(jsonResponse(200))

                posthog.clear_opt_in_out_capturing()
                expect(posthog.get_explicit_consent_status()).toBe('pending')
                expect((posthog.logs as any)._consoleQueue).toHaveLength(0)
                expect((posthog.logs as any)._queue).toHaveLength(1)

                await vi.advanceTimersByTimeAsync(60_000)
                const names = extractEventNames(mockFetch.mock.calls)
                expect(names).toContain('pre_clear_queued')
                expect(names).toContain('pre_clear_retrying')

                const logUrls = mockFetch.mock.calls.filter(([url]) => String(url).includes('/i/v1/logs'))
                expect(logUrls).toHaveLength(1)
                expect(JSON.stringify(parseRequestBody(logUrls[0][1]))).toContain('pre_clear_explicit_log')
                expect(JSON.stringify(parseRequestBody(logUrls[0][1]))).not.toContain('pre_clear_passive_console_log')
            }
        )
    })

    describe('metrics & web vitals buffer discard on opt-out', () => {
        it('discards buffered metrics and cancels timers on opt_out_capturing()', async () => {
            const posthog = await createClient({ request_batching: true })
            posthog.metrics?.count('pre_opt_out_metric', 1)

            posthog.opt_out_capturing()
            await vi.advanceTimersByTimeAsync(65_000)
            await posthog.metrics?.flush()

            expect(mockFetch).not.toHaveBeenCalled()
        })

        it('discards buffered web vitals on opt_out_capturing() in cookieless_mode: on_reject and on opt-out -> opt-in', async () => {
            let reportFcp: ((metric: any) => void) | undefined
            const prevExtensions = assignableWindow.__PosthogExtensions__
            assignableWindow.__PosthogExtensions__ = {
                ...prevExtensions,
                loadExternalDependency: (_instance, _kind, loaded) => loaded(),
                postHogWebVitalsCallbacksByFlavor: {
                    'web-vitals': {
                        onLCP: vi.fn(),
                        onCLS: vi.fn(),
                        onINP: vi.fn(),
                        onFCP: (cb: any) => {
                            reportFcp = cb
                        },
                    },
                },
            }
            try {
                // 1. cookieless_mode: on_reject — pre-reject FCP with non-cookieless session ID must not leak
                const posthog = await createClient({
                    cookieless_mode: 'on_reject',
                    capture_performance: { web_vitals: true, web_vitals_attribution: false },
                    request_batching: true,
                })
                posthog.opt_in_capturing({ captureEventName: false })
                posthog._onRemoteConfig({
                    ok: true,
                    config: createRemoteConfig({ capturePerformance: { web_vitals: true } }),
                })
                const preRejectSessionId = posthog.get_session_id()
                expect(preRejectSessionId).toBeTruthy()
                expect(reportFcp).toBeDefined()

                reportFcp!({ name: 'FCP', value: 120, id: 'fcp-reject' })
                posthog.opt_out_capturing()

                await vi.advanceTimersByTimeAsync(10_000)
                const events = extractEvents(mockFetch.mock.calls)
                expect(events.filter((e) => e.event === '$web_vitals')).toEqual([])
                expect(JSON.stringify(events)).not.toContain(preRejectSessionId)

                // 2. default mode — opt_out -> opt_in within 5s window must not deliver pre-opt-out FCP
                mockFetch.mockClear()
                reportFcp = undefined
                const posthog2 = await createClient({
                    capture_performance: { web_vitals: true, web_vitals_attribution: false },
                    request_batching: true,
                })
                posthog2._onRemoteConfig({
                    ok: true,
                    config: createRemoteConfig({ capturePerformance: { web_vitals: true } }),
                })
                expect(reportFcp).toBeDefined()
                reportFcp!({ name: 'FCP', value: 150, id: 'fcp-bounce' })
                posthog2.opt_out_capturing()
                posthog2.opt_in_capturing({ captureEventName: false })

                await vi.advanceTimersByTimeAsync(10_000)
                expect(extractEvents(mockFetch.mock.calls).filter((e) => e.event === '$web_vitals')).toEqual([])
            } finally {
                assignableWindow.__PosthogExtensions__ = prevExtensions
            }
        })
    })
})
