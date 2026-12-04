import { PostHog, PostHogPersistedProperty } from '../src'

vi.useRealTimers()
const clients: PostHog[] = []
const newPostHog = (options: Record<string, unknown> = {}): PostHog => {
  const client = new PostHog('test-token', {
    ...options,
    persistence: 'memory',
    flushInterval: 0,
    captureAppLifecycleEvents: false,
    preloadFeatureFlags: false,
    bootstrap: { featureFlags: { multi: 'variant-a', bool: true, off: false } },
  })
  clients.push(client)
  return client
}
const queuedEvents = (client: PostHog): any[] =>
  ((client.getPersistedProperty(PostHogPersistedProperty.Queue) as any[]) ?? []).map((item) => item.message)

beforeEach(() => {
  global.fetch = vi.fn(async () => ({ status: 200, json: async () => ({}) })) as any
})
afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.shutdown()))
})

describe.each([
  ['captureFeatureView', '$feature_view'],
  ['captureFeatureInteraction', '$feature_interaction'],
] as const)('%s', (method, event) => {
  it('processes the person for an anonymous user, so the person property is set', async () => {
    const client = newPostHog()
    await client.ready()
    client[method]('multi')

    const [message] = queuedEvents(client)
    expect(message.options?.process_person_profile).not.toBe(false)
    expect(client.getPersistedProperty(PostHogPersistedProperty.EnablePersonProcessing)).toBe(true)
  })

  it('captures personless without the ignored-call error when personProfiles is never', async () => {
    // Debug mode routes every log level to the console, which the test setup otherwise rejects.
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const client = newPostHog({ personProfiles: 'never' })
      client.debug(true)
      await client.ready()
      client[method]('multi')

      const [message] = queuedEvents(client)
      expect(message.event).toBe(event)
      expect(message.options?.process_person_profile).toBe(false)
      expect([...errorSpy.mock.calls, ...logSpy.mock.calls].flat().join(' ')).not.toContain(
        'personProfiles is set to "never"'
      )
      await client.shutdown()
    } finally {
      errorSpy.mockRestore()
      logSpy.mockRestore()
      warnSpy.mockRestore()
    }
  })

  it('captures the current variant without $feature_flag_called', async () => {
    const client = newPostHog()
    await client.ready()
    client[method]('multi')

    const events = queuedEvents(client)
    expect(events.map((e) => e.event)).toEqual([event])
    expect(events[0].properties).toMatchObject({
      feature_flag: 'multi',
      feature_flag_variant: 'variant-a',
      $set: { [`${event}/multi`]: 'variant-a' },
    })
  })

  it.each([
    ['bool', true],
    ['off', false],
  ])('sets the boolean value of %s without a variant property', async (flag, value) => {
    const client = newPostHog()
    await client.ready()
    client[method](flag)

    const [captured] = queuedEvents(client)
    expect(captured.properties).not.toHaveProperty('feature_flag_variant')
    expect(captured.properties.$set).toEqual({ [`${event}/${flag}`]: value })
  })

  it('uses the given variant over the flag value', async () => {
    const client = newPostHog()
    await client.ready()
    client[method]('multi', 'variant-b')

    const [captured] = queuedEvents(client)
    expect(captured.properties).toMatchObject({
      feature_flag_variant: 'variant-b',
      $set: { [`${event}/multi`]: 'variant-b' },
    })
  })

  it('skips the event when the flag has no value and no variant is given', async () => {
    const client = newPostHog()
    await client.ready()
    client[method]('unknown')

    expect(queuedEvents(client)).toEqual([])
  })
})
