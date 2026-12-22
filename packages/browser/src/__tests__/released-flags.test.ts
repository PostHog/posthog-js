import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { isArray, isObject as isRecord } from '@posthog/core'
import { uuidv7 } from '@posthog/browser-common/utils/uuidv7'
import { typedFlagDetailOf } from '@posthog/browser-common/flags-response-v4'
import { PARITY_FLAGS, quietReads, runAll, startClient, trackedReads, type Shape } from './released-flags-scenarios'

// Flag results, events and stored state pinned to what posthog-js 1.453.3 returned, sent and
// stored, from the v2 response it requests. `released-flags-scenarios.ts` says how the recording
// was made.

type Results = Record<string, Record<string, any>>

const RELEASED_VERSION = '1.453.3'
const recordingOf = (version: string): string => path.resolve(__dirname, `fixtures/released-flags-${version}.json`)
const RECORDING = recordingOf(RELEASED_VERSION)
const recordVersion = process.env.RECORD_RELEASED_FLAGS

// 1.453.3 also sent these, which events no longer carry because PostHog does not store them.
const DROPPED_EVENT_PROPERTIES = [
    '$active_feature_flags',
    '$feature_flag_payloads',
    '$feature_flag_payload',
    '$feature_flag_bootstrapped_payload',
    '$feature_flag_original_payload',
]
const RECORDED_EVENT_LISTS = ['events', 'firstPageEvents', 'eventsBeforeLoad']

/**
 * The recording without the event properties that this source no longer sends. 1.453.3 stored the
 * payloads under `$feature_flag_payloads` and the enabled flag keys under `$active_feature_flags`;
 * this source stores the payloads under an internal key and no longer stores the keys.
 */
const withoutDroppedProperties = (results: Results): Results =>
    Object.fromEntries(
        Object.entries(results).map(([scenario, recorded]) => {
            const changed: Record<string, any> = { ...recorded }
            for (const name of Object.keys(changed)) {
                if (RECORDED_EVENT_LISTS.includes(name) && isArray(changed[name])) {
                    changed[name] = changed[name].map(([event, properties]: RecordedEvent) => [
                        event,
                        Object.fromEntries(
                            Object.entries(properties).filter(([key]) => !DROPPED_EVENT_PROPERTIES.includes(key))
                        ),
                    ])
                } else if (name.startsWith('stored')) {
                    const { $active_feature_flags: _active, $feature_flag_payloads, ...stored } = changed[name]
                    if ($feature_flag_payloads) {
                        stored.$stored_feature_flag_payloads = $feature_flag_payloads
                    }
                    changed[name] = Object.fromEntries(
                        Object.keys(stored)
                            .sort()
                            .map((key) => [key, stored[key]])
                    )
                }
            }
            return [scenario, changed]
        })
    )

const readRecording = (): Results => (existsSync(RECORDING) ? JSON.parse(readFileSync(RECORDING, 'utf8')).results : {})

const run = async (shape: Shape): Promise<Results> => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'info').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
        return await runAll(shape)
    } finally {
        vi.restoreAllMocks()
        vi.useRealTimers()
    }
}

describe.runIf(recordVersion)('recording the released flag results', () => {
    it('writes the recording', async () => {
        const results = await run('v2')
        writeFileSync(
            recordingOf(recordVersion!),
            JSON.stringify({ version: recordVersion, shape: 'v2', results }, null, 2) + '\n'
        )
    })
})

const LEGACY_DETAIL_MEMBERS = [
    'key',
    'enabled',
    'variant',
    'reason',
    'metadata',
    'failed',
    'original_enabled',
    'original_variant',
]
const LEGACY_REASON_MEMBERS = ['code', 'condition_index', 'description']
const LEGACY_METADATA_MEMBERS = ['id', 'version', 'description', 'payload', 'has_experiment', 'original_payload']

// The members of `source` that `names` lists and that have a value. A v2 record carries `null`
// for a member it has no value for, and the rendering of a v4 record leaves that member out.
const pick = (source: Record<string, any> | null | undefined, names: string[]): Record<string, any> | undefined =>
    source
        ? Object.fromEntries(names.filter((name) => source[name] != null).map((name) => [name, source[name]]))
        : undefined

