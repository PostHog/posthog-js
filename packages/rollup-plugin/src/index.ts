import type { Plugin, OutputOptions, OutputAsset, OutputChunk, RenderedChunk, NormalizedOutputOptions } from 'rollup'
import {
    PluginConfig,
    resolveConfig,
    runSourcemapCli,
    resolveReleaseId,
    createChunkId,
    createStableChunkId,
    createChunkIdSnippet,
    createChunkIdComment,
    determineChunkIdFromSource,
    hogMissingCredentials,
    MISSING_CREDENTIALS_WARNING,
    errorMessage,
    sourcemapFailureMessage,
    undeletedSourcemapsMessage,
} from '@posthog/plugin-utils'
import path from 'node:path'
import fs from 'node:fs/promises'
import MagicString from 'magic-string'
import { createChunkFingerprint } from './chunk-fingerprint.js'

export type { PluginConfig } from '@posthog/plugin-utils'

// The `config` hook is Vite-specific: Vite runs it before the build to force sourcemap
// generation and register the plugin for worker sub-builds, while Rollup ignores unknown hooks.
type PostHogRollupPlugin = Plugin & {
    config: () =>
        | {
              build: { sourcemap: boolean | 'hidden' }
              worker: { plugins: () => Plugin[] }
          }
        | undefined
}

const AUTO_WORKER_TOKEN = Symbol('posthog-rollup-plugin-auto-worker')
const JS_CHUNK_REGEX = /\.(js|mjs|cjs)$/

