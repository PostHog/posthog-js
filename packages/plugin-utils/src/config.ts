import { DEFAULT_PLUGIN_HOST } from './env'
import { installedHogPath, resolveCliBinaryPath } from './utils'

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
    projectId?: string
    host?: string
    logLevel?: LogLevel
    cliBinaryPath?: string
    sourcemaps?: {
        enabled?: boolean
        releaseName?: string
        releaseVersion?: string
        build?: string | number
        deleteAfterUpload?: boolean
        batchSize?: number
        /**
         * Defaults to the `HOG_RELEASE_MODE` env var, the one hog reads, then to `event`. Set
         * `symbol-set` to bind the uploaded symbol sets to a release instead.
         */
        releaseMode?: ReleaseMode
        /**
         * Fail the build when PostHog cannot process or upload the sourcemaps, for example because the
         * personal API key is invalid. Defaults to `true`; set it to `false` to log the error and continue the build.
         * Even with `false`, the build fails if sourcemaps that were not uploaded cannot be deleted, so they are not published.
         * Watch builds (`webpack --watch`, `rollup --watch`, `vite build --watch`, `next dev`) always log the error and keep running.
         * In `@posthog/nextjs-config` this applies to both webpack and Turbopack builds.
         * A build that gives hog no credentials (no personal API key, no `hog auth login`, no CI trust policy that
         * covers the run) skips the upload and continues either way. That includes a CI run whose trust policy
         * stopped matching, which hog can't tell from a run the policy leaves out, such as a pull request.
         */
        failOnError?: boolean
    }
}

export interface ResolvedPluginConfig extends Omit<PluginConfig, 'projectId' | 'personalApiKey'> {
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
        failOnError: boolean
    }
}

export interface ResolveConfigOptions {
    /** Default value for sourcemaps.enabled when not explicitly set. Defaults to true. */
    defaultEnabled?: boolean
}

/**
 * A JavaScript config can still pass these removed options, which TypeScript would have caught.
 * Ignoring them would upload under another release, or fail on a misleading "projectId is required".
 */
function assertNoRemovedOptions(options: PluginConfig): void {
    const legacy = options as { envId?: unknown; sourcemaps?: { project?: unknown; version?: unknown } }
    const removed: [value: unknown, option: string, replacement: string][] = [
        [legacy.envId, 'envId', 'projectId'],
        [legacy.sourcemaps?.project, 'sourcemaps.project', 'sourcemaps.releaseName'],
        [legacy.sourcemaps?.version, 'sourcemaps.version', 'sourcemaps.releaseVersion'],
    ]

    for (const [value, option, replacement] of removed) {
        if (value !== undefined) {
            throw new Error(`[PostHog] ${option} was removed. Rename it to ${replacement}.`)
        }
    }
}

export function resolveConfig(options: PluginConfig, resolveOptions?: ResolveConfigOptions): ResolvedPluginConfig {
    assertNoRemovedOptions(options)

    const projectId = options.projectId
    const personalApiKey = normalizeApiKey(options.personalApiKey)
    const host = normalizeHost(options.host)
    const logLevel = options.logLevel ?? 'info'
    const userSourcemaps = options.sourcemaps ?? {}
    const defaultEnabled = resolveOptions?.defaultEnabled ?? true
    const enabled = userSourcemaps.enabled ?? defaultEnabled

    if (enabled && !projectId) {
        throw new Error('projectId is required when sourcemaps are enabled')
    }

    // A config with sourcemaps off spawns nothing. The plugins resolve their config when they load,
    // so a dev server with sourcemaps on checks the binary too.
    const cliBinaryPath = enabled
        ? resolveCliBinaryPath(options.cliBinaryPath)
        : (options.cliBinaryPath ?? installedHogPath())

    return {
        personalApiKey,
        projectId,
        host,
        logLevel,
        cliBinaryPath,
        sourcemaps: {
            enabled,
            releaseName: userSourcemaps.releaseName,
            releaseVersion: userSourcemaps.releaseVersion,
            build: userSourcemaps.build !== undefined ? String(userSourcemaps.build) : undefined,
            deleteAfterUpload: userSourcemaps.deleteAfterUpload ?? true,
            batchSize: userSourcemaps.batchSize,
            failOnError: userSourcemaps.failOnError ?? true,
            // A build that doesn't upload never reads hog's environment, so a bad value there can't fail it.
            releaseMode: normalizeReleaseMode(
                userSourcemaps.releaseMode ?? (enabled ? process.env.HOG_RELEASE_MODE : undefined)
            ),
        },
    }
}
