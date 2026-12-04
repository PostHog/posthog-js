import { ERROR_TRACKING_SUPPRESSION_RULES, ERROR_TRACKING_CAPTURE_EXTENSION_EXCEPTIONS } from '../constants'
import { defaultConfig, PostHog } from '../posthog-core'
import { PostHogExceptions } from '../posthog-exceptions'
import { PostHogPersistence } from '../posthog-persistence'
import { defaultPostHog } from './helpers/posthog-instance'
import {
    ErrorTrackingSuppressionRule,
    ErrorTrackingSuppressionRuleValue,
    PostHogConfig,
    Property,
    RemoteConfig,
} from '../types'

function createSuppressionRule(
    type: 'AND' | 'OR' = 'OR',
    values: ErrorTrackingSuppressionRuleValue[] = [
        {
            key: '$exception_types',
            value: ['TypeError', 'ReactError'],
            operator: 'exact',
            type: 'error_tracking_issue_property',
        },
        {
            key: '$exception_values',
            value: 'ReactMinified',
            operator: 'icontains',
            type: 'error_tracking_issue_property',
        },
    ]
): ErrorTrackingSuppressionRule {
    return { type, values }
}

describe('PostHogExceptions', () => {
    const captureMock = vi.fn().mockReturnValue({ uuid: 'test-uuid', event: '$exception', properties: {} })
    let posthog: PostHog
    let exceptions: PostHogExceptions
    let config: PostHogConfig
    let sessionProps: Map<string, Property>

    beforeEach(() => {
        config = { ...defaultConfig(), persistence: 'memory' }
        sessionProps = new Map()

        const postHogPersistence = new PostHogPersistence(config)
        postHogPersistence.clear()

        // TODO: we really need to make this a real posthog instance :cry:
        posthog = {
            get_property: (property_key: string): Property | undefined => {
                return postHogPersistence?.props[property_key]
            },
            getSessionProperty: (property_key: string): Property | undefined => sessionProps.get(property_key),
            config: config,
            capture: captureMock,
            persistence: postHogPersistence,
        } as Partial<PostHog> as PostHog

        // defaults
        posthog.persistence?.register({
            [ERROR_TRACKING_SUPPRESSION_RULES]: [],
        })

        exceptions = new PostHogExceptions(posthog)
    })

    afterEach(() => {
        captureMock.mockClear()
        vi.useRealTimers()
    })

    describe('onRemoteConfig', () => {
        it('persists the suppression rules', () => {
            const suppressionRule = createSuppressionRule()
            const remoteResponse: Partial<RemoteConfig> = { errorTracking: { suppressionRules: [suppressionRule] } }
            exceptions.onRemoteConfig({ ok: true, config: remoteResponse as RemoteConfig })
            expect(exceptions['_suppressionRules']).toEqual([suppressionRule])
            expect(posthog.persistence!.props[ERROR_TRACKING_SUPPRESSION_RULES]).toEqual([suppressionRule])

            const nextPageLoad = new PostHogExceptions(posthog)
            nextPageLoad._loadSavedSuppressionRules()
            expect(nextPageLoad['_suppressionRules']).toEqual([suppressionRule])
        })

        it('does not overwrite persistence when called with empty config', () => {
            const suppressionRule = createSuppressionRule()
            // Set up existing persisted values
            posthog.persistence?.register({
                [ERROR_TRACKING_SUPPRESSION_RULES]: [suppressionRule],
                [ERROR_TRACKING_CAPTURE_EXTENSION_EXCEPTIONS]: true,
            })

            // The next page load picks up the persisted values
            const newExceptions = new PostHogExceptions(posthog)
            newExceptions._loadSavedSuppressionRules()

            // Call with empty config (server returned no setting for this feature)
            newExceptions.onRemoteConfig({ ok: true, config: {} as RemoteConfig })

            // Should NOT have overwritten the existing values
            expect(newExceptions['_suppressionRules']).toEqual([suppressionRule])
            expect(posthog.persistence!.props[ERROR_TRACKING_SUPPRESSION_RULES]).toEqual([suppressionRule])
            expect(posthog.persistence!.props[ERROR_TRACKING_CAPTURE_EXTENSION_EXCEPTIONS]).toBe(true)
        })

        it('updates persistence when errorTracking key is present', () => {
            const suppressionRule = createSuppressionRule()
            posthog.persistence?.register({
                [ERROR_TRACKING_SUPPRESSION_RULES]: [suppressionRule],
                [ERROR_TRACKING_CAPTURE_EXTENSION_EXCEPTIONS]: true,
            })

            const newExceptions = new PostHogExceptions(posthog)
            newExceptions.onRemoteConfig({
                ok: true,
                config: {
                    errorTracking: { suppressionRules: [], captureExtensionExceptions: false },
                } as RemoteConfig,
            })

            expect(posthog.persistence!.props[ERROR_TRACKING_SUPPRESSION_RULES]).toEqual([])
            expect(posthog.persistence!.props[ERROR_TRACKING_CAPTURE_EXTENSION_EXCEPTIONS]).toBe(false)
        })
    })

    describe('_loadSavedSuppressionRules', () => {
        it('ignores a saved value that is not a list of rules', () => {
            posthog.persistence?.register({ [ERROR_TRACKING_SUPPRESSION_RULES]: 'not a list' })
            exceptions._loadSavedSuppressionRules()
            expect(exceptions['_suppressionRules']).toEqual([])
        })
    })

    describe('sendExceptionEvent', () => {
        it('captures the event when no suppression rules are provided', () => {
            exceptions.sendExceptionEvent({ custom_property: true })
            expect(captureMock).toBeCalledWith('$exception', { custom_property: true }, expect.anything())
        })

        it('attaches the injected release id when present', () => {
            ;(globalThis as any)._posthogReleaseId = 'release-row-id'
            try {
                exceptions.sendExceptionEvent({ custom_property: true })
                expect(captureMock).toBeCalledWith(
                    '$exception',
                    { custom_property: true, $release_id: 'release-row-id' },
                    expect.anything()
                )
            } finally {
                delete (globalThis as any)._posthogReleaseId
            }
        })

        describe('release', () => {
            afterEach(() => {
                delete (globalThis as any)._posthogReleaseId
            })

            it('attaches the configured release id when none is injected', () => {
                config.error_tracking = { release: { id: '  configured-release  ' } }

                exceptions.sendExceptionEvent({ custom_property: true })

                expect(captureMock).toBeCalledWith(
                    '$exception',
                    { custom_property: true, $release_id: 'configured-release' },
                    expect.anything()
                )
            })

            it('prefers the configured release id over the injected one', () => {
                config.error_tracking = { release: { id: 'configured-release' } }
                ;(globalThis as any)._posthogReleaseId = 'release-row-id'

                exceptions.sendExceptionEvent({ custom_property: true })

                expect(captureMock).toBeCalledWith(
                    '$exception',
                    { custom_property: true, $release_id: 'configured-release' },
                    expect.anything()
                )
            })

            it.each(['', '   '])('omits a blank configured release id %j', (releaseId) => {
                config.error_tracking = { release: { id: releaseId } }

                exceptions.sendExceptionEvent({ custom_property: true })

                expect(captureMock).toBeCalledWith('$exception', { custom_property: true }, expect.anything())
            })

            it('keeps a release id supplied by the caller', () => {
                config.error_tracking = { release: { id: 'configured-release' } }
                ;(globalThis as any)._posthogReleaseId = 'release-row-id'

                exceptions.sendExceptionEvent({ custom_property: true, $release_id: 'caller-release' })

                expect(captureMock).toBeCalledWith(
                    '$exception',
                    { custom_property: true, $release_id: 'caller-release' },
                    expect.anything()
                )
            })

            it.each([
                ['super property', () => posthog.persistence!.register({ $release_id: 'registered-release' })],
                ['session property', () => sessionProps.set('$release_id', 'registered-release')],
            ])('leaves a release id registered as a %s for capture to add', (_, register) => {
                config.error_tracking = { release: { id: 'configured-release' } }
                ;(globalThis as any)._posthogReleaseId = 'release-row-id'
                register()

                exceptions.sendExceptionEvent({ custom_property: true })

                expect(captureMock).toBeCalledWith('$exception', { custom_property: true }, expect.anything())
            })
        })

        it('exposes release context to before_send only for exceptions', () => {
            const beforeSend = vi.fn((event) => event)
            const instance = defaultPostHog().init(
                'release-test-token',
                {
                    persistence: 'memory',
                    capture_pageview: false,
                    error_tracking: { release: { name: 'example-web', version: 'abc123' } },
                    before_send: beforeSend,
                },
                'release-test-instance'
            )!
            instance.exceptions = new PostHogExceptions(instance)

            instance.captureException(new Error('test error'))
            instance.capture('ordinary-event')

            const events = beforeSend.mock.calls.map(([event]) => event)
            expect(events.find((event) => event.event === '$exception')?.properties).toMatchObject({
                $app_namespace: 'example-web',
                $app_version: 'abc123',
            })
            const ordinary = events.find((event) => event.event === 'ordinary-event')!
            expect(ordinary).toBeDefined()
            expect(ordinary.properties).not.toHaveProperty('$app_namespace')
            expect(ordinary.properties).not.toHaveProperty('$app_version')
        })

        describe('named release', () => {
            afterEach(() => {
                delete (globalThis as any)._posthogReleaseId
            })

            it.each([undefined, '  42  '])('maps the release to app properties with build %j', (build) => {
                config.error_tracking = { release: { name: '  example-web  ', version: '  abc123  ', build } }
                ;(globalThis as any)._posthogReleaseId = 'injected-release'

                exceptions.sendExceptionEvent({ custom_property: true })

                expect(captureMock).toBeCalledWith(
                    '$exception',
                    {
                        custom_property: true,
                        $app_namespace: 'example-web',
                        $app_version: 'abc123',
                        ...(build ? { $app_build: '42' } : {}),
                    },
                    expect.anything()
                )
                expect(posthog.get_property('$app_namespace')).toBeUndefined()
                expect(posthog.get_property('$app_version')).toBeUndefined()
            })

            it.each([
                { name: '', version: 'abc123' },
                { name: 'example-web', version: '  ' },
                { name: 'example-web' },
                { id: 42 },
                { id: 'id', name: 'example-web', version: 'abc123' },
                null,
            ])('falls back to injection for invalid release %j', (release) => {
                config.error_tracking = { release } as any
                ;(globalThis as any)._posthogReleaseId = 'injected-release'

                exceptions.sendExceptionEvent({})

                expect(captureMock).toBeCalledWith('$exception', { $release_id: 'injected-release' }, expect.anything())
            })

            it.each(['caller', 'super', 'session'])(
                'preserves %s app identity instead of applying defaults',
                (source) => {
                    config.error_tracking = { release: { name: 'configured-app', version: 'configured-version' } }
                    ;(globalThis as any)._posthogReleaseId = 'injected-release'
                    const explicit = { $app_namespace: 'explicit-app', $app_version: 'explicit-version' }
                    if (source === 'super') {
                        posthog.persistence!.register(explicit)
                    } else if (source === 'session') {
                        Object.entries(explicit).forEach(([key, value]) => sessionProps.set(key, value))
                    }

                    exceptions.sendExceptionEvent(source === 'caller' ? explicit : {})

                    expect(captureMock).toBeCalledWith(
                        '$exception',
                        source === 'caller' ? explicit : {},
                        expect.anything()
                    )
                }
            )
        })

        it('fails gracefully with a warning when capture throws', () => {
            captureMock.mockImplementationOnce(() => {
                throw new Error('capture failed')
            })

            expect(() => exceptions.sendExceptionEvent({ custom_property: true })).not.toThrow()
        })

        test.each([
            ['TypeError', 'This is a type error'],
            ['GenericError', 'This is a message that contains a ReactMinified error'],
        ])('drops the event if a suppression rule matches', (type, value) => {
            const suppressionRule = createSuppressionRule('OR')
            exceptions.onRemoteConfig({
                ok: true,
                config: { errorTracking: { suppressionRules: [suppressionRule] } } as RemoteConfig,
            })
            exceptions.sendExceptionEvent({ $exception_list: [{ type, value }] })
            expect(captureMock).not.toBeCalled()
        })

        it('captures an exception if no $exception_list property exists', () => {
            const suppressionRule = createSuppressionRule('AND')
            exceptions.onRemoteConfig({
                ok: true,
                config: { errorTracking: { suppressionRules: [suppressionRule] } } as RemoteConfig,
            })
            exceptions.sendExceptionEvent({ custom_property: true })
            expect(captureMock).toBeCalled()
        })

        it('captures an exception if all rule conditions do not match', () => {
            const suppressionRule = createSuppressionRule('AND')
            exceptions.onRemoteConfig({
                ok: true,
                config: { errorTracking: { suppressionRules: [suppressionRule] } } as RemoteConfig,
            })
            exceptions.sendExceptionEvent({ $exception_list: [{ type: 'TypeError', value: 'This is a type error' }] })
            expect(captureMock).toBeCalled()
        })

        test.each([
            [
                'an operator the SDK does not implement',
                createSuppressionRule('AND', [
                    {
                        key: '$lib',
                        value: 'is_not_set',
                        operator: 'is_not_set',
                        type: 'event_property',
                    } as unknown as ErrorTrackingSuppressionRuleValue,
                ]),
            ],
            [
                'a negative operator on a key the SDK cannot resolve',
                createSuppressionRule('OR', [
                    {
                        key: '$host',
                        value: '(\\.|^)posthog\\.com$',
                        operator: 'not_regex',
                        type: 'event_property',
                    } as unknown as ErrorTrackingSuppressionRuleValue,
                ]),
            ],
            ['values that are not an array', { type: 'AND', values: null } as unknown as ErrorTrackingSuppressionRule],
        ])('captures the exception when a rule uses %s', (_description, suppressionRule) => {
            exceptions.onRemoteConfig({
                ok: true,
                config: { errorTracking: { suppressionRules: [suppressionRule] } } as RemoteConfig,
            })
            exceptions.sendExceptionEvent({ $exception_list: [{ type: 'TypeError', value: 'This is a type error' }] })
            expect(captureMock).toBeCalled()
        })

        it('captures an exception if there are no targets on the rule', () => {
            const suppressionRule = createSuppressionRule('OR', [
                {
                    key: '$exception_types',
                    value: [],
                    operator: 'exact',
                    type: 'error_tracking_issue_property',
                },
            ])
            exceptions.onRemoteConfig({
                ok: true,
                config: { errorTracking: { suppressionRules: [suppressionRule] } } as RemoteConfig,
            })
            exceptions.sendExceptionEvent({ $exception_list: [{ type: 'TypeError', value: 'This is a type error' }] })
            expect(captureMock).toBeCalled()
        })

        describe('Extension exceptions', () => {
            it.each([
                ['chrome', 'chrome-extension://abc/content.js'],
                ['firefox', 'moz-extension://abc/content.js'],
                ['safari', 'safari-extension:abc/content.js'],
                ['safari web', 'safari-web-extension:abc/content.js'],
            ])('does not capture exceptions with frames from %s extensions by default', (_browser, filename) => {
                const frame = { filename, platform: 'javascript:web' }
                const exception = { stacktrace: { frames: [frame], type: 'raw' } }
                exceptions.sendExceptionEvent({ $exception_list: [exception] })
                expect(captureMock).not.toHaveBeenCalled()
            })

            it('captures exceptions from the page even when a filename merely mentions an extension', () => {
                const frame = {
                    filename: 'https://example.com/moz-extension://not-really.js',
                    platform: 'javascript:web',
                }
                const exception = { stacktrace: { frames: [frame], type: 'raw' } }
                exceptions.sendExceptionEvent({ $exception_list: [exception] })
                expect(captureMock).toBeCalledWith('$exception', { $exception_list: [exception] }, expect.anything())
            })

            it('captures extension exceptions when enabled', () => {
                exceptions.onRemoteConfig({
                    ok: true,
                    config: { errorTracking: { captureExtensionExceptions: true } } as RemoteConfig,
                })
                const frame = { filename: 'chrome-extension://', platform: 'javascript:web' }
                const exception = { stacktrace: { frames: [frame], type: 'raw' } }
                exceptions.sendExceptionEvent({ $exception_list: [exception] })
                expect(captureMock).toBeCalledWith('$exception', { $exception_list: [exception] }, expect.anything())
            })

            it('does not capture Safari extension exceptions with only masked frames', () => {
                // uBlock Origin Lite content script: Safari masks every frame filename.
                const exception = {
                    type: 'TypeError',
                    value: "undefined is not an object (evaluating 'isolatedAPI.contexts.topHostname')",
                    stacktrace: {
                        frames: [
                            {
                                filename: 'webkit-masked-url://hidden/',
                                function: 'global code',
                                platform: 'javascript:web',
                                in_app: false,
                            },
                            {
                                filename: 'webkit-masked-url://hidden/',
                                function: 'uBOL_cssSpecific',
                                platform: 'javascript:web',
                                in_app: false,
                            },
                        ],
                        type: 'raw',
                    },
                }
                exceptions.sendExceptionEvent({ $exception_list: [exception] })
                expect(captureMock).not.toHaveBeenCalled()
            })

            it.each([
                ['NoResponse', 'No response from target'],
                ['NoResponse', ''],
                ['Error', 'No response from target'],
            ])('does not capture masked Safari extension messaging failures: %s / %s', (type, value) => {
                const exception = {
                    type,
                    value,
                    stacktrace: {
                        frames: [
                            {
                                filename: 'webkit-masked-url://hidden/',
                                function: 'global code',
                                platform: 'javascript:web',
                                in_app: true,
                            },
                        ],
                        type: 'raw',
                    },
                }
                exceptions.sendExceptionEvent({ $exception_list: [exception] })
                expect(captureMock).not.toHaveBeenCalled()
            })

            it.each([
                ['ReferenceError', "Can't find variable: handleNoResponse"],
                ['Error', 'No response from target server after 30 seconds'],
            ])('captures masked application errors that only mention a messaging signature: %s / %s', (type, value) => {
                const error = new Error(value)
                error.name = type
                error.stack = 'applicationEval@webkit-masked-url://hidden/:1:1'
                const properties = exceptions.buildProperties(error)
                expect(properties.$exception_list[0]).toMatchObject({
                    type,
                    value,
                    stacktrace: { frames: [{ filename: 'webkit-masked-url://hidden/' }] },
                })
                exceptions.sendExceptionEvent(properties)
                expect(captureMock).toBeCalledWith('$exception', properties, expect.anything())
            })

            it('captures ambiguous masked-only application exceptions', () => {
                // Safari also masks blob, eval'd, and injected application code, so the masked URL
                // is not sufficient evidence that the exception came from a browser extension.
                const frame = {
                    filename: 'webkit-masked-url://hidden/',
                    function: 'applicationEval',
                    platform: 'javascript:web',
                    in_app: false,
                }
                const exception = {
                    type: 'Error',
                    value: 'application failure',
                    stacktrace: { frames: [frame], type: 'raw' },
                }
                exceptions.sendExceptionEvent({ $exception_list: [exception] })
                expect(captureMock).toBeCalledWith('$exception', { $exception_list: [exception] }, expect.anything())
            })

            it('does not capture Safari extension exceptions with only masked frames marked in_app', () => {
                // The Sentry integration forwards Sentry's `in_app: true` for every browser frame,
                // and Sentry does not rewrite the masked scheme, so a masked-only stack arrives with
                // in_app: true. The masked frame must not count as the page's own code.
                const exception = {
                    type: 'TypeError',
                    value: "undefined is not an object (evaluating 'isolatedAPI.contexts.topHostname')",
                    stacktrace: {
                        frames: [
                            {
                                filename: 'webkit-masked-url://hidden/',
                                function: 'global code',
                                platform: 'javascript:web',
                                in_app: true,
                            },
                            {
                                filename: 'webkit-masked-url://hidden/',
                                function: 'uBOL_cssSpecific',
                                platform: 'javascript:web',
                                in_app: true,
                            },
                        ],
                        type: 'raw',
                    },
                }
                exceptions.sendExceptionEvent({ $exception_list: [exception] })
                expect(captureMock).not.toHaveBeenCalled()
            })

            it.each([
                ['TypeError', 'first-party error'],
                ['NoResponse', 'No response from target'],
            ])('captures mixed masked and page frames: %s / %s', (type, value) => {
                const exception = {
                    type,
                    value,
                    stacktrace: {
                        frames: [
                            { filename: 'webkit-masked-url://hidden/', platform: 'javascript:web', in_app: false },
                            { filename: 'https://example.com/app.js', platform: 'javascript:web', in_app: true },
                        ],
                        type: 'raw',
                    },
                }
                exceptions.sendExceptionEvent({ $exception_list: [exception] })
                expect(captureMock).toBeCalledWith('$exception', { $exception_list: [exception] }, expect.anything())
            })

            it('captures Safari extension exceptions when enabled', () => {
                exceptions.onRemoteConfig({
                    ok: true,
                    config: { errorTracking: { captureExtensionExceptions: true } } as RemoteConfig,
                })
                const frame = { filename: 'webkit-masked-url://hidden/', platform: 'javascript:web', in_app: false }
                const exception = {
                    type: 'NoResponse',
                    value: 'No response from target',
                    stacktrace: { frames: [frame], type: 'raw' },
                }
                exceptions.sendExceptionEvent({ $exception_list: [exception] })
                expect(captureMock).toBeCalledWith('$exception', { $exception_list: [exception] }, expect.anything())
            })
        })

        describe('Injected browser script exceptions', () => {
            const pageFrame = {
                filename: 'https://example.com/project/566302/sessions/index.js',
                platform: 'javascript:web',
            }

            it.each([
                ['Firefox for iOS', { type: 'ReferenceError', value: "Can't find variable: __firefox__" }],
                [
                    'Chrome for iOS',
                    { type: 'TypeError', value: "undefined is not an object (evaluating 'window.__gCrWeb.something')" },
                ],
            ])('does not capture exceptions thrown by %s injected scripts', (_browser, exceptionFields) => {
                const exception = { ...exceptionFields, stacktrace: { frames: [pageFrame], type: 'raw' } }
                exceptions.sendExceptionEvent({ $exception_list: [exception] })
                expect(captureMock).not.toHaveBeenCalled()
            })

            it('captures the exception when the value does not reference an injected global', () => {
                const exception = {
                    type: 'ReferenceError',
                    value: 'something is not defined',
                    stacktrace: { frames: [pageFrame], type: 'raw' },
                }
                exceptions.sendExceptionEvent({ $exception_list: [exception] })
                expect(captureMock).toBeCalledWith('$exception', { $exception_list: [exception] }, expect.anything())
            })

            it('captures injected browser script exceptions when extension capture is enabled', () => {
                exceptions.onRemoteConfig({
                    ok: true,
                    config: { errorTracking: { captureExtensionExceptions: true } } as RemoteConfig,
                })
                const exception = {
                    type: 'ReferenceError',
                    value: "Can't find variable: __firefox__",
                    stacktrace: { frames: [pageFrame], type: 'raw' },
                }
                exceptions.sendExceptionEvent({ $exception_list: [exception] })
                expect(captureMock).toBeCalledWith('$exception', { $exception_list: [exception] }, expect.anything())
            })
        })

        describe('PostHog SDK exceptions', () => {
            const inAppFrame = {
                filename: '../src/in-app-file.js',
                platform: 'javascript:web',
            }
            const posthogFrame = {
                filename: 'https://internal-t.posthog.com/static/array.js',
                platform: 'javascript:web',
            }

            it('does not capture exceptions thrown by the PostHog SDK', () => {
                const exception = { stacktrace: { frames: [inAppFrame, posthogFrame], type: 'raw' } }
                exceptions.sendExceptionEvent({ $exception_list: [exception] })
                expect(captureMock).not.toHaveBeenCalled()
            })

            it('captures the exception if a frame from the PostHog SDK is not the kaboom frame', () => {
                const exception = { stacktrace: { frames: [posthogFrame, inAppFrame], type: 'raw' } }
                exceptions.sendExceptionEvent({ $exception_list: [exception] })
                expect(captureMock).toBeCalledWith('$exception', { $exception_list: [exception] }, expect.anything())
            })

            it('captures exceptions thrown within the PostHog SDK when enabled', () => {
                config.error_tracking.__capturePostHogExceptions = true
                const exception = { stacktrace: { frames: [inAppFrame, posthogFrame], type: 'raw' } }
                exceptions.sendExceptionEvent({ $exception_list: [exception] })
                expect(captureMock).toBeCalledWith('$exception', { $exception_list: [exception] }, expect.anything())
            })
        })
    })

    describe('exception steps', () => {
        it('attaches buffered exception steps to the next exception and clears after capture', () => {
            exceptions.addExceptionStep('step one', { context: 'A' })

            exceptions.sendExceptionEvent({ custom_property: true })
            exceptions.sendExceptionEvent({ custom_property: true })

            expect(captureMock.mock.calls[0][1]).toMatchObject({
                custom_property: true,
                $exception_steps: [
                    {
                        $message: 'step one',
                        context: 'A',
                        $timestamp: expect.any(String),
                    },
                ],
            })
            expect(captureMock.mock.calls[1][1]).toEqual({ custom_property: true })
        })

        it('fails gracefully with a warning when buffering a step throws', () => {
            exceptions['_exceptionStepsBuffer'] = {
                add: () => {
                    throw new Error('buffer add failed')
                },
            } as any

            expect(() => exceptions.addExceptionStep('step one')).not.toThrow()
        })

        it('captures without steps when reading buffered steps throws', () => {
            exceptions['_exceptionStepsBuffer'] = {
                getAttachable: () => {
                    throw new Error('buffer read failed')
                },
                clear: vi.fn(),
            } as any

            expect(() => exceptions.sendExceptionEvent({ custom_property: true })).not.toThrow()
            expect(captureMock).toHaveBeenCalledWith('$exception', { custom_property: true }, expect.anything())
        })

        it('lets manually provided $exception_steps override buffered steps', () => {
            exceptions.addExceptionStep('buffered step')

            const manualSteps = [{ $message: 'manual', $timestamp: '2026-01-01T00:00:00.000Z' }]
            exceptions.sendExceptionEvent({ custom_property: true, $exception_steps: manualSteps })

            expect(captureMock).toHaveBeenCalledWith(
                '$exception',
                { custom_property: true, $exception_steps: manualSteps },
                expect.anything()
            )
        })

        it('keeps buffered steps when the exception is dropped before capture', () => {
            exceptions.addExceptionStep('kept step')

            const suppressionRule = createSuppressionRule('OR')
            exceptions.onRemoteConfig({
                ok: true,
                config: { errorTracking: { suppressionRules: [suppressionRule] } } as RemoteConfig,
            })

            exceptions.sendExceptionEvent({
                $exception_list: [{ type: 'TypeError', value: 'This is a type error' }],
            })
            expect(captureMock).not.toHaveBeenCalled()

            exceptions.onRemoteConfig({ ok: true, config: { errorTracking: { suppressionRules: [] } } as RemoteConfig })
            exceptions.sendExceptionEvent({ custom_property: true })

            expect(captureMock).toHaveBeenCalledWith(
                '$exception',
                {
                    custom_property: true,
                    $exception_steps: [
                        {
                            $message: 'kept step',
                            $timestamp: expect.any(String),
                        },
                        {
                            $message: 'Exception dropped: matched a suppression rule',
                            $timestamp: expect.any(String),
                        },
                    ],
                },
                expect.anything()
            )
        })

        it('respects max_bytes by evicting oldest steps on add', () => {
            config.error_tracking = {
                exception_steps: {
                    max_bytes: 80,
                },
            }
            exceptions = new PostHogExceptions(posthog)

            exceptions.addExceptionStep('first')
            exceptions.addExceptionStep('second')

            exceptions.sendExceptionEvent({ custom_property: true })

            expect(captureMock.mock.calls[0][1]).toMatchObject({
                custom_property: true,
                $exception_steps: [{ $message: 'second', $timestamp: expect.any(String) }],
            })
        })

        it('disables add and attach when exception_steps.enabled is false', () => {
            config.error_tracking = {
                exception_steps: {
                    enabled: false,
                },
            }
            exceptions = new PostHogExceptions(posthog)

            exceptions.addExceptionStep('ignored')
            exceptions.sendExceptionEvent({ custom_property: true })

            expect(captureMock).toHaveBeenCalledWith('$exception', { custom_property: true }, expect.anything())
        })

        it('drops reserved keys from addExceptionStep properties', () => {
            vi.useFakeTimers()
            vi.setSystemTime(new Date('2024-06-18T16:34:36.965Z'))
            exceptions.addExceptionStep('from-message-arg', {
                $message: 'ignored',
                $timestamp: 'ignored',
                custom_property: true,
            })

            exceptions.sendExceptionEvent({ custom_property: true })

            expect(captureMock.mock.calls[0][1]).toMatchObject({
                custom_property: true,
                $exception_steps: [
                    {
                        $message: 'from-message-arg',
                        custom_property: true,
                        $timestamp: '2024-06-18T16:34:36.965Z',
                    },
                ],
            })
        })
    })
})
