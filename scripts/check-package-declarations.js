/* eslint-disable typescript/no-require-imports, posthog-js/no-direct-array-check -- A CommonJS CI check. */
const fs = require('fs')
const path = require('path')
const { builtinModules } = require('module')
const ts = require('typescript')

// Accepted violations. Stale entries fail the check, so remove an entry once its package no longer reports it.
const BASELINE = new Set([
    // Nuxt's generated .nuxt/tsconfig.json maps @nuxt/schema in every Nuxt app, which the module types augment.
    '@posthog/nuxt: types import undeclared package @nuxt/schema',
])

const builtins = new Set(builtinModules)

function packageNameOf(specifier) {
    const parts = specifier.split('/')
    return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
}

function typesPackageOf(name) {
    return `@types/${name.replace(/^@/, '').replace('/', '__')}`
}

function isDeclarationFile(file) {
    return /\.d\.[cm]?ts$/.test(file)
}

function collectDeclarationTargets(value, targets) {
    if (typeof value === 'string') {
        if (isDeclarationFile(value)) targets.add(value)
    } else if (value && typeof value === 'object') {
        for (const item of Object.values(value)) collectDeclarationTargets(item, targets)
    }
}

function listFiles(directory, files = []) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const fullPath = path.join(directory, entry.name)
        if (entry.isDirectory() && entry.name !== 'node_modules') listFiles(fullPath, files)
        else if (entry.isFile()) files.push(fullPath)
    }
    return files
}

// Matches a `*` subpath pattern the way Node and TypeScript do: `*` may span directories, and every `*` stands for the same text.
function expandTarget(directory, target, files) {
    const file = path.resolve(directory, target)
    if (!target.includes('*')) return fs.existsSync(file) ? [file] : []
    const [first, ...rest] = file.split('*').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    const pattern = new RegExp(`^${first}(.+)${rest.join('\\1')}$`)
    return files.filter((candidate) => pattern.test(candidate))
}

function resolveRelativeDeclaration(fromFile, specifier) {
    const base = path.resolve(path.dirname(fromFile), specifier)
    const jsExtension = base.match(/\.([mc]?)js$/)
    const candidates = isDeclarationFile(base) ? [base] : []
    if (jsExtension) {
        candidates.push(base.replace(/\.[mc]?js$/, `.d.${jsExtension[1]}ts`))
    } else {
        candidates.push(`${base}.d.ts`, `${base}.d.mts`, `${base}.d.cts`, path.join(base, 'index.d.ts'))
    }
    return candidates.find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile())
}

function bareImportsReachableFrom(entrypoints, resolveSelfReference) {
    const imports = new Map()
    const visited = new Set()
    const queue = [...entrypoints]
    while (queue.length > 0) {
        const file = queue.shift()
        if (visited.has(file)) continue
        visited.add(file)
        const info = ts.preProcessFile(fs.readFileSync(file, 'utf8'), true, true)
        for (const { fileName } of info.referencedFiles) {
            const resolved = resolveRelativeDeclaration(file, fileName)
            if (resolved) queue.push(resolved)
        }
        for (const { fileName: specifier } of [...info.importedFiles, ...info.typeReferenceDirectives]) {
            const selfReference = resolveSelfReference(specifier)
            if (specifier.startsWith('.')) {
                const resolved = resolveRelativeDeclaration(file, specifier)
                if (resolved) queue.push(resolved)
            } else if (selfReference) {
                queue.push(...selfReference)
            } else if (!imports.has(specifier)) {
                imports.set(specifier, file)
            }
        }
    }
    return imports
}

// Nested package.json files in the tarball act as subpath entrypoints for packages without an exports map.
function findManifests(directory, manifests = []) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const fullPath = path.join(directory, entry.name)
        if (entry.isDirectory() && entry.name !== 'node_modules') findManifests(fullPath, manifests)
        else if (entry.name === 'package.json') manifests.push(fullPath)
    }
    return manifests
}

