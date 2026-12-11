import { PostHogFeatureFlags } from '@posthog/browser-common/feature-flags'
import { PostHogPersistence } from '../posthog-persistence'
import { RequestRouter } from '../utils/request-router'
import { assignableWindow } from '../utils/globals'
import { BrowserClientAdapter } from '../extensions/browser-client'
import { MutableFeatureFlagsConfigSource } from '../feature-flags-config'
import { isNumber, isUndefined, MINIMAL_FLAG_CALLED_EVENT_CAMPAIGN_PROPERTIES } from '@posthog/core'
import { PostHogConfig } from '../types'
import type { PostHog } from '../posthog-core'
import { createMockPostHog, createPosthogInstance } from './helpers/posthog-instance'
import { LinkedFlagMatching, TriggerGroupMatching } from '@posthog/browser-common/replay/trigger-matching'
import { SimpleEventEmitter } from '@posthog/browser-common/utils/simple-event-emitter'
import { uuidv7 } from '@posthog/browser-common/utils/uuidv7'
import { CAMPAIGN_PARAMS } from '@posthog/browser-common/utils/event-utils'
import { normalizeCaptureResult } from './helpers/normalize-capture-result'

vi.mock('@posthog/browser-common/utils/globals', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@posthog/browser-common/utils/globals')>()),
    userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
}))

vi.useFakeTimers()
afterEach(() => {
    vi.clearAllTimers()
    assignableWindow.POSTHOG_DEBUG = false
})
vi.spyOn(global, 'setTimeout')

const expectedFeatureFlagDebugMessages = new Set([
    'All overrides cleared',
    'Flag overrides cleared',
    'Flag overrides set',
    'Payload overrides cleared',
    'Payload overrides set',
])

const mockExpectedFeatureFlagDebugLogs = (): void => {
    const failOnUnexpectedLog = console.log
    vi.spyOn(console, 'log').mockImplementation((...args) => {
        if (args[0] !== '[PostHog.js] [FeatureFlags]' || !expectedFeatureFlagDebugMessages.has(args[1])) {
            failOnUnexpectedLog(...args)
        }
    })
}

const createFeatureFlags = (instance: any): PostHogFeatureFlags => {
    instance.config.remote_config_refresh_interval_ms ??= 0
    instance._shouldDisableFlags ??= vi.fn(() => false)
    instance._registerExtensionEventProperties ??= vi.fn(() => () => {})
    instance.on ??= vi.fn(() => () => {})
    instance.sessionManager ??= {
        checkAndGetSessionAndWindowId: () => ({
            sessionId: instance.get_session_id?.() ?? '',
            windowId: '',
            sessionStartTimestamp: 0,
        }),
    }
    const configKey = () =>
        JSON.stringify({
            bootstrap: instance.config.bootstrap,
            advanced_disable_flags: instance.config.advanced_disable_flags,
            advanced_disable_decide: instance.config.advanced_disable_decide,
            advanced_disable_feature_flags: instance.config.advanced_disable_feature_flags,
            advanced_only_evaluate_survey_feature_flags: instance.config.advanced_only_evaluate_survey_feature_flags,
            advanced_feature_flags_dedup_per_session: instance.config.advanced_feature_flags_dedup_per_session,
            feature_flag_cache_ttl_ms: instance.config.feature_flag_cache_ttl_ms,
            remote_config_refresh_interval_ms: instance.config.remote_config_refresh_interval_ms,
            feature_flag_request_timeout_ms: instance.config.feature_flag_request_timeout_ms,
            feature_flag_request_max_retries: instance.config.feature_flag_request_max_retries,
            disable_compression: instance.config.disable_compression,
            evaluation_contexts: instance.config.evaluation_contexts,
            evaluation_environments: instance.config.evaluation_environments,
            flag_keys: instance.config.flag_keys,
        })
    const mutableSource = new MutableFeatureFlagsConfigSource(instance.config, instance._shouldDisableFlags())
    let lastConfigKey = configKey()
    const source = {
        get: () => {
            const nextConfigKey = configKey()
            if (lastConfigKey !== nextConfigKey) {
                mutableSource.update(instance.config, instance._shouldDisableFlags())
                lastConfigKey = nextConfigKey
            }
            return mutableSource.get()
        },
    }
    const featureFlags = new PostHogFeatureFlags(source)
    const client = new BrowserClientAdapter(instance)
    client.sendRequest = ((path: string, init: any = {}) => {
        let response: any
        let continuation: ((value: any) => void) | undefined
        let continuationError: unknown
        let errorHandler: ((error: unknown) => void) | undefined
        instance._send_request({
            method: init.method,
            url: instance.requestRouter.endpointFor(init.target ?? 'api', path),
            data: init.body,
            compression: init.compression,
            timestampMode: init.sentAt,
            timeout: init.timeoutMs,
            fireCallbackOnDrop: true,
            callback: (value: any) => {
                response = value
                if (continuation) {
                    try {
                        continuation(value)
                    } catch (error) {
                        continuationError = error
                        errorHandler?.(error)
                    }
                }
            },
        })
        const chained = {
            catch: (handler: (error: unknown) => void) => {
                errorHandler = handler
                if (continuationError) {
                    handler(continuationError)
                }
                return chained
            },
        }
        return {
            then: (handler: (value: any) => void) => {
                continuation = handler
                if (response) {
                    try {
                        handler(response)
                    } catch (error) {
                        continuationError = error
                    }
                }
                return chained
            },
        } as unknown as Promise<any>
    }) as BrowserClientAdapter['sendRequest']
    featureFlags.setup(client)
    featureFlags.onReloading(() => instance._internalEventEmitter?.emit('featureFlagsReloading', true))
    const register = instance.persistence?.register?.bind(instance.persistence)
    if (register) {
        instance.persistence.register = (properties: Record<string, unknown>) => {
            register(properties)
            ;(featureFlags as any)._rebuildEventProperties()
        }
    }
    if (instance.persistence) {
        let persistenceProps = instance.persistence.props
        Object.defineProperty(instance.persistence, 'props', {
            configurable: true,
            get: () => persistenceProps,
            set: (properties: Record<string, unknown>) => {
                persistenceProps = properties
                ;(featureFlags as any)._rebuildEventProperties()
            },
        })
    }
    const unregister = instance.persistence?.unregister?.bind(instance.persistence)
    if (unregister) {
        instance.persistence.unregister = (key: string) => {
            unregister(key)
            ;(featureFlags as any)._rebuildEventProperties()
        }
    }
    return featureFlags
}

