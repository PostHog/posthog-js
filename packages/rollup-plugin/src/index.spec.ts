import type { OutputOptions, RenderedChunk } from 'rollup'
import {
    createChunkIdComment,
    createChunkIdSnippet,
    determineChunkIdFromSource,
    resolveReleaseId,
    runSourcemapCli,
} from '@posthog/plugin-utils'
import posthogRollupPlugin from './index.js'
import path from 'node:path'
import fs from 'node:fs/promises'
import os from 'node:os'

vi.mock('@posthog/plugin-utils', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@posthog/plugin-utils')>()),
    runSourcemapCli: vi.fn().mockResolvedValue(undefined),
    resolveReleaseId: vi.fn().mockResolvedValue('release-id-1'),
}))

const options = {
    personalApiKey: 'phx_test',
    projectId: '1',
}

const symbolSetOptions = { ...options, sourcemaps: { releaseMode: 'symbol-set' as const } }

type RenderChunkResult = { code: string; map: unknown } | null

type TestPlugin = {
    name: string
    config: () =>
        | {
              build: { sourcemap: 'hidden' | true }
              worker: { plugins: () => TestPlugin[] }
          }
        | undefined
    buildStart: (inputOptions?: { plugins?: unknown[] }) => void
    outputOptions: {
        handler: (this: unknown, options: OutputOptions) => OutputOptions
    }
    renderChunk: {
        order: 'post'
        handler: (
            code: string,
            chunk: { fileName: string },
            outputOptions?: object,
            meta?: { chunks: Record<string, RenderedChunk> }
        ) => RenderChunkResult
    }
    augmentChunkHash: (chunk: { fileName: string }) => string | undefined
    generateBundle: {
        order: 'pre'
        handler: (options: OutputOptions, bundle: Record<string, unknown>) => void
    }
    writeBundle: {
        sequential: true
        handler: (this: unknown, options: OutputOptions, bundle: Record<string, unknown>) => Promise<void>
    }
}

const testPlugin = (...args: Parameters<typeof posthogRollupPlugin>): TestPlugin =>
    posthogRollupPlugin(...args) as unknown as TestPlugin

