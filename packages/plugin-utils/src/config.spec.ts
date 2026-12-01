import { resolveConfig } from './config'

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
            { name: 'defaults to event', option: undefined, hogEnv: '', legacyEnv: '', expected: 'event' },
            {
                name: 'reads HOG_RELEASE_MODE',
                option: undefined,
                hogEnv: 'symbol-set',
                legacyEnv: '',
                expected: 'symbol-set',
            },
            {
                name: "falls back to posthog-cli's POSTHOG_RELEASE_MODE",
                option: undefined,
                hogEnv: '',
                legacyEnv: 'symbol-set',
                expected: 'symbol-set',
            },
            {
                name: 'prefers HOG_RELEASE_MODE over POSTHOG_RELEASE_MODE',
                option: undefined,
                hogEnv: 'event',
                legacyEnv: 'symbol-set',
                expected: 'event',
            },
            {
                name: 'prefers the explicit option',
                option: 'symbol-set',
                hogEnv: 'event',
                legacyEnv: '',
                expected: 'symbol-set',
            },
        ])('$name', ({ option, hogEnv, legacyEnv, expected }) => {
            vi.stubEnv('HOG_RELEASE_MODE', hogEnv)
            vi.stubEnv('POSTHOG_RELEASE_MODE', legacyEnv)

            const config = resolveConfig({
                personalApiKey: 'phx_personal_key',
                projectId: 'project-id',
                cliBinaryPath: '/tmp/hog',
                sourcemaps: { releaseMode: option as 'symbol-set' | 'event' | undefined },
            })

            expect(config.sourcemaps.releaseMode).toBe(expected)
        })

        it("doesn't warn about posthog-cli's POSTHOG_RELEASE_MODE when sourcemaps are off", async () => {
            // Another tool in the repository, such as a React Native build, may still run posthog-cli.
            vi.stubEnv('POSTHOG_RELEASE_MODE', 'symbol-set')
            const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
            // A fresh module, because the cases above already used up the once-per-process warning.
            vi.resetModules()
            const { resolveConfig: freshResolveConfig } = await import('./config')

            freshResolveConfig({ cliBinaryPath: '/tmp/hog', sourcemaps: { enabled: false } })

            expect(stderr).not.toHaveBeenCalled()
            stderr.mockRestore()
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
})