describe('featureflags', () => {
    let instance
    let featureFlags

    const config = {
        token: 'random fake token',
        persistence: 'memory',
        api_host: 'https://app.posthog.com',
    } as PostHogConfig

    beforeEach(() => {
        assignableWindow.POSTHOG_DEBUG = true
        mockExpectedFeatureFlagDebugLogs()

        const internalEventEmitter = new SimpleEventEmitter()
        instance = {
            config: { ...config },
            get_distinct_id: () => 'blah id',
            getGroups: () => {},
            persistence: new PostHogPersistence(config),
            requestRouter: new RequestRouter({ config } as any),
            register: (props) => instance.persistence.register(props),
            unregister: (key) => instance.persistence.unregister(key),
            get_property: (key) => instance.persistence.props[key],
            capture: () => {},
            is_capturing: () => true,
            flagsEndpointWasHit: false,
            _send_request: vi.fn().mockImplementation(({ callback }) =>
                callback({
                    statusCode: 200,
                    json: {},
                })
            ),
            _onRemoteConfig: vi.fn(),
            reloadFeatureFlags: () => featureFlags.reloadFeatureFlags(),
            _shouldDisableFlags: () =>
                instance.config.advanced_disable_flags || instance.config.advanced_disable_decide || false,
            _internalEventEmitter: internalEventEmitter,
            on: (event: string, cb: (...args: any[]) => void) => internalEventEmitter.on(event, cb),
        }

        instance.persistence.clear()
        featureFlags = createFeatureFlags(instance)

        vi.spyOn(instance, 'capture').mockReturnValue(undefined)
        vi.spyOn(window.console, 'warn').mockImplementation(() => {})

        instance.persistence.register({
            $feature_flag_payloads: {
                'beta-feature': {
                    some: 'payload',
                },
                'alpha-feature-2': 200,
            },
            $active_feature_flags: ['beta-feature', 'alpha-feature-2', 'multivariate-flag'],
            $enabled_feature_flags: {
                'beta-feature': true,
                'alpha-feature-2': true,
                'multivariate-flag': 'variant-1',
                'disabled-flag': false,
            },
            $override_feature_flags: false,
        })

        instance.persistence.unregister('$flag_call_reported')
    })

    describe('_callFlagsEndpoint retries', () => {
        // 502/504 and timeouts get one more attempt by default. A plain status-0 does
        // not: in the browser that is usually a blocker or CORS, which the status-0
        // circuit breaker already handles.
        const timeoutError = () => Object.assign(new Error('timeout'), { name: 'AbortError' })

        const respondWith = (...responses: (number | { statusCode: number; error: Error })[]) => {
            let call = 0
            instance._send_request = vi.fn().mockImplementation(({ callback }) => {
                const next = responses[Math.min(call, responses.length - 1)]
                call++
                const { statusCode, error } = isNumber(next) ? { statusCode: next, error: undefined } : next
                callback({
                    statusCode,
                    error,
                    json: statusCode === 200 ? { featureFlags: { 'retried-flag': true } } : {},
                })
            })
        }

        const reloadAndSettle = async () => {
            featureFlags.reloadFeatureFlags()
            vi.runOnlyPendingTimers()
            await vi.advanceTimersByTimeAsync(1000)
        }

        it.each([
            ['HTTP 502', 502],
            ['HTTP 504', 504],
        ])('retries %s once and uses the successful retry', async (_label, failingStatus) => {
            respondWith(failingStatus, 200)

            await reloadAndSettle()

            expect(instance._send_request).toHaveBeenCalledTimes(2)
            expect(featureFlags.isFeatureEnabled('retried-flag')).toBe(true)
        })

        it('retries a timeout once and uses the successful retry', async () => {
            respondWith({ statusCode: 0, error: timeoutError() }, 200)

            await reloadAndSettle()

            expect(instance._send_request).toHaveBeenCalledTimes(2)
            expect(featureFlags.isFeatureEnabled('retried-flag')).toBe(true)
        })

        it('does not retry a plain status-0 failure, leaving it to the circuit breaker', async () => {
            respondWith(0, 200)

            await reloadAndSettle()

            expect(instance._send_request).toHaveBeenCalledTimes(1)
        })

        it.each([
            ['HTTP 408', 408],
            ['HTTP 429', 429],
            ['HTTP 500', 500],
            ['HTTP 503', 503],
        ])('does not retry %s', async (_label, terminalStatus) => {
            respondWith(terminalStatus, 200)

            await reloadAndSettle()

            expect(instance._send_request).toHaveBeenCalledTimes(1)
        })

        it('does not retry a successful response', async () => {
            respondWith(200)

            await reloadAndSettle()

            expect(instance._send_request).toHaveBeenCalledTimes(1)
        })

        it('stops after the configured number of retries', async () => {
            instance.config.feature_flag_request_max_retries = 2
            respondWith(502)

            await reloadAndSettle()

            expect(instance._send_request).toHaveBeenCalledTimes(3)
        })

        it('cancels a delayed retry when disposed during backoff', async () => {
            respondWith(502, 200)
            featureFlags._callFlagsEndpoint()
            await vi.advanceTimersByTimeAsync(0)
            expect(instance._send_request).toHaveBeenCalledTimes(1)

            featureFlags.dispose()
            await vi.advanceTimersByTimeAsync(1000)

            expect(instance._send_request).toHaveBeenCalledTimes(1)
            expect((featureFlags as any)._requestInFlight).toBe(false)
        })

        it.each(['advanced_disable_flags', 'advanced_disable_decide'] as const)(
            'cancels a delayed retry when %s is enabled during backoff',
            async (configKey) => {
                respondWith(502, 200)
                featureFlags._callFlagsEndpoint()
                await vi.advanceTimersByTimeAsync(0)
                expect(instance._send_request).toHaveBeenCalledTimes(1)

                instance.config[configKey] = true
                featureFlags.reloadFeatureFlags()
                await vi.advanceTimersByTimeAsync(1000)

                expect(instance._send_request).toHaveBeenCalledTimes(1)
                expect((featureFlags as any)._requestInFlight).toBe(false)

                instance.config[configKey] = false
                await reloadAndSettle()

                expect(instance._send_request).toHaveBeenCalledTimes(2)
                expect(featureFlags.isFeatureEnabled('retried-flag')).toBe(true)
            }
        )

        it('does not retry when feature_flag_request_max_retries is 0', async () => {
            instance.config.feature_flag_request_max_retries = 0
            respondWith(502, 200)

            await reloadAndSettle()

            expect(instance._send_request).toHaveBeenCalledTimes(1)
        })
    })

    describe('_callFlagsEndpoint via reloadFeatureFlags', () => {
        it('omits invalid non-array flag_keys configuration from requests', () => {
            const error = vi.spyOn(console, 'error').mockImplementation(() => {})
            instance.config.flag_keys = 'beta-feature' as any

            featureFlags.reloadFeatureFlags()
            vi.runOnlyPendingTimers()

            expect(instance._send_request).toHaveBeenCalledTimes(1)
            expect(instance._send_request.mock.calls[0][0].data).not.toHaveProperty('flag_keys')
            expect(error).toHaveBeenCalledTimes(1)
        })

        it('should not call /flags if advanced_disable_decide is true', () => {
            instance.config.advanced_disable_decide = true
            featureFlags.reloadFeatureFlags()
            vi.runOnlyPendingTimers()

            expect(instance._send_request).toHaveBeenCalledTimes(0)
        })

        it('should not call /flags if advanced_disable_flags is true', () => {
            instance.config.advanced_disable_flags = true
            featureFlags.reloadFeatureFlags()
            vi.runOnlyPendingTimers()

            expect(instance._send_request).toHaveBeenCalledTimes(0)
        })

        it('should support deprecated evaluation_environments field', () => {
            instance.config.evaluation_environments = ['production', 'web']
            featureFlags.reloadFeatureFlags()
            vi.runOnlyPendingTimers()

            expect(instance._send_request).toHaveBeenCalledTimes(1)
            expect(instance._send_request.mock.calls[0][0].data.evaluation_contexts).toEqual(['production', 'web'])
        })
    })

    describe('featureFlagsReloading event', () => {
        beforeEach(() => {
            instance._send_request = vi.fn().mockImplementation(({ callback }) =>
                callback({
                    statusCode: 200,
                    json: {
                        featureFlags: {
                            first: 'variant-1',
                            second: true,
                        },
                    },
                })
            )
        })

        it('should emit featureFlagsReloading event when reloadFeatureFlags is called', () => {
            const loadingCallback = vi.fn()
            instance.on('featureFlagsReloading', loadingCallback)

            featureFlags.reloadFeatureFlags()

            expect(loadingCallback).toHaveBeenCalledTimes(1)
            expect(loadingCallback).toHaveBeenCalledWith(true)
        })

        it('should not emit featureFlagsReloading event if already debouncing', () => {
            const loadingCallback = vi.fn()
            instance.on('featureFlagsReloading', loadingCallback)

            featureFlags.reloadFeatureFlags()
            featureFlags.reloadFeatureFlags()
            featureFlags.reloadFeatureFlags()

            // Should only emit once because subsequent calls are debounced
            expect(loadingCallback).toHaveBeenCalledTimes(1)
        })

        it('should emit featureFlagsReloading before onFeatureFlags callback', async () => {
            const callOrder: string[] = []

            instance.on('featureFlagsReloading', () => {
                callOrder.push('loading')
            })

            featureFlags.onFeatureFlags(() => {
                callOrder.push('loaded')
            })

            featureFlags.reloadFeatureFlags()
            await vi.runAllTimersAsync()

            expect(callOrder).toEqual(['loading', 'loaded'])
        })

        it('warns when onFeatureFlags callbacks reload flags', async () => {
            const warnSpy = vi.mocked(window.console.warn)
            featureFlags.onFeatureFlags(() => {
                featureFlags.reloadFeatureFlags()
            })
            await vi.runAllTimersAsync()
            warnSpy.mockClear()

            featureFlags.reloadFeatureFlags()
            expect(warnSpy).not.toHaveBeenCalledWith(
                expect.any(String),
                expect.stringContaining('inside an onFeatureFlags callback')
            )

            featureFlags._fireFeatureFlagsCallbacks()
            expect(warnSpy).toHaveBeenCalledWith(
                expect.any(String),
                expect.stringContaining('reloadFeatureFlags() was called inside an onFeatureFlags callback')
            )
        })

        it('should not emit featureFlagsReloading if reloading is disabled', () => {
            const loadingCallback = vi.fn()
            instance.on('featureFlagsReloading', loadingCallback)

            featureFlags.setReloadingPaused(true)
            featureFlags.reloadFeatureFlags()

            expect(loadingCallback).not.toHaveBeenCalled()
        })

        it('should not emit featureFlagsReloading if feature flags are disabled', () => {
            const loadingCallback = vi.fn()
            instance.on('featureFlagsReloading', loadingCallback)

            instance.config.advanced_disable_feature_flags = true
            featureFlags.reloadFeatureFlags()

            expect(loadingCallback).not.toHaveBeenCalled()
        })
    })

    describe('earlyAccessFeatures', () => {
        afterEach(() => {
            instance.persistence.clear()
        })
        // actually early access feature response
        const EARLY_ACCESS_FEATURE_FIRST = {
            name: 'first',
            description: 'first description',
            stage: 'alpha',
            imageUrl: null,
            documentationUrl: 'http://example.com',
            flagKey: 'first-flag',
        }

        beforeEach(() => {
            instance._send_request = vi.fn().mockImplementation(({ callback }) =>
                callback({
                    statusCode: 200,
                    json: {
                        earlyAccessFeatures: [EARLY_ACCESS_FEATURE_FIRST],
                    },
                })
            )
        })

        it('getEarlyAccessFeatures handles persistence absence gracefully', async () => {
            const originalPersistence = instance.persistence
            const originalGetProperty = instance.get_property
            const callback = vi.fn()
            instance.persistence = undefined
            instance.get_property = () => undefined
            try {
                expect(() => featureFlags.getEarlyAccessFeatures(callback, true)).not.toThrow()
                await vi.runAllTimersAsync()
                expect(instance._send_request).toHaveBeenCalledTimes(1)
                expect(callback).toHaveBeenCalledTimes(1)
                expect(callback).toHaveBeenCalledWith([EARLY_ACCESS_FEATURE_FIRST])
            } finally {
                instance.persistence = originalPersistence
                instance.get_property = originalGetProperty
            }
        })
    })

    describe('device_id in flags requests', () => {
        beforeEach(() => {
            // Clear persistence before each test in this suite
            instance.persistence.unregister('$device_id')
            instance.persistence.unregister('$stored_person_properties')
            instance.persistence.unregister('$stored_group_properties')

            instance._send_request = vi.fn().mockImplementation(({ callback }) =>
                callback({
                    statusCode: 200,
                    json: {
                        featureFlags: {
                            first: 'variant-1',
                            second: true,
                        },
                    },
                })
            )
        })

        afterEach(() => {
            // Clean up after each test
            instance.persistence.unregister('$device_id')
            instance.persistence.unregister('$stored_person_properties')
            instance.persistence.unregister('$stored_group_properties')
        })

        it('should omit device_id when it is null (cookieless mode)', () => {
            instance.persistence.register({
                $device_id: null,
            })

            featureFlags.reloadFeatureFlags()
            vi.runAllTimers()

            expect(instance._send_request).toHaveBeenCalledTimes(1)
            expect(instance._send_request.mock.calls[0][0].data).toEqual({
                token: 'random fake token',
                distinct_id: 'blah id',
                $anon_distinct_id: undefined,
                groups: undefined,
                group_properties: undefined,
                person_properties: {
                    $lib: 'web',
                    $lib_version: expect.any(String),
                },
                timezone: expect.any(String),
            })
            expect(instance._send_request.mock.calls[0][0].data).not.toHaveProperty('$device_id')
        })
    })

    describe('minimal flag called events gate persistence', () => {
        const receiveFlags = (response: Record<string, any>) => {
            featureFlags.receivedFeatureFlags({
                featureFlags: { 'test-flag': true },
                featureFlagPayloads: {},
                flags: {
                    'test-flag': {
                        key: 'test-flag',
                        enabled: true,
                        variant: undefined,
                        reason: undefined,
                        metadata: undefined,
                    },
                },
                ...response,
            })
        }

        it('persists the gate from the flags response and never exposes it as an event property', () => {
            receiveFlags({ minimalFlagCalledEvents: true })

            expect(instance.persistence.props['$minimal_flag_called_events']).toBe(true)
            expect(instance.persistence.properties()).not.toHaveProperty('$minimal_flag_called_events')
        })
    })
})