/** The members of a stored flag record that every released version reads. */
const legacyDetail = (detail: Record<string, any>): Record<string, any> => {
    const legacy = pick(detail, LEGACY_DETAIL_MEMBERS)!
    if (legacy.reason) {
        legacy.reason = pick(legacy.reason, LEGACY_REASON_MEMBERS)
    }
    if (legacy.metadata) {
        legacy.metadata = pick(legacy.metadata, LEGACY_METADATA_MEMBERS)
    }
    return legacy
}

const legacyDetails = (details: Record<string, any>): Record<string, any> =>
    Object.fromEntries(Object.entries<any>(details).map(([key, detail]) => [key, legacyDetail(detail)]))

const withLegacyDetails = (stored: Record<string, any>): Record<string, any> =>
    stored.$feature_flag_details
        ? { ...stored, $feature_flag_details: legacyDetails(stored.$feature_flag_details) }
        : stored

// What `getFlagsWithDetails()` returned, which `quietReads` collects.
const PUBLIC_DETAILS = 'getFlagsWithDetails'

/**
 * A scenario's results with every flag record, stored or returned by a getter, reduced to the
 * members released versions read. From the v4 response the reported calls of config version 2
 * flags are stored under other keys, which their own test checks.
 */
const comparable = (results: Record<string, any>, shape: Shape): Record<string, any> => {
    const reduced = { ...results }
    for (const name of Object.keys(reduced)) {
        if (name.startsWith('stored')) {
            reduced[name] = withLegacyDetails(reduced[name])
            if (shape === 'v4') {
                delete reduced[name].$flag_call_reported
            }
        } else if (name === PUBLIC_DETAILS) {
            reduced[name] = legacyDetails(reduced[name])
        } else if (isRecord(reduced[name]) && PUBLIC_DETAILS in reduced[name]) {
            // The reads of an earlier step of the scenario.
            reduced[name] = comparable(reduced[name], shape)
        }
    }
    return reduced
}

// The typed value and the rule metadata that are stored with a flag record of the v4 response.
// They are for this SDK's own use, and no public type declares them.
const TYPED_MEMBERS = ['value', 'config_version', 'rule_type', 'rule_id', 'variant_key', 'forced_variant']

/** Where `value` has a member named like a typed member, at any depth. */
const typedMembersIn = (value: unknown, at: string = ''): string[] =>
    isArray(value)
        ? value.flatMap((item, index) => typedMembersIn(item, `${at}[${index}]`))
        : isRecord(value)
          ? Object.keys(value).flatMap((name) => [
                ...(TYPED_MEMBERS.includes(name) ? [`${at}.${name}`] : []),
                ...typedMembersIn(value[name], `${at}.${name}`),
            ])
          : []

/** The members of `source` that are not in `declared`, as `prefix` plus the name. */
const undeclared = (source: Record<string, any> | null | undefined, declared: string[], prefix: string): string[] =>
    Object.keys(source ?? {})
        .filter((name) => !declared.includes(name))
        .map((name) => prefix + name)

/** The members of the flag records a getter returned that the public types do not declare. */
const undeclaredDetailMembersIn = (value: unknown): string[] =>
    isRecord(value)
        ? Object.keys(value).flatMap((name) =>
              name === PUBLIC_DETAILS
                  ? Object.entries<any>(value[name]).flatMap(([key, detail]) => [
                        ...undeclared(detail, LEGACY_DETAIL_MEMBERS, `${key}.`),
                        ...undeclared(detail.reason, LEGACY_REASON_MEMBERS, `${key}.reason.`),
                        ...undeclared(detail.metadata, LEGACY_METADATA_MEMBERS, `${key}.metadata.`),
                    ])
                  : undeclaredDetailMembersIn(value[name])
          )
        : []

/** What a scenario got from the public API: every result except the stored properties it read directly. */
const shown = (results: Record<string, any>): Record<string, any> =>
    Object.fromEntries(Object.entries(results).filter(([name]) => !name.startsWith('stored')))

const RULE_ID = '50000000-0000-4000-8000-000000000001'
const REASON_ONLY = (code: string): Record<string, unknown> => ({
    $feature_flag_config_version: 2,
    $feature_flag_reason_code: code,
})

