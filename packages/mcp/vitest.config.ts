import { fileURLToPath } from 'node:url'
import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: [{ find: /^@\/(.*)$/, replacement: `${fileURLToPath(new URL('./src', import.meta.url))}/$1` }],
  },
  test: {
    globals: true,
    clearMocks: true,
    restoreMocks: true,
    silent: true,
    // Hang guards, not speed limits: CI runs every package's unit tests at once with coverage on, so a cold first test can be slow.
    testTimeout: 30_000,
    hookTimeout: 30_000,
    exclude: [...configDefaults.exclude, 'harness/**', 'src/__tests__/test-utils/**'],
    coverage: {
      enabled: true,
      provider: 'v8',
      reportsDirectory: 'coverage',
    },
  },
})
