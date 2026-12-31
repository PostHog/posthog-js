import { uuidv7 } from '@posthog/browser-common/utils/uuidv7'
import type { PostHog } from '../posthog-core'
import type { CaptureResult, PostHogConfig } from '../types'
import { createPosthogInstance } from './helpers/posthog-instance'

// The config version 2 flag events through the real capture pipeline: super properties, minimal
// events, `before_send`, consent and identity. `flag-events.spec.ts` in browser-common covers which
// reads send which event, and `released-flags.test.ts` covers the released behaviour around them.

const FLAG = 'pricing-page'
const RULE = '7f3c2a10-8d4e-4b6a-9c21-5e0f1a2b3c4d'
const REQUEST_ID = '5d1e2f30-4a5b-4c6d-8e7f-90a1b2c3d4e5'
const EVALUATED_AT = 1_800_000_000_000

const EXPOSURE = '$experiment_exposure'
const FLAG_CALLED = '$feature_flag_called'

const ATTRIBUTION = {
    $feature_flag_config_version: 2,
    $feature_flag_reason_code: 'experiment_split',
    $feature_flag_rule_id: RULE,
    $feature_flag_rule_type: 'experiment',
    $feature_flag_variant_key: 'annual-first',
}

type RecordOptions = { key?: string; hasExperiment?: boolean; configVersion?: number }

const record = (code: string, value: unknown, rule: Record<string, unknown>, options: RecordOptions = {}): object => ({
    key: options.key ?? FLAG,
    value,
    reason: { code, condition_index: 0, description: 'Matched rule 1' },
    metadata: {
        id: 77,
        version: 3,
        config_version: options.configVersion ?? 2,
        description: null,
        payload: null,
        has_experiment: options.hasExperiment ?? true,
        ...rule,
    },
})

const split = (options: RecordOptions = {}): object =>
    record(
        'experiment_split',
        'annual',
        { rule_type: 'experiment', rule_id: RULE, variant_key: 'annual-first' },
        options
    )

const response = (records: any[], envelope: Record<string, unknown> = {}): Record<string, unknown> => ({
    flags: Object.fromEntries(records.map((flag) => [flag.key, flag])),
    errorsWhileComputingFlags: false,
    requestId: REQUEST_ID,
    evaluatedAt: EVALUATED_AT,
    ...envelope,
})

type Client = {
    posthog: PostHog
    /** Every event that reached `before_send`, as it was then. */
    events: CaptureResult[]
    /** The bodies of the `/flags` requests. */
    requests: unknown[]
    /** Answers the next `/flags` requests with `body`. */
    answer(body: Record<string, unknown>): void
    load(body: Record<string, unknown>): Promise<void>
    reported(): Record<string, string[]>
}

async function startClient(
    config: Partial<PostHogConfig> = {},
    beforeSend: (event: CaptureResult) => CaptureResult | null = (event) => event
): Promise<Client> {
    const events: CaptureResult[] = []
    const requests: unknown[] = []
    let nextBody: Record<string, unknown> = {}
    const posthog = await createPosthogInstance(uuidv7(), {
        advanced_disable_feature_flags_on_first_load: true,
        opt_out_useragent_filter: true,
        capture_pageview: false,
        persistence: 'localStorage',
        before_send: (event: CaptureResult | null) => {
            if (!event) {
                return event
            }
            events.push(JSON.parse(JSON.stringify(event)))
            return beforeSend(event)
        },
        ...config,
    })
    posthog._send_request = (options): void => {
        if (options.url.includes('/flags/')) {
            requests.push(options.data)
            options.callback?.({ statusCode: 200, json: JSON.parse(JSON.stringify(nextBody)) })
        }
    }
    return {
        posthog,
        events,
        requests,
        answer(body): void {
            nextBody = body
        },
        async load(body): Promise<void> {
            nextBody = body
            posthog.reloadFeatureFlags()
            await vi.advanceTimersByTimeAsync(10)
        },
        reported: () => JSON.parse(JSON.stringify(posthog.get_property('$flag_call_reported') ?? {})),
    }
}

