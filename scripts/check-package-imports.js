/* eslint-disable typescript/no-require-imports, posthog-js/no-direct-array-check -- A CommonJS CI check. */
const fs = require('fs')
const path = require('path')
const { isBuiltin } = require('module')
const { build } = require('esbuild')
const { minify } = require('terser')

// Accepted violations. Stale entries fail the check, so remove an entry once its package no longer reports it.
const BASELINE = new Set([
    // The import catches the failure, and Next.js apps deployed to Vercel have the package.
    '@posthog/next: root entry point imports optional peer @vercel/functions',
    // The ./expo and ./metro subpaths run in an Expo project's own config, where these packages are always installed.
    'posthog-react-native: imports undeclared package @expo/config',
    'posthog-react-native: imports undeclared package @expo/config-plugins',
    'posthog-react-native: imports undeclared package expo',
    // Metro only bundles literal require() calls, so optional native modules have to stay visible. Each one is guarded.
    'posthog-react-native: root entry point imports optional peer @posthog/react-native-plugin',
    'posthog-react-native: root entry point imports optional peer @react-native-async-storage/async-storage',
    'posthog-react-native: root entry point imports optional peer @react-navigation/native',
    'posthog-react-native: root entry point imports optional peer expo-application',
    'posthog-react-native: root entry point imports optional peer expo-device',
    'posthog-react-native: root entry point imports optional peer expo-file-system',
    'posthog-react-native: root entry point imports optional peer expo-localization',
    'posthog-react-native: root entry point imports optional peer expo-updates',
    'posthog-react-native: root entry point imports optional peer react-native-device-info',
    'posthog-react-native: root entry point imports optional peer react-native-localize',
    'posthog-react-native: root entry point imports optional peer react-native-navigation',
    'posthog-react-native: root entry point imports optional peer react-native-safe-area-context',
    'posthog-react-native: root entry point imports optional peer react-native-svg',
])

// Built-ins and URL imports such as `https:` or `data:` are not npm packages.
const isPackageSpecifier = (specifier) => !isBuiltin(specifier) && !/^[a-z][a-z\d+.-]*:/i.test(specifier)

function packageNameOf(specifier) {
    const parts = specifier.split('/')
    return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
}

function listFiles(root, directory = root, files = []) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const fullPath = path.join(directory, entry.name)
        if (entry.isDirectory() && entry.name !== 'node_modules') listFiles(root, fullPath, files)
        else if (entry.isFile()) files.push(path.relative(root, fullPath).split(path.sep).join('/'))
    }
    return files
}

const isScript = (file) => /\.[cm]?js$/.test(file)

// Node substitutes the same matched text for every `*` in an exports target.
function matchesPattern(pattern, file) {
    const [first, ...rest] = pattern.split('*')
    if (!file.startsWith(first)) return false
    for (let end = first.length + 1; end <= file.length; end++) {
        const match = file.slice(first.length, end)
        if (rest.reduce((expected, part) => expected + match + part, first) === file) return true
    }
    return false
}

// The `type` of the nearest package.json that encloses `file`, which decides how Node loads a .js file.
function packageTypeOf(packageRoot, file) {
    for (let directory = path.dirname(file); directory.startsWith(packageRoot); directory = path.dirname(directory)) {
        const manifest = path.join(directory, 'package.json')
        if (fs.existsSync(manifest)) return JSON.parse(fs.readFileSync(manifest, 'utf8')).type
    }
    return undefined
}

// Maps each JavaScript entry file to whether it is reachable from the package root (`.`) and whether it is ESM.
function scriptEntrypoints(packageRoot, packageJson) {
    const files = listFiles(packageRoot)
    const entrypoints = new Map()
    const record = (file, isRoot, isModule) => {
        const previous = entrypoints.get(file)
        entrypoints.set(file, { isRoot: previous?.isRoot || isRoot, isModule: previous?.isModule || isModule })
    }
    // An exports target is exact, or a `*` pattern that matches any packed file, across directories, as in Node.
    const addExport = (target, isRoot) => {
        if (typeof target !== 'string') return
        const pattern = path.posix.normalize(target)
        const matches = pattern.includes('*') ? files.filter((file) => matchesPattern(pattern, file)) : [pattern]
        for (const file of matches.filter(isScript)) record(file, isRoot, false)
    }
    // Legacy fields may leave out the extension or point at a directory, as Node's CommonJS resolver allows.
    const addLegacy = (target, isModule = false) => {
        if (typeof target !== 'string') return
        const base = path.posix.normalize(target).replace(/\/$/, '')
        const file = [base, `${base}.js`, `${base}/index.js`].find((candidate) => files.includes(candidate))
        if (file && isScript(file)) record(file, true, isModule)
    }
    const walk = (value, isRoot) => {
        if (typeof value === 'string') addExport(value, isRoot)
        else if (Array.isArray(value)) for (const item of value) walk(item, isRoot)
        else if (value && typeof value === 'object') {
            for (const [key, item] of Object.entries(value)) walk(item, key.startsWith('.') ? key === '.' : isRoot)
        }
    }
    walk(packageJson.exports, true)
    addLegacy(packageJson.module, true)
    addLegacy(packageJson['react-native'])
    addLegacy(packageJson.main ?? 'index.js')
    if (typeof packageJson.browser === 'string') addLegacy(packageJson.browser)
    return entrypoints
}

