// Each project token keeps its state in its own storage entry, and the first token to load takes over the entry
// 4.x shared between tokens. Covered for Expo's file system, AsyncStorage and async and sync custom storage, all
// backed by `backend.entries`.
const { backend } = vi.hoisted(() => ({
  backend: {
    kind: 'expo' as 'expo' | 'async-storage' | 'custom-async' | 'custom-sync',
    entries: {} as Record<string, string>,
    // Names whose next write fails, as a full disk or a storage error would.
    failWrites: new Set<string>(),
    write(name: string, value: string): void {
      if (backend.failWrites.delete(name)) {
        throw new Error('write failed')
      }
      backend.entries[name] = value
    },
  },
}))

vi.mock('../src/optional/OptionalExpoFileSystem', () => {
  class File {
    constructor(
      _directory: unknown,
      public name: string
    ) {}
    get exists(): boolean {
      return this.name in backend.entries
    }
    async text(): Promise<string> {
      if (!(this.name in backend.entries)) {
        throw new Error('missing file')
      }
      return backend.entries[this.name]
    }
    async write(value: string): Promise<void> {
      // A store file is written to its temporary file first, so a failure set for the store fails that write.
      if (backend.failWrites.delete(this.name.replace(/\.tmp$/, ''))) {
        throw new Error('write failed')
      }
      backend.entries[this.name] = value
    }
    delete(): void {
      delete backend.entries[this.name]
    }
    async move(destination: File): Promise<void> {
      backend.entries[destination.name] = backend.entries[this.name]
      delete backend.entries[this.name]
    }
  }
  return {
    OptionalExpoFileSystem: new Proxy(
      {},
      {
        get: (_target, key) =>
          backend.kind === 'expo'
            ? ({ Paths: { document: { uri: '' } }, File } as Record<string | symbol, unknown>)[key]
            : undefined,
      }
    ),
  }
})
vi.mock('../src/optional/OptionalExpoFileSystemLegacy', () => ({ OptionalExpoFileSystemLegacy: undefined }))
vi.mock('../src/optional/OptionalAsyncStorage', () => ({
  OptionalAsyncStorage: {
    getItem: async (key: string) => backend.entries[key] ?? null,
    setItem: async (key: string, value: string) => backend.write(key, value),
    removeItem: async (key: string) => {
      delete backend.entries[key]
    },
  },
}))
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }))

import type { PostHogCustomStorage } from '../src/types'

type StorageModule = typeof import('../src/storage')

const LEGACY_EVENTS = '.posthog-rn.json'
const LEGACY_LOGS = '.posthog-rn-logs.json'

const stored = (content: Record<string, unknown>): string => JSON.stringify({ version: 'v1', content })
const contentOf = (name: string): Record<string, unknown> | undefined =>
  backend.entries[name] ? JSON.parse(backend.entries[name]).content : undefined

