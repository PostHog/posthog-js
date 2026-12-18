import '../entrypoints/webmcp'
import path from 'path'
import { typeContractDiagnostics } from './helpers/type-contract'
import { PostHog } from '../posthog-core'
import { PostHogConfig, RemoteConfig, RemoteConfigResult } from '../types'
import {
    AllExtensions,
    AnalyticsExtensions,
    ErrorTrackingExtensions,
    ExperimentsExtensions,
    FeatureFlagsExtensions,
    LogsExtensions,
    SurveysExtensions,
    WebMCPExtensions,
} from '../extensions/extension-bundles'
import { BrowserAutocapture } from '../browser-autocapture'
import { PostHogFeatureFlags } from '../posthog-featureflags'
import { FeatureFlagsExtension } from '../extension-tokens'
import { FeatureFlagsCommonExtension } from '@posthog/browser-common/extension-tokens'
import { SessionRecording } from '../extensions/replay/session-recording'
import { createPosthogInstance } from './helpers/posthog-instance'
import { warnIfConfiguredExtensionsMissing } from '../slim-extension-warnings'
import { uuidv7 } from '@posthog/browser-common/utils/uuidv7'
import { assignableWindow } from '../utils/globals'
import { logger } from '@posthog/browser-common/utils/logger'

describe('extensionClasses enrollment', () => {
    let savedDefaults: PostHogConfig['extensionClasses']

    beforeEach(() => {
        savedDefaults = PostHog.__defaultExtensionClasses
        console.error = vi.fn()
    })

    afterEach(() => {
        PostHog.__defaultExtensionClasses = savedDefaults
    })

    it('initializes only extensions provided via extensionClasses', async () => {
        PostHog.__defaultExtensionClasses = {}

        const posthog = await createPosthogInstance(undefined, {
            __preview_deferred_init_extensions: false,
            extensionClasses: { autocapture: BrowserAutocapture, sessionRecording: SessionRecording },
            capture_pageview: false,
        })

        expect(posthog.autocapture).toBeDefined()
        expect(posthog.sessionRecording).toBeDefined()

        expect(posthog.heatmaps).toBeUndefined()
        expect(posthog.exceptionObserver).toBeUndefined()
        expect(posthog.deadClicksAutocapture).toBeUndefined()
        expect(posthog.webVitalsAutocapture).toBeUndefined()
        expect(posthog.productTours).toBeUndefined()
        expect(posthog.siteApps).toBeUndefined()
        expect(posthog.surveys).toBeUndefined()
        expect(posthog.toolbar).toBeUndefined()
        expect(posthog.exceptions).toBeUndefined()
        expect(posthog.conversations).toBeUndefined()
        expect(posthog.logs).toBeUndefined()
        expect(posthog.experiments).toBeUndefined()
    })

    it('initializes no extensions when none are provided and no defaults exist', async () => {
        PostHog.__defaultExtensionClasses = {}

        const posthog = await createPosthogInstance(undefined, {
            __preview_deferred_init_extensions: false,
            capture_pageview: false,
        })

        expect(posthog.autocapture).toBeUndefined()
        expect(posthog.sessionRecording).toBeUndefined()
        expect(posthog.heatmaps).toBeUndefined()
        expect(posthog.exceptionObserver).toBeUndefined()
        expect(posthog.deadClicksAutocapture).toBeUndefined()
        expect(posthog.webVitalsAutocapture).toBeUndefined()
        expect(posthog.productTours).toBeUndefined()
        expect(posthog.siteApps).toBeUndefined()
        expect(posthog.surveys).toBeUndefined()
        expect(posthog.toolbar).toBeUndefined()
        expect(posthog.exceptions).toBeUndefined()
        expect(posthog.conversations).toBeUndefined()
        expect(posthog.logs).toBeUndefined()
        expect(posthog.experiments).toBeUndefined()
    })

    it('extensionClasses overrides __defaultExtensionClasses', async () => {
        PostHog.__defaultExtensionClasses = AllExtensions
        let constructorArgument: PostHog | undefined

        class MockAutocapture {
            constructor(instance: PostHog) {
                constructorArgument = instance
            }

            initialize(): void {}
        }

        const posthog = await createPosthogInstance(undefined, {
            __preview_deferred_init_extensions: false,
            extensionClasses: { autocapture: MockAutocapture as any },
            capture_pageview: false,
        })

        expect(posthog.autocapture).toBeInstanceOf(MockAutocapture)
        expect(constructorArgument).toBe(posthog)
    })

    it('supports deprecated __extensionClasses and logs a deprecation warning in debug mode', async () => {
        PostHog.__defaultExtensionClasses = {}
        console.log = vi.fn()
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

        try {
            const posthog = await createPosthogInstance(undefined, {
                __preview_deferred_init_extensions: false,
                __extensionClasses: { autocapture: BrowserAutocapture },
                capture_pageview: false,
                debug: true,
            })

            expect(posthog.autocapture).toBeDefined()
            expect(posthog.config.extensionClasses).toEqual({ autocapture: BrowserAutocapture })
            expect(
                warnSpy.mock.calls.filter((args: unknown[]) =>
                    String(args[1]).includes('`__extensionClasses` is deprecated. Use `extensionClasses` instead.')
                )
            ).toHaveLength(1)
        } finally {
            warnSpy.mockRestore()
        }
    })

    it('does not log a deprecation warning when extensionClasses is used', async () => {
        PostHog.__defaultExtensionClasses = {}
        console.log = vi.fn()
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

        try {
            const posthog = await createPosthogInstance(undefined, {
                __preview_deferred_init_extensions: false,
                extensionClasses: { autocapture: BrowserAutocapture },
                capture_pageview: false,
                debug: true,
            })

            expect(posthog.autocapture).toBeDefined()
            expect(
                warnSpy.mock.calls.filter((args: unknown[]) => String(args[1]).includes('__extensionClasses'))
            ).toHaveLength(0)
        } finally {
            warnSpy.mockRestore()
        }
    })

    it('prefers extensionClasses over deprecated __extensionClasses when both are provided', async () => {
        PostHog.__defaultExtensionClasses = {}

        const posthog = await createPosthogInstance(undefined, {
            __preview_deferred_init_extensions: false,
            extensionClasses: { autocapture: BrowserAutocapture },
            __extensionClasses: { sessionRecording: SessionRecording },
            capture_pageview: false,
        })

        expect(posthog.autocapture).toBeDefined()
        expect(posthog.sessionRecording).toBeUndefined()
    })

    it('initializes with an exceptions class that cannot load saved suppression rules', async () => {
        PostHog.__defaultExtensionClasses = {}
        // e.g. a custom class, or one from another version of the SDK
        class MockExceptions {
            constructor(_instance: PostHog) {}
        }

        const posthog = await createPosthogInstance(undefined, {
            extensionClasses: { exceptions: MockExceptions as any },
            capture_pageview: false,
        })

        expect(posthog.exceptions).toBeInstanceOf(MockExceptions)
    })

    it('preserves the PostHog lifecycle contract for custom feature flags classes', async () => {
        PostHog.__defaultExtensionClasses = {}
        const posthog = new PostHog()
        const initialize = vi.fn()
        const destroy = vi.fn()
        let constructorArgument: PostHog | undefined

        class LegacyFeatureFlags {
            constructor(instance: PostHog) {
                constructorArgument = instance
            }

            initialize(): void {
                initialize()
            }

            destroy(): void {
                destroy()
            }
        }

        posthog.config.extensionClasses = { featureFlags: LegacyFeatureFlags as any }
        posthog['_enrollFeatureFlags']()
        posthog.__loaded = true
        await posthog.shutdown()

        expect(constructorArgument).toBe(posthog)
        expect(initialize).toHaveBeenCalledTimes(1)
        expect(destroy).toHaveBeenCalledTimes(1)
    })

    it('falls back to posthog.config.__extensionClasses when assigned directly', async () => {
        PostHog.__defaultExtensionClasses = {}
        const posthog = new PostHog()
        const initialize = vi.fn()

        class LegacyFeatureFlags {
            initialize(): void {
                initialize()
            }
        }

        posthog.config.__extensionClasses = { featureFlags: LegacyFeatureFlags as any }
        posthog['_enrollFeatureFlags']()

        expect(posthog.featureFlags).toBeInstanceOf(LegacyFeatureFlags)
        expect(initialize).toHaveBeenCalledTimes(1)
    })

    it('preserves the PostHog constructor and initialize contract for custom surveys classes', async () => {
        PostHog.__defaultExtensionClasses = {}
        const initialize = vi.fn()
        const setup = vi.fn()
        let constructorArgument: PostHog | undefined

        class LegacySurveys {
            constructor(instance: PostHog) {
                constructorArgument = instance
            }

            setup(): void {
                setup()
            }

            initialize(): void {
                initialize()
            }
        }

        const posthog = await createPosthogInstance(undefined, {
            __preview_deferred_init_extensions: false,
            extensionClasses: { surveys: LegacySurveys as any },
            capture_pageview: false,
        })

        expect(constructorArgument).toBe(posthog)
        expect(initialize).toHaveBeenCalledTimes(1)
        expect(setup).not.toHaveBeenCalled()
    })

    it('enrolls shared surveys exactly once through the shared lifecycle', async () => {
        PostHog.__defaultExtensionClasses = {}
        const setup = vi.fn()
        const initialize = vi.fn()
        let constructorArgument: PostHog | undefined

        class SharedSurveys {
            readonly name = 'surveys'

            constructor(instance: PostHog) {
                constructorArgument = instance
            }

            setup(): void {
                setup()
            }

            initialize(): void {
                initialize()
            }
        }

        const posthog = await createPosthogInstance(undefined, {
            __preview_deferred_init_extensions: false,
            extensionClasses: { surveys: SharedSurveys as any },
            capture_pageview: false,
        })

        expect(constructorArgument).toBe(posthog)
        expect(setup).toHaveBeenCalledTimes(1)
        expect(initialize).not.toHaveBeenCalled()
    })

    it('keeps surveys bundled with feature flags for targeting', () => {
        expect(SurveysExtensions).toEqual(
            expect.objectContaining({ surveys: expect.any(Function), featureFlags: PostHogFeatureFlags })
        )
    })

    it.each([
        ['only the WebMCP bundle', WebMCPExtensions, false],
        ['the WebMCP and error tracking bundles', { ...WebMCPExtensions, ...ErrorTrackingExtensions }, true],
    ])('captures failed WebMCP calls with %s', async (_, extensionClasses, capturesException) => {
        PostHog.__defaultExtensionClasses = {}
        const registerTool = vi.fn()
        let posthog: PostHog | undefined

        Object.defineProperty(document, 'modelContext', {
            configurable: true,
            value: { registerTool },
        })

        try {
            posthog = await createPosthogInstance(undefined, {
                __preview_deferred_init_extensions: false,
                extensionClasses: extensionClasses,
                capture_webmcp: true,
                capture_exceptions: true,
                capture_pageview: false,
            })
            const capture = vi.spyOn(posthog, 'capture')
            const errorResult = { isError: true, content: [{ type: 'text', text: 'tool failed' }] }

            ;(document as any).modelContext.registerTool({
                name: 'failing_tool',
                execute: () => errorResult,
            })
            const registeredTool = registerTool.mock.calls[0][0]

            expect(registeredTool.execute()).toBe(errorResult)
            expect(capture).toHaveBeenCalledWith(
                '$mcp_tool_call',
                expect.objectContaining({ $mcp_tool_name: 'failing_tool', $mcp_is_error: true }),
                expect.any(Object)
            )
            expect(capture.mock.calls.some(([event]) => event === '$exception')).toBe(capturesException)
        } finally {
            await posthog?.shutdown()
            Reflect.deleteProperty(document, 'modelContext')
        }
    })

    it('preserves the PostHog constructor and initialize contract for custom logs classes', async () => {
        PostHog.__defaultExtensionClasses = {}
        const initialize = vi.fn()
        const setup = vi.fn()
        let constructorArgument: PostHog | undefined

        class LegacyLogs {
            constructor(instance: PostHog) {
                constructorArgument = instance
            }

            setup(): void {
                setup()
            }

            initialize(): void {
                initialize()
            }
        }

        const posthog = await createPosthogInstance(undefined, {
            __preview_deferred_init_extensions: false,
            extensionClasses: { logs: LegacyLogs as any },
            capture_pageview: false,
        })

        expect(constructorArgument).toBe(posthog)
        expect(initialize).toHaveBeenCalledTimes(1)
        expect(setup).not.toHaveBeenCalled()
    })

    it('enrolls shared logs exactly once through the shared lifecycle', async () => {
        PostHog.__defaultExtensionClasses = {}
        const setup = vi.fn()
        const initialize = vi.fn()
        let constructorArgument: PostHog | undefined

        class SharedLogs {
            readonly name = 'logs'

            constructor(instance: PostHog) {
                constructorArgument = instance
            }

            setup(): void {
                setup()
            }

            initialize(): void {
                initialize()
            }
        }

        const posthog = await createPosthogInstance(undefined, {
            __preview_deferred_init_extensions: false,
            extensionClasses: { logs: SharedLogs as any },
            capture_pageview: false,
        })

        expect(constructorArgument).toBe(posthog)
        expect(setup).toHaveBeenCalledTimes(1)
        expect(initialize).not.toHaveBeenCalled()
    })

    it('logs cleanup errors when shared extension enrollment fails', async () => {
        const posthog = new PostHog()
        const disposeError = new Error('dispose failed')
        const dispose = vi.fn(() => {
            throw disposeError
        })
        const loggerError = vi.spyOn(logger, 'error').mockImplementation(() => {})
        const setup = vi.fn(() => {
            throw new Error('setup failed')
        })
        const initTasks: Array<() => void> = []

        posthog['_enrollExtension']({ name: 'logs', setup, dispose } as any, initTasks)
        initTasks[0]?.()

        await vi.waitFor(() => {
            expect(dispose).toHaveBeenCalledTimes(1)
        })
        expect(loggerError).toHaveBeenCalledWith('Failed to dispose extension "logs"', disposeError)
    })

    it('bundles logs through the shared lifecycle', () => {
        PostHog.__defaultExtensionClasses = {}
        const logs = new LogsExtensions.logs(new PostHog())

        expect(logs.name).toBe('logs')
        expect(logs.setup).toEqual(expect.any(Function))
        logs.dispose()
    })

    it('preserves the PostHog constructor and initialize contract for custom autocapture classes', async () => {
        PostHog.__defaultExtensionClasses = {}
        const initialize = vi.fn()
        let constructorArgument: PostHog | undefined

        class LegacyAutocapture {
            constructor(instance: PostHog) {
                constructorArgument = instance
            }

            initialize(): void {
                initialize()
            }
        }

        const posthog = await createPosthogInstance(undefined, {
            extensionClasses: { autocapture: LegacyAutocapture as any },
            capture_pageview: false,
        })

        expect(constructorArgument).toBe(posthog)
        expect(initialize).toHaveBeenCalledTimes(1)
    })

    it('eagerly constructs extensions from defaults before init()', () => {
        PostHog.__defaultExtensionClasses = AllExtensions

        const posthog = new PostHog()

        expect(posthog.featureFlags).toBeDefined()
        expect(posthog.toolbar).toBeDefined()
        expect(posthog.surveys).toBeDefined()
        expect(posthog.conversations).toBeDefined()
        expect(posthog.logs).toBeDefined()
        expect(posthog.experiments).toBeDefined()
        expect(posthog.exceptions).toBeDefined()
    })

    it('does not eagerly construct extensions when no defaults exist', () => {
        PostHog.__defaultExtensionClasses = {}

        const posthog = new PostHog()

        expect(posthog.featureFlags).toBeUndefined()
        expect(posthog.toolbar).toBeUndefined()
        expect(posthog.surveys).toBeUndefined()
        expect(posthog.conversations).toBeUndefined()
        expect(posthog.logs).toBeUndefined()
        expect(posthog.experiments).toBeUndefined()
        expect(posthog.exceptions).toBeUndefined()
    })

    it('preserves feature flag reloading subscriptions across slim initialization', async () => {
        vi.useFakeTimers()
        try {
            PostHog.__defaultExtensionClasses = {}
            const token = uuidv7()
            assignableWindow._POSTHOG_REMOTE_CONFIG = {
                [token]: { config: { hasFeatureFlags: true }, siteApps: [] },
            } as any

            const posthog = new PostHog()
            const beforeInitCallback = vi.fn()
            const unsubscribeBeforeInit = posthog.on('featureFlagsReloading', beforeInitCallback)

            expect(posthog.featureFlags).toBeUndefined()

            posthog.init(token, {
                extensionClasses: FeatureFlagsExtensions,
                capture_pageview: false,
                remote_config_refresh_interval_ms: 0,
                loaded: () => {
                    posthog._send_request = vi.fn(({ callback }) =>
                        callback?.({ statusCode: 200, json: { flags: [] } })
                    )
                },
            })

            expect(posthog.featureFlags).toBeInstanceOf(PostHogFeatureFlags)
            expect(posthog.getExtension(FeatureFlagsExtension)).toBe(posthog.featureFlags)
            expect(posthog.getExtension(FeatureFlagsCommonExtension)).toBe(posthog.featureFlags)
            expect(posthog._getBrowserClientAdapter().getExtension(FeatureFlagsCommonExtension)).toBe(
                posthog.featureFlags
            )
            expect(beforeInitCallback).toHaveBeenCalledTimes(1)
            expect(beforeInitCallback).toHaveBeenLastCalledWith(true)

            const afterInitCallback = vi.fn()
            const unsubscribeAfterInit = posthog.on('featureFlagsReloading', afterInitCallback)

            await vi.advanceTimersByTimeAsync(10)
            posthog.reloadFeatureFlags()

            expect(beforeInitCallback).toHaveBeenCalledTimes(2)
            expect(beforeInitCallback).toHaveBeenLastCalledWith(true)
            expect(afterInitCallback).toHaveBeenCalledTimes(1)
            expect(afterInitCallback).toHaveBeenLastCalledWith(true)

            await vi.advanceTimersByTimeAsync(10)
            unsubscribeBeforeInit()
            posthog.reloadFeatureFlags()

            expect(beforeInitCallback).toHaveBeenCalledTimes(2)
            expect(afterInitCallback).toHaveBeenCalledTimes(2)
            expect(afterInitCallback).toHaveBeenLastCalledWith(true)

            await vi.advanceTimersByTimeAsync(10)
            unsubscribeAfterInit()
            posthog.reloadFeatureFlags()

            expect(beforeInitCallback).toHaveBeenCalledTimes(2)
            expect(afterInitCallback).toHaveBeenCalledTimes(2)
            posthog.featureFlags.reset()
        } finally {
            vi.clearAllTimers()
            vi.useRealTimers()
        }
    })

    it('emits feature flag reloading once for default extensions after init', async () => {
        vi.useFakeTimers()
        try {
            PostHog.__defaultExtensionClasses = AllExtensions
            const token = uuidv7()
            assignableWindow._POSTHOG_REMOTE_CONFIG = {
                [token]: { config: { hasFeatureFlags: true }, siteApps: [] },
            } as any

            const posthog = new PostHog()
            posthog.init(token, {
                capture_pageview: false,
                remote_config_refresh_interval_ms: 0,
                loaded: () => {
                    posthog._send_request = vi.fn(({ callback }) =>
                        callback?.({ statusCode: 200, json: { flags: [] } })
                    )
                },
            })
            await vi.advanceTimersByTimeAsync(10)

            const callback = vi.fn()
            posthog.on('featureFlagsReloading', callback)
            posthog.reloadFeatureFlags()

            expect(callback).toHaveBeenCalledTimes(1)
            expect(callback).toHaveBeenCalledWith(true)
            posthog.featureFlags.reset()
        } finally {
            vi.clearAllTimers()
            vi.useRealTimers()
        }
    })

    it('keeps one reloading bridge when feature flags are enrolled repeatedly', () => {
        PostHog.__defaultExtensionClasses = FeatureFlagsExtensions
        const posthog = new PostHog()
        const setup = vi.spyOn(posthog.featureFlags, 'setup').mockImplementation(() => {})

        const enrollFeatureFlags = () => (posthog as any)._enrollFeatureFlags()
        enrollFeatureFlags()
        enrollFeatureFlags()

        const callback = vi.fn()
        posthog.on('featureFlagsReloading', callback)
        posthog.featureFlags.reloadFeatureFlags()

        expect(callback).toHaveBeenCalledTimes(1)
        expect(callback).toHaveBeenCalledWith(true)
        expect(setup).toHaveBeenCalledTimes(1)
        posthog.featureFlags.reset()
    })

    it('default extensions are used when extensionClasses is not provided', async () => {
        PostHog.__defaultExtensionClasses = AllExtensions

        const posthog = await createPosthogInstance(undefined, {
            __preview_deferred_init_extensions: false,
            capture_pageview: false,
        })

        expect(posthog.autocapture).toBeDefined()
        expect(posthog.sessionRecording).toBeDefined()
        expect(posthog.heatmaps).toBeDefined()
        expect(posthog.exceptionObserver).toBeDefined()
        expect(posthog.deadClicksAutocapture).toBeDefined()
        expect(posthog.webVitalsAutocapture).toBeDefined()
        expect(posthog.productTours).toBeDefined()
        expect(posthog.siteApps).toBeDefined()
        expect(posthog.surveys).toBeDefined()
        expect(posthog.toolbar).toBeDefined()
        expect(posthog.exceptions).toBeDefined()
        expect(posthog.conversations).toBeDefined()
        expect(posthog.logs).toBeDefined()
        expect(posthog.experiments).toBeDefined()
    })
})

