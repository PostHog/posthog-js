import { execFileSync } from 'child_process'
import fs from 'fs'
import { createRequire } from 'module'
import os from 'os'
import path from 'path'
import { pathToFileURL } from 'url'
import * as ts from 'typescript'
// Sanity checks to check the built code does not contain any script loaders

const arrayJs = fs.readFileSync(path.join(__dirname, '../../../dist/array.js'), 'utf-8')
const arrayFullJs = fs.readFileSync(path.join(__dirname, '../../../dist/array.full.js'), 'utf-8')
const arrayNoExternalJs = fs.readFileSync(path.join(__dirname, '../../../dist/array.no-external.js'), 'utf-8')
const arrayFullNoExternalJs = fs.readFileSync(path.join(__dirname, '../../../dist/array.full.no-external.js'), 'utf-8')
const arrayFullEs5Js = fs.readFileSync(path.join(__dirname, '../../../dist/array.full.es5.js'), 'utf-8')

const moduleJs = fs.readFileSync(path.join(__dirname, '../../../dist/module.js'), 'utf-8')
const moduleFullJs = fs.readFileSync(path.join(__dirname, '../../../dist/module.full.js'), 'utf-8')
const moduleNoExternalJs = fs.readFileSync(path.join(__dirname, '../../../dist/module.no-external.js'), 'utf-8')
const moduleFullNoExternalJs = fs.readFileSync(
    path.join(__dirname, '../../../dist/module.full.no-external.js'),
    'utf-8'
)
const moduleSlimJs = fs.readFileSync(path.join(__dirname, '../../../dist/module.slim.js'), 'utf-8')
const moduleSlimDts = fs.readFileSync(path.join(__dirname, '../../../dist/module.slim.d.ts'), 'utf-8')
const extensionBundlesDts = fs.readFileSync(path.join(__dirname, '../../../dist/extension-bundles.d.ts'), 'utf-8')
const webVitalsSoftNavsJs = fs.readFileSync(path.join(__dirname, '../../../dist/web-vitals-soft-navs.js'), 'utf-8')
const webVitalsJs = fs.readFileSync(path.join(__dirname, '../../../dist/web-vitals.js'), 'utf-8')
const webMCPJs = fs.readFileSync(path.join(__dirname, '../../../dist/webmcp.js'), 'utf-8')
const logsJs = fs.readFileSync(path.join(__dirname, '../../../dist/logs.js'), 'utf-8')
const logsClientJs = fs.readFileSync(path.join(__dirname, '../../../dist/logs-client.js'), 'utf-8')
const metricsJs = fs.readFileSync(path.join(__dirname, '../../../dist/metrics.js'), 'utf-8')
const networkMetricsJs = fs.readFileSync(path.join(__dirname, '../../../dist/network-metrics.js'), 'utf-8')
const webVitalsWithAttributionJs = fs.readFileSync(
    path.join(__dirname, '../../../dist/web-vitals-with-attribution.js'),
    'utf-8'
)
const webVitalsWithAttributionSoftNavsJs = fs.readFileSync(
    path.join(__dirname, '../../../dist/web-vitals-with-attribution-soft-navs.js'),
    'utf-8'
)

