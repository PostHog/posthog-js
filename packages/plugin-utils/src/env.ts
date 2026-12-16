import type { LogLevel } from './config'

// The host the plugins use when their config names none.
export const DEFAULT_PLUGIN_HOST = 'https://us.i.posthog.com'

// PostHog Cloud logins and CI OIDC tokens are for the app host, while the plugins default to the
// ingestion host the SDK sends events to. A personal API key works with either, so every Cloud build
// uses the app host, keyed or not.
const CLOUD_APP_HOSTS: Record<string, string> = {
    'us.i.posthog.com': 'https://us.posthog.com',
    'eu.i.posthog.com': 'https://eu.posthog.com',
}

export const MIGRATION_GUIDE = 'https://posthog.com/docs/cli/migrating'

// The CI providers whose OIDC token hog trades for a PostHog token, detected the way hog detects them.
const OIDC_CI_PROVIDERS: { name: string; detect: (env: NodeJS.ProcessEnv) => boolean }[] = [
    { name: 'Depot CI', detect: (env) => !!env.DEPOT_JOB_URL },
    { name: 'GitHub Actions', detect: (env) => env.GITHUB_ACTIONS === 'true' },
    { name: 'GitLab.com', detect: (env) => env.GITLAB_CI === 'true' && env.CI_SERVER_URL === 'https://gitlab.com' },
]

let suggestedOidc = false

/** Points a CI build that uploads with a personal API key at the job's OIDC token, once per process. */
function suggestOidc(hogEnv: NodeJS.ProcessEnv): void {
    if (suggestedOidc || !hogEnv.HOG_PERSONAL_API_KEY) {
        return
    }

    const provider = OIDC_CI_PROVIDERS.find(({ detect }) => detect(hogEnv))
    if (!provider) {
        return
    }

    suggestedOidc = true
    process.stderr.write(
        `[PostHog] This build runs in ${provider.name}, which can upload with the job's OIDC token instead of a personal API key. Run \`hog ci setup --scope error_tracking:write\` once in the repository, then remove the key. Migration guide: ${MIGRATION_GUIDE}\n`
    )
}

/**
 * Maps the host the plugin was given to the one hog should use: the app host for PostHog Cloud,
 * and any other host unchanged.
 */
function toHogHost(host: string): string {
    let hostname: string
    try {
        hostname = new URL(host).host
    } catch {
        return host
    }
    return Object.hasOwn(CLOUD_APP_HOSTS, hostname) ? CLOUD_APP_HOSTS[hostname] : host
}

// The values posthog-cli read as false (clap's BoolishValueParser), so a build that sets the old variable to off still uploads.
const LEGACY_DRY_RUN_FALSE_VALUES = new Set(['0', 'false', 'f', 'no', 'n', 'off'])

function legacyDryRunEnabled(value: string | undefined): boolean {
    const normalized = value?.trim().toLowerCase()
    return !!normalized && !LEGACY_DRY_RUN_FALSE_VALUES.has(normalized)
}

export interface HogEnvOptions {
    host: string
    projectId?: string
    personalApiKey?: string
    logLevel?: LogLevel
}

/**
 * Builds the environment hog runs in. Plugin settings override inherited values, except an
 * empty personal API key, which leaves hog to find credentials itself: the CI job's OIDC token
 * after `hog ci setup`, `HOG_PERSONAL_API_KEY`, or a `hog auth login` on the machine.
 */
export function buildHogEnv(options: HogEnvOptions, env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
    // hog ignores posthog-cli's dry run, so a build that still names only the old variable would upload
    // the source it meant to keep local. The other renamed variables only tune an upload.
    if (legacyDryRunEnabled(env.POSTHOG_CLI_DRY_RUN) && !env.HOG_DRY_RUN) {
        throw new Error(
            `[PostHog] POSTHOG_CLI_DRY_RUN is set, but the PostHog plugins now run hog, which reads HOG_DRY_RUN. Rename it to HOG_DRY_RUN to keep this build from uploading, or unset it. Migration guide: ${MIGRATION_GUIDE}`
        )
    }

    const hogEnv: NodeJS.ProcessEnv = { ...env }

    // hog prints JSON when stdout is a pipe or an agent runs the build, and HOG_RAW prints the whole result as JSON.
    // Text keeps build logs readable, and makes `release` print only the id the plugins read.
    hogEnv.HOG_OUTPUT = 'text'
    delete hogEnv.HOG_RAW

    // A host the config names wins. The default yields to an inherited HOG_HOST, so a key or login
    // for another region isn't sent to US Cloud.
    if (options.host === DEFAULT_PLUGIN_HOST && env.HOG_HOST) {
        hogEnv.HOG_HOST = env.HOG_HOST
    } else {
        hogEnv.HOG_HOST = toHogHost(options.host)
    }

    if (options.projectId) {
        hogEnv.HOG_PROJECT_ID = options.projectId
    }

    if (options.personalApiKey) {
        hogEnv.HOG_PERSONAL_API_KEY = options.personalApiKey
    }

    if (options.logLevel === 'debug') {
        hogEnv.HOG_DEBUG = '1'
    }

    suggestOidc(hogEnv)

    return hogEnv
}