describe('getRemoteConfigPayload', () => {
    let instance: PostHog
    let featureFlags: PostHogFeatureFlags

    beforeEach(() => {
        assignableWindow.POSTHOG_DEBUG = true
        instance = createMockPostHog({
            config: {
                token: 'test-token',
                api_host: 'https://test.com',
            } as PostHogConfig,
            get_distinct_id: () => 'test-distinct-id',
            _send_request: vi.fn(),
            requestRouter: new RequestRouter(createMockPostHog()),
        })

        vi.spyOn(instance.requestRouter, 'endpointFor').mockImplementation((endpoint, path) => `${endpoint}${path}`)
        featureFlags = createFeatureFlags(instance)
    })

    it('should support deprecated evaluation_environments field', () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

        instance.config.evaluation_environments = ['staging', 'backend']

        const callback = vi.fn()
        featureFlags.getRemoteConfigPayload('test-flag', callback)

        expect(warnSpy).toHaveBeenCalledWith(
            expect.any(String),
            expect.stringContaining('evaluation_environments is deprecated')
        )

        expect(instance._send_request).toHaveBeenCalledWith(
            expect.objectContaining({
                method: 'POST',
                url: 'flags/flags/?v=2',
                data: expect.objectContaining({
                    distinct_id: 'test-distinct-id',
                    token: 'test-token',
                    evaluation_contexts: ['staging', 'backend'],
                }),
            })
        )

        warnSpy.mockRestore()
    })

    describe('flags_api_host configuration', () => {
        it('should use flags_api_host when configured', () => {
            const apiConfig = {
                api_host: 'https://app.posthog.com',
                flags_api_host: 'https://example.com/feature-flags',
            }
            const customInstance = createMockPostHog({
                config: {
                    token: 'test-token',
                    ...apiConfig,
                } as PostHogConfig,
                get_distinct_id: () => 'test-distinct-id',
                _send_request: vi.fn(),
                requestRouter: new RequestRouter({ config: apiConfig } as any),
            })

            const customFeatureFlags = createFeatureFlags(customInstance)
            const callback = vi.fn()
            customFeatureFlags.getRemoteConfigPayload('test-flag', callback)

            expect(customInstance._send_request).toHaveBeenCalledWith(
                expect.objectContaining({
                    method: 'POST',
                    url: 'https://example.com/feature-flags/flags/?v=2',
                })
            )
        })

        it('should fall back to api_host when flags_api_host is not configured', () => {
            const customInstance = createMockPostHog({
                config: {
                    token: 'test-token',
                    api_host: 'https://app.posthog.com',
                } as PostHogConfig,
                get_distinct_id: () => 'test-distinct-id',
                _send_request: vi.fn(),
                requestRouter: new RequestRouter({
                    config: {
                        api_host: 'https://app.posthog.com',
                    },
                } as any),
            })

            const customFeatureFlags = createFeatureFlags(customInstance)
            const callback = vi.fn()
            customFeatureFlags.getRemoteConfigPayload('test-flag', callback)

            expect(customInstance._send_request).toHaveBeenCalledWith(
                expect.objectContaining({
                    method: 'POST',
                    url: 'https://us.i.posthog.com/flags/?v=2',
                })
            )
        })
    })
})

