import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { buildSourcemapCliArgs, hogNeedsPerson, hogStdio, resolveReleaseId, runSourcemapCli } from './cli'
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

describe('when hog needs a person, such as a login', () => {
    // A stand-in for hog that exits with the given code, the way hog exits 3 without credentials.
    async function fakeHog(exitCode: number): Promise<string> {
        const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'posthog-plugin-utils-'))
        const file = path.join(dir, 'hog')
        await fs.writeFile(file, `#!/bin/sh\necho 'hog needs a login' >&2\nexit ${exitCode}\n`)
        await fs.chmod(file, 0o755)
        return file
    }

    beforeEach(() => {
        vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    })

    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('resolves no release on exit 3, and fails on any other exit', async () => {
        await expect(resolveReleaseId(testConfig({ cliBinaryPath: await fakeHog(3) }))).resolves.toBeUndefined()
        await expect(resolveReleaseId(testConfig({ cliBinaryPath: await fakeHog(1) }))).rejects.toThrow('code 1')
    })

    it('tells an upload that needs a person from one that failed', async () => {
        const upload = async (exitCode: number) =>
            runSourcemapCli(testConfig({ cliBinaryPath: await fakeHog(exitCode), logLevel: 'silent' }), {
                directory: os.tmpdir(),
                command: 'upload',
            }).catch((error: unknown) => error)

        expect(hogNeedsPerson(await upload(3))).toBe(true)
        expect(hogNeedsPerson(await upload(1))).toBe(false)
    })
})
