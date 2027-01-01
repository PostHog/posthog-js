/**
 * @vitest-environment node
 *
 * Validates the packaging that routes `@posthog/next` and
 * `@posthog/next/pages` to the correct per-runtime barrel:
 *
 *   1. `package.json#exports` declares the right file for each runtime
 *      condition (`browser`, `edge-light`/`edge`/`worker`, `react-server`,
 *      `default`).
 *   2. The transitive import closure of each built barrel only reaches
 *      runtime-safe dependencies — Next.js rejects `'server-only'` in client
 *      bundles, browser bundles must not include `posthog-node`, and edge
 *      request-error capture can import `posthog-node` through its conditional
 *      `edge`/`edge-light` package export.
 */

import { existsSync, promises as fs, readFileSync } from 'node:fs'
import path from 'node:path'

interface SubpathExports {
    types?: string
    'edge-light'?: string
    edge?: string
    worker?: string
    browser?: string
    'react-server'?: string
    node?: string
    default?: string
}
interface PackageJson {
    files: string[]
    exports: Record<string, SubpathExports>
}

const PACKAGE_ROOT = path.resolve(__dirname, '..')
const DIST_DIR = path.join(PACKAGE_ROOT, 'dist')
const distExists = existsSync(DIST_DIR)
const describeIfBuilt = distExists ? describe : describe.skip

let pkg: PackageJson
beforeAll(async () => {
    pkg = JSON.parse(await fs.readFile(path.join(PACKAGE_ROOT, 'package.json'), 'utf8')) as PackageJson
})

describe('package.json#exports routing', () => {
    it('./pages routes each runtime to the correct barrel', () => {
        const pages = pkg.exports['./pages']
        expect(pages.types).toBe('./dist/pages.d.ts')
        expect(pages.browser).toBe('./dist/pages.client.js')
        expect(pages['edge-light']).toBe('./dist/pages.edge.js')
        expect(pages.edge).toBe('./dist/pages.edge.js')
        expect(pages.worker).toBe('./dist/pages.edge.js')
        expect(pages['react-server']).toBe('./dist/pages.js')
        expect(pages.node).toBe('./dist/pages.js')
        expect(pages.default).toBe('./dist/pages.client.js')
    })

    it('./instrumentation routes each runtime to the correct barrel', () => {
        const instrumentation = pkg.exports['./instrumentation']
        expect(instrumentation.types).toBe('./dist/instrumentation.d.ts')
        expect(instrumentation['edge-light']).toBe('./dist/instrumentation.edge.js')
        expect(instrumentation.edge).toBe('./dist/instrumentation.edge.js')
        expect(instrumentation.worker).toBe('./dist/instrumentation.edge.js')
        expect(instrumentation['react-server']).toBe('./dist/instrumentation.js')
        expect(instrumentation.node).toBe('./dist/instrumentation.js')
        expect(instrumentation.default).toBe('./dist/instrumentation.js')
    })

    it('./server routes each runtime to the correct barrel', () => {
        const server = pkg.exports['./server']
        expect(server.types).toBe('./dist/server-entry.d.ts')
        expect(server['edge-light']).toBe('./dist/server-entry.edge.js')
        expect(server.edge).toBe('./dist/server-entry.edge.js')
        expect(server.worker).toBe('./dist/server-entry.edge.js')
        expect(server.browser).toBe('./dist/server-entry.browser.js')
        expect(server['react-server']).toBe('./dist/server-entry.js')
        expect(server.node).toBe('./dist/server-entry.js')
        expect(server.default).toBe('./dist/server-entry.js')
    })

    it('. (root entry) keeps the existing per-runtime split intact', () => {
        const root = pkg.exports['.']
        expect(root.browser).toBe('./dist/index.client.js')
        expect(root['edge-light']).toBe('./dist/index.edge.js')
        expect(root.edge).toBe('./dist/index.edge.js')
        expect(root.worker).toBe('./dist/index.edge.js')
        expect(root['react-server']).toBe('./dist/index.js')
        expect(root.default).toBe('./dist/index.client.js')
    })

    it('./otel and ./pages/otel route Node to the OTel bridges and other runtimes to the unsupported stub', () => {
        for (const [subpath, types, nodeEntry] of [
            ['./otel', './dist/otel.d.ts', './dist/otel.js'],
            ['./pages/otel', './dist/pages-otel.d.ts', './dist/pages-otel.js'],
        ] as const) {
            const entry = pkg.exports[subpath]
            expect(entry.types).toBe(types)
            expect(entry['edge-light']).toBe('./dist/otel.unsupported.js')
            expect(entry.edge).toBe('./dist/otel.unsupported.js')
            expect(entry.worker).toBe('./dist/otel.unsupported.js')
            expect(entry.browser).toBe('./dist/otel.unsupported.js')
            expect(entry.node).toBe(nodeEntry)
            expect(entry.default).toBe('./dist/otel.unsupported.js')
        }
    })

    // Per the Node spec, the resolver walks `exports` in declaration order
    // and picks the first matching condition. If `default` is reordered
    // above `browser`/`edge`/`react-server`, those more specific conditions
    // become unreachable and the per-runtime split silently breaks.
    it.each([['./pages'], ['./instrumentation'], ['./server'], ['./otel'], ['./pages/otel'], ['.']])(
        '%s lists `default` last so specific conditions win',
        (subpath) => {
            const keys = Object.keys(pkg.exports[subpath])
            expect(keys.indexOf('default')).toBe(keys.length - 1)
        }
    )

    it('publishes dist/ (which carries the per-runtime barrels)', () => {
        expect(pkg.files).toContain('dist')
    })
})

