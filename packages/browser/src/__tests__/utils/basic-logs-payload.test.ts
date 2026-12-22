import { buildOtlpLogRecord, buildOtlpLogsPayload, buildResourceAttributes } from '@posthog/core'
import { resolveLogsConfig, type BrowserLogsConfig } from '@posthog/browser-common/logs-config'
import { buildBasicLogsPayload, snapshotLogOptions } from '../../utils/basic-logs-payload'
import type { CaptureLogOptions, OtlpLogsPayload } from '../../types'

const library = { name: 'web', version: '1.2.3' }
const occurredAtMs = 1700000000000
const context = {
    distinctId: 'user',
    sessionId: 'session',
    windowId: 'window',
    sessionStartTimestamp: 1,
    lastActivityTimestamp: 2,
    currentUrl: 'https://example.com/',
    activeFeatureFlags: ['a', 'b'],
}

const basicPayload = (options: CaptureLogOptions, config: BrowserLogsConfig | undefined, isConsole: boolean) =>
    buildBasicLogsPayload([{ options: snapshotLogOptions(options), context, occurredAtMs }], isConsole, config, library)

const corePayload = (options: CaptureLogOptions, config: BrowserLogsConfig | undefined, isConsole: boolean) =>
    buildOtlpLogsPayload(
        [buildOtlpLogRecord(options, context, undefined, occurredAtMs)],
        buildResourceAttributes(
            resolveLogsConfig(
                config,
                isConsole ? { serviceNameDefault: 'posthog-browser-logs', consoleCapture: true } : undefined
            ),
            library.name,
            library.version
        ),
        isConsole ? 'console' : library.name,
        library.version
    )

// What goes over the wire, with attributes in a fixed order.
const wire = (payload: OtlpLogsPayload): any => {
    const copy = JSON.parse(JSON.stringify(payload))
    const byKey = (a: any, b: any) => (a.key < b.key ? -1 : 1)
    copy.resourceLogs[0].resource.attributes.sort(byKey)
    copy.resourceLogs[0].scopeLogs[0].logRecords.forEach((record: any) => record.attributes.sort(byKey))
    return copy
}

const userAgents = {
    mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    windows:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    unknown: 'unknown',
}

describe('basic logs payload', () => {
    afterEach(() => {
        vi.restoreAllMocks()
    })

    const matchesCore: [string, CaptureLogOptions, BrowserLogsConfig | undefined][] = [
        ['a bare log', { body: 'hello' }, undefined],
        ['an unknown level', { body: 'hello', level: 'loud' as any }, undefined],
        [
            'trace fields',
            { body: 'hello', level: 'error', trace_id: 'a'.repeat(32), span_id: 'b'.repeat(16), trace_flags: 0 },
            undefined,
        ],
        [
            'every JSON attribute type',
            {
                body: 'hello',
                attributes: {
                    text: 'text',
                    integer: 4999,
                    negative: -1,
                    float: 1.5,
                    boolean: false,
                    nothing: null,
                    missing: undefined,
                    '': 'nameless',
                    list: [1, null, 'two', { three: 3 }],
                    nested: { inner: { deep: true, nothing: null } },
                    date: new Date(occurredAtMs) as any,
                    notANumber: NaN,
                    infinite: -Infinity,
                    surrogate: 'cut \ud83d',
                },
            },
            undefined,
        ],
        ['an attribute that overrides the context', { body: 'hello', attributes: { sessionId: 'custom' } }, undefined],
        [
            'the resource config',
            { body: 'hello' },
            {
                serviceName: 'checkout',
                serviceVersion: '4.5.6',
                environment: 'production',
                resourceAttributes: { region: 'us', 'service.name': 'override', 'telemetry.sdk.name': 'evil' },
            },
        ],
    ]
    const cases = matchesCore.flatMap(([name, options, config]) =>
        [false, true].map(
            (isConsole) => [name, isConsole ? 'console' : 'explicit', options, config, isConsole] as const
        )
    )

    it.each(cases)('matches the payload core builds for %s (%s)', (_name, _stream, options, config, isConsole) => {
        expect(wire(basicPayload(options, config, isConsole))).toEqual(wire(corePayload(options, config, isConsole)))
    })

    it.each(['trace', 'debug', 'info', 'warn', 'error', 'fatal'] as const)('matches core for level %s', (level) => {
        expect(wire(basicPayload({ body: 'x', level }, undefined, false))).toEqual(
            wire(corePayload({ body: 'x', level }, undefined, false))
        )
    })

    it.each(Object.entries(userAgents))('matches the OS attributes core resolves for %s', (_name, userAgent) => {
        vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent)
        expect(wire(basicPayload({ body: 'x' }, undefined, false))).toEqual(
            wire(corePayload({ body: 'x' }, undefined, false))
        )
    })

    it('sends no more logs than one rate cap window allows, and leaves console records uncapped', () => {
        const logs = ['a', 'b', 'c'].map((body) => ({ options: { body }, context, occurredAtMs }))
        const count = (isConsole: boolean) =>
            buildBasicLogsPayload(logs, isConsole, { maxLogsPerInterval: 2 }, library).resourceLogs[0].scopeLogs[0]
                .logRecords.length
        expect(count(false)).toBe(2)
        expect(count(true)).toBe(3)
    })

    it('snapshots attributes that JSON cannot hold without throwing', () => {
        const circular: any = { name: 'loop' }
        circular.self = circular
        const attributes: any = {
            circular,
            callback: () => 'secret source',
            get broken() {
                throw new Error('unreadable')
            },
            after: 'kept',
        }
        const snapshot = snapshotLogOptions({ body: 'x', attributes }).attributes!
        expect(snapshot.broken).toBe('[Unserializable]')
        expect(snapshot.callback).toBe('[Unserializable]')
        expect(snapshot.after).toBe('kept')

        const revoked = Proxy.revocable<any>({ a: 1 }, {})
        revoked.revoke()
        expect(snapshotLogOptions({ body: 'x', attributes: revoked.proxy }).attributes).toEqual({})
        expect(() => JSON.stringify(basicPayload({ body: 'x', attributes }, undefined, false))).not.toThrow()
    })
})
