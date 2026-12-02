// Each project token keeps its state in its own storage entry, the first token to load takes over the events entry
// 4.x shared between tokens, and the 4.x logs entry is removed. Covered for Expo's file system, AsyncStorage and async and sync custom storage, all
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

  // Waits for the 4.x entries' removal.
  const settle = async (...storages: { waitForPersist: () => Promise<void> }[]): Promise<void> => {
    for (let round = 0; round < 2; round++) {
      for (let tick = 0; tick < 10; tick++) {
        await Promise.resolve()
      }
      await Promise.all(storages.map((storage) => storage.waitForPersist()))
    }
  }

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

  it('gives the 4.x events entry to the first token that loads, and removes both 4.x entries', async () => {
    backend.entries[LEGACY_EVENTS] = stored({ distinct_id: 'old-user', queue: ['old-event'] })
    backend.entries[LEGACY_LOGS] = stored({ logs_queue: ['old-log'] })

    const a = await load('phc_a')
    await settle(a.events, a.logs)
    const b = await load('phc_b')

    expect(a.events.getItem('distinct_id')).toBe('old-user')
    expect(a.logs.getItem('logs_queue')).toBeUndefined()
    expect(contentOf('.posthog-rn-phc_a.json')).toEqual({ distinct_id: 'old-user', queue: ['old-event'] })
    expect(backend.entries[LEGACY_EVENTS] ?? '').toBe('')
    expect(backend.entries[LEGACY_LOGS] ?? '').toBe('')
    expect(b.events.getItem('distinct_id')).toBeUndefined()
    expect(b.logs.getItem('logs_queue')).toBeUndefined()
  })

  it("keeps a token's own entry over a 4.x entry written after a rollback, and removes the 4.x entry", async () => {
    backend.entries[LEGACY_EVENTS] = stored({ distinct_id: 'after-rollback', opted_out: true })
    backend.entries['.posthog-rn-phc_a.json'] = stored({ distinct_id: 'before-rollback' })

    const a = await load('phc_a')
    await settle(a.events, a.logs)

    expect(a.events.getItem('distinct_id')).toBe('before-rollback')
    expect(a.events.getItem('opted_out')).toBeUndefined()
    expect(backend.entries[LEGACY_EVENTS] ?? '').toBe('')
  })

  it('leaves a 4.x entry another token took over alone for a token that has its own entry', async () => {
    backend.entries[LEGACY_EVENTS] = JSON.stringify({
      version: 'v1',
      content: { distinct_id: 'old' },
      taken_by: 'phc_b',
    })
    backend.entries['.posthog-rn-phc_a.json'] = stored({ distinct_id: 'user-a' })

    const a = await load('phc_a')
    await a.events.waitForPersist()

    expect(a.events.getItem('distinct_id')).toBe('user-a')
    expect(contentOf(LEGACY_EVENTS)).toEqual({ distinct_id: 'old' })
  })

  it('keeps the 4.x entry for its token when copying it fails, and removes it on the next launch', async () => {
    backend.entries[LEGACY_EVENTS] = stored({ distinct_id: 'old-user' })
    backend.failWrites.add('.posthog-rn-phc_a.json')

    const a = await load('phc_a')
    await a.events.waitForPersist()

    expect(a.events.getItem('distinct_id')).toBe('old-user')
    expect(contentOf(LEGACY_EVENTS)).toEqual({ distinct_id: 'old-user' })
    expect(backend.entries['.posthog-rn-phc_a.json']).toBeUndefined()
    // Another token doesn't take the entry the first one is using.
    const b = await load('phc_b')
    expect(b.events.getItem('distinct_id')).toBeUndefined()

    a.events.setItem('session_id', 'session-a')
    expect(await a.events.waitForPersistSuccess()).toBe(true)
    const restarted = await load('phc_a')
    await settle(restarted.events)

    expect(restarted.events.getItem('distinct_id')).toBe('old-user')
    expect(contentOf('.posthog-rn-phc_a.json')).toEqual({ distinct_id: 'old-user', session_id: 'session-a' })
    expect(backend.entries[LEGACY_EVENTS] ?? '').toBe('')
  })

  it.runIf(kind === 'expo')('keeps the 4.x entry for its token when the copy was cut off mid-write', async () => {
    const state = stored({ distinct_id: 'old-user', opted_out: true })
    backend.entries[LEGACY_EVENTS] = JSON.stringify({ ...JSON.parse(state), taken_by: 'phc_a' })
    // What a kill while writing the copy leaves: the mark, a partial temporary file, and no own entry.
    backend.entries['.posthog-rn-phc_a.json.tmp'] = state.slice(0, 30)

    const a = await load('phc_a')
    await settle(a.events)

    expect(a.events.getItem('distinct_id')).toBe('old-user')
    expect(a.events.getItem('opted_out')).toBe(true)
  })

  it('gives the 4.x entry to only one of two tokens loading at once', async () => {
    backend.entries[LEGACY_EVENTS] = stored({ distinct_id: 'old-user' })

    const a = storageModule.createEventsStorage(backendStorage(), 'phc_a')
    const b = storageModule.createEventsStorage(backendStorage(), 'phc_b')
    await Promise.all([a.preloadPromise, b.preloadPromise])
    await settle(a, b)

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

const contentIn = (store: Record<string, string>, name: string): Record<string, unknown> | undefined =>
  store[name] ? JSON.parse(store[name]).content : undefined

describe('4.x entry ownership across clients', () => {
  let storageModule: StorageModule
  let entries: Record<string, string>

  beforeEach(async () => {
    entries = {}
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.resetModules()
    storageModule = await import('../src/storage')
  })

  const ticks = async (count: number): Promise<void> => {
    for (let tick = 0; tick < count; tick++) {
      await Promise.resolve()
    }
  }

  // A customStorage over `store`, whose reads of the named entries resolve only after `slowTicks` microtasks.
  const storageOver = (
    store: Record<string, string>,
    { slow = [] as string[], slowTicks = 40, failRemovals = 0 } = {}
  ): PostHogCustomStorage & { removeItem: (key: string) => Promise<void> } => {
    let removalsToFail = failRemovals
    return {
      getItem: async (key) => {
        await ticks(slow.includes(key) ? slowTicks : 1)
        return store[key] ?? null
      },
      setItem: async (key, value) => {
        store[key] = value
      },
      removeItem: async (key) => {
        if (removalsToFail-- > 0) {
          throw new Error('remove failed')
        }
        delete store[key]
      },
    }
  }

  const settled = async (...storages: { waitForPersist: () => Promise<void> }[]): Promise<void> => {
    for (let round = 0; round < 3; round++) {
      await ticks(60)
      await Promise.all(storages.map((storage) => storage.waitForPersist()))
    }
  }

  it('gives a same-token client the copied state when the 4.x entry is removed before it reads it', async () => {
    entries[LEGACY_EVENTS] = stored({ distinct_id: 'old-user', opted_out: true })

    const first = storageModule.createEventsStorage(storageOver(entries), 'phc_a')
    const second = storageModule.createEventsStorage(storageOver(entries, { slow: [LEGACY_EVENTS] }), 'phc_a')
    await Promise.all([first.preloadPromise, second.preloadPromise])
    await settled(first, second)

    expect(entries[LEGACY_EVENTS]).toBeUndefined()
    expect(second.getItem('distinct_id')).toBe('old-user')
    expect(second.getItem('opted_out')).toBe(true)
    expect(contentIn(entries, '.posthog-rn-phc_a.json')).toMatchObject({ distinct_id: 'old-user', opted_out: true })
  })

  it('gives the 4.x entry to one token when one reads it slower', async () => {
    entries[LEGACY_EVENTS] = stored({ distinct_id: 'old-user' })

    const a = storageModule.createEventsStorage(storageOver(entries, { slow: [LEGACY_EVENTS] }), 'phc_a')
    const b = storageModule.createEventsStorage(storageOver(entries), 'phc_b')
    await Promise.all([a.preloadPromise, b.preloadPromise])
    await settled(a, b)

    expect([a.getItem('distinct_id'), b.getItem('distinct_id')].filter(Boolean)).toEqual(['old-user'])
    expect(entries[LEGACY_EVENTS]).toBeUndefined()
    expect(
      [entries['.posthog-rn-phc_a.json'], entries['.posthog-rn-phc_b.json']].filter((entry) => entry !== undefined)
    ).toHaveLength(1)
  })

  it("keeps the 4.x entry from another token when writing the first token's mark fails", async () => {
    entries[LEGACY_EVENTS] = stored({ distinct_id: 'old-user', queue: ['old-event'] })
    const markFails: PostHogCustomStorage = {
      getItem: async (key) => entries[key] ?? null,
      setItem: async (key, value) => {
        if (key === LEGACY_EVENTS) {
          throw new Error('write failed')
        }
        entries[key] = value
      },
    }

    const a = storageModule.createEventsStorage(markFails, 'phc_a')
    const b = storageModule.createEventsStorage(markFails, 'phc_b')
    await Promise.all([a.preloadPromise, b.preloadPromise])

    expect([a.getItem('queue'), b.getItem('queue')].filter(Boolean)).toEqual([['old-event']])
  })

  it("gives another store's 4.x entry to its token once a token whose mark failed removed its own", async () => {
    const otherEntries: Record<string, string> = {}
    entries[LEGACY_EVENTS] = stored({ distinct_id: 'user-a' })
    otherEntries[LEGACY_EVENTS] = stored({ distinct_id: 'user-b', opted_out: true })
    const markFails = storageOver(entries)
    const write = markFails.setItem
    markFails.setItem = async (key, value) => {
      if (key === LEGACY_EVENTS) {
        throw new Error('write failed')
      }
      await write(key, value)
    }

    const a = storageModule.createEventsStorage(markFails, 'phc_a')
    await a.preloadPromise
    const b = storageModule.createEventsStorage(storageOver(otherEntries), 'phc_b')
    await b.preloadPromise

    expect(a.getItem('distinct_id')).toBe('user-a')
    expect(entries[LEGACY_EVENTS]).toBeUndefined()
    expect(b.getItem('distinct_id')).toBe('user-b')
    expect(b.getItem('opted_out')).toBe(true)
  })

  it('gives the 4.x entry to one token when the storage reads synchronously and writes asynchronously', async () => {
    entries[LEGACY_EVENTS] = stored({ distinct_id: 'old-user', queue: ['old-event'] })
    const mixed: PostHogCustomStorage = {
      getItem: (key) => entries[key] ?? null,
      setItem: async (key, value) => {
        await ticks(5)
        entries[key] = value
      },
      removeItem: async (key) => {
        await ticks(5)
        delete entries[key]
      },
    }

    const a = storageModule.createEventsStorage(mixed, 'phc_a')
    const b = storageModule.createEventsStorage(mixed, 'phc_b')
    await Promise.all([a.preloadPromise, b.preloadPromise])
    await settled(a, b)

    expect(a.getItem('queue')).toEqual(['old-event'])
    expect(b.getItem('queue')).toBeUndefined()
    expect(entries['.posthog-rn-phc_b.json']).toBeUndefined()
  })

  it('gives the 4.x state to one token when two storage objects over one store load at once', async () => {
    entries[LEGACY_EVENTS] = stored({ distinct_id: 'old-user', queue: ['old-event'] })
    entries[LEGACY_LOGS] = stored({ logs_queue: ['old-log'] })
    const forA = storageOver(entries)
    const forB = storageOver(entries)

    const loaded = [
      storageModule.createEventsStorage(forA, 'phc_a'),
      storageModule.createEventsStorage(forB, 'phc_b'),
      storageModule.createLogsStorage(forB, 'phc_b'),
      storageModule.createLogsStorage(forA, 'phc_a'),
    ]
    await Promise.all(loaded.map((storage) => storage.preloadPromise))
    await settled(...loaded)
    const [aEvents, bEvents, bLogs, aLogs] = loaded

    expect(aEvents.getItem('distinct_id')).toBe('old-user')
    expect(aEvents.getItem('queue')).toEqual(['old-event'])
    expect(aLogs.getItem('logs_queue')).toBeUndefined()
    expect(bEvents.getItem('distinct_id')).toBeUndefined()
    expect(bEvents.getItem('queue')).toBeUndefined()
    expect(bLogs.getItem('logs_queue')).toBeUndefined()
    expect(entries[LEGACY_EVENTS]).toBeUndefined()
    expect(entries[LEGACY_LOGS]).toBeUndefined()
  })

  it('loads a later client when an earlier takeover fails to read', async () => {
    entries[LEGACY_EVENTS] = stored({ distinct_id: 'old-user' })
    const failing: PostHogCustomStorage = {
      getItem: async () => {
        throw new Error('read failed')
      },
      setItem: async () => {},
    }
    const working = storageOver(entries)

    const broken = storageModule.createEventsStorage(failing, 'phc_a')
    const loaded = storageModule.createEventsStorage(working, 'phc_b')
    await Promise.allSettled([broken.preloadPromise])
    await loaded.preloadPromise

    expect(loaded.getItem('distinct_id')).toBe('old-user')
  })

  it("gives each customStorage its own 4.x entry's state", async () => {
    const otherEntries: Record<string, string> = {}
    entries[LEGACY_EVENTS] = stored({ distinct_id: 'user-a', opted_out: true })
    otherEntries[LEGACY_EVENTS] = stored({ distinct_id: 'user-b', opted_out: true })
    const first = storageOver(entries)
    const second = storageOver(otherEntries)

    const a = storageModule.createEventsStorage(first, 'phc_a')
    const b = storageModule.createEventsStorage(second, 'phc_b')
    await Promise.all([a.preloadPromise, b.preloadPromise])

    expect(a.getItem('distinct_id')).toBe('user-a')
    expect(b.getItem('distinct_id')).toBe('user-b')
    expect(b.getItem('opted_out')).toBe(true)
  })

  it('removes the 4.x entry on the next launch when removing it failed, so another token never takes it', async () => {
    entries[LEGACY_EVENTS] = stored({ distinct_id: 'old-user', queue: ['old-event'] })
    const firstLaunch = storageOver(entries, { failRemovals: 1 })
    const a = storageModule.createEventsStorage(firstLaunch, 'phc_a')
    await a.preloadPromise
    await settled(a)
    expect(entries[LEGACY_EVENTS]).toBeDefined()

    vi.resetModules()
    storageModule = await import('../src/storage')
    const nextLaunch = storageOver(entries)
    const restarted = storageModule.createEventsStorage(nextLaunch, 'phc_a')
    await restarted.preloadPromise
    await settled(restarted)
    const b = storageModule.createEventsStorage(nextLaunch, 'phc_b')
    await b.preloadPromise

    expect(entries[LEGACY_EVENTS]).toBeUndefined()
    expect(restarted.getItem('distinct_id')).toBe('old-user')
    expect(b.getItem('distinct_id')).toBeUndefined()
    expect(b.getItem('queue')).toBeUndefined()
    expect(contentIn(entries, '.posthog-rn-phc_a.json')).toEqual({ distinct_id: 'old-user', queue: ['old-event'] })
  })

  it('keeps a 4.x entry taken by one token from another token that loads first on the next launch', async () => {
    entries[LEGACY_EVENTS] = stored({ distinct_id: 'old-user', queue: ['old-event'] })
    const firstLaunch = storageOver(entries, { failRemovals: 1 })
    const a = storageModule.createEventsStorage(firstLaunch, 'phc_a')
    await a.preloadPromise
    await settled(a)
    expect(entries[LEGACY_EVENTS]).toBeDefined()

    vi.resetModules()
    storageModule = await import('../src/storage')
    const nextLaunch = storageOver(entries)
    const b = storageModule.createEventsStorage(nextLaunch, 'phc_b')
    await b.preloadPromise
    const restarted = storageModule.createEventsStorage(nextLaunch, 'phc_a')
    await restarted.preloadPromise
    await settled(b, restarted)

    expect(b.getItem('distinct_id')).toBeUndefined()
    expect(b.getItem('queue')).toBeUndefined()
    expect(restarted.getItem('distinct_id')).toBe('old-user')
    expect(entries[LEGACY_EVENTS]).toBeUndefined()
  })

  it("keeps each token's own entry after a rollback, and removes what 4.x recorded", async () => {
    entries['.posthog-rn-phc_a.json'] = stored({ distinct_id: 'before-rollback' })
    entries['.posthog-rn-logs-phc_a.json'] = stored({ logs_queue: ['5x-log'] })
    entries[LEGACY_EVENTS] = stored({ distinct_id: 'after-rollback', opted_out: true, queue: ['4x-event'] })
    entries[LEGACY_LOGS] = stored({ logs_queue: ['4x-log'] })
    const storage = storageOver(entries)

    const events = storageModule.createEventsStorage(storage, 'phc_a')
    const logs = storageModule.createLogsStorage(storage, 'phc_a')
    await Promise.all([events.preloadPromise, logs.preloadPromise])
    await settled(events, logs)
    const b = storageModule.createEventsStorage(storage, 'phc_b')
    await b.preloadPromise

    expect(events.getItem('distinct_id')).toBe('before-rollback')
    expect(events.getItem('queue')).toBeUndefined()
    expect(logs.getItem('logs_queue')).toEqual(['5x-log'])
    expect(entries[LEGACY_EVENTS]).toBeUndefined()
    expect(entries[LEGACY_LOGS]).toBeUndefined()
    expect(b.getItem('distinct_id')).toBeUndefined()
  })

  it("keeps a token's own entry over a 4.x entry it already took over", async () => {
    entries['.posthog-rn-phc_a.json'] = stored({ distinct_id: 'current' })
    entries[LEGACY_EVENTS] = JSON.stringify({ version: 'v1', content: { distinct_id: 'old' }, taken_by: 'phc_a' })
    const storage = storageOver(entries)

    const a = storageModule.createEventsStorage(storage, 'phc_a')
    await a.preloadPromise

    expect(a.getItem('distinct_id')).toBe('current')
  })

  it("keeps a token's own entry when its store rejects reads of a missing 4.x entry", async () => {
    entries['.posthog-rn-phc_a.json'] = stored({ distinct_id: 'current', opted_out: true })
    entries['.posthog-rn-logs-phc_a.json'] = stored({ logs_queue: ['5x-log'] })
    const storage: PostHogCustomStorage = {
      getItem: async (key) => {
        if (!(key in entries)) {
          throw new Error(`ENOENT: no such file or directory, open '${key}'`)
        }
        return entries[key]
      },
      setItem: async (key, value) => {
        entries[key] = value
      },
    }

    const events = storageModule.createEventsStorage(storage, 'phc_a')
    const logs = storageModule.createLogsStorage(storage, 'phc_a')
    await Promise.all([events.preloadPromise, logs.preloadPromise])
    await ticks(10)

    expect(events.getItem('distinct_id')).toBe('current')
    expect(events.getItem('opted_out')).toBe(true)
    expect(logs.getItem('logs_queue')).toEqual(['5x-log'])
    expect(console.warn).not.toHaveBeenCalled()
  })

  it("keeps a token's own entry when a 4.x entry can't be read", async () => {
    entries['.posthog-rn-phc_a.json'] = stored({ distinct_id: 'current' })
    entries['.posthog-rn-logs-phc_a.json'] = stored({ logs_queue: ['5x-log'] })
    entries[LEGACY_EVENTS] = stored({ distinct_id: 'old-user' })
    const storage: PostHogCustomStorage = {
      getItem: async (key) => {
        if (key === LEGACY_EVENTS) {
          throw new Error('Row too big to fit into CursorWindow')
        }
        return entries[key] ?? null
      },
      setItem: async (key, value) => {
        entries[key] = value
      },
    }

    const events = storageModule.createEventsStorage(storage, 'phc_a')
    const logs = storageModule.createLogsStorage(storage, 'phc_a')
    await Promise.all([events.preloadPromise, logs.preloadPromise])

    expect(events.getItem('distinct_id')).toBe('current')
    expect(logs.getItem('logs_queue')).toEqual(['5x-log'])
  })
})
