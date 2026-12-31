import { _resetDeprecationWarningsForTests } from '@/client'
import { PostHog } from '@/entrypoints/index.node'
import { FeatureFlagEvaluations } from '@/feature-flag-evaluations'
import { EventMessage, PostHogOptions } from '@/types'
import { apiImplementation, apiImplementationV4, waitForPromises } from './utils'
import { PostHogV2FlagsResponse } from '@posthog/core'

vi.spyOn(console, 'debug').mockImplementation()

const mockedFetch = vi.spyOn(globalThis, 'fetch').mockImplementation()

const posthogImmediateResolveOptions: PostHogOptions = {
  fetchRetryCount: 0,
  featureFlagsPollingInterval: 3_600_000,
}

const flagsResponseFixture = (): PostHogV2FlagsResponse => ({
  flags: {
    'variant-flag': {
      key: 'variant-flag',
      enabled: true,
      variant: 'variant-value',
      reason: {
        code: 'variant',
        condition_index: 2,
        description: 'Matched condition set 3',
      },
      metadata: {
        id: 2,
        version: 23,
        payload: '{"key": "value"}',
        description: 'description',
      },
    },
    'boolean-flag': {
      key: 'boolean-flag',
      enabled: true,
      variant: undefined,
      reason: {
        code: 'boolean',
        condition_index: 1,
        description: 'Matched condition set 1',
      },
      metadata: {
        id: 1,
        version: 12,
        payload: undefined,
        description: 'description',
      },
    },
    'disabled-flag': {
      key: 'disabled-flag',
      enabled: false,
      variant: undefined,
      reason: {
        code: 'boolean',
        condition_index: 1,
        description: 'Did not match any condition',
      },
      metadata: {
        id: 3,
        version: 2,
        payload: undefined,
        description: 'description',
      },
    },
  },
  errorsWhileComputingFlags: false,
  requestId: 'request-id-1',
  evaluatedAt: 1640995200000,
})