describe('extension lifecycle', () => {
    let savedDefaults: PostHogConfig['extensionClasses']

    beforeEach(() => {
        savedDefaults = PostHog.__defaultExtensionClasses
        console.error = vi.fn()
    })

    afterEach(() => {
        PostHog.__defaultExtensionClasses = savedDefaults
    })

    describe('AllExtensions covers every extensionClasses key', () => {
        it('has an entry for every key in the extensionClasses type', () => {
            // If a new key is added to extensionClasses but not to AllExtensions,
            // this test will fail because the full bundle would silently omit it.
            const fixture = path.resolve(__dirname, '__audit_contract__.ts')
            const source = `import type { PostHogConfig } from '../types'
import { AllExtensions } from '../extensions/extension-bundles'
type Expected = keyof NonNullable<PostHogConfig['extensionClasses']>
type DeprecatedExpected = keyof NonNullable<PostHogConfig['__extensionClasses']>
type Actual = keyof typeof AllExtensions
const exact: [
    Exclude<Expected, Actual>,
    Exclude<Actual, Expected>,
    Exclude<DeprecatedExpected, Actual>,
    Exclude<Actual, DeprecatedExpected>,
] extends [never, never, never, never] ? true : false = true
void exact`
            expect(typeContractDiagnostics(fixture, source)).toEqual([])
            expect(typeContractDiagnostics(fixture, source.replace('= true\n', '= false\n'))).not.toEqual([])
            const allKeys = Object.keys(AllExtensions).sort()
            expect(allKeys).toEqual([
                'autocapture',
                'conversations',
                'deadClicksAutocapture',
                'exceptionObserver',
                'exceptions',
                'experiments',
                'featureFlags',
                'heatmaps',
                'historyAutocapture',
                'logs',
                'metrics',
                'productTours',
                'sessionRecording',
                'siteApps',
                'surveys',
                'toolbar',
                'tracingHeaders',
                'webMCP',
                'webVitalsAutocapture',
            ])
        })
    })

    describe('initialize() is called on extensions', () => {
        it('calls initialize() on extensions that define it', async () => {
            PostHog.__defaultExtensionClasses = {}

            const initializeSpy = vi.fn()

            class SpyExtension {
                constructor() {}
                initialize() {
                    initializeSpy()
                }
            }

            const posthog = await createPosthogInstance(undefined, {
                __preview_deferred_init_extensions: false,
                extensionClasses: { autocapture: SpyExtension as any },
                capture_pageview: false,
            })

            expect(posthog.autocapture).toBeInstanceOf(SpyExtension)
            expect(initializeSpy).toHaveBeenCalledTimes(1)
        })

        it('does not throw if an extension has no initialize()', async () => {
            PostHog.__defaultExtensionClasses = {}

            class MinimalExtension {
                constructor() {}
            }

            const posthog = await createPosthogInstance(undefined, {
                __preview_deferred_init_extensions: false,
                extensionClasses: { autocapture: MinimalExtension as any },
                capture_pageview: false,
            })

            expect(posthog.autocapture).toBeInstanceOf(MinimalExtension)
        })

        it('does not treat a legacy setup method as the shared lifecycle without a name', async () => {
            PostHog.__defaultExtensionClasses = {}
            const setup = vi.fn()
            const initialize = vi.fn()

            class LegacyExtension {
                setup(): void {
                    setup()
                }

                initialize(): void {
                    initialize()
                }
            }

            await createPosthogInstance(undefined, {
                __preview_deferred_init_extensions: false,
                extensionClasses: { autocapture: LegacyExtension as any },
                capture_pageview: false,
            })

            expect(initialize).toHaveBeenCalledTimes(1)
            expect(setup).not.toHaveBeenCalled()
        })

        it('enrolls an extension with name and setup through the shared lifecycle', async () => {
            PostHog.__defaultExtensionClasses = {}
            const setup = vi.fn()
            const initialize = vi.fn()

            class SharedExtension {
                readonly name = 'autocapture'

                setup(): void {
                    setup()
                }

                initialize(): void {
                    initialize()
                }
            }

            await createPosthogInstance(undefined, {
                __preview_deferred_init_extensions: false,
                extensionClasses: { autocapture: SharedExtension as any },
                capture_pageview: false,
            })

            expect(setup).toHaveBeenCalledTimes(1)
            expect(initialize).not.toHaveBeenCalled()
        })
    })

    describe('onRemoteConfig dispatching', () => {
        it('calls onRemoteConfig on all extensions that define it', async () => {
            PostHog.__defaultExtensionClasses = {}

            const toolbarConfig = vi.fn()
            const conversationsConfig = vi.fn()

            class SpyExtension {
                constructor() {}
                onRemoteConfig(result: RemoteConfigResult) {
                    toolbarConfig(result)
                }
            }

            const posthog = await createPosthogInstance(undefined, {
                __preview_deferred_init_extensions: false,
                extensionClasses: {
                    toolbar: SpyExtension as any,
                    conversations: class {
                        onRemoteConfig = conversationsConfig
                    } as any,
                },
                capture_pageview: false,
            })

            // Clear any calls from the init/loaded flow
            toolbarConfig.mockClear()
            conversationsConfig.mockClear()

            const remoteConfig = { supportedCompression: [] } as unknown as RemoteConfig
            posthog._onRemoteConfig({ ok: true, config: remoteConfig })

            // Two extensions, each should get onRemoteConfig called once
            expect(toolbarConfig).toHaveBeenCalledTimes(1)
            expect(toolbarConfig).toHaveBeenCalledWith({ ok: true, config: remoteConfig })
            expect(conversationsConfig).toHaveBeenCalledTimes(1)
            expect(conversationsConfig).toHaveBeenCalledWith({ ok: true, config: remoteConfig })
        })
    })

    describe('graceful degradation without extensions (slim bundle)', () => {
        describe('warns when history pageviews are requested without the history extension', () => {
            let warnSpy: ReturnType<typeof vi.spyOn>

            const historyWarnings = () =>
                warnSpy.mock.calls.filter((args: unknown[]) =>
                    String(args[1]).includes('history autocapture extension is not loaded')
                )

            beforeEach(() => {
                PostHog.__defaultExtensionClasses = {}
                console.log = vi.fn()
                warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
            })

            afterEach(() => {
                warnSpy.mockRestore()
            })

            it.each([
                ['history_change', 'history_change' as const],
                ['an object with path', { path: true }],
                ['an object with search', { search: true }],
                ['an object with hash', { hash: true }],
            ])('warns once for capture_pageview set to %s', async (_label, capturePageview) => {
                const posthog = await createPosthogInstance(undefined, {
                    __preview_deferred_init_extensions: false,
                    capture_pageview: capturePageview,
                    debug: true,
                })

                expect(posthog.historyAutocapture).toBeUndefined()
                expect(historyWarnings()).toHaveLength(1)
            })

            it.each([false, undefined])('does not warn when debug is %s', async (debug) => {
                await createPosthogInstance(undefined, {
                    __preview_deferred_init_extensions: false,
                    capture_pageview: 'history_change',
                    debug,
                })

                expect(historyWarnings()).toHaveLength(0)
            })

            it('warns only once per instance', async () => {
                const posthog = await createPosthogInstance(undefined, {
                    __preview_deferred_init_extensions: false,
                    capture_pageview: 'history_change',
                    debug: true,
                })
                // Re-running extension setup, as the deferred path does, must not repeat it
                ;(posthog as any)._warnIfHistoryAutocaptureMissing()

                expect(historyWarnings()).toHaveLength(1)
            })

            it.each([
                ['true', true],
                ['false', false],
                ['a hash-only object when URL hashes are disabled', { hash: true }],
            ])('does not warn for capture_pageview set to %s', async (_label, capturePageview) => {
                await createPosthogInstance(undefined, {
                    __preview_deferred_init_extensions: false,
                    capture_pageview: capturePageview,
                    disable_capture_url_hashes: true,
                    debug: true,
                })

                expect(historyWarnings()).toHaveLength(0)
            })

            it('does not warn when historyAutocapture is passed via extensionClasses', async () => {
                const posthog = await createPosthogInstance(undefined, {
                    __preview_deferred_init_extensions: false,
                    extensionClasses: { historyAutocapture: AnalyticsExtensions.historyAutocapture },
                    capture_pageview: 'history_change',
                    debug: true,
                })

                expect(posthog.historyAutocapture).toBeDefined()
                expect(historyWarnings()).toHaveLength(0)
            })

            it('does not warn when the default extensions include historyAutocapture', async () => {
                PostHog.__defaultExtensionClasses = savedDefaults

                await createPosthogInstance(undefined, {
                    __preview_deferred_init_extensions: false,
                    capture_pageview: 'history_change',
                    debug: true,
                })

                expect(historyWarnings()).toHaveLength(0)
            })

            it('does not warn when history_change only comes from defaults', async () => {
                const posthog = await createPosthogInstance(undefined, {
                    __preview_deferred_init_extensions: false,
                    defaults: '2026-05-30',
                    debug: true,
                })

                expect(posthog.config.capture_pageview).toBe('history_change')
                expect(historyWarnings()).toHaveLength(0)
            })

            it('warns with deferred extension initialization', async () => {
                await createPosthogInstance(undefined, {
                    __preview_deferred_init_extensions: true,
                    capture_pageview: 'history_change',
                    debug: true,
                })
                await new Promise((resolve) => setTimeout(resolve, 0))

                expect(historyWarnings()).toHaveLength(1)
            })
        })

        describe('warns when an option is set without its extension', () => {
            let warnSpy: ReturnType<typeof vi.spyOn>

            const extensionWarnings = () =>
                warnSpy.mock.calls.filter((args: unknown[]) =>
                    String(args[1]).includes('is not loaded, so it has no effect')
                )

            beforeEach(() => {
                PostHog.__defaultExtensionClasses = {}
                PostHog.__warnIfExtensionsMissing = warnIfConfiguredExtensionsMissing
                console.log = vi.fn()
                warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
            })

            afterEach(() => {
                PostHog.__warnIfExtensionsMissing = undefined
                warnSpy.mockRestore()
            })

            it('does not warn outside the slim entrypoint', async () => {
                PostHog.__warnIfExtensionsMissing = undefined
                await createPosthogInstance(undefined, {
                    __preview_deferred_init_extensions: false,
                    capture_pageview: false,
                    autocapture: true,
                    debug: true,
                })

                expect(extensionWarnings()).toHaveLength(0)
            })

            it('is registered by the slim entrypoint', async () => {
                PostHog.__warnIfExtensionsMissing = undefined
                await import('../entrypoints/module.slim.no-external.es')

                expect(PostHog.__warnIfExtensionsMissing).toBe(warnIfConfiguredExtensionsMissing)
            })

            it.each([
                [{ autocapture: true }, 'autocapture is set', '{ autocapture: AnalyticsExtensions.autocapture }'],
                [{ capture_heatmaps: true }, 'capture_heatmaps is set', '{ heatmaps: AnalyticsExtensions.heatmaps }'],
                [{ enable_heatmaps: true }, 'capture_heatmaps is set', '{ heatmaps: AnalyticsExtensions.heatmaps }'],
                [
                    { capture_dead_clicks: true },
                    'capture_dead_clicks is set',
                    '{ deadClicksAutocapture: AnalyticsExtensions.deadClicksAutocapture }',
                ],
                [
                    { capture_performance: { web_vitals: true } },
                    'capture_performance.web_vitals is set',
                    '{ webVitalsAutocapture: AnalyticsExtensions.webVitalsAutocapture }',
                ],
                [
                    { capture_performance: true },
                    'capture_performance.web_vitals is set',
                    '{ webVitalsAutocapture: AnalyticsExtensions.webVitalsAutocapture }',
                ],
                [{ capture_exceptions: true }, 'capture_exceptions is set', 'spread ErrorTrackingExtensions'],
                [
                    { capture_exceptions: { capture_console_errors: true } },
                    'capture_exceptions is set',
                    'spread ErrorTrackingExtensions',
                ],
                [
                    {
                        capture_exceptions: true,
                        extensionClasses: { exceptions: ErrorTrackingExtensions.exceptions },
                    },
                    'capture_exceptions is set',
                    'spread ErrorTrackingExtensions',
                ],
                [
                    { tracing_headers: ['example.com'], trace_propagation_targets: ['example.com'] },
                    'tracing_headers is set',
                    '{ tracingHeaders: TracingExtensions.tracingHeaders }',
                ],
                [
                    { trace_propagation_targets: ['example.com'] },
                    'trace_propagation_targets is set',
                    '{ tracingHeaders: TracingExtensions.tracingHeaders }',
                ],
                [{ opt_in_site_apps: true }, 'opt_in_site_apps is set', '{ siteApps: SiteAppsExtensions.siteApps }'],
                [{ capture_webmcp: true }, 'capture_webmcp is set', '{ webMCP: WebMCPExtensions.webMCP }'],
                [
                    { logs: { captureConsoleLogs: true } },
                    'logs.captureConsoleLogs is set',
                    '{ logs: LogsExtensions.logs }',
                ],
                [{ metrics: { network: true } }, 'metrics.network is set', '{ metrics: MetricsExtensions.metrics }'],
                [
                    { disable_web_experiments: false },
                    'disable_web_experiments: false is set',
                    'spread ExperimentsExtensions',
                ],
                [
                    {
                        disable_web_experiments: false,
                        extensionClasses: { experiments: ExperimentsExtensions.experiments },
                    },
                    'disable_web_experiments: false is set',
                    'spread ExperimentsExtensions',
                ],
            ] as [Partial<PostHogConfig>, string, string][])('warns once for %o', async (config, option, fix) => {
                await createPosthogInstance(undefined, {
                    __preview_deferred_init_extensions: false,
                    capture_pageview: false,
                    debug: true,
                    ...config,
                })

                expect(extensionWarnings()).toHaveLength(1)
                const msg = String(extensionWarnings()[0][1])
                expect(msg).toContain(option)
                expect(msg).toContain(fix)
                expect(msg).toContain('extensionClasses')
                expect(msg).not.toContain('__extensionClasses')
            })

            it('warns only once per instance', async () => {
                const posthog = await createPosthogInstance(undefined, {
                    __preview_deferred_init_extensions: false,
                    capture_pageview: false,
                    autocapture: true,
                    debug: true,
                })
                ;(posthog as any)._warnIfConfiguredExtensionsMissing({})

                expect(extensionWarnings()).toHaveLength(1)
            })

            it('names the missing class when a sibling class of the bundle is loaded', async () => {
                await createPosthogInstance(undefined, {
                    __preview_deferred_init_extensions: false,
                    extensionClasses: { autocapture: AnalyticsExtensions.autocapture },
                    capture_pageview: false,
                    capture_heatmaps: true,
                    debug: true,
                })

                expect(extensionWarnings()).toHaveLength(1)
                expect(String(extensionWarnings()[0][1])).toContain('AnalyticsExtensions.heatmaps is not loaded')
            })

            it('warns when extensions are initialized deferred', async () => {
                await createPosthogInstance(undefined, {
                    __preview_deferred_init_extensions: true,
                    capture_pageview: false,
                    autocapture: true,
                    debug: true,
                })
                await new Promise((resolve) => setTimeout(resolve, 0))

                expect(extensionWarnings()).toHaveLength(1)
            })

            it('does not warn when the extension is passed via extensionClasses', async () => {
                await createPosthogInstance(undefined, {
                    __preview_deferred_init_extensions: false,
                    extensionClasses: { autocapture: AnalyticsExtensions.autocapture },
                    capture_pageview: false,
                    autocapture: true,
                    debug: true,
                })

                expect(extensionWarnings()).toHaveLength(0)
            })

            it.each([
                ['the option only comes from defaults', {}],
                ['debug is off', { autocapture: true, debug: false }],
                ['the option is off', { autocapture: false }],
                ['tracing targets are empty', { tracing_headers: [], trace_propagation_targets: [] }],
                [
                    'every class of a bundle is passed',
                    { capture_exceptions: true, extensionClasses: { ...ErrorTrackingExtensions } },
                ],
                [
                    'every class of a bundle is passed',
                    { disable_web_experiments: false, extensionClasses: { ...ExperimentsExtensions } },
                ],
                ['every exception source is off', { capture_exceptions: { capture_unhandled_errors: false } }],
                ['capture_heatmaps overrides enable_heatmaps', { capture_heatmaps: false, enable_heatmaps: true }],
            ])('does not warn when %s', async (_label, config) => {
                await createPosthogInstance(undefined, {
                    __preview_deferred_init_extensions: false,
                    capture_pageview: false,
                    debug: true,
                    ...config,
                })

                expect(extensionWarnings()).toHaveLength(0)
            })
        })

        it('onSurveysLoaded calls back with error when extension is not loaded', async () => {
            PostHog.__defaultExtensionClasses = {}

            const posthog = await createPosthogInstance(undefined, {
                __preview_deferred_init_extensions: false,
                capture_pageview: false,
            })

            const callback = vi.fn()
            posthog.onSurveysLoaded(callback)

            expect(callback).toHaveBeenCalledWith([], { isLoaded: false, error: 'Surveys module not available' })
        })

        it('getSurveys calls back with error when extension is not loaded', async () => {
            PostHog.__defaultExtensionClasses = {}

            const posthog = await createPosthogInstance(undefined, {
                __preview_deferred_init_extensions: false,
                capture_pageview: false,
            })

            const callback = vi.fn()
            posthog.getSurveys(callback)

            expect(callback).toHaveBeenCalledWith([], { isLoaded: false, error: 'Surveys module not available' })
        })

        it('getActiveMatchingSurveys calls back with error when extension is not loaded', async () => {
            PostHog.__defaultExtensionClasses = {}

            const posthog = await createPosthogInstance(undefined, {
                __preview_deferred_init_extensions: false,
                capture_pageview: false,
            })

            const callback = vi.fn()
            posthog.getActiveMatchingSurveys(callback)

            expect(callback).toHaveBeenCalledWith([], { isLoaded: false, error: 'Surveys module not available' })
        })

        it('onActiveMatchingSurveysChanged calls back with error when extension is not loaded', async () => {
            PostHog.__defaultExtensionClasses = {}

            const posthog = await createPosthogInstance(undefined, {
                __preview_deferred_init_extensions: false,
                capture_pageview: false,
            })

            const callback = vi.fn()
            const unsubscribe = posthog.onActiveMatchingSurveysChanged(callback)

            expect(callback).toHaveBeenCalledWith([], { isLoaded: false, error: 'Surveys module not available' })
            expect(unsubscribe).toEqual(expect.any(Function))
        })

        it('featureFlags is undefined when extension is not loaded', async () => {
            PostHog.__defaultExtensionClasses = {}

            const posthog = await createPosthogInstance(undefined, {
                __preview_deferred_init_extensions: false,
                capture_pageview: false,
            })

            expect(posthog.featureFlags).toBeUndefined()
        })

        it('onFeatureFlags calls back with error when extension is not loaded', async () => {
            PostHog.__defaultExtensionClasses = {}

            const posthog = await createPosthogInstance(undefined, {
                __preview_deferred_init_extensions: false,
                capture_pageview: false,
            })

            const callback = vi.fn()
            const unsubscribe = posthog.onFeatureFlags(callback)

            expect(callback).toHaveBeenCalledWith([], {}, { errorsLoading: true })
            expect(unsubscribe).toEqual(expect.any(Function))
        })

        it('getFeatureFlag returns undefined when extension is not loaded', async () => {
            PostHog.__defaultExtensionClasses = {}

            const posthog = await createPosthogInstance(undefined, {
                __preview_deferred_init_extensions: false,
                capture_pageview: false,
            })

            expect(posthog.getFeatureFlag('test-flag')).toBeUndefined()
        })

        it('reloadFeatureFlags is a no-op when extension is not loaded', async () => {
            PostHog.__defaultExtensionClasses = {}

            const posthog = await createPosthogInstance(undefined, {
                __preview_deferred_init_extensions: false,
                capture_pageview: false,
            })

            expect(() => posthog.reloadFeatureFlags()).not.toThrow()
        })
    })

    describe('with AllExtensions loaded', () => {
        it('featureFlags getter returns the real instance', async () => {
            PostHog.__defaultExtensionClasses = AllExtensions

            const posthog = await createPosthogInstance(undefined, {
                __preview_deferred_init_extensions: false,
                capture_pageview: false,
            })

            expect(posthog.featureFlags).toBeDefined()
            expect(posthog.featureFlags).toBeInstanceOf(PostHogFeatureFlags)
        })

        it('bootstrap feature flags work through extension initialize()', async () => {
            PostHog.__defaultExtensionClasses = AllExtensions
            const token = uuidv7()

            assignableWindow._POSTHOG_REMOTE_CONFIG = {
                [token]: { config: {}, siteApps: [] },
            } as any

            const posthog = await createPosthogInstance(token, {
                __preview_deferred_init_extensions: false,
                capture_pageview: false,
                bootstrap: {
                    featureFlags: {
                        'test-flag': true,
                        'variant-flag': 'control',
                        'disabled-flag': false,
                    },
                },
            })

            expect(posthog.getFeatureFlag('test-flag')).toBe(true)
            expect(posthog.getFeatureFlag('variant-flag')).toBe('control')
            expect(posthog.getFeatureFlag('disabled-flag')).toBe(false)
            expect(posthog.flagsEndpointWasHit).toBe(true)
        })
    })
})