describe.each([
  ["Expo's file system", 'expo'],
  ['AsyncStorage', 'async-storage'],
  ['an async customStorage', 'custom-async'],
  ['a sync customStorage', 'custom-sync'],
] as const)('per-token storage with %s', (_name, kind) => {
  let storageModule: StorageModule
  let backendStorage: () => PostHogCustomStorage

  beforeEach(async () => {
    backend.kind = kind
    backend.entries = {}
    backend.failWrites.clear()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    // A fresh module per test, so which token took over the 4.x entry in one test doesn't carry into the next.
    vi.resetModules()
    storageModule = await import('../src/storage')
    const { buildOptimisticAsyncStorage } = await import('../src/native-deps')
    const custom: PostHogCustomStorage =
      kind === 'custom-sync'
        ? {
            getItem: (key) => backend.entries[key] ?? null,
            setItem: (key, value) => backend.write(key, value),
          }
        : {
            getItem: async (key) => backend.entries[key] ?? null,
            setItem: async (key, value) => backend.write(key, value),
          }
    backendStorage = () => (kind === 'expo' || kind === 'async-storage' ? buildOptimisticAsyncStorage()! : custom)
  })

  const load = async (token: string) => {
    const events = storageModule.createEventsStorage(backendStorage(), token)
    const logs = storageModule.createLogsStorage(backendStorage(), token)
    await events.preloadPromise
    await logs.preloadPromise
    return { events, logs }
  }

  it("keeps a token's events apart from another token's logs whose name it starts with", async () => {
    const a = await load('phc_a')
    const logsLike = await load('logs-phc_a')
    a.logs.setItem('logs_queue', ['log-a'])
    logsLike.events.setItem('distinct_id', 'user')
    await Promise.all([a.logs.waitForPersist(), logsLike.events.waitForPersist()])

    expect((await load('phc_a')).logs.getItem('logs_queue')).toEqual(['log-a'])
    expect((await load('logs-phc_a')).events.getItem('distinct_id')).toBe('user')
  })

  it("keeps each token's state apart across a restart", async () => {
    const a = await load('phc_a')
    const b = await load('phc_b')
    a.events.setItem('distinct_id', 'user-a')
    b.events.setItem('distinct_id', 'user-b')
    a.logs.setItem('logs_queue', ['log-a'])
    b.logs.setItem('logs_queue', ['log-b'])
    await Promise.all([a.events, a.logs, b.events, b.logs].map((s) => s.waitForPersist()))

    const restartedA = await load('phc_a')
    const restartedB = await load('phc_b')

    expect(restartedA.events.getItem('distinct_id')).toBe('user-a')
    expect(restartedB.events.getItem('distinct_id')).toBe('user-b')
    expect(restartedA.logs.getItem('logs_queue')).toEqual(['log-a'])
    expect(restartedB.logs.getItem('logs_queue')).toEqual(['log-b'])
    expect(contentOf('.posthog-rn-phc_a.json')).toEqual({ distinct_id: 'user-a' })
    expect(contentOf('.posthog-rn-logs-phc_b.json')).toEqual({ logs_queue: ['log-b'] })
  })

  it('gives the 4.x entries to the first token that loads, and removes them once copied', async () => {
    backend.entries[LEGACY_EVENTS] = stored({ distinct_id: 'old-user', queue: ['old-event'] })
    backend.entries[LEGACY_LOGS] = stored({ logs_queue: ['old-log'] })

    const a = await load('phc_a')
    await Promise.all([a.events.waitForPersist(), a.logs.waitForPersist()])
    const b = await load('phc_b')

    expect(a.events.getItem('distinct_id')).toBe('old-user')
    expect(a.logs.getItem('logs_queue')).toEqual(['old-log'])
    expect(contentOf('.posthog-rn-phc_a.json')).toEqual({ distinct_id: 'old-user', queue: ['old-event'] })
    expect(contentOf('.posthog-rn-logs-phc_a.json')).toEqual({ logs_queue: ['old-log'] })
    expect(backend.entries[LEGACY_EVENTS] ?? '').toBe('')
    expect(backend.entries[LEGACY_LOGS] ?? '').toBe('')
    expect(b.events.getItem('distinct_id')).toBeUndefined()
    expect(b.logs.getItem('logs_queue')).toBeUndefined()
  })

  it('leaves the 4.x entry alone for a token that already has its own entry', async () => {
    backend.entries[LEGACY_EVENTS] = stored({ distinct_id: 'old-user' })
    backend.entries['.posthog-rn-phc_a.json'] = stored({ distinct_id: 'user-a' })

    const a = await load('phc_a')
    await a.events.waitForPersist()

    expect(a.events.getItem('distinct_id')).toBe('user-a')
    expect(contentOf(LEGACY_EVENTS)).toEqual({ distinct_id: 'old-user' })
  })

  it('keeps the 4.x entry when copying it fails, and removes it after the next write lands', async () => {
    backend.entries[LEGACY_EVENTS] = stored({ distinct_id: 'old-user' })
    backend.failWrites.add('.posthog-rn-phc_a.json')

    const a = await load('phc_a')
    await a.events.waitForPersist()

    expect(a.events.getItem('distinct_id')).toBe('old-user')
    expect(contentOf(LEGACY_EVENTS)).toEqual({ distinct_id: 'old-user' })
    expect(backend.entries['.posthog-rn-phc_a.json']).toBeUndefined()
    // Another token loading in the same runtime doesn't take the entry the first one is using.
    const b = await load('phc_b')
    expect(b.events.getItem('distinct_id')).toBeUndefined()

    a.events.setItem('session_id', 'session-a')
    expect(await a.events.waitForPersistSuccess()).toBe(true)
    await a.events.waitForPersist()

    expect(contentOf('.posthog-rn-phc_a.json')).toEqual({ distinct_id: 'old-user', session_id: 'session-a' })
    expect(backend.entries[LEGACY_EVENTS] ?? '').toBe('')
  })

  it('gives the 4.x entry to only one of two tokens loading at once', async () => {
    backend.entries[LEGACY_EVENTS] = stored({ distinct_id: 'old-user' })

    const a = storageModule.createEventsStorage(backendStorage(), 'phc_a')
    const b = storageModule.createEventsStorage(backendStorage(), 'phc_b')
    await Promise.all([a.preloadPromise, b.preloadPromise])
    await Promise.all([a.waitForPersist(), b.waitForPersist()])

    expect(a.getItem('distinct_id')).toBe('old-user')
    expect(b.getItem('distinct_id')).toBeUndefined()
    expect(contentOf('.posthog-rn-phc_a.json')).toEqual({ distinct_id: 'old-user' })
    expect(backend.entries['.posthog-rn-phc_b.json']).toBeUndefined()
  })

  it('gives the 4.x entry to both clients of one token loading at once', async () => {
    backend.entries[LEGACY_EVENTS] = stored({ distinct_id: 'old-user' })

    const first = storageModule.createEventsStorage(backendStorage(), 'phc_a')
    const second = storageModule.createEventsStorage(backendStorage(), 'phc_a')
    await Promise.all([first.preloadPromise, second.preloadPromise])

    expect(first.getItem('distinct_id')).toBe('old-user')
    expect(second.getItem('distinct_id')).toBe('old-user')
  })

  it.each(['../../Documents', 'a/b', 'tok.json', 'tok en', 'tök', 'logs', 'hex-0061'])(
    'spells out a token that is not a plain file name, or reads as another entry, in hex: %s',
    async (token) => {
      const { events } = await load(token)
      events.setItem('distinct_id', 'user')
      await events.waitForPersist()

      const names = Object.keys(backend.entries)
      expect(names).toHaveLength(1)
      expect(names[0]).toMatch(/^\.posthog-rn-hex-[0-9a-f]+\.json$/)
      expect((await load(token)).events.getItem('distinct_id')).toBe('user')
    }
  )
})
