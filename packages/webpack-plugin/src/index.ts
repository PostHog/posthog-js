import { Logger, createLogger } from '@posthog/core'
import {
    PluginConfig,
    resolveConfig,
    ResolvedPluginConfig,
    runSourcemapCli,
    resolveReleaseId,
    createChunkId,
    createStableChunkId,
    createChunkIdSnippet,
    createChunkIdComment,
    determineChunkIdFromSource,
    hogMissingCredentials,
    MISSING_CREDENTIALS_WARNING,
    sourcemapFailureMessage,
    undeletedSourcemapsMessage,
} from '@posthog/plugin-utils'
import path from 'path'
import fs from 'fs/promises'

// Local structural types keep `webpack` out of published `.d.ts` files so consumers using Next.js's
// bundled webpack (without a top-level `webpack` package) can install and type-check cleanly.
interface WebpackSourceLike {
    source(): string | Uint8Array
}

interface WebpackAsset {
    name: string
    source: WebpackSourceLike
    info: {
        posthogChunkId?: string | undefined
        related?: { sourceMap?: string | string[] | null | undefined; [key: string]: any } | undefined
        [key: string]: any
    }
}

interface WebpackChunk {
    files: Iterable<string>
}

interface WebpackCompilation {
    chunks: Iterable<WebpackChunk>
    outputOptions: { path?: string | undefined }
    getAsset(name: string): Readonly<WebpackAsset> | undefined
    getAssets(): Readonly<WebpackAsset>[]
    updateAsset(filename: string, newSourceOrFunction: any, assetInfoUpdateOrFunction?: any): void
    addRuntimeModule(chunk: any, module: any): void
    hooks: {
        additionalTreeRuntimeRequirements: {
            tap(options: any, fn: (chunk: any, set: Set<string>, context?: any) => void): void
        }
        processAssets: {
            tapPromise(options: any, fn: (assets: any) => Promise<void>): void
        }
    }
}

interface WebpackStats {
    compilation: WebpackCompilation
}

interface WebpackCompiler {
    watchMode?: boolean | undefined
    webpack: {
        version?: string | undefined
        RuntimeModule: any
        RuntimeGlobals: { global: string }
        SourceMapDevToolPlugin: new (options?: any) => { apply(compiler: any): void }
        Compilation: { PROCESS_ASSETS_STAGE_DEV_TOOLING: number }
        sources: {
            RawSource: new (...args: any[]) => any
            ReplaceSource: new (...args: any[]) => any
            SourceMapSource: new (...args: any[]) => any
            ConcatSource: new (...args: any[]) => any
        }
    }
    hooks: {
        compilation: {
            tap(options: any, fn: (compilation: any, params?: any) => void): void
        }
        afterEmit: {
            tapPromise(options: any, fn: (compilation: any) => Promise<void>): void
        }
        done: {
            tapAsync(options: any, fn: (stats: any, callback: (err?: Error | null) => void) => void): void
        }
    }
}

class SourceMapCleanupError extends Error {}

export { type PluginConfig, type ResolvedPluginConfig, resolveConfig } from '@posthog/plugin-utils'

// webpack validates SourceMapDevToolPlugin options against its schema, so passing `debugIds` to a
// webpack that predates the option fails the build outright. 5.97.0 added it; 5.104.0 fixed its
// interplay with builds that suppress the sourceMappingURL comment (`append: false`, the
// deleteAfterUpload default), so that's the floor.
const DEBUG_IDS_MIN_MAJOR = 5
const DEBUG_IDS_MIN_MINOR = 104
const JS_CHUNK_REGEX = /\.[mc]?js$/

// The maps webpack records for a chunk, which output.sourceMapFilename can put away from `<chunk>.map`.
function relatedSourceMaps(asset: Readonly<WebpackAsset> | undefined): string[] {
    const related = asset?.info.related?.sourceMap
    return Array.isArray(related) ? related : related ? [related] : []
}

// webpack replaces emitted sources with SizeOnlySource before `done`.
// Asset info survives emission and content-hash renames.
function chunkIdFiles(compilation: WebpackCompilation): string[] {
    return Array.from(compilation.chunks).flatMap((chunk) =>
        Array.from(chunk.files).filter(
            (file) => JS_CHUNK_REGEX.test(file) && compilation.getAsset(file)?.info.posthogChunkId
        )
    )
}