describe('updateFlags', () => {
    beforeEach(() => {
        vi.spyOn(window.console, 'warn').mockImplementation(() => {})
    })

    it('reports the same flag value again after identify', async () => {
        const posthog = await createPosthogInstance()
        const capture = vi.spyOn(posthog, 'capture')
        posthog.updateFlags({ 'test-flag': true })

        posthog.getFeatureFlag('test-flag')
        posthog.identify('identified-user')
        posthog.getFeatureFlag('test-flag')

        expect(capture.mock.calls.filter(([event]) => event === '$feature_flag_called')).toHaveLength(2)
    })

    it('should work with advanced_disable_flags enabled', async () => {
        const posthog = await createPosthogInstance(undefined, {
            advanced_disable_flags: true,
        })

        posthog.updateFlags({ 'test-flag': true })

        expect(posthog.isFeatureEnabled('test-flag')).toBe(true)
    })
})

const setUpFlagsEndpoint = async (
    evaluatedAt: () => number | undefined,
    readFlagFromCallback = false,
    config: Partial<PostHogConfig> = {}
): Promise<{ posthog: PostHog; flagsRequests: () => number }> => {
    const posthog = await createPosthogInstance(uuidv7(), { feature_flag_cache_ttl_ms: 1000, ...config })
    if (readFlagFromCallback) {
        posthog.onFeatureFlags(() => {
            posthog.getFeatureFlag('the-flag')
        })
    }
    let flagsRequests = 0
    posthog._send_request = vi.fn(({ url, callback }) => {
        if (String(url).includes('/flags')) {
            flagsRequests++
            const value = evaluatedAt()
            callback?.({
                statusCode: 200,
                json: { featureFlags: { 'the-flag': true }, ...(isNumber(value) ? { evaluatedAt: value } : {}) },
            })
        }
    }) as PostHog['_send_request']
    posthog.featureFlags.reloadFeatureFlags()
    await vi.advanceTimersByTimeAsync(50)
    return { posthog, flagsRequests: () => flagsRequests }
}

describe('stale cache refresh from an onFeatureFlags callback', () => {
    beforeEach(() => {
        vi.spyOn(window.console, 'warn').mockImplementation(() => {})
    })

    const countFlagsRequestsPerLoad = async (
        evaluatedAt: () => number | undefined
    ): Promise<{ firstLoad: number; laterLoad: number }> => {
        const { posthog, flagsRequests } = await setUpFlagsEndpoint(evaluatedAt, true)
        await vi.advanceTimersByTimeAsync(450)
        const firstLoad = flagsRequests()
        vi.setSystemTime(Date.now() + 5000)
        posthog.featureFlags.reloadFeatureFlags()
        await vi.advanceTimersByTimeAsync(500)
        return { firstLoad, laterLoad: flagsRequests() - firstLoad }
    }

    it.each([
        ['the response has no evaluatedAt', () => undefined],
        ['evaluatedAt is older than the TTL', () => Date.now() - 10000],
    ])('does not loop when %s', async (_name, evaluatedAt) => {
        expect(await countFlagsRequestsPerLoad(evaluatedAt)).toEqual({ firstLoad: 1, laterLoad: 1 })
    })

    it('loads once when evaluatedAt is fresh', async () => {
        expect(await countFlagsRequestsPerLoad(() => Date.now())).toEqual({ firstLoad: 1, laterLoad: 1 })
    })

    it('a read outside a callback after a stale load refreshes once', async () => {
        const { flagsRequests, posthog } = await setUpFlagsEndpoint(() => Date.now() - 10000, true)
        await vi.advanceTimersByTimeAsync(450)
        const afterLoad = flagsRequests()
        for (let i = 0; i < 5; i++) {
            posthog.getFeatureFlag('the-flag')
            await vi.advanceTimersByTimeAsync(100)
        }
        expect(flagsRequests() - afterLoad).toBe(1)
    })

    it('does not warn about a reload inside an onFeatureFlags callback', async () => {
        vi.spyOn(window.console, 'log').mockImplementation(() => {})
        await setUpFlagsEndpoint(() => Date.now() - 10000, true, { debug: true })
        await vi.advanceTimersByTimeAsync(450)
        const warnings = vi.mocked(window.console.warn).mock.calls.map((args) => args.join(' '))
        expect(warnings.some((message) => message.includes('inside an onFeatureFlags'))).toBe(false)
    })

    it('refreshes again from a read after a later load leaves the cache fresh', async () => {
        let evaluatedAt: number | undefined = undefined
        const { posthog, flagsRequests } = await setUpFlagsEndpoint(() => evaluatedAt)
        posthog.getFeatureFlag('the-flag')
        await vi.advanceTimersByTimeAsync(50)
        expect(flagsRequests()).toBe(2)

        evaluatedAt = Date.now()
        posthog.featureFlags.reloadFeatureFlags()
        await vi.advanceTimersByTimeAsync(50)
        expect(posthog.getFeatureFlag('the-flag')).toBe(true)
        expect(flagsRequests()).toBe(3)

        vi.setSystemTime(Date.now() + 5000)
        evaluatedAt = Date.now()
        expect(posthog.getFeatureFlag('the-flag')).toBeUndefined()
        await vi.advanceTimersByTimeAsync(50)
        expect(flagsRequests()).toBe(4)
        expect(posthog.getFeatureFlag('the-flag')).toBe(true)
    })
})

