import { execFileSync } from 'child_process'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import type webpack from 'webpack'
import { runSourcemapCli } from '@posthog/plugin-utils'
import type { ResolvedPluginConfig } from '@posthog/plugin-utils'
import packageInfo from '../package.json'
import { PosthogWebpackPlugin, resolveConfig } from './index'

const mockLoggerError = vi.hoisted(() => vi.fn())

vi.mock('@posthog/core', () => ({
    createLogger: () => ({ error: mockLoggerError, warn: vi.fn() }),
}))

vi.mock('@posthog/plugin-utils', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@posthog/plugin-utils')>()),
    runSourcemapCli: vi.fn().mockResolvedValue(undefined),
}))

const runSourcemapCliMock = runSourcemapCli as vi.MockedFunction<typeof runSourcemapCli>

const config: ResolvedPluginConfig = {
    personalApiKey: 'phx_test',
    projectId: '1',
    host: 'https://us.i.posthog.com',
    logLevel: 'info',
    cliBinaryPath: 'hog',
    sourcemaps: {
        enabled: true,
        deleteAfterUpload: true,
        releaseMode: 'symbol-set',
        failOnError: true,
    },
}

type TestAsset = { name: string }
type TestChunk = { files: Set<string> }

function createCompilation(
    outputDirectory: string,
    chunks: TestChunk[],
    assets: TestAsset[],
    related?: { sourceMap: string }
): webpack.Compilation {
    return {
        outputOptions: { path: outputDirectory },
        chunks: new Set(chunks),
        getAssets: () => assets,
        getAsset: () => ({ info: { posthogChunkId: 'test-id', related } }),
    } as unknown as webpack.Compilation
}

async function exists(filePath: string): Promise<boolean> {
    try {
        await fs.access(filePath)
        return true
    } catch {
        return false
    }
}

function createCompiler(
    version: string | undefined,
    watchMode = false
): {
    compiler: webpack.Compiler
    sourceMapDevToolPlugin: vi.Mock
} {
    const sourceMapDevToolPlugin = vi.fn().mockImplementation(() => ({ apply: vi.fn() }))
    const compiler = {
        watchMode,
        webpack: { SourceMapDevToolPlugin: sourceMapDevToolPlugin, version },
        hooks: { afterEmit: { tapPromise: vi.fn() }, done: { tapAsync: vi.fn() }, compilation: { tap: vi.fn() } },
    } as unknown as webpack.Compiler
    return { compiler, sourceMapDevToolPlugin }
}

describe('resolveConfig', () => {
    it('keeps a build that turned uploads off by default from uploading', () => {
        const config = resolveConfig({ projectId: '1' }, { defaultEnabled: false })

        expect(config.sourcemaps.enabled).toBe(false)
    })
})