describe('posthogRollupPlugin', () => {
    it('enables hidden sourcemaps and registers worker plugins when maps are deleted after upload', () => {
        const plugin = testPlugin(options)
        const viteConfig = plugin.config()

        expect(viteConfig?.build).toEqual({ sourcemap: 'hidden' })
        expect(typeof viteConfig?.worker.plugins).toBe('function')
        const [workerPlugin] = viteConfig!.worker.plugins()
        expect(workerPlugin.name).toBe('posthog-rollup-plugin')
        expect(workerPlugin.config).toBeUndefined()
        expect(workerPlugin.writeBundle).toBeUndefined()
        expect(plugin.outputOptions.handler({} as OutputOptions)).toEqual({ sourcemap: 'hidden' })
    })

    it('enables visible sourcemaps and registers worker plugins when maps are kept after upload', () => {
        const plugin = testPlugin({
            ...options,
            sourcemaps: { deleteAfterUpload: false },
        })
        const viteConfig = plugin.config()

        expect(viteConfig?.build).toEqual({ sourcemap: true })
        expect(viteConfig?.worker.plugins()).toHaveLength(1)
        expect(plugin.outputOptions.handler({} as OutputOptions)).toEqual({ sourcemap: true })
    })

    it('shares release resolution with worker plugins and deduplicates against explicit worker instances', async () => {
        vi.mocked(resolveReleaseId).mockClear()
        const plugin = testPlugin(options)
        const [workerPlugin] = plugin.config()!.worker.plugins()

        plugin.buildStart()
        workerPlugin.buildStart({ plugins: [workerPlugin] })

        const workerChunk = await workerPlugin.renderChunk.handler('console.log("worker");', {
            fileName: 'worker.js',
        })
        const mainChunk = await plugin.renderChunk.handler('console.log("main");', { fileName: 'index.js' })

        expect(resolveReleaseId).toHaveBeenCalledTimes(1)
        expect(workerChunk?.code).toContain('release-id-1')
        expect(mainChunk?.code).toContain('release-id-1')

        // An explicit plugin in worker.plugins disables the auto-registered worker hooks cleanly.
        workerPlugin.buildStart({ plugins: [{ name: 'posthog-rollup-plugin' }, workerPlugin] })
        expect(workerPlugin.outputOptions.handler({ sourcemap: 'hidden' })).toEqual({ sourcemap: 'hidden' })
        expect(await workerPlugin.renderChunk.handler('console.log("worker");', { fileName: 'worker.js' })).toBeNull()
        expect(workerPlugin.augmentChunkHash({ fileName: 'worker.js' })).toBeUndefined()
    })

    it('leaves sourcemap settings alone when disabled', () => {
        const plugin = testPlugin({
            personalApiKey: '',
            sourcemaps: { enabled: false },
        })
        const outputOptions = { sourcemap: false } as OutputOptions

        expect(plugin.config()).toBeUndefined()
        expect(plugin.outputOptions.handler(outputOptions)).toBe(outputOptions)
    })

    describe('renderChunk', () => {
        const code = 'console.log("chunk one");console.log("chunk two");'

        it('injects the chunk id snippet and trailing comment in-memory', async () => {
            const plugin = testPlugin(options)
            const result = await plugin.renderChunk.handler(code, { fileName: 'index-abc123.js' })

            expect(result).not.toBeNull()
            expect(result!.code.startsWith('!function(){try{var e=')).toBe(true)
            expect(result!.code).toContain(code)
            expect(result!.code).toMatch(/\n\/\/# chunkId=[0-9a-f-]{36}$/)
            expect(result!.map).toBeDefined()

            // The default is event mode, so the chunk carries the release id.
            expect(result!.code).toContain('e._posthogReleaseId=e._posthogReleaseId||"release-id-1"')

            // the runtime snippet and the CLI-facing comment carry the same id
            const commentId = result!.code.match(/\/\/# chunkId=(\S+)$/)![1]
            expect(determineChunkIdFromSource(result!.code)).toBe(commentId)
        })

        it('mints a fresh chunk id per injection in symbol-set mode', () => {
            const plugin = testPlugin(symbolSetOptions)
            const first = plugin.renderChunk.handler(code, { fileName: 'a.js' })
            const second = plugin.renderChunk.handler(code, { fileName: 'b.js' })

            expect(determineChunkIdFromSource(first!.code)).not.toBe(determineChunkIdFromSource(second!.code))
        })

        it('does not re-inject already injected code', () => {
            const plugin = testPlugin(symbolSetOptions)
            const injected = plugin.renderChunk.handler(code, { fileName: 'index.js' })!.code

            expect(plugin.renderChunk.handler(injected, { fileName: 'index.js' })).toBeNull()
        })

        it('keeps a "use strict" directive in effect by injecting after it', () => {
            const plugin = testPlugin(symbolSetOptions)
            const result = plugin.renderChunk.handler('"use strict";console.log("app");', {
                fileName: 'index.cjs',
            })

            expect(result!.code.startsWith('"use strict";!function(){try{')).toBe(true)
        })

        it('does not split a leading string-literal expression', () => {
            const plugin = testPlugin(symbolSetOptions)
            const cases = [
                '"undefined"!=typeof window&&console.log(1);',
                '"undefined"\n!=typeof window&&console.log(1);',
                '"a"\n.charCodeAt(0);',
                '"a"\n+"b";',
            ]

            for (const minified of cases) {
                const result = plugin.renderChunk.handler(minified, { fileName: 'index.js' })

                expect(result!.code.startsWith('!function(){try{')).toBe(true)
                expect(result!.code).toContain(minified)
                expect(() => new Function(result!.code)).not.toThrow()
            }
        })

        it('honors semicolonless ASI directives', () => {
            const plugin = testPlugin(symbolSetOptions)
            const result = plugin.renderChunk.handler('"use strict"\n!function(){console.log(1)}();', {
                fileName: 'index.js',
            })

            expect(result!.code.startsWith('"use strict"\n!function(){try{')).toBe(true)
            expect(() => new Function(result!.code)).not.toThrow()
        })

        it('injects after a full directive prologue like "use client"', () => {
            const plugin = testPlugin(symbolSetOptions)
            const result = plugin.renderChunk.handler('"use client";\n"use strict";\nconsole.log("app");', {
                fileName: 'index.js',
            })

            expect(result!.code.startsWith('"use client";\n"use strict";\n!function(){try{')).toBe(true)
        })

        describe('event release mode', () => {
            const eventOptions = { ...options, sourcemaps: { releaseMode: 'event' as const } }

            beforeEach(() => {
                vi.mocked(resolveReleaseId).mockResolvedValue('release-id-1')
            })

            it('injects the resolved release id so exceptions carry it', async () => {
                const plugin = testPlugin(eventOptions)

                const result = await plugin.renderChunk.handler(code, { fileName: 'index.js' })

                expect(result!.code).toContain('e._posthogReleaseId=e._posthogReleaseId||"release-id-1"')
            })

            it('derives the chunk id from content, so rebuilds reuse the symbol set', async () => {
                const plugin = testPlugin(eventOptions)

                const first = await plugin.renderChunk.handler(code, { fileName: 'index.js' })
                const rebuilt = await testPlugin(eventOptions).renderChunk.handler(code, { fileName: 'index.js' })
                const other = await plugin.renderChunk.handler(`${code}more();`, { fileName: 'other.js' })

                expect(determineChunkIdFromSource(rebuilt!.code)).toBe(determineChunkIdFromSource(first!.code))
                expect(determineChunkIdFromSource(other!.code)).not.toBe(determineChunkIdFromSource(first!.code))
            })

            it('refreshes cached dependency identities on a watch-mode rebuild', async () => {
                const plugin = testPlugin(eventOptions)
                const entry: RenderedChunk = {
                    type: 'chunk',
                    name: 'entry',
                    fileName: 'entry.js',
                    facadeModuleId: '/src/entry.js',
                    moduleIds: ['/src/entry.js'],
                    modules: {},
                    imports: ['chunk-!~{001}~.js'],
                    dynamicImports: [],
                    implicitlyLoadedBefore: [],
                    referencedFiles: [],
                    importedBindings: {},
                    exports: [],
                    isEntry: true,
                    isDynamicEntry: false,
                    isImplicitEntry: false,
                }
                const dependency = {
                    ...entry,
                    fileName: entry.imports[0],
                    facadeModuleId: null,
                    moduleIds: ['/src/shared.js'],
                    imports: [],
                    isEntry: false,
                }
                const meta = { chunks: { [entry.fileName]: entry, [dependency.fileName]: dependency } }
                const code = `import './${dependency.fileName}'; run();`
                const first = await plugin.renderChunk.handler(code, entry, undefined, meta)

                dependency.moduleIds = ['/src/replaced.js']
                plugin.buildStart()
                const rebuilt = await plugin.renderChunk.handler(code, entry, undefined, meta)

                expect(determineChunkIdFromSource(rebuilt!.code)).not.toBe(determineChunkIdFromSource(first!.code))
            })

            it('resolves the release once per build, not once per chunk', async () => {
                const plugin = testPlugin(eventOptions)

                await plugin.renderChunk.handler(code, { fileName: 'a.js' })
                await plugin.renderChunk.handler(`${code}more();`, { fileName: 'b.js' })

                expect(resolveReleaseId).toHaveBeenCalledTimes(1)

                // A watch-mode rebuild can land on a new commit, so the next build resolves again.
                plugin.buildStart()
                await plugin.renderChunk.handler(code, { fileName: 'a.js' })

                expect(resolveReleaseId).toHaveBeenCalledTimes(2)
            })

            it('still injects chunk ids when no release can be resolved', async () => {
                // Chunk ids alone still symbolicate, so a build with no identifiable release warns
                // instead of failing, the way hog does.
                vi.mocked(resolveReleaseId).mockResolvedValue(undefined)
                const plugin = testPlugin(eventOptions)
                const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

                const result = await plugin.renderChunk.handler(code, { fileName: 'index.js' })

                expect(result!.code).not.toContain('_posthogReleaseId')
                expect(determineChunkIdFromSource(result!.code)).toBeDefined()
                expect(warn).toHaveBeenCalledWith(expect.stringContaining('no release could be resolved'))
                warn.mockRestore()
            })

            it('does not resolve a release in symbol-set mode', async () => {
                const plugin = testPlugin(symbolSetOptions)

                await plugin.renderChunk.handler(code, { fileName: 'index.js' })

                expect(resolveReleaseId).not.toHaveBeenCalled()
            })
        })

        it('skips non-js chunks and disabled sourcemaps', () => {
            const plugin = testPlugin(options)
            const disabled = testPlugin({ personalApiKey: '', sourcemaps: { enabled: false } })

            expect(plugin.renderChunk.handler(code, { fileName: 'style.css' })).toBeNull()
            expect(disabled.renderChunk.handler(code, { fileName: 'index.js' })).toBeNull()
        })
    })

    describe('generateBundle', () => {
        const code = 'console.log("app");'
        const preliminaryFileName = 'index-!~{001}~.js'
        const fileName = 'index-abc123.js'

        it('restores a chunk id comment removed after renderChunk', async () => {
            const plugin = testPlugin(options)
            const rendered = (await plugin.renderChunk.handler(code, { fileName: preliminaryFileName }))!
            const chunkId = determineChunkIdFromSource(rendered.code)!
            const minifiedCode = rendered.code.replace(createChunkIdComment(chunkId), '')
            const bundle = {
                [fileName]: { type: 'chunk', fileName, preliminaryFileName, code: minifiedCode },
            }

            plugin.generateBundle.handler({} as OutputOptions, bundle)

            expect(determineChunkIdFromSource(bundle[fileName].code)).toBe(chunkId)
        })

        it('does not duplicate a chunk id comment that survived output minification', async () => {
            const plugin = testPlugin(options)
            const rendered = (await plugin.renderChunk.handler(code, { fileName: preliminaryFileName }))!
            const bundle = {
                [fileName]: { type: 'chunk', fileName, preliminaryFileName, code: rendered.code },
            }

            plugin.generateBundle.handler({} as OutputOptions, bundle)

            expect(bundle[fileName].code.match(/\/\/# chunkId=/g)).toHaveLength(1)
        })

        it('does not add a chunk id to prebuilt chunks that skipped renderChunk', () => {
            const plugin = testPlugin(options)
            const bundle = {
                [fileName]: { type: 'chunk', fileName, preliminaryFileName, code },
            }

            plugin.generateBundle.handler({} as OutputOptions, bundle)

            expect(determineChunkIdFromSource(bundle[fileName].code)).toBeUndefined()
        })
    })

    describe('under rolldown', () => {
        const rolldownContext = { meta: { rolldownVersion: '1.1.5' } }
        const code = 'console.log("app");'
        const preliminaryFileName = 'assets/index-!~{000}~.js'
        const fileName = 'assets/index-abc123.js'
        const placeholder = '/*posthog-chunk-id-snippet*/'

        type RolldownOutputOptions = OutputOptions & { postBanner: (chunk: { fileName: string }) => Promise<string> }

        // Runs one chunk through the hooks in rolldown's order. Rolldown evaluates postBanner before
        // renderChunk, then minifies, then puts the banner on a line of its own above the code.
        async function renderUnderRolldown(plugin: TestPlugin, userOptions: object = {}, chunkCode = code) {
            const outputOptions = plugin.outputOptions.handler.call(
                rolldownContext,
                userOptions as OutputOptions
            ) as RolldownOutputOptions
            const renderedChunk = { fileName: preliminaryFileName }
            const banner = await outputOptions.postBanner(renderedChunk)
            const rendered = await plugin.renderChunk.handler(chunkCode, renderedChunk, outputOptions)
            const hash = plugin.augmentChunkHash(renderedChunk)
            const bundle = {
                [fileName]: {
                    type: 'chunk',
                    fileName,
                    preliminaryFileName,
                    code: `${banner}\n${rendered?.code ?? chunkCode}`,
                },
            }
            plugin.generateBundle.handler(outputOptions, bundle)
            return { banner, rendered, hash, code: bundle[fileName].code }
        }

        it('swaps the snippet in after minification, byte for byte, and hashes it into the file name', async () => {
            const { banner, rendered, hash, code: final } = await renderUnderRolldown(testPlugin(options))
            const chunkId = determineChunkIdFromSource(final)!
            const snippet = createChunkIdSnippet(chunkId, 'release-id-1')

            expect(banner).toBe(placeholder)
            expect(rendered).toBeNull()
            expect(final).toBe(`${snippet}\n${code}${createChunkIdComment(chunkId)}`)
            expect(hash).toBe(snippet)
        })

        it('swaps in a chunk-id-only snippet in symbol-set mode', async () => {
            const { code: final } = await renderUnderRolldown(testPlugin(symbolSetOptions))
            const chunkId = determineChunkIdFromSource(final)!

            expect(final).toBe(`${createChunkIdSnippet(chunkId)}\n${code}${createChunkIdComment(chunkId)}`)
        })

        it('keeps the user postBanner first', async () => {
            const fromFunction = await renderUnderRolldown(testPlugin(options), {
                postBanner: async () => '"use client";',
            })
            const fromString = await renderUnderRolldown(testPlugin(options), { postBanner: '/*! license */' })

            expect(fromFunction.banner).toBe(`"use client";\n${placeholder}`)
            expect(fromFunction.code.startsWith('"use client";\n!function(){try{')).toBe(true)
            expect(fromString.banner).toBe(`/*! license */\n${placeholder}`)
        })

        it('gives a chunk under rolldown its own chunk id, since its layout differs', async () => {
            const inCode = await testPlugin(options).renderChunk.handler(code, { fileName: 'index.js' })
            const { code: final } = await renderUnderRolldown(testPlugin(options))

            expect(determineChunkIdFromSource(final)).not.toBe(determineChunkIdFromSource(inCode!.code))
        })

        it('copies directives ahead of the snippet, so they still lead the chunk', async () => {
            const directiveCode = '"use client";console.log("app");'
            const { rendered, hash, code: final } = await renderUnderRolldown(testPlugin(options), {}, directiveCode)
            const chunkId = determineChunkIdFromSource(final)!
            const line = `"use client";${createChunkIdSnippet(chunkId, 'release-id-1')}`

            expect(rendered).toBeNull()
            expect(hash).toBe(line)
            expect(final).toBe(`${line}\n${directiveCode}${createChunkIdComment(chunkId)}`)
            expect(() => new Function(final)).not.toThrow()
        })

        it('copies only the directives out of a prologue with a hashbang and comments', async () => {
            const prologue =
                '#!/usr/bin/env node\n// a "quoted" comment\n/* \'another\' */"use client"\n\'use strict\';\n'
            const { code: final } = await renderUnderRolldown(testPlugin(options), {}, `${prologue}console.log("app");`)
            const chunkId = determineChunkIdFromSource(final)!

            expect(
                final.startsWith(`"use client";'use strict';${createChunkIdSnippet(chunkId, 'release-id-1')}\n`)
            ).toBe(true)
        })

        it('scans a long run of comments in linear time', async () => {
            // The fastest of up to five renders keeps scheduler and GC noise out of the timing. A slow
            // scan stops early, so a regression fails in seconds rather than hanging the suite.
            async function fastestRender(segments: number) {
                const code = `/*${'*//*'.repeat(segments)}*/console.log("app");`
                let fastest = Infinity
                const deadline = performance.now() + 500
                for (let run = 0; run < 5 && performance.now() < deadline; run++) {
                    const start = performance.now()
                    const { code: final } = await renderUnderRolldown(testPlugin(options), {}, code)
                    fastest = Math.min(fastest, performance.now() - start)
                    expect(final.startsWith('!function(){try{')).toBe(true)
                }
                return fastest
            }

            // A scaling criterion rather than an absolute duration, which would depend on the CI
            // machine: four times the comments takes about four times as long in a linear scan, and
            // about sixteen times as long in a quadratic one. The first render only warms up the JIT.
            await fastestRender(10_000)
            const small = await fastestRender(10_000)
            const large = await fastestRender(40_000)
            expect(large / small).toBeLessThan(10)
        })

        describe('when two outputs render the same file name', () => {
            // One output's hooks, driven by hand so the test decides how two outputs interleave.
            function startOutput(plugin: TestPlugin) {
                const outputOptions = plugin.outputOptions.handler.call(
                    rolldownContext,
                    {} as OutputOptions
                ) as RolldownOutputOptions
                const renderedChunk = { fileName: preliminaryFileName }
                return {
                    render: (chunkCode: string) => plugin.renderChunk.handler(chunkCode, renderedChunk, outputOptions),
                    hash: () => plugin.augmentChunkHash(renderedChunk),
                    generate: () => {
                        const bundle = {
                            [fileName]: {
                                type: 'chunk',
                                fileName,
                                preliminaryFileName,
                                code: `${placeholder}\n${code}`,
                            },
                        }
                        plugin.generateBundle.handler(outputOptions, bundle)
                        return bundle[fileName].code
                    },
                }
            }

            it('hashes only its own line when the outputs run one after another', async () => {
                const plugin = testPlugin(options)
                const es = startOutput(plugin)
                await es.render(code)
                const esHash = es.hash()
                es.generate()

                const cjs = startOutput(plugin)
                await cjs.render(`${code}more();`)

                const cjsHash = cjs.hash()!
                expect(cjsHash).not.toContain(esHash)
                expect(cjs.generate().startsWith(`${cjsHash}\n`)).toBe(true)
            })

            it('always hashes its own line when the outputs render concurrently', async () => {
                const plugin = testPlugin(options)
                const es = startOutput(plugin)
                const cjs = startOutput(plugin)
                await es.render(code)
                await cjs.render(`${code}more();`)

                const esHash = es.hash()!
                const esCode = es.generate()
                const cjsCode = cjs.generate()

                expect(esHash).toContain(esCode.split('\n')[0])
                expect(esHash).toContain(cjsCode.split('\n')[0])
            })

            it('keeps a line both outputs share until the second output is done with it', async () => {
                const plugin = testPlugin(options)
                const first = startOutput(plugin)
                const second = startOutput(plugin)
                await first.render(code)
                await second.render(code)
                first.hash()
                const line = first.generate().split('\n')[0]

                expect(second.hash()).toBe(line)
            })
        })

        it('injects in code when another plugin replaced the postBanner', async () => {
            const plugin = testPlugin(options)
            plugin.outputOptions.handler.call(rolldownContext, {} as OutputOptions)

            const result = await plugin.renderChunk.handler(
                code,
                { fileName: preliminaryFileName },
                {
                    postBanner: async () => '',
                }
            )

            expect(result!.code.startsWith('!function(){try{')).toBe(true)
        })
    })

    describe('writeBundle', () => {
        let dir: string

        beforeEach(async () => {
            dir = await fs.mkdtemp(path.join(os.tmpdir(), 'posthog-rollup-plugin-'))
            await fs.writeFile(path.join(dir, 'index.js'), 'console.log("app");')
            await fs.writeFile(path.join(dir, 'index.js.map'), '{}')
        })

        afterEach(async () => {
            vi.restoreAllMocks()
            vi.unstubAllEnvs()
            await fs.rm(dir, { recursive: true, force: true })
        })

        const injectedCode = `${createChunkIdSnippet('test-chunk-id')}console.log("app");${createChunkIdComment('test-chunk-id')}`
        const bundle = {
            'index.js': { type: 'chunk', code: injectedCode, sourcemapFileName: 'index.js.map' },
            'index.css': { type: 'asset' },
        }

        it('uploads without mutating and deletes maps itself when deleteAfterUpload is on', async () => {
            const plugin = testPlugin(options)
            const before = await fs.readFile(path.join(dir, 'index.js'), 'utf8')
            await fs.writeFile(path.join(dir, 'index.css.map'), '{}')

            await plugin.writeBundle.handler({ dir } as OutputOptions, {
                ...bundle,
                'index.css.map': { type: 'asset' },
            })

            expect(runSourcemapCli).toHaveBeenCalledWith(
                expect.anything(),
                expect.objectContaining({ command: 'upload', filePaths: [path.join(dir, 'index.js')] })
            )
            expect(await fs.readFile(path.join(dir, 'index.js'), 'utf8')).toBe(before)
            await expect(fs.access(path.join(dir, 'index.js.map'))).rejects.toThrow()
            await expect(fs.access(path.join(dir, 'index.css.map'))).rejects.toThrow()
        })

        it.each([true, false])(
            'uploads injected Vite worker assets and respects deleteAfterUpload: %s',
            async (deleteAfterUpload) => {
                const plugin = testPlugin({ ...options, sourcemaps: { deleteAfterUpload } })
                const workerFile = path.join(dir, 'worker.js')
                const workerMap = path.join(dir, 'worker.js.map')
                const workerSource = 'self.postMessage(1)\n//# chunkId=worker-chunk-id\n'
                await fs.writeFile(workerFile, workerSource)
                await fs.writeFile(workerMap, '{}')

                await plugin.writeBundle.handler({ dir } as OutputOptions, {
                    ...bundle,
                    'worker.js': { type: 'asset', source: workerSource },
                    'worker.js.map': { type: 'asset', source: '{}' },
                })

                expect(runSourcemapCli).toHaveBeenCalledWith(
                    expect.anything(),
                    expect.objectContaining({
                        command: 'upload',
                        filePaths: [path.join(dir, 'index.js'), workerFile],
                    })
                )
                if (deleteAfterUpload) {
                    await expect(fs.access(workerMap)).rejects.toThrow()
                } else {
                    await expect(fs.access(workerMap)).resolves.toBeUndefined()
                }
            }
        )

        it.each([true, false])('handles Vite worker maps with deleteAfterUpload: %s', async (deleteAfterUpload) => {
            const plugin = testPlugin({ ...options, sourcemaps: { deleteAfterUpload } })
            const workerMap = path.join(dir, 'worker.js.map')
            const unrelatedMap = path.join(dir, 'other.js.map')
            await fs.writeFile(workerMap, '{}')
            await fs.writeFile(unrelatedMap, '{}')

            await plugin.writeBundle.handler({ dir } as OutputOptions, {
                ...bundle,
                'worker.js': { type: 'asset' },
                'worker.js.map': { type: 'asset' },
                'other.js.map': { type: 'asset' },
            })

            expect(runSourcemapCli).toHaveBeenCalledWith(
                expect.anything(),
                expect.objectContaining({ filePaths: [path.join(dir, 'index.js')] })
            )
            await expect(fs.access(unrelatedMap)).resolves.toBeUndefined()
            if (deleteAfterUpload) {
                await expect(fs.access(workerMap)).rejects.toThrow()
            } else {
                await expect(fs.access(workerMap)).resolves.toBeUndefined()
            }
        })

        it('deletes only asset maps in an output with no chunks to upload', async () => {
            const plugin = testPlugin(options)
            vi.spyOn(console, 'log').mockImplementation(() => {})
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
            await fs.writeFile(path.join(dir, 'style.css.map'), '{}')
            await fs.writeFile(path.join(dir, 'prebuilt.js.map'), '{}')
            await fs.writeFile(path.join(dir, 'worker.mjs.map'), '{}')

            await plugin.writeBundle.handler({ dir } as OutputOptions, {
                'worker.mjs': { type: 'asset' },
                'worker.mjs.map': { type: 'asset' },
                'prebuilt.js': { type: 'chunk', code: 'console.log("prebuilt");' },
                'style.css': { type: 'asset' },
                'style.css.map': { type: 'asset' },
            })

            expect(runSourcemapCli).not.toHaveBeenCalled()
            expect(warn).not.toHaveBeenCalled()
            await expect(fs.access(path.join(dir, 'style.css.map'))).rejects.toThrow()
            await expect(fs.access(path.join(dir, 'worker.mjs.map'))).rejects.toThrow()
            await expect(fs.access(path.join(dir, 'prebuilt.js.map'))).resolves.toBeUndefined()
        })

        it('only warns when an output with no chunks to upload cannot delete a CSS map', async () => {
            const plugin = testPlugin(options)
            vi.spyOn(console, 'log').mockImplementation(() => {})
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
            vi.spyOn(fs, 'rm').mockRejectedValueOnce(new Error('EPERM: operation not permitted'))

            const run = plugin.writeBundle.handler({ dir } as OutputOptions, {
                'style.css': { type: 'asset' },
                'style.css.map': { type: 'asset' },
            })

            await expect(run).resolves.toBeUndefined()
            expect(warn).toHaveBeenCalledWith(expect.stringContaining('failed to delete source map'))
        })

        it('keeps maps when deleteAfterUpload is off', async () => {
            const plugin = testPlugin({ ...options, sourcemaps: { deleteAfterUpload: false } })

            await plugin.writeBundle.handler({ dir } as OutputOptions, bundle)

            await expect(fs.access(path.join(dir, 'index.js.map'))).resolves.toBeUndefined()
        })

        const watchContext = { meta: { watchMode: true } }

        it.each([
            { name: 'fails the build', sourcemaps: {}, context: undefined, fails: true },
            {
                name: 'continues with failOnError off',
                sourcemaps: { failOnError: false },
                context: undefined,
                fails: false,
            },
            // A failed hook stops a watch build from rebuilding.
            { name: 'keeps a watch build running', sourcemaps: {}, context: watchContext, fails: false },
        ])('deletes maps and $name when the upload fails', async ({ sourcemaps, context, fails }) => {
            const plugin = testPlugin({ ...options, sourcemaps })
            const error = vi.spyOn(console, 'error').mockImplementation(() => {})
            vi.spyOn(console, 'warn').mockImplementation(() => {})
            vi.mocked(runSourcemapCli).mockRejectedValueOnce(new Error('upload failed'))
            await fs.writeFile(path.join(dir, 'index.css.map'), '{}')

            const run = plugin.writeBundle.handler.call(context, { dir } as OutputOptions, {
                ...bundle,
                'index.css.map': { type: 'asset' },
            })

            if (fails) {
                await expect(run).rejects.toThrow('set sourcemaps.failOnError to false to continue the build')
            } else {
                await expect(run).resolves.toBeUndefined()
                expect(error).toHaveBeenCalledWith(expect.any(String), 'upload failed')
            }
            await expect(fs.access(path.join(dir, 'index.js.map'))).rejects.toThrow()
            await expect(fs.access(path.join(dir, 'index.css.map'))).rejects.toThrow()
        })

        it('keeps maps when the upload fails and deleteAfterUpload is off', async () => {
            const plugin = testPlugin({ ...options, sourcemaps: { deleteAfterUpload: false } })
            vi.spyOn(console, 'error').mockImplementation(() => {})
            vi.mocked(runSourcemapCli).mockRejectedValueOnce(new Error('upload failed'))

            await expect(plugin.writeBundle.handler({ dir } as OutputOptions, bundle)).rejects.toThrow('upload failed')

            await expect(fs.access(path.join(dir, 'index.js.map'))).resolves.toBeUndefined()
        })

        it('fails even with failOnError off when maps that were not uploaded cannot be deleted', async () => {
            // Those maps would ship the original sources with the site.
            const plugin = testPlugin({ ...options, sourcemaps: { failOnError: false } })
            const error = vi.spyOn(console, 'error').mockImplementation(() => {})
            vi.spyOn(console, 'warn').mockImplementation(() => {})
            vi.mocked(runSourcemapCli).mockRejectedValueOnce(new Error('upload failed'))
            vi.spyOn(fs, 'rm').mockRejectedValueOnce(new Error('EPERM: operation not permitted'))

            await expect(plugin.writeBundle.handler({ dir } as OutputOptions, bundle)).rejects.toThrow(
                'PostHog sourcemaps were not uploaded and could not be deleted'
            )
            // The cleanup failure stops the build, but the log still says why nothing was uploaded.
            expect(error).toHaveBeenCalledWith(expect.any(String), 'upload failed')
        })

        it('keeps a watch build running when maps that were not uploaded cannot be deleted', async () => {
            const plugin = testPlugin(options)
            vi.spyOn(console, 'error').mockImplementation(() => {})
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
            vi.mocked(runSourcemapCli).mockRejectedValueOnce(new Error('upload failed'))
            vi.spyOn(fs, 'rm').mockRejectedValueOnce(new Error('EPERM: operation not permitted'))

            const run = plugin.writeBundle.handler.call(watchContext, { dir } as OutputOptions, bundle)

            await expect(run).resolves.toBeUndefined()
            expect(warn).toHaveBeenCalledWith(expect.stringContaining('failed to delete source map'))
        })

        it('deletes custom-named and CSS maps when the upload is skipped for missing credentials', async () => {
            vi.stubEnv('HOG_PERSONAL_API_KEY', '')
            const plugin = testPlugin({ projectId: '1' })
            vi.spyOn(console, 'warn').mockImplementation(() => {})
            vi.mocked(runSourcemapCli).mockRejectedValueOnce(
                Object.assign(new Error('no credentials'), { exitCode: 3 })
            )
            await fs.mkdir(path.join(dir, 'maps'))
            await fs.writeFile(path.join(dir, 'maps', 'index.js.map'), '{}')
            await fs.writeFile(path.join(dir, 'index.css.map'), '{}')

            const run = plugin.writeBundle.handler({ dir } as OutputOptions, {
                'index.js': { type: 'chunk', code: injectedCode, sourcemapFileName: 'maps/index.js.map' },
                'index.css.map': { type: 'asset' },
            })

            await expect(run).resolves.toBeUndefined()
            await expect(fs.access(path.join(dir, 'maps', 'index.js.map'))).rejects.toThrow()
            await expect(fs.access(path.join(dir, 'index.css.map'))).rejects.toThrow()
        })

        it('uploads nothing, deletes maps and fails the build when the release cannot be resolved', async () => {
            const plugin = testPlugin(options)
            vi.spyOn(console, 'error').mockImplementation(() => {})
            vi.spyOn(console, 'warn').mockImplementation(() => {})
            vi.mocked(resolveReleaseId).mockRejectedValueOnce(new Error('release lookup failed'))
            plugin.buildStart()

            const rendered = await plugin.renderChunk.handler('console.log("app");', { fileName: 'index.js' })
            const run = plugin.writeBundle.handler({ dir } as OutputOptions, bundle)

            expect(rendered).toBeNull()
            await expect(run).rejects.toThrow('release lookup failed')
            expect(runSourcemapCli).not.toHaveBeenCalled()
            await expect(fs.access(path.join(dir, 'index.js.map'))).rejects.toThrow()
        })

        it('excludes chunks without a chunk id from the upload', async () => {
            const plugin = testPlugin(options)

            await plugin.writeBundle.handler({ dir } as OutputOptions, {
                ...bundle,
                'prebuilt.js': { type: 'chunk', code: 'console.log("prebuilt");' },
            })

            expect(runSourcemapCli).toHaveBeenCalledWith(
                expect.anything(),
                expect.objectContaining({ filePaths: [path.join(dir, 'index.js')] })
            )
        })

        it('does not fail the build when map cleanup fails after a successful upload', async () => {
            const plugin = testPlugin(options)
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
            const rm = vi.spyOn(fs, 'rm').mockRejectedValueOnce(new Error('EPERM: operation not permitted'))

            await expect(plugin.writeBundle.handler({ dir } as OutputOptions, bundle)).resolves.toBeUndefined()

            expect(warn).toHaveBeenCalledWith(expect.stringContaining('failed to delete source map'))
            rm.mockRestore()
            warn.mockRestore()
        })

        it('fails fast when hidden maps use a custom sourcemapFileNames layout', async () => {
            const plugin = testPlugin(options)

            await expect(
                plugin.writeBundle.handler({ dir, sourcemap: 'hidden' } as OutputOptions, {
                    'index.js': { type: 'chunk', code: injectedCode, sourcemapFileName: 'maps/index.js.map' },
                })
            ).rejects.toThrow('custom output.sourcemapFileNames')

            expect(runSourcemapCli).not.toHaveBeenCalled()
        })

        it('selects the folder of visible maps under custom sourcemapFileNames, and keeps the maps', async () => {
            const plugin = testPlugin(options)
            await fs.mkdir(path.join(dir, 'maps'))
            await fs.writeFile(path.join(dir, 'maps', 'index.js.map'), '{}')

            await plugin.writeBundle.handler({ dir } as OutputOptions, {
                'index.js': { type: 'chunk', code: injectedCode, sourcemapFileName: 'maps/index.js.map' },
            })

            // hog reads a map only inside the selected paths.
            expect(runSourcemapCli).toHaveBeenCalledWith(
                expect.anything(),
                expect.objectContaining({ filePaths: [path.join(dir, 'index.js'), path.join(dir, 'maps')] })
            )
            await expect(fs.access(path.join(dir, 'maps', 'index.js.map'))).resolves.toBeUndefined()
        })

        it('reads Uint8Array worker asset sources and deletes worker maps if upload fails', async () => {
            const plugin = testPlugin(options)
            vi.spyOn(console, 'error').mockImplementation(() => {})
            vi.spyOn(console, 'warn').mockImplementation(() => {})
            vi.mocked(runSourcemapCli).mockRejectedValueOnce(new Error('upload failed'))

            const workerFile = path.join(dir, 'worker.js')
            const workerMap = path.join(dir, 'worker.js.map')
            const workerBytes = new TextEncoder().encode('self.postMessage(1)\n//# chunkId=worker-bytes-id\n')
            await fs.writeFile(workerFile, workerBytes)
            await fs.writeFile(workerMap, '{}')

            await expect(
                plugin.writeBundle.handler({ dir } as OutputOptions, {
                    ...bundle,
                    'worker.js': { type: 'asset', source: workerBytes },
                    'worker.js.map': { type: 'asset', source: '{}' },
                })
            ).rejects.toThrow('upload failed')

            expect(runSourcemapCli).toHaveBeenCalledWith(
                expect.anything(),
                expect.objectContaining({ filePaths: [path.join(dir, 'index.js'), workerFile] })
            )
            await expect(fs.access(workerMap)).rejects.toThrow()
        })

        it('fails writeBundle and deletes maps when worker release resolution rejects', async () => {
            const plugin = testPlugin(options)
            const [workerPlugin] = plugin.config()!.worker.plugins()
            vi.spyOn(console, 'error').mockImplementation(() => {})
            vi.spyOn(console, 'warn').mockImplementation(() => {})
            vi.mocked(resolveReleaseId).mockRejectedValueOnce(new Error('worker release lookup failed'))

            plugin.buildStart()
            workerPlugin.buildStart({ plugins: [workerPlugin] })

            const rendered = await workerPlugin.renderChunk.handler('self.postMessage(1);', {
                fileName: 'worker.js',
            })

            expect(rendered).toBeNull()
            await expect(plugin.writeBundle.handler({ dir } as OutputOptions, bundle)).rejects.toThrow(
                'worker release lookup failed'
            )
            expect(runSourcemapCli).not.toHaveBeenCalled()
            await expect(fs.access(path.join(dir, 'index.js.map'))).rejects.toThrow()
        })
    })
})