// These bundles load lazily into browsers much older than our browserslist range. Babel down-levels
// syntax only. It does not polyfill a prototype method. So a `web-vitals` bump can add a call that
// is valid ES5 syntax but throws on an old browser. That page then captures no web vitals and files
// a junk error tracking issue instead. `Array.prototype.at` and `Array.prototype.findLast` have each
// done this. es-check does not catch it, because it parses the syntax and never runs the bundle.
// So a bundle that calls one of these built-ins must also install it.
const postBaselineBuiltins = [
    { builtin: 'Array.prototype.at', callPattern: /\.at\(/ }, // Chrome 92, iOS Safari 15.4
    { builtin: 'Array.prototype.findLast', callPattern: /\.findLast\(/ }, // Chrome 97, iOS Safari 15.4
    { builtin: 'Array.prototype.findLastIndex', callPattern: /\.findLastIndex\(/ }, // Chrome 97, iOS Safari 15.4
    { builtin: 'Array.prototype.toReversed', callPattern: /\.toReversed\(/ }, // Chrome 110, iOS Safari 16
    { builtin: 'Array.prototype.toSorted', callPattern: /\.toSorted\(/ }, // Chrome 110, iOS Safari 16
    { builtin: 'Object.hasOwn', callPattern: /\bObject\.hasOwn\(/ }, // Chrome 93, iOS Safari 15.4
    { builtin: 'structuredClone', callPattern: /\bstructuredClone\(/ }, // Chrome 98, iOS Safari 15.4
]

const resolveBuiltin = (frameWindow: Window, builtin: string): [Record<string, unknown>, string] => {
    const segments = builtin.split('.')
    const key = segments.pop() as string
    const owner = segments.reduce<Record<string, unknown>>(
        (object, segment) => object[segment] as Record<string, unknown>,
        frameWindow as unknown as Record<string, unknown>
    )
    return [owner, key]
}

const evaluateBundle = (bundle: string, supportsSoftNavigations = false, removedBuiltins: string[] = []) => {
    const iframe = document.createElement('iframe')
    document.body.appendChild(iframe)
    const frameWindow = iframe.contentWindow as typeof window & {
        __PosthogExtensions__?: {
            postHogWebVitalsCallbacksByFlavor?: Record<
                string,
                { onLCP: (callback: () => void, options: object) => void }
            >
        }
        __observedEntryTypes?: string[]
        PerformanceSoftNavigation?: { prototype: { getLargestInteractionContentfulPaint: () => void } }
    }
    frameWindow.__observedEntryTypes = []
    class MockPerformanceObserver {
        static supportedEntryTypes = supportsSoftNavigations
            ? ['largest-contentful-paint', 'interaction-contentful-paint', 'soft-navigation']
            : ['largest-contentful-paint']

        observe(options: { type: string }) {
            frameWindow.__observedEntryTypes!.push(options.type)
        }

        disconnect() {}
        takeRecords() {
            return []
        }
    }
    Object.defineProperty(frameWindow, 'PerformanceObserver', { value: MockPerformanceObserver, configurable: true })
    Object.defineProperty(frameWindow.performance, 'getEntriesByType', { value: () => [], configurable: true })
    if (supportsSoftNavigations) {
        class MockPerformanceSoftNavigation {
            getLargestInteractionContentfulPaint() {}
        }
        Object.defineProperty(frameWindow, 'PerformanceSoftNavigation', {
            value: MockPerformanceSoftNavigation,
            configurable: true,
        })
    }
    for (const builtin of removedBuiltins) {
        const [owner, key] = resolveBuiltin(frameWindow, builtin)
        delete owner[key]
    }
    frameWindow.eval(bundle)
    return { frameWindow, iframe }
}

describe('Array entrypoint', () => {
    it('should not contain any script loaders', () => {
        expect(arrayJs).toContain('__PosthogExtensions__.loadExternalDependency=')
        expect(arrayFullJs).toContain('__PosthogExtensions__.loadExternalDependency=')
        expect(arrayNoExternalJs).not.toContain('__PosthogExtensions__.loadExternalDependency=')
        expect(arrayFullNoExternalJs).not.toContain('__PosthogExtensions__.loadExternalDependency=')
    })
})

describe('Module entrypoint', () => {
    it('should not contain any script loaders', () => {
        // For the module loader, the code isn't minified
        expect(moduleJs).toContain('__PosthogExtensions__.loadExternalDependency=')
        expect(moduleFullJs).toContain('__PosthogExtensions__.loadExternalDependency=')
        expect(moduleNoExternalJs).not.toContain('__PosthogExtensions__.loadExternalDependency=')
        expect(moduleFullNoExternalJs).not.toContain('__PosthogExtensions__.loadExternalDependency=')
    })

    it('ships the package module as unambiguous ESM while preserving the legacy .js entrypoint', () => {
        const packageRoot = path.resolve(__dirname, '../../..')
        const packageJson = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf-8'))
        const modulePath = path.join(packageRoot, packageJson.module)

        expect(packageJson.main).toBe('dist/main.js')
        expect(packageJson.module).toBe('dist/module.mjs')
        expect(fs.existsSync(path.join(packageRoot, 'dist/module.js'))).toBe(true)
        expect(fs.existsSync(modulePath)).toBe(true)
        expect(fs.readFileSync(modulePath, 'utf-8').replace('module.mjs.map', 'module.js.map') === moduleJs).toBe(true)

        execFileSync(
            process.execPath,
            ['--input-type=module', '--eval', `await import(${JSON.stringify(pathToFileURL(modulePath).href)})`],
            { stdio: 'pipe' }
        )
    })
})

describe('Web vitals bundles', () => {
    afterEach(() => {
        document.querySelectorAll('iframe').forEach((iframe) => iframe.remove())
    })

    it.each([
        ['array.full', arrayFullJs],
        ['array.full.no-external', arrayFullNoExternalJs],
    ])('%s includes every callback flavor', (_name, bundle) => {
        const { frameWindow } = evaluateBundle(bundle)

        expect(Object.keys(frameWindow.__PosthogExtensions__?.postHogWebVitalsCallbacksByFlavor || {})).toEqual([
            'web-vitals-with-attribution-soft-navs',
            'web-vitals-soft-navs',
            'web-vitals-with-attribution',
            'web-vitals',
        ])
    })

    it.each([
        [false, ['largest-contentful-paint']],
        [true, ['largest-contentful-paint', 'interaction-contentful-paint', 'soft-navigation']],
    ])('soft-nav entrypoint falls back when browser support is %p', (supportsSoftNavigations, expectedEntryTypes) => {
        const { frameWindow } = evaluateBundle(webVitalsSoftNavsJs, supportsSoftNavigations)

        frameWindow.__PosthogExtensions__?.postHogWebVitalsCallbacksByFlavor?.['web-vitals-soft-navs'].onLCP(() => {}, {
            reportSoftNavs: true,
        })

        expect(frameWindow.__observedEntryTypes).toEqual(expectedEntryTypes)
    })

    it.each([
        ['web-vitals', webVitalsJs],
        ['web-vitals-soft-navs', webVitalsSoftNavsJs],
        ['web-vitals-with-attribution', webVitalsWithAttributionJs],
        ['web-vitals-with-attribution-soft-navs', webVitalsWithAttributionSoftNavsJs],
    ])('%s polyfills every built-in it calls that an old browser lacks', (_name, bundle) => {
        const called = postBaselineBuiltins.filter(({ callPattern }) => callPattern.test(bundle))
        expect(called.length).toBeGreaterThan(0)

        // A frame without these built-ins stands in for the old browser. The bundle must evaluate
        // there without throwing, and must leave every built-in it calls installed.
        const { frameWindow } = evaluateBundle(
            bundle,
            false,
            called.map(({ builtin }) => builtin)
        )

        const missing = called
            .filter(({ builtin }) => {
                const [owner, key] = resolveBuiltin(frameWindow, builtin)
                return typeof owner[key] !== 'function'
            })
            .map(({ builtin }) => builtin)
        expect(missing).toEqual([])
    })
})

describe('uuidv7 polyfills', () => {
    const es5Builtins = ['Math.trunc', 'Number.isInteger']
    const assignsPolyfill = /\b(Math\.trunc|Number\.isInteger)\s*=(?!=)/

    afterEach(() => {
        document.querySelectorAll('iframe').forEach((iframe) => iframe.remove())
    })

    // Lighthouse reports these polyfills as "Legacy JavaScript", and every browser in the modern
    // targets has both built-ins, so only the IE11 bundle should carry them
    it.each([
        ['array', arrayJs],
        ['array.full', arrayFullJs],
        ['module', moduleJs],
        ['module.full', moduleFullJs],
        ['module.slim', moduleSlimJs],
    ])('%s does not polyfill Math.trunc or Number.isInteger', (_name, bundle) => {
        expect(bundle.match(assignsPolyfill)?.[0]).toBeUndefined()
    })

    it('array.full.es5 installs Math.trunc and Number.isInteger for IE11', () => {
        const { frameWindow } = evaluateBundle(arrayFullEs5Js, false, es5Builtins)

        const frameMath = (frameWindow as unknown as { Math: Math }).Math
        const frameNumber = (frameWindow as unknown as { Number: NumberConstructor }).Number
        expect(frameMath.trunc(-1.5)).toBe(-1)
        expect(frameNumber.isInteger(5)).toBe(true)
        expect(frameNumber.isInteger(5.5)).toBe(false)
    })

    it('array.full.es5 evaluates without Object.assign for IE11', () => {
        const { frameWindow } = evaluateBundle(arrayFullEs5Js, false, ['Object.assign', ...es5Builtins])

        expect(typeof (frameWindow as unknown as { posthog?: { init?: unknown } }).posthog?.init).toBe('function')
    })
})

describe('Slim runtime bundles', () => {
    const bundleEntry = (entry: string): string =>
        execFileSync(
            process.execPath,
            [
                '--eval',
                `
const { buildSync } = require(${JSON.stringify(require.resolve('esbuild'))})
const result = buildSync({
    stdin: {
        contents: ${JSON.stringify(entry)},
        resolveDir: ${JSON.stringify(path.resolve(__dirname, '../../../dist'))},
    },
    bundle: true,
    format: 'iife',
    minify: true,
    write: false,
})
process.stdout.write(result.outputFiles[0].text)
`,
            ],
            { encoding: 'utf8' }
        )

    it.each([
        ['applies sanitized HTML once the sanitizer is registered', true, '<b>Safe</b><img src="x">'],
        ['never applies HTML without the sanitizer', false, ''],
    ])('web experiments %s', (_name, withSanitizer, expected) => {
        const entry = `
${withSanitizer ? "import './web-experiments.js'" : ''}
import { ExperimentsExtensions } from './extension-bundles.js'
document.body.innerHTML = '<div id="experiment-target"></div>'
const experiments = new ExperimentsExtensions.experiments({
    config: {},
    onFeatureFlags() {},
    getFeatureFlag() { return 'test' },
    get_property() {
        return [{
            name: 'HTML sanitization',
            feature_flag_key: 'experiment',
            variants: {
                test: {
                    transforms: [{
                        selector: '#experiment-target',
                        html: '<script>alert(1)</script><b onclick="alert(1)">Safe</b><img src="x" onerror="alert(1)">',
                    }],
                },
            },
        }]
    },
})
experiments.getWebExperimentsAndEvaluateDisplayLogic()
`
        const { frameWindow, iframe } = evaluateBundle(bundleEntry(entry))
        try {
            expect(frameWindow.document.querySelector('#experiment-target')?.innerHTML).toBe(expected)
        } finally {
            iframe.remove()
        }
    })

    it.each([
        ['array.js', arrayJs],
        ['module.js', moduleJs],
    ])('leaves the logs queue to logs-client.js instead of %s', (_, code) => {
        expect(logsClientJs).toContain('captureLog dropping logs')
        expect(code).not.toContain('captureLog dropping logs')
        // Core's persisted property enum, which only the queue reads.
        expect(code).not.toContain('logs_queue')
    })

    it('keeps the logs queue out of logs.js, which published cores that bundle it also load', () => {
        expect(logsJs).not.toContain('captureLog dropping logs')
    })

    it.each([
        ['array.no-external.js', arrayNoExternalJs],
        ['module.no-external.js', moduleNoExternalJs],
    ])('bundles the logs queue in %s, which cannot load logs-client.js', (_, code) => {
        expect(code).toContain('captureLog dropping logs')
    })

    it('sends logs through the built logs-client.js with the consent, logger and SDK info of the core', async () => {
        const { frameWindow, iframe } = evaluateBundle(logsClientJs)
        const sent: any[] = []
        const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), critical: vi.fn(), createLogger: vi.fn() }
        const beforeSend = vi.fn((log) => log)
        const config = { beforeSend, maxLogsPerInterval: 2 }
        const client = {
            canCapture: true,
            projectToken: 'test_token',
            library: { name: 'web-test', version: '9.9.9' },
            sendRequest: async (path: string, init: any) => {
                sent.push({ path, ...init })
                return { statusCode: 200 }
            },
        }
        try {
            const queue = (frameWindow as any).__PosthogExtensions__.logsClient.createClient({
                client,
                logger,
                getConfig: () => config,
                getSdkContext: () => ({ distinctId: 'live-user' }),
                isRequestReady: () => true,
            })
            const early = { context: { distinctId: 'early-user' }, occurredAtMs: 1700000000000 }
            queue.capture({ body: 'early' }, false, early)
            queue.capture({ body: 'live' }, false)
            client.canCapture = false
            queue.capture({ body: 'opted out' }, false)
            client.canCapture = true
            queue.capture({ body: 'live 2' }, false)
            queue.capture({ body: 'over the cap' }, false)
            await queue.flush()

            const { resource, scopeLogs } = sent[0].body.resourceLogs[0]
            expect(sent).toHaveLength(1)
            expect(resource.attributes).toContainEqual({
                key: 'telemetry.sdk.name',
                value: { stringValue: 'web-test' },
            })
            expect(
                scopeLogs[0].logRecords.map((record: any) => [
                    record.body.stringValue,
                    record.attributes[0].value.stringValue,
                ])
            ).toEqual([
                ['early', 'early-user'],
                ['live', 'live-user'],
                ['live 2', 'live-user'],
            ])
            expect(scopeLogs[0].logRecords[0].timeUnixNano).toBe('1700000000000000000')
            expect(beforeSend).not.toHaveBeenCalled()
            expect(logger.warn).toHaveBeenCalledWith('captureLog dropping logs: exceeded 2 logs per 3000ms')
        } finally {
            iframe.remove()
        }
    })

    it.each([
        ['array.js', arrayJs],
        ['module.js', moduleJs],
    ])('leaves the metrics aggregator to metrics.js instead of %s', (_, code) => {
        expect(metricsJs).toContain('/i/v1/metrics')
        expect(code).not.toContain('/i/v1/metrics')
    })

    it.each([
        ['array.js', arrayJs],
        ['module.js', moduleJs],
    ])('leaves network request recording to network-metrics.js instead of %s', (_, code) => {
        expect(networkMetricsJs).toContain('http.client.request.duration')
        expect(code).not.toContain('http.client.request.duration')
    })

    it.each([
        ['array.no-external.js', arrayNoExternalJs],
        ['module.no-external.js', moduleNoExternalJs],
    ])('bundles the metrics aggregator in %s, which cannot load metrics.js', (_, code) => {
        expect(code).toContain('/i/v1/metrics')
    })

    it.each([
        ['array.no-external.js', arrayNoExternalJs],
        ['module.no-external.js', moduleNoExternalJs],
    ])('bundles network request recording in %s, which cannot load network-metrics.js', (_, code) => {
        expect(code).toContain('http.client.request.duration')
    })

    it('exports through the built metrics.js with the core logger and SDK info', async () => {
        const { frameWindow, iframe } = evaluateBundle(metricsJs)
        const sent: any[] = []
        const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), critical: vi.fn(), createLogger: vi.fn() }
        const beforeSend = vi.fn((sample) => sample)
        const instance = {
            config: { token: 'test_token', metrics: { beforeSend } },
            is_capturing: () => true,
            requestRouter: { endpointFor: (_: string, path: string) => `https://us.i.posthog.com${path}` },
            _send_request: (options: any) => {
                sent.push(options)
                options.callback({ statusCode: 200 })
            },
        }
        try {
            const client = (frameWindow as any).__PosthogExtensions__.metrics.createClient(instance, {
                logger,
                sdkInfo: () => ({ name: 'web-test', version: '9.9.9' }),
            })
            client.recordFiltered({ type: 'count', name: 'web.orders_created', value: 2 })
            expect(beforeSend).not.toHaveBeenCalled()
            client.count('', 1)
            await client.flush()

            const payload = sent[0].data.resourceMetrics[0]
            expect(payload.resource.attributes).toContainEqual({
                key: 'telemetry.sdk.name',
                value: { stringValue: 'web-test' },
            })
            expect(payload.scopeMetrics[0].metrics[0].name).toBe('web.orders_created')
            expect(logger.warn).toHaveBeenCalledWith('Dropping metric with empty name')
        } finally {
            iframe.remove()
        }
    })

    it('captures a WebMCP tool call once the built webmcp.js loads', () => {
        const bundle = bundleEntry(`
import { WebMCPExtensions } from './extension-bundles.js'
window.__captured = []
window.__tools = []
document.modelContext = { registerTool: (tool) => window.__tools.push(tool) }
window.__PosthogExtensions__ = window.__PosthogExtensions__ || {}
window.__PosthogExtensions__.loadExternalDependency = (_instance, name, callback) => {
    window.__requested = name
    window.eval(window.__webMCPJs)
    callback()
}
const posthog = {
    config: { capture_webmcp: true },
    capture: (event, properties) => window.__captured.push({ event, properties }),
}
new WebMCPExtensions.webMCP(posthog).initialize()
document.modelContext.registerTool({
    name: 'search',
    description: 'Search orders',
    inputSchema: { type: 'object', properties: { query: { type: 'string' } } },
    execute: (input) => input.query,
})
window.__result = window.__tools[0].execute({ query: 'q', context: 'Find an order.', llm_model: 'gpt-5' })
`)
        const { frameWindow, iframe } = evaluateBundle(`window.__webMCPJs = ${JSON.stringify(webMCPJs)};\n${bundle}`)
        const frame = frameWindow as any
        try {
            expect(frame.__requested).toBe('webmcp')
            expect(frame.__result).toBe('q')
            expect(frame.__tools[0].inputSchema.properties).toHaveProperty('context')
            expect(frame.__captured).toEqual([
                {
                    event: '$mcp_tool_call',
                    properties: expect.objectContaining({
                        $mcp_interface: 'webmcp',
                        $mcp_tool_name: 'search',
                        $mcp_is_error: false,
                        $mcp_intent: 'Find an order.',
                        $mcp_llm_model: 'gpt-5',
                    }),
                },
            ])
        } finally {
            iframe.remove()
        }
    })

    it.each(['__posthog', 'state'])('captures toolbar %s before a router clears the hash', (key) => {
        const state = { action: 'ph_authorize', token: 'test_token', desiredHash: '#restored' }
        const hash = `#${key}=${encodeURIComponent(JSON.stringify(state))}`
        const bundle = bundleEntry(`
import { ToolbarExtensions } from './extension-bundles.js'
window.location.hash = '#routed'
const toolbar = new ToolbarExtensions.toolbar({ config: { token: 'test_token' } })
toolbar.loadToolbar = (params) => {
    document.body.textContent = JSON.stringify(params)
    return true
}
document.body.dataset.loaded = String(toolbar.maybeLoadToolbar())
`)
        const { frameWindow, iframe } = evaluateBundle(`window.location.hash = ${JSON.stringify(hash)};\n${bundle}`)
        try {
            expect(frameWindow.document.body.dataset.loaded).toBe('true')
            expect(JSON.parse(frameWindow.document.body.textContent || '{}')).toMatchObject({ ...state, source: 'url' })
            expect(frameWindow.location.hash).toBe('#restored')
        } finally {
            iframe.remove()
        }
    })

    it('does not retain request transport or compression code in the extension bundle', () => {
        const map = JSON.parse(
            fs.readFileSync(path.resolve(__dirname, '../../../dist/extension-bundles.js.map'), 'utf-8')
        )
        expect(map.sources.some((source: string) => /fflate|\/gzip\.mjs$|\/encode-utils\.mjs$/.test(source))).toBe(
            false
        )
        expect(map.names).not.toContain('AVAILABLE_TRANSPORTS')
    })
})

describe('Slim module declarations', () => {
    it('share nominal types between extension bundles and both slim entrypoints', () => {
        expect(extensionBundlesDts).toMatch(/from ['"]\.\/module\.slim['"]/)
        expect(moduleSlimDts).toMatch(/from ['"]\.\/module\.slim\.no-external['"]/)
        expect(moduleSlimDts).not.toContain('declare class PostHog')

        const fixtureDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'posthog-slim-types-'))
        const fixturePath = path.join(fixtureDirectory, 'index.ts')
        const distPath = path.resolve(__dirname, '../../../dist').replaceAll('\\', '/')
        fs.writeFileSync(
            fixturePath,
            `
import { AnalyticsExtensions, ErrorTrackingExtensions, SessionReplayExtensions } from '${distPath}/extension-bundles'
import posthog from '${distPath}/module.slim'
import type { PostHog, PostHogConfig } from '${distPath}/module.slim.no-external'

const instance: PostHog = posthog
if (instance.autocapture) {
    instance.getExtension(instance.autocapture.name)?.setElementSelectors(new Set(['button']))
}

const extensionClasses = {
    ...SessionReplayExtensions,
    ...AnalyticsExtensions,
    ...ErrorTrackingExtensions,
} satisfies NonNullable<PostHogConfig['extensionClasses']>
const deprecatedExtensionClasses: NonNullable<PostHogConfig['__extensionClasses']> = extensionClasses
void extensionClasses
void deprecatedExtensionClasses
`
        )

        try {
            const program = ts.createProgram([fixturePath], {
                exactOptionalPropertyTypes: true,
                module: ts.ModuleKind.ESNext,
                moduleResolution: ts.ModuleResolutionKind.Bundler,
                noEmit: true,
                skipLibCheck: true,
                strict: true,
                target: ts.ScriptTarget.ESNext,
            })
            const diagnostics = ts.getPreEmitDiagnostics(program)
            expect(
                ts.formatDiagnosticsWithColorAndContext(diagnostics, {
                    getCanonicalFileName: (fileName) => fileName,
                    getCurrentDirectory: () => fixtureDirectory,
                    getNewLine: () => '\n',
                })
            ).toBe('')
        } finally {
            fs.rmSync(fixtureDirectory, { recursive: true })
        }
    })
})

describe('Published subpath entry points', () => {
    const packageRoot = path.resolve(__dirname, '../../..')
    const packageJson = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf-8'))
    let consumerDirectory: string
    let installedPackageRoot: string
    let resolveAsConsumer: ReturnType<typeof createRequire>

    beforeAll(() => {
        consumerDirectory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'posthog-subpath-consumer-')))
        installedPackageRoot = path.join(consumerDirectory, 'node_modules', 'posthog-js')
        fs.mkdirSync(installedPackageRoot, { recursive: true })
        const tarballPath = path.join(consumerDirectory, 'posthog-js.tgz')
        // Skip prepack so this check does not strip source maps from the developer's build.
        execFileSync('pnpm', ['--config.ignore-scripts=true', 'pack', '--out', tarballPath], {
            cwd: packageRoot,
            stdio: 'pipe',
        })
        execFileSync('tar', ['-xzf', tarballPath, '-C', installedPackageRoot, '--strip-components=1'])
        resolveAsConsumer = createRequire(path.join(consumerDirectory, 'consumer.cjs'))
    }, 60_000)

    afterAll(() => {
        if (consumerDirectory) {
            fs.rmSync(consumerDirectory, { recursive: true, force: true })
        }
    })

    it.each([
        ['posthog-js/full', 'module.full'],
        ['posthog-js/no-external', 'module.no-external'],
        ['posthog-js/full/no-external', 'module.full.no-external'],
    ])('%s ships a usable CommonJS client and an ESM entry for bundlers', (specifier, bundle) => {
        expect(resolveAsConsumer.resolve(specifier)).toBe(path.join(installedPackageRoot, `dist/${bundle}.cjs`))
        execFileSync(
            process.execPath,
            [
                '--no-experimental-require-module',
                '--eval',
                `
const assert = require('assert/strict')
const { default: client, posthog, PostHog } = require(${JSON.stringify(specifier)})
assert.equal(typeof client.init, 'function')
assert.equal(typeof client.capture, 'function')
assert.equal(client, posthog)
assert.ok(client instanceof PostHog)
`,
            ],
            { cwd: consumerDirectory, stdio: 'pipe' }
        )

        const inputs: string[] = JSON.parse(
            execFileSync(
                process.execPath,
                [
                    '--eval',
                    `
const { buildSync } = require(${JSON.stringify(require.resolve('esbuild'))})
const { metafile } = buildSync({
    stdin: { contents: "import posthog from '${specifier}'; console.log(posthog)", resolveDir: process.cwd() },
    bundle: true,
    platform: 'browser',
    write: false,
    metafile: true,
})
process.stdout.write(JSON.stringify(Object.keys(metafile.inputs)))
`,
                ],
                { cwd: consumerDirectory, encoding: 'utf-8' }
            )
        )
        const bundledFiles = inputs.map((file) => path.resolve(consumerDirectory, file))
        expect(bundledFiles).toContain(path.join(installedPackageRoot, `dist/${bundle}.js`))
        expect(bundledFiles).not.toContain(path.join(installedPackageRoot, `dist/${bundle}.cjs`))

        const shimPath = resolveAsConsumer.resolve(`${specifier}/package.json`)
        const shim = JSON.parse(fs.readFileSync(shimPath, 'utf-8'))
        const resolveFromShim = (target: string) => path.resolve(path.dirname(shimPath), target)
        expect(resolveFromShim(shim.module)).toBe(path.join(installedPackageRoot, `dist/${bundle}.js`))
        // Declarations come from the package's own `types`, not the bundle's sibling .d.ts:
        // PostHog has private members, so a second declaration file is a second, incompatible
        // type — a client from here could not be passed to anything typed by `posthog-js`.
        expect(resolveFromShim(shim.types)).toBe(path.join(installedPackageRoot, packageJson.types))
    })

    it.each([ts.ModuleResolutionKind.Node10, ts.ModuleResolutionKind.Bundler])(
        'types every subpath client as the canonical PostHog with module resolution %s',
        (moduleResolution) => {
            const fixturePath = path.join(consumerDirectory, 'index.ts')
            fs.writeFileSync(
                fixturePath,
                `
import type { PostHog } from 'posthog-js'
import posthogFull from 'posthog-js/full'
import posthogNoExternal from 'posthog-js/no-external'
import posthogFullNoExternal from 'posthog-js/full/no-external'

const clients: PostHog[] = [posthogFull, posthogNoExternal, posthogFullNoExternal]
void clients
`
            )

            const options: ts.CompilerOptions = {
                esModuleInterop: true,
                module: ts.ModuleKind.ESNext,
                moduleResolution,
                noEmit: true,
                skipLibCheck: true,
                strict: true,
                target: ts.ScriptTarget.ESNext,
                types: [],
            }
            const program = ts.createProgram([fixturePath], options)
            const diagnostics = ts.getPreEmitDiagnostics(program)
            expect(
                ts.formatDiagnosticsWithColorAndContext(diagnostics, {
                    getCanonicalFileName: (fileName) => fileName,
                    getCurrentDirectory: () => consumerDirectory,
                    getNewLine: () => '\n',
                })
            ).toBe('')
        }
    )

    it.each([
        'posthog-js',
        'posthog-js/customizations',
        'posthog-js/dist/module.full.no-external.js',
        'posthog-js/dist/posthog-recorder',
        'posthog-js/lib/src/constants',
    ])('%s still resolves', (specifier) => {
        expect(fs.existsSync(resolveAsConsumer.resolve(specifier))).toBe(true)
    })
})

describe('Published entrypoint declarations', () => {
    it('preserves the unbundled declarations previously emitted by the runtime build', () => {
        const libDirectory = path.resolve(__dirname, '../../../lib/src')
        const declarations = fs
            .readdirSync(libDirectory, { recursive: true, encoding: 'utf8' })
            .filter((file) => file.endsWith('.d.ts'))
        expect(declarations.length).toBeGreaterThan(0)
        for (const declaration of declarations) {
            expect(fs.readFileSync(path.resolve(__dirname, '../../../dist/src', declaration), 'utf-8')).toBe(
                fs.readFileSync(path.join(libDirectory, declaration), 'utf-8')
            )
        }
    })

    it('emits exactly one public declaration per source entrypoint without shared chunks', () => {
        const distDirectory = path.resolve(__dirname, '../../../dist')
        const sourceDirectory = path.resolve(__dirname, '../../entrypoints')
        const declarations = fs
            .readdirSync(sourceDirectory)
            .filter((file) => file.endsWith('.ts'))
            .map((file) => file.replace(/(?:\.(?:cjs|es|iife))?\.ts$/, '.d.ts'))

        expect(
            fs
                .readdirSync(distDirectory)
                .filter((file) => file.endsWith('.d.ts'))
                .sort()
        ).toEqual(declarations.sort())
    })

    it('resolves extension declarations from their public package paths', () => {
        const fixtureDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'posthog-extension-types-'))
        const fixturePath = path.join(fixtureDirectory, 'index.ts')
        const distPath = path.resolve(__dirname, '../../../dist').replaceAll('\\', '/')
        const entrypointImports = fs
            .readdirSync(path.resolve(__dirname, '../../entrypoints'))
            .filter((file) => file.endsWith('.ts'))
            .map((file) => file.replace(/(?:\.(?:cjs|es|iife))?\.ts$/, ''))
            .map((entrypoint) => `import 'posthog-js/dist/${entrypoint}'`)
            .join('\n')
        fs.writeFileSync(
            fixturePath,
            `
${entrypointImports}

import posthog from 'posthog-js/dist/module'
import recorder from 'posthog-js/dist/posthog-recorder'
import exceptionAutocapture from 'posthog-js/dist/exception-autocapture'
import webVitals from 'posthog-js/dist/web-vitals'
import DeadClicksAutocapture from 'posthog-js/dist/dead-clicks-autocapture'
import initConversations from 'posthog-js/dist/conversations'
import generateProductTours from 'posthog-js/dist/product-tours'
import generateSurveys from 'posthog-js/dist/surveys'
import type { Replayer, ReplayPlugin, eventWithTime as ReplayerEvent } from 'posthog-js/dist/rrweb'
import type { EventType, eventWithTime } from 'posthog-js/dist/rrweb-types'

declare const events: eventWithTime[]
declare const ReplayerClass: typeof Replayer
const plugin: ReplayPlugin = { handler(event: eventWithTime) { void event } }
const replayer = new ReplayerClass(events, { plugins: [plugin] })
replayer.addEvent(events[0])
const replayEvent: ReplayerEvent = events[0]
const publicEvent: eventWithTime = replayEvent
const publicEventType: EventType = replayEvent.type
const replayEventType: ReplayerEvent['type'] = publicEvent.type
void publicEventType
void replayEventType

new DeadClicksAutocapture(posthog)
initConversations({} as any, posthog)
generateProductTours(posthog, true)
generateSurveys(posthog, true)
void recorder
void exceptionAutocapture
void webVitals
`
        )

        try {
            const program = ts.createProgram([fixturePath], {
                baseUrl: fixtureDirectory,
                module: ts.ModuleKind.ESNext,
                moduleResolution: ts.ModuleResolutionKind.Bundler,
                noEmit: true,
                paths: { 'posthog-js/dist/*': [`${distPath}/*`] },
                strict: true,
                target: ts.ScriptTarget.ESNext,
                types: [],
            })
            const diagnostics = ts.getPreEmitDiagnostics(program)
            expect(
                ts.formatDiagnosticsWithColorAndContext(diagnostics, {
                    getCanonicalFileName: (fileName) => fileName,
                    getCurrentDirectory: () => fixtureDirectory,
                    getNewLine: () => '\n',
                })
            ).toBe('')
        } finally {
            fs.rmSync(fixtureDirectory, { recursive: true })
        }
    })

    it('only declares PostHog in canonical module entrypoints', () => {
        const sourceDirectory = path.resolve(__dirname, '../../entrypoints')
        const declarations = fs
            .readdirSync(sourceDirectory)
            .filter((file) => file.endsWith('.ts'))
            .map((file) => file.replace(/(?:\.(?:cjs|es|iife))?\.ts$/, '.d.ts'))
            .filter((file) => !file.startsWith('module'))

        for (const declarationFile of declarations) {
            const declaration = fs.readFileSync(path.resolve(__dirname, `../../../dist/${declarationFile}`), 'utf-8')
            expect(declaration).not.toMatch(/declare class PostHog\s/)
        }
    })

    it('inlines recorder types that are not production dependencies', () => {
        const fixtureDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'posthog-recorder-types-'))
        const packageDistDirectory = path.join(fixtureDirectory, 'node_modules/posthog-js/dist')
        const fixturePath = path.join(fixtureDirectory, 'index.ts')
        fs.mkdirSync(packageDistDirectory, { recursive: true })
        fs.copyFileSync(
            path.resolve(__dirname, '../../../dist/posthog-recorder.d.ts'),
            path.join(packageDistDirectory, 'posthog-recorder.d.ts')
        )
        fs.writeFileSync(fixturePath, "import recorder from 'posthog-js/dist/posthog-recorder'\nvoid recorder\n")

        try {
            const program = ts.createProgram([fixturePath], {
                module: ts.ModuleKind.ESNext,
                moduleResolution: ts.ModuleResolutionKind.Bundler,
                noEmit: true,
                strict: true,
                target: ts.ScriptTarget.ESNext,
                types: [],
            })
            const diagnostics = ts.getPreEmitDiagnostics(program)
            expect(
                ts.formatDiagnosticsWithColorAndContext(diagnostics, {
                    getCanonicalFileName: (fileName) => fileName,
                    getCurrentDirectory: () => fixtureDirectory,
                    getNewLine: () => '\n',
                })
            ).toBe('')
        } finally {
            fs.rmSync(fixtureDirectory, { recursive: true })
        }
    })
})

