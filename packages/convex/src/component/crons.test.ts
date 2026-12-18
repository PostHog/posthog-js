import { describe, expect, test, beforeEach, afterEach, vi, type MockInstance } from 'vitest'
import type { Crons } from 'convex/server'
import {
  DEFAULT_INTERVAL_SECONDS,
  envFlagIsTrue,
  readPollingIntervalSeconds,
  resetPollingIntervalWarnings,
} from './lib.js'

describe('cron registration', () => {
  let originalPak: string | undefined

  beforeEach(() => {
    originalPak = process.env.POSTHOG_PERSONAL_API_KEY
    vi.resetModules()
  })

  afterEach(() => {
    if (originalPak === undefined) {
      delete process.env.POSTHOG_PERSONAL_API_KEY
    } else {
      process.env.POSTHOG_PERSONAL_API_KEY = originalPak
    }
  })

  // The cron is only a supervisor for the self-rescheduling refresh loop — it registers
  // unconditionally and reads no env vars at module load (which would be empty at deploy-time
  // analysis anyway; see #3957). Parameterised over POSTHOG_PERSONAL_API_KEY to lock in that the
  // cron registers regardless of env, so no future load-time gate silently drops it (see #3683).
  test.each<[string, string | undefined]>([
    ['unset', undefined],
    ['set', 'phx_test'],
  ])('registers the refresh-loop supervisor cron when POSTHOG_PERSONAL_API_KEY is %s', async (_label, pak) => {
    if (pak === undefined) {
      delete process.env.POSTHOG_PERSONAL_API_KEY
    } else {
      process.env.POSTHOG_PERSONAL_API_KEY = pak
    }
    const mod = (await import('./crons.js')) as { default: Crons }
    expect(Object.keys(mod.default.crons)).toContain('Ensure PostHog flag refresh loop is running')
  })
})

describe('readPollingIntervalSeconds', () => {
  let warnSpy: MockInstance<Parameters<typeof console.warn>, ReturnType<typeof console.warn>>

  beforeEach(() => {
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    warnSpy.mockRestore()
    delete process.env.POSTHOG_FLAGS_POLLING_INTERVAL_SECONDS
    resetPollingIntervalWarnings()
  })

  test('returns the default when the env var is unset', () => {
    expect(readPollingIntervalSeconds()).toBe(DEFAULT_INTERVAL_SECONDS)
    expect(warnSpy).not.toHaveBeenCalled()
  })

  test('returns the default when the env var is empty or whitespace', () => {
    process.env.POSTHOG_FLAGS_POLLING_INTERVAL_SECONDS = '   '
    expect(readPollingIntervalSeconds()).toBe(DEFAULT_INTERVAL_SECONDS)
    expect(warnSpy).not.toHaveBeenCalled()
  })

  test('parses a positive integer', () => {
    process.env.POSTHOG_FLAGS_POLLING_INTERVAL_SECONDS = '300'
    expect(readPollingIntervalSeconds()).toBe(300)
    expect(warnSpy).not.toHaveBeenCalled()
  })

  test('trims whitespace before parsing', () => {
    process.env.POSTHOG_FLAGS_POLLING_INTERVAL_SECONDS = '  120  '
    expect(readPollingIntervalSeconds()).toBe(120)
    expect(warnSpy).not.toHaveBeenCalled()
  })

  test('warns and falls back for non-numeric input', () => {
    process.env.POSTHOG_FLAGS_POLLING_INTERVAL_SECONDS = 'abc'
    expect(readPollingIntervalSeconds()).toBe(DEFAULT_INTERVAL_SECONDS)
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('"abc"'))
  })

  test('defaults to 30 seconds', () => {
    expect(DEFAULT_INTERVAL_SECONDS).toBe(30)
  })

  test('returns null and warns that polling is disabled for zero', () => {
    process.env.POSTHOG_FLAGS_POLLING_INTERVAL_SECONDS = '0'
    expect(readPollingIntervalSeconds()).toBeNull()
    expect(warnSpy.mock.calls).toEqual([
      [
        '[PostHog] POSTHOG_FLAGS_POLLING_INTERVAL_SECONDS is 0, so automatic flag definition polling is disabled. Definitions refresh only when you call reloadFeatureFlags().',
      ],
    ])
  })

  test.each(['1', '4', '-30'])('raises %s to the 5 second minimum with a warning', (raw) => {
    process.env.POSTHOG_FLAGS_POLLING_INTERVAL_SECONDS = raw
    expect(readPollingIntervalSeconds()).toBe(5)
    expect(warnSpy.mock.calls).toEqual([
      [
        `[PostHog] POSTHOG_FLAGS_POLLING_INTERVAL_SECONDS ${raw}s is below the minimum, so it was raised to 5s. Set it to 0 to disable automatic polling.`,
      ],
    ])
  })

  test('logs each warning once, not on every read', () => {
    process.env.POSTHOG_FLAGS_POLLING_INTERVAL_SECONDS = '0'
    readPollingIntervalSeconds()
    readPollingIntervalSeconds()
    expect(warnSpy).toHaveBeenCalledTimes(1)
  })

  test('uses the 5 second minimum as given', () => {
    process.env.POSTHOG_FLAGS_POLLING_INTERVAL_SECONDS = '5'
    expect(readPollingIntervalSeconds()).toBe(5)
    expect(warnSpy).not.toHaveBeenCalled()
  })

  test('warns and falls back for fractional values', () => {
    process.env.POSTHOG_FLAGS_POLLING_INTERVAL_SECONDS = '60.5'
    expect(readPollingIntervalSeconds()).toBe(DEFAULT_INTERVAL_SECONDS)
    expect(warnSpy).toHaveBeenCalled()
  })
})

describe('envFlagIsTrue', () => {
  test.each(['1', 'true', 'TRUE', 'yes', 'on', '  On  '])('treats %j as true', (raw) => {
    expect(envFlagIsTrue(raw)).toBe(true)
  })

  test.each([undefined, '', '   ', 'false', '0', 'off', 'no', 'disabled', '2'])('treats %j as false', (raw) => {
    expect(envFlagIsTrue(raw)).toBe(false)
  })
})