function declarationEntrypoints(packageRoot, packageJson) {
    const files = listFiles(packageRoot)
    const root = new Set()
    const all = new Set()
    const add = (set, directory, target) => {
        for (const file of expandTarget(directory, target, files)) set.add(file)
    }
    for (const manifestPath of findManifests(packageRoot)) {
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
        const directory = path.dirname(manifestPath)
        const targets = new Set()
        for (const field of ['types', 'typings']) if (typeof manifest[field] === 'string') targets.add(manifest[field])
        collectDeclarationTargets(manifest.exports, targets)
        collectDeclarationTargets(manifest.typesVersions, targets)
        for (const target of targets) add(all, directory, target)
    }
    for (const field of ['types', 'typings']) {
        if (typeof packageJson[field] === 'string') add(root, packageRoot, packageJson[field])
    }
    const rootExport =
        packageJson.exports && typeof packageJson.exports === 'object' && !Array.isArray(packageJson.exports)
            ? (packageJson.exports['.'] ??
              (Object.keys(packageJson.exports).some((key) => key.startsWith('.')) ? undefined : packageJson.exports))
            : packageJson.exports
    const rootTargets = new Set()
    collectDeclarationTargets(rootExport, rootTargets)
    for (const target of rootTargets) add(root, packageRoot, target)

    const subpaths = new Map()
    if (packageJson.exports && typeof packageJson.exports === 'object' && !Array.isArray(packageJson.exports)) {
        for (const [key, value] of Object.entries(packageJson.exports)) {
            if (!key.startsWith('.')) continue
            const targets = new Set()
            collectDeclarationTargets(value, targets)
            subpaths.set(key, [...targets])
        }
    }
    // Resolves `<package name>/<subpath>` through the package's own exports map, as TypeScript does for self-references.
    const resolveSelfReference = (specifier) => {
        if (specifier !== packageJson.name && !specifier.startsWith(`${packageJson.name}/`)) return undefined
        const subpath = `.${specifier.slice(packageJson.name.length)}`
        const exact = subpaths.get(subpath)
        if (exact) return exact.flatMap((target) => expandTarget(packageRoot, target, files))
        for (const [key, targets] of subpaths) {
            if (!key.includes('*')) continue
            const [prefix, suffix] = key.split('*')
            if (!subpath.startsWith(prefix) || !subpath.endsWith(suffix)) continue
            const match = subpath.slice(prefix.length, subpath.length - suffix.length)
            return targets.flatMap((target) => expandTarget(packageRoot, target.replaceAll('*', match), files))
        }
        return []
    }
    return { root, all, resolveSelfReference }
}

/**
 * Checks that consumers can resolve every bare import in a package's published declarations.
 * Workspace hoisting hides devDependency-only type imports locally, so this reads the packed files.
 */
function checkPackageDeclarations(packageRoot) {
    const packageJson = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8'))
    const optionalPeers = new Set(
        Object.entries(packageJson.peerDependenciesMeta ?? {})
            .filter(([, meta]) => meta?.optional)
            .map(([name]) => name)
    )
    const peers = Object.keys(packageJson.peerDependencies ?? {})
    const required = new Set([
        ...Object.keys(packageJson.dependencies ?? {}),
        ...peers.filter((name) => !optionalPeers.has(name)),
    ])
    const declared = new Set([...required, ...peers, ...Object.keys(packageJson.optionalDependencies ?? {})])
    const isRequired = (name) => required.has(name) || required.has(typesPackageOf(name))
    const isDeclared = (name) => declared.has(name) || declared.has(typesPackageOf(name))
    const isOptionalPeer = (name) =>
        !isRequired(name) && (optionalPeers.has(name) || optionalPeers.has(typesPackageOf(name)))
    // `/// <reference types="node" />` pulls in the same built-in types as a `node:` import.
    const isBuiltin = (specifier) =>
        specifier === 'node' || specifier.startsWith('node:') || builtins.has(packageNameOf(specifier))

    const { root, all, resolveSelfReference } = declarationEntrypoints(packageRoot, packageJson)
    const violations = new Map()
    const report = (message, file) => {
        const key = `${packageJson.name}: ${message}`
        if (!violations.has(key)) violations.set(key, path.relative(packageRoot, file).split(path.sep).join('/'))
    }

    for (const [specifier, file] of bareImportsReachableFrom(all, resolveSelfReference)) {
        const name = packageNameOf(specifier)
        if (name === packageJson.name || isDeclared(name)) continue
        if (isBuiltin(specifier)) {
            if (!packageJson.engines?.node)
                report(`types import Node.js built-in ${specifier} without engines.node`, file)
            continue
        }
        report(`types import undeclared package ${name}`, file)
    }

    // Optional peers are fine behind a subpath that only their users import, but not in the root entry.
    for (const [specifier, file] of bareImportsReachableFrom(root, resolveSelfReference)) {
        const name = packageNameOf(specifier)
        if (name !== packageJson.name && isOptionalPeer(name)) {
            report(`root types import optional peer ${name}`, file)
        }
    }

    return violations
}

module.exports = { BASELINE, checkPackageDeclarations }
