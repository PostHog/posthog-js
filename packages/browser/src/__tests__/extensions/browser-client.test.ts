import type { Mock as VitestMock, MockedFunction as VitestMockedFunction } from 'vitest'
import type { Client, Extension, ExtensionToken } from '@posthog/browser-common'

import { runClientConformanceSuite } from '@posthog/browser-common/tests/client-conformance'
import { logger } from '@posthog/browser-common/utils/logger'
import { SimpleEventEmitter } from '@posthog/browser-common/utils/simple-event-emitter'

import { AUTOCAPTURE_DISABLED_SERVER_SIDE, DEVICE_ID, HEATMAPS_ENABLED_SERVER_SIDE } from '../../constants'
import { BrowserClientAdapter } from '../../extensions/browser-client'
import { request } from '../../request'
import { RequestRouter } from '../../utils/request-router'
import { PostHog } from '../../posthog-core'
import type { PostHogPersistence } from '../../posthog-persistence'
import type {
    CaptureOptions,
    Properties,
    Property,
    QueuedRequestWithOptions,
    RemoteConfigResult,
    RequestResponse,
    SessionIdChangedCallback,
} from '../../types'
import { createPosthogInstance } from '../helpers/posthog-instance'
import '../../entrypoints/logs-client'
import { FakePerformanceObserver, resourceEntry } from '../helpers/fake-performance-observer'

interface MockPostHog extends PostHog {
    emitEvent(event: string, properties?: Properties): void
}

function createMockPostHog(
    options: {
        remoteConfigResult?: RemoteConfigResult
        flagsDisabled?: boolean
    } = {}
): MockPostHog {
    const props: Properties = {
        distinct_id: 'distinct-id',
        [DEVICE_ID]: 'anonymous-id',
        $groups: { organization: 'org-id' },
    }
    const eventHandlers = new Set<(event: { event: string; properties: Properties }) => void>()
    const currentSession = {
        sessionId: 'session-id',
        windowId: 'window-id',
        sessionStartTimestamp: 123,
        lastActivityTimestamp: 120,
    }

    const persistence = {
        props,
        get_property: vi.fn((prop: string) => props[prop]),
        set_property: vi.fn((prop: string, value: Property) => (props[prop] = value)),
        register: vi.fn((values: Properties) => Object.assign(props, values)),
        unregister: vi.fn((keyOrKeys: string | readonly string[]) => {
            for (const key of typeof keyOrKeys === 'string' ? [keyOrKeys] : keyOrKeys) {
                delete props[key]
            }
        }),
        get_initial_props: vi.fn(() => ({ initial: 'person-property' })),
    } as unknown as PostHogPersistence

    const instance = {
        config: { token: 'test-token', debug: false },
        persistence,
        _lastRemoteConfig: options.remoteConfigResult,
        _shouldDisableFlags: vi.fn(() => options.flagsDisabled ?? false),
        get_distinct_id: vi.fn(() => props.distinct_id as string),
        get_property: vi.fn((key: string) => props[key]),
        getGroups: vi.fn(() => props.$groups),
        is_capturing: vi.fn(() => true),
        has_opted_out_capturing: vi.fn(() => false),
        sessionManager: {
            checkAndGetSessionAndWindowId: vi.fn(() => currentSession),
        },
        capture: vi.fn(),
        _registerExtensionEventProperties: vi.fn(() => vi.fn()),
        requestRouter: {
            endpointFor: vi.fn((target: string, path: string) => `https://${target}.example.com${path}`),
        },
        _send_request: vi.fn(),
        _internalEventEmitter: new SimpleEventEmitter(),
        on: vi.fn((_event: string, handler: (event: { event: string; properties: Properties }) => void) => {
            eventHandlers.add(handler)
            return () => eventHandlers.delete(handler)
        }),
        _addCaptureHook: vi.fn((handler) => instance.on('eventCaptured', (payload) => handler(payload.event, payload))),
        emitEvent(event, properties = {}) {
            eventHandlers.forEach((handler) => handler({ event, properties }))
        },
    } as unknown as MockPostHog

    return instance
}

runClientConformanceSuite('legacy browser', async () => {
    const posthog = await createPosthogInstance(undefined, {
        capture_pageview: false,
        before_send: (event) => event,
    })
    const client = posthog._getBrowserClientAdapter()
    vi.spyOn(posthog, '_send_request').mockImplementation((options) => {
        options.callback?.({ statusCode: 200 })
    })
    return {
        client,
        publishRemoteConfig(result) {
            posthog._onRemoteConfig(result)
        },
        dispose: () => posthog.shutdown(0),
    }
})

function publishRemoteConfig(instance: PostHog, result: RemoteConfigResult): void {
    instance._lastRemoteConfig = result
    instance._internalEventEmitter.emit('extensionsRemoteConfig', result)
}

