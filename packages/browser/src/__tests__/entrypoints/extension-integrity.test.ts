import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { PostHogExtensionKind } from '../../utils/globals'
import { version } from '../../../package.json'
import { EXTENSION_INTEGRITY_FILE, EXTENSION_INTEGRITY_FILE_HASH } from '../../utils/extension-integrity'
import { assignableWindow } from '../../utils/globals'
import '../../entrypoints/extension-integrity'
import * as buildScript from '../../../scripts/extension-integrity.mjs'

const {
    EXTENSION_FILES,
    INTEGRITY_FILE,
    embedExtensionIntegrity,
    placeholderFor,
    readEmbeddedIntegrity,
    readIntegrityMap,
    verifyEmbeddedIntegrity,
} = buildScript as {
    EXTENSION_FILES: string[]
    INTEGRITY_FILE: string
    embedExtensionIntegrity: (dist: string) => {
        hashes: Record<string, string>
        integrityFileHash: string
        embedded: string[]
    }
    placeholderFor: (file: string) => string
    readEmbeddedIntegrity: (code: string) => string | undefined
    readIntegrityMap: (code: string) => Record<string, string> | undefined
    verifyEmbeddedIntegrity: (dist: string, extensionsDist?: string) => string[]
}

const dist = path.resolve(__dirname, '../../../dist')
const sha384 = (file: string) =>
    `sha384-${createHash('sha384')
        .update(new Uint8Array(fs.readFileSync(file)))
        .digest('base64')}`

// Every kind except those that can't be pinned must have a hash in extension-integrity.js.
const PINNED_KINDS = {
    'exception-autocapture': true,
    'web-vitals': true,
    'web-vitals-with-attribution': true,
    'web-vitals-soft-navs': true,
    'web-vitals-with-attribution-soft-navs': true,
    recorder: true,
    'lazy-recorder': true,
    'tracing-headers': true,
    surveys: true,
    logs: true,
    conversations: true,
    'dead-clicks-autocapture': true,
    'intercom-integration': true,
    'crisp-chat-integration': true,
    'web-experiments': true,
    webmcp: true,
    metrics: true,
    'network-metrics': true,
} satisfies Record<Exclude<PostHogExtensionKind, 'toolbar' | 'remote-config'>, true>

