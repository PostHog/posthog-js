import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { buildSourcemapCliArgs, hogMissingCredentials, hogStdio, resolveReleaseId, runSourcemapCli } from './cli'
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

describe('when hog finds no credentials', () => {
    // A stand-in for hog that exits with the given code, the way hog exits 3 without credentials.
    async function fakeHog(exitCode: number): Promise<string> {
        const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'posthog-plugin-utils-'))
        const file = path.join(dir, 'hog')
        await fs.writeFile(file, `#!/bin/sh\necho 'hog needs a login' >&2\nexit ${exitCode}\n`)
        await fs.chmod(file, 0o755)
        return file
    }

    const keyless = async (exitCode: number, overrides: Partial<PluginConfig> = {}) =>
        testConfig({
            personalApiKey: undefined,
            cliBinaryPath: await fakeHog(exitCode),
            logLevel: 'silent',
            ...overrides,
        })

    const upload = async (config: ReturnType<typeof testConfig>) =>
        runSourcemapCli(config, { directory: os.tmpdir(), command: 'upload' }).catch((error: unknown) => error)

    beforeEach(() => {
        vi.stubEnv('HOG_PERSONAL_API_KEY', '')
        vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    })

    afterEach(() => {
        vi.unstubAllEnvs()
        vi.restoreAllMocks()
    })

    it('resolves no release on exit 3 without a key, and fails on any other exit', async () => {
        await expect(resolveReleaseId(await keyless(3))).resolves.toBeUndefined()
        await expect(resolveReleaseId(await keyless(1))).rejects.toThrow('code 1')
    })

    it('fails on exit 3 when the build gave hog a key, since the key needs fixing', async () => {
        await expect(resolveReleaseId(testConfig({ cliBinaryPath: await fakeHog(3) }))).rejects.toThrow('code 3')
    })

    it('tells an upload that had no credentials from one that failed', async () => {
        const config = await keyless(3)
        expect(hogMissingCredentials(await upload(config), config)).toBe(true)

        const failed = await keyless(1)
        expect(hogMissingCredentials(await upload(failed), failed)).toBe(false)
    })

    it.each([
        ['the plugin config', { personalApiKey: PERSONAL_API_KEY }, {}],
        ['the environment', {}, { HOG_PERSONAL_API_KEY: PERSONAL_API_KEY }],
    ])('counts a key from %s as credentials', async (_source, overrides, env) => {
        const config = await keyless(3, overrides)
        expect(hogMissingCredentials(await upload(config), config, env)).toBe(false)
    })

    it("leaves the error for posthog-cli's dry run to the plugin, instead of throwing it again", async () => {
        vi.stubEnv('POSTHOG_CLI_DRY_RUN', '1')
        const config = await keyless(3)

        const error = await resolveReleaseId(config).catch((caught: unknown) => caught)

        expect(error).toEqual(expect.objectContaining({ message: expect.stringContaining('Rename it to HOG_DRY_RUN') }))
        expect(hogMissingCredentials(error, config)).toBe(false)
    })

    describe('with HOG_DOTENV_FILE', () => {
        async function dotenvFile(contents: string): Promise<string> {
            const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'posthog-plugin-utils-'))
            const file = path.join(dir, '.env')
            await fs.writeFile(file, contents)
            return file
        }

        it.each([
            ['a key', 'HOG_HOST=https://eu.posthog.com\nHOG_PERSONAL_API_KEY=phx_file\n'],
            ['a quoted key', '# hog\r\n HOG_PERSONAL_API_KEY = "phx_file"\r\n'],
        ])('counts %s in the file as credentials', async (_case, contents) => {
            const config = await keyless(3)
            const env = { HOG_DOTENV_FILE: await dotenvFile(contents) }
            expect(hogMissingCredentials(await upload(config), config, env)).toBe(false)
        })

        it.each([
            ['no key', 'HOG_HOST=https://eu.posthog.com\n# HOG_PERSONAL_API_KEY=phx_file\n'],
            ['an empty key', 'HOG_PERSONAL_API_KEY=phx_file\nHOG_PERSONAL_API_KEY=""\n'],
        ])('finds no credentials in a file with %s', async (_case, contents) => {
            const config = await keyless(3)
            const env = { HOG_DOTENV_FILE: await dotenvFile(contents) }
            expect(hogMissingCredentials(await upload(config), config, env)).toBe(true)
        })

        it('finds no credentials when the file does not exist, since hog then skips it', async () => {
            const config = await keyless(3)
            const env = { HOG_DOTENV_FILE: path.join(os.tmpdir(), 'posthog-plugin-utils-missing', '.env') }
            expect(hogMissingCredentials(await upload(config), config, env)).toBe(true)
        })

        it('fails release resolution on exit 3 when the inherited file holds a key', async () => {
            vi.stubEnv('HOG_DOTENV_FILE', await dotenvFile('HOG_PERSONAL_API_KEY=phx_file\n'))
            await expect(resolveReleaseId(await keyless(3))).rejects.toThrow('code 3')
        })
    })
})
