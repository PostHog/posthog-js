import { DEFAULT_PLUGIN_HOST, readHogEnvVar } from './env'
import { resolveBinaryPath, resolveCliBinaryPath } from './utils'

function normalizeApiKey(value?: unknown): string {
    return typeof value === 'string' ? value.trim() : ''
}

function normalizeHost(value?: unknown): string {
    const normalizedHost = typeof value === 'string' ? value.trim() : ''
    return normalizedHost || DEFAULT_PLUGIN_HOST
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent'

/**
 * How an exception gets associated with a release, mirroring hog's `--release-mode`.
 *
 * `event`, the default, leaves the uploaded symbol sets unbound and injects the release id into
 * each chunk, so the release is resolved per exception. `symbol-set` binds the uploaded symbol
 * sets to a release instead.
 */
export type ReleaseMode = 'symbol-set' | 'event'

const RELEASE_MODES: ReleaseMode[] = ['symbol-set', 'event']

function normalizeReleaseMode(value: string | undefined): ReleaseMode {
    if (value === undefined || value === '') {
        return 'event'
    }
    if (!(RELEASE_MODES as string[]).includes(value)) {
        throw new Error(`sourcemaps.releaseMode must be one of ${RELEASE_MODES.join(', ')}, got '${value}'`)
    }
    return value as ReleaseMode
}

export interface PluginConfig {
    /**
     * A personal API key with the `error_tracking:write` scope. Optional: without one, hog uses the
     * CI job's OIDC token after `hog ci setup` (GitHub Actions, GitLab.com and Depot CI),
     * `HOG_PERSONAL_API_KEY`, or a `hog auth login` on the machine.
     */
    personalApiKey?: string
    /** @deprecated Use projectId instead */
    envId?: string
    projectId?: string
    host?: string
    logLevel?: LogLevel
    cliBinaryPath?: string
    sourcemaps?: {
        enabled?: boolean
        /** @deprecated Use releaseName instead */
        project?: string
        releaseName?: string
        /** @deprecated Use releaseVersion instead */
        version?: string
        releaseVersion?: string
        build?: string | number
        deleteAfterUpload?: boolean
        batchSize?: number
        /**
         * Defaults to the `HOG_RELEASE_MODE` env var, the one hog reads, then to posthog-cli's
         * `POSTHOG_RELEASE_MODE`, then to `event`. Set `symbol-set` to bind the uploaded symbol
         * sets to a release instead.
         */
        releaseMode?: ReleaseMode
    }
}

export interface ResolvedPluginConfig extends Omit<PluginConfig, 'envId' | 'projectId' | 'personalApiKey'> {
    /** Empty when the config has none, which leaves hog to find credentials itself. */
    personalApiKey: string
    projectId?: string
    host: string
    logLevel: LogLevel
    cliBinaryPath: string
    sourcemaps: {
        enabled: boolean
        releaseName?: string
        releaseVersion?: string
        build?: string
        deleteAfterUpload: boolean
        batchSize?: number
        releaseMode: ReleaseMode
    }
}

export interface ResolveConfigOptions {
    /** Default value for sourcemaps.enabled when not explicitly set. Defaults to true. */
    defaultEnabled?: boolean
    /** The cwd used for resolving the CLI binary path. Defaults to process.cwd(). */
    cwd?: string
    /** The hog the plugin installs, for a plugin that resolves its own. Found from `cwd` otherwise. */
    installedCliBinaryPath?: string
}

export function resolveConfig(options: PluginConfig, resolveOptions?: ResolveConfigOptions): ResolvedPluginConfig {
    const projectId = options.projectId ?? options.envId
    const personalApiKey = normalizeApiKey(options.personalApiKey)
    const host = normalizeHost(options.host)
    const logLevel = options.logLevel ?? 'info'
    const cwd = resolveOptions?.cwd ?? process.cwd()
    const userSourcemaps = options.sourcemaps ?? {}
    const defaultEnabled = resolveOptions?.defaultEnabled ?? true
    const enabled = userSourcemaps.enabled ?? defaultEnabled

    if (enabled && !projectId) {
        throw new Error('projectId is required when sourcemaps are enabled (envId is deprecated)')
    }

    const installedHog = (): string =>
        resolveOptions?.installedCliBinaryPath ?? resolveBinaryPath('hog', { path: process.env.PATH ?? '', cwd })
    // Only a build that uploads checks a configured binary, so one that doesn't spawns nothing.
    const cliBinaryPath = enabled
        ? resolveCliBinaryPath(options.cliBinaryPath, installedHog)
        : (options.cliBinaryPath ?? installedHog())

    return {
        personalApiKey,
        projectId,
        host,
        logLevel,
        cliBinaryPath,
        sourcemaps: {
            enabled,
            releaseName: userSourcemaps.releaseName ?? userSourcemaps.project,
            releaseVersion: userSourcemaps.releaseVersion ?? userSourcemaps.version,
            build: userSourcemaps.build !== undefined ? String(userSourcemaps.build) : undefined,
            deleteAfterUpload: userSourcemaps.deleteAfterUpload ?? true,
            batchSize: userSourcemaps.batchSize,
            // Only a build that uploads reads the environment, so one that doesn't never warns about
            // a posthog-cli variable another tool in the repository may still need.
            releaseMode: normalizeReleaseMode(
                userSourcemaps.releaseMode ?? (enabled ? readHogEnvVar('HOG_RELEASE_MODE') : undefined)
            ),
        },
    }
}
