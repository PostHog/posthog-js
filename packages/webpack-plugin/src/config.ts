import {
    PluginConfig as CorePluginConfig,
    ResolvedPluginConfig as CoreResolvedPluginConfig,
    resolveConfig as coreResolveConfig,
    ResolveConfigOptions,
} from '@posthog/plugin-utils'

export type PluginConfig = CorePluginConfig & {
    sourcemaps?: CorePluginConfig['sourcemaps'] & {
        /**
         * Fail the build when PostHog cannot process or upload the sourcemaps, for example because the
         * personal API key is invalid. Defaults to `true`; set it to `false` to log the error and continue the build.
         * Even with `false`, the build fails if sourcemaps that were not uploaded cannot be deleted, so they are not published.
         * Watch builds (`webpack --watch`, dev servers, `next dev`) always log the error and keep running.
         * In `@posthog/nextjs-config` this applies to both webpack and Turbopack builds.
         * A build that gives hog no credentials (no personal API key, no `hog auth login`, no CI trust policy that
         * covers the run) skips the upload and continues either way. That includes a CI run whose trust policy
         * stopped matching, which hog can't tell from a run the policy leaves out, such as a pull request.
         */
        failOnError?: boolean
    }
}

export type ResolvedPluginConfig = CoreResolvedPluginConfig & {
    sourcemaps: CoreResolvedPluginConfig['sourcemaps'] & { failOnError?: boolean }
}

/**
 * Resolve plugin config with webpack-specific defaults.
 * Defaults sourcemaps.enabled to `true`, matching the other PostHog bundler plugins.
 */
export function resolveConfig(options: PluginConfig, resolveOptions?: ResolveConfigOptions): ResolvedPluginConfig {
    const resolved = coreResolveConfig(options, resolveOptions)
    return {
        ...resolved,
        sourcemaps: { ...resolved.sourcemaps, failOnError: options.sourcemaps?.failOnError ?? true },
    }
}
