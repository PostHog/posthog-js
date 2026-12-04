import { spawnSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'

import { SOURCE_CONTENT_PLACEHOLDER, stripSourceMapSourcesContent } from '../../scripts/strip-sourcemap-sources-content'

describe('stripSourceMapSourcesContent', () => {
    let packageRoot: string

    beforeEach(() => {
        packageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'posthog-strip-sourcemaps-'))
        fs.mkdirSync(path.join(packageRoot, 'dist'))
    })

    afterEach(() => {
        fs.rmSync(packageRoot, { recursive: true, force: true })
    })

    it('fails packing when no source maps are present', () => {
        const scriptsDir = path.join(packageRoot, 'scripts')
        const scriptPath = path.join(scriptsDir, 'strip-sourcemap-sources-content.js')
        fs.mkdirSync(scriptsDir)
        fs.copyFileSync(path.resolve(__dirname, '../../scripts/strip-sourcemap-sources-content.js'), scriptPath)

        const result = spawnSync(process.execPath, [scriptPath], { encoding: 'utf8' })

        expect(result.status).toBe(1)
        expect(result.stderr).toContain('FAIL: no source maps found in dist/, lib/ or react/dist/')
    })

    it.each(['main.js.map', 'module.mjs.map'])('retains %s while replacing sourcesContent', (fileName) => {
        const mapPath = path.join(packageRoot, 'dist', fileName)
        fs.writeFileSync(
            mapPath,
            JSON.stringify({
                version: 3,
                sources: ['main.ts'],
                sourcesContent: ['export const value = 1'],
                names: ['value'],
                mappings: 'AAAA',
            })
        )

        expect(stripSourceMapSourcesContent(packageRoot)).toMatchObject({ stripped: 1, total: 1 })
        expect(fs.existsSync(mapPath)).toBe(true)
        const result = JSON.parse(fs.readFileSync(mapPath, 'utf8'))
        expect(result).toEqual({
            version: 3,
            sources: ['main.ts'],
            sourcesContent: [SOURCE_CONTENT_PLACEHOLDER],
            names: ['value'],
            mappings: 'AAAA',
        })
    })

    // Bundlers that chain maps read every source without a string entry from disk, and our sources
    // aren't in the package, so each one becomes a warning (webpack's source-map-loader, Vite).
    it('gives every source a placeholder, including ones without inlined content', () => {
        const mapPath = path.join(packageRoot, 'dist', 'module.mjs.map')
        fs.writeFileSync(
            mapPath,
            JSON.stringify({
                version: 3,
                sources: ['../src/a.ts', '../../core/dist/b.mjs', '../src/c.ts'],
                sourcesContent: ['export const a = 1', null],
                names: [],
                mappings: 'AAAA',
            })
        )

        stripSourceMapSourcesContent(packageRoot)

        const result = JSON.parse(fs.readFileSync(mapPath, 'utf8'))
        expect(result.sourcesContent).toEqual([
            SOURCE_CONTENT_PLACEHOLDER,
            SOURCE_CONTENT_PLACEHOLDER,
            SOURCE_CONTENT_PLACEHOLDER,
        ])
        expect(stripSourceMapSourcesContent(packageRoot)).toMatchObject({ stripped: 0, total: 1 })
    })
})
