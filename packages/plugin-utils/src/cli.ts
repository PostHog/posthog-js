import { LogLevel, ResolvedPluginConfig } from './config'
import { spawnLocal, spawnLocalCapture } from './spawn-local'

/**
 * `process` injects chunk ids into the built files on disk and uploads them.
 * `upload` only reads the files, expecting chunk ids to already be present
 * (e.g. injected in-memory by a bundler plugin before the files were written).
 */
export type SourcemapCliCommand = 'process' | 'upload'

// hog prints JSON when its stdout is a pipe or an agent runs it, so every call pins the format:
// build logs stay readable, and `release` prints only the id the plugin reads.
const TEXT_OUTPUT = ['-o', 'text']

// PostHog Cloud logins and CI OIDC tokens are for the app host, while the plugins default to the
// ingestion host the SDK sends events to. A personal API key works with either.
const CLOUD_APP_HOSTS: Record<string, string> = {
    'us.i.posthog.com': 'https://us.posthog.com',
    'eu.i.posthog.com': 'https://eu.posthog.com',
}

// posthog-cli variables a user may still set, and the hog variables that replace them. The
// credentials, host and project are left out: the plugin config always overrode those, so they
// never reached posthog-cli through a plugin, and a key mapped from the environment would win over
// the CI job's OIDC token. The dotenv file is left out because it holds posthog-cli's names, which
// hog doesn't read, and hog stops when the file it names has no key.
const LEGACY_ENV_VARS: [legacy: string, hog: string][] = [
    ['POSTHOG_CLI_DRY_RUN', 'HOG_DRY_RUN'],
    ['POSTHOG_CLIENT_RATE_LIMIT', 'HOG_RATE_LIMIT'],
    ['POSTHOG_CLI_SOURCEMAP_UPLOAD_CONCURRENCY', 'HOG_UPLOAD_CONCURRENCY'],
    ['POSTHOG_RELEASE_MODE', 'HOG_RELEASE_MODE'],
    ['POSTHOG_HOME', 'HOG_HOME'],
]

// The first hog with every command and flag the plugins pass.
const MIN_HOG_VERSION = '1.0.0'

function isOlderVersion(found: string, minimum: string): boolean {
    const fields = (version: string) => version.split('.').map((field) => Number.parseInt(field, 10) || 0)
    const [a, b] = [fields(found), fields(minimum)]
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
        if ((a[i] ?? 0) !== (b[i] ?? 0)) {
            return (a[i] ?? 0) < (b[i] ?? 0)
        }
    }
    return false
}

/**
 * Explains a failed run when `cliBinaryPath` points at posthog-cli or at a hog older than 1.0.0,
 * which reject the plugins' commands with a bare parser error. Only runs after a failure, so a
 * working build never spawns the extra `--version`.
 */
export async function describeCliMismatch(cliBinaryPath: string): Promise<string | undefined> {
    let output: string
    try {
        const { code, stdout, stderr } = await spawnLocalCapture(cliBinaryPath, ['--version'], {
            cwd: process.cwd(),
            env: process.env,
        })
        if (code !== 0) {
            return undefined
        }
        output = `${stdout}${stderr}`
    } catch {
        return undefined
    }

    if (output.includes('posthog-cli')) {
        return `${cliBinaryPath} is posthog-cli, and the PostHog plugins run hog ${MIN_HOG_VERSION} or later. Point cliBinaryPath at hog, or remove it to use the hog the plugin installs.`
    }
    const version = /\d+\.\d+\.\d+/.exec(output)?.[0]
    if (version && isOlderVersion(version, MIN_HOG_VERSION)) {
        return `${cliBinaryPath} is hog ${version}, and the PostHog plugins need hog ${MIN_HOG_VERSION} or later. Run \`hog upgrade\`, or point cliBinaryPath at a newer hog.`
    }
    return undefined
}

export interface HogEnvOptions {
    host: string
    projectId?: string
    personalApiKey?: string
    logLevel?: LogLevel
}

/**
 * Maps the host the plugin was given to the one hog should use: the app host for PostHog Cloud,
 * and any other host unchanged.
 */
export function toHogHost(host: string): string {
    let hostname: string
    try {
        hostname = new URL(host).host
    } catch {
        return host
    }
    return CLOUD_APP_HOSTS[hostname] ?? host
}

/**
 * Builds the environment hog runs in. Plugin settings override inherited values, except an
 * empty personal API key, which leaves hog to find credentials itself: the CI job's OIDC token
 * after `hog ci setup`, `HOG_PERSONAL_API_KEY`, or a `hog auth login` on the machine.
 */
export function buildHogEnv(options: HogEnvOptions, env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
    const hogEnv: NodeJS.ProcessEnv = { ...env }

    for (const [legacy, hog] of LEGACY_ENV_VARS) {
        if (!hogEnv[hog] && env[legacy]) {
            hogEnv[hog] = env[legacy]
        }
    }

    hogEnv.HOG_HOST = toHogHost(options.host)

    if (options.projectId) {
        hogEnv.HOG_PROJECT_ID = options.projectId
    }

    if (options.personalApiKey) {
        hogEnv.HOG_PERSONAL_API_KEY = options.personalApiKey
    }

    if (options.logLevel === 'debug') {
        hogEnv.HOG_DEBUG = '1'
    }

    return hogEnv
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

    args.push(...TEXT_OUTPUT)

    return args
}

/**
 * Build environment variables for CLI invocation.
 * Plugin config values override any existing process.env values.
 */
export function buildCliEnv(config: ResolvedPluginConfig): NodeJS.ProcessEnv {
    return buildHogEnv(config)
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
    const env = buildCliEnv(config)

    const spawnOptions: Parameters<typeof spawnLocal>[2] = {
        cwd: process.cwd(),
        env,
        stdio: 'inherit',
    }

    if ('filePaths' in options) {
        spawnOptions.stdin = options.filePaths.join('\n') + '\n'
    }

    try {
        await spawnLocal(config.cliBinaryPath, args, spawnOptions)
    } catch (error) {
        const hint = await describeCliMismatch(config.cliBinaryPath)
        if (hint && error instanceof Error) {
            error.message = `${error.message}. ${hint}`
        }
        throw error
    }
}

/**
 * Resolves the release this build belongs to, creating it if it doesn't exist yet, and returns its
 * id for injection into the chunks. Returns undefined when nothing identifies a release: hog
 * prints nothing and exits zero for a build with no release name/version and no git or CI
 * metadata to derive them from, which is a build that ships without a release rather than a
 * failure.
 */
export async function resolveReleaseId(config: ResolvedPluginConfig): Promise<string | undefined> {
    const args = ['error-tracking', 'release', ...buildReleaseArgs(config), ...TEXT_OUTPUT]
    const { code, stdout, stderr } = await spawnLocalCapture(config.cliBinaryPath, args, {
        cwd: process.cwd(),
        env: buildCliEnv(config),
    })

    if (code !== 0) {
        const hint = await describeCliMismatch(config.cliBinaryPath)
        throw new Error(
            `hog error-tracking release failed with code ${code}.${hint ? ` ${hint}` : ''}\n${stderr.trim()}`
        )
    }

    // hog writes warnings to stderr and only the id to stdout, so forward its warnings rather
    // than swallowing them with the captured stream.
    if (stderr.trim()) {
        process.stderr.write(stderr)
    }

    return stdout.trim() || undefined
}
