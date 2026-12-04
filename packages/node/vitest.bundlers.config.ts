import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globals: true,
    setupFiles: ['../../tooling/vitest/setup-fake-timers.ts'],
    include: ['src/__tests__/extensions/esbuild-bundle.spec.ts'],
    silent: true,
    pool: 'forks',
    fileParallelism: false,
  },
})
