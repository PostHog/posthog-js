import { defineConfig, devices } from '@playwright/test'

/**
 * Backward compatibility tests.
 *
 * These tests validate that newly built lazy-loaded extensions (web-vitals, surveys, etc.)
 * work correctly with the currently published NPM version of array.js (posthog core).
 *
 * This catches breaking changes where a new extension would fail when loaded by
 * users who have an older cached version of the core library.
 */
export default defineConfig({
    globalSetup: './playwright/global-setup-compat.ts',
    testDir: './playwright/mocked',
    fullyParallel: true,
    forbidOnly: !!process.env.CI,
    retries: process.env.CI ? 2 : 0,
    workers: process.env.CI ? 2 : undefined,
    reporter: 'html',
    use: {
        baseURL: 'http://localhost:2345',
        trace: 'on-first-retry',
    },
    projects: [
        {
            name: 'chromium-compat',
            // csp.spec.ts serves dist/ directly and does not test version skew.
            // logs-client.spec.ts needs a core that loads logs-client.js, which npm latest may not be yet.
            testIgnore: ['**/error-tracking/legacy-autocapture.spec.ts', '**/csp.spec.ts', '**/logs-client.spec.ts'],
            use: {
                ...devices['Desktop Chrome'],
                staticOverrides: {
                    'array.js': 'array.npm-latest.js',
                    'array.full.js': 'array.full.npm-latest.js',
                },
            },
        },
        {
            name: 'chromium-legacy-replay-fetch',
            // Pin an old core: testing only npm latest stops exercising version skew after release.
            testMatch: [
                '**/session-recording-fetch-real-uploads.spec.ts',
                '**/session-recording-fetch-capture-order.spec.ts',
                '**/session-recording-fetch-sync-config.spec.ts',
                '**/session-recording-fetch-rejection-stack.spec.ts',
                '**/session-recording-fetch-compat.spec.ts',
                '**/static-loader.spec.ts',
            ],
            use: {
                ...devices['Desktop Chrome'],
                staticOverrides: {
                    'array.js': 'array.npm-legacy-replay.js',
                    'array.full.js': 'array.full.npm-legacy-replay.js',
                },
            },
        },
        {
            name: 'chromium-legacy-replay-recorder',
            // The inverse boundary: a newly built core must still work with a cached old recorder.
            testMatch: [
                '**/session-recording-fetch-real-uploads.spec.ts',
                '**/session-recording-fetch-sync-config.spec.ts',
                '**/session-recording-held-epoch.spec.ts',
            ],
            use: {
                ...devices['Desktop Chrome'],
                staticOverrides: {
                    'lazy-recorder.js': 'lazy-recorder.npm-legacy.js',
                    'recorder.js': 'recorder.npm-legacy.js',
                },
            },
        },
        {
            name: 'chromium-legacy-logs-core',
            // A core that bundles the logs queue, with the current logs.js.
            testMatch: '**/logs-version-skew-smoke.spec.ts',
            use: {
                ...devices['Desktop Chrome'],
                staticOverrides: { 'array.js': 'array.npm-legacy-logs.js' },
            },
        },
        {
            name: 'chromium-legacy-logs-extension',
            // The current core, with a cached logs.js from before logs-client.js existed.
            testMatch: ['**/logs-client.spec.ts', '**/logs-version-skew-smoke.spec.ts'],
            use: {
                ...devices['Desktop Chrome'],
                staticOverrides: { 'logs.js': 'logs.npm-legacy.js' },
            },
        },
        {
            name: 'chromium-legacy-exception-autocapture',
            testMatch: '**/error-tracking/legacy-autocapture.spec.ts',
            use: {
                ...devices['Desktop Chrome'],
                staticOverrides: {
                    'array.js': 'array.npm-legacy-exception-autocapture.js',
                    'array.full.js': 'array.full.npm-legacy-exception-autocapture.js',
                },
            },
        },
    ],
    webServer: {
        command: 'pnpm run playwright-webserver',
        url: 'http://localhost:2345',
        reuseExistingServer: !process.env.CI,
    },
})
