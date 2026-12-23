import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'

import { isNull, isUndefined } from '@posthog/core'
import type { FeatureFlagDetail } from '@posthog/types'
import { PostHogFeatureFlags, type FlagsResponseFormat } from '../src/feature-flags'
import type { FeatureFlagsConfig, FeatureFlagsConfigSource } from '../src/feature-flags-config'
import { flagsResponseV4, publicFlagDetail, readFlagRecords, typedFlagDetailOf } from '../src/flags-response-v4'
import { createTestClient, type TestClient } from './helpers/test-client'

// Reading the /flags?v=4 response, checked against the released wire contract. The contract files
// are the ones posthog-node vendors unchanged from a released PostHog/posthog-sdk-test-harness
// contract; its `SOURCE.json` records the release and the digest of each file.

const FIXTURES = path.resolve(__dirname, '../../node/src/__tests__/fixtures/feature_flag_rules_v2')
const load = (name: string): any => JSON.parse(readFileSync(path.join(FIXTURES, name), 'utf8'))

const READERS = load('readers.json')
const RESPONSES = load('responses.json')
const LEGACY_PROJECTION = load('legacy_projection.json')
const VALUE_CORPUS = load('v2_value_evaluation.json')

const pointer = (jsonPointer: string): string[] =>
    jsonPointer
        .split('/')
        .slice(1)
        .map((token) => token.replace(/~1/g, '/').replace(/~0/g, '~'))

/** Applies a fixture case: copy its template, remove members, then set members. */
function build(fixture: any, testCase: any): any {
    const document = structuredClone(fixture.templates[testCase.template])
    for (const jsonPointer of testCase.remove ?? []) {
        const tokens = pointer(jsonPointer)
        const parent = tokens.slice(0, -1).reduce((target, token) => target[token], document)
        delete parent[tokens[tokens.length - 1]!]
    }
    for (const [jsonPointer, value] of Object.entries(testCase.set ?? {})) {
        const tokens = pointer(jsonPointer)
        const parent = tokens.slice(0, -1).reduce((target, token) => target[token], document)
        parent[tokens[tokens.length - 1]!] = structuredClone(value)
    }
    return document
}

/** Fixture cases as `it.each` rows named by their ID. */
const byId = (cases: any[]): [string, any][] => cases.map((testCase) => [testCase.id, testCase])

const REQUEST_ID = '60000000-0000-4000-8000-000000000000'
const RULE_ID = '10000000-0000-4000-8000-000000000001'

function applyOverrides(flag: Record<string, any>, overrides: Record<string, unknown>): Record<string, any> {
    for (const [memberPath, value] of Object.entries(overrides)) {
        const tokens = memberPath.split('.')
        const parent = tokens.slice(0, -1).reduce((target, token) => target[token], flag)
        parent[tokens[tokens.length - 1]!] = value
    }
    return flag
}

function v4Record(overrides: Record<string, unknown> = {}): Record<string, any> {
    return applyOverrides(
        {
            key: 'garden-layout',
            value: 'compact',
            reason: { code: 'targeting_match', condition_index: 0, description: 'Matched rule 1' },
            metadata: {
                id: 201,
                version: 7,
                config_version: 2,
                has_experiment: false,
                payload: null,
                rule_type: 'targeted_release',
                rule_id: RULE_ID,
            },
        },
        overrides
    )
}

function olderRecord(overrides: Record<string, unknown> = {}): Record<string, any> {
    return applyOverrides(
        {
            key: 'garden-layout',
            enabled: true,
            variant: 'compact',
            failed: false,
            reason: { code: 'condition_match', condition_index: 0, description: 'Matched condition set 1' },
            metadata: { id: 202, version: 9, description: 'Garden layout', payload: null, has_experiment: false },
        },
        overrides
    )
}

const envelope = (flags: Record<string, unknown>, extra: Record<string, unknown> = {}): Record<string, any> => ({
    flags,
    errorsWhileComputingFlags: false,
    requestId: REQUEST_ID,
    evaluatedAt: 1800000000000,
    ...extra,
})

/** The stored rendering of each record of a response body. */
const read = (body: unknown): Record<string, FeatureFlagDetail> =>
    readFlagRecords(structuredClone(body) as any).body.flags as Record<string, FeatureFlagDetail>

// A record that cannot be read is stored as a disabled flag with nothing else. It is not marked failed.
const UNREADABLE = { enabled: false, variant: undefined, reason: undefined, metadata: undefined, failed: undefined }

/** A client of the shared extension that opts in to a response format, as posthog-js does. */
class OptedInFeatureFlags extends PostHogFeatureFlags {
    private readonly _format: FlagsResponseFormat

    constructor(configSource: FeatureFlagsConfigSource, format: FlagsResponseFormat) {
        super(configSource)
        this._format = format
    }

    protected override get _responseFormat(): FlagsResponseFormat {
        return this._format
    }
}

const instances: PostHogFeatureFlags[] = []

// `null` builds the extension as a client that does not opt in builds it.
async function setup(
    responseFormat: FlagsResponseFormat | null = flagsResponseV4,
    overrides: Partial<FeatureFlagsConfig> = {}
): Promise<{ flags: PostHogFeatureFlags; client: TestClient; load(body: unknown): Promise<void> }> {
    const config: FeatureFlagsConfig = {
        bootstrap: {},
        remoteRequestsDisabled: false,
        featureFlagsDisabled: false,
        onlyEvaluateSurveyFeatureFlags: false,
        deduplicateCallsPerSession: false,
        idleRefreshBackoff: false,
        requestTimeoutMs: 3000,
        evaluationContexts: [],
        ...overrides,
    }
    const client = createTestClient()
    const flags = responseFormat
        ? new OptedInFeatureFlags({ get: () => config }, responseFormat)
        : new PostHogFeatureFlags({ get: () => config })
    instances.push(flags)
    await flags.setup(client)
    return {
        flags,
        client,
        async load(body: unknown): Promise<void> {
            vi.spyOn(client, 'sendRequest').mockResolvedValue({ statusCode: 200, json: structuredClone(body) })
            flags.reloadFeatureFlags()
            await vi.advanceTimersByTimeAsync(10)
        },
    }
}

const storedDetails = (client: TestClient): Record<string, any> => client.kv.get('$feature_flag_details') ?? {}

beforeEach(() => {
    vi.useFakeTimers()
})

afterEach(() => {
    instances.splice(0).forEach((flags) => flags.dispose())
    vi.useRealTimers()
    vi.restoreAllMocks()
})