describe('stale refresh re-arm after a freshness transition outside a load', () => {
    beforeEach(() => {
        vi.spyOn(window.console, 'warn').mockImplementation(() => {})
    })

    type FlagsEndpoint = { flagsRequests: () => number; setEvaluatedAt: (value: number) => void }

    const answerFlags = (posthog: PostHog, initialEvaluatedAt: number): FlagsEndpoint => {
        let evaluatedAt = initialEvaluatedAt
        let flagsRequests = 0
        posthog._send_request = vi.fn(({ url, callback }) => {
            if (String(url).includes('/flags')) {
                flagsRequests++
                callback?.({ statusCode: 200, json: { featureFlags: { 'the-flag': true }, evaluatedAt } })
            }
        }) as PostHog['_send_request']
        return {
            flagsRequests: () => flagsRequests,
            setEvaluatedAt: (value) => {
                evaluatedAt = value
            },
        }
    }

    const staleTtlConfig = { feature_flag_cache_ttl_ms: 1000, remote_config_refresh_interval_ms: 0 }

    const loadStaleFlagsAndRefreshOnce = async (posthog: PostHog, endpoint: FlagsEndpoint): Promise<void> => {
        posthog.featureFlags.reloadFeatureFlags()
        await vi.advanceTimersByTimeAsync(50)
        expect(posthog.getFeatureFlag('the-flag')).toBeUndefined()
        await vi.advanceTimersByTimeAsync(50)
        expect(endpoint.flagsRequests()).toBe(2)
    }

    const expectOneRefreshAfterExpiry = async (
        posthog: PostHog,
        endpoint: FlagsEndpoint,
        advanceMs: number
    ): Promise<void> => {
        vi.setSystemTime(Date.now() + advanceMs)
        endpoint.setEvaluatedAt(Date.now())
        expect(posthog.getFeatureFlag('the-flag')).toBeUndefined()
        await vi.advanceTimersByTimeAsync(50)
        expect(endpoint.flagsRequests()).toBe(3)
        expect(posthog.getFeatureFlag('the-flag')).toBe(true)
    }

    const setUpTwoTabs = async () => {
        const persistenceName = uuidv7()
        const config = { ...staleTtlConfig, persistence: 'localStorage' as const, persistence_name: persistenceName }
        const tabA = await createPosthogInstance(uuidv7(), config)
        const tabB = await createPosthogInstance(uuidv7(), config)
        const endpointA = answerFlags(tabA, Date.now() - 10000)
        answerFlags(tabB, Date.now())
        const adoptSnapshotFromTabB = async (): Promise<void> => {
            tabB.featureFlags.reloadFeatureFlags()
            await vi.advanceTimersByTimeAsync(50)
            window.dispatchEvent(
                new StorageEvent('storage', { key: 'ph_' + persistenceName, storageArea: window.localStorage })
            )
        }
        return { tabA, endpointA, adoptSnapshotFromTabB }
    }

    it('re-arms after adopting a fresh cross-tab snapshot', async () => {
        const { tabA, endpointA, adoptSnapshotFromTabB } = await setUpTwoTabs()
        await loadStaleFlagsAndRefreshOnce(tabA, endpointA)

        await adoptSnapshotFromTabB()
        expect(tabA.getFeatureFlag('the-flag')).toBe(true)

        await expectOneRefreshAfterExpiry(tabA, endpointA, 5000)
    })

    it('re-arms after adopting a fresh cross-tab snapshot without a read while fresh', async () => {
        const { tabA, endpointA, adoptSnapshotFromTabB } = await setUpTwoTabs()
        await loadStaleFlagsAndRefreshOnce(tabA, endpointA)

        await adoptSnapshotFromTabB()

        await expectOneRefreshAfterExpiry(tabA, endpointA, 5000)
    })

    it('re-arms after set_config raises the TTL and the cache becomes fresh', async () => {
        const posthog = await createPosthogInstance(uuidv7(), staleTtlConfig)
        const endpoint = answerFlags(posthog, Date.now() - 10000)
        await loadStaleFlagsAndRefreshOnce(posthog, endpoint)

        posthog.set_config({ feature_flag_cache_ttl_ms: 20000 })
        expect(posthog.getFeatureFlag('the-flag')).toBe(true)

        await expectOneRefreshAfterExpiry(posthog, endpoint, 15000)
    })

    it('re-arms after set_config raises the TTL without a read while fresh', async () => {
        const posthog = await createPosthogInstance(uuidv7(), staleTtlConfig)
        const endpoint = answerFlags(posthog, Date.now() - 10000)
        await loadStaleFlagsAndRefreshOnce(posthog, endpoint)

        posthog.set_config({ feature_flag_cache_ttl_ms: 20000 })

        await expectOneRefreshAfterExpiry(posthog, endpoint, 15000)
    })

    it('re-arms after a backward clock correction makes the cache fresh', async () => {
        const posthog = await createPosthogInstance(uuidv7(), staleTtlConfig)
        const base = Date.now()
        const endpoint = answerFlags(posthog, base)
        vi.setSystemTime(base + 10000)
        await loadStaleFlagsAndRefreshOnce(posthog, endpoint)

        vi.setSystemTime(base + 200)
        expect(posthog.getFeatureFlag('the-flag')).toBe(true)

        await expectOneRefreshAfterExpiry(posthog, endpoint, 4800)
    })

    it('re-arms after reset even when the reload after the reset fails', async () => {
        const posthog = await createPosthogInstance(uuidv7(), staleTtlConfig)
        const endpoint = answerFlags(posthog, Date.now() - 10000)
        await loadStaleFlagsAndRefreshOnce(posthog, endpoint)

        const answerStaleFlags = posthog._send_request
        posthog._send_request = vi.fn(({ url, callback }) => {
            if (String(url).includes('/flags')) {
                posthog._send_request = answerStaleFlags
                callback?.({ statusCode: 500, json: {} })
            }
        }) as PostHog['_send_request']
        posthog.reset()
        await vi.advanceTimersByTimeAsync(50)
        expect(posthog._send_request).toBe(answerStaleFlags)

        endpoint.setEvaluatedAt(Date.now())
        expect(posthog.getFeatureFlag('the-flag')).toBeUndefined()
        await vi.advanceTimersByTimeAsync(50)
        expect(endpoint.flagsRequests()).toBe(3)
        expect(posthog.getFeatureFlag('the-flag')).toBe(true)
    })
})