// Keep hashbangs and directives ahead of the snippet, including ASI line breaks inside comments.
function findSnippetInsertionPoint(code: string): number {
    const trivia = /^(?:\s|\/\*[\s\S]*?\*\/|\/\/[^\r\n\u2028\u2029]*(?:[\r\n\u2028\u2029]|$))*/
    let offset = code.match(/^#![^\r\n]*(?:\r\n|[\r\n]|$)/)?.[0].length ?? 0
    while (true) {
        offset += code.slice(offset).match(trivia)![0].length
        const literal = code
            .slice(offset)
            .match(
                /^(?:"(?:[^"\\\r\n\u2028\u2029]|\\(?:\r\n|[\s\S]))*"|'(?:[^'\\\r\n\u2028\u2029]|\\(?:\r\n|[\s\S]))*')/
            )
        if (!literal) return offset
        const end = offset + literal[0].length
        const trailing = code.slice(end).match(trivia)![0]
        const next = code.slice(end + trailing.length)
        if (next.startsWith(';')) {
            offset = end + trailing.length + 1
        } else if (
            next.length === 0 ||
            (/[\r\n\u2028\u2029]/.test(trailing) &&
                !/^(?:!=|\+(?!\+)|-(?!-)|[*/%.,([?:<>=&|^`]|in\b|instanceof\b)/.test(next))
        ) {
            offset = end + trailing.length
        } else {
            return offset
        }
    }
}

function webpackSupportsDebugIds(version: string | undefined): boolean {
    if (!version) {
        return false
    }
    const [major = NaN, minor = NaN] = version.split('.').map((part) => Number.parseInt(part, 10))
    return major > DEBUG_IDS_MIN_MAJOR || (major === DEBUG_IDS_MIN_MAJOR && minor >= DEBUG_IDS_MIN_MINOR)
}

type ReleaseIdInjection = { mode: 'chunk' } | { mode: 'runtime'; releaseId: string | undefined }

// What `done` cleans up after an upload; undefined when there was nothing to upload.
type SourceMapUpload = { filePaths: string[]; outputDirectory: string } | { error: unknown } | undefined

// Use the active compiler's RuntimeModule class, including Next's bundled webpack. Runtime
// modules participate in chunk hashing and execute before application modules/external SDKs.
function addReleaseIdRuntimeModule(compiler: WebpackCompiler, compilation: WebpackCompilation, releaseId: string) {
    const { RuntimeModule, RuntimeGlobals } = compiler.webpack
    class PostHogReleaseIdRuntimeModule extends RuntimeModule {
        constructor() {
            // RuntimeGlobals.global is initialized at STAGE_NORMAL, before this module.
            super('posthog release id', RuntimeModule.STAGE_BASIC)
        }

        generate() {
            // Match the chunk snippet's fail-soft behavior if the host blocks global assignment.
            return `try { ${RuntimeGlobals.global}._posthogReleaseId = ${RuntimeGlobals.global}._posthogReleaseId || ${JSON.stringify(releaseId)}; } catch (_) {}`
        }
    }
    compilation.hooks.additionalTreeRuntimeRequirements.tap('PosthogWebpackPlugin', (chunk, requirements) => {
        requirements.add(RuntimeGlobals.global)
        compilation.addRuntimeModule(chunk, new PostHogReleaseIdRuntimeModule())
    })
}

export class PosthogWebpackPlugin {
    resolvedConfig: ResolvedPluginConfig
    logger: Logger
    private readonly _releaseIdInjection: ReleaseIdInjection

    constructor(pluginConfig: PluginConfig)
    /** @internal Frameworks can embed a pre-resolved release in the runtime before hashing. */
    constructor(pluginConfig: ResolvedPluginConfig, resolved: true, releaseIdInjection?: ReleaseIdInjection)
    constructor(
        pluginConfig: PluginConfig | ResolvedPluginConfig,
        resolved?: boolean,
        releaseIdInjection: ReleaseIdInjection = { mode: 'chunk' }
    ) {
        this._releaseIdInjection = releaseIdInjection
        this.logger = createLogger('[PostHog Webpack]')
        this.resolvedConfig = resolved
            ? (pluginConfig as ResolvedPluginConfig)
            : resolveConfig(pluginConfig as PluginConfig)
    }

    apply(compiler: WebpackCompiler): void {
        const failedCompilations = new WeakMap<WebpackCompilation, unknown>()
        if (this.resolvedConfig.sourcemaps.enabled) {
            // In event release mode webpack stamps an ECMA-426 debug id into each chunk at
            // compile time, and we adopt it as the chunk id instead of deriving another,
            // so one id identifies the chunk across the whole toolchain. On webpacks
            // without the option we fall back to content-derived ids, which are equally
            // stable — just not shared with other tooling.
            const eventReleaseMode = this.resolvedConfig.sourcemaps.releaseMode === 'event'
            const injectReleaseId = eventReleaseMode && this._releaseIdInjection.mode === 'chunk'
            new compiler.webpack.SourceMapDevToolPlugin({
                filename: '[file].map',
                noSources: false,
                moduleFilenameTemplate: '[resource-path]',
                append: this.resolvedConfig.sourcemaps.deleteAfterUpload ? false : undefined,
                ...(eventReleaseMode && webpackSupportsDebugIds(compiler.webpack.version) ? { debugIds: true } : {}),
            }).apply(compiler)

            compiler.hooks.compilation.tap('PosthogWebpackPlugin', (compilation: WebpackCompilation) => {
                if (
                    eventReleaseMode &&
                    this._releaseIdInjection.mode === 'runtime' &&
                    this._releaseIdInjection.releaseId
                ) {
                    addReleaseIdRuntimeModule(compiler, compilation, this._releaseIdInjection.releaseId)
                }
                compilation.hooks.processAssets.tapPromise(
                    {
                        name: 'PosthogWebpackPlugin',
                        // Maps exist now, before real content hashes and integrity manifests.
                        // Chunk hashes are already fixed: frameworks serving immutable [chunkhash]
                        // assets must compile the release id before hashing rather than inject it here.
                        stage: compiler.webpack.Compilation.PROCESS_ASSETS_STAGE_DEV_TOOLING + 1,
                    },
                    async () => {
                        // Per compilation: watch rebuilds must resolve their own release.
                        let releaseIdPromise: Promise<string | undefined> | undefined
                        let warnedAboutMissingRelease = false
                        try {
                            for (const chunk of compilation.chunks) {
                                for (const file of chunk.files) {
                                    if (!JS_CHUNK_REGEX.test(file)) continue
                                    const asset = compilation.getAsset(file)
                                    const mapAsset = compilation.getAsset(`${file}.map`)
                                    if (!asset || !mapAsset) continue
                                    const code = asset.source.source().toString()
                                    const map = JSON.parse(mapAsset.source.source().toString())
                                    const existingId = determineChunkIdFromSource(code)
                                    const chunkId =
                                        existingId ??
                                        (eventReleaseMode
                                            ? (map.debugId ?? createStableChunkId(code))
                                            : createChunkId())
                                    if (existingId) {
                                        compilation.updateAsset(file, asset.source, {
                                            ...asset.info,
                                            posthogChunkId: chunkId,
                                        })
                                        if (injectReleaseId) {
                                            this.logger.warn(
                                                `PostHog: ${file} already carries a chunk id, so no release id was injected`
                                            )
                                        }
                                        compilation.updateAsset(
                                            `${file}.map`,
                                            new compiler.webpack.sources.RawSource(
                                                JSON.stringify({ ...map, chunk_id: chunkId })
                                            )
                                        )
                                        continue
                                    }
                                    const releaseId = injectReleaseId
                                        ? await (releaseIdPromise ??= resolveReleaseId(this.resolvedConfig))
                                        : undefined
                                    if (injectReleaseId && !releaseId && !warnedAboutMissingRelease) {
                                        warnedAboutMissingRelease = true
                                        this.logger.warn(
                                            'No release could be resolved, injecting chunk ids only. Set sourcemaps.releaseName and sourcemaps.releaseVersion, or build from git or a supported CI environment.'
                                        )
                                    }
                                    const source = new compiler.webpack.sources.ReplaceSource(
                                        new compiler.webpack.sources.SourceMapSource(code, file, map)
                                    )
                                    source.insert(
                                        findSnippetInsertionPoint(code),
                                        `\n${createChunkIdSnippet(chunkId, releaseId)}`
                                    )
                                    const injected = new compiler.webpack.sources.ConcatSource(
                                        source,
                                        createChunkIdComment(chunkId)
                                    )
                                    // The external map is updated below. Keep the JS source map-free,
                                    // like SourceMapDevToolPlugin, so its additional-assets pass cannot
                                    // regenerate a second map from the injected source.
                                    const injectedCode = new compiler.webpack.sources.RawSource(injected.source())
                                    const injectedMap = new compiler.webpack.sources.RawSource(
                                        JSON.stringify({
                                            ...map,
                                            ...injected.map(),
                                            file: map.file,
                                            chunk_id: chunkId,
                                        })
                                    )
                                    compilation.updateAsset(file, injectedCode, {
                                        ...asset.info,
                                        posthogChunkId: chunkId,
                                    })
                                    compilation.updateAsset(`${file}.map`, injectedMap)
                                }
                            }
                        } catch (error) {
                            // Match the existing fail-soft upload hook; never upload maps for a
                            // compilation whose injection/release resolution did not complete.
                            failedCompilations.set(compilation, error)
                            this.logger.error('Error injecting PostHog chunk ids:', error)
                        }
                    }
                )
            })
        }

        const uploads = new WeakMap<WebpackCompilation, SourceMapUpload>()
        const onDone = async (stats: WebpackStats, callback: any): Promise<void> => {
            callback = callback || (() => {})
            // A failed `done` hook stops webpack from rebuilding, so watch builds log the error instead.
            const failOnError = this.resolvedConfig.sourcemaps.failOnError && !compiler.watchMode
            try {
                if (failedCompilations.has(stats.compilation)) {
                    await this.deleteSourceMapsWithoutUpload(stats.compilation, this.resolvedConfig)
                    if (failOnError) throw failedCompilations.get(stats.compilation)
                } else if (uploads.has(stats.compilation)) {
                    await this.finishSourceMaps(stats.compilation, this.resolvedConfig, uploads.get(stats.compilation))
                } else {
                    // Nothing was emitted, so afterEmit did not run.
                    await this.processSourceMaps(stats.compilation, this.resolvedConfig)
                }
            } catch (error) {
                // A build can't log in, so missing credentials never fail it. A failed cleanup throws
                // SourceMapCleanupError instead, which is handled below.
                if (hogMissingCredentials(error, this.resolvedConfig)) {
                    this.logger.warn(MISSING_CREDENTIALS_WARNING)
                    return callback()
                }
                const errorMessage = error instanceof Error ? error.message : error
                this.logger.error('Error running PostHog webpack plugin:', errorMessage)
                // Maps that deleteAfterUpload could not delete would ship, so this fails even with
                // failOnError: false. Watch builds are local and must keep rebuilding.
                if (error instanceof SourceMapCleanupError && !compiler.watchMode) return callback(error)
                if (failOnError) return callback(new Error(sourcemapFailureMessage(error)))
            }
            return callback()
        }

        if (compiler.hooks) {
            // Upload once the files are on disk, ahead of other plugins' afterEmit taps that delete maps
            // (Sentry's deleteSourcemapsAfterUpload). Deleting waits for `done`, after their uploads.
            compiler.hooks.afterEmit.tapPromise(
                { name: 'PosthogWebpackPlugin', stage: -100 },
                async (compilation: WebpackCompilation) => {
                    if (failedCompilations.has(compilation)) return
                    uploads.set(
                        compilation,
                        await this.uploadSourceMaps(compilation, this.resolvedConfig).catch((error) => ({ error }))
                    )
                }
            )
            compiler.hooks.done.tapAsync('PosthogWebpackPlugin', onDone)
        } else {
            throw new Error('PosthogWebpackPlugin is not compatible with webpack version < 5')
        }
    }

    async processSourceMaps(compilation: WebpackCompilation, config: ResolvedPluginConfig): Promise<void> {
        const upload = await this.uploadSourceMaps(compilation, config).catch((error) => ({ error }))
        await this.finishSourceMaps(compilation, config, upload)
    }

    // Deletes nothing, so plugins that run after the upload still find the maps.
    private async uploadSourceMaps(
        compilation: WebpackCompilation,
        config: ResolvedPluginConfig
    ): Promise<SourceMapUpload> {
        if (!config.sourcemaps.enabled) return

        const chunkArray = Array.from(compilation.chunks)
        const hasCssSourceMaps = compilation.getAssets().some((asset) => asset.name.endsWith('.css.map'))

        if (chunkArray.length == 0 && !hasCssSourceMaps) {
            // No chunks or CSS source maps generated, skipping sourcemap processing.
            return
        }

        const outputDirectory = compilation.outputOptions.path
        if (!outputDirectory) {
            throw new Error('Compilation outputOptions.path is missing')
        }

        const filePaths: string[] = []
        const mapDirectories = new Set<string>()
        for (const file of chunkIdFiles(compilation)) {
            const filePath = path.resolve(outputDirectory, file)
            filePaths.push(filePath)

            // hog follows a map's sourceMappingURL only into the selected paths, so a map that
            // output.sourceMapFilename puts in another directory adds that directory.
            for (const mapFile of relatedSourceMaps(compilation.getAsset(file))) {
                const mapDirectory = path.dirname(path.resolve(outputDirectory, mapFile))
                if (mapDirectory !== path.dirname(filePath)) mapDirectories.add(mapDirectory)
            }
        }

        if (filePaths.length > 0) {
            // Files are final: `process` and `--delete-after` rewrite JS and invalidate SRI.
            await runSourcemapCli(config, { filePaths: [...filePaths, ...mapDirectories], command: 'upload' })
        }
        return { filePaths, outputDirectory }
    }

    private async finishSourceMaps(
        compilation: WebpackCompilation,
        config: ResolvedPluginConfig,
        upload: SourceMapUpload
    ): Promise<void> {
        if (!upload) return
        if ('error' in upload) {
            try {
                await this.deleteSourceMapsWithoutUpload(compilation, config)
            } catch (cleanupError) {
                this.logger.error(
                    'PostHog sourcemap upload failed:',
                    upload.error instanceof Error ? upload.error.message : upload.error
                )
                throw cleanupError
            }
            throw upload.error
        }

        if (config.sourcemaps.deleteAfterUpload) {
            const outputDirectory = compilation.outputOptions.path || upload.outputDirectory
            // An afterEmit tap after the upload can rename the files, so the final names are deleted too.
            const filePaths = [
                ...new Set([
                    ...upload.filePaths,
                    ...chunkIdFiles(compilation).map((file) => path.resolve(outputDirectory, file)),
                ]),
            ]
            const undeleted = await this.deleteCssSourceMaps(compilation, outputDirectory)
            const results = await Promise.allSettled(filePaths.map((file) => fs.rm(`${file}.map`, { force: true })))
            results.forEach((result, index) => {
                if (result.status === 'rejected') {
                    const sourceMapPath = `${filePaths[index]}.map`
                    undeleted.push(sourceMapPath)
                    this.logger.error(
                        'PostHog sourcemaps uploaded, but failed to delete source map:',
                        sourceMapPath,
                        result.reason
                    )
                }
            })
            if (undeleted.length > 0) {
                throw new SourceMapCleanupError(
                    `PostHog sourcemaps were uploaded, but could not be deleted, so the build was stopped to avoid publishing them: ${undeleted.join(', ')}`
                )
            }
        }
    }

    // A failed upload must not ship the original sources that deleteAfterUpload promises to remove.
    private async deleteSourceMapsWithoutUpload(
        compilation: WebpackCompilation,
        config: ResolvedPluginConfig
    ): Promise<void> {
        if (!config.sourcemaps.deleteAfterUpload) return

        const outputDirectory = compilation.outputOptions.path
        const relativeSourceMaps = [
            ...new Set([
                ...Array.from(compilation.chunks).flatMap((chunk) =>
                    Array.from(chunk.files)
                        .filter((file) => JS_CHUNK_REGEX.test(file))
                        .flatMap((file) => [`${file}.map`, ...relatedSourceMaps(compilation.getAsset(file))])
                ),
                ...compilation
                    .getAssets()
                    .filter((asset) => asset.name.endsWith('.css.map'))
                    .map((asset) => asset.name),
            ]),
        ]
        if (relativeSourceMaps.length === 0) return

        if (!outputDirectory) {
            throw new SourceMapCleanupError(
                `PostHog sourcemaps were not uploaded and could not be deleted because compilation outputOptions.path is missing: ${relativeSourceMaps.join(', ')}`
            )
        }

        const sourceMaps = relativeSourceMaps.map((file) => path.resolve(outputDirectory, file))

        this.logger.warn('PostHog sourcemaps were not uploaded; deleting them because deleteAfterUpload is enabled.')
        const results = await Promise.allSettled(sourceMaps.map((file) => fs.rm(file, { force: true })))
        const undeleted: string[] = []
        results.forEach((result, index) => {
            if (result.status === 'rejected') {
                undeleted.push(sourceMaps[index])
                this.logger.error(
                    'PostHog sourcemaps were not uploaded, and failed to delete source map:',
                    sourceMaps[index],
                    result.reason
                )
            }
        })
        if (undeleted.length > 0) {
            throw new SourceMapCleanupError(undeletedSourcemapsMessage(undeleted))
        }
    }

    private async deleteCssSourceMaps(compilation: WebpackCompilation, outputDirectory: string): Promise<string[]> {
        const cssSourceMaps = compilation
            .getAssets()
            .filter((asset) => asset.name.endsWith('.css.map'))
            .map((asset) => path.resolve(outputDirectory, asset.name))

        const deletionResults = await Promise.allSettled(
            cssSourceMaps.map((filePath) => fs.rm(filePath, { force: true }))
        )

        const undeleted: string[] = []
        deletionResults.forEach((result, index) => {
            if (result.status === 'rejected') {
                undeleted.push(cssSourceMaps[index])
                const errorMessage = result.reason instanceof Error ? result.reason.message : result.reason
                this.logger.error(
                    'PostHog sourcemaps uploaded, but failed to delete CSS source map:',
                    cssSourceMaps[index],
                    errorMessage
                )
            }
        })
        return undeleted
    }
}
