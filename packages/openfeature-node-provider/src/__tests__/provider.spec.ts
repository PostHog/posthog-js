import { ErrorCode, OpenFeature, StandardResolutionReasons, type ResolutionDetails } from '@openfeature/server-sdk'
import { PostHog } from 'posthog-node'

import { PostHogServerProvider } from '../provider'

type FlagResult = {
  key: string
  enabled: boolean
  variant?: string
  payload?: unknown
  reason?: string
  reasonCode?: string
}

function makeClient(result: FlagResult | undefined): {
  client: PostHog
  getFeatureFlagResult: vi.Mock
  reloadFeatureFlags: vi.Mock
  on: vi.Mock
  emit: (event: string, ...args: unknown[]) => void
} {
  const getFeatureFlagResult = vi.fn().mockResolvedValue(result)
  const reloadFeatureFlags = vi.fn().mockResolvedValue(undefined)
  // Mirror posthog-node's event emitter: `on` registers a listener and returns
  // an unsubscribe fn; `emit` fans out to registered listeners.
  const listeners: Record<string, Array<(...args: unknown[]) => void>> = {}
  const on = vi.fn((event: string, cb: (...args: unknown[]) => void) => {
    ;(listeners[event] ??= []).push(cb)
    return () => {
      listeners[event] = (listeners[event] ?? []).filter((fn) => fn !== cb)
    }
  })
  const emit = (event: string, ...args: unknown[]): void => (listeners[event] ?? []).forEach((fn) => fn(...args))
  return {
    client: { getFeatureFlagResult, reloadFeatureFlags, on } as unknown as PostHog,
    getFeatureFlagResult,
    reloadFeatureFlags,
    on,
    emit,
  }
}

const CTX = { targetingKey: 'user_1' }

type Resolve = (provider: PostHogServerProvider) => Promise<ResolutionDetails<unknown>>