describe('evaluateFlags', () => {
  let posthog: PostHog
  let captures: any[] = []

  // Per-test setup helper. The vast majority of tests want the same defaults; tests with
  // custom options (`featureFlagsLogWarnings: false`, `personalApiKey: ...`) call this
  // explicitly with overrides so the deviation stands out.
  const setup = (overrides: Partial<PostHogOptions> = {}): PostHog => {
    posthog = new PostHog('TEST_API_KEY', {
      host: 'http://example.com',
      ...posthogImmediateResolveOptions,
      ...overrides,
    })
    captures = []
    posthog.on('capture', (message) => captures.push(message))
    return posthog
  }

  afterEach(async () => {
    await posthog.shutdown()
  })

  describe('remote evaluation', () => {
    beforeEach(() => {
      mockedFetch.mockImplementation(apiImplementationV4(flagsResponseFixture()))
      setup()
    })

    it('makes a single /flags call and returns a FeatureFlagEvaluations instance', async () => {
      const flags = await posthog.evaluateFlags('user-1')

      expect(flags).toBeInstanceOf(FeatureFlagEvaluations)
      expect(mockedFetch).toHaveBeenCalledTimes(1)
      const [url] = mockedFetch.mock.calls[0]
      expect(url).toMatch(/\/flags\/\?v=4(?:&|$)/)
    })

    it('treats a runtime null flagKeys value as evaluating all flags', async () => {
      const flags = await posthog.evaluateFlags('user-1', { flagKeys: null } as any)

      expect(flags.keys.sort()).toEqual(['boolean-flag', 'disabled-flag', 'variant-flag'])
      expect(mockedFetch).toHaveBeenCalledTimes(1)
      const [, init] = mockedFetch.mock.calls[0]
      const body = JSON.parse((init as any).body as string)
      expect(body.flag_keys_to_evaluate).toBeUndefined()
    })

    it('does not fire $feature_flag_called events for flags that are not accessed', async () => {
      await posthog.evaluateFlags('user-1')
      await waitForPromises()

      const flagCalled = captures.filter((m) => m.event === '$feature_flag_called')
      expect(flagCalled).toHaveLength(0)
    })

    it('isEnabled returns true/false and fires $feature_flag_called on first access', async () => {
      const flags = await posthog.evaluateFlags('user-1')

      expect(flags.isEnabled('boolean-flag')).toBe(true)
      expect(flags.isEnabled('disabled-flag')).toBe(false)
      expect(flags.isEnabled('variant-flag')).toBe(true)

      await waitForPromises()
      const flagCalled = captures.filter((m) => m.event === '$feature_flag_called')
      expect(flagCalled).toHaveLength(3)
      expect(flagCalled.map((m) => m.properties.$feature_flag).sort()).toEqual([
        'boolean-flag',
        'disabled-flag',
        'variant-flag',
      ])
    })

    it('isEnabled resolves a missing flag to the caller-supplied defaultValue', async () => {
      const flags = await posthog.evaluateFlags('user-1')

      expect(flags.isEnabled('missing-flag')).toBe(false)
      expect(flags.isEnabled('missing-flag', { defaultValue: false })).toBe(false)
      expect(flags.isEnabled('missing-flag', { defaultValue: true })).toBe(true)
    })

    it('isEnabled prefers a present flag value over defaultValue, including a falsy value', async () => {
      const flags = await posthog.evaluateFlags('user-1')

      expect(flags.isEnabled('disabled-flag', { defaultValue: true })).toBe(false)
      expect(flags.isEnabled('variant-flag', { defaultValue: false })).toBe(true)
    })

    it('getFlag returns variant/true/false/undefined and carries full metadata', async () => {
      const flags = await posthog.evaluateFlags('user-1')

      expect(flags.getFlag('variant-flag')).toBe('variant-value')
      expect(flags.getFlag('boolean-flag')).toBe(true)
      expect(flags.getFlag('disabled-flag')).toBe(false)
      expect(flags.getFlag('missing-flag')).toBeUndefined()

      await waitForPromises()
      const byKey = Object.fromEntries(
        captures
          .filter((m) => m.event === '$feature_flag_called')
          .map((m) => [m.properties.$feature_flag, m.properties])
      )
      expect(byKey['variant-flag']).toMatchObject({
        $feature_flag: 'variant-flag',
        $feature_flag_response: 'variant-value',
        $feature_flag_id: 2,
        $feature_flag_version: 23,
        $feature_flag_reason: 'Matched condition set 3',
        $feature_flag_request_id: 'request-id-1',
        locally_evaluated: false,
      })
      expect(byKey['missing-flag']).toMatchObject({
        $feature_flag: 'missing-flag',
        $feature_flag_response: undefined,
        $feature_flag_error: 'flag_missing',
        locally_evaluated: false,
      })
    })

    it('dedupes $feature_flag_called events across repeated access for the same distinctId+value', async () => {
      const flags = await posthog.evaluateFlags('user-1')
      flags.isEnabled('boolean-flag')
      flags.isEnabled('boolean-flag')
      flags.getFlag('boolean-flag')

      await waitForPromises()
      const flagCalled = captures.filter(
        (m) => m.event === '$feature_flag_called' && m.properties.$feature_flag === 'boolean-flag'
      )
      expect(flagCalled).toHaveLength(1)
    })

    it('fires separate $feature_flag_called events for the same flag+variant under different group contexts', async () => {
      const flags1 = await posthog.evaluateFlags('user-1', { groups: { company: 'org-a' } })
      flags1.isEnabled('boolean-flag')

      const flags2 = await posthog.evaluateFlags('user-1', { groups: { company: 'org-b' } })
      flags2.isEnabled('boolean-flag')

      // Same user, same flag, same variant but different group — both must fire.
      await waitForPromises()
      const flagCalled = captures.filter(
        (m) => m.event === '$feature_flag_called' && m.properties.$feature_flag === 'boolean-flag'
      )
      expect(flagCalled).toHaveLength(2)
      const groupsCaptured = flagCalled.map((m) => m.properties.$groups)
      expect(groupsCaptured).toEqual(expect.arrayContaining([{ company: 'org-a' }, { company: 'org-b' }]))
    })

    it('dedupes $feature_flag_called events across repeated access under the same group context', async () => {
      const flags = await posthog.evaluateFlags('user-1', { groups: { company: 'org-a' } })
      flags.isEnabled('boolean-flag')
      flags.isEnabled('boolean-flag')

      await waitForPromises()
      const flagCalled = captures.filter(
        (m) => m.event === '$feature_flag_called' && m.properties.$feature_flag === 'boolean-flag'
      )
      expect(flagCalled).toHaveLength(1)
    })

    it('dedupes $feature_flag_called events when the same groups are passed in different key order', async () => {
      const flags1 = await posthog.evaluateFlags('user-1', { groups: { company: 'org-a', team: 'red' } })
      flags1.isEnabled('boolean-flag')

      const flags2 = await posthog.evaluateFlags('user-1', { groups: { team: 'red', company: 'org-a' } })
      flags2.isEnabled('boolean-flag')

      await waitForPromises()
      const flagCalled = captures.filter(
        (m) => m.event === '$feature_flag_called' && m.properties.$feature_flag === 'boolean-flag'
      )
      expect(flagCalled).toHaveLength(1)
    })

    it('dedupes $feature_flag_called events when groups is undefined vs empty object', async () => {
      const flags1 = await posthog.evaluateFlags('user-1')
      flags1.isEnabled('boolean-flag')

      const flags2 = await posthog.evaluateFlags('user-1', { groups: {} })
      flags2.isEnabled('boolean-flag')

      // Both produce no group suffix — must dedupe to a single event.
      await waitForPromises()
      const flagCalled = captures.filter(
        (m) => m.event === '$feature_flag_called' && m.properties.$feature_flag === 'boolean-flag'
      )
      expect(flagCalled).toHaveLength(1)
    })

    it.each([false, 0, null, '', '"quoted"'])('preserves legacy snapshot payload %j silently', async (payload) => {
      mockedFetch.mockImplementation(
        apiImplementation({ decideFlags: { checkout: 'control' }, flagsPayloads: { checkout: payload } })
      )

      const flags = await posthog.evaluateFlags('user-1')
      expect(flags.getFlagPayload('checkout')).toEqual(payload)
      expect(flags.only(['checkout']).getFlagPayload('checkout')).toEqual(payload)
      expect(flags.getFlagPayload('missing')).toBeUndefined()
      expect(flags.onlyAccessed().keys).toEqual([])
      expect(flags.keys).toEqual(['checkout'])
      await waitForPromises()
      expect(captures.filter((m) => m.event === '$feature_flag_called')).toHaveLength(0)
      expect(mockedFetch).toHaveBeenCalledTimes(1)
    })

    it('getFlagPayload returns parsed payload without firing an event', async () => {
      const flags = await posthog.evaluateFlags('user-1')
      expect(flags.getFlagPayload('variant-flag')).toEqual({ key: 'value' })
      expect(flags.getFlagPayload('missing-flag')).toBeUndefined()
      expect(flags.onlyAccessed().keys).toEqual([])

      await waitForPromises()
      expect(captures.filter((m) => m.event === '$feature_flag_called')).toHaveLength(0)
      expect(mockedFetch.mock.calls.filter(([url]) => String(url).includes('/flags/'))).toHaveLength(1)
    })

    it('uses distinctId from context when not passed explicitly', async () => {
      const flags = await posthog.withContext({ distinctId: 'context-user' }, () => posthog.evaluateFlags())

      expect(flags).toBeInstanceOf(FeatureFlagEvaluations)
      expect(flags.keys.sort()).toEqual(['boolean-flag', 'disabled-flag', 'variant-flag'])
      expect(mockedFetch).toHaveBeenCalledTimes(1)
      expect(JSON.parse(mockedFetch.mock.calls[0][1]!.body as string).distinct_id).toBe('context-user')
    })

    it('forwards flagKeys to the /flags request to scope the evaluation', async () => {
      await posthog.evaluateFlags('user-1', { flagKeys: ['boolean-flag', 'variant-flag'] })

      expect(mockedFetch).toHaveBeenCalledTimes(1)
      const [, init] = mockedFetch.mock.calls[0]
      const body = JSON.parse((init as any).body as string)
      expect(body.flag_keys_to_evaluate).toEqual(['boolean-flag', 'variant-flag'])
    })

    it('returns an empty snapshot when no distinctId is available', async () => {
      const flags = await posthog.evaluateFlags()

      expect(flags.keys).toEqual([])
    })

    it('does not fire $feature_flag_called events from an empty-distinctId snapshot', async () => {
      const flags = await posthog.evaluateFlags()
      flags.isEnabled('any-flag')
      flags.getFlag('any-flag')

      await waitForPromises()
      expect(captures.filter((m) => m.event === '$feature_flag_called')).toHaveLength(0)
    })
  })

  describe('filtering helpers', () => {
    beforeEach(() => {
      mockedFetch.mockImplementation(apiImplementationV4(flagsResponseFixture()))
      setup()
    })

    it('onlyAccessed returns a snapshot with only accessed flags', async () => {
      const flags = await posthog.evaluateFlags('user-1')
      flags.isEnabled('boolean-flag')
      flags.getFlag('variant-flag')

      const accessed = flags.onlyAccessed()
      expect(accessed.keys.sort()).toEqual(['boolean-flag', 'variant-flag'])
    })

    it('onlyAccessed returns empty when no flags accessed', async () => {
      // The method honors its name: nothing accessed → empty snapshot, no fallback.
      const flags = await posthog.evaluateFlags('user-1')
      const accessed = flags.onlyAccessed()

      expect(accessed.keys).toEqual([])
    })

    it('featureFlagsLogWarnings=false silences filter warnings', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation()
      setup({ featureFlagsLogWarnings: false })

      const flags = await posthog.evaluateFlags('user-1')
      flags.onlyAccessed()
      flags.only(['does-not-exist'])

      expect(warnSpy).not.toHaveBeenCalledWith(expect.stringContaining('FeatureFlagEvaluations'))
      warnSpy.mockRestore()
    })

    it('only returns a filtered snapshot and warns about missing keys', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation()

      const flags = await posthog.evaluateFlags('user-1')
      const only = flags.only(['boolean-flag', 'does-not-exist'])

      expect(only.keys).toEqual(['boolean-flag'])
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('does-not-exist'))
      warnSpy.mockRestore()
    })

    it('filtered snapshots do not back-propagate access to the parent', async () => {
      const flags = await posthog.evaluateFlags('user-1')
      flags.isEnabled('boolean-flag')
      const filtered = flags.onlyAccessed()

      filtered.isEnabled('variant-flag')

      expect(flags.onlyAccessed().keys).toEqual(['boolean-flag'])
    })

    it('branching on a key excluded from a slice is a no-op (no flag_missing event)', async () => {
      // Filtered snapshots are intended for `capture()`. Calling `isEnabled()` on a slice
      // for a key that was filtered out should not fire `$feature_flag_called` with
      // `$feature_flag_error: flag_missing` — the flag wasn't missing, just sliced away.
      const flags = await posthog.evaluateFlags('user-1')
      const filtered = flags.only(['boolean-flag'])

      expect(filtered.isEnabled('variant-flag')).toBe(false)

      await waitForPromises()
      const flagMissing = captures.filter(
        (m) =>
          m.event === '$feature_flag_called' &&
          m.properties.$feature_flag === 'variant-flag' &&
          m.properties.$feature_flag_error === 'flag_missing'
      )
      expect(flagMissing).toHaveLength(0)
    })
  })

  describe('$feature_flag_called settings for snapshot reads', () => {
    const flagCalledKeys = (): string[] =>
      captures.filter((m) => m.event === '$feature_flag_called').map((m) => m.properties.$feature_flag)

    beforeEach(() => {
      mockedFetch.mockImplementation(apiImplementationV4(flagsResponseFixture()))
    })

    it.each<[boolean | undefined, boolean | undefined, boolean]>([
      [undefined, undefined, true],
      [true, undefined, true],
      [false, undefined, false],
      [undefined, true, true],
      [false, true, true],
      [undefined, false, false],
      [true, false, false],
    ])(
      'with client option %s and read option %s, isEnabled() and getFlag() send events: %s',
      async (clientOption, readOption, sendsEvents) => {
        setup(clientOption === undefined ? {} : { sendFeatureFlagEvent: clientOption })
        const readOptions = readOption === undefined ? undefined : { sendFeatureFlagEvents: readOption }
        const flags = await posthog.evaluateFlags('user-1')

        // Read the payload before any value read so dedupe can't hide an event from it.
        expect(flags.getFlagPayload('variant-flag')).toEqual({ key: 'value' })
        await waitForPromises()
        expect(flagCalledKeys()).toEqual([])

        expect(flags.isEnabled('boolean-flag', readOptions)).toBe(true)
        expect(flags.getFlag('variant-flag', readOptions)).toBe('variant-value')

        await waitForPromises()
        expect(flagCalledKeys().sort()).toEqual(sendsEvents ? ['boolean-flag', 'variant-flag'] : [])
      }
    )

    it.each<[string, (flags: FeatureFlagEvaluations) => unknown]>([
      ['the snapshot', (flags) => flags.getFlag('variant-flag', { sendFeatureFlagEvents: true })],
      ['getFeatureFlag()', () => posthog.getFeatureFlag('variant-flag', 'user-1', { sendFeatureFlagEvents: true })],
    ])(
      'leaves the dedupe cache untouched on suppressed reads, so a later opted-in read through %s sends one event',
      async (_, optedInRead) => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation()
        try {
          setup({ sendFeatureFlagEvent: false })
          const flags = await posthog.evaluateFlags('user-1')
          flags.getFlag('variant-flag')
          flags.isEnabled('variant-flag', { sendFeatureFlagEvents: false })
          await waitForPromises()
          expect(flagCalledKeys()).toEqual([])

          await optedInRead(flags)
          await optedInRead(flags)

          await waitForPromises()
          expect(flagCalledKeys()).toEqual(['variant-flag'])
        } finally {
          warnSpy.mockRestore()
        }
      }
    )

    it.each<[string, Partial<PostHogOptions>, { sendFeatureFlagEvents: boolean } | undefined]>([
      ['the client option', { sendFeatureFlagEvent: false }, undefined],
      ['the read option', {}, { sendFeatureFlagEvents: false }],
    ])('still marks reads silenced by %s as accessed for onlyAccessed()', async (_, clientOptions, readOptions) => {
      setup(clientOptions)
      const flags = await posthog.evaluateFlags('user-1')
      flags.isEnabled('boolean-flag', readOptions)
      flags.getFlag('variant-flag', readOptions)

      const accessed = flags.onlyAccessed()
      expect(accessed.keys.sort()).toEqual(['boolean-flag', 'variant-flag'])

      posthog.capture({ distinctId: 'user-1', event: 'page_viewed', flags: accessed })
      await waitForPromises()

      const pageViewed = captures.find((m) => m.event === 'page_viewed')
      expect(pageViewed.properties).toMatchObject({
        '$feature/boolean-flag': true,
        '$feature/variant-flag': 'variant-value',
        $active_feature_flags: ['boolean-flag', 'variant-flag'],
      })
      expect(flagCalledKeys()).toEqual([])
    })

    it.each<[string, Partial<PostHogOptions>, { sendFeatureFlagEvents: boolean } | undefined]>([
      ['the client option', { sendFeatureFlagEvent: false }, undefined],
      ['the read option', {}, { sendFeatureFlagEvents: false }],
    ])('sends no flag_missing event for a missing key silenced by %s', async (_, clientOptions, readOptions) => {
      setup(clientOptions)
      const flags = await posthog.evaluateFlags('user-1')

      expect(flags.isEnabled('missing-flag', readOptions)).toBe(false)
      expect(flags.getFlag('missing-flag', readOptions)).toBeUndefined()
      await waitForPromises()
      expect(flagCalledKeys()).toEqual([])

      flags.getFlag('missing-flag', { sendFeatureFlagEvents: true })
      await waitForPromises()
      const flagCalled = captures.filter((m) => m.event === '$feature_flag_called')
      expect(flagCalled).toHaveLength(1)
      expect(flagCalled[0].properties).toMatchObject({
        $feature_flag: 'missing-flag',
        $feature_flag_error: 'flag_missing',
      })
    })

    describe.each<[string, (flags: FeatureFlagEvaluations) => FeatureFlagEvaluations]>([
      ['only()', (flags) => flags.only(['boolean-flag'])],
      [
        'onlyAccessed()',
        (flags) => {
          flags.isEnabled('boolean-flag', { sendFeatureFlagEvents: false })
          return flags.onlyAccessed()
        },
      ],
    ])('on a snapshot returned by %s', (_, slice) => {
      it('a read option of true overrides a client option of false', async () => {
        setup({ sendFeatureFlagEvent: false })
        const sliced = slice(await posthog.evaluateFlags('user-1'))

        expect(sliced.isEnabled('boolean-flag')).toBe(true)
        await waitForPromises()
        expect(flagCalledKeys()).toEqual([])

        expect(sliced.getFlag('boolean-flag', { sendFeatureFlagEvents: true })).toBe(true)
        await waitForPromises()
        expect(flagCalledKeys()).toEqual(['boolean-flag'])
      })

      it('a read option of false silences a default-on client', async () => {
        setup()
        const sliced = slice(await posthog.evaluateFlags('user-1'))

        expect(sliced.isEnabled('boolean-flag', { sendFeatureFlagEvents: false })).toBe(true)
        expect(sliced.getFlag('boolean-flag', { sendFeatureFlagEvents: false })).toBe(true)
        await waitForPromises()
        expect(flagCalledKeys()).toEqual([])
      })
    })
  })

  describe('capture integration', () => {
    beforeEach(() => {
      mockedFetch.mockImplementation(apiImplementationV4(flagsResponseFixture()))
      setup()
    })

    it('capture({ flags }) attaches $feature/* and $active_feature_flags from the snapshot', async () => {
      const flags = await posthog.evaluateFlags('user-1')
      posthog.capture({ distinctId: 'user-1', event: 'page_viewed', flags })
      await waitForPromises()

      const pageViewed = captures.find((m) => m.event === 'page_viewed')
      expect(pageViewed).toBeDefined()
      expect(pageViewed.properties).toMatchObject({
        '$feature/variant-flag': 'variant-value',
        '$feature/boolean-flag': true,
        '$feature/disabled-flag': false,
        $active_feature_flags: ['boolean-flag', 'variant-flag'],
      })
    })

    it('capture({ flags: flags.onlyAccessed() }) only attaches accessed flags', async () => {
      const flags = await posthog.evaluateFlags('user-1')
      flags.isEnabled('boolean-flag')
      posthog.capture({ distinctId: 'user-1', event: 'page_viewed', flags: flags.onlyAccessed() })
      await waitForPromises()

      const pageViewed = captures.find((m) => m.event === 'page_viewed')
      expect(pageViewed.properties).toMatchObject({
        '$feature/boolean-flag': true,
        $active_feature_flags: ['boolean-flag'],
      })
      expect(pageViewed.properties['$feature/variant-flag']).toBeUndefined()
      expect(pageViewed.properties['$feature/disabled-flag']).toBeUndefined()
    })

    it('does not trigger an additional /flags request on capture', async () => {
      const flags = await posthog.evaluateFlags('user-1')
      const callsAfterEvaluate = mockedFetch.mock.calls.length

      posthog.capture({ distinctId: 'user-1', event: 'page_viewed', flags })
      await posthog.flush()

      const flagCallsAfterCapture = mockedFetch.mock.calls.filter((c) =>
        (c[0] as string).includes('/flags/?v=4')
      ).length
      const flagCallsBeforeCapture = mockedFetch.mock.calls
        .slice(0, callsAfterEvaluate)
        .filter((c) => (c[0] as string).includes('/flags/?v=4')).length
      expect(flagCallsAfterCapture).toEqual(flagCallsBeforeCapture)
    })

    it('flags option takes precedence over sendFeatureFlags and warns when both passed', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation()
      const flags = await posthog.evaluateFlags('user-1')
      const callsBefore = mockedFetch.mock.calls.filter((c) => (c[0] as string).includes('/flags/?v=4')).length

      posthog.capture({
        distinctId: 'user-1',
        event: 'page_viewed',
        flags: flags.only(['boolean-flag']),
        sendFeatureFlags: true,
      })
      await posthog.flush()

      const callsAfter = mockedFetch.mock.calls.filter((c) => (c[0] as string).includes('/flags/?v=4')).length
      expect(callsAfter).toEqual(callsBefore)

      const pageViewed = captures.find((m) => m.event === 'page_viewed')
      expect(pageViewed.properties).toMatchObject({
        '$feature/boolean-flag': true,
        $active_feature_flags: ['boolean-flag'],
      })
      expect(pageViewed.properties['$feature/variant-flag']).toBeUndefined()
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('Both `flags` and `sendFeatureFlags` were passed to capture()')
      )
      warnSpy.mockRestore()
    })

    it('captureException forwards flags through to the $exception event', async () => {
      const flags = await posthog.evaluateFlags('user-1')
      flags.isEnabled('boolean-flag')

      posthog.captureException(new Error('boom'), { distinctId: 'user-1', flags: flags.onlyAccessed() })

      await posthog.flush()

      const exception = captures.find((m) => m.event === '$exception')
      expect(exception).toBeDefined()
      expect(exception.properties).toMatchObject({
        '$feature/boolean-flag': true,
        $active_feature_flags: ['boolean-flag'],
      })
      expect(exception.properties['$feature/variant-flag']).toBeUndefined()
    })

    it('captureExceptionImmediate forwards the flags snapshot to captureImmediate', async () => {
      // captureStatelessImmediate doesn't fire the EventEmitter 'capture' event (it sends
      // directly), so we verify forwarding by spying on captureImmediate itself.
      const flags = await posthog.evaluateFlags('user-1')
      const filtered = flags.only(['boolean-flag'])
      const spy = vi.spyOn(posthog, 'captureImmediate').mockResolvedValue(undefined)

      await posthog.captureExceptionImmediate(new Error('boom'), { distinctId: 'user-1', flags: filtered })
      await waitForPromises()

      expect(spy).toHaveBeenCalledTimes(1)
      const arg = spy.mock.calls[0][0] as EventMessage
      expect(arg.flags).toBe(filtered)
      expect(arg.event).toBe('$exception')

      spy.mockRestore()
    })
  })

  describe('error granularity', () => {
    beforeEach(() => {
      setup()
    })

    it('combines response-level errors_while_computing with per-flag flag_missing', async () => {
      const response = flagsResponseFixture()
      response.errorsWhileComputingFlags = true
      mockedFetch.mockImplementation(apiImplementationV4(response))

      const flags = await posthog.evaluateFlags('user-1')
      flags.isEnabled('boolean-flag') // known flag — only response-level error
      flags.isEnabled('missing-flag') // missing — both errors combined

      await waitForPromises()
      const byKey = Object.fromEntries(
        captures
          .filter((m) => m.event === '$feature_flag_called')
          .map((m) => [m.properties.$feature_flag, m.properties])
      )
      expect(byKey['boolean-flag'].$feature_flag_error).toEqual('errors_while_computing_flags')
      expect(byKey['missing-flag'].$feature_flag_error).toEqual('errors_while_computing_flags,flag_missing')
    })

    it('attaches $feature_flag_has_experiment from the response metadata, omitting it when absent', async () => {
      const response = flagsResponseFixture()
      response.flags['variant-flag'].metadata!.has_experiment = true
      response.flags['boolean-flag'].metadata!.has_experiment = false
      // disabled-flag's metadata omits has_experiment (older servers)
      mockedFetch.mockImplementation(apiImplementationV4(response))

      const flags = await posthog.evaluateFlags('user-1')
      flags.isEnabled('variant-flag')
      flags.isEnabled('boolean-flag')
      flags.isEnabled('disabled-flag')

      await waitForPromises()
      const byKey = Object.fromEntries(
        captures
          .filter((m) => m.event === '$feature_flag_called')
          .map((m) => [m.properties.$feature_flag, m.properties])
      )
      expect(byKey['variant-flag'].$feature_flag_has_experiment).toBe(true)
      expect(byKey['boolean-flag'].$feature_flag_has_experiment).toBe(false)
      expect(byKey['disabled-flag']).not.toHaveProperty('$feature_flag_has_experiment')
    })

    it('sends minimal $feature_flag_called events when gated, except for experiment-linked flags', async () => {
      const response = flagsResponseFixture()
      response.minimalFlagCalledEvents = true
      response.flags['boolean-flag'].metadata!.has_experiment = false
      response.flags['variant-flag'].metadata!.has_experiment = true
      mockedFetch.mockImplementation(apiImplementationV4(response))
      posthog.register({ super_prop: 'super_value' })

      const flags = await posthog.evaluateFlags('user-1')
      flags.isEnabled('boolean-flag')
      flags.isEnabled('variant-flag')

      await waitForPromises()
      const byKey = Object.fromEntries(
        captures
          .filter((m) => m.event === '$feature_flag_called')
          .map((m) => [m.properties.$feature_flag, m.properties])
      )
      // Gated + no experiment: strict allowlist
      expect(Object.keys(byKey['boolean-flag']).sort()).toEqual(
        [
          '$feature_flag',
          '$feature_flag_response',
          '$feature_flag_has_experiment',
          '$feature_flag_id',
          '$feature_flag_version',
          '$feature_flag_reason',
          '$feature_flag_request_id',
          '$feature_flag_evaluated_at',
          'locally_evaluated',
          '$is_server',
          '$geoip_disable',
          '$lib',
          '$lib_version',
        ].sort()
      )
      expect(byKey['boolean-flag'].$is_server).toBe(true)
      // Gated + experiment: full envelope
      expect(byKey['variant-flag']).toMatchObject({
        super_prop: 'super_value',
        '$feature/variant-flag': 'variant-value',
        $feature_flag_has_experiment: true,
      })
    })

    it('reports quota_limited from response.quotaLimited', async () => {
      const response = flagsResponseFixture()
      ;(response as any).quotaLimited = ['feature_flags']
      mockedFetch.mockImplementation(apiImplementationV4(response))

      const flags = await posthog.evaluateFlags('user-1')
      flags.isEnabled('boolean-flag')

      await waitForPromises()
      const flagCalled = captures.find((m) => m.event === '$feature_flag_called')
      // Quota-limited responses strip flag data; the access becomes a missing-flag lookup
      // against the empty snapshot, so the combined error string surfaces both.
      expect(flagCalled.properties.$feature_flag_error).toEqual('quota_limited,flag_missing')
    })
  })

  describe('deprecation warnings', () => {
    beforeEach(() => {
      _resetDeprecationWarningsForTests()
      mockedFetch.mockImplementation(apiImplementationV4(flagsResponseFixture()))
      setup()
    })

    it('getFeatureFlag emits a deprecation warning pointing at evaluateFlags', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation()

      await posthog.getFeatureFlag('boolean-flag', 'user-1')

      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('`getFeatureFlag` is deprecated'))
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('evaluateFlags'))
      warnSpy.mockRestore()
    })

    it('isFeatureEnabled emits exactly one deprecation warning per call (no cascade)', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation()

      await posthog.isFeatureEnabled('boolean-flag', 'user-1')

      const deprecation = warnSpy.mock.calls.filter(
        (call) => typeof call[0] === 'string' && /is deprecated/.test(call[0])
      )
      expect(deprecation).toHaveLength(1)
      expect(deprecation[0][0]).toEqual(expect.stringContaining('`isFeatureEnabled` is deprecated'))
      warnSpy.mockRestore()
    })

    it('getFeatureFlagPayload emits a deprecation warning', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation()

      await posthog.getFeatureFlagPayload('variant-flag', 'user-1')

      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('`getFeatureFlagPayload` is deprecated'))
      warnSpy.mockRestore()
    })

    it('capture(sendFeatureFlags: true) emits a deprecation warning', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation()

      posthog.capture({ distinctId: 'user-1', event: 'page_viewed', sendFeatureFlags: true })
      await posthog.flush()

      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('`sendFeatureFlags` is deprecated'))
      warnSpy.mockRestore()
    })

    it('dedupes deprecation warnings across repeated calls', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation()

      await posthog.getFeatureFlag('boolean-flag', 'user-1')
      await posthog.getFeatureFlag('variant-flag', 'user-2')
      await posthog.getFeatureFlag('disabled-flag', 'user-3')

      const deprecation = warnSpy.mock.calls.filter(
        (call) => typeof call[0] === 'string' && /`getFeatureFlag` is deprecated/.test(call[0])
      )
      expect(deprecation).toHaveLength(1)
      warnSpy.mockRestore()
    })
  })

  describe('local evaluation', () => {
    const localFlagsFixture = () => ({
      flags: [
        {
          id: 42,
          name: 'Always on',
          key: 'local-flag',
          active: true,
          filters: {
            groups: [{ variant: null, properties: [], rollout_percentage: 100 }],
          },
        },
      ],
    })

    beforeEach(() => {
      mockedFetch.mockImplementation(apiImplementation({ localFlags: localFlagsFixture() }))
      setup({ personalApiKey: 'TEST_PERSONAL_API_KEY' })
    })

    it('evaluates flags locally and tags events with locally_evaluated=true', async () => {
      const flags = await posthog.evaluateFlags('user-1')
      expect(flags.isEnabled('local-flag')).toBe(true)

      await waitForPromises()
      const flagCalled = captures.find((m) => m.event === '$feature_flag_called')
      expect(flagCalled).toBeDefined()
      expect(flagCalled.properties).toMatchObject({
        $feature_flag: 'local-flag',
        $feature_flag_id: 42,
        $feature_flag_reason: 'Evaluated locally',
        locally_evaluated: true,
      })

      // No remote /flags request since local evaluation covered it.
      const remoteFlagCalls = mockedFetch.mock.calls.filter((c) => (c[0] as string).includes('/flags/?v=4'))
      expect(remoteFlagCalls).toHaveLength(0)
    })

    describe('the flag version on events', () => {
      const load = async (version: number | null): Promise<void> => {
        const variants = [{ key: 'blue', rollout_percentage: 100 }]
        const filters = { groups: [{ properties: [], rollout_percentage: 100 }], multivariate: { variants } }
        const definition = { id: 42, name: '', key: 'local-flag', active: true, version, filters }
        mockedFetch.mockImplementation(apiImplementation({ localFlags: { flags: [definition] } }))
        await posthog.reloadFeatureFlags()
      }
      const calledProperties = async (): Promise<Record<string, unknown>> => {
        await waitForPromises()
        return captures.find((m) => m.event === '$feature_flag_called').properties
      }
      const READS: [string, () => Promise<unknown>][] = [
        ['getFeatureFlag', () => posthog.getFeatureFlag('local-flag', 'user-1')],
        ['evaluateFlags', async () => (await posthog.evaluateFlags('user-1')).getFlag('local-flag')],
      ]

      // Waits for the load the constructor started.
      beforeEach(() => posthog.reloadFeatureFlags())

      it.each(READS)('is the version of the definition that gave the value (%s)', async (_name, read) => {
        await load(7)
        // An edited definition loads while the flag is being evaluated.
        const subtle = globalThis.crypto.subtle
        const digest = subtle.digest.bind(subtle)
        const digestSpy = vi.spyOn(subtle, 'digest').mockImplementationOnce(async (...args) => {
          await load(8)
          return digest(...args)
        })

        expect(await read()).toBe('blue')
        expect(digestSpy).toHaveBeenCalled()
        digestSpy.mockRestore()
        expect(await calledProperties()).toMatchObject({
          $feature_flag_id: 42,
          $feature_flag_version: 7,
          locally_evaluated: true,
        })
      })

      it.each(READS)('is left out when the definition has none (%s)', async (_name, read) => {
        await load(null)

        expect(await read()).toBe('blue')
        const properties = await calledProperties()
        expect(properties.$feature_flag_id).toBe(42)
        expect(properties.$feature_flag_version).toBeUndefined()
      })
    })

    it('returns an empty snapshot without property setup or local/remote work for an empty key list', async () => {
      await posthog.reloadFeatureFlags()
      const poller = (posthog as any).featureFlagsPoller
      const propertySetupSpy = vi.spyOn(posthog as any, 'addLocalPersonAndGroupProperties')
      const contextSetupSpy = vi.spyOn(posthog as any, 'createFeatureFlagEvaluationContext')
      const localEvaluationSpy = vi.spyOn(poller, 'getAllFlagsAndPayloads')
      const definitionsLoadSpy = vi.spyOn(poller, 'loadFeatureFlags')
      const definitionsReadSpy = vi.spyOn(poller, 'getFlagDefinitionsLoadedAt')
      mockedFetch.mockClear()

      const flags = await posthog.evaluateFlags('user-1', { flagKeys: [] })

      expect(flags).toBeInstanceOf(FeatureFlagEvaluations)
      expect(flags.keys).toEqual([])
      expect(propertySetupSpy).not.toHaveBeenCalled()
      expect(contextSetupSpy).not.toHaveBeenCalled()
      expect(localEvaluationSpy).not.toHaveBeenCalled()
      expect(definitionsLoadSpy).not.toHaveBeenCalled()
      expect(definitionsReadSpy).not.toHaveBeenCalled()
      const remoteFlagCalls = mockedFetch.mock.calls.filter((call) => String(call[0]).includes('/flags/?v=4'))
      expect(remoteFlagCalls).toHaveLength(0)
    })

    it('falls back once when a requested flag is missing from local definitions', async () => {
      await posthog.shutdown()
      mockedFetch.mockClear()

      const remoteResponse = flagsResponseFixture()
      remoteResponse.flags = {
        ...remoteResponse.flags,
        'local-flag': {
          ...remoteResponse.flags['disabled-flag'],
          key: 'local-flag',
        },
        'remote-only': {
          ...remoteResponse.flags['boolean-flag'],
          key: 'remote-only',
        },
      }
      const localApi = apiImplementation({ localFlags: localFlagsFixture() })
      const remoteApi = apiImplementationV4(remoteResponse)
      mockedFetch.mockImplementation((url) =>
        String(url).includes('flags/definitions') ? localApi(url) : remoteApi(url)
      )
      setup({ personalApiKey: 'TEST_PERSONAL_API_KEY' })

      const flags = await posthog.evaluateFlags('user-1', {
        flagKeys: ['local-flag', 'remote-only'],
      })

      expect(flags.keys.sort()).toEqual(['local-flag', 'remote-only'])
      expect(flags.getFlag('local-flag')).toBe(true)
      expect(flags.getFlag('remote-only')).toBe(true)

      const remoteFlagCalls = mockedFetch.mock.calls.filter((call) => String(call[0]).includes('/flags/?v=4'))
      expect(remoteFlagCalls).toHaveLength(1)
      const [, init] = remoteFlagCalls[0]
      expect(JSON.parse((init as any).body as string).flag_keys_to_evaluate).toEqual(['local-flag', 'remote-only'])
    })

    it('falls back once per evaluation when the requested key is also missing remotely', async () => {
      await posthog.shutdown()
      mockedFetch.mockClear()

      const remoteResponse = flagsResponseFixture()
      remoteResponse.flags = {}
      const localApi = apiImplementation({ localFlags: localFlagsFixture() })
      const remoteApi = apiImplementationV4(remoteResponse)
      mockedFetch.mockImplementation((url) =>
        String(url).includes('flags/definitions') ? localApi(url) : remoteApi(url)
      )
      setup({ personalApiKey: 'TEST_PERSONAL_API_KEY' })

      for (let i = 0; i < 2; i++) {
        const flags = await posthog.evaluateFlags('user-1', {
          flagKeys: ['local-flag', 'typo-flag'],
        })

        expect(flags.keys).toEqual(['local-flag'])
        expect(flags.getFlag('local-flag')).toBe(true)
        expect(flags.getFlag('typo-flag')).toBeUndefined()
      }

      // Node does not cache evaluateFlags() responses across calls. Each call still makes at most
      // one scoped fallback and keeps the local value when the server cannot resolve the typo.
      const remoteFlagCalls = mockedFetch.mock.calls.filter((call) => String(call[0]).includes('/flags/?v=4'))
      expect(remoteFlagCalls).toHaveLength(2)
      for (const [, init] of remoteFlagCalls) {
        expect(JSON.parse((init as any).body as string).flag_keys_to_evaluate).toEqual(['local-flag', 'typo-flag'])
      }
    })

    it('does not fall back for a missing requested flag in local-only mode', async () => {
      const flags = await posthog.evaluateFlags('user-1', {
        flagKeys: ['local-flag', 'remote-only'],
        onlyEvaluateLocally: true,
      })

      expect(flags.keys).toEqual(['local-flag'])
      expect(flags.getFlag('local-flag')).toBe(true)
      expect(flags.getFlag('remote-only')).toBeUndefined()
      const remoteFlagCalls = mockedFetch.mock.calls.filter((call) => String(call[0]).includes('/flags/?v=4'))
      expect(remoteFlagCalls).toHaveLength(0)
    })

    it('keeps falsy JSON payloads (0, false, "") for locally evaluated flags', async () => {
      const flagWithPayload = (id: number, key: string, payload: string) => ({
        id,
        name: key,
        key,
        active: true,
        filters: {
          groups: [{ variant: null, properties: [], rollout_percentage: 100 }],
          payloads: { true: payload },
        },
      })
      mockedFetch.mockImplementation(
        apiImplementation({
          localFlags: {
            flags: [
              flagWithPayload(1, 'zero-payload', '0'),
              flagWithPayload(2, 'false-payload', 'false'),
              flagWithPayload(3, 'empty-string-payload', '""'),
            ],
          },
        })
      )
      setup({ personalApiKey: 'TEST_PERSONAL_API_KEY' })

      const flags = await posthog.evaluateFlags('user-1', { onlyEvaluateLocally: true })

      expect(flags.getFlagPayload('zero-payload')).toBe(0)
      expect(flags.getFlagPayload('false-payload')).toBe(false)
      expect(flags.getFlagPayload('empty-string-payload')).toBe('')
    })

    it('attaches $feature_flag_definitions_loaded_at on locally-evaluated $feature_flag_called events', async () => {
      const flags = await posthog.evaluateFlags('user-1')
      flags.isEnabled('local-flag')

      await waitForPromises()
      const flagCalled = captures.find((m) => m.event === '$feature_flag_called')
      expect(flagCalled.properties.$feature_flag_definitions_loaded_at).toEqual(expect.any(Number))
    })

    it('attaches $feature_flag_has_experiment from the local definition', async () => {
      // The beforeEach client already loaded the fixture definitions; build a fresh
      // client against definitions that carry has_experiment.
      await posthog.shutdown()
      const definitions = localFlagsFixture()
      ;(definitions.flags[0] as any).has_experiment = true
      mockedFetch.mockImplementation(apiImplementation({ localFlags: definitions }))
      setup({ personalApiKey: 'TEST_PERSONAL_API_KEY' })

      const flags = await posthog.evaluateFlags('user-1')
      flags.isEnabled('local-flag')

      await waitForPromises()
      const flagCalled = captures.find((m) => m.event === '$feature_flag_called')
      expect(flagCalled.properties.$feature_flag_has_experiment).toBe(true)
    })

    it('omits $feature_flag_has_experiment when the local definition omits it', async () => {
      const flags = await posthog.evaluateFlags('user-1')
      flags.isEnabled('local-flag')

      await waitForPromises()
      const flagCalled = captures.find((m) => m.event === '$feature_flag_called')
      expect(flagCalled.properties).not.toHaveProperty('$feature_flag_has_experiment')
    })
  })

  describe('feature enrollment', () => {
    // Early-access features: the person's opt-in in `$feature_enrollment/<flag key>` decides the
    // flag before holdouts and release conditions (sdk-specs local-feature-flag-evaluator).
    const enrollmentKey = '$feature_enrollment/beta-feature'
    const betaFeature = (filters: Record<string, any> = {}, extra: Record<string, any> = {}): Record<string, any> => ({
      id: 1,
      name: 'Beta feature',
      key: 'beta-feature',
      active: true,
      filters: { feature_enrollment: true, groups: [{ properties: [], rollout_percentage: 100 }], ...filters },
      ...extra,
    })
    const dependent = (): Record<string, any> => ({
      id: 2,
      name: 'Dependent',
      key: 'dependent',
      active: true,
      filters: {
        groups: [
          {
            properties: [
              {
                key: 'beta-feature',
                type: 'flag',
                operator: 'flag_evaluates_to',
                value: true,
                dependency_chain: ['beta-feature'],
              },
            ],
            rollout_percentage: 100,
          },
        ],
      },
    })
    const control = (): Record<string, any> => ({
      id: 3,
      name: 'Control',
      key: 'control',
      active: true,
      filters: { groups: [{ properties: [], rollout_percentage: 100 }] },
    })
    const remoteBetaFeature = (enabled: boolean): PostHogV2FlagsResponse => ({
      flags: {
        'beta-feature': {
          key: 'beta-feature',
          enabled,
          variant: undefined,
          reason: { code: 'condition_match', condition_index: 0, description: 'Matched condition set 1' },
          metadata: { id: 1, version: 1, payload: undefined, description: undefined },
        },
      },
      errorsWhileComputingFlags: false,
      requestId: 'request-id-1',
    })
    const setupWithDefinitions = async (
      localFlags: Record<string, any>[],
      remoteResponse: Parameters<typeof apiImplementationV4>[0] = { flags: {}, errorsWhileComputingFlags: false },
      extraDefinitions: Record<string, any> = {}
    ): Promise<void> => {
      const localApi = apiImplementation({ localFlags: { flags: localFlags, ...extraDefinitions } })
      const remoteApi = apiImplementationV4(remoteResponse)
      mockedFetch.mockImplementation((url) =>
        String(url).includes('flags/definitions') ? localApi(url) : remoteApi(url)
      )
      setup({ personalApiKey: 'TEST_PERSONAL_API_KEY' })
      await posthog.reloadFeatureFlags()
      mockedFetch.mockClear()
    }
    const remoteFlagCalls = (): unknown[] =>
      mockedFetch.mock.calls.filter((call) => String(call[0]).includes('/flags/?v=4'))

    it.each([
      ['true', true, 0, true],
      ['"true"', 'true', 0, true],
      ['false', false, 100, false],
      ['"false"', 'false', 100, false],
      ['1', 1, 100, false],
      ['0', 0, 100, false],
      ['null', null, 100, false],
      ['"True"', 'True', 100, false],
      ['""', '', 100, false],
      ['[]', [], 100, false],
      ['{}', {}, 100, false],
    ])('returns %s enrollment as %s before release conditions', async (_, enrollment, rollout, expected) => {
      await setupWithDefinitions([betaFeature({ groups: [{ properties: [], rollout_percentage: rollout }] })])

      const flags = await posthog.evaluateFlags('user-123', {
        onlyEvaluateLocally: true,
        personProperties: { [enrollmentKey]: enrollment },
      })

      expect(flags.getFlag('beta-feature')).toBe(expected)
      expect(remoteFlagCalls()).toHaveLength(0)
    })

    it.each([
      [true, { plan: 'beta' }],
      [false, undefined],
    ])('resolves the payload of enrollment %s locally', async (enrollment, expected) => {
      await setupWithDefinitions([betaFeature({ payloads: { true: '{"plan":"beta"}' } })])
      const personProperties = { [enrollmentKey]: enrollment }

      const flags = await posthog.evaluateFlags('user-123', { onlyEvaluateLocally: true, personProperties })
      expect(flags.getFlagPayload('beta-feature')).toEqual(expected)

      const result = await posthog.getFeatureFlagResult('beta-feature', 'user-123', {
        onlyEvaluateLocally: true,
        personProperties,
      })
      expect(result).toMatchObject({ enabled: enrollment, payload: expected })
      expect(remoteFlagCalls()).toHaveLength(0)
    })

    it.each([
      [true, 0, true],
      [false, 100, false],
    ])('resolves enrollment %s before a full holdout', async (enrollment, rollout, expected) => {
      await setupWithDefinitions([
        betaFeature({
          holdout: { id: 727, exclusion_percentage: 100 },
          groups: [{ properties: [], rollout_percentage: rollout }],
        }),
      ])

      const flags = await posthog.evaluateFlags('user-123', {
        onlyEvaluateLocally: true,
        personProperties: { [enrollmentKey]: enrollment },
      })

      expect(flags.getFlag('beta-feature')).toBe(expected)
    })

    it.each([
      ['enrolled', { [enrollmentKey]: true }],
      ['without enrollment', {}],
    ])('keeps an inactive flag false when %s', async (_, personProperties) => {
      await setupWithDefinitions([betaFeature({}, { active: false })])

      const flags = await posthog.evaluateFlags('user-123', { onlyEvaluateLocally: true, personProperties })

      expect(flags.getFlag('beta-feature')).toBe(false)
    })

    it.each([false, null, undefined])('uses ordinary targeting when feature_enrollment is %s', async (marker) => {
      await setupWithDefinitions([betaFeature({ feature_enrollment: marker })])

      const flags = await posthog.evaluateFlags('user-123', { onlyEvaluateLocally: true })

      expect(flags.getFlag('beta-feature')).toBe(true)
      expect(remoteFlagCalls()).toHaveLength(0)
    })

    it.each([
      [true, 0],
      [false, 100],
    ])('passes enrollment %s to a dependent flag', async (enrollment, rollout) => {
      await setupWithDefinitions([
        betaFeature({ groups: [{ properties: [], rollout_percentage: rollout }] }),
        dependent(),
      ])

      const flags = await posthog.evaluateFlags('user-123', {
        onlyEvaluateLocally: true,
        personProperties: { [enrollmentKey]: enrollment },
      })

      expect(flags.getFlag('beta-feature')).toBe(enrollment)
      expect(flags.getFlag('dependent')).toBe(enrollment)
    })

    it('leaves missing enrollment and its dependent flag unresolved locally', async () => {
      await setupWithDefinitions([betaFeature(), dependent(), control()])

      const flags = await posthog.evaluateFlags('user-123', { onlyEvaluateLocally: true })

      expect(flags.keys).toEqual(['control'])
      expect(flags.getFlag('control')).toBe(true)
      expect(flags.getFlag('beta-feature')).toBeUndefined()
      expect(flags.getFlag('dependent')).toBeUndefined()
      expect(flags.unresolvedFlags).toEqual({
        'beta-feature': 'missing_context',
        dependent: 'unresolved_dependency',
      })
      expect(remoteFlagCalls()).toHaveLength(0)
    })

    it('treats undefined enrollment as missing', async () => {
      await setupWithDefinitions([betaFeature()], remoteBetaFeature(true))
      const personProperties = { [enrollmentKey]: undefined }

      const flags = await posthog.evaluateFlags('user-123', { onlyEvaluateLocally: true, personProperties })

      expect(flags.getFlag('beta-feature')).toBeUndefined()
      expect(flags.unresolvedFlags).toEqual({ 'beta-feature': 'missing_context' })
      expect(remoteFlagCalls()).toHaveLength(0)

      const result = await posthog.getFeatureFlag('beta-feature', 'user-123', { personProperties })

      expect(result).toBe(true)
      expect(remoteFlagCalls()).toHaveLength(1)
    })

    it('falls back to /flags for missing enrollment even when the release conditions match', async () => {
      await setupWithDefinitions([betaFeature()], remoteBetaFeature(false))

      const result = await posthog.getFeatureFlag('beta-feature', 'user-123')

      expect(result).toBe(false)
      expect(remoteFlagCalls()).toHaveLength(1)
    })

    it.each([
      ['enrolled', { [enrollmentKey]: true }, true],
      ['opted out', { [enrollmentKey]: false }, false],
      ['without enrollment', {}, undefined],
    ])('does not read an unsupported release condition when %s', async (_, personProperties, expected) => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        await setupWithDefinitions([
          betaFeature({
            groups: [{ properties: [{ key: 'id', type: 'cohort', value: 123 }], rollout_percentage: 100 }],
          }),
          control(),
        ])
        expect(warnSpy.mock.calls.filter((call) => call.join(' ').includes('beta-feature'))).toEqual([])
      } finally {
        warnSpy.mockRestore()
      }

      const flags = await posthog.evaluateFlags('user-123', { onlyEvaluateLocally: true, personProperties })

      expect(flags.getFlag('control')).toBe(true)
      expect(flags.getFlag('beta-feature')).toBe(expected)
      expect(flags.unresolvedFlags).toEqual(expected === undefined ? { 'beta-feature': 'missing_context' } : {})
      expect(remoteFlagCalls()).toHaveLength(0)
    })

    it.each([
      ['enrolled', { [enrollmentKey]: true }],
      ['opted out', { [enrollmentKey]: false }],
      ['without enrollment', {}],
    ])('leaves experience continuity unresolved when %s', async (_, personProperties) => {
      await setupWithDefinitions([betaFeature({}, { ensure_experience_continuity: true }), control()])

      const flags = await posthog.evaluateFlags('user-123', { onlyEvaluateLocally: true, personProperties })

      expect(flags.getFlag('control')).toBe(true)
      expect(flags.getFlag('beta-feature')).toBeUndefined()
      expect(flags.unresolvedFlags['beta-feature']).toBe('experience_continuity')
    })

    it('reads person enrollment on a group flag without group context', async () => {
      await setupWithDefinitions(
        [betaFeature({ aggregation_group_type_index: 0, groups: [{ properties: [], rollout_percentage: 0 }] })],
        remoteBetaFeature(true),
        { group_type_mapping: { '0': 'company' } }
      )

      const result = await posthog.getFeatureFlag('beta-feature', 'user-123', {
        personProperties: { [enrollmentKey]: true },
      })

      expect(result).toBe(true)
      expect(remoteFlagCalls()).toHaveLength(0)
    })

    it('does not read a missing enrollment from group properties', async () => {
      await setupWithDefinitions([betaFeature({ aggregation_group_type_index: 0 })], remoteBetaFeature(false), {
        group_type_mapping: { '0': 'company' },
      })

      const flags = await posthog.evaluateFlags('user-123', {
        onlyEvaluateLocally: true,
        groups: { company: 'acme' },
        groupProperties: { company: { [enrollmentKey]: true } },
      })

      expect(flags.getFlag('beta-feature')).toBeUndefined()
      expect(flags.unresolvedFlags).toEqual({ 'beta-feature': 'missing_context' })
      expect(remoteFlagCalls()).toHaveLength(0)
    })

    it("does not let group properties turn a person's opt-out into enrollment", async () => {
      await setupWithDefinitions([betaFeature({ aggregation_group_type_index: 0 })], remoteBetaFeature(false), {
        group_type_mapping: { '0': 'company' },
      })

      const result = await posthog.getFeatureFlag('beta-feature', 'user-123', {
        groups: { company: 'acme' },
        personProperties: { [enrollmentKey]: false },
        groupProperties: { company: { [enrollmentKey]: true } },
      })

      expect(result).toBe(false)
      expect(remoteFlagCalls()).toHaveLength(0)
    })
  })

  describe('unresolved flags', () => {
    const alwaysOn = (key: string, extra: Record<string, any> = {}): Record<string, any> => ({
      id: 1,
      name: key,
      key,
      active: true,
      filters: { groups: [{ variant: null, properties: [], rollout_percentage: 100 }] },
      ...extra,
    })
    const continuityFlag = (extra: Record<string, any> = {}): Record<string, any> =>
      alwaysOn('checkout', { id: 2, ensure_experience_continuity: true, ...extra })
    const remoteCheckoutResponse = (): PostHogV2FlagsResponse => ({
      flags: {
        checkout: {
          key: 'checkout',
          enabled: true,
          variant: undefined,
          reason: { code: 'condition_match', condition_index: 0, description: 'Matched condition set 1' },
          metadata: { id: 2, version: 1, payload: undefined, description: undefined },
        },
      },
      errorsWhileComputingFlags: false,
      requestId: 'request-id-1',
    })

    const setupWithDefinitions = async (
      localFlags: Record<string, any>[],
      remoteResponse: Parameters<typeof apiImplementationV4>[0] = { flags: {}, errorsWhileComputingFlags: false },
      extraDefinitions: Record<string, any> = {}
    ): Promise<void> => {
      const localApi = apiImplementation({ localFlags: { flags: localFlags, ...extraDefinitions } })
      const remoteApi = apiImplementationV4(remoteResponse)
      mockedFetch.mockImplementation((url) =>
        String(url).includes('flags/definitions') ? localApi(url) : remoteApi(url)
      )
      setup({ personalApiKey: 'TEST_PERSONAL_API_KEY' })
      await posthog.reloadFeatureFlags()
      mockedFetch.mockClear()
    }
    const remoteFlagCalls = (): unknown[] =>
      mockedFetch.mock.calls.filter((call) => String(call[0]).includes('/flags/?v=4'))
    const flagCalledEvents = async (key?: string): Promise<any[]> => {
      await waitForPromises()
      return captures.filter(
        (m) => m.event === '$feature_flag_called' && (key === undefined || m.properties.$feature_flag === key)
      )
    }

    it.each([
      ['experience_continuity', continuityFlag({ evaluation_runtime: 'client' })],
      [
        'unsupported_definition',
        alwaysOn('checkout', {
          evaluation_runtime: 'client',
          filters: { groups: [{ properties: [{ key: 'id', type: 'cohort', value: 999 }] }] },
        }),
      ],
    ] as const)('does not request remote evaluation for a client-only flag with %s', async (reason, definition) => {
      await setupWithDefinitions([alwaysOn('beta-ui', { evaluation_runtime: 'client' }), definition])

      const flags = await posthog.evaluateFlags('user')

      expect(remoteFlagCalls()).toHaveLength(0)
      expect(flags.keys).toEqual(['beta-ui'])
      expect(flags.getFlag('beta-ui', { sendFeatureFlagEvents: false })).toBe(true)
      expect(flags.unresolvedFlags).toEqual({ checkout: reason })
      expect(await posthog.getAllFlags('user')).toEqual({ 'beta-ui': true })
      expect(remoteFlagCalls()).toHaveLength(0)
    })

    it.each(['server', 'all', null, undefined] as const)(
      'still requests remote evaluation for an unresolved flag with runtime %s alongside a client-only flag',
      async (runtime) => {
        await setupWithDefinitions(
          [
            continuityFlag({ evaluation_runtime: runtime }),
            continuityFlag({ id: 3, key: 'client-checkout', evaluation_runtime: 'client' }),
          ],
          remoteCheckoutResponse()
        )

        const flags = await posthog.evaluateFlags('user')

        expect(remoteFlagCalls()).toHaveLength(1)
        expect(flags.getFlag('checkout', { sendFeatureFlagEvents: false })).toBe(true)
        expect(flags.unresolvedFlags).toEqual({ 'client-checkout': 'experience_continuity' })
      }
    )

    it('reports an experience continuity flag as unresolved in local-only evaluation', async () => {
      await setupWithDefinitions([alwaysOn('beta-ui'), continuityFlag()])

      const flags = await posthog.evaluateFlags('user-123', { onlyEvaluateLocally: true })

      expect(flags.keys).toEqual(['beta-ui'])
      expect(flags.getFlagPayload('beta-ui')).toBeUndefined()
      expect(flags.unresolvedFlags).toEqual({ checkout: 'experience_continuity' })
      expect(remoteFlagCalls()).toHaveLength(0)
      expect(await flagCalledEvents()).toHaveLength(0)
      expect(flags.onlyAccessed().keys).toEqual([])
      expect(flags._getEventProperties()).not.toHaveProperty('$feature/checkout')
    })

    it('reports other inconclusive causes as unresolved', async () => {
      await setupWithDefinitions([
        alwaysOn('checkout', {
          ensure_experience_continuity: false,
          filters: {
            groups: [{ properties: [{ key: 'plan', value: 'pro', operator: 'exact', type: 'person' }] }],
          },
        }),
      ])

      const flags = await posthog.evaluateFlags('user-123', { onlyEvaluateLocally: true })

      expect(flags.keys).toEqual([])
      expect(flags.unresolvedFlags).toEqual({ checkout: 'missing_context' })
    })

    it('does not report a flag the remote fallback resolved', async () => {
      await setupWithDefinitions([continuityFlag()], remoteCheckoutResponse())

      const flags = await posthog.evaluateFlags('user-123')

      expect(flags.getFlag('checkout')).toBe(true)
      expect(flags.unresolvedFlags).toEqual({})
    })

    it('does not report a flag an override resolved', async () => {
      await setupWithDefinitions([continuityFlag()])
      posthog.overrideFeatureFlags({ flags: { checkout: true } })

      const flags = await posthog.evaluateFlags('user-123', { onlyEvaluateLocally: true })

      expect(flags.getFlag('checkout')).toBe(true)
      expect(flags.unresolvedFlags).toEqual({})
    })

    it.each([
      ['fails', { status: 500, json: () => Promise.resolve({}) } as any],
      ['does not return it', { flags: {}, errorsWhileComputingFlags: false }],
    ])('leaves the flag unresolved when the remote fallback %s', async (_, remoteResponse) => {
      await setupWithDefinitions([continuityFlag()], remoteResponse)

      const flags = await posthog.evaluateFlags('user-123')
      flags.isEnabled('checkout')

      expect(remoteFlagCalls()).toHaveLength(1)
      expect(flags.keys).toEqual([])
      expect(flags.unresolvedFlags).toEqual({ checkout: 'experience_continuity' })
      const [event] = await flagCalledEvents('checkout')
      expect(event.properties.$feature_flag_error).toContain('local_evaluation_inconclusive')
      expect(event.properties.$feature_flag_error).not.toContain('flag_missing')
    })

    it('reports a key without a local definition as missing, not unresolved', async () => {
      await setupWithDefinitions([alwaysOn('beta-ui')])

      const flags = await posthog.evaluateFlags('user-123', { onlyEvaluateLocally: true })
      flags.isEnabled('typo-flag')

      expect(flags.unresolvedFlags).toEqual({})
      const [event] = await flagCalledEvents('typo-flag')
      expect(event.properties.$feature_flag_error).toBe('flag_missing')
    })

    it('does not report a flag outside the requested keys', async () => {
      await setupWithDefinitions([alwaysOn('beta-ui'), continuityFlag()])

      const flags = await posthog.evaluateFlags('user-123', { flagKeys: ['beta-ui'] })

      expect(flags.getFlag('beta-ui')).toBe(true)
      expect(flags.unresolvedFlags).toEqual({})
      expect(remoteFlagCalls()).toHaveLength(0)
    })

    it('resolves an inactive flag as false rather than unresolved', async () => {
      await setupWithDefinitions([continuityFlag({ active: false })])

      const flags = await posthog.evaluateFlags('user-123', { onlyEvaluateLocally: true })

      expect(flags.getFlag('checkout')).toBe(false)
      expect(flags.unresolvedFlags).toEqual({})
    })

    it('reports no inconclusive error when reading a flag the remote fallback resolved', async () => {
      await setupWithDefinitions([continuityFlag()], remoteCheckoutResponse())

      const flags = await posthog.evaluateFlags('user-123')

      expect(flags.isEnabled('checkout')).toBe(true)
      const [event] = await flagCalledEvents('checkout')
      expect(event.properties.$feature_flag_error).toBeUndefined()
    })

    it('reports local_evaluation_inconclusive when reading an unresolved flag', async () => {
      await setupWithDefinitions([continuityFlag()])

      const flags = await posthog.evaluateFlags('user-123', { onlyEvaluateLocally: true })

      expect(flags.isEnabled('checkout')).toBe(false)
      const [event] = await flagCalledEvents('checkout')
      expect(event.properties.$feature_flag_error).toBe('local_evaluation_inconclusive')
    })

    it('keeps response-level errors alongside local_evaluation_inconclusive', async () => {
      await setupWithDefinitions([continuityFlag()], { flags: {}, errorsWhileComputingFlags: true })

      const flags = await posthog.evaluateFlags('user-123')
      flags.getFlag('checkout')

      const [event] = await flagCalledEvents('checkout')
      expect(event.properties.$feature_flag_error).toBe('errors_while_computing_flags,local_evaluation_inconclusive')
    })

    it('carries no unresolved entries on filtered snapshots', async () => {
      await setupWithDefinitions([alwaysOn('beta-ui'), continuityFlag()])

      const flags = await posthog.evaluateFlags('user-123', { onlyEvaluateLocally: true })
      flags.isEnabled('beta-ui')
      const only = flags.only(['beta-ui', 'checkout'])
      const accessed = flags.onlyAccessed()

      expect(flags.unresolvedFlags).toEqual({ checkout: 'experience_continuity' })
      expect(only.unresolvedFlags).toEqual({})
      expect(accessed.unresolvedFlags).toEqual({})
      expect(only.isEnabled('checkout')).toBe(false)
      expect(accessed.getFlag('checkout')).toBeUndefined()
      expect(await flagCalledEvents('checkout')).toHaveLength(0)
    })

    const dependsOnCheckout = (dependencyChain: string[]): Record<string, any> =>
      alwaysOn('depends-on-checkout', {
        filters: {
          groups: [
            {
              properties: [
                {
                  key: dependencyChain[dependencyChain.length - 1],
                  type: 'flag',
                  value: true,
                  operator: 'flag_evaluates_to',
                  dependency_chain: dependencyChain,
                },
              ],
              rollout_percentage: 100,
            },
          ],
        },
      })
    it.each([
      [
        'all flags requested',
        ['checkout'],
        undefined,
        { checkout: 'experience_continuity', 'depends-on-checkout': 'unresolved_dependency' },
      ],
      [
        'only the dependent flag requested',
        ['checkout'],
        ['depends-on-checkout'],
        { 'depends-on-checkout': 'unresolved_dependency' },
      ],
      [
        'a missing dependency after an inconclusive one',
        ['checkout', 'gone'],
        ['depends-on-checkout'],
        { 'depends-on-checkout': 'unsupported_definition' },
      ],
    ])('reports flag dependency reasons with %s', async (_, dependencyChain, flagKeys, expected) => {
      await setupWithDefinitions([continuityFlag(), dependsOnCheckout(dependencyChain)])

      const flags = await posthog.evaluateFlags('user-123', { flagKeys, onlyEvaluateLocally: true })

      expect(flags.unresolvedFlags).toEqual(expected)
    })

    it.each([
      [
        'a dependency with no loaded definition',
        {
          properties: [
            { key: 'gone', type: 'flag', value: true, operator: 'flag_evaluates_to', dependency_chain: ['gone'] },
          ],
        },
        {},
        'unsupported_definition',
      ],
      [
        'a circular dependency',
        {
          properties: [{ key: 'self', type: 'flag', value: true, operator: 'flag_evaluates_to', dependency_chain: [] }],
        },
        {},
        'unsupported_definition',
      ],
      ['a static cohort', { properties: [{ key: 'id', type: 'cohort', value: 999 }] }, {}, 'unsupported_definition'],
      [
        'a missing property and a static cohort in one condition',
        {
          properties: [
            { key: 'plan', type: 'person', value: 'pro', operator: 'exact' },
            { key: 'id', type: 'cohort', value: 999 },
          ],
        },
        {},
        'unsupported_definition',
      ],
      [
        'an unknown operator',
        { properties: [{ key: 'plan', type: 'person', value: 'pro', operator: 'not_a_real_operator' }] },
        { plan: 'pro' },
        'unsupported_definition',
      ],
      [
        'a malformed semver filter value',
        { properties: [{ key: 'version', type: 'person', value: 'not-semver', operator: 'semver_gt' }] },
        { version: '1.2.3' },
        'unsupported_definition',
      ],
      [
        'an unknown operator on a missing property',
        { properties: [{ key: 'tier', type: 'person', value: 'gold', operator: 'not_a_real_operator' }] },
        {},
        'unsupported_definition',
      ],
      [
        'a context value the evaluator cannot use',
        { properties: [{ key: 'version', type: 'person', value: '1.2.3', operator: 'semver_gt' }] },
        { version: 'not-semver' },
        'missing_context',
      ],
      [
        'a missing property and an unknown operator in one condition',
        {
          properties: [
            { key: 'plan', type: 'person', value: 'pro', operator: 'exact' },
            { key: 'tier', type: 'person', value: 'gold', operator: 'not_a_real_operator' },
          ],
        },
        { tier: 'gold' },
        'unsupported_definition',
      ],
      [
        'an unknown operator and a missing property in one condition',
        {
          properties: [
            { key: 'tier', type: 'person', value: 'gold', operator: 'not_a_real_operator' },
            { key: 'plan', type: 'person', value: 'pro', operator: 'exact' },
          ],
        },
        { tier: 'gold' },
        'unsupported_definition',
      ],
      [
        'an invalid date in the context',
        { properties: [{ key: 'signup', type: 'person', value: '2024-01-01', operator: 'is_date_after' }] },
        { signup: 'not-a-date' },
        'missing_context',
      ],
    ])('reports the reason for %s', async (_, group, personProperties, reason) => {
      await setupWithDefinitions([
        alwaysOn('checkout', { filters: { groups: [{ ...group, rollout_percentage: 100 }] } }),
      ])

      const flags = await posthog.evaluateFlags('user-123', { onlyEvaluateLocally: true, personProperties })

      expect(flags.unresolvedFlags).toEqual({ checkout: reason })
    })

    it.each([
      ['no other cause', [], 'missing_context'],
      ['a static cohort', [{ key: 'id', type: 'cohort', value: 999 }], 'unsupported_definition'],
    ])('reports the reason for a device-id bucketed flag without a device id and %s', async (_, properties, reason) => {
      await setupWithDefinitions([
        alwaysOn('checkout', {
          bucketing_identifier: 'device_id',
          filters: { groups: [{ properties, rollout_percentage: 100 }] },
        }),
      ])

      const flags = await posthog.evaluateFlags('user-123', { onlyEvaluateLocally: true })

      expect(flags.unresolvedFlags).toEqual({ checkout: reason })
    })

    it('reports missing_context for a local cohort whose property is missing', async () => {
      await setupWithDefinitions(
        [alwaysOn('checkout', { filters: { groups: [{ properties: [{ key: 'id', type: 'cohort', value: 2 }] }] } })],
        undefined,
        {
          cohorts: {
            '2': {
              type: 'OR',
              values: [{ type: 'AND', values: [{ key: 'plan', type: 'person', value: 'pro', operator: 'exact' }] }],
            },
          },
        }
      )

      const flags = await posthog.evaluateFlags('user-123', { onlyEvaluateLocally: true })

      expect(flags.unresolvedFlags).toEqual({ checkout: 'missing_context' })
    })

    const country = { key: 'country', type: 'person', value: 'US', operator: 'exact' }
    it.each([
      ['a missing property first', [{ key: 'plan', type: 'person', value: 'pro', operator: 'exact' }, country]],
      ['a static cohort first', [{ key: 'id', type: 'cohort', value: 999 }, country]],
      ['a static cohort last', [country, { key: 'id', type: 'cohort', value: 999 }]],
    ])('resolves a condition as no match when another filter rules it out, with %s', async (_, properties) => {
      await setupWithDefinitions([
        alwaysOn('checkout', { filters: { groups: [{ properties, rollout_percentage: 100 }] } }),
      ])

      const flags = await posthog.evaluateFlags('user-123', {
        onlyEvaluateLocally: true,
        personProperties: { country: 'CA' },
      })

      expect(flags.getFlag('checkout')).toBe(false)
      expect(flags.unresolvedFlags).toEqual({})
    })

    const missingPlan = { key: 'plan', type: 'person', value: 'pro', operator: 'exact' }
    const unknownTierOperator = { key: 'tier', type: 'person', value: 'gold', operator: 'not_a_real_operator' }
    it.each([
      ['the lower reason first', missingPlan, unknownTierOperator],
      ['the higher reason first', unknownTierOperator, missingPlan],
    ])('reports the highest-precedence reason across conditions, with %s', async (_, first, second) => {
      await setupWithDefinitions([
        alwaysOn('checkout', {
          filters: {
            groups: [
              { properties: [first], rollout_percentage: 100 },
              { properties: [second], rollout_percentage: 100 },
            ],
          },
        }),
      ])

      const flags = await posthog.evaluateFlags('user-123', {
        onlyEvaluateLocally: true,
        personProperties: { tier: 'gold' },
      })

      expect(flags.unresolvedFlags).toEqual({ checkout: 'unsupported_definition' })
    })

    const staticCohort = { key: 'id', type: 'cohort', value: 999 }
    it.each([
      ['a missing property before a static cohort', [missingPlan, staticCohort], true, {}],
      [
        'a static cohort before a missing property',
        [staticCohort, missingPlan],
        undefined,
        { checkout: 'unsupported_definition' },
      ],
    ])(
      'lets a later condition resolve the flag only when the first unresolvable filter is not a static cohort, with %s',
      async (_, properties, value, unresolvedFlags) => {
        await setupWithDefinitions([
          alwaysOn('checkout', {
            filters: {
              groups: [
                { properties, rollout_percentage: 100 },
                { properties: [], rollout_percentage: 100 },
              ],
            },
          }),
        ])

        const flags = await posthog.evaluateFlags('user-123', { onlyEvaluateLocally: true })

        expect(flags.getFlag('checkout')).toBe(value)
        expect(flags.unresolvedFlags).toEqual(unresolvedFlags)
      }
    )

    it('lets a later condition resolve the flag when an unexpected error follows a filter that cannot be checked', async () => {
      const dependsOnBeta = {
        key: 'beta',
        type: 'flag',
        value: true,
        operator: 'flag_evaluates_to',
        dependency_chain: ['beta'],
      }
      await setupWithDefinitions([
        alwaysOn('checkout', {
          filters: {
            groups: [
              { properties: [missingPlan, dependsOnBeta], rollout_percentage: 100 },
              { properties: [], rollout_percentage: 100 },
            ],
          },
        }),
        alwaysOn('beta', { id: 3 }),
      ])
      vi.spyOn((posthog as any).featureFlagsPoller, 'evaluateFlagDependency').mockRejectedValue(new Error('unexpected'))

      const flags = await posthog.evaluateFlags('user-123', { onlyEvaluateLocally: true })

      expect(flags.getFlag('checkout')).toBe(true)
      expect(flags.unresolvedFlags).toEqual({})
    })

    describe('a dependency that only the server can evaluate', () => {
      const dependentFlag = (): Record<string, any> =>
        alwaysOn('target', {
          id: 4,
          filters: {
            groups: [
              {
                properties: [
                  { key: 'dep', type: 'flag', value: true, operator: 'flag_evaluates_to', dependency_chain: ['dep'] },
                ],
                rollout_percentage: 100,
                variant: 'a',
              },
              { properties: [], rollout_percentage: 100, variant: 'b' },
            ],
            multivariate: {
              variants: [
                { key: 'a', rollout_percentage: 50 },
                { key: 'b', rollout_percentage: 50 },
              ],
            },
          },
        })
      const dependencyFlag = (property: Record<string, any>): Record<string, any> =>
        alwaysOn('dep', { id: 5, filters: { groups: [{ properties: [property], rollout_percentage: 100 }] } })
      const remoteTargetResponse = (): PostHogV2FlagsResponse => ({
        flags: {
          target: {
            key: 'target',
            enabled: true,
            variant: 'a',
            reason: { code: 'condition_match', condition_index: 0, description: 'Matched condition set 1' },
            metadata: { id: 4, version: 1, payload: undefined, description: undefined },
          },
        },
        errorsWhileComputingFlags: false,
        requestId: 'request-id-1',
      })

      it.each([
        ['requested alone', ['target']],
        ['requested with all flags', undefined],
      ])('falls back to the server instead of choosing a later variant, with the flag %s', async (_, flagKeys) => {
        await setupWithDefinitions([dependencyFlag(staticCohort), dependentFlag()], remoteTargetResponse())

        const flags = await posthog.evaluateFlags('user-123', { flagKeys })

        expect(flags.getFlag('target')).toBe('a')
        expect(remoteFlagCalls()).toHaveLength(1)
      })

      it('reports the flag as an unresolved dependency in local-only evaluation', async () => {
        await setupWithDefinitions([dependencyFlag(staticCohort), dependentFlag()])

        const flags = await posthog.evaluateFlags('user-123', { flagKeys: ['target'], onlyEvaluateLocally: true })

        expect(flags.getFlag('target')).toBeUndefined()
        expect(flags.unresolvedFlags).toEqual({ target: 'unresolved_dependency' })
      })

      const dependsOnDep = {
        key: 'dep',
        type: 'flag',
        value: true,
        operator: 'flag_evaluates_to',
        dependency_chain: ['dep'],
      }
      it.each([
        ['the dependency first', [dependsOnDep, unknownTierOperator]],
        ['the unsupported filter first', [unknownTierOperator, dependsOnDep]],
      ])('reports a cohort with an unsupported filter as unsupported_definition, with %s', async (_, values) => {
        await setupWithDefinitions(
          [
            dependencyFlag(staticCohort),
            alwaysOn('target', {
              id: 4,
              filters: { groups: [{ properties: [{ key: 'id', type: 'cohort', value: 3 }], rollout_percentage: 100 }] },
            }),
          ],
          undefined,
          { cohorts: { '3': { type: 'AND', values } } }
        )

        const flags = await posthog.evaluateFlags('user-123', {
          flagKeys: ['target'],
          onlyEvaluateLocally: true,
          personProperties: { tier: 'gold' },
        })

        expect(flags.unresolvedFlags).toEqual({ target: 'unsupported_definition' })
      })

      it('resolves locally when the dependency resolves locally', async () => {
        await setupWithDefinitions([dependencyFlag(missingPlan), dependentFlag()])

        const flags = await posthog.evaluateFlags('user-123', {
          flagKeys: ['target'],
          personProperties: { plan: 'pro' },
        })

        expect(flags.getFlag('target')).toBe('a')
        expect(remoteFlagCalls()).toHaveLength(0)
      })
    })
  })

  describe('overrides', () => {
    beforeEach(() => {
      mockedFetch.mockImplementation(apiImplementationV4(flagsResponseFixture()))
      setup()
    })

    it('applies flag and payload overrides to the snapshot', async () => {
      posthog.overrideFeatureFlags({
        flags: { 'boolean-flag': false, 'new-flag': 'variant-a' },
        payloads: { 'variant-flag': { overridden: true } },
      })

      const flags = await posthog.evaluateFlags('user-1')
      expect(flags.isEnabled('boolean-flag')).toBe(false)
      expect(flags.getFlag('new-flag')).toBe('variant-a')
      expect(flags.getFlagPayload('variant-flag')).toEqual({ overridden: true })
    })
  })
})
