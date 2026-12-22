import type { Mock as VitestMock } from 'vitest'
import type { BrowserLogsConfig } from '@posthog/browser-common/logs-config'
import { PostHogLogs } from '../posthog-logs'
import type { PostHog } from '../posthog-core'
import type { OtlpLogRecord } from '../types'
import { assignableWindow } from '../utils/globals'
import createClient from '../entrypoints/logs-client'
import '../entrypoints/logs'
import { createLogsClient } from './helpers/logs-client'

const mockLogger = vi.hoisted(() => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    critical: vi.fn(),
    createLogger: vi.fn(),
}))
mockLogger.createLogger.mockImplementation(() => mockLogger)

vi.mock('@posthog/browser-common/utils/logger', () => ({
    createLogger: vi.fn(() => mockLogger),
    logger: mockLogger,
}))

const START = new Date('2026-01-01T00:00:00.000Z').getTime()
const consoleLogs = assignableWindow.__PosthogExtensions__!.logs

describe('posthog.logs before logs-client.js loads', () => {
    let instance: PostHog
    let logs: PostHogLogs
    let capturing: boolean
    let statusCode: number
    let distinctId: string
    let sessionId: string
    let flags: string[]
    // Callbacks of the scripts requested so far; calling one settles the load.
    let scripts: Record<string, (error?: unknown) => void>
    let load: VitestMock

    const extensions = () => assignableWindow.__PosthogExtensions__!
    const requested = (kind: string) => load.mock.calls.filter((call) => call[1] === kind).length
    const finishLoad = () => {
        extensions().logsClient = { createClient }
        scripts['logs-client']()
    }
    const requests = (): any[] => (instance._send_request as VitestMock).mock.calls.map((call) => call[0])
    const recordsOf = (request: any): OtlpLogRecord[] => request.data.resourceLogs[0].scopeLogs[0].logRecords
    const sentRecords = () => requests().flatMap(recordsOf)
    const sentBodies = () => sentRecords().map((record) => record.body.stringValue)
    const attributesOf = (record: OtlpLogRecord) =>
        Object.fromEntries(record.attributes.map(({ key, value }) => [key, value]))

    const createLogs = (config?: BrowserLogsConfig, setup = true) => {
        instance.config.logs = config
        logs = instance.logs = new PostHogLogs(instance)
        if (setup) {
            logs.setup(createLogsClient(instance))
        }
        return logs
    }

    beforeEach(() => {
        vi.clearAllMocks()
        vi.useFakeTimers()
        vi.setSystemTime(START)
        capturing = true
        statusCode = 200
        distinctId = 'early-user'
        sessionId = 'early-session'
        flags = ['early-flag']
        scripts = {}
        load = vi.fn((_instance, kind, callback) => {
            scripts[kind] = callback
        })
        assignableWindow.__PosthogExtensions__ = { loadExternalDependency: load } as any
        instance = {
            __loaded: true,
            config: { token: 'test-token' },
            persistence: { register: vi.fn(), props: {} },
            requestRouter: { endpointFor: (_target: string, path: string) => `https://us.i.posthog.com${path}` },
            _send_request: vi.fn((options: any) => options.callback?.({ statusCode })),
            is_capturing: () => capturing,
            get_distinct_id: () => distinctId,
            sessionManager: {
                checkAndGetSessionAndWindowId: () => ({ sessionId, windowId: 'window' }),
            },
            featureFlags: { getFlags: () => flags },
        } as unknown as PostHog
    })

    afterEach(() => {
        logs.dispose()
        vi.useRealTimers()
        window.history.replaceState({}, '', '/')
    })

    it('loads logs-client.js once, on the first log', async () => {
        createLogs()
        expect(load).not.toHaveBeenCalled()

        logs.captureLog({ body: 'first' })
        logs.logger.info('second')
        logs.captureConsoleLog({ body: 'console' })
        expect(load).toHaveBeenCalledTimes(1)
        expect(load).toHaveBeenCalledWith(instance, 'logs-client', expect.any(Function))
        expect(instance._send_request).not.toHaveBeenCalled()

        finishLoad()
        logs.captureLog({ body: 'live' })
        await logs.flush()
        expect(sentBodies()).toEqual(['first', 'second', 'live', 'console'])
        expect(load).toHaveBeenCalledTimes(1)
    })

    it('records the state a log was captured in, not the state when logs-client.js arrives', async () => {
        window.history.replaceState({}, '', '/early')
        createLogs()
        const attributes = { order: { id: 1 }, tags: ['a'] }
        const options = { body: 'early', level: 'warn' as const, attributes }
        logs.captureLog(options)

        options.body = 'changed'
        attributes.order.id = 2
        attributes.tags.push('b')
        distinctId = 'late-user'
        sessionId = 'late-session'
        flags = ['late-flag']
        window.history.replaceState({}, '', '/late')
        vi.setSystemTime(START + 60000)
        finishLoad()
        await logs.flush()

        const [record] = sentRecords()
        expect(record.body.stringValue).toBe('early')
        expect(record.severityText).toBe('WARN')
        expect(record.timeUnixNano).toBe(START + '000000')
        expect(attributesOf(record)).toEqual({
            posthogDistinctId: { stringValue: 'early-user' },
            sessionId: { stringValue: 'early-session' },
            'window.id': { stringValue: 'window' },
            'url.full': { stringValue: window.location.origin + '/early' },
            feature_flags: { arrayValue: { values: [{ stringValue: 'early-flag' }] } },
            order: { kvlistValue: { values: [{ key: 'id', value: { intValue: '1' } }] } },
            tags: { arrayValue: { values: [{ stringValue: 'a' }] } },
        })
    })

    describe('beforeSend', () => {
        it('runs once per log and keeps what it returned when it is replaced before the load', async () => {
            const beforeSend = vi.fn((log) => ({ ...log, body: `web.${log.body}`, attributes: {} }))
            createLogs({ beforeSend })
            logs.captureLog({ body: 'early', attributes: { secret: 's3cr3t' } })
            instance.config.logs = { beforeSend: (log) => ({ ...log, body: `late.${log.body}` }) }
            finishLoad()
            logs.captureLog({ body: 'live' })
            await logs.flush()

            expect(beforeSend).toHaveBeenCalledTimes(1)
            expect(sentBodies()).toEqual(['web.early', 'late.live'])
            expect(attributesOf(sentRecords()[0])).not.toHaveProperty('secret')
        })

        it('runs once per log after the load', async () => {
            const beforeSend = vi.fn((log) => ({ ...log, body: `web.${log.body}` }))
            createLogs({ beforeSend })
            extensions().logsClient = { createClient }
            logs.captureLog({ body: 'live' })
            logs.captureConsoleLog({ body: 'console' })
            await logs.flush()

            expect(beforeSend).toHaveBeenCalledTimes(2)
            expect(sentBodies()).toEqual(['web.live', 'web.console'])
        })

        it('drops rejected logs and logs whose hook throws, without loading anything', async () => {
            createLogs({
                beforeSend: [
                    (log) => (log.body === 'rejected' ? null : log),
                    (log) => {
                        if (log.body === 'throws') {
                            throw new Error('broken hook')
                        }
                        return { ...log, body: '' }
                    },
                ],
            })
            logs.captureLog({ body: 'rejected' })
            logs.captureLog({ body: 'throws' })
            logs.captureLog({ body: 'blanked' })

            expect(load).not.toHaveBeenCalled()
            expect(mockLogger.error).toHaveBeenCalledWith(
                'Error in beforeSend function for log:',
                expect.objectContaining({ message: 'broken hook' })
            )
        })
    })

    describe('consent and lifecycle', () => {
        it('neither records nor loads while not capturing, and a later opt-in does not pick those logs up', async () => {
            createLogs()
            capturing = false
            logs.captureLog({ body: 'opted out' })
            logs.captureConsoleLog({ body: 'opted out console' })
            expect(load).not.toHaveBeenCalled()

            capturing = true
            logs.captureLog({ body: 'opted in' })
            finishLoad()
            await logs.flush()
            expect(sentBodies()).toEqual(['opted in'])
        })

        it.each(['_onOptOut', 'reset', 'dispose'] as const)('%s drops waiting logs', async (method) => {
            createLogs()
            logs.captureLog({ body: 'early' })
            logs.captureConsoleLog({ body: 'early console' })
            logs[method]()
            logs.flushLogs('sendBeacon')
            finishLoad()
            await logs.flush()
            await vi.advanceTimersByTimeAsync(10000)
            expect(instance._send_request).not.toHaveBeenCalled()
        })

        it('ignores logs captured before setup, as before', async () => {
            createLogs(undefined, false)
            logs.captureLog({ body: 'before init' })
            expect(load).not.toHaveBeenCalled()

            logs.setup(createLogsClient(instance))
            logs.captureLog({ body: 'after init' })
            finishLoad()
            await logs.flush()
            expect(sentBodies()).toEqual(['after init'])
        })

        it('starts from the queue another instance loaded, oldest log first', async () => {
            createLogs()
            logs.captureLog({ body: 'early' })
            extensions().logsClient = { createClient }
            logs.captureLog({ body: 'live' })
            finishLoad()
            await logs.flush()
            expect(sentBodies()).toEqual(['early', 'live'])
        })
    })

    describe('when logs-client.js throws on a log', () => {
        const failOn = (body: string) => {
            extensions().logsClient = {
                createClient: (host) => {
                    const client = createClient(host)
                    const capture = client.capture.bind(client)
                    client.capture = (options, ...rest) => {
                        if (options.body === body) {
                            throw new Error('incompatible')
                        }
                        capture(options, ...rest)
                    }
                    return client
                },
            }
        }

        it('skips only that log when the waiting ones are handed over', async () => {
            createLogs()
            for (const body of ['one', 'bad', 'three']) {
                logs.captureLog({ body })
                logs.captureConsoleLog({ body })
            }
            failOn('bad')
            // The next capture finds the script another instance loaded, so the handover runs in the caller's stack.
            expect(() => logs.captureLog({ body: 'live' })).not.toThrow()
            expect((logs as any)._pending).toEqual([])
            expect((logs as any)._pendingConsole).toEqual([])
            expect(mockLogger.error).toHaveBeenCalledTimes(2)
            expect(mockLogger.error).toHaveBeenCalledWith(
                'Failed to capture log',
                expect.objectContaining({ message: 'incompatible' })
            )

            await logs.flush()
            expect(requests().map((request) => recordsOf(request).map((record) => record.body.stringValue))).toEqual([
                ['one', 'three', 'live'],
                ['one', 'three'],
            ])
        })

        it('does not throw into the app for a live log', async () => {
            failOn('bad')
            createLogs()
            logs.captureLog({ body: 'before' })
            expect(() => logs.captureLog({ body: 'bad' })).not.toThrow()
            expect(() => logs.captureConsoleLog({ body: 'bad' })).not.toThrow()
            logs.captureLog({ body: 'after' })
            await logs.flush()
            expect(sentBodies()).toEqual(['before', 'after'])
        })
    })

    describe('limits', () => {
        it('keeps the first 1000 logs of each stream and warns once', async () => {
            createLogs()
            for (let i = 0; i < 1500; i++) {
                logs.captureConsoleLog({ body: `console-${i}` })
            }
            for (let i = 0; i < 1500; i++) {
                logs.captureLog({ body: `log-${i}` })
            }
            finishLoad()
            await vi.advanceTimersByTimeAsync(60000)

            const bodies = sentBodies()
            expect(bodies.filter((body) => body.startsWith('log-'))).toHaveLength(1000)
            expect(bodies.filter((body) => body.startsWith('console-'))).toHaveLength(1000)
            expect(bodies).toContain('log-0')
            expect(bodies).not.toContain('log-1000')
            expect(mockLogger.warn).toHaveBeenCalledTimes(1)
        })

        it('counts replayed logs in the rate cap window they were captured in', async () => {
            createLogs({ maxLogsPerInterval: 2 })
            logs.captureLog({ body: 'a1' })
            logs.captureLog({ body: 'a2' })
            logs.captureLog({ body: 'a3' })
            vi.setSystemTime(START + 3000)
            logs.captureLog({ body: 'b1' })
            finishLoad()
            logs.captureLog({ body: 'b2' })
            logs.captureLog({ body: 'b3' })
            await logs.flush()
            expect(sentBodies()).toEqual(['a1', 'a2', 'b1', 'b2'])
        })
    })

    describe('flushing', () => {
        it('flush() waits for logs-client.js, then sends', async () => {
            createLogs()
            logs.captureLog({ body: 'early' })
            const settled = vi.fn()
            const flushed = logs.flush().then(settled)
            await vi.advanceTimersByTimeAsync(0)
            expect(settled).not.toHaveBeenCalled()

            finishLoad()
            await flushed
            expect(sentBodies()).toEqual(['early'])
        })

        it('flushLogs() before the load sends once it loads', async () => {
            createLogs({ flushIntervalMs: 60000 })
            logs.captureLog({ body: 'early' })
            logs.flushLogs()
            finishLoad()
            await vi.advanceTimersByTimeAsync(0)
            expect(sentBodies()).toEqual(['early'])
        })

        it('flush() resolves when nothing was captured', async () => {
            createLogs()
            await logs.flush()
            expect(load).not.toHaveBeenCalled()
        })

        it('sends waiting logs through the unload beacon in the same tick, once', async () => {
            createLogs({ serviceName: 'checkout' })
            logs.captureLog({ body: 'before unload' })
            logs.captureConsoleLog({ body: 'console before unload' })
            logs.flushLogs('sendBeacon')

            expect(requests()).toEqual([
                expect.objectContaining({
                    method: 'POST',
                    url: 'https://us.i.posthog.com/i/v1/logs?token=test-token',
                    transport: 'sendBeacon',
                    batchKey: 'logs',
                    compression: 'best-available',
                }),
                expect.objectContaining({ transport: 'sendBeacon' }),
            ])
            expect(sentBodies()).toEqual(['before unload', 'console before unload'])
            expect(requests().map((request) => request.data.resourceLogs[0].scopeLogs[0].scope.name)).toEqual([
                'web',
                'console',
            ])

            // The page can come back from the back/forward cache.
            finishLoad()
            logs.captureLog({ body: 'after restore' })
            await logs.flush()
            expect(sentBodies()).toEqual(['before unload', 'console before unload', 'after restore'])
        })
    })

    describe('when logs-client.js cannot load', () => {
        const failures: [string, () => void][] = [
            [
                'external loading is disabled',
                () => {
                    instance.config.disable_external_dependency_loading = true
                },
            ],
            [
                'the build has no loader',
                () => {
                    extensions().loadExternalDependency = undefined
                },
            ],
            ['the bundle has no extensions object', () => (assignableWindow.__PosthogExtensions__ = undefined)],
            ['the loader throws', () => load.mockImplementation(() => throwError('Trusted Types'))],
            ['the script fails', () => load.mockImplementation((_i, _k, callback) => callback(new Event('error')))],
            ['the script registers nothing', () => load.mockImplementation((_i, _k, callback) => callback())],
            [
                'the queue fails to start',
                () => {
                    extensions().logsClient = { createClient: () => throwError('start') }
                },
            ],
        ]
        const throwError = (message: string): never => {
            throw new Error(message)
        }

        it.each(failures)('still sends logs, settles flush() and warns once: %s', async (_name, fail) => {
            createLogs({ serviceName: 'checkout' })
            fail()
            logs.captureLog({ body: 'first' })
            await logs.flush()
            expect(sentBodies()).toEqual(['first'])

            logs.captureLog({ body: 'second' })
            logs.captureLog({ body: 'third' })
            expect(requests()).toHaveLength(1)
            await vi.advanceTimersByTimeAsync(3000)
            expect(requests()).toHaveLength(2)
            expect(sentBodies()).toEqual(['first', 'second', 'third'])
            expect(requests()[1].data.resourceLogs[0].resource.attributes).toContainEqual({
                key: 'service.name',
                value: { stringValue: 'checkout' },
            })
            expect(load.mock.calls.length).toBeLessThanOrEqual(1)
            expect(mockLogger.warn).toHaveBeenCalledTimes(1)
        })

        it('does not retry or keep logs whose request fails', async () => {
            statusCode = 500
            createLogs()
            instance.config.disable_external_dependency_loading = true
            logs.captureLog({ body: 'first' })
            await logs.flush()
            await vi.advanceTimersByTimeAsync(60000)
            expect(requests()).toHaveLength(1)
            expect((logs as any)._pending).toHaveLength(0)
        })

        it('holds a capped number of logs while offline and sends them on reconnect', async () => {
            const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
            load.mockImplementation((_i, _k, callback) => callback(new Event('error')))
            createLogs()
            for (let i = 0; i < 1200; i++) {
                logs.captureLog({ body: `offline-${i}` })
            }
            await logs.flush()
            await vi.advanceTimersByTimeAsync(10000)
            expect(instance._send_request).not.toHaveBeenCalled()

            onLine.mockReturnValue(true)
            window.dispatchEvent(new Event('online'))
            expect(sentBodies()).toHaveLength(1000)
            onLine.mockRestore()
        })

        it('stops the pending send on opt-out', async () => {
            createLogs()
            instance.config.disable_external_dependency_loading = true
            logs.captureLog({ body: 'first' })
            logs.captureLog({ body: 'second' })
            logs._onOptOut()
            await vi.advanceTimersByTimeAsync(10000)
            expect(sentBodies()).toEqual(['first'])
        })
    })

    describe('console capture', () => {
        const LEVELS = ['debug', 'log', 'warn', 'error', 'info'] as const
        let originals: any

        beforeEach(() => {
            originals = {}
            for (const level of LEVELS) {
                originals[level] = assignableWindow.console[level]
                assignableWindow.console[level] = vi.fn()
            }
        })

        afterEach(() => {
            logs.dispose()
            for (const level of LEVELS) {
                assignableWindow.console[level] = originals[level]
            }
        })

        const finishConsoleLoad = () => {
            extensions().logs = consoleLogs
            scripts.logs()
        }

        it.each([
            ['logs.js first', true],
            ['logs-client.js first', false],
        ])('keeps every console call, in order, when %s arrives', async (_name, consoleFirst) => {
            createLogs({ captureConsoleLogs: true })
            // Both are requested up front, so the second doesn't wait for the first.
            expect(requested('logs')).toBe(1)
            expect(requested('logs-client')).toBe(1)

            assignableWindow.console.log('one')
            vi.setSystemTime(START + 10)
            distinctId = 'late-user'
            const [first, second] = consoleFirst ? [finishConsoleLoad, finishLoad] : [finishLoad, finishConsoleLoad]
            first()
            assignableWindow.console.warn('two')
            logs.captureLog({ body: 'explicit' })
            second()
            assignableWindow.console.error('three')
            await logs.flush()

            const [explicit, fromConsole] = requests()
            expect(recordsOf(explicit).map((record) => record.body.stringValue)).toEqual(['explicit'])
            expect(fromConsole.data.resourceLogs[0].scopeLogs[0].scope.name).toBe('console')
            expect(fromConsole.data.resourceLogs[0].resource.attributes).toContainEqual({
                key: 'service.name',
                value: { stringValue: 'posthog-browser-logs' },
            })
            const records = recordsOf(fromConsole)
            expect(records.map((record) => record.body.stringValue)).toEqual(['"one"', '"two"', '"three"'])
            expect(records.map((record) => attributesOf(record).posthogDistinctId.stringValue)).toEqual([
                'early-user',
                'late-user',
                'late-user',
            ])
            expect(records[0].timeUnixNano).toBe(START + '000000')
        })

        it('does not rate cap console records', async () => {
            createLogs({ maxLogsPerInterval: 1 })
            logs.captureConsoleLog({ body: 'one' })
            finishLoad()
            logs.captureConsoleLog({ body: 'two' })
            logs.captureConsoleLog({ body: 'three' })
            await logs.flush()
            expect(sentBodies()).toEqual(['one', 'two', 'three'])
        })
    })
})
