import { createTestClient, PostHogCoreTestClient, PostHogCoreTestClientMocks } from '@/testing'

// The reader's own rules are tested against the contract fixtures in browser-common, which shares the reader.
describe('PostHog Core typed /flags?v=4 records', () => {
  let posthog: PostHogCoreTestClient
  let mocks: PostHogCoreTestClientMocks

  const createClient = (): void => {
    ;[posthog, mocks] = createTestClient('TEST_API_KEY', { flushAt: 1, preloadFeatureFlags: false })
    vi.spyOn(posthog as any, 'requestsTypedFlagRecords').mockReturnValue(true)
  }

  const load = async (flags: Record<string, unknown> | null, rest: Record<string, unknown> = {}): Promise<void> => {
    mocks.fetch.mockImplementation((url) =>
      Promise.resolve({
        status: 200,
        text: () => Promise.resolve('ok'),
        json: () => Promise.resolve(url.includes('/flags/') ? { flags, requestId: 'request', ...rest } : {}),
      } as any)
    )
    await posthog.reloadFeatureFlagsAsync()
  }

  const read = (key: string): any => posthog.getFeatureFlagResult(key, { sendEvent: false })

  beforeEach(createClient)

  it('requests v=4 and derives the getters from the typed value', async () => {
    await load({
      on: { value: true, metadata: { payload: '"sent"' } },
      off: { value: false },
      none: { value: null },
      text: { value: 'blue', metadata: { payload: null } },
      zero: { value: 0, metadata: { payload: '"ignored"' } },
      object: { value: { columns: 2 } },
      failed: { value: 'blue', failed: true, metadata: { payload: '1' } },
      unreadable: { value: 'blue', metadata: { id: '1' } },
    })

    const [url] = mocks.fetch.mock.calls.find(([url]) => url.includes('/flags/'))!
    expect(url).toBe('https://us.i.posthog.com/flags/?v=4')
    expect(read('on')).toEqual({ key: 'on', enabled: true, variant: undefined, payload: 'sent' })
    expect(read('off')).toEqual({ key: 'off', enabled: false, variant: undefined, payload: null })
    expect(read('none')).toEqual({ key: 'none', enabled: false, variant: undefined, payload: null })
    expect(read('text')).toEqual({ key: 'text', enabled: true, variant: 'blue', payload: null })
    expect(read('zero')).toEqual({ key: 'zero', enabled: true, variant: undefined, payload: 0 })
    expect(read('object')).toEqual({ key: 'object', enabled: true, variant: undefined, payload: { columns: 2 } })
    expect(read('failed')).toBeUndefined()
    expect(read('unreadable')).toEqual({ key: 'unreadable', enabled: false, variant: undefined, payload: null })
  })

  it('stores the typed value and rule metadata, and getFeatureFlagDetails() leaves them out', async () => {
    const reason = { code: 'experiment_split', condition_index: 0, description: 'Assigned' }
    const metadata = { id: 1, version: 2, payload: '1', has_experiment: true }
    const typed = { config_version: 2, rule_type: 'experiment', rule_id: 'rule-1', variant_key: 'arm' }
    await load({ garden: { value: 'blue', reason, metadata: { ...metadata, ...typed } } })

    const stored = posthog.getPersistedProperty<any>('feature_flag_details' as any)
    expect(stored.flags.garden).toEqual({
      key: 'garden',
      enabled: true,
      variant: 'blue',
      value: 'blue',
      reason,
      metadata: { ...metadata, ...typed },
    })
    expect(posthog.getFeatureFlagDetails()?.flags.garden).toEqual({
      key: 'garden',
      enabled: true,
      variant: 'blue',
      reason,
      metadata,
    })
  })

  it('sends the same $feature_flag_called for a typed and an older record', async () => {
    const reason = { code: 'condition_match', condition_index: 0, description: 'Matched' }
    const metadata = { id: 5, version: 3, payload: null, has_experiment: true }
    const sent = []
    for (const record of [
      { key: 'garden', enabled: true, variant: 'blue', reason, metadata },
      { key: 'garden', value: 'blue', reason, metadata: { ...metadata, config_version: 2, rule_id: 'rule-1' } },
    ]) {
      createClient()
      await load({ garden: record })
      const captured: any[] = []
      posthog.on('capture', (event) => captured.push(event))
      expect(posthog.getFeatureFlag('garden')).toBe('blue')
      const { properties } = captured.find(({ event }) => event === '$feature_flag_called')
      sent.push(Object.fromEntries(Object.entries(properties).filter(([key]) => key.includes('feature'))))
    }
    expect(sent[0].$feature_flag_reason).toBe('Matched')
    expect(sent[1]).toEqual(sent[0])
  })

  it('on a partial response, keeps the cached value of a failed record but not of an unreadable one', async () => {
    const blue = { value: 'blue', metadata: { payload: '1' } }
    await load({ failed: blue, unreadable: blue, absent: blue })
    await load(
      { failed: { value: null, failed: true }, unreadable: { value: ['red'] } },
      { errorsWhileComputingFlags: true }
    )

    expect(read('failed')).toMatchObject({ variant: 'blue', payload: 1 })
    expect(read('unreadable')).toMatchObject({ enabled: false, payload: null })
    expect(read('absent')).toMatchObject({ variant: 'blue', payload: 1 })
  })

  it('still captures events after a response with null flags', async () => {
    await load(null)
    const captured: any[] = []
    posthog.on('capture', (event) => captured.push(event))
    posthog.capture('garden visited')

    expect(posthog.getFeatureFlags()).toEqual({})
    expect(captured.map(({ event }) => event)).toEqual(['garden visited'])
  })

  it('reads the older response of a server without v4 and logs that once', async () => {
    const info = vi.spyOn((posthog as any)._logger, 'info')
    const older = { garden: { key: 'garden', enabled: true, variant: 'blue', metadata: { id: 1, payload: '1' } } }
    await load(older)
    await load(older)

    expect(read('garden')).toMatchObject({ variant: 'blue', payload: 1 })
    expect(mocks.fetch.mock.calls.filter(([url]) => url.includes('/flags/'))).toHaveLength(2)
    expect(info.mock.calls.filter(([message]) => String(message).includes('/flags?v=4'))).toHaveLength(1)
  })
})