// Matches a leading hashbang plus the whole directive prologue — comments and
// string literal statements like "use strict" or "use client". The snippet
// must be injected after them: before a hashbang it breaks the file, before a
// directive it silently demotes the directive to a no-op expression. A string
// counts only when terminated by `;`, or by a newline (ASI) whose next token
// cannot continue the expression — `"undefined"!=typeof x` or `"a"\n.trim()`
// are expressions that injecting into would split into a SyntaxError. When in
// doubt the prologue ends and the snippet goes to offset 0, which is always
// syntactically safe.
const PROLOGUE_REGEX =
    /^(?:#![^\n]*\n)?(?:\s|\/\*[\s\S]*?\*\/|\/\/[^\n]*(?:\n|$)|(?:"[^"\\\n]*"|'[^'\\\n]*')(?:\s*;|[^\S\n]*\n(?!\s*(?:!=|[+\-*/%.,([?:<>=&|^~`]|in\b|instanceof\b))))*/

// Lists the directives in a prologue matched by PROLOGUE_REGEX, each as a statement ending in `;`.
// A scan rather than a regex: the prologue is already known to hold only a hashbang, whitespace,
// comments and directives, and a regex that has to fail over comments backtracks exponentially.
function prologueDirectives(prologue: string): string[] {
    const directives: string[] = []
    let at = prologue.startsWith('#!') ? prologue.indexOf('\n') + 1 : 0
    while (at < prologue.length) {
        if (prologue.startsWith('//', at)) {
            const end = prologue.indexOf('\n', at)
            at = end === -1 ? prologue.length : end + 1
        } else if (prologue.startsWith('/*', at)) {
            at = prologue.indexOf('*/', at + 2) + 2
        } else if (prologue[at] === '"' || prologue[at] === "'") {
            const end = prologue.indexOf(prologue[at], at + 1)
            directives.push(`${prologue.slice(at, end + 1)};`)
            at = end + 1
        } else {
            // Whitespace, or the `;` that ends a directive.
            at++
        }
    }
    return directives
}

// Rolldown (Vite 8) minifies after renderChunk, and minification rewrites an injected snippet
// (quoting, variable names, syntax). hog finds and strips the snippet by exact text so that
// it hashes a chunk without its release id, so in event mode every release would upload unchanged
// chunks again. Under rolldown the snippet therefore goes in after minification: rolldown adds this
// line through `output.postBanner` and shifts the source map by it, and generateBundle swaps it for
// the chunk's snippet. The banner can't carry the snippet itself, because rolldown evaluates it
// before renderChunk derives the chunk id. The line holds no mappings, so the map stays valid.
// Rolldown lifts a hashbang above the line, but a directive stays below it and would stop being a
// directive, so a chunk with directives gets a copy of them ahead of the snippet on the same line.
// The originals below become plain string statements, which do nothing.
const SNIPPET_PLACEHOLDER = '/*posthog-chunk-id-snippet*/'

// Rolldown's `output.postBanner`, which Rollup's types don't know.
type RolldownAddon = string | ((chunk: RenderedChunk) => string | Promise<string>)
type RolldownOutputOptions = { postBanner?: RolldownAddon }

async function renderAddon(addon: RolldownAddon | undefined, chunk: RenderedChunk): Promise<string> {
    return (typeof addon === 'function' ? await addon(chunk) : addon) ?? ''
}

/** Deletes the files, warning about each one that remains. Returns the ones that remain. */
async function deleteFiles(filePaths: string[], outcome: 'uploaded' | 'were not uploaded'): Promise<string[]> {
    const results = await Promise.allSettled(filePaths.map((filePath) => fs.rm(filePath, { force: true })))
    const undeleted: string[] = []
    results.forEach((result, index) => {
        if (result.status === 'rejected') {
            undeleted.push(filePaths[index])
            console.warn(
                `PostHog sourcemaps ${outcome}, but failed to delete source map ${filePaths[index]}: ${result.reason}`
            )
        }
    })
    return undeleted
}

function joinAddons(...addons: (string | undefined)[]): string {
    return addons.filter(Boolean).join('\n')
}

function assetSourceToString(source: string | Uint8Array): string {
    return typeof source === 'string' ? source : Buffer.from(source).toString('utf8')
}

export default function posthogRollupPlugin(userOptions: PluginConfig): Plugin {
    const posthogOptions = resolveConfig(userOptions)
    const eventReleaseMode = posthogOptions.sourcemaps.releaseMode === 'event'

    // Resolved once per build and shared by main and worker builds, so all chunks carry the
    // same release. Cleared in the main build's buildStart because a watch-mode rebuild can
    // land on a new commit, which is a different release.
    let releaseIdPromise: Promise<string | undefined> | undefined
    let chunkFingerprint = createChunkFingerprint()
    let warnedAboutMissingRelease = false

    function warnIfMissingRelease(releaseId: string | undefined): void {
        // A build that identifies no release still symbolicates from its chunk ids, so
        // this warns rather than failing, matching what hog does in the same
        // situation.
        if (!releaseId && !warnedAboutMissingRelease) {
            warnedAboutMissingRelease = true
            console.warn(
                '[posthog-rollup-plugin] no release could be resolved, injecting chunk ids only, so exceptions from this build will report no release. Set sourcemaps.releaseName and sourcemaps.releaseVersion, or build from a git repository or a supported CI environment.'
            )
        }
    }

    function injectChunkId(code: string, chunkId: string, releaseId?: string) {
        const magicString = new MagicString(code)
        magicString.appendLeft(code.match(PROLOGUE_REGEX)?.[0].length ?? 0, createChunkIdSnippet(chunkId, releaseId))
        magicString.append(createChunkIdComment(chunkId))

        return {
            code: magicString.toString(),
            map: magicString.generateMap({ hires: 'boundary' }),
        }
    }

    function createChunkHooks(isWorker: boolean) {
        const chunkIdsByPreliminaryFileName = new Map<string, Set<string>>()

        // Lines that generateBundle still has to swap in (see SNIPPET_PLACEHOLDER), per rolldown output.
        // Keyed by the postBanner function each output gets, which renderChunk and generateBundle
        // receive back in their output options, so two outputs that render the same file name keep
        // their own lines.
        const snippetLinesByOutput = new WeakMap<object, Map<string, string>>()
        // The same lines by file name, for augmentChunkHash. Hashing them keeps file names content
        // hashes: a new release or chunk id renames the file instead of changing its bytes under the
        // same name. augmentChunkHash can't tell which output it hashes for (rolldown passes no output
        // options and a fresh context per call), so this pools the outputs that are still rendering:
        // a chunk's own line is always in its hash, and generateBundle takes an output's lines out once
        // they are swapped in. With outputs generated one after another, as Vite does, each hash holds
        // only its own line. Concurrent outputs sharing a file name can also hash each other's line,
        // which renames a chunk more often than needed but never keeps a stale name.
        const pendingSnippetLinesByPreliminaryFileName = new Map<string, string[]>()
        const selfToken = isWorker ? Symbol('posthog-auto-worker-instance') : undefined
        let disabledInBuild = false

        function rememberChunkId(preliminaryFileName: string, chunkId: string) {
            const chunkIds = chunkIdsByPreliminaryFileName.get(preliminaryFileName) ?? new Set<string>()
            chunkIds.add(chunkId)
            chunkIdsByPreliminaryFileName.set(preliminaryFileName, chunkIds)
        }

        function updateWorkerDedup(plugins: readonly unknown[] | undefined) {
            if (!isWorker || !plugins) return
            const workerPlugins = plugins.filter(
                (candidate): candidate is { name?: unknown; [AUTO_WORKER_TOKEN]?: symbol } =>
                    typeof candidate === 'object' &&
                    candidate !== null &&
                    (candidate as { name?: unknown }).name === 'posthog-rollup-plugin'
            )
            const hasExplicitPlugin = workerPlugins.some((candidate) => !candidate[AUTO_WORKER_TOKEN])
            const firstAutoToken = workerPlugins.find((candidate) => candidate[AUTO_WORKER_TOKEN])?.[AUTO_WORKER_TOKEN]
            disabledInBuild = hasExplicitPlugin || (firstAutoToken !== undefined && firstAutoToken !== selfToken)
        }

        return {
            name: 'posthog-rollup-plugin',
            ...(selfToken ? { [AUTO_WORKER_TOKEN]: selfToken } : {}),

            configResolved(resolvedConfig: { plugins?: readonly unknown[] }) {
                disabledInBuild = false
                updateWorkerDedup(resolvedConfig?.plugins)
            },

            buildStart(inputOptions?: { plugins?: unknown[] }) {
                if (isWorker) {
                    if (inputOptions?.plugins) {
                        disabledInBuild = false
                        updateWorkerDedup(inputOptions.plugins)
                    }
                } else {
                    disabledInBuild = false
                    releaseIdPromise = undefined
                    chunkFingerprint = createChunkFingerprint()
                    warnedAboutMissingRelease = false
                }
                chunkIdsByPreliminaryFileName.clear()
                pendingSnippetLinesByPreliminaryFileName.clear()
            },

            outputOptions: {
                order: 'post' as const,
                handler(this: unknown, options: OutputOptions) {
                    if (!posthogOptions.sourcemaps.enabled || disabledInBuild) return options

                    const withSourcemaps = {
                        ...options,
                        sourcemap: posthogOptions.sourcemaps.deleteAfterUpload ? 'hidden' : true,
                    } as const
                    if (!(this as { meta?: { rolldownVersion?: string } } | undefined)?.meta?.rolldownVersion) {
                        return withSourcemaps
                    }

                    // The user's own postBanner comes first, so a directive or hashbang in it still
                    // leads the chunk.
                    const { postBanner } = options as RolldownOutputOptions
                    const outputPostBanner = async (chunk: RenderedChunk) =>
                        joinAddons(
                            await renderAddon(postBanner, chunk),
                            JS_CHUNK_REGEX.test(chunk.fileName) ? SNIPPET_PLACEHOLDER : undefined
                        )
                    snippetLinesByOutput.set(outputPostBanner, new Map())
                    return { ...withSourcemaps, postBanner: outputPostBanner }
                },
            },

            // Chunk ids are injected in-memory, before rollup writes the files and
            // before `generateBundle` — where SRI plugins (e.g. vite-plugin-sri3)
            // compute integrity hashes and rollup resolves [hash] file names. The
            // written files are final; nothing may rewrite them afterwards. Under
            // rolldown the snippet lands in an `order: 'pre'` generateBundle instead
            // (see SNIPPET_PLACEHOLDER), already counted in the file name hash by
            // augmentChunkHash. It is still ahead of SRI plugins that hash in a
            // normal or `post` generateBundle, as vite-plugin-sri3 does, but not of
            // another `order: 'pre'` hook registered before this plugin.
            renderChunk: {
                order: 'post' as const,
                handler(
                    code: string,
                    chunk: RenderedChunk,
                    outputOptions?: NormalizedOutputOptions,
                    meta?: { chunks: Record<string, RenderedChunk> }
                ) {
                    if (!posthogOptions.sourcemaps.enabled || disabledInBuild) return null
                    if (!JS_CHUNK_REGEX.test(chunk.fileName)) return null
                    // Already carries an id (watch-mode re-render, another tool)
                    const existingChunkId = determineChunkIdFromSource(code)
                    if (existingChunkId) {
                        rememberChunkId(chunk.fileName, existingChunkId)
                        if (eventReleaseMode) {
                            console.warn(
                                `PostHog: ${chunk.fileName} already carries a chunk id, so no release id was injected — its exceptions will report no release`
                            )
                        }
                        return null
                    }

                    // Under rolldown the snippet goes in after minification (see SNIPPET_PLACEHOLDER),
                    // unless another plugin replaced the postBanner that adds the placeholder.
                    const postBanner = (outputOptions as RolldownOutputOptions | undefined)?.postBanner
                    const snippetLines =
                        typeof postBanner === 'function' ? snippetLinesByOutput.get(postBanner) : undefined
                    const inject = (chunkId: string, releaseId?: string) => {
                        if (!snippetLines) return injectChunkId(code, chunkId, releaseId)
                        const directives = prologueDirectives(code.match(PROLOGUE_REGEX)?.[0] ?? '')
                        const line = directives.join('') + createChunkIdSnippet(chunkId, releaseId)
                        snippetLines.set(chunk.fileName, line)
                        const pending = pendingSnippetLinesByPreliminaryFileName.get(chunk.fileName) ?? []
                        pendingSnippetLinesByPreliminaryFileName.set(chunk.fileName, [...pending, line])
                        return null
                    }

                    if (!eventReleaseMode) {
                        const chunkId = createChunkId()
                        rememberChunkId(chunk.fileName, chunkId)
                        return inject(chunkId)
                    }

                    // Event mode carries the release inside the chunk, which means resolving it before
                    // the snippet is built. The id is content-addressed so an unchanged chunk keeps its
                    // id (and its symbol set) across rebuilds. A chunk that gets its snippet after
                    // minification starts with the placeholder line, so the id covers that line too.
                    // Its layout differs from the same code with the snippet inside, and a shared id
                    // would let one layout's upload overwrite the other's symbol set.
                    releaseIdPromise ??= resolveReleaseId(posthogOptions)
                    const fingerprint = chunkFingerprint(code, chunk, meta?.chunks)
                    const chunkId = createStableChunkId(
                        snippetLines ? `${SNIPPET_PLACEHOLDER}\n${fingerprint}` : fingerprint
                    )
                    rememberChunkId(chunk.fileName, chunkId)
                    return releaseIdPromise.then(
                        (releaseId) => {
                            warnIfMissingRelease(releaseId)
                            return inject(chunkId, releaseId)
                        },
                        // writeBundle reads the failure from releaseIdPromise and uploads nothing.
                        () => null
                    )
                },
            },

            // Rollup's contract for this hook is `string | void`, so nothing to add is `undefined`.
            augmentChunkHash(chunk: RenderedChunk) {
                if (disabledInBuild) return undefined
                const lines = pendingSnippetLinesByPreliminaryFileName.get(chunk.fileName)
                return lines && Array.from(new Set(lines)).sort().join('\n')
            },

            // Swaps each placeholder line for its chunk's snippet line, or for nothing when the chunk
            // got no snippet here. Then restores the CLI-facing comment, which Vite 8's Oxc output
            // minifier removes and which the snippet itself doesn't carry. preliminaryFileName links the
            // final OutputChunk back to its RenderedChunk even when Rollup replaces a [hash] placeholder.
            // Matching against the tracked id avoids treating unrelated bundled `_posthogChunkIds`
            // strings as injected chunks. Hooks of the same order run in plugin order, so a plugin
            // that reads chunk code in its own `order: 'pre'` generateBundle and is registered before
            // this one still sees the placeholder. Every normal and `post` hook sees the final code.
            generateBundle: {
                order: 'pre' as const,
                handler(options: OutputOptions, bundle: { [fileName: string]: OutputAsset | OutputChunk }) {
                    if (disabledInBuild) return
                    const postBanner = (options as RolldownOutputOptions).postBanner
                    const snippetLines =
                        typeof postBanner === 'function' ? snippetLinesByOutput.get(postBanner) : undefined
                    for (const [preliminaryFileName, line] of snippetLines ?? []) {
                        const pending = pendingSnippetLinesByPreliminaryFileName.get(preliminaryFileName) ?? []
                        const index = pending.indexOf(line)
                        if (index !== -1) pending.splice(index, 1)
                    }
                    for (const chunk of Object.values(bundle)) {
                        if (chunk.type !== 'chunk' || !JS_CHUNK_REGEX.test(chunk.fileName)) continue
                        if (snippetLines) {
                            const line = snippetLines.get(chunk.preliminaryFileName) ?? ''
                            chunk.code = chunk.code.replace(SNIPPET_PLACEHOLDER, () => line)
                        }
                        if (determineChunkIdFromSource(chunk.code)) continue

                        const chunkId = Array.from(
                            chunkIdsByPreliminaryFileName.get(chunk.preliminaryFileName) ?? []
                        ).find((candidate) => chunk.code.includes(candidate))
                        if (chunkId) {
                            // This only appends an unmapped trailing comment, so existing source-map
                            // positions remain valid. `order: pre` also lets SRI plugins hash final code.
                            chunk.code += createChunkIdComment(chunkId)
                        }
                    }
                },
            },
        }
    }

    const plugin: PostHogRollupPlugin = {
        ...createChunkHooks(false),

        config() {
            if (!posthogOptions.sourcemaps.enabled) return

            return {
                build: {
                    sourcemap: posthogOptions.sourcemaps.deleteAfterUpload ? 'hidden' : true,
                },
                worker: {
                    plugins: () => [createChunkHooks(true)],
                },
            }
        },

        writeBundle: {
            // Serializes with other writeBundle hooks within this output only —
            // multi-output builds still upload concurrently.
            sequential: true,
            async handler(options: OutputOptions, bundle: { [fileName: string]: OutputAsset | OutputChunk }) {
                if (!posthogOptions.sourcemaps.enabled) return
                // A failed hook stops a watch build from rebuilding, so watch builds log errors instead.
                const watchMode = !!(this?.meta as { watchMode?: boolean } | undefined)?.watchMode
                const failOnError = posthogOptions.sourcemaps.failOnError && !watchMode
                const filePaths: string[] = []
                const mapDirectories = new Set<string>()
                // Maps next to an uploaded chunk, which deleteAfterUpload removes after the upload.
                const uploadedMapPaths: string[] = []
                // The maps of every JS chunk, which deleteAfterUpload removes when nothing was uploaded.
                const jsMapPaths: string[] = []
                const assetMapPaths: string[] = []
                const basePaths: string[] = []

                if (options.dir) {
                    basePaths.push(options.dir)
                }

                if (options.file) {
                    basePaths.push(path.dirname(options.file))
                }

                for (const fileName in bundle) {
                    const chunk = bundle[fileName]
                    if (chunk.type === 'asset') {
                        // Vite emits worker scripts and their maps as assets. Only collect a JS map
                        // paired with a script asset, leaving un-injected assets to cleanup-only paths.
                        if (fileName.endsWith('.css.map')) {
                            assetMapPaths.push(path.resolve(...basePaths, fileName))
                        } else if (JS_CHUNK_REGEX.test(fileName) && bundle[`${fileName}.map`]?.type === 'asset') {
                            const mapFileName = `${fileName}.map`
                            if (
                                chunk.source !== undefined &&
                                determineChunkIdFromSource(assetSourceToString(chunk.source))
                            ) {
                                jsMapPaths.push(path.resolve(...basePaths, mapFileName))
                                filePaths.push(path.resolve(...basePaths, fileName))
                                uploadedMapPaths.push(path.resolve(...basePaths, mapFileName))
                            } else {
                                assetMapPaths.push(path.resolve(...basePaths, mapFileName))
                            }
                        }
                        continue
                    }
                    if (!JS_CHUNK_REGEX.test(fileName)) continue

                    const mapFileName = chunk.sourcemapFileName ?? `${fileName}.map`
                    jsMapPaths.push(path.resolve(...basePaths, mapFileName))

                    // Prebuilt chunks (`emitFile({type: 'prebuilt-chunk'})`) never
                    // pass through renderChunk and carry no chunk id — including
                    // them would abort the CLI's all-or-nothing upload.
                    if (!determineChunkIdFromSource(chunk.code)) continue

                    filePaths.push(path.resolve(...basePaths, fileName))

                    // hog can only associate a hidden map located right next to
                    // its chunk (`<file>.map`); with a custom sourcemapFileNames
                    // layout it finds zero pairs, and the build would silently
                    // upload no symbols. Fail fast instead. hog follows a visible
                    // map's sourceMappingURL, but only into the selected paths, so
                    // the map's directory joins the selection.
                    if (mapFileName === `${fileName}.map`) {
                        uploadedMapPaths.push(path.resolve(...basePaths, mapFileName))
                    } else if (options.sourcemap !== 'hidden') {
                        const mapDirectory = path.dirname(path.resolve(...basePaths, mapFileName))
                        if (mapDirectory !== path.dirname(path.resolve(...basePaths, fileName))) {
                            mapDirectories.add(mapDirectory)
                        }
                    } else {
                        throw new Error(
                            `[posthog-rollup-plugin] custom output.sourcemapFileNames ('${mapFileName}') is not supported with hidden sourcemaps: hog can only discover a hidden map next to its chunk ('${fileName}.map'), so nothing would be uploaded. Use the default sourcemap file names, or keep sourcemaps visible (deleteAfterUpload: false).`
                        )
                    }
                }

                // A failed upload must not ship the original sources that deleteAfterUpload promises to
                // remove. Maps that were neither uploaded nor deleted would ship, so they fail the build
                // even with failOnError: false. Watch builds are local and keep running. The upload
                // error is logged first, so a failed cleanup can't hide why nothing was uploaded.
                async function skipUpload(failure?: { error: unknown }) {
                    if (failure) {
                        console.error(
                            '[posthog-rollup-plugin] Error running PostHog rollup plugin:',
                            errorMessage(failure.error)
                        )
                    }
                    const mapPaths = [...jsMapPaths, ...assetMapPaths]
                    if (posthogOptions.sourcemaps.deleteAfterUpload && mapPaths.length > 0) {
                        console.warn(
                            '[posthog-rollup-plugin] PostHog sourcemaps were not uploaded; deleting them because deleteAfterUpload is enabled.'
                        )
                        const undeleted = await deleteFiles(mapPaths, 'were not uploaded')
                        if (undeleted.length > 0 && !watchMode) {
                            throw new Error(`[posthog-rollup-plugin] ${undeletedSourcemapsMessage(undeleted)}`)
                        }
                    }
                    if (failure && failOnError) {
                        throw new Error(sourcemapFailureMessage(failure.error))
                    }
                }

                // A release that couldn't be resolved left the chunks without ids, so nothing can be uploaded.
                const releaseFailure = await releaseIdPromise?.then(
                    () => undefined,
                    (error: unknown) => ({ error })
                )
                if (releaseFailure) return skipUpload(releaseFailure)

                if (filePaths.length === 0) {
                    console.log(
                        'No chunks found, skipping sourcemap processing for this stage. Your build may be multi-stage and this stage may not be relevant'
                    )
                    // An output containing only assets still needs cleanup.
                    if (posthogOptions.sourcemaps.deleteAfterUpload && assetMapPaths.length > 0) {
                        await deleteFiles(assetMapPaths, 'uploaded')
                    }
                    return
                }

                // Upload only — the chunk ids were injected in renderChunk, so
                // `error-tracking process` (which rewrites the files on disk) is not
                // needed and would invalidate SRI hashes and content-hashed
                // file names.
                try {
                    await runSourcemapCli(posthogOptions, {
                        filePaths: [...filePaths, ...mapDirectories],
                        command: 'upload',
                    })
                } catch (error) {
                    // A build can't log in, so missing credentials never fail it.
                    if (!hogMissingCredentials(error, posthogOptions)) return skipUpload({ error })
                    console.warn(`[posthog-rollup-plugin] ${MISSING_CREDENTIALS_WARNING}`)
                    return skipUpload()
                }

                // `--delete-after` also rewrites the .js files, so the plugin
                // deletes the maps itself. The sources are already in PostHog, so
                // a map left behind only warns.
                if (posthogOptions.sourcemaps.deleteAfterUpload) {
                    await deleteFiles([...uploadedMapPaths, ...assetMapPaths], 'uploaded')
                }
            },
        },
    }
    return plugin
}
