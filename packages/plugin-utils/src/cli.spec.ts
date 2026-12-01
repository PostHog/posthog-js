import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildSourcemapCliArgs, hogStdio, resolveReleaseId, runSourcemapCli } from './cli'
import { PluginConfig, resolveConfig } from './config'

const PERSONAL_API_KEY = 'phx_test'
const PROJECT_ID = '1'

function testConfig(overrides: Partial<PluginConfig> = {}) {
    return resolveConfig({
        personalApiKey: PERSONAL_API_KEY,
        projectId: PROJECT_ID,
        cliBinaryPath: '/tmp/hog',
        ...overrides,
    })
}

describe('buildSourcemapCliArgs', () => {
    afterEach(() => {
        vi.unstubAllEnvs()
    })

    it('defaults to `error-tracking process` on stdin with --delete-after', () => {
        const args = buildSourcemapCliArgs(testConfig(), { stdin: true })

        expect(args.slice(0, 5)).toEqual(['error-tracking', 'process', '-', '--kind', 'js'])
        expect(args).toContain('--delete-after')
    })

    it('keeps uploads non-mutating', () => {
        const args = buildSourcemapCliArgs(testConfig(), { stdin: true }, 'upload')

        expect(args.slice(0, 3)).toEqual(['error-tracking', 'upload', '-'])
        expect(args).not.toContain('--delete-after')
    })

    it.each(['symbol-set' as const, 'event' as const])(
        'passes the %s release mode the plugin resolved, whatever HOG_RELEASE_MODE says',
        (releaseMode) => {
            // The plugin injects chunks for its own mode, so hog must not upload in another one and
            // leave the build with a release at neither end.
            vi.stubEnv('HOG_RELEASE_MODE', releaseMode === 'event' ? 'symbol-set' : 'event')
            const config = testConfig({ sourcemaps: { releaseMode } })

            const args = buildSourcemapCliArgs(config, { directory: 'dist' }, 'upload')

            expect(args[args.indexOf('--release-mode') + 1]).toBe(releaseMode)
        }
    )

    it('keeps release args on upload', () => {
        const config = testConfig({ sourcemaps: { releaseName: 'my-app', releaseVersion: '1.2.3' } })

        const args = buildSourcemapCliArgs(config, { directory: 'dist' }, 'upload')

        expect(args).toEqual(expect.arrayContaining(['dist', '--release-name', 'my-app', '--release-version', '1.2.3']))
    })
})

describe('hogStdio', () => {
    it.each([
        { logLevel: 'debug' as const, expected: { stdout: 'inherit', stderr: 'inherit' } },
        { logLevel: 'info' as const, expected: { stdout: 'inherit', stderr: 'inherit' } },
        { logLevel: 'warn' as const, expected: { stdout: 'ignore', stderr: 'inherit' } },
        { logLevel: 'error' as const, expected: { stdout: 'ignore', stderr: 'inherit' } },
        { logLevel: 'silent' as const, expected: { stdout: 'ignore', stderr: 'inherit' } },
    ])("keeps hog's upload report out of a $logLevel build log", ({ logLevel, expected }) => {
        expect(hogStdio(logLevel)).toEqual(expected)
    })
})

describe('a cliBinaryPath that is not hog 1.0.0 or later', () => {
    let directory: string

    // Prints `version` for --version, like each CLI does, and fails every other command the way an
    // argument parser rejects one it doesn't know.
    function fakeCli(version: string): string {
        const file = path.join(directory, 'cli')
        fs.writeFileSync(
            file,
            `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "${version}"; exit 0; fi\necho "error: unrecognized subcommand" >&2\nexit 2\n`
        )
        fs.chmodSync(file, 0o755)
        return file
    }

    beforeEach(() => {
        directory = fs.mkdtempSync(path.join(os.tmpdir(), 'posthog-plugin-utils-cli-'))
    })

    afterEach(() => {
        fs.rmSync(directory, { recursive: true, force: true })
    })

    it.each([
        {
            name: 'hog older than 1.0.0',
            version: '0.3.0',
            expected: 'is hog 0.3.0, and the PostHog plugins need hog 1.0.0 or later. Run `hog upgrade`',
        },
        {
            name: 'posthog-cli',
            version: 'posthog-cli 0.19.3',
            expected: 'is posthog-cli, and the PostHog plugins run hog 1.0.0 or later',
        },
    ])('says to upgrade when release resolution fails on $name', async ({ version, expected }) => {
        const config = testConfig({ cliBinaryPath: fakeCli(version) })

        const resolving = resolveReleaseId(config)

        await expect(resolving).rejects.toThrow(expected)
    })

    it('says to upgrade when the upload fails on a hog older than 1.0.0', async () => {
        const config = testConfig({ cliBinaryPath: fakeCli('0.3.0') })

        const uploading = runSourcemapCli(config, { directory, command: 'upload' })

        await expect(uploading).rejects.toThrow('Run `hog upgrade`')
    })

    it('adds no hint when hog 1.0.0 or later fails', async () => {
        const config = testConfig({ cliBinaryPath: fakeCli('1.0.0') })

        const resolving = resolveReleaseId(config)

        await expect(resolving).rejects.toThrow(/^hog error-tracking release failed with code 2\.\n/)
    })
})
