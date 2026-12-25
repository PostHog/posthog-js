import { spawnSync } from 'child_process'
import { createHash } from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { gzipSync } from 'zlib'

const SCRIPT = path.resolve(__dirname, '../../scripts/check-core-bundle-size.mjs')
const BUNDLES = ['module.js', 'main.js', 'array.js', 'array.no-external.js']
const REPORT_MARKER = '<!-- posthog-js-core-bundle-size -->'
const APPROVED = 'was approved with the `bundle-size-increase-approved` label'

// Hash output does not compress, so each extra input byte adds exactly one gzip byte.
const hashes = Array.from({ length: 160 }, (_, i) => createHash('sha256').update(String(i)).digest('hex'))
const bytes = new Uint8Array(Buffer.from(hashes.join(''), 'hex'))
const BASE_LENGTH = 3000
const gzipSize = (content: Uint8Array) => gzipSync(content, { level: 9 }).byteLength

describe('check-core-bundle-size', () => {
    let root: string

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'posthog-core-bundle-size-'))
    })

    afterEach(() => {
        fs.rmSync(root, { recursive: true, force: true })
    })

    const file = (name: string) => path.join(root, name)
    const read = (name: string) => (fs.existsSync(file(name)) ? fs.readFileSync(file(name), 'utf8') : undefined)

    const runScript = (args: string[]) =>
        spawnSync(process.execPath, [SCRIPT, ...args], {
            encoding: 'utf8',
            env: { ...process.env, GITHUB_OUTPUT: file('output'), GITHUB_STEP_SUMMARY: file('summary') },
        })

    const compare = (growth: number, { args = [] as string[], missing = '' } = {}) => {
        const base = bytes.subarray(0, BASE_LENGTH)
        const grown = bytes.subarray(0, BASE_LENGTH + growth)
        expect(gzipSize(grown) - gzipSize(base)).toBe(growth)

        for (const side of ['base', 'head']) {
            fs.mkdirSync(file(side))
            for (const bundle of BUNDLES) {
                if (side === 'head' && bundle === missing) {
                    continue
                }
                const content = side === 'head' && bundle === 'array.js' ? grown : base
                fs.writeFileSync(path.join(file(side), bundle), content)
            }
        }
        return runScript([file('base'), file('head'), '--report', file('report.md'), ...args])
    }

    it.each([
        ['no change', 0, [], 0, false, 'No core bundle grew by more than'],
        ['a shrink', -500, [], 0, false, 'No core bundle grew by more than'],
        ['growth of exactly the limit', 1024, [], 0, false, 'No core bundle grew by more than'],
        ['growth one byte over the limit', 1025, [], 1, true, '**array.js grew by more than'],
        ['approved growth over the limit', 1025, ['--approved'], 0, true, APPROVED],
    ])('reports %s', (_name, growth, args, status, overLimit, message) => {
        const result = compare(growth, { args })

        expect(result.status).toBe(status)
        expect(read('output')).toBe(`over-limit=${overLimit}\n`)
        const report = read('report.md')
        expect(report).toContain(REPORT_MARKER)
        expect(report).toContain(message)
        expect(read('summary')).toBe(report)
    })

    it('exits 2 without any output when a bundle is missing', () => {
        const result = compare(0, { missing: 'main.js' })

        expect(result.status).toBe(2)
        expect(result.stderr).toContain('main.js')
        expect(read('output')).toBeUndefined()
        expect(read('summary')).toBeUndefined()
        expect(read('report.md')).toBeUndefined()
    })

    it('exits 2 with the usage when a directory argument is missing', () => {
        const result = runScript([file('base')])

        expect(result.status).toBe(2)
        expect(result.stderr).toContain('Usage:')
        expect(read('output')).toBeUndefined()
        expect(read('summary')).toBeUndefined()
    })
})