describe('PostHogServerProvider', () => {
  it('identifies as a server provider', () => {
    const { client } = makeClient(undefined)
    const provider = new PostHogServerProvider(client)
    expect(provider.metadata.name).toBe('PostHogServerProvider')
    expect(provider.runsOn).toBe('server')
  })

  describe('resolution', () => {
    it.each<[string, FlagResult, Resolve, Partial<ResolutionDetails<unknown>>]>([
      [
        'boolean enabled → true / TARGETING_MATCH',
        { key: 'flag', enabled: true },
        (p) => p.resolveBooleanEvaluation('flag', false, CTX),
        { value: true, reason: StandardResolutionReasons.TARGETING_MATCH },
      ],
      [
        'boolean disabled → false / DEFAULT',
        { key: 'flag', enabled: false },
        (p) => p.resolveBooleanEvaluation('flag', true, CTX),
        { value: false, reason: StandardResolutionReasons.DEFAULT },
      ],
      [
        'string → multivariate variant',
        { key: 'flag', enabled: true, variant: 'control' },
        (p) => p.resolveStringEvaluation('flag', 'x', CTX),
        { value: 'control', variant: 'control' },
      ],
      [
        'number → parsed variant',
        { key: 'flag', enabled: true, variant: '42' },
        (p) => p.resolveNumberEvaluation('flag', 0, CTX),
        { value: 42 },
      ],
      [
        'object → JSON payload',
        { key: 'flag', enabled: true, payload: { color: 'blue', count: 3 } },
        (p) => p.resolveObjectEvaluation('flag', {}, CTX),
        { value: { color: 'blue', count: 3 } },
      ],
      [
        'disabled flag as string → default / DEFAULT',
        { key: 'flag', enabled: false },
        (p) => p.resolveStringEvaluation('flag', 'fallback', CTX),
        { value: 'fallback', reason: StandardResolutionReasons.DEFAULT },
      ],
      [
        'disabled flag as number → default / DEFAULT',
        { key: 'flag', enabled: false },
        (p) => p.resolveNumberEvaluation('flag', 42, CTX),
        { value: 42, reason: StandardResolutionReasons.DEFAULT },
      ],
      [
        'disabled flag as object → default / DEFAULT',
        { key: 'flag', enabled: false },
        (p) => p.resolveObjectEvaluation('flag', { fallback: true }, CTX),
        { value: { fallback: true }, reason: StandardResolutionReasons.DEFAULT },
      ],
    ])('resolves %s', async (_name, result, resolve, expected) => {
      const { client } = makeClient(result)
      const details = await resolve(new PostHogServerProvider(client))
      expect(details).toMatchObject(expected)
    })

    it.each<[string, FlagResult | undefined, Resolve, ErrorCode]>([
      [
        'string from an enabled boolean flag (no variant)',
        { key: 'flag', enabled: true },
        (p) => p.resolveStringEvaluation('flag', 'x', CTX),
        ErrorCode.TYPE_MISMATCH,
      ],
      [
        'number from an enabled boolean flag (no variant)',
        { key: 'flag', enabled: true },
        (p) => p.resolveNumberEvaluation('flag', 0, CTX),
        ErrorCode.TYPE_MISMATCH,
      ],
      [
        'number from a non-numeric variant',
        { key: 'flag', enabled: true, variant: 'not-a-number' },
        (p) => p.resolveNumberEvaluation('flag', 0, CTX),
        ErrorCode.TYPE_MISMATCH,
      ],
      [
        'number from an empty-string variant (Number("") is 0, not NaN)',
        { key: 'flag', enabled: true, variant: '' },
        (p) => p.resolveNumberEvaluation('flag', 0, CTX),
        ErrorCode.TYPE_MISMATCH,
      ],
      [
        'object from an enabled flag with no payload',
        { key: 'flag', enabled: true, variant: 'x' },
        (p) => p.resolveObjectEvaluation('flag', {}, CTX),
        ErrorCode.TYPE_MISMATCH,
      ],
      [
        'object from a non-object payload',
        { key: 'flag', enabled: true, payload: 'a string' },
        (p) => p.resolveObjectEvaluation('flag', {}, CTX),
        ErrorCode.TYPE_MISMATCH,
      ],
      [
        'missing flag (client returns undefined)',
        undefined,
        (p) => p.resolveBooleanEvaluation('missing', false, CTX),
        ErrorCode.FLAG_NOT_FOUND,
      ],
    ])('throws on %s', async (_name, result, resolve, code) => {
      const { client } = makeClient(result)
      await expect(resolve(new PostHogServerProvider(client))).rejects.toMatchObject({ code })
    })
  })

  describe('evaluation reasons', () => {
    it.each<[string, Resolve]>([
      ['boolean', (p) => p.resolveBooleanEvaluation('flag', true, CTX)],
      ['string', (p) => p.resolveStringEvaluation('flag', 'fallback', CTX)],
      ['number', (p) => p.resolveNumberEvaluation('flag', 42, CTX)],
      ['object', (p) => p.resolveObjectEvaluation('flag', {}, CTX)],
    ])('preserves disabled reason and metadata for %s', async (_type, resolve) => {
      const { client } = makeClient({
        key: 'flag',
        enabled: false,
        reason: 'Flag switched off',
        reasonCode: 'flag_disabled',
      })
      expect(await resolve(new PostHogServerProvider(client))).toMatchObject({
        reason: StandardResolutionReasons.DISABLED,
        flagMetadata: { posthog_reason: 'Flag switched off' },
      })
    })

    it.each([
      [true, 'condition_match', 'Matched condition set 1', StandardResolutionReasons.TARGETING_MATCH],
      [false, 'no_condition_match', 'User property disabled is true', StandardResolutionReasons.DEFAULT],
      [false, undefined, 'flag is disabled', StandardResolutionReasons.DEFAULT],
      [false, 'flag_disabled', undefined, StandardResolutionReasons.DISABLED],
    ])('maps enabled=%s code=%s without parsing description text', async (enabled, reasonCode, reason, expected) => {
      const { client } = makeClient({ key: 'flag', enabled, reasonCode, reason })
      const details = await new PostHogServerProvider(client).resolveBooleanEvaluation('flag', true, CTX)
      expect(details.reason).toBe(expected)
      expect(details.flagMetadata).toEqual({ posthog_reason: reason ?? reasonCode })
    })

    it('omits posthog_reason when unavailable', async () => {
      const { client } = makeClient({ key: 'flag', enabled: false })
      const details = await new PostHogServerProvider(client).resolveBooleanEvaluation('flag', true, CTX)
      expect(details.flagMetadata?.posthog_reason).toBeUndefined()
      expect(details.reason).toBe(StandardResolutionReasons.DEFAULT)
    })
  })

  describe('distinct id resolution', () => {
    it('uses the targetingKey as the distinct id', async () => {
      const { client, getFeatureFlagResult } = makeClient({ key: 'flag', enabled: true })
      const provider = new PostHogServerProvider(client)
      await provider.resolveBooleanEvaluation('flag', false, { targetingKey: 'abc' })
      expect(getFeatureFlagResult).toHaveBeenCalledWith('flag', 'abc', expect.any(Object))
    })

    it('falls back to defaultDistinctId when no targetingKey is set', async () => {
      const { client, getFeatureFlagResult } = makeClient({ key: 'flag', enabled: true })
      const provider = new PostHogServerProvider(client, { defaultDistinctId: 'anonymous' })
      await provider.resolveBooleanEvaluation('flag', false, {})
      expect(getFeatureFlagResult).toHaveBeenCalledWith('flag', 'anonymous', expect.any(Object))
    })

    it('throws TargetingKeyMissing when neither is available', async () => {
      const { client } = makeClient({ key: 'flag', enabled: true })
      const provider = new PostHogServerProvider(client)
      await expect(provider.resolveBooleanEvaluation('flag', false, {})).rejects.toMatchObject({
        code: ErrorCode.TARGETING_KEY_MISSING,
      })
    })
  })

  describe('context mapping', () => {
    it('forwards groups, groupProperties, and person properties', async () => {
      const { client, getFeatureFlagResult } = makeClient({ key: 'flag', enabled: true })
      const provider = new PostHogServerProvider(client)
      await provider.resolveBooleanEvaluation('flag', false, {
        targetingKey: 'user_1',
        plan: 'enterprise',
        groups: { organization: 'acme' },
        groupProperties: { organization: { tier: 'gold' } },
      })
      expect(getFeatureFlagResult).toHaveBeenCalledWith('flag', 'user_1', {
        groups: { organization: 'acme' },
        personProperties: { plan: 'enterprise' },
        groupProperties: { organization: { tier: 'gold' } },
        sendFeatureFlagEvents: undefined,
      })
    })

    it('forwards non-string property values unchanged (no string coercion)', async () => {
      const { client, getFeatureFlagResult } = makeClient({ key: 'flag', enabled: true })
      const provider = new PostHogServerProvider(client)
      await provider.resolveBooleanEvaluation('flag', false, {
        targetingKey: 'user_1',
        age: 42,
        beta: true,
        groups: { organization: 'acme' },
        groupProperties: { organization: { seats: 25 } },
      })
      expect(getFeatureFlagResult).toHaveBeenCalledWith(
        'flag',
        'user_1',
        expect.objectContaining({
          personProperties: { age: 42, beta: true },
          groupProperties: { organization: { seats: 25 } },
        })
      )
    })

    it('omits empty inputs and respects sendFeatureFlagEvents: false', async () => {
      const { client, getFeatureFlagResult } = makeClient({ key: 'flag', enabled: true })
      const provider = new PostHogServerProvider(client, { sendFeatureFlagEvents: false })
      await provider.resolveBooleanEvaluation('flag', false, CTX)
      expect(getFeatureFlagResult).toHaveBeenCalledWith('flag', 'user_1', {
        groups: undefined,
        personProperties: undefined,
        groupProperties: undefined,
        sendFeatureFlagEvents: false,
      })
    })
  })

  describe('$feature_flag_called with a posthog-node client', () => {
    const flagsResponse = {
      flags: {
        flag: {
          key: 'flag',
          enabled: true,
          variant: null,
          reason: { code: 'condition_match', condition_index: 0, description: 'Matched condition set 1' },
          metadata: { id: 1, version: 1, payload: null },
        },
      },
      errorsWhileComputingFlags: false,
      requestId: 'request-1',
    }

    let client: PostHog | undefined

    afterEach(async () => {
      await client?.shutdown()
      client = undefined
    })

    it.each<[string, number, boolean | undefined, boolean | undefined]>([
      ['client unset, provider unset', 1, undefined, undefined],
      ['client off, provider unset', 0, false, undefined],
      ['client off, provider true', 1, false, true],
      ['client on, provider false', 0, true, false],
    ])('%s sends %i event(s)', async (_, expectedEvents, clientOption, providerOption) => {
      const fetch = vi.fn().mockResolvedValue({
        status: 200,
        text: () => Promise.resolve(JSON.stringify(flagsResponse)),
        json: () => Promise.resolve(flagsResponse),
      })
      client = new PostHog('test-project-key', {
        host: 'http://localhost',
        fetch,
        fetchRetryCount: 0,
        ...(clientOption === undefined ? {} : { sendFeatureFlagEvent: clientOption }),
      })
      const capture = vi.spyOn(client, 'capture').mockImplementation(() => {})
      const provider = new PostHogServerProvider(
        client,
        providerOption === undefined ? {} : { sendFeatureFlagEvents: providerOption }
      )

      expect(await provider.resolveBooleanEvaluation('flag', false, CTX)).toMatchObject({ value: true })

      const flagCalled = capture.mock.calls.filter(([message]) => message.event === '$feature_flag_called')
      expect(flagCalled).toHaveLength(expectedEvents)
    })
  })

  describe('initialize', () => {
    it('preloads flags via reloadFeatureFlags', async () => {
      const { client, reloadFeatureFlags } = makeClient(undefined)
      const provider = new PostHogServerProvider(client)
      await provider.initialize()
      expect(reloadFeatureFlags).toHaveBeenCalledTimes(1)
    })

    it('warns (without rejecting) when the client emits an error during preload', async () => {
      const { client, reloadFeatureFlags, emit } = makeClient(undefined)
      const preloadError = new Error('Your project key or secret key is invalid.')
      preloadError.name = 'ClientError'
      // posthog-node never rejects reloadFeatureFlags — it surfaces the failure
      // on the `error` event, which fires while the reload is in flight.
      reloadFeatureFlags.mockImplementationOnce(async () => {
        emit('error', preloadError)
      })
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const provider = new PostHogServerProvider(client)
        await expect(provider.initialize()).resolves.toBeUndefined()
        expect(warn).toHaveBeenCalledTimes(1)
        expect(warn.mock.calls[0].join(' ')).toContain('flag preload failed')
        expect(warn.mock.calls[0].join(' ')).toContain('Your project key or secret key is invalid.')
      } finally {
        warn.mockRestore()
      }
    })

    it('leaves the details of other preload errors, such as a cache provider failure, out of the warning', async () => {
      const { client, reloadFeatureFlags, emit } = makeClient(undefined)
      // posthog-node passes a cache provider's own error text through the `error` event.
      const preloadError = new Error('Failed to load from cache: Error: connect redis://user:s3cret@cache:6379')
      reloadFeatureFlags.mockImplementationOnce(async () => {
        emit('error', preloadError)
      })
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        await expect(new PostHogServerProvider(client).initialize()).resolves.toBeUndefined()
        expect(warn).toHaveBeenCalledTimes(1)
        const printed = warn.mock.calls[0].map((arg) =>
          arg instanceof Error ? `${arg.message} ${arg.stack}` : String(arg)
        )
        expect(printed.join(' ')).toContain('flag preload failed')
        expect(printed.join(' ')).not.toContain('s3cret')
      } finally {
        warn.mockRestore()
      }
    })

    it('does not warn when preloading succeeds', async () => {
      const { client } = makeClient(undefined)
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        await new PostHogServerProvider(client).initialize()
        expect(warn).not.toHaveBeenCalled()
      } finally {
        warn.mockRestore()
      }
    })
  })

  describe('end-to-end through the OpenFeature client', () => {
    afterEach(async () => {
      await OpenFeature.close()
    })

    it('resolves values and details through the real client', async () => {
      const { client } = makeClient({ key: 'flag', enabled: true, variant: 'control', payload: { a: 1 } })
      await OpenFeature.setProviderAndWait(new PostHogServerProvider(client))
      const ofClient = OpenFeature.getClient()

      expect(await ofClient.getBooleanValue('flag', false, CTX)).toBe(true)
      expect(await ofClient.getStringValue('flag', 'x', CTX)).toBe('control')

      const details = await ofClient.getObjectDetails('flag', {}, CTX)
      expect(details.value).toEqual({ a: 1 })
      expect(details.reason).toBe(StandardResolutionReasons.TARGETING_MATCH)
    })

    it('exposes disabled reason metadata through the real client', async () => {
      const { client } = makeClient({
        key: 'flag',
        enabled: false,
        reason: 'Flag switched off',
        reasonCode: 'flag_disabled',
      })
      await OpenFeature.setProviderAndWait(new PostHogServerProvider(client))
      expect(await OpenFeature.getClient().getBooleanDetails('flag', true, CTX)).toMatchObject({
        value: false,
        reason: StandardResolutionReasons.DISABLED,
        flagMetadata: { posthog_reason: 'Flag switched off' },
      })
    })

    it('returns the default value with an error code on a type mismatch', async () => {
      const { client } = makeClient({ key: 'flag', enabled: true })
      await OpenFeature.setProviderAndWait(new PostHogServerProvider(client))
      const ofClient = OpenFeature.getClient()

      const details = await ofClient.getStringDetails('flag', 'fallback', CTX)
      expect(details.value).toBe('fallback')
      expect(details.errorCode).toBe(ErrorCode.TYPE_MISMATCH)
      expect(details.reason).toBe(StandardResolutionReasons.ERROR)
    })

    it('returns the default value with FLAG_NOT_FOUND for a missing flag', async () => {
      const { client } = makeClient(undefined)
      await OpenFeature.setProviderAndWait(new PostHogServerProvider(client))
      const ofClient = OpenFeature.getClient()

      const details = await ofClient.getBooleanDetails('missing', true, CTX)
      expect(details.value).toBe(true)
      expect(details.errorCode).toBe(ErrorCode.FLAG_NOT_FOUND)
    })
  })
})
