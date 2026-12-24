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
            testIgnore: ['**/error-tracking/legacy-autocapture.spec.ts', '**/csp.spec.ts'],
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
            name: 'chromium-legacy-surveys-core',
            // A core that still bundles its own survey event receiver, with a newly built surveys.js.
            testMatch: ['**/surveys/event-trigger-reload.spec.ts', '**/surveys/event-property-filtering.spec.ts'],
            use: {
                ...devices['Desktop Chrome'],
                staticOverrides: {
                    'array.js': 'array.npm-legacy-surveys.js',
                    'array.full.js': 'array.full.npm-legacy-surveys.js',
                },
            },
        },
        {
            name: 'chromium-legacy-surveys-bundle',
            // The inverse boundary: a newly built core with a cached surveys.js that has no event receiver.
            testMatch: '**/surveys/version-skew.spec.ts',
            use: {
                ...devices['Desktop Chrome'],
                staticOverrides: {
                    'surveys.js': 'surveys.npm-legacy.js',
                },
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