describe('extension integrity', () => {
    it('covers every pinnable extension kind', () => {
        const expected = Object.keys(PINNED_KINDS)
            .map((kind) => `${kind}.js`)
            .sort()
        expect([...EXTENSION_FILES].sort()).toEqual(expected)
        const integrityMap = assignableWindow.__PosthogExtensions__?.extensionIntegrity?.[version]
        expect(Object.keys(integrityMap!).sort()).toEqual(expected)
        for (const file of expected) {
            expect(integrityMap![file]).toBe(placeholderFor(file))
        }
        expect(EXTENSION_INTEGRITY_FILE).toBe(INTEGRITY_FILE)
        expect(EXTENSION_INTEGRITY_FILE_HASH).toBe(placeholderFor(INTEGRITY_FILE))
        for (const file of [...expected, INTEGRITY_FILE]) {
            expect(placeholderFor(file)).toHaveLength(`sha384-${'A'.repeat(64)}`.length)
            expect(placeholderFor(file)).not.toMatch(/^sha384-[A-Za-z0-9+/]{64}$/)
        }
    })

    describe('built bundles', () => {
        const coreBundles = [
            'array.js',
            'array.full.js',
            'main.js',
            'module.js',
            'module.mjs',
            'module.full.js',
            'module.full.cjs',
            'module.slim.js',
            'external-scripts-loader.js',
        ]

        it('extension-integrity.js holds the SHA-384 of every final extension file', () => {
            expect(readIntegrityMap(fs.readFileSync(path.join(dist, INTEGRITY_FILE), 'utf8'))).toEqual(
                Object.fromEntries(EXTENSION_FILES.map((file) => [file, sha384(path.join(dist, file))]))
            )
        })

        it.each(coreBundles)('%s embeds only the SHA-384 of the final extension-integrity.js', (bundle) => {
            const code = fs.readFileSync(path.join(dist, bundle), 'utf8')
            expect(readEmbeddedIntegrity(code)).toBe(sha384(path.join(dist, INTEGRITY_FILE)))
            expect(readIntegrityMap(code)).toBeUndefined()
        })

        it('only bundles with the external scripts loader embed the hash', () => {
            expect(verifyEmbeddedIntegrity(dist).sort()).toEqual([...coreBundles].sort())
        })

        it.each([
            'array.no-external.js',
            'array.full.no-external.js',
            'array.full.es5.js',
            'module.no-external.js',
            'module.full.no-external.js',
            'module.slim.no-external.js',
            ...EXTENSION_FILES,
        ])('%s does not contain a hash, the map or a placeholder', (bundle) => {
            const code = fs.readFileSync(path.join(dist, bundle), 'utf8')
            expect(readEmbeddedIntegrity(code)).toBeUndefined()
            expect(readIntegrityMap(code)).toBeUndefined()
            expect(code).not.toContain('sha384-~')
        })

        it('leaves no placeholder in any emitted file', () => {
            for (const file of fs.readdirSync(dist)) {
                if (/\.(?:[cm]?js|map)$/.test(file)) {
                    expect(fs.readFileSync(path.join(dist, file), 'utf8')).not.toContain('sha384-~')
                }
            }
        })

        it('the integrity manifest matches the patched core bytes', () => {
            const manifest = JSON.parse(fs.readFileSync(path.join(dist, 'integrity.json'), 'utf8'))
            for (const bundle of [...coreBundles, INTEGRITY_FILE]) {
                expect(manifest.files[bundle]).toBe(sha384(path.join(dist, bundle)))
            }
        })
    })

    describe('embedding', () => {
        let directory: string

        beforeEach(() => {
            directory = fs.mkdtempSync(path.join(os.tmpdir(), 'posthog-extension-integrity-'))
            for (const file of EXTENSION_FILES) {
                fs.writeFileSync(path.join(directory, file), `/* ${file} */`)
            }
            fs.writeFileSync(path.join(directory, INTEGRITY_FILE), map())
        })

        afterEach(() => {
            fs.rmSync(directory, { recursive: true, force: true })
        })

        const map = () => `var m={${EXTENSION_FILES.map((f) => `"${f}":"${placeholderFor(f)}"`).join(',')}};`
        const core = () => `load("${INTEGRITY_FILE}","${placeholderFor(INTEGRITY_FILE)}");`
        const write = (file: string, code: string) => fs.writeFileSync(path.join(directory, file), code)
        const read = (file: string) => fs.readFileSync(path.join(directory, file), 'utf8')

        it('is deterministic and preserves byte length and source maps', () => {
            const sources: Record<string, string> = {
                [INTEGRITY_FILE]: `${map()}\n//# sourceMappingURL=${INTEGRITY_FILE}.map`,
                [`${INTEGRITY_FILE}.map`]: JSON.stringify({ version: 3, mappings: 'AAAA', sourcesContent: [map()] }),
                'array.js': `${core()}\n//# sourceMappingURL=array.js.map`,
                'array.js.map': JSON.stringify({ version: 3, mappings: 'AAAA', sourcesContent: [core()] }),
            }
            const build = () => {
                Object.entries(sources).forEach(([file, code]) => write(file, code))
                const { embedded } = embedExtensionIntegrity(directory)
                expect(embedded).toEqual(['array.js'])
                return Object.fromEntries(Object.keys(sources).map((file) => [file, read(file)]))
            }

            const first = build()

            for (const [file, code] of Object.entries(sources)) {
                expect(Buffer.byteLength(first[file])).toBe(Buffer.byteLength(code))
                expect(first[file]).not.toContain('sha384-~')
            }
            expect(verifyEmbeddedIntegrity(directory)).toEqual(['array.js'])
            expect(build()).toEqual(first)
        })

        it('hashes extension-integrity.js only after embedding the extension hashes in it', () => {
            write('array.js', core())

            const { hashes, integrityFileHash } = embedExtensionIntegrity(directory)

            expect(readIntegrityMap(read(INTEGRITY_FILE))).toEqual(hashes)
            expect(integrityFileHash).toBe(sha384(path.join(directory, INTEGRITY_FILE)))
            expect(readEmbeddedIntegrity(read('array.js'))).toBe(integrityFileHash)
        })

        it.each(['surveys.js', 'array.js'])('rejects the map in %s', (file) => {
            write(file, map())
            expect(() => embedExtensionIntegrity(directory)).toThrow(
                /Only extension-integrity\.js may contain the extension integrity map/
            )
        })

        it.each(['surveys.js', INTEGRITY_FILE])('rejects a circular hash in %s', (file) => {
            write(file, `${read(file)}${core()}`)
            expect(() => embedExtensionIntegrity(directory)).toThrow(/must not embed it/)
        })

        it('rejects a bundle with a duplicated placeholder', () => {
            write('array.js', core() + core())
            expect(() => embedExtensionIntegrity(directory)).toThrow(/array\.js must contain .* exactly once/)
        })

        it('rejects an extension-integrity.js without every extension', () => {
            write(INTEGRITY_FILE, `var m={"recorder.js":"${placeholderFor('recorder.js')}"};`)
            expect(() => embedExtensionIntegrity(directory)).toThrow(/exactly once/)
        })

        it('detects a core that loads extension-integrity.js without a hash', () => {
            write('array.js', core())
            embedExtensionIntegrity(directory)
            write('module.js', `load("${INTEGRITY_FILE}");`)
            expect(() => verifyEmbeddedIntegrity(directory)).toThrow(/exactly one embedded hash/)
        })

        it('fails verification when no bundle embeds the hash', () => {
            embedExtensionIntegrity(directory)
            expect(() => verifyEmbeddedIntegrity(directory)).toThrow(/No bundle in/)
        })

        describe('against another build of the extensions', () => {
            let other: string

            beforeEach(() => {
                write('array.js', core())
                embedExtensionIntegrity(directory)
                other = fs.mkdtempSync(path.join(os.tmpdir(), 'posthog-extension-integrity-s3-'))
                for (const file of [...EXTENSION_FILES, INTEGRITY_FILE]) {
                    fs.copyFileSync(path.join(directory, file), path.join(other, file))
                }
            })

            afterEach(() => {
                fs.rmSync(other, { recursive: true, force: true })
            })

            it('accepts identical bytes', () => {
                expect(verifyEmbeddedIntegrity(directory, other)).toEqual(['array.js'])
            })

            it('detects a different extension', () => {
                fs.writeFileSync(path.join(other, 'recorder.js'), '/* different bytes */')
                expect(() => verifyEmbeddedIntegrity(directory, other)).toThrow(
                    /extension-integrity\.js holds .* for recorder\.js/
                )
            })

            it('detects a consistent build that the core does not pin', () => {
                fs.writeFileSync(path.join(other, 'recorder.js'), '/* different bytes */')
                fs.writeFileSync(path.join(other, INTEGRITY_FILE), map())
                embedExtensionIntegrity(other)
                expect(() => verifyEmbeddedIntegrity(directory, other)).toThrow(
                    /array\.js embeds .* for extension-integrity\.js/
                )
            })

            it('requires extension-integrity.js to be uploaded', () => {
                fs.rmSync(path.join(other, INTEGRITY_FILE))
                expect(() => verifyEmbeddedIntegrity(directory, other)).toThrow(/ENOENT/)
            })
        })
    })
})
