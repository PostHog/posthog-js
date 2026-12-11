import { fileURLToPath } from 'node:url'
import { configDefaults, defineConfig } from 'vitest/config'

process.env.TZ = 'America/Los_Angeles'
delete process.env.POSTHOG_AI_TRACE_SAMPLE_RATE

export default defineConfig({
  resolve: {
    alias: [{ find: /^@\/(.*)$/, replacement: `${fileURLToPath(new URL('./src', import.meta.url))}/$1` }],
  },
  test: {
    globals: true,
    setupFiles: ['../../tooling/vitest/setup-fake-timers.ts'],
    // `performance.now` is not in vitest's default `toFake` set, and span ageing
    // and durations read it, so a test that advances timers must move it too.
    fakeTimers: {
      toFake: [
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'setImmediate',
        'clearImmediate',
        'Date',
        'performance',
      ],
    },
    clearMocks: true,
    silent: true,
    pool: 'forks',
    // Real bundler runs are CPU-bound and time out when they share runners with the
    // whole monorepo's unit tests, so they run alone via vitest.bundlers.config.ts.
    exclude: [...configDefaults.exclude, 'src/__tests__/utils/**', 'src/__tests__/extensions/esbuild-bundle.spec.ts'],
    coverage: {
      enabled: true,
      provider: 'v8',
      reportsDirectory: 'coverage',
    },
  },
})