// What the `$feature_flag_called` of each config version 2 flag in the scenarios carries from the
// v4 response, in place of `$feature_flag_reason`.
const ATTRIBUTION: Record<string, Record<string, unknown>> = {
    'v2-string': {
        ...REASON_ONLY('targeting_match'),
        $feature_flag_rule_id: RULE_ID,
        $feature_flag_rule_type: 'targeted_release',
    },
    'v2-split': {
        ...REASON_ONLY('experiment_split'),
        $feature_flag_rule_id: RULE_ID,
        $feature_flag_rule_type: 'experiment',
        $feature_flag_variant_key: 'arm-b',
    },
    'v2-false': REASON_ONLY('no_rule_match'),
    'v2-null': REASON_ONLY('no_rule_match'),
    // These name no rule, so they report their reason alone.
    'v2-number': REASON_ONLY('targeting_match'),
    'v2-zero': REASON_ONLY('targeting_match'),
    'v2-object': REASON_ONLY('targeting_match'),
    'v2-empty-object': REASON_ONLY('targeting_match'),
    failed: REASON_ONLY('dependency_error'),
}

type RecordedEvent = [event: string, properties: Record<string, any>]

/** Whether the stored record of the flag supplied what a recorded call reports. */
const fromItsRecord = (scenario: string, properties: Record<string, any>): boolean =>
    properties.$feature_flag in ATTRIBUTION &&
    // A missing flag has no record. A failed flag has one: it supplies the read that has no value.
    ('$feature_flag_response' in properties || String(properties.$feature_flag_error).includes('evaluation_failed')) &&
    // A value override replaces the record's value. A payload override does not.
    !('$feature_flag_original_response' in properties) &&
    // A bootstrapped value has no record.
    !(scenario === 'bootstrap' && properties.$used_bootstrap_value)

/**
 * The recorded events as the v4 response changes them. The `$feature_flag_called` of a config
 * version 2 flag reports its config version, reason code and rule in place of the reason
 * description, when the record supplied its value. The call of the experiment split is followed
 * by its `$experiment_exposure`, which is a full event even where the call is minimal. Nothing
 * else changes: the same reads send events, in the same order.
 */
const withConfigVersion2Events = (scenario: string, events: RecordedEvent[]): RecordedEvent[] =>
    events.flatMap(([event, properties]): RecordedEvent[] => {
        if (event !== '$feature_flag_called' || !fromItsRecord(scenario, properties)) {
            return [[event, properties]]
        }
        const { $feature_flag_reason: _reason, ...rest } = properties
        const called: RecordedEvent = [event, { ...rest, ...ATTRIBUTION[properties.$feature_flag] }]
        if (properties.$feature_flag !== 'v2-split') {
            return [called]
        }
        const exposure: Record<string, unknown> = {
            $feature_flag: 'v2-split',
            $feature_flag_response: properties.$feature_flag_response,
            $feature_flag_variant_key: 'arm-b',
            $feature_flag_rule_id: RULE_ID,
            locally_evaluated: false,
        }
        for (const name of [
            '$feature_flag_id',
            '$feature_flag_version',
            '$feature_flag_request_id',
            '$feature_flag_evaluated_at',
        ]) {
            if (name in properties) {
                exposure[name] = properties[name]
            }
        }
        // The scenarios register `plan` as a super property where they check minimal events.
        return [
            called,
            ['$experiment_exposure', scenario === 'minimal events' ? { ...exposure, plan: 'scale' } : exposure],
        ]
    })

/** Recorded flag records with the reason code that the v4 response gives a config version 2 flag. */
const v4ReasonCodes = (details: Record<string, any>): Record<string, any> =>
    Object.fromEntries(
        Object.entries<any>(details).map(([key, detail]) => [
            key,
            key in ATTRIBUTION && detail.reason
                ? { ...detail, reason: { ...detail.reason, code: ATTRIBUTION[key].$feature_flag_reason_code } }
                : detail,
        ])
    )

/** Recorded results with those reason codes in every flag record, stored or returned by a getter. */
const withV4ReasonCodes = (recorded: Record<string, any>): Record<string, any> => {
    const changed = { ...recorded }
    for (const name of Object.keys(changed)) {
        if (name.startsWith('stored') && changed[name].$feature_flag_details) {
            changed[name] = {
                ...changed[name],
                $feature_flag_details: v4ReasonCodes(changed[name].$feature_flag_details),
            }
        } else if (name === PUBLIC_DETAILS) {
            changed[name] = v4ReasonCodes(changed[name])
        } else if (isRecord(changed[name]) && PUBLIC_DETAILS in changed[name]) {
            // The reads of an earlier step of the scenario.
            changed[name] = withV4ReasonCodes(changed[name])
        }
    }
    return changed
}

