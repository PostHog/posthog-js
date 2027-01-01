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

    describe('cross-tab opt-out', () => {
        it('discards queued events, retries, and unload beacons when another tab opts out', async () => {
            const token = uuidv7()
            const tabA = await createClient({ request_batching: true, capture_pageleave: true }, token, `tabA-${token}`)
            const tabB = await createClient({ request_batching: true }, token, `tabB-${token}`)

            tabA.capture('tab_a_queued')
            mockFetch.mockResolvedValueOnce(jsonResponse(500))
            tabA.capture('tab_a_retrying', {}, { send_instantly: true })
            await vi.advanceTimersByTimeAsync(0)
            expect(tabA._retryQueue?.length).toBe(1)

            mockFetch.mockClear()
            mockFetch.mockResolvedValue(jsonResponse(200))

            // Tab B opts out
            tabB.opt_out_capturing()

            // Tab A's flush interval, retry poller, reconnect, visibilitychange, pagehide, and shutdown send nothing
            await vi.advanceTimersByTimeAsync(60_000)
            window.dispatchEvent(new Event('online'))
            Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
            document.dispatchEvent(new Event('visibilitychange'))
            window.dispatchEvent(new Event('pagehide'))
            await tabA.shutdown()
            await vi.advanceTimersByTimeAsync(10_000)

            expect(mockFetch).not.toHaveBeenCalled()
            expect(mockBeacon).not.toHaveBeenCalled()
            Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
        })

        it('discards pre-opt-out events when another tab opts out and opts back in before Tab A flushes, while allowing post-opt-in events', async () => {
            const token = uuidv7()
            const tabA = await createClient({ request_batching: true }, token, `tabA-${token}`)
            const tabB = await createClient({ request_batching: true }, token, `tabB-${token}`)

            tabA.capture('tab_a_before_cross_tab_opt_out')
            await vi.advanceTimersByTimeAsync(500)

            // Tab B opts out and immediately opts back in before Tab A's flush interval elapses
            tabB.opt_out_capturing()
            await vi.advanceTimersByTimeAsync(100)
            tabB.opt_in_capturing({ captureEventName: false })

            // Tab A's timer fires — optedOutAt() changed, so pre-opt-out batch must be discarded
            await vi.advanceTimersByTimeAsync(5000)
            expect(extractEventNames(mockFetch.mock.calls)).not.toContain('tab_a_before_cross_tab_opt_out')

            // A new event captured in Tab A after Tab B opted back in IS delivered
            mockFetch.mockClear()
            tabA.capture('tab_a_after_re_opt_in')
            await vi.advanceTimersByTimeAsync(5000)
            expect(extractEventNames(mockFetch.mock.calls)).toEqual(['tab_a_after_re_opt_in'])
        })

        it('suppresses in-flight HTTP 500 retry when another tab opted out and back in mid-flight', async () => {
            const pending: DeferredResponse[] = []
            mockFetch.mockImplementation(
                (url, init) =>
                    new Promise<Response>((resolve) => {
                        pending.push({ resolve, url: String(url), body: parseRequestBody(init) })
                    })
            )

            const token = uuidv7()
            const tabA = await createClient({ request_batching: false }, token, `tabA-${token}`)
            const tabB = await createClient({ request_batching: false }, token, `tabB-${token}`)

            tabA.capture('tab_a_in_flight')
            await vi.advanceTimersByTimeAsync(0)
            expect(pending).toHaveLength(1)

            vi.advanceTimersByTime(100)
            tabB.opt_out_capturing()
            tabB.opt_in_capturing({ captureEventName: false })

            pending[0].resolve(jsonResponse(500))
            await vi.advanceTimersByTimeAsync(0)

            expect(tabA._retryQueue?.length).toBe(0)
            mockFetch.mockClear()
            await vi.advanceTimersByTimeAsync(60_000)
            expect(mockFetch).not.toHaveBeenCalled()
        })
    })

    describe('cross-tab logs, reconciliation, feature flags, unload/shutdown, and metrics', () => {
        it('discards queued explicit and console logs on cross-tab opt-out and cross-tab opt-out -> opt-in before 3s timer fires', async () => {
            const token = uuidv7()
            const tabA = await createClient({ request_batching: true }, token, `tabA-logs-${token}`)
            const tabB = await createClient({ request_batching: true }, token, `tabB-logs-${token}`)

            // Cross-tab opt-out while stayed opted out
            tabA.captureLog({ body: 'log_before_cross_tab_opt_out' })
            ;(tabA.logs as any).captureConsoleLog({ body: 'console_before_cross_tab_opt_out' })
            tabB.opt_out_capturing()

            await vi.advanceTimersByTimeAsync(5000)
            expect(mockFetch).not.toHaveBeenCalled()
            expect((tabA.logs as any)._queue).toHaveLength(0)
            expect((tabA.logs as any)._consoleQueue).toHaveLength(0)

            // Opt back in, queue a new log, then Tab B opts out AND opts back in before 3s timer fires
            vi.advanceTimersByTime(100)
            tabA.opt_in_capturing({ captureEventName: false })
            tabA.captureLog({ body: 'log_before_bounce' })

            vi.advanceTimersByTime(100)
            tabB.opt_out_capturing()
            tabB.opt_in_capturing({ captureEventName: false })

            await vi.advanceTimersByTimeAsync(5000)
            expect(mockFetch).not.toHaveBeenCalled()

            // A new log captured after reconciliation delivers normally
            tabA.captureLog({ body: 'log_after_bounce' })
            await vi.advanceTimersByTimeAsync(5000)
            const logCalls = mockFetch.mock.calls.filter(([url]) => String(url).includes('/i/v1/logs'))
            expect(logCalls).toHaveLength(1)
            expect(JSON.stringify(parseRequestBody(logCalls[0][1]))).toContain('log_after_bounce')
        })

        it('reconciles unseen cross-tab opt-out at start of opt_in_capturing() and clear_opt_in_out_capturing() without falsely discarding post-transition events', async () => {
            const token = uuidv7()
            const tabA = await createClient({ request_batching: true }, token, `tabA-optin-${token}`)
            const tabB = await createClient({ request_batching: true }, token, `tabB-optin-${token}`)

            tabA.capture('stale_before_tab_b_opt_out')
            tabB.opt_out_capturing()

            // Tab A calls opt_in_capturing() directly without flushing first
            tabA.opt_in_capturing({ captureEventName: false })
            tabA.capture('fresh_after_tab_a_opt_in')
            tabA.captureLog({ body: 'fresh_log_after_tab_a_opt_in' })

            await vi.advanceTimersByTimeAsync(5000)
            const names = extractEventNames(mockFetch.mock.calls)
            expect(names).not.toContain('stale_before_tab_b_opt_out')
            expect(names).toEqual(['fresh_after_tab_a_opt_in'])
            expect(mockFetch.mock.calls.some(([url]) => String(url).includes('/i/v1/logs'))).toBe(true)

            // Same check for clear_opt_in_out_capturing()
            mockFetch.mockClear()
            vi.advanceTimersByTime(100)
            tabA.capture('stale_before_clear')
            tabB.opt_out_capturing()

            tabA.clear_opt_in_out_capturing()
            tabA.capture('fresh_after_clear')
            await vi.advanceTimersByTimeAsync(5000)

            const afterClearNames = extractEventNames(mockFetch.mock.calls)
            expect(afterClearNames).not.toContain('stale_before_clear')
            expect(afterClearNames).toEqual(['fresh_after_clear'])
        })

        it('does not falsely discard post-opt-in events when exiting cookieless_mode: on_reject after another tab opted out', async () => {
            const token = uuidv7()
            const tabA = await createClient(
                { request_batching: true, cookieless_mode: 'on_reject', opt_out_capturing_by_default: true },
                token,
                `tabA-cookieless-exit-${token}`
            )
            const tabB = await createClient(
                { request_batching: true, cookieless_mode: 'on_reject', opt_out_capturing_by_default: true },
                token,
                `tabB-cookieless-exit-${token}`
            )

            // Tab A starts cookieless with no _out_at; Tab B writes _out_at
            tabB.opt_out_capturing()
            tabA.opt_in_capturing({ captureEventName: false })
            tabA.capture('opted_in_after_cookieless')

            await vi.advanceTimersByTimeAsync(5000)
            expect(extractEventNames(mockFetch.mock.calls)).toEqual(['opted_in_after_cookieless'])
        })

        it('reconciles cross-tab opt-out -> opt-in before reading/writing FLAG_CALL_REPORTED on getFeatureFlag, getFeatureFlagResult, and isFeatureEnabled', async () => {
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

            const token = uuidv7()
            const tabA = await createClient(
                {
                    request_batching: true,
                    advanced_disable_flags: false,
                    advanced_disable_feature_flags_on_first_load: false,
                },
                token,
                `tabA-flags-${token}`
            )
            const tabB = await createClient({ request_batching: true }, token, `tabB-flags-${token}`)
            await vi.advanceTimersByTimeAsync(100)
            mockFetch.mockClear()

            // Tab A reads flag while opted in (queued, not yet flushed)
            expect(tabA.getFeatureFlag('checkout-flow')).toBe('test')
            expect(tabA.isFeatureEnabled('beta-ui')).toBe(true)

            // Tab B opts out AND opts back in before Tab A flushes
            vi.advanceTimersByTime(100)
            tabB.opt_out_capturing()
            tabB.opt_in_capturing({ captureEventName: false })

            // Tab A reads both flags twice after bounce: first read reconciles & emits once,
            // second read MUST NOT emit duplicates (FLAG_CALL_REPORTED marker must survive)
            expect(tabA.getFeatureFlagResult('checkout-flow')?.variant).toBe('test')
            expect(tabA.getFeatureFlag('checkout-flow')).toBe('test')
            expect(tabA.isFeatureEnabled('beta-ui')).toBe(true)
            expect(tabA.isFeatureEnabled('beta-ui')).toBe(true)

            await vi.advanceTimersByTimeAsync(5000)

            const events = extractEvents(mockFetch.mock.calls)
            expect(
                events.filter(
                    (e) => e.event === '$feature_flag_called' && e.properties?.$feature_flag === 'checkout-flow'
                )
            ).toHaveLength(1)
            expect(
                events.filter(
                    (e) => e.event === '$experiment_exposure' && e.properties?.$feature_flag === 'checkout-flow'
                )
            ).toHaveLength(1)
            expect(
                events.filter((e) => e.event === '$feature_flag_called' && e.properties?.$feature_flag === 'beta-ui')
            ).toHaveLength(1)
        })

        it('captures $pageleave on unload and preserves sessionRecording.dispose() flush after cross-tab opt-out -> opt-in, while discarding pre-opt-out queues', async () => {
            const token = uuidv7()
            const tabA = await createClient(
                { request_batching: true, capture_pageleave: true },
                token,
                `tabA-unload-bounce-${token}`
            )
            const tabB = await createClient({ request_batching: true }, token, `tabB-unload-bounce-${token}`)

            tabA.capture('stale_before_bounce')
            vi.advanceTimersByTime(100)
            tabB.opt_out_capturing()
            tabB.opt_in_capturing({ captureEventName: false })

            // Unload in Tab A should discard stale_before_bounce but STILL capture & beacon $pageleave
            window.dispatchEvent(new Event('pagehide'))
            expect(mockBeacon).toHaveBeenCalled()
            const rawBeaconPayloads = mockBeacon.mock.calls.map(([, body]) => body)

            // shutdown() after cross-tab opt-out -> opt-in must NOT pass { discardBufferedEvents: true }
            const tabC = await createClient({ request_batching: true }, token, `tabC-shutdown-bounce-${token}`)
            const disposeSpy = vi.fn()
            tabC.sessionRecording = { dispose: disposeSpy, discardOnOptOut: vi.fn() } as any

            tabC.capture('stale_before_shutdown_bounce')
            vi.advanceTimersByTime(100)
            tabB.opt_out_capturing()
            tabB.opt_in_capturing({ captureEventName: false })

            await tabC.shutdown()
            expect(disposeSpy).toHaveBeenCalledWith(undefined)

            vi.useRealTimers()
            const beaconBodies = await Promise.all(
                rawBeaconPayloads.map(async (body) => {
                    const text =
                        body instanceof Blob
                            ? await new Promise<string>((resolve, reject) => {
                                  const reader = new FileReader()
                                  reader.onload = () => resolve(String(reader.result))
                                  reader.onerror = reject
                                  reader.readAsText(body)
                              })
                            : String(body)
                    try {
                        return JSON.parse(Buffer.from(text, 'base64').toString('utf8'))
                    } catch {
                        return parseRequestBody({ body: text })
                    }
                })
            )
            const serializedBeacons = JSON.stringify(beaconBodies)
            expect(serializedBeacons).not.toContain('stale_before_bounce')
            expect(serializedBeacons).toContain('$pageleave')
        })

        it('sends zero beacons on unload and shutdown in cookieless_mode: on_reject when another tab rejects from non-cookieless', async () => {
            const token = uuidv7()
            const tabA = await createClient(
                { request_batching: true, capture_pageleave: true, cookieless_mode: 'on_reject' },
                token,
                `tabA-onreject-unload-${token}`
            )
            const tabB = await createClient(
                { request_batching: true, cookieless_mode: 'on_reject' },
                token,
                `tabB-onreject-unload-${token}`
            )
            tabA.opt_in_capturing({ captureEventName: false })
            tabA.capture('non_cookieless_before_reject')
            tabB.opt_out_capturing()

            window.dispatchEvent(new Event('pagehide'))
            await tabA.shutdown()
            await vi.advanceTimersByTimeAsync(10_000)

            expect(mockFetch).not.toHaveBeenCalled()
            expect(mockBeacon).not.toHaveBeenCalled()
        })

        it('discards buffered metrics on cross-tab opt-out across visibilitychange, 60s timer, explicit flush(), and retry-later', async () => {
            const token = uuidv7()
            const tabA = await createClient({ request_batching: true }, token, `tabA-metrics-${token}`)
            const tabB = await createClient({ request_batching: true }, token, `tabB-metrics-${token}`)

            // 1. visibilitychange flush after cross-tab opt-out
            tabA.metrics?.count('orders_created', 1)
            tabB.opt_out_capturing()

            Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
            document.dispatchEvent(new Event('visibilitychange'))
            await vi.advanceTimersByTimeAsync(0)
            expect(mockFetch).not.toHaveBeenCalled()
            Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })

            // 2. 60s timer flush after cross-tab opt-out
            vi.advanceTimersByTime(100)
            tabA.opt_in_capturing({ captureEventName: false })
            tabA.metrics?.count('timer_metric', 2)
            tabB.opt_out_capturing()

            await vi.advanceTimersByTimeAsync(65_000)
            expect(mockFetch).not.toHaveBeenCalled()

            // 3. In-flight retryable 500 callback after cross-tab opt-out must not re-arm retry timer
            const pending: DeferredResponse[] = []
            mockFetch.mockImplementation(
                (url, init) =>
                    new Promise<Response>((resolve) => {
                        pending.push({ resolve, url: String(url), body: parseRequestBody(init) })
                    })
            )

            vi.advanceTimersByTime(100)
            tabA.opt_in_capturing({ captureEventName: false })
            tabA.metrics?.count('in_flight_metric', 3)
            const flushPromise = tabA.metrics?.flush()
            await vi.advanceTimersByTimeAsync(0)
            expect(pending).toHaveLength(1)

            tabB.opt_out_capturing()
            pending[0].resolve(jsonResponse(500))
            await flushPromise

            mockFetch.mockClear()
            await vi.advanceTimersByTimeAsync(300_000)
            expect(mockFetch).not.toHaveBeenCalled()
        })

        it('delivers fresh logs and metrics captured after a cross-tab opt-out -> opt-in bounce, cross-tab opt-out -> reset(), and cross-tab cookieless_mode: on_reject', async () => {
            const token = uuidv7()
            const tabA = await createClient({ request_batching: true }, token, `tabA-fresh-${token}`)
            const tabB = await createClient({ request_batching: true }, token, `tabB-fresh-${token}`)

            // 1. Cross-tab opt-out -> opt-in bounce without any prior capture/flush in Tab A
            vi.advanceTimersByTime(100)
            tabB.opt_out_capturing()
            tabB.opt_in_capturing({ captureEventName: false })

            tabA.captureLog({ body: 'fresh_capture_log_after_bounce' })
            tabA.logger.info('fresh_logger_info_after_bounce')
            ;(tabA.logs as any).captureConsoleLog({ body: 'fresh_console_log_after_bounce' })
            tabA.metrics?.count('fresh_metric_after_bounce', 1)
            await vi.advanceTimersByTimeAsync(5000)
            await tabA.metrics?.flush()

            const bounceLogBodies = JSON.stringify(
                mockFetch.mock.calls
                    .filter(([u]) => String(u).includes('/i/v1/logs'))
                    .map(([, init]) => parseRequestBody(init))
            )
            const bounceMetricBodies = JSON.stringify(
                mockFetch.mock.calls
                    .filter(([u]) => String(u).includes('/i/v1/metrics'))
                    .map(([, init]) => parseRequestBody(init))
            )
            expect(bounceLogBodies).toContain('fresh_capture_log_after_bounce')
            expect(bounceLogBodies).toContain('fresh_logger_info_after_bounce')
            expect(bounceLogBodies).toContain('fresh_console_log_after_bounce')
            expect(bounceMetricBodies).toContain('fresh_metric_after_bounce')

            // 2. Cross-tab opt-out followed by reset() in Tab A under default config
            mockFetch.mockClear()
            vi.advanceTimersByTime(100)
            tabB.opt_out_capturing()
            tabA.reset()

            tabA.captureLog({ body: 'fresh_capture_log_after_reset' })
            tabA.logger.info('fresh_logger_info_after_reset')
            ;(tabA.logs as any).captureConsoleLog({ body: 'fresh_console_log_after_reset' })
            tabA.metrics?.count('fresh_metric_after_reset', 1)
            await vi.advanceTimersByTimeAsync(5000)
            await tabA.metrics?.flush()

            const resetLogBodies = JSON.stringify(
                mockFetch.mock.calls
                    .filter(([u]) => String(u).includes('/i/v1/logs'))
                    .map(([, init]) => parseRequestBody(init))
            )
            const resetMetricBodies = JSON.stringify(
                mockFetch.mock.calls
                    .filter(([u]) => String(u).includes('/i/v1/metrics'))
                    .map(([, init]) => parseRequestBody(init))
            )
            expect(resetLogBodies).toContain('fresh_capture_log_after_reset')
            expect(resetLogBodies).toContain('fresh_logger_info_after_reset')
            expect(resetLogBodies).toContain('fresh_console_log_after_reset')
            expect(resetMetricBodies).toContain('fresh_metric_after_reset')

            // 3. Cross-tab cookieless_mode: 'on_reject' rejection from non-cookieless state
            mockFetch.mockClear()
            const rejectToken = uuidv7()
            const tabA3 = await createClient(
                { cookieless_mode: 'on_reject', request_batching: true },
                rejectToken,
                `tabA-fresh-reject-${rejectToken}`
            )
            const tabB3 = await createClient(
                { cookieless_mode: 'on_reject', request_batching: true },
                rejectToken,
                `tabB-fresh-reject-${rejectToken}`
            )
            tabA3.opt_in_capturing({ captureEventName: false })
            tabA3.captureLog({ body: 'stale_pre_reject_log' })
            tabA3.metrics?.count('stale_pre_reject_metric', 1)

            vi.advanceTimersByTime(100)
            tabB3.opt_out_capturing()

            tabA3.captureLog({ body: 'fresh_cookieless_log' })
            tabA3.logger.info('fresh_cookieless_logger_info')
            ;(tabA3.logs as any).captureConsoleLog({ body: 'fresh_cookieless_console_log' })
            tabA3.metrics?.count('fresh_cookieless_metric', 1)
            expect(tabA3.get_distinct_id()).toBe(COOKIELESS_SENTINEL_VALUE)

            await vi.advanceTimersByTimeAsync(5000)
            await tabA3.metrics?.flush()

            const rejectLogBodies = JSON.stringify(
                mockFetch.mock.calls
                    .filter(([u]) => String(u).includes('/i/v1/logs'))
                    .map(([, init]) => parseRequestBody(init))
            )
            const rejectMetricBodies = JSON.stringify(
                mockFetch.mock.calls
                    .filter(([u]) => String(u).includes('/i/v1/metrics'))
                    .map(([, init]) => parseRequestBody(init))
            )
            expect(rejectLogBodies).not.toContain('stale_pre_reject_log')
            expect(rejectLogBodies).toContain('fresh_cookieless_log')
            expect(rejectLogBodies).toContain('fresh_cookieless_logger_info')
            expect(rejectLogBodies).toContain('fresh_cookieless_console_log')
            expect(rejectMetricBodies).not.toContain('stale_pre_reject_metric')
            expect(rejectMetricBodies).toContain('fresh_cookieless_metric')
        })

        it('discards buffered and retrying metrics on 60s timer and in-flight 500 callback across cross-tab cookieless_mode: on_reject and cross-tab opt-out -> opt-in bounce', async () => {
            // 1. cookieless_mode: 'on_reject' — 60s timer flush
            const token1 = uuidv7()
            const tabA1 = await createClient({ cookieless_mode: 'on_reject' }, token1, `tabA-m1-${token1}`)
            const tabB1 = await createClient({ cookieless_mode: 'on_reject' }, token1, `tabB-m1-${token1}`)
            tabA1.opt_in_capturing({ captureEventName: false })
            tabA1.metrics?.count('pre_reject_timer_metric', 1)
            tabB1.opt_out_capturing()

            await vi.advanceTimersByTimeAsync(65_000)
            expect(mockFetch).not.toHaveBeenCalled()

            // 2. cookieless_mode: 'on_reject' — in-flight 500 retry callback
            const pendingReject: DeferredResponse[] = []
            mockFetch.mockImplementation(
                (url, init) =>
                    new Promise<Response>((resolve) => {
                        pendingReject.push({ resolve, url: String(url), body: parseRequestBody(init) })
                    })
            )
            const token2 = uuidv7()
            const tabA2 = await createClient({ cookieless_mode: 'on_reject' }, token2, `tabA-m2-${token2}`)
            const tabB2 = await createClient({ cookieless_mode: 'on_reject' }, token2, `tabB-m2-${token2}`)
            tabA2.opt_in_capturing({ captureEventName: false })
            tabA2.metrics?.count('pre_reject_inflight_metric', 1)
            const rejectFlushPromise = tabA2.metrics?.flush()
            await vi.advanceTimersByTimeAsync(0)
            expect(pendingReject).toHaveLength(1)

            tabB2.opt_out_capturing()
            pendingReject[0].resolve(jsonResponse(500))
            await rejectFlushPromise

            mockFetch.mockClear()
            await vi.advanceTimersByTimeAsync(300_000)
            expect(mockFetch).not.toHaveBeenCalled()

            // 3. Cross-tab opt-out -> opt-in bounce — 60s timer flush
            mockFetch.mockReset().mockResolvedValue(jsonResponse(200))
            const token3 = uuidv7()
            const tabA3 = await createClient({}, token3, `tabA-m3-${token3}`)
            const tabB3 = await createClient({}, token3, `tabB-m3-${token3}`)
            tabA3.metrics?.count('pre_bounce_timer_metric', 1)
            vi.advanceTimersByTime(100)
            tabB3.opt_out_capturing()
            tabB3.opt_in_capturing({ captureEventName: false })

            await vi.advanceTimersByTimeAsync(65_000)
            expect(mockFetch).not.toHaveBeenCalled()

            // 4. Cross-tab opt-out -> opt-in bounce — in-flight 500 retry callback
            const pendingBounce: DeferredResponse[] = []
            mockFetch.mockImplementation(
                (url, init) =>
                    new Promise<Response>((resolve) => {
                        pendingBounce.push({ resolve, url: String(url), body: parseRequestBody(init) })
                    })
            )
            const token4 = uuidv7()
            const tabA4 = await createClient({}, token4, `tabA-m4-${token4}`)
            const tabB4 = await createClient({}, token4, `tabB-m4-${token4}`)
            tabA4.metrics?.count('pre_bounce_inflight_metric', 1)
            const bounceFlushPromise = tabA4.metrics?.flush()
            await vi.advanceTimersByTimeAsync(0)
            expect(pendingBounce).toHaveLength(1)

            vi.advanceTimersByTime(100)
            tabB4.opt_out_capturing()
            tabB4.opt_in_capturing({ captureEventName: false })
            pendingBounce[0].resolve(jsonResponse(500))
            await bounceFlushPromise

            mockFetch.mockClear()
            await vi.advanceTimersByTimeAsync(300_000)
            expect(mockFetch).not.toHaveBeenCalled()
        })

        it('reconciles cross-tab opt-out -> opt-in before checking _cachedPersonProperties in setPersonProperties() and same-ID identify()', async () => {
            // 1. Direct setPersonProperties()
            const token1 = uuidv7()
            const tabA1 = await createClient(
                { request_batching: true, person_profiles: 'always' },
                token1,
                `tabA-set-${token1}`
            )
            const tabB1 = await createClient({ request_batching: true }, token1, `tabB-set-${token1}`)

            tabA1.setPersonProperties({ plan: 'pro' })
            vi.advanceTimersByTime(100)
            tabB1.opt_out_capturing()
            tabB1.opt_in_capturing({ captureEventName: false })

            tabA1.setPersonProperties({ plan: 'pro' })
            await vi.advanceTimersByTimeAsync(5000)

            const setEvents1 = extractEvents(mockFetch.mock.calls).filter((e) => e.event === '$set')
            expect(setEvents1).toHaveLength(1)
            expect(setEvents1[0].properties.$set).toEqual({ plan: 'pro' })

            // 2. Same-ID identify(id, props)
            mockFetch.mockClear()
            const token2 = uuidv7()
            const tabA2 = await createClient(
                { request_batching: true, person_profiles: 'always' },
                token2,
                `tabA-id-${token2}`
            )
            const tabB2 = await createClient({ request_batching: true }, token2, `tabB-id-${token2}`)

            tabA2.identify('user_123')
            await vi.advanceTimersByTimeAsync(5000)
            mockFetch.mockClear()

            tabA2.identify('user_123', { plan: 'enterprise' })
            vi.advanceTimersByTime(100)
            tabB2.opt_out_capturing()
            tabB2.opt_in_capturing({ captureEventName: false })

            tabA2.identify('user_123', { plan: 'enterprise' })
            await vi.advanceTimersByTimeAsync(5000)

            const setEvents2 = extractEvents(mockFetch.mock.calls).filter((e) => e.event === '$set')
            expect(setEvents2).toHaveLength(1)
            expect(setEvents2[0].properties.$set).toEqual({ plan: 'enterprise' })
        })

        it('does not resurrect deleted cookies or localStorage on cross-tab opt-out under opt_out_persistence_by_default or cookieless_mode: on_reject', async () => {
            for (const extraConfig of [
                { opt_out_persistence_by_default: true },
                { cookieless_mode: 'on_reject' as const },
            ]) {
                mockFetch.mockImplementation((url) => {
                    if (String(url).includes('/flags/')) {
                        return Promise.resolve(
                            jsonResponse(200, { featureFlags: { 'beta-ui': true }, errorsWhileComputingFlags: false })
                        )
                    }
                    return Promise.resolve(jsonResponse(200))
                })

                const token = uuidv7()
                const storageKey = `ph_${token}_posthog`
                const baseConfig: Partial<PostHogConfig> = {
                    request_batching: true,
                    persistence: 'localStorage+cookie',
                    advanced_disable_flags: false,
                    advanced_disable_feature_flags_on_first_load: false,
                    ...extraConfig,
                }
                const tabA = await createClient(baseConfig, token, `tabA-persist-${token}`)
                const tabB = await createClient(baseConfig, token, `tabB-persist-${token}`)
                tabA.opt_in_capturing({ captureEventName: false })
                tabB.opt_in_capturing({ captureEventName: false })
                await vi.advanceTimersByTimeAsync(100)
                mockFetch.mockClear()

                expect(tabA.getFeatureFlag('beta-ui')).toBe(true)
                expect(localStorage.getItem(storageKey)).not.toBeNull()

                tabB.opt_out_capturing()
                expect(localStorage.getItem(storageKey)).toBeNull()
                expect(document.cookie).not.toContain(storageKey)

                await vi.advanceTimersByTimeAsync(5000)

                expect(localStorage.getItem(storageKey)).toBeNull()
                expect(document.cookie).not.toContain(storageKey)
                expect(tabA.persistence?.get_property('$flag_call_reported')).toBeUndefined()
            }
        })

        it('does not re-run full opt-out teardown on repeated opted-out flag, log, and metric calls', async () => {
            const posthog = await createClient({ request_batching: true })
            posthog.opt_out_capturing()

            const retryDiscardSpy = vi.spyOn(posthog._retryQueue!, 'discard')
            const requestDiscardSpy = vi.spyOn(posthog._requestQueue!, 'discard')

            for (let i = 0; i < 5; i++) {
                posthog.isFeatureEnabled('beta-ui')
                posthog.captureLog({ body: 'opted out log' })
                posthog.metrics?.count('opted_out_metric', 1)
            }

            expect(retryDiscardSpy).not.toHaveBeenCalled()
            expect(requestDiscardSpy).not.toHaveBeenCalled()
        })

        it('discards buffered heatmap points on cross-tab cookieless_mode: on_reject', async () => {
            const token = uuidv7()
            const tabA = await createClient(
                { cookieless_mode: 'on_reject', capture_heatmaps: true, request_batching: true },
                token,
                `tabA-hm-${token}`
            )
            const tabB = await createClient(
                { cookieless_mode: 'on_reject', request_batching: true },
                token,
                `tabB-hm-${token}`
            )
            tabA.opt_in_capturing({ captureEventName: false })

            document.body.dispatchEvent(new MouseEvent('click', { clientX: 42, clientY: 84, bubbles: true }))
            tabB.opt_out_capturing()

            await vi.advanceTimersByTimeAsync(10_000)
            const heatmaps = extractEvents(mockFetch.mock.calls).filter((e) => e.event === '$$heatmap')
            expect(heatmaps).toEqual([])
        })
    })
})