describeIfBuilt('Built dist artifacts (skipped when dist/ missing)', () => {
    const expectedArtifacts = [
        'client/PostHogErrorBoundary.js',
        'client/PostHogErrorBoundary.d.ts',
        'pages.client.js',
        'pages.client.d.ts',
        'pages.edge.js',
        'pages.edge.d.ts',
        'pages.js',
        'pages.d.ts',
        'otel.js',
        'otel.d.ts',
        'pages-otel.js',
        'pages-otel.d.ts',
        'otel.unsupported.js',
        'otel.unsupported.d.ts',
        'server.edge.js',
        'server.edge.d.ts',
        'server/register.js',
        'server/register.d.ts',
        'instrumentation.js',
        'instrumentation.d.ts',
        'instrumentation.edge.js',
        'instrumentation.edge.d.ts',
        'server-entry.js',
        'server-entry.d.ts',
        'server-entry.edge.js',
        'server-entry.edge.d.ts',
        'server-entry.browser.js',
        'server-entry.browser.d.ts',
        'client/captureGlobalError.js',
        'client/captureGlobalError.d.ts',
    ]
    it.each(expectedArtifacts)('emits dist/%s', async (artifact) => {
        const stat = await fs.stat(path.join(DIST_DIR, artifact))
        expect(stat.isFile()).toBe(true)
    })

    it.each(['client/hooks.js', 'client/PostHogErrorBoundary.js'])(
        "preserves the 'use client' directive at the top of dist/%s",
        async (file) => {
            const code = await fs.readFile(path.join(DIST_DIR, file), 'utf8')
            expect(code.trimStart()).toMatch(/^['"]use client['"];?/)
        }
    )
})

const SPECIFIER_PATTERN = /(?:from|import\(|^import|export[^']*from)\s*\(?\s*['"]([^'"]+)['"]/gm

/**
 * Statically walks ESM imports/exports starting at `entry` (built JS file),
 * returning all bare specifiers reached anywhere in the closure. Mirrors what
 * Webpack/Turbopack would trace when assembling a bundle.
 */
function bareImportsReachableFrom(entry: string): Set<string> {
    const visited = new Set<string>()
    const bareImports = new Set<string>()

    function walk(absPath: string): void {
        if (visited.has(absPath)) return
        visited.add(absPath)
        const text = readFileSync(absPath, 'utf8')
        for (const match of text.matchAll(SPECIFIER_PATTERN)) {
            const specifier = match[1]
            if (specifier.startsWith('./') || specifier.startsWith('../')) {
                const resolved = path.resolve(path.dirname(absPath), specifier)
                if (existsSync(resolved)) walk(resolved)
            } else {
                bareImports.add(specifier)
            }
        }
    }
    walk(entry)
    return bareImports
}

describeIfBuilt('Transitive import closure of each built barrel', () => {
    it.each([
        ['pages.client.js', 'browser → ./pages'],
        ['index.client.js', 'browser/default → .'],
        ['server-entry.browser.js', 'browser → ./server'],
    ])('client barrel %s (%s) never reaches server-only or posthog-node', (file) => {
        const imports = bareImportsReachableFrom(path.join(DIST_DIR, file))
        expect(imports.has('server-only')).toBe(false)
        expect(imports.has('posthog-node')).toBe(false)
        expect(imports.has('posthog-node/edge')).toBe(false)
    })

    it('index.react-server.js never reaches server-only (posthog-node is allowed)', () => {
        const imports = bareImportsReachableFrom(path.join(DIST_DIR, 'index.react-server.js'))
        expect(imports.has('server-only')).toBe(false)
    })

    it.each([
        [
            'pages.js',
            {
                'server-only': false,
                'next/headers.js': false,
                'next/headers': false,
                'next/cache.js': false,
                'posthog-node': true,
                'posthog-node/edge': false,
                'posthog-node/otel': false,
            },
        ],
        [
            'pages-otel.js',
            {
                'server-only': false,
                'next/headers.js': false,
                'next/headers': false,
                'next/cache.js': false,
                'posthog-node': true,
                'posthog-node/edge': false,
                'posthog-node/otel': true,
            },
        ],
        [
            'otel.unsupported.js',
            {
                'server-only': false,
                'next/headers.js': false,
                'next/cache.js': false,
                'posthog-node': false,
                'posthog-node/otel': false,
            },
        ],
        ['index.js', { 'server-only': true, 'posthog-node': true, 'posthog-node/edge': false, 'next/cache.js': true }],
        [
            'pages.edge.js',
            { 'server-only': false, 'posthog-node': false, 'posthog-node/edge': false, 'next/cache.js': false },
        ],
        ['index.edge.js', { 'server-only': false, 'posthog-node': true, 'posthog-node/edge': false }],
        ['server.edge.js', { 'server-only': false, 'posthog-node': true, 'posthog-node/edge': false }],
        ['instrumentation.js', { 'server-only': false, 'posthog-node': true, 'posthog-node/edge': false }],
        ['instrumentation.edge.js', { 'server-only': false, 'posthog-node': true, 'posthog-node/edge': false }],
        [
            'server-entry.js',
            {
                'server-only': false,
                'posthog-node': true,
                'posthog-node/edge': false,
                'next/headers.js': false,
                'node:async_hooks': false,
            },
        ],
        [
            'server-entry.edge.js',
            {
                'server-only': false,
                'posthog-node': true,
                'posthog-node/edge': false,
                'next/headers.js': false,
                'node:async_hooks': false,
            },
        ],
    ])('server/edge barrel %s keeps the expected bare imports', (file, expected) => {
        const imports = bareImportsReachableFrom(path.join(DIST_DIR, file))
        for (const [specifier, shouldBeReachable] of Object.entries(expected)) {
            expect(imports.has(specifier)).toBe(shouldBeReachable)
        }
    })

    it('server-entry.edge.js never reaches node:* built-in modules', () => {
        const imports = bareImportsReachableFrom(path.join(DIST_DIR, 'server-entry.edge.js'))
        expect([...imports].filter((specifier) => specifier.startsWith('node:'))).toEqual([])
    })
})