/**
 * The recording as this source reproduces it: it requests `v=4` where the release requested `v=2`,
 * and from the v4 response it sends the config version 2 flag events.
 */
const expected = (scenario: string, recorded: Record<string, any>, shape: Shape): Record<string, any> => {
    const reproduced: Record<string, any> = {
        ...recorded,
        requests: recorded.requests.map((url: string) => url.replace('?v=2', '?v=4')),
    }
    if (shape === 'v4') {
        reproduced.events = withConfigVersion2Events(scenario, recorded.events)
        for (const name of ['firstPageEvents', 'eventsBeforeLoad']) {
            if (name in recorded) {
                reproduced[name] = withConfigVersion2Events(scenario, recorded[name])
            }
        }
        if (scenario === 'events dropped by before_send') {
            // The hook sees both events of the split, and discards both.
            reproduced.seen = [...recorded.seen, '$experiment_exposure:v2-split']
        }
        if (scenario === 'identity') {
            // The dedupe keys of both config version 2 events include the groups, so the read after
            // `group()` sends the split's events again. A config version 1 call is deduped by its
            // value alone, as before, and is not sent again.
            const split = reproduced.events.slice(0, 2)
            const afterGroup = reproduced.events.findIndex(([event]: RecordedEvent) => event === '$groupidentify') + 1
            reproduced.events = [
                ...reproduced.events.slice(0, afterGroup),
                ...split,
                ...reproduced.events.slice(afterGroup),
            ]
        }
        if (scenario === 'event controls') {
            // The tracked read of the split sends its exposure too.
            for (const name of ['eventsAfterTrackedRead', 'eventsWhileOptedOut', 'eventsAfterOptIn']) {
                reproduced[name] = recorded[name] + 1
            }
        }
        // The server names the reason of a config version 2 flag by another code at v4.
        return comparable(withV4ReasonCodes(reproduced), shape)
    }
    return comparable(reproduced, shape)
}

describe.skipIf(recordVersion || !existsSync(RECORDING)).each<Shape>(['v2', 'v4'])(
    'flag results from the %s response',
    (shape) => {
        const released: Results = withoutDroppedProperties(readRecording())
        let results: Results

        beforeAll(async () => {
            results = await run(shape)
        })

        // Every getter result and callback, and every stored property that a released version
        // reads, is what 1.453.3 returned and stored. So is every flag event from the v2 response.
        // From the v4 response, the flag events of config version 2 flags change as
        // `withConfigVersion2Events` says, and nothing else does.
        it.each(Object.keys(released))(`match ${RELEASED_VERSION}: %s`, (scenario) => {
            expect(comparable(results[scenario], shape)).toEqual(expected(scenario, released[scenario], shape))
        })

        // The typed value and rule metadata of a v4 record are stored, and the stored properties are
        // the only place that has them. A getter result, an `onFeatureFlags` callback or an event
        // that carried one would make it public API.
        it('shows no typed member of a flag record through the public API', () => {
            for (const scenario of Object.keys(released)) {
                expect([scenario, typedMembersIn(shown(results[scenario]))]).toEqual([scenario, []])
                expect([scenario, undeclaredDetailMembersIn(shown(results[scenario]))]).toEqual([scenario, []])
            }
            // The scan reads something: the stored records of the v4 response do have typed members.
            expect(typedMembersIn(results.getters.stored).length > 0).toBe(shape === 'v4')
            expect(Object.keys(results.getters[PUBLIC_DETAILS])).toEqual(
                Object.keys(results.getters.stored.$feature_flag_details)
            )
        })

        it('stores no property that 1.453.3 does not store, except the payloads under their internal key', () => {
            // A released version adds every stored property it does not know to each event it sends. After a rollback
            // to such a version, events carry `$stored_feature_flag_payloads` until the next reset.
            for (const scenario of Object.keys(released)) {
                expect(Object.keys(results[scenario].stored)).toEqual(Object.keys(released[scenario].stored))
            }
        })

        it(
            shape === 'v4'
                ? 'stores the reported calls of config version 2 flags by their dedupe keys, in the property 1.453.3 uses'
                : 'stores the reported calls as 1.453.3 does',
            () => {
                const reported = results.getters.stored.$flag_call_reported
                const recorded = released.getters.stored.$flag_call_reported
                if (shape === 'v2') {
                    expect(reported).toEqual(recorded)
                    return
                }
                // The calls of config version 1 flags, and of the missing flag, are stored by value as before.
                const called = (response: unknown, ...attribution: (string | null)[]): string =>
                    JSON.stringify([response, [], 2, ...attribution])
                expect(reported).toEqual({
                    ...recorded,
                    'v2-string': [called('compact', 'targeting_match', RULE_ID, 'targeted_release', null)],
                    'v2-split': [
                        called('arm-b', 'experiment_split', RULE_ID, 'experiment', 'arm-b'),
                        JSON.stringify(['$experiment_exposure', [], 2, RULE_ID, 'arm-b']),
                    ],
                    'v2-false': [called(false, 'no_rule_match', null, null, null)],
                    'v2-null': [called(false, 'no_rule_match', null, null, null)],
                    'v2-number': [called(true, 'targeting_match', null, null, null)],
                    'v2-zero': [called(true, 'targeting_match', null, null, null)],
                    'v2-object': [called(true, 'targeting_match', null, null, null)],
                    'v2-empty-object': [called(true, 'targeting_match', null, null, null)],
                })
            }
        )

        it(
            shape === 'v4'
                ? 'keeps the typed value and rule metadata beside each stored flag record'
                : 'stores each flag record as the server sent it',
            () => {
                const details = results.getters.stored.$feature_flag_details
                if (shape === 'v2') {
                    expect(details).toEqual(released.getters.stored.$feature_flag_details)
                    return
                }
                expect(details['v2-split']).toMatchObject({
                    enabled: true,
                    variant: 'arm-b',
                    value: 'arm-b',
                    metadata: {
                        config_version: 2,
                        rule_type: 'experiment',
                        rule_id: '50000000-0000-4000-8000-000000000001',
                        variant_key: 'arm-b',
                    },
                })
                expect(details['v2-number']).toMatchObject({
                    enabled: true,
                    value: 12.5,
                    metadata: { payload: '12.5' },
                })
                expect(details['v2-null']).toMatchObject({ enabled: false, value: null })
                expect(details['bool-on']).toMatchObject({
                    enabled: true,
                    value: true,
                    metadata: { config_version: 1 },
                })
            }
        )
    }
)

