import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PluginConfig, resolveConfig } from './config'

describe('resolveConfig', () => {
    it.each([
        {
            name: 'trims whitespace-sensitive config values',
            personalApiKey: '  phx_personal_key\n',
            host: '  https://eu.i.posthog.com/\t ',
            expectedPersonalApiKey: 'phx_personal_key',
            expectedHost: 'https://eu.i.posthog.com/',
        },
        {
            name: 'defaults a blank host after trimming whitespace',
            personalApiKey: 'phx_personal_key',
            host: ' \n\t ',
            expectedPersonalApiKey: 'phx_personal_key',
            expectedHost: 'https://us.i.posthog.com',
        },
    ])('{$name}', ({ personalApiKey, host, expectedPersonalApiKey, expectedHost }) => {
        const config = resolveConfig(
            {
                personalApiKey,
                projectId: 'project-id',
                host,
                cliBinaryPath: '/tmp/hog',
            },
            { defaultEnabled: false }
        )

        expect(config.personalApiKey).toBe(expectedPersonalApiKey)
        expect(config.host).toBe(expectedHost)
    })

    describe('releaseMode', () => {
        afterEach(() => {
            vi.unstubAllEnvs()
        })

        it.each([
            { name: 'defaults to event', option: undefined, hogEnv: '', expected: 'event' },
            { name: 'reads HOG_RELEASE_MODE', option: undefined, hogEnv: 'symbol-set', expected: 'symbol-set' },
            { name: 'prefers the explicit option', option: 'symbol-set', hogEnv: 'event', expected: 'symbol-set' },
        ])('$name', ({ option, hogEnv, expected }) => {
            vi.stubEnv('HOG_RELEASE_MODE', hogEnv)

            const config = resolveConfig({
                personalApiKey: 'phx_personal_key',
                projectId: 'project-id',
                cliBinaryPath: '/tmp/hog',
                sourcemaps: { releaseMode: option as 'symbol-set' | 'event' | undefined },
            })

            expect(config.sourcemaps.releaseMode).toBe(expected)
        })

        it("doesn't read HOG_RELEASE_MODE when sourcemaps are off", () => {
            vi.stubEnv('HOG_RELEASE_MODE', 'events')

            const config = resolveConfig({ cliBinaryPath: '/tmp/hog', sourcemaps: { enabled: false } })

            expect(config.sourcemaps.releaseMode).toBe('event')
        })

        it('rejects an unknown release mode instead of silently binding to a release', () => {
            vi.stubEnv('HOG_RELEASE_MODE', 'events')

            expect(() =>
                resolveConfig({
                    personalApiKey: 'phx_personal_key',
                    projectId: 'project-id',
                    cliBinaryPath: '/tmp/hog',
                })
            ).toThrow('sourcemaps.releaseMode must be one of symbol-set, event')
        })
    })

    it.each([
        { name: 'without a personalApiKey', personalApiKey: undefined },
        { name: 'with a blank personalApiKey', personalApiKey: '  \n\t ' },
    ])('enables sourcemaps $name, leaving hog to find credentials', ({ personalApiKey }) => {
        const config = resolveConfig({
            personalApiKey,
            projectId: 'project-id',
            cliBinaryPath: '/tmp/hog',
        })

        expect(config.sourcemaps.enabled).toBe(true)
        expect(config.personalApiKey).toBe('')
    })

    it.each([
        { name: 'envId', options: { envId: 'project-id' }, message: 'envId was removed. Rename it to projectId.' },
        {
            name: 'sourcemaps.project',
            options: { projectId: 'project-id', sourcemaps: { project: 'web' } },
            message: 'sourcemaps.project was removed. Rename it to sourcemaps.releaseName.',
        },
        {
            name: 'sourcemaps.version',
            options: { projectId: 'project-id', sourcemaps: { version: '1.0.0' } },
            message: 'sourcemaps.version was removed. Rename it to sourcemaps.releaseVersion.',
        },
    ])('rejects the removed $name option from a JavaScript config', ({ options, message }) => {
        expect(() => resolveConfig({ cliBinaryPath: '/tmp/hog', ...options } as PluginConfig)).toThrow(message)
    })

    describe('cliBinaryPath', () => {
        let directory: string

        // Prints `version` for --version, like each CLI does.
        function fakeCli(version: string): string {
            const file = path.join(directory, 'cli')
            fs.writeFileSync(file, `#!/bin/sh\necho "${version}"\n`)
            fs.chmodSync(file, 0o755)
            return file
        }

        beforeEach(() => {
            directory = fs.mkdtempSync(path.join(os.tmpdir(), 'posthog-plugin-utils-cli-'))
        })

        afterEach(() => {
            fs.rmSync(directory, { recursive: true, force: true })
            vi.restoreAllMocks()
        })

        it('fails the build when it points at posthog-cli', () => {
            const configured = fakeCli('posthog-cli 0.20.2')

            expect(() => resolveConfig({ projectId: 'project-id', cliBinaryPath: configured })).toThrow(
                `cliBinaryPath points at posthog-cli (${configured})`
            )
        })

        it('keeps a path to hog', () => {
            const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
            const configured = fakeCli('hog 1.2.0')

            const config = resolveConfig({ projectId: 'project-id', cliBinaryPath: configured })

            expect(config.cliBinaryPath).toBe(configured)
            expect(stderr).not.toHaveBeenCalled()
        })
    })
})
