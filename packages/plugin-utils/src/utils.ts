import path from 'node:path'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import { sync as spawnSync } from 'cross-spawn'
import { MIGRATION_GUIDE } from './env'

const getLocalPaths = (startPath: string): string[] => {
    const paths: string[] = []
    let currentPath = startPath

    while (true) {
        paths.push(currentPath)
        const parentPath = path.resolve(currentPath, '..')

        // If we've reached the root directory, stop
        if (parentPath === currentPath) {
            break
        }

        currentPath = parentPath
    }

    return paths
}

export const buildLocalBinaryPaths = (cwd: string): string[] => {
    const possibleLocations = ['node_modules/.bin', 'node_modules/.pnpm/node_modules/.bin']

    const localPaths = getLocalPaths(path.resolve(cwd)).flatMap((localPath: string) =>
        possibleLocations.map((location) => path.join(localPath, location))
    )

    return localPaths
}

export function resolveBinaryPath(
    binName: string,
    options: {
        path: string
        // We start traversing the file system tree from this directory and we go up until we find the binary
        cwd: string
    }
): string {
    const envLocations = options.path.split(path.delimiter)
    const localLocations = buildLocalBinaryPaths(options.cwd)
    const directories = [...new Set([...localLocations, ...envLocations])]
    for (const directory of directories) {
        const binaryPath = path.join(directory, binName)
        if (fs.existsSync(binaryPath)) {
            return binaryPath
        }
    }
    throw new Error(`Binary ${binName} not found`)
}

/**
 * The hog this package depends on. A plugin released before the move to hog depends on posthog-cli
 * and not on hog, so it gets its hog from here.
 */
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
 * would fail every command the plugins pass, so a `configured` posthog-cli gives way to the installed
 * hog with a warning, whether the user set it or a plugin from before hog passes its own.
 */
export function resolveCliBinaryPath(configured: string | undefined): string {
    if (!configured) {
        return installedHogPath()
    }

    if (!isPosthogCli(configured)) {
        return configured
    }

    process.stderr.write(
        `[PostHog] cliBinaryPath points at posthog-cli (${configured}). posthog-cli is deprecated and replaced by hog, PostHog's new CLI, so this build runs hog instead. Point cliBinaryPath at hog or remove it: from the next major release, a cliBinaryPath that points at posthog-cli fails the build. If you didn't set cliBinaryPath, update your PostHog plugin. Migration guide: ${MIGRATION_GUIDE}\n`
    )
    return installedHogPath()
}
