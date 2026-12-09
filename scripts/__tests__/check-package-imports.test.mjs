import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'

const { checkPackageImports } = createRequire(import.meta.url)('../check-package-imports.js')

async function check(manifest, files) {
    const root = mkdtempSync(join(tmpdir(), 'package-imports-'))
    try {
        for (const [file, content] of Object.entries({
            'package.json': JSON.stringify({ name: 'sdk', ...manifest }),
            ...files,
        })) {
            mkdirSync(dirname(join(root, file)), { recursive: true })
            writeFileSync(join(root, file), content)
        }
        return [...(await checkPackageImports(root)).keys()]
    } finally {
        rmSync(root, { recursive: true, force: true })
    }
}

const withOptionalPeer = {
    exports: { '.': './dist/index.mjs', './extra': './dist/extra.mjs' },
    peerDependencies: { extra: '*' },
    peerDependenciesMeta: { extra: { optional: true } },
}

test('reports an import that minifying folds back into a static specifier (#6081)', async () => {
    const violations = await check(withOptionalPeer, {
        'dist/index.mjs': "import { load } from './load.mjs'\nexport { load }\n",
        'dist/load.mjs': [
            "const HIDDEN = 'extra'",
            'export function load() {',
            '  return import(/* webpackIgnore: true */ HIDDEN)',
            '}',
        ].join('\n'),
        'dist/extra.mjs': 'export {}\n',
    })
    assert.deepEqual(violations, [
        'sdk: minifying reveals hidden import extra',
        'sdk: root entry point imports optional peer extra',
    ])
})

test('reports an optional peer the root entry point imports directly (#5875)', async () => {
    const violations = await check(withOptionalPeer, {
        'dist/index.mjs': "export function load() {\n  return import('extra')\n}\n",
        'dist/extra.mjs': 'export {}\n',
    })
    assert.deepEqual(violations, ['sdk: root entry point imports optional peer extra'])
})

test('accepts a specifier passed as a default parameter and optional peers behind a subpath', async () => {
    const violations = await check(withOptionalPeer, {
        'dist/index.mjs': [
            'export function load(specifier = "extra") {',
            '  return import(/* webpackIgnore: true */ specifier)',
            '}',
        ].join('\n'),
        'dist/extra.mjs': "export * from 'extra'\n",
    })
    assert.deepEqual(violations, [])
})

test('finds require() calls in CommonJS entry points', async () => {
    const violations = await check(
        {
            main: 'dist/index.js',
            peerDependencies: { extra: '*' },
            peerDependenciesMeta: { extra: { optional: true } },
        },
        { 'dist/index.js': "try {\n  module.exports = require('extra')\n} catch {}\n" }
    )
    assert.deepEqual(violations, ['sdk: root entry point imports optional peer extra'])
})

test('ignores Node.js built-ins and required dependencies', async () => {
    const violations = await check(
        { exports: './dist/index.mjs', dependencies: { dep: '1' } },
        {
            'dist/index.mjs': [
                "const BUILTIN = 'node:async_hooks'",
                "const DEP = 'dep'",
                'export const load = () => Promise.all([import(BUILTIN), import(DEP)])',
            ].join('\n'),
        }
    )
    assert.deepEqual(violations, [])
})

test('reports undeclared packages, even when the import is already visible', async () => {
    const violations = await check(
        { exports: './dist/index.mjs', devDependencies: { missing: '1' } },
        { 'dist/index.mjs': "export * from 'missing'\n" }
    )
    assert.deepEqual(violations, ['sdk: imports undeclared package missing'])
})

test('checks every packed file a wildcard export matches', async () => {
    const violations = await check(
        { exports: { '.': './dist/index.mjs', './plugins/*': './dist/plugins/*.mjs' } },
        {
            'dist/index.mjs': 'export {}\n',
            'dist/plugins/nested/a.mjs': "const HIDDEN = 'missing'\nexport const load = () => import(HIDDEN)\n",
        }
    )
    assert.deepEqual(violations, [
        'sdk: minifying reveals hidden import missing',
        'sdk: imports undeclared package missing',
    ])
})

test('checks the implicit index.js root when the manifest has no entry fields', async () => {
    const violations = await check(
        { peerDependencies: { extra: '*' }, peerDependenciesMeta: { extra: { optional: true } } },
        { 'index.js': "module.exports = require('extra')\n" }
    )
    assert.deepEqual(violations, ['sdk: root entry point imports optional peer extra'])
})

test('ignores prefix-only built-ins and URL imports, and bundles module entries as ESM', async () => {
    const violations = await check(
        { main: './index.cjs', module: './index.esm.js' },
        {
            'index.cjs': 'module.exports = {}\n',
            'index.esm.js': [
                "import test from 'node:test'",
                "export const remote = () => import('https://cdn.example.com/module.js')",
                'await Promise.resolve()',
                'export { test }',
            ].join('\n'),
        }
    )
    assert.deepEqual(violations, [])
})

test('follows self-references from the root entry point', async () => {
    const violations = await check(withOptionalPeer, {
        'dist/index.mjs': "export * from 'sdk/extra'\n",
        'dist/extra.mjs': "export * from 'extra'\n",
    })
    assert.deepEqual(violations, ['sdk: root entry point imports optional peer extra'])
})

test('checks extensionless wildcard exports and an extensionless main', async () => {
    const violations = await check(
        {
            main: 'dist/index',
            exports: { './plugins/*': './dist/plugins/*' },
            peerDependencies: { extra: '*' },
            peerDependenciesMeta: { extra: { optional: true } },
        },
        {
            'dist/index.js': "module.exports = require('extra')\n",
            'dist/plugins/a.js': "module.exports = require('missing')\n",
        }
    )
    assert.deepEqual(violations.sort(), [
        'sdk: imports undeclared package missing',
        'sdk: root entry point imports optional peer extra',
    ])
})

test('handles optionalDependencies, repeated wildcards and nested ESM package scopes', async () => {
    const violations = await check(
        {
            exports: {
                '.': { import: './esm/index.js', require: './index.cjs' },
                './plugins/*': './dist/*/index-*.js',
            },
            optionalDependencies: { native: '1' },
        },
        {
            'index.cjs': "try {\n  module.exports = require('native')\n} catch {}\n",
            'esm/package.json': JSON.stringify({ type: 'module' }),
            'esm/index.js': 'await Promise.resolve()\nexport {}\n',
            'dist/foo/index-foo.js': "module.exports = require('missing')\n",
        }
    )
    assert.deepEqual(violations, ['sdk: imports undeclared package missing'])
})