describe('PosthogWebpackPlugin', () => {
    let outputDirectory: string

    beforeEach(async () => {
        runSourcemapCliMock.mockClear()
        mockLoggerError.mockClear()
        outputDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'posthog-webpack-plugin-'))
    })

    afterEach(async () => {
        vi.restoreAllMocks()
        await fs.rm(outputDirectory, { force: true, recursive: true })
    })

    it.each([
        {
            deleteAfterUpload: true,
            expectedExists: false,
            label: 'deletes emitted CSS source maps after upload when deleteAfterUpload is enabled',
        },
        {
            deleteAfterUpload: false,
            expectedExists: true,
            label: 'keeps emitted CSS source maps after upload when deleteAfterUpload is disabled',
        },
    ])('$label', async ({ deleteAfterUpload, expectedExists }) => {
        const cssSourceMap = path.join(outputDirectory, 'static/css/app.css.map')
        await fs.mkdir(path.dirname(cssSourceMap), { recursive: true })
        await fs.writeFile(cssSourceMap, '{}')

        const testConfig = {
            ...config,
            sourcemaps: {
                ...config.sourcemaps,
                deleteAfterUpload,
            },
        }
        const plugin = new PosthogWebpackPlugin(testConfig, true)
        const compilation = createCompilation(
            outputDirectory,
            [{ files: new Set(['static/chunks/app.js']) }],
            [{ name: 'static/css/app.css.map' }]
        )

        await plugin.processSourceMaps(compilation, testConfig)

        expect(await exists(cssSourceMap)).toBe(expectedExists)
    })

    it.each<{ releaseMode: 'event' | 'symbol-set'; version: string | undefined; expected: boolean; label: string }>([
        {
            releaseMode: 'event',
            version: '5.108.1',
            expected: true,
            label: 'enables webpack debug ids in event release mode on webpack >= 5.104',
        },
        {
            releaseMode: 'event',
            version: '6.0.0',
            expected: true,
            label: 'enables webpack debug ids in event release mode on webpack 6',
        },
        {
            releaseMode: 'event',
            version: '5.103.9',
            expected: false,
            label: 'skips debug ids on webpacks that mishandle them with hidden source maps',
        },
        {
            releaseMode: 'event',
            version: undefined,
            expected: false,
            label: 'skips debug ids when the compiler reports no webpack version',
        },
        {
            releaseMode: 'event',
            version: 'nightly',
            expected: false,
            label: 'skips debug ids when the webpack version is unparsable',
        },
        {
            releaseMode: 'symbol-set',
            version: '5.108.1',
            expected: false,
            label: 'does not enable debug ids in symbol-set release mode',
        },
    ])('$label', ({ releaseMode, version, expected }) => {
        const testConfig = {
            ...config,
            sourcemaps: { ...config.sourcemaps, releaseMode },
        }
        const { compiler, sourceMapDevToolPlugin } = createCompiler(version)

        new PosthogWebpackPlugin(testConfig, true).apply(compiler)

        expect(sourceMapDevToolPlugin).toHaveBeenCalledTimes(1)
        const options = sourceMapDevToolPlugin.mock.calls[0][0]
        if (expected) {
            expect(options.debugIds).toBe(true)
        } else {
            // Absent rather than false: webpacks predating the option reject unknown keys.
            expect(options).not.toHaveProperty('debugIds')
        }
    })

    it('uploads only instrumented JavaScript and deletes only its adjacent maps', async () => {
        const files = ['app.js', 'app.js.map', 'untouched.js.map', 'style.css']
        await Promise.all(files.map((file) => fs.writeFile(path.join(outputDirectory, file), 'unchanged')))
        const compilation = createCompilation(outputDirectory, [{ files: new Set(['app.js', 'style.css']) }], [])
        await new PosthogWebpackPlugin(config, true).processSourceMaps(compilation, config)
        expect(runSourcemapCliMock).toHaveBeenCalledWith(config, {
            filePaths: [path.join(outputDirectory, 'app.js')],
            command: 'upload',
        })
        expect(await exists(path.join(outputDirectory, 'app.js.map'))).toBe(false)
        expect(await fs.readFile(path.join(outputDirectory, 'app.js'), 'utf8')).toBe('unchanged')
        expect(await exists(path.join(outputDirectory, 'untouched.js.map'))).toBe(true)
    })

    it('selects the directory of maps that output.sourceMapFilename puts elsewhere', async () => {
        // hog reads a map only inside the selected paths.
        const compilation = createCompilation(outputDirectory, [{ files: new Set(['app.js']) }], [], {
            sourceMap: 'maps/app.js.map',
        })

        await new PosthogWebpackPlugin(config, true).processSourceMaps(compilation, config)

        expect(runSourcemapCliMock).toHaveBeenCalledWith(config, {
            filePaths: [path.join(outputDirectory, 'app.js'), path.join(outputDirectory, 'maps')],
            command: 'upload',
        })
    })

    it.each([true, false])(
        'deletes JavaScript and CSS maps after a failed upload only with deleteAfterUpload (deleteAfterUpload=%s)',
        async (deleteAfterUpload) => {
            const testConfig = { ...config, sourcemaps: { ...config.sourcemaps, deleteAfterUpload } }
            await fs.writeFile(path.join(outputDirectory, 'app.js.map'), '{}')
            await fs.writeFile(path.join(outputDirectory, 'app.css.map'), '{}')
            runSourcemapCliMock.mockRejectedValueOnce(new Error('upload failed'))
            const compilation = createCompilation(
                outputDirectory,
                [{ files: new Set(['app.js']) }],
                [{ name: 'app.css.map' }]
            )
            await expect(
                new PosthogWebpackPlugin(testConfig, true).processSourceMaps(compilation, testConfig)
            ).rejects.toThrow('upload failed')
            expect(await exists(path.join(outputDirectory, 'app.js.map'))).toBe(!deleteAfterUpload)
            expect(await exists(path.join(outputDirectory, 'app.css.map'))).toBe(!deleteAfterUpload)
        }
    )

    it('deletes a map that output.sourceMapFilename put elsewhere after a failed upload', async () => {
        await fs.mkdir(path.join(outputDirectory, 'maps'))
        await fs.writeFile(path.join(outputDirectory, 'maps/app.js.map'), '{}')
        runSourcemapCliMock.mockRejectedValueOnce(new Error('upload failed'))
        const compilation = createCompilation(outputDirectory, [{ files: new Set(['app.js']) }], [], {
            sourceMap: 'maps/app.js.map',
        })

        await expect(new PosthogWebpackPlugin(config, true).processSourceMaps(compilation, config)).rejects.toThrow(
            'upload failed'
        )

        expect(await exists(path.join(outputDirectory, 'maps/app.js.map'))).toBe(false)
    })

    it('logs and rejects when JavaScript map deletion fails after upload', async () => {
        const failedJsSourceMap = path.join(outputDirectory, 'app.js.map')
        await fs.writeFile(failedJsSourceMap, '{}')
        const originalRm = fs.rm.bind(fs)
        vi.spyOn(fs, 'rm').mockImplementation(async (file, options) => {
            if (file === failedJsSourceMap) throw new Error('permission denied')
            return originalRm(file, options)
        })
        const compilation = createCompilation(outputDirectory, [{ files: new Set(['app.js']) }], [])
        await expect(new PosthogWebpackPlugin(config, true).processSourceMaps(compilation, config)).rejects.toThrow(
            `PostHog sourcemaps were uploaded, but could not be deleted, so the build was stopped to avoid publishing them: ${failedJsSourceMap}`
        )
        expect(await exists(failedJsSourceMap)).toBe(true)
        expect(mockLoggerError).toHaveBeenCalledWith(
            'PostHog sourcemaps uploaded, but failed to delete source map:',
            failedJsSourceMap,
            expect.any(Error)
        )
    })

    it('continues deleting remaining CSS and JavaScript maps and rejects with all undeleted paths', async () => {
        const originalRm = fs.rm.bind(fs)
        const failedCssSourceMap = path.join(outputDirectory, 'static/css/app.css.map')
        const deletedCssSourceMap = path.join(outputDirectory, 'static/css/vendor.css.map')
        const deletedJsSourceMap = path.join(outputDirectory, 'static/chunks/app.js.map')
        const failedJsSourceMap = path.join(outputDirectory, 'static/chunks/vendor.js.map')
        await fs.mkdir(path.dirname(failedCssSourceMap), { recursive: true })
        await fs.mkdir(path.dirname(deletedJsSourceMap), { recursive: true })
        await fs.writeFile(failedCssSourceMap, '{}')
        await fs.writeFile(deletedCssSourceMap, '{}')
        await fs.writeFile(deletedJsSourceMap, '{}')
        await fs.writeFile(failedJsSourceMap, '{}')

        vi.spyOn(fs, 'rm').mockImplementation(async (filePath, options) => {
            if (filePath === failedCssSourceMap || filePath === failedJsSourceMap) {
                throw new Error('permission denied')
            }

            return originalRm(filePath, options)
        })

        const plugin = new PosthogWebpackPlugin(config, true)
        const compilation = createCompilation(
            outputDirectory,
            [{ files: new Set(['static/chunks/app.js', 'static/chunks/vendor.js']) }],
            [{ name: 'static/css/app.css.map' }, { name: 'static/css/vendor.css.map' }]
        )

        await expect(plugin.processSourceMaps(compilation, config)).rejects.toThrow(
            `PostHog sourcemaps were uploaded, but could not be deleted, so the build was stopped to avoid publishing them: ${failedCssSourceMap}, ${failedJsSourceMap}`
        )

        expect(await exists(failedCssSourceMap)).toBe(true)
        expect(await exists(deletedCssSourceMap)).toBe(false)
        expect(await exists(deletedJsSourceMap)).toBe(false)
        expect(await exists(failedJsSourceMap)).toBe(true)
        expect(mockLoggerError).toHaveBeenCalledWith(
            'PostHog sourcemaps uploaded, but failed to delete CSS source map:',
            failedCssSourceMap,
            'permission denied'
        )
        expect(mockLoggerError).toHaveBeenCalledWith(
            'PostHog sourcemaps uploaded, but failed to delete source map:',
            failedJsSourceMap,
            expect.any(Error)
        )
    })

    it.each([
        { kind: 'JavaScript', failOnError: false },
        { kind: 'JavaScript', failOnError: true },
        { kind: 'CSS', failOnError: false },
        { kind: 'CSS', failOnError: true },
    ] as const)(
        'fails non-watch builds closed when $kind map deletion fails after upload (failOnError=$failOnError)',
        async ({ kind, failOnError }) => {
            const failedMap = path.join(
                outputDirectory,
                kind === 'JavaScript' ? 'static/chunks/app.js.map' : 'static/css/app.css.map'
            )
            await fs.mkdir(path.dirname(failedMap), { recursive: true })
            await fs.writeFile(failedMap, '{}')
            const originalRm = fs.rm.bind(fs)
            vi.spyOn(fs, 'rm').mockImplementation(async (filePath, options) => {
                if (filePath === failedMap) throw new Error('permission denied')
                return originalRm(filePath, options)
            })

            const plugin = new PosthogWebpackPlugin(
                {
                    ...config,
                    sourcemaps: { ...config.sourcemaps, failOnError },
                },
                true
            )
            const { compiler } = createCompiler(undefined)
            plugin.apply(compiler)
            const [[, afterEmit]] = vi.mocked(compiler.hooks.afterEmit.tapPromise).mock.calls
            const [[, done]] = vi.mocked(compiler.hooks.done.tapAsync).mock.calls
            const compilation = createCompilation(
                outputDirectory,
                [{ files: new Set(['static/chunks/app.js']) }],
                kind === 'CSS' ? [{ name: 'static/css/app.css.map' }] : []
            )

            await afterEmit(compilation)
            const doneError = await new Promise<unknown>((resolve) => done({ compilation } as webpack.Stats, resolve))
            const expectedMessage = `PostHog sourcemaps were uploaded, but could not be deleted, so the build was stopped to avoid publishing them: ${failedMap}`
            expect(doneError).toBeInstanceOf(Error)
            expect((doneError as Error).message).toBe(expectedMessage)
            expect(mockLoggerError).toHaveBeenCalledWith('Error running PostHog webpack plugin:', expectedMessage)
        }
    )

    it.each([
        { kind: 'JavaScript', failOnError: false },
        { kind: 'JavaScript', failOnError: true },
        { kind: 'CSS', failOnError: false },
        { kind: 'CSS', failOnError: true },
    ] as const)(
        'logs without failing watch builds when $kind map deletion fails after upload (failOnError=$failOnError)',
        async ({ kind, failOnError }) => {
            const failedMap = path.join(
                outputDirectory,
                kind === 'JavaScript' ? 'static/chunks/app.js.map' : 'static/css/app.css.map'
            )
            await fs.mkdir(path.dirname(failedMap), { recursive: true })
            await fs.writeFile(failedMap, '{}')
            const originalRm = fs.rm.bind(fs)
            vi.spyOn(fs, 'rm').mockImplementation(async (filePath, options) => {
                if (filePath === failedMap) throw new Error('permission denied')
                return originalRm(filePath, options)
            })

            const plugin = new PosthogWebpackPlugin(
                {
                    ...config,
                    sourcemaps: { ...config.sourcemaps, failOnError },
                },
                true
            )
            const { compiler } = createCompiler(undefined, true)
            plugin.apply(compiler)
            const [[, afterEmit]] = vi.mocked(compiler.hooks.afterEmit.tapPromise).mock.calls
            const [[, done]] = vi.mocked(compiler.hooks.done.tapAsync).mock.calls
            const compilation = createCompilation(
                outputDirectory,
                [{ files: new Set(['static/chunks/app.js']) }],
                kind === 'CSS' ? [{ name: 'static/css/app.css.map' }] : []
            )

            await afterEmit(compilation)
            const doneError = await new Promise<unknown>((resolve) => done({ compilation } as webpack.Stats, resolve))
            const expectedMessage = `PostHog sourcemaps were uploaded, but could not be deleted, so the build was stopped to avoid publishing them: ${failedMap}`
            expect(doneError).toBeUndefined()
            expect(mockLoggerError).toHaveBeenCalledWith('Error running PostHog webpack plugin:', expectedMessage)
        }
    )

    it('uploads before other afterEmit taps and deletes the maps only when done', async () => {
        const sourceMap = path.join(outputDirectory, 'static/chunks/app.js.map')
        await fs.mkdir(path.dirname(sourceMap), { recursive: true })
        await fs.writeFile(sourceMap, '{}')
        const { compiler } = createCompiler(undefined)
        new PosthogWebpackPlugin(config, true).apply(compiler)
        const [[afterEmitOptions, afterEmit]] = vi.mocked(compiler.hooks.afterEmit.tapPromise).mock.calls
        const [[, done]] = vi.mocked(compiler.hooks.done.tapAsync).mock.calls
        const compilation = createCompilation(outputDirectory, [{ files: new Set(['static/chunks/app.js']) }], [])

        // A negative stage runs ahead of default-stage taps such as Sentry's map deletion.
        expect((afterEmitOptions as { stage: number }).stage).toBeLessThan(0)
        await afterEmit(compilation)
        expect(runSourcemapCliMock).toHaveBeenCalledWith(config, {
            filePaths: [path.join(outputDirectory, 'static/chunks/app.js')],
            command: 'upload',
        })
        expect(await exists(sourceMap)).toBe(true)

        await new Promise((resolve) => done({ compilation } as webpack.Stats, resolve))
        expect(runSourcemapCliMock).toHaveBeenCalledTimes(1)
        expect(await exists(sourceMap)).toBe(false)
    })

    it('deletes the maps of files a later afterEmit tap renames', async () => {
        const renamedMap = path.join(outputDirectory, 'static/chunks/app.rev.js.map')
        await fs.mkdir(path.dirname(renamedMap), { recursive: true })
        const { compiler } = createCompiler(undefined)
        new PosthogWebpackPlugin(config, true).apply(compiler)
        const [[, afterEmit]] = vi.mocked(compiler.hooks.afterEmit.tapPromise).mock.calls
        const [[, done]] = vi.mocked(compiler.hooks.done.tapAsync).mock.calls
        const chunk = { files: new Set(['static/chunks/app.js']) }
        const compilation = createCompilation(outputDirectory, [chunk], [])

        await afterEmit(compilation)
        chunk.files = new Set(['static/chunks/app.rev.js'])
        await fs.writeFile(renamedMap, '{}')

        await new Promise((resolve) => done({ compilation } as webpack.Stats, resolve))
        expect(await exists(renamedMap)).toBe(false)
    })

    it('fails closed when outputOptions.path is missing during upload with deleteAfterUpload enabled', async () => {
        const plugin = new PosthogWebpackPlugin(
            {
                ...config,
                sourcemaps: { ...config.sourcemaps, failOnError: false },
            },
            true
        )

        const { compiler } = createCompiler(undefined)
        plugin.apply(compiler)
        const [[, afterEmit]] = vi.mocked(compiler.hooks.afterEmit.tapPromise).mock.calls
        const [[, done]] = vi.mocked(compiler.hooks.done.tapAsync).mock.calls
        const compilation = createCompilation(outputDirectory, [{ files: new Set(['static/chunks/app.js']) }], [])
        delete (compilation.outputOptions as { path?: string }).path

        await afterEmit(compilation)
        const doneError = await new Promise<unknown>((resolve) => done({ compilation } as webpack.Stats, resolve))
        expect(doneError).toBeInstanceOf(Error)
        expect((doneError as Error).message).toContain('outputOptions.path is missing')
    })

    it('still deletes CSS and renamed JS maps when outputOptions.path disappears between afterEmit and done', async () => {
        const cssMap = path.join(outputDirectory, 'static/css/app.css.map')
        const renamedMap = path.join(outputDirectory, 'static/chunks/app.rev.js.map')
        await fs.mkdir(path.dirname(cssMap), { recursive: true })
        await fs.mkdir(path.dirname(renamedMap), { recursive: true })
        await fs.writeFile(cssMap, '{}')
        await fs.writeFile(renamedMap, '{}')

        const { compiler } = createCompiler(undefined)
        new PosthogWebpackPlugin(config, true).apply(compiler)
        const [[, afterEmit]] = vi.mocked(compiler.hooks.afterEmit.tapPromise).mock.calls
        const [[, done]] = vi.mocked(compiler.hooks.done.tapAsync).mock.calls
        const chunk = { files: new Set(['static/chunks/app.js']) }
        const compilation = createCompilation(outputDirectory, [chunk], [{ name: 'static/css/app.css.map' }])

        await afterEmit(compilation)
        chunk.files = new Set(['static/chunks/app.rev.js'])
        delete (compilation.outputOptions as { path?: string }).path

        await new Promise((resolve) => done({ compilation } as webpack.Stats, resolve))
        expect(await exists(cssMap)).toBe(false)
        expect(await exists(renamedMap)).toBe(false)
    })

    it('fails the build when deleteAfterUpload cannot resolve outputOptions.path after a failed upload', async () => {
        const plugin = new PosthogWebpackPlugin(
            {
                ...config,
                sourcemaps: { ...config.sourcemaps, failOnError: false },
            },
            true
        )

        const { compiler } = createCompiler(undefined)
        plugin.apply(compiler)
        const [[, afterEmit]] = vi.mocked(compiler.hooks.afterEmit.tapPromise).mock.calls
        const [[, done]] = vi.mocked(compiler.hooks.done.tapAsync).mock.calls
        const compilation = createCompilation(outputDirectory, [{ files: new Set(['static/chunks/app.js']) }], [])

        runSourcemapCliMock.mockRejectedValueOnce(new Error('upload failed'))
        await afterEmit(compilation)
        delete (compilation.outputOptions as { path?: string }).path

        const doneError = await new Promise<unknown>((resolve) => done({ compilation } as webpack.Stats, resolve))
        expect(doneError).toBeInstanceOf(Error)
        expect((doneError as Error).message).toContain('outputOptions.path is missing')
    })

    it('declares webpack as an optional peer dependency while remaining type-compatible with webpack 5', async () => {
        expect(packageInfo.peerDependencies.webpack).toBe('^5')
        expect(packageInfo.peerDependenciesMeta.webpack.optional).toBe(true)

        const packageDir = path.resolve(__dirname, '..')
        await fs.symlink(path.join(packageDir, 'node_modules'), path.join(outputDirectory, 'node_modules'), 'junction')
        const checkFile = path.join(outputDirectory, 'webpack-assignability.ts')
        const indexPath = path.join(packageDir, 'src', 'index').replace(/\\/g, '/')
        await fs.writeFile(
            checkFile,
            [
                "import type webpack from 'webpack'",
                `import { PosthogWebpackPlugin, type ResolvedPluginConfig } from '${indexPath}'`,
                'declare const compiler: webpack.Compiler',
                'declare const compilation: webpack.Compilation',
                'declare const resolved: ResolvedPluginConfig',
                "const plugin = new PosthogWebpackPlugin({ projectId: '1' })",
                'const asInstance: webpack.WebpackPluginInstance = plugin',
                'const webpackConfig: webpack.Configuration = { plugins: [plugin] }',
                'plugin.apply(compiler)',
                'void plugin.processSourceMaps(compilation, resolved)',
                'type LegacyWebpack5Compiler = Omit<webpack.Compiler, "webpack"> & {',
                '    webpack: Omit<webpack.Compiler["webpack"], "sources"> & {',
                '        sources: Omit<webpack.Compiler["webpack"]["sources"], "RawSource" | "ReplaceSource"> & {',
                '            RawSource: new (source: string | Buffer, convertToString: boolean) => unknown',
                '            ReplaceSource: new (source: unknown, name: string) => unknown',
                '        }',
                '    }',
                '}',
                'type LegacyWebpack5Asset = Omit<webpack.Asset, "source"> & {',
                '    source: { source(): string | Buffer; map(options: object): object }',
                '}',
                'type LegacyWebpack5Compilation = Omit<webpack.Compilation, "outputOptions" | "getAsset" | "getAssets"> & {',
                '    outputOptions: { path?: string | undefined }',
                '    getAsset(name: string): Readonly<LegacyWebpack5Asset> | undefined',
                '    getAssets(): Readonly<LegacyWebpack5Asset>[]',
                '}',
                'declare const legacyCompiler: LegacyWebpack5Compiler',
                'declare const legacyCompilation: LegacyWebpack5Compilation',
                'plugin.apply(legacyCompiler)',
                'void plugin.processSourceMaps(legacyCompilation, resolved)',
                'void asInstance',
                'void webpackConfig',
            ].join('\n')
        )

        const tscScript = path.join(packageDir, 'node_modules', 'typescript', 'bin', 'tsc')
        expect(() =>
            execFileSync(
                process.execPath,
                [
                    tscScript,
                    '--ignoreConfig',
                    '--noEmit',
                    '--strict',
                    '--exactOptionalPropertyTypes',
                    '--moduleResolution',
                    'bundler',
                    '--module',
                    'esnext',
                    '--target',
                    'es2022',
                    '--types',
                    'node',
                    checkFile,
                ],
                { cwd: packageDir, encoding: 'utf8', stdio: 'pipe' }
            )
        ).not.toThrow()
    })
})
