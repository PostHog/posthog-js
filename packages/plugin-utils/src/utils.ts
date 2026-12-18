import { createRequire } from 'node:module'
import { sync as spawnSync } from 'cross-spawn'
import { MIGRATION_GUIDE } from './env'

/** The hog this package depends on, which a build runs unless `cliBinaryPath` names another binary. */
export function installedHogPath(): string {
    return createRequire(import.meta.url).resolve('hog/bin/hog.cjs')
}

/** Whether `binaryPath` is posthog-cli. False when it doesn't answer `--version`, which leaves the build to report that. */
function isPosthogCli(binaryPath: string): boolean {
    const result = spawnSync(binaryPath, ['--version'], { encoding: 'utf8' })
    return !result.error && result.status === 0 && `${result.stdout}${result.stderr}`.includes('posthog-cli')
}

/**
 * The binary a build runs: `configured` when it is set, and otherwise the installed hog. posthog-cli
 * rejects every command the plugins pass, so a `configured` posthog-cli fails the build here, before
 * it can fail with a less helpful error mid-upload.
 */
export function resolveCliBinaryPath(configured: string | undefined): string {
    if (!configured) {
        return installedHogPath()
    }

    if (isPosthogCli(configured)) {
        throw new Error(
            `[PostHog] cliBinaryPath points at posthog-cli (${configured}), which the PostHog plugins no longer run. Point cliBinaryPath at hog, PostHog's new CLI, or remove it to use the hog the plugin installs. Migration guide: ${MIGRATION_GUIDE}`
        )
    }

    return configured
}
