import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildCliEnv, buildHogEnv, buildSourcemapCliArgs, resolveReleaseId, runSourcemapCli } from './cli'
import { PluginConfig, resolveConfig } from './config'

const PERSONAL_API_KEY = 'phx_test'
const PROJECT_ID = '1'
const SELF_HOSTED_HOST = 'https://posthog.example.com'

function testConfig(overrides: Partial<PluginConfig> = {}) {
    return resolveConfig({
        personalApiKey: PERSONAL_API_KEY,
        projectId: PROJECT_ID,
        cliBinaryPath: '/tmp/hog',
        ...overrides,
    })
}

describe('buildCliEnv', () => {
    it.each([
        { host: undefined, expected: 'https://us.posthog.com' },
        { host: 'https://eu.i.posthog.com', expected: 'https://eu.posthog.com' },
        { host: 'https://us.posthog.com', expected: 'https://us.posthog.com' },
        { host: SELF_HOSTED_HOST, expected: SELF_HOSTED_HOST },
    ])('sends hog to the app host for $host', ({ host, expected }) => {
        // Logins and CI OIDC tokens are for the app host, so the ingestion host the plugins
        // default to would leave a keyless build without credentials.
        const config = testConfig({ host })

        const env = buildCliEnv(config)

        expect(env.HOG_HOST).toBe(expected)
    })

    it('passes the configured key and project to hog', () => {
        const env = buildCliEnv(testConfig())

        expect(env).toMatchObject({ HOG_PERSONAL_API_KEY: PERSONAL_API_KEY, HOG_PROJECT_ID: PROJECT_ID })
    })

    it('sets no key without one, so the CI job can log in with its OIDC token', () => {
        // HOG_PERSONAL_API_KEY wins over OIDC in hog, so even an empty value must stay unset.
        const keyless = testConfig({ personalApiKey: '' })

        const env = buildHogEnv(keyless, {})

        expect(env).not.toHaveProperty('HOG_PERSONAL_API_KEY')
        expect(env.HOG_PROJECT_ID).toBe(PROJECT_ID)
    })

    it('carries posthog-cli settings over to hog without overriding hog ones', () => {
        const legacyRateLimit = '60'
        const hogConcurrency = '4'
        const inherited = {
            POSTHOG_CLIENT_RATE_LIMIT: legacyRateLimit,
            POSTHOG_CLI_SOURCEMAP_UPLOAD_CONCURRENCY: '20',
            HOG_UPLOAD_CONCURRENCY: hogConcurrency,
            POSTHOG_CLI_API_KEY: 'phx_legacy',
        }

        const env = buildHogEnv({ host: SELF_HOSTED_HOST, projectId: PROJECT_ID }, inherited)

        expect(env.HOG_RATE_LIMIT).toBe(legacyRateLimit)
        expect(env.HOG_UPLOAD_CONCURRENCY).toBe(hogConcurrency)
        expect(env).not.toHaveProperty('HOG_PERSONAL_API_KEY')
    })

    it('turns on hog request logging only for the debug log level', () => {
        const debug = testConfig({ logLevel: 'debug' })

        const debugEnv = buildHogEnv(debug, {})
        const infoEnv = buildHogEnv(testConfig(), {})

        expect(debugEnv.HOG_DEBUG).toBe('1')
        expect(infoEnv).not.toHaveProperty('HOG_DEBUG')
    })
})

describe('buildSourcemapCliArgs', () => {
    afterEach(() => {
        vi.unstubAllEnvs()
    })

    it('defaults to `error-tracking process` on stdin with --delete-after and text output', () => {
        const args = buildSourcemapCliArgs(testConfig(), { stdin: true })

        expect(args.slice(0, 5)).toEqual(['error-tracking', 'process', '-', '--kind', 'js'])
        expect(args).toContain('--delete-after')
        expect(args.slice(-2)).toEqual(['-o', 'text'])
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
