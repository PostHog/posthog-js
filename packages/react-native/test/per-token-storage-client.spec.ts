import { Linking, AppState } from 'react-native'
import { PostHog, PostHogCustomStorage, PostHogPersistedProperty } from '../src'

Linking.getInitialURL = vi.fn(() => Promise.resolve(null))
AppState.addEventListener = vi.fn(() => ({ remove: () => {} })) as any

const DUPLICATE_MESSAGE = (token: string): string => `Project token: ${token} already has a PostHog instance.`

describe('per-token client state', () => {
  vi.useRealTimers()

  let entries: Record<string, string>
  let customStorage: PostHogCustomStorage
  let clients: PostHog[]

  beforeEach(() => {
    entries = {}
    customStorage = {
      getItem: async (key) => entries[key] ?? null,
      setItem: async (key, value) => {
        entries[key] = value
      },
    }
    clients = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        status: 200,
        json: async () => ({ featureFlags: {}, results: {} }),
        text: async () => JSON.stringify({ featureFlags: {}, results: {} }),
      }))
    )
  })

  afterEach(async () => {
    await Promise.all(clients.map((client) => client.shutdown()))
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const newClient = async (token: string): Promise<PostHog> => {
    const client = new PostHog(token, { customStorage, flushInterval: 0, flushAt: 100 })
    clients.push(client)
    await client.ready()
    return client
  }

  const restart = async (): Promise<void> => {
    await Promise.all(clients.splice(0).map((client) => client.shutdown()))
  }

  it("keeps each token's distinct id and opt-out choice after a restart", async () => {
    const a = await newClient('phc_token_a')
    const b = await newClient('phc_token_b')
    a.identify('user-a')
    b.identify('user-b')
    b.optOut()
    await restart()

    const restartedA = await newClient('phc_token_a')
    const restartedB = await newClient('phc_token_b')

    expect(restartedA.getDistinctId()).toBe('user-a')
    expect(restartedB.getDistinctId()).toBe('user-b')
    expect(restartedA.optedOut).toBe(false)
    expect(restartedB.optedOut).toBe(true)
  })

  it("keeps a token's queued events out of another token's queue", async () => {
    const a = await newClient('phc_token_a')
    await newClient('phc_token_b')
    a.capture('only-for-a')
    await (a as any).flushStorage()

    // Loaded as on the next launch, while the first client's event is still queued.
    const restartedB = await newClient('phc_token_b')
    const queue = restartedB.getPersistedProperty<{ message: { event: string } }[]>(PostHogPersistedProperty.Queue)

    expect((queue ?? []).map((item) => item.message.event)).not.toContain('only-for-a')
  })

  it('gives the state 4.x stored to the first client that loads', async () => {
    entries['.posthog-rn.json'] = JSON.stringify({
      version: 'v1',
      content: { [PostHogPersistedProperty.DistinctId]: 'user-from-4x' },
    })

    const a = await newClient('phc_token_a')
    const b = await newClient('phc_token_b')

    expect(a.getDistinctId()).toBe('user-from-4x')
    expect(b.getDistinctId()).not.toBe('user-from-4x')
  })

  it('logs in debug mode that a second client has the same token, until the first shuts down', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const first = await newClient('phc_token_a')
    first.debug(true)
    const other = await newClient('phc_token_b')
    other.debug(true)
    expect(log).not.toHaveBeenCalledWith('[PostHog]', expect.stringContaining('already has a PostHog instance'))

    const second = await newClient('phc_token_a')
    second.debug(true)
    expect(log).toHaveBeenCalledWith('[PostHog]', DUPLICATE_MESSAGE('phc_token_a'))

    log.mockClear()
    await restart()
    const afterShutdown = await newClient('phc_token_a')
    afterShutdown.debug(true)
    expect(log).not.toHaveBeenCalledWith('[PostHog]', DUPLICATE_MESSAGE('phc_token_a'))
  })

  it('logs nothing about the token while debug mode is off', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    await newClient('phc_token_a')
    await newClient('phc_token_a')

    expect(log).not.toHaveBeenCalled()
  })

  it('keeps a personal API key out of storage names and logs', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const first = await newClient('phx_secret_key')
    first.debug(true)
    const second = await newClient('phx_secret_key')
    second.debug(true)
    await Promise.all([first.flush(), second.flush()])

    expect(Object.keys(entries).filter((key) => key.includes('phx_secret_key'))).toEqual([])
    expect(log).not.toHaveBeenCalledWith('[PostHog]', expect.stringContaining('already has a PostHog instance'))
  })

  it('still logs a duplicate while another client of the token is live after one shuts down', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const first = await newClient('phc_token_a')
    await newClient('phc_token_a')
    await first.shutdown()
    clients.splice(clients.indexOf(first), 1)

    const third = await newClient('phc_token_a')
    third.debug(true)

    expect(log).toHaveBeenCalledWith('[PostHog]', DUPLICATE_MESSAGE('phc_token_a'))
  })
})