describe('replay linked flag flag-called events', () => {
    beforeEach(() => {
        vi.spyOn(window.console, 'warn').mockImplementation(() => {})
        vi.spyOn(window.console, 'error').mockImplementation(() => {})
    })

    const flagCalledEvents = (capture: { mock: { calls: unknown[][] } }): unknown[][] =>
        capture.mock.calls.filter(([event]) => event === '$feature_flag_called')

    const linkTo = (posthog: PostHog, flag: string | { flag: string; variant: string } = 'test-flag') => {
        const matching = new LinkedFlagMatching(posthog)
        matching.onConfig({ linkedFlag: flag } as any, vi.fn())
        return matching
    }

    const triggerGroup = (posthog: PostHog, id: string, flag: string) =>
        new TriggerGroupMatching(
            posthog,
            { id, name: id, sampleRate: 1, conditions: { matchType: 'any', flag } },
            vi.fn()
        )

    const setUp = async () => {
        const posthog = await createPosthogInstance()
        const capture = vi.spyOn(posthog, 'capture')
        return { posthog, capture }
    }

    it('true: one event with response true', async () => {
        const { posthog, capture } = await setUp()
        linkTo(posthog)
        posthog.updateFlags({ 'test-flag': true })

        const events = flagCalledEvents(capture)
        expect(events).toHaveLength(1)
        expect(events[0][1]).toMatchObject({ $feature_flag: 'test-flag', $feature_flag_response: true })
    })

    it('false: one event with response false', async () => {
        const { posthog, capture } = await setUp()
        linkTo(posthog)
        posthog.updateFlags({ 'test-flag': false })

        const events = flagCalledEvents(capture)
        expect(events).toHaveLength(1)
        expect(events[0][1]).toMatchObject({ $feature_flag: 'test-flag', $feature_flag_response: false })
    })

    it('variant: one event with the variant string', async () => {
        const { posthog, capture } = await setUp()
        linkTo(posthog, { flag: 'test-flag', variant: 'control' })
        posthog.updateFlags({ 'test-flag': 'control' })

        const events = flagCalledEvents(capture)
        expect(events).toHaveLength(1)
        expect(events[0][1]).toMatchObject({ $feature_flag: 'test-flag', $feature_flag_response: 'control' })
    })

    it('absent: no event', async () => {
        const { posthog, capture } = await setUp()
        linkTo(posthog)
        posthog.updateFlags({ 'other-flag': true })

        expect(flagCalledEvents(capture)).toHaveLength(0)
    })

    it('failed flag: no event', async () => {
        const { posthog, capture } = await setUp()
        linkTo(posthog)
        posthog.featureFlags.receivedFeatureFlags({
            flags: {
                'test-flag': {
                    key: 'test-flag',
                    enabled: false,
                    failed: true,
                    variant: undefined,
                    reason: undefined,
                    metadata: { id: 1, version: 1, description: undefined, payload: undefined },
                },
            },
            errorsWhileComputingFlags: true,
        } as any)

        expect(flagCalledEvents(capture)).toHaveLength(0)
    })

    it('a stop() from before_send during the immediate flags callback leaves no live reader', async () => {
        let stops = 0
        const ref: { matching?: LinkedFlagMatching } = {}
        const posthog: PostHog = await createPosthogInstance(undefined, {
            before_send: (event: any) => {
                if (event?.event === '$feature_flag_called' && event?.properties?.$feature_flag === 'test-flag') {
                    stops++
                    ref.matching?.stop()
                }
                return event
            },
        } as any)
        posthog.updateFlags({ 'test-flag': true })
        const matching = new LinkedFlagMatching(posthog)
        ref.matching = matching
        const onStarted = vi.fn()
        matching.onConfig({ linkedFlag: 'test-flag' } as any, onStarted)
        const stopsDuringOnConfig = stops
        const getFeatureFlag = vi.spyOn(posthog.featureFlags, 'getFeatureFlag')
        onStarted.mockClear()

        posthog.updateFlags({ 'test-flag': false })
        posthog.updateFlags({ 'test-flag': true })

        expect({
            stopsDuringOnConfig,
            linkedFlagReadsAfterStop: getFeatureFlag.mock.calls.filter(([key]) => key === 'test-flag').length,
            activationsAfterStop: onStarted.mock.calls.length,
        }).toEqual({ stopsDuringOnConfig: 1, linkedFlagReadsAfterStop: 0, activationsAfterStop: 0 })
    })

    it.each(['constructor', 'toString', 'hasOwnProperty'])(
        'a linked flag named %s that is not loaded neither matches nor is reported',
        async (key) => {
            const { posthog, capture } = await setUp()
            const onStarted = vi.fn()
            new LinkedFlagMatching(posthog).onConfig({ linkedFlag: key } as any, onStarted)
            const getFeatureFlag = vi.spyOn(posthog.featureFlags, 'getFeatureFlag')

            posthog.updateFlags({ 'other-flag': true })

            expect(onStarted).not.toHaveBeenCalled()
            expect(getFeatureFlag).not.toHaveBeenCalledWith(key)
            expect(flagCalledEvents(capture)).toHaveLength(0)
        }
    )

    it('a flags load while opted out is not sent at opt-in; the next load after opt-in is', async () => {
        const { posthog, capture } = await setUp()
        linkTo(posthog)
        posthog.updateFlags({ 'test-flag': true })
        posthog.opt_out_capturing()
        posthog.updateFlags({ 'test-flag': false })
        capture.mockClear()

        posthog.opt_in_capturing({ captureEventName: false })
        expect(flagCalledEvents(capture)).toHaveLength(0)

        posthog.updateFlags({ 'test-flag': false })
        const events = flagCalledEvents(capture)
        expect(events).toHaveLength(1)
        expect(events[0][1]).toMatchObject({ $feature_flag: 'test-flag', $feature_flag_response: false })
    })

    it('reload with the same value sends one event in total', async () => {
        const { posthog, capture } = await setUp()
        linkTo(posthog)
        posthog.updateFlags({ 'test-flag': true })
        posthog.updateFlags({ 'test-flag': true })

        expect(flagCalledEvents(capture)).toHaveLength(1)
    })

    it('V2 three groups, same flag: one event', async () => {
        const { posthog, capture } = await setUp()
        const groups = ['a', 'b', 'c'].map((id) => triggerGroup(posthog, id, 'test-flag'))
        posthog.updateFlags({ 'test-flag': true })

        expect(flagCalledEvents(capture)).toHaveLength(1)
        groups.forEach((group) => group.stop())
    })

    it('V2 groups on two flags: two events', async () => {
        const { posthog, capture } = await setUp()
        const groups = [triggerGroup(posthog, 'a', 'flag-a'), triggerGroup(posthog, 'b', 'flag-b')]
        posthog.updateFlags({ 'flag-a': true, 'flag-b': true })

        const events = flagCalledEvents(capture)
        expect(events).toHaveLength(2)
        expect(events.map(([, properties]) => (properties as any).$feature_flag).sort()).toEqual(['flag-a', 'flag-b'])
        groups.forEach((group) => group.stop())
    })

    it('sends through the ordinary read path', async () => {
        const { posthog, capture } = await setUp()
        linkTo(posthog)
        posthog.updateFlags({ 'test-flag': true })

        const events = flagCalledEvents(capture)
        expect(events).toHaveLength(1)
        expect(events[0][1]).toHaveProperty('$feature_flag', 'test-flag')
        expect(events[0][1]).toHaveProperty('$feature_flag_response', true)

        posthog.getFeatureFlag('test-flag')
        expect(flagCalledEvents(capture)).toHaveLength(1)
    })

    it('consent off then on: sends once after opt in', async () => {
        const sent: string[] = []
        const posthog = await createPosthogInstance(undefined, {
            opt_out_capturing_by_default: true,
            before_send: (event) => {
                if (event) {
                    sent.push(event.event)
                }
                return event
            },
        })
        linkTo(posthog)
        posthog.updateFlags({ 'test-flag': true })
        expect(sent).not.toContain('$feature_flag_called')

        posthog.opt_in_capturing({ captureEventName: false })
        posthog.updateFlags({ 'test-flag': true })

        expect(sent.filter((event) => event === '$feature_flag_called')).toHaveLength(1)
    })

    it('identity change resends', async () => {
        const { posthog, capture } = await setUp()
        linkTo(posthog)
        posthog.updateFlags({ 'test-flag': true })
        posthog.identify('identified-user')
        posthog.updateFlags({ 'test-flag': true })

        expect(flagCalledEvents(capture)).toHaveLength(2)
    })

    it('real-core regression check: a stale cache does not reload flags in a loop, because the core blocks refreshes from flag callbacks', async () => {
        const { posthog, flagsRequests } = await setUpFlagsEndpoint(() => undefined)
        linkTo(posthog, 'the-flag')
        vi.setSystemTime(Date.now() + 5000)
        const before = flagsRequests()
        posthog.featureFlags.reloadFeatureFlags()
        await vi.advanceTimersByTimeAsync(500)

        expect(flagsRequests() - before).toBeLessThanOrEqual(2)
    })

    const simulateCoreWithoutStaleLoopFix = (posthog: PostHog): void => {
        const featureFlags = posthog.featureFlags as any
        const fire = featureFlags._fireFeatureFlagsCallbacks.bind(featureFlags)
        featureFlags._fireFeatureFlagsCallbacks = (errorsLoading?: boolean) => {
            if (!errorsLoading) {
                featureFlags._staleCacheRefreshTriggered = false
            }
            fire(errorsLoading)
        }
        Object.defineProperty(featureFlags, '_firingFeatureFlagsCallbacks', { get: () => false, set: () => {} })
    }

    const countFlagsRequestsOnStaleOldCore = async (
        subscribe: (posthog: PostHog) => void,
        evaluatedAt: () => number | undefined = () => undefined
    ): Promise<{ requests: number; flagCalled: number }> => {
        const { posthog, flagsRequests } = await setUpFlagsEndpoint(evaluatedAt)
        simulateCoreWithoutStaleLoopFix(posthog)
        const capture = vi.spyOn(posthog, 'capture')
        subscribe(posthog)
        vi.setSystemTime(Date.now() + 5000)
        const before = flagsRequests()
        posthog.featureFlags.reloadFeatureFlags()
        await vi.advanceTimersByTimeAsync(500)
        return { requests: flagsRequests() - before, flagCalled: flagCalledEvents(capture).length }
    }

    it('a core without the stale loop fix loops for a flag read in a flags callback', async () => {
        const { requests } = await countFlagsRequestsOnStaleOldCore((posthog) =>
            posthog.onFeatureFlags(() => {
                posthog.getFeatureFlag('the-flag')
            })
        )
        expect(requests).toBeGreaterThan(10)
    })

    it.each([
        ['no evaluatedAt', () => undefined],
        ['evaluatedAt older than the TTL', () => Date.now() - 5000],
    ])(
        'skips the read on a stale cache (%s), so a core without the stale loop fix does not loop',
        async (_, evaluatedAt) => {
            const result = await countFlagsRequestsOnStaleOldCore((posthog) => linkTo(posthog, 'the-flag'), evaluatedAt)
            expect(result.requests).toBeLessThanOrEqual(2)
            expect(result.flagCalled).toBe(0)
        }
    )

    it('reports on a fresh cache when a TTL is set', async () => {
        const { posthog } = await setUpFlagsEndpoint(() => Date.now())
        const capture = vi.spyOn(posthog, 'capture')
        linkTo(posthog, 'the-flag')

        const events = flagCalledEvents(capture)
        expect(events).toHaveLength(1)
        expect(events[0][1]).toMatchObject({ $feature_flag: 'the-flag', $feature_flag_response: true })
    })

    it('reports when no TTL is set and the response has no evaluatedAt', async () => {
        const { posthog, capture } = await setUp()
        posthog.featureFlags.receivedFeatureFlags({ featureFlags: { 'the-flag': true } } as any)
        linkTo(posthog, 'the-flag')

        expect(flagCalledEvents(capture)).toHaveLength(1)
    })

    it('a throw while reporting does not stop later flags callbacks', async () => {
        const { posthog, capture } = await setUp()
        posthog.featureFlags.receivedFeatureFlags({ featureFlags: { 'the-flag': true } } as any)
        linkTo(posthog, 'the-flag')
        const later = vi.fn()
        posthog.onFeatureFlags(later)
        later.mockClear()
        capture.mockImplementation(() => {
            throw new Error('capture failed')
        })

        expect(() =>
            posthog.featureFlags.receivedFeatureFlags({ featureFlags: { 'the-flag': 'v2' } } as any)
        ).not.toThrow()
        expect(flagCalledEvents(capture)).toHaveLength(2)
        expect(later).toHaveBeenCalledTimes(1)
    })

    it('sends one flag-called event and one experiment exposure for an experiment split', async () => {
        const { posthog, capture } = await setUp()
        const body = {
            flags: {
                'pricing-page': {
                    key: 'pricing-page',
                    value: 'annual',
                    reason: { code: 'experiment_split', condition_index: 0, description: 'Matched rule 1' },
                    metadata: {
                        id: 77,
                        version: 3,
                        config_version: 2,
                        description: null,
                        payload: null,
                        has_experiment: true,
                        rule_type: 'experiment',
                        rule_id: '7f3c2a10-8d4e-4b6a-9c21-5e0f1a2b3c4d',
                        variant_key: 'annual-first',
                    },
                },
            },
            errorsWhileComputingFlags: false,
            requestId: 'request-id',
            evaluatedAt: 1_800_000_000_000,
        }
        posthog._send_request = vi.fn(({ url, callback }) => {
            if (String(url).includes('/flags')) {
                callback?.({ statusCode: 200, json: body })
            }
        }) as PostHog['_send_request']
        linkTo(posthog, 'pricing-page')
        posthog.featureFlags.reloadFeatureFlags()
        await vi.advanceTimersByTimeAsync(50)

        const names = capture.mock.calls.map(([event]) => event)
        expect(names.filter((name) => name === '$feature_flag_called')).toHaveLength(1)
        expect(names.filter((name) => name === '$experiment_exposure')).toHaveLength(1)
    })
})

