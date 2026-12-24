import { readFileSync } from 'node:fs'
import path from 'node:path'
import { LogLevel, ResolvedPluginConfig } from './config'
import { buildHogEnv, HogEnvOptions } from './env'
import { OutputStdio, spawnLocal, spawnLocalCapture } from './spawn-local'

/**
 * `process` injects chunk ids into the built files on disk and uploads them.
 * `upload` only reads the files, expecting chunk ids to already be present
 * (e.g. injected in-memory by a bundler plugin before the files were written).
 */
export type SourcemapCliCommand = 'process' | 'upload'

/**
 * Where hog's output goes for a plugin log level. hog writes its upload report to stdout, and its
 * warnings and errors to stderr. stderr always reaches the build log, even when silent, because a
 * failed upload otherwise fails the build with no reason.
 */
export function hogStdio(logLevel: LogLevel): OutputStdio {
    return { stdout: logLevel === 'debug' || logLevel === 'info' ? 'inherit' : 'ignore', stderr: 'inherit' }
}

/**
 * The flags identifying which release this build belongs to. Shared by every command that
 * resolves one, so `error-tracking release` lands on the same release row the upload would have.
 */
function buildReleaseArgs(config: ResolvedPluginConfig): string[] {
    const args: string[] = []

    if (config.sourcemaps.releaseName) {
        args.push('--release-name', config.sourcemaps.releaseName)
    }

    if (config.sourcemaps.releaseVersion) {
        args.push('--release-version', config.sourcemaps.releaseVersion)
    }

    if (config.sourcemaps.build !== undefined && config.sourcemaps.build !== '') {
        args.push('--build', config.sourcemaps.build)
    }

    return args
}

// hog's exit code when a person has to act first, such as running `hog auth login`.
const EXIT_NEEDS_PERSON = 3

/**
 * Whether hog had a personal API key: in its environment, or in the file `HOG_DOTENV_FILE` names,
 * which hog reads next and skips when it doesn't exist. The file is read the way hog reads it.
 */
function hasPersonalApiKey(hogEnv: NodeJS.ProcessEnv): boolean {
    if (hogEnv.HOG_PERSONAL_API_KEY) {
        return true
    }
    if (!hogEnv.HOG_DOTENV_FILE) {
        return false
    }

    let contents: string
    try {
        contents = readFileSync(path.resolve(hogEnv.HOG_DOTENV_FILE), 'utf8')
    } catch {
        return false
    }

    let key = ''
    for (const raw of contents.split(/\r?\n/)) {
        const line = raw.trim()
        const separator = line.indexOf('=')
        if (line.startsWith('#') || separator === -1 || line.slice(0, separator).trim() !== 'HOG_PERSONAL_API_KEY') {
            continue
        }
        const value = line.slice(separator + 1).trim()
        const quoted = value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0]
        key = quoted ? value.slice(1, -1) : value
    }
    return key !== ''
}

/** What a plugin prints when it skips the upload for missing credentials, under hog's own message and hint. */
export const MISSING_CREDENTIALS_WARNING =
    'Source maps were not uploaded, because hog found no credentials (see its message above). The build continues.'

function missingCredentials(exitCode: unknown, hogEnv: NodeJS.ProcessEnv): boolean {
    return exitCode === EXIT_NEEDS_PERSON && !hasPersonalApiKey(hogEnv)
}

/**
 * Whether hog stopped because the build gave it no credentials: it exited 3 (a person has to act
 * first, such as running `hog auth login` or an admin trusting the CI job) and had no personal API
 * key. A build can do neither, so the plugins skip the upload instead of failing the build. With a
 * key, exit 3 means the key needs fixing, such as a missing scope, and `failOnError` decides.
 *
 * A CI job whose OIDC token matches no trust policy also counts as having no credentials. hog
 * can't tell a policy that stopped matching from one that leaves the run out on purpose, such as
 * a pull request when the policy trusts only pushes to main.
 */
