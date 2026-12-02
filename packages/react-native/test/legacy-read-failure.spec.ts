import { Linking, AppState } from 'react-native'
import { PostHog, PostHogCustomStorage, PostHogPersistedProperty } from '../src'

Linking.getInitialURL = vi.fn(() => Promise.resolve(null))
AppState.addEventListener = vi.fn(() => ({ remove: () => {} })) as any

const stored = (content: Record<string, unknown>): string => JSON.stringify({ version: 'v1', content })
const OPTIONS = { flushInterval: 0, flushAt: 100 }

describe('a read of the 4.x entry that fails', () => {
  vi.useRealTimers()
  let entries: Record<string, string>
  let clients: PostHog[]

  // Like a customStorage over a file API, whose read of a missing file rejects.
  const fileLike = (): PostHogCustomStorage => ({
    getItem: async (key) => {
      if (!(key in entries)) {
        throw new Error(`ENOENT: no such file or directory, open '${key}'`)
      }
      return entries[key]
    },
    setItem: async (key, value) => {
      entries[key] = value
    },
  })
  // A 4.x entry that can't be read, as when an AsyncStorage row is too big for Android's CursorWindow.
  const TOO_BIG = stored({ [PostHogPersistedProperty.DistinctId]: 'old-user' })
  const unreadable4x = (): PostHogCustomStorage => ({
    getItem: async (key) => {
      if (entries[key] === TOO_BIG) {
        throw new Error('Row too big to fit into CursorWindow')
      }
      return entries[key] ?? null
    },
    setItem: async (key, value) => {
      entries[key] = value
    },
    removeItem: async (key) => {
      delete entries[key]
    },
  })

  beforeEach(() => {
    entries = {}
    clients = []
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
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
    await Promise.all(clients.splice(0).map((client) => client.shutdown()))
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const launch = async (storage: PostHogCustomStorage): Promise<PostHog> => {
    const client = new PostHog('phc_token_a', { customStorage: storage, ...OPTIONS })
    clients.push(client)
    await client.ready()
    return client
  }
  const quit = async (): Promise<void> => {
    await new Promise((resolve) => setTimeout(resolve, 300))
    await Promise.all(clients.splice(0).map((client) => client.shutdown()))
  }

  it('keeps an opt-out across a restart with a storage whose read of a missing key rejects', async () => {
    const first = await launch(fileLike())
    await first.optOut()
    await quit()
    expect((await launch(fileLike())).optedOut).toBe(true)
  })

  it('keeps the 4.x distinct id and opt-out across the upgrade with a storage whose read of a missing key rejects', async () => {
    entries['.posthog-rn.json'] = stored({
      [PostHogPersistedProperty.DistinctId]: 'old-user',
      [PostHogPersistedProperty.OptedOut]: true,
    })
    const first = await launch(fileLike())
    expect(first.optedOut).toBe(true)
    expect(first.getDistinctId()).toBe('old-user')
    await quit()
    const next = await launch(fileLike())
    expect(next.optedOut).toBe(true)
    expect(next.getDistinctId()).toBe('old-user')
  })

  it('keeps the distinct id across a restart when the 4.x entry cannot be read', async () => {
    entries['.posthog-rn.json'] = TOO_BIG
    const id = (await launch(unreadable4x())).getDistinctId()
    await quit()
    expect((await launch(unreadable4x())).getDistinctId()).toBe(id)
  })
})