describe('the /flags?v=4 response', () => {
    it('reads the contract fixtures of the release that posthog-node records', () => {
        const source = load('SOURCE.json')
        // Not released yet: the files come from the head of the harness pull request it names.
        expect(source.release).toBeNull()
        expect(source.contract_version).toBe('14.1.0')
        for (const name of ['readers.json', 'responses.json', 'legacy_projection.json', 'v2_value_evaluation.json']) {
            const digest = createHash('sha256')
                .update(readFileSync(path.join(FIXTURES, name)))
                .digest('hex')
            expect(digest).toBe(source.files[name].sha256)
        }
    })

    describe('the request', () => {
        it('asks for v=2 and reads the response as sent, unless the client opts in', async () => {
            const { flags, client, load: loadFlags } = await setup(null)
            const record = olderRecord()

            await loadFlags(envelope({ 'garden-layout': record }))

            expect(vi.mocked(client.sendRequest).mock.calls.map(([url]) => url)).toEqual(['/flags/?v=2'])
            expect(flags.getFeatureFlag('garden-layout', { send_event: false })).toBe('compact')
            expect(storedDetails(client)['garden-layout']).toEqual(record)
        })

        it.each([
            ['a v4 response', envelope({ 'garden-layout': v4Record() })],
            ['an older response', envelope({ 'garden-layout': olderRecord() })],
        ])('asks for v=4 once, and reads %s without retrying', async (_name, body) => {
            const { flags, client, load: loadFlags } = await setup()

            await loadFlags(body)

            expect(vi.mocked(client.sendRequest).mock.calls.map(([url]) => url)).toEqual(['/flags/?v=4'])
            expect(flags.getFeatureFlag('garden-layout', { send_event: false })).toBe('compact')
        })

        it('asks for v=4 when only survey flags are evaluated', async () => {
            const { client, load: loadFlags } = await setup(flagsResponseV4, { onlyEvaluateSurveyFeatureFlags: true })

            await loadFlags(envelope({ 'garden-layout': v4Record() }))

            expect(vi.mocked(client.sendRequest).mock.calls.map(([url]) => url)).toEqual([
                '/flags/?v=4&only_evaluate_survey_feature_flags=true',
            ])
        })

        it('logs once per client that the response has no typed values', async () => {
            const { client, load: loadFlags } = await setup()
            const info = vi.spyOn(client.logger, 'info')
            const flagsLogger = vi.spyOn(client.logger, 'createLogger')
            expect(flagsLogger).not.toHaveBeenCalled()

            await loadFlags(envelope({ 'garden-layout': v4Record() }))
            await loadFlags(envelope({}))
            expect(info).not.toHaveBeenCalled()

            await loadFlags(envelope({ 'garden-layout': olderRecord() }))
            await loadFlags(envelope({ 'garden-layout': olderRecord() }))
            expect(info.mock.calls).toEqual([
                ['The /flags response has no typed flag values. Its flags are read as before.'],
            ])
        })
    })

    describe('valid producer responses', () => {
        const validCases = RESPONSES.cases.filter((testCase: any) => testCase.expected === 'valid')

        it.each(byId(validCases))('retains %s as sent', (_id, testCase) => {
            const body = build(RESPONSES, testCase)
            const details = read(body)

            expect(Object.keys(details).sort()).toEqual(Object.keys(body.flags).sort())
            for (const [key, sent] of Object.entries<any>(body.flags)) {
                const typed = typedFlagDetailOf(details[key])!
                expect(typed.value).toEqual(sent.failed ? null : sent.value)
                expect(typed.failed === true).toBe(sent.failed === true)
                expect(typed.reason?.code).toBe(sent.reason.code)
                expect(typed.reason?.condition_index ?? null).toBe(sent.reason.condition_index)
                const { payload: _payload, ...metadata } = typed.metadata!
                expect(metadata).toEqual({
                    id: sent.metadata.id,
                    version: sent.metadata.version,
                    description: sent.metadata.description ?? undefined,
                    has_experiment: sent.metadata.has_experiment,
                    config_version: sent.metadata.config_version,
                    rule_type: sent.metadata.rule_type,
                    rule_id: sent.metadata.rule_id,
                    variant_key: sent.metadata.variant_key,
                    forced_variant: sent.metadata.forced_variant,
                })
            }
        })
    })

    describe('the reader corpus', () => {
        // The reader expectations are what the typed flag API will return, which depends only on
        // the stored record. This projects a stored record onto them.
        function readerCells(detail: FeatureFlagDetail | undefined, callerDefault: unknown): Record<string, unknown> {
            if (isUndefined(detail)) {
                return {
                    value: callerDefault,
                    config_version: null,
                    experiment_exposure: false,
                    error_code: 'FLAG_NOT_FOUND',
                }
            }
            const typed = typedFlagDetailOf(detail)
            if (isUndefined(typed)) {
                if (!detail.failed && isUndefined(detail.metadata) && isUndefined(detail.reason)) {
                    // A record that could not be read is stored as a disabled flag with nothing
                    // else. The SDK keeps no mark of it. Every other record of the corpus has a
                    // reason and metadata, which is how this projection tells them apart.
                    return {
                        value: callerDefault,
                        config_version: null,
                        experiment_exposure: false,
                        error_code: 'PARSE_ERROR',
                    }
                }
                // A record without a typed value reads as config version 1.
                return {
                    value: detail.failed ? callerDefault : (detail.variant ?? detail.enabled),
                    config_version: 1,
                    experiment_exposure: false,
                    error_code: detail.failed ? 'GENERAL' : null,
                }
            }
            const errorCode = typed.failed
                ? 'GENERAL'
                : typed.reason?.code === 'missing_group_key'
                  ? 'INVALID_CONTEXT'
                  : null
            const metadata = typed.metadata
            return {
                value: !isNull(errorCode) || isNull(typed.value) ? callerDefault : typed.value,
                config_version: metadata?.config_version ?? null,
                experiment_exposure:
                    isNull(errorCode) &&
                    metadata?.config_version === 2 &&
                    typed.reason?.code === 'experiment_split' &&
                    metadata.rule_type === 'experiment' &&
                    !isUndefined(metadata.rule_id) &&
                    !isUndefined(metadata.variant_key),
                error_code: errorCode,
            }
        }

        it.each(byId(READERS.cases))('reads %s', (_id, testCase) => {
            const details = read(build(READERS, testCase))
            const {
                requested_key: key,
                caller_default: callerDefault,
                legacy_payload: _legacyPayload,
                ...expected
            } = testCase.reader

            expect(readerCells(details[key], callerDefault)).toEqual(expected)
            for (const [siblingKey, siblingExpected] of Object.entries<any>(testCase.sibling_expectations ?? {})) {
                expect(readerCells(details[siblingKey], callerDefault)).toMatchObject(siblingExpected)
            }
        })

        // `legacy_payload` is the decoded payload the legacy payload getter returns, or `null` for none.
        it.each(byId(READERS.cases.filter((testCase: any) => 'legacy_payload' in testCase.reader)))(
            'returns the legacy payload of %s',
            async (_id, testCase) => {
                const { requested_key: key, legacy_payload: expected } = testCase.reader
                const { flags, load: loadFlags } = await setup()

                await loadFlags(build(READERS, testCase))

                expect(flags.getFeatureFlagPayload(key) ?? null).toEqual(expected)
            }
        )
    })

    describe('older records', () => {
        it('returns a record without value as sent, and keeps no typed record of it', () => {
            const record = olderRecord({
                future_field: [1],
                'metadata.config_version': 2,
                'metadata.rule_type': 'experiment',
                'metadata.rule_id': RULE_ID,
                'metadata.variant_key': 'compact',
            })

            const detail = read(envelope({ 'garden-layout': record }))['garden-layout']

            expect(detail).toEqual(record)
            expect(typedFlagDetailOf(detail)).toBeUndefined()
        })

        // posthog-js never checked the types of a v2 record, and a server that does not serve v4
        // is read exactly as before.
        it.each([
            ['metadata.version', '9'],
            ['metadata.id', '202'],
            ['reason', 'condition_match'],
        ])('returns an older record with a %s of the wrong type as sent', async (memberPath, value) => {
            const record = olderRecord({ [memberPath]: value })
            const { flags, client, load: loadFlags } = await setup()

            await loadFlags(envelope({ 'garden-layout': record }))

            expect(storedDetails(client)['garden-layout']).toEqual(record)
            expect(flags.getFeatureFlag('garden-layout', { send_event: false })).toBe('compact')
        })

        it('reports whether a response has a record without a typed value', () => {
            const typed = envelope({ 'garden-layout': v4Record() })
            const older = envelope({ 'garden-layout': v4Record(), older: olderRecord() })

            expect(readFlagRecords(typed).withoutTypedValues).toBe(false)
            expect(readFlagRecords(older).withoutTypedValues).toBe(true)
            expect(readFlagRecords(envelope({})).withoutTypedValues).toBe(false)
        })

        it.each([
            // A v1 response with flags also comes from a server that does not serve v4.
            [
                'the oldest response shape',
                { featureFlags: { 'garden-layout': 'compact' }, featureFlagPayloads: {} },
                true,
            ],
            ['the oldest response shape without flags', { featureFlags: {}, featureFlagPayloads: {} }, false],
            ['a body without flags', { errorsWhileComputingFlags: false }, false],
            ['an empty body', {}, false],
        ])('returns %s unchanged', (_name, body, withoutTypedValues) => {
            expect(readFlagRecords(body as any)).toEqual({ body, withoutTypedValues })
        })

        it.each([[undefined], [null], ['oops'], [[1]]])(
            'returns a body that is not an object (%j) unchanged',
            (body) => {
                expect(readFlagRecords(body as any)).toEqual({ body, withoutTypedValues: false })
            }
        )
    })

    describe('records that cannot be read', () => {
        function expectOnlyThisRecordUnreadable(details: Record<string, FeatureFlagDetail>): void {
            expect(details['garden-layout']).toEqual({ key: 'garden-layout', ...UNREADABLE })
            expect(typedFlagDetailOf(details['garden-layout'])).toBeUndefined()
            expect(typedFlagDetailOf(details.sibling)).toMatchObject({
                key: 'sibling',
                value: 'compact',
                variant: 'compact',
            })
        }

        it.each([
            ['value', []],
            // JSON.parse reads an out-of-range number such as 1e999 as Infinity.
            ['value', JSON.parse('1e999')],
            ['key', 123],
            ['failed', 'true'],
            ['reason', 'targeting_match'],
            ['reason', ''],
            ['reason.code', 3],
            ['reason.condition_index', '0'],
            ['reason.condition_index', 0.5],
            ['reason.description', ['Matched']],
            ['metadata', []],
            ['metadata.id', '201'],
            ['metadata.version', true],
            ['metadata.config_version', '2'],
            ['metadata.description', 1],
            ['metadata.has_experiment', 'false'],
            ['metadata.rule_type', 2],
            ['metadata.rule_id', 3],
            ['metadata.experiment_id', '301'],
            ['metadata.variant_key', true],
            ['metadata.forced_variant', 'yes'],
        ])('a v4 record with a %s of the wrong type fails only itself', (memberPath, value) => {
            // structuredClone keeps Infinity, which a JSON round trip would turn into null.
            const body = envelope({
                'garden-layout': v4Record({ [memberPath]: value }),
                sibling: v4Record({ key: 'sibling' }),
            })

            expectOnlyThisRecordUnreadable(read(body))
        })

        it.each([['compact'], [null], [7], [[1]]])(
            'a record that is not an object (%j) fails only itself',
            (record) => {
                expectOnlyThisRecordUnreadable(
                    read(envelope({ 'garden-layout': record, sibling: v4Record({ key: 'sibling' }) }))
                )
            }
        )

        it('a value too deeply nested to encode as a payload fails only its own record', () => {
            const deep: Record<string, any> = {}
            let inner = deep
            for (let depth = 0; depth < 200_000; depth++) {
                inner.a = {}
                inner = inner.a
            }
            const body = envelope({ 'garden-layout': v4Record({ value: deep }), sibling: v4Record({ key: 'sibling' }) })

            // Not through `read`, which copies the body: the copy itself overflows.
            expectOnlyThisRecordUnreadable(readFlagRecords(body).body.flags as Record<string, FeatureFlagDetail>)
        })

        it('reads as a disabled flag with no payload, and leaves the other flags alone', async () => {
            const { flags, load: loadFlags } = await setup()

            await loadFlags(
                envelope({
                    'garden-layout': v4Record({ 'metadata.id': '201', 'metadata.payload': '{"columns":2}' }),
                    sibling: v4Record({ key: 'sibling' }),
                })
            )

            // The flag is off. It is not a flag without a value, which only a failed record is.
            expect(flags.getFeatureFlag('garden-layout', { send_event: false })).toBe(false)
            expect(flags.getFeatureFlagPayload('garden-layout')).toBeUndefined()
            expect(flags.getFeatureFlagResult('garden-layout', { send_event: false })).toEqual({
                key: 'garden-layout',
                enabled: false,
                variant: undefined,
                payload: undefined,
            })
            expect(flags.isFeatureEnabled('garden-layout', { send_event: false, defaultValue: true })).toBe(false)
            expect(flags.getFlags()).toEqual(['garden-layout', 'sibling'])
            expect(flags.getFeatureFlag('sibling', { send_event: false })).toBe('compact')
        })

        it('a server-failed record keeps its reason and metadata, and has no value', () => {
            const details = read(
                envelope({ 'garden-layout': build(RESPONSES, { template: 'error' }).flags['garden-layout'] })
            )

            expect(typedFlagDetailOf(details['garden-layout'])).toMatchObject({
                enabled: false,
                value: null,
                failed: true,
                reason: { code: 'error' },
                metadata: { config_version: 2 },
            })
        })

        it.each([
            ['a string value', { value: 'compact' }],
            ['a payload', { 'metadata.payload': '{"columns":2}' }],
            ['an object value', { value: { columns: 2 } }],
        ])('a failed v4 record that carries %s renders no value and no payload', async (_carried, overrides) => {
            const record = v4Record({
                failed: true,
                reason: { code: 'missing_dependency', condition_index: null },
                ...overrides,
            })
            const { flags, load: loadFlags } = await setup()

            expect(typedFlagDetailOf(read(envelope({ 'garden-layout': record }))['garden-layout'])).toMatchObject({
                enabled: false,
                variant: null,
                value: null,
                metadata: { payload: null },
            })
            await loadFlags(envelope({ 'garden-layout': record }))
            expect(flags.getFeatureFlag('garden-layout', { send_event: false })).toBeUndefined()
            expect(flags.getFeatureFlagPayload('garden-layout')).toBeUndefined()
        })
    })

    describe('failed records and records that cannot be read', () => {
        // A record that the server marks failed has no evaluated value. Its flag is unavailable,
        // which is not the same as off: the getters return no result and a caller's default
        // applies. Each case runs a failed v2 record and a failed v4 record through the same
        // steps. What the shared code does for the v2 record is the reference: the v4 path must
        // do the same.
        //
        // A typed record that cannot be read is not a failed record. The contract gives it
        // exactly `false`, so it is stored as a disabled flag with nothing else and does what a
        // disabled flag does. Its reference is a disabled v2 record.
        const KEY = 'garden-layout'
        const REASON = { code: 'dependency_error', condition_index: null, description: 'A dependency failed' }
        const CACHED = { value: 'wide', 'metadata.payload': '{"columns":4}' }

        const failedV2 = (): Record<string, any> =>
            olderRecord({
                enabled: false,
                variant: null,
                failed: true,
                reason: REASON,
                metadata: { id: 201, version: 7, description: null, payload: '{"remote":true}', has_experiment: false },
            })
        // A failed record can still carry a value and a payload. Neither is read.
        const failedV4 = (): Record<string, any> =>
            v4Record({ failed: true, reason: REASON, 'metadata.payload': '{"remote":true}' })
        const unreadableV4 = (): Record<string, any> =>
            v4Record({ 'metadata.id': '201', 'metadata.payload': '{"remote":true}' })

        type Harness = Awaited<ReturnType<typeof setup>>

        const flagEventsOf = (client: TestClient): Record<string, unknown>[] =>
            client.capturedEvents
                .filter((event) => event.event === '$feature_flag_called' && event.properties.$feature_flag === KEY)
                .map((event) => event.properties)

        /** What every public read returns for the flag and its sibling, and what the events carry. */
        function observe({ flags, client }: Harness): Record<string, unknown> {
            const quiet = { send_event: false }
            const reads = {
                result: flags.getFeatureFlagResult(KEY, quiet),
                value: flags.getFeatureFlag(KEY, quiet),
                enabled: flags.isFeatureEnabled(KEY, quiet),
                enabledWithDefault: flags.isFeatureEnabled(KEY, { ...quiet, defaultValue: true }),
                payload: flags.getFeatureFlagPayload(KEY),
                flags: flags.getFlags(),
                variants: flags.getFlagVariants(),
                payloads: flags.getFlagPayloads(),
                all: flags.getAllFeatureFlags(),
                markedFailed: flags.getFeatureFlagDetails(KEY)?.failed === true,
                sibling: flags.getFeatureFlagResult('sibling', quiet),
            }
            // A tracked read, twice: the call is reported once.
            const tracked = [flags.getFeatureFlag(KEY), flags.getFeatureFlag(KEY)]
            const [called, ...repeated] = flagEventsOf(client)
            // Every other event carries the flags that have a value.
            client.capture('garden-event')
            const other = client.capturedEvents[client.capturedEvents.length - 1]!.properties
            return {
                ...reads,
                tracked,
                repeatedCalls: repeated.length,
                response: called?.$feature_flag_response,
                error: called?.$feature_flag_error,
                eventPayload: called?.$feature_flag_payload,
                onOtherEvents: {
                    value: other[`$feature/${KEY}`],
                    active: other.$active_feature_flags,
                    payloads: other.$feature_flag_payloads,
                },
            }
        }

        const UNAVAILABLE = {
            result: undefined,
            value: undefined,
            enabled: undefined,
            enabledWithDefault: true,
            payload: undefined,
            flags: ['sibling'],
            variants: { sibling: 'compact' },
            payloads: { sibling: null },
            markedFailed: true,
            tracked: [undefined, undefined],
            repeatedCalls: 0,
            response: undefined,
            eventPayload: null,
            onOtherEvents: { value: undefined, active: ['sibling'], payloads: { sibling: null } },
        }

        const KINDS: [string, () => Record<string, any>, FlagsResponseFormat | null][] = [
            // The reference: a client that does not opt in reads the v2 record as sent.
            ['a failed v2 record', failedV2, null],
            ['a failed v2 record that a v4 client reads', failedV2, flagsResponseV4],
            ['a failed v4 record', failedV4, flagsResponseV4],
        ]
        const CASES = KINDS.flatMap(([name, record, format]) =>
            [true, false, undefined].map(
                (errors): [string, () => Record<string, any>, FlagsResponseFormat | null, boolean | undefined] => [
                    `${name}, errorsWhileComputingFlags ${errors}`,
                    record,
                    format,
                    errors,
                ]
            )
        )
        const sibling = (format: FlagsResponseFormat | null): Record<string, any> =>
            format ? v4Record({ key: 'sibling' }) : olderRecord({ key: 'sibling' })
        const cached = (format: FlagsResponseFormat | null): Record<string, any> =>
            format ? v4Record(CACHED) : olderRecord({ variant: 'wide', 'metadata.payload': '{"columns":4}' })

        it.each(CASES)('%s: the flag has no value when none is stored', async (_name, record, format, errors) => {
            const harness = await setup(format)
            await harness.load(
                envelope({ [KEY]: record(), sibling: sibling(format) }, { errorsWhileComputingFlags: errors })
            )

            expect(observe(harness)).toMatchObject({
                ...UNAVAILABLE,
                // The failure of the flag is reported, beside a response-wide error.
                error: errors ? 'errors_while_computing_flags,evaluation_failed' : 'evaluation_failed',
                sibling: { key: 'sibling', enabled: true, variant: 'compact' },
            })
            expect(harness.flags.getAllFeatureFlags().map((flag) => flag.key)).toEqual(['sibling'])
        })

        it.each(CASES)(
            '%s: a complete response drops the stored value, and a response with errors keeps it',
            async (_name, record, format, errors) => {
                const harness = await setup(format)
                await harness.load(envelope({ [KEY]: cached(format), sibling: sibling(format) }))
                expect(harness.flags.getFeatureFlag(KEY, { send_event: false })).toBe('wide')

                await harness.load(
                    envelope({ [KEY]: record(), sibling: sibling(format) }, { errorsWhileComputingFlags: errors })
                )

                const observed = observe(harness)
                if (errors) {
                    // The response is merged into the stored flags, so the stored value stays.
                    expect(observed).toMatchObject({
                        result: { key: KEY, enabled: true, variant: 'wide', payload: { columns: 4 } },
                        value: 'wide',
                        enabled: true,
                        enabledWithDefault: true,
                        payload: { columns: 4 },
                        flags: [KEY, 'sibling'],
                        markedFailed: false,
                        tracked: ['wide', 'wide'],
                        response: 'wide',
                        error: 'errors_while_computing_flags',
                        onOtherEvents: { value: 'wide', active: [KEY, 'sibling'] },
                    })
                } else {
                    // A failed flag alone does not keep a value that an earlier response supplied.
                    expect(observed).toMatchObject({ ...UNAVAILABLE, error: 'evaluation_failed' })
                }
            }
        )

        it.each(KINDS)('%s: a survey-only response keeps the stored value', async (_name, record, format) => {
            const harness = await setup(format, { onlyEvaluateSurveyFeatureFlags: true })
            await harness.load(envelope({ [KEY]: cached(format), sibling: sibling(format) }))

            await harness.load(envelope({ [KEY]: record() }))

            expect(observe(harness)).toMatchObject({
                value: 'wide',
                payload: { columns: 4 },
                markedFailed: false,
                response: 'wide',
                error: undefined,
            })
        })

        it.each(KINDS.slice(1))(
            '%s: reads exactly as the failed v2 record does in a client that does not opt in',
            async (_name, record, format) => {
                const reference = await setup(null)
                await reference.load(envelope({ [KEY]: failedV2(), sibling: olderRecord({ key: 'sibling' }) }))
                const harness = await setup(format)
                await harness.load(envelope({ [KEY]: record(), sibling: sibling(format) }))

                const { sibling: _referenceSibling, ...expected } = observe(reference)
                const { sibling: _sibling, ...observed } = observe(harness)

                expect(observed).toEqual(expected)
            }
        )

        // What a disabled flag does: it is off, it is in the flags, and its call has no error.
        const OFF = {
            result: { key: KEY, enabled: false, variant: undefined, payload: undefined },
            value: false,
            enabled: false,
            enabledWithDefault: false,
            payload: undefined,
            flags: [KEY, 'sibling'],
            variants: { [KEY]: false, sibling: 'compact' },
            payloads: { sibling: null },
            markedFailed: false,
            tracked: [false, false],
            repeatedCalls: 0,
            response: false,
            eventPayload: null,
            onOtherEvents: { value: false, active: ['sibling'], payloads: { sibling: null } },
        }
        const disabledV2 = (): Record<string, any> => olderRecord({ enabled: false, variant: null })
        const ERROR_BITS = [[true], [false], [undefined]]

        it.each(ERROR_BITS)(
            'an unreadable v4 record reads as a disabled flag when none is stored (errorsWhileComputingFlags %s)',
            async (errors) => {
                const harness = await setup()
                await harness.load(
                    envelope(
                        { [KEY]: unreadableV4(), sibling: v4Record({ key: 'sibling' }) },
                        { errorsWhileComputingFlags: errors }
                    )
                )

                expect(observe(harness)).toMatchObject({
                    ...OFF,
                    // The record adds no error of its own.
                    error: errors ? 'errors_while_computing_flags' : undefined,
                    sibling: { key: 'sibling', enabled: true, variant: 'compact' },
                })
                expect(harness.flags.getAllFeatureFlags().map((flag) => flag.key)).toEqual([KEY, 'sibling'])
            }
        )

        // A failed record keeps a stored value when the response is merged. An unreadable record is
        // not failed, so it replaces the stored value like any other record, in every response.
        it.each(ERROR_BITS)(
            'an unreadable v4 record replaces a stored value (errorsWhileComputingFlags %s)',
            async (errors) => {
                const harness = await setup()
                await harness.load(envelope({ [KEY]: v4Record(CACHED), sibling: v4Record({ key: 'sibling' }) }))
                expect(harness.flags.getFeatureFlag(KEY, { send_event: false })).toBe('wide')

                await harness.load(
                    envelope(
                        { [KEY]: unreadableV4(), sibling: v4Record({ key: 'sibling' }) },
                        { errorsWhileComputingFlags: errors }
                    )
                )

                expect(observe(harness)).toMatchObject({
                    ...OFF,
                    error: errors ? 'errors_while_computing_flags' : undefined,
                })
            }
        )

        it('an unreadable v4 record of a survey-only response replaces the stored value', async () => {
            const harness = await setup(flagsResponseV4, { onlyEvaluateSurveyFeatureFlags: true })
            await harness.load(envelope({ [KEY]: v4Record(CACHED), sibling: v4Record({ key: 'sibling' }) }))

            await harness.load(envelope({ [KEY]: unreadableV4() }))

            expect(observe(harness)).toMatchObject({ ...OFF, error: undefined })
        })

        it.each(ERROR_BITS)(
            'an unreadable v4 record reads exactly as a disabled v2 record does in a client that does not opt in (errorsWhileComputingFlags %s)',
            async (errors) => {
                const reference = await setup(null)
                await reference.load(
                    envelope(
                        { [KEY]: disabledV2(), sibling: olderRecord({ key: 'sibling' }) },
                        { errorsWhileComputingFlags: errors }
                    )
                )
                const harness = await setup()
                await harness.load(
                    envelope(
                        { [KEY]: unreadableV4(), sibling: v4Record({ key: 'sibling' }) },
                        { errorsWhileComputingFlags: errors }
                    )
                )

                const { sibling: _referenceSibling, ...expected } = observe(reference)
                const { sibling: _sibling, ...observed } = observe(harness)

                expect(observed).toEqual(expected)
                expect(observed).toMatchObject({ value: false, response: false })
            }
        )

        it('a failed record and an unreadable record of one response read differently', async () => {
            const { flags, load: loadFlags } = await setup()
            await loadFlags(envelope({ failed: failedV4(), unreadable: unreadableV4() }))
            const quiet = { send_event: false }

            // The failed flag has no value. The unreadable one is off.
            expect(flags.getFeatureFlag('failed', quiet)).toBeUndefined()
            expect(flags.getFeatureFlag('unreadable', quiet)).toBe(false)
            expect(flags.isFeatureEnabled('failed', { ...quiet, defaultValue: true })).toBe(true)
            expect(flags.isFeatureEnabled('unreadable', { ...quiet, defaultValue: true })).toBe(false)
            expect(flags.getFlags()).toEqual(['unreadable'])
            expect(flags.getFlagVariants()).toEqual({ unreadable: false })
        })

        it('stores a failed v4 record with its reason and metadata, and an unreadable one as a disabled flag with nothing else', async () => {
            const { client, load: loadFlags } = await setup()

            await loadFlags(envelope({ failed: failedV4(), unreadable: unreadableV4() }))

            expect(storedDetails(client).failed).toMatchObject({
                enabled: false,
                variant: null,
                value: null,
                failed: true,
                // A null member of the record is left out of the stored one.
                reason: { code: REASON.code, description: REASON.description },
                metadata: { id: 201, payload: null, config_version: 2 },
            })
            // No failure mark, and no other mark: the stored record is the one of a disabled flag.
            expect(storedDetails(client).unreadable).toEqual({ key: 'unreadable', enabled: false })
            expect(client.kv.get('$enabled_feature_flags')).toEqual({ unreadable: false })
            expect(client.kv.get('$feature_flag_payloads')).toEqual({})
        })

        it('reports what the server says about a failed flag, and a plain disabled flag for an unreadable record', async () => {
            const { flags, client, load: loadFlags } = await setup()
            await loadFlags(envelope({ failed: { ...failedV4(), key: 'failed' }, unreadable: unreadableV4() }))

            flags.getFeatureFlag('failed')
            flags.getFeatureFlag('unreadable')

            const [failed, unreadable] = client.capturedEvents.map((event) => event.properties)
            // The record has config version 2, so its call names the reason by its code.
            expect(failed).toMatchObject({
                $feature_flag: 'failed',
                $feature_flag_error: 'evaluation_failed',
                $feature_flag_config_version: 2,
                $feature_flag_reason_code: 'dependency_error',
                $feature_flag_id: 201,
                $feature_flag_version: 7,
            })
            expect(failed).not.toHaveProperty('$feature_flag_reason')
            expect(failed!.$feature_flag_response).toBeUndefined()
            // The SDK read no field of the record, so it reports none, and it adds no error.
            expect(unreadable).toMatchObject({ $feature_flag: 'unreadable', $feature_flag_response: false })
            for (const name of [
                '$feature_flag_error',
                '$feature_flag_reason',
                '$feature_flag_reason_code',
                '$feature_flag_config_version',
                '$feature_flag_id',
                '$feature_flag_version',
            ]) {
                expect(unreadable).not.toHaveProperty(name)
            }
        })
    })

    describe('field rules', () => {
        it('ignores unknown fields and null optional fields, and stores only the fields it reads', () => {
            const record = v4Record({ future_field: { nested: true }, conditions: 'not read' })
            record.reason.future_reason = 1
            Object.assign(record.metadata, { future_metadata: [1], variant_key: null, holdout_id: '401' })

            const detail = JSON.parse(JSON.stringify(read(envelope({ 'garden-layout': record }))['garden-layout']))

            expect(detail).toEqual({
                key: 'garden-layout',
                enabled: true,
                variant: 'compact',
                value: 'compact',
                reason: { code: 'targeting_match', condition_index: 0, description: 'Matched rule 1' },
                metadata: {
                    id: 201,
                    version: 7,
                    payload: null,
                    has_experiment: false,
                    config_version: 2,
                    rule_type: 'targeted_release',
                    rule_id: RULE_ID,
                },
            })
        })

        it('checks an experiment ID but does not keep it', () => {
            const detail = read(envelope({ 'garden-layout': v4Record({ 'metadata.experiment_id': 301 }) }))

            expect(JSON.parse(JSON.stringify(detail['garden-layout'])).metadata).not.toHaveProperty('experiment_id')
        })

        it.each([
            ['a string that differs from the map key', 'another-key'],
            ['absent', undefined],
            ['null', null],
        ])('stores the map key when the key member is %s', (_name, key) => {
            const record = v4Record({ key })

            expect(read(envelope({ 'garden-layout': record }))['garden-layout']!.key).toBe('garden-layout')
        })

        it('reads a flag whose key is the name of an object member like any other', async () => {
            // JSON.parse defines `__proto__` as an own key, as it does for every flag key.
            const body = JSON.parse(
                JSON.stringify(
                    envelope({ placeholder: v4Record({ key: '__proto__' }), constructor: v4Record() })
                ).replace('"placeholder":', '"__proto__":')
            )
            const details = readFlagRecords(body).body.flags!

            expect(Object.keys(details).sort()).toEqual(['__proto__', 'constructor'])
            expect(typedFlagDetailOf(Object.getOwnPropertyDescriptor(details, '__proto__')!.value)).toMatchObject({
                key: '__proto__',
                value: 'compact',
            })
            expect(typedFlagDetailOf(details.constructor)).toMatchObject({ key: 'constructor', value: 'compact' })
            expect(Object.getPrototypeOf(details)).toBe(Object.prototype)
        })

        it('reads integral JSON numbers as integers', () => {
            const body = JSON.parse(
                JSON.stringify(envelope({ 'garden-layout': v4Record() })).replace(
                    '"config_version":2',
                    '"config_version":2.0'
                )
            )

            expect(typedFlagDetailOf(read(body)['garden-layout'])!.metadata!.config_version).toBe(2)
        })

        it('reads a record without metadata or reason', () => {
            const detail = read(envelope({ 'garden-layout': { key: 'garden-layout', value: true } }))

            expect(detail['garden-layout']).toEqual({
                key: 'garden-layout',
                enabled: true,
                variant: null,
                value: true,
                reason: undefined,
                metadata: undefined,
            })
        })
    })

    describe('legacy rendering', () => {
        it.each([
            // An enabled flag without a payload has a null payload, as from a v2 record.
            [true, true, null],
            [false, false, undefined],
            [null, false, undefined],
            ['compact', 'compact', null],
            [12.5, true, 12.5],
            [0, true, 0],
            [{ columns: 2 }, true, { columns: 2 }],
        ])('renders the value %j as %j with payload %j', async (value, legacyValue, payload) => {
            const { flags, load: loadFlags } = await setup()

            await loadFlags(envelope({ 'garden-layout': v4Record({ value }) }))

            expect(flags.getFeatureFlag('garden-layout', { send_event: false })).toEqual(legacyValue)
            expect(flags.isFeatureEnabled('garden-layout', { send_event: false })).toBe(!!legacyValue)
            expect(flags.getFeatureFlagPayload('garden-layout')).toEqual(payload)
        })

        it.each([
            [25, '25'],
            [{ columns: 2 }, '{"columns":2}'],
        ])('uses a number or object value %j as its own payload and ignores a sent payload', (value, encoded) => {
            const detail = read(envelope({ 'garden-layout': v4Record({ value, 'metadata.payload': '999' }) }))

            expect(detail['garden-layout']!.metadata?.payload).toBe(encoded)
        })

        it('keeps the payload of a boolean or string value as sent', () => {
            const details = read(
                envelope({
                    'bool-flag': v4Record({ key: 'bool-flag', value: true, 'metadata.payload': '{"columns": 2}' }),
                    'string-flag': v4Record({ key: 'string-flag', 'metadata.payload': { columns: 2 } }),
                    'no-payload': v4Record({ key: 'no-payload' }),
                })
            )

            expect(details['bool-flag']!.metadata?.payload).toBe('{"columns": 2}')
            expect(details['string-flag']!.metadata?.payload).toEqual({ columns: 2 })
            expect(details['no-payload']!.metadata?.payload).toBeNull()
        })

        it('encodes number and object payloads as compact JSON in wire key order', () => {
            const details = read(
                envelope({
                    number: v4Record({ key: 'number', value: 1.5e-7 }),
                    object: v4Record({ key: 'object', value: { b: 'ü', a: [1, true, null] } }),
                })
            )

            expect(details.number!.metadata?.payload).toBe('1.5e-7')
            expect(details.object!.metadata?.payload).toBe('{"b":"ü","a":[1,true,null]}')
        })

        // A v2 record carries `variant: null` for a flag without a variant, and the events of an
        // overridden flag depend on it.
        it.each([[true], [false], [null], [12.5], [{ columns: 2 }]])(
            'renders a null variant for the value %j, as a v2 record carries it',
            (value) => {
                expect(read(envelope({ 'garden-layout': v4Record({ value }) }))['garden-layout']!.variant).toBeNull()
            }
        )
    })

    describe('legacy parity corpus', () => {
        /** The v4 record of a v1 flag: `value` is the variant, or `enabled` without one. */
        function v4RecordForV1Outcome(outcome: any): Record<string, unknown> {
            const metadata: Record<string, unknown> = {
                id: outcome.flag_id,
                version: outcome.flag_version,
                config_version: 1,
                payload: outcome.payload,
                has_experiment: false,
            }
            if (!isNull(outcome.variant)) {
                metadata.variant_key = outcome.variant
            }
            return {
                key: outcome.key,
                value: outcome.failed ? null : (outcome.variant ?? outcome.enabled),
                reason: outcome.reason,
                metadata,
                ...(outcome.failed ? { failed: true } : {}),
            }
        }

        /** What the legacy getters return for `keys` after the client loads `body`. */
        async function legacyReads(body: unknown, keys: string[]): Promise<Record<string, unknown>> {
            const { flags, load: loadFlags } = await setup()
            await loadFlags(body)
            return Object.fromEntries(
                keys.map((key) => [
                    key,
                    {
                        value: flags.getFeatureFlag(key, { send_event: false }),
                        payload: flags.getFeatureFlagPayload(key) ?? null,
                    },
                ])
            )
        }

        it.each(byId(LEGACY_PROJECTION.cases))(
            'returns the same legacy values for %s from both shapes',
            async (_id, testCase) => {
                const { flags_v2: v2Response, flags_v1: v1Maps } = testCase.projections
                const outcome = testCase.outcome
                const v4Response = {
                    errorsWhileComputingFlags: v2Response.errorsWhileComputingFlags,
                    flags: outcome.omitted ? {} : { [outcome.key]: v4RecordForV1Outcome(outcome) },
                }
                const keys = [outcome.key]

                expect(await legacyReads(v4Response, keys)).toEqual(await legacyReads(v2Response, keys))
                // A failed record of a response that reports errors is not stored, so it has no value.
                if (outcome.key in v1Maps.featureFlags && !outcome.failed) {
                    const payload = v1Maps.featureFlagPayloads[outcome.key]
                    expect(await legacyReads(v4Response, keys)).toEqual({
                        [outcome.key]: {
                            value: v1Maps.featureFlags[outcome.key],
                            payload: isUndefined(payload) ? null : JSON.parse(payload),
                        },
                    })
                }
            }
        )

        const valueSuccessCases = VALUE_CORPUS.cases.filter((testCase: any) => testCase.expected.status === 'success')

        it.each(byId(valueSuccessCases))('renders the legacy cells of %s from both shapes', async (_id, testCase) => {
            const { expected, legacy } = testCase
            const rule = expected.rule
            const reason = {
                code: expected.reason,
                condition_index: rule ? rule.index : null,
                description: 'Evaluated',
            }
            const metadata = { id: 401, version: 3, description: null, has_experiment: false }
            const v2Record = {
                key: 'typed-flag',
                enabled: legacy.enabled,
                variant: legacy.variant,
                reason,
                metadata: { ...metadata, payload: isNull(legacy.payload) ? null : JSON.stringify(legacy.payload) },
            }
            const typedRecord = {
                key: 'typed-flag',
                value: expected.value,
                reason,
                metadata: {
                    ...metadata,
                    config_version: 2,
                    payload: null,
                    ...(rule ? { rule_type: rule.rule_type, rule_id: rule.id } : {}),
                },
            }

            for (const record of [v2Record, typedRecord]) {
                const { flags, client, load: loadFlags } = await setup()
                await loadFlags(envelope({ 'typed-flag': record }))

                expect(client.kv.get('$enabled_feature_flags')).toEqual({ 'typed-flag': legacy.value })
                // Only an enabled flag has a stored payload, which is null when the flag has none.
                expect(client.kv.get('$feature_flag_payloads')).toEqual(
                    legacy.enabled
                        ? { 'typed-flag': isNull(legacy.payload) ? null : JSON.stringify(legacy.payload) }
                        : {}
                )
                expect(flags.getFeatureFlagResult('typed-flag', { send_event: false })).toEqual({
                    key: 'typed-flag',
                    enabled: legacy.enabled,
                    variant: legacy.variant ?? undefined,
                    payload: legacy.enabled ? legacy.payload : undefined,
                })
            }
        })
    })

    describe('stored flag state', () => {
        const split = (overrides: Record<string, unknown> = {}): Record<string, any> =>
            v4Record({
                key: 'split',
                value: 'arm-b',
                'reason.code': 'experiment_split',
                'metadata.rule_type': 'experiment',
                'metadata.variant_key': 'arm-b',
                ...overrides,
            })

        it('stores the typed record under the existing key, and adds no stored key', async () => {
            const typed = await setup()
            await typed.load(envelope({ split: split() }))
            const older = await setup(null)
            await older.load(envelope({ split: olderRecord({ key: 'split', variant: 'arm-b' }) }))

            const storedKeys = (client: TestClient): string[] =>
                [
                    '$active_feature_flags',
                    '$enabled_feature_flags',
                    '$feature_flag_details',
                    '$feature_flag_errors',
                    '$feature_flag_evaluated_at',
                    '$feature_flag_payloads',
                    '$feature_flag_request_id',
                    '$minimal_flag_called_events',
                ].filter((key) => !isUndefined(client.kv.get(key)))

            expect(typedFlagDetailOf(storedDetails(typed.client).split)).toMatchObject({
                value: 'arm-b',
                metadata: { config_version: 2, rule_type: 'experiment', rule_id: RULE_ID, variant_key: 'arm-b' },
            })
            expect(storedKeys(typed.client)).toEqual(storedKeys(older.client))
            for (const key of ['$active_feature_flags', '$enabled_feature_flags', '$feature_flag_payloads']) {
                expect(typed.client.kv.get(key)).toEqual(older.client.kv.get(key))
            }
        })

        it('keeps the typed record of a flag whose next record failed, when the response reports errors', async () => {
            const { flags, client, load: loadFlags } = await setup()
            await loadFlags(envelope({ split: split(), other: v4Record({ key: 'other' }) }))

            await loadFlags(
                envelope(
                    {
                        split: split({ value: null, failed: true, 'reason.code': 'error' }),
                        other: v4Record({ key: 'other', value: 'wide' }),
                    },
                    { errorsWhileComputingFlags: true }
                )
            )

            expect(flags.getFeatureFlag('split', { send_event: false })).toBe('arm-b')
            expect(typedFlagDetailOf(storedDetails(client).split)).toMatchObject({
                value: 'arm-b',
                reason: { code: 'experiment_split' },
            })
            expect(typedFlagDetailOf(storedDetails(client).other)).toMatchObject({ value: 'wide' })
        })

        // Only a failed record leaves the cached flag in place when a response is merged.
        it('replaces the cached flag with a record that cannot be read, also when the response reports errors', async () => {
            const { flags, client, load: loadFlags } = await setup()
            await loadFlags(envelope({ split: split() }))

            await loadFlags(envelope({ split: split({ 'metadata.rule_id': 3 }) }, { errorsWhileComputingFlags: true }))

            expect(flags.getFeatureFlag('split', { send_event: false })).toBe(false)
            expect(storedDetails(client).split).toEqual({ key: 'split', enabled: false })
        })

        it('replaces the cached flag with a record that cannot be read, in a complete response', async () => {
            const { flags, client, load: loadFlags } = await setup()
            await loadFlags(envelope({ split: split() }))

            await loadFlags(envelope({ split: split({ 'metadata.rule_id': 3 }) }))

            expect(flags.getFeatureFlag('split', { send_event: false })).toBe(false)
            expect(storedDetails(client).split).toEqual({ key: 'split', enabled: false })
        })

        it('merges the typed records of a survey-only response into the stored flags', async () => {
            const {
                flags,
                client,
                load: loadFlags,
            } = await setup(flagsResponseV4, {
                onlyEvaluateSurveyFeatureFlags: true,
            })
            await loadFlags(envelope({ split: split(), other: v4Record({ key: 'other' }) }))

            await loadFlags(
                envelope({
                    other: v4Record({ key: 'other', value: 12.5 }),
                    survey: v4Record({ key: 'survey', value: true }),
                })
            )

            expect(flags.getFlagVariants()).toEqual({ split: 'arm-b', other: true, survey: true })
            expect(flags.getFlagPayloads()).toEqual({ split: null, other: '12.5', survey: null })
            expect(typedFlagDetailOf(storedDetails(client).split)).toMatchObject({ value: 'arm-b' })
            expect(typedFlagDetailOf(storedDetails(client).other)).toMatchObject({ value: 12.5 })
            expect(typedFlagDetailOf(storedDetails(client).survey)).toMatchObject({ value: true })
        })

        it('replaces the typed records with those of the next complete response', async () => {
            const { client, load: loadFlags } = await setup()
            await loadFlags(envelope({ split: split(), other: v4Record({ key: 'other' }) }))

            await loadFlags(envelope({ split: olderRecord({ key: 'split', variant: 'arm-b' }) }))

            expect(Object.keys(storedDetails(client))).toEqual(['split'])
            expect(typedFlagDetailOf(storedDetails(client).split)).toBeUndefined()
        })

        it('keeps no typed record of bootstrapped flags', async () => {
            const { flags, client } = await setup(flagsResponseV4, {
                bootstrap: { featureFlags: { split: 'arm-a' }, featureFlagPayloads: { split: { columns: 2 } } },
            })

            expect(flags.getFeatureFlag('split', { send_event: false })).toBe('arm-a')
            expect(flags.getFeatureFlagDetails('split')).toBeUndefined()
            expect(storedDetails(client)).toEqual({})
        })

        it('keeps no typed record of flags that updateFlags sets', async () => {
            const { flags, client, load: loadFlags } = await setup()
            await loadFlags(envelope({ split: split() }))

            flags.updateFlags({ other: 'wide' }, undefined, { merge: true })

            expect(flags.getFlagVariants()).toEqual({ split: 'arm-b', other: 'wide' })
            expect(typedFlagDetailOf(storedDetails(client).split)).toBeUndefined()
            expect(typedFlagDetailOf(storedDetails(client).other)).toBeUndefined()
        })

        it('leaves the stored record alone when the flag is overridden', async () => {
            const { flags, client, load: loadFlags } = await setup()
            await loadFlags(envelope({ split: split() }))
            const stored = structuredClone(storedDetails(client).split)

            flags.overrideFeatureFlags({
                flags: { split: 'arm-a' },
                payloads: { split: { forced: true } },
                suppressWarning: true,
            })

            expect(flags.getFeatureFlag('split', { send_event: false })).toBe('arm-a')
            expect(storedDetails(client).split).toEqual(stored)
        })

        it('reads a stored record without a typed value, as an older SDK version stores it', async () => {
            const { flags, client } = await setup()
            const record = olderRecord({ key: 'split', variant: 'arm-b' })
            client.kv.set({
                $active_feature_flags: ['split'],
                $enabled_feature_flags: { split: 'arm-b' },
                $feature_flag_payloads: { split: null },
                $feature_flag_details: { split: record },
            })

            expect(flags.getFeatureFlag('split', { send_event: false })).toBe('arm-b')
            expect(flags.getFeatureFlagDetails('split')).toEqual(record)
            expect(typedFlagDetailOf(flags.getFeatureFlagDetails('split'))).toBeUndefined()
            expect(client.sentRequests).toEqual([])
        })
    })

    describe('public reads of a flag record', () => {
        // The members of a flag record that the public types declare. The typed value and the rule
        // metadata are stored with the record for this SDK's own use. No public type declares
        // them, so no public read returns them. A member that is not listed here fails these tests.
        const DETAIL_MEMBERS = [
            'key',
            'enabled',
            'variant',
            'reason',
            'metadata',
            'failed',
            'original_enabled',
            'original_variant',
        ]
        const REASON_MEMBERS = ['code', 'condition_index', 'description']
        const METADATA_MEMBERS = ['id', 'version', 'description', 'payload', 'has_experiment', 'original_payload']

        /** The members of `value` that have a value and that the public type does not declare. */
        const undeclared = (value: Record<string, any> | null | undefined, declared: string[]): string[] =>
            Object.keys(value ?? {}).filter((name) => !isUndefined(value![name]) && !declared.includes(name))

        /** The members a public read returns for one record that no public type declares. */
        const undeclaredMembers = (detail: FeatureFlagDetail | undefined): string[] => [
            ...undeclared(detail, DETAIL_MEMBERS),
            ...undeclared(detail?.reason, REASON_MEMBERS).map((name) => `reason.${name}`),
            ...undeclared(detail?.metadata, METADATA_MEMBERS).map((name) => `metadata.${name}`),
        ]

        /** Checks both public reads of every stored record against the stored record itself. */
        function expectOnlyDeclaredMembers(flags: PostHogFeatureFlags, stored: Record<string, any>): void {
            const details = flags.getFlagsWithDetails()
            expect(Object.keys(details)).toEqual(Object.keys(stored))
            for (const key of Object.keys(stored)) {
                const detail: Record<string, any> = details[key]!
                expect([key, undeclaredMembers(detail as FeatureFlagDetail)]).toEqual([key, []])
                // Every declared member is returned as it is stored.
                for (const name of DETAIL_MEMBERS.filter((member) => member !== 'metadata')) {
                    expect([key, name, detail[name]]).toEqual([key, name, stored[key][name]])
                }
                for (const name of METADATA_MEMBERS) {
                    expect([key, name, detail.metadata?.[name]]).toEqual([key, name, stored[key].metadata?.[name]])
                }
                expect(flags.getFeatureFlagDetails(key)).toEqual(detail)
            }
        }

        const validCases = RESPONSES.cases.filter((testCase: any) => testCase.expected === 'valid')

        it.each(byId(validCases))('return only the declared members of %s', async (_id, testCase) => {
            const { flags, client, load: loadFlags } = await setup()
            await loadFlags(build(RESPONSES, testCase))
            const stored = structuredClone(storedDetails(client))

            expectOnlyDeclaredMembers(flags, stored)
            // The reads leave the stored records, with their typed members, as they were.
            expect(storedDetails(client)).toEqual(stored)
        })

        it('return no typed member of a record that has every one', async () => {
            const { flags, client, load: loadFlags } = await setup()
            const record = v4Record({
                value: { columns: 2 },
                'reason.code': 'experiment_split',
                'metadata.description': 'Garden layout',
                'metadata.rule_type': 'experiment',
                'metadata.variant_key': 'arm-b',
                'metadata.forced_variant': true,
            })
            await loadFlags(envelope({ 'garden-layout': record }))

            // The stored record has them.
            expect(storedDetails(client)['garden-layout']).toMatchObject({
                value: { columns: 2 },
                metadata: {
                    config_version: 2,
                    rule_type: 'experiment',
                    rule_id: RULE_ID,
                    variant_key: 'arm-b',
                    forced_variant: true,
                },
            })
            const expected = {
                key: 'garden-layout',
                enabled: true,
                variant: null,
                reason: { code: 'experiment_split', condition_index: 0, description: 'Matched rule 1' },
                metadata: {
                    id: 201,
                    version: 7,
                    description: 'Garden layout',
                    has_experiment: false,
                    payload: '{"columns":2}',
                },
            }
            expect(flags.getFeatureFlagDetails('garden-layout')).toEqual(expected)
            expect(flags.getFlagsWithDetails()).toEqual({ 'garden-layout': expected })
            expect(JSON.stringify(flags.getFlagsWithDetails())).not.toMatch(
                /"(value|config_version|rule_type|rule_id|variant_key|forced_variant)"/
            )
        })

        it('return no typed member of an overridden flag', async () => {
            const { flags, client, load: loadFlags } = await setup()
            await loadFlags(
                envelope({
                    'garden-layout': v4Record(),
                    'payload-only': v4Record({ key: 'payload-only' }),
                    untouched: v4Record({ key: 'untouched', value: 12.5 }),
                })
            )
            const stored = structuredClone(storedDetails(client))

            flags.overrideFeatureFlags({
                flags: { 'garden-layout': 'wide', 'override-only': true },
                payloads: { 'garden-layout': { forced: true }, 'payload-only': { forced: true } },
                suppressWarning: true,
            })

            const details = flags.getFlagsWithDetails()
            expect(Object.keys(details).sort()).toEqual(['garden-layout', 'override-only', 'payload-only', 'untouched'])
            for (const key of Object.keys(details)) {
                expect([key, undeclaredMembers(details[key])]).toEqual([key, []])
                expect(flags.getFeatureFlagDetails(key)).toEqual(details[key])
            }
            expect(details['garden-layout']).toMatchObject({
                enabled: true,
                variant: 'wide',
                original_variant: 'compact',
                metadata: { id: 201, payload: { forced: true }, original_payload: null },
            })
            expect(details['payload-only']).toMatchObject({
                variant: 'compact',
                metadata: { payload: { forced: true } },
            })
            expect(storedDetails(client)).toEqual(stored)
        })

        it('return no typed member of a record that another page stored', async () => {
            const first = await setup()
            await first.load(envelope({ 'garden-layout': v4Record() }))
            const stored = structuredClone(storedDetails(first.client))

            // The next page reads the stored flags before its own response arrives.
            const { flags, client } = await setup()
            client.kv.set({
                $active_feature_flags: ['garden-layout'],
                $enabled_feature_flags: { 'garden-layout': 'compact' },
                $feature_flag_payloads: { 'garden-layout': null },
                $feature_flag_details: JSON.parse(JSON.stringify(stored)),
            })

            expect(typedFlagDetailOf(stored['garden-layout'])).toBeDefined()
            expectOnlyDeclaredMembers(flags, JSON.parse(JSON.stringify(stored)))
        })

        it('keep the typed members of the stored flags that a merged response leaves out', async () => {
            const {
                flags,
                client,
                load: loadFlags,
            } = await setup(flagsResponseV4, {
                onlyEvaluateSurveyFeatureFlags: true,
            })
            await loadFlags(envelope({ 'garden-layout': v4Record() }))
            expect(undeclaredMembers(flags.getFeatureFlagDetails('garden-layout'))).toEqual([])

            await loadFlags(envelope({ survey: v4Record({ key: 'survey', value: true }) }))

            // The response is merged into the stored records, not into what the public read returns.
            expect(typedFlagDetailOf(storedDetails(client)['garden-layout'])).toMatchObject({
                value: 'compact',
                metadata: { config_version: 2, rule_type: 'targeted_release', rule_id: RULE_ID },
            })
            expect(undeclaredMembers(flags.getFeatureFlagDetails('garden-layout'))).toEqual([])
        })

        it.each([
            ['a record without a typed value', olderRecord()],
            ['a record that could not be read', { key: 'garden-layout', enabled: false }],
        ])('return %s as it is stored', (_name, record) => {
            expect(publicFlagDetail(record as FeatureFlagDetail)).toBe(record)
        })

        it('return the stored records as they are for a client that does not opt in', async () => {
            const { flags, client, load: loadFlags } = await setup(null)
            await loadFlags(envelope({ 'garden-layout': olderRecord() }))

            expect(flags.getFlagsWithDetails()).toEqual(storedDetails(client))
            expect(flags.getFeatureFlagDetails('garden-layout')).toEqual(olderRecord())
        })
    })
})
