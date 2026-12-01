import path from 'node:path'
import fs from 'node:fs'
import { sync as spawnSync } from 'cross-spawn'
import { MIGRATION_GUIDE } from './env'

// The first hog with every command and flag the plugins pass.
const MIN_HOG_VERSION = '1.0.0'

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
 * Why `binaryPath` can't run the plugins' commands, or undefined when it can or doesn't answer
 * `--version`, which leaves the build to report the failure itself.
 */
function describeCliMismatch(binaryPath: string): string | undefined {
    const result = spawnSync(binaryPath, ['--version'], { encoding: 'utf8' })
    if (result.error || result.status !== 0) {
        return undefined
    }

    const output = `${result.stdout}${result.stderr}`
    if (output.includes('posthog-cli')) {
        return 'posthog-cli, which the plugins no longer run'
    }
    const version = /(\d+)\.\d+\.\d+/.exec(output)
    if (version && Number(version[1]) < 1) {
        return `hog ${version[0]}, and the plugins need hog ${MIN_HOG_VERSION} or later`
    }
    return undefined
}

/**
 * The binary a build runs: `configured` when it is hog 1.0.0 or later, and otherwise the hog the
 * plugin installs. A `cliBinaryPath` set for posthog-cli would fail every command, so the build
 * warns and keeps uploading instead.
 */
export function resolveCliBinaryPath(configured: string | undefined, installedHog: () => string): string {
    if (!configured) {
        return installedHog()
    }

    const mismatch = describeCliMismatch(configured)
    if (!mismatch) {
        return configured
    }

    let installed: string
    try {
        installed = installedHog()
    } catch {
        throw new Error(
            `cliBinaryPath ${configured} is ${mismatch}, and hog isn't installed. Point cliBinaryPath at hog ${MIN_HOG_VERSION} or later: ${MIGRATION_GUIDE}`
        )
    }
    process.stderr.write(
        `[PostHog] cliBinaryPath ${configured} is ${mismatch}, so the build runs the hog the plugin installs. Remove cliBinaryPath, or point it at hog ${MIN_HOG_VERSION} or later: ${MIGRATION_GUIDE}\n`
    )
    return installed
}