export function hogMissingCredentials(
    error: unknown,
    config: HogEnvOptions,
    env: NodeJS.ProcessEnv = process.env
): boolean {
    // Not buildHogEnv: plugins call this from their catch blocks, where a throw would escape the plugin's own handling.
    const hogEnv = config.personalApiKey ? { ...env, HOG_PERSONAL_API_KEY: config.personalApiKey } : env
    return missingCredentials((error as { exitCode?: unknown } | undefined)?.exitCode, hogEnv)
}

/**
 * Build CLI arguments for `hog error-tracking <command>`.
 */
export function buildSourcemapCliArgs(
    config: ResolvedPluginConfig,
    mode: { stdin: true } | { directory: string },
    command: SourcemapCliCommand = 'process'
): string[] {
    // Without `--kind js`, hog also uploads native debug files it finds in the folder, such as
    // the `.node` binaries in Next's standalone output.
    const args = ['error-tracking', command, 'stdin' in mode ? '-' : mode.directory, '--kind', 'js']

    args.push(...buildReleaseArgs(config))

    // The flag beats HOG_RELEASE_MODE, so an inherited value can't upload in another mode than the
    // one the plugin injected chunks for.
    args.push('--release-mode', config.sourcemaps.releaseMode)

    // On `upload` the caller owns map deletion: `--delete-after` also rewrites
    // the .js files (stripping sourcemap references), and callers pick `upload`
    // precisely because the written files must not change, e.g. Subresource
    // Integrity hashes were already computed from them.
    if (command === 'process' && config.sourcemaps.deleteAfterUpload) {
        args.push('--delete-after')
    }

    if (config.sourcemaps.batchSize) {
        args.push('--batch-size', config.sourcemaps.batchSize.toString())
    }

    return args
}

/**
 * Spawn hog for sourcemap processing via stdin (file list).
 */
export async function runSourcemapCli(
    config: ResolvedPluginConfig,
    options: ({ filePaths: string[] } | { directory: string }) & { command?: SourcemapCliCommand }
): Promise<void> {
    const mode = 'filePaths' in options ? { stdin: true as const } : { directory: options.directory }
    const args = buildSourcemapCliArgs(config, mode, options.command ?? 'process')
    const env = buildHogEnv(config)

    const spawnOptions: Parameters<typeof spawnLocal>[2] = {
        cwd: process.cwd(),
        env,
        stdio: hogStdio(config.logLevel),
    }

    if ('filePaths' in options) {
        spawnOptions.stdin = options.filePaths.join('\n') + '\n'
    }

    await spawnLocal(config.cliBinaryPath, args, spawnOptions)
}

/**
 * Resolves the release this build belongs to, creating it if it doesn't exist yet, and returns its
 * id for injection into the chunks. Returns undefined when nothing identifies a release: hog
 * prints nothing and exits zero for a build with no release name/version and no git or CI
 * metadata to derive them from, which is a build that ships without a release rather than a
 * failure. Also undefined when the build gave hog no credentials (see `hogMissingCredentials`):
 * the upload then skips too.
 */
export async function resolveReleaseId(config: ResolvedPluginConfig): Promise<string | undefined> {
    const args = ['error-tracking', 'release', ...buildReleaseArgs(config)]
    const env = buildHogEnv(config)
    const { code, stdout, stderr } = await spawnLocalCapture(config.cliBinaryPath, args, {
        cwd: process.cwd(),
        env,
    })

    if (missingCredentials(code, env)) {
        process.stderr.write(stderr)
        return undefined
    }

    if (code !== 0) {
        throw new Error(`hog error-tracking release failed with code ${code}.\n${stderr.trim()}`)
    }

    // hog writes warnings to stderr and only the id to stdout, so forward its warnings rather
    // than swallowing them with the captured stream.
    if (stderr.trim()) {
        process.stderr.write(stderr)
    }

    return stdout.trim() || undefined
}
