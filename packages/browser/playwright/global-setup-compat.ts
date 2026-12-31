import { execSync } from 'child_process'
import fs from 'fs'
import path from 'path'

const DIST_DIR = path.join(__dirname, '../dist')
const NPM_ARRAY_FILE = path.join(DIST_DIR, 'array.npm-latest.js')
const NPM_ARRAY_FULL_FILE = path.join(DIST_DIR, 'array.full.npm-latest.js')
const LEGACY_REPLAY_VERSION = '1.360.0'
// Published recorder from before the private synchronous-fetch init option was introduced.
const LEGACY_RECORDER_VERSION = '1.438.2'
// Published release from before the survey event receiver moved from the core into surveys.js.
const LEGACY_SURVEYS_VERSION = '1.467.4'
const LEGACY_EXCEPTION_AUTOCAPTURE_VERSION = '1.140.1'
const LEGACY_EXCEPTION_AUTOCAPTURE_ARRAY_FILE = path.join(DIST_DIR, 'array.npm-legacy-exception-autocapture.js')
const LEGACY_EXCEPTION_AUTOCAPTURE_ARRAY_FULL_FILE = path.join(
    DIST_DIR,
    'array.full.npm-legacy-exception-autocapture.js'
)

async function downloadFile(url: string, dest: string): Promise<void> {
    const response = await fetch(url, { redirect: 'follow' })
    if (!response.ok) {
        throw new Error(`Failed to fetch ${url}: ${response.status} ${response.statusText}`)
    }
    fs.writeFileSync(dest, await response.text())
}

async function downloadNpmVersion(): Promise<void> {
    const targetVersion = process.env.COMPAT_VERSION || 'latest'

    const registryUrl =
        targetVersion === 'latest'
            ? 'https://registry.npmjs.org/posthog-js/latest'
            : `https://registry.npmjs.org/posthog-js/${targetVersion}`
    const registryResponse = await fetch(registryUrl)
    if (!registryResponse.ok) {
        throw new Error(`Failed to fetch NPM registry: ${registryResponse.status}`)
    }
    const packageInfo = await registryResponse.json()
    const version = packageInfo.version
    process.env.COMPAT_VERSION = version

    // oxlint-disable-next-line no-console
    console.log(
        `Compat tests using posthog-js@${version}, replay core @${LEGACY_REPLAY_VERSION}, and exception core @${LEGACY_EXCEPTION_AUTOCAPTURE_VERSION} from NPM`
    )

    await Promise.all([
        downloadFile(
            `https://unpkg.com/posthog-js@${LEGACY_RECORDER_VERSION}/dist/lazy-recorder.js`,
            path.join(DIST_DIR, 'lazy-recorder.npm-legacy.js')
        ),
        downloadFile(
            `https://unpkg.com/posthog-js@${LEGACY_RECORDER_VERSION}/dist/recorder.js`,
            path.join(DIST_DIR, 'recorder.npm-legacy.js')
        ),
        downloadFile(
            `https://unpkg.com/posthog-js@${LEGACY_SURVEYS_VERSION}/dist/array.js`,
            path.join(DIST_DIR, 'array.npm-legacy-surveys.js')
        ),
        downloadFile(
            `https://unpkg.com/posthog-js@${LEGACY_SURVEYS_VERSION}/dist/array.full.js`,
            path.join(DIST_DIR, 'array.full.npm-legacy-surveys.js')
        ),
        downloadFile(
            `https://unpkg.com/posthog-js@${LEGACY_SURVEYS_VERSION}/dist/surveys.js`,
            path.join(DIST_DIR, 'surveys.npm-legacy.js')
        ),
        downloadFile(`https://unpkg.com/posthog-js@${version}/dist/array.js`, NPM_ARRAY_FILE),
        downloadFile(`https://unpkg.com/posthog-js@${version}/dist/array.full.js`, NPM_ARRAY_FULL_FILE),
        downloadFile(
            `https://unpkg.com/posthog-js@${LEGACY_REPLAY_VERSION}/dist/array.js`,
            path.join(DIST_DIR, 'array.npm-legacy-replay.js')
        ),
        downloadFile(
            `https://unpkg.com/posthog-js@${LEGACY_REPLAY_VERSION}/dist/array.full.js`,
            path.join(DIST_DIR, 'array.full.npm-legacy-replay.js')
        ),
        downloadFile(
            `https://unpkg.com/posthog-js@${LEGACY_EXCEPTION_AUTOCAPTURE_VERSION}/dist/array.js`,
            LEGACY_EXCEPTION_AUTOCAPTURE_ARRAY_FILE
        ),
        downloadFile(
            `https://unpkg.com/posthog-js@${LEGACY_EXCEPTION_AUTOCAPTURE_VERSION}/dist/array.full.js`,
            LEGACY_EXCEPTION_AUTOCAPTURE_ARRAY_FULL_FILE
        ),
    ])
}

async function globalSetup(): Promise<void> {
    if (!fs.existsSync(DIST_DIR)) {
        execSync('pnpm build', { stdio: 'inherit', cwd: path.join(__dirname, '..') })
    }

    await downloadNpmVersion()
}

export default globalSetup
