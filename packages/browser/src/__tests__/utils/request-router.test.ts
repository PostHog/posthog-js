import { RequestRouter, RequestRouterRegion, RequestRouterTarget } from '../../utils/request-router'

describe('request-router', () => {
    const router = (
        api_host = 'https://app.posthog.com',
        ui_host?: string,
        configOverrides: Record<string, unknown> = {}
    ) => {
        return new RequestRouter({
            config: {
                api_host,
                ui_host,
                ...configOverrides,
            },
        } as any)
    }

    const testCases: [string, RequestRouterTarget, string][] = [
        // US domain
        ['https://app.posthog.com', 'ui', 'https://us.posthog.com'],
        ['https://app.posthog.com', 'assets', 'https://us-assets.i.posthog.com'],
        ['https://app.posthog.com', 'api', 'https://us.i.posthog.com'],
        // US domain via app domain
        ['https://us.posthog.com', 'ui', 'https://us.posthog.com'],
        ['https://us.posthog.com', 'assets', 'https://us-assets.i.posthog.com'],
        ['https://us.posthog.com', 'api', 'https://us.i.posthog.com'],
        ['https://us.i.posthog.com', 'api', 'https://us.i.posthog.com'],
        ['https://us.i.posthog.com', 'assets', 'https://us-assets.i.posthog.com'],
        ['https://us-assets.i.posthog.com', 'assets', 'https://us-assets.i.posthog.com'],
        ['https://us-assets.i.posthog.com', 'api', 'https://us.i.posthog.com'],

        // EU domain
        ['https://eu.posthog.com', 'ui', 'https://eu.posthog.com'],
        ['https://eu.i.posthog.com', 'ui', 'https://eu.posthog.com'],
        ['https://eu.posthog.com', 'assets', 'https://eu-assets.i.posthog.com'],
        ['https://eu.posthog.com', 'api', 'https://eu.i.posthog.com'],
        ['https://eu.i.posthog.com', 'api', 'https://eu.i.posthog.com'],
        ['https://eu.i.posthog.com', 'assets', 'https://eu-assets.i.posthog.com'],
        ['https://eu-assets.i.posthog.com', 'assets', 'https://eu-assets.i.posthog.com'],
        ['https://eu-assets.i.posthog.com', 'api', 'https://eu.i.posthog.com'],

        // custom domain
        ['https://my-custom-domain.com', 'ui', 'https://my-custom-domain.com'],
        ['https://my-custom-domain.com', 'assets', 'https://my-custom-domain.com'],
        ['https://my-custom-domain.com', 'api', 'https://my-custom-domain.com'],

        // custom domains / paths containing PostHog Cloud URL substrings
        ['https://us.i.posthog.com.proxy.example.com', 'api', 'https://us.i.posthog.com.proxy.example.com'],
        ['https://us.i.posthog.com.proxy.example.com', 'assets', 'https://us.i.posthog.com.proxy.example.com'],
        ['https://eu.posthog.com-proxy.internal', 'api', 'https://eu.posthog.com-proxy.internal'],
        ['https://proxy.example.com/https://us.posthog.com', 'api', 'https://proxy.example.com/https://us.posthog.com'],
        ['https://us.posthog.com/ingest', 'api', 'https://us.posthog.com/ingest'],
        ['https://us.i.posthog.com:8443', 'api', 'https://us.i.posthog.com:8443'],

        // default HTTPS port and uppercase hosts still resolve to Cloud regions
        ['https://us.i.posthog.com:443', 'api', 'https://us.i.posthog.com'],
        ['https://eu.posthog.com:443', 'assets', 'https://eu-assets.i.posthog.com'],
        ['https://EU.I.POSTHOG.COM:443/', 'api', 'https://eu.i.posthog.com'],
    ]

    it.each(testCases)(
        'should create the appropriate endpoints for host %s and target %s',
        (host, target, expectation) => {
            expect(router(host).endpointFor(target)).toEqual(expectation)
        }
    )

    it.each([
        ['https://us.i.posthog.com.proxy.example.com', RequestRouterRegion.CUSTOM],
        ['https://eu.posthog.com-proxy.internal', RequestRouterRegion.CUSTOM],
        ['https://proxy.example.com/https://us.posthog.com', RequestRouterRegion.CUSTOM],
        ['https://us.posthog.com/ingest', RequestRouterRegion.CUSTOM],
        ['https://us.i.posthog.com:8443', RequestRouterRegion.CUSTOM],
        ['https://us.i.posthog.com?proxy=1', RequestRouterRegion.CUSTOM],
        ['https://us.i.posthog.com:443', RequestRouterRegion.US],
        ['https://eu.posthog.com:443/', RequestRouterRegion.EU],
    ])('should classify region for %s as %s', (host, expectedRegion) => {
        expect(router(host).region).toEqual(expectedRegion)
    })

    it.each([
        ['https://app.posthog.com/', 'https://us.i.posthog.com/'],
        // adds trailing slash
        ['https://app.posthog.com', 'https://us.i.posthog.com/'],
        // accepts the empty string
        ['', '/'],
        // ignores whitespace string
        ['     ', '/'],
        ['  https://app.posthog.com       ', 'https://us.i.posthog.com/'],
        ['https://example.com/', 'https://example.com/'],
    ])('should sanitize the api_host values for "%s"', (apiHost, expected) => {
        expect(router(apiHost).endpointFor('api', '/flags?v=2&config=true')).toEqual(`${expected}flags?v=2&config=true`)
    })

    it('should use the ui_host if provided', () => {
        expect(router('https://my.domain.com/', 'https://eu.posthog.com/').endpointFor('ui')).toEqual(
            'https://eu.posthog.com'
        )

        expect(router('https://my.domain.com/', 'https://app.posthog.com/').endpointFor('ui')).toEqual(
            'https://us.posthog.com'
        )
    })

    it('should react to config changes', () => {
        const mockPostHog = { config: { api_host: 'https://app.posthog.com' } }

        const router = new RequestRouter(mockPostHog as any)
        expect(router.endpointFor('api')).toEqual('https://us.i.posthog.com')

        mockPostHog.config.api_host = 'https://eu.posthog.com'
        expect(router.endpointFor('api')).toEqual('https://eu.i.posthog.com')
    })

    describe('asset_host configuration', () => {
        it.each([
            [
                'keeps exact semver asset paths on the normal US asset host when asset_host is not configured',
                'https://app.posthog.com',
                undefined,
                '/static/1.370.0/recorder.js',
                'https://us-assets.i.posthog.com/static/1.370.0/recorder.js',
            ],
            [
                'keeps exact semver asset paths on the normal EU asset host when asset_host is not configured',
                'https://eu.posthog.com',
                undefined,
                '/static/1.370.0/recorder.js',
                'https://eu-assets.i.posthog.com/static/1.370.0/recorder.js',
            ],
            [
                'accepts asset_host for exact semver asset paths',
                'https://app.posthog.com',
                'https://cdn-preview.example.com/',
                '/static/1.370.0/recorder.js',
                'https://cdn-preview.example.com/static/1.370.0/recorder.js',
            ],
            [
                'accepts asset_host for compatibility asset paths',
                'https://app.posthog.com',
                'https://cdn-preview.example.com/',
                '/static/recorder.js?v=1.370.0',
                'https://cdn-preview.example.com/static/recorder.js?v=1.370.0',
            ],
            [
                'lets asset_host win even when api_host is custom',
                'https://my-proxy.example.com',
                'https://cdn-preview.example.com',
                '/static/1.370.0/recorder.js',
                'https://cdn-preview.example.com/static/1.370.0/recorder.js',
            ],
            [
                'keeps custom asset hosts unchanged when asset_host is not configured',
                'https://my-proxy.example.com',
                undefined,
                '/static/1.370.0/recorder.js',
                'https://my-proxy.example.com/static/1.370.0/recorder.js',
            ],
        ])('%s', (_, apiHost, assetHost, path, expected) => {
            expect(
                router(apiHost, undefined, {
                    asset_host: assetHost,
                }).endpointFor('assets', path)
            ).toEqual(expected)
        })

        it('keeps non-static asset paths on the normal asset host even when asset_host is configured', () => {
            const assetHostRouter = router('https://app.posthog.com', undefined, {
                asset_host: 'https://cdn-preview.example.com/',
            })

            expect(assetHostRouter.endpointFor('assets', '/array/test-token/config.js')).toEqual(
                'https://us-assets.i.posthog.com/array/test-token/config.js'
            )
        })
    })

    describe('rewriteRequestPath configuration', () => {
        it('rewrites API, feature flag, and asset paths after resolving their hosts', () => {
            const pathMap: Record<string, string> = {
                '/e/': '/events/',
                '/s/': '/replay/',
                '/flags/': '/features/',
                '/static/1.370.0/recorder.js': '/recorder-1.370.0.js',
                '/array/test-token/config.js': '/project-config.js',
            }
            const rewriteRequestPath = vi.fn((url: URL) => {
                url.pathname = pathMap[url.pathname] ?? url.pathname
                return url
            })
            const requestRouter = router('https://proxy.example.com', undefined, {
                flags_api_host: 'https://flags-proxy.example.com',
                rewriteRequestPath,
            })

            expect(requestRouter.endpointFor('api', '/e/')).toBe('https://proxy.example.com/events/')
            expect(requestRouter.endpointFor('api', '/s/')).toBe('https://proxy.example.com/replay/')
            expect(requestRouter.endpointFor('flags', '/flags/?v=2')).toBe(
                'https://flags-proxy.example.com/features/?v=2'
            )
            expect(requestRouter.endpointFor('assets', '/static/1.370.0/recorder.js')).toBe(
                'https://proxy.example.com/recorder-1.370.0.js'
            )
            expect(requestRouter.endpointFor('assets', '/array/test-token/config.js')).toBe(
                'https://proxy.example.com/project-config.js'
            )

            expect(requestRouter.endpointFor('ui', '/project/test')).toBe('https://proxy.example.com/project/test')
            expect(rewriteRequestPath).toHaveBeenCalledTimes(5)
        })

        it('resolves relative API hosts before invoking the hook', () => {
            let inputPathname: string | undefined
            const rewriteRequestPath = vi.fn((url: URL) => {
                inputPathname = url.pathname
                url.pathname = '/custom-events/'
                return url
            })
            const requestRouter = router('/ingest', undefined, {
                rewriteRequestPath,
            })

            expect(requestRouter.endpointFor('api', '/e/')).toBe(`${window.location.origin}/custom-events/`)
            expect(inputPathname).toBe('/ingest/e/')
        })

        it('tracks rewritten ingestion paths for session replay network capture', () => {
            const requestRouter = router('https://proxy.example.com', undefined, {
                rewriteRequestPath: (url: URL) => {
                    const pathMap: Record<string, string> = {
                        '/s/': '/replay/',
                        '/i/v0/e/': '/events/',
                        '/api/conversations/v1/widget/tickets': '/support/tickets',
                    }
                    url.pathname = pathMap[url.pathname] ?? url.pathname
                    return url
                },
            })

            const replayEndpoint = requestRouter.endpointFor('api', '/s/')
            const eventsEndpoint = requestRouter.endpointFor('api', '/i/v0/e/')
            const widgetEndpoint = requestRouter.endpointFor(
                'api',
                '/api/conversations/v1/widget/tickets?identity_hash=abc'
            )

            expect(replayEndpoint).toBe('https://proxy.example.com/replay/')
            expect(eventsEndpoint).toBe('https://proxy.example.com/events/')
            expect(requestRouter.isIngestionEndpoint(`${replayEndpoint}?compression=gzip-js`)).toBe(true)
            expect(requestRouter.isIngestionEndpoint(`${eventsEndpoint}?ip=0`)).toBe(true)
            expect(widgetEndpoint).toBe('https://proxy.example.com/support/tickets?identity_hash=abc')
            expect(requestRouter.isIngestionEndpoint(widgetEndpoint)).toBe(true)
            expect(requestRouter.isIngestionEndpoint('https://proxy.example.com/customer-api/')).toBe(false)
        })

        it('invalidates rewritten ingestion paths when rewriteRequestPath changes', () => {
            const requestRouter = router('https://proxy.example.com', undefined, {
                rewriteRequestPath: (url: URL) => {
                    url.pathname = '/old-replay/'
                    return url
                },
            })
            const oldEndpoint = requestRouter.endpointFor('api', '/s/')

            requestRouter.instance.config.rewriteRequestPath = (url: URL) => {
                url.pathname = '/new-replay/'
                return url
            }

            expect(requestRouter.isIngestionEndpoint(oldEndpoint)).toBe(false)
            expect(requestRouter.isIngestionEndpoint(requestRouter.endpointFor('api', '/s/'))).toBe(true)
        })

        it('invalidates rewritten ingestion paths when api_host changes', () => {
            const requestRouter = router('https://old-proxy.example.com', undefined, {
                rewriteRequestPath: (url: URL) => url,
            })
            const oldEndpoint = requestRouter.endpointFor('api', '/s/')

            requestRouter.instance.config.api_host = 'https://new-proxy.example.com'

            expect(requestRouter.isIngestionEndpoint(oldEndpoint)).toBe(false)
            expect(requestRouter.isIngestionEndpoint(requestRouter.endpointFor('api', '/s/'))).toBe(true)
        })
    })

    describe('flags_api_host configuration', () => {
        it('should use flags_api_host when set', () => {
            const mockPostHog = {
                config: {
                    api_host: 'https://app.posthog.com',
                    flags_api_host: 'https://example.com/feature-flags',
                },
            }
            const router = new RequestRouter(mockPostHog as any)

            expect(router.endpointFor('flags', '/flags/?v=2')).toEqual('https://example.com/feature-flags/flags/?v=2')
        })

        it('should fall back to api_host when flags_api_host is not set', () => {
            const mockPostHog = {
                config: {
                    api_host: 'https://app.posthog.com',
                },
            }
            const router = new RequestRouter(mockPostHog as any)

            expect(router.endpointFor('flags', '/flags/?v=2')).toEqual('https://us.i.posthog.com/flags/?v=2')
        })

        it('should trim trailing slashes from flags_api_host', () => {
            const mockPostHog = {
                config: {
                    api_host: 'https://app.posthog.com',
                    flags_api_host: 'https://flags.example.com/',
                },
            }
            const router = new RequestRouter(mockPostHog as any)

            expect(router.endpointFor('flags', '/flags/?v=2')).toEqual('https://flags.example.com/flags/?v=2')
        })

        it('should react to flags_api_host config changes', () => {
            const mockPostHog = {
                config: {
                    api_host: 'https://app.posthog.com',
                    flags_api_host: 'https://flags1.example.com',
                },
            }
            const router = new RequestRouter(mockPostHog as any)

            expect(router.endpointFor('flags', '/flags/?v=2')).toEqual('https://flags1.example.com/flags/?v=2')

            mockPostHog.config.flags_api_host = 'https://flags2.example.com'
            expect(router.endpointFor('flags', '/flags/?v=2')).toEqual('https://flags2.example.com/flags/?v=2')
        })

        it('should use flags_api_host even when api_host is a custom domain', () => {
            const mockPostHog = {
                config: {
                    api_host: 'https://my-proxy.com',
                    flags_api_host: 'https://flags.example.com',
                },
            }
            const router = new RequestRouter(mockPostHog as any)

            expect(router.endpointFor('flags', '/flags/?v=2')).toEqual('https://flags.example.com/flags/?v=2')
        })
    })
})
