import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import test from 'node:test'
import { build } from 'vite'
import { createChunkIdSnippet, determineChunkIdFromSource } from '@posthog/plugin-utils'
import posthogRollupPlugin from '../dist/index.js'

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const RELEASE_ID = 'release-worker-1'

function decodeVlq(segment, state) {
    let result = 0
    let shift = 0
    while (state.index < segment.length) {
        const digit = B64.indexOf(segment[state.index++])
        result += (digit & 31) << shift
        shift += 5
        if ((digit & 32) === 0) break
    }
    return result & 1 ? -(result >> 1) : result >> 1
}

function originalLineAtMarker(code, mapJson, marker) {
    const markerIndex = code.indexOf(marker)
    assert.notEqual(markerIndex, -1, `missing marker ${marker}`)
    const prefix = code.slice(0, markerIndex)
    const genLine = prefix.split('\n').length - 1
    const genCol = prefix.length - (prefix.lastIndexOf('\n') + 1)

    const lines = mapJson.mappings.split(';')
    let origLine = 0
    let matchedLine = -1
    for (let lineIndex = 0; lineIndex <= genLine && lineIndex < lines.length; lineIndex++) {
        let currentCol = 0
        if (!lines[lineIndex]) continue
        for (const segment of lines[lineIndex].split(',')) {
            if (!segment) continue
            const state = { index: 0 }
            currentCol += decodeVlq(segment, state)
            if (state.index < segment.length) {
                decodeVlq(segment, state)
                origLine += decodeVlq(segment, state)
                decodeVlq(segment, state)
                if (lineIndex === genLine && currentCol <= genCol) {
                    matchedLine = origLine + 1
                }
            }
        }
    }
    return matchedLine
}

async function createStubHog(root) {
    const logPath = path.join(root, 'hog-calls.jsonl')
    const cliPath = path.join(root, 'hog.mjs')
    await fs.writeFile(
        cliPath,
        `#!/usr/bin/env node
import fs from 'node:fs'
const args = process.argv.slice(2)
const logPath = process.env.HOG_LOG_PATH
if (args[0] === '--version') {
    process.stdout.write('1.0.0\\n')
    process.exit(0)
}
if (args[0] === 'error-tracking' && args[1] === 'release') {
    fs.appendFileSync(logPath, JSON.stringify({ type: 'release', args }) + '\\n')
    process.stdout.write(process.env.POSTHOG_TEST_RELEASE_ID + '\\n')
    process.exit(0)
}
if (args[0] === 'error-tracking' && args[1] === 'upload') {
    let stdin = ''
    process.stdin.setEncoding('utf8')
    process.stdin.on('data', (chunk) => { stdin += chunk })
    process.stdin.on('end', () => {
        fs.appendFileSync(logPath, JSON.stringify({ type: 'upload', args, stdin }) + '\\n')
    })
}
`
    )
    await fs.chmod(cliPath, 0o755)
    return { cliPath, logPath }
}

async function buildWorkerFixture(t, { workerFormat, deleteAfterUpload, explicitWorkerPlugins }) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'posthog-vite8-workers-'))
    t.after(() => fs.rm(dir, { recursive: true, force: true }))

    const { cliPath, logPath } = await createStubHog(dir)
    const prevLog = process.env.HOG_LOG_PATH
    const prevRelease = process.env.POSTHOG_TEST_RELEASE_ID
    process.env.HOG_LOG_PATH = logPath
    process.env.POSTHOG_TEST_RELEASE_ID = RELEASE_ID
    t.after(() => {
        if (prevLog === undefined) delete process.env.HOG_LOG_PATH
        else process.env.HOG_LOG_PATH = prevLog
        if (prevRelease === undefined) delete process.env.POSTHOG_TEST_RELEASE_ID
        else process.env.POSTHOG_TEST_RELEASE_ID = prevRelease
    })

    await fs.writeFile(path.join(dir, 'lazy.js'), 'export const lazyMarker = "lazy-worker-marker";\n')
    await fs.writeFile(
        path.join(dir, 'w1.js'),
        '// header comment\nexport function runW1() {\n  return "w1-marker";\n}\nself.onmessage = () => runW1();\n'
    )
    await fs.writeFile(
        path.join(dir, 'w2.js'),
        'export function runW2() {\n  return "w2-marker";\n}\nself.onmessage = () => runW2();\n'
    )
    await fs.writeFile(
        path.join(dir, 'w3.js'),
        workerFormat === 'es'
            ? 'export async function runW3() {\n  const m = await import("./lazy.js");\n  return "w3-marker-" + m.lazyMarker;\n}\nself.onmessage = () => runW3();\n'
            : 'export function runW3() {\n  return "w3-marker";\n}\nself.onmessage = () => runW3();\n'
    )
    await fs.writeFile(
        path.join(dir, 'index.html'),
        '<!doctype html><html><body><script type="module" src="/main.js"></script></body></html>'
    )
    await fs.writeFile(
        path.join(dir, 'main.js'),
        [
            'import W2 from "./w2.js?worker";',
            'import w3Url from "./w3.js?worker&url";',
            'const w1 = new Worker(new URL("./w1.js", import.meta.url), { type: "module" });',
            'console.log(w1, new W2(), w3Url);',
        ].join('\n')
    )

    const pluginOptions = {
        personalApiKey: 'phx_test',
        projectId: '123',
        cliBinaryPath: cliPath,
        sourcemaps: {
            enabled: true,
            deleteAfterUpload,
            releaseName: 'worker-app',
            releaseVersion: '1.0.0',
        },
    }

    let customWorkerPluginRan = false
    const customWorkerPlugin = {
        name: 'custom-worker-observer',
        buildStart() {
            customWorkerPluginRan = true
        },
    }

    const outDir = path.join(dir, 'dist')
    await build({
        configFile: false,
        root: dir,
        logLevel: 'silent',
        worker: {
            format: workerFormat,
            plugins: () =>
                explicitWorkerPlugins ? [posthogRollupPlugin(pluginOptions), customWorkerPlugin] : [customWorkerPlugin],
        },
        plugins: [posthogRollupPlugin(pluginOptions)],
        build: { outDir, minify: 'oxc' },
    })

    const calls = (await fs.readFile(logPath, 'utf8'))
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line))
    const files = (await fs.readdir(outDir, { recursive: true })).map((f) => f.replaceAll('\\', '/'))
    const jsFiles = files.filter((f) => f.endsWith('.js'))
    const mapFiles = files.filter((f) => f.endsWith('.js.map'))
    const contents = new Map()
    const maps = new Map()

    for (const jsFile of jsFiles) {
        contents.set(jsFile, await fs.readFile(path.join(outDir, jsFile), 'utf8'))
    }
    for (const mapFile of mapFiles) {
        maps.set(mapFile, JSON.parse(await fs.readFile(path.join(outDir, mapFile), 'utf8')))
    }

    return { outDir, jsFiles, mapFiles, contents, maps, calls, customWorkerPluginRan }
}