const named = (events: CaptureResult[], name: string, key: string = FLAG): CaptureResult[] =>
    events.filter((event) => event.event === name && event.properties.$feature_flag === key)

const flagEventNames = (events: CaptureResult[]): string[] =>
    events.map((event) => event.event).filter((name) => name === FLAG_CALLED || name === EXPOSURE)

describe('config version 2 flag events in posthog-js', () => {
    beforeEach(() => {
        vi.useFakeTimers()
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        vi.spyOn(console, 'error').mockImplementation(() => {})
        vi.spyOn(console, 'info').mockImplementation(() => {})
        vi.spyOn(console, 'log').mockImplementation(() => {})
    })

    afterEach(() => {
        vi.restoreAllMocks()
        vi.useRealTimers()
    })

    it('sends the call and the exposure of a split as two events of one capture identity', async () => {
        const client = await startClient()
        client.posthog.identify('visitor-42')
        client.posthog.group('company', 'acme')
        await client.load(response([split()]))
        client.events.length = 0

        expect(client.posthog.getFeatureFlag(FLAG)).toBe('annual')

        expect(client.events.map((event) => event.event)).toEqual([FLAG_CALLED, EXPOSURE])
        const [called, exposure] = client.events as [CaptureResult, CaptureResult]
        expect(called.properties).toMatchObject({
            $feature_flag: FLAG,
            $feature_flag_response: 'annual',
            ...ATTRIBUTION,
        })
        expect(called.properties).not.toHaveProperty('$feature_flag_reason')
        expect(exposure.properties).toMatchObject({
            $feature_flag: FLAG,
            $feature_flag_response: 'annual',
            $feature_flag_variant_key: 'annual-first',
            $feature_flag_rule_id: RULE,
            locally_evaluated: false,
            $feature_flag_id: 77,
            $feature_flag_version: 3,
            $feature_flag_request_id: REQUEST_ID,
            $feature_flag_evaluated_at: EVALUATED_AT,
        })
        for (const name of ['$feature_flag_config_version', '$feature_flag_reason_code', '$feature_flag_rule_type']) {
            expect(exposure.properties).not.toHaveProperty(name)
        }
        // The same distinct ID, groups, session and person-processing setting, and another UUID.
        for (const name of [
            'distinct_id',
            '$groups',
            '$session_id',
            '$window_id',
            '$process_person_profile',
            'token',
        ]) {
            expect([name, exposure.properties[name]]).toEqual([name, called.properties[name]])
        }
        expect(exposure.properties.distinct_id).toBe('visitor-42')
        expect(exposure.properties.$groups).toEqual({ company: 'acme' })
        expect(exposure.uuid).toBeTruthy()
        expect(exposure.uuid).not.toBe(called.uuid)
    })

    it('stores both dedupe keys with the reported calls, and a new page sends neither event again', async () => {
        const persistenceName = `exposure-${uuidv7()}`
        const client = await startClient({ persistence_name: persistenceName })
        await client.load(response([split()]))
        client.posthog.getFeatureFlag(FLAG)

        expect(client.reported()).toEqual({
            [FLAG]: [
                JSON.stringify(['annual', [], 2, 'experiment_split', RULE, 'experiment', 'annual-first']),
                JSON.stringify(['$experiment_exposure', [], 2, RULE, 'annual-first']),
            ],
        })

        const nextPage = await startClient({ persistence_name: persistenceName })
        expect(nextPage.posthog.getFeatureFlag(FLAG)).toBe('annual')
        expect(nextPage.events).toEqual([])
    })

    describe('super properties', () => {
        const REGISTERED = {
            plan: 'scale',
            // Names that a config version 2 flag event sets itself, or never carries.
            $feature_flag_config_version: 1,
            $feature_flag_reason_code: 'registered',
            $feature_flag_rule_id: 'registered',
            $feature_flag_rule_type: 'registered',
            $feature_flag_variant_key: 'registered',
            $feature_flag_reason: 'registered',
            $feature_flag_forced_variant: true,
            $feature_flag_experiment_id: 301,
            $experiment_exposure_source: 'registered',
        }

        it('cannot change the attribution of a split, or add what its events never carry', async () => {
            const client = await startClient()
            client.posthog.register(REGISTERED)
            await client.load(response([split()]))

            client.posthog.getFeatureFlag(FLAG)

            const [called, exposure] = client.events as [CaptureResult, CaptureResult]
            expect(called.properties).toMatchObject({ plan: 'scale', ...ATTRIBUTION })
            for (const name of [
                '$feature_flag_reason',
                '$feature_flag_forced_variant',
                '$feature_flag_experiment_id',
            ]) {
                expect(called.properties).not.toHaveProperty(name)
            }
            expect(exposure.properties).toMatchObject({
                plan: 'scale',
                $feature_flag_variant_key: 'annual-first',
                $feature_flag_rule_id: RULE,
            })
            for (const name of [
                '$feature_flag_config_version',
                '$feature_flag_reason_code',
                '$feature_flag_rule_type',
                '$experiment_exposure_source',
                '$feature_flag_experiment_id',
                '$feature_flag_forced_variant',
            ]) {
                expect(exposure.properties).not.toHaveProperty(name)
            }
        })

        it('cannot add a rule to the call of a record that names none', async () => {
            const client = await startClient()
            client.posthog.register(REGISTERED)
            await client.load(response([record('no_rule_match', false, {})]))

            client.posthog.getFeatureFlag(FLAG)

            const called = named(client.events, FLAG_CALLED)[0]!
            expect(called.properties).toMatchObject({
                $feature_flag_config_version: 2,
                $feature_flag_reason_code: 'no_rule_match',
            })
            for (const name of ['$feature_flag_rule_id', '$feature_flag_rule_type', '$feature_flag_variant_key']) {
                expect(called.properties).not.toHaveProperty(name)
            }
            expect(named(client.events, EXPOSURE)).toEqual([])
        })

        it('still apply to config version 1 calls and to other events', async () => {
            const client = await startClient()
            client.posthog.register(REGISTERED)
            await client.load(response([record('condition_match', 'annual', {}, { configVersion: 1 })]))

            client.posthog.getFeatureFlag(FLAG)
            client.posthog.capture('another-event')

            const called = named(client.events, FLAG_CALLED)[0]!
            expect(called.properties).toMatchObject({
                ...REGISTERED,
                // The call's own reason wins over the registered one, as before.
                $feature_flag_reason: 'Matched rule 1',
            })
            expect(client.events.find((event) => event.event === 'another-event')!.properties).toMatchObject(REGISTERED)
        })
    })

    describe('minimal events', () => {
        it('a minimal config version 2 call keeps its attribution, and its exposure stays full', async () => {
            const client = await startClient()
            client.posthog.register({ plan: 'scale' })
            // No experiment links to the rule yet, so the call is minimal while the split assigns a variant.
            await client.load(response([split({ hasExperiment: false })], { minimalFlagCalledEvents: true }))

            client.posthog.getFeatureFlag(FLAG)

            const [called, exposure] = client.events as [CaptureResult, CaptureResult]
            expect(called.properties).toMatchObject({
                $feature_flag: FLAG,
                $feature_flag_response: 'annual',
                $feature_flag_has_experiment: false,
                ...ATTRIBUTION,
            })
            expect(called.properties).not.toHaveProperty('plan')
            expect(called.properties).not.toHaveProperty('$feature_flag_reason')
            expect(called.properties).not.toHaveProperty('$current_url_search')
            expect(exposure.properties).toMatchObject({ plan: 'scale', $feature_flag_variant_key: 'annual-first' })
            expect(exposure.properties).toHaveProperty('$lib_version')
        })

        it('a minimal config version 2 call keeps the listed properties and its attribution', async () => {
            const client = await startClient()
            client.posthog.register({ plan: 'scale', environment: 'staging' })
            await client.load(
                response([split({ hasExperiment: false })], { minimalFlagCalledEventsKeep: ['environment'] })
            )

            client.posthog.getFeatureFlag(FLAG)

            const called = named(client.events, FLAG_CALLED)[0]!
            expect(called.properties).toMatchObject({ environment: 'staging', ...ATTRIBUTION })
            expect(called.properties).not.toHaveProperty('plan')
        })

        it('a minimal config version 1 call drops super properties named like the attribution', async () => {
            const client = await startClient()
            client.posthog.register({ $feature_flag_rule_id: RULE, $feature_flag_config_version: 2 })
            await client.load(
                response([record('condition_match', true, {}, { configVersion: 1, hasExperiment: false })], {
                    minimalFlagCalledEvents: true,
                })
            )

            client.posthog.getFeatureFlag(FLAG)

            const called = named(client.events, FLAG_CALLED)[0]!
            expect(called.properties).toMatchObject({ $feature_flag: FLAG, $feature_flag_reason: 'Matched rule 1' })
            expect(called.properties).not.toHaveProperty('$feature_flag_rule_id')
            expect(called.properties).not.toHaveProperty('$feature_flag_config_version')
        })

        it('a minimal config version 1 call keeps a listed super property named like the attribution', async () => {
            const client = await startClient()
            client.posthog.register({ $feature_flag_variant_key: 'registered', $feature_flag_rule_id: RULE })
            await client.load(
                response([record('condition_match', true, {}, { configVersion: 1, hasExperiment: false })], {
                    minimalFlagCalledEventsKeep: ['$feature_flag_variant_key'],
                })
            )

            client.posthog.getFeatureFlag(FLAG)

            const called = named(client.events, FLAG_CALLED)[0]!
            expect(called.properties).toMatchObject({ $feature_flag_variant_key: 'registered' })
            expect(called.properties).not.toHaveProperty('$feature_flag_rule_id')
        })
    })

    describe('before_send', () => {
        it('sees both events and may still change them', async () => {
            const client = await startClient({}, (event) => {
                event.properties.changed = event.event
                return event
            })
            const sent: CaptureResult[] = []
            client.posthog._addCaptureHook((_name, event) => {
                if (event) {
                    sent.push(event)
                }
            })
            await client.load(response([split()]))

            client.posthog.getFeatureFlag(FLAG)

            expect(sent.map((event) => [event.event, event.properties.changed])).toEqual([
                [FLAG_CALLED, FLAG_CALLED],
                [EXPOSURE, EXPOSURE],
            ])
        })

        it.each([FLAG_CALLED, EXPOSURE])('a hook that throws for %s keeps no key for it', async (failing) => {
            let failures = 1
            const client = await startClient({}, (event) => {
                if (event.event === failing && failures > 0) {
                    failures--
                    throw new Error('before_send failed')
                }
                return event
            })
            const sent: string[] = []
            client.posthog._addCaptureHook((name) => sent.push(name))
            await client.load(response([split()]))

            expect(client.posthog.getFeatureFlag(FLAG)).toBe('annual')
            const other = failing === FLAG_CALLED ? EXPOSURE : FLAG_CALLED
            expect(sent).toEqual([other])

            // The next read sends the event whose hook threw, and only that one.
            client.posthog.getFeatureFlag(FLAG)
            client.posthog.getFeatureFlag(FLAG)
            expect(sent).toEqual([other, failing])
        })

        it('a hook that discards an event keeps its key', async () => {
            const client = await startClient({}, (event) => (event.event === EXPOSURE ? null : event))
            await client.load(response([split()]))

            client.posthog.getFeatureFlag(FLAG)
            client.posthog.getFeatureFlag(FLAG)

            expect(flagEventNames(client.events)).toEqual([FLAG_CALLED, EXPOSURE])
        })
    })

    describe('consent', () => {
        it('a read while opted out sends and stores nothing, and both events are sent after the opt-in', async () => {
            const client = await startClient()
            await client.load(response([split()]))
            client.posthog.opt_out_capturing()

            expect(client.posthog.getFeatureFlag(FLAG)).toBe('annual')
            expect(client.events).toEqual([])
            expect(client.reported()).toEqual({})

            client.posthog.opt_in_capturing({ captureEventName: false })
            client.posthog.capture('after-opt-in')

            expect(flagEventNames(client.events)).toEqual([FLAG_CALLED, EXPOSURE])
            client.posthog.getFeatureFlag(FLAG)
            expect(flagEventNames(client.events)).toEqual([FLAG_CALLED, EXPOSURE])
        })

        it('an opt-out while the call is captured does not lose the exposure', async () => {
            let optsOut = true
            const page: { posthog?: PostHog } = {}
            const client = await startClient({}, (event) => {
                if (event.event === FLAG_CALLED && optsOut) {
                    optsOut = false
                    page.posthog?.opt_out_capturing()
                }
                return event
            })
            page.posthog = client.posthog
            await client.load(response([split()]))

            client.posthog.getFeatureFlag(FLAG)
            // The exposure was dropped, so its key is not kept.
            expect(flagEventNames(client.events)).toEqual([FLAG_CALLED])
            expect(client.reported()[FLAG] ?? []).not.toContain(
                JSON.stringify(['$experiment_exposure', [], 2, RULE, 'annual-first'])
            )

            client.posthog.opt_in_capturing({ captureEventName: false })
            client.posthog.capture('after-opt-in')

            expect(flagEventNames(client.events).filter((name) => name === EXPOSURE)).toEqual([EXPOSURE])
        })
    })

    describe('identity', () => {
        it('identify and reset clear both dedupe keys', async () => {
            const client = await startClient()
            await client.load(response([split()]))
            client.posthog.getFeatureFlag(FLAG)
            expect(flagEventNames(client.events)).toEqual([FLAG_CALLED, EXPOSURE])

            client.posthog.identify('visitor-42')
            await vi.advanceTimersByTimeAsync(10)
            client.posthog.getFeatureFlag(FLAG)
            client.posthog.getFeatureFlag(FLAG)

            expect(flagEventNames(client.events)).toEqual([FLAG_CALLED, EXPOSURE, FLAG_CALLED, EXPOSURE])
            expect(named(client.events, EXPOSURE).map((event) => event.properties.distinct_id)[1]).toBe('visitor-42')

            client.posthog.reset()
            expect(client.reported()).toEqual({})
        })

        it.each([false, true])(
            'a read after the session idled sends both events in the next session, once (per-session dedupe %s)',
            async (perSession) => {
                const client = await startClient({ advanced_feature_flags_dedup_per_session: perSession })
                await client.load(response([split()]))
                client.posthog.capture('before-idle')
                const idleSession = client.posthog.get_session_id()
                // Past the idle timeout, and before the timer that ends an idle session. The session ends when the
                // next event is captured, which is the call.
                await vi.advanceTimersByTimeAsync(31 * 60 * 1000)

                client.posthog.getFeatureFlag(FLAG)
                client.posthog.getFeatureFlag(FLAG)

                expect(flagEventNames(client.events)).toEqual([FLAG_CALLED, EXPOSURE])
                const called = named(client.events, FLAG_CALLED)[0]!
                expect(called.properties.$session_id).not.toBe(idleSession)
                expect(named(client.events, EXPOSURE)[0]!.properties.$session_id).toBe(called.properties.$session_id)
            }
        )

        it.each<[string, Partial<PostHogConfig>, (posthog: PostHog) => void]>([
            ['starts a new session', {}, (posthog) => posthog.sessionManager?.resetSessionId()],
            [
                'turns on person processing',
                { person_profiles: 'identified_only' },
                (posthog) => posthog.createPersonProfile(),
            ],
            ['identifies the user', {}, (posthog) => posthog.identify('visitor-42')],
            ['sets a group', {}, (posthog) => posthog.group('company', 'acme')],
        ])(
            'a hook that %s while the call is captured leaves the exposure to a read in the new context',
            async (_, config, change) => {
                let changes = true
                const page: { posthog?: PostHog } = {}
                const client = await startClient(config, (event) => {
                    if (event.event === FLAG_CALLED && changes) {
                        changes = false
                        change(page.posthog!)
                    }
                    return event
                })
                page.posthog = client.posthog
                await client.load(response([split()]))
                const identity = (event: CaptureResult): unknown[] =>
                    ['distinct_id', '$groups', '$session_id', '$process_person_profile'].map(
                        (name) => event.properties[name]
                    )

                client.posthog.getFeatureFlag(FLAG)
                // The exposure would not have the capture identity of its call.
                expect(flagEventNames(client.events)).toEqual([FLAG_CALLED])

                client.posthog.getFeatureFlag(FLAG)
                client.posthog.capture('probe')

                const exposures = named(client.events, EXPOSURE)
                expect(exposures).toHaveLength(1)
                expect(identity(exposures[0]!)).toEqual(identity(client.events.find((e) => e.event === 'probe')!))
                expect(identity(exposures[0]!)).not.toEqual(identity(named(client.events, FLAG_CALLED)[0]!))
            }
        )
    })

    describe('a bootstrapped flag that is read once, before a response has its record', () => {
        // Read after the change that must stop `FLAG` from being reported.
        const CONTROL = 'checkout-copy'
        const bootstrap = {
            distinctID: 'visitor-42',
            isIdentifiedID: true,
            featureFlags: { [FLAG]: 'annual', [CONTROL]: 'annual' },
        }
        const BOTH = [FLAG_CALLED, EXPOSURE]

        it('is reported by the periodic refresh, as the visitor who read it', async () => {
            const client = await startClient({
                advanced_disable_feature_flags_on_first_load: false,
                bootstrap,
                loaded: (posthog) => posthog.getFeatureFlag(FLAG),
            })
            client.answer(response([split()]))

            // A page whose flags are bootstrapped does not request them when it loads.
            await vi.advanceTimersByTimeAsync(4 * 60 * 1000)
            expect(client.requests).toEqual([])
            expect(flagEventNames(client.events)).toEqual([FLAG_CALLED])

            await vi.advanceTimersByTimeAsync(60 * 1000 + 10)
            expect(client.requests).toHaveLength(1)
            expect(flagEventNames(client.events)).toEqual([FLAG_CALLED, ...BOTH])
            const [read, called] = named(client.events, FLAG_CALLED) as [CaptureResult, CaptureResult]
            const exposure = named(client.events, EXPOSURE)[0]!
            expect(read.properties).toMatchObject({ $feature_flag_response: 'annual', $used_bootstrap_value: true })
            expect(read.properties).not.toHaveProperty('$feature_flag_config_version')
            expect(called.properties).toMatchObject({ $feature_flag_response: 'annual', ...ATTRIBUTION })
            expect(exposure.properties).toMatchObject({
                $feature_flag_response: 'annual',
                $feature_flag_variant_key: 'annual-first',
                $feature_flag_rule_id: RULE,
                distinct_id: 'visitor-42',
                '$feature/pricing-page': 'annual',
            })
            for (const name of ['distinct_id', '$session_id', '$window_id', '$process_person_profile']) {
                expect([name, exposure.properties[name]]).toEqual([name, read.properties[name]])
            }
        })

        it.each<[string, (posthog: PostHog) => void]>([
            ['identify()', (posthog) => posthog.identify('visitor-43')],
            ['group()', (posthog) => posthog.group('company', 'acme')],
            ['a reset() that keeps the distinct ID', (posthog) => posthog.reset({ bootstrap })],
        ])('is not reported after %s', async (_, change) => {
            const client = await startClient({ bootstrap })
            client.posthog.getFeatureFlag(FLAG)
            change(client.posthog)
            client.posthog.getFeatureFlag(CONTROL)
            client.events.length = 0

            await client.load(response([split(), split({ key: CONTROL })]))

            expect(flagEventNames(client.events)).toEqual(BOTH)
            expect(client.events.map((event) => event.properties.$feature_flag)).toEqual([CONTROL, CONTROL])
        })

        it('is not reported when a hook identifies somebody else while its call is captured', async () => {
            const client: Client = await startClient({ bootstrap }, (event) => {
                if (event.event === FLAG_CALLED) {
                    client.posthog.identify('visitor-43')
                }
                return event
            })
            client.posthog.getFeatureFlag(FLAG)

            await client.load(response([split()]))

            expect(flagEventNames(client.events)).toEqual([FLAG_CALLED])
        })

        it.each<[string, (posthog: PostHog) => void, (posthog: PostHog) => void]>([
            [
                'the visitor opted out',
                (posthog) => posthog.opt_out_capturing(),
                (posthog) => posthog.opt_in_capturing({ captureEventName: false }),
            ],
            [
                'the client rate limit is on',
                (posthog) => {
                    while (!posthog.rateLimiter.isClientRateLimited) {
                        posthog.capture('another-event')
                    }
                },
                (posthog) => {
                    vi.advanceTimersByTime(10 * 1000)
                    posthog.capture('another-event')
                },
            ],
        ])('waits when the response arrives while %s', async (_, stop, resume) => {
            const client = await startClient({ bootstrap })
            client.posthog.getFeatureFlag(FLAG)
            stop(client.posthog)
            client.events.length = 0

            await client.load(response([split()]))
            expect(flagEventNames(client.events)).toEqual([])

            resume(client.posthog)
            expect(flagEventNames(client.events)).toEqual(BOTH)
        })

        it('leaves a later read alone that is held until the opt-in', async () => {
            const client = await startClient({ bootstrap, opt_out_capturing_by_default: true })
            // Reads the flag now and after each response, as a mounted React hook does.
            client.posthog.onFeatureFlags(() => client.posthog.getFeatureFlag(FLAG))
            client.posthog.group('company', 'acme')
            await client.load(response([split()]))

            client.posthog.opt_in_capturing({ captureEventName: false })

            expect(flagEventNames(client.events)).toEqual(BOTH)
            expect(named(client.events, EXPOSURE)[0]!.properties.$groups).toEqual({ company: 'acme' })
        })

        it('is reported in the session its call started, with per-session dedupe', async () => {
            const client = await startClient({ bootstrap, advanced_feature_flags_dedup_per_session: true })
            client.posthog.capture('before-idle')
            const idleSession = client.posthog.get_session_id()
            await vi.advanceTimersByTimeAsync(31 * 60 * 1000)

            client.posthog.getFeatureFlag(FLAG)
            const session = client.posthog.get_session_id()
            expect(session).not.toBe(idleSession)
            await client.load(response([split()]))

            expect(flagEventNames(client.events)).toEqual([FLAG_CALLED, ...BOTH])
            expect(named(client.events, EXPOSURE)[0]!.properties.$session_id).toBe(session)
        })
    })

    it('a flags request starts no session on an idle page, with per-session dedupe', async () => {
        const client = await startClient({ advanced_feature_flags_dedup_per_session: true })
        client.posthog.capture('before-idle')
        const onSession = vi.fn()
        client.posthog.onSessionId(onSession)
        expect(onSession).toHaveBeenCalledTimes(1)

        // The session ends after 30 idle minutes.
        await vi.advanceTimersByTimeAsync(40 * 60 * 1000)
        await client.load(response([split()]))

        expect(client.requests).not.toEqual([])
        expect(onSession).toHaveBeenCalledTimes(1)
    })

    it('sends nothing when flags are disabled', async () => {
        const client = await startClient({ advanced_disable_feature_flags: true })
        await client.load(response([split()]))

        expect(client.posthog.getFeatureFlag(FLAG)).toBeUndefined()

        expect(flagEventNames(client.events)).toEqual([])
    })
})