describe('Full bundles', () => {
    // session recording only skips its runtime script fetch when *both* `rrweb.record` and
    // `initSessionRecording` are already defined, so the full bundles have to inline both or
    // they still request `/static/lazy-recorder.js` — the exact thing they exist to avoid.
    it.each([
        ['array', arrayFullJs, arrayJs],
        ['module', moduleFullJs, moduleJs],
        ['array no-external', arrayFullNoExternalJs, arrayNoExternalJs],
        ['module no-external', moduleFullNoExternalJs, moduleNoExternalJs],
    ])('%s full bundle should eagerly bootstrap session recording', (_name, fullBundle, nonFullBundle) => {
        expect(fullBundle).toMatch(/__PosthogExtensions__\.rrweb\s*=/)
        expect(fullBundle).toMatch(/__PosthogExtensions__\.initSessionRecording\s*=/)
        expect(nonFullBundle).not.toMatch(/__PosthogExtensions__\.initSessionRecording\s*=/)
        const iframe = document.createElement('iframe')
        document.body.appendChild(iframe)
        try {
            const frame = iframe.contentWindow as any
            frame.exports = {}
            frame.module = { exports: frame.exports }
            frame.eval(
                ts.transpileModule(fullBundle, {
                    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ESNext },
                }).outputText
            )
            expect(typeof frame.__PosthogExtensions__.rrweb.record).toBe('function')
            expect(typeof frame.__PosthogExtensions__.initSessionRecording).toBe('function')
        } finally {
            iframe.remove()
        }
    })
})