for (const workerFormat of ['iife', 'es']) {
    test(`injects chunk IDs, uploads workers, and deletes worker maps when deleteAfterUpload is true (${workerFormat})`, async (t) => {
        const { outDir, jsFiles, mapFiles, contents, calls, customWorkerPluginRan } = await buildWorkerFixture(t, {
            workerFormat,
            deleteAfterUpload: true,
            explicitWorkerPlugins: false,
        })

        assert.equal(customWorkerPluginRan, true)

        for (const prefix of ['index-', 'w1-', 'w2-', 'w3-']) {
            assert.ok(
                jsFiles.some((f) => f.includes(prefix)),
                `expected ${prefix} bundle in ${jsFiles.join(', ')}`
            )
        }
        if (workerFormat === 'es') {
            assert.ok(
                jsFiles.some((f) => f.includes('lazy-')),
                `expected split lazy chunk in ${jsFiles.join(', ')}`
            )
        }

        assert.deepEqual(mapFiles, [], `expected all worker and main maps deleted, got ${mapFiles.join(', ')}`)

        const releaseCalls = calls.filter((c) => c.type === 'release')
        const uploadCalls = calls.filter((c) => c.type === 'upload')
        assert.equal(releaseCalls.length, 1, 'release should be resolved once across main and worker builds')
        assert.equal(uploadCalls.length, 1)
        assert.deepEqual(uploadCalls[0].args.slice(0, 3), ['error-tracking', 'upload', '-'])

        const uploadedPaths = uploadCalls[0].stdin.trim().split('\n')
        assert.deepEqual(uploadedPaths.sort(), jsFiles.map((f) => path.join(outDir, f)).sort())

        for (const [jsFile, code] of contents) {
            const chunkId = determineChunkIdFromSource(code)
            assert.ok(chunkId, `${jsFile} should have //# chunkId= comment`)
            assert.ok(
                code.startsWith(`${createChunkIdSnippet(chunkId, RELEASE_ID)}\n`),
                `${jsFile} should start with exact unminified chunk ID + release snippet`
            )
        }
    })

    test(`preserves accurate worker source maps when deleteAfterUpload is false (${workerFormat})`, async (t) => {
        const { jsFiles, mapFiles, contents, maps, calls } = await buildWorkerFixture(t, {
            workerFormat,
            deleteAfterUpload: false,
            explicitWorkerPlugins: false,
        })

        assert.equal(calls.filter((c) => c.type === 'release').length, 1)
        assert.equal(calls.filter((c) => c.type === 'upload').length, 1)

        for (const jsFile of jsFiles) {
            assert.ok(mapFiles.includes(`${jsFile}.map`), `expected map for ${jsFile}`)
            const code = contents.get(jsFile)
            const chunkId = determineChunkIdFromSource(code)
            assert.ok(chunkId, `${jsFile} should have //# chunkId= comment`)
            assert.ok(
                code.startsWith(`${createChunkIdSnippet(chunkId, RELEASE_ID)}\n`),
                `${jsFile} should start with exact unminified snippet`
            )
        }

        const w1File = jsFiles.find((f) => f.includes('w1-'))
        assert.ok(w1File)
        assert.equal(originalLineAtMarker(contents.get(w1File), maps.get(`${w1File}.map`), 'w1-marker'), 3)

        const w2File = jsFiles.find((f) => f.includes('w2-'))
        assert.ok(w2File)
        assert.equal(originalLineAtMarker(contents.get(w2File), maps.get(`${w2File}.map`), 'w2-marker'), 2)
    })
}

test('deduplicates cleanly when worker.plugins already includes posthogRollupPlugin', async (t) => {
    const { jsFiles, contents, customWorkerPluginRan } = await buildWorkerFixture(t, {
        workerFormat: 'iife',
        deleteAfterUpload: false,
        explicitWorkerPlugins: true,
    })

    assert.equal(customWorkerPluginRan, true)
    for (const jsFile of jsFiles) {
        const code = contents.get(jsFile)
        assert.equal(code.includes('/*posthog-chunk-id-snippet*/'), false, `${jsFile} leaked raw placeholder`)
        const chunkId = determineChunkIdFromSource(code)
        assert.ok(chunkId, `${jsFile} should have //# chunkId= comment`)
        assert.ok(
            code.startsWith(`${createChunkIdSnippet(chunkId, RELEASE_ID)}\n`),
            `${jsFile} should start with exact unminified snippet`
        )
    }
})
