import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'

const { checkPackageDeclarations } = createRequire(import.meta.url)('../check-package-declarations.js')

function check(manifest, files) {
    const root = mkdtempSync(join(tmpdir(), 'package-declarations-'))
    try {
        for (const [file, content] of Object.entries({
            'package.json': JSON.stringify({ name: 'sdk', ...manifest }),
            ...files,
        })) {
            mkdirSync(dirname(join(root, file)), { recursive: true })
            writeFileSync(join(root, file), content)
        }
        return [...checkPackageDeclarations(root).keys()]
    } finally {
        rmSync(root, { recursive: true, force: true })
    }
}

test('reports a devDependency-only type import reachable from the root types (#6078)', () => {
    const violations = check(
        { types: 'dist/index.d.ts', engines: { node: '>=22' }, devDependencies: { '@types/express': '^5' } },
        {
            'dist/index.d.ts': "export * from './extensions/express'\n",
            'dist/extensions/express.d.ts': "import type { Request } from 'express';\nexport type R = Request\n",
        }
    )
    assert.deepEqual(violations, ['sdk: types import undeclared package express'])
})

test('accepts dependencies, peers, @types packages, self imports and Node built-ins in Node packages', () => {
    const violations = check(
        {
            types: 'dist/index.d.ts',
            engines: { node: '>=22' },
            dependencies: { '@posthog/core': '1' },
            peerDependencies: { '@types/react': '*' },
        },
        {
            'dist/index.d.ts': [
                "import type { A } from '@posthog/core/sub'",
                "import type { B } from 'react'",
                "import type { C } from 'sdk/other'",
                "import type { IncomingMessage } from 'node:http'",
                "import type { D } from './d.js'",
                'export type T = [A, B, C, IncomingMessage, D]',
            ].join('\n'),
            'dist/d.d.ts': 'export type D = 1\n',
        }
    )
    assert.deepEqual(violations, [])
})

test('reports Node.js built-ins in packages without engines.node', () => {
    const violations = check(
        { types: 'dist/index.d.ts' },
        { 'dist/index.d.ts': "import type { IncomingMessage } from 'node:http'\nexport type T = IncomingMessage\n" }
    )
    assert.deepEqual(violations, ['sdk: types import Node.js built-in node:http without engines.node'])
})

test('allows optional peers behind a subpath but not in the root types', () => {
    const manifest = {
        exports: {
            '.': { types: './dist/index.d.ts' },
            './otel': { types: './dist/otel.d.ts' },
        },
        peerDependencies: { '@opentelemetry/api': '^1' },
        peerDependenciesMeta: { '@opentelemetry/api': { optional: true } },
    }
    const otel = "import type { Span } from '@opentelemetry/api'\nexport type S = Span\n"
    assert.deepEqual(check(manifest, { 'dist/index.d.ts': 'export {}\n', 'dist/otel.d.ts': otel }), [])
    assert.deepEqual(check(manifest, { 'dist/index.d.ts': "export * from './otel'\n", 'dist/otel.d.ts': otel }), [
        'sdk: root types import optional peer @opentelemetry/api',
    ])
})

test('follows nested package.json types entrypoints and type references', () => {
    const violations = check(
        { types: 'dist/index.d.ts' },
        {
            'dist/index.d.ts': 'export {}\n',
            'react/package.json': JSON.stringify({ name: 'sdk-react', private: true, types: '../dist/react.d.ts' }),
            'dist/react.d.ts': '/// <reference types="vite/client" />\nexport {}\n',
        }
    )
    assert.deepEqual(violations, ['sdk: types import undeclared package vite'])
})

test('expands wildcard declaration exports against the packed files', () => {
    const violations = check(
        { exports: { './utils/*': { types: './dist/utils/*.d.ts' } } },
        { 'dist/utils/url.d.ts': "import type { A } from 'vite'\nexport type T = A\n" }
    )
    assert.deepEqual(violations, ['sdk: types import undeclared package vite'])
})

test('follows triple-slash path references', () => {
    const violations = check(
        { types: 'dist/index.d.ts' },
        {
            'dist/index.d.ts': '/// <reference path="./extra.d.ts" />\nexport {}\n',
            'dist/extra.d.ts': "import type { A } from 'vite'\nexport type T = A\n",
        }
    )
    assert.deepEqual(violations, ['sdk: types import undeclared package vite'])
})

test('follows package self-references when checking the root types for optional peers', () => {
    const violations = check(
        {
            exports: { '.': { types: './dist/index.d.ts' }, './otel': { types: './dist/otel.d.ts' } },
            peerDependencies: { '@opentelemetry/api': '^1' },
            peerDependenciesMeta: { '@opentelemetry/api': { optional: true } },
        },
        {
            'dist/index.d.ts': "export * from 'sdk/otel'\n",
            'dist/otel.d.ts': "import type { Span } from '@opentelemetry/api'\nexport type S = Span\n",
        }
    )
    assert.deepEqual(violations, ['sdk: root types import optional peer @opentelemetry/api'])
})

test('treats the node type reference as a Node.js built-in', () => {
    const types = '/// <reference types="node" />\nexport declare const b: Buffer\n'
    assert.deepEqual(check({ types: 'dist/index.d.ts', engines: { node: '>=22' } }, { 'dist/index.d.ts': types }), [])
    assert.deepEqual(check({ types: 'dist/index.d.ts' }, { 'dist/index.d.ts': types }), [
        'sdk: types import Node.js built-in node without engines.node',
    ])
})

test('accepts optional dependencies, in the root types too', () => {
    const violations = check(
        { types: 'dist/index.d.ts', optionalDependencies: { vite: '1' } },
        { 'dist/index.d.ts': "import type { A } from 'vite'\nexport type T = A\n" }
    )
    assert.deepEqual(violations, [])
})

test('substitutes the same match for every wildcard in a declaration export target', () => {
    const violations = check(
        { exports: { './utils/*': { types: './dist/*/*.d.ts' } } },
        {
            'dist/url/url.d.ts': "import type { A } from 'vite'\nexport type T = A\n",
            'dist/url/other.d.ts': "import type { B } from 'react'\nexport type T = B\n",
        }
    )
    assert.deepEqual(violations, ['sdk: types import undeclared package vite'])
})

test('follows self-references through a repeated wildcard export target', () => {
    const violations = check(
        {
            exports: { '.': { types: './dist/index.d.ts' }, './utils/*': { types: './dist/*/*.d.ts' } },
            peerDependencies: { '@opentelemetry/api': '^1' },
            peerDependenciesMeta: { '@opentelemetry/api': { optional: true } },
        },
        {
            'dist/index.d.ts': "export * from 'sdk/utils/otel'\n",
            'dist/otel/otel.d.ts': "import type { Span } from '@opentelemetry/api'\nexport type S = Span\n",
        }
    )
    assert.deepEqual(violations, ['sdk: root types import optional peer @opentelemetry/api'])
})