describe.skipIf(recordVersion || !existsSync(RECORDING))('flag state that 1.453.3 stored', () => {
    const recording = readRecording()
    const released = withoutDroppedProperties(recording)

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

    // The page that 1.453.3 loaded stored its flags and reported some reads. The next page loads
    // this source, which reads that state before its own response arrives.
    it('is read as 1.453.3 read it, with no typed record and no request', async () => {
        const recorded = released.getters
        const { $flag_call_reported: _reported, ...storedFlags } = recording.getters.stored
        const persistenceName = `released-flags-${uuidv7()}`
        window.localStorage.setItem(`ph_${persistenceName}`, JSON.stringify(storedFlags))
        const keys = [...PARITY_FLAGS.map((flag) => flag.key), 'missing']

        const client = await startClient({}, persistenceName)
        const reads = quietReads(client.posthog, keys)
        const tracked = trackedReads(client.posthog, keys)

        for (const name of Object.keys(reads)) {
            expect([name, reads[name]]).toEqual([name, recorded[name]])
        }
        expect(tracked).toEqual(recorded.tracked)
        // The reads send the events that 1.453.3 sent for the same stored flags.
        expect(client.events).toEqual(
            recorded.events
                .filter(([event]: [string]) => event === '$feature_flag_called')
                .map(([event, properties]: [string, Record<string, unknown>]) => [
                    event,
                    // The page has not loaded flags itself yet.
                    { ...properties, $used_bootstrap_value: true },
                ])
        )
        const stored = client.stored()
        expect(stored).not.toHaveProperty('$active_feature_flags')
        expect(stored).not.toHaveProperty('$feature_flag_payloads')
        expect(stored.$stored_feature_flag_payloads).toEqual(storedFlags.$feature_flag_payloads)
        const details = stored.$feature_flag_details as Record<string, any>
        expect(Object.keys(details)).toEqual(Object.keys(recorded.stored.$feature_flag_details))
        expect(Object.values(details).map((detail) => typedFlagDetailOf(detail))).toEqual(
            Object.values(details).map(() => undefined)
        )
        expect(client.requests).toEqual([])
        await client.close()
    })
})
