import path from 'node:path'
import fs from 'node:fs'
import { createRequire } from 'node:module'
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
 * The hog this package depends on. A plugin released before the move to hog depends on posthog-cli
 * and not on hog, so it gets its hog from here.
 */
export function installedHogPath(): string {
    return createRequire(import.meta.url).resolve('hog/bin/hog.cjs')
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
 * The binary a build runs: `configured` when it is hog 1.0.0 or later, and otherwise the installed
 * hog. posthog-cli would fail every command, so the build warns and keeps uploading instead, whether
 * the user set it or a plugin from before hog passes its own.
 */
export function resolveCliBinaryPath(configured: string | undefined, installedHog: () => string): string {
    if (!configured) {
        return installedHog()
    }

    const mismatch = describeCliMismatch(configured)
    if (!mismatch) {
        return configured
    }

    const installed = installedHog()
    process.stderr.write(
        `[PostHog] cliBinaryPath ${configured} is ${mismatch}, so the build runs hog instead. Update the PostHog plugin, and remove cliBinaryPath if you set it: ${MIGRATION_GUIDE}\n`
    )
    return installed
}
