import { RequestRouter } from '../../utils/request-router'
import { assignableWindow } from '../../utils/globals'
import { PostHog } from '../../posthog-core'
import '../../entrypoints/external-scripts-loader'

const BUILT_RECORDER = `sha384-${'B'.repeat(64)}`
const BUILT_SURVEYS = `sha384-${'S'.repeat(64)}`
const OTHER_HASH = `sha384-${'P'.repeat(64)}`
const INTEGRITY_FILE_HASH = `sha384-${'I'.repeat(64)}`

const builtIn = vi.hoisted(() => ({ hash: '' }))

vi.mock('../../utils/extension-integrity', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    get EXTENSION_INTEGRITY_FILE_HASH() {
        return builtIn.hash
    },
}))

describe('external-scripts-loader', () => {
    afterEach(() => {
        vi.useRealTimers()
        document!.getElementsByTagName('html')![0].innerHTML = ''
    })

    describe('loadScript', () => {
        const mockPostHog = {
            config: {
                api_host: 'https://us.posthog.com',
                external_scripts_inject_target: 'body',
            },
            version: '1.0.0',
        } as PostHog
        mockPostHog.requestRouter = new RequestRouter(mockPostHog)

        const callback = vi.fn()
        beforeEach(() => {
            callback.mockClear()
            mockPostHog.config.api_host = 'https://us.posthog.com'
            mockPostHog.config.strict_script_versioning = false
            mockPostHog.config.asset_host = null
            mockPostHog.config.disable_external_dependency_loading = false
            mockPostHog.config.external_scripts_inject_target = 'body'
            delete mockPostHog.config.prepare_external_dependency_script
            delete mockPostHog.config.__preview_external_dependency_versioned_paths
        })

        it('appends scripts to body by default', () => {
            const existingBodyScript = document!.createElement('script')
            existingBodyScript.id = 'framework-bundle'
            document!.body.appendChild(existingBodyScript)

            assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'recorder', callback)

            const bodyScripts = document!.querySelectorAll<HTMLScriptElement>('body > script')
            expect(bodyScripts.length).toBe(2)
            expect(bodyScripts[0].src).toContain('recorder.js')
            expect(bodyScripts[1].id).toBe('framework-bundle')

            expect(document!.querySelectorAll('head > script').length).toBe(0)
        })

        it('appends scripts to head when configured', () => {
            mockPostHog.config.external_scripts_inject_target = 'head'

            const existingBodyScript = document!.createElement('script')
            existingBodyScript.id = 'framework-bundle'
            document!.body.appendChild(existingBodyScript)

            assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'recorder', callback)

            const bodyScripts = document!.querySelectorAll('body > script')
            expect(bodyScripts.length).toBe(1)
            expect(bodyScripts[0].id).toBe('framework-bundle')

            const headScripts = document!.querySelectorAll<HTMLScriptElement>('head > script')
            expect(headScripts.length).toBe(1)
            expect(headScripts[0].src).toContain('recorder.js')

            mockPostHog.config.external_scripts_inject_target = 'body'
        })

        it('does not add duplicate scripts when api_host is a relative path', () => {
            // a reverse-proxied host, which endpointFor returns as a relative URL
            mockPostHog.config.api_host = '/ingest'

            assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'recorder', callback)
            assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'recorder', callback)

            const scripts = document!.getElementsByTagName('script')
            expect(scripts).toHaveLength(1)
            expect(scripts[0].src).toBe(`${document!.baseURI.replace(/\/$/, '')}/ingest/static/recorder.js?v=1.0.0`)

            scripts[0].dispatchEvent(new Event('load'))
            expect(callback).toHaveBeenCalledTimes(2)
        })

        it('does not add duplicate scripts', () => {
            assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'recorder', callback)
            assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'recorder', callback)

            const scripts = document!.getElementsByTagName('script')
            expect(scripts.length).toBe(1)
            expect(scripts[0].src).toMatchInlineSnapshot(`"https://us-assets.i.posthog.com/static/recorder.js?v=1.0.0"`)

            scripts[0].dispatchEvent(new Event('load'))
            expect(callback).toHaveBeenCalledTimes(2)
        })

        it('does not add duplicate scripts when called before the document body exists', () => {
            const body = document!.body
            body.remove()
            const firstCallback = vi.fn()
            const secondCallback = vi.fn()

            assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'recorder', firstCallback)
            assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'recorder', secondCallback)
            document!.documentElement.appendChild(body)
            document!.dispatchEvent(new Event('DOMContentLoaded'))

            const scripts = document!.getElementsByTagName('script')
            expect(scripts).toHaveLength(1)
            scripts[0].dispatchEvent(new Event('load'))
            expect(firstCallback).toHaveBeenCalledTimes(1)
            expect(secondCallback).toHaveBeenCalledTimes(1)
        })

        it.each([false, true, 'fallback'] as const)(
            'cancels a pending insertion once after set_config disables loading (%s)',
            (strictScriptVersioning) => {
                const posthog = new PostHog()
                posthog.set_config({ strict_script_versioning: strictScriptVersioning })
                const body = document!.body
                body.remove()

                assignableWindow.__PosthogExtensions__.loadExternalDependency(posthog, 'recorder', callback)
                posthog.set_config({ disable_external_dependency_loading: true })
                document!.documentElement.appendChild(body)
                document!.dispatchEvent(new Event('DOMContentLoaded'))
                document!.dispatchEvent(new Event('DOMContentLoaded'))

                expect(document!.getElementsByTagName('script')).toHaveLength(0)
                expect(callback).toHaveBeenCalledTimes(1)
                expect(callback).toHaveBeenCalledWith('Loading of external scripts is disabled')
            }
        )

        it('cancels a pending fallback insertion after set_config disables loading', () => {
            const posthog = new PostHog()
            posthog.set_config({ strict_script_versioning: 'fallback', external_scripts_inject_target: 'body' })
            assignableWindow.__PosthogExtensions__.loadExternalDependency(posthog, 'recorder', callback)
            const script = document!.getElementsByTagName('script')[0]
            const body = document!.body
            body.remove()
            script.remove()
            script.dispatchEvent(new Event('error'))
            posthog.set_config({ disable_external_dependency_loading: true })
            document!.documentElement.appendChild(body)
            document!.dispatchEvent(new Event('DOMContentLoaded'))
            document!.dispatchEvent(new Event('DOMContentLoaded'))

            expect(document!.getElementsByTagName('script')).toHaveLength(0)
            expect(callback).toHaveBeenCalledTimes(1)
            expect(callback).toHaveBeenCalledWith('Loading of external scripts is disabled')
        })

        it.each(['loading', 'loaded', 'failed'])(
            'checks a requesting instance hook before reusing a %s script',
            (state) => {
                const firstCallback = vi.fn()
                assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'recorder', firstCallback)
                const existingScript = document!.getElementsByTagName('script')[0]
                if (state !== 'loading') {
                    existingScript.dispatchEvent(new Event(state === 'loaded' ? 'load' : 'error'))
                }
                const rejectScript = vi.fn((_script: HTMLScriptElement): HTMLScriptElement | null => null)
                const requestingPostHog = new PostHog()
                requestingPostHog.version = mockPostHog.version
                requestingPostHog.set_config({
                    ...mockPostHog.config,
                    prepare_external_dependency_script: rejectScript,
                })

                assignableWindow.__PosthogExtensions__.loadExternalDependency(requestingPostHog, 'recorder', callback)
                existingScript.dispatchEvent(new Event('load'))

                expect(rejectScript).toHaveBeenCalledTimes(1)
                expect(rejectScript.mock.calls[0][0]).not.toBe(existingScript)
                expect(callback).toHaveBeenCalledTimes(1)
                expect(callback).toHaveBeenCalledWith('prepare_external_dependency_script returned null')
                expect(document!.getElementsByTagName('script')).toHaveLength(1)
            }
        )

        it.each(
            (['integrity', 'crossOrigin', 'nonce'] as const).flatMap((attribute) =>
                [false, true].map((alreadyLoaded) => ({ attribute, alreadyLoaded }))
            )
        )(
            'rejects incompatible $attribute without mutating the shared script or falling back (loaded: $alreadyLoaded)',
            ({ attribute, alreadyLoaded }) => {
                mockPostHog.config.strict_script_versioning = 'fallback'
                assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'recorder', vi.fn())
                const existingScript = document!.getElementsByTagName('script')[0]
                const originalValue = existingScript[attribute]
                if (alreadyLoaded) {
                    existingScript.dispatchEvent(new Event('load'))
                }
                const requestingPostHog = {
                    ...mockPostHog,
                    config: {
                        ...mockPostHog.config,
                        prepare_external_dependency_script: (script: HTMLScriptElement) => {
                            script[attribute] = attribute === 'crossOrigin' ? 'use-credentials' : 'pinned-value'
                            return script
                        },
                    },
                } as PostHog

                assignableWindow.__PosthogExtensions__.loadExternalDependency(requestingPostHog, 'recorder', callback)
                existingScript.dispatchEvent(new Event('load'))

                expect(existingScript[attribute]).toBe(originalValue)
                expect(document!.getElementsByTagName('script')).toHaveLength(1)
                expect(callback).toHaveBeenCalledTimes(1)
                expect(callback).toHaveBeenCalledWith('Existing script conflicts with prepared script policy')
            }
        )

        it.each([false, true])('reuses same-policy rewritten relative URLs (already loaded: %s)', (alreadyLoaded) => {
            const prepare = vi.fn((script: HTMLScriptElement) => {
                script.src = '/approved/recorder.js'
                script.integrity = 'sha384-approved'
                script.crossOrigin = 'use-credentials'
                script.nonce = 'approved-nonce'
                return script
            })
            mockPostHog.config.api_host = '/ingest'
            mockPostHog.config.prepare_external_dependency_script = prepare
            const firstCallback = vi.fn()
            assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'recorder', firstCallback)
            const existingScript = document!.getElementsByTagName('script')[0]
            if (alreadyLoaded) {
                existingScript.dispatchEvent(new Event('load'))
            }
            const requestingPostHog = { ...mockPostHog, config: { ...mockPostHog.config } } as PostHog
            assignableWindow.__PosthogExtensions__.loadExternalDependency(requestingPostHog, 'recorder', callback)
            if (!alreadyLoaded) {
                existingScript.dispatchEvent(new Event('load'))
            }

            expect(prepare).toHaveBeenCalledTimes(2)
            expect(document!.getElementsByTagName('script')).toHaveLength(1)
            expect(firstCallback).toHaveBeenCalledTimes(1)
            expect(callback).toHaveBeenCalledTimes(1)
            expect(callback.mock.calls[0][0]).toBeUndefined()
        })

        it.each(['load', 'error'] as const)('shares same-policy %s results across instances', (eventType) => {
            mockPostHog.config.prepare_external_dependency_script = (script) => {
                script.integrity = 'sha384-approved'
                script.nonce = 'approved-nonce'
                return script
            }
            const firstCallback = vi.fn()
            const lateCallback = vi.fn()
            const requestingPostHog = { ...mockPostHog, config: { ...mockPostHog.config } } as PostHog
            assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'recorder', firstCallback)
            assignableWindow.__PosthogExtensions__.loadExternalDependency(requestingPostHog, 'recorder', callback)
            const event = new Event(eventType)
            document!.getElementsByTagName('script')[0].dispatchEvent(event)
            assignableWindow.__PosthogExtensions__.loadExternalDependency(requestingPostHog, 'recorder', lateCallback)

            expect(document!.getElementsByTagName('script')).toHaveLength(1)
            for (const loadCallback of [firstCallback, callback, lateCallback]) {
                expect(loadCallback).toHaveBeenCalledTimes(1)
                expect(loadCallback.mock.calls[0][0]).toBe(eventType === 'error' ? event : undefined)
            }
        })

        it('loads the approved rewritten URL instead of reusing the original URL', () => {
            assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'recorder', vi.fn())
            const originalScript = document!.getElementsByTagName('script')[0]
            const originalSrc = originalScript.src
            mockPostHog.config.prepare_external_dependency_script = (script) => {
                script.src = '/approved/recorder.js'
                return script
            }
            assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'recorder', callback)
            originalScript.dispatchEvent(new Event('load'))

            expect(originalScript.src).toBe(originalSrc)
            expect(callback).not.toHaveBeenCalled()
            const approvedScript = document!.querySelector<HTMLScriptElement>('script[src="/approved/recorder.js"]')!
            approvedScript.dispatchEvent(new Event('load'))
            expect(callback).toHaveBeenCalledTimes(1)
            expect(callback).toHaveBeenCalledWith(undefined, expect.any(Event))
        })

        it('rechecks disabled loading after preparation', () => {
            mockPostHog.config.prepare_external_dependency_script = (script) => {
                mockPostHog.config.disable_external_dependency_loading = true
                return script
            }
            assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'recorder', callback)

            expect(document!.getElementsByTagName('script')).toHaveLength(0)
            expect(callback).toHaveBeenCalledTimes(1)
            expect(callback).toHaveBeenCalledWith('Loading of external scripts is disabled')
        })

        it.each(['load', 'error'] as const)(
            'shares an existing head script %s before the body is available',
            (eventType) => {
                mockPostHog.config.external_scripts_inject_target = 'head'
                const firstCallback = vi.fn()
                const lateCallback = vi.fn()
                assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'recorder', firstCallback)
                const existingScript = document!.getElementsByTagName('script')[0]
                const body = document!.body
                body.remove()
                const prepare = vi.fn((script: HTMLScriptElement) => script)
                mockPostHog.config.prepare_external_dependency_script = prepare

                assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'recorder', callback)
                const event = new Event(eventType)
                existingScript.dispatchEvent(event)
                assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'recorder', lateCallback)

                expect(prepare).toHaveBeenCalledTimes(2)
                for (const loadCallback of [firstCallback, callback, lateCallback]) {
                    expect(loadCallback).toHaveBeenCalledTimes(1)
                    expect(loadCallback.mock.calls[0][0]).toBe(eventType === 'error' ? event : undefined)
                }
                document!.documentElement.appendChild(body)
                document!.dispatchEvent(new Event('DOMContentLoaded'))
                expect(document!.getElementsByTagName('script')).toHaveLength(1)
                expect(callback).toHaveBeenCalledTimes(1)
            }
        )

        it('waits for the body if preparation rewrites away from an existing head script', () => {
            mockPostHog.config.external_scripts_inject_target = 'head'
            assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'recorder', vi.fn())
            const body = document!.body
            body.remove()
            mockPostHog.config.prepare_external_dependency_script = (script) => {
                script.src = '/approved/recorder.js'
                return script
            }
            assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'recorder', callback)
            expect(document!.getElementsByTagName('script')).toHaveLength(1)
            expect(callback).not.toHaveBeenCalled()
            document!.documentElement.appendChild(body)
            document!.dispatchEvent(new Event('DOMContentLoaded'))

            expect(document!.getElementsByTagName('script')).toHaveLength(2)
            document!
                .querySelector<HTMLScriptElement>('script[src="/approved/recorder.js"]')!
                .dispatchEvent(new Event('load'))
            expect(callback).toHaveBeenCalledTimes(1)
            expect(callback).toHaveBeenCalledWith(undefined, expect.any(Event))
        })

        it('adds script when no preexisting scripts exist', () => {
            assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'recorder', callback)
            const scripts = document!.getElementsByTagName('script')

            expect(scripts.length).toBe(1)
            expect(scripts[0].type).toBe('text/javascript')
            expect(scripts[0].src).toMatchInlineSnapshot(`"https://us-assets.i.posthog.com/static/recorder.js?v=1.0.0"`)
        })

        it('calls callback with error on failure', () => {
            assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'recorder', callback)
            document!.getElementsByTagName('script')[0].onerror!('uh-oh')
            expect(callback).toHaveBeenCalledWith('uh-oh')
        })

        it('falls back to the legacy asset path when a versioned asset fails to load', () => {
            mockPostHog.config.strict_script_versioning = 'fallback'

            assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'recorder', callback)
            let scripts = document!.getElementsByTagName('script')
            expect(scripts[0].src).toBe('https://us-assets.i.posthog.com/static/1.0.0/recorder.js')

            scripts[0].dispatchEvent(new Event('error'))
            scripts = document!.getElementsByTagName('script')
            expect(scripts).toHaveLength(1)
            expect(scripts[0].src).toBe('https://us-assets.i.posthog.com/static/recorder.js?v=1.0.0')
            expect(callback).not.toHaveBeenCalled()

            scripts[0].dispatchEvent(new Event('load'))
            expect(callback).toHaveBeenCalledWith(undefined, expect.any(Event))
        })

        it('returns the legacy asset error when both paths fail to load', () => {
            mockPostHog.config.strict_script_versioning = 'fallback'

            assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'recorder', callback)
            document!.getElementsByTagName('script')[0].dispatchEvent(new Event('error'))
            document!.getElementsByTagName('script')[0].onerror!('legacy-error')

            expect(callback).toHaveBeenCalledWith('legacy-error')
        })

        it('coalesces concurrent callers across the fallback attempt', () => {
            mockPostHog.config.strict_script_versioning = 'fallback'
            const firstCallback = vi.fn()
            const secondCallback = vi.fn()
            const lateCallback = vi.fn()

            assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'recorder', firstCallback)
            assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'recorder', secondCallback)
            document!.getElementsByTagName('script')[0].dispatchEvent(new Event('error'))
            assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'recorder', lateCallback)

            const scripts = document!.getElementsByTagName('script')
            expect(scripts).toHaveLength(1)
            expect(scripts[0].src).toBe('https://us-assets.i.posthog.com/static/recorder.js?v=1.0.0')
            scripts[0].dispatchEvent(new Event('load'))

            for (const loadCallback of [firstCallback, secondCallback, lateCallback]) {
                expect(loadCallback).toHaveBeenCalledTimes(1)
                expect(loadCallback).toHaveBeenCalledWith(undefined, expect.any(Event))
            }
        })

        it('shares the terminal fallback error with concurrent and later callers', () => {
            mockPostHog.config.strict_script_versioning = 'fallback'
            const firstCallback = vi.fn()
            const secondCallback = vi.fn()
            const lateCallback = vi.fn()

            assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'recorder', firstCallback)
            assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'recorder', secondCallback)
            document!.getElementsByTagName('script')[0].dispatchEvent(new Event('error'))

            const fallbackScript = document!.getElementsByTagName('script')[0]
            fallbackScript.dispatchEvent(new Event('error'))
            assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'recorder', lateCallback)

            expect(document!.getElementsByTagName('script')).toHaveLength(1)
            for (const loadCallback of [firstCallback, secondCallback, lateCallback]) {
                expect(loadCallback).toHaveBeenCalledTimes(1)
                expect(loadCallback).toHaveBeenCalledWith(expect.any(Event))
            }
        })

        it('does not fall back when strict versioning is enabled', () => {
            mockPostHog.config.strict_script_versioning = true

            assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'recorder', callback)
            document!.getElementsByTagName('script')[0].dispatchEvent(new Event('error'))

            expect(document!.getElementsByTagName('script')).toHaveLength(1)
            expect(callback).toHaveBeenCalledWith(expect.any(Event))
        })

        it('does not fall back after a versioned asset loads successfully', () => {
            mockPostHog.config.strict_script_versioning = 'fallback'

            assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'recorder', callback)
            document!.getElementsByTagName('script')[0].dispatchEvent(new Event('load'))

            expect(document!.getElementsByTagName('script')).toHaveLength(1)
            expect(callback).toHaveBeenCalledWith(undefined, expect.any(Event))
        })

        it.each([
            [1726067100001, 1726067100000],
            [1726067399999, 1726067100000],
            [1726067400000, 1726067400000],
        ])('keeps the legacy toolbar cache-busting path by default at %s', (now, bucket) => {
            vi.useFakeTimers()
            vi.setSystemTime(now)
            assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'toolbar', callback)
            expect(document!.getElementsByTagName('script')[0].src).toBe(
                `https://us-assets.i.posthog.com/static/toolbar.js?v=1.0.0&t=${bucket}`
            )
        })

        it.each([
            [1726067100001, 1726067100000],
            [1726067399999, 1726067100000],
            [1726067400000, 1726067400000],
        ])('cache-busts the legacy toolbar path when falling back at %s', (now, bucket) => {
            vi.useFakeTimers()
            vi.setSystemTime(now)
            mockPostHog.config.strict_script_versioning = 'fallback'
            assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'toolbar', callback)
            document!.getElementsByTagName('script')[0].dispatchEvent(new Event('error'))
            expect(document!.getElementsByTagName('script')[0].src).toBe(
                `https://us-assets.i.posthog.com/static/toolbar.js?v=1.0.0&t=${bucket}`
            )
        })

        it.each([
            [
                'uses versioned asset paths on the normal asset host when strict_script_versioning is enabled',
                'https://us.posthog.com',
                { strict_script_versioning: true },
                'https://us-assets.i.posthog.com/static/1.0.0/recorder.js',
            ],
            [
                'uses a configured asset_host override for versioned asset paths',
                'https://us.posthog.com',
                { strict_script_versioning: true, asset_host: 'https://cdn-preview.example.com/' },
                'https://cdn-preview.example.com/static/1.0.0/recorder.js',
            ],
            [
                'uses a configured asset_host override for legacy asset paths',
                'https://us.posthog.com',
                { asset_host: 'https://cdn-preview.example.com/' },
                'https://cdn-preview.example.com/static/recorder.js?v=1.0.0',
            ],
            [
                'uses the custom asset host from endpointFor when strict_script_versioning is enabled',
                'https://my-proxy.example.com',
                { strict_script_versioning: true },
                'https://my-proxy.example.com/static/1.0.0/recorder.js',
            ],
        ])('%s', (_, apiHost, configOverrides, expectedSrc) => {
            const posthog = {
                config: {
                    api_host: apiHost,
                    external_scripts_inject_target: 'body',
                    ...configOverrides,
                },
                version: '1.0.0',
            } as PostHog
            posthog.requestRouter = new RequestRouter(posthog)

            assignableWindow.__PosthogExtensions__.loadExternalDependency(posthog, 'recorder', callback)

            expect(document!.getElementsByTagName('script')[0].src).toBe(expectedSrc)
        })

        it('uses eu-assets on the EU region', () => {
            const euPostHog = {
                config: {
                    api_host: 'https://eu.i.posthog.com',
                    external_scripts_inject_target: 'body',
                },
                version: '1.0.0',
            } as PostHog
            euPostHog.requestRouter = new RequestRouter(euPostHog)

            assignableWindow.__PosthogExtensions__.loadExternalDependency(euPostHog, 'recorder', callback)

            expect(document!.getElementsByTagName('script')[0].src).toBe(
                'https://eu-assets.i.posthog.com/static/recorder.js?v=1.0.0'
            )
        })

        it('allows adding nonce via prepare_external_dependency_script', () => {
            mockPostHog.config.prepare_external_dependency_script = (script) => {
                script.nonce = '123'
                return script
            }

            assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'toolbar', callback)
            expect(document!.getElementsByTagName('script')[0].nonce).toBe('123')

            delete mockPostHog.config.prepare_external_dependency_script
        })

        it('does not load script if prepare_external_dependency_script returns null', () => {
            mockPostHog.config.prepare_external_dependency_script = () => null

            assignableWindow.__PosthogExtensions__.loadExternalDependency(mockPostHog, 'toolbar', callback)
            expect(document!.getElementsByTagName('script').length).toBe(0)
            expect(callback).toHaveBeenCalledWith('prepare_external_dependency_script returned null')

            delete mockPostHog.config.prepare_external_dependency_script
        })
    })

    describe('remote-config loading', () => {
        const posthog = {
            config: {
                api_host: 'https://us.posthog.com',
                token: 'test-token',
                external_scripts_inject_target: 'body',
            },
            version: '1.0.0',
        } as PostHog
        posthog.requestRouter = new RequestRouter(posthog)

        const callback = vi.fn()
        beforeEach(() => {
            callback.mockClear()
        })

        it('loads remote-config from the token-specific path', () => {
            assignableWindow.__PosthogExtensions__.loadExternalDependency(posthog, 'remote-config', callback)

            const scripts = document!.getElementsByTagName('script')
            expect(scripts.length).toBe(1)
            expect(scripts[0].src).toBe('https://us-assets.i.posthog.com/array/test-token/config.js')
        })
    })

    describe('subresource integrity', () => {
        const callback = vi.fn()
        let posthog: PostHog
        const allScripts = () => Array.from(document!.getElementsByTagName('script'))
        const isIntegrityScript = (script: HTMLScriptElement) => script.src.endsWith('/extension-integrity.js')
        const integrityScripts = () => allScripts().filter(isIntegrityScript)
        // The requested extensions, without the extension-integrity.js that must load before them.
        const scripts = () => allScripts().filter((script) => !isIntegrityScript(script))

        let consoleError: ReturnType<typeof vi.spyOn>

        // jsdom has no native SRI support, so stand in for a browser that reflects the attribute.
        beforeAll(() => {
            Object.defineProperty(HTMLScriptElement.prototype, 'integrity', {
                configurable: true,
                get(this: HTMLScriptElement) {
                    return this.getAttribute('integrity') ?? ''
                },
                set(this: HTMLScriptElement, value: string) {
                    this.setAttribute('integrity', value)
                },
            })
        })

        afterAll(() => {
            delete (HTMLScriptElement.prototype as Partial<HTMLScriptElement>).integrity
        })

        beforeEach(() => {
            callback.mockClear()
            builtIn.hash = INTEGRITY_FILE_HASH
            delete assignableWindow.__PosthogExtensions__.extensionIntegrity
            consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
            posthog = {
                config: {
                    api_host: 'https://us.posthog.com',
                    token: 'test-token',
                    external_scripts_inject_target: 'body',
                    strict_script_versioning: 'fallback',
                    require_subresource_integrity: true,
                },
                version: '1.0.0',
            } as PostHog
            posthog.requestRouter = new RequestRouter(posthog)
        })

        afterEach(() => {
            consoleError.mockRestore()
        })

        type Kind = Parameters<typeof assignableWindow.__PosthogExtensions__.loadExternalDependency>[1]

        const request = (kind: Kind, instance = posthog, onLoaded: (error?: string | Event) => void = callback) =>
            assignableWindow.__PosthogExtensions__.loadExternalDependency(instance, kind, onLoaded)

        // Stands in for the browser running a verified extension-integrity.js.
        const runIntegrityFile = (
            script = integrityScripts()[0],
            version = '1.0.0',
            hashes: Record<string, string> = {
                'recorder.js': BUILT_RECORDER,
                'surveys.js': BUILT_SURVEYS,
                'conversations.js': 'sha384-~conversations.js~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~',
            }
        ) => {
            const extensions = assignableWindow.__PosthogExtensions__
            extensions.extensionIntegrity = { ...extensions.extensionIntegrity, [version]: hashes }
            script.dispatchEvent(new Event('load'))
        }

        const load = (kind: Kind) => {
            request(kind)
            if (integrityScripts()[0] && !assignableWindow.__PosthogExtensions__.extensionIntegrity) {
                runIntegrityFile()
            }
        }

        it('loads the exact-version path with the built-in hash and anonymous CORS', () => {
            load('recorder')

            expect(scripts()).toHaveLength(1)
            expect(scripts()[0].src).toBe('https://us-assets.i.posthog.com/static/1.0.0/recorder.js')
            expect(scripts()[0].integrity).toBe(BUILT_RECORDER)
            expect(scripts()[0].crossOrigin).toBe('anonymous')
            scripts()[0].dispatchEvent(new Event('load'))
            expect(callback).toHaveBeenCalledWith(undefined, expect.any(Event))
        })

        it('loads the integrity file once, verified, before any extension', () => {
            const surveysCallback = vi.fn()

            request('recorder')
            request('surveys', posthog, surveysCallback)

            expect(allScripts()).toHaveLength(1)
            const [script] = integrityScripts()
            expect(script.src).toBe('https://us-assets.i.posthog.com/static/1.0.0/extension-integrity.js')
            expect(script.integrity).toBe(INTEGRITY_FILE_HASH)
            expect(script.crossOrigin).toBe('anonymous')
            expect(callback).not.toHaveBeenCalled()

            runIntegrityFile()

            expect(integrityScripts()).toHaveLength(1)
            expect(
                scripts()
                    .map(({ src, integrity }) => [src, integrity])
                    .sort()
            ).toEqual([
                ['https://us-assets.i.posthog.com/static/1.0.0/recorder.js', BUILT_RECORDER],
                ['https://us-assets.i.posthog.com/static/1.0.0/surveys.js', BUILT_SURVEYS],
            ])
            scripts().forEach((extension) => extension.dispatchEvent(new Event('load')))
            expect(callback).toHaveBeenCalledTimes(1)
            expect(callback).toHaveBeenCalledWith(undefined, expect.any(Event))
            expect(surveysCallback).toHaveBeenCalledTimes(1)
            expect(surveysCallback).toHaveBeenCalledWith(undefined, expect.any(Event))
        })

        it.each([
            ['an unreplaced placeholder', `sha384-${'~extension-integrity.js'.padEnd(64, '~')}`],
            ['empty', ''],
        ])('fails closed without a request when the built-in hash is %s', (_, hash) => {
            builtIn.hash = hash

            request('recorder')

            expect(allScripts()).toHaveLength(0)
            expect(callback).toHaveBeenCalledTimes(1)
            expect(callback).toHaveBeenCalledWith('No integrity hash for extension-integrity.js')
            expect(consoleError).toHaveBeenCalledWith(
                expect.any(String),
                'No integrity hash for extension-integrity.js'
            )
        })

        it('fails every waiting request once when the integrity file fails, and retries it on the next request', () => {
            const surveysCallback = vi.fn()
            request('recorder')
            request('surveys', posthog, surveysCallback)
            const error = new Event('error')

            integrityScripts()[0].dispatchEvent(error)

            expect(allScripts()).toHaveLength(0)
            for (const loadCallback of [callback, surveysCallback]) {
                expect(loadCallback).toHaveBeenCalledTimes(1)
                expect(loadCallback).toHaveBeenCalledWith(error)
            }

            request('recorder')
            expect(integrityScripts()).toHaveLength(1)
            expect(integrityScripts()[0].integrity).toBe(INTEGRITY_FILE_HASH)
            runIntegrityFile()
            scripts()[0].dispatchEvent(new Event('load'))
            expect(scripts()[0].src).toBe('https://us-assets.i.posthog.com/static/1.0.0/recorder.js')
            expect(callback).toHaveBeenCalledTimes(2)
            expect(callback).toHaveBeenLastCalledWith(undefined, expect.any(Event))
            expect(surveysCallback).toHaveBeenCalledTimes(1)
        })

        it('does not loop when a caller retries from its failure callback', () => {
            const retry = vi.fn()
            request('recorder', posthog, () => request('recorder', posthog, retry))

            integrityScripts()[0].dispatchEvent(new Event('error'))

            expect(integrityScripts()).toHaveLength(1)
            expect(retry).not.toHaveBeenCalled()
        })

        it.each([
            ['the file sets no hashes', undefined],
            ['only another version set hashes', '2.0.0'],
        ])('fails closed when %s', (_, version) => {
            request('recorder')
            if (version) {
                runIntegrityFile(undefined, version)
            } else {
                integrityScripts()[0].dispatchEvent(new Event('load'))
            }

            expect(scripts()).toHaveLength(0)
            expect(callback).toHaveBeenCalledTimes(1)
            expect(callback).toHaveBeenCalledWith('No integrity hash for recorder.js')
        })

        it('keeps the hashes of several SDK versions on one page apart', () => {
            const newer = { ...posthog, version: '2.0.0' } as PostHog
            newer.requestRouter = new RequestRouter(newer)
            const newerCallback = vi.fn()

            request('recorder')
            request('recorder', newer, newerCallback)
            expect(
                integrityScripts()
                    .map(({ src }) => new URL(src).pathname)
                    .sort()
            ).toEqual(['/static/1.0.0/extension-integrity.js', '/static/2.0.0/extension-integrity.js'])
            const scriptOf = (version: string) => integrityScripts().find(({ src }) => src.includes(version))!
            runIntegrityFile(scriptOf('2.0.0'), '2.0.0', { 'recorder.js': OTHER_HASH })
            runIntegrityFile(scriptOf('1.0.0'))

            expect(
                scripts()
                    .map(({ src, integrity }) => [new URL(src).pathname, integrity])
                    .sort()
            ).toEqual([
                ['/static/1.0.0/recorder.js', BUILT_RECORDER],
                ['/static/2.0.0/recorder.js', OTHER_HASH],
            ])
        })

        it.each([false, true])(
            'rejects an unverified integrity file already on the page (already loaded: %s)',
            (alreadyLoaded) => {
                const existing = document!.createElement('script')
                existing.src = 'https://us-assets.i.posthog.com/static/1.0.0/extension-integrity.js'
                existing.crossOrigin = 'anonymous'
                document!.body.appendChild(existing)
                if (alreadyLoaded) {
                    ;(existing as any).__posthog_loading_callback_fired = true
                    assignableWindow.__PosthogExtensions__.extensionIntegrity = {
                        '1.0.0': { 'recorder.js': OTHER_HASH },
                    }
                }

                request('recorder')

                expect(allScripts()).toEqual([existing])
                expect(callback).toHaveBeenCalledTimes(1)
                expect(callback).toHaveBeenCalledWith('Existing script conflicts with prepared script policy')
            }
        )

        it('stops before the extension when loading is disabled while the integrity file loads', () => {
            request('recorder')
            posthog.config.disable_external_dependency_loading = true
            runIntegrityFile()

            expect(scripts()).toHaveLength(0)
            expect(callback).toHaveBeenCalledTimes(1)
            expect(callback).toHaveBeenCalledWith('Loading of external scripts is disabled')
        })

        it('applies the preparation hook and inject target to the integrity file and the extension', () => {
            posthog.config.external_scripts_inject_target = 'head'
            posthog.config.prepare_external_dependency_script = (script) => {
                script.nonce = 'nonce'
                script.src = script.src.replace('us-assets.i.posthog.com', 'proxy.example.com')
                return script
            }

            load('recorder')

            const inserted = Array.from(document!.head.querySelectorAll('script'))
            expect(inserted.map(({ src, nonce, integrity }) => [src, nonce, integrity])).toEqual([
                ['https://proxy.example.com/static/1.0.0/extension-integrity.js', 'nonce', INTEGRITY_FILE_HASH],
                ['https://proxy.example.com/static/1.0.0/recorder.js', 'nonce', BUILT_RECORDER],
            ])
            expect(allScripts()).toHaveLength(2)
        })

        it('retries a failed integrity file when the preparation hook rewrote its URL', () => {
            posthog.config.prepare_external_dependency_script = (script) => {
                script.src = 'https://proxy.example.com/ph/extension-integrity.js'
                return script
            }

            request('recorder')
            integrityScripts()[0].dispatchEvent(new Event('error'))

            expect(allScripts()).toHaveLength(0)
        })

        it.each([
            ['missing', 'logs'],
            ['not a valid SHA-384 hash', 'conversations'],
        ] as const)('fails closed without inserting a script when the built-in hash is %s', (_, kind) => {
            load(kind)

            expect(scripts()).toHaveLength(0)
            expect(callback).toHaveBeenCalledTimes(1)
            expect(callback).toHaveBeenCalledWith(`No integrity hash for ${kind}.js`)
            expect(consoleError).toHaveBeenCalledWith(expect.any(String), `No integrity hash for ${kind}.js`)
        })

        it('leaves loading unchanged when hardened mode is off', () => {
            posthog.config.require_subresource_integrity = false

            load('recorder')

            expect(allScripts()).toHaveLength(1)
            expect(scripts()[0].src).toBe('https://us-assets.i.posthog.com/static/1.0.0/recorder.js')
            expect(scripts()[0].integrity).toBeFalsy()
            scripts()[0].dispatchEvent(new Event('error'))
            expect(scripts()[0].src).toBe('https://us-assets.i.posthog.com/static/recorder.js?v=1.0.0')
        })

        it.each([false, true, 'fallback'] as const)(
            'never falls back after an integrity failure (strict_script_versioning: %s)',
            (strictScriptVersioning) => {
                posthog.config.strict_script_versioning = strictScriptVersioning

                load('recorder')
                const error = new Event('error')
                scripts()[0].dispatchEvent(error)
                load('recorder')

                expect(scripts()).toHaveLength(1)
                expect(scripts()[0].src).toBe('https://us-assets.i.posthog.com/static/1.0.0/recorder.js')
                expect(callback).toHaveBeenCalledTimes(2)
                expect(callback).toHaveBeenNthCalledWith(1, error)
                expect(callback).toHaveBeenNthCalledWith(2, error)
            }
        )

        it('keeps the hash when the preparation hook rewrites src', () => {
            posthog.config.prepare_external_dependency_script = (script) => {
                script.src = `https://self-hosted.example.com/posthog/${script.src.split('/').pop()}`
                script.nonce = 'nonce'
                return script
            }

            load('recorder')

            expect(scripts()[0].src).toBe('https://self-hosted.example.com/posthog/recorder.js')
            expect(scripts()[0].integrity).toBe(BUILT_RECORDER)
            expect(scripts()[0].crossOrigin).toBe('anonymous')
        })

        it('exposes the expected integrity and crossOrigin to the preparation hook', () => {
            const prepare = vi.fn((script: HTMLScriptElement) => script)
            posthog.config.prepare_external_dependency_script = prepare

            load('recorder')

            expect(prepare.mock.calls.map(([{ integrity, crossOrigin }]) => [integrity, crossOrigin])).toEqual([
                [INTEGRITY_FILE_HASH, 'anonymous'],
                [BUILT_RECORDER, 'anonymous'],
            ])
        })

        describe.each(['extension-integrity.js', 'recorder.js'])('with a preparation hook that alters %s', (file) => {
            const prepareOnly = (prepare: (script: HTMLScriptElement) => HTMLScriptElement | null) => {
                posthog.config.prepare_external_dependency_script = (script) =>
                    script.src.endsWith(`/${file}`) ? prepare(script) : script
            }

            it.each([
                ['removes integrity', (script: HTMLScriptElement) => (script.integrity = '')],
                ['changes integrity', (script: HTMLScriptElement) => (script.integrity = OTHER_HASH)],
                ['removes crossOrigin', (script: HTMLScriptElement) => script.removeAttribute('crossorigin')],
                ['changes crossOrigin', (script: HTMLScriptElement) => (script.crossOrigin = 'use-credentials')],
            ])('rejects a preparation hook that %s', (_, mutate) => {
                prepareOnly((script) => {
                    mutate(script)
                    return script
                })

                load('recorder')

                expect(scripts()).toHaveLength(0)
                expect(integrityScripts()).toHaveLength(file === 'recorder.js' ? 1 : 0)
                expect(callback).toHaveBeenCalledTimes(1)
                expect(callback.mock.calls[0][0]).toContain('must keep src, integrity')
            })

            it('rejects a preparation hook that returns a different element without the hash', () => {
                prepareOnly(({ src }) => {
                    const replacement = document!.createElement('script')
                    replacement.src = src
                    return replacement
                })

                load('recorder')

                expect(scripts()).toHaveLength(0)
                expect(integrityScripts()).toHaveLength(file === 'recorder.js' ? 1 : 0)
                expect(callback.mock.calls[0][0]).toContain('must keep src, integrity')
            })

            it.each([
                [
                    'removing src',
                    (script: HTMLScriptElement) => {
                        script.removeAttribute('src')
                        return script
                    },
                ],
                [
                    'returning an inline script',
                    ({ integrity }: HTMLScriptElement) => {
                        const inline = document!.createElement('script')
                        inline.text = 'window.unverified = true'
                        inline.integrity = integrity
                        inline.crossOrigin = 'anonymous'
                        return inline
                    },
                ],
            ])('rejects a preparation hook %s', (_, prepare) => {
                prepareOnly(prepare)

                load('recorder')

                expect(scripts()).toHaveLength(0)
                expect(integrityScripts()).toHaveLength(file === 'recorder.js' ? 1 : 0)
                expect(callback).toHaveBeenCalledWith(expect.stringContaining('must keep src, integrity'))
            })

            it('reports the hook returning null', () => {
                prepareOnly(() => null)

                load('recorder')

                expect(scripts()).toHaveLength(0)
                expect(callback).toHaveBeenCalledTimes(1)
                expect(callback).toHaveBeenCalledWith('prepare_external_dependency_script returned null')
            })
        })

        it('fails closed in a browser without native SRI support', () => {
            const descriptor = Object.getOwnPropertyDescriptor(HTMLScriptElement.prototype, 'integrity')!
            delete (HTMLScriptElement.prototype as Partial<HTMLScriptElement>).integrity
            try {
                load('recorder')
            } finally {
                Object.defineProperty(HTMLScriptElement.prototype, 'integrity', descriptor)
            }

            expect(scripts()).toHaveLength(0)
            expect(callback).toHaveBeenCalledWith('This browser does not support Subresource Integrity')
        })

        it.each([false, true])(
            'rejects a shared unverified script at the same URL (already loaded: %s)',
            (alreadyLoaded) => {
                const existing = document!.createElement('script')
                existing.src = 'https://us-assets.i.posthog.com/static/1.0.0/recorder.js'
                existing.crossOrigin = 'anonymous'
                ;(existing as any).__posthog_loading_callback_fired = alreadyLoaded
                document!.body.appendChild(existing)

                load('recorder')

                expect(scripts()).toHaveLength(1)
                expect(existing.integrity).toBeFalsy()
                expect(callback).toHaveBeenCalledWith('Existing script conflicts with prepared script policy')
            }
        )

        it('shares a matching verified script between hardened instances', () => {
            const other = { ...posthog, config: { ...posthog.config } } as PostHog
            const otherCallback = vi.fn()

            load('recorder')
            request('recorder', other, otherCallback)
            expect(integrityScripts()).toHaveLength(1)
            scripts()[0].dispatchEvent(new Event('load'))

            expect(scripts()).toHaveLength(1)
            expect(callback).toHaveBeenCalledWith(undefined, expect.any(Event))
            expect(otherCallback).toHaveBeenCalledWith(undefined, expect.any(Event))
        })

        it('does not let a hardened instance reuse an unverified script loaded by a non-hardened instance', () => {
            const plain = { ...posthog, config: { ...posthog.config, require_subresource_integrity: false } } as PostHog
            plain.config.strict_script_versioning = true
            const plainCallback = vi.fn()

            assignableWindow.__PosthogExtensions__.loadExternalDependency(plain, 'recorder', plainCallback)
            load('recorder')

            expect(scripts()).toHaveLength(1)
            expect(scripts()[0].integrity).toBeFalsy()
            expect(callback).toHaveBeenCalledWith('Existing script conflicts with prepared script policy')
        })

        it.each(['remote-config', 'toolbar'] as const)('refuses %s in hardened mode', (kind) => {
            load(kind)

            expect(allScripts()).toHaveLength(0)
            expect(callback).toHaveBeenCalledTimes(1)
            expect(callback.mock.calls[0][0]).toContain(`${kind} can't be integrity-verified`)
        })

        it('refuses site apps in hardened mode', () => {
            assignableWindow.__PosthogExtensions__.loadSiteApp(posthog, '/site_app/1/abc/def/', callback)

            expect(scripts()).toHaveLength(0)
            expect(callback).toHaveBeenCalledTimes(1)
            expect(callback.mock.calls[0][0]).toContain("Site apps can't be integrity-verified")
        })

        it('still respects disable_external_dependency_loading', () => {
            posthog.config.disable_external_dependency_loading = true

            load('recorder')

            expect(allScripts()).toHaveLength(0)
            expect(callback).toHaveBeenCalledWith('Loading of external scripts is disabled')
        })
    })
})