// Every bare specifier a bundler tries to resolve in `code`.
async function bundlerVisibleImports(code, resolveDir, format) {
    const found = new Set()
    await build({
        stdin: { contents: code, resolveDir, loader: 'js' },
        bundle: true,
        write: false,
        logLevel: 'silent',
        platform: 'neutral',
        format,
        plugins: [
            {
                name: 'record-bare-imports',
                setup(pluginBuild) {
                    pluginBuild.onResolve({ filter: /^[^./]/ }, ({ path: specifier }) => {
                        if (isPackageSpecifier(specifier)) found.add(specifier)
                        return { path: specifier, external: true }
                    })
                },
            },
        ],
    })
    return found
}

/**
 * Checks which packages a bundler tries to resolve when it bundles each published entry point,
 * before and after minifying. Reads the packed files, like the declaration check.
 */
async function checkPackageImports(packageRoot) {
    const packageJson = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8'))
    const optionalPeers = new Set(
        Object.entries(packageJson.peerDependenciesMeta ?? {})
            .filter(([, meta]) => meta?.optional)
            .map(([name]) => name)
    )
    const required = new Set([
        ...Object.keys(packageJson.dependencies ?? {}),
        ...Object.keys(packageJson.peerDependencies ?? {}).filter((name) => !optionalPeers.has(name)),
    ])
    const declared = new Set([
        packageJson.name,
        ...required,
        ...optionalPeers,
        ...Object.keys(packageJson.optionalDependencies ?? {}),
    ])
    const violations = new Map()
    const report = (message, file) => {
        const key = `${packageJson.name}: ${message}`
        if (!violations.has(key)) violations.set(key, file)
    }

    for (const [file, { isRoot, isModule }] of scriptEntrypoints(packageRoot, packageJson)) {
        const entrypoint = path.join(packageRoot, file)
        if (!fs.existsSync(entrypoint)) continue
        // Keep CommonJS as CommonJS: converting it to ESM hides require() calls behind an esbuild helper.
        const format =
            !isModule &&
            (file.endsWith('.cjs') || (file.endsWith('.js') && packageTypeOf(packageRoot, entrypoint) !== 'module'))
                ? 'cjs'
                : 'esm'
        // Inline the package's own modules and keep every other package external.
        const flattened = await build({
            entryPoints: [entrypoint],
            bundle: true,
            write: false,
            logLevel: 'silent',
            platform: 'neutral',
            format,
            mainFields: ['module', 'main'],
            plugins: [
                {
                    name: 'external-packages',
                    setup(pluginBuild) {
                        pluginBuild.onResolve({ filter: /^[^./]/ }, ({ path: specifier, kind }) =>
                            kind === 'entry-point' || packageNameOf(specifier) === packageJson.name
                                ? undefined
                                : { path: specifier, external: true }
                        )
                    },
                },
            ],
        })
        const code = flattened.outputFiles[0].text
        // Terser folds constants into import() calls the way Bun's minifier does, and Bun then resolves them.
        const minified = (await minify(code, { module: format === 'esm', compress: { passes: 3, unsafe: true } })).code
        const before = await bundlerVisibleImports(code, packageRoot, format)
        const after = await bundlerVisibleImports(minified, packageRoot, format)

        // Revealing a required dependency is harmless; anything else may be missing when the bundler resolves it.
        for (const specifier of after) {
            if (!before.has(specifier) && !required.has(packageNameOf(specifier))) {
                report(`minifying reveals hidden import ${specifier}`, file)
            }
        }
        for (const specifier of new Set([...before, ...after])) {
            const name = packageNameOf(specifier)
            // Workspace hoisting resolves undeclared packages locally, but consumers don't have them.
            if (!declared.has(name)) report(`imports undeclared package ${name}`, file)
            // Bundlers include an installed optional peer and fail on a missing one, even if the app never uses it.
            else if (isRoot && optionalPeers.has(name)) report(`root entry point imports optional peer ${name}`, file)
        }
    }
    return violations
}

module.exports = { BASELINE, checkPackageImports }