describe('BrowserClientAdapter', () => {
    it('maps unload delivery to an immediate Beacon capture', () => {
        const instance = createMockPostHog()
        const client = new BrowserClientAdapter(instance)
        client.capture('survey abandoned', { survey_id: 'test' }, { delivery: 'unload' })
        expect(instance.capture).toHaveBeenCalledWith(
            'survey abandoned',
            { survey_id: 'test' },
            expect.objectContaining({ transport: 'sendBeacon', send_instantly: true })
        )
    })

    it('maps immediate delivery to an instant capture on the normal transport', () => {
        const instance = createMockPostHog()
        const client = new BrowserClientAdapter(instance)
        client.capture('checkout', { step: 1 }, { delivery: 'immediate' })
        const options = vi.mocked(instance.capture).mock.calls[0]?.[2]
        expect(options).toMatchObject({ send_instantly: true })
        expect(options).not.toHaveProperty('transport')
    })

    it('delegates session notifications without reading or creating a session', () => {
        const instance = createMockPostHog()
        const unsubscribe = vi.fn()
        let notify!: SessionIdChangedCallback
        instance.onSessionId = vi.fn((listener) => {
            notify = listener
            listener('existing-session', 'window')
            return unsubscribe
        })
        const client = new BrowserClientAdapter(instance)
        const listener = vi.fn()
        const subscription = client.onSession(listener)
        expect(listener).toHaveBeenCalledWith('existing-session')
        notify('next-session', 'window')
        expect(listener).toHaveBeenLastCalledWith('next-session')
        expect(instance.sessionManager!.checkAndGetSessionAndWindowId).not.toHaveBeenCalled()
        subscription.dispose()
        subscription.dispose()
        expect(unsubscribe).toHaveBeenCalledTimes(1)
        const nextSubscription = client.onSession(listener)
        expect(instance.onSessionId).toHaveBeenCalledTimes(2)
        nextSubscription.dispose()
        expect(unsubscribe).toHaveBeenCalledTimes(2)
    })

    it('isolates a failing session listener', () => {
        const instance = createMockPostHog()
        instance.onSessionId = vi.fn((listener) => {
            listener('existing-session', 'window')
            return vi.fn()
        })
        const client = new BrowserClientAdapter(instance)
        const log = vi.spyOn(logger, 'error').mockImplementation(() => {})
        expect(() =>
            client.onSession(() => {
                throw new Error('listener failed')
            })
        ).not.toThrow()
        expect(log).toHaveBeenCalledWith('Browser extension session listener failed', expect.any(Error))
        log.mockRestore()
    })

    it('shares one Client with core analytics behavior across extensions', async () => {
        const instance = createMockPostHog()
        const host = new BrowserClientAdapter(instance)
        const client: Client = host
        const secondClient = host

        expect(client).toBe(host)
        expect(secondClient).toBe(client)
        expect(client?.distinctId).toBe('distinct-id')
        expect(client?.anonymousId).toBe('anonymous-id')
        expect(client?.deviceId).toBe('anonymous-id')
        expect(client?.library).toEqual(
            expect.objectContaining({ name: expect.any(String), version: expect.any(String) })
        )
        expect(client?.initialPersonProperties).toEqual({ initial: 'person-property' })
        expect(client?.groups).toEqual({ organization: 'org-id' })
        expect(client?.session).toEqual({
            sessionId: 'session-id',
            windowId: 'window-id',
            sessionStartTimestamp: 123,
            lastActivityTimestamp: 120,
        })
        expect(client?.canCapture).toBe(true)
        ;(instance.is_capturing as VitestMock).mockReturnValue(false)
        expect(client?.canCapture).toBe(false)
        expect(instance.sessionManager?.checkAndGetSessionAndWindowId).toHaveBeenCalledWith(true)
        expect(client?.logger).toBeDefined()

        const timestamp = new Date('2026-01-01T00:00:00Z')
        const captureResult: boolean | undefined = client?.capture(
            'test-event',
            { explicit: true },
            { timestamp, uuid: 'test-uuid', set: { plan: 'paid' }, setOnce: { source: 'test' } }
        )
        expect(captureResult).toBe(true)
        expect(instance.capture).toHaveBeenCalledWith('test-event', { explicit: true }, {
            timestamp,
            uuid: 'test-uuid',
            $set: { plan: 'paid' },
            $set_once: { source: 'test' },
        } satisfies CaptureOptions)
    })

    it('resolves host extensions through typed stable names during setup', async () => {
        interface LogsExtension extends Extension {
            captureLog(): void
        }
        const LogsExtension = 'logs' as ExtensionToken<LogsExtension>
        const MissingExtension = 'missing' as ExtensionToken<LogsExtension>
        const instance = new PostHog()
        const host = instance._getBrowserClientAdapter()
        const captureLog = vi.fn()
        let client: Client | undefined
        let resolvedDuringSetup: LogsExtension | undefined
        const extension: LogsExtension = {
            name: LogsExtension,
            setup: (value) => {
                client = value
                resolvedDuringSetup = value.getExtension(LogsExtension)
                resolvedDuringSetup?.captureLog()
            },
            captureLog,
        }

        expect(client).toBeUndefined()
        instance.logs = extension as any
        await extension.setup(host)

        expect(resolvedDuringSetup).toBe(extension)
        expect(captureLog).toHaveBeenCalledTimes(1)
        expect(client?.getExtension(LogsExtension)).toBe(extension)
        expect(client?.getExtension<LogsExtension>('logs')).toBe(extension)
        expect(client?.getExtension(MissingExtension)).toBeUndefined()

        instance.logs = undefined
        expect(client?.getExtension(LogsExtension)).toBeUndefined()
    })

    it('exposes extension lookup on PostHog for independently loaded bundles', async () => {
        interface LogsExtension extends Extension {
            captureLog(): void
        }
        const LogsExtension = 'logs' as ExtensionToken<LogsExtension>
        const posthog = new PostHog()
        posthog._getBrowserClientAdapter()
        const extension: LogsExtension = {
            name: LogsExtension,
            setup: vi.fn(),
            captureLog: vi.fn(),
        }

        posthog.logs = extension as any
        expect(posthog.getExtension(LogsExtension)).toBe(extension)
        expect(new BrowserClientAdapter(posthog).getExtension(LogsExtension)).toBe(extension)
    })

    it('falls back to the distinct id and an empty session in limited environments', async () => {
        const instance = createMockPostHog()
        instance.get_property = vi.fn(() => undefined)
        instance.sessionManager!.checkAndGetSessionAndWindowId = vi.fn(() => {
            throw new Error('cookieless')
        })
        const host = new BrowserClientAdapter(instance)
        const client: Client = host

        expect(client?.anonymousId).toBe('distinct-id')
        expect(client?.deviceId).toBeUndefined()
        expect(client?.session).toEqual({
            sessionId: '',
            windowId: '',
            sessionStartTimestamp: 0,
            lastActivityTimestamp: 0,
        })
    })

    it('reads, writes, and removes persistence keys directly', async () => {
        const instance = createMockPostHog()
        const host = new BrowserClientAdapter(instance)
        const client: Client = host

        const key = '$extension_state'
        expect(client?.kv.initialize()).toBeUndefined()
        instance.persistence!.props[key] = { prepopulated: true }
        expect(client?.kv.get(key)).toEqual({ prepopulated: true })

        expect(client?.kv.set(key, { enabled: true })).toBeUndefined()
        expect(instance.persistence?.register).toHaveBeenCalledWith({ [key]: { enabled: true } })
        expect(instance.persistence?.props[key]).toEqual({ enabled: true })

        client?.kv.set(key, null)
        client?.kv.set(key, undefined)
        expect(instance.persistence?.register).toHaveBeenNthCalledWith(2, { [key]: null })
        expect(instance.persistence?.register).toHaveBeenNthCalledWith(3, { [key]: undefined })
        expect(instance.persistence?.unregister).not.toHaveBeenCalled()

        client?.kv.set({ first: true, second: 'value' })
        expect(instance.persistence?.register).toHaveBeenCalledTimes(4)
        expect(instance.persistence?.register).toHaveBeenLastCalledWith({ first: true, second: 'value' })
        expect(
            client?.kv.get<{ first: boolean; second: string; missing: unknown }>(['first', 'missing', 'second'])
        ).toEqual({ first: true, second: 'value' })

        client?.kv.remove(['first', 'second'])
        expect(instance.persistence?.unregister).toHaveBeenCalledWith(['first', 'second'])
        expect(client?.kv.get<{ first: boolean; second: string }>(['first', 'second'])).toEqual({})

        instance.persistence!.props[key] = { externallyUpdated: true }
        expect(client?.kv.get(key)).toEqual({ externallyUpdated: true })

        client?.kv.remove(key)
        expect(instance.persistence?.unregister).toHaveBeenLastCalledWith(key)
        expect(instance.persistence?.props[key]).toBeUndefined()
    })

    it('publishes every remote-config outcome and replays the latest result to late listeners', async () => {
        const instance = createMockPostHog()
        const host = new BrowserClientAdapter(instance)
        const client: Client = host
        const changes: RemoteConfigResult[] = []
        client?.onRemoteConfig((result) => changes.push(result as RemoteConfigResult))

        publishRemoteConfig(instance, { ok: false })
        expect(changes).toEqual([{ ok: false }])

        const successfulConfig = {
            supportedCompression: [],
            marker: 'current',
            nested: { approved: true },
        } as any
        const success = { ok: true, config: successfulConfig } as const
        publishRemoteConfig(instance, success)
        expect(changes).toEqual([{ ok: false }, success])

        const lateListener = vi.fn()
        client?.onRemoteConfig(lateListener)
        expect(lateListener).toHaveBeenCalledWith(success)
    })

    it('publishes each remote-config result to every listener', async () => {
        const instance = createMockPostHog()
        const host = new BrowserClientAdapter(instance)
        const client: Client = host
        const firstListener = vi.fn()
        const secondListener = vi.fn()
        client?.onRemoteConfig(firstListener)
        client?.onRemoteConfig(secondListener)
        const result = { ok: true, config: { nested: { approved: true } } as any } as const

        publishRemoteConfig(instance, result)
        expect(firstListener).toHaveBeenCalledWith(result)
        expect(secondListener).toHaveBeenCalledWith(result)
    })

    it('unsubscribes remote-config listeners through their returned disposable', () => {
        const instance = createMockPostHog()
        const client = new BrowserClientAdapter(instance)
        const listener = vi.fn()
        const subscription = client.onRemoteConfig(listener)

        subscription.dispose()
        publishRemoteConfig(instance, { ok: false })

        expect(listener).not.toHaveBeenCalled()
        expect(client.onRemoteConfig(vi.fn()).dispose).toEqual(expect.any(Function))
    })

    it('replays only canonical cached remote-config outcomes', async () => {
        const cachedResult = {
            ok: true,
            config: { supportedCompression: [], cached: true } as any,
        } as const
        const cachedHost = new BrowserClientAdapter(createMockPostHog({ remoteConfigResult: cachedResult }))
        const cachedClient: Client = cachedHost
        const cachedListener = vi.fn()
        cachedClient?.onRemoteConfig(cachedListener)
        expect(cachedListener).toHaveBeenCalledWith(cachedResult)

        const disabledHost = new BrowserClientAdapter(createMockPostHog({ flagsDisabled: true }))
        const disabledClient: Client = disabledHost
        const disabledListener = vi.fn()
        disabledClient?.onRemoteConfig(disabledListener)
        expect(disabledListener).not.toHaveBeenCalled()
    })

    it('adapts captured events and disposes subscriptions', async () => {
        const instance = createMockPostHog()
        const host = new BrowserClientAdapter(instance)
        const client: Client = host
        const events: unknown[] = []
        const eventSubscription = client!.onEvent((event) => events.push(event))

        instance.emitEvent('captured', { answer: 42 })
        expect(events).toEqual([{ event: 'captured', properties: { answer: 42 } }])

        eventSubscription.dispose()
        instance.emitEvent('ignored')
        expect(events).toHaveLength(1)
    })

    it('isolates shared listener failures and continues sibling event and config delivery', async () => {
        const instance = createMockPostHog()
        const host = new BrowserClientAdapter(instance)
        const client: Client = host
        const error = vi.spyOn(host.logger, 'error').mockImplementation(() => {})
        const eventSibling = vi.fn()
        const configSibling = vi.fn()

        client?.onEvent(() => {
            throw new Error('event listener failed')
        })
        client?.onEvent(eventSibling)
        client?.onRemoteConfig(() => {
            throw new Error('config listener failed')
        })
        client?.onRemoteConfig(configSibling)

        expect(() => instance.emitEvent('continues', { nested: { approved: true } })).not.toThrow()
        expect(() =>
            publishRemoteConfig(instance, { ok: true, config: { nested: { approved: true } } as any })
        ).not.toThrow()

        expect(eventSibling).toHaveBeenCalledTimes(1)
        expect(configSibling).toHaveBeenCalledTimes(1)
        expect(error).toHaveBeenCalledTimes(2)
    })

    it('delegates dynamic properties and returns an idempotent disposable', async () => {
        const instance = createMockPostHog()
        const remove = vi.fn()
        instance._registerExtensionEventProperties = vi.fn(() => remove)
        const host = new BrowserClientAdapter(instance)
        const client: Client = host
        const producer = () => ({ dynamic: true })

        const registration = client!.registerDynamicEventProperties(producer)
        expect(instance._registerExtensionEventProperties).toHaveBeenCalledWith(producer)
        registration.dispose()
        registration.dispose()
        expect(remove).toHaveBeenCalledTimes(1)
    })

    it('flushes both logs queues and releases capture resources during shutdown', async () => {
        const posthog = await createPosthogInstance(undefined, {
            capture_pageview: false,
            advanced_disable_flags: true,
            disable_session_recording: true,
        })
        const send = vi.spyOn(posthog, '_send_request')
        const logger = posthog.logger
        const beforeSend = vi.fn((record) => record)
        posthog.set_config({ logs: { beforeSend } })
        posthog.captureLog({ body: 'programmatic' })
        posthog.logs!.captureConsoleLog({ body: 'console' })
        const requestHeader = vi.fn(() => {
            logger.info('reentrant cached logger')
            posthog.captureLog({ body: 'reentrant SDK capture' })
            return 'value'
        })
        posthog.set_config({
            request_headers: {
                get 'X-Test'() {
                    return requestHeader()
                },
            },
        })
        await posthog.shutdown()
        expect(requestHeader).toHaveBeenCalledTimes(2)
        expect(send).toHaveBeenCalledTimes(2)
        expect(
            send.mock.calls.flatMap(([options]) =>
                (options.data as any).resourceLogs[0].scopeLogs[0].logRecords.map((record: any) => [
                    options.transport,
                    record.body,
                ])
            )
        ).toEqual([
            ['sendBeacon', { stringValue: 'programmatic' }],
            ['sendBeacon', { stringValue: 'console' }],
        ])
        beforeSend.mockClear()
        posthog.captureLog({ body: 'after cleanup' })
        logger.info('after cleanup')
        expect(beforeSend).not.toHaveBeenCalled()
        expect(send).toHaveBeenCalledTimes(2)
    })

    it.each([false, 'on_reject', 'always'] as const)(
        'exposes live consent separately from capture permission in cookieless mode %s',
        async (cookielessMode) => {
            const instance = await createPosthogInstance(undefined, {
                cookieless_mode: cookielessMode || undefined,
                capture_pageview: false,
                advanced_disable_flags: true,
                disable_session_recording: true,
            })
            try {
                const client = instance._getBrowserClientAdapter()
                if (cookielessMode === 'always') {
                    expect(client.isOptedOut).toBe(true)
                    expect(client.canCapture).toBe(true)
                } else {
                    instance.opt_in_capturing()
                    expect(client.isOptedOut).toBe(false)
                    expect(client.canCapture).toBe(true)
                    instance.opt_out_capturing()
                    expect(client.isOptedOut).toBe(true)
                    expect(client.canCapture).toBe(cookielessMode === 'on_reject')
                    instance.opt_in_capturing()
                    expect(client.isOptedOut).toBe(false)
                    expect(client.canCapture).toBe(true)
                }
            } finally {
                await instance.shutdown()
            }
        }
    )

    it('exposes the project token and adapts caller-owned request options', async () => {
        const instance = createMockPostHog()
        const send = instance._send_request as VitestMockedFunction<(options: QueuedRequestWithOptions) => void>
        send.mockImplementation((options) =>
            options.callback?.({ statusCode: 201, json: { created: true }, text: '{"created":true}' })
        )
        const host = new BrowserClientAdapter(instance)
        const client: Client = host
        const body = {
            token: 'body-project',
            $token: 'body-alias',
            api_key: 'api-key-alias',
            distinct_id: 'person-1',
        }

        expect(client?.projectToken).toBe('test-token')
        const response = await client!.sendRequest('/flags/?existing=yes', {
            target: 'flags',
            method: 'POST',
            body,
            query: { token: 'query-project', extra: 'value' },
            headers: { 'X-Extension-Header': 'value' },
            transport: 'XHR',
            timeoutMs: 321,
            compression: 'best-available',
            sentAt: 'body',
        })

        expect(response).toEqual({ statusCode: 201, json: { created: true }, text: '{"created":true}' })
        expect(instance.requestRouter.endpointFor).toHaveBeenCalledWith(
            'flags',
            '/flags/?existing=yes&token=query-project&extra=value'
        )
        expect(send).toHaveBeenCalledWith(
            expect.objectContaining({
                method: 'POST',
                url: 'https://flags.example.com/flags/?existing=yes&token=query-project&extra=value',
                data: body,
                headers: { 'X-Extension-Header': 'value' },
                transport: 'XHR',
                timeout: 321,
                compression: 'best-available',
                compressionFallback: 'base64',
                timestampMode: 'body',
                fireCallbackOnDrop: true,
                callback: expect.any(Function),
            })
        )
        expect(send.mock.calls[0][0]).not.toHaveProperty('noRetries')
        expect(body).toEqual({
            token: 'body-project',
            $token: 'body-alias',
            api_key: 'api-key-alias',
            distinct_id: 'person-1',
        })
    })

    it.each([
        ['/i/v1/logs', undefined, 'logs'],
        ['/i/v1/logs', 'api', 'logs'],
        ['/i/v1/logs', 'flags', undefined],
        ['/i/v1/analytics/events', undefined, undefined],
    ] as const)('preserves the quota bucket for %s on %s', async (path, target, batchKey) => {
        const instance = createMockPostHog()
        vi.mocked(instance._send_request).mockImplementation((options) => options.callback?.({ statusCode: 200 }))
        const client = new BrowserClientAdapter(instance)
        await client.sendRequest(path, { target })
        expect(vi.mocked(instance._send_request).mock.calls[0][0].batchKey).toBe(batchKey)
    })

    it('passes survey query parameters through the request URL rewrite hook', async () => {
        const instance = createMockPostHog()
        instance.config.api_host = 'https://api.example.com'
        instance.config.rewriteRequestPath = vi.fn((url: URL) => {
            expect(url.searchParams.get('token')).toBe('test-token')
            url.searchParams.set('token', 'rewritten-token')
            return url
        })
        instance.requestRouter = new RequestRouter(instance)
        const send = vi.mocked(instance._send_request)
        send.mockImplementation(({ callback }) => callback?.({ statusCode: 200 }))
        const client = new BrowserClientAdapter(instance)

        await client.sendRequest('/api/surveys/', { query: { token: client.projectToken } })

        expect(instance.config.rewriteRequestPath).toHaveBeenCalledOnce()
        expect(send).toHaveBeenCalledWith(
            expect.objectContaining({ url: 'https://api.example.com/api/surveys/?token=rewritten-token' })
        )
    })

    it('uses the regular API target by default and resolves dropped requests', async () => {
        const instance = createMockPostHog()
        const requestError = new Error('network failure')
        const send = instance._send_request as VitestMockedFunction<(options: QueuedRequestWithOptions) => void>
        send.mockImplementation((options) => options.callback?.({ statusCode: 0, error: requestError }))
        const host = new BrowserClientAdapter(instance)
        const client: Client = host

        await expect(client!.sendRequest('/api/surveys/', { method: 'GET' })).resolves.toEqual({
            statusCode: 0,
            error: requestError,
        })
        expect(instance.requestRouter.endpointFor).toHaveBeenCalledWith('api', '/api/surveys/')
        expect(send).toHaveBeenCalledWith(
            expect.objectContaining({ method: 'GET', url: 'https://api.example.com/api/surveys/' })
        )
    })

    it('returns a best-effort response immediately for an explicit sendBeacon transport', async () => {
        const instance = createMockPostHog()
        const send = instance._send_request as VitestMockedFunction<(options: QueuedRequestWithOptions) => void>
        send.mockImplementation(() => undefined)
        const host = new BrowserClientAdapter(instance)
        const client: Client = host

        const response = await client!.sendRequest('/s/', {
            method: 'POST',
            body: { events: [] },
            query: { token: client!.projectToken },
            transport: 'sendBeacon',
        })

        expect(response).toEqual({ statusCode: 202 })
        expect(send).toHaveBeenCalledWith(
            expect.objectContaining({
                method: 'POST',
                transport: 'sendBeacon',
                data: { events: [] },
                url: 'https://api.example.com/s/?token=test-token',
            })
        )
        expect(send.mock.calls[0][0].callback).toBeUndefined()
    })

    describe('flags request duration metric', () => {
        const METRIC = 'posthog.flags.request.duration'
        const BASE_ATTRIBUTES = { 'server.address': 'flags.example.com', 'client.timezone': 'Europe/Berlin' }
        const BOUNDS = [50, 75, 100, 150, 200, 300, 400, 500, 750, 1000, 1500, 2000, 3000, 5000, 10000]
        const histogram = vi.fn()

        beforeEach(() => {
            histogram.mockClear()
            vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
                timeZone: 'Europe/Berlin',
            } as Intl.ResolvedDateTimeFormatOptions)
        })

        afterEach(() => {
            vi.restoreAllMocks()
        })

        // A `dropped` response models a request that `_send_request` drops before the network.
        // It calls back synchronously and never calls `onDispatch` or `onSend`.
        function createFlagsInstance(metrics: { flags?: boolean } | undefined): MockPostHog {
            const instance = createMockPostHog()
            instance.config.metrics = metrics
            ;(instance as unknown as { metrics: { histogram: typeof histogram } }).metrics = { histogram }
            return instance
        }

        function createClient(
            metrics: { flags?: boolean } | undefined,
            responses: (RequestResponse | { dropped: RequestResponse })[]
        ): BrowserClientAdapter {
            const instance = createFlagsInstance(metrics)
            const queue = [...responses]
            vi.mocked(instance._send_request).mockImplementation(({ url, callback, onDispatch, onSend }) => {
                const response = queue.shift()!
                if ('dropped' in response) {
                    callback?.(response.dropped)
                    return
                }
                onDispatch?.()
                onSend?.(url)
                setTimeout(() => callback?.(response), 0)
            })
            return new BrowserClientAdapter(instance)
        }

        it('records one sample per /flags attempt with timezone and status attributes', async () => {
            const client = createClient({ flags: true }, [{ statusCode: 503 }, { statusCode: 200 }])

            await client.sendRequest('/flags/', { target: 'flags', method: 'POST' })
            await client.sendRequest('/flags/', { target: 'flags', method: 'POST' })

            expect(histogram).toHaveBeenCalledTimes(2)
            expect(histogram).toHaveBeenNthCalledWith(1, METRIC, expect.any(Number), {
                unit: 'ms',
                bounds: BOUNDS,
                attributes: { ...BASE_ATTRIBUTES, 'http.response.status_code': 503, 'error.type': '503' },
            })
            expect(histogram).toHaveBeenNthCalledWith(2, METRIC, expect.any(Number), {
                unit: 'ms',
                bounds: BOUNDS,
                attributes: { ...BASE_ATTRIBUTES, 'http.response.status_code': 200 },
            })
            expect(histogram.mock.calls[0][1]).toBeGreaterThanOrEqual(0)
        })

        it.each([
            ['timeout', { statusCode: 0, error: Object.assign(new Error('timed out'), { name: 'AbortError' }) }],
            ['_OTHER', { statusCode: 0, error: new TypeError('Failed to fetch') }],
            ['_OTHER', { statusCode: 0 }],
        ] as const)('reports error type %s when no response arrives', async (errorType, response) => {
            const client = createClient({ flags: true }, [response])

            await client.sendRequest('/flags/', { target: 'flags' })

            expect(histogram).toHaveBeenCalledWith(METRIC, expect.any(Number), {
                unit: 'ms',
                bounds: BOUNDS,
                attributes: { ...BASE_ATTRIBUTES, 'error.type': errorType },
            })
        })

        it.each([
            ['the option is off', undefined],
            ['metrics.flags is false', { flags: false }],
        ])('records nothing when %s', async (_name, metrics) => {
            const client = createClient(metrics, [{ statusCode: 200 }])

            await client.sendRequest('/flags/', { target: 'flags' })

            expect(histogram).not.toHaveBeenCalled()
        })

        it('records nothing for a non-flags request', async () => {
            const client = createClient({ flags: true }, [{ statusCode: 200 }])

            await client.sendRequest('/api/surveys/', { method: 'GET' })

            expect(histogram).not.toHaveBeenCalled()
        })

        it('records nothing when the request is dropped before the network', async () => {
            const client = createClient({ flags: true }, [{ dropped: { statusCode: 429 } }])

            await expect(client.sendRequest('/flags/', { target: 'flags' })).resolves.toEqual({ statusCode: 429 })

            expect(histogram).not.toHaveBeenCalled()
        })

        it('resolves the request when recording throws', async () => {
            histogram.mockImplementationOnce(() => {
                throw new Error('boom')
            })
            const client = createClient({ flags: true }, [{ statusCode: 200 }])

            await expect(client.sendRequest('/flags/', { target: 'flags' })).resolves.toEqual({ statusCode: 200 })
        })

        describe('pre-send, network and main-thread split', () => {
            const FLAGS_URL = 'https://flags.example.com/flags/'
            const PRE_SEND = 'posthog.flags.request.pre_send_duration'
            const NETWORK = 'posthog.flags.request.network_duration'
            const MAIN_THREAD = 'posthog.flags.request.main_thread_duration'
            const SPLIT_BOUNDS = [5, 10, 25, ...BOUNDS]
            let clock: number

            beforeEach(() => {
                FakePerformanceObserver.reset()
                vi.stubGlobal('PerformanceObserver', FakePerformanceObserver)
                clock = 0
                vi.spyOn(performance, 'now').mockImplementation(() => clock)
            })

            afterEach(() => {
                vi.unstubAllGlobals()
            })

            // The attempt dispatches at 100ms, the transport sends it at 110ms, and the callback runs at 340ms.
            // `entries` are the Resource Timing entries that the browser has recorded but not delivered
            // when the callback runs.
            function createTimedClient(
                response: RequestResponse,
                entries: Partial<PerformanceResourceTiming>[] = []
            ): BrowserClientAdapter {
                const instance = createFlagsInstance({ flags: true })
                vi.mocked(instance._send_request).mockImplementation(({ url, callback, onDispatch, onSend }) => {
                    clock = 100
                    onDispatch?.()
                    clock = 110
                    onSend?.(url)
                    setTimeout(() => {
                        FakePerformanceObserver.latest?.queue(...entries)
                        clock = 340
                        callback?.(response)
                    }, 0)
                })
                return new BrowserClientAdapter(instance)
            }

            const recorded = (name: string) => histogram.mock.calls.filter(([metric]) => metric === name)

            it('splits the attempt into pre-send, network and main-thread time with the total attributes', async () => {
                const client = createTimedClient({ statusCode: 200 }, [resourceEntry(FLAGS_URL, 112, 300)])

                await client.sendRequest('/flags/', { target: 'flags', method: 'POST' })

                const attributes = { ...BASE_ATTRIBUTES, 'http.response.status_code': 200 }
                expect(histogram.mock.calls).toEqual([
                    [METRIC, 240, { unit: 'ms', bounds: BOUNDS, attributes }],
                    [PRE_SEND, 12, { unit: 'ms', bounds: SPLIT_BOUNDS, attributes }],
                    [NETWORK, 188, { unit: 'ms', bounds: BOUNDS, attributes }],
                    [MAIN_THREAD, 40, { unit: 'ms', bounds: SPLIT_BOUNDS, attributes }],
                ])
            })

            it('splits an attempt that returned an error status', async () => {
                const client = createTimedClient({ statusCode: 503 }, [resourceEntry(FLAGS_URL, 112, 300)])

                await client.sendRequest('/flags/', { target: 'flags', method: 'POST' })

                expect(recorded(NETWORK)[0][2].attributes).toEqual({
                    ...BASE_ATTRIBUTES,
                    'http.response.status_code': 503,
                    'error.type': '503',
                })
            })

            it('measures main-thread time to the callback when the entry arrives after it', async () => {
                const client = createTimedClient({ statusCode: 200 })

                await client.sendRequest('/flags/', { target: 'flags', method: 'POST' })
                expect(histogram).toHaveBeenCalledTimes(1)

                clock = 500
                FakePerformanceObserver.latest.deliver(resourceEntry(FLAGS_URL, 112, 300))

                expect(recorded(MAIN_THREAD)[0][1]).toBe(40)
                expect(recorded(METRIC)).toEqual([[METRIC, 240, expect.anything()]])
            })

            it('ends network time at the callback when the entry ends after it, so the parts sum to the total', async () => {
                const client = createTimedClient({ statusCode: 200 }, [resourceEntry(FLAGS_URL, 112, 341)])

                await client.sendRequest('/flags/', { target: 'flags', method: 'POST' })

                expect(recorded(NETWORK)[0][1]).toBe(228)
                expect(recorded(MAIN_THREAD)[0][1]).toBe(0)
            })

            it.each([
                ['no entry arrives', { statusCode: 200 }, [], true],
                ['no response arrives', { statusCode: 0 }, [resourceEntry(FLAGS_URL, 112, 300)], true],
                ['the browser has no PerformanceObserver', { statusCode: 200 }, [], false],
                ['the entry ends before it starts', { statusCode: 200 }, [resourceEntry(FLAGS_URL, 112, 0)], true],
            ] as const)('records only the total when %s', async (_name, response, entries, hasObserver) => {
                if (!hasObserver) {
                    vi.stubGlobal('PerformanceObserver', undefined)
                }
                const client = createTimedClient(response, [...entries])

                await client.sendRequest('/flags/', { target: 'flags', method: 'POST' })

                expect(histogram.mock.calls).toEqual([[METRIC, 240, expect.anything()]])
            })

            it('gives each histogram its own attributes object', async () => {
                const client = createTimedClient({ statusCode: 200 }, [resourceEntry(FLAGS_URL, 112, 300)])

                await client.sendRequest('/flags/', { target: 'flags', method: 'POST' })

                const attributeObjects = new Set(histogram.mock.calls.map(([, , options]) => options.attributes))
                expect(attributeObjects.size).toBe(4)
            })

            it('resolves the request when reading the Resource Timing entry throws', async () => {
                vi.spyOn(FakePerformanceObserver.prototype, 'takeRecords').mockImplementation(() => {
                    throw new Error('boom')
                })
                vi.spyOn(logger, 'error').mockImplementation(() => {})
                const client = createTimedClient({ statusCode: 200 })

                await expect(client.sendRequest('/flags/', { target: 'flags', method: 'POST' })).resolves.toEqual({
                    statusCode: 200,
                })
                expect(recorded(METRIC)).toHaveLength(1)
                expect(FakePerformanceObserver.latest.disconnected).toBe(true)
            })

            it('sends the request and records the total when reading PerformanceObserver throws', async () => {
                Object.defineProperty(window, 'PerformanceObserver', {
                    configurable: true,
                    get() {
                        throw new Error('boom')
                    },
                })
                const client = createTimedClient({ statusCode: 200 })

                await expect(client.sendRequest('/flags/', { target: 'flags', method: 'POST' })).resolves.toEqual({
                    statusCode: 200,
                })
                expect(recorded(METRIC)).toHaveLength(1)
            })

            it('logs instead of throwing when recording a split that arrives after the callback throws', async () => {
                const error = vi.spyOn(logger, 'error').mockImplementation(() => {})
                const client = createTimedClient({ statusCode: 200 })
                await client.sendRequest('/flags/', { target: 'flags', method: 'POST' })
                histogram.mockImplementationOnce(() => {
                    throw new Error('boom')
                })

                expect(() => FakePerformanceObserver.latest.deliver(resourceEntry(FLAGS_URL, 112, 300))).not.toThrow()
                expect(error).toHaveBeenCalledWith(
                    'Failed to record the /flags request timing split',
                    expect.any(Error)
                )
            })

            it('stops watching when no response arrives', async () => {
                const client = createTimedClient({ statusCode: 0 })

                await client.sendRequest('/flags/', { target: 'flags', method: 'POST' })

                expect(FakePerformanceObserver.latest.disconnected).toBe(true)
            })

            describe('connection phases', () => {
                const QUEUE = 'posthog.flags.request.queue_duration'
                const DNS = 'posthog.flags.request.dns_duration'
                const CONNECT = 'posthog.flags.request.connect_duration'
                const TLS = 'posthog.flags.request.tls_duration'
                const RESPONSE_WAIT = 'posthog.flags.request.response_wait_duration'
                const DOWNLOAD = 'posthog.flags.request.download_duration'
                const PHASES = [QUEUE, DNS, CONNECT, TLS, RESPONSE_WAIT, DOWNLOAD]
                const STATUS_ATTRIBUTES = { ...BASE_ATTRIBUTES, 'http.response.status_code': 200 }

                // A new HTTPS connection spends 2ms queued, 20ms on DNS, 60ms connecting with 30ms of TLS,
                // 90ms waiting for the response and 16ms downloading. These add up to 188ms of network time.
                const NEW_CONNECTION = {
                    fetchStart: 113,
                    domainLookupStart: 114,
                    domainLookupEnd: 134,
                    connectStart: 134,
                    secureConnectionStart: 164,
                    connectEnd: 194,
                    requestStart: 194,
                    responseStart: 284,
                    nextHopProtocol: 'h2',
                }

                const REUSED_CONNECTION = {
                    fetchStart: 113,
                    domainLookupStart: 113,
                    domainLookupEnd: 113,
                    connectStart: 113,
                    secureConnectionStart: 113,
                    connectEnd: 113,
                    requestStart: 120,
                    responseStart: 284,
                    nextHopProtocol: 'h3',
                }

                const phasesOf = async (
                    timing: Partial<PerformanceResourceTiming>,
                    responseEnd = 300
                ): Promise<[string, number][]> => {
                    const client = createTimedClient({ statusCode: 200 }, [
                        resourceEntry(FLAGS_URL, 112, responseEnd, timing),
                    ])
                    await client.sendRequest('/flags/', { target: 'flags', method: 'POST' })
                    return histogram.mock.calls
                        .filter(([metric]) => PHASES.includes(metric))
                        .map(([metric, duration]) => [metric, duration])
                }

                it('records each phase of a new connection with the connection attributes', async () => {
                    expect(await phasesOf(NEW_CONNECTION)).toEqual([
                        [QUEUE, 2],
                        [DNS, 20],
                        [CONNECT, 60],
                        [TLS, 30],
                        [RESPONSE_WAIT, 90],
                        [DOWNLOAD, 16],
                    ])
                    const attributes = {
                        ...STATUS_ATTRIBUTES,
                        'posthog.connection.reused': false,
                        'posthog.connection.protocol': 'h2',
                    }
                    for (const phase of PHASES) {
                        expect(recorded(phase)[0][2]).toEqual({ unit: 'ms', bounds: SPLIT_BOUNDS, attributes })
                    }
                })

                it('leaves the existing split attributes unchanged', async () => {
                    await phasesOf(NEW_CONNECTION)

                    for (const metric of [METRIC, PRE_SEND, NETWORK, MAIN_THREAD]) {
                        expect(recorded(metric)[0][2].attributes).toEqual(STATUS_ATTRIBUTES)
                    }
                })

                it('marks a reused connection and records zero connection setup time', async () => {
                    expect(await phasesOf(REUSED_CONNECTION)).toEqual([
                        [QUEUE, 8],
                        [DNS, 0],
                        [CONNECT, 0],
                        [TLS, 0],
                        [RESPONSE_WAIT, 164],
                        [DOWNLOAD, 16],
                    ])
                    expect(recorded(CONNECT)[0][2].attributes).toMatchObject({
                        'posthog.connection.reused': true,
                        'posthog.connection.protocol': 'h3',
                    })
                })

                it.each([
                    ['a new connection', {}, false],
                    ['every connection time equal to the fetch start', REUSED_CONNECTION, true],
                    [
                        'a connect that starts and ends in one clock tick after DNS',
                        { secureConnectionStart: 134, connectEnd: 134 },
                        false,
                    ],
                    [
                        'a connect that starts and ends in one clock tick after the fetch start',
                        {
                            domainLookupStart: 120,
                            domainLookupEnd: 120,
                            connectStart: 120,
                            secureConnectionStart: 120,
                            connectEnd: 120,
                        },
                        false,
                    ],
                    [
                        'every connection time equal to a fetch start that follows a redirect',
                        {
                            fetchStart: 150,
                            domainLookupStart: 150,
                            domainLookupEnd: 150,
                            connectStart: 150,
                            secureConnectionStart: 150,
                            connectEnd: 150,
                        },
                        true,
                    ],
                ] as [string, Partial<PerformanceResourceTiming>, boolean][])(
                    'sets reused for %s',
                    async (_name, timing, reused) => {
                        await phasesOf({ ...NEW_CONNECTION, ...timing })

                        expect(recorded(CONNECT)[0][2].attributes['posthog.connection.reused']).toBe(reused)
                    }
                )

                it.each([
                    ['is 0', 0],
                    ['is missing', undefined],
                ])('records no TLS time when the TLS start %s', async (_name, secureConnectionStart) => {
                    const phases = await phasesOf({ ...NEW_CONNECTION, secureConnectionStart })

                    expect(phases.map(([metric]) => metric)).toEqual([QUEUE, DNS, CONNECT, RESPONSE_WAIT, DOWNLOAD])
                })

                it.each([
                    ['the first byte arrives before the request starts', { responseStart: 190 }],
                    ['DNS and connect take longer than the time before the request', { requestStart: 150 }],
                    ['TLS starts before the connection', { secureConnectionStart: 120 }],
                    ['DNS ends before it starts', { domainLookupEnd: 113 }],
                    ['the connection ends before it starts', { connectEnd: 130, secureConnectionStart: 0 }],
                    ['TLS starts after the connection ends', { secureConnectionStart: 200 }],
                    ['the callback comes before the first byte', { responseStart: 341 }, 345],
                    [
                        'the entry is cross-origin without Timing-Allow-Origin',
                        {
                            domainLookupStart: 0,
                            domainLookupEnd: 0,
                            connectStart: 0,
                            secureConnectionStart: 0,
                            connectEnd: 0,
                            requestStart: 0,
                            responseStart: 0,
                            nextHopProtocol: '',
                        },
                    ],
                    ['a service worker handled the request', { workerStart: 113 }],
                    ['DNS starts before the fetch starts', { fetchStart: 170 }],
                    ['the fetch starts before the entry', { fetchStart: 111 }],
                    ['the fetch start is 0', { fetchStart: 0 }],
                    ['the fetch start is missing', { fetchStart: undefined }],
                ] as [string, Partial<PerformanceResourceTiming>, number?][])(
                    'records no phases when %s',
                    async (_name, timing, responseEnd) => {
                        expect(await phasesOf({ ...NEW_CONNECTION, ...timing }, responseEnd)).toEqual([])
                        expect(recorded(NETWORK)).toHaveLength(1)
                    }
                )

                it('ends download time at the callback when the entry ends after it', async () => {
                    const phases = await phasesOf(NEW_CONNECTION, 341)

                    expect(phases).toContainEqual([DOWNLOAD, 56])
                })
            })

            it('does not watch resource timing when the flags metric is off', async () => {
                const client = createClient({ flags: false }, [{ statusCode: 200 }])

                await client.sendRequest('/flags/', { target: 'flags' })

                expect(FakePerformanceObserver.instances).toHaveLength(0)
            })
        })
    })

    it('serializes the caller-owned body through the selected browser transport', async () => {
        const open = vi.spyOn(XMLHttpRequest.prototype, 'open').mockImplementation(() => undefined)
        const setRequestHeader = vi
            .spyOn(XMLHttpRequest.prototype, 'setRequestHeader')
            .mockImplementation(() => undefined)
        const sendRequest = vi.spyOn(XMLHttpRequest.prototype, 'send').mockImplementation(() => undefined)
        try {
            const instance = createMockPostHog()
            instance._send_request = vi.fn((options: QueuedRequestWithOptions) => {
                request(options)
                options.callback?.({ statusCode: 200 })
            })
            const host = new BrowserClientAdapter(instance)
            const client: Client = host
            const body = {
                token: 'body-project',
                $token: 'body-alias',
                api_key: 'api-key-alias',
                distinct_id: 'person-1',
            }

            await client!.sendRequest('/flags/', {
                target: 'flags',
                method: 'POST',
                body,
                transport: 'XHR',
            })

            expect(open).toHaveBeenCalled()
            expect(setRequestHeader).toHaveBeenCalledWith('Content-Type', 'application/json')
            expect(JSON.parse(sendRequest.mock.calls[0][0] as string)).toEqual(body)
        } finally {
            open.mockRestore()
            setRequestHeader.mockRestore()
            sendRequest.mockRestore()
        }
    })

    it('uses host persistence exposure, collision, and reset policy for direct keys', async () => {
        const captured: Properties[] = []
        const posthog = await createPosthogInstance(undefined, {
            before_send: (event) => {
                if (event) {
                    captured.push(event.properties)
                }
                return event
            },
        })
        const client: Client = posthog._getBrowserClientAdapter()

        const extensionKey = 'posthog.test.opaqueState'
        await client?.kv.set(extensionKey, 'visible')
        await client?.kv.set(AUTOCAPTURE_DISABLED_SERVER_SIDE, false)
        await client?.kv.set(HEATMAPS_ENABLED_SERVER_SIDE, true)
        await client?.kv.set('distinct_id', 'extension-collision')
        posthog.capture('kv-exposure')

        expect(captured.at(-1)).toMatchObject({
            [extensionKey]: 'visible',
            [AUTOCAPTURE_DISABLED_SERVER_SIDE]: false,
            distinct_id: 'extension-collision',
        })
        expect(captured.at(-1)).not.toHaveProperty(HEATMAPS_ENABLED_SERVER_SIDE)
        expect(posthog.get_distinct_id()).toBe('extension-collision')

        posthog.reset()
        expect(await client?.kv.get(extensionKey)).toBeUndefined()
        await posthog.shutdown()
    })

    it.each([
        ['an event that before_send drops', { before_send: () => null }, [true, true]],
        [
            'events past the client rate limit',
            { rate_limiting: { events_per_second: 1, events_burst_limit: 1 } },
            [true, false],
        ],
    ])('returns whether capture can be retried for %s', async (_, config, expected) => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        const posthog = await createPosthogInstance(undefined, { capture_pageview: false, ...config })
        const client = posthog._getBrowserClientAdapter()

        expect([client.capture('first-event'), client.capture('second-event')]).toEqual(expected)
        await posthog.shutdown()
    })

    it('uses normal batching when Client capture options are omitted and preserves explicit mappings', async () => {
        const posthog = await createPosthogInstance(undefined, {
            request_batching: true,
            before_send: (event) => event,
        })
        const enqueue = vi.spyOn(posthog._requestQueue!, 'enqueue')
        const send = vi.spyOn(posthog, '_send_retriable_request')
        const client: Client = posthog._getBrowserClientAdapter()

        await client?.capture('batched-core-event', { source: 'core' })
        expect(enqueue).toHaveBeenCalledTimes(1)
        expect(send).not.toHaveBeenCalled()

        const timestamp = new Date('2026-01-01T00:00:00Z')
        await client?.capture('mapped-core-event', {}, { timestamp, uuid: 'mapped', set: { a: 1 }, setOnce: { b: 2 } })
        expect(send).toHaveBeenLastCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({
                    timestamp,
                    $set: { a: 1 },
                    $set_once: { b: 2 },
                }),
            }),
            undefined
        )
        await posthog.shutdown()
    })

    it('publishes remote config after DOM readiness and replays it to late subscribers', async () => {
        const posthog = await createPosthogInstance(undefined)
        const initialEndpoint = posthog.analyticsDefaultEndpoint
        const initialCompression = posthog.compression
        const body = document.body
        body.remove()
        vi.useFakeTimers()
        try {
            const canonicalConfig = {
                supportedCompression: ['base64'],
                analytics: { endpoint: '/new-endpoint/' },
                nested: { approved: true },
                autocapture_opt_out: true,
            } as any
            const result = { ok: true, config: canonicalConfig } as const
            posthog._onRemoteConfig(result)

            const host = posthog._getBrowserClientAdapter()
            const client: Client = host
            const earlySubscriber = vi.fn()
            client?.onRemoteConfig(earlySubscriber)
            const initialCallCount = earlySubscriber.mock.calls.length

            expect(posthog.analyticsDefaultEndpoint).toBe(initialEndpoint)
            expect(posthog.compression).toBe(initialCompression)
            expect(earlySubscriber).not.toHaveBeenCalledWith(result)
            expect(posthog.autocapture!['_isDisabledServerSide']).not.toBe(true)

            document.documentElement.appendChild(body)
            vi.advanceTimersByTime(500)

            expect(posthog.analyticsDefaultEndpoint).toBe('/new-endpoint/')
            expect(posthog.compression).toBe('base64')
            expect(earlySubscriber).toHaveBeenCalledTimes(initialCallCount + 1)
            expect(earlySubscriber).toHaveBeenLastCalledWith(result)
            expect(posthog.autocapture!['_isDisabledServerSide']).toBe(true)

            const lateSubscriber = vi.fn()
            client?.onRemoteConfig(lateSubscriber)
            expect(lateSubscriber).toHaveBeenCalledTimes(1)
            expect(lateSubscriber).toHaveBeenCalledWith(result)
        } finally {
            if (!document.body) {
                document.documentElement.appendChild(body)
            }
            vi.useRealTimers()
            await posthog.shutdown(0)
        }
    })

    it('continues host capture and config work after shared listener failures', async () => {
        const posthog = await createPosthogInstance(undefined, {
            request_batching: true,
            capture_pageview: false,
            before_send: (event) => event,
        })
        const host = posthog._getBrowserClientAdapter()
        const client: Client = host
        const error = vi.spyOn(host.logger, 'error').mockImplementation(() => {})
        const enqueue = vi.spyOn(posthog._requestQueue!, 'enqueue')
        const eventSibling = vi.fn()
        const configSibling = vi.fn()

        client?.onEvent(() => {
            throw new Error('event failed')
        })
        client?.onEvent(eventSibling)
        client?.onRemoteConfig(() => {
            throw new Error('config failed')
        })
        client?.onRemoteConfig(configSibling)

        expect(() => posthog.capture('must-send')).not.toThrow()
        expect(enqueue).toHaveBeenCalledWith(
            expect.objectContaining({ data: expect.objectContaining({ event: 'must-send' }) })
        )
        expect(eventSibling).toHaveBeenCalled()

        const result = { ok: true, config: { analytics: { endpoint: '/continued/' } } as any } as const
        expect(() => posthog._onRemoteConfig(result)).not.toThrow()
        expect(posthog.analyticsDefaultEndpoint).toBe('/continued/')
        expect(configSibling).toHaveBeenCalled()

        posthog.reset()
        expect(() => posthog.capture('after-reset')).not.toThrow()
        expect(enqueue).toHaveBeenCalledWith(
            expect.objectContaining({ data: expect.objectContaining({ event: 'after-reset' }) })
        )
        expect(error).toHaveBeenCalledWith('Browser extension event listener failed', expect.any(Error))
        expect(error).toHaveBeenCalledWith('Browser extension remote config listener failed', expect.any(Error))
        await posthog.shutdown()
    })

    it('bridges PostHog remote config, finalized events, persistence reset, and shutdown', async () => {
        const posthog = await createPosthogInstance(undefined, { before_send: (event) => event })
        const client = posthog._getBrowserClientAdapter()
        const remoteConfigs: unknown[] = []
        const events: Array<{ event: string; properties: Record<string, unknown> }> = []
        client?.onRemoteConfig((config) => remoteConfigs.push(config))
        const initialRemoteConfigCount = remoteConfigs.length
        client?.onEvent((event) => events.push(event))

        posthog.capture('finalized-event', { explicit: true })
        expect(events.at(-1)).toEqual({
            event: 'finalized-event',
            properties: expect.objectContaining({ explicit: true, token: posthog.config.token }),
        })

        const body = document.body
        body.remove()
        vi.useFakeTimers()
        try {
            posthog._onRemoteConfig({
                ok: true,
                config: { supportedCompression: [], lifecycle: true } as any,
            })
            expect(remoteConfigs).toHaveLength(initialRemoteConfigCount)
            document.documentElement.appendChild(body)
            vi.advanceTimersByTime(500)
            expect(remoteConfigs).toHaveLength(initialRemoteConfigCount + 1)
            expect(remoteConfigs.at(-1)).toEqual({
                ok: true,
                config: expect.objectContaining({ lifecycle: true }),
            })
        } finally {
            if (!document.body) {
                document.documentElement.appendChild(body)
            }
            vi.useRealTimers()
        }

        await client?.kv.set('state', 'before-reset')
        await client?.kv.set(AUTOCAPTURE_DISABLED_SERVER_SIDE, false)
        posthog.reset()
        expect(await client?.kv.get('state')).toBeUndefined()
        expect(await client?.kv.get(AUTOCAPTURE_DISABLED_SERVER_SIDE)).toBeUndefined()

        await posthog.shutdown()
    })
})