describe('minimal $feature_flag_called events', () => {
    beforeEach(() => {
        // Events are dropped via before_send (expected warn) and bootstrap flags go through
        // the legacy-shape path (expected upgrade warn).
        vi.spyOn(window.console, 'warn').mockImplementation(() => {})
        vi.spyOn(window.console, 'error').mockImplementation(() => {})
    })

    const gatedFlagsResponse = (options: { minimalFlagCalledEvents?: boolean; hasExperiment?: boolean } = {}) => ({
        flags: {
            'test-flag': {
                key: 'test-flag',
                enabled: true,
                variant: undefined,
                reason: undefined,
                metadata: {
                    id: 42,
                    version: 3,
                    description: undefined,
                    payload: undefined,
                    ...(isUndefined(options.hasExperiment) ? {} : { has_experiment: options.hasExperiment }),
                },
            },
        },
        requestId: 'minimal-request-id',
        evaluatedAt: 1700000000000,
        ...(isUndefined(options.minimalFlagCalledEvents)
            ? {}
            : { minimalFlagCalledEvents: options.minimalFlagCalledEvents }),
    })

    const createInstanceWithCapturedEvents = async (config: Record<string, any> = {}, token?: string) => {
        const events: any[] = []
        const posthog = await createPosthogInstance(token, {
            advanced_disable_feature_flags: true,
            before_send: (event) => {
                events.push(event)
                return null
            },
            ...config,
        })
        return { posthog, events }
    }

    const findFlagCalledEvent = (events: any[]) => events.find((e) => e.event === '$feature_flag_called')

    const sessionDeviceProperties = [
        '$browser',
        '$browser_version',
        '$os',
        '$os_version',
        '$device_type',
        '$viewport_width',
        '$viewport_height',
    ]

    it('sends exactly the allowlisted properties when gated and the flag has no experiment', async () => {
        const { posthog, events } = await createInstanceWithCapturedEvents({}, 'minimal-flag-snapshot-token')
        // Super properties must be structurally excluded from the minimal event
        posthog.register({ super_prop: 'super_value' })
        // $groups must survive minimization — it feeds ingestion dedup and group-flag routing
        posthog.group('organization', 'org-1')
        posthog.featureFlags.receivedFeatureFlags(
            gatedFlagsResponse({ minimalFlagCalledEvents: true, hasExperiment: false })
        )

        expect(posthog.getFeatureFlag('test-flag')).toBe(true)

        const event = findFlagCalledEvent(events)
        expect(event).toBeDefined()
        expect(Object.keys(event.properties).sort()).toEqual(
            [
                // transport-level keys the browser SDK carries inside properties
                'token',
                'distinct_id',
                // the strict allowlist
                '$feature_flag',
                '$feature_flag_response',
                '$feature_flag_has_experiment',
                '$feature_flag_id',
                '$feature_flag_version',
                '$feature_flag_request_id',
                '$feature_flag_evaluated_at',
                '$groups',
                '$current_url',
                // session-level attribution props survive minimization so a flag-called
                // event firing first doesn't null out the session's UTM/channel
                '$referring_domain',
                // session-level device context survives minimization. A flag-called event
                // that starts a session must not blank the session's initial browser, OS and device.
                ...sessionDeviceProperties,
                '$session_id',
                '$window_id',
                '$lib',
                '$lib_version',
                '$device_id',
                '$process_person_profile',
                // inputs cookieless ingestion hashes, kept whether or not cookieless mode is on
                '$raw_user_agent',
                '$host',
                '$timezone',
            ].sort()
        )
        expect(event.properties).toMatchObject({
            $feature_flag: 'test-flag',
            $feature_flag_response: true,
            $feature_flag_has_experiment: false,
            $feature_flag_id: 42,
            $feature_flag_version: 3,
            $feature_flag_request_id: 'minimal-request-id',
            $feature_flag_evaluated_at: 1700000000000,
            $groups: { organization: 'org-1' },
        })
        expect(event.$set_once).toBeUndefined()
        expect(
            normalizeCaptureResult(event, [
                'distinct_id',
                '$device_id',
                '$session_id',
                '$window_id',
                '$lib_version',
                '$raw_user_agent',
                '$timezone',
            ])
        ).toMatchSnapshot()
    })

    it('keeps every canonical session-attribution campaign param without widening the minimal event', async () => {
        const { posthog, events } = await createInstanceWithCapturedEvents()
        const campaignProperties = Object.fromEntries(CAMPAIGN_PARAMS.map((key) => [key, `value-for-${key}`]))

        // Keep the shared minimal-event set exhaustively synchronized with the canonical
        // browser campaign set without copying that list into this test.
        expect(MINIMAL_FLAG_CALLED_EVENT_CAMPAIGN_PROPERTIES).toEqual(CAMPAIGN_PARAMS)

        posthog.register({
            ...campaignProperties,
            $referring_domain: 'referring.example',
            $referrer: 'https://referring.example/path?private=value',
            unrelated_superproperty: 'must-be-stripped',
        })
        posthog.featureFlags.receivedFeatureFlags(
            gatedFlagsResponse({ minimalFlagCalledEvents: true, hasExperiment: false })
        )

        expect(posthog.getFeatureFlag('test-flag')).toBe(true)

        const event = findFlagCalledEvent(events)
        expect(event).toBeDefined()
        expect(event.properties).toMatchObject({
            ...campaignProperties,
            $referring_domain: 'referring.example',
        })
        expect(event.properties).not.toHaveProperty('$referrer')
        expect(event.properties).not.toHaveProperty('unrelated_superproperty')
    })

    it('keeps the device and browser properties the sessions table reads from the first event of a session', async () => {
        const { posthog, events } = await createInstanceWithCapturedEvents()
        posthog.featureFlags.receivedFeatureFlags(
            gatedFlagsResponse({ minimalFlagCalledEvents: true, hasExperiment: false })
        )

        posthog.capture('full event')
        expect(posthog.getFeatureFlag('test-flag')).toBe(true)

        const fullEvent = events.find((e) => e.event === 'full event')
        const flagCalled = findFlagCalledEvent(events)
        for (const key of sessionDeviceProperties) {
            expect(fullEvent.properties[key]).toBeTruthy()
            expect(flagCalled.properties[key]).toEqual(fullEvent.properties[key])
        }
    })

    it('strips the timestamp-override props when captured with an explicit timestamp', async () => {
        const { posthog, events } = await createInstanceWithCapturedEvents()
        posthog.featureFlags.receivedFeatureFlags(
            gatedFlagsResponse({ minimalFlagCalledEvents: true, hasExperiment: false })
        )

        const overrideTimestamp = new Date(Date.now() - 1000)
        posthog.capture(
            '$feature_flag_called',
            { $feature_flag: 'test-flag', $feature_flag_response: true, $feature_flag_has_experiment: false },
            { timestamp: overrideTimestamp }
        )

        const event = findFlagCalledEvent(events)
        expect(event).toBeDefined()
        expect(event.properties).not.toHaveProperty('$event_time_override_provided')
        expect(event.properties).not.toHaveProperty('$event_time_override_system_time')
        expect(Object.keys(event.properties).sort()).toEqual(
            [
                'token',
                'distinct_id',
                '$feature_flag',
                '$feature_flag_response',
                '$feature_flag_has_experiment',
                '$feature_flag_request_id',
                '$current_url',
                '$referring_domain',
                ...sessionDeviceProperties,
                '$session_id',
                '$window_id',
                '$lib',
                '$lib_version',
                '$device_id',
                '$process_person_profile',
                '$raw_user_agent',
                '$host',
                '$timezone',
            ].sort()
        )
        // The transport-level timestamp itself is untouched by minimization
        expect(event.timestamp).toEqual(overrideTimestamp)
    })

    it.each([
        ['always', { cookieless_mode: 'always' }, () => {}],
        [
            'on_reject after opt-out',
            { cookieless_mode: 'on_reject' },
            (posthog: PostHog) => posthog.opt_out_capturing(),
        ],
    ])(
        'keeps the properties cookieless ingestion hashes in cookieless mode %s',
        async (_, config, enterCookielessMode) => {
            const { posthog, events } = await createInstanceWithCapturedEvents(config)
            enterCookielessMode(posthog)
            posthog.register({ $cookieless_extra: 'extra-hash-input', super_prop: 'super_value' })
            posthog.featureFlags.receivedFeatureFlags(
                gatedFlagsResponse({ minimalFlagCalledEvents: true, hasExperiment: false })
            )

            expect(posthog.getFeatureFlag('test-flag')).toBe(true)

            const event = findFlagCalledEvent(events)
            expect(event).toBeDefined()
            expect(Object.keys(event.properties).sort()).toEqual(
                [
                    'token',
                    'distinct_id',
                    '$cookieless_mode',
                    '$raw_user_agent',
                    '$host',
                    '$timezone',
                    '$cookieless_extra',
                    '$feature_flag',
                    '$feature_flag_response',
                    '$feature_flag_has_experiment',
                    '$feature_flag_id',
                    '$feature_flag_version',
                    '$feature_flag_request_id',
                    '$feature_flag_evaluated_at',
                    '$current_url',
                    '$referring_domain',
                    ...sessionDeviceProperties,
                    '$lib',
                    '$lib_version',
                    '$device_id',
                    '$process_person_profile',
                ].sort()
            )
            expect(event.properties).toMatchObject({
                $cookieless_mode: true,
                $raw_user_agent: expect.stringMatching(/\S/),
                $host: expect.stringMatching(/\S/),
                $timezone: expect.stringMatching(/\S/),
                $cookieless_extra: 'extra-hash-input',
            })
        }
    )

    it('keeps the cookieless hash properties outside cookieless mode', async () => {
        const { posthog, events } = await createInstanceWithCapturedEvents()
        posthog.register({ $cookieless_extra: 'extra-hash-input' })
        posthog.featureFlags.receivedFeatureFlags(
            gatedFlagsResponse({ minimalFlagCalledEvents: true, hasExperiment: false })
        )

        expect(posthog.getFeatureFlag('test-flag')).toBe(true)

        const event = findFlagCalledEvent(events)
        expect(event).toBeDefined()
        expect(event.properties).not.toHaveProperty('$cookieless_mode')
        expect(event.properties).toMatchObject({
            $raw_user_agent: expect.stringMatching(/\S/),
            $host: expect.stringMatching(/\S/),
            $timezone: expect.stringMatching(/\S/),
            $cookieless_extra: 'extra-hash-input',
        })
    })

    it('sends the full event when gated but the flag has an experiment', async () => {
        const { posthog, events } = await createInstanceWithCapturedEvents({}, 'full-flag-snapshot-token')
        posthog.register({ super_prop: 'super_value' })
        posthog.featureFlags.receivedFeatureFlags(
            gatedFlagsResponse({ minimalFlagCalledEvents: true, hasExperiment: true })
        )

        posthog.getFeatureFlag('test-flag')

        const event = findFlagCalledEvent(events)
        expect(event.properties).toMatchObject({
            $feature_flag_has_experiment: true,
            super_prop: 'super_value',
            '$feature/test-flag': true,
            $active_feature_flags: ['test-flag'],
            $used_bootstrap_value: expect.any(Boolean),
        })
        expect(normalizeCaptureResult(event)).toMatchSnapshot()
    })

    it.each([
        ['the gate field is absent', gatedFlagsResponse({ hasExperiment: false })],
        ['the gate field is false', gatedFlagsResponse({ minimalFlagCalledEvents: false, hasExperiment: false })],
        ['has_experiment is absent', gatedFlagsResponse({ minimalFlagCalledEvents: true })],
    ])('sends the full event when %s', async (_, response) => {
        const { posthog, events } = await createInstanceWithCapturedEvents()
        posthog.register({ super_prop: 'super_value' })
        posthog.featureFlags.receivedFeatureFlags(response)

        posthog.getFeatureFlag('test-flag')

        const event = findFlagCalledEvent(events)
        expect(event.properties).toMatchObject({
            super_prop: 'super_value',
            '$feature/test-flag': true,
        })
    })

    it('sends the full event for bootstrap-only flags (no gate until a real flags response)', async () => {
        const { posthog, events } = await createInstanceWithCapturedEvents({
            bootstrap: { featureFlags: { 'test-flag': true } },
        })

        posthog.getFeatureFlag('test-flag')

        const event = findFlagCalledEvent(events)
        expect(event.properties).toMatchObject({
            $feature_flag: 'test-flag',
            $used_bootstrap_value: true,
            '$feature/test-flag': true,
        })
    })

    it('keeps sending minimal events after a reload backed by the same persistence', async () => {
        const persistenceName = `reload-test-${uuidv7()}`
        const { posthog: firstInstance } = await createInstanceWithCapturedEvents({
            persistence: 'localStorage',
            persistence_name: persistenceName,
        })
        // First page load receives the gated flags but never evaluates them.
        firstInstance.featureFlags.receivedFeatureFlags(
            gatedFlagsResponse({ minimalFlagCalledEvents: true, hasExperiment: false })
        )

        // Simulated reload: fresh instance backed by the same persisted state, no flags response.
        const events: any[] = []
        const reloadedInstance = await createPosthogInstance(undefined, {
            persistence: 'localStorage',
            persistence_name: persistenceName,
            advanced_disable_feature_flags: true,
            before_send: (event) => {
                events.push(event)
                return null
            },
        })

        expect(reloadedInstance.getFeatureFlag('test-flag')).toBe(true)

        const event = findFlagCalledEvent(events)
        expect(event).toBeDefined()
        expect(event.properties.$feature_flag_has_experiment).toBe(false)
        expect(event.properties).not.toHaveProperty('$feature/test-flag')
        expect(event.properties).not.toHaveProperty('$active_feature_flags')
        expect(event.properties).not.toHaveProperty('$used_bootstrap_value')
        expect(event.properties).not.toHaveProperty('$browser_language')
        expect(event.properties).not.toHaveProperty('$pathname')
    })
})
