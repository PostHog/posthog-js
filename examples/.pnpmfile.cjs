/** @type {import('pnpm').Hooks} */
// Overrides posthog dependencies to local versions
module.exports = {
    hooks: {
        readPackage(pkg) {
            function rewriteLocalDeps(deps) {
                if (deps) {
                    for (const dep in deps) {
                        if (
                            ['posthog-react-native-plugin', 'posthog-react-native-session-replay'].includes(dep) ||
                            // hog's platform binaries are published from PostHog/posthog, not built here.
                            dep.startsWith('@posthog/hog-')
                        ) {
                            continue
                        }
                        if (dep.startsWith('posthog') || dep.startsWith('@posthog')) {
                            const tarballName = dep.replace('@', '').replace('/', '-')
                            deps[dep] = `file:../../target/${tarballName}.tgz`
                        }
                    }
                }
            }

            rewriteLocalDeps(pkg.dependencies)
            rewriteLocalDeps(pkg.devDependencies)
            rewriteLocalDeps(pkg.optionalDependencies)

            return pkg
        },
        updateConfig(config) {
            return Object.assign(config, {
                lockfile: false,
                packages: ['.'],
                preferFrozenLockfile: false,
                verifyDepsBeforeRun: true,
                minimumReleaseAge: 10080,
                minimumReleaseAgeExclude: ['node-forge@1.3.2', 'dompurify@3.3.2', 'hog', '@posthog/hog-*'],
                overrides: {
                    ...config.overrides,
                    // 1.20.2 was published manually and fails the trusted-publisher policy.
                    fastq: '1.20.1',
                },
                onlyBuiltDependencies: [],
            })
        },
    },
}