describe('PostHog extension dynamic properties', () => {
    it('merges producers before explicit properties, disposes them, and isolates producer errors', async () => {
        const beforeSend = vi.fn((event) => event)
        const posthog = await createPosthogInstance(undefined, { before_send: beforeSend })
        const error = vi.spyOn(logger, 'error').mockImplementation(() => {})
        posthog.register({ producerWinsPersistence: 'persistent' })
        const removeDynamic = posthog._registerExtensionEventProperties(() => ({
            dynamic: 'value',
            producerWinsPersistence: 'dynamic',
            overridden: 'dynamic',
            overriddenWithUndefined: 'dynamic',
        }))
        posthog._registerExtensionEventProperties(() => {
            throw new Error('producer failed')
        })
        const duplicateProducer = vi.fn(() => ({ duplicated: true }))
        const removeFirstDuplicate = posthog._registerExtensionEventProperties(duplicateProducer)
        posthog._registerExtensionEventProperties(duplicateProducer)

        posthog.capture('with-dynamic', { overridden: 'explicit', overriddenWithUndefined: undefined })
        expect(beforeSend).toHaveBeenLastCalledWith(
            expect.objectContaining({
                properties: expect.objectContaining({
                    dynamic: 'value',
                    producerWinsPersistence: 'dynamic',
                    overridden: 'explicit',
                }),
            })
        )
        expect(beforeSend.mock.calls[0][0]?.properties).not.toHaveProperty('overriddenWithUndefined')

        expect(duplicateProducer).toHaveBeenCalledTimes(2)
        removeFirstDuplicate()
        posthog.capture('with-one-duplicate')
        expect(duplicateProducer).toHaveBeenCalledTimes(3)

        removeDynamic()
        posthog.capture('without-dynamic')
        expect(beforeSend).toHaveBeenLastCalledWith(
            expect.objectContaining({ properties: expect.not.objectContaining({ dynamic: 'value' }) })
        )
        expect(error).toHaveBeenCalled()
        await posthog.shutdown()
    })
})
