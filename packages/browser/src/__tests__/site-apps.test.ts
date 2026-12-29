import type { Mock as VitestMock } from 'vitest'
import { mockLogger } from './helpers/mock-logger'

import { SiteApps } from '../site-apps'
import { PostHogPersistence } from '../posthog-persistence'
import { RequestRouter } from '../utils/request-router'
import { PostHog, defaultConfig as makeDefaultConfig } from '../posthog-core'
import { PostHogFeatureFlags } from '../posthog-featureflags'
import { PostHogConfig, Properties, CaptureResult, RemoteConfig } from '../types'
import { assignableWindow } from '../utils/globals'
import '../entrypoints/external-scripts-loader'
import { isFunction } from '@posthog/core'

describe('SiteApps', () => {
    let posthog: PostHog
    let siteAppsInstance: SiteApps
    let emitCaptureEvent: ((eventName: string, eventPayload: CaptureResult) => void) | undefined
    let removeCaptureHook = vi.fn()

    const token = 'testtoken'

    const defaultConfig: PostHogConfig = {
        ...makeDefaultConfig(),
        token: token,
        api_host: 'https://test.com',
        persistence: 'memory',
    }

    beforeEach(() => {
        // Clean the JSDOM to prevent interdependencies between tests
        document.body.innerHTML = ''
        document.head.innerHTML = ''

        // Reset assignableWindow properties
        assignableWindow.__PosthogExtensions__ = {
            loadSiteApp: vi.fn().mockImplementation((_instance, _url, callback) => {
                // Simulate async loading
                setTimeout(() => {
                    const id = _url.split('/').pop()
                    if (isFunction(assignableWindow[`__$$ph_site_app_${id}_callback`])) {
                        assignableWindow[`__$$ph_site_app_${id}_callback`]()
                    }
                    callback()
                }, 0)
            }),
        }

        delete assignableWindow._POSTHOG_REMOTE_CONFIG
        delete assignableWindow.POSTHOG_DEBUG

        emitCaptureEvent = undefined
        removeCaptureHook = vi.fn()

        posthog = new PostHog()
        Object.assign(posthog, {
            config: { ...defaultConfig, opt_in_site_apps: true },
            persistence: new PostHogPersistence(defaultConfig),
            register: (props: Properties) => posthog.persistence!.register(props),
            unregister: (key: string) => posthog.persistence!.unregister(key),
            get_property: (key: string) => posthog.persistence!.props[key],
            capture: vi.fn(),
            _addCaptureHook: vi.fn((cb) => {
                emitCaptureEvent = cb
                return removeCaptureHook
            }),
            get_distinct_id: vi.fn().mockImplementation(() => 'distinctid'),
            _send_request: vi.fn().mockImplementation(({ callback }) => callback?.({ config: {} })),
            requestRouter: new RequestRouter(posthog),
            getGroups: () => ({ organization: '5' }),
            on: vi.fn(),
        } satisfies Partial<PostHog>)

        posthog.featureFlags = new PostHogFeatureFlags(posthog)
        vi.spyOn(posthog.featureFlags, 'receivedFeatureFlags').mockImplementation(() => {})
        vi.spyOn(posthog.featureFlags, 'setReloadingPaused').mockImplementation(() => {})
        siteAppsInstance = new SiteApps(posthog)
    })

    afterEach(() => {
        posthog.persistence?.destroy()
        vi.clearAllMocks()
    })

    describe('constructor', () => {
        it('sets enabled to true when opt_in_site_apps is true', () => {
            posthog.config = {
                ...defaultConfig,
                opt_in_site_apps: true,
            } satisfies PostHogConfig

            expect(siteAppsInstance.isEnabled).toBe(true)
        })

        it('sets enabled to false when opt_in_site_apps is false', () => {
            posthog.config = {
                ...defaultConfig,
                opt_in_site_apps: false,
            } satisfies PostHogConfig

            siteAppsInstance = new SiteApps(posthog)

            expect(siteAppsInstance.isEnabled).toBe(false)
        })

        it('initializes missedInvocations, loaded, appsLoading correctly', () => {
            expect(siteAppsInstance['_bufferedInvocations']).toEqual([])
            expect(siteAppsInstance.apps).toEqual({})
        })
    })

    describe('init', () => {
        it('adds eventCollector as a capture hook', () => {
            expect(siteAppsInstance['_stopBuffering']).toBeUndefined()
            siteAppsInstance.initialize()

            expect(posthog._addCaptureHook).toHaveBeenCalledWith(expect.any(Function))
            expect(siteAppsInstance['_stopBuffering']).toEqual(expect.any(Function))
        })

        it('does not add eventCollector as a capture hook if disabled', () => {
            posthog.config.opt_in_site_apps = false
            siteAppsInstance.initialize()

            expect(posthog._addCaptureHook).not.toHaveBeenCalled()
            expect(siteAppsInstance['_stopBuffering']).toBeUndefined()
        })
    })

    describe('eventCollector', () => {
        beforeEach(() => {
            siteAppsInstance.initialize()
        })

        it('collects events if enabled after init', () => {
            emitCaptureEvent?.('test_event', { event: 'test_event', properties: { prop1: 'value1' } } as any)

            expect(siteAppsInstance['_bufferedInvocations']).toMatchInlineSnapshot(`
[
  {
    "event": {
      "distinct_id": undefined,
      "elements_chain": "",
      "event": "test_event",
      "properties": {
        "prop1": "value1",
      },
    },
    "groups": {},
    "person": {
      "properties": undefined,
    },
  },
]
`)
        })

        it('trims missedInvocations to last 990 when exceeding 1000', () => {
            siteAppsInstance['_bufferedInvocations'] = Array.from({ length: 1000 }, (_, index) => ({
                marker: index,
            })) as any

            emitCaptureEvent?.('test_event', { event: 'test_event', properties: { prop1: 'value1' } } as any)

            expect(siteAppsInstance['_bufferedInvocations'].length).toBe(991)
            expect(siteAppsInstance['_bufferedInvocations'].slice(0, 990)).toEqual(
                Array.from({ length: 990 }, (_, index) => ({ marker: index + 10 }))
            )
            expect(siteAppsInstance['_bufferedInvocations'][990]).toMatchObject({ event: { event: 'test_event' } })
        })
    })

    describe('globalsForEvent', () => {
        it('throws an error if event is undefined', () => {
            expect(() => siteAppsInstance.globalsForEvent(undefined as any)).toThrow('Event payload is required')
        })

        it('constructs globals object correctly', () => {
            vi.spyOn(posthog, 'get_property').mockImplementation((key) => {
                if (key === '$groups') {
                    return { groupType: 'groupId' }
                } else if (key === '$stored_group_properties') {
                    return { groupType: { prop1: 'value1' } }
                } else if (key === '$stored_person_properties') {
                    return { personProp: 'personValue' }
                }
            })

            const eventPayload = {
                uuid: 'test_uuid',
                event: 'test_event',
                properties: {
                    prop1: 'value1',
                    distinct_id: 'test_distinct_id',
                    $elements_chain: 'elements_chain_value',
                },
                $set: { setProp: 'setValue' },
                $set_once: { setOnceProp: 'setOnceValue' },
            } as CaptureResult

            const globals = siteAppsInstance.globalsForEvent(eventPayload)

            expect(globals).toEqual({
                event: {
                    uuid: 'test_uuid',
                    event: 'test_event',
                    properties: {
                        $elements_chain: 'elements_chain_value',
                        prop1: 'value1',
                        distinct_id: 'test_distinct_id',
                        $set: { setProp: 'setValue' },
                        $set_once: { setOnceProp: 'setOnceValue' },
                    },
                    elements_chain: 'elements_chain_value',
                    distinct_id: 'test_distinct_id',
                },
                person: {
                    properties: { personProp: 'personValue' },
                },
                groups: {
                    groupType: {
                        id: 'groupId',
                        type: 'groupType',
                        properties: { prop1: 'value1' },
                    },
                },
            })
        })
    })

    describe('legacy site apps loading', () => {
        beforeEach(() => {
            posthog.config.opt_in_site_apps = true
            siteAppsInstance.initialize()
        })

        it('loads stops buffering if no site apps', () => {
            posthog.config.opt_in_site_apps = true
            siteAppsInstance.onRemoteConfig({ ok: true, config: {} as RemoteConfig })

            expect(removeCaptureHook).toHaveBeenCalled()
            expect(siteAppsInstance['_stopBuffering']).toBeUndefined()
            expect(assignableWindow.__PosthogExtensions__?.loadSiteApp).not.toHaveBeenCalled()
        })

        it('does not loads site apps if disabled', () => {
            posthog.config.opt_in_site_apps = false
            siteAppsInstance.onRemoteConfig({
                ok: true,
                config: {
                    siteApps: [
                        { id: '1', url: '/site_app/1' },
                        { id: '2', url: '/site_app/2' },
                    ],
                } as RemoteConfig,
            })

            expect(removeCaptureHook).toHaveBeenCalled()
            expect(siteAppsInstance['_stopBuffering']).toBeUndefined()
            expect(assignableWindow.__PosthogExtensions__?.loadSiteApp).not.toHaveBeenCalled()
        })

        it('does not load site apps if new global loader exists', () => {
            assignableWindow._POSTHOG_REMOTE_CONFIG = {
                [token]: {
                    config: {},
                    siteApps: [
                        {
                            id: '1',
                            init: vi.fn(() => {
                                return {
                                    processEvent: vi.fn(),
                                }
                            }),
                        },
                    ],
                },
            } as any
            siteAppsInstance.onRemoteConfig({
                ok: true,
                config: {
                    siteApps: [{ id: '1', url: '/site_app/1' }],
                } as RemoteConfig,
            })

            expect(assignableWindow.__PosthogExtensions__?.loadSiteApp).not.toHaveBeenCalled()
        })

        it('loads site apps if new global loader is not available', () => {
            siteAppsInstance.onRemoteConfig({
                ok: true,
                config: {
                    siteApps: [
                        { id: '1', url: '/site_app/1' },
                        { id: '2', url: '/site_app/2' },
                    ],
                } as RemoteConfig,
            })

            expect(removeCaptureHook).toHaveBeenCalled()
            expect(siteAppsInstance['_stopBuffering']).toBeUndefined()
            expect(assignableWindow.__PosthogExtensions__?.loadSiteApp).toHaveBeenCalledTimes(2)
            expect(assignableWindow.__PosthogExtensions__?.loadSiteApp).toHaveBeenCalledWith(
                posthog,
                '/site_app/1',
                expect.any(Function)
            )
            expect(assignableWindow.__PosthogExtensions__?.loadSiteApp).toHaveBeenCalledWith(
                posthog,
                '/site_app/2',
                expect.any(Function)
            )
        })
    })

    describe('onRemoteConfig', () => {
        interface AppConfig {
            posthog: PostHog
            callback: (success: boolean) => void
        }
        let appConfigs: (AppConfig & { processEvent: VitestMock })[] = []
        const init = (onInit?: (appConfig: AppConfig) => void) => {
            assignableWindow._POSTHOG_REMOTE_CONFIG = {
                [token]: {
                    config: {},
                    siteApps: [
                        {
                            id: '1',
                            init: vi.fn((config: AppConfig) => {
                                const processEvent = vi.fn()
                                appConfigs.push({ ...config, processEvent })
                                onInit?.(config)
                                return {
                                    processEvent,
                                }
                            }),
                        },
                        {
                            id: '2',
                            init: vi.fn((config: AppConfig) => {
                                const processEvent = vi.fn()
                                appConfigs.push({ ...config, processEvent })
                                onInit?.(config)
                                return {
                                    processEvent,
                                }
                            }),
                        },
                    ],
                },
            } as any

            siteAppsInstance.initialize()
        }

        beforeEach(() => {
            appConfigs = []
        })

        it('sets up the eventCaptured listener if site apps', () => {
            init()
            siteAppsInstance.onRemoteConfig({ ok: true, config: {} as RemoteConfig })
            expect(posthog.on).toHaveBeenCalledWith('eventCaptured', expect.any(Function))
        })

        describe('with require_subresource_integrity', () => {
            beforeEach(() => {
                posthog.config.require_subresource_integrity = true
                mockLogger.critical.mockClear()
            })

            it('does not run preloaded site apps even with opt_in_site_apps', () => {
                init()
                siteAppsInstance.onRemoteConfig({ ok: true, config: {} as RemoteConfig })

                expect(siteAppsInstance.isEnabled).toBe(false)
                expect(appConfigs).toEqual([])
                expect(siteAppsInstance.apps).toEqual({})
                expect(posthog._addCaptureHook).not.toHaveBeenCalled()
                expect(posthog.on).not.toHaveBeenCalled()
                expect(mockLogger.critical).toHaveBeenCalledTimes(1)
                expect(mockLogger.critical).toHaveBeenCalledWith(
                    'opt_in_site_apps is ignored: require_subresource_integrity disables site apps'
                )
            })

            it('does not load legacy site app URLs from remote config', () => {
                siteAppsInstance.initialize()
                siteAppsInstance.onRemoteConfig({
                    ok: true,
                    config: { siteApps: [{ id: 'sri', url: '/site_app/sri' }] } as RemoteConfig,
                })

                expect(assignableWindow.__PosthogExtensions__?.loadSiteApp).not.toHaveBeenCalled()
                expect(assignableWindow['__$$ph_site_app_sri']).toBeUndefined()
            })

            it('does not warn when site apps were not requested', () => {
                posthog.config.opt_in_site_apps = false
                siteAppsInstance.initialize()

                expect(mockLogger.critical).not.toHaveBeenCalled()
            })
        })

        it('does not sets up the eventCaptured listener if no site apps', () => {
            init()
            assignableWindow._POSTHOG_REMOTE_CONFIG = {
                [token]: {
                    config: {},
                    siteApps: [],
                },
            } as any
            siteAppsInstance.onRemoteConfig({ ok: true, config: {} as RemoteConfig })
            expect(posthog.on).not.toHaveBeenCalled()
        })

        it('loads site apps via the window object if defined', () => {
            init()
            siteAppsInstance.onRemoteConfig({ ok: true, config: {} as RemoteConfig })
            expect(appConfigs[0]).toBeDefined()
            expect(siteAppsInstance.apps['1']).toEqual({
                errored: false,
                loaded: false,
                processedBuffer: false,
                id: '1',
                processEvent: expect.any(Function),
            })

            appConfigs[0].callback(true)

            expect(siteAppsInstance.apps['1']).toEqual({
                errored: false,
                loaded: true,
                processedBuffer: false,
                id: '1',
                processEvent: expect.any(Function),
            })
        })

        it('prepares style elements appended during site app init', () => {
            posthog.config.prepare_external_dependency_stylesheet = vi.fn((stylesheet) => {
                stylesheet.nonce = 'style-nonce'
                return stylesheet
            })
            init(({ callback }) => {
                const host = document.createElement('div')
                const shadow = host.attachShadow({ mode: 'open' })
                const styleElement = Object.assign(document.createElement('style'), {
                    innerText: '.foo { color: red; }',
                })
                shadow.append(styleElement)
                document.body.appendChild(host)
                callback(true)
            })

            siteAppsInstance.onRemoteConfig({ ok: true, config: {} as RemoteConfig })

            const styleElement = document.body.querySelector('div')?.shadowRoot?.querySelector('style')
            expect(posthog.config.prepare_external_dependency_stylesheet).toHaveBeenCalledWith(styleElement)
            expect(styleElement?.nonce).toBe('style-nonce')
        })

        it('prepares style elements inserted with related DOM APIs', () => {
            const insertedStyles: HTMLStyleElement[] = []
            const stylesInsertedPerAppInit = 6
            posthog.config.prepare_external_dependency_stylesheet = vi.fn((stylesheet) => {
                stylesheet.nonce = 'style-nonce'
                return stylesheet
            })
            init(({ callback }) => {
                const host = document.createElement('div')
                document.body.appendChild(host)

                const prependedStyle = document.createElement('style')
                host.prepend(prependedStyle)

                const replacementStyle = document.createElement('style')
                const replacedStyle = document.createElement('style')
                host.replaceChild(replacementStyle, prependedStyle)
                replacementStyle.replaceWith(replacedStyle)

                const beforeStyle = document.createElement('style')
                const afterStyle = document.createElement('style')
                const adjacentStyle = document.createElement('style')
                host.before(beforeStyle)
                host.after(afterStyle)
                host.insertAdjacentElement('afterbegin', adjacentStyle)

                insertedStyles.push(
                    prependedStyle,
                    replacementStyle,
                    replacedStyle,
                    beforeStyle,
                    afterStyle,
                    adjacentStyle
                )
                callback(true)
            })

            siteAppsInstance.onRemoteConfig({ ok: true, config: {} as RemoteConfig })

            const expectedStyleCount = stylesInsertedPerAppInit * appConfigs.length
            const expectedAttachedStyleCount = 4 * appConfigs.length
            expect(insertedStyles).toHaveLength(expectedStyleCount)
            expect(insertedStyles.every((styleElement) => styleElement.nonce === 'style-nonce')).toBe(true)
            expect(document.body.querySelectorAll('style[nonce="style-nonce"]')).toHaveLength(
                expectedAttachedStyleCount
            )
        })

        it('prepares style elements appended before async init callbacks complete', () => {
            const finishInit: (() => HTMLStyleElement)[] = []
            posthog.config.prepare_external_dependency_stylesheet = vi.fn((stylesheet) => {
                stylesheet.nonce = 'style-nonce'
                return stylesheet
            })
            init(({ callback }) => {
                finishInit.push(() => {
                    const styleElement = document.createElement('style')
                    document.body.append(styleElement)
                    callback(true)
                    return styleElement
                })
            })

            siteAppsInstance.onRemoteConfig({ ok: true, config: {} as RemoteConfig })

            const secondAppStyle = finishInit[1]()
            const stillPendingStyle = document.createElement('style')
            document.body.append(stillPendingStyle)
            const firstAppStyle = finishInit[0]()
            const afterCallbacksStyle = document.createElement('style')
            document.body.append(afterCallbacksStyle)

            expect(secondAppStyle.nonce).toBe('style-nonce')
            expect(stillPendingStyle.nonce).toBe('style-nonce')
            expect(firstAppStyle.nonce).toBe('style-nonce')
            expect(afterCallbacksStyle.nonce).toBe('')
        })

        it('does not replace DOM insertion methods when no prepare hooks are configured', () => {
            const win = document.defaultView as Window & typeof globalThis
            const originalMethods = [
                ['Node.appendChild', win.Node.prototype.appendChild],
                ['Node.insertBefore', win.Node.prototype.insertBefore],
                ['Node.replaceChild', win.Node.prototype.replaceChild],
                ['Element.append', win.Element.prototype.append],
                ['Element.prepend', win.Element.prototype.prepend],
                ['Element.before', win.Element.prototype.before],
                ['Element.after', win.Element.prototype.after],
                ['Element.replaceWith', win.Element.prototype.replaceWith],
                ['Element.insertAdjacentElement', win.Element.prototype.insertAdjacentElement],
            ] as const
            const currentMethods = () =>
                [
                    ['Node.appendChild', win.Node.prototype.appendChild],
                    ['Node.insertBefore', win.Node.prototype.insertBefore],
                    ['Node.replaceChild', win.Node.prototype.replaceChild],
                    ['Element.append', win.Element.prototype.append],
                    ['Element.prepend', win.Element.prototype.prepend],
                    ['Element.before', win.Element.prototype.before],
                    ['Element.after', win.Element.prototype.after],
                    ['Element.replaceWith', win.Element.prototype.replaceWith],
                    ['Element.insertAdjacentElement', win.Element.prototype.insertAdjacentElement],
                ] as const
            const expectMethodsUnchanged = () => {
                currentMethods().forEach(([name, method], index) => {
                    expect([name, method]).toEqual(originalMethods[index])
                })
            }

            init(({ callback }) => {
                expectMethodsUnchanged()
                callback(true)
            })

            siteAppsInstance.onRemoteConfig({ ok: true, config: {} as RemoteConfig })
            expectMethodsUnchanged()
        })

        it('prepares script elements appended while processing site app events', () => {
            posthog.config.prepare_external_dependency_script = vi.fn((script) => {
                script.nonce = 'script-nonce'
                return script
            })
            const targets: Array<[object, string]> = [
                [Node.prototype, 'appendChild'],
                [Node.prototype, 'insertBefore'],
                [Node.prototype, 'replaceChild'],
                ...['append', 'prepend', 'before', 'after', 'replaceWith', 'insertAdjacentElement'].map(
                    (key) => [Element.prototype, key] as [object, string]
                ),
            ]
            const descriptors = targets.map(([owner, key]) => Object.getOwnPropertyDescriptor(owner, key))
            const expectRestored = () =>
                targets.forEach(([owner, key], index) =>
                    expect(Object.getOwnPropertyDescriptor(owner, key)).toEqual(descriptors[index])
                )
            try {
                init(({ callback }) => callback(true))
                siteAppsInstance.onRemoteConfig({ ok: true, config: {} as RemoteConfig })
                expectRestored()
                appConfigs[0].processEvent.mockImplementation(() => {
                    const script = document.createElement('script')
                    document.head.append(script)
                })

                const eventCaptured = (posthog.on as VitestMock).mock.calls[0][1]
                eventCaptured({ event: 'test_event', properties: {} } as CaptureResult)

                const scriptElement = document.head.querySelector('script')
                expect(posthog.config.prepare_external_dependency_script).toHaveBeenCalledWith(scriptElement)
                expect(scriptElement?.nonce).toBe('script-nonce')
                expectRestored()
            } finally {
                targets.forEach(([owner, key], index) => {
                    const descriptor = descriptors[index]
                    if (descriptor) Object.defineProperty(owner, key, descriptor)
                    else delete (owner as any)[key]
                })
            }
        })

        it('marks site app as errored if callback fails', () => {
            init()
            siteAppsInstance.onRemoteConfig({ ok: true, config: {} as RemoteConfig })
            expect(appConfigs[0]).toBeDefined()
            expect(siteAppsInstance.apps['1']).toMatchObject({
                errored: false,
                loaded: false,
                processedBuffer: false,
            })

            appConfigs[0].callback(false)

            expect(siteAppsInstance.apps['1']).toMatchObject({
                errored: true,
                loaded: true,
                processedBuffer: false,
            })
        })

        it('calls the processEvent method if it exists and events are buffered', () => {
            init()
            emitCaptureEvent?.('test_event1', { event: 'test_event1' } as any)
            siteAppsInstance.onRemoteConfig({ ok: true, config: {} as RemoteConfig })
            emitCaptureEvent?.('test_event2', { event: 'test_event2' } as any)
            expect(siteAppsInstance['_bufferedInvocations'].length).toBe(2)
            appConfigs[0].callback(true)

            expect(siteAppsInstance.apps['1'].processEvent).toHaveBeenCalledTimes(2)
            expect(siteAppsInstance.apps['1'].processEvent).toHaveBeenCalledWith(
                siteAppsInstance.globalsForEvent({ event: 'test_event1' } as any)
            )
            expect(siteAppsInstance.apps['1'].processEvent).toHaveBeenCalledWith(
                siteAppsInstance.globalsForEvent({ event: 'test_event2' } as any)
            )
        })

        it('clears the buffer after all apps are loaded, when succeeding async', () => {
            init()
            emitCaptureEvent?.('test_event1', { event: 'test_event1' } as any)
            emitCaptureEvent?.('test_event2', { event: 'test_event2' } as any)
            expect(siteAppsInstance['_bufferedInvocations'].length).toBe(2)

            siteAppsInstance.onRemoteConfig({ ok: true, config: {} as RemoteConfig })
            appConfigs[0].callback(true)
            expect(siteAppsInstance['_bufferedInvocations'].length).toBe(2)
            appConfigs[1].callback(true)
            expect(siteAppsInstance['_bufferedInvocations'].length).toBe(0)

            expect(siteAppsInstance.apps['1'].processEvent).toHaveBeenCalledTimes(2)
            expect(siteAppsInstance.apps['2'].processEvent).toHaveBeenCalledTimes(2)
        })

        it('clears the buffer after all apps are loaded, when succeeding sync', () => {
            init(({ callback }) => {
                callback(true)
            })
            emitCaptureEvent?.('test_event1', { event: 'test_event1' } as any)
            emitCaptureEvent?.('test_event2', { event: 'test_event2' } as any)
            expect(siteAppsInstance['_bufferedInvocations'].length).toBe(2)

            siteAppsInstance.onRemoteConfig({ ok: true, config: {} as RemoteConfig })
            expect(siteAppsInstance['_bufferedInvocations'].length).toBe(0)

            expect(siteAppsInstance.apps['1'].processEvent).toHaveBeenCalledTimes(2)
            expect(siteAppsInstance.apps['2'].processEvent).toHaveBeenCalledTimes(2)
        })

        it('logs error if site apps are disabled but response contains site apps', () => {
            init()
            posthog.config.opt_in_site_apps = false
            assignableWindow.POSTHOG_DEBUG = true

            siteAppsInstance.onRemoteConfig({ ok: true, config: {} as RemoteConfig })

            expect(mockLogger.error).toHaveBeenCalledWith(
                'PostHog site apps are disabled. Enable the "opt_in_site_apps" config to proceed.'
            )
            expect(siteAppsInstance.apps).toEqual({})
        })

        it('does not re-initialize apps or stack eventCaptured listeners when onRemoteConfig is called again', () => {
            init()

            siteAppsInstance.onRemoteConfig({ ok: true, config: {} as RemoteConfig })
            siteAppsInstance.onRemoteConfig({ ok: true, config: {} as RemoteConfig })

            expect(assignableWindow._POSTHOG_REMOTE_CONFIG?.[token]?.siteApps?.[0].init).toHaveBeenCalledTimes(1)
            expect(assignableWindow._POSTHOG_REMOTE_CONFIG?.[token]?.siteApps?.[1].init).toHaveBeenCalledTimes(1)
            expect(posthog.on).toHaveBeenCalledTimes(1)
        })

        it('catches errors from buffered events on async load and stops buffering when all apps finish', () => {
            init()
            emitCaptureEvent?.('test_event1', { event: 'test_event1' } as any)
            siteAppsInstance.onRemoteConfig({ ok: true, config: {} as RemoteConfig })

            appConfigs[0].processEvent.mockImplementation(() => {
                throw new Error('boom')
            })
            expect(() => appConfigs[0].callback(true)).not.toThrow()
            expect(siteAppsInstance.apps['1'].errored).toBe(true)
            expect(removeCaptureHook).not.toHaveBeenCalled()

            appConfigs[1].callback(true)
            expect(removeCaptureHook).toHaveBeenCalledTimes(1)
            expect(siteAppsInstance['_bufferedInvocations'].length).toBe(0)
        })

        it('stops buffering when the last async app throws while processing buffered events', () => {
            init()
            emitCaptureEvent?.('test_event1', { event: 'test_event1' } as any)
            siteAppsInstance.onRemoteConfig({ ok: true, config: {} as RemoteConfig })

            appConfigs[0].callback(true)
            expect(removeCaptureHook).not.toHaveBeenCalled()

            appConfigs[1].processEvent.mockImplementation(() => {
                throw new Error('async boom')
            })
            expect(() => appConfigs[1].callback(true)).not.toThrow()
            expect(siteAppsInstance.apps['2'].errored).toBe(true)
            expect(removeCaptureHook).toHaveBeenCalledTimes(1)
            expect(siteAppsInstance['_bufferedInvocations'].length).toBe(0)
        })

        it('stops buffering when the last synchronous app throws while processing buffered events', () => {
            init(({ callback }) => {
                callback(true)
            })
            emitCaptureEvent?.('test_event1', { event: 'test_event1' } as any)
            const loaders = assignableWindow._POSTHOG_REMOTE_CONFIG?.[token]?.siteApps as any[]
            loaders[1].init = vi.fn(({ callback }: AppConfig) => {
                callback(true)
                return {
                    processEvent: vi.fn(() => {
                        throw new Error('sync boom')
                    }),
                }
            })

            siteAppsInstance.onRemoteConfig({ ok: true, config: {} as RemoteConfig })

            expect(siteAppsInstance.apps['2'].errored).toBe(true)
            expect(removeCaptureHook).toHaveBeenCalledTimes(1)
            expect(siteAppsInstance['_bufferedInvocations'].length).toBe(0)
        })

        it('does not replay buffered events twice if callback(true) is invoked more than once', () => {
            init()
            emitCaptureEvent?.('test_event1', { event: 'test_event1' } as any)
            siteAppsInstance.onRemoteConfig({ ok: true, config: {} as RemoteConfig })

            appConfigs[0].callback(true)
            appConfigs[0].callback(true)

            expect(siteAppsInstance.apps['1'].processEvent).toHaveBeenCalledTimes(1)
        })

        it('ignores callback(true) after callback(false)', () => {
            init()
            emitCaptureEvent?.('test_event1', { event: 'test_event1' } as any)
            siteAppsInstance.onRemoteConfig({ ok: true, config: {} as RemoteConfig })

            appConfigs[0].callback(false)
            appConfigs[0].callback(true)

            expect(siteAppsInstance.apps['1'].errored).toBe(true)
            expect(siteAppsInstance.apps['1'].processEvent).not.toHaveBeenCalled()
        })

        it('does not reset errored or replay again on duplicate callback(true) after replay error', () => {
            init()
            emitCaptureEvent?.('test_event1', { event: 'test_event1' } as any)
            siteAppsInstance.onRemoteConfig({ ok: true, config: {} as RemoteConfig })

            appConfigs[0].processEvent.mockImplementationOnce(() => {
                throw new Error('transient boom')
            })
            expect(() => appConfigs[0].callback(true)).not.toThrow()
            appConfigs[0].callback(true)

            expect(siteAppsInstance.apps['1'].errored).toBe(true)
            expect(siteAppsInstance.apps['1'].processEvent).toHaveBeenCalledTimes(1)
        })

        it('ignores stray async callback(true) after synchronous loader.init throw', () => {
            init()
            emitCaptureEvent?.('test_event1', { event: 'test_event1' } as any)
            const loaders = assignableWindow._POSTHOG_REMOTE_CONFIG?.[token]?.siteApps as any[]
            let strayCallback: ((success: boolean) => void) | undefined
            loaders[0].init = vi.fn(({ callback }: AppConfig) => {
                strayCallback = callback
                throw new Error('init boom')
            })

            siteAppsInstance.onRemoteConfig({ ok: true, config: {} as RemoteConfig })
            strayCallback?.(true)
            appConfigs[0].callback(true) // app '2' finishes

            expect(siteAppsInstance.apps['1'].errored).toBe(true)
            expect(removeCaptureHook).toHaveBeenCalledTimes(1)
            expect(siteAppsInstance['_bufferedInvocations'].length).toBe(0)
        })

        it('marks app errored and stops buffering when loader.init calls callback(true) then throws', () => {
            init()
            emitCaptureEvent?.('test_event1', { event: 'test_event1' } as any)
            assignableWindow._POSTHOG_REMOTE_CONFIG = {
                [token]: {
                    config: {},
                    siteApps: [
                        {
                            id: '1',
                            init: vi.fn(({ callback }: AppConfig) => {
                                callback(true)
                                throw new Error('init boom after callback')
                            }),
                        },
                    ],
                },
            } as any

            siteAppsInstance.onRemoteConfig({ ok: true, config: {} as RemoteConfig })

            expect(siteAppsInstance.apps['1'].errored).toBe(true)
            expect(siteAppsInstance.apps['1'].processEvent).toBeUndefined()
            expect(removeCaptureHook).toHaveBeenCalledTimes(1)
            expect(siteAppsInstance['_bufferedInvocations'].length).toBe(0)
        })

        it('stops buffering when loader.init throws synchronously', () => {
            init()
            emitCaptureEvent?.('test_event1', { event: 'test_event1' } as any)
            assignableWindow._POSTHOG_REMOTE_CONFIG = {
                [token]: {
                    config: {},
                    siteApps: [
                        {
                            id: '1',
                            init: vi.fn(() => {
                                throw new Error('init boom')
                            }),
                        },
                    ],
                },
            } as any

            siteAppsInstance.onRemoteConfig({ ok: true, config: {} as RemoteConfig })

            expect(siteAppsInstance.apps['1'].errored).toBe(true)
            expect(removeCaptureHook).toHaveBeenCalledTimes(1)
            expect(siteAppsInstance['_bufferedInvocations'].length).toBe(0)
        })

        it('initializes only newly added apps on repeated onRemoteConfig calls', () => {
            init()
            siteAppsInstance.onRemoteConfig({ ok: true, config: {} as RemoteConfig })
            const thirdInit = vi.fn(({ callback }: AppConfig) => {
                callback(true)
                return { processEvent: vi.fn() }
            })
            assignableWindow._POSTHOG_REMOTE_CONFIG?.[token]?.siteApps?.push({
                id: '3',
                init: thirdInit,
            } as any)

            siteAppsInstance.onRemoteConfig({ ok: true, config: {} as RemoteConfig })

            expect(assignableWindow._POSTHOG_REMOTE_CONFIG?.[token]?.siteApps?.[0].init).toHaveBeenCalledTimes(1)
            expect(assignableWindow._POSTHOG_REMOTE_CONFIG?.[token]?.siteApps?.[1].init).toHaveBeenCalledTimes(1)
            expect(thirdInit).toHaveBeenCalledTimes(1)
            expect(posthog.on).toHaveBeenCalledTimes(1)
        })

        it.each([false, true])(
            'does not leave buffering stuck when onRemoteConfig runs before initialize and replays (callback=%s)',
            (success) => {
                assignableWindow._POSTHOG_REMOTE_CONFIG = {
                    [token]: {
                        config: {},
                        siteApps: [
                            {
                                id: '1',
                                init: vi.fn(({ callback }: AppConfig) => {
                                    callback(success)
                                    return { processEvent: vi.fn() }
                                }),
                            },
                        ],
                    },
                } as any

                siteAppsInstance.onRemoteConfig({ ok: true, config: {} as RemoteConfig })
                siteAppsInstance.initialize()
                emitCaptureEvent?.('test_event1', { event: 'test_event1' } as any)
                siteAppsInstance.onRemoteConfig({ ok: true, config: {} as RemoteConfig })

                expect(posthog._addCaptureHook).not.toHaveBeenCalled()
                expect(siteAppsInstance['_stopBuffering']).toBeUndefined()
                expect(siteAppsInstance['_bufferedInvocations'].length).toBe(0)
                expect(assignableWindow._POSTHOG_REMOTE_CONFIG?.[token]?.siteApps?.[0].init).toHaveBeenCalledTimes(1)
                expect(posthog.on).toHaveBeenCalledTimes(1)
            }
        )
    })
})
