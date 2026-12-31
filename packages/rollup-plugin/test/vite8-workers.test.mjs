import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { build } from 'vite'
import { determineChunkIdFromSource } from '@posthog/plugin-utils'
import posthogRollupPlugin from '../dist/index.js'

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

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

async function buildWorkerFixture({ workerFormat, deleteAfterUpload }) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'posthog-vite8-workers-'))
    try {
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

        const outDir = path.join(dir, 'dist')
        await build({
            root: dir,
            logLevel: 'silent',
            worker: { format: workerFormat },
            plugins: [
                posthogRollupPlugin({
                    personalApiKey: '',
                    projectId: '123',
                    sourcemaps: {
                        enabled: true,
                        deleteAfterUpload,
                    },
                }),
            ],
            build: { outDir },
        })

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

        return { jsFiles, mapFiles, contents, maps }
    } finally {
        await fs.rm(dir, { recursive: true, force: true })
    }
}

for (const workerFormat of ['iife', 'es']) {
    test(`injects chunk IDs and deletes worker maps when deleteAfterUpload is true (${workerFormat})`, async () => {
        const { jsFiles, mapFiles, contents } = await buildWorkerFixture({
            workerFormat,
            deleteAfterUpload: true,
        })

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

        for (const [jsFile, code] of contents) {
            const chunkId = determineChunkIdFromSource(code)
            assert.ok(chunkId, `${jsFile} should have //# chunkId= comment`)
            assert.ok(code.includes(`"${chunkId}"`) || code.includes(`'${chunkId}'`) || code.includes(chunkId))
            assert.ok(code.includes('_posthogChunkIds'), `${jsFile} should include _posthogChunkIds snippet`)
        }
    })

    test(`preserves accurate worker source maps when deleteAfterUpload is false (${workerFormat})`, async () => {
        const { jsFiles, mapFiles, contents, maps } = await buildWorkerFixture({
            workerFormat,
            deleteAfterUpload: false,
        })

        for (const jsFile of jsFiles) {
            assert.ok(mapFiles.includes(`${jsFile}.map`), `expected map for ${jsFile}`)
            const code = contents.get(jsFile)
            assert.ok(determineChunkIdFromSource(code), `${jsFile} should have //# chunkId= comment`)
        }

        const w1File = jsFiles.find((f) => f.includes('w1-'))
        assert.ok(w1File)
        assert.equal(originalLineAtMarker(contents.get(w1File), maps.get(`${w1File}.map`), 'w1-marker'), 3)

        const w2File = jsFiles.find((f) => f.includes('w2-'))
        assert.ok(w2File)
        assert.equal(originalLineAtMarker(contents.get(w2File), maps.get(`${w2File}.map`), 'w2-marker'), 2)
    })
}
